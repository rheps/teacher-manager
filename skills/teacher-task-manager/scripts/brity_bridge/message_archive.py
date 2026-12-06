"""메시지 원문과 판단 근거를 메시지별 파일 하나로 남긴다.

captures.jsonl은 대시보드가 열 때마다 통째로 읽으므로 원문을 넣으면 화면이 느려진다.
원문은 이 기록에서 되살릴 수 없는 유일한 값이라, 분석 도중에 프로그램이 꺼져도 남도록
메시지를 읽어낸 직후에 먼저 쓰고 결과는 끝날 때 붙인다.
"""
from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path

from brity_bridge import atomic_io
from brity_bridge.message_operation import MessageOperationBusy, message_operation_lock

RECORD_VERSION = 1
TIME_FORMAT = "%Y-%m-%d %H:%M:%S"
SHORT_LINK_ID_LENGTH = 16
_SHORT_ID_RE = re.compile(rf"^[0-9a-f]{{{SHORT_LINK_ID_LENGTH}}}$")
_FULL_HASH_RE = re.compile(r"^[0-9a-f]{64}$")
_STAGE_RE = re.compile(r"^[a-z][a-z0-9_]{1,63}$")
_ATTEMPT_KEY_RE = re.compile(r"^[a-z][a-z0-9_]{1,63}$")
_UNSET = object()


def messages_dir(state_dir: Path) -> Path:
    return Path(state_dir) / "messages"


def message_path(state_dir: Path, source_hash: str) -> Path:
    return messages_dir(state_dir) / f"{source_hash}.json"


def _text(value) -> str:
    return str(value or "")


def _names(value) -> list:
    return [_text(name) for name in (value or ())]


def _write(path: Path, document: dict) -> None:
    try:
        atomic_io.atomic_write_text(
            path, json.dumps(document, ensure_ascii=False, indent=2) + "\n"
        )
    except (OSError, ValueError, TypeError):
        pass  # 기록 실패가 등록 자체를 실패시키면 안 된다


def _read(path: Path) -> dict | None:
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return parsed if isinstance(parsed, dict) else None


def load(state_dir: Path, source_hash: str) -> dict | None:
    """Return one saved message document without exposing its file layout."""

    source_hash = _text(source_hash)
    if not source_hash:
        return None
    return _read(message_path(Path(state_dir), source_hash))


def load_by_short_id(state_dir: Path, short_id: str) -> dict | None:
    """짧은 일정 링크가 가리키는 저장 메시지를 충돌 없이 찾는다."""
    short_id = _text(short_id).casefold()
    if not _SHORT_ID_RE.fullmatch(short_id):
        return None
    try:
        matches = [
            path
            for path in messages_dir(Path(state_dir)).iterdir()
            if path.is_file()
            and path.suffix.casefold() == ".json"
            and _FULL_HASH_RE.fullmatch(path.stem)
            and path.stem.startswith(short_id)
        ]
    except OSError:
        return None
    if len(matches) != 1:
        return None
    document = _read(matches[0])
    if document is None or _text(document.get("source_hash")).casefold() != matches[0].stem:
        return None
    return document


REANALYSIS_KEEP = 3


def save_reanalysis(state_dir: Path, source_hash: str, value: dict) -> bool:
    """REANALYZE-01 (owner 2026-12-03): the newest [다시 분석] read of the note's attachments, as a field of its own.
    The first record (message.plain_text) is never changed, and an earlier re-read moves to reanalysis_older (the
    last three) instead of being overwritten (C7). True when it was written."""
    path = message_path(Path(state_dir), _text(source_hash))
    try:
        with message_operation_lock(Path(state_dir), _text(source_hash), timeout=10.0):
            document = _read(path)
            if not isinstance(document, dict) or not isinstance(document.get("message"), dict):
                return False
            older = document.get("reanalysis")
            if isinstance(older, dict):
                kept = [row for row in document.get("reanalysis_older") or () if isinstance(row, dict)]
                document["reanalysis_older"] = ([older] + kept)[:REANALYSIS_KEEP]
            document["reanalysis"] = dict(value)
            atomic_io.atomic_write_text(path, json.dumps(document, ensure_ascii=False, indent=2) + "\n")
            return True
    except (MessageOperationBusy, OSError, ValueError, TypeError):
        return False


