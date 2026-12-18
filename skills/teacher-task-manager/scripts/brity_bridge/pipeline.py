from __future__ import annotations

import contextvars
import hashlib
import functools
import inspect
import json
import re
from contextlib import contextmanager
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from pathlib import Path

from brity_bridge import atomic_io, account_sessions, capture_store, drive_attachments, message_archive, paths, screen_read, status_log
from brity_bridge import ai_provider, note_ai_server, note_merge
from brity_bridge.settings import (
    CLI_PROVIDERS, hotkey_outputs, hotkey_outputs_off, normalize_ai_provider, record_effort_dropped,
)
from brity_bridge.gemini_analyze import (
    AnalysisError,
    run_gemini_analysis_with_recovery,
)
from brity_bridge.rules_loader import load_analysis_rules
from brity_bridge.outbox import (
    RESULT_RECORD_FAILURE_DETAIL,
    ExecutionReport,
    execute as execute_outbox,
    helper_for_folder as outbox_helper_for_folder,
    read_entry as outbox_read_entry,
)
from brity_bridge.history import HistoryStore, HistoryUnavailableError
from brity_bridge.local_attachment_links import (
    add_local_attachment_links,
    relink_attachment_block,
)
from brity_bridge.message_parse import (
    MessageRecord,
    compute_source_hash,
    message_identity,
    parse_clipboard_message,
)
from brity_bridge.message_operation import (
    MessageOperationBusy,
    message_operation_lock,
)
from brity_bridge.proposal_check import (
    BODY_MAX,
    CheckError,
    CheckedAction,
    add_work_task_copies,
    build_action_key,
    check_proposal,
    drop_unstated_period_suffix,
    drop_unused_events,
    split_same_key_events,
    filter_proposal,
    has_switched_off_items,
)

GEMINI_FAILURE_MESSAGES = {
    # OWN-AI-ONLY-01 (owner 2026-12-16): no key on this PC means no AI is connected; the card 무료 AI of AI 연결
    # takes a key (the automatic way or the box).
    "key-missing": "AI가 연결되지 않아 분석하지 못했어요. 등록하지 않았습니다. [기본 설정 → AI 연결]에서 연결해 주세요.",
    "key-invalid": "이 컴퓨터의 Gemini API 키를 Google이 받지 않았어요. 등록하지 않았습니다. [기본 설정 → AI 연결]에서 API 키를 다시 넣어 주세요.",
    "rate-limited": "Gemini 사용 한도에 도달했어요. 한도가 언제 다시 열리는지는 확인하지 못했습니다. AI Studio에서 사용량을 확인해 주세요.",
    "network": "인터넷 연결(학교 방화벽)을 확인해 주세요.",
    # AI-RETRY-01 (2026-11-26): a 60-second wait that ran out and a Google 500/502/504 were told as "network".
    "timeout": "AI 서버가 제시간에 답하지 않았어요. 키나 인터넷 문제가 아니에요. 등록하지 않았습니다. "
               "잠시 뒤 같은 메시지에서 단축키를 다시 눌러 주세요.",
    "server-error": "AI 서버에 오류가 났어요. 키나 인터넷 문제가 아니에요. 등록하지 않았습니다. "
                    "잠시 뒤 같은 메시지에서 단축키를 다시 눌러 주세요.",
    "shape": "분석 결과가 올바르지 않아 등록하지 않았습니다. 다시 시도해 주세요.",
    "upload-uncertain": (
        "큰 첨부파일의 업로드 결과를 안전하게 확인하지 못했습니다. "
        "같은 파일을 다시 올리지 않았습니다."
    ),
    # NOTE-AI-KEYS-01: sent through the server's 등록 key (note_ai_server). Not the free-key words.
    "server-daily-limit": "오늘 쓸 수 있는 쪽지 분석 횟수를 모두 써서 등록하지 않았습니다. "
                          "내일 같은 메시지에서 단축키를 다시 눌러 주세요.",
    "key-daily-limit": "관리자가 저장한 AI 키의 오늘 한도를 모두 써서 등록하지 않았습니다. "
                       "한도는 한국 시간으로 매일 오후 4~5시쯤 다시 채워집니다. 그 뒤 같은 메시지에서 단축키를 다시 눌러 주세요.",
    "key-refused": "Google이 관리자가 저장한 AI 키를 받지 않아 등록하지 않았습니다. 관리자에게 알려 주세요.",
    "signed-out": "Teacher Manager에 다시 로그인해 주세요. 등록하지 않았습니다.",
    "server-refused": "Teacher Manager 서버가 분석 요청을 받지 않아 등록하지 않았습니다.",
    # OWN-KEY-CAP-01: the day's cap on requests sent with the teacher's own key (own_key_cap). Nothing else is sent.
    "own-key-daily-limit": "오늘 이 컴퓨터에 저장된 API 키로 보낼 수 있는 횟수(300번)를 모두 써서 등록하지 않았습니다. "
                           "내일 같은 메시지에서 단축키를 다시 눌러 주세요.",
    "own-key-count-unread": "오늘 이 컴퓨터에 저장된 API 키로 보낸 횟수를 읽지 못해 보내지 않았습니다. 등록하지 않았습니다. "
                            "내일 같은 메시지에서 단축키를 다시 눌러 주세요.",
}
# NOTE-AI-KEYS-01: "timeout" and "network" on the server's path name the server, not the AI or the school's internet
# (the detail is the transport's error type, note_ai_server).
SERVER_PATH_MESSAGES = {
    "NoteAiNoAnswer": "Teacher Manager 서버의 답을 받지 못해 등록하지 않았습니다. "
                      "잠시 뒤 같은 메시지에서 단축키를 다시 눌러 주세요.",
    "NoteAiUnreached": "Teacher Manager 서버에 연결하지 못해 등록하지 않았습니다. "
                       "잠시 뒤 같은 메시지에서 단축키를 다시 눌러 주세요.",
}



def analysis_failure_message(reason: str, provider: str, model: str = "", detail: str = "") -> str:
    """Gemini keeps its earlier sentences; other companies and newer reasons name the company."""
    if provider in CLI_PROVIDERS:  # the teacher's own program (AI-CLI-01)
        from brity_bridge import ai_cli

        return ai_cli.failure_message(reason, provider, detail) or GEMINI_FAILURE_MESSAGES["shape"]
    if reason == "daily-limit":
        return ai_provider.daily_limit_message(model, detail)
    if reason == "overloaded":
        return ai_provider.failure_message(reason, provider)
    if provider == "gemini" and detail in SERVER_PATH_MESSAGES:
        return SERVER_PATH_MESSAGES[detail]
    if provider == "gemini" and reason in GEMINI_FAILURE_MESSAGES:
        return GEMINI_FAILURE_MESSAGES[reason]
    return ai_provider.failure_message(reason, provider) or GEMINI_FAILURE_MESSAGES["shape"]


# 기록 목록에 보여줄 대상 이름 — profile에 표시 이름이 없을 때의 대체 표기.
TARGET_FALLBACK_LABELS = {
    "work_calendar": "업무 캘린더",
    "school_calendar": "학사일정 캘린더",
    "work_tasks": "행정 업무 할 일 체크리스트",
    "homeroom_tasks": "조종례 담임 안내 할 일 체크리스트",
}
TARGET_OFF_KINDS = ("work_calendar", "school_calendar", "work_tasks", "homeroom_tasks")
KOREA_TIME = timezone(timedelta(hours=9), name="KST")
_CALENDAR_TIME_LINE_RE = re.compile(
    r"^[ \t]*(?:🕒[ \t]*등록한 시각|📁[ \t]*처리 시각)[ \t]*:[^\r\n]*$"
)
RETRY_MESSAGE = capture_store.CHECK_RETRY
CURRENT_UNREAD_PREVIEW = "메시지 내용을 읽지 못해 어떤 메시지인지 확인할 수 없음"
# ATT-OFFICE-01: an old Office file (.doc/.xls/.ppt) this PC could not open is left out of the analysis
# only. The result says so, because dates inside that file are not in what was registered.
ATTACHMENT_UNREAD_NOTE = "이 컴퓨터에서 내용을 읽지 못한 첨부파일은 빼고 처리했어요: {names}"
ATTACHMENT_UNREAD_FOLLOWUP = "이 파일 안의 날짜나 할 일은 반영하지 않았으니 직접 확인해 주세요."
ATTACHMENT_UNREAD_REASON_CODE = "office-required"


def _attachment_unread_note(names) -> str:
    names = [str(name) for name in (names or ()) if str(name)]
    if not names:
        return ""
    return ATTACHMENT_UNREAD_NOTE.format(names=", ".join(names)) + "\n" + ATTACHMENT_UNREAD_FOLLOWUP
# Checked notices are queued on the server (P6). The sheet tabs the old sentence named are gone (C11).
# PARENT-NOTICE-04 (owner 2026-12-16): the 안내 of a note goes out from the 학부모 알림장 window.
NOTICE_QUEUED_NOTE = (
    "학생·학부모 안내는 학부모 알림장 창의 [알림장 만들어 보내기]에 넣었어요. "
    "보내는 것은 거기에서 해요."
)
# The sentence before CHAT-TO-FAMILY-01; saved results that hold it are shown with the one above.
OLD_HELPER_NOTICE_QUEUED_NOTE = (
    "학생 안내는 경기도교육청 Brity messenger 도우미 창의 [학생·학부모 알림장 발송]에 넣었어요. "
    "학생에게 보내는 것은 거기에서 해요."
)
# NOTES-WIN-01: the sentence before the 도우미 window; saved results that hold it are shown with the one above.
OLD_NOTICE_QUEUED_NOTE = (
    "학생 안내는 Google Chat 보내기 창의 [Brity messenger 내용 학생·학부모에게 발송하기] 탭에 넣었어요. "
    "학생에게 보내는 것은 그 탭에서 해요."
)
# HOME-CARDS-01 (owner 2026-12-08): Home has no notes list any more; the notes list is in the 도우미 window.
# Saved results that hold the old sentence are shown with the new one (capture_view._LEGACY_SENTENCES).
RESULT_UNKNOWN_TEXT = (
    "이 메시지의 이전 등록 결과를 확인하지 못해 다시 처리하지 않았어요. "
    "경기도교육청 Brity messenger 도우미 창의 쪽지 목록에서 확인해 주세요."
)
OLD_RESULT_UNKNOWN_TEXT = (
    "이 메시지의 이전 등록 결과를 확인하지 못해 다시 처리하지 않았어요. "
    "Teacher Manager 홈의 [경기도교육청 Brity messenger 쪽지]에서 확인해 주세요."
)
# HOTKEY-OUT-01: every kind the hotkey can register is turned off. Not a failure: the note is
# kept, no analysis request is sent and nothing is written that would stop a later registration.
OUTPUTS_ALL_OFF_MESSAGE = (
    "등록은 모두 꺼 두었어요. 쪽지는 [경기도교육청 Brity messenger 쪽지]에 보관했어요. "
    "[기본 설정 → 메신저 내 단축키 입력 후 생성]에서 켤 수 있어요."
)
OUTPUTS_ALL_OFF_SUMMARY = "등록은 모두 꺼 둠 (보관만 함)"
# AI-OFF-01 (owner 2026-12-09 「아무 ai구독도없고 api키를 입력하지않으면 … ai기능만 깔끔하게 안되게하고, 나머지는
# 되어야할텐데」): no AI to send to (an API company with no key; the teacher's own program is not this). Not a
# failure: the note is kept with its 원문 and files (Drive as usual), no request is sent and nothing is written that
# would stop the note being registered once an AI is connected.
AI_OFF_MESSAGE = (
    "쪽지를 저장했어요. AI가 연결되지 않아 일정·할 일 등록과 요약정리는 하지 않았어요. "
    "[기본 설정 → AI 연결]에서 연결하면 같은 쪽지에서 단축키를 다시 눌러 등록할 수 있어요."
)
AI_OFF_SUMMARY = "AI 없이 저장 (AI 연결 안 됨)"
AI_OFF_REASON = "ai-off"
OUTPUTS_NOTHING_LEFT_MESSAGE = "켜 둔 종류로는 등록할 것이 없는 메시지입니다. 꺼 둔 종류는 만들지 않았어요."
OUTPUTS_NOTHING_LEFT_SUMMARY = "등록할 것이 없는 메시지 (꺼 둔 종류는 만들지 않음)"
ATTACHMENT_HELPER_FAILURE_MESSAGE = (
    "일정은 등록했지만 첨부파일을 바로 여는 기능을 켜지 못했어요. "
    "파일은 Brity 다운로드 폴더에서 직접 열 수 있습니다."
)
ATTACHMENT_HELPER_PORT_MESSAGE = (
    "일정은 등록했지만 첨부파일을 바로 여는 기능을 켜지 못했어요. "
    "파일은 Brity 다운로드 폴더에서 직접 열 수 있습니다."
)

