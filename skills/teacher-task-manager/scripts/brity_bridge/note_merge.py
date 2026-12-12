"""NOTE-MERGE-01 (owner 2026-12-02 쪽지 통합): several saved notes become one note.

The teacher ticks two or more rows of the Home list and presses [통합]. The dashboard only asks (the plan
for the confirm window, then one request file, as [AI로 처음부터 다시 등록] does); the helper runs it in its own
press queue:

1. begin()   the merged note's own message file is written first (brity-bridge/messages/<merged hash>.json):
             the picked notes, the original notes in sending order ("leaves"), the combined text, and one
             row per Calendar event / Task the picked notes registered, to be removed.
2. remove_registered()   the server is asked to remove those items (the picked notes' own outbox entries name
             them; this PC never sends a Google ID). Each answer is saved at once. A result that is not
             "removed" or "not-found" stops the merge there (C7): nothing is sent again by itself, the saved
             rows say what is known, and a later run asks only for the rows that are not done.
3. the combined text is analysed and registered by the press's own run_capture_flow under the merged hash,
   so the duplicate record, the saved checked items and the server claims protect it as they protect a press.

Nothing of a picked note is changed or deleted on this PC: its message file, outbox entry, history entry and
capture rows stay as they are (evidence). The Home list hides a picked note once a capture row of the merged
note names it (`merged_from`), and the merged note is a new row at the time of the merge. A merged note can
be picked again with later notes; its originals then become originals of the new merged note.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import replace
from datetime import datetime
from pathlib import Path

from brity_bridge import atomic_io, capture_store, message_archive, paths
from brity_bridge.message_parse import MessageRecord

MERGE_SOURCE = "brity-merge"
TRIGGER = "merge"                 # the capture row's and the run's `trigger`
SOURCE_LABEL = "쪽지 통합"
MAX_LEAVES = 20
NUMBERS = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳"
REMOVED = frozenset({"removed", "not-found", "preserved"})          # nothing of this row is left to remove
_HASH_RE = re.compile(r"[0-9a-f]{64}")
_ATTACHMENT_SPLIT = "\n\n[첨부파일:"
_SENT_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})(?:\([^)]*\))?(?:\s+(\d{2}:\d{2}))?")
_HEAD_SENDER_RE = re.compile(r"^(.+?)\s+(\S+)\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})(?::\d{2})?$")
LEAD_LINE = ("※ 서로 이어지는 쪽지 {count}개를 보낸 차례대로 하나로 통합한 글입니다. "
             "뒤의 쪽지가 앞의 쪽지 내용을 고치거나 보태면 뒤의 내용을 따릅니다.")

# Why a merge is not started (shown as it is; C11: only what was checked).
TOO_FEW = "쪽지를 두 개 이상 골라 주세요."
TOO_MANY = f"한 번에 통합할 수 있는 쪽지는 {MAX_LEAVES}개까지예요."
NOT_LISTED = "목록에서 찾지 못한 쪽지가 있어요. 목록을 다시 연 뒤 골라 주세요."
BUSY = "지금 처리 중인 쪽지가 있어요. 끝난 뒤 다시 눌러 주세요."
UNSAVED = "원문이 저장되지 않은 쪽지는 통합할 수 없어요. 그 쪽지를 빼고 다시 골라 주세요."
UNREAD = "등록 기록을 읽지 못한 쪽지가 있어 통합하지 않았어요. 원인은 아직 확인하지 못했어요."
# Owner 2026-12-07: only the fact. The registration list has no way to settle such a line (REG-DUPKEY-01).
DECIDE_FIRST = "등록 결과를 확인하지 못한 항목이 있는 쪽지(상태 「확인 필요」)는 통합할 수 없어요."
# Older than 7 days: the note's registration list asks [보내기] / [보내지 않기] at its top.
OLD_FIRST = ("7일 넘게 등록하지 못한 쪽지가 있어요(상태 「확인 필요」). 그 쪽지를 열어 "
             "[등록내역 Calendar · Tasks]에서 지금 보낼지 고른 뒤 통합해 주세요.")
WAITING = "아직 등록을 기다리는 쪽지가 있어요(상태 「등록 대기」). 등록이 끝난 뒤 통합해 주세요."
UNFINISHED = ("통합을 끝내지 못한 쪽지가 있어요. 그 쪽지를 열어 [등록내역 Calendar · Tasks]의 "
              "[AI로 처음부터 다시 등록]으로 마친 뒤 통합해 주세요.")
HELPER_OFF = ("메신저 단축키 도우미가 꺼져 있어 통합하지 못했어요. "
              "Teacher Manager의 [기본 설정 → 동작 · 단축키 설정]에서 [메신저 단축키 다시 켜기]를 누른 뒤 다시 눌러 주세요.")
SIGNED_OUT = "로그인되어 있지 않아 앞서 등록한 일정과 할 일을 지우지 못했어요. 로그인한 뒤 다시 통합해 주세요."
QUEUED_TEXT = "통합할 쪽지를 받아두었어요"

_KIND_LABELS = {"calendar": "일정", "task": "할 일"}


# ---------- what a capture row of a merged note carries ----------

def row_fields(config_dir, source_hash: str) -> dict:
    """The fields pipeline._finish adds to every capture row of a merged note ({} for an ordinary note):
    `merged_from`, the picked notes the Home list hides, and `merge`, the counts its 처리 기록 sentence is
    made of. Read from the merged note's own record, so a later run of it (an AI retry in the background,
    [못 한 등록만 다시 보내기]) writes the same fields."""
    if not _HASH_RE.fullmatch(_text(source_hash)):
        return {}
    try:
        document = message_archive.load(paths.bridge_state_dir(Path(config_dir)), source_hash)
    except Exception:  # noqa: BLE001 - a record that cannot be read adds nothing
        return {}
    picked = picked_hashes(document)
    if not picked:
        return {}
    counts = removal_counts(document)
    return {"merged_from": picked,
            "merge": {"count": len(leaves(document)), "removed": counts["removed"], "left": counts["left"],
                      "not_found": counts["not_found"], "preserved": counts["preserved"]}}


# ---------- the saved record ----------

def merged_hash(leaf_hashes) -> str:
    joined = "tm-note-merge-1\n" + "\n".join(sorted({str(item) for item in leaf_hashes}))
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()


def merge_of(document) -> dict | None:
    """The `merge` part of a merged note's message file, or None for an ordinary note."""
    merge = document.get("merge") if isinstance(document, dict) else None
    if not isinstance(merge, dict) or not isinstance(merge.get("leaves"), list) or len(merge["leaves"]) < 2:
        return None
    if not all(isinstance(leaf, dict) and _HASH_RE.fullmatch(str(leaf.get("source_hash") or "")) for leaf in merge["leaves"]):
        return None
    return merge


