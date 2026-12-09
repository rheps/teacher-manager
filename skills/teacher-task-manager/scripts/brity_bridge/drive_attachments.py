"""Brity attachments in the teacher's own Google Drive (owner 2026-11-20, DRIVE-ATT-01).

The attachment files of one captured message are uploaded once to the teacher's private Drive
folder and attached to the Calendar event, so they open away from this PC. The server opens each
Drive upload session with the teacher's grant; the bytes go from this PC straight to Google.

A session address stays in memory only. It is never logged or saved, and neither is a file name
or a link. The network steps of one message's files share one time budget. Bytes whose upload was
started are never sent a second time by this message, under any file name; a result that could
not be confirmed is only read again (C7, OBS-04).
"""
from __future__ import annotations

import hashlib
import http.client
import json
import mimetypes
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import replace
from pathlib import Path

from brity_bridge import tls
from brity_bridge.local_attachment_links import (
    AttachmentNotFound,
    BlockedAttachmentType,
    InvalidAttachmentName,
    attachment_display_name,
    resolve_local_attachment,
)

MAX_FILES = 25  # Calendar's own limit of attachments on one event
MAX_FILE_BYTES = 50 * 1024 * 1024
# One budget for everything the files of one message need from the network: the sessions call, every
# PUT, the wait for its answer, the reads of an unanswered upload and the confirm call.
UPLOAD_BUDGET_SECONDS = 180.0
# The end of the budget is kept for the confirm call: a file that was uploaded but not confirmed
# could not be put on the event any more.
CONFIRM_RESERVE_SECONDS = 20.0
SOCKET_TIMEOUT_SECONDS = 30.0  # the longest single wait for Google's upload address
SERVER_CALL_SECONDS = 60.0     # the longest wait for one answer of the Teacher Manager server
READ_DELAYS = (0.0, 2.0, 5.0)  # the reads of an upload whose answer did not arrive (OBS-04)
SESSIONS_ROUTE = "/v1/data/brity-files/sessions"
CONFIRM_ROUTE = "/v1/data/brity-files/confirm"

_UPLOAD_HOST = "www.googleapis.com"
_UPLOAD_PATH = "/upload/drive/v3/files"
_KEY_RE = re.compile(r"^[0-9a-f]{64}$")
_FILE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{10,200}$")
_MIME_RE = re.compile(r"^[A-Za-z0-9!#$&^_.+-]{1,60}/[A-Za-z0-9!#$&^_.+-]{1,80}$")
# The same shape the server accepts for a Calendar attachment: a Drive file link with its file ID.
_DRIVE_LINK_RE = re.compile(
    r"^https://(?:drive\.google\.com/(?:file/d/|open\?id=)|docs\.google\.com/[a-z]+/d/)"
    r"(?P<id>[A-Za-z0-9_-]{10,200})(?=[/?&#]|$)[^\s<>\"'\\]{0,300}$"
)
_MIME_BY_SUFFIX = {".hwp": "application/x-hwp", ".hwpx": "application/hwp+zip"}
_MAX_ANSWER_BYTES = 100_000
_TICK_SECONDS = 30.0
_MIN_STEP_SECONDS = 2.0  # a network step is not started with less time than this

# "same": a second name with the same bytes as another file of the message, which was uploaded once.
LINKED_STATES = frozenset({"uploaded", "reused", "same"})
# Why a file is not in Drive. Each is a cause this PC or the server confirmed, except "failed"
# (cause not confirmed) and "unknown" (the upload may have arrived: it is never sent again).
NOT_LINKED_STATES = (
    "permission", "storage-full", "unknown", "mismatch", "unreached", "no-answer", "refused", "file-refused",
    "no-session", "folder-busy", "folder-unknown", "folder-unavailable", "server-slow", "server-fault", "failed",
    "busy", "prepared", "result-unknown", "rate", "quota", "request-limit", "slow",
    "not-supported", "signed-out", "too-large", "over-limit", "blocked", "empty", "changed", "locked", "missing",
)
_STATES = LINKED_STATES | frozenset(NOT_LINKED_STATES)
# What a server code means for the file, whatever status (deferred or rejected) it came with. Each state
# has a sentence that is true whenever the server answers that code. A code that is not here keeps
# "failed": its cause is not known on this PC.
_CODE_STATES = {
    "FILE_TOO_LARGE": "too-large",
    "DRIVE_STORAGE_FULL": "storage-full",
    "GOOGLE_PERMISSION_REQUIRED": "permission",
    "UPLOAD_IN_PROGRESS": "prepared",  # "busy" for a file this PC started to send (_code_state)
    "UPLOAD_RESULT_UNKNOWN": "result-unknown",
    "TEACHER_RATE_LIMIT": "quota",
    "BRITY_REQUEST_LIMIT": "request-limit",
    "DRIVE_RATE_LIMITED": "rate",
    "DRIVE_UNAVAILABLE": "no-answer",
    "DRIVE_REFUSED": "refused",
    "DRIVE_UPLOAD_REFUSED": "file-refused",
    "DRIVE_SESSION_INVALID": "no-session",
    "DRIVE_FOLDER_IN_PROGRESS": "folder-busy",
    "DRIVE_FOLDER_UNKNOWN": "folder-unknown",
    "DRIVE_FOLDER_UNAVAILABLE": "folder-unavailable",
    "BRITY_TIME_LIMIT": "server-slow",
    "BRITY_FILES_UNAVAILABLE": "server-fault",
    "DRIVE_FILE_MISMATCH": "mismatch",
}