def _ai_off(bridge_settings, config_dir=None, fetch=False) -> bool:
    """AI-OFF-01: the chosen AI is a company reached by key and that key is empty (the same test the analysis
    makes before it would fail with key-missing). The teacher's own signed-in program is never "off" here.
    NOTE-AI-KEYS-01: with Gemini chosen, the server's 등록 key may send it. `fetch` (the capture itself) may read
    /v1/me once; without it (the read paths, BOARD-01) only the last answer this program read counts."""
    from brity_bridge.gemini_analyze import ai_selection

    provider, api_key, _model, _effort = ai_selection(bridge_settings)
    if provider in CLI_PROVIDERS or api_key:
        return False
    if provider == "gemini" and config_dir is not None:
        if fetch:
            return note_ai_server.sender(config_dir, "register", "") is None
        return note_ai_server.covers(config_dir, "register") is False
    return True


@dataclass
class CaptureContext:
    clipboard_text: str | None
    clipboard_html: bytes | None


@dataclass
class FlowResult:
    ok: bool
    stage: str
    message: str
    report: ExecutionReport | None = None
    reason: str = ""  # the AI failure code when stage is "gemini" (HOTKEY-OUT-01: automatic outline)
    # AI-RETRY-01: the AI server did not take the analysis and the helper sends it again later
    # (the number of the next send, 2..AI_WAIT_SENDS). 0: not waiting.
    ai_wait_next: int = 0


# AI-RETRY-01 (owner 2026-11-26 「계속 오류가 많네」): an analysis the AI server did not take (busy,
# per-minute limit, other 5xx) is sent again in the background by the helper, at most AI_WAIT_SENDS more
# sends (brity_bridge.analysis_retry). Nothing is registered before an analysis succeeds.
AI_WAIT_REASONS = frozenset({"overloaded", "rate-limited", "service-unavailable"})
# Gemini only (other companies keep their paths): an answer that did not come in time and a Google server
# error. A timed-out request may still have been worked on by Google; nothing was registered from it, so a
# later send is safe for Teacher Manager. It counts against the same cap.
AI_WAIT_GEMINI_REASONS = frozenset({"timeout", "server-error"})
AI_WAIT_SENDS = 5
AI_WAIT_SUMMARY = "AI 대기 중"


def ai_wait_text(next_send: int) -> str:
    """The grey sentence while the helper waits to send the analysis again (AI-RETRY-01)."""
    return f"AI가 붐벼 잠시 뒤 다시 시도해요 ({max(1, int(next_send))}/{AI_WAIT_SENDS})"


def _without_calendar_time_lines(description: object) -> str:
    return "\n".join(
        line
        for line in str(description or "").splitlines()
        if not _CALENDAR_TIME_LINE_RE.fullmatch(line)
    ).rstrip()


def _remove_calendar_time_lines(actions: list) -> list:
    result = []
    for action in actions:
        if action.kind != "calendar":
            result.append(action)
            continue
        payload = dict(action.payload)
        payload["description"] = _without_calendar_time_lines(
            payload.get("description", "")
        )
        result.append(replace(action, payload=payload))
    return result


def _add_calendar_registration_time(actions: list, now: datetime) -> list:
    registered_at = (
        now.replace(tzinfo=KOREA_TIME)
        if now.tzinfo is None
        else now.astimezone(KOREA_TIME)
    )
    time_line = f"🕒 등록한 시각: {registered_at:%Y-%m-%d %H:%M} (한국 시간)"
    result = []
    for action in actions:
        if action.kind != "calendar":
            result.append(action)
            continue
        payload = dict(action.payload)
        description = _without_calendar_time_lines(payload.get("description", ""))
        description = f"{description}\n\n{time_line}" if description else time_line
        if len(description) > BODY_MAX:
            raise CheckError(["등록한 시각을 넣으면 일정 설명이 너무 길어짐"])
        payload["description"] = description
        result.append(replace(action, payload=payload))
    return result


def _target_label(profile, target: str) -> str:
    calendars = (profile or {}).get("calendars") or {}
    names = {
        "work_calendar": calendars.get("work_calendar_name", ""),
        "school_calendar": calendars.get("school_calendar_name", ""),
        "work_tasks": calendars.get("work_tasks_name", ""),
        "homeroom_tasks": calendars.get("homeroom_tasks_name", ""),
    }
    return names.get(target) or TARGET_FALLBACK_LABELS.get(target, target)


def _item_target(action, profile) -> str:
    if action.kind == "notice":
        if action.target == "personal":
            return f"학생 안내표 · 개인톡 ({action.payload.get('name', '')})"
        return "학생 안내표 · 단체톡"
    prefix = "캘린더" if action.kind == "calendar" else "할 일"
    return f"{prefix} · {_target_label(profile, action.target)}"


def _action_when(action) -> str:
    if action.kind == "calendar":
        start = action.payload.get("start") or {}
        return start.get("dateTime") or start.get("date") or ""
    return ""  # Tasks는 날짜·시간을 지정하지 않고, 안내는 시트에서 보낼 시점을 정한다.


def _action_title(action) -> str:
    if action.kind == "calendar":
        return action.payload.get("summary", "")
    if action.kind == "task":
        return action.payload.get("title", "")
    return action.payload.get("content", "")  # notice


def _app_version() -> str:
    """판 번호를 못 읽어도 기록은 남아야 하므로 예외를 내지 않는다."""
    try:
        from dashboard.version import APP_VERSION

        return str(APP_VERSION or "")
    except Exception:
        return ""


def _rules_hash() -> str:
    """판단 규칙 글 전체는 너무 길어 기록에 넣지 않고 앞 12글자 지문만 남긴다."""
    try:
        text = load_analysis_rules(paths.skill_root())
    except (OSError, ValueError):
        return ""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]


def _profile_snapshot(profile) -> dict:
    if not isinstance(profile, dict):
        return {}
    return {
        "homeroom_enabled": bool((profile.get("homeroom") or {}).get("enabled")),
        "class_minutes": (profile.get("school") or {}).get("class_minutes"),
        "period_times": profile.get("period_times") or {},
        "afternoon_homeroom_times": profile.get("afternoon_homeroom_times") or {},
    }


def _new_run() -> dict:
    return {
        "app_version": _app_version(),
        "rules_hash": _rules_hash(),
        "profile_snapshot": {},
        "analysis_input_text": "",
        # Company, requested and served model, effort and token counts (AI-PROVIDER-01).
        # Record only: not shown on a screen and not part of any duplicate check.
        "analysis_ai": {},
        "proposal": {},
        "checked_actions": [],
        "check_problems": [],
        "created": [],
    }


def _checked_action_rows(actions) -> list:
    return [
        {
            "kind": action.kind,
            "target": action.target,
            "container_id": action.google_id,   # calendarId / tasklist / 학생 안내표 id
            "action_key": action.action_key,
            "payload": action.payload,
        }
        for action in (actions or [])
    ]


def _created_rows(report: ExecutionReport) -> list:
    return [
        {
            "action_key": row.action.action_key,
            "kind": row.action.kind,
            "target": row.action.target,
            "google_id": row.google_id,
            "status": row.status,
            "detail": row.detail,
            # What became of a calendar item's Drive files, only when the server told it (DRIVE-ATT-01).
            **({"attachment_state": row.attachment_state, "attachment_count": row.attachment_count}
               if getattr(row, "attachment_state", "") else {}),
        }
        for row in report.results
    ]


def _items_from_report(report: ExecutionReport, profile) -> list:
    return [
        {
            "kind": row.action.kind,
            "target": _item_target(row.action, profile),
            "title": _action_title(row.action),
            "when": _action_when(row.action),
            "result": row.status,  # created | duplicate | failed
            "detail": row.detail,
        }
        for row in report.results
    ]


def _attachment_link_status(
    names: tuple[str, ...], report: ExecutionReport, *, link_ready: bool = True
) -> str:
    if not names:
        return ""
    calendar_rows = [row for row in report.results if row.action.kind == "calendar"]
    if not calendar_rows:
        return "no-calendar"
    if all(row.status in {"created", "duplicate"} for row in calendar_rows):
        return "confirmed" if link_ready else "helper-unavailable"
    return "failed"


def _split_attachment_names(record) -> tuple[tuple[str, ...], tuple[str, ...]]:
    analyzed = tuple(getattr(record, "attachment_names", ()) or ())
    remaining = list(analyzed)
    skipped = []
    for name in tuple(getattr(record, "local_attachment_names", ()) or ()):
        if name in remaining:
            remaining.remove(name)
        else:
            skipped.append(name)
    return analyzed, tuple(skipped)


def _drive_upload_rows(
    config_dir: Path, bridge_settings, names: tuple[str, ...], previous=None, on_start=None, on_file=None, note=None
) -> tuple[list[dict], object]:
    """(a row per file, the server client used). The caller keeps the client for the registration.

    previous is what an earlier run of the same message saved: its settled rows are kept as they are.
    """
    try:
        signed_in = account_sessions.read_state(config_dir).get("phase") == "active"
        client = outbox_helper_for_folder(config_dir) if signed_in else None
    except Exception:  # noqa: BLE001 - nothing was sent yet: a later run tries again
        signed_in, client = True, None
    if not signed_in:
        return drive_attachments.not_uploaded_rows(names, "signed-out", previous), None
    if client is None:
        return drive_attachments.not_uploaded_rows(names, "failed", previous), None
    return drive_attachments.upload_message_files(
        Path(getattr(bridge_settings, "brity_download_dir", "") or ""), names, client,
        previous=previous, on_start=on_start, on_file=on_file, note=note,
    ), client


def _drive_note(config_dir: Path, record) -> dict:
    """DRIVE-META-01 (owner 2026-12-02 「구글 드라이브에 저장할 때, 쪽지 메타정보가 함께 매칭되어 있어야 해. 추후
    검색할 때 가능하게」): the message's header as the saved record tells it (structure_summary.header_meta: title,
    sender and office, sent time, recipients, handled time) and its ID. No body text and no student data."""
    meta, document = {}, None
    try:
        from brity_bridge import structure_summary

        document = message_archive.load(paths.bridge_state_dir(config_dir), record.source_hash)
        meta = structure_summary.header_meta(document) if isinstance(document, dict) else {}
    except Exception:  # noqa: BLE001 - the upload goes on with the ID alone
        meta = {}
    note = {key: " ".join(str(meta.get(key) or "").split())[:limit]
            for key, limit in (("title", 100), ("sender", 80), ("sent", 32), ("to", 80), ("seen", 16))}
    note["id"] = str(record.source_hash or "")
    note = {key: value for key, value in note.items() if value}
    try:
        # NOTE-MERGE-01: each file of a merged note carries its own original note, 통합 쪽지 and the other titles.
        if note_merge.merge_of(document):
            note = note_merge.drive_notes(config_dir, document, note)
    except Exception:  # noqa: BLE001 - the upload goes on with the merged note's own details
        pass
    try:
        # ATTACH-ONCE-01 (owner 2026-12-04 「쪽지별폴더에 넣어줘」): the name of this note's own Drive folder, so a new
        # file is uploaded straight into it. "folder" is this PC's word for the upload request (noteFolder); it is
        # never part of the note details that are sent. Without it the upload goes where it went before.
        if isinstance(document, dict) and note.get("id"):
            from brity_bridge import note_drive

            folder = note_drive.folder_name(document, meta or None)
            if folder:
                note = {**note, "folder": folder}
    except Exception:  # noqa: BLE001 - the upload goes on as before
        pass
    return note


def _registration_handed_over(config_dir: Path, source_hash: str) -> bool:
    """True once this message's registration was written to the outbox: its payloads no longer change."""
    try:
        return outbox_read_entry(config_dir, source_hash) is not None
    except Exception:  # noqa: BLE001 - an entry that cannot be read may have been sent: nothing is changed
        return True