def leaves(document) -> list[dict]:
    merge = merge_of(document)
    return [dict(leaf) for leaf in merge["leaves"]] if merge else []


def picked_hashes(document) -> list[str]:
    merge = merge_of(document)
    return [str(item) for item in (merge.get("picked") or ()) if _HASH_RE.fullmatch(str(item))] if merge else []


def number(index: int) -> str:
    return NUMBERS[index] if 0 <= index < len(NUMBERS) else f"({index + 1})"


def _text(value) -> str:
    return str(value or "")


def _one_line(value, limit: int) -> str:
    return " ".join(_text(value).split())[:limit]


def _sent_key(sent: str, fallback: str) -> str:
    found = _SENT_RE.search(_text(sent))
    if not found:
        return "9999-99-99 99:99 " + _text(fallback)
    return f"{found.group(1)}-{found.group(2)}-{found.group(3)} {found.group(4) or '99:99'} " + _text(fallback)


def short_sent(sent: str, now: datetime | None = None) -> str:
    """12/2 13:05 (with the year when it is not this year), "" when the record tells no sent time."""
    found = _SENT_RE.search(_text(sent))
    if not found:
        return ""
    now = now or datetime.now()
    text = f"{int(found.group(2))}/{int(found.group(3))}" + (f" {found.group(4)}" if found.group(4) else "")
    return text if int(found.group(1)) == now.year else f"{found.group(1)}/{text}"


def _leaf_of(source_hash: str, document: dict) -> dict:
    """One original note's short head values (no body text), from its own saved record."""
    from brity_bridge import structure_summary

    try:
        meta = structure_summary.header_meta(document)
    except Exception:  # noqa: BLE001 - a record whose head cannot be read still merges
        meta = {}
    message = document.get("message") if isinstance(document.get("message"), dict) else {}
    files = []
    for key in ("local_attachment_names", "attachment_names"):
        for name in message.get(key) or ():
            name = _text(name)
            if name and name != "첨부파일" and name not in files:
                files.append(name)
    return {
        "source_hash": source_hash,
        "title": _one_line(meta.get("title"), 100),
        "sender": _one_line(meta.get("sender"), 80),
        "sent": _one_line(meta.get("sent"), 32),
        "to": _one_line(meta.get("to"), 80),
        "seen": _one_line(message.get("first_seen"), 19),
        "files": files[:40],
    }


def _who(leaf: dict) -> str:
    return _text(leaf.get("sender")).split(" · ")[0].strip()


def merged_title(leaf_rows) -> str:
    rows = list(leaf_rows)
    first = _text(rows[0].get("title")) if rows else ""
    first = first or "제목 없는 쪽지"
    return f"{first} 외 {len(rows) - 1}건" if len(rows) > 1 else first


def header_meta(document) -> dict | None:
    """structure_summary.header_meta() of a merged note (None for an ordinary one): the first note's title
    with 외 n건, the first sender, the sent times from the first to the last note, and every file."""
    rows = leaves(document)
    if not rows:
        return None
    files = []
    for leaf in rows:
        for name in leaf.get("files") or ():
            if name not in files:
                files.append(name)
    first, last = _text(rows[0].get("sent")), _text(rows[-1].get("sent"))
    sent = first
    last_time = _SENT_RE.search(last)
    first_day = _SENT_RE.search(first)
    if first and last and last != first and last_time and first_day:
        same_day = last_time.group(0)[:10] == first_day.group(0)[:10]
        tail = (last_time.group(4) or "") if same_day else last
        sent = f"{first} ~ {tail}" if tail else first
    sent = f"{sent} (쪽지 {len(rows)}개)" if sent else f"쪽지 {len(rows)}개"
    message = document.get("message") if isinstance(document.get("message"), dict) else {}
    return {
        "title": merged_title(rows), "sender": _text(rows[0].get("sender")), "sent": sent,
        "sent_first": first, "to": _text(rows[0].get("to")), "files_size": "",
        "seen": _one_line(message.get("first_seen"), 16), "files": files[:40], "file_count": len(files),
        "files_note": "",
    }


def origin_lines(document, now: datetime | None = None) -> list[dict]:
    """The numbered lines under the merged note's title: ① 12/2 12:05 · 박상미 · 제목 · 첨부 1개."""
    lines = []
    for index, leaf in enumerate(leaves(document)):
        parts = [short_sent(leaf.get("sent"), now), _who(leaf), _text(leaf.get("title")),
                 f"첨부 {len(leaf.get('files') or ())}개" if leaf.get("files") else ""]
        lines.append({"no": number(index), "text": " · ".join(part for part in parts if part)})
    return lines


def file_origin(document, name: str) -> int:
    """The index of the original note a file came with, -1 when no original names it."""
    name = _text(name)
    squeezed = " ".join(name.split())
    for index, leaf in enumerate(leaves(document)):
        for known in leaf.get("files") or ():
            if known == name or " ".join(_text(known).split()) == squeezed:
                return index
    return -1


def hidden_hashes(rows) -> set[str]:
    """The notes that a capture row of a merged note names: the Home list shows the merged note instead."""
    hidden: set[str] = set()
    for row in rows:
        named = row.get("merged_from") if isinstance(row, dict) else None
        if isinstance(named, list):
            hidden.update(str(item) for item in named if isinstance(item, str) and _HASH_RE.fullmatch(item))
    return hidden


# ---------- the plan: what would be merged, and whether it can be ----------