def _code_state(code, sent: bool = False) -> str:
    """The state of a file for the code the server answered. sent: this PC started to send the file."""
    code = str(code or "")
    if code == "UPLOAD_IN_PROGRESS" and sent:
        return "busy"  # an upload of this PC is what is still open
    return _CODE_STATES.get(code, "failed")


# Sentences for the record. They speak about the upload only: what became of the files on the event
# is told with each calendar item, once the registration has answered.
_NOT_LINKED_TEXTS = {
    "permission": "{subject} Google Drive에 올리지 못했어요. Google Drive 권한이 승인되어 있지 않아요. [기본 설정 → Google 계정 로그인]의 [권한 다시 승인]을 눌러 주세요.",
    "storage-full": "{subject} Google Drive 저장 공간이 부족해 올리지 못했어요.",
    "unknown": "{subject} Google Drive에 올라갔는지 확인하지 못했어요. 같은 파일을 다시 올리지 않았어요.",
    "mismatch": "{subject} 올라간 파일이 원래 파일과 달라 일정에 붙이지 않았어요.",
    "unreached": "{subject} Google Drive에 연결하지 못해 올리지 못했어요.",
    "no-answer": "{subject} Google Drive에서 응답이 없어 올리지 않았어요.",
    "refused": "{subject} Google Drive가 요청을 받지 않아 올리지 않았어요.",
    "file-refused": "{subject} Google Drive가 받지 않아 올리지 않았어요.",
    "no-session": "{subject} Google Drive에서 올리기를 시작하지 못해 올리지 않았어요.",
    "folder-busy": "{subject} Google Drive 폴더를 만드는 중이라 이번에는 올리지 않았어요.",
    "folder-unknown": "{subject} Google Drive 폴더가 만들어졌는지 확인하지 못해 이번에는 올리지 않았어요.",
    "folder-unavailable": "{subject} Google Drive 폴더를 쓸 수 없어 올리지 않았어요.",
    "server-slow": "{subject} 서버에서 시간이 모자라 이번에는 올리지 않았어요.",
    "server-fault": "{subject} 서버에서 처리하지 못해 올리지 않았어요.",
    "failed": "{subject} Google Drive에 올리지 못했어요. 원인은 확인하지 못했어요.",
    "busy": "{subject} 앞서 올린 결과를 아직 확인하지 못해 이번에는 다시 올리지 않았어요.",
    "prepared": "{subject} 조금 전에 올리려던 준비가 남아 있어 이번에는 올리지 않았어요.",
    "result-unknown": "{subject} 앞서 올린 결과를 확인하지 못해 이번에는 올리지 않았어요.",
    "rate": "{subject} Google Drive 요청 한도에 걸려 이번에는 올리지 않았어요.",
    "quota": "{subject} 정해진 시간 안에 올릴 수 있는 파일 수를 넘어 이번에는 올리지 않았어요.",
    "request-limit": "{subject} 짧은 시간에 요청이 많아 이번에는 올리지 않았어요.",
    "slow": "{subject} 올리는 데 시간이 오래 걸려 Google Drive에 올리지 않았어요.",
    "not-supported": "{subject} 서버에서 Google Drive에 올리는 기능을 아직 쓸 수 없어 올리지 않았어요.",
    "signed-out": "{subject} Teacher Manager에 로그인되어 있지 않아 Google Drive에 올리지 않았어요.",
    "too-large": "{subject} 50MB를 넘어 Google Drive에 올리지 않았어요.",
    "over-limit": "첨부파일이 25개를 넘어 Google Drive에 올리지 않았어요.",
    "blocked": "{subject} 실행 파일 형식이라 Google Drive에 올리지 않았어요.",
    "empty": "{subject} 내용이 없는 파일이라 Google Drive에 올리지 않았어요.",
    "changed": "{subject} 파일이 바뀌는 중이라 Google Drive에 올리지 않았어요.",
    "locked": "{subject} 다른 프로그램이 쓰고 있어 Google Drive에 올리지 않았어요.",
    "missing": "{subject} 이 컴퓨터의 다운로드 폴더에서 다시 찾지 못해 Google Drive에 올리지 않았어요.",
}
_LOCAL_COPY_TEXT = "파일은 이 컴퓨터의 Brity 다운로드 폴더에 그대로 있어요."


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # A session address is used as given; nothing is sent to another address.