def _with_drive_attachments(
    config_dir: Path, bridge_settings, record, actions: list, recovery_state: dict,
    attempt_counts: dict, progress, *, stage: str = "attachments_uploaded", fixed: bool = False,
) -> tuple[list, list | None, object]:
    """Upload the message's files and put them on its calendar items (DRIVE-ATT-01).

    DRIVE-ALWAYS-01 (owner 2026-12-02 「모든 단축키 처리한 메시지 … 첨부파일도 다 저장되어야 해」): the files
    are uploaded whether or not the message has a calendar item; only a calendar item gets them attached.

    Returns (actions, upload rows or None, server client or None). It never raises: whatever
    happens to an upload, the registration goes on without the Drive file and the record says why.
    Of a result an earlier run saved, only what is settled is kept: a file that is in Drive, and a
    file whose upload was started (never sent again, C7; an unknown result is only read again). A
    file for which nothing was sent is tried again. stage is the checkpoint the result is saved
    under (a resumed run keeps its own stage). fixed means the registration was already handed
    over, so the payloads stay as they are.
    """
    names = tuple(getattr(record, "local_attachment_names", ()) or ())
    if not names:
        return actions, None, None
    client = None
    rows = drive_attachments.clean_rows(recovery_state.get("attachment_uploads"))
    if rows is None or drive_attachments.needs_another_run(rows):
        # The "올리는 중" step is shown only when the server is really asked for an upload.
        note = (lambda: progress("upload")) if progress is not None else None
        try:
            rows, client = _drive_upload_rows(config_dir, bridge_settings, names, rows, note, note,
                                              _drive_note(config_dir, record))
        except Exception:  # noqa: BLE001 - the upload itself never raises (it keeps what it sent in its own rows),
            # so nothing was sent in this run: what was settled before is kept and the rest is tried again.
            rows, client = drive_attachments.not_uploaded_rows(names, "failed", rows), None
        message_archive.save_recovery_stage(
            paths.bridge_state_dir(config_dir),
            record.source_hash,
            stage,
            attempt_counts=attempt_counts,
            attachment_uploads=rows,
        )
    if fixed:
        return actions, rows, client
    try:
        attached = drive_attachments.attach(actions, rows)
    except Exception:  # noqa: BLE001 - the registration never depends on the Drive attachment
        attached = actions
    # DRIVE-ATT-01 (2026-11-26): a file put on the event as a Drive attachment is not written in the
    # description; only a file that is not on the event keeps the local link, marked as opening on this
    # PC only. Before the payloads are handed over.
    links = _drive_links(rows)
    # HWP-DOWNLOAD-01: a 한글 file in Drive also gets its download link in the description (Drive's viewer
    # cannot show it). New registrations only: a handed-over payload (fixed, above) is never rewritten.
    account = _signed_in_account(config_dir)
    downloads = {name: drive_attachments.download_link(link, account) for name, link in links.items()
                 if drive_attachments.downloads_instead(name) and drive_attachments.download_link(link)}
    return relink_attachment_block(attached, names, record.source_hash, links, downloads), rows, client


def _signed_in_account(config_dir) -> str:
    """The signed-in account of this settings folder, or "" (HWP-DOWNLOAD-01: named in a download link)."""
    try:
        from brity_bridge import account_sessions

        session = account_sessions.read_state(Path(config_dir))
        return str(session.get("account") or "") if session.get("managed") else ""
    except Exception:  # noqa: BLE001 - the link then carries no account
        return ""


def _drive_links(rows) -> dict:
    """File name -> its Google Drive link, for the files that are in Drive (DRIVE-ATT-01)."""
    return {str(row.get("name") or ""): str(row.get("file_url"))
            for row in rows or () if isinstance(row, dict)
            and row.get("state") in drive_attachments.LINKED_STATES and drive_attachments.is_drive_link(row.get("file_url"))}


def _files_on_every_event(report: ExecutionReport, rows) -> bool:
    """True only when every Drive file of the message was in the payload handed over for every calendar
    item, and every item answered that its files are on the event. A file that reached Drive after the
    registration was handed over is on no event, so the toast then speaks of the upload only."""
    wanted = {entry["fileUrl"] for entry in drive_attachments.calendar_attachments(rows)}
    calendar = [row for row in report.results if row.action.kind == "calendar"]
    return bool(wanted) and bool(calendar) and all(
        getattr(row, "attachment_state", "") == "attached" and wanted <= set(getattr(row, "attachment_links", ()))
        for row in calendar
    )


def _cloud_fields(rows, attached: bool = False) -> dict:
    """The Drive part of a capture record: per-file rows, an overall state and one sentence.

    The sentence speaks about the upload only. What became of the files on the event is kept with
    each calendar item's own result, once the registration has answered.
    """
    if not rows:
        return {}
    # DRIVE-LINK-01: "올려 일정에 붙였어요" only when every calendar item answered that its files are on it.
    status, note = drive_attachments.summarize(rows, attached)
    return {
        "attachment_cloud_rows": rows,
        "attachment_cloud_status": status,
        "attachment_cloud_detail": note,
    }


def _drive_files_on(bridge_settings) -> bool:
    """HOTKEY-OUT-01: the Drive switch of [단축키를 눌렀을 때 생성할 것] (on when the field is absent)."""
    return getattr(bridge_settings, "out_drive_files", True) is not False


def _with_cloud_note(message: str, rows) -> str:
    """DRIVE-ALWAYS-01: a message with nothing to register still says what became of its files in Drive."""
    note = drive_attachments.toast_note(rows) if rows else ""
    return message + ("\n" + note if note else "")


NOT_SENT_METHODS = frozenset({"image", "pdf-media"})   # attach_read methods that make a picture part, no text
_READ_METHOD_RE = re.compile(r"[a-z0-9][a-z0-9:-]{0,39}")
_READ_STEPS_RE = re.compile(r"[a-z0-9][a-z0-9:;._-]{0,199}")


def _log_attachment_reads(config_dir: Path, source_hash: str, names, reads) -> None:
    """One log line per file: extension, reader and time only, never a file name (ATT-OFFICE-01, R17)."""
    for name, read in zip(tuple(names), tuple(reads)):
        try:
            method, elapsed_ms = str(read[0]), int(read[1])
            if not _READ_METHOD_RE.fullmatch(method):
                continue
            suffix = Path(str(name)).suffix.lower()
            if not re.fullmatch(r"\.[a-z0-9]{1,8}", suffix):
                suffix = "?"
            status_log.append_log(
                paths.logs_dir(config_dir),
                not method.startswith("skipped"),
                "capture",
                source_hash,
                f"attachment-read ext={suffix} method={method} ms={elapsed_ms}",
            )
        except (OSError, ValueError, TypeError, IndexError):
            pass  # a log line never stops the message


def _recorded_read_methods(capture, names: tuple[str, ...]) -> tuple[str, ...]:
    rows = (capture or {}).get("attachment_files") if isinstance(capture, dict) else None
    if not isinstance(rows, list) or len(rows) != len(names):
        return ()
    if any(not isinstance(row, dict) or str(row.get("name") or "") != name for row, name in zip(rows, names)):
        return ()
    return tuple(str(row.get("read_method") or "") for row in rows)


def _attachment_file_rows(
    names: tuple[str, ...],
    analyzed_names: tuple[str, ...],
    skipped_names: tuple[str, ...],
    link_status: str,
    cloud_rows: list | None = None,
    unread_names: tuple[str, ...] = (),
    read_methods: tuple[str, ...] = (),
    read_steps: tuple[str, ...] = (),
) -> list[dict]:
    if link_status in {"confirmed", "helper-unavailable"}:
        link_result = "included"
    elif link_status == "no-calendar":
        link_result = "no-calendar"
    elif link_status == "not-registered":
        link_result = "not-registered"
    else:
        link_result = "not-confirmed"
    analyzed_left = list(analyzed_names)
    skipped_left = list(skipped_names)
    cloud = {
        str(row.get("name") or ""): row
        for row in (cloud_rows or ())
        if isinstance(row, dict)
    }
    # DRIVE-ATT-01: the Drive links that go on every calendar item as attachments.
    on_event = {entry["fileUrl"] for entry in drive_attachments.calendar_attachments(cloud_rows)}
    rows = []
    for index, name in enumerate(names):
        if name in analyzed_left:
            analyzed_left.remove(name)
            analysis = "included"
        elif name in skipped_left:
            skipped_left.remove(name)
            # A supported format this PC could not open is not an unsupported format (ATT-OFFICE-01).
            analysis = "excluded-unread-here" if name in unread_names else "excluded-unsupported"
            # IMG-NOT-SENT-01: a picture or scanned PDF was read here (its read method says so); it is among the
            # skipped names only because the chosen AI was not handed it (remember_ai_meta, AI-CLI-01).
            if analysis == "excluded-unsupported" and index < len(read_methods) and str(read_methods[index]) in NOT_SENT_METHODS:
                analysis = "excluded-not-sent"
        else:
            analysis = "not-read"
        entry = {"name": name, "analysis": analysis, "calendar_link": link_result}
        # What read this file's content (ATT-OFFICE-01): kept in the record for later analysis only.
        # No screen draws it, and it is no part of the message identity.
        method = str(read_methods[index]) if index < len(read_methods) else ""
        if _READ_METHOD_RE.fullmatch(method):
            entry["read_method"] = method
        # XLS-DIRECT-01: what each reader found for a file nothing on this PC read (codes only, no name):
        # the facts the outline request hands the AI for its sentence about this file.
        step = str(read_steps[index]) if index < len(read_steps) else ""
        if analysis == "excluded-unread-here" and _READ_STEPS_RE.fullmatch(step):
            entry["read_steps"] = step
        uploaded = cloud.get(name)
        if link_result == "included":
            # DRIVE-ATT-01: the file is on the event as a Drive attachment, or the description gives its local link.
            in_drive = uploaded is not None and str(uploaded.get("file_url") or "") in on_event                 and uploaded.get("state") in drive_attachments.LINKED_STATES
            entry["calendar_link"] = "included-drive" if in_drive else "included-local"
        if uploaded is not None:
            # Google Drive (DRIVE-ATT-01): the state of this file's upload, and its link when it has one.
            entry["cloud"] = str(uploaded.get("state") or "")
            if uploaded.get("file_url"):
                entry["cloud_link"] = str(uploaded["file_url"])
        rows.append(entry)
    return rows


# REREG-01: what started the run whose rows _finish writes ("" for a hotkey press, "reregister" for the
# [다시 등록하기] button of 처리한 메시지). Set by the helper around one run; written to the capture row, the
# message's run record and the log line, never used for any decision.
_CAPTURE_TRIGGER: contextvars.ContextVar[str] = contextvars.ContextVar("tm_capture_trigger", default="")


@contextmanager
def capture_trigger(name: str):
    token = _CAPTURE_TRIGGER.set(str(name or ""))
    try:
        yield
    finally:
        _CAPTURE_TRIGGER.reset(token)


