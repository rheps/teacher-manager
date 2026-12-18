# skills/teacher-task-manager/scripts/dashboard/bridge.py
"""pywebview js_api — 화면(JS)이 부르는 유일한 문.

규칙: 이 파일은 표시 문구 조립과 engine 호출만 한다. 화면 로직을 JS에,
업무 로직을 engine 밖에 두지 않는다. 모든 공개 메서드는 guarded로 감싸
{"ok": true, "data": ...} / {"ok": false, "error": "한국어 한 문장"}만 돌려준다.
"""
from __future__ import annotations

import functools
import json
import hashlib
import os
import platform
import re
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from contextlib import contextmanager, nullcontext
from dataclasses import asdict, dataclass, replace
from datetime import datetime
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from brity_bridge import (
    account_sessions,
    bundle_paths,
    capture_store,
    capture_view,
    structure_summary,
    component_lock,
    dns_warm,
    error_reports,
    google_account,
    note_ai_server,
    note_merge,
    paths,
    pipeline,
    process_win,
    recovery,
    reregister,
    status_log,
)
from brity_bridge.settings import load_settings
from dashboard import account_settings_sync
from dashboard import ai_key_auto
from dashboard import attendance_ai
from dashboard import engine
from dashboard import external_url
from dashboard import neis_auto
from dashboard import problem_guidance
from dashboard import server_session
from dashboard import tool_windows
from dashboard import version

SETUP_STATE_NAME = "setup-state.json"
SETUP_STATE_VERSION = 3
SETUP_LAST_STEP = 9
_FRESH_STATE = {
    "version": SETUP_STATE_VERSION,
    "completed": False,
    "step": 1,
    "max_step": 1,
    "draft": {"profile": {}, "grid": [], "bridge": {}},
}
_V1_STEP_TO_V2 = {1: 1, 2: 3, 3: 4, 4: 5, 5: 6, 6: 7, 7: 9}
_ATTENDANCE_AI_PROOF_MESSAGE = (
    "출석부 안의 연결 확인 표시가 없거나 맞지 않아요. 출석부를 열고 "
    "[처음 한 번 설정하기]에서 [처음 설정 한 번에 끝내기]를 누른 뒤 "
    "연결 확인하고 계속해 주세요."
)
# 실패 화면의 제목이다. 무엇을 못 했는지 한 문장만 적고, 사용자가 할 일은 여기에
# 쓰지 않는다 — 행동 안내는 problem_guidance의 작업 종류 표가 정한다(2026-09-02).
_DEFAULT_SCREEN_FAILURE = "작업을 마치지 못했어요."
_SCREEN_FAILURES = {
    "get_app_info": "프로그램을 여는 데 필요한 정보를 읽지 못했어요.",
    "save_setup_state": "처음 설정 내용을 저장하지 못했어요.",
    "finish_setup": "처음 설정을 마무리하지 못했어요.",
    "read_profile": "이 컴퓨터에 저장된 내 정보를 읽지 못했어요.",
    "read_grid": "이 컴퓨터에 저장된 시간표를 읽지 못했어요.",
    "get_messenger_settings": "이 컴퓨터에 저장된 메신저 설정을 읽지 못했어요.",
    "save_messenger": "이 컴퓨터 설정을 저장하지 못했어요.",
    "apply_all": "이 컴퓨터 설정을 저장하고 적용하지 못했어요.",
    "choose_attachment_folder": "첨부파일 폴더를 열지 못했어요.",
    "check_attachment_folder": "첨부파일 폴더 상태를 확인하지 못했어요.",
    "computer_status": "이 컴퓨터의 준비 상태를 확인하지 못했어요.",
    "google_status": "Google 연결 상태를 확인하지 못했어요.",
    "list_calendars": "캘린더 목록을 가져오지 못했어요.",
    "list_tasklists": "할 일 목록을 가져오지 못했어요.",
    "gws_login_start": "Google 로그인을 시작하지 못했어요.",
    "gws_login_status": "Google 로그인 상태를 확인하지 못했어요.",
    "gws_logout": "Google 로그아웃을 마치지 못했어요.",
    "ensure_calendar_named": "캘린더를 만들지 못했어요.",
    "ensure_tasklist_named": "할 일 목록을 만들지 못했어요.",
    "open_url": "안전한 https 주소만 열 수 있어요.",
    "open_ai_limit": "한도 페이지를 열지 못했어요.",
    "open_sms": "문자 앱을 열지 못했어요.",
    "open_picture_guide": "방법 안내를 기본 브라우저에서 열지 못했어요.",
    "retry_capture": "실패한 항목을 다시 처리하지 못했어요.",
    "capture_board_page": "경기도교육청 Brity messenger 쪽지 기록을 읽지 못했어요.",
    "capture_detail": "경기도교육청 Brity messenger 쪽지 내용을 읽지 못했어요.",
    "capture_open_attachment": "첨부파일을 열지 못했어요.",
    "capture_summary_start": "내용 요약정리를 시작하지 못했어요.",
    "capture_summary_status": "내용 요약정리 상태를 읽지 못했어요.",
    "ai_cli_check": "설치된 AI CLI의 상태를 확인하지 못했어요.",
    "ai_cli_install": "AI CLI 설치를 시작하지 못했어요.",
    "ai_cli_update": "AI CLI 업데이트를 시작하지 못했어요.",
    "ai_cli_programs": "AI CLI의 설치 상태를 읽지 못했어요.",
    "ai_cli_login": "AI CLI의 로그인 화면을 열지 못했어요.",
    "ai_cli_switch_account": "AI CLI를 다른 계정으로 로그인하는 것을 시작하지 못했어요.",
    "ai_cli_set_auto_update": "CLI 자동 업데이트 선택을 저장하지 못했어요.",
    "hotkey_outputs_set": "단축키로 만들 것 선택을 저장하지 못했어요.",
}


class ScreenSafeError(RuntimeError):
    """A fixed Korean sentence intentionally prepared for the screen."""


class ServerSessionEnded(ScreenSafeError):
    """The server refused this PC's session: the screen reads the status and asks for 다시 로그인."""

    code = "SIGNIN_REQUIRED"


class GooglePermissionRequired(ScreenSafeError):
    """A target route answered that the grant lacks a capability: 권한 다시 승인, not a login."""

    code = "GOOGLE_PERMISSION_REQUIRED"


class AttendanceScriptChangedOutsideError(ScreenSafeError):
    """편집본이 프로그램 밖에서 바뀐 결정적 상태 — 되풀이하지 않고 출결 탭의 현재 상태 확인을 안내한다."""


class _AttendanceRemoteWorkLease:
    """백그라운드 로그인 종료까지 공용 출결 잠금의 소유권을 보관한다."""

    def __init__(self, context):
        self._context = context
        self._release_lock = threading.Lock()

    @classmethod
    def acquire(cls, config_dir, **lock_options):
        context = engine.attendance_remote_work_lock(config_dir, **lock_options)
        context.__enter__()
        return cls(context)

    def release(self):
        with self._release_lock:
            context = self._context
            self._context = None
        if context is not None:
            context.__exit__(None, None, None)


def _ok(data):
    return {"ok": True, "data": data}


_GRANT_MISSING_TEXT = "Google 권한을 다시 승인해 주세요."
_TARGET_ROUTES = {
    "calendar": ("/v1/data/targets/calendars", "calendars"),
    "tasklist": ("/v1/data/targets/tasklists", "tasklists"),
}
_TARGET_CHECK_LIMIT = 10
_TARGET_STATE_DETAILS = {
    ("calendar", "ready"): "연결됨",
    ("tasklist", "ready"): "연결됨",
    ("calendar", "unavailable"): "저장된 캘린더에 일정을 등록할 수 없어요. 접근 권한을 확인하거나 다른 캘린더를 골라 주세요.",
    ("tasklist", "unavailable"): "저장된 할 일 목록을 사용할 수 없어요. 접근 권한을 확인하거나 다른 목록을 골라 주세요.",
}


def _server_error_code(body) -> str:
    return str(body.get("error") or "") if isinstance(body, dict) else ""


def _target_row(kind, row) -> dict:
    """The row shape the screen has always had. `owned` is the server's rule for a named target."""
    if kind == "calendar":
        return {**row, "id": str(row["id"]), "name": str(row.get("name") or ""), "owned": row.get("accessRole") == "owner"}
    return {**row, "id": str(row["id"]), "name": str(row.get("title") or row.get("name") or ""), "owned": True}


def _signed_in_identity(email, me) -> dict:
    """The fields of GET /v1/me under their own names. Declined scopes do not stop a sign-in:
    each missing capability asks for 권한 다시 승인 where it is needed (SIGN-IN)."""
    return {
        "logged_in": True,
        "account_allowed": True,
        "user": email,
        "login_state": "logged_in",
        "error_code": "",
        "authorization_state": "ready",
        "authorization_detail": "로그인과 필요한 Google 권한을 확인했어요.",
        **{key: me.get(key) for key in ("subjectKey", "activeYear", "hasAnyYear", "currentYearReady", "grant")},
        # NOTE-AI-KEYS-01: whether this account may keep the 쪽지 AI keys (the 기본 설정 row), and whether the server
        # holds each job's key (None: this answer did not say, e.g. the sign-in answer).
        **_note_ai_fields(me),
    }


def _note_ai_fields(me) -> dict:
    found = note_ai_server.read_me(me)
    # SCHOOL-ADMIN: whether the server's school features are on, and the count for 「우리 학교 관리자」 (None: not said).
    alerts = me.get("schoolAlerts") if isinstance(me, dict) else None
    # SCHOOL-ADMIN-12: the switch, told to the owner only ("off", "trial", "on", "unknown"; None: not said).
    mode = me.get("schoolMode") if isinstance(me, dict) else None
    # Owner 2026-12-11: the admin's own view of whether Google refused a stored 쪽지 AI key (None: not said).
    refused = me.get("noteAiRefused") if isinstance(me, dict) and found and found["admin"] else None
    return {"aiAdmin": bool(found and found["admin"]),
            "noteAi": {purpose: found[purpose] for purpose in note_ai_server.PURPOSES} if found else None,
            "noteAiRefused": {purpose: refused.get(purpose) is True for purpose in note_ai_server.PURPOSES}
            if isinstance(refused, dict) else None,
            "schoolFeatures": isinstance(me, dict) and me.get("schoolFeatures") is True,
            "timetable": isinstance(me, dict) and me.get("timetable") is True,
            "schoolMode": mode if mode in ("off", "trial", "on", "unknown") else None,
            "schoolAlerts": alerts if isinstance(alerts, int) and not isinstance(alerts, bool) and 0 <= alerts < 10000 else None}


def _signed_out_identity(ended_code="") -> dict:
    return {
        "logged_in": False,
        "account_allowed": False,
        "user": "",
        "login_state": "logged_out",
        "error_code": ended_code,
        "authorization_state": "login_required",
        "authorization_detail": server_session.SESSION_ENDED_TEXT if ended_code else "Google 로그인이 필요해요.",
        "session_ended": bool(ended_code),
    }


def _identity_unread(*, server_unreachable) -> dict:
    """The check did not finish, which says nothing about the sign-in (LOGIN-17, LOGIN-32)."""
    return {
        "logged_in": False,
        "account_allowed": False,
        "user": "",
        "login_state": "error",
        "error_code": "GWS_AUTH_STATUS_FAILED",
        "authorization_state": "check_failed",
        "authorization_detail": engine.GOOGLE_PERMISSION_CHECK_MESSAGE,
        "server_unreachable": server_unreachable,
    }


def _fail(error, operation: str = "", config_dir=None, reporter=None):
    error_text = None
    if isinstance(error, (recovery.UserActionRequired, recovery.FinalOperationFailure)):
        issue = error.issue
    else:
        message = _SCREEN_FAILURES.get(str(operation or ""), _DEFAULT_SCREEN_FAILURE)
        if isinstance(error, (ScreenSafeError, account_sessions.AccountSessionError)):
            # 화면용으로 준비된 문장을 작업 이름 기반 고정 제목으로 덮지 않는다.
            # 준비된 안내를 사람 행동 안내(needs_user)로 그대로 보여 준다.
            issue = _screen_safe_user_issue(error, operation)
        else:
            issue = recovery.unexpected_final_issue(
                operation=str(operation or "unknown_operation"),
                title=message,
                change_status="작업 결과를 확인하지 못했어요. 현재 화면과 저장된 자료를 확인해 주세요.",
                app_version=version.APP_VERSION,
            )
            # 옛 한 문장 응답(error)은 무엇을 못 했는지(제목)로 유지한다.
            error_text = message
    # 모든 실패는 교사가 할 수 있는 일로 바뀐다. 코드·횟수·식별번호는 기록에만 남는다.
    issue = problem_guidance.apply_guidance(issue, str(operation or issue.operation))
    _record_issue_journal(config_dir, issue, error)
    if reporter is not None:
        try:
            report_state = reporter(issue, error)
            if report_state == "queued":
                issue = issue.mark_report_queued()
            elif report_state is True or report_state == "sent":
                issue = issue.mark_reported()
        except Exception:  # noqa: BLE001 - 보고 실패가 안내를 막으면 안 된다.
            pass
    reply = _issue_reply(issue, error_text=error_text)
    if isinstance(error, external_url.ExternalUrlOpenError):
        reply["error"] = str(error)
        reply["code"] = external_url.NO_EXTERNAL_BROWSER
    elif isinstance(error, engine.AttendanceRemoteWorkBusyError):
        reply["error"] = str(error)
        # Refused before the protected work began: the screen may wait and follow it (PEND-46).
        reply["issue"]["code"] = "ATTENDANCE_REMOTE_BUSY"
    elif isinstance(error, (ServerSessionEnded, GooglePermissionRequired)):
        reply["issue"]["code"] = error.code
    else:
        try:
            from dashboard import central_chat

            if isinstance(error, central_chat.CentralChatError):
                reply["error"] = central_chat._safe_central_error_detail(error)
        except ImportError:
            pass
    return reply


_JOURNAL_MAX_BYTES = 512 * 1024
_JOURNAL_KEEP_LINES = 200
_JOURNAL_FINGERPRINT_KEYS = (
    "operation", "state", "diagnostic_id", "title", "reason", "error_detail",
)
_ATTENDANCE_UI_LOG_LOCK = threading.Lock()
_ATTENDANCE_UI_LOG_MAX_BYTES = 256 * 1024
_ATTENDANCE_UI_EVENTS = frozenset({
    "mount", "unmount", "submit", "queued", "pump_start", "answer", "settled", "removed", "page_exception",
    # REFRESH-LOG-01: the start (state running) and the end (success, error, stale) of a connection refresh.
    "connection_refresh",
})
_ATTENDANCE_UI_STAGES = _ATTENDANCE_UI_EVENTS | frozenset({"error", "unhandledrejection"})
_ATTENDANCE_UI_STATES = frozenset({
    "queued", "running", "success", "blocked", "error", "uncertain", "stale", "hidden", "removed",
})
_ATTENDANCE_UI_ERROR_TYPES = frozenset({
    "Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError",
    "AggregateError", "DOMException", "Unknown",
})
_ATTENDANCE_UI_SCRIPTS = frozenset({"app.js", "attendance.js", "preact.umd.js", "htm.umd.js"})