class _Budget:
    """The time one message's files may take. Every network wait is the smaller of its own limit and
    what is left; uploads end before the part that is kept for the confirm call."""

    def __init__(self, clock, seconds=UPLOAD_BUDGET_SECONDS, reserve=CONFIRM_RESERVE_SECONDS):
        self._clock = clock
        self.deadline = clock() + seconds
        self.upload_deadline = self.deadline - reserve

    def now(self) -> float:
        return self._clock()

    def left(self) -> float:
        return self.deadline - self._clock()

    def upload_left(self) -> float:
        return self.upload_deadline - self._clock()

    def wait(self) -> float:
        """The longest one step of an upload may wait now."""
        return max(0.1, min(SOCKET_TIMEOUT_SECONDS, self.upload_left()))

    def call_deadline(self, final: bool = False) -> float:
        """Until when one server call may wait, on the clock of ``time.monotonic``."""
        return self._clock() + max(0.0, min(SERVER_CALL_SECONDS, self.left() if final else self.upload_left()))


class _TimedFile:
    """The body of one upload: exactly the bytes that were hashed, read only while time is left.

    started   the connection asked for the first bytes, so the upload began
    complete  every byte was handed to the connection and it came back for more
    expired   reading stopped because the time was used up before every byte was handed over
    unreadable  the file could not be read to its hashed length
    """

    def __init__(self, handle, size, budget, tick=None):
        self._handle = handle
        self._size = size
        self._budget = budget
        self._tick = tick
        self._ticked = budget.now()
        self.sent = 0
        self.started = False
        self.complete = False
        self.expired = False
        self.unreadable = False

    def read(self, amount=-1):
        self.started = True
        left = self._size - self.sent
        if left <= 0:
            # Asked first: a body that has fully left is complete even when the time ends right here, so its
            # result is "unknown" (read by the server), never "not uploaded".
            self.complete = True
            return b""
        if self._budget.upload_left() <= 0:
            self.expired = True
            raise TimeoutError("upload time used up")
        now = self._budget.now()
        if self._tick is not None and now - self._ticked >= _TICK_SECONDS:
            self._ticked = now
            try:
                self._tick()  # a long upload renews its progress note
            except Exception:  # noqa: BLE001 - a progress note never stops an upload
                pass
        try:
            chunk = self._handle.read(left if amount is None or amount < 0 else min(amount, left))
        except OSError:
            self.unreadable = True
            raise
        if not chunk:
            self.unreadable = True  # shorter than when it was hashed: Google would wait for the rest
            raise OSError("file changed while it was read")
        self.sent += len(chunk)
        return chunk


def is_drive_link(value) -> bool:
    return isinstance(value, str) and len(value) <= 500 and bool(_DRIVE_LINK_RE.fullmatch(value))


# HWP-DOWNLOAD-01 (owner 2026-11-27 「둘다 다운로드로 바꿔 … 학교 문서는 hwp가 많은데 … 구글 문서 읽는 프로그램이
# 못읽어」): Google Drive's viewer cannot show these, so their link downloads the file instead of opening the viewer.
DOWNLOAD_SUFFIXES = frozenset({".hwp", ".hwpx"})


def downloads_instead(name) -> bool:
    """True for a file whose Drive link is given in its download form (by its name's ending)."""
    return Path(str(name or "")).suffix.casefold() in DOWNLOAD_SUFFIXES


def download_link(link, account: str = "") -> str:
    """The download form of a Drive file link (the shape of Drive's own webContentLink), or "" when the
    link is not a Drive file link. account (the signed-in teacher's address) is named in the link as
    `authuser`: without it a browser signed in to several Google accounts asks with its first account and
    Google answers 403 for the owner's own file (seen on the installed app, 2026-11-27). The account
    chooser used for the view link does not carry the account through the download's redirect."""
    from brity_bridge import google_account

    file_id = _drive_file_id(link) if is_drive_link(link) else ""
    if not file_id:
        return ""
    url = f"https://drive.google.com/uc?export=download&id={file_id}"
    if google_account.is_goedu_email(account):
        url += "&authuser=" + urllib.parse.quote(account.strip(), safe="")
    return url


def _row(name: str, state: str = "") -> dict:
    # sent: an upload of this file was started (now or in an earlier run), so it is never sent again.
    return {"name": name, "state": state, "key": "", "file_url": "", "title": "", "mime_type": "", "sent": False}