def _refused(reason: str) -> dict:
    return {"ok": False, "reason": reason, "reason_code": "", "source_hash": "", "count": 0, "picks": []}


def plan(config_dir, hashes, client=None) -> dict:
    """What a press of [통합] on these rows would do:
    {"ok", "reason", "reason_code", "source_hash", "count", "picks": [{"title", "line"}], "picked", "leaves", "gates"}.
    From the records of this PC, and for a picked note whose registration another PC made (note_restore rule 4)
    from one read of the server of what is registered for it (note_restore.register_gate): `gates` holds that
    answer, which names the claims a merge removes for such a note. A read that fails refuses the merge."""
    from brity_bridge import analysis_retry, capture_view, note_files, note_restore, outbox, reregister

    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    picked = list(dict.fromkeys(str(item) for item in (hashes or ()) if _HASH_RE.fullmatch(str(item))))
    if len(picked) < 2:
        return _refused(TOO_FEW)
    if capture_view.ai_off_now(config_dir):
        return _refused(capture_view.AI_OFF_TEXT)   # AI-OFF-01: a merge analyses again; nothing is removed without an AI
    account = capture_view._session_account(config_dir)
    try:
        hidden = hidden_hashes(capture_store._capture_rows(state_dir))
    except OSError:
        return _refused(NOT_LISTED)
    rows: list[dict] = []
    for source_hash in picked:
        attempts = capture_store.read_board_attempts(state_dir, source_hash, "")
        if not attempts or source_hash in hidden:
            return _refused(NOT_LISTED)
        document, state = capture_view._message(state_dir, source_hash, account, wait=1.0)
        if state == "busy":
            return _refused(BUSY)
        message = document.get("message") if isinstance(document, dict) else None
        if state != "saved" or not isinstance(message, dict) or not _text(message.get("plain_text")).strip():
            return _refused(UNSAVED)
        try:
            if reregister.processing(config_dir, source_hash) or analysis_retry.waiting(config_dir, source_hash):
                return _refused(BUSY)
        except Exception:  # noqa: BLE001 - unsure whether it runs: not merged now
            return _refused(BUSY)
        _entry, delivery, unread = capture_view._delivery(config_dir, source_hash, account)
        if unread:
            return _refused(UNREAD)
        if delivery is not None:
            statuses = [_text(action.get("status")) for action in delivery.get("actions") or () if isinstance(action, dict)]
            unknown = any(status in outbox.UNRESOLVED for status in statuses)
            if delivery.get("old") or unknown:
                return _refused(DECIDE_FIRST if unknown else OLD_FIRST)
            if any(status not in outbox.TERMINAL and not (delivery.get("skipped") and status == "deferred")
                   for status in statuses):
                return _refused(WAITING)
        if merge_of(document):
            if attempts[-1].get("ok") is not True:
                return _refused(UNFINISHED)
            for leaf in leaves(document):
                # Every original note is read again at the merge: each has to be on this PC (its own, or taken
                # from its record in Drive). One that is not here is never merged from the saved text alone.
                _leaf_document, leaf_state = capture_view._message(state_dir, leaf["source_hash"], account, wait=1.0)
                if leaf_state == "busy":
                    return _refused(BUSY)
                if leaf_state != "saved":
                    return _refused(UNSAVED)
            rows.extend(leaves(document))
        else:
            rows.append(_leaf_of(source_hash, document))
    gates: dict = {}
    try:
        away = [source_hash for source_hash in picked if note_restore.elsewhere(config_dir, source_hash)]
    except Exception:  # noqa: BLE001 - whose registration it is cannot be read: nothing is removed
        return {**_refused(UNREAD), "reason_code": ""}
    if away:
        gates = note_restore.register_gate(config_dir, away, client)
        code = next((gate["code"] or note_restore.CODE_CHECK_FAILED for gate in gates.values() if gate["state"] == "off"), "")
        if code:
            return {**_refused(note_files.text(code)), "reason_code": code}
    unique: dict[str, dict] = {}
    for leaf in rows:
        unique.setdefault(leaf["source_hash"], leaf)
    ordered = sorted(unique.values(), key=lambda leaf: _sent_key(leaf.get("sent"), leaf.get("seen")))
    if len(ordered) < 2:
        return _refused(TOO_FEW)
    if len(ordered) > MAX_LEAVES:
        return _refused(TOO_MANY)
    now = datetime.now()
    picks = []
    for index, leaf in enumerate(ordered):
        parts = [_who(leaf), short_sent(leaf.get("sent"), now),
                 f"첨부 {len(leaf.get('files') or ())}개" if leaf.get("files") else "",
                 "첫 쪽지" if index == 0 else ""]
        picks.append({"title": _text(leaf.get("title")) or "제목 없는 쪽지", "line": " · ".join(part for part in parts if part)})
    return {"ok": True, "reason": "", "reason_code": "", "source_hash": merged_hash(leaf["source_hash"] for leaf in ordered),
            "count": len(ordered), "picks": picks, "picked": picked, "leaves": ordered, "gates": gates}


# ---------- begin: the merged note's own record, written before anything is removed ----------

# NOTE-MERGE-01 (owner 2026-12-03 「첨부를 다시 읽어. 그게 맞을거같아.」): at the merge every file of the picked
# notes is read again from the file saved on this PC, with today's readers in their order (READ-ORDER-01), so a
# file analysed before a reader existed (.odt before d75e9185) is in the merged analysis and summary. The saved
# text of the originals is not used for the files. Each file is read once (same content = one read).
FILE_FROM_LINE = "({no} 쪽지의 첨부파일)"
SAME_FILE_LINE = "({no} 쪽지의 첨부파일 「{name}」과 같은 파일이라 한 번만 읽었어요.)"
MEDIA_TEXT = "(파일 화면을 함께 읽음)"
MEDIA_GONE_TEXT = "(이 파일을 지금 이 컴퓨터에서 열지 못해 화면을 함께 읽지 못했어요.)"
READ_STATES = frozenset({"read", "media", "same"})
UNREAD_STATES = frozenset({"unread", "missing"})
# Why a file was not read, in the step codes structure_summary.unread_block() hands the AI (UNREAD-AI-01).
_BLOCKED_STEPS = {"too-large": "direct:too-big", "unreadable": "direct:broken", "temporary-read": "direct:locked",
                  "missing": "direct:missing"}