def begin(state_dir: Path, record, attachment_dir: str = "") -> None:
    """메시지를 읽어낸 직후 원문을 남긴다. 파일이 이미 있으면 덮지 않는다."""
    source_hash = _text(getattr(record, "source_hash", ""))
    if not source_hash:
        return
    path = message_path(Path(state_dir), source_hash)
    try:
        if path.exists():
            return  # 같은 메시지를 다시 눌렀을 때 원문을 덮으면 안 된다
    except OSError:
        return
    message = {
        "first_seen": datetime.now().strftime(TIME_FORMAT),
        "sender": _text(getattr(record, "sender", "")),
        "sent_at": _text(getattr(record, "sent_at", "")),
        "plain_text": _text(getattr(record, "plain_text", "")),
        "html": _text(getattr(record, "html", "")),
        "attachment_names": _names(getattr(record, "attachment_names", ())),
        "local_attachment_names": _names(getattr(record, "local_attachment_names", ())),
        "media_part_names": [
            _text(getattr(part, "name", ""))
            for part in (getattr(record, "media_parts", ()) or ())
        ],
        "attachment_dir": _text(attachment_dir),
    }
    # The body's formatting as read on the screen, for the 원문 tab and print only (BRITY-FORMAT-01).
    # Runs of text with a few checked values, never HTML. A record without it shows text only.
    formatted = getattr(record, "formatted_body", None)
    if isinstance(formatted, dict) and formatted.get("paragraphs"):
        message["formatted_body"] = formatted
    # DUP-LAYOUT-01: what the note is whatever the window looked like (a digest only), for telling
    # it again from another window. A record made before it is told from its screen text instead.
    key = note_key(getattr(record, "note", None))
    if key:
        message["note_key"] = key
    _write(
        path,
        {
            "record_version": RECORD_VERSION,
            "source_hash": source_hash,
            "message": message,
            "runs": [],
        },
    )


def add_table_structure(state_dir: Path, source_hash: str, formatted) -> bool:
    """Give an already saved message the body structure a new read of the same note found.

    BRITY-TABLE-01. The teacher pressed the shortcut again on a note that is already registered.
    The same `source_hash` means this read assembled the same body text and the same files, so
    this read's formatting is that note's. Only the display body is written:

    - saved formatting without a table, new one with tables: the saved one is replaced when the
      two hold the same letters in the same order, or (order differs) when every letter of the
      saved one is in the new one at least as often;
    - no saved formatting (a note read before BRITY-FORMAT-01, whose screen text can have its
      lines out of order): the new one is saved when it holds tables and its body is inside the
      saved text, or when every letter of the saved body text (the part before the attachment
      blocks) is in the new head and paragraphs at least as often.

    Spaces and line breaks are never counted. A saved formatting with tables is never touched.
    A replaced formatting is kept under `formatted_body_before`. `body_reread` says when, and
    whether the line order changed (then a saved outline was made from the other order, and its
    card says so). `plain_text`, `source_hash`, the runs, the recovery checkpoint and every
    registration record stay as they are; nothing is sent. True when the record was changed.
    """
    source_hash = _text(source_hash)
    if not source_hash or not isinstance(formatted, dict):
        return False
    if not (isinstance(formatted.get("paragraphs"), list) and formatted["paragraphs"]):
        return False
    has_tables = isinstance(formatted.get("tables"), list) and bool(formatted["tables"])
    path = message_path(Path(state_dir), source_hash)
    document = _read(path)
    message = document.get("message") if isinstance(document, dict) else None
    if not isinstance(message, dict) or _text(document.get("source_hash")) != source_hash:
        return False

    def letters(value) -> str | None:
        try:
            return "".join("".join(_text(run.get("text")) for run in paragraph) for paragraph in value["paragraphs"])
        except (AttributeError, KeyError, TypeError):
            return None

    def squeezed(text) -> str:
        return "".join(_text(text).split())

    def covers(new: str, old: str) -> bool:
        """Every letter of old is in new at least as often: the new read lost nothing."""
        have = Counter(new)
        return bool(old) and all(have[letter] >= count for letter, count in Counter(old).items())

    saved = message.get("formatted_body")
    new_letters = letters(formatted)
    if new_letters is None:
        return False
    compact = squeezed(new_letters)
    if isinstance(saved, dict) and saved.get("paragraphs"):
        if saved.get("tables") or not has_tables:
            return False
        old_letters = letters(saved)
        if old_letters is None:
            return False
        reordered = squeezed(old_letters) != compact
        if reordered and not covers(compact, squeezed(old_letters)):
            return False
        message.setdefault("formatted_body_before", saved)
    else:
        if not compact:
            return False
        body = squeezed(_text(message.get("plain_text")).partition("\n\n[첨부파일:")[0])
        whole = squeezed(formatted.get("head")) + compact
        reordered = whole != body
        if not ((has_tables and compact in squeezed(message.get("plain_text"))) or covers(whole, body)):
            return False
    message["formatted_body"] = formatted
    message["body_reread"] = {"at": datetime.now().strftime(TIME_FORMAT), "reordered": bool(reordered)}
    try:
        atomic_io.atomic_write_text(path, json.dumps(document, ensure_ascii=False, indent=2) + "\n")
    except (OSError, ValueError, TypeError):
        return False
    return True