def _unique_names(names) -> list[str]:
    return list(dict.fromkeys(str(name) for name in (names or ()) if str(name)))


def not_uploaded_rows(names, state: str, previous=None) -> list[dict]:
    """Rows for a message whose files were not sent in this run, all for the same reason.
    A settled row of an earlier run (previous) is kept as it is."""
    kept = {str(row.get("name")): row for row in (previous or ()) if isinstance(row, dict) and _settled(row)}
    rows = []
    for name in _unique_names(names):
        row = dict(kept[name]) if name in kept else _row(name, state)
        if name not in kept and state == "unknown":
            row["sent"] = True  # "unknown" always means bytes may have left this PC: never sent again
        rows.append(row)
    return rows


def clean_rows(value) -> list[dict] | None:
    """The saved upload result of a message, or None when none was saved. Unknown values are dropped."""
    if not isinstance(value, list):
        return None
    rows = []
    for item in value:
        if not isinstance(item, dict) or not str(item.get("name") or ""):
            continue
        state = str(item.get("state") or "")
        link = str(item.get("file_url") or "")
        row = _row(str(item["name"]), state if state in _STATES else "failed")
        # An unknown result always means bytes may have left this PC.
        row["sent"] = item.get("sent") is True or row["state"] == "unknown"
        if row["state"] in LINKED_STATES and is_drive_link(link):
            row["file_url"] = link
            row["title"] = str(item.get("title") or "")[:255]
            mime = str(item.get("mime_type") or "")
            row["mime_type"] = mime if _MIME_RE.fullmatch(mime) else ""
        elif row["state"] in LINKED_STATES:
            row["state"], row["sent"] = "unknown", True
        key = str(item.get("key") or "")
        row["key"] = key if _KEY_RE.fullmatch(key) else ""
        rows.append(row)
    return rows


def _settled(row) -> bool:
    """A result a later run keeps: the file is in Drive, or its upload was started (never sent again)."""
    return row.get("state") in LINKED_STATES or row.get("sent") is True


def needs_another_run(rows) -> bool:
    """True when a resumed run still has something to do for these files: a file for which nothing was
    sent (a passing reason), or a started upload whose result is still to be read. A result is read by
    the file's key: an unknown row without one can never be settled and is no reason for a run."""
    return any(isinstance(row, dict) and (not _settled(row) or (row.get("state") == "unknown" and bool(row.get("key"))))
               for row in (rows or ()))


def _drive_file_id(link: str) -> str:
    match = _DRIVE_LINK_RE.fullmatch(link)
    return match.group("id") if match else ""


def calendar_attachments(rows) -> list[dict]:
    """The Calendar `attachments` value: one entry per Drive file, in the message's order.

    It holds only what the server accepts (a Drive file link, each file ID once, at most 25), so a
    registration is never refused because of its attachments.
    """
    found: dict[str, dict] = {}
    for row in rows or ():
        if not isinstance(row, dict):
            continue
        link = row.get("file_url")
        if row.get("state") not in LINKED_STATES or not is_drive_link(link):
            continue
        file_id = _drive_file_id(link)
        if not file_id or file_id in found:
            continue
        entry = {"fileUrl": link}
        title = str(row.get("title") or attachment_display_name(row.get("name")))[:255]
        if title:
            entry["title"] = title
        if _MIME_RE.fullmatch(str(row.get("mime_type") or "")):
            entry["mimeType"] = row["mime_type"]
        found[file_id] = entry
    return list(found.values())[:MAX_FILES]


def attach(actions, rows) -> list:
    """Put the Drive files on every calendar action. Tasks and notices are left as they are."""
    attachments = calendar_attachments(rows)
    if not attachments:
        return list(actions)
    result = []
    for action in actions:
        if action.kind != "calendar":
            result.append(action)
            continue
        payload = dict(action.payload)
        payload["attachments"] = [dict(entry) for entry in attachments]
        result.append(replace(action, payload=payload))
    return result


