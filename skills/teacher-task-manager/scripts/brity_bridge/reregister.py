"""REREG-01 (owner 2026-11-26 「등록에 실패했을 때, 다시 브리티로 돌아가는 게 아니고, tm 안에서 재등록하는
버튼 하나로 그 안에서 다 해결 가능할라나?」): [다시 등록하기] in the 처리한 메시지 window runs a failed note
through the same pipeline as a hotkey press, made from the note's saved message instead of the Brity screen.

The dashboard only asks: it writes one small request file (brity-bridge/reregister-requests/<source hash>.json:
state, times, the account token, the helper's PID; no note text, no file name) and posts WM_REREGISTER to the
helper window. The helper claims the request, puts the note in its own press queue (so a press and the button
never run at the same time and the usual status window, analysis retries and automatic outline apply), and
writes the result back into the request file for the window to show.

What is rebuilt is exactly what a press would make: the saved screen body, and the files of the note found in
the Brity download folder of the current settings with the same matching (attach_read.find_attachment_file) and
read again (screen_read.build_screen_record). The rebuilt note must have the very source_hash it was saved
under: a missing file stops with the sentence a press says, a changed file stops with its own sentence. The
registration itself is the press's run_capture_flow under that source_hash, so the duplicate record, the saved
checked items and the server claims keep a note from being registered twice.
"""

from __future__ import annotations

import json
import os
import re
import time
from contextlib import suppress
from pathlib import Path

from brity_bridge import atomic_io, paths

WM_REREGISTER = 0x8004            # posted to the helper window (BrityBridgeTrayWindow) by the dashboard
TRIGGER = "reregister"            # the capture row's and the run's `trigger` (처리 기록: "다시 등록하기")
SOURCE_LABEL = "AI로 처음부터 다시 등록"
QUEUED_FRESH = 120.0              # a request the helper did not claim in this time is not waiting any more
RUNNING_FRESH = 2 * 3600.0        # a claimed request older than this (or of a closed helper) is not running
DONE_SHOWN = 600.0                # how long the window says the last result of the button

# Why the button is off (short, shown beside it). The order in capture_view.reregister_view is the order here.
REASON_RUNNING = "처리 중이에요"
REASON_AI_WAIT = "AI 대기 중이에요"
REASON_REGISTERED = "이미 등록했어요"
REASON_PARTIAL = "일부는 이미 등록했어요"
# MSG-NAMES-01: the third tab of the 처리한 메시지 window, as app.js CAP_NAMES.recordTab writes it.
# NOTES-WIN-01 (owner 2026-12-08): the 등록내역 view of the 도우미 window is a menu row, not a tab, and its name lost
# 「Google」 and 「&」. OLD_* keep the earlier wording so sentences saved by earlier versions can be shown in the new one.
RECORD_TAB = "등록내역 Calendar · Tasks"
OLD_RECORD_TAB = "Google Calendar & Tasks 등록내역"
# MSG-TAB-BUTTONS-01 (owner 2026-11-27): [다시 등록하기] is drawn only on that tab, so a sentence that sends the
# teacher to the button names the tab too (C11). One wording for the window and for the run's own record.
BUTTON_GUIDE = f"[{RECORD_TAB}]의 [AI로 처음부터 다시 등록]을 다시 눌러 주세요"
OLD_BUTTON_GUIDE = f"[{OLD_RECORD_TAB}] 탭의 [AI로 처음부터 다시 등록]을 다시 눌러 주세요"
REASON_DELIVERY = f"[{RECORD_TAB}]에서 확인해 주세요"
REASON_NOTHING = "등록할 항목이 없어요"
REASON_UNSAVED = "원문이 저장되지 않았어요"
REASON_UNKNOWN = "지금 상태를 확인하지 못했어요"
REASON_NOT_FAILED = "등록 못 함인 메시지만 다시 등록해요"

# What the helper says when it does not run the note (status window and the window's last result).
HELPER_OFF_TEXT = ("메신저 단축키 도우미가 꺼져 있어 다시 등록하지 못했어요. "
                   "Teacher Manager의 [기본 설정 → 동작 · 단축키 설정]에서 [메신저 단축키 다시 켜기]를 누른 뒤 다시 눌러 주세요.")
ALREADY_TEXT = "이미 등록한 메시지예요. 다시 등록하지 않았어요."
AI_WAIT_TEXT = "AI가 붐벼 잠시 뒤 스스로 다시 시도하는 중이에요. 다시 등록하지 않았어요."
NOT_FAILED_TEXT = "등록하지 못한 메시지가 아니어서 다시 등록하지 않았어요."
UNSAVED_TEXT = ("이 메시지는 원문이 저장되지 않아 Teacher Manager에서 다시 등록할 수 없어요. "
                "Brity에서 같은 메시지를 열고 단축키를 눌러 주세요.")