MISSING_NOTE = "이 컴퓨터에 저장된 첨부파일을 찾지 못해 다시 읽지 못했어요: {names}"
UNSUPPORTED_NOTE = "읽을 수 없는 첨부파일은 제외하고 처리했습니다: {names}"


def _leaf_file_names(message: dict) -> list[str]:
    names: list[str] = []
    for key in ("local_attachment_names", "attachment_names"):
        for name in message.get(key) or ():
            name = _text(name)
            if name and name != "첨부파일" and name not in names:
                names.append(name)
    return names


def _size_step(path: Path | None) -> str:
    try:
        return f"size:{path.stat().st_size}" if path is not None else "size:unknown"
    except OSError:
        return "size:unknown"


def _with_origin(block: str, no: str) -> str:
    """'[첨부파일: 이름]' head, then the line naming the original note, then the file's text. A picture's
    block keeps its head and "(파일 화면을 함께 읽음)" together (gemini_analyze looks for that pair) and
    the line naming the original note comes after it."""
    head, _sep, body = block.partition("\n")
    if body.strip() == MEDIA_TEXT:
        return f"{head}\n{MEDIA_TEXT}\n{FILE_FROM_LINE.format(no=no)}"
    return f"{head}\n{FILE_FROM_LINE.format(no=no)}\n{body}"


def reread_attachments(leaf_rows: list[dict], documents: dict[str, dict], download_dir: str = "",
                       mark_origin: bool = True) -> dict:
    """Read every file of the original notes again (NOTE-MERGE-01, 2026-12-03). Returns
    {"blocks": [...], "read": [...], "local": [...], "media": [...], "files": [row per file]}.

    A row: {"leaf", "name", "path", "state", "method", "ms", "steps"}; state is read | media (a picture or a
    scanned page, sent with the analysis from its file) | same (the same content as an earlier file) |
    unsupported | unread (nothing on this PC read it) | missing (the saved file is not on this PC; C11).
    Never raises for one file: a file that cannot be read is listed and the rest goes on.
    mark_origin=False: the files of one note read for that note itself (reanalyze, a note whose files were
    fetched from Drive): the blocks carry no "(① 쪽지의 첨부파일)" line."""
    from brity_bridge import attach_read

    blocks: list[str] = []
    read: list[str] = []
    local: list[str] = []
    media: list[str] = []
    files: list[dict] = []
    seen: dict[str, tuple[str, str]] = {}   # content fingerprint -> (number, name) of its first read
    for index, leaf in enumerate(leaf_rows):
        message = documents[leaf["source_hash"]].get("message") or {}
        folder = _text(message.get("attachment_dir")) or _text(download_dir)
        no = number(index)
        for name in _leaf_file_names(message):
            if name not in local:
                local.append(name)
            path = attach_read.find_attachment_file(Path(folder), name) if folder else None
            row = {"leaf": index, "name": name, "path": str(path) if path else "", "state": "", "method": "",
                   "ms": 0, "steps": ""}
            if path is None:
                row.update(state="missing", method="skipped:missing", steps=f"size:unknown;{_BLOCKED_STEPS['missing']}")
                files.append(row)
                continue
            try:
                fingerprint = attach_read._fingerprint(path)
            except OSError:
                fingerprint = ""
            if fingerprint and fingerprint in seen:
                first_no, first_name = seen[fingerprint]
                if first_name == name:
                    continue   # the same file again: read once, listed once
                row.update(state="same", method="same")
                blocks.append(f"[첨부파일: {name}]\n{SAME_FILE_LINE.format(no=first_no, name=first_name)}")
                if name not in read:
                    read.append(name)
                files.append(row)
                continue
            try:
                bundle = attach_read.prepare_resolved_attachment_bundle((path,))
            except attach_read.AttachmentBlocked as error:
                row.update(state="unread", method="skipped:" + _text(error.reason or "unreadable"),
                           steps=f"{_size_step(path)};{_BLOCKED_STEPS.get(error.reason, 'direct:failed')}")
                if error.reads:
                    row["ms"] = int(error.reads[-1][1])
                files.append(row)
                continue
            except Exception:  # noqa: BLE001 - one file never stops the merge
                row.update(state="unread", method="skipped:unreadable", steps=f"{_size_step(path)};direct:failed")
                files.append(row)
                continue
            if bundle.reads:
                row["method"], row["ms"] = _text(bundle.reads[0][0]), int(bundle.reads[0][1])
            if bundle.names:
                if fingerprint:
                    seen[fingerprint] = (no, name)
                row["state"] = "media" if bundle.media_parts else "read"
                blocks.append(_with_origin(bundle.block, no) if mark_origin else bundle.block)
                if name not in read:
                    read.append(name)
                if bundle.media_parts and name not in media:
                    media.append(name)
            elif bundle.unread_names:
                row.update(state="unread", steps=_text(bundle.read_steps[0] if bundle.read_steps else ""))
            else:
                row["state"] = "unsupported"
            files.append(row)
    return {"blocks": blocks, "read": read, "local": local, "media": media, "files": files}


def _combined_text(leaf_rows: list[dict], documents: dict[str, dict],
                   download_dir: str = "") -> tuple[str, list[str], list[str], dict]:
    """(plain text, the file names the analysis read, the file names on this PC, what reread_attachments()
    found) of the merged note. The files' text is read again now; the originals' saved file text is not used."""
    count = len(leaf_rows)
    first_main = _text((documents[leaf_rows[0]["source_hash"]].get("message") or {}).get("plain_text")).partition(_ATTACHMENT_SPLIT)[0]
    sender_row = next((row.strip() for row in first_main.split("\n")[:4] if _HEAD_SENDER_RE.match(row.strip())), "")
    rows = [merged_title(leaf_rows), sender_row or f"통합 쪽지 {count}개", LEAD_LINE.format(count=count)]
    for index, leaf in enumerate(leaf_rows):
        message = documents[leaf["source_hash"]].get("message") or {}
        main = _text(message.get("plain_text")).partition(_ATTACHMENT_SPLIT)[0]
        rows.extend(["", f"{number(index)} 쪽지", main.strip("\n")])
    found = reread_attachments(leaf_rows, documents, download_dir)
    attached = "".join("\n\n" + block.rstrip("\n") for block in found["blocks"])
    return "\n".join(rows) + attached, found["read"], found["local"], found


