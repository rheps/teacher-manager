# skills/teacher-task-manager/scripts/brity_bridge/note_ai_server.py
"""NOTE-AI-KEYS-01 (stage 1, the PC half): the 쪽지 Gemini sends through the two keys the admin saved on the server.

When the teacher's chosen AI is Gemini (「없음(Google 무료 API 사용)」) and the server says it holds the key for the job
(GET /v1/me `noteAi[purpose]`), the last step of a request this PC already builds goes to POST /v1/data/ai/note-gemini
instead of to Google. The prompt, the checks, the retries and the words all stay where they are: the transport here has
the same signature as the Google senders, `(url, headers, body, timeout) -> (status, text)`, and answers Google's own
status and body, so the callers classify the answer exactly as before.

- `summary` is the 요약정리 (and the 알림장 drawn from it); `register` is the 등록 analysis, its long-attachment pieces and
  the 등록 못 한 이유 lines.
- NOTE_AI_OFF (no key for the job, or the server's switch is off) raises NoteAiOff: the caller then uses this PC's own
  key, unchanged. A server that does not know the route answers the same way.
- Every send is one POST. Nothing here sends a request again (C7, OUTLINE-RETRY-01): a request whose answer was lost
  ends as "timeout", which the callers never repeat by themselves.
- No key is ever sent from this PC on this path: the callers put PLACEHOLDER_KEY in their Google header, and the header
  is never sent anywhere. No request or answer text is logged here.
"""
from __future__ import annotations

import json
import re
import threading
import time
from pathlib import Path

from brity_bridge import ai_provider, own_key_cap

FEATURE = "note-ai-keys"
# OWN-AI-ONLY-01 (owner 2026-12-16: 「본인거 무조건쓰게해 … 모든 사람들이 자기 거 쓰게 하려고」): every teacher uses
# their own AI for the note jobs (요약정리, Calendar·Tasks 등록, 등록 못 한 이유). This PC no longer sends a note job
# through the keys the server holds (the owner's or a school's): sender() answers None and covers() answers False, so
# a Gemini job goes out with the key saved on this PC or, without one, is not sent and ends by the existing
# "AI is not connected" words. Nothing is sent through the server after a refusal of the own key or after its daily
# cap either. The server's route and the transport below stay as they are; True here sends through them again.
# The attendance AI input (출결 AI 입력) is another path and is not changed by this.
SERVER_KEYS_USED = False
ROUTE = "/v1/data/ai/note-gemini"
PURPOSES = ("summary", "register")
# One /v1/me answer is used this long by a sending path before it is read again.
FRESH_SECONDS = 600.0
ME_SECONDS = 20.0
# The server's own wait for Google is bounded by the caller's timeout; this much more covers the upload and the answer.
EXTRA_SECONDS = 30.0
# Stands in the x-goog-api-key header of a request this module turns into a server call. It never leaves this PC.
PLACEHOLDER_KEY = "note-ai-server-held-key"
# The `not_sent_why` of an analysis that left a large picture or PDF out (capture_view._not_sent_text, IMG-NOT-SENT-01).
LARGE_NOT_SENT = "server-size"
_MODEL_URL = re.compile(r"https://generativelanguage\.googleapis\.com/v1beta/models/([A-Za-z0-9.\-]+):generateContent")


class NoteAiOff(Exception):
    """The server holds no key for this job now (NOTE_AI_OFF), or has no such route: use this PC's own key."""


class NoteAiFailure(ai_provider.AiFailure):
    """A refusal that is not Google's answer. `reason` is one of:
    server-daily-limit (this teacher's own day count on the server), key-daily-limit (the admin's key reached Google's
    day quota), key-refused (Google refused the admin's key), signed-out, server-refused (another coded refusal; `detail` is the code), attachment-too-large."""


class NoteAiNoAnswer(TimeoutError):
    """The request reached the server but no answer came back: it may have been sent to Google. The callers read a
    TimeoutError as "timeout", which is never sent again by itself (C7)."""


class NoteAiUnreached(ConnectionError):
    """Nothing reached the server (no connection, or no signed-in client could be made): "network"."""


_lock = threading.Lock()
# account (casefolded email) -> (monotonic time read, {"admin": bool, "summary": bool|None, "register": bool|None})
_known: dict[str, tuple[float, dict]] = {}


def read_me(body) -> dict | None:
    """The note-AI part of one /v1/me answer, or None when it is not a /v1/me answer. A server without the feature
    holds no key for any job (False). A server with it that could not read its key document leaves `noteAi` out:
    each job is then unknown (None), not "no key" (C6)."""
    if not isinstance(body, dict) or not isinstance(body.get("features"), list):
        return None
    if FEATURE not in body["features"]:
        return {"admin": False, "summary": False, "register": False}
    note_ai = body.get("noteAi")
    return {
        "admin": body.get("aiAdmin") is True,
        **{purpose: (note_ai.get(purpose) is True) if isinstance(note_ai, dict) else None for purpose in PURPOSES},
    }