CHANGED_TEXT = "첨부파일이 처음 읽은 때와 달라져 다시 등록하지 않았어요."
CHANGED_GUIDE = "Brity에서 같은 메시지의 첨부파일을 다시 내려받은 뒤 그 메시지에서 단축키를 눌러 주세요."
REBUILD_TEXT = ("이 메시지는 저장된 원문으로 다시 만들 수 없어 다시 등록하지 않았어요. "
                "Brity에서 같은 메시지를 열고 단축키를 눌러 주세요.")
FULL_TEXT = "도우미가 다른 쪽지를 많이 맡고 있어 다시 등록하지 못했어요. 잠시 뒤 다시 눌러 주세요."
ACCOUNT_TEXT = "다른 계정으로 바뀌어 다시 등록하지 않았어요."
QUEUED_TEXT = "다시 등록할 메시지를 받아두었어요"

_HASH_RE = re.compile(r"[0-9a-f]{64}")


class Refused(Exception):
    """The helper does not run the note; `message` is the sentence for the teacher, `record_row` whether
    the refusal is written as a processing attempt of the note (an attachment stop, as for a press)."""

    def __init__(self, message: str, *, record_row: bool = False, summary: str = "", retry: str = ""):
        super().__init__(message)
        self.message = message
        self.record_row = record_row
        self.summary = summary
        self.retry = retry


def requests_dir(config_dir) -> Path:
    return paths.bridge_state_dir(Path(config_dir)) / "reregister-requests"


def request_path(config_dir, source_hash: str) -> Path:
    return requests_dir(config_dir) / f"{source_hash}.json"