def reread_note(document) -> str:
    """The lines a merge press adds to its result for files it did not read (as a hotkey press does for an
    unsupported file; a file nothing on this PC opened has its own line from pipeline._finish). "" when none."""
    merge = merge_of(document) or {}
    rows = [row for row in merge.get("files") or () if isinstance(row, dict)]
    lines = []
    for state, text in (("missing", MISSING_NOTE), ("unsupported", UNSUPPORTED_NOTE)):
        names = list(dict.fromkeys(_text(row.get("name")) for row in rows if row.get("state") == state and _text(row.get("name"))))
        if names:
            lines.append(text.format(names=", ".join(names)))
    return "\n".join(lines)


def _removal_rows(config_dir: Path, picked: list[str], gates: dict | None = None) -> list[dict]:
    """One row per Calendar event / Task the picked notes registered: from their own outbox entries, and for a
    note whose registration another PC made (no entry here) from the claims the server listed as registered in
    the plan's read (`gates`, note_restore.register_gate). `elsewhere` marks such a row: this PC did not register
    that item; the server finds it by its claim."""
    from brity_bridge import note_restore, outbox

    rows = []
    for source_hash in picked:
        entry = outbox.read_entry(config_dir, source_hash)
        if not isinstance(entry, dict):
            gate = (gates or {}).get(source_hash)
            if isinstance(gate, dict) and gate.get("state") == "ok":
                for found in note_restore.removal_actions(config_dir, source_hash, gate):
                    rows.append({"source_hash": source_hash, "action_key": found["action_key"], "kind": found["kind"],
                                 "google_target_id": found["google_target_id"], "title": _one_line(found["title"], 200),
                                 "status": "pending", "at": "", "elsewhere": True})
            continue
        results = {r.get("actionKey"): r for r in entry.get("results") or () if isinstance(r, dict)}
        for action in entry.get("actions") or ():
            if not isinstance(action, dict) or action.get("kind") not in _KIND_LABELS:
                continue
            result = results.get(action.get("actionKey")) or {}
            if result.get("status") not in {"created", "duplicate"}:
                continue
            payload = action.get("payload") if isinstance(action.get("payload"), dict) else {}
            rows.append({
                "source_hash": source_hash, "action_key": _text(action.get("actionKey")), "kind": action["kind"],
                "google_target_id": _text(action.get("googleTargetId")),
                "title": _one_line(payload.get("summary") or payload.get("title"), 200), "status": "pending", "at": "",
            })
    return rows


def _write(state_dir: Path, source_hash: str, document: dict) -> None:
    atomic_io.atomic_write_text(message_archive.message_path(state_dir, source_hash),
                                json.dumps(document, ensure_ascii=False, indent=2) + "\n")


def begin(config_dir, planned: dict, download_dir: str = "") -> dict:
    """Write the merged note's message file (once; a later run of the same merge keeps the first one, and
    with it every removal result saved so far). Returns the saved document. Raises OSError when it cannot
    be written: nothing is removed without this record."""
    from brity_bridge import account_sessions, capture_view

    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    merged = planned["source_hash"]
    existing = message_archive.load(state_dir, merged)
    if merge_of(existing):
        return existing
    account = capture_view._session_account(config_dir)
    documents = {}
    for leaf in planned["leaves"]:
        document, state = capture_view._message(state_dir, leaf["source_hash"], account, wait=2.0)
        if state != "saved":
            raise OSError("an original note cannot be read")
        documents[leaf["source_hash"]] = document
    plain, read_names, local_names, found = _combined_text(planned["leaves"], documents, download_dir)
    now = datetime.now().strftime(message_archive.TIME_FORMAT)
    folders = [_text((documents[leaf["source_hash"]].get("message") or {}).get("attachment_dir")) for leaf in planned["leaves"]]
    document = {
        "record_version": message_archive.RECORD_VERSION,
        "source_hash": merged,
        "message": {
            "first_seen": now, "sender": "", "sent_at": "", "plain_text": plain, "html": "",
            "attachment_names": read_names, "local_attachment_names": local_names,
            "media_part_names": list(found["media"]),
            "attachment_dir": next((folder for folder in folders if folder), _text(download_dir)),
        },
        "merge": {
            "version": 1, "at": now, "picked": list(planned["picked"]),
            "leaves": [dict(leaf) for leaf in planned["leaves"]],
            "removals": _removal_rows(config_dir, list(planned["picked"]), planned.get("gates")),
            # What reading the files again at the merge found, one row per file (2026-12-03). No file text.
            "files": found["files"],
        },
        "runs": [],
    }
    session = account_sessions.read_state(config_dir)
    if session.get("managed"):
        document["account_owner"] = session.get("account")
    _write(state_dir, merged, document)
    saved = message_archive.load(state_dir, merged)
    if not merge_of(saved):
        raise OSError("the merged note was not saved")
    return saved


# ---------- remove what the picked notes registered ----------

def removal_counts(document) -> dict:
    """{"removed": {"calendar": n, "task": n}, "left": n, "total": n} of the saved removal rows."""
    merge = merge_of(document) or {}
    rows = [row for row in merge.get("removals") or () if isinstance(row, dict)]
    removed = {kind: sum(1 for row in rows if row.get("kind") == kind and row.get("status") == "removed") for kind in _KIND_LABELS}
    return {"removed": removed, "left": sum(1 for row in rows if row.get("status") not in REMOVED),
            "not_found": sum(1 for row in rows if row.get("status") == "not-found"),
            "preserved": sum(1 for row in rows if row.get("status") == "preserved"), "total": len(rows)}