def summarize(rows, attached: bool = False) -> tuple[str, str]:
    """(status, sentence) of one message's uploads.

    The sentence speaks about the upload only. ``attached`` is True only when every calendar item of
    this run answered that its files are on the event; only then may the sentence say so. A second
    name with the same bytes is not counted: the file was uploaded once.
    """
    rows = [row for row in (rows or ()) if isinstance(row, dict)]
    if not rows:
        return "", ""
    linked = [row for row in rows if row.get("state") in LINKED_STATES]
    fresh = sum(row.get("state") == "uploaded" for row in linked)
    reused = sum(row.get("state") == "reused" for row in linked)
    sentences = []
    if fresh or reused:
        if attached:
            if not reused:
                sentences.append(f"첨부파일 {fresh}개를 Google Drive에 올려 일정에 붙였어요.")
            elif not fresh:
                sentences.append("같은 파일이 이미 Google Drive에 있어 다시 올리지 않고 일정에 붙였어요.")
            else:
                sentences.append(
                    f"첨부파일 {fresh + reused}개를 일정에 붙였어요. {fresh}개는 Google Drive에 새로 올렸고 "
                    f"{reused}개는 이미 올라가 있던 파일이에요."
                )
        elif not reused:
            sentences.append(f"첨부파일 {fresh}개를 Google Drive에 올렸어요.")
        elif not fresh:
            sentences.append("같은 파일이 이미 Google Drive에 있어 다시 올리지 않았어요.")
        else:
            sentences.append(f"첨부파일 {fresh}개를 Google Drive에 올렸어요. {reused}개는 이미 올라가 있던 파일이에요.")
    not_linked = [row for row in rows if row.get("state") not in LINKED_STATES]
    for state in NOT_LINKED_STATES:
        count = sum(row.get("state") == state for row in not_linked)
        if not count:
            continue
        subject = "첨부파일은" if count == len(rows) else f"첨부파일 {count}개는"
        sentences.append(_NOT_LINKED_TEXTS[state].format(subject=subject))
    if any(row.get("state") != "missing" for row in not_linked):
        sentences.append(_LOCAL_COPY_TEXT)
    if len(linked) == len(rows):
        status = "uploaded"
    elif linked:
        status = "partial"
    else:
        status = "unknown" if any(row.get("state") == "unknown" for row in rows) else "not-uploaded"
    return status, " ".join(sentences)


def toast_note(rows, attached: bool = False) -> str:
    """The Drive sentence for the result toast: none when the server has no upload routes yet."""
    if any(isinstance(row, dict) and row.get("state") == "not-supported" for row in (rows or ())):
        return ""
    return summarize(rows, attached)[1]


def _mime_type(name: str) -> str:
    suffix = Path(name).suffix.casefold()
    guessed = _MIME_BY_SUFFIX.get(suffix) or mimetypes.guess_type(name)[0] or ""
    return guessed if _MIME_RE.fullmatch(guessed) else "application/octet-stream"


def _fingerprint(path: Path) -> tuple[str, int]:
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


def _is_session_address(value) -> bool:
    if not isinstance(value, str) or not 0 < len(value) <= 4000 or any(ch.isspace() or ord(ch) < 32 for ch in value):
        return False
    try:
        parsed = urllib.parse.urlsplit(value)
    except ValueError:
        return False
    return (
        parsed.scheme == "https"
        and parsed.netloc == _UPLOAD_HOST
        and parsed.path == _UPLOAD_PATH
        and bool(urllib.parse.parse_qs(parsed.query).get("upload_id"))
    )


def _opener(budget):
    """An opener whose connection waits, at every step, at most what is left of the upload time."""

    class Connection(tls.FailoverHTTPSConnection):
        def _bound(self):
            if self.sock is not None:
                try:
                    self.sock.settimeout(budget.wait())
                except OSError:
                    pass

        def send(self, data):
            self._bound()  # the headers and every block of the file are written under the same rule
            return super().send(data)

        def getresponse(self):
            self._bound()  # the wait for Google's answer
            return super().getresponse()

    class Handler(urllib.request.HTTPSHandler):
        def https_open(self, req):
            return self.do_open(Connection, req, context=self._context)

    return urllib.request.build_opener(_NoRedirect, Handler(context=tls.https_context()))


def _file_id(raw: bytes) -> str:
    try:
        value = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeError):
        return ""
    found = value.get("id") if isinstance(value, dict) else ""
    return found if isinstance(found, str) and _FILE_ID_RE.fullmatch(found) else ""


def _refusal(error: urllib.error.HTTPError) -> str:
    """Google answered and refused the bytes. Only a full Drive is told apart; a reason text is never kept."""
    try:
        value = json.loads(error.read(_MAX_ANSWER_BYTES).decode("utf-8"))
        reasons = [str(item.get("reason")) for item in value["error"]["errors"] if isinstance(item, dict)]
    except (OSError, ValueError, UnicodeError, KeyError, TypeError, AttributeError, http.client.HTTPException):
        reasons = []
    return "storage-full" if error.code == 403 and "storageQuotaExceeded" in reasons else "failed"


def _transient(code: int) -> bool:
    return code in {408, 429} or code >= 500