def _finish(
    config_dir: Path,
    result: FlowResult,
    source_hash: str,
    detail: str = "",
    *,
    summary: str = "",
    items: list | None = None,
    progress=None,
    attachment_count: int = 0,
    identity: dict | None = None,
    retry: str = "",
    original_when: str = "",
    attachment_names: tuple[str, ...] = (),
    attachment_analyzed_names: tuple[str, ...] = (),
    attachment_skipped_names: tuple[str, ...] = (),
    attachment_link_status: str = "",
    attachment_link_detail: str = "",
    run: dict | None = None,
    retry_of_when: str = "",
    attempt_counts: dict | None = None,
    attachment_cloud_rows: list | None = None,
    attachment_cloud_status: str = "",
    attachment_cloud_detail: str = "",
    attachment_unread_names: tuple[str, ...] = (),
    attachment_reason_code: str = "",
    attachment_read_methods: tuple[str, ...] = (),
    outputs_off=None,
    outputs_all_off: bool = False,
    ai_off: bool = False,
    ai_wait_next: int = 0,
) -> FlowResult:
    now_text = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    # ATT-OFFICE-01: files left out because this PC could not open them. A finished result carries the
    # notice (toast, home card); the code and the count, never a file name, go to the log (R17).
    unread_names = tuple(name for name in attachment_unread_names if name in attachment_skipped_names)
    unread_note = _attachment_unread_note(unread_names)
    if unread_note and result.ok:
        result = replace(result, message=result.message + "\n" + unread_note)
    reason_code = str(attachment_reason_code or (ATTACHMENT_UNREAD_REASON_CODE if unread_names else ""))
    trigger = _CAPTURE_TRIGGER.get()
    if trigger:
        detail = f"{detail}; trigger={trigger}" if detail else f"trigger={trigger}"
    if reason_code:
        code_detail = f"attachment_reason={reason_code}" + (f" unread={len(unread_names)}" if unread_names else "")
        detail = f"{detail}; {code_detail}" if detail else code_detail
    try:
        status_log.append_log(paths.logs_dir(config_dir), result.ok, result.stage, source_hash, detail)
        status_log.write_last_status(
            paths.bridge_state_dir(config_dir),
            {"ok": result.ok, "stage": result.stage, "message": result.message, "when": now_text},
        )
    except OSError:
        pass  # 기록 실패가 성공한 처리를 "예상하지 못한 오류"로 둔갑시키면 안 된다
    entry = {
        "when": now_text,
        "ok": result.ok,
        "stage": result.stage,
        "source_hash": source_hash,
        "summary": summary or result.message,
        "items": items or [],
        "attachment_count": max(0, int(attachment_count or 0)),
        "attachment_names": list(attachment_names),
        "attachment_analyzed_names": list(attachment_analyzed_names),
        "attachment_skipped_names": list(attachment_skipped_names),
        "attachment_link_status": str(attachment_link_status or ""),
        "attachment_link_detail": str(attachment_link_detail or ""),
        "attachment_files": _attachment_file_rows(
            tuple(attachment_names),
            tuple(attachment_analyzed_names),
            tuple(attachment_skipped_names),
            str(attachment_link_status or ""),
            attachment_cloud_rows,
            unread_names,
            tuple(attachment_read_methods),
            tuple((run or {}).get("attachment_read_steps") or ()) if isinstance(run, dict) else (),
        ),
    }
    # HOTKEY-OUT-01: the kinds that were turned off when this press was processed (shown as grey
    # lines in the message window; the current setting is never used for an old press).
    clean_off = [str(kind) for kind in (outputs_off or ()) if str(kind) in TARGET_OFF_KINDS]
    if clean_off:
        entry["outputs_off"] = clean_off
    if outputs_all_off:
        entry["outputs_all_off"] = True
    if ai_off:
        entry["ai_off"] = True   # AI-OFF-01: kept without an AI (the list says AI 없이 저장)
    if isinstance(run, dict) and run.get("drive_files_off") is True:
        entry["drive_files_off"] = True   # DRIVE-ALWAYS-01: the Drive switch was off for this press
    if ai_wait_next:
        entry["ai_waiting"] = {"next": int(ai_wait_next), "sends": AI_WAIT_SENDS}
    if unread_names:
        entry["attachment_unread_names"] = list(unread_names)
        entry["attachment_unread_note"] = unread_note
    if reason_code:
        entry["attachment_reason_code"] = reason_code
    if attachment_cloud_status:
        entry["attachment_cloud_status"] = str(attachment_cloud_status)
        entry["attachment_cloud_detail"] = str(attachment_cloud_detail or "")
    raw_attempt_counts = (
        attempt_counts
        if isinstance(attempt_counts, dict)
        else ((run or {}).get("attempt_counts") if isinstance(run, dict) else {})
    )
    clean_attempt_counts = {
        key: value
        for key, value in (raw_attempt_counts or {}).items()
        if key in {"screen", "attachment", "gemini", "google"}
        and isinstance(value, int)
        and 0 <= value <= 3
    }
    if clean_attempt_counts:
        entry["attempt_counts"] = clean_attempt_counts
    if not result.ok:
        entry["reason"] = result.message
    if identity is not None:
        entry.update(
            {
                "message_sender": str(identity.get("sender", "")),
                "message_sent_at": str(identity.get("sent_at", "")),
                "message_preview": str(identity.get("preview", "")),
            }
        )
    if retry:
        entry["retry"] = retry
    if original_when:
        entry["original_when"] = original_when
    if retry_of_when:
        entry["retry_of_when"] = retry_of_when
    if trigger:
        entry["trigger"] = trigger
    # NOTE-MERGE-01: a row of a merged note names the picked notes (the Home list shows this row instead of
    # them) and carries the counts its 처리 기록 sentence is made of.
    entry.update(note_merge.row_fields(config_dir, source_hash))
    try:
        capture_store.append_capture(paths.bridge_state_dir(config_dir), entry)
    except (OSError, ValueError):
        pass  # 기록 실패가 처리 자체를 실패시키면 안 된다 (UnicodeDecodeError=ValueError 포함)
    if run is not None:
        if trigger:
            run["trigger"] = trigger
        run["when"] = now_text
        run["outcome"] = {
            "ok": result.ok,
            "stage": result.stage,
            "message": result.message,
            "detail": detail,
        }
        try:
            message_archive.add_run(paths.bridge_state_dir(config_dir), source_hash, run)
        except (OSError, ValueError):
            pass  # 기록 실패가 처리 자체를 실패시키면 안 된다
    if progress is not None:
        progress("done" if result.ok else "fail", result.message)
    return result


def _actions_from_rows(saved_rows, notice_sheet_id: str) -> list[CheckedAction]:
    if not isinstance(saved_rows, list):
        return []
    actions = []
    for row in saved_rows:
        if not isinstance(row, dict):
            continue
        kind = str(row.get("kind") or "")
        target = str(row.get("target") or "")
        action_key = str(row.get("action_key") or "")
        payload = row.get("payload")
        container_id = str(row.get("container_id") or "")
        if kind == "notice":
            container_id = notice_sheet_id
        if (
            kind not in {"calendar", "task", "notice"}
            or not target
            or not action_key
            or not isinstance(payload, dict)
        ):
            continue
        actions.append(
            CheckedAction(
                kind=kind,
                target=target,
                google_id=container_id,
                payload=dict(payload),
                action_key=action_key,
            )
        )
    return actions


def _saved_actions(document: dict, notice_sheet_id: str) -> list[CheckedAction]:
    if not isinstance(document, dict):
        return []
    recovery = document.get("recovery")
    if isinstance(recovery, dict):
        actions = _actions_from_rows(recovery.get("checked_actions"), notice_sheet_id)
        if actions:
            return actions
    runs = document.get("runs")
    if not isinstance(runs, list):
        return []
    for run in reversed(runs):
        rows = run.get("checked_actions") if isinstance(run, dict) else None
        actions = _actions_from_rows(rows, notice_sheet_id)
        if actions:
            return actions
    return []


def _legacy_class_notice_actions(
    capture: dict | None, notice_sheet_id: str
) -> list[CheckedAction]:
    if not isinstance(capture, dict) or capture.get("ok") is not False:
        return []
    failed = [
        item
        for item in (capture.get("items") or [])
        if isinstance(item, dict) and item.get("result") == "failed"
    ]
    if not failed or any(
        item.get("kind") != "notice" or item.get("target") != "학생 안내표 · 단체톡"
        for item in failed
    ):
        return []
    date_text = str(capture.get("when") or "")[:10]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_text):
        return []
    actions = []
    for item in failed:
        content = str(item.get("title") or "").strip()
        if not content or len(content) > BODY_MAX:
            return []
        actions.append(
            CheckedAction(
                kind="notice",
                target="class",
                google_id=notice_sheet_id,
                payload={"content": content},
                action_key=build_action_key("notice", "class", date_text, "|" + content),
            )
        )
    return actions


def _account_work(method):
    signature = inspect.signature(method)

    @functools.wraps(method)
    def wrapped(*args, **kwargs):
        bound = signature.bind(*args, **kwargs)
        config_dir = bound.arguments["config_dir"]
        expected = account_sessions.token(config_dir)
        try:
            with account_sessions.work(config_dir, expected_token=expected, require_active=False) as state:
                if state.get("managed") and state.get("phase") not in {"active", "signed_out"}:
                    raise account_sessions.AccountSessionError()
                bound.arguments["config_dir"] = account_sessions.active_config_dir(config_dir, state)
                return method(*bound.args, **bound.kwargs)
        except account_sessions.AccountSessionError as error:
            # Do not append the old job or its text to another account's history.
            return FlowResult(False, "profile", str(error))
    return wrapped


@_account_work
def retry_saved_capture(
    config_dir: Path,
    source_hash: str,
    *,
    capture_when: str = "",
    _operation_locked: bool = False,
) -> FlowResult:
    """Retry only unfinished actions from a saved message run."""

    config_dir = Path(config_dir)
    if not re.fullmatch(r"[0-9a-f]{64}", str(source_hash or "")):
        return FlowResult(False, "retry", "다시 시도할 메시지 정보를 확인하지 못했어요.")
    state_dir = paths.bridge_state_dir(config_dir)
    if not _operation_locked:
        try:
            with message_operation_lock(state_dir, source_hash):
                return retry_saved_capture(
                    config_dir,
                    source_hash,
                    capture_when=capture_when,
                    _operation_locked=True,
                )
        except MessageOperationBusy:
            return FlowResult(
                False,
                "execute",
                "이 메시지는 다른 창에서 처리 중입니다. 현재 처리가 끝날 때까지 기다려 주세요.",
            )
    capture = capture_store.find_capture(state_dir, source_hash, capture_when)
    if not capture or capture.get("ok") is not False:
        return FlowResult(False, "retry", RESULT_UNKNOWN_TEXT)
    document = message_archive.load(state_dir, source_hash)
    session = account_sessions.read_state(config_dir)
    if session.get("managed") and (not isinstance(document, dict) or document.get("account_owner") != session.get("account")):
        return FlowResult(False, "retry", "이 메시지를 저장한 계정을 확인하지 못해 다시 보내지 않았어요. 기존 기록은 그대로 남겨 두었습니다.")
    recovery = document.get("recovery") if isinstance(document, dict) else None
    has_checked_resume = (
        isinstance(recovery, dict)
        and recovery.get("stage")
        in {"proposal_checked", "google_registering", "google_partial"}
        and isinstance(recovery.get("checked_actions"), list)
        and bool(recovery.get("checked_actions"))
    )
    if not capture.get("retry") and not has_checked_resume:
        return FlowResult(False, "retry", RESULT_UNKNOWN_TEXT)
    message = document.get("message") if isinstance(document, dict) else None

    profile = _load_profile(config_dir)
    if profile is None:
        return FlowResult(False, "profile", "내 정보가 없습니다. Teacher Manager 처음 시작 설정을 먼저 끝내 주세요.")
    notice_sheet_id, notice_unavailable_message = _load_notice_sheet(config_dir)
    actions = (
        _saved_actions(document, notice_sheet_id)
        if isinstance(message, dict)
        else _legacy_class_notice_actions(capture, notice_sheet_id)
    )
    if not actions:
        return FlowResult(False, "retry", "다시 시도할 항목 정보를 확인하지 못했어요.")

    history = HistoryStore(paths.history_path(config_dir))
    history.load()
    try:
        history.require_usable(source_hash, (action.action_key for action in actions))
    except HistoryUnavailableError as error:
        return FlowResult(False, "execute", str(error))
    completed_keys = history.completed_keys(source_hash)
    pending = [action for action in actions if action.action_key not in completed_keys]
    if not pending:
        return FlowResult(True, "duplicate", "이미 모든 항목이 처리되어 새로 만들지 않았어요.")

    report = execute_outbox(
        config_dir,
        pending,
        history,
        source_hash,
        datetime.strptime(message.get("first_seen", "2000-01-01 00:00:00"), "%Y-%m-%d %H:%M:%S").replace(tzinfo=KOREA_TIME),
    )
    summary = _summarize_report(report)
    items = capture_store.merge_retry_items(capture.get("items"), _items_from_report(report, profile))
    run = _new_run()
    run["attempt_counts"] = dict((recovery or {}).get("attempt_counts") or {})
    run["checked_actions"] = _checked_action_rows(actions)
    run["created"] = _created_rows(report)
    message_archive.save_recovery_stage(
        state_dir,
        source_hash,
        "google_complete" if report.all_done else "google_partial",
        checked_actions=run["checked_actions"],
        google_results=run["created"],
    )
    retry_blocked = any(
        not getattr(row, "retry_allowed", True) for row in report.failures
    )
    if report.all_done:
        try:
            history.mark_completed(source_hash)
            history.save()
        except Exception:
            pass
        result = FlowResult(
            True,
            "done",
            f"실패했던 항목을 다시 처리했습니다 ({summary})." + _notice_created_note(report),
            report=report,
        )
    else:
        result = FlowResult(
            False,
            "execute",
            f"다시 시도했지만 아직 처리하지 못한 항목이 있습니다 ({summary})."
            + _notice_blocked_note(report)
            + _account_blocked_note(report),
            report=report,
        )
    if isinstance(message, dict):
        identity = {
            "sender": str(message.get("sender") or ""),
            "sent_at": str(message.get("sent_at") or ""),
            "preview": str(message.get("plain_text") or "")[:60],
        }
        attachment_names = tuple(message.get("local_attachment_names") or ())
    else:
        identity = {
            "sender": str((capture or {}).get("message_sender") or ""),
            "sent_at": str((capture or {}).get("message_sent_at") or ""),
            "preview": str((capture or {}).get("message_preview") or ""),
        }
        attachment_names = tuple((capture or {}).get("attachment_names") or ())
    # The retry reads no file again: which files were read, left out or unread stays as the first attempt recorded it.
    def _recorded_names(field: str, fallback: tuple[str, ...]) -> tuple[str, ...]:
        value = (capture or {}).get(field)
        return tuple(str(name) for name in value) if isinstance(value, (list, tuple)) else fallback
    return _finish(
        config_dir,
        result,
        source_hash,
        detail=summary,
        summary=result.message,
        items=items,
        identity=identity,
        retry=RETRY_MESSAGE if not result.ok and not retry_blocked else "",
        attachment_count=len(attachment_names),
        attachment_names=attachment_names,
        attachment_analyzed_names=_recorded_names("attachment_analyzed_names", attachment_names),
        attachment_skipped_names=_recorded_names("attachment_skipped_names", ()),
        attachment_unread_names=_recorded_names("attachment_unread_names", ()),
        attachment_read_methods=_recorded_read_methods(capture, attachment_names),
        attachment_link_status="not-confirmed" if attachment_names else "",
        run=run,
        retry_of_when=capture_when,
        # The saved payloads keep their Drive files: the record repeats what was uploaded (DRIVE-ATT-01).
        **_cloud_fields(drive_attachments.clean_rows((recovery or {}).get("attachment_uploads"))),
    )