def add_run(state_dir: Path, source_hash: str, run: dict) -> None:
    """시도 기록 하나를 붙인다. 파일을 읽지 못하면 기존 파일을 건드리지 않는다."""
    source_hash = _text(source_hash)
    if not source_hash or not isinstance(run, dict):
        return
    path = message_path(Path(state_dir), source_hash)
    document = _read(path)
    if document is None:
        return  # 억지로 새로 쓰다 원문을 잃는 쪽이 더 나쁘다
    runs = document.get("runs")
    document["runs"] = ([*runs] if isinstance(runs, list) else []) + [run]
    _write(path, document)


def recovery_state(state_dir: Path, source_hash: str) -> dict:
    """Return a copy of the durable stage checkpoint for one saved message."""

    document = load(Path(state_dir), source_hash)
    recovery = document.get("recovery") if isinstance(document, dict) else None
    if not isinstance(recovery, dict):
        return {}
    try:
        return json.loads(json.dumps(recovery, ensure_ascii=False))
    except (TypeError, ValueError):
        return {}


def save_recovery_stage(
    state_dir: Path,
    source_hash: str,
    stage: str,
    *,
    attempt_counts=_UNSET,
    analysis_input_text=_UNSET,
    summary_chunks=_UNSET,
    proposal=_UNSET,
    checked_actions=_UNSET,
    google_results=_UNSET,
    ai_reference_time=_UNSET,
    attachment_uploads=_UNSET,
    outputs_off=_UNSET,
) -> bool:
    """Atomically extend the existing message file with a resumable checkpoint.

    The message archive already contains the personal message.  Keeping the
    checkpoint in that same file avoids creating a second personal-data store.
    A missing, broken, or unwritable archive is never replaced.
    """

    source_hash = _text(source_hash)
    stage = _text(stage)
    if not source_hash or not _STAGE_RE.fullmatch(stage):
        return False
    path = message_path(Path(state_dir), source_hash)
    document = _read(path)
    if document is None:
        return False
    previous = document.get("recovery")
    recovery = dict(previous) if isinstance(previous, dict) else {}
    before = json.dumps(previous, ensure_ascii=False, sort_keys=True) if isinstance(previous, dict) else None
    recovery["stage"] = stage

    if attempt_counts is not _UNSET:
        if not isinstance(attempt_counts, dict):
            return False
        clean_counts = {}
        for key, value in attempt_counts.items():
            key = _text(key)
            if not _ATTEMPT_KEY_RE.fullmatch(key) or not isinstance(value, int) or not 0 <= value <= 3:
                return False
            clean_counts[key] = value
        recovery["attempt_counts"] = clean_counts
    for key, value in (
        ("analysis_input_text", analysis_input_text),
        ("summary_chunks", summary_chunks),
        ("proposal", proposal),
        ("checked_actions", checked_actions),
        ("google_results", google_results),
        ("ai_reference_time", ai_reference_time),
        # The Drive upload result of this message's files (DRIVE-ATT-01): a resumed run keeps what is settled in it
        # (a file in Drive, or a started upload, which is never sent again) and tries the other files again.
        ("attachment_uploads", attachment_uploads),
        # HOTKEY-OUT-01: the kinds that were turned off when this content was checked (display only).
        ("outputs_off", outputs_off),
    ):
        if value is not _UNSET:
            recovery[key] = value

    try:
        if before is not None and json.dumps(recovery, ensure_ascii=False, sort_keys=True) == before:
            return True   # the same checkpoint again (the helper's minute loop): nothing is written
    except (TypeError, ValueError):
        return False
    document["recovery"] = recovery
    try:
        atomic_io.atomic_write_text(
            path, json.dumps(document, ensure_ascii=False, indent=2) + "\n"
        )
    except (OSError, ValueError, TypeError):
        return False
    return True