def _send(address: str, path: Path, size: int, mime: str, budget: _Budget, tick=None) -> tuple[str, str]:
    """One PUT of the whole file inside the message's time. Returns (outcome, detail):

    done        Google answered with the file id (detail)
    unknown     every byte left this PC but no usable answer was read; detail "no-answer" when no
                answer came at all. The server reads Drive to settle it; nothing is sent again.
    incomplete  the upload did not finish for certain; detail is the file's state
    cut         the connection broke before the last byte, without an answer: unfinished for certain
    refused     Google answered and refused; detail is the file's state
    unreached   no connection was made: not one byte of the file left this PC
    unopened    the file could not be opened: nothing was sent; detail is the file's state
    """
    try:
        handle = path.open("rb")
    except PermissionError:
        return "unopened", "locked"  # another program holds the file
    except OSError:
        return "unopened", "missing"
    with handle:
        body = _TimedFile(handle, size, budget, tick)
        request = urllib.request.Request(address, data=body, method="PUT", headers={
            "Content-Length": str(size), "Content-Type": mime,
        })
        try:
            with _opener(budget).open(request, timeout=budget.wait()) as response:
                found = _file_id(response.read(_MAX_ANSWER_BYTES))
                return ("done", found) if found else ("unknown", "")
        except urllib.error.HTTPError as error:
            if error.code == 308:
                return "incomplete", "failed"  # Google says it has only a part, and nothing more is sent
            if _transient(error.code):
                return "unknown", ""
            return "refused", _refusal(error)
        except (OSError, http.client.HTTPException):
            if not body.started:
                return "unreached", "unreached"
            if body.complete:
                return "unknown", "no-answer"  # all bytes left; only the answer is missing
            if body.unreadable:
                return "incomplete", "changed"
            if body.expired or budget.upload_left() <= 0:
                return "incomplete", "slow"  # the time ended before the last byte: unfinished for certain
            return "cut", "failed"


def _session_result(address: str, size: int, budget: _Budget, sleeper) -> tuple[str, str]:
    """What Google holds for an upload whose answer did not arrive: at most three reads inside the
    upload time, never a resend. Only a file id settles it here; anything else stays unknown and the
    server reads Drive (a part reported right after the last byte may still become the whole file)."""
    for delay in READ_DELAYS:
        if budget.upload_left() < delay + _MIN_STEP_SECONDS:
            break
        if delay:
            sleeper(delay)
        request = urllib.request.Request(address, data=b"", method="PUT", headers={
            "Content-Length": "0", "Content-Range": f"bytes */{size}",
        })
        try:
            with _opener(budget).open(request, timeout=budget.wait()) as response:
                found = _file_id(response.read(_MAX_ANSWER_BYTES))
                if found:
                    return "done", found
        except urllib.error.HTTPError as error:
            if error.code != 308 and not _transient(error.code):
                break  # the session tells nothing more
        except (OSError, http.client.HTTPException):
            pass
    return "unknown", ""


def _answer_code(answer) -> str:
    body = getattr(answer, "body", None)
    code = body.get("error") if isinstance(body, dict) else ""
    return code if isinstance(code, str) else ""


def _request_state(answer) -> str:
    """Why a whole request gave no result list. No session address reached this PC, so nothing was sent."""
    code = _answer_code(answer)
    if code in _CODE_STATES:
        return _CODE_STATES[code]
    if getattr(answer, "session_ended", False) or getattr(answer, "status", 0) == 401:
        return "signed-out"
    if getattr(answer, "status", 0) == 404:
        return "not-supported"  # a server without these routes: today's behaviour stays
    return "failed"


def _results_by_key(answer) -> dict[str, dict] | None:
    body = getattr(answer, "body", None)
    if getattr(answer, "status", 0) != 200 or not isinstance(body, dict) or not isinstance(body.get("results"), list):
        return None
    return {str(item.get("key")): item for item in body["results"] if isinstance(item, dict)}


def _take_link(row: dict, result: dict, state: str) -> bool:
    link = result.get("fileUrl")
    if result.get("status") != "ready" or not is_drive_link(link):
        return False
    mime = str(result.get("mimeType") or "")
    row.update(state=state, file_url=link, title=str(result.get("title") or "")[:255],
               mime_type=mime if _MIME_RE.fullmatch(mime) else "")
    return True


def _notify(callback) -> None:
    if callback is not None:
        try:
            callback()
        except Exception:  # noqa: BLE001 - a progress note never decides what happens to the files
            pass


def _call(client, route: str, body: dict, deadline: float):
    """One server call inside the time that is left. None when it could not be made or was not answered."""
    try:
        return client.data_call(route, body, deadline=deadline)
    except Exception:  # noqa: BLE001 - no answer: the caller treats the request as not answered
        return None