def saved_capture_retry_available(
    config_dir: Path, source_hash: str, capture_when: str = ""
) -> bool:
    """Return whether one failed capture has enough trusted local data to retry."""

    if not re.fullmatch(r"[0-9a-f]{64}", str(source_hash or "")):
        return False
    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    capture = capture_store.find_capture(state_dir, source_hash, capture_when)
    if not capture or capture.get("ok") is not False or not capture.get("retry"):
        return False
    document = message_archive.load(state_dir, source_hash)
    actions = _saved_actions(document, "") if document else _legacy_class_notice_actions(capture, "")
    if not actions:
        return False
    history = HistoryStore(paths.history_path(config_dir))
    history.load()
    try:
        history.require_usable(source_hash, (action.action_key for action in actions))
    except HistoryUnavailableError:
        return False
    completed = history.completed_keys(source_hash)
    return any(action.action_key not in completed for action in actions)


# DUP-LAYOUT-01 (owner 2026-11-26 hands-on check): what a press on a note this PC already completed says.
DUPLICATE_REREAD_MESSAGE = "이미 처리한 쪽지예요. 다시 등록하지 않고 원문만 새로 읽었어요."
DUPLICATE_SAME_MESSAGE = "이미 처리한 쪽지예요. 다시 등록하지 않았고 바뀐 것이 없어요."


def _note_rank(config_dir: Path, state_dir: Path, history: HistoryStore, source_hash: str) -> tuple:
    """How far one saved message of a note got: completed, then handed over, then checked, then oldest."""
    document = message_archive.load(state_dir, source_hash) or {}
    recovery = document.get("recovery") if isinstance(document.get("recovery"), dict) else {}
    message = document.get("message") if isinstance(document.get("message"), dict) else {}
    return (
        not history.is_completed(source_hash),
        not _registration_handed_over(config_dir, source_hash),
        not recovery.get("checked_actions"),
        str(message.get("first_seen") or "9999"),
        source_hash,
    )


def settle_note(config_dir: Path, record):
    """The record under the source_hash its note already has on this PC (DUP-LAYOUT-01).

    A press whose source_hash is unknown, or known but not completed, is looked up among the saved
    messages of the signed-in account (message_archive.same_note_hashes): the same note read in another
    window size, zoom or the note's own window. On a match the press takes the saved message's
    source_hash, the one that got furthest, so it is the duplicate (or the resumed run) it really is.
    A note whose sender or sent time the screen did not tell is left as it is (as before). Runs inside
    the account's work lock, so no other press or retry of this account runs at the same time.
    Raises MessageOperationBusy when a saved message cannot be read now.
    """
    from brity_bridge.message_operation import MessageOperationBusy  # noqa: F401 - raised through

    if getattr(record, "source", "") != "brity-screen" or not message_archive.note_key(getattr(record, "note", None)):
        return record
    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    history = HistoryStore(paths.history_path(config_dir))
    history.load()
    try:
        if history.is_completed(record.source_hash):
            return record
        session = account_sessions.read_state(config_dir)
        owner = str(session.get("account") or "") if session.get("managed") else None
        found = message_archive.same_note_hashes(state_dir, record, owner)
        if not found:
            return record
        known = message_archive.message_path(state_dir, record.source_hash).exists()
        best = min(found + ([record.source_hash] if known else []),
                   key=lambda source: _note_rank(config_dir, state_dir, history, source))
    except HistoryUnavailableError:
        return record   # the press itself stops on this below, before anything is written
    if best == record.source_hash:
        return record
    try:
        status_log.append_log(paths.logs_dir(config_dir), True, "capture", best,
                              f"same-note found={len(found)} known={'yes' if known else 'no'}")
    except (OSError, ValueError):
        pass
    return replace(record, source_hash=best)


def completed_screen_record(config_dir: Path, capture, attachment_paths):
    """A light record of a press on a note this PC already completed, made from the files' fingerprints
    without reading any file's text, or None (the files are then read as usual). Only for a note whose
    saved message is there: a duplicate press never writes a new message (DUP-LAYOUT-01, 2026-11-26)."""
    try:
        record = screen_read.fingerprint_record(capture, tuple(attachment_paths))
        if record is None:
            return None
        record = settle_note(config_dir, record)
        state_dir = paths.bridge_state_dir(Path(config_dir))
        history = HistoryStore(paths.history_path(Path(config_dir)))
        history.load()
        if not history.is_completed(record.source_hash) or message_archive.load(state_dir, record.source_hash) is None:
            return None
        return record
    except Exception:  # noqa: BLE001 - any doubt: read the files as before
        return None