def _save_removals(state_dir: Path, merged: str, rows: list[dict]) -> bool:
    document = message_archive.load(state_dir, merged)
    if not merge_of(document):
        return False
    document["merge"]["removals"] = rows
    try:
        _write(state_dir, merged, document)
    except (OSError, ValueError, TypeError):
        return False
    return True


def _removal_batches(rows, limit):
    for source in dict.fromkeys(row["source_hash"] for row in rows):
        group = [row for row in rows if row["source_hash"] == source]
        for offset in range(0, len(group), limit):
            yield source, group[offset:offset + limit]


def _check_calendar_owners(config_dir, todo, client):
    """Read every Calendar claim before the first deletion. A duplicate of another note's
    confirmed event is not a removal target. Absent or ambiguous evidence stops the merge."""
    from brity_bridge import outbox

    calendar = [row for row in todo if row["kind"] == "calendar"]
    for source, group in _removal_batches(calendar, outbox.REGISTRATION_BATCH):
        entry = outbox.read_entry(config_dir, source) or {}
        subject = _text(entry.get("subjectKey")) or client.subject_key
        if not subject or subject != client.subject_key:
            return False
        results = {item["actionKey"]: item for item in entry.get("results", [])}
        keys = [outbox.server_claim_key(subject, source, {"kind": "calendar", "googleTargetId": row["google_target_id"],
                                                       "actionKey": row["action_key"]}) for row in group]
        reply = client.data_call("/v1/data/registrations", {"status": keys, "capture": {"sourceHash": source},
                                                           "expected": {"subjectKey": subject}})
        if reply.status != 200 or not isinstance(reply.body, dict) or not isinstance(reply.body.get("claims"), list):
            return False
        claims = {item["claimKey"]: item for item in reply.body["claims"]}
        if set(claims) != set(keys) or len(claims) != len(reply.body["claims"]):
            return False
        for key, row in zip(keys, group):
            claim = claims[key]
            if claim.get("phase") == "REMOVED" and claim.get("removedHow") in ("gone", "removed"):
                row["status"] = "not-found" if claim["removedHow"] == "gone" else "removed"
                continue
            if claim.get("phase") != "CONFIRMED_RESULT" or not claim.get("googleId"):
                return False
            local = results.get(row["action_key"], {})
            if local.get("googleId") and local["googleId"] != claim["googleId"]:
                return False
            if claim.get("ownership") == "other" and local.get("status") == "duplicate" and row["status"] == "pending":
                row["status"] = "preserved"
                continue
            attempt = claim.get("attempt")
            if claim.get("ownership") != "owned" or type(attempt) is not int or attempt < 0:
                return False
            if row.get("attempt", attempt) != attempt:
                return False
            row["attempt"] = attempt
    return True


def remove_registered(config_dir, merged: str, client=None) -> dict:
    """Ask the server to remove every row that is not done yet. Returns
    {"done": bool, "sent": bool, "signed_out": bool, "saved": bool, **removal_counts}.

    Before a group is asked its rows are saved as "asked"; an answer that does not come leaves them so
    (unknown). A row that is "removed" or "not-found" is never asked again. Nothing here retries."""
    from brity_bridge import outbox

    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    document = message_archive.load(state_dir, merged)
    merge = merge_of(document)
    if (not merge or not isinstance(merge.get("removals"), list)
            or not all(isinstance(row, dict) for row in merge["removals"])):
        return {"done": False, "sent": False, "signed_out": False, "saved": False, **removal_counts(document)}
    rows = [dict(row) for row in merge.get("removals") or () if isinstance(row, dict)]
    todo = [row for row in rows if row.get("status") not in REMOVED]
    # A resumed merge may predate the guard in plan(). Check the picked entries again
    # even when the merge has no remaining removals and is about to register new items.
    picked = set(picked_hashes(document))
    try:
        if not picked or any(row["source_hash"] not in picked for row in todo):
            raise ValueError("merge source")
        for source in picked | {merged}:
            entry = outbox.read_entry(config_dir, source)
            if entry and any(item["status"] in outbox.UNRESOLVED for item in entry["results"]):
                return {"done": False, "sent": False, "signed_out": False, "saved": True,
                        "stop": DECIDE_FIRST, **removal_counts(document)}
    except (OSError, ValueError, KeyError, TypeError):
        return {"done": False, "sent": False, "signed_out": False, "saved": True,
                "stop": UNREAD, **removal_counts(document)}
    if not todo:
        return {"done": True, "sent": False, "signed_out": False, "saved": True, **removal_counts(document)}
    try:
        client = client or outbox.helper_for_folder(config_dir)
    except Exception:  # noqa: BLE001 - no session: nothing is sent
        client = None
    if client is None:
        return {"done": False, "sent": False, "signed_out": True, "saved": True, **removal_counts(document)}
    try:
        verified = _check_calendar_owners(config_dir, todo, client)
    except Exception:  # noqa: BLE001 - failed read, unsupported server or unreadable local evidence
        verified = False
    if not verified:
        return {"done": False, "sent": False, "signed_out": False, "saved": True,
                "stop": "어느 쪽지에서 등록했는지 확인할 수 없어 중단했어요.", **removal_counts(document)}
    if rows != merge.get("removals") and not _save_removals(state_dir, merged, rows):
        return {"done": False, "sent": False, "signed_out": False, "saved": False, **removal_counts(document)}
    sent = False
    saved = True
    todo = [row for row in todo if row.get("status") not in REMOVED]
    for source_hash, group in _removal_batches(todo, outbox.REGISTRATION_BATCH):
        entry = outbox.read_entry(config_dir, source_hash) or {}
        stamp = datetime.now().strftime(message_archive.TIME_FORMAT)
        for row in group:
            row.update(status="asked", at=stamp)
        if not _save_removals(state_dir, merged, rows):   # write-ahead: never ask without the record
            saved = False
            break
        sent = True
        try:
            reply = client.data_call("/v1/data/registrations", {
                "remove": {"actions": [{"kind": row["kind"], "actionKey": row["action_key"],
                                        "googleTargetId": row["google_target_id"],
                                        **({"attempt": row["attempt"]} if "attempt" in row else {})} for row in group]},
                "capture": {"sourceHash": source_hash},
                "expected": {"subjectKey": _text(entry.get("subjectKey")) or client.subject_key},
            })
        except Exception:  # noqa: BLE001 - the request may have reached the server: the rows stay "asked"
            reply = None
        answered = {}
        if reply is not None and reply.status == 200 and isinstance(reply.body, dict) and isinstance(reply.body.get("removed"), list):
            for item in reply.body["removed"]:
                key = item.get("actionKey") if isinstance(item, dict) else None
                if isinstance(key, str):
                    answered[key] = item if key not in answered else {"status": "unknown"}
        elif reply is not None and not getattr(reply, "sent", True):
            answered = {row["action_key"]: {"status": "deferred"} for row in group}   # proved: nothing reached the server
        stamp = datetime.now().strftime(message_archive.TIME_FORMAT)
        for row in group:
            result = answered.get(row["action_key"])
            status = _text(result.get("status")) if isinstance(result, dict) else ""
            if status == "removed" and result.get("how") == "gone":
                status = "not-found"
            if status not in {"removed", "not-found", "deferred", "rejected", "refused", "unsettled", "in-progress"}:
                status = "unknown"
            row.update(status=status, at=stamp)
            code = _text(result.get("code")) if isinstance(result, dict) else ""
            if re.fullmatch(r"[A-Z_]{1,60}", code):
                row["code"] = code
            else:
                row.pop("code", None)
        saved = _save_removals(state_dir, merged, rows) and saved
        if not saved or any(row.get("status") not in REMOVED for row in group):
            break   # stop at the first note that is not done: the rest is not asked in this run
    document = message_archive.load(state_dir, merged)
    counts = removal_counts(document)
    saved = saved and bool(merge_of(document)) and counts["total"] == len(rows)
    return {"done": saved and counts["left"] == 0, "sent": sent, "signed_out": False, "saved": saved, **counts}