# ---------- DUP-LAYOUT-01: the same note read in another Brity window ----------
# source_hash is made of the screen text joined by where its pieces stand on the screen, so the
# same note read in a maximized window, its own window ([새 창으로 보기]) or at another width has
# another source_hash (measured 2026-11-25: three window states, three hashes). A press whose hash
# this PC does not know is looked up here; on a match the press takes the saved message's
# source_hash, so nothing is analysed or registered again. source_hash itself never changes.
_NOTE_KEY_PREFIX = "note-1"
_SENT_KEY_RE = re.compile(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}")
_CHROME_LINES = frozenset({"쪽지"})   # the title bar of a note's own window (measured)
_HEAD_EXTRA_RE = re.compile(r"^(?:수신|첨부파일)(?:\s|$)|^[(\s]*\d[\d.,]*\s?(?:KB|MB|GB)[)\s]*$", re.IGNORECASE)
_LOOKUP_LOCK_SECONDS = 2.0


def _squeeze(text) -> str:
    return "".join(_text(text).split()).replace("\ufffc", "")


def note_key(note) -> str:
    """A digest of the note's sender, sent minute, title and body pieces in document order, "" when
    the screen did not tell the sender and the sent time (the message is then told by source_hash alone)."""
    if not isinstance(note, dict):
        return ""
    sender, sent = _squeeze(note.get("sender")), _text(note.get("sent"))
    if not sender or not _SENT_KEY_RE.fullmatch(sent):
        return ""
    body = _squeeze("".join(_text(leaf) for leaf in (note.get("leaves") or ())))
    joined = "\n".join([_NOTE_KEY_PREFIX, sender, sent, _squeeze(note.get("title")), body])
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()


def _format_text(formatted) -> str:
    try:
        return _squeeze("".join(_text(run.get("text")) for paragraph in formatted["paragraphs"] for run in paragraph))
    except (AttributeError, KeyError, TypeError):
        return ""


def _same_screen_text(text: str, note: dict) -> bool:
    """A record saved before note_key existed: its screen text holds this note's head line (the
    sender and the sent time, in any order on the line), and, apart from the lines that are no
    part of the note (the own window's title bar, 수신, the attachment rows), exactly the letters of
    this note's title and body, every body piece standing whole in one of its lines."""
    rows = [row for row in text.split("\n") if row.strip()]
    head = sorted((_text(note.get("sender")) + " " + _text(note.get("sent"))).split())
    at = next((index for index, row in enumerate(rows[:8]) if sorted(row.split()) == head), None)
    if at is None:
        return False
    rest = rows[at + 1:]
    while rest and _HEAD_EXTRA_RE.match(rest[0].strip()):
        rest.pop(0)
    leaves = [_text(leaf) for leaf in (note.get("leaves") or ())]
    mine = Counter(_squeeze(note.get("title")) + _squeeze("".join(leaves)))
    squeezed = [_squeeze(row) for row in rows]
    pieces = [_squeeze(piece) for leaf in leaves for piece in leaf.split("\n") if _squeeze(piece)]
    for before in (rows[:at], rows[1:at] if at and rows[0].strip() in _CHROME_LINES else None):
        if before is None:
            continue
        if Counter("".join(_squeeze(row) for row in before + rest)) == mine and all(
                any(piece in row for row in squeezed) for piece in pieces):
            return True
    return False