def _load_profile(config_dir: Path) -> dict | None:
    try:
        raw = json.loads(paths.profile_path(config_dir).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return raw if isinstance(raw, dict) else None


def _preflight_capture_fields(capture) -> tuple[str, dict, tuple[str, ...]]:
    body = str(getattr(capture, "body", "") or "").strip()
    names = tuple(str(name) for name in (getattr(capture, "attachments", ()) or ()) if str(name))
    source_hash = compute_source_hash("", "", "\n".join([body, *names])) if body or names else ""
    if body:
        record = MessageRecord("brity-screen", "", "", body, "", source_hash)
        identity = message_identity(record)
    else:
        identity = {"sender": "", "sent_at": "", "preview": CURRENT_UNREAD_PREVIEW}
    return source_hash, identity, names


# The stop reasons of attach_read that have their own guidance. The other codes ("missing",
# "too-large") are matched by their message below, as before.
_PREFLIGHT_GUIDANCE_BY_CODE = {
    "unreadable": (
        "첨부파일이 잠겨 있거나 손상되어 등록하지 않았어요.",
        "첨부파일 상태 확인 필요",
        "파일을 직접 열어 암호를 풀거나 다시 내려받은 뒤 단축키를 다시 눌러 주세요.",
    ),
    "temporary-read": (
        "첨부파일을 열 수 없어 등록하지 않았어요. 저장 중이거나 다른 프로그램이 쓰고 있을 수 있어요.",
        "첨부파일을 열지 못함",
        "첨부파일 저장이 끝났는지 확인한 뒤 같은 메시지에서 단축키를 다시 눌러 주세요.",
    ),
}


def _attachment_preflight_guidance(message: str, reason_code: str = "") -> tuple[str, str, str]:
    if reason_code in _PREFLIGHT_GUIDANCE_BY_CODE:
        return _PREFLIGHT_GUIDANCE_BY_CODE[reason_code]
    safe_hint = str(message or "")
    if "다운로드 폴더에서 확인하지 못" in safe_hint:
        return (
            "첨부파일을 다운로드 폴더에서 확인하지 못해 등록하지 않았어요.",
            "첨부파일 이름·저장 위치 확인 필요",
            "파일 이름과 Brity의 저장 위치가 Teacher Manager에 설정한 다운로드 폴더와 맞는지 확인한 뒤 같은 메시지에서 단축키를 다시 눌러 주세요.",
        )
    if "먼저 내려받" in safe_hint:
        return (
            "첨부파일이 이 컴퓨터에 없어 등록하지 않았어요.",
            "첨부파일을 내려받아야 함",
            "첨부파일을 모두 내려받은 뒤 같은 메시지에서 단축키를 다시 눌러 주세요.",
        )
    if "너무 커" in safe_hint or "크기를 넘" in safe_hint:
        return (
            "첨부파일은 Teacher Manager에서 읽을 수 있는 크기를 넘어 등록하지 않았어요. Brity 다운로드 폴더에서 직접 확인해 주세요.",
            "첨부파일을 직접 확인해야 함",
            "Brity 다운로드 폴더에서 첨부파일을 직접 열어 확인해 주세요.",
        )
    if "암호" in safe_hint or "상태" in safe_hint:
        return (
            "첨부파일이 잠겨 있거나 손상되어 등록하지 않았어요.",
            "첨부파일 상태 확인 필요",
            "파일을 직접 열어 암호를 풀거나 다시 내려받은 뒤 단축키를 다시 눌러 주세요.",
        )
    if "첨부파일 이름" in safe_hint:
        return (
            "첨부파일 이름을 모두 읽지 못해 등록하지 않았어요.",
            "첨부파일 이름을 읽지 못함",
            screen_read.ATTACHMENT_NAME_RETRY,
        )
    return (
        "첨부파일을 확인하지 못해 등록하지 않았어요.",
        "첨부파일을 확인하지 못함",
        "첨부파일을 다시 내려받은 뒤 같은 메시지에서 단축키를 다시 눌러 주세요.",
    )


def record_preflight_failure(
    config_dir: Path,
    message: str,
    summary: str,
    *,
    capture=None,
    reason_code: str = "",
    local_names: tuple[str, ...] = (),
    analyzed_names: tuple[str, ...] = (),
    skipped_names: tuple[str, ...] = (),
    unread_names: tuple[str, ...] = (),
    reads: tuple[tuple[str, int], ...] = (),
) -> FlowResult:
    """Google 작업 전 첨부 확인 실패를 최근 상태에만 남긴다.

    reason_code is the stop reason of attach_read; it selects the guidance and goes to the log.
    local_names are the files on this PC in the order of the names read from the screen; with them
    the files that were read before the one that stopped the message are shown as read.
    """
    source_hash, identity, names = _preflight_capture_fields(capture)
    reason, safe_summary, retry = _attachment_preflight_guidance(message, reason_code)
    if names and len(local_names) == len(names):
        names = tuple(str(name) for name in local_names)
    else:
        analyzed_names = skipped_names = unread_names = reads = ()
    # reads covers the files handled before the stop and the one that stopped the message (ATT-OFFICE-01).
    _log_attachment_reads(Path(config_dir), source_hash, names, reads)
    return _finish(
        Path(config_dir),
        FlowResult(False, "attachment", reason),
        source_hash,
        summary=safe_summary,
        identity=identity,
        retry=retry,
        attachment_count=len(names),
        attachment_names=names,
        attachment_analyzed_names=tuple(analyzed_names),
        attachment_skipped_names=tuple(skipped_names),
        attachment_unread_names=tuple(unread_names),
        attachment_read_methods=tuple(str(read[0]) for read in reads),
        attachment_reason_code=str(reason_code or ""),
        attachment_link_status="not-registered" if names else "",
        attempt_counts={
            "attachment": min(
                3,
                max(1, int(getattr(capture, "attachment_attempt_count", 1) or 1)),
            )
        },
    )


def record_reregister_stop(
    config_dir: Path,
    source_hash: str,
    message: str,
    *,
    reason_code: str = "",
    summary: str = "",
    retry: str = "",
    progress=None,
) -> FlowResult:
    """REREG-01: [다시 등록하기] stopped on the note's files before anything was analysed or registered.
    Written as one more attempt of the same note (its saved source_hash, never a new message), with the
    guidance a press gets for the same stop. Nothing else of the note's records changes."""
    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    document = message_archive.load(state_dir, source_hash) or {}
    message_doc = document.get("message") if isinstance(document.get("message"), dict) else {}
    plain = str(message_doc.get("plain_text") or "")
    identity = message_identity(MessageRecord("brity-screen", "", "", plain, "", source_hash)) if plain.strip() else None
    names = tuple(str(name) for name in message_doc.get("local_attachment_names") or () if str(name))
    if summary:
        reason, safe_summary, guidance = message, summary, retry
    else:
        reason, safe_summary, guidance = _attachment_preflight_guidance(message, reason_code)
    # The press's guidance, with the button in place of the hotkey (the teacher is in the message window).
    from brity_bridge import reregister
    for press in ("같은 메시지에서 단축키를 다시 눌러 주세요", "단축키를 다시 눌러 주세요"):
        guidance = guidance.replace(press, reregister.BUTTON_GUIDE)
    result = _finish(
        config_dir,
        FlowResult(False, "attachment", reason),
        source_hash,
        summary="등록하지 않음 · " + safe_summary,
        identity=identity,
        retry=guidance,
        progress=progress,
        attachment_count=len(names),
        attachment_names=names,
        attachment_reason_code=str(reason_code or ""),
        attachment_link_status="not-registered" if names else "",
    )
    return replace(result, message="\n".join(part for part in (reason, guidance) if part))


def record_merge_stop(config_dir: Path, record, reason: str, summary: str, *, progress=None) -> FlowResult:
    """NOTE-MERGE-01: a [통합] run stopped while the picked notes' registrations were being removed. Written
    as an attempt of the merged note (nothing was analysed or registered), so the list shows the merged note
    with what is known and its [AI로 처음부터 다시 등록] goes on from there (C7)."""
    config_dir = Path(config_dir)
    names = tuple(getattr(record, "local_attachment_names", ()) or ())
    return _finish(
        config_dir,
        FlowResult(False, "execute", reason),
        record.source_hash,
        detail="merge removal stopped",
        summary=summary,
        identity=message_identity(record),
        progress=progress,
        attachment_count=max(0, int(getattr(record, "attachment_count", 0) or 0)),
        attachment_names=names,
        attachment_link_status="not-registered" if names else "",
    )


def _attachment_name_failure_reason(capture) -> str:
    """Say how many of the `총 N` file names were read (BRITY-ATT-ROWS-01)."""
    expected = getattr(capture, "attachment_expected", None)
    read = getattr(capture, "attachment_read", None)
    if isinstance(expected, int) and isinstance(read, int) and expected > 0 and read != expected:
        if read == 0:
            return f"첨부파일 {expected}개의 이름을 읽지 못해 등록하지 않았어요."
        if read < expected:
            return f"첨부파일 {expected}개 중 {read}개의 이름만 읽어 등록하지 않았어요."
        return f"첨부파일은 {expected}개인데 이름이 {read}개로 읽혀 등록하지 않았어요."
    return "첨부파일 이름을 모두 읽지 못해 등록하지 않았어요."


def record_screen_failure(config_dir: Path, capture, retry: str) -> FlowResult:
    source_hash, identity, names = _preflight_capture_fields(capture)
    if "첨부파일 이름" in str(getattr(capture, "reason", "")):
        reason = _attachment_name_failure_reason(capture)
        summary = "첨부파일 이름을 읽지 못함"
    else:
        reason = "메시지 내용을 읽지 못해 등록하지 않았어요."
        summary = "메시지 내용을 읽지 못함"
    return _finish(
        Path(config_dir),
        FlowResult(False, "capture", reason),
        source_hash,
        summary=summary,
        identity=identity,
        retry=retry,
        attachment_count=len(names),
        attachment_names=names,
        attachment_link_status="not-registered" if names else "",
        attempt_counts={
            "screen": min(
                3,
                max(1, int(getattr(capture, "attempt_count", 1) or 1)),
            )
        },
    )


def record_unexpected_failure(config_dir: Path, capture) -> FlowResult:
    source_hash, identity, names = _preflight_capture_fields(capture)
    reason = "메시지를 처리하는 중 예상하지 못한 문제가 생겼습니다."
    retry = (
        "같은 메시지를 바로 다시 누르지 말고 최근 기록을 확인한 뒤 "
        "Teacher Manager를 다시 시작해 주세요."
    )
    return _finish(
        Path(config_dir),
        FlowResult(False, "execute", reason),
        source_hash,
        summary="메시지 처리 중 문제 발생",
        identity=identity,
        retry=retry,
        attachment_count=len(names),
        attachment_names=names,
        attachment_link_status="not-confirmed" if names else "",
    )


def _load_notice_sheet(config_dir: Path) -> tuple[str, str]:
    """Checked notices are queued on the server, never written to a sheet (P6)."""
    return "server-attendance", ""


def _summarize_report(report: ExecutionReport) -> str:
    created = report.created
    calendar_count = sum(row.action.kind == "calendar" for row in created)
    task_count = sum(row.action.kind == "task" for row in created)
    personal_count = sum(
        row.action.kind == "notice" and row.action.target == "personal" for row in created
    )
    class_count = sum(
        row.action.kind == "notice" and row.action.target == "class" for row in created
    )
    blocked_notices = sum(
        row.action.kind == "notice"
        and row.status == "failed"
        and "처음 설정 필요" in row.detail
        for row in report.results
    )
    update_blocked_notices = sum(
        row.action.kind == "notice"
        and row.status == "failed"
        and "출결 기능" in row.detail
        and ("확인" in row.detail or "업데이트" in row.detail)
        for row in report.results
    )
    parts = []
    if calendar_count:
        parts.append(f"캘린더 {calendar_count}건")
    if task_count:
        parts.append(f"할 일 {task_count}건")
    if personal_count or class_count:
        parts.append(
            f"학생 안내 {personal_count + class_count}건 "
            f"(개인톡 {personal_count} · 학급 단체톡 {class_count})"
        )
    if blocked_notices:
        parts.append(f"학생 안내 옮기지 못함 {blocked_notices}건 · 처음 설정 필요")
    if update_blocked_notices:
        # 상태별로 버튼·할 일이 달라지므로(업데이트/마무리/다시 확인) 동작을
        # 나열하지 않고 화면의 실제 위치만 가리킨다 — bridge.py 안내문과 같은 규칙.
        parts.append(
            f"학생 안내 옮기지 못함 {update_blocked_notices}건 · "
            "출결 기능 확인 필요 (출결 탭 위쪽의 한 줄 안내)"
        )
    if report.duplicates:
        parts.append(f"기존 항목 {len(report.duplicates)}건")
    other_failures = len(report.failures) - blocked_notices - update_blocked_notices
    if other_failures:
        parts.append(f"실패 {other_failures}건")
    return " · ".join(parts) if parts else "만들 항목 없음"


def _notice_created_note(report: ExecutionReport) -> str:
    created = sum(1 for row in report.results if row.action.kind == "notice" and row.status == "created")
    if not created:
        return ""
    return "\n" + NOTICE_QUEUED_NOTE


def _notice_blocked_note(report: ExecutionReport) -> str:
    count = sum(
        row.action.kind == "notice"
        and row.status == "failed"
        and "처음 설정 필요" in row.detail
        for row in report.results
    )
    update_count = sum(
        row.action.kind == "notice"
        and row.status == "failed"
        and "출결 기능" in row.detail
        and ("확인" in row.detail or "업데이트" in row.detail)
        for row in report.results
    )
    notes = []
    if count:
        notes.append(
            f"학생 안내 {count}건은 학생 안내표가 준비되지 않아 옮기지 못했어요 · 처음 설정 필요."
        )
    if update_count:
        notes.append(
            f"학생 안내 {update_count}건은 학생 안내표의 출결 기능을 먼저 확인하거나 업데이트해야 옮길 수 있어요."
        )
    return ("\n" + " ".join(notes)) if notes else ""


def _account_blocked_note(report: ExecutionReport) -> str:
    if any("처음 준비하던 Google 계정" in row.detail for row in report.failures):
        return "\n처음 준비하던 Google 계정으로 다시 로그인해 주세요."
    return ""


@_account_work
def run_capture_flow(
    context: CaptureContext,
    config_dir: Path,
    bridge_settings,
    gemini_transport=None,
    now: datetime | None = None,
    record=None,
    progress=None,
    *,
    attachment_link_ready: bool = True,
    attachment_link_failure: str = "",
    ai_wait_ok: bool = False,
    background_send: int = 0,
    _operation_locked: bool = False,
) -> FlowResult:
    """ai_wait_ok: the caller (the helper) sends a busy analysis again later (AI-RETRY-01).
    background_send: 1..AI_WAIT_SENDS for such a later send (one send, no quick cycles)."""
    config_dir = Path(config_dir)
    now = now or datetime.now(KOREA_TIME)

    if record is None:
        try:
            record = parse_clipboard_message(context.clipboard_text, context.clipboard_html, now)
        except ValueError:
            return _finish(
                config_dir,
                FlowResult(
                    False,
                    "parse",
                    "읽을 메시지를 찾지 못했습니다. 브리티 대화방에 메시지가 보이게 한 뒤 단축키를 다시 눌러 주세요.",
                ),
                "",
                summary="메시지를 읽지 못함",
                progress=progress,
            )

    if not _operation_locked:
        try:
            record = settle_note(config_dir, record)
            with message_operation_lock(
                paths.bridge_state_dir(config_dir), record.source_hash
            ):
                return run_capture_flow(
                    context,
                    config_dir,
                    bridge_settings,
                    gemini_transport=gemini_transport,
                    now=now,
                    record=record,
                    progress=progress,
                    attachment_link_ready=attachment_link_ready,
                    attachment_link_failure=attachment_link_failure,
                    ai_wait_ok=ai_wait_ok,
                    background_send=background_send,
                    _operation_locked=True,
                )
        except MessageOperationBusy:
            return FlowResult(
                False,
                "execute",
                "이 메시지는 다른 창에서 처리 중입니다. 현재 처리가 끝날 때까지 기다려 주세요.",
            )

    attachment_count = max(0, int(getattr(record, "attachment_count", 0) or 0))
    attachment_names = tuple(getattr(record, "local_attachment_names", ()) or ())
    attachment_analyzed_names, attachment_skipped_names = _split_attachment_names(record)
    attachment_unread_names = tuple(getattr(record, "unread_attachment_names", ()) or ())
    # What read each file (ATT-OFFICE-01): to the record and the log only.
    attachment_reads = tuple(getattr(record, "attachment_reads", ()) or ())
    attachment_read_methods = tuple(str(read[0]) for read in attachment_reads)
    attachment_read_steps = tuple(str(step or "") for step in getattr(record, "attachment_read_steps", ()) or ())
    _log_attachment_reads(config_dir, record.source_hash, attachment_names, attachment_reads)
    identity = message_identity(record)
    state_dir = paths.bridge_state_dir(config_dir)
    session = account_sessions.read_state(config_dir)
    existing = message_archive.load(state_dir, record.source_hash)
    if session.get("managed") and existing is not None and existing.get("account_owner") != session.get("account"):
        return FlowResult(False, "retry", "이 메시지를 저장한 계정을 확인하지 못해 다시 보내지 않았어요. 기존 기록은 그대로 남겨 두었습니다.")
    message_archive.begin(
        state_dir,
        record,
        getattr(bridge_settings, "brity_download_dir", ""),
    )
    if session.get("managed") and existing is None:
        document = message_archive.load(state_dir, record.source_hash)
        if document is None:
            return FlowResult(False, "retry", "메시지와 사용 계정을 저장하지 못했어요. 저장 폴더를 확인해 주세요.")
        document["account_owner"] = session["account"]
        atomic_io.atomic_write_text(message_archive.message_path(state_dir, record.source_hash), json.dumps(document, ensure_ascii=False, indent=2) + "\n")
    recovery_state = message_archive.recovery_state(state_dir, record.source_hash)
    if not recovery_state:
        initial_attempt_counts = {}
        screen_attempt_count = int(getattr(record, "screen_attempt_count", 0) or 0)
        attachment_attempt_count = int(
            getattr(record, "attachment_attempt_count", 0) or 0
        )
        if 0 < screen_attempt_count <= 3:
            initial_attempt_counts["screen"] = screen_attempt_count
        if 0 < attachment_attempt_count <= 3:
            initial_attempt_counts["attachment"] = attachment_attempt_count
        if not message_archive.save_recovery_stage(
            state_dir,
            record.source_hash,
            "attachments_ready",
            attempt_counts=initial_attempt_counts,
        ):
            return _finish(
                config_dir,
                FlowResult(
                    False,
                    "attachment",
                    "읽은 메시지와 첨부파일 상태를 안전하게 저장하지 못해 멈췄습니다.",
                ),
                record.source_hash,
                summary="읽은 내용 저장 실패",
                progress=progress,
                attachment_count=attachment_count,
                identity=identity,
                attachment_names=attachment_names,
                attachment_analyzed_names=attachment_analyzed_names,
                attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
                attachment_read_methods=attachment_read_methods,
                attachment_link_status="not-registered" if attachment_names else "",
            )
        recovery_state = message_archive.recovery_state(state_dir, record.source_hash)
    run = _new_run()
    if any(attachment_read_steps):
        run["attachment_read_steps"] = list(attachment_read_steps)
    attempt_counts = dict(recovery_state.get("attempt_counts") or {})
    run["attempt_counts"] = attempt_counts
    cloud_rows = None  # what happened to the files of this message in Google Drive (DRIVE-ATT-01)
    outbox_client = None
    history = HistoryStore(paths.history_path(config_dir))
    history.load()
    try:
        history.require_usable(record.source_hash)
    except HistoryUnavailableError as error:
        return _finish(
            config_dir, FlowResult(False, "execute", str(error)),
            record.source_hash, summary="중복 방지 기록 확인 실패", progress=progress,
            attachment_count=attachment_count, identity=identity, retry="",
            attachment_names=attachment_names,
            attachment_analyzed_names=attachment_analyzed_names,
            attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
            attachment_read_methods=attachment_read_methods,
            run=run,
        )
    if history.is_completed(record.source_hash):
        # BRITY-TABLE-01: the same note read again. Nothing is registered or analysed; a record
        # saved before tables (or any formatting) were read gets the body structure of this read
        # for the 원문 tab and the outline (display only: plain_text, source_hash and the registration stay).
        try:
            reread = message_archive.add_table_structure(state_dir, record.source_hash, getattr(record, "formatted_body", None))
        except Exception:  # noqa: BLE001 - a display field never changes the duplicate answer
            reread = False
        original = capture_store.latest_successful_done(
            state_dir, record.source_hash
        )

        # The attachment state is the one of the run that registered the note, all of it (an empty
        # list too): mixing in this press's own reading told "read" and "left out" of one file at once.
        def told(field: str, now: tuple) -> tuple:
            if original is None:
                return now
            value = original.get(field)
            return tuple(str(name) for name in value) if isinstance(value, (list, tuple)) else ()

        names_then = told("attachment_names", attachment_names)
        return _finish(
            config_dir,
            FlowResult(True, "duplicate", DUPLICATE_REREAD_MESSAGE if reread else DUPLICATE_SAME_MESSAGE),
            record.source_hash,
            summary="이미 등록한 메시지 (건너뜀)",
            items=list((original or {}).get("items") or []),
            progress=progress,
            attachment_count=int((original or {}).get("attachment_count") or 0) if original is not None else attachment_count,
            identity=identity,
            original_when=str((original or {}).get("when", "")),
            attachment_names=names_then,
            attachment_analyzed_names=told("attachment_analyzed_names", attachment_analyzed_names),
            attachment_skipped_names=told("attachment_skipped_names", attachment_skipped_names),
            attachment_unread_names=told("attachment_unread_names", attachment_unread_names),
            attachment_read_methods=_recorded_read_methods(original, names_then) if original is not None else attachment_read_methods,
            attachment_link_status=str((original or {}).get("attachment_link_status", "")),
            attachment_link_detail=str((original or {}).get("attachment_link_detail", "")),
            run=run,
            outputs_off=(original or {}).get("outputs_off"),
        )

    if progress is not None:
        progress("analyze")

    profile = _load_profile(config_dir)
    if profile is None:
        return _finish(
            config_dir,
            FlowResult(
                False,
                "profile",
                "내 정보가 없습니다. Teacher Manager 처음 시작 설정을 먼저 끝내 주세요.",
            ),
            record.source_hash,
            summary="개인 설정이 없음",
            progress=progress,
            attachment_count=attachment_count,
            identity=identity,
            attachment_names=attachment_names,
            attachment_analyzed_names=attachment_analyzed_names,
            attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
            attachment_read_methods=attachment_read_methods,
            attachment_link_status="not-registered" if attachment_names else "",
            run=run,
        )

    run["profile_snapshot"] = _profile_snapshot(profile)
    # HOTKEY-OUT-01: what this press makes. A press that resumes saved content keeps what was
    # checked then (C7); the off kinds recorded with it are the ones of the run that checked it.
    homeroom_on = bool((profile.get("homeroom") or {}).get("enabled"))
    outputs = hotkey_outputs(bridge_settings, homeroom_on)
    outputs_off = hotkey_outputs_off(bridge_settings, homeroom_on)
    notice_sheet_id, notice_unavailable_message = _load_notice_sheet(config_dir)
    saved_rows = recovery_state.get("checked_actions")
    saved_actions = _actions_from_rows(saved_rows, notice_sheet_id)
    saved_proposal = recovery_state.get("proposal")
    can_resume_checked = (
        recovery_state.get("stage")
        in {"proposal_checked", "google_registering", "google_partial", "google_complete"}
        and isinstance(saved_proposal, dict)
        and saved_proposal.get("source_hash") == record.source_hash
        and isinstance(saved_rows, list)
        and len(saved_actions) == len(saved_rows)
    )

    if can_resume_checked:
        proposal = dict(saved_proposal)
        actions = saved_actions  # the saved payloads already carry the Drive files
        cloud_rows = drive_attachments.clean_rows(recovery_state.get("attachment_uploads"))
        # DRIVE-ALWAYS-01: a press of a message with nothing to register whose files never went to Drive
        # (handled before the files of such a message were uploaded) uploads them now, with the switch on.
        never_uploaded = cloud_rows is None and not actions and _drive_files_on(bridge_settings)
        if cloud_rows is not None or never_uploaded:
            # What is settled is kept; a file for which nothing was sent is tried again and an unknown
            # result is read again. The checkpoint keeps its stage, and the payloads take the Drive files
            # only while nothing was handed over yet.
            actions, resumed_rows, outbox_client = _with_drive_attachments(
                config_dir, bridge_settings, record, actions, recovery_state, attempt_counts, progress,
                stage=str(recovery_state.get("stage") or "proposal_checked"),
                fixed=_registration_handed_over(config_dir, record.source_hash),
            )
            if resumed_rows is not None:
                cloud_rows = resumed_rows
        run["analysis_input_text"] = str(
            recovery_state.get("analysis_input_text") or ""
        )
        run["proposal"] = proposal
        run["checked_actions"] = _checked_action_rows(actions)
        saved_off = recovery_state.get("outputs_off")
        outputs_off = [str(kind) for kind in saved_off] if isinstance(saved_off, list) else []
    elif not any(outputs.values()):
        # Nothing to register: no analysis request, no checkpoint and no duplicate record, so the
        # same note is registered normally once the teacher turns a kind on.
        run["outputs_off"] = list(outputs_off)
        # DRIVE-ALWAYS-01: the files still go to Drive while the Drive switch is on. The upload keeps only
        # its own rows; it is no checkpoint a later registration resumes from.
        if _drive_files_on(bridge_settings):
            _actions, cloud_rows, _client = _with_drive_attachments(
                config_dir, bridge_settings, record, [], recovery_state, attempt_counts, progress
            )
        elif attachment_names:
            run["drive_files_off"] = True
        return _finish(
            config_dir,
            FlowResult(True, "done", _with_cloud_note(OUTPUTS_ALL_OFF_MESSAGE, cloud_rows)),
            record.source_hash,
            detail="outputs=all-off",
            summary=OUTPUTS_ALL_OFF_SUMMARY,
            progress=progress,
            attachment_count=attachment_count,
            identity=identity,
            attachment_names=attachment_names,
            attachment_analyzed_names=attachment_analyzed_names,
            attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
            attachment_read_methods=attachment_read_methods,
            attachment_link_status="no-calendar" if attachment_names else "",
            run=run,
            outputs_off=outputs_off,
            outputs_all_off=True,
            **_cloud_fields(cloud_rows),
        )
    elif _ai_off(bridge_settings, config_dir, fetch=True):
        # AI-OFF-01: as the all-off branch above: no analysis request, no checkpoint and no duplicate record.
        run["outputs_off"] = list(outputs_off)
        if _drive_files_on(bridge_settings):
            _actions, cloud_rows, _client = _with_drive_attachments(
                config_dir, bridge_settings, record, [], recovery_state, attempt_counts, progress
            )
        elif attachment_names:
            run["drive_files_off"] = True
        return _finish(
            config_dir,
            FlowResult(True, "done", _with_cloud_note(AI_OFF_MESSAGE, cloud_rows), reason=AI_OFF_REASON),
            record.source_hash,
            detail="ai=off",
            summary=AI_OFF_SUMMARY,
            progress=progress,
            attachment_count=attachment_count,
            identity=identity,
            attachment_names=attachment_names,
            attachment_analyzed_names=attachment_analyzed_names,
            attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
            attachment_read_methods=attachment_read_methods,
            attachment_link_status="no-calendar" if attachment_names else "",
            run=run,
            outputs_off=outputs_off,
            ai_off=True,
            **_cloud_fields(cloud_rows),
        )
    else:
        run["outputs_off"] = list(outputs_off)
        saved_summary_chunks = [
            dict(row)
            for row in (recovery_state.get("summary_chunks") or ())
            if isinstance(row, dict)
        ]

        def remember_analysis_text(text: str) -> None:
            run["analysis_input_text"] = str(text or "")

        def remember_summary_chunks(rows) -> None:
            saved_summary_chunks[:] = [dict(row) for row in rows]
            message_archive.save_recovery_stage(
                state_dir,
                record.source_hash,
                "gemini_analyzing",
                attempt_counts=attempt_counts,
                summary_chunks=saved_summary_chunks,
            )

        def remember_gemini_attempt(attempt_count: int, _reason: str) -> None:
            attempt_counts["gemini"] = attempt_count
            message_archive.save_recovery_stage(
                state_dir,
                record.source_hash,
                "gemini_analyzing",
                attempt_counts=attempt_counts,
                summary_chunks=saved_summary_chunks,
            )

        ai_company = normalize_ai_provider(getattr(bridge_settings, "ai_provider", "gemini"))

        def remember_ai_meta(meta: dict) -> None:
            nonlocal attachment_analyzed_names, attachment_skipped_names
            run["analysis_ai"] = dict(meta)
            # AI-CLI-01: a picture or scanned page the teacher's program was not handed was not
            # read. It is shown as skipped; the message and its other files go on.
            not_read = [name for name in meta.get("attachments_not_read") or () if name in attachment_analyzed_names]
            if not_read:
                attachment_analyzed_names = tuple(name for name in attachment_analyzed_names if name not in not_read)
                attachment_skipped_names = (*attachment_skipped_names, *not_read)
            # AI-SHOWN-01: one line per analysis names the company and the model sent (codes only).
            ai_words = (f"provider={ai_provider.safe_code(meta.get('provider')) or '-'} "
                        f"model={ai_provider.safe_code(meta.get('model')) or '-'} "
                        f"served={ai_provider.safe_code(meta.get('served_model')) or '-'}")
            if meta.get("cli") and meta.get("secs") is not None:
                try:
                    from brity_bridge import ai_cli

                    status_log.append_log(
                        paths.logs_dir(config_dir), True, "gemini", record.source_hash,
                        f"{ai_words} cli={ai_provider.safe_code(meta.get('cli'))} ver={ai_provider.safe_code(meta.get('cli_version')) or '-'} "
                        f"secs={float(meta['secs']):.1f}" + ai_cli.version_tag(ai_company, meta.get("cli_version")),
                    )
                except (OSError, ValueError, TypeError):
                    pass  # a log line never stops the message
            elif not meta.get("cli"):
                try:
                    status_log.append_log(paths.logs_dir(config_dir), True, "gemini", record.source_hash, ai_words)
                except (OSError, ValueError, TypeError):
                    pass

        def show_ai(provider: str, sent_model: str) -> None:
            # AI-SHOWN-01: the progress shows the AI and the model this request is sent with.
            run["analysis_ai_label"] = ai_provider.ai_label(provider, sent_model)
            if progress is not None:
                progress("analyze", run["analysis_ai_label"])

        def save_default_effort(provider: str, model: str) -> None:
            # The model refused the chosen effort: the next note must not send it first.
            try:
                record_effort_dropped(paths.settings_path(config_dir), provider, model)
            except Exception:  # noqa: BLE001 - a failed save must not stop this analysis
                pass

        # NOTE-AI-KEYS-01: Gemini goes through the server's 등록 key while the server holds one; NOTE_AI_OFF (no key
        # there now) sends it once more with this PC's own key, as before.
        note_server = (note_ai_server.sender(config_dir, "register", getattr(bridge_settings, "gemini_api_key", ""))
                       if ai_company == "gemini" else None)
        try:
            for server in ((note_server, None) if note_server is not None else (None,)):
                try:
                    proposal = run_gemini_analysis_with_recovery(
                        record,
                        {**profile, "hotkey_outputs": dict(outputs)} if outputs_off else profile,
                        bridge_settings,
                        paths.skill_root(),
                        transport=gemini_transport,
                        now=now,
                        on_analysis_text=remember_analysis_text,
                        on_attempt=remember_gemini_attempt,
                        summary_chunks=saved_summary_chunks,
                        on_summary_chunks=remember_summary_chunks,
                        known_models=ai_provider.cached_model_ids(paths.settings_path(config_dir), ai_company),
                        on_ai_meta=remember_ai_meta,
                        on_effort_dropped=save_default_effort,
                        on_ai_start=show_ai,
                        server_transport=server,
                        **({"cycles": (0.0,)} if background_send else {}),
                    )
                    break
                except note_ai_server.NoteAiOff:
                    continue
        except AnalysisError as error:
            attempt_counts["gemini"] = min(3, max(0, int(error.attempt_count or 0)))
            message_archive.save_recovery_stage(
                state_dir,
                record.source_hash,
                "gemini_failed",
                attempt_counts=attempt_counts,
                analysis_input_text=run["analysis_input_text"],
                summary_chunks=saved_summary_chunks,
            )
            message = analysis_failure_message(
                error.reason, ai_company,
                getattr(bridge_settings, f"{ai_company}_model", ""), error.detail,
            )
            # AI-RETRY-01: a busy server is not the end; the helper sends it again (not the teacher's own
            # program: CLI_PROVIDERS never get these reasons). The last background send ends as before.
            wait_next = 0
            waitable = AI_WAIT_REASONS | (AI_WAIT_GEMINI_REASONS if ai_company == "gemini" else frozenset())
            # NOTE-AI-KEYS-01: a send through the server whose answer was lost is not sent again by itself (C7).
            if (str(error.reason or "") in waitable and ai_company not in CLI_PROVIDERS
                    and error.detail != "NoteAiNoAnswer"):
                if background_send and background_send < AI_WAIT_SENDS:
                    wait_next = background_send + 1
                elif not background_send and ai_wait_ok:
                    wait_next = 1
            if wait_next:
                message = ai_wait_text(wait_next)
            return _finish(
                config_dir,
                FlowResult(False, "gemini", message, reason=str(error.reason or ""), ai_wait_next=wait_next),
                record.source_hash,
                detail=f"{error.reason}; attempts={error.attempt_count}"
                       + (f"; background={background_send}/{AI_WAIT_SENDS}" if background_send else "")
                       + (f"; ai-wait-next={wait_next}" if wait_next else ""),
                summary=AI_WAIT_SUMMARY if wait_next else "분석 실패",
                ai_wait_next=wait_next,
                progress=progress,
                attachment_count=attachment_count,
                identity=identity,
                retry="",
                attachment_names=attachment_names,
                attachment_analyzed_names=attachment_analyzed_names,
                attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
                attachment_read_methods=attachment_read_methods,
                attachment_link_status="not-registered" if attachment_names else "",
                run=run,
            )

        # CHAT-IMAGE-01 (owner 2026-11-25): the registration makes no student notice any more; the notice
        # to students and parents comes from the note's 종합 정리. A key an AI still returns is dropped here.
        proposal = {**proposal, "student_notices": []}
        run["proposal"] = proposal
        try:
            # HOTKEY-OUT-01: the choice is applied here, before anything is saved or handed over.
            # A calendar that is off needs no ID; work events still feed the work Tasks copies.
            actions = check_proposal(
                filter_proposal(proposal, outputs) if outputs_off else proposal,
                profile, notice_sheet_id=notice_sheet_id, today=now.date(),
                unused_targets=tuple(kind for kind in ("work_calendar", "school_calendar") if not outputs[kind]),
            )
            # PERIOD-STATED-01: before the Tasks copies are made, so the event and its task keep one title.
            actions = drop_unstated_period_suffix(actions, record.plain_text, record.sent_at,
                                                  str((profile.get("teacher") or {}).get("work_end") or ""))
            if outputs["work_tasks"]:
                actions = add_work_task_copies(actions, profile, list_required=not outputs["work_calendar"])
            actions = drop_unused_events(actions, outputs)
            # REG-DUPKEY-01: same day, same title, another time: a key of its own, before anything is saved.
            actions = split_same_key_events(actions)
            if getattr(record, "source", "") == note_merge.MERGE_SOURCE:
                # NOTE-MERGE-01: before anything is saved or handed over, so the saved rows carry these keys.
                actions = note_merge.own_keys(actions, record.source_hash)
            actions = _remove_calendar_time_lines(actions)
            actions = add_local_attachment_links(
                actions, record.local_attachment_names, record.source_hash
            )
            actions = _add_calendar_registration_time(actions, now)
            # Last, after every step that can still stop this message with a check error, so that no
            # file is uploaded for a message that is then not registered. It comes after the local link
            # block (which clears the attachments field) and before the payloads are saved: the outbox
            # entry is fixed at its first enqueue, so the Drive files must be in it now.
            # HOTKEY-OUT-01 (2026-11-25): with the Drive switch off nothing is uploaded for a new registration.
            if getattr(bridge_settings, "out_drive_files", True) is not False:
                actions, cloud_rows, outbox_client = _with_drive_attachments(
                    config_dir, bridge_settings, record, actions, recovery_state, attempt_counts, progress
                )
            else:   # DRIVE-LINK-01: nothing goes to Drive, so every file is marked as opening on this PC only
                actions = relink_attachment_block(actions, record.local_attachment_names, record.source_hash, {})
                if attachment_names:
                    run["drive_files_off"] = True   # the message window names this as the reason (DRIVE-ALWAYS-01)
            run["checked_actions"] = _checked_action_rows(actions)
        except CheckError as error:
            due_problem = any("due 형식" in problem for problem in error.problems)
            run["check_problems"] = list(error.problems)
            if due_problem:
                message = capture_store.CHECK_DUE_REASON
                summary = capture_store.CHECK_DUE_SUMMARY
                detail = "할 일 날짜 확인 실패"
            else:
                message = capture_store.CHECK_GENERIC_REASON
                summary = capture_store.CHECK_GENERIC_SUMMARY
                detail = "등록 내용 확인 실패"
            return _finish(
                config_dir,
                FlowResult(False, "check", message),
                record.source_hash,
                detail=detail,
                summary=summary,
                progress=progress,
                attachment_count=attachment_count,
                identity=identity,
                retry=RETRY_MESSAGE,
                attachment_names=attachment_names,
                attachment_analyzed_names=attachment_analyzed_names,
                attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
                attachment_read_methods=attachment_read_methods,
                attachment_link_status="not-registered" if attachment_names else "",
                run=run,
                **_cloud_fields(cloud_rows),
            )

        if not actions and outputs_off and has_switched_off_items(proposal, outputs_off):
            # Everything this note would have made is of a kind that is turned off. Nothing was
            # handed over, so no checkpoint is kept: a later press with the kind on analyses again.
            # A proposal that was empty to begin with takes the ordinary actions=0 path below.
            return _finish(
                config_dir,
                FlowResult(True, "done", _with_cloud_note(OUTPUTS_NOTHING_LEFT_MESSAGE, cloud_rows)),
                record.source_hash,
                detail="actions=0 outputs-off",
                summary=OUTPUTS_NOTHING_LEFT_SUMMARY,
                progress=progress,
                attachment_count=attachment_count,
                identity=identity,
                attachment_names=attachment_names,
                attachment_analyzed_names=attachment_analyzed_names,
                attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
                attachment_read_methods=attachment_read_methods,
                attachment_link_status="no-calendar" if attachment_names else "",
                run=run,
                outputs_off=outputs_off,
                **_cloud_fields(cloud_rows),
            )

        if not message_archive.save_recovery_stage(
            state_dir,
            record.source_hash,
            "proposal_checked",
            attempt_counts=attempt_counts,
            analysis_input_text=run["analysis_input_text"],
            summary_chunks=saved_summary_chunks,
            proposal=proposal,
            checked_actions=run["checked_actions"],
            outputs_off=list(outputs_off),
        ):
            return _finish(
                config_dir,
                FlowResult(
                    False,
                    "check",
                    "확인한 등록 내용을 안전하게 저장하지 못해 Google 등록 전에 멈췄습니다.",
                ),
                record.source_hash,
                detail="proposal checkpoint failed",
                summary="등록 내용 저장 실패",
                progress=progress,
                attachment_count=attachment_count,
                identity=identity,
                attachment_names=attachment_names,
                attachment_analyzed_names=attachment_analyzed_names,
                attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
                attachment_read_methods=attachment_read_methods,
                attachment_link_status="not-registered" if attachment_names else "",
                run=run,
                **_cloud_fields(cloud_rows),
            )

    if not actions:
        message_archive.save_recovery_stage(
            state_dir,
            record.source_hash,
            "google_complete",
            proposal=proposal,
            checked_actions=run["checked_actions"],
            google_results=[],
        )
        result = FlowResult(True, "done", _with_cloud_note("등록할 일정이나 할 일이 없는 메시지입니다.", cloud_rows))
        return _finish(
            config_dir, result, record.source_hash, detail="actions=0",
            summary="등록할 일정이 없는 메시지", progress=progress,
            attachment_count=attachment_count,
            identity=identity,
            attachment_names=attachment_names,
            attachment_analyzed_names=attachment_analyzed_names,
            attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
            attachment_read_methods=attachment_read_methods,
            attachment_link_status="no-calendar" if attachment_names else "",
            run=run,
            outputs_off=outputs_off,
            **_cloud_fields(cloud_rows),
        )

    if progress is not None:
        progress("register")

    if not message_archive.save_recovery_stage(
        state_dir,
        record.source_hash,
        "google_registering",
        proposal=proposal,
        checked_actions=run["checked_actions"],
    ):
        return _finish(
            config_dir,
            FlowResult(
                False,
                "execute",
                "등록할 내용을 안전하게 저장하지 못해 Google에 쓰기 전에 멈췄습니다.",
            ),
            record.source_hash,
            detail="google checkpoint failed",
            summary="Google 등록 준비 저장 실패",
            progress=progress,
            attachment_count=attachment_count,
            identity=identity,
            attachment_names=attachment_names,
            attachment_analyzed_names=attachment_analyzed_names,
            attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
            attachment_read_methods=attachment_read_methods,
            attachment_link_status="not-registered" if attachment_names else "",
            run=run,
            **_cloud_fields(cloud_rows),
        )

    report = execute_outbox(config_dir, actions, history, record.source_hash, now, client=outbox_client)
    summary = _summarize_report(report)
    items = _items_from_report(report, profile)
    run["created"] = _created_rows(report)
    cloud = _cloud_fields(cloud_rows, _files_on_every_event(report, cloud_rows))
    message_archive.save_recovery_stage(
        state_dir,
        record.source_hash,
        "google_complete" if report.all_done else "google_partial",
        proposal=proposal,
        checked_actions=run["checked_actions"],
        google_results=run["created"],
    )
    notice_note = _notice_created_note(report)
    blocked_note = _notice_blocked_note(report)
    account_note = _account_blocked_note(report)
    if report.all_done:
        try:
            history.mark_completed(record.source_hash)
            history.save()
        except Exception:
            pass  # 항목별 중복 방지 기록은 이미 저장됐으므로 사용자 결과를 뒤집지 않는다
        if report.created:
            message = f"새로 등록했습니다 ({summary})."
        elif report.duplicates:
            message = (
                f"이미 등록된 항목 {len(report.duplicates)}건을 확인해 "
                "새로 만들지 않았습니다."
            )
        else:
            message = "새로 만들 항목이 없었습니다."
        link_status = _attachment_link_status(
            attachment_names, report, link_ready=attachment_link_ready
        )
        link_detail = ""
        if link_status == "helper-unavailable":
            link_detail = (
                ATTACHMENT_HELPER_PORT_MESSAGE
                if "다른 프로그램" in str(attachment_link_failure or "")
                else ATTACHMENT_HELPER_FAILURE_MESSAGE
            )
        # The Drive sentence joins the result toast. A server without the upload routes leaves the toast as it
        # was. It says the files are on the event only when every Drive file of the message was handed over
        # with every calendar item and every item answered that they are on the event.
        cloud_note = drive_attachments.toast_note(cloud_rows, _files_on_every_event(report, cloud_rows))
        result = FlowResult(
            True,
            "done",
            message + notice_note + blocked_note + account_note
            + (("\n" + link_detail) if link_detail else "")
            + (("\n" + cloud_note) if cloud_note else ""),
            report=report,
        )
        return _finish(
            config_dir, result, record.source_hash, detail=summary,
            summary=summary, items=items, progress=progress,
            attachment_count=attachment_count,
            identity=identity,
            attachment_names=attachment_names,
            attachment_analyzed_names=attachment_analyzed_names,
            attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
            attachment_read_methods=attachment_read_methods,
            attachment_link_status=link_status,
            attachment_link_detail=link_detail,
            run=run,
            outputs_off=outputs_off,
            **cloud,
        )

    retry_blocked = any(
        not getattr(row, "retry_allowed", True) for row in report.failures
    )
    preparation_failed = bool(report.failures) and all(
        "등록 준비를 안전하게 저장하지 못했습니다" in str(row.detail or "")
        for row in report.failures
    )
    if preparation_failed:
        message = (
            f"등록 준비를 안전하게 저장하지 못했습니다 ({summary}). "
            "Google에 쓰기 전에 멈췄습니다."
        )
    elif retry_blocked:
        failure_lead = "일부만 처리됐습니다" if report.created or report.duplicates else "등록 결과를 확인하지 못했습니다"
        message = (
            f"{failure_lead} ({summary}). "
            + RESULT_RECORD_FAILURE_DETAIL
        )
    else:
        failure_lead = "일부만 처리됐습니다" if report.created or report.duplicates else "처리하지 못했습니다"
        message = (
            f"{failure_lead} ({summary}). 같은 메시지에서 다시 실행하면 실패한 항목만 다시 시도합니다."
        )
    result = FlowResult(
        False,
        "execute",
        message + notice_note + blocked_note + account_note,
        report=report,
    )
    return _finish(
        config_dir, result, record.source_hash, detail=summary,
        summary=summary, items=items, progress=progress,
        attachment_count=attachment_count,
        identity=identity,
        retry="" if retry_blocked else RETRY_MESSAGE,
        attachment_names=attachment_names,
        attachment_analyzed_names=attachment_analyzed_names,
        attachment_skipped_names=attachment_skipped_names, attachment_unread_names=attachment_unread_names,
        attachment_read_methods=attachment_read_methods,
        attachment_link_status=_attachment_link_status(
            attachment_names, report, link_ready=attachment_link_ready
        ),
        run=run,
        outputs_off=outputs_off,
        **cloud,
    )