def _local_file(download_dir, row: dict) -> dict | None:
    """Check one file on this PC and name it by its bytes. Sets the row's state when it cannot be sent."""
    try:
        path = resolve_local_attachment(Path(download_dir), row["name"])
        before = path.stat()
        if before.st_size > MAX_FILE_BYTES:
            row["state"] = "too-large"
            return None
        key, size = _fingerprint(path)
        after = path.stat()
    except BlockedAttachmentType:
        row["state"] = "blocked"
        return None
    except PermissionError:
        row["state"] = "locked"  # another program holds the file open
        return None
    except (InvalidAttachmentName, AttachmentNotFound, OSError):
        row["state"] = "missing"
        return None
    if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns) or size != after.st_size:
        row["state"] = "changed"  # still being written: its bytes are not settled yet
        return None
    if size > MAX_FILE_BYTES:
        row["state"] = "too-large"
        return None
    if size < 1:
        row["state"] = "empty"
        return None
    row["key"] = key
    return {"path": path, "size": size, "mtime_ns": after.st_mtime_ns}


def _close_rows(rows, first_by_key) -> list[dict]:
    """Every row gets its final state. A second name with the same bytes shares the first one's file, and a
    ``sent`` mark is never taken away."""
    for row in rows:
        first = first_by_key.get(row["key"]) if row["key"] else None
        if first is not None and first is not row:
            row.update(state="same" if first["state"] in LINKED_STATES else first["state"], sent=row["sent"] or first["sent"],
                       file_url=first["file_url"], title=first["title"], mime_type=first["mime_type"])
        elif not row["state"]:
            row["state"] = "failed"
    return rows


def upload_message_files(download_dir, names, client, *, previous=None, sleeper=time.sleep, clock=time.monotonic,
                         send=_send, session_result=_session_result, on_start=None, on_file=None, note=None) -> list[dict]:
    """Upload one message's files and return a row per file name. It never raises.

    previous is the result an earlier run of the same message saved. Its settled rows are kept: a
    file that is in Drive, and a file whose upload was started (never sent again; an unknown result
    is only read again). Bytes with a started upload are not sent again under another name either.
    Every other file is tried again, because nothing of it was sent.
    on_start is called once, right before the server is asked for upload sessions; on_file before
    each file is sent and every 30 seconds while one is being sent.
    note (DRIVE-META-01): the message's title, sender, sent time, recipients, handled time and ID, which the
    server writes into each new Drive file's description and private properties. Never logged here.
    """
    budget = _Budget(clock)
    rows = [_row(name) for name in _unique_names(names)]
    if len(rows) > MAX_FILES:
        return [_row(row["name"], "over-limit") for row in rows]
    first_by_key: dict[str, dict] = {}
    try:
        return _upload_rows(rows, first_by_key, budget, download_dir, client, previous, sleeper, send,
                            session_result, on_start, on_file, note)
    except Exception:  # noqa: BLE001 - whatever stopped the run, the rows say only what is known
        try:
            # A file whose PUT was started keeps its key and is "unknown": a later run reads it and never
            # sends it again. A file for which nothing was sent keeps its key and is tried again ("failed").
            for row in rows:
                if row["sent"] and not row["state"]:
                    row["state"] = "unknown"
            return _close_rows(rows, first_by_key)
        except Exception:  # noqa: BLE001 - nothing is known any more: no file is ever sent again
            for row in rows:
                if row.get("state") not in LINKED_STATES:
                    row["state"], row["sent"] = "unknown", True
            return rows


