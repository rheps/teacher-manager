"""AI-RETRY-01 (owner 2026-11-26 「계속 오류가 많네」): the registration analysis of a note that the AI
server did not take (busy, per-minute limit, other 5xx) is sent again later by the helper.

One small file per waiting note, brity-bridge/analysis-jobs/<source hash>.json: the next send's number,
when it is due, the process that waits for it and a random token (codes and times only; no note text,
no key, no name). The helper's thread for that note checks the token before each send: a teacher's own
press on the same note removes the file (the press takes over), so a waiting thread stops. A file whose
process ended (the program was closed) is taken up again when the helper starts (resume_pending in
tray_win). At most pipeline.AI_WAIT_SENDS more sends, one send each; nothing is registered before an
analysis succeeds, and a successful analysis registers through the normal path with the same keys.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import time
from pathlib import Path

from brity_bridge import atomic_io, capture_store, message_archive, paths

# Pause before send n (1-based) of the AI_WAIT_SENDS later sends: 1, 2, 4, 8, 16 minutes.
WAITS = (60.0, 120.0, 240.0, 480.0, 960.0)
# A waiting mark whose process ended and whose send is overdue by more than this is not taken up again
# (the note then shows its failure; the teacher presses the hotkey again).
GIVE_UP_AFTER = 6 * 3600.0
_HASH_RE = re.compile(r"[0-9a-f]{64}")
_MEDIA_MIME = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".pdf": "application/pdf"}


def jobs_dir(config_dir) -> Path:
    return paths.bridge_state_dir(Path(config_dir)) / "analysis-jobs"


def _path(config_dir, source_hash: str) -> Path:
    return jobs_dir(config_dir) / f"{source_hash}.json"


def wait_for(next_send: int) -> float:
    return WAITS[min(len(WAITS), max(1, int(next_send))) - 1]


def read(config_dir, source_hash: str) -> dict | None:
    if not _HASH_RE.fullmatch(str(source_hash or "")):
        return None
    try:
        job = json.loads(_path(config_dir, source_hash).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(job, dict) or not isinstance(job.get("next"), int) or not isinstance(job.get("token"), str):
        return None
    return job


def schedule(config_dir, source_hash: str, next_send: int, token: str = "", *, now: float | None = None,
             due_in: float | None = None) -> str:
    """Write the waiting mark for the next send and return its token (a new one unless given).
    due_in: seconds until the send instead of the send's pause (a send that could not run yet)."""
    if not _HASH_RE.fullmatch(str(source_hash or "")):
        return ""
    now = time.time() if now is None else now
    token = token or secrets.token_hex(8)
    path = _path(config_dir, source_hash)
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_io.atomic_write_text(path, json.dumps({
        "next": int(next_send), "due": now + (wait_for(next_send) if due_in is None else float(due_in)), "token": token,
        "pid": os.getpid(), "at": now}, ensure_ascii=False))
    return token


def owns(config_dir, source_hash: str, token: str) -> bool:
    job = read(config_dir, source_hash)
    return bool(job and token and job.get("token") == token)


def take_pid(config_dir, source_hash: str, token: str) -> bool:
    """A helper that starts takes over a waiting mark left by a closed one (same token, its own PID)."""
    job = read(config_dir, source_hash)
    if not job or job.get("token") != token:
        return False
    try:
        atomic_io.atomic_write_text(_path(config_dir, source_hash),
                                    json.dumps({**job, "pid": os.getpid(), "at": time.time()}, ensure_ascii=False))
    except OSError:
        return False
    return True


def cancel(config_dir, source_hash: str, token: str = "") -> None:
    """Remove the waiting mark (all of it, or only when it still has this token)."""
    if not _HASH_RE.fullmatch(str(source_hash or "")):
        return
    if token and not owns(config_dir, source_hash, token):
        return
    try:
        _path(config_dir, source_hash).unlink(missing_ok=True)
    except OSError:
        pass


def _pid_alive(pid) -> bool:
    from brity_bridge import structure_summary   # one PID rule for the two kinds of background job

    return structure_summary._pid_alive(pid)


def waiting(config_dir, source_hash: str, *, now: float | None = None) -> bool:
    """True while the note is really waiting: its mark is there and either its process is alive or a
    helper starting later will take it up (the send is not overdue by more than GIVE_UP_AFTER)."""
    job = read(config_dir, source_hash)
    if job is None:
        return False
    now = time.time() if now is None else now
    due = job.get("due")
    if _pid_alive(job.get("pid")):
        return True
    return isinstance(due, (int, float)) and now - due < GIVE_UP_AFTER


def pending(config_dir) -> list[tuple[str, dict]]:
    """Waiting marks whose process is gone, to be taken up by a starting helper."""
    found = []
    try:
        names = sorted(os.listdir(jobs_dir(config_dir)))
    except OSError:
        return found
    for name in names:
        source_hash = name[:-5] if name.endswith(".json") else ""
        job = read(config_dir, source_hash)
        if job is not None and not _pid_alive(job.get("pid")):
            found.append((source_hash, job))
    return found


def saved_record(config_dir, source_hash: str):
    """The note as it was read, from its saved message (for a send after the helper was restarted), or
    None when it cannot be made exactly: the message is not saved, or a picture or PDF the analysis
    was given is no longer in the download folder (a send without it would analyse something else)."""
    from brity_bridge.message_parse import MediaPart, MessageRecord

    state_dir = paths.bridge_state_dir(Path(config_dir))
    document = message_archive.load(state_dir, source_hash)
    message = document.get("message") if isinstance(document, dict) else None
    if not isinstance(message, dict) or not str(message.get("plain_text") or "").strip():
        return None
    from brity_bridge import note_merge

    if note_merge.merge_of(document):
        # NOTE-MERGE-01: a merged note is made of its saved combined text (its items keep their own keys).
        return note_merge.build_record(config_dir, source_hash)
    folder = str(message.get("attachment_dir") or "")
    media = []
    for name in message.get("media_part_names") or ():
        path = Path(folder) / str(name)
        mime = _MEDIA_MIME.get(path.suffix.lower())
        if not folder or not mime or path.name != str(name):
            return None
        try:
            media.append(MediaPart(path.name, mime, path.read_bytes()))
        except OSError:
            return None
    latest = capture_store.find_capture(state_dir, source_hash) or {}
    names = tuple(str(name) for name in message.get("attachment_names") or ())
    return MessageRecord(
        source="brity-screen",
        sender=str(message.get("sender") or ""),
        sent_at=str(message.get("sent_at") or ""),
        plain_text=str(message.get("plain_text") or ""),
        html=str(message.get("html") or ""),
        source_hash=source_hash,
        attachment_count=int(latest.get("attachment_count") or len(names)),
        attachment_names=names,
        media_parts=tuple(media),
        local_attachment_names=tuple(str(name) for name in message.get("local_attachment_names") or ()),
        unread_attachment_names=tuple(str(name) for name in latest.get("attachment_unread_names") or ()),
        formatted_body=message.get("formatted_body") if isinstance(message.get("formatted_body"), dict) else None,
    )


def still_failed(config_dir, source_hash: str) -> bool:
    """The note is still where the busy analysis left it: not registered and not analysed since."""
    from brity_bridge.history import HistoryStore

    state_dir = paths.bridge_state_dir(Path(config_dir))
    try:
        history = HistoryStore(paths.history_path(Path(config_dir)))
        history.load()
        if history.is_completed(source_hash):
            return False
    except Exception:  # noqa: BLE001 - unsure: do not send
        return False
    return message_archive.recovery_state(state_dir, source_hash).get("stage") == "gemini_failed"