def read_request(config_dir, source_hash: str) -> dict | None:
    if not _HASH_RE.fullmatch(str(source_hash or "")):
        return None
    try:
        value = json.loads(request_path(config_dir, source_hash).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return value if isinstance(value, dict) and value.get("state") in ("queued", "running", "done") else None


def _write(config_dir, source_hash: str, value: dict) -> None:
    path = request_path(config_dir, source_hash)
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_io.atomic_write_text(path, json.dumps(value, ensure_ascii=False))


def _pid_alive(pid) -> bool:
    from brity_bridge import structure_summary   # one PID rule for every background job

    return structure_summary._pid_alive(pid)


def request_state(config_dir, source_hash: str, *, now: float | None = None) -> tuple[str, dict]:
    """("queued" | "running" | "done" | "", request): queued while the helper has not claimed it yet (for a short
    time), running while the claiming helper lives, done for a while after it ended; "" otherwise."""
    request = read_request(config_dir, source_hash) or {}
    now = time.time() if now is None else now
    at = request.get("at") if isinstance(request.get("at"), (int, float)) else 0.0
    state = request.get("state", "")
    if state == "queued" and now - at < QUEUED_FRESH:
        return "queued", request
    if state == "running" and now - at < RUNNING_FRESH and _pid_alive(request.get("pid")):
        return "running", request
    if state == "done" and now - at < DONE_SHOWN:
        return "done", request
    return "", request


def processing(config_dir, source_hash: str) -> bool:
    return request_state(config_dir, source_hash)[0] in ("queued", "running")


def ask(config_dir, source_hash: str, session_token, *, now: float | None = None, merge=None, reanalyze: bool = False) -> None:
    """The dashboard's half: write the queued request (the caller holds its own lock against a second click).
    merge (NOTE-MERGE-01): the source hashes of the notes picked for [통합]; source_hash is then the merged note's."""
    account, generation = (tuple(session_token) + ("", ""))[:2] if session_token else ("", "")
    picked = [str(item) for item in (merge or ()) if _HASH_RE.fullmatch(str(item))]
    _write(config_dir, source_hash, {
        "state": "queued", "at": time.time() if now is None else now,
        "account": str(account or ""), "generation": generation if isinstance(generation, (int, str)) else "",
        **({"merge": picked} if picked else {}),
        # REANALYZE-01: [다시 분석] (re-read, re-summarize, Drive folder; no registration) shares this queue and file.
        **({"reanalyze": True} if reanalyze and not picked else {}),
    })


def is_reanalyze(request) -> bool:
    return isinstance(request, dict) and request.get("reanalyze") is True


def merge_picks(request) -> list[str]:
    """The picked notes of a [통합] request, [] for a [AI로 처음부터 다시 등록] request."""
    picked = request.get("merge") if isinstance(request, dict) else None
    return [str(item) for item in picked if _HASH_RE.fullmatch(str(item))] if isinstance(picked, list) else []


def withdraw(config_dir, source_hash: str) -> None:
    """The window message did not reach the helper: the request is not left waiting."""
    request = read_request(config_dir, source_hash)
    if request and request.get("state") == "queued":
        with suppress(OSError):
            request_path(config_dir, source_hash).unlink()


def queued(config_dir) -> list[tuple[str, dict]]:
    """The fresh requests no helper claimed yet (the helper's half, on WM_REREGISTER)."""
    found = []
    try:
        names = sorted(os.listdir(requests_dir(config_dir)))
    except OSError:
        return found
    for name in names:
        source_hash = name[:-5] if name.endswith(".json") else ""
        state, request = request_state(config_dir, source_hash)
        if state == "queued":
            found.append((source_hash, request))
    return found


def claim(config_dir, source_hash: str, request: dict) -> None:
    _write(config_dir, source_hash, {**request, "state": "running", "pid": os.getpid(), "at": time.time()})


def finish(config_dir, source_hash: str, ok: bool, message: str) -> None:
    kind = {"reanalyze": True} if is_reanalyze(read_request(config_dir, source_hash)) else {}
    with suppress(OSError, ValueError):
        _write(config_dir, source_hash, {"state": "done", "ok": bool(ok), "message": str(message or "")[:600],
                                         "at": time.time(), **kind})


def clear_stale(config_dir) -> None:
    """At the helper's start: a request of a closed helper is not taken up again (the teacher sees the note's
    state and presses again; the pipeline's own records keep that second run from registering twice)."""
    try:
        names = os.listdir(requests_dir(config_dir))
    except OSError:
        return
    for name in names:
        source_hash = name[:-5] if name.endswith(".json") else ""
        if not _HASH_RE.fullmatch(source_hash):
            continue
        if request_state(config_dir, source_hash)[0] != "done":
            with suppress(OSError):
                request_path(config_dir, source_hash).unlink()


def session_token_of(request: dict):
    account = str(request.get("account") or "")
    generation = request.get("generation")
    return (account, generation) if account else None


def rebuild(config_dir, source_hash: str, download_dir):
    """The note as a press would make it now, from its saved message: (record, note). Raises Refused, or
    attach_read.AttachmentBlocked exactly where a press stops on the files (the press's own sentence)."""
    from brity_bridge import account_sessions, attach_read, message_archive, screen_read

    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    document = message_archive.load(state_dir, source_hash)
    message = document.get("message") if isinstance(document, dict) else None
    plain = str((message or {}).get("plain_text") or "")
    if not isinstance(message, dict) or not plain.strip() or document.get("source_hash") != source_hash:
        raise Refused(UNSAVED_TEXT)
    session = account_sessions.read_state(config_dir)
    if session.get("managed") and document.get("account_owner") != session.get("account"):
        raise Refused(UNSAVED_TEXT)
    from brity_bridge import note_merge

    if note_merge.merge_of(document):
        # NOTE-MERGE-01: a merged note is made of its saved combined text, not of a Brity screen.
        return note_merge.build_record(config_dir, source_hash), ""
    body = plain.partition("\n\n[첨부파일:")[0]
    names = [str(name) for name in message.get("local_attachment_names") or () if str(name)]
    folder = Path(str(download_dir or ""))
    from brity_bridge import note_files

    if note_files.is_note_folder(config_dir, source_hash, message.get("attachment_dir")):
        # A note taken from another PC: its files are the ones fetched from its Drive folder (note_files), each
        # checked against the upload's SHA-256. The note is made again only when every one of them is here.
        folder = note_files.folder(config_dir, source_hash)
        if note_files.wanted(config_dir, source_hash, document):
            raise Refused(note_files.text("NOTE_FILES_INCOMPLETE_REGISTER"))
    # The press's own lookup of the files (missing -> AttachmentBlocked("missing") with its sentence).
    attachment_paths = attach_read.resolve_attachment_files(folder, names) if names else ()
    formatted = message.get("formatted_body") if isinstance(message.get("formatted_body"), dict) else None
    capture = screen_read.ScreenCapture(True, "", body, list(names), formatted=formatted)
    record, note = screen_read.build_screen_record(capture, folder, attachment_paths=tuple(attachment_paths))
    if record.source_hash != source_hash and not names:
        raise Refused(REBUILD_TEXT)
    if record.source_hash != source_hash:
        raise Refused(CHANGED_TEXT, record_row=True, summary="첨부파일이 달라져 다시 등록하지 않음",
                      retry=CHANGED_GUIDE)
    return record, note