def _upload_rows(rows, first_by_key, budget, download_dir, client, previous, sleeper, send, session_result,
                 on_start, on_file, note=None) -> list[dict]:
    kept = {str(row.get("name")): row for row in (previous or ()) if isinstance(row, dict) and _settled(row)}
    local: dict[str, dict] = {}  # by row name: path, size, mtime
    pending: list[dict] = []  # asked for an upload session in this run
    recheck: list[dict] = []  # a started upload of an earlier run with an unknown result: read, never sent
    # What an earlier run settled comes first, whatever the order of the names: bytes with a started upload
    # are never sent again under another name of the message (C7).
    for row in rows:
        old = kept.get(row["name"])
        if old is None:
            continue
        row.update({field: old.get(field, row[field]) for field in row})
        if row["key"]:
            first = first_by_key.setdefault(row["key"], row)
            if first is row and row["state"] == "unknown":
                recheck.append(row)
    for row in rows:
        if row["name"] in kept:
            continue
        if budget.upload_left() < _MIN_STEP_SECONDS:
            row["state"] = "slow"
            continue
        entry = _local_file(download_dir, row)
        if entry is None:
            continue
        local[row["name"]] = entry
        if first_by_key.setdefault(row["key"], row) is row:
            pending.append(row)

    def finish() -> list[dict]:
        return _close_rows(rows, first_by_key)

    def fail_pending(state: str) -> None:
        for row in pending:
            if not row["state"]:
                row["state"] = state

    if not pending and not recheck:
        return finish()
    if client is None:
        fail_pending("failed")
        return finish()
    confirm: list[dict] = []
    results: dict[str, dict] = {}
    if pending:
        if budget.upload_left() < _MIN_STEP_SECONDS:
            fail_pending("slow")
        else:
            _notify(on_start)
            # NOTE-MERGE-01: a merged note's files each come from their own original note; note["files"] maps a
            # file name to that note's details (a server without it reads the message's note only).
            own_notes = note.get("files") if isinstance(note, dict) and isinstance(note.get("files"), dict) else {}
            body = {"files": [{
                "key": row["key"], "size": local[row["name"]]["size"],
                "name": (attachment_display_name(row["name"]) or row["name"])[:255],
                "mimeType": _mime_type(row["name"]),
                **({"note": dict(own_notes[row["name"]])} if isinstance(own_notes.get(row["name"]), dict) else {}),
            } for row in pending]}
            if note:
                # a server without DRIVE-META-01 leaves the field unread
                body["note"] = {key: value for key, value in dict(note).items() if key not in ("files", "folder")}
                # ATTACH-ONCE-01 (owner 2026-12-04): a new file goes straight into this note's own Drive folder (the
                # server makes that folder once, by the same claim the note's Docs use). A server without it leaves
                # the field unread and uploads into 「Teacher Manager 첨부파일」 as before.
                if isinstance(note, dict) and isinstance(note.get("folder"), str) and note["folder"].strip() and note.get("id"):
                    body["noteFolder"] = note["folder"].strip()[:120]
            answer = _call(client, SESSIONS_ROUTE, body, budget.call_deadline())
            found = _results_by_key(answer) if answer is not None else None
            if found is None:
                # No list came back, so no session address reached this PC: nothing was uploaded.
                fail_pending(_request_state(answer) if answer is not None else "failed")
            else:
                results = found
    stopped = ""  # set once Google's upload address gave no answer: the files after it are not tried
    for row in pending:
        if row["state"]:
            continue
        result = results.get(row["key"]) or {}
        status = result.get("status")
        if _take_link(row, result, "reused"):
            continue
        if status != "upload" or not _is_session_address(result.get("uploadUrl")):
            row["state"] = _code_state(result.get("code"), row["sent"])
            continue
        if stopped:
            row["state"] = stopped
            continue
        if budget.upload_left() < _MIN_STEP_SECONDS:
            row["state"] = "slow"  # the time ended before this upload started
            continue
        entry = local[row["name"]]
        try:
            now = entry["path"].stat()
        except OSError:
            row["state"] = "missing"
            continue
        if (now.st_size, now.st_mtime_ns) != (entry["size"], entry["mtime_ns"]):
            row["state"] = "changed"  # not the bytes that were hashed any more
            continue
        address = result["uploadUrl"]
        _notify(on_file)
        row["sent"] = True  # from here a byte may leave this PC
        try:
            outcome, detail = send(address, entry["path"], entry["size"], _mime_type(row["name"]), budget, on_file)
        except Exception:  # noqa: BLE001 - after a PUT may have left, the result is unknown, never "failed"
            outcome, detail = "unknown", "no-answer"
        # The upload counts as started unless not one byte of the file can have left.
        row["sent"] = outcome not in {"unreached", "unopened"}
        if outcome == "unknown":
            if detail == "no-answer":
                stopped = "no-answer"
            try:
                read, found_id = session_result(address, entry["size"], budget, sleeper)
            except Exception:  # noqa: BLE001 - a read never changes what was sent
                read, found_id = "unknown", ""
            outcome, detail = ("done", found_id) if read == "done" and found_id else ("unknown", "")
        if outcome == "done":
            row["state"] = "unknown"  # until the server has read the file in Drive
            confirm.append({"key": row["key"], "fileId": detail})
        elif outcome == "unknown":
            row["state"] = "unknown"
            confirm.append({"key": row["key"]})
        else:
            row["state"] = detail or "failed"
            if outcome == "unreached":
                stopped = "unreached"
            elif outcome == "cut":
                stopped = "no-answer"  # the connection broke: the other files are not tried on it
    confirm.extend({"key": row["key"]} for row in recheck)
    if confirm and budget.left() >= _MIN_STEP_SECONDS:
        # One attempt: a lost answer leaves the files "unknown", and the server settles them by reads later.
        confirmed = _results_by_key(_call(client, CONFIRM_ROUTE, {"files": confirm}, budget.call_deadline(final=True))) or {}
        for row in [*pending, *recheck]:
            if row["state"] != "unknown":
                continue
            result = confirmed.get(row["key"]) or {}
            if not _take_link(row, result, "uploaded") and result.get("status") == "rejected":
                state = _code_state(result.get("code"), row["sent"])
                # Without the permission the server could not read Drive, so whether the file that was
                # sent arrived stays unknown: it is not called "not uploaded".
                if state != "permission":
                    row["state"] = state
    return finish()
