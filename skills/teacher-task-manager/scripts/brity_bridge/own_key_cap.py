# skills/teacher-task-manager/scripts/brity_bridge/own_key_cap.py
"""OWN-KEY-CAP-01 (owner 2026-12-16, billing safety): a day's cap on what this PC sends with the teacher's own
Gemini key.

A key may have billing linked without the program knowing it, so the own-key path sends at most DAILY generation
requests a day from this PC, like the server's key does for a teacher. When the count is reached the request is
not sent and the caller gets "own-key-daily-limit"; nothing is sent another way instead.

- `arm(config_dir, key)` is called by note_ai_server.sender() for every job that has an own key. It only remembers,
  in this process, which folder counts for that key (by a digest; the key is not kept).
- `counted(transport)` wraps a Gemini sender: each generateContent request whose header carries an armed key is
  counted before it goes. Any other request (the server's placeholder key, a model read, another company) passes.
- The count is one small file next to settings.json: the day and a number. No key, no text, no account.
- A count file that cannot be read on the day it was written is not read as zero: nothing is sent with the own key
  until the next day ("own-key-count-unread"). The helper and the screen are two processes; two sends at the very
  same moment may be counted as one.
"""
from __future__ import annotations

import hashlib
import json
import threading
from datetime import datetime
from pathlib import Path

from brity_bridge import ai_provider, atomic_io, paths

DAILY = 300
FILE_NAME = "ai-own-key-usage.json"
LIMIT_REASON = "own-key-daily-limit"
UNREAD_REASON = "own-key-count-unread"

_lock = threading.Lock()
_armed: dict[str, Path] = {}


def _digest(key: str) -> str:
    return hashlib.sha256(("tm-own-key-cap|" + key).encode("utf-8")).hexdigest()


def _today() -> str:
    return datetime.now().astimezone().date().isoformat()


def usage_path(config_dir) -> Path:
    return paths.settings_path(Path(config_dir)).parent / FILE_NAME


def arm(config_dir, key) -> None:
    key = str(key or "").strip()
    if key and config_dir is not None:
        with _lock:
            _armed[_digest(key)] = Path(config_dir)


def _read(path: Path, today: str) -> int | None:
    """Today's count; 0 for no file or another day's file; None when today's file cannot be read."""
    try:
        if not path.exists():
            return 0
        raw = json.loads(path.read_text(encoding="utf-8"))
        day, count = raw.get("day"), raw.get("count")
        if not isinstance(day, str) or isinstance(count, bool) or not isinstance(count, int) or count < 0:
            raise ValueError("shape")
        return count if day == today else 0
    except (OSError, ValueError, AttributeError):
        try:
            written = datetime.fromtimestamp(path.stat().st_mtime).astimezone().date().isoformat()
        except OSError:
            return None
        return None if written == today else 0


def used_today(config_dir) -> int | None:
    """What the screen may show: today's count, or None when it cannot be read."""
    return _read(usage_path(config_dir), _today())


def spend(key) -> None:
    """Count one request that is about to be sent with this key. Raises AiFailure when the day's cap is reached
    or the count cannot be kept; a key nobody armed is not counted."""
    key = str(key or "").strip()
    if not key:
        return
    with _lock:
        folder = _armed.get(_digest(key))
        if folder is None:
            return
        path, today = usage_path(folder), _today()
        count = _read(path, today)
        if count is None:
            raise ai_provider.AiFailure(UNREAD_REASON, "")
        if count >= DAILY:
            raise ai_provider.AiFailure(LIMIT_REASON, f"n{DAILY}")
        try:
            atomic_io.atomic_write_text(path, json.dumps({"day": today, "count": count + 1}) + "\n")
        except OSError as error:
            # Not counted is not sent: the cap would not hold otherwise.
            raise ai_provider.AiFailure(UNREAD_REASON, type(error).__name__) from error


def counted(transport):
    """The same sender, counting each generation request that carries an armed own key."""

    def send(url, headers, body, timeout):
        if str(url or "").endswith(":generateContent") and isinstance(headers, dict):
            spend(headers.get("x-goog-api-key"))
        return transport(url, headers, body, timeout)

    return send