def remember(email, body) -> dict | None:
    """Keep one /v1/me answer of this account. The screen's own reads of /v1/me (dashboard/bridge.py) feed this too."""
    found = read_me(body)
    account = str(email or "").strip().casefold()
    if found is not None and account:
        with _lock:
            _known[account] = (time.monotonic(), found)
    return found


def _forget_job(account: str, purpose: str) -> None:
    # NOTE_AI_OFF came back: until /v1/me is read again, this job is known to have no key on the server.
    with _lock:
        entry = _known.get(account)
        if entry is not None:
            _known[account] = (entry[0], {**entry[1], purpose: False})


def _account(config_dir) -> tuple[str, bool]:
    """(the account this folder belongs to, whether it is signed in now). ("", False) when it cannot be read."""
    try:
        from brity_bridge import account_sessions

        state = account_sessions.read_state(Path(config_dir))
    except Exception:  # noqa: BLE001 - unread is not signed in
        return "", False
    return str(state.get("account") or "").strip().casefold(), state.get("phase") == "active"


def _last(account: str, fresh: bool) -> dict | None:
    with _lock:
        entry = _known.get(account)
    if entry is None or (fresh and time.monotonic() - entry[0] >= FRESH_SECONDS):
        return None
    return entry[1]


def covers(config_dir, purpose: str):
    """Whether the server holds this job's key, from the last /v1/me answer this program read for the account (no
    request; the read paths use this, BOARD-01). True, False, or None when nothing was read. A PC that is not signed
    in is not covered (False): nothing can be sent through the server from it.
    OWN-AI-ONLY-01: False for every job, because this PC does not send note jobs through the server's keys."""
    if not SERVER_KEYS_USED:
        return False
    account, active = _account(config_dir)
    if not account or not active:
        return False
    known = _last(account, fresh=False)
    return None if known is None else known.get(purpose)


def _client(config_dir):
    from brity_bridge import pipeline

    return pipeline.outbox_helper_for_folder(Path(config_dir))


def _read(account: str, client) -> dict | None:
    try:
        answer = client.data_call("/v1/me", deadline=time.monotonic() + ME_SECONDS)
    except Exception:  # noqa: BLE001 - not read
        return None
    if getattr(answer, "status", 0) != 200:
        return None
    return remember(account, getattr(answer, "body", None))


def _own_key_first(config_dir, own_key) -> bool:
    """Whether the key this job would send is the saved key marked as the teacher's own choice. Unread is no."""
    try:
        from brity_bridge import paths
        from brity_bridge.settings import load_settings, own_gemini_key_first

        saved = load_settings(paths.settings_path(Path(config_dir)))
        return saved.gemini_api_key.strip() == str(own_key or "").strip() and own_gemini_key_first(saved)
    except Exception:  # noqa: BLE001 - not known: as before (the server's key first)
        return False


def sender(config_dir, purpose: str, own_key: str = ""):
    """The server transport for this job, or None to send with this PC's own key.

    Called by the sending paths only (it may read /v1/me once). Known "the server holds the key": a transport. Known
    "it does not": None. Not known (no answer): with an own key None (as before); without one a transport anyway, so
    the send itself says what it met (sign-in, network, or NOTE_AI_OFF and then the key-missing words), never a guess.

    AI-KEY-AUTO-01 (owner 2026-12-16): an own key that [AI 키 자동으로 받기] received or 키 직접 넣기 saved is sent
    before the server's key, and nothing is read from the server then (settings.own_gemini_key_first). An own key
    saved by an earlier version stays as before: the server's key first.
    OWN-KEY-CAP-01: every job that has an own key arms the day's count of own-key requests (own_key_cap).
    OWN-AI-ONLY-01 (owner 2026-12-16): always None now. The job is sent with the key saved on this PC, whichever
    version saved it, and with no key it is not sent; the server is not asked and nothing is read from it.
    """
    if purpose not in PURPOSES:
        return None
    own = bool(str(own_key or "").strip())
    if own:
        own_key_cap.arm(config_dir, own_key)
        if _own_key_first(config_dir, own_key):
            return None
    if not SERVER_KEYS_USED:
        return None
    account, active = _account(config_dir)
    if not account or not active:
        known = _last(account, fresh=False) if account else None
        # Signed out: only an account the server served is told to sign in; otherwise the own-key path, as before.
        return ServerTransport(config_dir, purpose, account, refused="signed-out") if known and known.get(purpose) and not own else None
    known = _last(account, fresh=True)
    client = None
    if known is None:
        client = _client(config_dir)
        if client is not None:
            known = _read(account, client)
    if known is not None and known.get(purpose) is not None:
        return ServerTransport(config_dir, purpose, account, client) if known[purpose] else None
    return None if own else ServerTransport(config_dir, purpose, account, client)