def _record_attendance_ui_event(config_dir, payload) -> bool:
    """Append only allowlisted structural facts; user data and raw exceptions never reach disk."""
    if not isinstance(payload, dict) or not isinstance(payload.get("event"), str) or payload["event"] not in _ATTENDANCE_UI_EVENTS:
        return False
    try:
        now = datetime.now(recovery.KOREA_TIME)
        entry = {"at": now.isoformat(timespec="milliseconds"), "event": payload["event"]}
        for key in ("mountId", "queueId", "generation", "line", "column"):
            value = payload.get(key)
            if type(value) is int and 0 < value <= 9007199254740991:
                entry[key] = value
        for key, allowed in (("stage", _ATTENDANCE_UI_STAGES), ("state", _ATTENDANCE_UI_STATES)):
            value = payload.get(key)
            if isinstance(value, str) and value in allowed:
                entry[key] = value
        if entry["event"] == "page_exception":
            error_type = payload.get("errorType")
            entry["errorType"] = error_type if isinstance(error_type, str) and error_type in _ATTENDANCE_UI_ERROR_TYPES else "Unknown"
            script = payload.get("script")
            if isinstance(script, str) and script in _ATTENDANCE_UI_SCRIPTS:
                entry["script"] = script
        data = (json.dumps(entry, ensure_ascii=True, separators=(",", ":")) + "\n").encode("utf-8")
        journal = paths.logs_dir(config_dir) / f"attendance-ui-{now:%Y-%m-%d}.log"
        with _ATTENDANCE_UI_LOG_LOCK:
            journal.parent.mkdir(parents=True, exist_ok=True)
            if journal.is_symlink() or journal.parent.is_symlink():
                return False
            if journal.exists() and journal.stat().st_size + len(data) > _ATTENDANCE_UI_LOG_MAX_BYTES:
                with journal.open("rb") as source:
                    source.seek(max(0, journal.stat().st_size - _ATTENDANCE_UI_LOG_MAX_BYTES // 2))
                    tail = source.read(_ATTENDANCE_UI_LOG_MAX_BYTES // 2).split(b"\n", 1)[-1]
                journal.write_bytes(tail)
            with journal.open("ab") as target:
                target.write(data)
        return True
    except Exception:  # noqa: BLE001 - diagnostics must not affect the screen or start error reporting.
        return False


def _journal_error_chain(error) -> list:
    """원인 사슬(from/context)을 따라가되 같은 예외를 두 번 보지 않는다."""

    chain = []
    seen = set()
    current = error
    while current is not None and id(current) not in seen and len(chain) < 8:
        seen.add(id(current))
        chain.append(current)
        current = current.__cause__ or current.__context__
    return chain


def _with_network_note(detail: str) -> str:
    """이름 확인이 느렸거나 아직 진행 중이면 보고의 상세에 그 시간을 덧붙인다."""

    try:
        status = dns_warm.shared_status()
    except Exception:  # noqa: BLE001 - 보고는 최선 노력이다.
        return detail
    if status.get("state") not in ("slow", "warming"):
        return detail
    seconds = status.get("first_lookup_seconds")
    if isinstance(seconds, (int, float)):
        note = f"인터넷 이름 확인 첫 조회 {seconds:.1f}초"
    else:
        note = f"인터넷 이름 확인 진행 중 {float(status.get('elapsed_seconds') or 0):.0f}초"
    return f"{detail} | {note}" if detail else note


def _journal_error_detail(error) -> str:
    """식별번호 역추적에 필요한 안전 문구만 모은다. 원문 예외는 넣지 않는다.

    세 번 처리 뒤의 FinalOperationFailure는 마지막 재시도 예외를 원인으로 달고
    오므로, 사슬을 따라가야 어떤 확인이 어떻게 어긋났는지 남는다.
    """

    try:
        from dashboard import central_chat
    except ImportError:  # pragma: no cover - 배포 묶음에는 항상 들어 있다.
        central_chat = None
    parts = []
    for current in _journal_error_chain(error):
        if isinstance(current, ScreenSafeError):
            parts.append(str(current))
        elif isinstance(current, recovery.RetryableOperationError):
            parts.append(f"{current.code}: {current.safe_reason}")
        elif central_chat is not None and isinstance(current, central_chat.CentralChatError):
            parts.append(central_chat._safe_central_error_detail(current))
        extra = str(getattr(current, "diagnostic_detail", "") or "")
        if extra:
            parts.append(extra)
    return " | ".join(part for part in parts if part)


def _journal_fingerprint(entry: dict) -> tuple:
    return tuple(entry.get(key) for key in _JOURNAL_FINGERPRINT_KEYS)


def _record_issue_journal(config_dir, issue: recovery.UserIssue, error) -> None:
    """화면에 보인 오류 식별번호를 로컬에서 역추적할 최소 기록.

    기록 실패가 오류 안내 자체를 막으면 안 되므로 어떤 예외도 밖으로 내지 않는다.
    같은 안내가 화면에 다시 표면화될 뿐이면 줄을 늘리지 않고, 파일은 상한을 넘으면
    최근 기록만 남긴다.
    """

    if config_dir is None:
        return
    try:
        entry = {
            "at": datetime.now(recovery.KOREA_TIME).strftime("%Y-%m-%d %H:%M:%S"),
            "operation": issue.operation,
            "state": issue.state,
            "attempt_count": issue.attempt_count,
            "diagnostic_id": issue.diagnostic_id,
            "title": issue.title,
            "reason": issue.reason,
            "error_type": type(error).__name__,
            "error_chain": " > ".join(
                type(item).__name__ for item in _journal_error_chain(error)
            ),
            "error_detail": _journal_error_detail(error),
        }
        journal = paths.bridge_state_dir(config_dir) / "logs" / "error-journal.jsonl"
        journal.parent.mkdir(parents=True, exist_ok=True)
        previous = journal.read_text(encoding="utf-8") if journal.exists() else ""
        lines = [line for line in previous.splitlines() if line.strip()]
        if lines:
            try:
                last = json.loads(lines[-1])
            except ValueError:
                last = {}
            if isinstance(last, dict) and _journal_fingerprint(last) == _journal_fingerprint(entry):
                return
        line = json.dumps(entry, ensure_ascii=False) + "\n"
        if len(previous.encode("utf-8")) + len(line.encode("utf-8")) > _JOURNAL_MAX_BYTES:
            kept = lines[-_JOURNAL_KEEP_LINES:]
            journal.write_text("".join(f"{row}\n" for row in kept) + line, encoding="utf-8")
            return
        with journal.open("a", encoding="utf-8") as handle:
            handle.write(line)
    except Exception:  # noqa: BLE001 - 진단 기록은 최선 노력으로만 남긴다.
        pass


def _issue_reply(issue: recovery.UserIssue, *, error_text: str | None = None) -> dict:
    """Keep the old safe sentence while moving JS consumers to the issue record."""

    return {
        "ok": False,
        "issue": issue.to_dict(),
        "error": error_text or issue.message or issue.title,
    }


def _screen_safe_user_issue(error, operation: str) -> recovery.UserIssue:
    """화면용 고정 문장은 그대로 보여 주고, 정해진 문구에는 이동 단추를 단다."""

    message = str(error).strip()
    if isinstance(error, GooglePermissionRequired):
        return recovery.UserIssue.needs_user(
            operation=str(operation or "google_permission"),
            title=message,
            message=message,
            change_status="확인된 자료는 바꾸지 않았습니다.",
            actions=(recovery.IssueAction("reauthorize-google", "권한 다시 승인"),),
        )
    if isinstance(error, AttendanceScriptChangedOutsideError):
        # 결정적 상태라 되풀이하지 않는다. 출결 탭에는 누를 버튼이 없으므로
        # 현재 상태 확인만 안내한다(2026-09-03).
        return recovery.UserIssue.needs_user(
            operation=str(operation or "attendance_script_changed_outside"),
            title="출결 기능 확인이 필요해요.",
            message=message,
            change_status="기존 출결 자료와 현재 연결은 그대로입니다.",
            actions=(recovery.IssueAction("attendance-tab", "출결 탭으로"),),
            resume="attendance-tab",
        ).with_guidance(steps=(
            "출결 탭 맨 위 한 줄 안내에서 출결 기능 상태를 확인해 주세요.",
            "현재 자료와 입력한 값을 그대로 보관해 주세요.",
        ))
    if message == engine.ATTENDANCE_ACCOUNT_MESSAGE:
        return recovery.UserIssue.needs_user(
            operation=str(operation or "attendance_account"),
            title="Google 계정을 확인해 주세요.",
            message=message,
            change_status="기존 출결 자료는 그대로입니다.",
            actions=(recovery.IssueAction("google-login", "Google 로그인 설정 열기"),),
            resume="google-login",
        )
    if message == _ATTENDANCE_AI_PROOF_MESSAGE:
        return recovery.UserIssue.needs_user(
            operation=str(operation or "attendance_first_setup"),
            title="출석부의 처음 설정을 마쳐 주세요.",
            message=message,
            change_status="기존 출결 자료는 그대로입니다.",
            actions=(recovery.IssueAction("attendance-first-setup", "출석부 설정 확인"),),
            resume="attendance-first-setup",
        )
    from dashboard import central_chat

    if message == central_chat.CONFIG_VALUE_MISSING_MESSAGE:
        # 설정 탭 값이 비어 있는 결정적 상태 — 되풀이하지 않고, 원인 문장 대신 선생님이
        # 할 일 세 가지와 [현재 출석부 열기]만 보인다(2026-09-04 사용자 결정).
        guidance = problem_guidance.guidance_for(
            problem_guidance.KIND_SHEET_CONNECTION_VALUE
        )
        return recovery.UserIssue.needs_user(
            operation=str(operation or "attendance_chat_status"),
            title="학급 단체톡 상태를 확인하지 못했어요.",
            message=guidance.reason,
            change_status="기존 출결 자료와 현재 연결은 그대로입니다.",
            actions=guidance.actions,
        ).with_guidance(steps=guidance.steps)
    if message == google_account.GOEDU_ACCOUNT_REQUIRED_MESSAGE or (
        ("@goedu.kr" in message or "Google 계정" in message) and "로그인" in message
    ):
        # Google 계정 로그인이 없거나 다른 계정이면 설정의 로그인 단계로 보낸다.
        return recovery.UserIssue.needs_user(
            operation=str(operation or "google_login"),
            title="Google 계정으로 로그인해 주세요.",
            message=message,
            change_status="확인된 자료는 바꾸지 않았습니다.",
            actions=(recovery.IssueAction("google-login", "Google 로그인 설정 열기"),),
            resume="google-login",
        )
    # 그 밖의 화면 안전 문장도 시도 0회 '예기치 않은 문제'로 바꾸지 않는다.
    # 실제 원인과 무관한 로그인 확인 지시가 붙는 것을 막는다 (AGENTS.md 세 번 실패 절).
    fallback = _SCREEN_FAILURES.get(str(operation or ""), _DEFAULT_SCREEN_FAILURE)
    return recovery.UserIssue.needs_user(
        operation=str(operation or "screen_safe_stop"),
        title="확인이 필요해요.",
        message=message or fallback,
        change_status="현재 화면과 저장된 자료를 확인해 주세요.",
        actions=(),
    )


_SESSION_TRANSITIONS = frozenset({
    "google_status", "gws_login_start", "gws_login_status", "gws_login_cancel",
    "gws_login_submit_code", "gws_login_first_setup", "gws_reapprove_start", "gws_logout", "get_app_info",
})
_SESSION_GLOBAL = _SESSION_TRANSITIONS | frozenset({
    "get_update_info", "update_offer", "decline_update", "start_update", "quit_app", "error_report_status",
    "computer_status", "network_status", "open_url", "open_ai_limit", "open_sms", "open_picture_guide",
    "restart_helper",
    "log_attendance_ui_event",
    # VOICE-WINH-01: sends Win+H to this program's own front window; no account data is read or written.
    "voice_typing_press",
    # LEFT-MENU-02: Ctrl+P to this program's own front window (the Google Docs frame prints itself).
    "report_print_press",
    # REPORT-DOC-WINDOW-01: the 출결 신고서 in a window of this program (a Google Docs address only), and its print.
    "report_doc_show", "report_doc_print",
    # CHAT-IMAGE-01: a screenshot of the card the page itself drew; no account data is read.
    "capture_card_images", "save_card_images",
    # NEIS-SAVE-01: the month the page drew, saved where the teacher chooses; no account data is read.
    "neis_save", "neis_open_folder",
    # LINK-QR-ZIP-01: the QR pictures the page drew, saved as one ZIP where the teacher chooses; no account data is read.
    "link_qr_save",
    # NEIS-AUTO-01: the program's own NEIS window. The rows come from the page; no account data of this PC is read or written,
    # but for SHEET-NEIS-COL-01: which student-days it entered, in neis-entered.json of the signed-in account's folder.
    "neis_auto",
    # WIN-TOOL-01: opening, fronting and closing this program's own windows; no account data is read or written.
    "open_tool_window", "tool_window_start", "close_tool_window", "close_tool_windows", "focus_home_window",
})
# AI-SHOWN-01: progress token of a running [AI로 입력] press -> "Claude (opus)" (memory only).
_AI_INPUT_LABELS: dict[str, str] = {}
# NEIS-AUTO-01: the one NEIS window of this program; it closes on a confirmed sign-out, as the document pane's sign-in ends.
_NEIS = neis_auto.NeisAuto()

_SESSION_EMPTY_READS = frozenset({
    "read_profile", "read_grid", "get_messenger_settings",
    "capture_board_page", "capture_detail", "capture_progress",
})

_SESSION_READS = _SESSION_EMPTY_READS | frozenset({
    # ATT-OPEN-01: opens one file of a saved note of this account; nothing is written.
    "capture_open_attachment",
    # REREG-01: writes one small request file and posts a window message; the helper does the run under
    # its own account work lock (a press holding that lock must not make the button wait or fail).
    "capture_reregister",
    # REANALYZE-01: the same kind of request file and window message as capture_reregister.
    "capture_reanalyze",
    # NOTE-MERGE-01: the plan reads this PC's records; the request is one small file and a window message,
    # as for capture_reregister (the helper does the removing and registering under its own work lock).
    "capture_merge_plan", "capture_merge",
    # W13: reads the note's record and what is registered for it on the server; this PC's copy may take a newer
    # record. Nothing is registered or removed.
    "capture_note_check",
    "home_checks",
    "list_calendars", "list_tasklists", "google_target_statuses", "verify_google_target_candidate",
    "verify_gemini_key", "ai_check_key", "ai_cli_check", "ai_state",
    # AI-CLI-02: installing a program and waiting for its own sign-in touch no Google account data.
    "ai_cli_install", "ai_cli_install_status", "ai_cli_install_cancel", "ai_cli_programs", "ai_cli_update",
    "ai_cli_login", "ai_cli_switch_account", "ai_cli_login_status", "ai_cli_login_cancel",
    # AI-KEY-AUTO-01: the start opens a browser window and returns; the one write (the key) is made by the
    # background run under account_sessions.work with the token of the press.
    "ai_key_auto_start", "ai_key_auto_status", "ai_key_auto_cancel",
    # The key box of AI 연결 asks Google first (no lock is held while it does) and then saves under the same work lock;
    # the program remembered for the card 유료 구독 중인 AI 모델 is one small local write under that lock.
    "ai_key_paste_save", "ai_cli_pick_set",
    "capture_summary_start", "capture_summary_status", "probe_hotkey", "check_attachment_folder", "choose_attachment_folder",
    # Their writes run on the server under this account's session, so they take no local write
    # lock. The account token is still compared before and after the call.
    "data_call", "attendance_ai_input",
    # Do not lock the account while a Save dialog is open. The final write uses account_sessions.work.
    "timetable_save_file",
    # NOTE-AI-KEYS-01: the admin's two 쪽지 AI keys live on the server; nothing is written on this PC.
    "ai_keys_read", "ai_keys_save", "ai_keys_remove", "ai_keys_check",
    # AI-SHOWN-01: which AI and model a running [AI로 입력] press sends to (memory only, nothing written).
    "attendance_ai_progress",
    # CHAT-IMAGE-01: today's notices out of the saved 종합 정리, and this PC's own record of what was sent
    # (small files of their own, replaced whole; the send itself runs on the server under this account's session).
    "daily_notices", "notice_notes", "notice_begin", "notice_finish", "notice_skip",
    # SENT-LOG-GROUP-01: the pictures of a notice send, kept on this PC only (files of their own under
    # brity-bridge/notice-sent-img; never uploaded, never logged).
    "notice_images_save", "notice_images_list", "notice_images_read", "notice_images_prune",
    # ACCT-SYNC-01: the state of the account-settings pass (memory and one small file of its own), the
    # start of one real read, and the one-time notice put away. The pass itself is fenced by the account token.
    "account_settings_status", "account_settings_retry", "account_settings_notice_seen",
    # INTRO-POPUP-01: which menus' first-visit popups were turned off on this PC in this account's folder (one small
    # file of its own); nothing on the server.
    "intro_state", "intro_off",
    # FAMILY-NOTICE-01: the 알림장 draft of this account on this PC (one small file).
    "family_draft_read", "family_draft_write",
})


# Only observations may be continued by the desktop. No writes, starts, creates,
# open-browser actions, or local-storage recovery belong in this set.
_CONTINUABLE_READS = frozenset({
    "google_status", "gws_login_status", "list_calendars", "list_tasklists",
    "google_target_statuses",
})


def _can_continue_read(name, error, transport_pending=False):
    if name not in _CONTINUABLE_READS:
        return False
    chain = _journal_error_chain(error)
    # A completed three-attempt backend operation must not become a new batch.
    if any(isinstance(item, recovery.FinalOperationFailure) for item in chain):
        return False
    if any(isinstance(item, account_sessions.AccountSessionError) for item in chain):
        return False
    for item in chain:
        status = getattr(item, "status", getattr(item, "code", None))
        if isinstance(status, int) and 400 <= status < 500 and status not in {408, 429}:
            return False
    pending_identity = transport_pending and any(
        isinstance(item, recovery.UserActionRequired) and item.issue.operation == "google_auth_status"
        for item in chain
    )
    return pending_identity or recovery.transient_read_error(error)


# One messenger-tab read batch (list_calendars, list_tasklists, google_target_statuses
# sharing a screen-issued id) reuses one verified `gws auth status` of the same account
# and generation. Writes and calls without an id keep their own check.
# The attendance-tab reads and the Home check join the same mechanism (2026-09-28).
_AUTH_BATCH_ARG = {"list_calendars": 0, "list_tasklists": 0, "google_target_statuses": 1,
                   "home_checks": 0}


def _auth_batch_id(name, args, kwargs):
    index = _AUTH_BATCH_ARG.get(name)
    if index is None:
        return ""
    value = kwargs.get("batch", args[index] if len(args) > index else "")
    return value if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", value) else ""


# ---- CHAT-IMAGE-01: PNG pictures of parts of the page the app window shows ----------------------
# The class-notice card is drawn by the attendance window itself. This only asks the WebView2 control
# that pywebview owns for a screenshot of the rectangles the page names:
#   window.native -> winforms.BrowserForm, .webview -> Microsoft.Web.WebView2.WinForms.WebView2,
#   .CoreWebView2.CallDevToolsProtocolMethodAsync("Page.captureScreenshot", json)
# The pictures exist only in memory: nothing is written to disk and no byte of a picture is logged.
# A failure raises CardCaptureError; the page then draws the card itself (attendance.js ncDraw).
_LINK_QR_MAX = 400                   # QR pictures in one ZIP (a class's students and parents, with room)
_CARD_MAX_CLIPS = 9                  # pages of one notice (attendance.js NC_MAX_PAGES)
_CARD_MAX_SIDE_CSS = 4200.0          # one page of the card, in CSS px
_CARD_MAX_PICTURE_BYTES = 6 * 1024 * 1024
_CARD_REPLY_SECONDS = 20.0
_CARD_COVER_LINGER_SECONDS = 0.3     # the page needs a frame or two to draw its normal view again
_CARD_PNG = b"\x89PNG\r\n\x1a\n"
# GCHAT-REMOVE-01 (owner 2026-12-17): the Google Chat picture sends are gone, so no route is a notice send now.
_NOTICE_SEND_ROUTES = ()


class CardCaptureError(RuntimeError):
    """The control gave no usable picture. The message is a short code, never page content."""


def _card_clips(clips, scale):
    """Numbers only, inside sane bounds: the page is trusted, but a wrong call must not hang the UI."""
    if not isinstance(clips, list) or not 1 <= len(clips) <= _CARD_MAX_CLIPS:
        raise CardCaptureError("clips")
    try:
        factor = float(scale)
    except (TypeError, ValueError) as error:
        raise CardCaptureError("scale") from error
    if not 0.25 <= factor <= 4.0:
        raise CardCaptureError("scale")
    out = []
    for clip in clips:
        if not isinstance(clip, dict):
            raise CardCaptureError("clips")
        try:
            x, y, width, height = (float(clip[key]) for key in ("x", "y", "width", "height"))
        except (KeyError, TypeError, ValueError) as error:
            raise CardCaptureError("clips") from error
        if not (0 <= x <= 100000 and 0 <= y <= 100000 and 16 <= width <= _CARD_MAX_SIDE_CSS and 16 <= height <= _CARD_MAX_SIDE_CSS):
            raise CardCaptureError("clips")
        out.append({"x": x, "y": y, "width": width, "height": height, "scale": factor})
    return out


def _card_devtools(window, method, params, timeout=_CARD_REPLY_SECONDS):
    """One DevTools protocol call on the UI thread; the parsed reply."""
    from System import Action, Func, Object, String  # pythonnet, loaded by pywebview on Windows
    from System.Threading.Tasks import Task

    form = window.native
    done, box = threading.Event(), {}

    def finished(task):
        try:
            box["value"] = json.loads(task.Result)
        except Exception as error:  # noqa: BLE001 - a faulted task or an unreadable reply
            box["error"] = type(error).__name__
        done.set()

    def start():
        form.webview.CoreWebView2.CallDevToolsProtocolMethodAsync(method, json.dumps(params)).ContinueWith(
            Action[Task[String]](finished))
        return None

    form.Invoke(Func[Object](start))
    if not done.wait(timeout):
        raise CardCaptureError("timeout")
    if "error" in box:
        raise CardCaptureError("devtools-" + box["error"])
    return box["value"]


def _card_cover(window):
    """Hold the window's picture still while Chromium takes the screenshots; returns the call that lifts it.

    Page.captureScreenshot with a clip makes Chromium move and scale the visible view to the clip for the
    time of the capture (its own device emulation; the page cannot prevent it and nothing inside the page
    can cover it, because the whole view is moved). Without a cover the teacher saw the card at 2x fill
    the app window for about 0.3 s. The cover is a plain picture of the pixels the control shows on screen
    right now, in a PictureBox laid over the WebView2 control. It is lifted a moment after the last
    screenshot, when the page has drawn its normal view again. The picture is only in memory.
    Any failure here means no cover: the capture itself still runs.
    """
    try:
        from System import Action, Func, Object  # pythonnet, loaded by pywebview on Windows
        from System.Drawing import Bitmap, Graphics, Point, Rectangle
        from System.Windows.Forms import PictureBox

        form = window.native
        box = {}

        def lay():
            view = form.webview
            size = view.ClientSize
            if size.Width < 1 or size.Height < 1 or not view.Visible:
                return None
            still = Bitmap(size.Width, size.Height)
            pen = Graphics.FromImage(still)
            try:
                pen.CopyFromScreen(view.PointToScreen(Point(0, 0)), Point(0, 0), size)
            finally:
                pen.Dispose()
            cover = PictureBox()
            cover.Visible = False
            cover.TabStop = False
            cover.Image = still
            cover.Bounds = view.Bounds
            view.Parent.Controls.Add(cover)
            cover.BringToFront()
            box["cover"], box["still"] = cover, still
            # From the moment the cover is shown until it has painted, its place shows the bare window
            # (white): seen once as one white frame on a busy PC. So everything slow happens while the
            # cover is still hidden (its window, one small practice paint, the two calls looked up and
            # run once), and showing and painting are then two calls with nothing between them.
            show, paint = cover.Show, cover.Update
            try:
                cover.Handle  # noqa: B018 - makes the hidden window now
                tiny = Bitmap(8, 8)
                try:
                    cover.DrawToBitmap(tiny, Rectangle(0, 0, 8, 8))
                finally:
                    tiny.Dispose()
                paint()
            except Exception:  # noqa: BLE001 - only a warm-up
                pass
            show()
            paint()
            return None

        form.Invoke(Func[Object](lay))
        if "cover" not in box:
            return None

        def remove():
            try:
                cover = box.pop("cover", None)
                if cover is not None:
                    if cover.Parent is not None:
                        cover.Parent.Controls.Remove(cover)
                    cover.Image = None
                    cover.Dispose()
                    box.pop("still").Dispose()
            except Exception:  # noqa: BLE001 - a window closed meanwhile
                pass

        def lift():
            def later():
                try:
                    form.BeginInvoke(Action(remove))
                except Exception:  # noqa: BLE001 - a window closed meanwhile
                    pass

            timer = threading.Timer(_CARD_COVER_LINGER_SECONDS, later)
            timer.daemon = True
            timer.start()

        return lift
    except Exception:  # noqa: BLE001 - no cover; the pictures are still taken
        return None


def capture_card_pictures(window, clips, scale, *, devtools=None, cover=None):
    """base64 PNG texts, one per clip, in order."""
    import base64

    if cover is None and devtools is None:
        cover = _card_cover
    devtools = devtools or _card_devtools
    pictures = []
    checked = _card_clips(clips, scale)
    lift = cover(window) if cover else None
    try:
        for clip in checked:
            try:
                reply = devtools(window, "Page.captureScreenshot", {"format": "png", "captureBeyondViewport": True, "clip": clip})
            except CardCaptureError:
                raise
            except Exception as error:  # noqa: BLE001 - no control, no pythonnet, a closed window
                raise CardCaptureError("control-" + type(error).__name__) from error
            data = reply.get("data") if isinstance(reply, dict) else None
            if not isinstance(data, str) or not data:
                raise CardCaptureError("empty")
            try:
                head = base64.b64decode(data[:64], validate=True)
            except ValueError as error:
                raise CardCaptureError("not-png") from error
            if not head.startswith(_CARD_PNG) or len(data) * 3 // 4 > _CARD_MAX_PICTURE_BYTES:
                raise CardCaptureError("not-png")
            pictures.append(data)
    finally:
        if lift:
            lift()
    return pictures


def guarded(method):
    @functools.wraps(method)
    def wrapper(self, *args, **kwargs):
        request_token = None
        request_dir = None
        capture_gate = None
        previous_dir = getattr(self._session_context, "config_dir", None)
        previous_observed = getattr(self._session_context, "observed", None)
        previous_delayed = getattr(self._session_context, "delayed_reads", None)
        previous_batch = getattr(self._session_context, "auth_batch", None)
        name = method.__name__
        delayed_reads = set() if name in _CONTINUABLE_READS else None
        self._session_context.delayed_reads = delayed_reads
        try:
            if name == "retry_capture":
                if not self._capture_retry_lock.acquire(blocking=False):
                    raise ScreenSafeError("다른 실패 기록을 다시 처리하고 있어요. 끝난 뒤 눌러 주세요.")
                capture_gate = self._capture_retry_lock
            expected = getattr(self._session_context, "expected", None)
            # Status is observable while a write runs. Only writes exclude
            # credential changes; per-operation duplicate locks remain in place.
            writes = name not in _SESSION_READS and name not in _SESSION_GLOBAL
            credential_change = name in {"gws_login_start", "gws_login_cancel", "gws_logout"}
            lock = account_sessions.session_lock(self._account_root, timeout=self._session_timeout()) if writes or credential_change else nullcontext()
            with lock:
                try:
                    state = account_sessions.read_state(self._account_root)
                    request_token = (state["account"], state["generation"])
                    request_dir = account_sessions.active_config_dir(self._account_root, state)
                except account_sessions.AccountSessionStorageError:
                    if name not in {"google_status", "gws_login_start", "gws_login_status", "gws_login_cancel",
                                    "gws_login_submit_code", "gws_login_first_setup", "gws_reapprove_start"}:
                        raise
                    state = {"managed": True, "phase": "unavailable"}
                    request_dir = self._account_root
                self._session_context.config_dir = request_dir
                self._session_context.observed = request_token
                batch_id = _auth_batch_id(name, args, kwargs)
                self._session_context.auth_batch = (
                    (batch_id, *request_token) if batch_id and request_token and request_token[0] else None)
                if (not batch_id and name in _AUTH_BATCH_ARG and previous_batch
                        and tuple(previous_batch[1:]) == tuple(request_token or ())):
                    # home_checks' own attendance_status read stays in the Home check's batch.
                    self._session_context.auth_batch = previous_batch
                if name not in {"google_status", "get_app_info"} and expected is not None and tuple(expected) != request_token:
                    raise account_sessions.AccountSessionError()
                if name not in _SESSION_GLOBAL:
                    if self._local_settings_error and self._local_settings_error_token == request_token:
                        raise account_sessions.AccountSessionError(self._local_settings_error)
                    known = self._verified_google_account
                    if known and state.get("managed") and known != state.get("account"):
                        raise account_sessions.AccountSessionError("이 컴퓨터에 새 계정 설정을 저장하지 못했어요. 설정의 저장 폴더 안내를 확인해 주세요.")
                    if state.get("managed") and state.get("phase") != "active":
                        if name in _SESSION_EMPTY_READS and state.get("phase") == "signed_out":
                            return self._signed_out_read(name, request_token)
                        if name not in _SESSION_READS:
                            raise account_sessions.AccountSessionError("[기본 설정 → Google 계정 로그인]에서 Google 연결을 확인한 뒤 다시 진행해 주세요.")
                result = _ok(method(self, *args, **kwargs))
                try:
                    current_token = account_sessions.token(self._account_root)
                except account_sessions.AccountSessionStorageError:
                    if name not in _SESSION_TRANSITIONS:
                        raise
                    current_token = request_token or ("", "")
                if name not in {"google_status", "gws_login_start", "gws_login_status", "gws_login_submit_code", "gws_logout"} and current_token != request_token:
                    raise account_sessions.AccountSessionError()
                local_problem = self._local_settings_error and self._local_settings_error_token == request_token
                empty_problem_bootstrap = name == "get_app_info" and bool(result.get("data", {}).get("local_settings_error"))
                if local_problem and (name not in _SESSION_GLOBAL or (name == "get_app_info" and not empty_problem_bootstrap)):
                    raise account_sessions.AccountSessionError(self._local_settings_error)
                result["session"] = list(current_token)
                data = result.get("data")
                settled_read = isinstance(data, dict) and data.get("read_pending") is False
                if delayed_reads and not settled_read:
                    return {"ok": False, "read_pending": True, "session": list(current_token)}
                return result
        except Exception as error:  # noqa: BLE001 - JS에는 사람이 읽을 안내만 보낸다
            if request_token is not None and not isinstance(error, account_sessions.AccountSessionError):
                try:
                    if request_token == account_sessions.token(self._account_root):
                        if _can_continue_read(name, error, bool(delayed_reads)):
                            # The bounded attempt ended, not the user's read.
                            # No final error/report and no secret-bearing cause.
                            return {"ok": False, "read_pending": True,
                                    "session": list(request_token)}
                        return _fail(error, name, request_dir, self._report_issue)
                except account_sessions.AccountSessionError:
                    pass
            return _fail(error, name)
        finally:
            self._session_context.config_dir = previous_dir
            self._session_context.observed = previous_observed
            self._session_context.delayed_reads = previous_delayed
            self._session_context.auth_batch = previous_batch
            if previous_delayed is not None and delayed_reads:
                previous_delayed.update(delayed_reads)
            if capture_gate is not None:
                capture_gate.release()

    wrapper._session_guarded = True
    return wrapper


@dataclass
class BridgeDeps:
    """전 필드 주입 가능. None이면 engine/표준 기본 구현을 쓴다."""

    gemini_transport: object = None
    # AI-CLI-01: replaces the real program status check in tests (no process is started).
    ai_cli_checker: object = None
    # AI-CLI-02: replaces downloads, signature checks and started programs in a check.
    ai_cli_setup_deps: object = None
    hotkey_register: object = None
    hotkey_unregister: object = None
    hotkey_modifier_probe: object = None
    home_check_deps: object = None
    apply_deps: object = None
    server_request: object = None             # (method, url, body, headers, timeout) -> (status, object)
    helper_restart: object = None
    helper_window_exists: object = None
    recovery_sleeper: object = None
    helper_stop: object = None
    helper_hotkey_pause: object = None
    helper_hotkey_resume: object = None
    autostart_checker: object = None
    autostart_enable: object = None
    autostart_disable: object = None
    url_opener: object = None
    # ATT-OPEN-01: replaces os.startfile when an attachment of 처리한 메시지 is opened (a check opens nothing).
    file_opener: object = None
    # REREG-01: replaces the window message to the helper (a check posts nothing).
    helper_reregister_sender: object = None
    edge_exe_url_opener: object = None
    edge_url_opener: object = None
    external_url_platform: object = None
    https_handler_available: object = None
    edge_protocol_available: object = None
    folder_picker: object = None
    environ: object = None
    update_checker: object = None
    update_starter: object = None
    update_completion_reader: object = None
    update_opener: object = None
    update_launcher: object = None
    update_dest_dir: object = None
    update_helper_is_running: object = None
    update_helper_resume: object = None
    update_setup_is_open: object = None
    update_setup_process_paths: object = None
    gemini_key_pusher: object = None
    attendance_remote_work_timeout_seconds: object = None
    support_mail_opener: object = None
    error_report_poster: object = None        # (url, body) -> HTTP 상태 코드
    error_report_flush_runner: object = None  # fn -> None; 기본은 데몬 스레드
    windows_version: object = None            # () -> str
    # ACCT-SYNC-01: fn -> None runs one account-settings pass; the default is a daemon thread.
    settings_sync_runner: object = None
    voice_typing_presser: object = None       # () -> {"sent": bool, ...} (VOICE-WINH-01)
    # AI-KEY-AUTO-01: (url, verify, save, current, report) -> ai_key_auto.Deps; a check opens no browser and
    # shows no notice window.
    ai_key_auto_deps: object = None


class Api:
    def __init__(self, config_dir, deps: BridgeDeps | None = None):
        self._account_root = account_sessions.root_config_dir(config_dir)
        self._session_context = threading.local()
        self._session_identity_available = None
        self._verified_google_account = None
        self._local_settings_error = ""
        self._local_settings_error_token = None
        self._deps = deps or BridgeDeps()
        self._signin = None
        self._signin_finish_lock = threading.RLock()
        self._server_session = None
        self._server_session_lock = threading.Lock()
        self._server_revocation_unconfirmed = False
        # Why this PC signed out, kept until the next sign-in: the second read after the logout
        # no longer sees it, and the screen must keep saying 다시 로그인 (SIGN-IN).
        self._session_ended_code = ""
        # (account, hasAnyYear) from the last answer of the server. A failed read changes nothing (MAIN §7.14).
        self._known_year = None
        # The account whose teacher pressed [학년도 다시 설정하기] on Home (owner 2026-12-02). Only then
        # does a missing year open the wizard; kept in memory, so a restart shows Home again.
        self._year_setup_asked = ""
        self._auth_batch_lock = threading.Lock()
        self._auth_batch_results = {}
        self._app_update_offer = None
        self._app_update_offer_key = ""
        self._gws_login_start_lock = threading.Lock()
        self._capture_retry_lock = threading.Lock()
        self._reregister_lock = threading.Lock()   # REREG-01: a double click asks once
        self._support_mail_opener = self._deps.support_mail_opener
        self._error_report_flush_lock = threading.Lock()
        self._error_report_retry_ids: set[str] = set()
        # CHAT-IMAGE-01: the request ids of notice sends this program is running now.
        self._notice_lock = threading.Lock()
        self._notice_sends: list[str] = []
        # ACCT-SYNC-01: one pass at a time; a request made while one runs starts one more after it.
        self._settings_sync_lock = threading.Lock()
        self._settings_sync_running = False
        self._settings_sync_again = False
        # {"token": (account, generation), "state": ..., "started": a pass was asked for this token,
        #  "read_wanted": the next pass begins with a real read}
        self._settings_sync_status: dict = {}
        # `features` of the last /v1/me answer (a property of the server); None until one came.
        self._server_features = None

    @property
    def _config_dir(self):
        pinned = getattr(self._session_context, "config_dir", None)
        return pinned if pinned is not None else account_sessions.active_config_dir(self._account_root)

    def _signed_out_read(self, name, token):
        empty = {
            "read_profile": {}, "read_grid": [], "get_messenger_settings": {},
            "capture_board_page": {"items": [], "total": 0, "page": 1, "total_pages": 0},
            "capture_detail": {"found": False},
            "capture_progress": {},
        }
        return {"ok": True, "data": empty[name], "session": list(token)}

    def _session_timeout(self):
        configured = self._deps.attendance_remote_work_timeout_seconds
        return 10.0 if configured is None else max(0.01, float(configured))

    def account_call(self, name, args, expected_token=None):
        """Bind a screen request to its displayed account before any mutation."""
        target = getattr(self, str(name), None) if isinstance(name, str) and not name.startswith("_") else None
        if not callable(target) or not getattr(target, "_session_guarded", False) or not isinstance(args, list):
            return _fail(ScreenSafeError("이 화면의 작업을 확인하지 못했어요."), "account_call")
        if expected_token is not None and (
            not isinstance(expected_token, list) or len(expected_token) != 2
            or not all(isinstance(value, str) for value in expected_token)
        ):
            return _fail(ScreenSafeError("현재 Google 계정을 다시 확인해 주세요."), str(name))
        self._session_context.expected = expected_token
        try:
            return target(*args)
        finally:
            self._session_context.expected = None


    def _reset_account_results(self):
        # This PC's family and helper child end at the server, and nothing at Google (SIGNIN-02).
        # A 5.x attendance session file stays as it is: a return to 5.x must find it (P2 rollback).
        self._server_revocation_unconfirmed = not self._server_session_client().end_family()
        self._server_session = None

    def _server_session_client(self):
        """The session client of the active account folder, never a folder pinned earlier (LOGIN-28)."""
        store = server_session.open_store(account_sessions.active_config_dir(self._account_root))
        with self._server_session_lock:
            client = self._server_session
            if client is None or client.folder != store.path.parent:
                client = server_session.ServerSessionClient(
                    server_session.server_base_url(self._gws_base_environ()),
                    store,
                    request=self._deps.server_request,
                    sleeper=self._deps.recovery_sleeper or time.sleep,
                    app_version=version.APP_VERSION,
                )
                self._server_session = client
            return client

    def _server_session_usable(self, state) -> bool:
        """True when the active owner of this folder has a session here. Reads no network."""
        account = str(state.get("account") or "")
        if state.get("phase") != "active" or not account or state.get("settings_owner") != account:
            return False
        return self._server_session_client().restore(account)


    _ACCOUNT_LINK_HOSTS = frozenset({"docs.google.com", "drive.google.com", "calendar.google.com", "tasks.google.com"})

    def _with_signed_in_account(self, url):
        """LINK-ACCOUNT-01 (LOGIN-23): a Google file, Calendar or Tasks link opens in the account signed in to
        Teacher Manager, through the account chooser. A link that already names its account (authuser: the
        한글 download, which the chooser breaks with 403) and any other address pass through unchanged, and
        so does every link when the account is unknown or the wrap is refused."""
        try:
            from urllib.parse import parse_qsl, urlsplit
            parsed = urlsplit(str(url))
            if (parsed.hostname or "").casefold() not in self._ACCOUNT_LINK_HOSTS:
                return url
            if any(key.casefold() == "authuser" for key, _ in parse_qsl(parsed.query, keep_blank_values=True)):
                return url
            state = account_sessions.read_state(self._account_root)
            account = str(state.get("account") or "") if state.get("phase") == "active" else ""
            return external_url.with_google_account(url, account) if account else url
        except Exception:  # noqa: BLE001 - the plain link still opens
            return url

    def _open_external_url(self, url) -> dict:
        return external_url.open_external_url(
            url,
            default_opener=self._deps.url_opener,
            edge_exe_opener=self._deps.edge_exe_url_opener,
            edge_opener=self._deps.edge_url_opener,
            platform=self._deps.external_url_platform,
            https_handler_available=self._deps.https_handler_available,
            edge_protocol_available=self._deps.edge_protocol_available,
        )

    # ----- setup-state -----

    def _state_path(self) -> Path:
        return self._config_dir / SETUP_STATE_NAME

    def _fresh_state(self) -> dict:
        return json.loads(json.dumps(_FRESH_STATE))

    def _write_state(self, state: dict) -> None:
        self._config_dir.mkdir(parents=True, exist_ok=True)
        component_lock.atomic_write_text_unique(
            self._state_path(),
            json.dumps(state, ensure_ascii=False, indent=1) + "\n",
        )

    def _migrate_state(self, state: dict) -> tuple[dict, bool]:
        """Keep saved input while mapping old progress to the nine-step flow."""

        merged = self._fresh_state()
        merged.update(state)
        try:
            saved_version = int(state.get("version") or 1)
        except (TypeError, ValueError):
            saved_version = 1

        def bounded_step(value, default=1) -> int:
            try:
                number = int(value)
            except (TypeError, ValueError):
                number = default
            return max(1, min(SETUP_LAST_STEP, number))

        if saved_version == 2:
            def insert_roster(value):
                old = min(8, bounded_step(value))
                return old + 1 if old >= 6 else old
            merged["step"] = insert_roster(merged.get("step"))
            merged["max_step"] = max(merged["step"], insert_roster(merged.get("max_step")))
            merged["version"] = SETUP_STATE_VERSION
            if merged.get("completed"):
                merged["step"] = merged["max_step"] = SETUP_LAST_STEP
            return merged, True

        if saved_version >= SETUP_STATE_VERSION:
            if bool(merged.get("completed")):
                # 완료 기록은 중간 단계 숫자가 깨져도 기존 사용자를 처음 화면으로
                # 되돌리지 않는다. 초안과 미래 보조값은 merged에 그대로 남긴다.
                merged["step"] = SETUP_LAST_STEP
                merged["max_step"] = SETUP_LAST_STEP
                return merged, merged != state
            merged["step"] = bounded_step(merged.get("step"), 1)
            merged["max_step"] = max(
                merged["step"],
                bounded_step(merged.get("max_step"), merged["step"]),
            )
            return merged, merged != state

        completed = bool(merged.get("completed"))

        def move(value) -> int:
            try:
                old = int(value or 1)
            except (TypeError, ValueError):
                old = 1
            if completed and old >= 7:
                return SETUP_LAST_STEP
            if old >= 7:
                # Incomplete legacy setup returns to Google connection, which now
                # includes student preparation and the first-setup completion gate.
                return SETUP_LAST_STEP - 1
            mapped = _V1_STEP_TO_V2.get(max(1, old), 1)
            return mapped + 1 if mapped >= 6 else mapped

        merged["version"] = SETUP_STATE_VERSION
        merged["step"] = move(merged.get("step"))
        merged["max_step"] = max(
            merged["step"], move(merged.get("max_step") or merged["step"])
        )
        return merged, True

    def _load_state(self) -> dict:
        path = self._state_path()
        if path.exists():
            try:
                state = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(state, dict):
                    merged, changed = self._migrate_state(state)
                    if changed:
                        self._write_state(merged)
                    return merged
            except (TypeError, ValueError):
                pass
            if paths.profile_path(self._config_dir).exists():
                # 읽을 수 없는 진행 파일을 빈 값으로 덮지 않는다. 실제 사용자 정보가
                # 있으면 화면만 완료 상태로 열고, 망가진 원본은 그대로 남겨 복구할 수 있게 한다.
                state = self._fresh_state()
                state["completed"] = True
                state["step"] = SETUP_LAST_STEP
                state["max_step"] = SETUP_LAST_STEP
                return state
            return self._fresh_state()
        if paths.profile_path(self._config_dir).exists():
            # 기존 사용자(웹 UI 이전 설치): 마법사로 끌고 가지 않는다.
            state = self._fresh_state()
            state["completed"] = True
            state["step"] = SETUP_LAST_STEP
            state["max_step"] = SETUP_LAST_STEP
            self._write_state(state)
            return state
        return self._fresh_state()

    @guarded
    def get_app_info(self):
        session = account_sessions.read_state(self._config_dir)
        local_problem = self._local_settings_error if self._local_settings_error_token == (session.get("account"), session.get("generation")) else ""
        # A failed /v1/me says nothing about the sign-in. The session saved on this PC decides, so a
        # teacher who finished setup is not sent back to sign-in by it (LOGIN-17, LOGIN-32, C6, C8).
        verified = session.get("phase") == "active" and not local_problem and (
            (self._session_identity_available is True and self._verified_google_account == session.get("account"))
            or self._saved_session_answers_for(session))
        inactive = not verified
        signed_out = False  # Home kept after logout on a set-up PC.
        state = self._fresh_state() if inactive else self._load_state()
        if inactive:
            # An empty first installation still begins with its introduction.
            # Existing saved data stays hidden until identity is established.
            if session.get("managed") or paths.profile_path(self._config_dir).exists() or self._state_path().exists():
                state.update(step=2, max_step=2)
                # The owner (2026-11-09): a PC that finished setup keeps its Home after logout, and the
                # teacher signs in again from 설정 there, as before. Only an unfinished setup shows step 2.
                saved = self._load_state()
                if saved.get("completed"):
                    state, signed_out = saved, True
        elif session.get("managed") and not state["completed"]:
            state["step"] = max(3, state["step"])
            state["max_step"] = max(3, state.get("max_step", 1))
            if state.get("draft") == self._fresh_state()["draft"] and account_settings_sync.status_view(self._config_dir)["restore_failed"]:
                # ACCT-SYNC-01: a restore wrote some of the account's saved values here and could not
                # finish. The wizard shows them (nothing typed here yet); the state file is not rewritten.
                try:
                    state = {**state, "draft": self._saved_values_draft()}
                except Exception:  # noqa: BLE001 - unreadable files: the empty draft is shown
                    pass
        elif self._year_missing_for_homeroom(session):
            # MAIN §7.14: ACCT-01 reuses a finished folder, which would open Home with no year.
            # Owner 2026-12-02: one answer of the server does not replace Home with the wizard. Home
            # stays and says so in one amber line; the wizard opens when the teacher asks for it
            # (begin_year_setup). The state file is not rewritten; the wizard's own saves replace it.
            if self._year_setup_asked == session.get("account"):
                state = {**state, "completed": False, "step": 3, "max_step": 3, "draft": self._saved_values_draft()}
        # 켤 때 못 보낸 오류 보고가 남아 있으면 이 기회에 다시 보낸다(화면을 막지 않음).
        if not inactive:
            self._start_error_report_flush()
            # ACCT-SYNC-01: the first pass of this account in this run (one read; never repeated here).
            # Before the first /v1/me answer of this run it is only announced: google_status starts it.
            self._settings_sync_kick(first_only=True, announce_only=self._session_identity_available is None)
        if not inactive and not state["completed"]:
            # HOTKEY-OUT-01: the boxes are saved when changed, so the wizard shows the saved values
            # and not the defaults of an older draft. The state file is not rewritten here.
            try:
                saved = engine.read_messenger_settings(self._config_dir)
                draft = dict(state.get("draft") or {})
                draft["bridge"] = {**(draft.get("bridge") or {}),
                                   **{key: getattr(saved, key) for key in engine.HOTKEY_OUTPUT_SETTING_FIELDS}}
                state = {**state, "draft": draft}
            except Exception:  # noqa: BLE001 - unreadable settings: the draft is shown as it is
                pass
        return {
            "version": version.APP_VERSION,
            "branding": dict(version.BRANDING),
            "mode": "home" if state["completed"] else "wizard",
            "step": state["step"],
            "max_step": int(state.get("max_step") or state["step"]),
            "draft": state["draft"],
            "account_session": session.get("phase", "legacy"),
            "local_settings_error": local_problem,
            "signed_out": signed_out,
            # 'logout': the teacher logged out here. Otherwise this PC has no server session for an
            # active folder: an update from the sheet version (5.x) or an ended session.
            "signed_out_reason": ("logout" if session.get("phase") == "signed_out" else "signin-required") if signed_out else "",
            "features": {
                "attendance_ui_enabled": engine.attendance_ui_enabled(),
            },
            # ACCT-SYNC-01: "checking" on a wizard answer means the account's saved settings are being
            # read; the screen waits (account_settings_status) and asks get_app_info again.
            "account_settings": self._account_settings_view(session, inactive),
        }

    def _saved_session_answers_for(self, session) -> bool:
        try:
            return self._server_session_usable(session)
        except account_sessions.AccountSessionStorageError:
            return False

    def _year_missing_for_homeroom(self, session) -> bool:
        if not session.get("account") or self._known_year != (session.get("account"), False):
            return False
        try:
            return engine.read_profile_values(self._config_dir).get("담임여부") == "예"
        except (OSError, ValueError):
            return False

    @guarded
    def begin_year_setup(self):
        """[학년도 다시 설정하기] on Home: the next get_app_info opens the wizard at step 3.

        The screen reads the account status once more before it calls this, and this only records
        the request when the server's last answer for this account still says there is no year.
        """
        session = account_sessions.read_state(self._account_root)
        if not self._year_missing_for_homeroom(session):
            return False
        self._year_setup_asked = session.get("account") or ""
        return True

    def _saved_values_draft(self) -> dict:
        """The wizard's fields filled from this folder's saved files."""
        draft = self._fresh_state()["draft"]
        draft["profile"] = engine.read_profile_values(self._config_dir)
        try:
            draft["grid"] = engine.read_timetable_grid(self._config_dir)
        except (OSError, ValueError):
            draft["grid"] = None
        draft["bridge"] = self._messenger_settings_view()
        return draft

    def _remember_year(self, identity) -> None:
        if identity.get("logged_in") and isinstance(identity.get("hasAnyYear"), bool):
            self._known_year = (str(identity.get("user") or "").strip().casefold(), identity["hasAnyYear"])

    @guarded
    def error_report_status(self, report_id=""):
        """The failure panel footer follows the real send result (sent/sending/retry/queued).

        The panel is drawn before the background send finishes, so the reply alone
        can only say "queued"; the screen reads this afterwards (UPD-01 footer).
        """
        wanted = str(report_id or "").strip()
        if not wanted:
            return {"state": "unknown"}
        rows = error_reports.queue_rows(self._config_dir)
        row = next((row for row in rows if str(row["report"].get("reportId") or "") == wanted), None)
        if row is None:
            return {"state": "unknown"}
        if row.get("status") == "sent":
            return {"state": "sent"}
        if self._error_report_flush_lock.locked():
            return {"state": "sending"}
        if wanted in self._error_report_retry_ids:
            return {"state": "retry"}
        return {"state": "queued"}

    @guarded
    def get_update_info(self):
        return self._read_app_update_offer(
            "get_update_info",
            "업데이트를 확인하지 못했어요.",
        )

    @guarded
    def update_offer(self, fetch=None, today=None):
        """켤 때 한 번 묻기 위한 정보. 물을 일이 없으면 ask=False.

        '버전 및 제작 정보' 화면의 배너·상태도 이 결과 하나로 채운다 — 부팅할 때
        get_update_info를 따로 또 부르면 같은 배포 정보를 인터넷에서 두 번 받아 오게
        된다. status/available/latest/notes/url/sha256은 오늘 이미 취소했든 아니든
        실제 확인 결과를 그대로 담고, ask만 "지금 확인창을 띄워도 되는지"를 가른다.
        """
        import datetime as _dt

        day = str(today or _dt.date.today().isoformat())
        try:
            info = self._read_app_update_offer(
                "update_offer",
                "업데이트를 확인하지 못했어요.",
                fetch=fetch,
            )
        except recovery.FinalOperationFailure as error:
            # 켤 때의 자동 확인은 사용을 막거나 문제 화면을 띄우지 않는다.
            # 사용자가 직접 누르는 get_update_info만 공통 문제 화면으로 이어진다.
            info = {
                "status": "failed",
                "code": "UPDATE_INFO_UNAVAILABLE",
                "available": False,
                "latest": "",
                "notes": "",
                "url": "",
                "sha256": "",
                "reason": str(error.issue.reason or "업데이트 확인을 하지 못했어요."),
            }
        # 확인 자체가 실패(인터넷 끊김 등)했으면 '오늘 확인함'으로 남기지 않는다 —
        # 남기면 와이파이가 돌아온 뒤에도 그날 하루는 다시 확인할 길이 없어진다.
        if info.get("status") != "failed":
            engine.remember_update_checked(self._config_dir, day)
        base = {
            "status": info.get("status", "failed"),
            "code": str(info.get("code") or ""),
            "available": bool(info.get("available")),
            "latest": str(info.get("latest", "") or ""),
            "notes": str(info.get("notes", "") or ""),
            "url": info.get("url", "") or "",
            "sha256": info.get("sha256", "") or "",
            "reason": info.get("reason", "") or "",
        }
        if not info.get("available"):
            return {**base, "ask": False}
        if not engine.should_ask_update(self._config_dir, base["latest"], day):
            return {**base, "ask": False}
        return {**base, "ask": True}

    @guarded
    def decline_update(self, latest="", today=""):
        """오늘은 그만 물어 달라는 뜻. latest가 비어 있으면 기록에 아무것도 남기지 않는다 —
        빈 문자열이 declined_version으로 저장되면 다음 확인 때 헷갈릴 수 있다.

        today는 update_offer와 같은 뜻이고 같은 자리에서 온다. 화면은 안 넘기고
        오늘 날짜를 그대로 쓰지만, 시험이 update_offer에만 날짜를 넣고 여기엔 못 넣으면
        두 날짜가 어긋나서 그날그날 결과가 달라진다.
        """
        import datetime as _dt

        latest = str(latest or "").strip()
        if latest:
            when = str(today or "").strip() or _dt.date.today().isoformat()
            engine.remember_update_declined(self._config_dir, latest, when)
        return {"ok": True}

    @guarded
    def start_update(self, url="", latest="", sha256=""):
        # 화면이 이미 아는 url을 넘겨받아 재조회 없이 바로 받는다(통신 깜빡임 오안내 방지).
        shown = {
            "url": str(url or ""),
            "latest": str(latest or ""),
            "sha256": str(sha256 or ""),
        }
        if (
            self._app_update_offer is None
            or self._app_offer_key(shown) != self._app_update_offer_key
        ):
            return self._component_operation(
                "start_update",
                "앱 업데이트를 시작하지 못했어요.",
                "update_setup_launch",
                lambda: {
                    "started": False,
                    "code": "UPDATE_OFFER_CHANGED",
                    "latest": shown["latest"],
                    "reason": "화면에서 확인한 업데이트 정보가 달라 안전하게 중단했어요.",
                },
                change_status="현재 앱과 기존 설정은 그대로입니다.",
            )

        exact = dict(self._app_update_offer)
        starter = self._deps.update_starter or engine.start_update
        completion_reader = (
            self._deps.update_completion_reader or engine.verify_update_run_stage
        )
        start_kwargs = {
            **exact,
            "stop_before_launch": self._deps.helper_stop or engine.stop_helper,
            "config_dir": self._config_dir,
        }
        if self._deps.update_opener is not None:
            start_kwargs["opener"] = self._deps.update_opener
        if self._deps.update_launcher is not None:
            start_kwargs["launch"] = self._deps.update_launcher
        if self._deps.update_dest_dir is not None:
            start_kwargs["dest_dir"] = self._deps.update_dest_dir
        if self._deps.update_helper_is_running is not None:
            start_kwargs["helper_is_running"] = self._deps.update_helper_is_running
        if self._deps.update_helper_resume is not None:
            start_kwargs["resume_after_launch_failure"] = self._deps.update_helper_resume
        if self._deps.update_setup_is_open is not None:
            start_kwargs["setup_is_open"] = self._deps.update_setup_is_open
        else:
            start_kwargs["setup_is_open"] = lambda path: engine.setup_process_is_open(
                path,
                process_paths=self._deps.update_setup_process_paths,
            )

        def start_once():
            result = dict(starter(version.APP_VERSION, **start_kwargs) or {})
            code = str(
                result.get("code")
                or ("UPDATE_SETUP_LAUNCHED" if result.get("started") else "UPDATE_DOWNLOAD_UNAVAILABLE")
            )
            result["code"] = code
            if code == "UPDATE_SETUP_LAUNCHED":
                result.update({"started": True, "stage": "setup_opened", "reason": ""})
            return result

        def readback():
            complete, status = completion_reader(
                self._config_dir,
                **exact,
                expected_stage="setup_opened",
            )
            if not complete:
                return False, status
            return True, {
                **status,
                "started": True,
                "stage": "setup_opened",
                "reason": "",
            }

        def update_stage(value):
            code = str(value.get("code") or "") if isinstance(value, dict) else ""
            if code == "UPDATE_HELPER_BUSY":
                return "update_helper_stop"
            if code in {"UPDATE_SETUP_LAUNCHED", "UPDATE_SETUP_LAUNCH_FAILED"}:
                return "update_setup_launch"
            return "update_download"

        return self._component_operation(
            "start_update",
            "앱 업데이트를 시작하지 못했어요.",
            update_stage,
            start_once,
            verify=readback,
            change_status="현재 앱과 기존 설정은 그대로입니다.",
        )

    @guarded
    def quit_app(self):
        # 설치 창이 뜬 뒤 프로그램이 스스로 닫힌다 — 응답을 먼저 보내려고 잠깐 늦춘다.
        import threading

        def _close():
            try:
                import webview

                tool_windows.close_all(webview)
                for window in list(webview.windows):
                    window.destroy()
            except Exception:  # noqa: BLE001 - 닫기 실패는 설치기가 대신 닫아준다
                pass

        threading.Timer(0.4, _close).start()
        return True

    @guarded
    def open_tool_window(self, kind="", jump=None):
        """WIN-TOOL-01: open 출결관리 as its own window, or bring the open one to the front."""
        import webview

        if kind not in tool_windows.TOOLS:
            raise ScreenSafeError("이 창을 열지 못했어요.")
        if kind == "timetable":
            return tool_windows.open_tool(webview, self, kind, jump, session=self._session_context.observed)
        return tool_windows.open_tool(webview, self, kind, jump)

    @guarded
    def tool_window_start(self, kind=""):
        """WIN-TOOL-01: what a tool window's page opens on, asked once by that page."""
        return tool_windows.start(kind)

    @guarded
    def close_tool_window(self, kind=""):
        """WIN-TOOL-01: the tool page finished leaving (the open row is saved); its window closes."""
        import webview

        kind = kind or tool_windows.calling_kind()
        tool_windows.close_later(webview, kind)
        return {"closing": bool(kind)}

    @guarded
    def close_tool_windows(self):
        """WIN-TOOL-01: Home closes every tool window when the account on screen ends or changes (C6·C8)."""
        import webview

        return {"closed": tool_windows.close_all(webview)}

    @guarded
    def focus_home_window(self):
        """WIN-TOOL-01: a tool window sent the teacher to a card that lives on Home."""
        import webview

        return {"focused": tool_windows.focus_home(webview)}


    @guarded
    def save_setup_state(self, state):
        if not isinstance(state, dict):
            raise ValueError("설정 진행 상태 모양이 올바르지 않아요")
        previous = self._load_state()
        combined = dict(previous)
        combined.update(state)
        # 이 문은 작성 중인 칸만 저장한다. 화면이 completed=true를 보내더라도
        # 완료 권한을 주지 않으며, 이미 끝낸 사용자는 늦은 저장으로 되돌리지 않는다.
        combined["completed"] = bool(previous.get("completed"))
        merged, _changed = self._migrate_state(combined)
        self._write_state(merged)
        return True

    @guarded
    def finish_setup(self):
        if not self._server_session_usable(account_sessions.read_state(self._account_root)):
            raise ScreenSafeError("Google 계정으로 먼저 로그인해 주세요.")
        self._mark_setup_finished()
        self._settings_saved(account_settings_sync.SETUP)
        return True

    def _mark_setup_finished(self) -> None:
        state = self._load_state()
        state["version"] = SETUP_STATE_VERSION
        state["completed"] = True
        state["step"] = SETUP_LAST_STEP
        state["max_step"] = SETUP_LAST_STEP
        state["draft"] = self._fresh_state()["draft"]
        self._write_state(state)  # draft(키 포함)를 비운 채 기록
        self._year_setup_asked = ""


    # ----- 조회·검증 -----


    def _gws_base_environ(self) -> dict:
        """GWS가 물려받을 Windows 환경값의 읽기 전용 사본."""

        return dict(os.environ if self._deps.environ is None else self._deps.environ)


    @guarded
    def home_checks(self, batch=""):
        # GET /v1/me, one check of the saved targets and this PC's own files (plan step 8).
        identity = self._read_server_identity()
        identity.pop("local_settings_error", None)
        statuses = None
        if identity.get("logged_in"):
            try:
                statuses = self._server_target_statuses(engine.saved_target_ids(self._config_dir))
            except ServerSessionEnded:
                statuses = None
        results = self._local_read(
            "home_checks", "이 컴퓨터의 점검 내용을 읽지 못했어요.",
            lambda: engine.home_checks(self._config_dir, deps=self._deps.home_check_deps,
                                       identity=identity, target_statuses=statuses),
        )
        return [asdict(r) for r in results]


    @guarded
    def computer_status(self):
        return engine.computer_readiness()

    @guarded
    def network_status(self):
        """배경 이름 확인(예열)의 상태. 화면은 첫 확인이 느릴 때 기다려 달라고 알린다."""

        return dns_warm.shared_status()

    @guarded
    def google_status(self):
        return self._google_status_payload()

    def _status_payload(self, identity, session, local_settings_error=""):
        return {
            "authorization_reason": "",
            "session_ended": False,
            "server_unreachable": False,
            **identity,
            "account_session": session.get("phase", "legacy"),
            "local_settings_error": local_settings_error,
        }

    def _read_server_identity(self) -> dict:
        """`restore` plus GET /v1/me replace `gws auth status`. One try: the screen owns the three (OBS-04)."""
        try:
            state = account_sessions.read_state(self._account_root)
            if not self._server_session_usable(state):
                # An active folder with no session means the session ended without a logout here.
                return _signed_out_identity("SIGNIN_REQUIRED" if state.get("phase") == "active" else "")
            client = self._server_session_client()
            answer = client.me()
        except server_session.ServerSessionStorageError as error:
            return {**_identity_unread(server_unreachable=False), "local_settings_error": str(error)}
        except account_sessions.AccountSessionStorageError:
            return _identity_unread(server_unreachable=False)
        if answer.session_ended:
            # Only a refused resume token is a logout. A failed /v1/me is not (LOGIN-32).
            return _signed_out_identity(str((answer.body or {}).get("error") or "SIGNIN_REQUIRED"))
        if answer.status == 200 and isinstance(answer.body, dict) and answer.body.get("subjectKey") == client.subject_key:
            self._remember_features(answer.body)
            note_ai_server.remember(client.email, answer.body)   # NOTE-AI-KEYS-01: the read paths' gates
            return _signed_in_identity(client.email, answer.body)
        return _identity_unread(server_unreachable=answer.status == 0 or answer.status >= 500)

    def _finish_signin(self):
        """ACCT-01 steps 3 and 4, on the thread of a screen call, once a redeem answer waits.

        The answer stays in the flow until its session is saved, so a busy or failed local write
        can be finished by the next call. Returns the status, or None when nothing waits.
        """
        flow = self._signin
        if flow is None or flow.answer() is None:
            return None
        with self._signin_finish_lock:
            answer = flow.answer()
            if answer is None:
                return None
            email = str(answer["email"]).strip().casefold()
            if flow.purpose == "reapprove":
                # The same family continues; only the server's grant changed.
                flow.forget_answer()
                identity = _signed_in_identity(answer["email"], answer)
                self._remember_year(identity)
                return self._status_payload(identity, account_sessions.read_state(self._account_root))
            if not getattr(flow, "first_setup_accepted", False) and self._signin_replaces_home_with_setup(email):
                # Owner 2026-12-02: Home is open and this account would start first setup. Nothing
                # is activated until the teacher answers (gws_login_first_setup); the redeemed answer waits.
                return {**self._status_payload(_identity_unread(server_unreachable=False),
                                               account_sessions.read_state(self._account_root)),
                        "signin_finishing": True, "first_setup_confirm": str(answer["email"])}
            try:
                with account_sessions.auth_observation(self._account_root, flow.account_token, email, timeout=self._session_timeout()):
                    switched = account_sessions.activate_verified(self._account_root, email, explicit_login=True)
                    if switched.get("changed"):
                        self._reset_account_results()  # Nothing of this answer is stored yet to revoke.
                        self._clear_webview_cookies()
                    self._server_session_client().adopt_signin(answer, flow.device_id)
                    account_sessions.record_subject_key(self._account_root, email, answer["subjectKey"])
                    flow.forget_answer()
                    self._session_identity_available = True
                    self._verified_google_account = email
                    self._local_settings_error = ""
                    self._local_settings_error_token = None
                    self._session_ended_code = ""
                    session = account_sessions.read_state(self._account_root)
                identity = _signed_in_identity(answer["email"], answer)
                self._remember_year(identity)
                # ACCT-SYNC-01: the account's saved settings are read once for this sign-in.
                self._settings_sync_kick(first_only=True)
                return self._status_payload(identity, session)
            except account_sessions.AccountSessionBusy as error:
                self._local_settings_error = str(error)
                self._local_settings_error_token = getattr(self._session_context, "observed", None)
                return {**self._status_payload(_identity_unread(server_unreachable=False), {"phase": "unavailable"}, str(error)),
                        "signin_finishing": True}
            except account_sessions.AccountSessionStorageError as error:
                self._local_settings_error = str(error)
                self._local_settings_error_token = getattr(self._session_context, "observed", None)
                return self._status_payload(_identity_unread(server_unreachable=False), {"phase": "unavailable"}, str(error))
            except account_sessions.AccountSessionError:
                # This sign-in no longer owns the account state, so nothing here will hold its family.
                flow.forget_answer()
                self._server_session_client().revoke_unheld(answer)
                return None

    def _signin_replaces_home_with_setup(self, email) -> bool:
        """Home of a finished setup is on screen and this account has no finished setup on this PC.

        Only a question before ACCT-01's unchanged folder choice. A read that fails asks nothing.
        """
        try:
            return bool(self._load_state().get("completed")) and account_sessions.signin_starts_first_setup(
                self._account_root, email)
        except Exception:  # noqa: BLE001 - the question never stops a sign-in
            return False

    def _google_status_payload(self):
        finished = self._finish_signin()
        if finished is not None:
            return finished
        identity = self._read_server_identity()
        self._remember_year(identity)
        if identity.get("session_ended"):
            self._session_ended_code = str(identity.get("error_code") or "")
        elif self._session_ended_code and identity.get("login_state") == "logged_out":
            identity = _signed_out_identity(self._session_ended_code)
        local_settings_error = identity.pop("local_settings_error", "")
        account = str(identity.get("user") or "").strip().casefold() if identity.get("logged_in") else ""
        expected = getattr(self._session_context, "observed", None)
        # A failed read changes nothing, so it needs no wait for the write lock (PEND-32).
        observed_account = account or (str(expected[0]) if expected and identity.get("login_state") == "error" else "")
        try:
            with account_sessions.auth_observation(self._account_root, expected, observed_account, timeout=self._session_timeout()) as session:
                # Assign no shared identity/result fields until this observation
                # is known to belong to the still-current local generation.
                self._session_identity_available = bool(account)
                self._verified_google_account = account or None
                self._local_settings_error = ""
                self._local_settings_error_token = None
                try:
                    if (not account and session.get("managed") and identity.get("login_state") != "error"
                            and session.get("phase") not in {"login_pending", "signed_out"}):
                        account_sessions.begin_logout(self._account_root)
                        account_sessions.complete_logout(self._account_root)
                        self._reset_account_results()
                        self._clear_webview_cookies()
                    session = account_sessions.read_state(self._account_root)
                except account_sessions.AccountSessionStorageError as error:
                    self._local_settings_error = local_settings_error = str(error)
                    self._local_settings_error_token = expected
                    session = {"phase": "unavailable"}
        except (account_sessions.AccountSessionStorageError, account_sessions.AccountSessionBusy) as error:
            # Storage/active-write problems remain separate from the server's reply.
            # A stale observation is deliberately not caught here.
            session = {"phase": "unavailable"}
            local_settings_error = str(error)
            # Bind a local problem to the observed generation, so a delayed
            # failure cannot hide or relabel a newer account's configuration.
            self._local_settings_error = local_settings_error
            self._local_settings_error_token = expected
        if session.get("phase") == "active":
            # ACCT-SYNC-01: the first pass of this account in this run, also after a check that did not
            # reach the server (the pass then ends as "unknown", never as "no saved settings").
            self._settings_sync_kick(first_only=True)
        return self._status_payload(identity, session, local_settings_error)


    @guarded
    def read_profile(self):
        return self._local_read(
            "read_profile", "이 컴퓨터에 저장된 내 정보를 읽지 못했어요.",
            lambda: engine.read_profile_values(self._config_dir, strict=True),
        )

    @guarded
    def read_grid(self):
        return self._local_read(
            "read_grid", "이 컴퓨터에 저장된 시간표를 읽지 못했어요.",
            lambda: engine.read_timetable_grid(self._config_dir, strict=True),
        )

    # ----- Calendar and Tasks targets, through /v1/data/targets (D5: the choice stays on this PC) ----

    def _target_answer(self, kind, body):
        """One call: data_call sends these POSTs once, so a read's three tries are its caller's."""
        self._server_session_usable(account_sessions.read_state(self._account_root))
        answer = self._server_session_client().data_call(_TARGET_ROUTES[kind][0], body)
        code = _server_error_code(answer.body)
        if answer.status == 401:
            raise ServerSessionEnded(server_session.SESSION_ENDED_TEXT)
        if code == "GOOGLE_PERMISSION_REQUIRED":
            raise GooglePermissionRequired(_GRANT_MISSING_TEXT)
        return answer, code

    def _target_rows_once(self, kind) -> list[dict]:
        answer, _code = self._target_answer(kind, {"action": "list"})
        rows = answer.body.get(_TARGET_ROUTES[kind][1]) if answer.status == 200 and isinstance(answer.body, dict) else None
        if not isinstance(rows, list):
            # A failure is never an empty list (C1, C2).
            raise recovery.RetryableOperationError("TARGET_LIST_READ", engine.GOOGLE_LISTS_FINAL_FAILURE)
        return [_target_row(kind, row) for row in rows if isinstance(row, dict) and row.get("id")]

    def _target_rows(self, kind) -> list[dict]:
        return recovery.run_operation(
            "google_lists",
            engine.GOOGLE_LISTS_FINAL_FAILURE,
            lambda: self._target_rows_once(kind),
            delays=recovery.NETWORK_DELAYS,
            change_status=engine.GOOGLE_UNCHANGED,
            app_version=version.APP_VERSION,
            **self._network_recovery_options(),
        )

    @guarded
    def list_calendars(self, batch=""):
        return [{key: value for key, value in row.items() if key != "owned"} for row in self._target_rows("calendar")]

    @guarded
    def list_tasklists(self, batch=""):
        return [{key: value for key, value in row.items() if key != "owned"} for row in self._target_rows("tasklist")]

    def _server_target_statuses(self, targets) -> dict:
        """Saved targets checked with GETs at the server; a target is never erased or recreated.

        Only an authoritative answer changes a row: anything else stays check_failed (C6, C8).
        """
        selected = {field: str(targets.get(field) or "").strip()
                    for field in engine.GOOGLE_SAVED_TARGET_KINDS if targets.get(field)}
        results = {field: {"id": target_id, "state": "check_failed", "detail": engine.GOOGLE_TARGET_CHECK_FAILED}
                   for field, target_id in selected.items()}
        for kind in ("calendar", "tasklist"):
            fields = [field for field in selected if engine.GOOGLE_SAVED_TARGET_KINDS[field] == kind]
            ids = sorted({selected[field] for field in fields})
            answers = {}
            for start in range(0, len(ids), _TARGET_CHECK_LIMIT):
                try:
                    answer, _code = self._target_answer(kind, {"action": "check", "ids": ids[start:start + _TARGET_CHECK_LIMIT]})
                except GooglePermissionRequired:
                    continue
                rows = answer.body.get("targets") if answer.status == 200 and isinstance(answer.body, dict) else None
                for row in rows if isinstance(rows, list) else []:
                    if isinstance(row, dict) and row.get("state") in {"ready", "unavailable"}:
                        answers[row.get("id")] = row["state"]
            for field in fields:
                state = answers.get(selected[field])
                if state:
                    results[field].update(state=state, detail=_TARGET_STATE_DETAILS[kind, state])
        return results

    @guarded
    def google_target_statuses(self, targets, batch=""):
        if not isinstance(targets, dict):
            raise ValueError("저장된 연결 정보를 확인해 주세요")
        return self._server_target_statuses(targets)

    @guarded
    def verify_google_target_candidate(self, kind, candidate_id, name, account):
        if kind not in _TARGET_ROUTES:
            raise ValueError("Google 연결 종류를 다시 확인해 주세요")
        if not all(isinstance(value, str) and value.strip() for value in (candidate_id, name, account)):
            raise ValueError("Google 연결 후보를 다시 확인해 주세요")
        client = self._server_session_client()
        if not client.restore(account.strip()):
            return {"verified": False}
        rows = self._target_rows(kind)
        return {"verified": any(row["owned"] and row["id"] == candidate_id.strip() and row["name"] == name.strip() for row in rows)}

    def _ensure_target_named(self, kind, name, confirm_new_attempt, empty_text, noun) -> dict:
        """One press, one server call. The server lists first and holds one insert per name (C7).

        `confirm_new_attempt` comes only from the teacher's answer on screen; nothing here sets it.
        """
        name = str(name or "").strip()
        if not name:
            raise ScreenSafeError(empty_text)
        body = {"action": "ensure", "name": name}
        if confirm_new_attempt is True:
            body["confirmNewAttempt"] = True
        answer, code = self._target_answer(kind, body)
        value = answer.body if isinstance(answer.body, dict) else {}
        target = value.get("target") if answer.status == 200 else None
        if isinstance(target, dict) and target.get("id"):
            return {"id": str(target["id"]), "name": name}
        if code == "TARGET_CREATE_PENDING":
            return {"state": "pending", "retry_after": value.get("retryAfterSeconds")}
        if code == "TARGET_CREATE_CONFIRM_REQUIRED":
            return {"state": "confirm-required"}
        if code == "TARGET_NAME_AMBIGUOUS":
            matches = value.get("matches")
            rows = [_target_row(kind, row) for row in (matches if isinstance(matches, list) else []) if isinstance(row, dict) and row.get("id")]
            raise engine._target_selection_issue(kind, rows)
        if answer.unknown or code == "TARGET_CREATE_UNKNOWN":
            raise ScreenSafeError(f"{noun}을 만들었는지 확인하지 못했어요. 2분 뒤 다시 눌러 주세요. 같은 이름이 이미 있으면 그대로 연결해요.")
        if code == "TARGET_NAME_INVALID":
            raise ScreenSafeError(f"{noun} 이름을 확인해 주세요.")
        raise ScreenSafeError(f"{noun}을 만들지 못했어요. 이름을 확인하고 잠시 뒤 다시 시도해 주세요.")

    @guarded
    def ensure_calendar_named(self, name, confirm_new_attempt=False):
        return self._ensure_target_named("calendar", name, confirm_new_attempt, "캘린더 이름을 적어 주세요", "캘린더")

    @guarded
    def ensure_tasklist_named(self, name, confirm_new_attempt=False):
        return self._ensure_target_named("tasklist", name, confirm_new_attempt, "할일 목록 이름을 적어 주세요", "할 일 목록")

    @guarded
    def verify_gemini_key(self, key, model=None):
        """The Gemini row's [키 확인]: reads Flash-Lite's metadata only (AI-KEY-04), no model list.
        `model` is accepted for older callers and not used."""
        return engine.check_ai_key(self._config_dir, "gemini", key, transport=self._deps.gemini_transport)

    @guarded
    def ai_check_key(self, provider, key):
        """[키 확인] / [모델 목록 새로 받기] for one AI company, no generation. Gemini has no list (AI-KEY-04)."""
        return engine.check_ai_key(self._config_dir, str(provider or ""), key, transport=self._deps.gemini_transport)

    @guarded
    def ai_cli_check(self, provider):
        """[확인] for Claude Code, Codex or Antigravity (AI-CLI-01): program found, signature, version and its
        own sign-in status command. No model is called and nothing about the account is returned."""
        return engine.check_ai_cli(self._config_dir, str(provider or ""), checker=self._deps.ai_cli_checker)

    # AI-CLI-02: [설치하기], [로그인하러 가기], their [취소] and the daily update box. Each start
    # returns at once; the work runs on a background thread and the screen asks for its state.
    @guarded
    def ai_cli_programs(self):
        """설정의 AI 프로그램 줄 (AI-INSTALL-01): file existence and install job state; nothing is run."""
        return engine.ai_cli_programs(self._config_dir)

    @guarded
    def ai_cli_install(self, provider):
        return engine.start_ai_cli_install(self._config_dir, str(provider or ""), deps=self._deps.ai_cli_setup_deps)

    @guarded
    def ai_cli_update(self, provider):
        return engine.start_ai_cli_update(self._config_dir, str(provider or ""), deps=self._deps.ai_cli_setup_deps)

    @guarded
    def ai_cli_install_status(self, provider):
        return engine.ai_cli_install_status(self._config_dir, str(provider or ""))

    @guarded
    def ai_cli_install_cancel(self, provider):
        return engine.cancel_ai_cli_install(self._config_dir, str(provider or ""))

    @guarded
    def ai_cli_login(self, provider):
        return engine.start_ai_cli_login(self._config_dir, str(provider or ""), deps=self._deps.ai_cli_setup_deps)

    @guarded
    def ai_cli_switch_account(self, provider):
        # AI-CLI-ACCT-01: [다른 계정으로 로그인] = the program's own sign-out, then its own sign-in.
        return engine.start_ai_cli_switch(self._config_dir, str(provider or ""), deps=self._deps.ai_cli_setup_deps)

    @guarded
    def ai_cli_login_status(self, provider):
        return engine.ai_cli_login_status(self._config_dir, str(provider or ""))

    @guarded
    def ai_cli_login_cancel(self, provider):
        return engine.cancel_ai_cli_login(self._config_dir, str(provider or ""))

    @guarded
    def ai_cli_set_auto_update(self, enabled):
        result = engine.set_ai_cli_auto_update(self._config_dir, enabled)
        self._settings_saved("bridge")
        return result

    @guarded
    def hotkey_outputs_set(self, updates):
        # HOTKEY-OUT-01: saved when a box is changed, read back, no helper restart.
        result = engine.set_hotkey_outputs(self._config_dir, dict(updates or {}))
        self._settings_saved("bridge")
        return result

    @guarded
    def ai_state(self):
        """Cached model lists, fetch times, last key checks and rough costs. No network, no key."""
        return engine.ai_view(self._config_dir)

    # AI-KEY-AUTO-01 (owner 2026-12-16): [API 키 자동으로 받기]. The start returns at once; the watch runs on a
    # background thread (dashboard/ai_key_auto.py) and the screen asks for its state. The key never reaches the
    # screen: it goes from the clipboard to Google's check and to the personal Gemini key save.
    def _ai_key_auto_view(self, job: dict) -> dict:
        made = {key: job.get(key) for key in ("phase", "code", "closed", "reported", "seen", "started") if key in job}
        if made.get("phase") not in ai_key_auto.RUNNING:
            made["ai"] = engine.ai_view(self._config_dir)   # whether a key is saved and its last check; no key
        return made

    @guarded
    def ai_key_auto_start(self):
        state = account_sessions.read_state(self._account_root)
        token = self._session_context.observed
        account = str(state.get("account") or "")
        if state.get("phase") != "active" or not account or not token or not token[0]:
            raise ScreenSafeError("Google 계정으로 먼저 로그인해 주세요.")
        config_dir = self._config_dir
        url = ai_key_auto.KEY_PAGE
        try:
            # The key page in the account signed in to Teacher Manager, through the account chooser (LOGIN-23).
            url = external_url.with_google_account(url, account)
        except ValueError:
            pass

        def current() -> bool:
            try:
                return account_sessions.token(self._account_root) == token
            except account_sessions.AccountSessionError:
                return False

        def verify(key: str) -> str:
            return str(engine.check_ai_key(config_dir, "gemini", key, transport=self._deps.gemini_transport)["status"])

        def save(key: str) -> None:
            # The scoped save of the key box of AI 연결, with the key's origin ("auto"), under this
            # account's work lock. It is in no synced section (D11), so no settings pass is asked for.
            with account_sessions.work(self._account_root, expected_token=token, timeout=self._session_timeout()):
                engine.save_own_gemini_key(config_dir, key, "auto")

        def report(code: str, detail: str) -> bool:
            return self._report_ai_key_auto(config_dir, code, detail)

        injected = self._deps.ai_key_auto_deps
        deps = injected(url, verify, save, current, report) if injected else ai_key_auto.Deps(
            url=url, verify=verify, save=save, current=current, report=report,
            open_window=lambda address: ai_key_auto.open_key_window(address, fallback_open=self._open_external_url))
        return self._ai_key_auto_view(ai_key_auto.start(tuple(token), deps))

    @guarded
    def ai_key_auto_status(self, seen=False):
        # `seen`: the screen drew how the run ended, so a later visit is not shown it again as its own result.
        return self._ai_key_auto_view(ai_key_auto.status(tuple(self._session_context.observed or ()), seen is True))

    @guarded
    def ai_key_paste_save(self, key):
        """The key box of AI 연결 (owner 2026-12-16): the key the teacher pasted is checked with Google and, only when Google
        accepts it, saved by the same save as the received key (origin "paste"). The key comes from the screen and
        never goes back to it; it is not logged or reported. One check, nothing repeated."""
        state = account_sessions.read_state(self._account_root)
        token = self._session_context.observed
        if state.get("phase") != "active" or not state.get("account") or not token or not token[0]:
            raise ScreenSafeError("Google 계정으로 먼저 로그인해 주세요.")
        if ai_key_auto.running(tuple(token)):
            return {"saved": False, "code": "auto-running"}
        key = key.strip() if isinstance(key, str) else ""
        if not key:
            return {"saved": False, "code": "empty"}
        if not ai_key_auto.key_shaped(key):
            return {"saved": False, "code": "shape"}   # cannot be a key: nothing was sent
        config_dir = self._config_dir
        answer = str(engine.check_ai_key(config_dir, "gemini", key, transport=self._deps.gemini_transport)["status"])
        if answer in ("invalid", "forbidden"):
            return {"saved": False, "code": "verify-invalid"}
        if answer != "ok":
            return {"saved": False, "code": "verify-unknown"}
        try:
            with account_sessions.work(self._account_root, expected_token=token, timeout=self._session_timeout()):
                engine.save_own_gemini_key(config_dir, key, "paste")
        except account_sessions.AccountSessionError:
            raise
        except Exception:  # noqa: BLE001 - nothing of the error is kept: it may name the value
            return {"saved": False, "code": "save-failed"}
        return {"saved": True, "code": "", "ai": engine.ai_view(config_dir)}

    @guarded
    def ai_cli_pick_set(self, provider):
        """AI 연결: the subscription program last chosen in the card 유료 구독 중인 AI 모델; kept on this PC only."""
        token = self._session_context.observed
        if provider not in engine.CLI_PROVIDERS:
            raise ScreenSafeError("구독 중인 AI 선택이 올바르지 않아요.")
        with account_sessions.work(self._account_root, expected_token=token, timeout=self._session_timeout()):
            engine.save_ai_cli_pick(self._config_dir, provider)
        return {"saved": True, "pick": provider}

    @guarded
    def ai_key_auto_cancel(self):
        return self._ai_key_auto_view(ai_key_auto.cancel(tuple(self._session_context.observed or ())))

    def _report_ai_key_auto(self, config_dir, code: str, detail: str = "") -> bool:
        """A step code, a few counts, the app version and the Windows version; nothing else: no account, no teacher,
        no key, no text of the page. Off when the error-report switch of 동작 설정 is off. Best effort.
        True when the report was kept for sending (kept is not delivered)."""
        try:
            if not load_settings(paths.settings_path(config_dir)).error_reports_enabled:
                return False
            windows = self._deps.windows_version or platform.version
            issue = recovery.UserIssue(
                state="failed", operation="ai_key_auto", title="", message="", change_status="", actions=(),
                diagnostic_id=str(uuid.uuid4()))
            made = error_reports.build_report(
                issue, app_version=version.APP_VERSION, windows_version=str(windows() or ""), account="", teacher={},
                kind="ai-key-auto", code=str(code or "")[:64], error_chain="",
                detail=re.sub(r"[^a-z0-9 -]", "", str(detail or ""))[:200])
            if not error_reports.enqueue(config_dir, made):
                return False
            self._start_error_report_flush()
            return True
        except Exception:  # noqa: BLE001 - a report never stops the screen
            return False

    @guarded
    def probe_hotkey(self, text):
        return {
            "status": engine.probe_hotkey(
                text,
                register=self._deps.hotkey_register,
                unregister=self._deps.hotkey_unregister,
                modifier_probe=self._deps.hotkey_modifier_probe,
            )
        }

    # The Home board of captured messages (owner 2026-11-20). Both reads stay on this PC:
    # capture_view makes every label, date and state, so the screen only draws them.
    @guarded
    def capture_board_page(self, page=1, page_size=10, outlined=False, sort="", descending=None, query=""):
        # NOTE-BOARD-01: the board's order and search are made over every note before the page is cut (capture_view).
        return self._local_read(
            "capture_board_page", "경기도교육청 Brity messenger 쪽지 기록을 읽지 못했어요.",
            lambda: capture_view.board_page(
                self._config_dir, int(page), int(page_size), outlined is True,
                sort=str(sort or ""), descending=descending if isinstance(descending, bool) else None,
                query=str(query or "")[:80]),
        )

    @guarded
    def capture_detail(self, source_hash, capture_when=""):
        return self._local_read(
            "capture_detail", "경기도교육청 Brity messenger 쪽지 내용을 읽지 못했어요.",
            lambda: capture_view.detail(self._config_dir, str(source_hash or ""), str(capture_when or "")),
        )

    # ATT-OPEN-01 (owner 2026-11-26): a file name in 원문, 종합 정리 or 등록 내역 opens the note's own file
    # on this PC with Windows' default program. Only a file of this note's record, inside its download
    # folder, of no program type, and byte for byte the file the note was read with. Otherwise the file's
    # Google Drive link in the browser, otherwise a sentence. The webview itself never navigates.
    @guarded
    def capture_open_attachment(self, source_hash, name):
        target = capture_view.attachment_open_target(self._config_dir, str(source_hash or ""), str(name or ""))
        if target["state"] == "local":
            opener = self._deps.file_opener or os.startfile  # noqa: S606 - a checked file in the note's folder
            try:
                opener(str(target["path"]))
            except OSError as error:
                raise ScreenSafeError("이 컴퓨터에서 파일을 열지 못했어요. Brity 다운로드 폴더에서 파일을 직접 열어 주세요.") from error
            return {"opened": "local", "message": ""}
        if target["state"] == "drive":
            self._open_external_url(target["url"])
            return {"opened": "drive", "message": capture_view.ATTACHMENT_OPEN_DOWNLOAD_TEXT
                    if target.get("download") else capture_view.ATTACHMENT_OPEN_DRIVE_TEXT}
        if target["state"] == "blocked":
            return {"opened": "", "message": capture_view.ATTACHMENT_OPEN_BLOCKED_TEXT}
        return {"opened": "", "message": capture_view.ATTACHMENT_OPEN_MISSING_TEXT}

    # REREG-01 (owner 2026-11-26 「tm 안에서 재등록하는 버튼 하나로」): [다시 등록하기] of a note that ended
    # 등록 못 함. Checked again here, then handed to the helper, which runs it as a press of that note.
    @guarded
    def capture_reregister(self, source_hash):
        source_hash = str(source_hash or "")
        with self._reregister_lock:
            view = capture_view.reregister_state(self._config_dir, source_hash)
            if not view.get("available"):
                return {"state": "refused", "message": view.get("reason") or reregister.REASON_UNKNOWN,
                        "code": view.get("reason_code") or ""}
            # W13: a note whose registration another PC made is asked for only after the server told what is
            # registered for it (note_restore.register_gate). A read that fails never lets the request through.
            code = self._note_gate_refusal([source_hash])
            if code:
                from brity_bridge import note_files

                return {"state": "refused", "message": note_files.text(code), "code": code}
            reregister.ask(self._config_dir, source_hash, getattr(self._session_context, "observed", None))
            sender = self._deps.helper_reregister_sender
            if not engine.post_helper_reregister(sender=sender):
                reregister.withdraw(self._config_dir, source_hash)
                return {"state": "helper-off", "message": reregister.HELPER_OFF_TEXT}
        try:
            status_log.append_log(paths.logs_dir(self._config_dir), True, "capture", source_hash, "reregister asked")
        except (OSError, ValueError):
            pass
        return {"state": "queued", "message": ""}

    # REANALYZE-01 (owner 2026-12-03): [다시 분석] of a handled note. Checked again here, then handed to the helper (the
    # Office programs that read the files run there): it re-reads the files, re-makes the 요약정리 and fills the note's
    # Google Drive folder (DRIVE-NOTE-FOLDER-01). Nothing is registered in Google Calendar or Tasks.
    @guarded
    def capture_reanalyze(self, source_hash):
        from brity_bridge import reanalyze

        source_hash = str(source_hash or "")
        with self._reregister_lock:
            detail = capture_view.detail(self._config_dir, source_hash, "")
            view = detail.get("reanalyze") if isinstance(detail, dict) else None
            if not isinstance(view, dict) or not view.get("available"):
                return {"state": "refused", "message": (view or {}).get("reason") or reregister.REASON_UNKNOWN}
            reregister.ask(self._config_dir, source_hash, getattr(self._session_context, "observed", None), reanalyze=True)
            sender = self._deps.helper_reregister_sender
            if not engine.post_helper_reregister(sender=sender):
                reregister.withdraw(self._config_dir, source_hash)
                return {"state": "helper-off", "message": reanalyze.HELPER_OFF_TEXT}
        try:
            status_log.append_log(paths.logs_dir(self._config_dir), True, "capture", source_hash, "reanalyze asked")
        except (OSError, ValueError):
            pass
        return {"state": "queued", "message": ""}

    # NOTE-MERGE-01 (owner 2026-12-02 쪽지 통합). capture_merge_plan: what [통합] would merge, for the confirm
    # window (titles and head values of the picked notes in sending order; no body text), or why it cannot.
    # capture_merge: checked again, then handed to the helper like [AI로 처음부터 다시 등록]: the helper removes
    # what the picked notes registered, then analyses and registers the combined text as one note.
    @guarded
    def capture_merge_plan(self, source_hashes):
        picked = [str(item or "") for item in (source_hashes if isinstance(source_hashes, list) else [])][:60]

        def read():
            # W13: for a picked note whose registration another PC made, the plan reads the server once
            # (reason_code names the catalogue's sentence when that read refuses the merge).
            planned = note_merge.plan(self._config_dir, picked, self._note_gate_client(picked))
            return {key: planned.get(key) for key in ("ok", "reason", "reason_code", "source_hash", "count", "picks")}

        return self._local_read("capture_merge_plan", "통합할 쪽지를 확인하지 못했어요.", read)

    @guarded
    def capture_merge(self, source_hashes):
        picked = [str(item or "") for item in (source_hashes if isinstance(source_hashes, list) else [])][:60]
        with self._reregister_lock:
            planned = note_merge.plan(self._config_dir, picked, self._note_gate_client(picked))
            if not planned["ok"]:
                return {"state": "refused", "message": planned["reason"], "code": planned.get("reason_code") or "",
                        "source_hash": ""}
            merged = planned["source_hash"]
            if reregister.processing(self._config_dir, merged):
                return {"state": "refused", "message": note_merge.BUSY, "source_hash": merged}
            reregister.ask(self._config_dir, merged, getattr(self._session_context, "observed", None),
                           merge=planned["picked"])
            sender = self._deps.helper_reregister_sender
            if not engine.post_helper_reregister(sender=sender):
                reregister.withdraw(self._config_dir, merged)
                return {"state": "helper-off", "message": note_merge.HELPER_OFF, "source_hash": merged}
        try:
            status_log.append_log(paths.logs_dir(self._config_dir), True, "capture", merged,
                                  f"merge asked notes={planned['count']}")
        except (OSError, ValueError):
            pass
        return {"state": "queued", "message": "", "source_hash": merged, "count": planned["count"]}

    # W13 (owner 2026-12-06, N1): a note whose registration another PC of the account made. The server is read
    # for what is registered for it before [AI로 처음부터 다시 등록] or [통합] is let through.
    def _note_gate_client(self, hashes):
        """This app's own server client when one of the notes needs the server's read, else None (no request)."""
        from brity_bridge import note_restore

        try:
            if not any(note_restore.elsewhere(self._config_dir, str(note)) for note in hashes):
                return None
            return self._server_session_client()
        except Exception:  # noqa: BLE001 - the read itself then answers NOTE_CHECK_FAILED
            return None

    def _note_gate_refusal(self, hashes) -> str:
        from brity_bridge import note_restore

        try:
            if not any(note_restore.elsewhere(self._config_dir, str(note)) for note in hashes):
                return ""
            return note_restore.gate_refusal(self._config_dir, hashes, self._note_gate_client(hashes))
        except Exception:  # noqa: BLE001 - not known: not let through (C6)
            return note_restore.CODE_CHECK_FAILED

    # What the message window asks when it opens a note whose registration another PC made (detail.synced.gate
    # state "unchecked"): one read of the server. {"state": "here" | "ok" | "off", "code", "text"}; the detail read
    # after it shows the same answer for five minutes. The buttons' own presses read the server again.
    @guarded
    def capture_note_check(self, source_hash):
        from brity_bridge import note_files, note_restore

        source_hash = str(source_hash or "")
        try:
            if not note_restore.elsewhere(self._config_dir, source_hash):
                return {"state": "here", "code": "", "text": ""}
            gate = note_restore.register_gate(self._config_dir, [source_hash], self._note_gate_client([source_hash])).get(source_hash)
        except Exception:  # noqa: BLE001
            gate = None
        if not isinstance(gate, dict):
            gate = {"state": "off", "code": note_restore.CODE_CHECK_FAILED}
        code = str(gate.get("code") or "") if gate.get("state") == "off" else ""
        return {"state": str(gate.get("state") or "off"), "code": code, "text": note_files.text(code) if code else ""}

    # The outline summary of one saved note (SUMMARY-OUTLINE-01). It is made only by this button
    # press: one generation request on a background thread, the checked outline saved in the
    # message's own file. The window may close; the run ends and saves while the app is open.
    @guarded
    def capture_summary_start(self, source_hash):
        source_hash = str(source_hash or "")
        config_dir = Path(self._config_dir)
        root = self._account_root
        token = getattr(self._session_context, "observed", None)

        def still_current():
            try:
                return token is None or account_sessions.token(root) == tuple(token)
            except account_sessions.AccountSessionError:
                return False

        started = structure_summary.start(
            config_dir, source_hash, transport=self._deps.gemini_transport, still_current=still_current,
        )
        return {"state": started["state"], "started": bool(started.get("started"))}

    @guarded
    def capture_summary_status(self, source_hash):
        return structure_summary.status(Path(self._config_dir), str(source_hash or ""))

    @guarded
    def brity_outbox_decide(self, source_hash, action_key, choice):
        from brity_bridge import outbox
        observed = getattr(self._session_context, "observed", None)
        with account_sessions.work(self._account_root, expected_token=observed):
            return outbox.decide(self._config_dir, str(source_hash), str(action_key), str(choice))

    @guarded
    def capture_progress(self):
        def read():
            state_dir = paths.bridge_state_dir(self._config_dir)
            progress = capture_store.read_progress(state_dir)
            # BOARD-STAMP-01 (OBS-01): a run with no progress card (the helper's later AI send, AI-RETRY-01)
            # still adds its row to captures.jsonl. Home reads the board again when this stamp changes, so a
            # row's 「AI 대기 중」 ends when the retries end instead of when the window is opened.
            try:
                stamp = capture_store.captures_path(state_dir).stat().st_mtime_ns
            except OSError:
                stamp = 0
            return {**progress, "board_stamp": str(stamp)}
        return self._local_read("capture_progress", "처리 상태를 읽지 못했어요.", read)

    @guarded
    def retry_capture(self, source_hash, capture_when=""):
        source_hash = str(source_hash or "")
        capture_when = str(capture_when or "")
        result = pipeline.retry_saved_capture(
            self._config_dir,
            source_hash,
            capture_when=capture_when,
        )
        return {
            "success": bool(result.ok),
            "stage": str(result.stage),
            "message": str(result.message),
        }

    # ----- 행동 -----

    def _success(self, ok, detail):
        return {"success": bool(ok), "detail": detail}


    @staticmethod
    def _app_offer_key(offer) -> str:
        if not isinstance(offer, dict):
            return ""
        exact = {
            "latest": str(offer.get("latest") or ""),
            "url": str(offer.get("url") or ""),
            "sha256": str(offer.get("sha256") or ""),
        }
        if not all(exact.values()):
            return ""
        return json.dumps(exact, sort_keys=True, separators=(",", ":"))

    def _remember_app_update_offer(self, info) -> None:
        if not isinstance(info, dict) or info.get("available") is not True:
            self._app_update_offer = None
            self._app_update_offer_key = ""
            return
        exact = {
            "latest": str(info.get("latest") or ""),
            "url": str(info.get("url") or ""),
            "sha256": str(info.get("sha256") or ""),
        }
        key = self._app_offer_key(exact)
        if not key:
            self._app_update_offer = None
            self._app_update_offer_key = ""
            return
        self._app_update_offer = exact
        self._app_update_offer_key = key

    def _read_app_update_offer(self, operation: str, title: str, *, fetch=None):
        checker = self._deps.update_checker or engine.check_update

        def read_once():
            kwargs = {"fetch": fetch} if fetch is not None else {}
            return checker(version.APP_VERSION, **kwargs)

        info = self._component_operation(
            operation,
            title,
            "update_offer",
            read_once,
            change_status="현재 앱과 기존 설정은 그대로입니다.",
        )
        if isinstance(info, dict):
            engine.record_update_transport(self._config_dir, "update_info", str(info.get("transport") or ""))
        self._remember_app_update_offer(info)
        return info


    def _new_signin_flow(self, client, on_complete=None):
        return server_session.SigninFlow(
            client,
            device_id=server_session.load_device_id(self._account_root),
            device_label_text=server_session.device_label(),
            app_version=version.APP_VERSION,
            opener=self._open_external_url,
            on_complete=on_complete,
            sleeper=self._deps.recovery_sleeper or time.sleep,
        )

    def _discard_unfinished_signin(self) -> None:
        """A new sign-in replaces a redeemed answer that could not be saved. Its family ends."""
        flow = self._signin
        if flow is None or flow.answer() is None:
            return
        with self._signin_finish_lock:
            answer = flow.answer()
            if answer is not None:
                flow.forget_answer()
                self._server_session_client().revoke_unheld(answer)

    @guarded
    def gws_login_start(self):
        with self._gws_login_start_lock:
            if self._signin is not None and self._signin.snapshot().get("running") is True:
                return self._signin.snapshot()
            self._discard_unfinished_signin()
            lease = _AttendanceRemoteWorkLease.acquire(self._config_dir, **self._attendance_remote_lock_options())
            flow = None
            try:
                state = account_sessions.read_state(self._account_root)
                flow = self._signin = self._new_signin_flow(self._server_session_client(), on_complete=lease.release)
                # The server answers first. If it cannot, nothing changes and this PC's session
                # stays (SIGN-IN 'What the teacher sees': server unreachable at sign-in).
                # LOGIN-HINT-SIGNEDOUT-01: only a PC whose saved phase is still 'active' preselects its
                # account. Signed out (and a login started from there, 'login_pending') sends no hint,
                # so Google shows its account chooser instead of going straight to that account's SSO.
                hint = state.get("account", "") if state.get("phase") == "active" else ""
                if flow.start(login_hint=hint):
                    account_sessions.begin_login(self._account_root)
                    self._reset_account_results()
                    flow.account_token = account_sessions.token(self._account_root)
                    flow.run()
                return flow.snapshot()
            except Exception:
                if flow is not None:
                    flow.abort()
                lease.release()
                raise

    @guarded
    def gws_reapprove_start(self):
        """권한 다시 승인: the same browser steps from a session. This PC's family continues."""
        with self._gws_login_start_lock:
            if self._signin is not None and self._signin.snapshot().get("running") is True:
                return self._signin.snapshot()
            self._discard_unfinished_signin()
            client = self._server_session_client()
            client.restore(account_sessions.read_state(self._account_root).get("account", ""))
            flow = self._signin = self._new_signin_flow(client)
            if flow.start(purpose="reapprove"):
                flow.run()
            return flow.snapshot()


    @guarded
    def gws_login_status(self):
        flow = self._signin
        snapshot = flow.snapshot() if flow is not None else server_session.idle_snapshot()
        if snapshot.get("ok") is not True:
            return snapshot
        # The redeem answer supplies both completion and the screen (LOGIN-19): no second read.
        status = self._google_status_payload()
        if status.get("signin_finishing"):
            # A local write holds the lock. That wait is no failure, so the screen keeps polling.
            waiting = {**snapshot, "running": True, "ok": None, "phase": "redeeming"}
            if status.get("first_setup_confirm"):
                waiting["first_setup_confirm"] = status["first_setup_confirm"]
            return waiting
        return {**snapshot, "google_status": status,
                "local_settings_error": status.get("local_settings_error", "")}

    @guarded
    def gws_login_cancel(self):
        cancelled = self._signin.cancel() if self._signin is not None else False
        # An unredeemed attempt changes nothing at the server and expires by itself.
        return {"cancelled": cancelled}

    @guarded
    def gws_login_first_setup(self, accept=False):
        """The teacher's answer to 「이 계정은 처음 설정부터 해요」. Yes lets the waiting sign-in finish
        as ACCT-01 always did; no ends it: nothing on this PC changed and its server family is revoked."""
        flow = self._signin
        if flow is None:
            return {"accepted": False}
        with self._signin_finish_lock:
            answer = flow.answer()
            if answer is None:
                return {"accepted": False}
            if accept is True:
                flow.first_setup_accepted = True
                return {"accepted": True}
            flow.forget_answer()
            self._server_session_client().revoke_unheld(answer)
            return {"accepted": False}

    @guarded
    def gws_login_submit_code(self, code=""):
        """The fallback when the browser could not reach this PC (SIGN-IN 'Browser binding')."""
        return {"accepted": self._signin is not None and self._signin.submit_code(code)}

    @guarded
    def attendance_export(self):
        """D36: read all years under this account, then save an inert xlsx chosen by the teacher."""
        import webview
        account, call = self._bound_server_call()
        token = account_sessions.token(self._account_root)
        reply = call("/v1/data/export", {})
        if reply.get("status") != 200 or not isinstance((reply.get("body") or {}).get("years"), list):
            raise ScreenSafeError("전체 자료를 불러오지 못했어요. 잠시 뒤 다시 해 주세요.")
        asking = tool_windows.calling_window(webview)
        if asking is None:
            raise ScreenSafeError("저장할 창을 확인하지 못했어요.")
        selected = asking.create_file_dialog(webview.FileDialog.SAVE, save_filename="출결 전체 자료.xlsx", file_types=("Excel (*.xlsx)",))
        if not selected:
            return {"saved": False}
        if account_sessions.token(self._account_root) != token:
            raise account_sessions.AccountSessionError()
        path = Path(selected if isinstance(selected, str) else selected[0])
        engine.write_attendance_export(path, reply["body"])
        return {"saved": True}

    @guarded
    def timetable_save_file(self, name="", text=""):
        """Save one displayed report, template or received text. Only the native dialog supplies a path."""
        import webview

        token = self._session_context.observed
        denied = {"saved": False, "error": "denied"}
        invalid = {"saved": False, "error": "invalid"}
        if (tool_windows.calling_kind() != "timetable" or not token or not token[0]
                or self._session_context.expected != list(token)):
            return denied
        asking = tool_windows.calling_window(webview)
        if asking is None or asking is tool_windows.home_window(webview):
            return denied
        if not isinstance(name, str) or not isinstance(text, str) or not text or "\x00" in text:
            return invalid
        if name == "template.tsv":
            suffix, limit = ".tsv", 16384
        elif re.fullmatch(r"timetable-[0-9]{4}-[12]-(?:published|draft)-[0-9]{1,16}-(?:class|teacher|room|neis|changes)\.csv", name):
            suffix, limit = ".csv", 40 * 1024 * 1024
        elif re.fullmatch(r"[\w -]{1,76}\.txt", name, re.IGNORECASE):
            suffix, limit = ".txt", 16384
        else:
            return invalid
        if re.fullmatch(r"(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *\.txt", name, re.IGNORECASE):
            return invalid
        try:
            data = text.encode("utf-8")
        except UnicodeError:
            return invalid
        if len(data) > limit:
            return {"saved": False, "error": "capacity"}
        selected = asking.create_file_dialog(webview.FileDialog.SAVE, save_filename=name,
                                             file_types=(f"{suffix[1:].upper()} (*{suffix})",))
        if not selected:
            return {"saved": False, "cancelled": True}
        path = Path(selected if isinstance(selected, str) else selected[0])
        # Never silently append a suffix and overwrite a different file from the one confirmed.
        if not path.is_absolute() or path.suffix.lower() != suffix or ":" in path.name:
            return invalid
        if account_sessions.token(self._account_root) != token or tool_windows.calling_kind() != "timetable":
            return denied
        identity = self._read_server_identity()
        if identity.get("login_state") == "error":
            return {"saved": False, "error": "unknown"}
        if identity.get("timetable") is not True or identity["user"].strip().casefold() != token[0]:
            return denied
        with account_sessions.work(self._account_root, expected_token=token, timeout=self._session_timeout()):
            if tool_windows.calling_kind() != "timetable" or tool_windows.calling_window(webview) is not asking:
                return denied
            temporary = None
            try:
                with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".tmp", delete=False) as output:
                    temporary = Path(output.name)
                    output.write(data)
                os.replace(temporary, path)
            except OSError:
                if temporary is not None:
                    temporary.unlink(missing_ok=True)
                return {"saved": False, "error": "failed"}
        return {"saved": True}

    @guarded
    def data_call(self, route, body=None):
        """One server call for the screens: {"status": int, "body": dict or None, "unknown": bool}.

        `status` is the HTTP status after one session refresh, 0 when no answer came. `body` keeps a
        coded refusal as {error, message?, ...details}. `unknown` means the write may have been
        applied: keep its requestId, lock its input and replay once on ↻ (SCREENS G4). A status of
        401 means sign in again. Only /v1/data/* and /v1/me* go through here.
        """
        account, call = self._bound_server_call()
        with self._notice_send(route, body):
            reply = call(route, body)
        if route == "/v1/data/years/setup" and reply.get("status") == 200:
            self._known_year = (account, True)
        return reply

    # ----- NOTE-AI-KEYS-01: the admin's two 쪽지 AI keys (기본 설정 → 쪽지 AI 키) -----
    # Each is one server call: {"status", "body", "unknown"} as data_call answers. The server refuses anyone but an
    # admin (AI_ADMIN_ONLY). A key goes to the server only: it is not written, logged or kept on this PC, and the
    # answers carry its last four characters at most. Save and remove are sent once and never replayed.

    @guarded
    def ai_keys_read(self):
        return self._bound_server_call()[1]("/v1/data/ai-keys/read", {})

    @guarded
    def ai_keys_save(self, purpose, key):
        if purpose not in note_ai_server.PURPOSES or not isinstance(key, str):
            return {"status": 400, "body": {"error": "AI_KEY_PURPOSE_INVALID"}, "unknown": False}
        return self._bound_server_call()[1]("/v1/data/ai-keys/save", {"purpose": purpose, "key": key.strip()})

    @guarded
    def ai_keys_check(self, purpose):
        """Owner 2026-12-11: [키 확인] of the admin's key card. The server opens the stored key and asks Google for the
        model's details (no generation); the key does not come to this PC. Sent once, never replayed."""
        if purpose not in note_ai_server.PURPOSES:
            return {"status": 400, "body": {"error": "AI_KEY_PURPOSE_INVALID"}, "unknown": False}
        return self._bound_server_call()[1]("/v1/data/ai/note-keys/check", {"purpose": purpose})

    @guarded
    def ai_keys_remove(self, purpose):
        if purpose not in note_ai_server.PURPOSES:
            return {"status": 400, "body": {"error": "AI_KEY_PURPOSE_INVALID"}, "unknown": False}
        return self._bound_server_call()[1]("/v1/data/ai-keys/remove", {"purpose": purpose})

    @contextmanager
    def _notice_send(self, route, body):
        """CHAT-IMAGE-01: while a notice send runs, its request id is known as running (daily_notices
        shows "sending" for it instead of an unknown result)."""
        request_id = body.get("requestId") if route in _NOTICE_SEND_ROUTES and isinstance(body, dict) else None
        if not isinstance(request_id, str):
            yield
            return
        with self._notice_lock:
            self._notice_sends.append(request_id)
        try:
            yield
        finally:
            with self._notice_lock:
                self._notice_sends.remove(request_id)

    def _bound_server_call(self):
        """The server call of the account this request began under, and that account (ACCT-01).

        `guarded` took the account and its folder at the start. The client comes from that folder and
        is kept for the whole operation. An account change before it is made raises at once. Each send
        then checks the account again, so a sign-in that happens during a long run stops the write
        itself, not only the answer that comes back. No lock is held: the run may take minutes.
        """
        token = getattr(self._session_context, "observed", None)
        if not token or account_sessions.token(self._account_root) != tuple(token):
            raise account_sessions.AccountSessionError()
        state = account_sessions.read_state(self._account_root)
        self._server_session_usable(state)
        client = self._server_session_client()
        if client.folder != server_session.open_store(self._config_dir).path.parent:
            raise account_sessions.AccountSessionError()

        def call(route, body):
            if account_sessions.token(self._account_root) != tuple(token):
                raise account_sessions.AccountSessionError()
            return client.data_call(route, body).reply()

        return token[0], call

    @guarded
    def attendance_ai_progress(self, token=""):
        """AI-SHOWN-01: "Claude (opus)" once the running press named its AI, else ""."""
        return _AI_INPUT_LABELS.get(str(token or "")[:80], "")

    @guarded
    def attendance_ai_input(self, args=None):
        """One press of [AI로 입력], or with `resume` one replay of a lost apply (attendance_ai.py).

        `resume` stays in the window's memory and comes back here; it is never on disk. A run can
        take minutes. With Gemini chosen the server makes the Gemini send (AI-ATT-SERVER-01); this PC's key is read
        and goes into the Gemini header only when the server's Gemini is off (the locked own-key path).
        """
        args = args if isinstance(args, dict) else {}
        _account, call = self._bound_server_call()
        config_dir = self._config_dir
        options = {}
        token = str(args.get("progress_token") or "")[:80]
        if token:
            # AI-SHOWN-01: the AI and model the request below is sent with, read by the window while it runs.
            options["on_ai"] = lambda label: _AI_INPUT_LABELS.update({token: str(label)[:60]})
        if self._deps.gemini_transport is not None:
            options["transport"] = self._deps.gemini_transport
        if self._deps.recovery_sleeper is not None:
            options["sleep"] = self._deps.recovery_sleeper
        resume = args.get("resume")
        if not isinstance(resume, dict):
            # AI-ATT-01: the teacher's chosen AI reads the sentence. Gemini = None = the server sends it (AI-ATT-SERVER-01).
            settings_path = paths.settings_path(config_dir)
            chosen = load_settings(settings_path)
            from brity_bridge import ai_provider
            options["other_ai"] = attendance_ai.chosen_ai_sender(
                chosen, ai_provider.cached_model_ids(settings_path, chosen.ai_provider))
        try:
            return attendance_ai.run_attendance_ai_input(
                call,
                lambda: load_settings(paths.settings_path(config_dir)).gemini_api_key,
                str(args.get("sentence") or ""),
                month=args.get("month"), year=args.get("year"), resume=resume if isinstance(resume, dict) else None, **options,
            )
        finally:
            _AI_INPUT_LABELS.pop(token, None)


    # ----- ACCT-SYNC-01: account settings follow the Google account (account_settings_sync.py) -----

    def _remember_features(self, me) -> None:
        features = me.get("features") if isinstance(me, dict) else None
        self._server_features = frozenset(item for item in features if isinstance(item, str)) if isinstance(features, list) else frozenset()

    def _settings_saved(self, *sections) -> None:
        """A local save of these sections succeeded. Marks them in the folder and asks for one pass.
        Nothing here may fail or delay the save that called it."""
        try:
            account_settings_sync.mark_dirty(self._config_dir, sections)
        except Exception:  # noqa: BLE001
            pass
        self._settings_sync_kick()

    def _settings_sync_kick(self, *, force_read=False, first_only=False, announce_only=False) -> None:
        """Ask for one pass for the active account, off this thread. Never raises.

        `first_only` (start, sign-in): only when no pass was asked for this account and generation in
        this run; that pass begins with the one read. `force_read` ([다시 확인]): the pass begins with a
        real read (C3). A plain call (after a save) only uploads; it reads when the server says STALE,
        or on a finished folder that never applied a version. "checking" is shown only for a read.
        """
        try:
            state = account_sessions.read_state(self._account_root)
            token = (state["account"], state["generation"])
            if state.get("phase") != "active" or not token[0]:
                return
            with self._settings_sync_lock:
                status = self._settings_sync_status
                if status.get("token") != token:
                    status = self._settings_sync_status = {"token": token, "state": "off", "started": False, "read_wanted": False}
                if first_only and status["started"]:
                    return
                if first_only or force_read:
                    status["state"] = "checking"
                    status["read_wanted"] = True
                if announce_only:
                    return
                status["started"] = True
                if self._settings_sync_running:
                    self._settings_sync_again = True
                    return
                self._settings_sync_running = True
            runner = self._deps.settings_sync_runner or (
                lambda work: threading.Thread(target=work, name="account-settings-sync", daemon=True).start())
            try:
                runner(self._settings_sync_work)
            except Exception:  # noqa: BLE001
                with self._settings_sync_lock:
                    self._settings_sync_running = False
        except Exception:  # noqa: BLE001 - a start, a sign-in or a save never fails for this
            pass

    def _settings_sync_work(self) -> None:
        while True:
            try:
                self._settings_sync_once()
            except Exception:  # noqa: BLE001 - the pass is best effort; its state file keeps what is unsent
                pass
            with self._settings_sync_lock:
                if not self._settings_sync_again:
                    self._settings_sync_running = False
                    return
                self._settings_sync_again = False

    def _settings_sync_once(self) -> None:
        """One pass for the account that is active now. Its folder, its session client and its token are
        taken once; every call and every local write checks the token again (ACCT-01), so a sign-in
        change drops the pass: nothing of account A is sent, read into or written under account B."""
        state = account_sessions.read_state(self._account_root)
        token = (state["account"], state["generation"])
        if state.get("phase") != "active" or not token[0]:
            return
        with self._settings_sync_lock:
            status = self._settings_sync_status
            if status.get("token") != token:
                return  # asked under another account; that account's marks wait in its own folder
            need_read, status["read_wanted"] = status["read_wanted"], False

        def settle(name):
            with self._settings_sync_lock:
                current_status = self._settings_sync_status
                if current_status.get("token") != token:
                    return
                if name:
                    # A newer request for a read keeps "checking" until its own pass ends.
                    if not current_status["read_wanted"]:
                        current_status["state"] = name
                elif need_read and current_status["state"] == "checking" and not current_status["read_wanted"]:
                    current_status["state"] = "unknown"

        def current() -> bool:
            try:
                return account_sessions.token(self._account_root) == token
            except account_sessions.AccountSessionError:
                return False

        try:
            config_dir = account_sessions.active_config_dir(self._account_root, state)
            if not self._server_session_usable(state):
                return settle("off")
            client = self._server_session_client()
            if client.folder != server_session.open_store(config_dir).path.parent or client.email.strip().casefold() != token[0]:
                return
            if self._server_features is None:
                # No /v1/me answer in this run yet (the start check did not reach the server): one try (OBS-04).
                if not current():
                    return
                answer = client.me()
                if not current():
                    return
                if answer.status != 200 or not isinstance(answer.body, dict) or answer.body.get("subjectKey") != client.subject_key:
                    return settle("unknown" if need_read else "")
                self._remember_features(answer.body)
            if account_settings_sync.FEATURE not in self._server_features:
                return settle("off")  # an older server: the routes are never called

            api = self

            class Env:
                @staticmethod
                def call(route, body, deadline=None):
                    if not current():
                        raise account_settings_sync.Dropped()
                    reply = client.data_call(route, body, deadline=deadline).reply()
                    if not current():
                        raise account_settings_sync.Dropped()
                    return reply

                @staticmethod
                def completed():
                    return bool(api._load_state().get("completed"))

                @staticmethod
                @contextmanager
                def local_write():
                    try:
                        lock = account_sessions.work(api._account_root, expected_token=token, timeout=api._session_timeout())
                        lock.__enter__()
                    except (account_sessions.AccountSessionBusy, account_sessions.AccountSessionStorageError):
                        raise
                    except account_sessions.AccountSessionError as error:
                        raise account_settings_sync.Dropped() from error
                    try:
                        yield
                    finally:
                        lock.__exit__(None, None, None)

                @staticmethod
                def finish_restore():
                    api._mark_setup_finished()

                @staticmethod
                def after_restore():
                    api._after_settings_restore(config_dir)

                @staticmethod
                def hotkey_changed():
                    api._after_hotkey_adopted()

                @staticmethod
                def log(text):
                    account_settings_sync.log_line(config_dir, text)

            previous = getattr(self._session_context, "config_dir", None)
            self._session_context.config_dir = config_dir  # this thread reads and writes this folder only
            try:
                run = account_settings_sync.Pass(config_dir, Env, need_read=need_read)
                try:
                    name = run.run()
                except account_settings_sync.Dropped:
                    return
                settle(name)
            finally:
                self._session_context.config_dir = previous
        except Exception:  # noqa: BLE001 - a pass that broke is not "no saved settings" (C6)
            settle("unknown" if need_read else "")

    def _after_settings_restore(self, config_dir) -> None:
        """What [모두 저장] does after its files on a new PC: the helper runs with the restored values.
        Windows autostart is turned on only on a PC where no other account finished a setup (there the
        teacher's own choice stands); it is never turned off here."""
        deps = self._deps.apply_deps or engine.ApplyDeps()
        try:
            checker = self._deps.autostart_checker or engine.autostart_enabled
            if not checker() and not self._other_finished_folder(config_dir):
                deps.enable_autostart()
        except Exception:  # noqa: BLE001 - Home's own row says whether autostart is on
            pass
        if deps.stop_helper():
            deps.start_helper()

    def _after_hotkey_adopted(self) -> None:
        """HOTKEY-SYNC-01: the account's hotkey replaced this PC's. A running helper is restarted once with
        the verified restart, so it registers the new one; a helper that is not running reads it when it
        starts. The helper itself waits for a press it is handling before it closes, and says so in its
        own notice when the new hotkey cannot be registered on this PC. Nothing is sent to the server."""
        exists = self._deps.helper_window_exists or engine.helper_window_exists
        if not exists():
            return
        engine.restart_helper_verified(
            stop=self._deps.helper_stop,
            start=self._deps.helper_restart,
            exists=self._deps.helper_window_exists,
            app_version=version.APP_VERSION,
        )

    def _other_finished_folder(self, config_dir) -> bool:
        folders = [self._account_root]
        try:
            folders += [item for item in (self._account_root / account_sessions.CURRENT_DIR).iterdir() if item.is_dir()]
        except OSError:
            pass
        for folder in folders:
            if folder == Path(config_dir):
                continue
            try:
                saved = json.loads((folder / SETUP_STATE_NAME).read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if isinstance(saved, dict) and saved.get("completed") is True:
                return True
        return False

    def _account_settings_view(self, session, inactive=False) -> dict:
        """state: off (signed out, older server, or a document shape this program does not know) |
        checking | none | restored | adopted | synced | unknown | failed. `notice` stays until
        account_settings_notice_seen. A failed or unknown read is never shown as "none" (C6, C8)."""
        token = (session.get("account"), session.get("generation"))
        with self._settings_sync_lock:
            status = dict(self._settings_sync_status)
        active = session.get("phase") == "active" and not inactive and status.get("token") == token
        view = account_settings_sync.status_view(self._config_dir) if session.get("phase") == "active" and not inactive else {
            "notice": None, "blocked": [], "pending": False, "restore_failed": False}
        name = status["state"] if active else "off"
        if name == "synced" and (view["pending"] or view["blocked"]):
            name = "unknown"
        return {"state": name, **view}

    @guarded
    def account_settings_status(self):
        session = account_sessions.read_state(self._account_root)
        return self._account_settings_view(session)

    @guarded
    def account_settings_retry(self):
        """[다시 확인]: starts one real read of the account's saved settings (C3). Returns the status."""
        self._settings_sync_kick(force_read=True)
        return self._account_settings_view(account_sessions.read_state(self._account_root))

    # LINK-PROMO-GONE-01 (owner 2026-12-18): the 「담임 선생님이신가요?」 offer is gone, and with it link_promo_state and
    # link_promo_asked. A `link-promo.json` an earlier version wrote in the account's folder is left where it is.

    # INTRO-POPUP-01 (owner 2026-12-15): every menu of the two tool windows has a first-visit popup with
    # [다시 보지 않기]. This PC remembers, in the account's folder, which menus' popups were turned off; nothing on
    # the server. The menu ids are the tabs of attendance.js that have a picture (web/intro.js).
    # INTRO-VIDEO-01 (owner 2026-12-18): the popups of web/intro.js, each with a video: 기본 설정 ai, hotkeyout, behavior,
    # school; 출결관리 rec, rep, mkrep, neis; 도우미 board, merge; 학부모 알림장 lnk. original, summary and record are gone: a
    # file that still names them is read without them.
    _INTRO_FILE = "intro-popups.json"
    _INTRO_TABS = ("ai", "hotkeyout", "behavior", "school", "rec", "rep", "mkrep", "neis", "board", "merge", "lnk")
    # The two tool windows share this Api and each call runs on its own thread: one writer at a time.
    _INTRO_LOCK = threading.Lock()

    def _intro_off_saved(self):
        """{menu id: when it was turned off}. Raises OSError / ValueError when the file cannot be read as that."""
        path = Path(self._config_dir) / self._INTRO_FILE
        if not path.exists():
            return {}
        saved = json.loads(path.read_text(encoding="utf-8"))
        off = saved.get("off") if isinstance(saved, dict) else None
        if not isinstance(off, dict):
            raise ValueError("intro-popups.json has another shape")
        return {str(key): str(value) for key, value in off.items() if key in self._INTRO_TABS}

    @guarded
    def intro_state(self):
        """{"off": [menu ids whose popup was turned off on this PC in this account's folder]}.
        A file that cannot be read turns every popup off: a read failure never brings a popup back."""
        try:
            return {"off": sorted(self._intro_off_saved())}
        except (OSError, ValueError):
            return {"off": list(self._INTRO_TABS)}

    @guarded
    def intro_off(self, tab):
        """[다시 보지 않기]: this menu's popup is not shown again in this account's folder on this PC."""
        from brity_bridge import atomic_io
        tab = str(tab or "")
        if tab not in self._INTRO_TABS:
            return {"saved": False}
        now = datetime.now().astimezone().isoformat(timespec="seconds")
        with self._INTRO_LOCK:
            try:
                off = self._intro_off_saved()
            except (OSError, ValueError):
                # The unreadable file already counted as "all off" (intro_state); it stays that way, readable from now on.
                off = {key: now for key in self._INTRO_TABS}
            off[tab] = off.get(tab) or now
            atomic_io.atomic_write_text(Path(self._config_dir) / self._INTRO_FILE,
                                        json.dumps({"off": off}, ensure_ascii=False, sort_keys=True) + "\n")
        return {"off": sorted(off), "saved": True}

    @guarded
    def account_settings_notice_seen(self):
        account_settings_sync.notice_seen(self._config_dir)
        return self._account_settings_view(account_sessions.read_state(self._account_root))

    def _attendance_remote_lock_options(self):
        timeout = self._deps.attendance_remote_work_timeout_seconds
        if timeout is None:
            return {}
        return {"timeout_seconds": float(timeout)}

    @staticmethod
    def _clear_webview_cookies():
        # LEFT-MENU-02 (2026-12-09): the window keeps its WebView profile so the Google sign-in made in the
        # 출결 신고서 만들기 document pane survives a restart. That sign-in must not outlive a confirmed Teacher Manager
        # sign-out or a change of account (ACCT-01), so the cookies of the shared profile go here. Best effort: a
        # failure leaves the pane signed in and never stops the sign-out.
        threading.Thread(target=_NEIS.close, name="neis-close", daemon=True).start()
        try:
            import webview
            for window in list(getattr(webview, "windows", None) or []):
                try:
                    window.clear_cookies()
                    return
                except Exception:  # noqa: BLE001 - try the next window
                    continue
        except Exception:  # noqa: BLE001 - no WebView (tests, tools)
            pass

    @guarded
    def gws_logout(self):
        with engine.attendance_remote_work_lock(
            self._config_dir, **self._attendance_remote_lock_options()
        ):
            account_sessions.begin_logout(self._config_dir)
            self._reset_account_results()
            account_sessions.complete_logout(self._config_dir)
            self._clear_webview_cookies()
            self._session_ended_code = ""
            message = "Teacher Manager에서 로그아웃했어요."
            if self._server_revocation_unconfirmed:
                message += " 이 컴퓨터의 세션은 지웠지만 서버에서 끝났는지는 확인하지 못했어요."
            return self._success(True, message)

    @guarded
    def apply_all(self, profile, grid, bridge_updates):
        try:
            results = engine.apply_all(
                self._config_dir, dict(profile), list(grid), dict(bridge_updates), deps=self._deps.apply_deps
            )
        finally:
            # Also after a save that stopped halfway: what it wrote is a local save (marked, not yet sent).
            self._settings_saved(*account_settings_sync.SECTIONS)
        return [
            {"key": r.key, "label": r.label, "status": r.status, "detail": r.detail} for r in results
        ]


    @guarded
    def save_identity(self, updates):
        result = engine.save_identity(self._config_dir, dict(updates))
        self._settings_saved("profile")
        return result

    @guarded
    def save_timetable(self, grid):
        result = engine.save_timetable(self._config_dir, list(grid))
        self._settings_saved("grid")
        return result

    @guarded
    def save_calendars(self, updates):
        result = engine.save_calendars(self._config_dir, dict(updates))
        self._settings_saved("profile")
        return result

    @guarded
    def save_tasks(self, updates):
        result = engine.save_tasks(self._config_dir, dict(updates))
        self._settings_saved("profile")
        return result

    @guarded
    def save_gemini(self, updates):
        result = engine.save_gemini(
            self._config_dir,
            dict(updates),
            push_key=self._deps.gemini_key_pusher,
        )
        # The section is built from an allow-list: the key saved with it never leaves this PC (D11).
        self._settings_saved("bridge")
        return result

    @guarded
    def get_messenger_settings(self):
        # "ai": cached model lists, last key checks and rough costs (no key, no network), so the
        # connection window needs no extra read when it opens (AI-PROVIDER-01).
        return {**self._messenger_settings_view(), "ai": engine.ai_view(self._config_dir)}

    def _messenger_settings_view(self) -> dict:
        checker = self._deps.autostart_checker or engine.autostart_enabled
        saved, autostart = self._local_read(
            "get_messenger_settings", "이 컴퓨터에 저장된 메신저 설정을 읽지 못했어요.",
            lambda: (engine.read_messenger_settings(self._config_dir), bool(checker())),
        )
        return {
            "gemini_api_key": saved.gemini_api_key,
            "gemini_model": saved.gemini_model,
            # AI-PROVIDER-01. Keys go only to the password fields that already show the Gemini key.
            "ai_provider": saved.ai_provider,
            "google_account_kind": saved.google_account_kind,  # AI-CHOICE-01: guidance only
            "gemini_effort": saved.gemini_effort,
            "openai_api_key": saved.openai_api_key,
            "openai_model": saved.openai_model,
            "openai_effort": saved.openai_effort,
            "anthropic_api_key": saved.anthropic_api_key,
            "anthropic_model": saved.anthropic_model,
            "anthropic_effort": saved.anthropic_effort,
            # AI-CLI-01: the teacher's own program has a model and an effort, never a key.
            "claude_cli_model": saved.claude_cli_model,
            "claude_cli_effort": saved.claude_cli_effort,
            "codex_cli_model": saved.codex_cli_model,
            "codex_cli_effort": saved.codex_cli_effort,
            "agy_cli_model": saved.agy_cli_model,
            "agy_cli_effort": saved.agy_cli_effort,
            # SUMMARY-OUTLINE-01: the outline summary's own model choice (empty = the default).
            "summary_provider": saved.summary_provider,
            "summary_model": saved.summary_model,
            "summary_effort": saved.summary_effort,
            # HOTKEY-OUT-01: what one hotkey press makes.
            **{key: getattr(saved, key) for key in engine.HOTKEY_OUTPUT_SETTING_FIELDS},
            "hotkey": saved.hotkey,
            "autostart": autostart,
            "brity_download_dir": saved.brity_download_dir,
            "error_reports_enabled": saved.error_reports_enabled,
        }

    @guarded
    def check_attachment_folder(self, path_text):
        return engine.attachment_folder_status(str(path_text or ""))

    @guarded
    def choose_attachment_folder(self, current_path):
        picker = self._deps.folder_picker or engine.choose_attachment_folder
        selected = picker(str(current_path or ""))
        return {"path": selected, "cancelled": not bool(selected)}

    @guarded
    def save_messenger(self, updates):
        result = self._save_messenger(updates)
        self._settings_saved("bridge")
        return result

    def _save_messenger(self, updates):
        return engine.save_messenger_settings(
            self._config_dir,
            dict(updates),
            register=self._deps.hotkey_register,
            unregister=self._deps.hotkey_unregister,
            modifier_probe=self._deps.hotkey_modifier_probe,
            restart=self._deps.helper_restart,
            autostart_checker=self._deps.autostart_checker,
            autostart_enable=self._deps.autostart_enable,
            autostart_disable=self._deps.autostart_disable,
            helper_exists=self._deps.helper_window_exists,
            stop=self._deps.helper_stop,
        )

    @guarded
    def restart_helper(self):
        return engine.restart_helper_verified(
            stop=self._deps.helper_stop,
            start=self._deps.helper_restart,
            exists=self._deps.helper_window_exists,
            app_version=version.APP_VERSION,
        )

    def _journal_error_code(self, error) -> str:
        for item in _journal_error_chain(error):
            if isinstance(item, recovery.RetryableOperationError):
                return item.code
        return type(error).__name__

    def _report_issue(self, issue: recovery.UserIssue, error) -> str | bool:
        """실패 보고를 저장하면 queued. 실제 전달 완료로 표시하지 않는다.

        동의 화면 없이 자동으로 보내되(2026-09-02 사용자 결정), 설정의 스위치가
        꺼져 있으면 적지도 보내지도 않는다. 보고는 최선 노력이라 어떤 예외도
        화면 안내를 막지 않는다.
        """

        try:
            if not load_settings(paths.settings_path(self._config_dir)).error_reports_enabled:
                return False
            saved = engine._read_setup_status(self._config_dir)
            profile = engine.read_profile_values(self._config_dir)
            windows = self._deps.windows_version or platform.version
            report = error_reports.build_report(
                issue,
                app_version=version.APP_VERSION,
                windows_version=str(windows() or ""),
                account=str(saved.get("account", "") or ""),
                teacher={
                    "name": profile.get("선생님이름", ""),
                    "school": profile.get("학교명", ""),
                    "grade": profile.get("담임학년", ""),
                    "class": profile.get("담임반", ""),
                },
                kind=problem_guidance.kind_for(issue.operation, issue.message),
                code=self._journal_error_code(error),
                error_chain=" > ".join(
                    type(item).__name__ for item in _journal_error_chain(error)
                ),
                detail=_with_network_note(_journal_error_detail(error)),
            )
            if not report["reportId"]:
                return False
            if not error_reports.enqueue(self._config_dir, report):
                return False
            self._start_error_report_flush()
            return "queued"
        except Exception:  # noqa: BLE001 - 보고는 최선 노력이다.
            return False

    def _start_error_report_flush(self) -> None:
        """대기 중인 보고를 배경에서 보낸다. 주소가 없거나 https가 아니면 조용히 넘긴다."""

        session = account_sessions.read_state(self._account_root)
        local_problem = self._local_settings_error and self._local_settings_error_token == (session.get("account"), session.get("generation"))
        if (self._session_identity_available is not True or local_problem
                or session.get("phase") != "active" or self._verified_google_account != session.get("account")):
            return
        try:
            environ = (
                dict(os.environ) if self._deps.environ is None else dict(self._deps.environ)
            )
            # 동봉 release.json의 실제 서버 주소는 설치본에서만 쓴다. 소스로 실행하는
            # 개발·자동 시험은 CENTRAL_CHAT_SENDER_URL 환경값이 있을 때만 보낸다.
            release = (
                bundle_paths.bundle_root() / "release.json"
                if bundle_paths.is_frozen()
                else None
            )
            base = error_reports.sender_base_url(environ, release)
            endpoint = error_reports.endpoint_url(base)
        except Exception:  # noqa: BLE001 - 주소가 없으면 보고를 미룬다.
            return
        poster = self._deps.error_report_poster or error_reports.default_poster
        session_token = account_sessions.token(self._config_dir)

        def work():
            if not self._error_report_flush_lock.acquire(blocking=False):
                return
            try:
                with account_sessions.work(self._config_dir, expected_token=session_token):
                    local_problem = self._local_settings_error and self._local_settings_error_token == session_token
                    if (self._session_identity_available is not True or local_problem
                            or self._verified_google_account != session_token[0]):
                        return
                    before = {str(row.get("reportId") or "") for row in error_reports.pending(self._config_dir)}
                    try:
                        error_reports.flush(self._config_dir, endpoint, poster)
                    finally:
                        # A report still pending after a real send attempt waits for the next start.
                        after = {str(row.get("reportId") or "") for row in error_reports.pending(self._config_dir)}
                        self._error_report_retry_ids = (self._error_report_retry_ids | (before & after)) - (before - after)
            except Exception:  # noqa: BLE001 - 다음 기회에 다시 보낸다.
                pass
            finally:
                self._error_report_flush_lock.release()

        runner = self._deps.error_report_flush_runner
        if runner is not None:
            runner(work)
            return
        threading.Thread(target=work, name="tm-error-reports", daemon=True).start()

    def _local_read(self, operation: str, title: str, reader):
        """Run the shared three-cycle local recovery before returning a UI issue."""
        def once():
            try:
                return reader()
            except recovery.RetryableOperationError:
                raise
            except (OSError, ValueError) as error:
                raise recovery.RetryableOperationError(
                    "LOCAL_READ", "이 컴퓨터의 저장 내용을 다시 읽고 있어요."
                ) from error

        kwargs = {}
        if self._deps.recovery_sleeper is not None:
            kwargs["sleeper"] = self._deps.recovery_sleeper
        return recovery.run_operation(
            operation, title, once, delays=recovery.LOCAL_DELAYS,
            change_status="확인한 화면 내용은 그대로입니다.",
            app_version=version.APP_VERSION, **kwargs,
        )

    def _network_recovery_options(self) -> dict:
        if self._deps.recovery_sleeper is None:
            return {}
        return {"sleeper": self._deps.recovery_sleeper}

    def _component_operation(
        self,
        operation: str,
        title: str,
        stage: str,
        action,
        *,
        verify=None,
        return_stop_result: bool = False,
        change_status: str,
    ):
        """Run one component step through the shared three recovery cycles.

        The lower-level component code remains responsible for downloading,
        validating, installing, and reading the exact active state.  This
        adapter only turns its stable result code into complete/retry/stop and
        lets ``recovery.run_operation`` own the three-cycle timing.
        """
        cycle = 0
        verified_this_cycle = False

        def stop_now(code, detail):
            del code  # The support report deliberately contains no component detail.
            raise recovery.FinalOperationFailure(
                recovery.final_issue(
                    operation=operation,
                    title=title,
                    attempts=max(1, min(3, cycle)),
                    reason=str(detail or "현재 상태를 안전하게 확인하지 못했습니다."),
                    change_status=change_status,
                    app_version=version.APP_VERSION,
                )
            )

        def action_once():
            nonlocal cycle, verified_this_cycle
            if not verified_this_cycle:
                cycle += 1
            verified_this_cycle = False
            value = action()
            code = str(value.get("code") or "") if isinstance(value, dict) else ""
            current_stage = stage(value) if callable(stage) else stage
            disposition = engine.component_recovery_disposition(current_stage, code)
            if disposition == "complete":
                return value
            detail = (
                # GWS 컴포넌트 결과는 "detail" 키, 앱 업데이트 확인·시작 결과는
                # "reason" 키에 실제 원인을 담는다. 어느 쪽이든 화면까지 전달한다.
                str(value.get("detail") or value.get("reason") or "")
                if isinstance(value, dict)
                else ""
            )
            # Which update transport failed goes to the journal and report only (UPD-01).
            transport = str(value.get("transport") or "") if isinstance(value, dict) else ""
            if disposition == "retry":
                retry = recovery.RetryableOperationError(
                    code,
                    detail or "현재 상태를 다시 확인하고 있어요.",
                )
                if transport:
                    retry.diagnostic_detail = f"transport={transport}"
                raise retry
            if return_stop_result:
                return value
            try:
                stop_now(code, detail)
            except recovery.FinalOperationFailure as final:
                if transport:
                    final.diagnostic_detail = f"transport={transport}"
                raise

        def verify_once():
            nonlocal cycle, verified_this_cycle
            cycle += 1
            verified_this_cycle = True
            try:
                return verify()
            except engine.ComponentRecoveryStop as error:
                stop_now(error.code, error.detail)

        return recovery.run_operation(
            operation,
            title,
            action_once,
            verify=verify_once if verify is not None else None,
            delays=recovery.NETWORK_DELAYS,
            change_status=change_status,
            app_version=version.APP_VERSION,
            **self._network_recovery_options(),
        )


    @guarded
    def hotkey_recording_start(self):
        pause = self._deps.helper_hotkey_pause or engine.pause_helper_hotkey
        return bool(pause())

    @guarded
    def hotkey_recording_end(self):
        resume = self._deps.helper_hotkey_resume or engine.resume_helper_hotkey
        return bool(resume())

    @guarded
    def log_attendance_ui_event(self, payload=None):
        """Best-effort local diagnostics shared by all mounts, without account identifiers."""
        return _record_attendance_ui_event(self._account_root, payload)


    # FAMILY-NOTICE-01 (owner 2026-12-15): the 알림장 the teacher is making is kept on this PC, in the account's folder,
    # until it is sent: which items are ticked, the lines taken out, the edited words and marks, and the request id of a
    # send that has started (written before the request leaves, C7). Nothing of it is on the server.
    _FAMILY_DRAFT_FILE = "family-notice-draft.json"
    _FAMILY_DRAFT_MAX = 2 * 1024 * 1024
    _FAMILY_LOCK = threading.Lock()

    @guarded
    def family_draft_read(self):
        """{"state": "none"} | {"state": "saved", "draft": {...}} | {"state": "unreadable"} (the file is left alone)."""
        path = Path(self._config_dir) / self._FAMILY_DRAFT_FILE
        if not path.exists():
            return {"state": "none"}
        try:
            draft = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(draft, dict) or not isinstance(draft.get("rev"), int):
                raise ValueError("another shape")
        except (OSError, ValueError):
            return {"state": "unreadable"}
        return {"state": "saved", "draft": draft}

    @guarded
    def family_draft_write(self, draft, rev=0):
        """Saves the draft when `rev` is the saved one's (two windows never overwrite each other):
        {"saved": True, "rev": n} | {"saved": False, "why": "stale" | "unreadable" | "invalid" | "failed"}."""
        from brity_bridge import atomic_io
        if not isinstance(draft, dict) or not isinstance(rev, int):
            return {"saved": False, "why": "invalid"}
        path = Path(self._config_dir) / self._FAMILY_DRAFT_FILE
        with self._FAMILY_LOCK:
            saved_rev = 0
            if path.exists():
                try:
                    saved = json.loads(path.read_text(encoding="utf-8"))
                    saved_rev = saved["rev"] if isinstance(saved, dict) and isinstance(saved.get("rev"), int) else None
                except (OSError, ValueError):
                    saved_rev = None
                if saved_rev is None:
                    return {"saved": False, "why": "unreadable"}   # never written over (C7)
            if saved_rev != rev:
                return {"saved": False, "why": "stale"}
            body = json.dumps({**draft, "rev": rev + 1}, ensure_ascii=False)
            if len(body.encode("utf-8")) > self._FAMILY_DRAFT_MAX:
                return {"saved": False, "why": "invalid"}
            try:
                atomic_io.atomic_write_text(path, body + "\n")
            except OSError:
                return {"saved": False, "why": "failed"}
        return {"saved": True, "rev": rev + 1}

    @guarded
    def daily_notices(self, today=""):
        """CHAT-IMAGE-01: the notices of today out of the saved 종합 정리 of the notes read today, with what
        this PC knows was sent of each (capture_view.daily_notices). Local files only; no request is made."""
        with self._notice_lock:
            running = tuple(self._notice_sends)
        try:
            return capture_view.daily_notices(self._config_dir, today if isinstance(today, str) else "", running)
        except Exception:  # noqa: BLE001 - what cannot be read is not offered; the window says it could not read
            return {"notes": [], "making": 0, "missing": 0, "switches": {"students": True, "parents": True},
                    "homeroom": True, "auto_outline": True, "failed": True}

    @guarded
    def notice_notes(self, keys=None):
        """LOG-VIEW-01: the notes this PC still has for the note keys of a past send (capture_view.notices_by_key).
        Local files only; no request is made."""
        try:
            return capture_view.notices_by_key(self._config_dir, keys)
        except Exception:  # noqa: BLE001 - what cannot be read is not drawn again; the view says pictures are not kept
            return {"notes": []}

    @guarded
    def notice_begin(self, keys=None, reader="", today="", more=False, students=None, sig=""):
        """CHAT-IMAGE-01: before a notice send, this PC's record of it ("pending") and the send's request id.
        reader "personal" (NOTICE-TAB-01): one note to the given students, sig naming which of its lines."""
        return capture_view.notice_begin(self._config_dir, keys, reader, today, more, students, sig)

    @guarded
    def notice_finish(self, keys=None, reader="", request_id="", outcome="", counts=None, students=None):
        """CHAT-IMAGE-01: after the answer of a notice send, what is known of it (students: per student, 개인톡).
        outcome "server" (notices from any PC, D6): the server's record says the note went under request_id; this
        PC's open entries take that over and nothing of this PC's own record is loosened."""
        return capture_view.notice_finish(self._config_dir, keys, reader, request_id, outcome, counts, students)

    @guarded
    def notice_skip(self, key="", reader="", students=None):
        """NOTICE-TAB-01 [삭제]: one note's notice is taken off today's list for one reader. This PC's record is
        written here; the answer's "send" is what the window then tells the server (the skip follows the account, D6)."""
        return capture_view.notice_skip(self._config_dir, key, reader, students)

    @guarded
    def notice_images_save(self, request_id="", images=None, names=None, year=0):
        """SENT-LOG-GROUP-01: at send time, the PNGs of one notice request are kept on this PC (once a request id).
        Local files only: nothing is uploaded and nothing is logged. A failure never stops the send."""
        try:
            return capture_view.notice_images_save(self._config_dir, request_id, images, names, year)
        except Exception:  # noqa: BLE001 - no picture is kept; the send goes on
            return {"saved": 0}

    @guarded
    def notice_images_list(self, request_ids=None):
        """SENT-LOG-GROUP-01: which sends of the log have pictures on this PC, with the notes' kind and title."""
        try:
            return capture_view.notice_images_list(self._config_dir, request_ids)
        except Exception:  # noqa: BLE001 - the rows are then named by what the log itself says
            return {"sends": {}}

    @guarded
    def notice_images_read(self, request_id=""):
        """SENT-LOG-GROUP-01: the saved pictures of one send, for the view of what was sent. Without pictures the
        answer says whether this PC's records show the send was made elsewhere ("origin")."""
        try:
            return capture_view.notice_images_read(self._config_dir, request_id)
        except Exception:  # noqa: BLE001 - the view says no picture is saved on this PC
            return {"images": []}

    @guarded
    def notice_images_prune(self, keep=None, year=0, older_than=0):
        """SENT-LOG-GROUP-01: removes the pictures of sends that fell out of the 300-row send log."""
        try:
            return capture_view.notice_images_prune(self._config_dir, keep, year, older_than)
        except Exception:  # noqa: BLE001 - what could not be removed is tried again at the next read
            return {"removed": 0}

    @guarded
    def save_card_images(self, images=None, name=""):
        """CHAT-IMAGE-01: the teacher saves the notice pictures (PNG, base64) where she chooses, to
        pass them on to parents herself. {"saved": n}; 0 when she closed the dialog. Written only
        to the chosen place, only on this press; nothing is logged."""
        import base64
        import webview
        pictures = []
        if not isinstance(images, list) or not 1 <= len(images) <= _CARD_MAX_CLIPS:
            raise ScreenSafeError("이미지를 저장하지 못했어요.")
        for value in images:
            try:
                data = base64.b64decode(value, validate=True) if isinstance(value, str) else b""
            except ValueError:
                data = b""
            if not data.startswith(b"\x89PNG\r\n\x1a\n") or len(data) > 5 * 1024 * 1024:
                raise ScreenSafeError("이미지를 저장하지 못했어요.")
            pictures.append(data)
        asking = tool_windows.calling_window(webview)
        if asking is None:
            raise ScreenSafeError("저장할 창을 확인하지 못했어요.")
        stem = "".join(ch for ch in str(name or "")[:40] if ch.isalnum() or ch in " -_()").strip() or "학부모 안내"
        selected = asking.create_file_dialog(webview.FileDialog.SAVE, save_filename=stem + ".png", file_types=("PNG (*.png)",))
        if not selected:
            return {"saved": 0}
        path = Path(selected if isinstance(selected, str) else selected[0])
        if path.suffix.lower() != ".png":
            path = path.with_name(path.name + ".png")
        try:
            for number, data in enumerate(pictures, 1):
                (path if number == 1 else path.with_name(f"{path.stem}-{number}.png")).write_bytes(data)
        except OSError as error:
            raise ScreenSafeError("이미지를 저장하지 못했어요. 다른 곳을 골라 주세요.") from error
        return {"saved": len(pictures)}

    @guarded
    def neis_save(self, kind="", name="", doc=None):
        """NEIS-SAVE-01: the 나이스 모양 month saved where the teacher chooses, as xlsx or PDF.

        xlsx: engine.write_neis_xlsx from what the page drew (no Excel needed). PDF: Chromium prints the
        page's print-only copy of the month (attendance.js puts it in the page before this call) with
        DevTools Page.printToPDF, the same pages as [인쇄]. {"saved": False} when the dialog was closed.
        Only the chosen file is written (a temporary file beside it is replaced or removed); nothing is logged.
        """
        import base64
        import webview
        if kind not in ("xlsx", "pdf"):
            raise ScreenSafeError("저장할 파일 종류를 확인하지 못했어요.")
        asking = tool_windows.calling_window(webview)   # WIN-TOOL-01: the window that asked, not the first one
        if asking is None:
            raise ScreenSafeError("저장할 창을 확인하지 못했어요.")
        stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", str(name or ""))[:120].strip().rstrip(".") or "출결 (나이스 모양)"
        label = "Excel (*.xlsx)" if kind == "xlsx" else "PDF (*.pdf)"
        selected = asking.create_file_dialog(webview.FileDialog.SAVE, save_filename=f"{stem}.{kind}", file_types=(label,))
        if not selected:
            return {"saved": False}
        path = Path(selected if isinstance(selected, str) else selected[0])
        if path.suffix.lower() != "." + kind:
            path = path.with_name(path.name + "." + kind)
        try:
            if kind == "xlsx":
                engine.write_neis_xlsx(path, doc)
            else:
                try:
                    reply = _card_devtools(asking, "Page.printToPDF", {
                        "printBackground": True, "preferCSSPageSize": True, "displayHeaderFooter": False,
                        "paperWidth": 8.27, "paperHeight": 11.69, "marginTop": 0.39, "marginBottom": 0.39,
                        "marginLeft": 0.39, "marginRight": 0.39}, timeout=60.0)
                    data = base64.b64decode((reply or {}).get("data") or "", validate=True)
                except Exception as error:  # noqa: BLE001 - no control, a closed window, an unreadable reply
                    raise ScreenSafeError("PDF를 만들지 못했어요. 창을 닫지 말고 다시 저장해 주세요.") from error
                if not data.startswith(b"%PDF"):
                    raise ScreenSafeError("PDF를 만들지 못했어요. 창을 닫지 말고 다시 저장해 주세요.")
                with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".pdf", delete=False) as temporary:
                    temp_path = Path(temporary.name)
                try:
                    temp_path.write_bytes(data)
                    os.replace(temp_path, path)
                finally:
                    temp_path.unlink(missing_ok=True)
        except PermissionError as error:
            raise ScreenSafeError("그 자리에 저장하지 못했어요. 같은 이름의 파일이 다른 프로그램에서 열려 있으면 닫고, "
                                  "아니면 다른 곳을 골라 주세요.") from error
        except OSError as error:
            raise ScreenSafeError("파일을 저장하지 못했어요. 다른 곳을 골라 주세요.") from error
        except ValueError as error:
            raise ScreenSafeError(str(error) or "파일을 저장하지 못했어요.") from error
        self._neis_saved = path
        return {"saved": True, "name": path.name}

    @guarded
    def link_qr_save(self, name="", files=None):
        """LINK-QR-ZIP-01 (owner 2026-12-18): QR 코드 내려받기 of the app link screen.

        The page drew one PNG for each chosen link ({"name": "2학년 3반 1번 김민준 학부모.png", "png": base64});
        this packs them unchanged into one ZIP (stored, UTF-8 names) where the teacher chooses.
        {"saved": n}; 0 when she closed the dialog. Only the chosen file is written (a temporary file beside
        it is replaced or removed); nothing is logged.
        """
        import base64
        import webview
        import zipfile
        failed = "QR 코드를 내려받지 못했어요."
        if not isinstance(files, list) or not 1 <= len(files) <= _LINK_QR_MAX:
            raise ScreenSafeError(failed)
        pictures, used = [], set()
        for value in files:
            entry = value if isinstance(value, dict) else {}
            label = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", str(entry.get("name") or ""))[:120].strip()
            try:
                data = base64.b64decode(entry.get("png"), validate=True) if isinstance(entry.get("png"), str) else b""
            except ValueError:
                data = b""
            if (not data.startswith(b"\x89PNG\r\n\x1a\n") or len(data) > 2 * 1024 * 1024
                    or not label.lower().endswith(".png") or len(label) < 5 or label.casefold() in used):
                raise ScreenSafeError(failed)
            used.add(label.casefold())
            pictures.append((label, data))
        asking = tool_windows.calling_window(webview)   # WIN-TOOL-01: the window that asked, not the first one
        if asking is None:
            raise ScreenSafeError("저장할 창을 확인하지 못했어요.")
        stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", str(name or ""))[:120].strip().rstrip(".") or "출결 신고 앱 QR 코드"
        selected = asking.create_file_dialog(webview.FileDialog.SAVE, save_filename=stem + ".zip", file_types=("ZIP (*.zip)",))
        if not selected:
            return {"saved": 0}
        path = Path(selected if isinstance(selected, str) else selected[0])
        if path.suffix.lower() != ".zip":
            path = path.with_name(path.name + ".zip")
        try:
            with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".zip", delete=False) as temporary:
                temp_path = Path(temporary.name)
            try:
                # zipfile marks a name that is not ASCII as UTF-8 (general purpose bit 11), so Explorer shows the Korean names.
                with zipfile.ZipFile(temp_path, "w", zipfile.ZIP_STORED) as packed:
                    for label, data in pictures:
                        packed.writestr(label, data)
                os.replace(temp_path, path)
            finally:
                temp_path.unlink(missing_ok=True)
        except PermissionError as error:
            raise ScreenSafeError("그 자리에 저장하지 못했어요. 같은 이름의 파일이 다른 프로그램에서 열려 있으면 닫고, "
                                  "아니면 다른 곳을 골라 주세요.") from error
        except OSError as error:
            raise ScreenSafeError("파일을 저장하지 못했어요. 다른 곳을 골라 주세요.") from error
        return {"saved": len(pictures), "name": path.name}

    @guarded
    def voice_typing_press(self):
        """VOICE-WINH-01 (owner 2026-12-04): the microphone button of the attendance AI box.

        The page puts the caret in its box first; this sends Win+H so Windows voice typing turns on.
        Windows listens and recognises (the sound goes to Microsoft through Windows itself); the program
        hears nothing and cannot know whether a word was recognised. Returns what was done:
        {"sent": True, "panel": "opened" | "was_open" | "unknown"} or {"sent": False, "why": sentence}.
        """
        from brity_bridge import voice_typing_win

        presser = self._deps.voice_typing_presser or voice_typing_win.press_voice_typing
        return presser()

    _REPORT_DOC_URL = re.compile(r"https://docs\.google\.com/document/d/[A-Za-z0-9_-]{1,200}/edit(\?rm=minimal)?")

    @guarded
    def report_doc_show(self, url=""):
        """REPORT-DOC-WINDOW-01: show the 출결 신고서 in its own window (one window; another 신고서 loads into it).
        Only a Google Docs document address is opened."""
        import webview

        if not self._REPORT_DOC_URL.fullmatch(str(url or "")):
            raise ScreenSafeError("신고서 주소를 확인하지 못했어요.")
        return tool_windows.show_report_doc(webview, str(url))

    @guarded
    def report_doc_print(self):
        """REPORT-DOC-WINDOW-01 [인쇄]: the 신고서 window to the front, then Ctrl+P once (Google Docs prints itself)."""
        import webview
        from brity_bridge import voice_typing_win

        if not tool_windows.front_report_doc(webview):
            return {"sent": False, "why": "신고서 창이 열려 있지 않아요. [문서 창 열기]를 먼저 눌러 주세요."}
        time.sleep(0.4)
        return voice_typing_win.press_print()

    @guarded
    def report_print_press(self):
        """LEFT-MENU-02 [인쇄] of 출결 신고서 만들기: Ctrl+P into the Google Docs frame the page focused."""
        from brity_bridge import voice_typing_win

        return voice_typing_win.press_print()

    @guarded
    def neis_auto(self, action="state", args=None):
        """NEIS-AUTO-01: state | open | read | enter | cancel | entered | keep | checks | check. A stop comes back as {"error": {code, detail}} with the state;
        the screen has the sentence for each code. 출결마감 is not an action of its own: enter closes a day only when that
        day carries close=True (the teacher chose 「마감까지 하기」) and is before today (neis_auto.enter).
        SHEET-NEIS-COL-01: enter writes each saved day into the folder of the account that pressed it (fixed at the
        press; a sign-out closes the NEIS window and its job), and entered answers {"entered": rows} from the folder of
        the account asking, or {"entered": None} when the file could not be read (unknown, never empty)."""
        if not neis_auto.available(self._account_root):
            return {"available": False}
        args, error = args if isinstance(args, dict) else {}, None
        folder = self._config_dir
        if action == "entered":
            try:
                return {"available": True, "entered": neis_auto.entered(folder)}
            except (OSError, ValueError):
                return {"available": True, "entered": None}
        # NEIS-LOG-01: the kept comparisons of the account asking. keep writes one, checks lists them (newest first),
        # check gives one whole. A failure answers {"failed": True}: the screen says the comparison was not kept.
        if action in ("keep", "checks", "check"):
            try:
                if action == "keep":
                    return {"available": True, **neis_auto.keep_check(folder, args.get("log"))}
                if action == "checks":
                    return {"available": True, "checks": neis_auto.checks(folder)}
                return {"available": True, "log": neis_auto.check(folder, args.get("id"))}
            except (OSError, ValueError):
                return {"available": True, "failed": True}
        try:
            if action == "open":
                _NEIS.open(self._account_root, str(args.get("browser") or ""))
            elif action == "read":
                _NEIS.read(list(args.get("days") or []), str(args.get("grade") or ""), str(args.get("cls") or ""))
            elif action == "enter":
                _NEIS.enter(list(args.get("days") or []), str(args.get("grade") or ""), str(args.get("cls") or ""),
                            saved=lambda date, items: neis_auto.record(folder, date, items))
            elif action == "cancel":
                _NEIS.cancel()
        except neis_auto.NeisError as caught:
            error = {"code": caught.code, "detail": caught.detail[:200]}
        return {"available": True, "error": error, **_NEIS.state()}

    @guarded
    def neis_open_folder(self):
        """NEIS-SAVE-01 [폴더 열기]: Explorer on the folder of the file this window just saved, with it selected."""
        path = getattr(self, "_neis_saved", None)
        if path is None or not Path(path).exists():
            raise ScreenSafeError("저장한 파일을 찾지 못했어요.")
        explorer = Path(os.environ.get("WINDIR", r"C:\Windows")) / "explorer.exe"
        subprocess.Popen([str(explorer), "/select,", str(path)])
        return {"opened": True}

    @guarded
    def capture_card_images(self, clips=None, scale=2):
        """CHAT-IMAGE-01: PNG pictures (base64) of the class-notice card pages the window drew.

        {"images": [...]} or {"images": [], "failed": code}: on a failure the page draws the card
        itself. The pictures stay in memory; nothing is written to disk or to a log.
        """
        try:
            import webview
            asking = tool_windows.calling_window(webview)   # WIN-TOOL-01: the card is in the window that asked
            if asking is None:
                raise CardCaptureError("no-window")
            return {"images": capture_card_pictures(asking, clips, scale)}
        except CardCaptureError as error:
            return {"images": [], "failed": str(error)}
        except Exception as error:  # noqa: BLE001 - the fallback in the page takes over
            return {"images": [], "failed": "capture-" + type(error).__name__}

    @guarded
    def open_picture_guide(self, kind):
        """Open one bundled, account-independent guide in the default browser."""
        import webbrowser

        filename = {
            "login": "google-login.html",
        }.get(kind) if isinstance(kind, str) else None
        if filename is None:
            raise ScreenSafeError("열 수 있는 방법 안내를 확인해 주세요.")
        guide_root = Path(__file__).resolve().parent / "web" / "guides"
        guide = (guide_root / filename).resolve()
        if guide.parent != guide_root or not guide.is_file():
            raise ScreenSafeError("방법 안내 파일을 찾지 못했어요. 프로그램 설치 상태를 확인해 주세요.")
        opener = self._deps.url_opener or webbrowser.open
        try:
            if opener(guide.as_uri()) is False:
                raise RuntimeError()
        except Exception:
            raise ScreenSafeError("기본 브라우저에서 방법 안내를 열지 못했어요. Windows의 기본 브라우저 설정을 확인해 주세요.") from None
        return {"opened": True, "method": "default"}

    @guarded
    def open_sms(self, number, text):
        """문자로 보내기 (owner 2026-11-16): the teacher's phone app through sms:. The number is never logged."""
        try:
            return external_url.open_sms(number, text)
        except (ValueError, RuntimeError) as error:
            raise ScreenSafeError(str(error)) from None

    @guarded
    def open_ai_limit(self):
        """P6f (owner 2026-12-01): the AI Studio limit page in the Google account signed in to Teacher Manager,
        through the same account chooser as the Google files (LOGIN-23). Not signed in: the page as it was."""
        url = "https://aistudio.google.com/rate-limit"
        state = account_sessions.read_state(self._account_root)
        account = str(state.get("account") or "") if state.get("phase") == "active" else ""
        if account:
            try:
                url = external_url.with_google_account(url, account)
            except ValueError:
                pass
        return self._open_external_url(url)

    @guarded
    def open_url(self, url):
        try:
            return self._open_external_url(self._with_signed_in_account(url))
        except ValueError as error:
            # "https 주소만 열 수 있어요" 같은 검증 문장은 화면용으로 준비된 것이다.
            raise ScreenSafeError(str(error)) from error


