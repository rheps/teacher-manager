"""The attachment files of a note this PC took from another PC, fetched when an operation needs them
(design: docs/superpowers/specs/2026-12-06-account-settings-and-notes-sync-design.en.md §3.5, owner decision D4).

A note taken from its Drive record (note_restore) has no file on this PC: its message has no `attachment_dir` and
no `local_attachment_names`, and its files open from Drive. [다시 분석], [AI로 처음부터 다시 등록] and [통합] read
the files again, so they fetch them first, here. Nothing is fetched in the background, at restore time or for
merely opening a file.

THE RULES

1. Where the bytes come from. `POST /v1/data/brity-files/download {note, key, offset, length}`: the server finds
   the file in the teacher's own Drive from the note's claim (this PC never sends a Drive file id) and hands a
   range of at most 8 MiB on. The bytes pass through the server and are not kept there. `key` is the SHA-256 the
   upload used; the server does not check it, this PC does.
2. Where they go. `brity-bridge/note-files/<source_hash>/<name>.part`, range after range. A cut transfer leaves
   the part file; the next press goes on from its size. When the size the server named is there, the SHA-256 of
   the part file is compared with `key`: equal, it is renamed to `<name>`; different, it is deleted, the file is
   `changed` (FILE_CHANGED) and it is not asked again by itself.
3. What a failure does. A file that is not in Drive any more (404), larger than 50 MB (413) or changed is that
   file's own final answer: the others are still fetched. Anything that says nothing about the file (no answer
   after the tries of a safe read, a 503, a 429, a short body, sign-out, missing permission) stops the fetch of
   this press; nothing is tried again by itself and the part files stay.
4. After every file of the note has its final answer the message gets `attachment_dir` (this folder) and
   `local_attachment_names` (the names, in the record's order), under the message's own lock. From then on every
   existing reader treats the note as one whose files are on this PC. Both fields are this PC's own and are no
   part of the note's record (note_drive._LOCAL_MESSAGE_FIELDS), so setting them is no change of the note.
5. Fetched files are never deleted by themselves (they are what the note was read from here, C7).
6. Nothing of a file is logged: the note's first letters, a count, sizes and codes only.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
from datetime import datetime
from pathlib import Path

from brity_bridge import atomic_io, drive_attachments, message_archive, note_drive, paths
from brity_bridge.message_operation import MessageOperationBusy, message_operation_lock

FEATURE = "brity-file-download"
ROUTE = "/v1/data/brity-files/download"
RANGE_BYTES = 8 * 1024 * 1024
MAX_BYTES = 50 * 1024 * 1024          # the upload's own limit (drive_attachments), the server's FILE_TOO_LARGE
CALL_SECONDS = 150.0                  # one range with the tries of a safe read
RUN_FRESH = 900.0                     # a "running" mark older than this is not believed
_HASH_RE = re.compile(r"^[0-9a-f]{64}$")
_NAME_BAD_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f\x7f]')
_RESERVED = frozenset({"con", "prn", "aux", "nul", *(f"com{n}" for n in range(1, 10)), *(f"lpt{n}" for n in range(1, 10))})

# A file's final answers and the string of the catalogue each is told with
# (docs/superpowers/specs/2026-12-06-account-sync-strings.ko.md; the Korean is copied from it letter for letter).
FILE_READY = "ready"
FILE_CODES = {"absent": "NOTE_FILE_ABSENT", "too-large": "NOTE_FILE_TOO_LARGE", "changed": "NOTE_FILE_CHANGED"}
STOP_CODES = {"drive": "NOTE_FILES_DRIVE_UNAVAILABLE", "rate": "NOTE_FILES_RATE_LIMITED", "stopped": "NOTE_FILES_STOPPED"}
TEXTS = {
    "NOTE_FILES_FETCHING": "Google Drive에서 첨부파일 내려받는 중 ({done}/{total})",
    "NOTE_FILES_STOPPED": "첨부파일을 내려받지 못했어요. [더보기] → [다시 분석]을 다시 누르면 멈춘 곳부터 이어서 내려받아요.",
    "NOTE_FILES_DRIVE_UNAVAILABLE": "Google Drive가 응답하지 않아 첨부파일 내려받기를 멈췄어요. [더보기] → [다시 분석]을 다시 누르면 멈춘 곳부터 이어서 내려받아요.",
    "NOTE_FILES_RATE_LIMITED": "짧은 시간에 내려받기 요청이 너무 많아 첨부파일 내려받기를 멈췄어요. 잠시 뒤 [더보기] → [다시 분석]을 다시 눌러 주세요.",
    "NOTE_FILE_ABSENT": "이 파일이 쪽지의 Google Drive 폴더에 더 이상 없어서 다시 읽지 않았어요.",
    "NOTE_FILE_TOO_LARGE": "이 파일은 50MB보다 커서 내려받지 않았고, 다시 읽지도 않았어요.",
    "NOTE_FILE_CHANGED": "Google Drive에 있는 파일이 이 쪽지를 처리할 때의 파일과 달라서 쓰지 않았어요.",
    "NOTE_CHECK_FAILED": "이 쪽지가 다른 컴퓨터에서 바뀌었는지 확인하지 못해 아무것도 시작하지 않았어요. 잠시 뒤 다시 눌러 주세요.",
    "NOTE_UPDATED_FROM_OTHER": "다른 컴퓨터에서 바꾼 내용을 이 쪽지에 반영했어요.",
    "NOTE_CHECKING_LINE": "이 쪽지가 다른 컴퓨터에서 바뀌었는지 확인 중…",
    "NOTE_UNSETTLED_ELSEWHERE": "이 쪽지를 처리한 컴퓨터에서 등록이 아직 끝나지 않았어요. 그 컴퓨터에서 먼저 끝내 주세요.",
    "NOTE_REGISTER_ELSEWHERE": "지금은 이 쪽지를 처리한 컴퓨터에서만 다시 등록하거나 통합할 수 있어요.",
}
# Sentences added to the catalogue after TEXTS was written (same file, rows marked W9b); the Korean is copied
# from it letter for letter.
DRAFTS = {
    # 429 DOWNLOAD_DAILY_LIMIT: the day's download allowance of the account is used up (design N2).
    "NOTE_FILES_DAILY_LIMIT": "오늘 첨부파일을 내려받을 수 있는 한도를 모두 써서 첨부파일 내려받기를 멈췄어요. 내일 다시 눌러 주세요.",
    # 403 GOOGLE_PERMISSION_REQUIRED on a download.
    "NOTE_FILES_PERMISSION": "Google Drive 권한이 승인되어 있지 않아 첨부파일 내려받기를 멈췄어요. [기본 설정 → Google 계정 로그인]의 [권한 다시 승인]을 누른 뒤 다시 눌러 주세요.",
    # 401 / the session ended during a download.
    "NOTE_FILES_SIGNED_OUT": "Teacher Manager에 로그인되어 있지 않아 첨부파일 내려받기를 멈췄어요. 로그인한 뒤 다시 눌러 주세요.",
    # The server this PC talks to has no download route (an older server), or its feature list was not read.
    "NOTE_FILES_NOT_SUPPORTED": "이 쪽지의 첨부파일을 지금은 이 컴퓨터로 내려받지 못해 다시 읽지 않았어요.",
    # The files could not be written on this PC (disk full, folder not writable).
    "NOTE_FILES_NOT_SAVED": "내려받은 첨부파일을 이 컴퓨터에 저장하지 못해 내려받기를 멈췄어요.",
    # [AI로 처음부터 다시 등록] / [통합] stopped because the files did not all come down (the catalogue's
    # NOTE_FILES_STOPPED names [다시 분석] only).
    "NOTE_FILES_STOPPED_REGISTER": "첨부파일을 내려받지 못해 아무것도 지우거나 등록하지 않았어요. 다시 누르면 멈춘 곳부터 이어서 내려받아요.",
    # [AI로 처음부터 다시 등록] of a note one of whose files has a final answer other than "here".
    # A hotkey press on a note another computer registered (note_restore.press_refusal).
    "NOTE_HANDLED_ELSEWHERE": "다른 컴퓨터에서 이미 처리한 쪽지예요. 다시 등록하지 않았어요.",
    # A hotkey press or a registration of a note whose items a merge on another computer removed.
    "NOTE_MERGED_ELSEWHERE": "이 쪽지는 다른 쪽지와 통합되어 다시 등록하지 않았어요.",
    # A registration made here differs from what another computer registered for the note (outbox.execute).
    "NOTE_REGISTERED_DIFFERENTLY": "다른 컴퓨터에서 이 쪽지를 이미 다른 내용으로 등록해서 이 컴퓨터에서는 아무것도 등록하지 않았어요.",
    "NOTE_FILES_INCOMPLETE_REGISTER": "이 쪽지의 첨부파일 가운데 이 컴퓨터로 가져오지 못한 파일이 있어 이 컴퓨터에서는 다시 등록하지 않았어요.",
}


def text(code: str, **values) -> str:
    """The sentence of one code, "" for an unknown one."""
    found = TEXTS.get(code) or DRAFTS.get(code) or ""
    try:
        return found.format(**values) if values else found
    except (KeyError, IndexError, ValueError):
        return found


def _text(value) -> str:
    return str(value or "")


def _log(config_dir, ok: bool, source_hash: str, detail: str) -> None:
    note_drive._log(config_dir, ok, source_hash, f"files {detail}")


# ---------- where the files are ----------

def root_dir(config_dir) -> Path:
    return paths.bridge_state_dir(Path(config_dir)) / "note-files"


def folder(config_dir, source_hash: str) -> Path:
    return root_dir(config_dir) / source_hash


def state_path(config_dir, source_hash: str) -> Path:
    return root_dir(config_dir) / f"{source_hash}.json"


def is_note_folder(config_dir, source_hash: str, attachment_dir) -> bool:
    """Whether `attachment_dir` (a message's field) is this note's own fetched folder."""
    value = _text(attachment_dir)
    if not value or not _HASH_RE.fullmatch(_text(source_hash)):
        return False
    try:
        return os.path.normcase(os.path.abspath(value)) == os.path.normcase(os.path.abspath(folder(config_dir, source_hash)))
    except (OSError, ValueError):
        return False


def read_state(config_dir, source_hash: str) -> dict:
    try:
        value = json.loads(state_path(config_dir, source_hash).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _write_state(config_dir, source_hash: str, value: dict) -> None:
    try:
        path = state_path(config_dir, source_hash)
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_io.atomic_write_text(path, json.dumps(value, ensure_ascii=False, indent=1))
    except (OSError, ValueError, TypeError):
        pass   # the window then tells nothing of the fetch; the fetch itself goes on


def _safe_name(name: str) -> bool:
    """A name that is one plain file name on Windows (it becomes a file in this note's folder, nothing else)."""
    if not name or len(name) > 240 or name != Path(name).name or _NAME_BAD_RE.search(name):
        return False
    if name.strip(" .") != name or name.endswith(".part"):
        return False
    return name.split(".")[0].strip().casefold() not in _RESERVED


def files_of(config_dir, source_hash: str) -> list[dict]:
    """[{name, key, size}] of the note's files in Drive, in the record's order: what a download can ask for.
    From this PC's copy of the note's Drive links (state/note-drive/<note>.json: `rows` name and key, `record.sizes`
    key -> bytes). A file without a key, or not in Drive, is not listed."""
    saved = note_drive.read_record(config_dir, source_hash) or {}
    state = saved.get("record") if isinstance(saved.get("record"), dict) else {}
    sizes = state.get("sizes") if isinstance(state.get("sizes"), dict) else {}
    found, names, keys = [], set(), set()
    for row in drive_attachments.clean_rows(saved.get("rows")) or ():
        name, key = _text(row.get("name")), _text(row.get("key"))
        if not key or row.get("state") not in drive_attachments.LINKED_STATES or name in names or key in keys:
            continue
        names.add(name)
        keys.add(key)
        size = sizes.get(key)
        found.append({"name": name, "key": key, "size": size if isinstance(size, int) and not isinstance(size, bool) and size > 0 else 0})
    return found


def _document(config_dir, source_hash: str) -> dict | None:
    document = message_archive.load(paths.bridge_state_dir(Path(config_dir)), source_hash)
    return document if isinstance(document, dict) and isinstance(document.get("message"), dict) else None


def _here(config_dir, source_hash: str, name: str, key: str, state: dict) -> bool:
    """Whether a fetched file is in the folder as this PC checked it (its size as checked then; nothing is read)."""
    row = (state.get("files") or {}).get(key) if isinstance(state.get("files"), dict) else None
    if not isinstance(row, dict) or row.get("state") != FILE_READY or row.get("name") != name:
        return False
    try:
        return (folder(config_dir, source_hash) / name).stat().st_size == row.get("size")
    except OSError:
        return False


def _fetchable(config_dir, source_hash: str, document: dict | None = None) -> tuple[list[dict], dict | None]:
    """(the files in Drive of a note whose files are not this PC's own, its document). ([], ...) for a note read on
    this PC from its own download folder, for a merged note (its original notes are asked one by one, notes_of)
    and for a note without files in Drive."""
    from brity_bridge import note_merge

    if not _HASH_RE.fullmatch(_text(source_hash)):
        return [], None
    document = document if document is not None else _document(config_dir, source_hash)
    if document is None or note_merge.merge_of(document):
        return [], document
    message = document["message"]
    own = [name for name in message.get("local_attachment_names") or () if _text(name)]
    if own and not is_note_folder(config_dir, source_hash, message.get("attachment_dir")):
        return [], document   # read on this PC from its own download folder: those files are the note's
    return files_of(config_dir, source_hash), document


def _names_of(rows) -> list[str]:
    return [row["name"] for row in rows if _safe_name(row["name"])]


def wanted(config_dir, source_hash: str, document: dict | None = None) -> list[dict]:
    """The files a fetch of this one note would ask for now ([] when every file is here, and for a note that
    has nothing to fetch)."""
    rows, _document_ = _fetchable(config_dir, source_hash, document)
    state = read_state(config_dir, source_hash) if rows else {}
    return [row for row in rows if not _here(config_dir, source_hash, row["name"], row["key"], state)]


def _pending(config_dir, source_hash: str) -> tuple[list[dict], bool]:
    """(the files to ask for, whether the note has anything to do here at all): a note whose files are all here but
    whose message does not name this folder yet (an earlier fetch could not write it) still has that to do."""
    rows, document = _fetchable(config_dir, source_hash)
    if not rows:
        return [], False
    state = read_state(config_dir, source_hash)
    missing = [row for row in rows if not _here(config_dir, source_hash, row["name"], row["key"], state)]
    message = document["message"]
    named = is_note_folder(config_dir, source_hash, message.get("attachment_dir")) and message.get("local_attachment_names") == _names_of(rows)
    return missing, bool(missing) or not named


def notes_of(config_dir, source_hash: str) -> list[str]:
    """The notes whose files an operation on this note reads: the note itself, or the original notes of a merged one."""
    from brity_bridge import note_merge

    document = _document(config_dir, source_hash)
    if document is None:
        return []
    if note_merge.merge_of(document):
        return [leaf["source_hash"] for leaf in note_merge.leaves(document)]
    return [source_hash]


def needs_fetch(config_dir, hashes) -> bool:
    try:
        return any(_pending(config_dir, one)[1] for note in hashes for one in notes_of(config_dir, note))
    except Exception:  # noqa: BLE001 - unsure: the fetch itself looks again
        return True


# ---------- the feature ----------

def feature(config_dir, client) -> bool | None:
    """True/False as the server's feature list says, None when the list could not be read (nothing is known)."""
    try:
        answer = client.data_call("/v1/me", deadline=time.monotonic() + 20.0)
        body = getattr(answer, "body", None)
        if getattr(answer, "status", 0) != 200 or not isinstance(body, dict) or not isinstance(body.get("features"), list):
            return None
        return FEATURE in body["features"]
    except Exception:  # noqa: BLE001
        return None


# ---------- one file ----------

def _header_int(headers: dict, name: str) -> int | None:
    value = _text(headers.get(name.lower()))
    return int(value) if value.isdigit() else None


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _stop_of(status: int, code: str, ended: bool) -> str:
    if ended or status == 401:
        return "NOTE_FILES_SIGNED_OUT"
    if code == "GOOGLE_PERMISSION_REQUIRED":
        return "NOTE_FILES_PERMISSION"
    if code == "DOWNLOAD_DAILY_LIMIT":
        return "NOTE_FILES_DAILY_LIMIT"
    if status == 429:
        return STOP_CODES["rate"]
    if status == 503 or code in {"DRIVE_UNAVAILABLE", "BRITY_TIME_LIMIT", "DRIVE_RATE_LIMITED", "DRIVE_REFUSED", "BRITY_FILES_UNAVAILABLE"}:
        return STOP_CODES["drive"]
    return STOP_CODES["stopped"]


def fetch_file(config_dir, source_hash: str, row: dict, client, stop=None) -> dict:
    """Fetch one file of the note: {"state": "ready" | "absent" | "too-large" | "changed" | "stopped", "code",
    "size", "http"}. "stopped" tells nothing about the file (rule 3); its part file stays. Never raises."""
    name, key = row["name"], row["key"]
    target_dir = folder(config_dir, source_hash)
    target, part = target_dir / name, target_dir / (name + ".part")
    try:
        target_dir.mkdir(parents=True, exist_ok=True)
        if target.is_file():
            # A file left by an earlier fetch whose answer was not saved: it is this note's file only when its
            # bytes are the upload's (rule 2). Anything else is put aside as a part and fetched again from 0.
            if _sha256(target) == key:
                return {"state": FILE_READY, "code": "", "size": target.stat().st_size, "http": 0}
            target.unlink()
        try:
            if 0 < part.stat().st_size <= MAX_BYTES and _sha256(part) == key:
                # Every byte came with an earlier press and only the rename was missing: nothing is asked.
                size = part.stat().st_size
                os.replace(part, target)
                return {"state": FILE_READY, "code": "", "size": size, "http": 0}
        except FileNotFoundError:
            pass
        again = False   # RANGE_INVALID: the part is discarded and the file is asked once more from 0
        while True:
            if stop is not None and stop():
                return {"state": "stopped", "code": STOP_CODES["stopped"], "size": 0, "http": 0}
            try:
                offset = part.stat().st_size
            except FileNotFoundError:
                offset = 0
            if offset > MAX_BYTES:
                part.unlink()
                offset = 0
            answer = client.data_bytes(ROUTE, {"note": source_hash, "key": key, "offset": offset, "length": RANGE_BYTES},
                                       deadline=time.monotonic() + CALL_SECONDS)
            status, body = getattr(answer, "status", 0), getattr(answer, "body", None)
            if status != 200:
                code = _text(body.get("code") or body.get("error")) if isinstance(body, dict) else ""
                if status == 404 and code == "FILE_ABSENT":
                    return {"state": "absent", "code": FILE_CODES["absent"], "size": 0, "http": status}
                if status == 413 and code == "FILE_TOO_LARGE":
                    return {"state": "too-large", "code": FILE_CODES["too-large"], "size": 0, "http": status}
                if status == 416 and code == "RANGE_INVALID" and not again:
                    again = True
                    try:
                        part.unlink()
                    except FileNotFoundError:
                        pass
                    continue
                return {"state": "stopped", "code": _stop_of(status, code, bool(getattr(answer, "session_ended", False))),
                        "size": 0, "http": status}
            headers = getattr(body, "headers", None)
            data = getattr(body, "data", None)
            if not isinstance(headers, dict) or not isinstance(data, (bytes, bytearray)):
                return {"state": "stopped", "code": STOP_CODES["stopped"], "size": 0, "http": status}
            total, at, length = _header_int(headers, "X-TM-Total"), _header_int(headers, "X-TM-Offset"), _header_int(headers, "X-TM-Length")
            if total is None or at != offset or length != len(data) or offset + len(data) > total or total > MAX_BYTES:
                # A body shorter than the answer named, or an answer about another range: not appended.
                return {"state": "stopped", "code": STOP_CODES["stopped"], "size": 0, "http": status}
            if not data and offset < total:
                return {"state": "stopped", "code": STOP_CODES["stopped"], "size": 0, "http": status}
            with part.open("ab") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            if offset + len(data) < total:
                continue
            if _sha256(part) != key:
                part.unlink()
                return {"state": "changed", "code": FILE_CODES["changed"], "size": 0, "http": status}
            os.replace(part, target)
            return {"state": FILE_READY, "code": "", "size": total, "http": status}
    except OSError:
        return {"state": "stopped", "code": "NOTE_FILES_NOT_SAVED", "size": 0, "http": 0}
    except Exception:  # noqa: BLE001 - not answered: nothing is known of the file
        return {"state": "stopped", "code": STOP_CODES["stopped"], "size": 0, "http": 0}


# ---------- the files of an operation ----------

def _set_local_fields(config_dir, source_hash: str, names: list[str]) -> bool:
    """Rule 4: the message's own folder and file names, under the message's lock."""
    state_dir = paths.bridge_state_dir(Path(config_dir))
    path = message_archive.message_path(state_dir, source_hash)
    target = str(folder(config_dir, source_hash))
    try:
        with message_operation_lock(state_dir, source_hash, timeout=10.0):
            document = json.loads(path.read_text(encoding="utf-8"))
            message = document.get("message") if isinstance(document, dict) else None
            if not isinstance(message, dict):
                return False
            if message.get("attachment_dir") == target and message.get("local_attachment_names") == names:
                return True
            message["attachment_dir"] = target
            message["local_attachment_names"] = list(names)
            atomic_io.atomic_write_text(path, json.dumps(document, ensure_ascii=False, indent=2) + "\n")
            return True
    except (MessageOperationBusy, OSError, ValueError, TypeError):
        return False


def fetch(config_dir, hashes, client=None, progress=None, stop=None) -> dict:
    """Fetch what the notes in `hashes` (and the original notes of a merged one) lack on this PC.

    Returns {"state", "code", "done", "total", "failed": [{note, name, state, code}]}:
      "none"     nothing had to be fetched
      "ready"    every file is here
      "partial"  every file has its final answer and at least one is not here (rule 3: absent, too large, changed)
      "stopped"  the fetch stopped (code names the sentence); the part files stay for the next press
    progress(n, total) is called before the n-th file. Never raises."""
    config_dir = Path(config_dir)
    result = {"state": "none", "code": "", "done": 0, "total": 0, "failed": []}
    plan: list[tuple[str, dict]] = []
    notes: list[str] = []
    try:
        for note in dict.fromkeys(one for picked in hashes for one in notes_of(config_dir, picked)):
            rows, todo = _pending(config_dir, note)
            if todo:
                notes.append(note)
                plan.extend((note, row) for row in rows)
    except Exception as error:  # noqa: BLE001
        _log(config_dir, False, "", f"plan error={type(error).__name__}")
        return {**result, "state": "stopped", "code": STOP_CODES["stopped"]}
    if not notes:
        return result
    result["total"] = len(plan)

    def mark(note: str, run: dict | None, **more) -> None:
        state = read_state(config_dir, note)
        if run is None:
            state.pop("run", None)
        else:
            state["run"] = {"pid": os.getpid(), "at": time.time(), **run}
        _write_state(config_dir, note, {**state, **more})

    def stopped(code: str) -> dict:
        for note in notes:
            mark(note, None, state="stopped", code=code, at=datetime.now().strftime(message_archive.TIME_FORMAT))
        _log(config_dir, False, notes[0], f"stopped code={code} done={result['done']}/{result['total']}")
        return {**result, "state": "stopped", "code": code}

    if plan:
        if client is None:
            client, why = note_drive._client(config_dir)
            if client is None:
                return stopped("NOTE_FILES_SIGNED_OUT" if why == "signed-out" else STOP_CODES["stopped"])
        supported = feature(config_dir, client)
        if supported is not True:
            return stopped("NOTE_FILES_NOT_SUPPORTED" if supported is False else STOP_CODES["stopped"])
    for note in notes:
        mark(note, {"done": 0, "total": result["total"]}, state="running", code="")
    for note, row in plan:
        if progress is not None:
            try:
                progress(result["done"] + 1, result["total"])
            except Exception:  # noqa: BLE001
                pass
        for one in notes:
            mark(one, {"done": result["done"], "total": result["total"]})
        if not _safe_name(row["name"]):
            got = {"state": "absent", "code": FILE_CODES["absent"], "size": 0, "http": 0}   # no file of that name can be made here
        elif row["size"] > MAX_BYTES:
            got = {"state": "too-large", "code": FILE_CODES["too-large"], "size": 0, "http": 0}
        else:
            got = fetch_file(config_dir, note, row, client, stop)
        _log(config_dir, got["state"] == FILE_READY, note,
             f"file state={got['state']} size={got['size']} http={got['http']} code={got['code'] or '-'}")
        if got["state"] == "stopped":
            return stopped(got["code"])
        state = read_state(config_dir, note)
        files = state.get("files") if isinstance(state.get("files"), dict) else {}
        files[row["key"]] = {"name": row["name"], "state": got["state"], "code": got["code"], "size": got["size"]}
        _write_state(config_dir, note, {**state, "files": files})
        if got["state"] != FILE_READY:
            result["failed"].append({"note": note, "name": row["name"], "state": got["state"], "code": got["code"]})
        result["done"] += 1
    saved = True
    for note in notes:
        rows = files_of(config_dir, note)
        saved = _set_local_fields(config_dir, note, _names_of(rows)) and saved
        state = read_state(config_dir, note)
        whole = all(_here(config_dir, note, row["name"], row["key"], state) for row in rows)
        mark(note, None, state="ready" if whole else "partial", code="", at=datetime.now().strftime(message_archive.TIME_FORMAT))
    if not saved:
        return stopped("NOTE_FILES_NOT_SAVED")
    result["state"] = "partial" if result["failed"] else "ready"
    _log(config_dir, not result["failed"], notes[0], f"done state={result['state']} files={result['done'] - len(result['failed'])}/{result['total']}")
    return result


def failed_lines(result: dict) -> list[str]:
    """One line per file with a final answer other than "here": 「name」 and the catalogue's sentence for it."""
    return [f"「{row['name']}」 {text(row['code'])}".strip() for row in result.get("failed") or () if isinstance(row, dict)]


# ---------- what the message window is told ----------

def view(config_dir, source_hash: str) -> dict:
    """{"state", "code", "text", "done", "total", "files": {name: {"state", "code", "text"}}} for one note.
    state: "running" only while a fetch is really going (its mark is fresh and its process lives, C6), else the
    last fetch's "ready" | "partial" | "stopped", or "" when nothing was ever fetched for the note."""
    from brity_bridge import reregister

    empty = {"state": "", "code": "", "text": "", "done": 0, "total": 0, "files": {}}
    try:
        if not _HASH_RE.fullmatch(_text(source_hash)):
            return empty
        state = read_state(config_dir, source_hash)
        if not state:
            return empty
        files = {}
        for row in (state.get("files") or {}).values() if isinstance(state.get("files"), dict) else ():
            if isinstance(row, dict) and _text(row.get("name")) and row.get("state") != FILE_READY:
                code = _text(row.get("code"))
                files[_text(row.get("name"))] = {"state": _text(row.get("state")), "code": code, "text": text(code)}
        run = state.get("run")
        if isinstance(run, dict):
            at = run.get("at") if isinstance(run.get("at"), (int, float)) else 0.0
            if time.time() - at < RUN_FRESH and reregister._pid_alive(run.get("pid")):
                done, total = int(run.get("done") or 0), int(run.get("total") or 0)
                return {"state": "running", "code": "NOTE_FILES_FETCHING", "done": done, "total": total, "files": files,
                        "text": text("NOTE_FILES_FETCHING", done=min(done + 1, total), total=total)}
        last = _text(state.get("state"))
        code = _text(state.get("code")) if last == "stopped" else ""
        return {"state": last if last in ("ready", "partial", "stopped") else "", "code": code, "text": text(code),
                "done": 0, "total": 0, "files": files}
    except Exception:  # noqa: BLE001
        return empty