class ServerTransport:
    """Looks like the Google sender to the existing code; posts the request to the server instead."""

    def __init__(self, config_dir, purpose: str, account: str, client=None, refused: str = ""):
        self.config_dir = Path(config_dir)
        self.purpose = purpose
        self.account = account
        self.off = False   # NOTE_AI_OFF came back: the caller uses its own key from now on
        self._client = client
        self._refused = refused

    def __call__(self, url, headers, body, timeout):
        if self._refused == "signed-out":
            raise NoteAiFailure("signed-out", "")
        if self.off:
            raise NoteAiOff()
        match = _MODEL_URL.fullmatch(str(url or ""))
        if match is None:
            # Only a generateContent request goes this way (no upload, no model list): never sent, never passed on.
            raise NoteAiFailure("server-refused", "url-not-allowed")
        try:
            request = json.loads(body.decode("utf-8") if isinstance(body, (bytes, bytearray)) else body)
        except (TypeError, ValueError, UnicodeDecodeError) as error:
            raise NoteAiFailure("server-refused", "body") from error
        if not isinstance(request, dict):
            raise NoteAiFailure("server-refused", "body")
        client = self._client_now()
        try:
            answer = client.data_call(ROUTE, {"purpose": self.purpose, "model": match.group(1), "request": request},
                                      deadline=time.monotonic() + float(timeout) + EXTRA_SECONDS)
        except Exception as error:  # noqa: BLE001 - a local failure before any answer: the store, the lock
            raise NoteAiUnreached(type(error).__name__) from error
        return self._answer(answer)

    def _client_now(self):
        if self._client is None:
            from brity_bridge import account_sessions

            try:
                active = account_sessions.read_state(self.config_dir).get("phase") == "active"
            except Exception:  # noqa: BLE001
                active = False
            if not active:
                raise NoteAiFailure("signed-out", "")
            self._client = _client(self.config_dir)
            if self._client is None:
                # No signed-in client could be made: the server was not reached, or it refused this PC's sign-in.
                # Which one is not known here (C11): the words are the network ones, never key-missing.
                raise NoteAiUnreached("no-client")
        return self._client

    def _answer(self, answer):
        status = int(getattr(answer, "status", 0) or 0)
        body = getattr(answer, "body", None)
        code = str(body.get("error") or "") if isinstance(body, dict) else ""
        if getattr(answer, "session_ended", False) or status == 401:
            raise NoteAiFailure("signed-out", "http 401")
        if status == 200 and isinstance(body, dict):
            google, reply = body.get("httpStatus"), body.get("body")
            if not isinstance(google, int) or isinstance(google, bool) or google <= 0 or reply is None:
                # The server sent it and Google gave no complete answer: it may have been made (C7).
                raise NoteAiNoAnswer("google-no-answer")
            text = reply if isinstance(reply, str) else json.dumps(reply, ensure_ascii=False)
            if google == 429:
                quota = ai_provider.gemini_daily_quota(text)
                if quota:
                    # The admin's key reached Google's day quota: its own words, not the free-key words (design §5).
                    raise NoteAiFailure("key-daily-limit", f"http 429 {quota}")
            if google in (401, 403) or (google == 400 and ai_provider._gemini_classify(google, text)[0] == "key-invalid"):
                # Google refused the admin's key: the teacher's own key is not the one to check (not the key-invalid words).
                raise NoteAiFailure("key-refused", f"http {google}")
            return google, text
        if code == "NOTE_AI_OFF" or (status == 404 and not code) or code == "ROUTE_NOT_FOUND":
            self.off = True
            _forget_job(self.account, self.purpose)
            raise NoteAiOff()
        if code == "NOTE_AI_DAILY":
            raise NoteAiFailure("server-daily-limit", "http 429")
        if code == "NOTE_AI_TOO_LARGE" or status == 413:
            raise NoteAiFailure("attachment-too-large", "http 413")
        if getattr(answer, "unknown", False) or (status == 0 and getattr(answer, "sent", True)):
            raise NoteAiNoAnswer(f"http {status}")
        if status == 0 or not getattr(answer, "sent", True):
            raise NoteAiUnreached(f"http {status}")
        raise NoteAiFailure("server-refused", ai_provider.safe_code(code) or f"http {status}")