def removal_stop_text(outcome: dict, document, listed: bool = True) -> tuple[str, str]:
    """(reason, summary) for a merge that stopped while removing (C7, C11): only what the saved rows say.
    listed: the stop is shown as a row of the merged note (its own button goes on); else the picked rows are
    still in the list and [통합] is pressed again."""
    merge = merge_of(document) or {}
    rows = [row for row in merge.get("removals") or () if isinstance(row, dict)]
    states = {_text(row.get("status")) for row in rows if row.get("status") not in REMOVED}
    summary = "기존 등록 내역을 확인하던 중 쪽지 통합을 멈췄어요."
    parts = []
    groups = (
        ({"removed"}, "{count}건을 삭제했어요."),
        ({"not-found"}, "{count}건은 이미 없었어요."),
        ({"preserved"}, "다른 쪽지에서 등록한 {count}건은 그대로 뒀어요."),
        ({"pending", "deferred", "unsettled"}, "{count}건은 아직 삭제를 요청하지 않았어요."),
        ({"rejected", "refused"}, "{count}건은 삭제 요청이 거절됐어요."),
    )
    unknown = len(rows)
    for statuses, label in groups:
        count = sum(row.get("status") in statuses for row in rows)
        if count:
            parts.append(label.format(count=count))
            unknown -= count
    if unknown:
        parts.append("{count}건은 삭제됐는지 확인하지 못했어요.".format(count=unknown))
    tail = " " + " ".join(parts) if parts else ""
    again = (" 이 쪽지의 [등록내역 Calendar · Tasks]에서 [AI로 처음부터 다시 등록]을 누르면 남은 것부터 이어서 해요."
             if listed else " 같은 쪽지를 다시 골라 쪽지 목록의 [더보기] → [통합]을 누르면 이어서 해요.")
    if outcome.get("stop"):
        return outcome["stop"] + tail, summary
    if not outcome.get("saved", True):
        return "이 PC에 통합 내역을 저장하지 못해 중단했어요." + tail, summary
    if outcome.get("signed_out") and not unknown:
        return SIGNED_OUT + tail, summary
    if unknown:
        return ("앞서 등록한 일정·할 일을 지웠는지 결과를 확인하지 못해 멈췄어요. 새로 등록하지 않았고, 자동으로 다시 보내지 않아요."
                + tail + again), summary
    if "unsettled" in states:
        return ("앞서 등록한 항목 가운데 등록 결과가 아직 확정되지 않은 것이 있어 지우지 않고 멈췄어요." + tail + again), summary
    if states & {"rejected", "refused"}:
        if any(row.get("code") == "REGISTRATION_NOT_OURS" for row in rows):
            return "어느 쪽지에서 등록했는지 확인할 수 없어 중단했어요." + tail, summary
        permission = any(row.get("code") == "GOOGLE_PERMISSION_REQUIRED" for row in rows)
        return (("Google 권한이 없어 앞서 등록한 항목을 지우지 못했어요. [기본 설정 → Google 계정 로그인]에서 권한을 다시 승인한 뒤 이어서 해 주세요."
                 if permission else "Google이 앞서 등록한 항목을 지우는 것을 받아들이지 않아 멈췄어요.") + tail + again), summary
    return ("앞서 등록한 일정·할 일을 지금 지우지 못해 멈췄어요. 원인은 아직 확인하지 못했어요." + tail + again), summary