def same_note(document, record) -> bool:
    """True when the saved `document` is the note `record` read now, with the same files.

    - The files: the saved message's own source_hash is made again from its own screen text and
      the files of this press (attach_read fingerprints): a file that changed or is missing makes
      another message, as before ("첨부 내용이 바뀌면 다시 분석", 2026-07-16 design).
    - The note: the same note_key, or for an older record its screen text (_same_screen_text).
    - Where both reads kept the body in document order (the formatting), the same letters in it.
    Anything that cannot be told is False: the press is then a new message, as before.
    """
    from brity_bridge.message_parse import compute_source_hash

    note = getattr(record, "note", None)
    key = note_key(note)
    message = document.get("message") if isinstance(document, dict) else None
    if not key or not isinstance(message, dict) or not _FULL_HASH_RE.fullmatch(_text(document.get("source_hash"))):
        return False
    body = _text(message.get("plain_text")).partition("\n\n[첨부파일:")[0]
    fingerprints = tuple(getattr(record, "attachment_fingerprints", ()) or ())
    if compute_source_hash("", "", "\n".join([body, *fingerprints])) != document["source_hash"]:
        return False
    saved_key = _text(message.get("note_key"))
    if saved_key:
        if saved_key != key:
            return False
    elif not _same_screen_text(body, note):
        return False
    mine, theirs = _format_text(getattr(record, "formatted_body", None)), _format_text(message.get("formatted_body"))
    if mine and theirs:
        return mine == theirs
    # Without a body piece the head alone would tell too little.
    return bool(_squeeze("".join(_text(leaf) for leaf in note.get("leaves") or ())))


def same_note_hashes(state_dir: Path, record, owner: str | None = None) -> list[str]:
    """The source hashes of the saved messages of `owner` that are the note `record` read now.

    A record is written after its note was sent, so only files changed since the day before the sent
    time are opened, each under its own message lock (a read must never stand in the way of a save).
    Raises MessageOperationBusy when one cannot be read now: the press then stops, never registers twice.
    """
    note = getattr(record, "note", None)
    if not note_key(note):
        return []
    try:
        since = (datetime.strptime(_text(note["sent"]), "%Y-%m-%d %H:%M") - timedelta(days=1)).timestamp()
    except ValueError:
        return []
    found = []
    try:
        paths = sorted(path for path in messages_dir(Path(state_dir)).iterdir()
                       if path.suffix == ".json" and _FULL_HASH_RE.fullmatch(path.stem))
    except FileNotFoundError:
        return []
    except OSError as error:
        raise MessageOperationBusy("이 메시지는 다른 창에서 처리 중입니다.") from error
    for path in paths:
        if path.stem == _text(getattr(record, "source_hash", "")):
            continue
        try:
            if path.stat().st_mtime < since:
                continue
            with message_operation_lock(Path(state_dir), path.stem, timeout=_LOOKUP_LOCK_SECONDS):
                text = path.read_text(encoding="utf-8")
        except FileNotFoundError:
            continue   # removed since the listing: no saved message to match
        except OSError as error:
            # A lock or read error is "cannot tell", never "not the same note": skipping it could register
            # the note twice (DUP-LAYOUT-01 review 2026-11-26). The press stops as for a busy message.
            raise MessageOperationBusy("이 메시지는 다른 창에서 처리 중입니다.") from error
        if note["sent"] not in text:
            continue
        try:
            document = json.loads(text)
        except ValueError:
            continue
        if not isinstance(document, dict) or _text(document.get("source_hash")) != path.stem:
            continue
        if owner is not None and document.get("account_owner") != owner:
            continue
        if same_note(document, record):
            found.append(path.stem)
    return found