def history_text(merge_facts, row: dict) -> tuple[str, str]:
    """(summary, reason) of a 처리 기록 row of a merged note that ended well:
    쪽지 N개를 통합함 — 앞서 등록한 일정 a건·할 일 b건을 지우고, 통합한 일정 c건을 새로 등록했어요."""
    facts = merge_facts if isinstance(merge_facts, dict) else {}
    count = int(facts.get("count") or 0)
    removed = facts.get("removed") if isinstance(facts.get("removed"), dict) else {}
    gone = "·".join(f"{label} {int(removed.get(kind) or 0)}건" for kind, label in _KIND_LABELS.items() if removed.get(kind))
    made_counts = {kind: 0 for kind in _KIND_LABELS}
    for item in row.get("items") or ():
        if isinstance(item, dict) and item.get("kind") in made_counts and item.get("result") in {"created", "duplicate"}:
            made_counts[item["kind"]] += 1
    made = "·".join(f"{label} {made_counts[kind]}건" for kind, label in _KIND_LABELS.items() if made_counts[kind])
    first = f"앞서 등록한 {gone}을 지우고, " if gone else "앞서 등록한 일정·할 일은 없었고, "
    if facts.get("not_found") or facts.get("preserved"):
        parts = [label.format(count=int(facts[key])) for key, label in
                 (("not_found", "{count}건은 이미 없었어요."), ("preserved", "다른 쪽지에서 등록한 {count}건은 그대로 뒀어요.")) if facts.get(key)]
        first = " ".join(parts) + " " + (first if gone else "")
    second = f"통합한 {made}을 새로 등록했어요." if made else "통합한 내용에는 새로 등록할 일정·할 일이 없었어요."
    return f"쪽지 {count}개를 통합함", first + second


# ---------- the record the analysis and the registration run on ----------

def own_keys(actions, source_hash: str) -> list:
    """Every item of a merged note gets a key of its own (the merged hash is part of it), so a merged item
    never meets the server claim of the item it replaces, whatever its date and title are."""
    tail = f"|merge:{_text(source_hash)[:16]}"
    return [action if _text(getattr(action, "action_key", "")).endswith(tail)
            else replace(action, action_key=f"{action.action_key}{tail}") for action in actions]


def build_record(config_dir, merged: str) -> MessageRecord:
    """The MessageRecord of a saved merged note. The text is the saved combined text (the same on every
    run). A merge saved with its files read again (merge["files"], 2026-12-03) also sends the pictures and
    scanned pages again from their files; an older merge sends none."""
    state_dir = paths.bridge_state_dir(Path(config_dir))
    document = message_archive.load(state_dir, merged)
    if not merge_of(document):
        raise ValueError("not a merged note")
    message = document["message"]
    local = tuple(_text(name) for name in message.get("local_attachment_names") or () if _text(name))
    read = tuple(_text(name) for name in message.get("attachment_names") or () if _text(name))
    files = document["merge"].get("files")
    if isinstance(files, list):
        return _record_of_reread(merged, message, local, read, [row for row in files if isinstance(row, dict)])
    unread: list[str] = []
    for leaf in leaves(document):
        source = capture_store.files_attempt(capture_store.read_board_attempts(state_dir, leaf["source_hash"], ""))
        for name in (source or {}).get("attachment_unread_names") or ():
            if _text(name) in local and _text(name) not in read and _text(name) not in unread:
                unread.append(_text(name))
    return MessageRecord(
        source=MERGE_SOURCE, sender="", sent_at="", plain_text=_text(message.get("plain_text")), html="",
        source_hash=merged, attachment_count=len(local) or len(read), attachment_names=read,
        local_attachment_names=local, unread_attachment_names=tuple(unread),
    )


def _record_of_reread(merged: str, message: dict, local: tuple, read: tuple, files: list[dict]) -> MessageRecord:
    """build_record() of a merge whose files were read again at the merge: the reads and the facts of the
    files left out per file name (for the log, the record and UNREAD-AI-01), and the pictures from their files."""
    from brity_bridge import attach_read

    plain = _text(message.get("plain_text"))
    read_list = list(read)
    by_name: dict[str, dict] = {}
    for row in files:
        by_name.setdefault(_text(row.get("name")), row)
    media_parts = []
    gone: dict[str, str] = {}
    for row in files:
        if row.get("state") != "media":
            continue
        name = _text(row.get("name"))
        part = None
        try:
            result = attach_read.read_attachment(Path(_text(row.get("path"))))
            part = result.media if result.ok else None
        except Exception:  # noqa: BLE001 - a file that cannot be opened now is said so below
            part = None
        if part is not None:
            media_parts.append(part)
            continue
        plain = plain.replace(f"[첨부파일: {name}]\n{MEDIA_TEXT}\n", f"[첨부파일: {name}]\n{MEDIA_GONE_TEXT}\n")
        if name in read_list:
            read_list.remove(name)
        gone[name] = f"size:unknown;{_BLOCKED_STEPS['missing']}"
    unread = [name for name in local if name not in read_list
              and (name in gone or by_name.get(name, {}).get("state") in UNREAD_STATES)]
    reads, steps = [], []
    for name in local:
        row = by_name.get(name, {})
        method = _text(row.get("method")) or ("same" if row.get("state") == "same" else "")
        try:
            elapsed = max(0, int(row.get("ms") or 0))
        except (TypeError, ValueError):
            elapsed = 0
        reads.append(("skipped:missing" if name in gone else method, elapsed))
        steps.append(gone.get(name) or (_text(row.get("steps")) if name in unread else ""))
    return MessageRecord(
        source=MERGE_SOURCE, sender="", sent_at="", plain_text=plain, html="",
        source_hash=merged, attachment_count=len(local) or len(read_list), attachment_names=tuple(read_list),
        media_parts=tuple(media_parts), local_attachment_names=local, unread_attachment_names=tuple(unread),
        attachment_reads=tuple(reads), attachment_read_steps=tuple(steps),
    )


def drive_notes(config_dir, document, base: dict) -> dict:
    """DRIVE-META-01 for a merged note: each file carries its own original note's details, the 통합 쪽지
    marker and the titles of the other merged notes. {"files": {file name: note}} beside the merged note's own."""
    rows = leaves(document)
    if not rows:
        return base
    by_name: dict[str, dict] = {}
    for index, leaf in enumerate(rows):
        own = {key: _one_line(leaf.get(key), limit)
               for key, limit in (("title", 100), ("sender", 80), ("sent", 32), ("to", 80), ("seen", 16))}
        own = {key: value for key, value in own.items() if value}
        own["id"] = leaf["source_hash"]
        own["merged"] = True
        own["others"] = [_text(other.get("title"))[:100] for at, other in enumerate(rows) if at != index and _text(other.get("title"))][:12]
        for name in leaf.get("files") or ():
            by_name.setdefault(name, own)
    return {**base, "merged": True, "others": [], "files": by_name}
