"""Read-only views for the Home board of captured messages (owner 2026-11-20).

One board row per message, and for an opened message everything one hotkey press produced:
the text read from the screen, what was registered where and when, and each result.

Only this PC's own records of the signed-in account are read. Nothing here writes a record,
calls a server or an AI, or logs a body (R17). Saved rows are never rewritten: every label
and sentence for the screen is made here, at display time.
"""
from __future__ import annotations

import json
import os
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from brity_bridge import (
    account_sessions, analysis_retry, capture_store, component_lock, drive_attachments, message_archive, note_drive, note_merge, note_restore, outbox,
    paths, pipeline, reg_reason, reregister, structure_summary,
)
from brity_bridge.message_operation import MessageOperationBusy, message_operation_lock
from brity_bridge.screen_read import format_href, stored_tables

KST = timezone(timedelta(hours=9))
_WEEKDAYS = "월화수목금토일"
_SOURCE_HASH_RE = re.compile(r"^[0-9a-f]{64}$")
# NOTE-LOCK-READ-01 (LOCK/PEND, C6): the opened note's read waits for the note's lock. Another read (the board
# behind the window, the notices, a second read of this window) holds it for one read only, so a read that
# merely waited never makes the note "busy".
DETAIL_LOCK_WAIT = 2.0
_KIND_ORDER = {"calendar": 0, "task": 1, "notice": 2}
_KIND_LABELS = {"calendar": "캘린더", "task": "할 일", "notice": "학생 안내"}
_TARGET_ID_FIELDS = {
    "work_calendar": "work_calendar_id",
    "school_calendar": "school_calendar_id",
    "work_tasks": "work_tasks_id",
    "homeroom_tasks": "homeroom_tasks_id",
}
# SKILL.md: a work-calendar title carries "{emoji} {priority}", its description starts with "{emoji} 우선순위: {priority}".
_PRIORITY_RANK = {"Critical": 0, "High": 1, "Medium": 2, "Low": 3}
_PRIORITY_LINE_RE = re.compile(r"우선순위\s*[:：]\s*(Critical|High|Medium|Low)\b")
# The circle marks SKILL.md puts before the priority word: red, orange, yellow, white (with an optional variation selector).
_PRIORITY_MARKS = "".join(chr(code) for code in (0x1F534, 0x1F7E0, 0x1F7E1, 0x26AA))
_PRIORITY_TITLE_RE = re.compile("[" + _PRIORITY_MARKS + "]" + chr(0xFE0F) + "?[ ]*(Critical|High|Medium|Low)(?![A-Za-z])")
_ATTACHMENT_MARK = "[첨부파일:"
_LONG_SUMMARY_MARK = "\n\n[긴 첨부 전체 정리]\n"

_DONE = frozenset({"created", "duplicate"})
_DECIDE = frozenset({"unknown", "needs-decision"})
_REFUSED = frozenset({"rejected", "refused", "not-registered"})
_PERMISSION_CODE = "GOOGLE_PERMISSION_REQUIRED"

NOTICE_PLACE_TEXT = pipeline.NOTICE_QUEUED_NOTE
# NOTES-WIN-01: the [다시 분석] result sentences as earlier versions saved them (reanalyze.py, note_files.py).
_OLD_AGAIN_TEXT = "요약정리를 다시 만들지 못했어요. [다시 분석]을 다시 눌러 주세요."
_AGAIN_TEXT = "요약정리를 다시 만들지 못했어요. [더보기] → [다시 분석]을 다시 눌러 주세요."
_OLD_FILE_TEXTS = tuple((old, old.replace("[다시 분석]", "[더보기] → [다시 분석]")) for old in (
    "첨부파일을 내려받지 못했어요. [다시 분석]을 다시 누르면 멈춘 곳부터 이어서 내려받아요.",
    "Google Drive가 응답하지 않아 첨부파일 내려받기를 멈췄어요. [다시 분석]을 다시 누르면 멈춘 곳부터 이어서 내려받아요.",
    "짧은 시간에 내려받기 요청이 너무 많아 첨부파일 내려받기를 멈췄어요. 잠시 뒤 [다시 분석]을 다시 눌러 주세요.",
))
# Sentences saved by earlier versions name sheet tabs that no longer exist (C11). The saved row stays as it is.
_LEGACY_SENTENCES = (
    (
        "학생 안내는 출석부의 [메신저 개인톡 내용] 또는 [메신저 단체톡 내용]에 대기 상태로 옮겼어요. "
        "아직 학생에게 보내지 않았어요 — 발송 버튼을 누르면 보낼 수 있어요.",
        NOTICE_PLACE_TEXT,
    ),
    # The two buttons of the 등록내역 tab were renamed (owner 2026-12-02); older saved sentences name them.
    (f"[{reregister.OLD_RECORD_TAB}] 탭의 [다시 등록하기]를 다시 눌러 주세요", reregister.BUTTON_GUIDE),
    # NOTES-WIN-01 (owner 2026-12-08): the 도우미 window has menu rows and [더보기] where the note window had tabs and
    # buttons. Saved sentences that name the old places are shown with the new ones.
    (reregister.OLD_BUTTON_GUIDE, reregister.BUTTON_GUIDE),
    (pipeline.OLD_NOTICE_QUEUED_NOTE, NOTICE_PLACE_TEXT),
    (pipeline.OLD_HELPER_NOTICE_QUEUED_NOTE, NOTICE_PLACE_TEXT),   # CHAT-TO-FAMILY-01
    # HOME-CARDS-01: Home has no notes list; the sentence names the 도우미 window's list.
    (pipeline.OLD_RESULT_UNKNOWN_TEXT, pipeline.RESULT_UNKNOWN_TEXT),
    (_OLD_AGAIN_TEXT, _AGAIN_TEXT),
    *_OLD_FILE_TEXTS,
)
_ORIGINAL_MISSING = {
    "missing": "이 기록은 메시지 원문이 저장되지 않았어요.",
    "other-owner": "지금 로그인한 계정으로 저장한 메시지인지 확인하지 못해 원문을 보여 주지 않아요.",
    "busy": "지금 이 메시지를 처리하고 있어요. 처리가 끝난 뒤 다시 열어 주세요.",
}
_WAIT_REASONS = {
    "YEAR_NOT_STARTED": "이번 학년도 출결을 아직 시작하지 않아 넣지 못했어요. 시작하면 자동으로 다시 넣어요.",
    "TEACHER_RATE_LIMIT": "요청이 잠시 많아 미뤘어요. 자동으로 다시 시도해요.",
}
_WAIT_DEFAULT = "아직 등록하지 못했어요. 로그인되어 있으면 자동으로 다시 시도해요."
# REG-DUPKEY-01 (owner 2026-12-07 「그냥 버튼을 싹 없애. 등록하지 못한 이유를 말해달라는거잖아」): a line of the
# 등록내역 list tells its status and its reason and has no button of its own; no sentence names one.
_DECIDE_REASON = "등록 결과를 확인하지 못했어요. Google에 이미 만들어졌을 수 있어요."
# What became of the Drive files of a registered calendar item, as the server answered (DRIVE-ATT-01).
# The item is a normal registered item: this is told next to it and never asked.
_ATTACHMENT_STATE_TEXTS = {
    "attached": "첨부파일 {count}개를 붙였어요",
    "unverified": "첨부파일이 일정에 붙었는지 확인하지 못했어요. Google 캘린더에서 확인해 주세요.",
    "dropped": "Google 캘린더가 첨부파일을 받지 않아 첨부 없이 등록했어요. 파일은 Google Drive에 있어요.",
    "not-added": "이미 있는 일정이라 첨부파일을 새로 붙이지 않았어요. 파일은 Google Drive에 있어요.",
}
# A registered calendar item whose registration was handed over without Drive files, while files of the
# message are in Drive now: they reached Drive after the payload was fixed and are on no event.
_LATE_FILES_TEXT = "첨부파일을 올리기 전에 일정 등록을 시작해서 이 일정에는 붙이지 못했어요. 파일은 Google Drive에 있어요."
_OLD_REASON = "7일이 지나 자동으로 다시 보내지 않아요. 위에서 지금 보낼지 골라 주세요."
# ODF-REASON-01: the OpenDocument formats (office_read.ODF_SUFFIXES), told by their own reason when left out.
_ODF_SUFFIXES = frozenset({".odt", ".ods", ".odp"})
_ANALYSIS_LABELS = {
    "included": "내용을 읽었어요",
    "excluded-unsupported": "읽을 수 없는 형식이라 분석에서 뺐어요",
    # ATT-OFFICE-01: an old Office file this PC could not open. Its content is in nothing that was registered.
    "excluded-unread-here": "이 컴퓨터에서 내용을 읽지 못해 분석에서 뺐어요",
    # IMG-NOT-SENT-01: read here, not handed to the AI. _not_sent_text() says more when the record tells which AI.
    "excluded-not-sent": "그림 내용은 AI에 보내지 못해 분석에서 뺐어요",
    "not-read": "내용을 읽지 않았어요",
}
_LINK_LABELS = {
    "included": "일정 설명에 넣었어요",
    # DRIVE-ATT-01 (2026-11-26): a file on the event as a Drive attachment; the local link opens on this PC only.
    "included-drive": "일정에 파일로 붙였어요",
    "included-local": "일정 설명에 이 컴퓨터에서만 열리는 링크를 넣었어요",
    "no-calendar": "넣을 일정이 없었어요",
    "not-registered": "등록이 멈춰 일정에 넣지 않았어요",
    "not-confirmed": "일정에 넣었는지 확인하지 못했어요",
}
# What happened to one file in the teacher's own Google Drive (DRIVE-ATT-01). A record made before
# this feature, or a message with no calendar item, has no state and the cell stays empty.
_CLOUD_LABELS = {
    "uploaded": "Google Drive에 올렸어요",
    "reused": "이미 Google Drive에 있던 파일이에요",
    "same": "같은 내용의 파일이라 한 번만 올렸어요",
    "permission": "권한이 없어 올리지 못했어요",
    "storage-full": "저장 공간이 부족해 올리지 못했어요",
    "unknown": "올라갔는지 확인하지 못했어요",
    "mismatch": "올라간 파일이 원래 파일과 달라 일정에 붙이지 않았어요",
    "unreached": "Google Drive에 연결하지 못해 올리지 못했어요",
    "no-answer": "Google Drive에서 응답이 없어 올리지 않았어요",
    "refused": "Google Drive가 요청을 받지 않아 올리지 않았어요",
    "file-refused": "Google Drive가 이 파일을 받지 않아 올리지 않았어요",
    "no-session": "Google Drive에서 올리기를 시작하지 못해 올리지 않았어요",
    "folder-busy": "Google Drive 폴더를 만드는 중이라 이번에는 올리지 않았어요",
    "folder-unknown": "Google Drive 폴더가 만들어졌는지 확인하지 못해 이번에는 올리지 않았어요",
    "folder-unavailable": "Google Drive 폴더를 쓸 수 없어 올리지 않았어요",
    "server-slow": "서버에서 시간이 모자라 이번에는 올리지 않았어요",
    "server-fault": "서버에서 처리하지 못해 올리지 않았어요",
    "failed": "올리지 못했어요",
    "busy": "앞서 올린 결과를 확인하지 못해 올리지 않았어요",
    "prepared": "조금 전에 이 파일을 올리려던 준비가 남아 있어 이번에는 올리지 않았어요",
    "result-unknown": "앞서 올린 결과를 확인하지 못해 이번에는 올리지 않았어요",
    "rate": "Google Drive 요청 한도에 걸려 이번에는 올리지 않았어요",
    "quota": "정해진 시간 안에 올릴 수 있는 파일 수를 넘어 이번에는 올리지 않았어요",
    "request-limit": "짧은 시간에 요청이 많아 이번에는 올리지 않았어요",
    "slow": "시간이 오래 걸려 올리지 않았어요",
    "not-supported": "서버에서 아직 쓸 수 없어 올리지 않았어요",
    "signed-out": "로그인되어 있지 않아 올리지 않았어요",
    "too-large": "50MB를 넘어 올리지 않았어요",
    "over-limit": "25개를 넘어 올리지 않았어요",
    "blocked": "실행 파일 형식이라 올리지 않았어요",
    "empty": "내용이 없는 파일이라 올리지 않았어요",
    "changed": "파일이 바뀌는 중이라 올리지 않았어요",
    "locked": "다른 프로그램이 쓰고 있어 올리지 않았어요",
    "missing": "파일을 찾지 못해 올리지 않았어요",
}


def _text(value) -> str:
    return str(value or "")


def _shown_text(value) -> str:
    text = _text(value)
    for old, new in _LEGACY_SENTENCES:
        text = text.replace(old, new)
    return text.strip()


def _shown_place(value) -> str:
    # The sheet-era label "학생 안내표" is kept in saved rows (the retry of old notices matches it).
    return _text(value).replace("학생 안내표", "학생 안내").strip()


def _parse_when(value) -> datetime | None:
    try:
        return datetime.strptime(_text(value)[:19], "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return None


def _short_when(value, now: datetime) -> str:
    stamp = _parse_when(value)
    if stamp is None:
        return _text(value)
    text = f"{stamp.month}/{stamp.day} {stamp:%H:%M}"
    return text if stamp.year == now.year else f"{stamp.year}/{text}"


def _full_when(value) -> str:
    stamp = _parse_when(value)
    return f"{stamp:%Y-%m-%d %H:%M}" if stamp else _text(value)


def _iso_when(value, now: datetime) -> str:
    """An ISO time written by the server or the outbox, shown in Korean time."""
    try:
        stamp = datetime.fromisoformat(_text(value))
    except ValueError:
        return ""
    if stamp.tzinfo is not None:
        stamp = stamp.astimezone(KST)
    return _short_when(stamp.strftime("%Y-%m-%d %H:%M:%S"), now)


def _day_text(day: date, base: date | None = None) -> str:
    text = f"{day.month}월 {day.day}일({_WEEKDAYS[day.weekday()]})"
    return text if base is not None and base.year == day.year else f"{day.year}년 {text}"


def _start_text(value) -> str:
    """The start a record row kept for an event: a date, or an ISO time."""
    text = _text(value).strip()
    try:
        if len(text) == 10:
            return _day_text(date.fromisoformat(text))
        stamp = datetime.fromisoformat(text)
    except ValueError:
        return text
    if stamp.tzinfo is not None:
        stamp = stamp.astimezone(KST)
    return f"{_day_text(stamp.date())} {stamp:%H:%M}"


def calendar_when_text(payload) -> str:
    """The registered date of one event. An all-day end is stored exclusive and shown inclusive."""
    start = payload.get("start") if isinstance(payload, dict) else None
    end = payload.get("end") if isinstance(payload, dict) else None
    start = start if isinstance(start, dict) else {}
    end = end if isinstance(end, dict) else {}
    try:
        if start.get("date"):
            first = date.fromisoformat(_text(start["date"]))
            last = date.fromisoformat(_text(end.get("date") or start["date"])) - timedelta(days=1)
            if last <= first:
                return f"{_day_text(first)} · 종일"
            return f"{_day_text(first)} ~ {_day_text(last, first)} · 종일"
        if start.get("dateTime"):
            begin = datetime.fromisoformat(_text(start["dateTime"]))
            finish = datetime.fromisoformat(_text(end.get("dateTime") or start["dateTime"]))
            if begin.tzinfo is not None:
                begin = begin.astimezone(KST)
            if finish.tzinfo is not None:
                finish = finish.astimezone(KST)
            if finish.date() == begin.date():
                return f"{_day_text(begin.date())} {begin:%H:%M}~{finish:%H:%M}"
            return (
                f"{_day_text(begin.date())} {begin:%H:%M} ~ "
                f"{_day_text(finish.date(), begin.date())} {finish:%H:%M}"
            )
    except (TypeError, ValueError):
        return ""
    return ""


def _item_date_text(kind: str, payload, today: date) -> str:
    """REG-ITEMS-01 (owner 2026-11-26): the 일정 cell of 등록한 항목, from what was handed over for registration.
    A calendar item: its day and time as registered (an all-day end is stored exclusive); a task: its due day,
    else 날짜 없음. The year is written only when it is not this year."""
    payload = payload if isinstance(payload, dict) else {}
    try:
        if kind == "task":
            due = _text(payload.get("due"))
            return _day_text(date.fromisoformat(due[:10]), today) if due else "날짜 없음"
        if kind != "calendar":
            return ""
        start = payload.get("start") if isinstance(payload.get("start"), dict) else {}
        end = payload.get("end") if isinstance(payload.get("end"), dict) else {}
        if start.get("date"):
            first = date.fromisoformat(_text(start["date"]))
            last = date.fromisoformat(_text(end.get("date") or start["date"])) - timedelta(days=1)
            if last <= first:
                return f"{_day_text(first, today)} 하루 종일"
            return f"{_day_text(first, today)} ~ {_day_text(last, today)} 하루 종일"
        if start.get("dateTime"):
            begin = datetime.fromisoformat(_text(start["dateTime"]))
            finish = datetime.fromisoformat(_text(end.get("dateTime") or start["dateTime"]))
            begin = begin.astimezone(KST) if begin.tzinfo is not None else begin
            finish = finish.astimezone(KST) if finish.tzinfo is not None else finish
            if finish.date() == begin.date():
                return f"{_day_text(begin.date(), today)} {begin:%H:%M}~{finish:%H:%M}"
            return f"{_day_text(begin.date(), today)} {begin:%H:%M} ~ {_day_text(finish.date(), today)} {finish:%H:%M}"
    except (TypeError, ValueError):
        return ""
    return ""


# REG-ITEMS-01: the grey line under a registered item's title (owner 2026-11-26: no computer name).
_REGISTERED_AT_LABELS = {"calendar": "캘린더에 등록한 시간", "task": "할 일에 등록한 시간", "notice": "등록한 시간"}


def priority_of(title, body="") -> str:
    """Critical / High / Medium / Low as registered text, or "" when the item carries none."""
    first_line = next((line for line in _text(body).splitlines() if line.strip()), "")
    match = _PRIORITY_LINE_RE.search(first_line) or _PRIORITY_TITLE_RE.search(_text(title))
    return match.group(1) if match else ""


def _priorities(pairs) -> list[str]:
    found = {priority_of(title, body) for title, body in pairs} - {""}
    return sorted(found, key=_PRIORITY_RANK.get)


def _session_account(config_dir: Path) -> str | None:
    """The signed-in account that owns this folder's records, or None when accounts are not managed here."""
    session = account_sessions.read_state(config_dir)
    return _text(session.get("account")) if session.get("managed") else None


def _delivery(config_dir: Path, source_hash: str, account: str | None):
    """(entry, state, unread) of the message's own outbox file.

    unread is True when the file exists but cannot be read, or was saved by another account:
    that is an unknown state for this one message, never "nothing was registered" (C7).
    """
    if not _SOURCE_HASH_RE.fullmatch(source_hash):
        return None, None, False
    try:
        entry = outbox.read_entry(config_dir, source_hash)
        if entry is None:
            # A note this PC took from its Drive record (note_restore): the registration entry another PC settled
            # is read for display. It is not this PC's outbox: nothing is sent or decided from it.
            shown = outbox.with_distinct_keys(note_restore.display_entry(_sync_info(config_dir, source_hash), source_hash))
            return (shown, outbox.entry_state(shown), False) if shown is not None else (None, None, False)
        if account is not None and _text(entry.get("email")) != account.casefold():
            return None, None, True
        return entry, outbox.entry_state(entry), False
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None, None, True


def _sync_info(config_dir: Path, source_hash: str) -> dict:
    """note_restore.note_info() for one note; a note whose record state cannot be read is an ordinary local note."""
    try:
        return note_restore.note_info(config_dir, source_hash) if _SOURCE_HASH_RE.fullmatch(source_hash) else {}
    except Exception:  # noqa: BLE001
        return {}


def _elsewhere(info: dict) -> bool:
    """The note's registration was made on another PC of the account and this PC holds no registration entry of
    its own for it (note_restore rule 4): what it shows of the registration is the other PC's record, and the
    buttons that remove and register ([AI로 처음부터 다시 등록], [통합]) work only after the server told what is
    registered for the note (note_restore.register_gate)."""
    return bool(info.get("foreign", info.get("adopted"))) and not info.get("register_here")


def _gate_off(info: dict) -> str:
    """The code of why [AI로 처음부터 다시 등록] and [통합] are off for this note now, "" when they are not off.
    Off only when the last read of the server in this process said so (note_restore.cached_gate): a note that was
    not read yet is not shown as refused; the press itself reads the server before anything is done (C6, C11)."""
    gate = info.get("gate") if isinstance(info.get("gate"), dict) else {}
    return _text(gate.get("code")) if _elsewhere(info) and gate.get("state") == "off" else ""


def _gate_view(info: dict) -> dict:
    """{"state": "here" | "ok" | "off" | "unchecked", "code", "text"} for the screen: "unchecked" = the screen may
    ask for the read (bridge capture_note_check) and the press reads it anyway."""
    from brity_bridge import note_files

    gate = info.get("gate") if isinstance(info.get("gate"), dict) else {"state": "here", "code": ""}
    state = _text(gate.get("state")) or "here"
    code = _text(gate.get("code")) if state == "off" else ""
    return {"state": state, "code": code, "text": note_files.text(code) if code else ""}


def note_files_view(config_dir, source_hash: str) -> dict:
    from brity_bridge import note_files

    return note_files.view(config_dir, source_hash)


def _row_items(row) -> list[dict]:
    return [item for item in (row.get("items") or []) if isinstance(item, dict)]


# AI-RETRY-01: a press whose analysis the AI server did not take and that the helper sends again later.
AI_WAIT_ENDED_TEXT = ("AI가 붐벼 다시 시도하던 중 멈췄어요. 등록하지 않았습니다. "
                      "같은 메시지에서 단축키를 다시 눌러 주세요.")


def _ai_wait_state(config_dir: Path, latest) -> str:
    """"live" while the helper still waits to send it again, "ended" when its mark is gone without a
    newer result (taken over by a press that is not recorded yet, or a closed helper that gave up), else ""."""
    if not isinstance(latest, dict) or latest.get("ok") is not False or not isinstance(latest.get("ai_waiting"), dict):
        return ""
    try:
        return "live" if analysis_retry.waiting(config_dir, _text(latest.get("source_hash"))) else "ended"
    except Exception:  # noqa: BLE001 - unsure: say it ended (the teacher can press again)
        return "ended"


def _message_status(latest, delivery, unread, ai_wait: str = "") -> tuple[str, str]:
    """(tone, label): g confirmed, y the teacher must decide or act, r not registered, n waiting or unknown."""
    if unread:
        return "n", "확인 못 함"
    if delivery is not None:
        actions = [action for action in (delivery.get("actions") or []) if isinstance(action, dict)]
        statuses = [_text(action.get("status")) for action in actions]
        if (delivery.get("old") or any(status in _DECIDE for status in statuses)
                or delivery.get("skipped") and "in-progress" in statuses):
            return "y", "확인 필요"
        if any(action.get("status") == "rejected" and action.get("code") == _PERMISSION_CODE for action in actions):
            return "y", "확인 필요"
        if any(status in _REFUSED for status in statuses):
            return "r", "일부만 등록" if any(status in _DONE for status in statuses) else "등록 못 함"
        if delivery.get("skipped") and "deferred" in statuses:
            return ("r", "일부만 등록") if any(status in _DONE for status in statuses) else ("n", "보내지 않음")
        if any(status not in _DONE for status in statuses):
            return "n", "등록 대기"
        if statuses:
            return "g", "등록함"
    items = _row_items(latest)
    if ai_wait == "live":
        return "n", pipeline.AI_WAIT_SUMMARY
    if latest.get("ok") is True:
        if any(item.get("result") in _DONE for item in items):
            return "g", "등록함"
        if any(item.get("result") == "preview" for item in items):  # rows of the removed trial mode
            return "n", "미리보기"
        if not items and latest.get("outputs_all_off") is True:  # HOTKEY-OUT-01: kept only, by choice
            return "n", "등록 꺼 둠"
        if not items and latest.get("ai_off") is True:  # AI-OFF-01: kept only, no AI connected
            return "n", "AI 없이 저장"
        return ("n", "확인 못 함") if items else ("n", "등록할 것 없음")
    if any(item.get("result") in _DONE for item in items):
        return "r", "일부만 등록"
    return "r", "등록 못 함"


# NOTE-MERGE-01 (owner 2026-12-02): what the status chip of a merged note says. The two fine states get their
# own words, and a merge that did not finish (stopped while removing, or its merged result was not registered)
# says 통합 못 함 instead of 등록 못 함 (owner 2026-12-02; the tone stays). Every other state keeps the words an
# ordinary note has (C6·C8: green only when registered). Only the shown words change: the checks that decide
# what the note's buttons do still read the plain label.
_MERGED_LABELS = {"등록함": "통합 후 등록함", "등록할 것 없음": "통합함", "등록 못 함": "통합 못 함"}


def _merged_status(tone: str, label: str, row) -> tuple[str, str]:
    if isinstance(row, dict) and isinstance(row.get("merged_from"), list) and row["merged_from"]:
        return tone, _MERGED_LABELS.get(label, label)
    return tone, label


def _counts(latest, delivery) -> dict[str, int]:
    counts = {kind: 0 for kind in _KIND_ORDER}
    if delivery is not None:
        for action in delivery.get("actions") or []:
            if action.get("status") in _DONE and action.get("kind") in counts:
                counts[action["kind"]] += 1
        return counts
    for item in _row_items(latest):
        if item.get("result") in _DONE and item.get("kind") in counts:
            counts[item["kind"]] += 1
    return counts


def _counts_text(counts: dict[str, int], empty: str, unit: str = "") -> str:
    parts = [f"{_KIND_LABELS[kind]} {counts[kind]}{unit}" for kind in _KIND_ORDER if counts.get(kind)]
    return " · ".join(parts) if parts else empty


def _preview(row) -> str:
    preview = _text(row.get("message_preview")).strip()
    if preview == pipeline.CURRENT_UNREAD_PREVIEW:
        return "메시지 내용을 읽지 못해 어떤 메시지인지 알 수 없어요."
    if preview:
        return preview
    for item in _row_items(row):
        title = _text(item.get("title")).strip()
        if title:
            return title
    return "어떤 메시지였는지 저장되지 않은 기록이에요."


def _attachment_total(row) -> int:
    names = row.get("attachment_names")
    listed = len(names) if isinstance(names, list) else 0
    try:
        counted = int(row.get("attachment_count") or 0)
    except (TypeError, ValueError):
        counted = 0
    return max(listed, counted, 0)


_TITLES: dict = {}   # (source_hash, file mtime, account) -> the head values of _saved_head, so a board refresh opens a changed file only
# NOTE-BOARD-01: a sort by a column other than 처리한 시각 (or a search) needs the head of every note, so the cache
# holds more than one page's worth (each value is a few short strings).
_TITLE_CACHE_MAX = 4000
# TITLE-BUSY-01: the last title read for a note, shown while a run holds its message file (a [다시 등록하기]
# or a press). Without it the window title and the board row became the stored first line for that while.
_LAST_TITLES: dict = {}   # (source_hash, account) -> title


def _remember_title(source_hash: str, account: str | None, title: str) -> str:
    """Keeps a read title; with no title (the file is busy) gives the last one read, else ""."""
    key = (source_hash, account)
    if title:
        if len(_LAST_TITLES) >= _TITLE_CACHE_MAX:
            _LAST_TITLES.clear()
        _LAST_TITLES[key] = title
        return title
    return _LAST_TITLES.get(key, "")


_HEAD_SENT_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})(?:\(.\))?(?: (\d{2}:\d{2}))?")
_LAST_PEOPLE: dict = {}   # (source_hash, account) -> (sender, to), kept like _LAST_TITLES


def _board_sender(sender: str, sent: str, now: datetime) -> str:
    """X2 (owner 2026-12-02): the board's 발신자 cell, 이름(12/2 13:00) — the sender's name without the
    school (header_meta gives "이름 · 학교") and the note's sent time in the 처리한 때 short form; "—" when the
    record tells no sender (an old note)."""
    name = _text(sender).split(" · ")[0].strip()
    if not name:
        return "—"
    found = _HEAD_SENT_RE.match(_text(sent).strip())
    if not found:
        return name
    try:
        stamp = datetime(int(found.group(1)), int(found.group(2)), int(found.group(3)))
    except ValueError:
        return name
    text = f"{stamp.month}/{stamp.day}" + (f" {found.group(4)}" if found.group(4) else "")
    return f"{name}({text if stamp.year == now.year else f'{stamp.year}/{text}'})"


_NO_HEAD = {"title": "", "sender": "", "to": "", "sent": "", "file_count": 0, "files_size": ""}


def _saved_head(state_dir: Path, source_hash: str, account: str | None) -> dict:
    """The head values of one saved note for its board row: title, sender (「이름 · 소속」 as header_meta gives it),
    to, sent, file_count and files_size; "" (0) for a value the record does not tell (the stored first line, or
    "—", stands then). BOARD-01 amendment: the board opens a row's message file for this, once per change of the
    file, under the message's own lock without waiting; a file being written now keeps the last values read
    (TITLE-BUSY-01). Only these short head values leave the file."""
    if not _SOURCE_HASH_RE.fullmatch(source_hash):
        return dict(_NO_HEAD)
    try:
        stamp = message_archive.message_path(state_dir, source_hash).stat().st_mtime_ns
    except OSError:
        return dict(_NO_HEAD)
    key = (source_hash, stamp, account)
    last = (source_hash, account)
    if key not in _TITLES:
        document, state = _message(state_dir, source_hash, account)
        if state == "busy":
            return {**_LAST_PEOPLE.get(last, _NO_HEAD), "title": _remember_title(source_hash, account, "")}
        head = dict(_NO_HEAD)
        if document is not None:
            head["title"] = structure_summary.note_title(document)
            try:
                meta = structure_summary.header_meta(document)
            except Exception:  # noqa: BLE001 - display only: the cells show "—"
                meta = {}
            head["sender"] = " ".join(_text(meta.get("sender")).split())[:80]
            head["to"] = " ".join(_text(meta.get("to")).split())[:80]
            # A merged note: the first note's sent time (note_merge.header_meta sent_first).
            head["sent"] = _text(meta.get("sent_first") or meta.get("sent")).strip()[:40]
            try:
                head["file_count"] = max(0, int(meta.get("file_count") or 0))
            except (TypeError, ValueError):
                head["file_count"] = 0
            head["files_size"] = "".join(_text(meta.get("files_size")).split())[:16]
        if len(_TITLES) >= _TITLE_CACHE_MAX:
            _TITLES.clear()
        _TITLES[key] = head
    head = dict(_TITLES[key])
    if head["sender"] or head["to"]:
        if len(_LAST_PEOPLE) >= _TITLE_CACHE_MAX:
            _LAST_PEOPLE.clear()
        _LAST_PEOPLE[last] = {**head, "title": ""}
    head["title"] = _remember_title(source_hash, account, head["title"])
    return head


_WEEKDAY_ONE = "월화수목금토일"


def _board_stamp(stamp: datetime | None, now: datetime, timed: bool = True) -> str:
    """NOTE-BOARD-01: a time of the board, 12/16(화) 09:12 (another year: 2025/12/16(화) 09:12); "" without one."""
    if stamp is None:
        return ""
    text = f"{stamp:%m/%d}({_WEEKDAY_ONE[stamp.weekday()]})" + (f" {stamp:%H:%M}" if timed else "")
    return text if stamp.year == now.year else f"{stamp.year}/{text}"


def _sent_stamp(sent: str) -> tuple[datetime | None, bool]:
    """(the note's sent time, whether it tells the hour) from 2026-12-16(화) 09:12 or 2026-12-16 09:12."""
    found = _HEAD_SENT_RE.match(_text(sent).strip())
    if not found:
        return None, False
    try:
        hour, minute = (int(part) for part in found.group(4).split(":")) if found.group(4) else (0, 0)
        return datetime(int(found.group(1)), int(found.group(2)), int(found.group(3)), hour, minute), bool(found.group(4))
    except ValueError:
        return None, False


_SIZE_RE = re.compile(r"([\d.,]+)([KMG]?)B", re.IGNORECASE)


def _size_bytes(text: str) -> float:
    """「284KB」 as a number, for the order of the 첨부 column only; 0 when it cannot be read."""
    found = _SIZE_RE.fullmatch(_text(text))
    if not found:
        return 0.0
    try:
        return float(found.group(1).replace(",", "")) * {"": 1, "K": 1024, "M": 1024 ** 2, "G": 1024 ** 3}[found.group(2).upper()]
    except ValueError:
        return 0.0


def _board_row(config_dir: Path, group: dict, now: datetime, account: str | None) -> dict:
    row = group["row"]
    source_hash = _text(row.get("source_hash"))
    entry, delivery, unread = _delivery(config_dir, source_hash, account)
    tone, label = _merged_status(*_message_status(row, delivery, unread, _ai_wait_state(config_dir, row)), row)
    if entry:
        pairs = [
            (payload.get("summary") or payload.get("title"), payload.get("description") or payload.get("notes"))
            for payload in (action.get("payload") for action in entry.get("actions") or [])
            if isinstance(payload, dict)
        ]
    else:
        pairs = [(item.get("title"), "") for item in _row_items(row)]
    attachments = _attachment_total(row)
    info = _sync_info(config_dir, source_hash)
    unresolved = delivery and any(a.get("status") in outbox.UNRESOLVED for a in delivery.get("actions") or ())
    head = _saved_head(paths.bridge_state_dir(config_dir), source_hash, account)
    title, to = head["title"], head["to"]
    # A record without the message file: the sender and time the capture row kept.
    whole = head["sender"] or " ".join(_text(row.get("message_sender")).split())[:80]
    sent_raw = head["sent"] or _text(row.get("message_sent_at")).replace("T", " ")
    sender = _board_sender(whole, sent_raw, now)
    # NOTE-BOARD-01 (owner 2026-12-17): the nine columns of the board. 보낸 사람 is the name and 소속 the school of
    # header_meta's 「이름 · 소속」 (a plain stored sender has no 소속); 보낸 시각, 받는 사람 and 첨부 are the note's own
    # head values; 처리한 시각 is the first processing time. A value the record does not hold is "" (drawn —).
    name, _dot, org = whole.partition(" · ")
    sent_at, sent_timed = _sent_stamp(sent_raw)
    first_when = _text(group.get("first_when") or row.get("when"))
    attachments = max(attachments, head["file_count"])
    return {
        "source_hash": source_hash,
        "when": _text(row.get("when")),
        # The first processing time, as the board order (owner 2026-11-26); "when" stays the newest attempt.
        "when_text": _short_when(group.get("first_when") or row.get("when"), now),
        "first_when": first_when,
        "done_text": _board_stamp(_parse_when(first_when), now),
        "sender_name": name.strip(),
        "org": org.strip(),
        "sent_at": f"{sent_at:%Y-%m-%d %H:%M}" if sent_at else "",
        "sent_text": _board_stamp(sent_at, now, sent_timed),
        "to": to,
        "files_count": attachments,
        "files_size": head["files_size"] if attachments else "",
        "files_text": (f"{attachments}개" + (f" · {head['files_size']}" if head["files_size"] else "")) if attachments else "",
        "status": {"tone": tone, "label": label},
        "preview": title or _preview(row),
        # X2 (owner 2026-12-02): 발신자 and 수신자 replace 등록 on the board (the counts stay in the window).
        "sender": sender,
        "recipients": to or "—",
        "priority": " · ".join(_priorities(pairs)),
        "attachments": f"{attachments}개" if attachments else "",
        # NOTE-MERGE-01: only a note with a saved identity can be ticked for [통합].
        # A note whose registration another PC made can be ticked; [통합] reads the server for it when it is
        # pressed (note_merge.plan). It is off here only when the last read in this process refused it: pick_off
        # is that reason's code (design §5.4) and pick_off_text its sentence. elsewhere marks such a row.
        "pickable": bool(_SOURCE_HASH_RE.fullmatch(source_hash)) and not _gate_off(info) and not unresolved,
        "pick_off": _gate_off(info),
        "pick_off_text": note_merge.DECIDE_FIRST if unresolved else _gate_view(info)["text"],
        "elsewhere": _elsewhere(info),
        "origin": "other-pc" if info.get("adopted") else "",
        # NOTE-BOARD-01: how many notes a merged note was made of (the 「통합 N」 mark before its title), else 0.
        "merged": len(row["merged_from"]) if isinstance(row.get("merged_from"), list) else 0,
    }


# SUMMARY-LIST-SHORT-01: what each message file said last time ({source_hash: [modified, size, verdict]}), kept in this PC's
# state folder: a file that did not change is not read again, also after a restart. It is only a cache of the
# verdicts; without it they are worked out again.
_NO_OUTLINE_FILE = "no-outline.json"


def _no_outline_filter(state_dir: Path, account: str | None):
    """(hide, save) of one list read. hide(source_hash) is True for a saved note that never gets a 요약정리
    (structure_summary.never_outlined). A note whose file is missing, being written or cannot be read is not
    judged: False, and it is asked again next time."""
    place = state_dir / _NO_OUTLINE_FILE
    try:
        known = json.loads(place.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        known = {}
    known = known if isinstance(known, dict) else {}
    kept: dict[str, list] = {}

    def hide(source_hash: str) -> bool:
        if not _SOURCE_HASH_RE.fullmatch(source_hash):
            return False
        try:
            at = message_archive.message_path(state_dir, source_hash).stat()
            mark = [at.st_mtime_ns, at.st_size]
            seen = known.get(source_hash)
            if isinstance(seen, list) and len(seen) == 3 and seen[:2] == mark and isinstance(seen[2], bool):
                kept[source_hash] = seen
                return seen[2]
            document, state = _message(state_dir, source_hash, account)
            if state != "saved":
                return False
            kept[source_hash] = [*mark, structure_summary.never_outlined(document)]
        except Exception:  # noqa: BLE001 - a record that cannot be read stays in the list
            return False
        return kept[source_hash][2]

    def save() -> None:
        if kept != known:
            try:
                component_lock.atomic_write_text_unique(place, json.dumps(kept))
            except OSError:
                pass   # worked out again next time

    return hide, save


# NOTE-BOARD-01 (owner 2026-12-17 「상단에 상태., 제목, 보낸사람... 이걸 클릭하면 SORT가 되게 해줘」): the columns the board
# can be ordered by and the direction of a first press (True: descending). Times newest first, text 가나다, 상태 by
# BOARD_STATUS_ORDER, 첨부 most files first. A row without the value is last in both directions.
BOARD_SORTS = {"status": False, "title": False, "sender": False, "org": False, "sent": True, "to": False,
               "files": True, "when": True}
# 상태, ascending: what the teacher has to act on first, what is fine last. A label not listed stands by its tone.
BOARD_STATUS_ORDER = ("확인 필요", "등록 못 함", "통합 못 함", "일부만 등록", "확인 못 함", "등록 대기", "보내지 않음",
                      "등록 꺼 둠", "AI 없이 저장", "미리보기", "등록할 것 없음", "통합함", "등록함", "통합 후 등록함")
_STATUS_TONE_RANK = {"y": 0, "r": 1, "n": 5, "g": 12}


def _board_sort_key(row: dict, column: str):
    """The value one board row is ordered by; None when the row does not hold it (such rows go last)."""
    if column == "status":
        status = row.get("status") or {}
        label = _text(status.get("label"))
        if label in BOARD_STATUS_ORDER:
            return BOARD_STATUS_ORDER.index(label)
        return _STATUS_TONE_RANK.get(_text(status.get("tone")), 5)
    if column == "files":
        return (row["files_count"], _size_bytes(row["files_size"])) if row.get("files_count") else None
    field = {"title": "preview", "sender": "sender_name", "org": "org", "sent": "sent_at", "to": "to",
             "when": "first_when"}[column]
    value = _text(row.get(field)).strip()
    return value.casefold() if value else None


def board_page(config_dir, page=1, page_size=10, outlined=False, sort="", descending=None, query="") -> dict:
    """One page of the notes list, ready to draw. outlined: without the notes that never get a 요약정리
    (SUMMARY-LIST-SHORT-01; the board of NOTE-BOARD-01 lists every note and does not ask for it).
    NOTE-BOARD-01: sort is a key of BOARD_SORTS (anything else: 처리한 시각), descending its direction (None: the
    column's first direction), query the letters looked for in 제목 · 보낸 사람 · 소속. The order and the search are
    made over every note before the page is cut; the answer says which sort it used and counts what matched."""
    config_dir = Path(config_dir)
    state_dir, account = paths.bridge_state_dir(config_dir), _session_account(config_dir)
    column = sort if sort in BOARD_SORTS else "when"
    down = BOARD_SORTS[column] if descending is None else bool(descending)
    wanted = " ".join(_text(query).split()).casefold()[:80]
    hide, save = _no_outline_filter(state_dir, account) if outlined else (None, None)
    now = datetime.now()
    size = max(1, int(page_size))
    if column == "when" and down and not wanted:
        # The first scene: the store cuts the page, so only its ten rows are built.
        result = capture_store.read_board_page(state_dir, page, size, hide)
        result["items"] = [_board_row(config_dir, group, now, account) for group in result["items"]]
        newest = result["items"][0]["when"] if result["items"] and result["page"] == 1 else ""
    else:
        # Every note, newest first; a tie keeps that order (the sort is stable in both directions).
        result = capture_store.read_board_page(state_dir, 1, 10 ** 9, hide)
        groups = result["items"]
        newest = _text(groups[0]["row"].get("when")) if groups else ""
        if column == "when" and not wanted:
            groups = groups[::-1]   # oldest first: only the page's rows are built
            rows = None
        else:
            rows = [_board_row(config_dir, group, now, account) for group in groups]
            if wanted:
                rows = [row for row in rows if any(wanted in _text(row.get(field)).casefold()
                                                   for field in ("preview", "sender_name", "org"))]
            keyed = [(_board_sort_key(row, column), row) for row in rows]
            held = sorted((pair for pair in keyed if pair[0] is not None), key=lambda pair: pair[0], reverse=down)
            rows = [row for _key, row in held] + [row for key, row in keyed if key is None]
        total = len(groups) if rows is None else len(rows)
        total_pages = (total + size - 1) // size
        current = min(max(1, int(page)), total_pages or 1)
        cut = slice((current - 1) * size, current * size)
        items = [_board_row(config_dir, group, now, account) for group in groups[cut]] if rows is None else rows[cut]
        result.update({"items": items, "page": current, "page_size": size, "total": total, "total_pages": total_pages})
    if save:
        save()
    result["sort"] = {"column": column, "descending": down}
    # The newest note of all (the 「방금」 mark), when this read knows it: page 1 of the first scene, or any full read.
    result["newest_when"] = newest
    result["query"] = wanted
    # Notes handled on another PC are being brought from Drive now (said only while that pass lives, C6).
    try:
        result["restore"] = note_restore.place(config_dir)
    except Exception:  # noqa: BLE001
        result["restore"] = {"state": ""}
    return result


def _read_message(state_dir: Path, source_hash: str) -> dict | None:
    """One short read. A missing file means "not saved"; an unreadable one raises (never an empty answer)."""
    try:
        text = message_archive.message_path(state_dir, source_hash).read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    document = json.loads(text)
    if not isinstance(document, dict):
        raise ValueError("message record is not an object")
    return document


def _message(state_dir: Path, source_hash: str, account: str | None, wait: float = 0.0):
    """(document, state): state is saved, missing, other-owner or busy. wait: seconds to wait for the
    message's lock (another read of the same note holds it for one read only)."""
    if not _SOURCE_HASH_RE.fullmatch(source_hash):
        return None, "missing"
    try:
        # The helper replaces this file at each checkpoint of a running capture. The same
        # per-message lock keeps this read out of that window; it is held for one read only.
        with message_operation_lock(state_dir, source_hash, timeout=wait):
            document = _read_message(state_dir, source_hash)
    except MessageOperationBusy:
        return None, "busy"
    if document is None:
        return None, "missing"
    if account is not None and document.get("account_owner") != account:
        return None, "other-owner"
    return document, "saved"


def _split_body(plain: str, names: list[str]):
    """The text read from the screen, and the text read out of each attachment (attach_read's block format)."""
    head, mark, rest = plain.partition("\n\n" + _ATTACHMENT_MARK)
    if not mark:
        return plain.strip(), []
    block = _ATTACHMENT_MARK + rest
    whole = [{"name": "", "text": block.strip()}]
    starts = []
    position = 0
    for name in names:
        header = f"{_ATTACHMENT_MARK} {name}]\n"
        found = block.find(header, position)
        if found < 0:
            continue  # no text block for this file (a picture, or a name written differently)
        starts.append((name, found, found + len(header)))
        position = found + len(header)
    if not starts:
        return head.strip(), whole
    sections = []
    before = block[:starts[0][1]].strip()
    if before:  # text ahead of the first known file is kept, never dropped
        sections.append({"name": "", "text": before})
    for index, (name, _found, begin) in enumerate(starts):
        end = starts[index + 1][1] if index + 1 < len(starts) else len(block)
        sections.append({"name": name, "text": block[begin:end].strip()})
    return head.strip(), sections


_RICH_COLOR_RE = re.compile(r"^#[0-9a-f]{6}$")
_RICH_FONT_RE = re.compile(r"^[0-9A-Za-z가-힣 _-]{1,40}$")
_RICH_MAX_RUNS = 6000
_SIZE_LINE_RE = re.compile(r"\(?\s*\d[\d.,]*\s?(?:B|KB|MB|GB)\s*\)?", re.IGNORECASE)


def _rich_body(message: dict) -> dict | None:
    """The saved formatting of the body (BRITY-FORMAT-01), checked value by value, or None.

    Only allowed shapes pass: #rrggbb colours, 6-40pt sizes, two booleans and a plain font name.
    Anything unexpected in the saved record drops the whole formatted view (text only, as before).
    """
    saved = message.get("formatted_body")
    paragraphs = saved.get("paragraphs") if isinstance(saved, dict) else None
    if not isinstance(paragraphs, list) or not paragraphs or len(paragraphs) > _RICH_MAX_RUNS:
        return None
    clean, total = [], 0
    for paragraph in paragraphs:
        if not isinstance(paragraph, list):
            return None
        runs = []
        for run in paragraph:
            if not isinstance(run, dict) or not isinstance(run.get("text"), str):
                return None
            total += 1
            if total > _RICH_MAX_RUNS:
                return None
            item = {"text": run["text"]}
            for key in ("color", "background"):
                value = run.get(key)
                if isinstance(value, str) and _RICH_COLOR_RE.fullmatch(value):
                    item[key] = value
            size = run.get("size_pt")
            if isinstance(size, (int, float)) and not isinstance(size, bool) and 6 <= size <= 40:
                item["size_pt"] = round(float(size), 1)
            for key in ("bold", "underline"):
                if run.get(key) is True:
                    item[key] = True
            font = run.get("font")
            if isinstance(font, str) and _RICH_FONT_RE.fullmatch(font):
                item["font"] = font
            href = format_href(run.get("href"))
            if href:
                item["href"] = href
            runs.append(item)
        clean.append(runs)
    if not total:
        return None
    # A line that holds a file size only ("( 53 KB )") is the attachment list's, not the note's (2026-11-26).
    head = "\n".join(line for line in _text(saved.get("head")).split("\n") if not _SIZE_LINE_RE.fullmatch(line.strip()))
    made = {"head": head.strip(), "paragraphs": clean}
    tables = stored_tables(saved.get("tables"), len(clean))
    if tables:
        made["tables"] = tables
    return made


def _original(document, state: str) -> dict:
    empty = {"saved": False, "missing_text": _ORIGINAL_MISSING.get(state, _ORIGINAL_MISSING["missing"]),
             "body": "", "attachments": [], "first_seen_text": "", "formatted": None}
    message = document.get("message") if isinstance(document, dict) else None
    if not isinstance(message, dict):
        return empty
    plain = _text(message.get("plain_text"))
    names = [_text(name) for name in (message.get("attachment_names") or []) if _text(name)]
    body, sections = _split_body(plain, names)
    if not body and not sections:
        return empty
    # "formatted" is None for a record saved before BRITY-FORMAT-01 or when the screen gave no formatting.
    # ORIG-HEAD-01: the head rows (who sent it, when, to whom, the files) as the 종합 정리 header reads them.
    try:
        head = structure_summary.header_meta(document)
    except Exception:  # noqa: BLE001 - an old record: the raw head lines are drawn instead
        head = {}
    labelled = bool(head.get("sender") or head.get("sent") or head.get("to"))
    return {"saved": True, "missing_text": "", "body": body, "attachments": sections,
            "first_seen_text": _full_when(message.get("first_seen")),
            "formatted": _rich_body(message) if body else None,
            "head": {**{key: head.get(key) for key in ("title", "sender", "sent", "to", "files_note")},
                     "file_rows": [{"name": name, "size": _local_size_text(message, name)}
                                   for name in head.get("files") or []]} if labelled else None}


def _size_text(size: int) -> str:
    """A file size as Brity writes it (69.5 KB)."""
    if size < 1024:
        return f"{size} B"
    if size < 1024 * 1024:
        return f"{size / 1024:.1f} KB"
    return f"{size / (1024 * 1024):.1f} MB"


def _local_size_text(message: dict, name: str) -> str:
    """ORIG-HEAD-01: the size of this note's file on this PC (Brity shows only the total), "" when it is not here.
    One stat in the folder the note was read from; nothing is opened."""
    from brity_bridge import attach_read

    folder = _text(message.get("attachment_dir"))
    if not folder or not _text(name):
        return ""
    try:
        path = Path(folder) / Path(name).name
        if not path.is_file():
            path = attach_read.find_attachment_file(Path(folder), name)
        return _size_text(path.stat().st_size) if path is not None and path.is_file() else ""
    except (OSError, ValueError):
        return ""


def _runs(document) -> list[dict]:
    runs = document.get("runs") if isinstance(document, dict) else None
    return [run for run in runs if isinstance(run, dict)] if isinstance(runs, list) else []


def _recovery(document) -> dict:
    recovery = document.get("recovery") if isinstance(document, dict) else None
    return recovery if isinstance(recovery, dict) else {}


def _checked_rows(document) -> list[dict]:
    rows = _recovery(document).get("checked_actions")
    if not (isinstance(rows, list) and rows):
        rows = next(
            (run["checked_actions"] for run in reversed(_runs(document))
             if isinstance(run.get("checked_actions"), list) and run["checked_actions"]),
            [],
        )
    return [row for row in rows if isinstance(row, dict)]


def _stored_results(document) -> dict[str, dict]:
    """The result of each action as saved with the message, newest last."""
    results: dict[str, dict] = {}
    sources = [(run.get("created"), _text(run.get("when"))) for run in _runs(document)]
    sources.append((_recovery(document).get("google_results"), ""))
    for rows, run_when in sources:
        for row in rows if isinstance(rows, list) else []:
            if isinstance(row, dict) and row.get("action_key"):
                # REG-ITEMS-01: when the run that answered this item ended (the time it was registered).
                row = {**row, "_when": run_when or _text((results.get(_text(row["action_key"])) or {}).get("_when"))}
                key = _text(row["action_key"])
                earlier = results.get(key) or {}
                # A later run that only found the item already registered keeps what the first answer
                # told about its Drive files (DRIVE-ATT-01).
                if (not row.get("attachment_state") and earlier.get("attachment_state")
                        and _text(row.get("status")) in _DONE):
                    row = {**row, "attachment_state": earlier["attachment_state"],
                           "attachment_count": earlier.get("attachment_count", 0)}
                results[key] = row
    return results


def _files_text(kind: str, status: str, source) -> str:
    """The sentence about a registered calendar item's Drive files, or "" when nothing was told."""
    if kind != "calendar" or status not in _DONE or not isinstance(source, dict):
        return ""
    state = _text(source.get("attachment_state"))
    count = source.get("attachment_count")
    if state not in _ATTACHMENT_STATE_TEXTS or not isinstance(count, int) or count < 1:
        return ""
    return _ATTACHMENT_STATE_TEXTS[state].format(count=count)


def _action_rows(document, entry) -> list[dict]:
    """What was handed over for registration: the outbox entry's own actions, else the rows saved with the message."""
    rows = []
    for action in (entry.get("actions") or []) if isinstance(entry, dict) else []:
        if isinstance(action, dict):
            rows.append({"action_key": action.get("actionKey"), "kind": action.get("kind"),
                         "target": action.get("target"), "container_id": action.get("googleTargetId"),
                         "payload": action.get("payload")})
    return rows or (_checked_rows(document) if document else [])


def _action_state(kind: str, status: str, code: str = "", detail: str = "", *,
                  skipped: bool = False, old: bool = False) -> dict:
    notice = kind == "notice"

    def state(tone, label, reason=""):
        return {"status": {"tone": tone, "label": label}, "reason": reason}

    if status == "created":
        return state("g", "보낼 목록에 넣음" if notice else "등록함")
    if status == "duplicate":
        return state("g", "이미 넣어 둠" if notice else "이미 등록됨")
    if skipped and status == "deferred":
        return state("n", "보내지 않음", "보내지 않기로 한 항목이에요.")
    if status in _DECIDE or (skipped and status == "in-progress"):
        return state("y", "확인 필요", _DECIDE_REASON)
    if status == "rejected" and code == _PERMISSION_CODE:
        # Owner 2026-12-07: the line has no [권한 다시 승인]; it tells only what is known (C11). No place is
        # named: the app's [권한 다시 승인] buttons show only while the server reports a missing grant.
        return state("y", "권한 필요", "Google 권한이 없어 등록하지 못했어요.")
    if status == "rejected":
        reason = ("Google이 이 항목을 받지 않아 등록되지 않았어요."
                  if code == "GOOGLE_REGISTRATION_REJECTED" else outbox.REFUSED_DETAIL)
        return state("r", "등록 못 함", reason)
    if status == "refused":
        # REG-DUPKEY-01: the reason the server gave; a cause that is not known is said to be not known (C11).
        return state("r", "등록 못 함", outbox.INTENT_CONFLICT_DETAIL
                     if code == outbox.INTENT_CONFLICT_CODE else outbox.REFUSED_DETAIL)
    if status == "not-registered":
        return state("r", "등록 안 됨", "등록되지 않았다고 확인한 항목이에요.")
    if status == "failed":  # saved with the message; no outbox file to ask now
        if detail == outbox.WAITING:
            return state("n", "등록 대기", detail)
        if detail == outbox.UNKNOWN:
            return state("y", "확인 필요", _DECIDE_REASON)
        return state("r", "등록 못 함", detail or "등록하지 못했어요. 원인은 확인하지 못했어요.")
    if status in {"deferred", "in-progress"}:
        if old:  # older than 7 days: it is sent only after the teacher chooses
            return state("y", "확인 필요", _OLD_REASON)
        return state("n", "등록 대기", _WAIT_REASONS.get(code, _WAIT_DEFAULT))
    if status == "preview":  # rows of the removed trial mode
        return state("n", "미리보기", "시험으로 본 항목이라 등록하지 않았어요.")
    if not status:
        return state("n", "등록 전", "등록하기 전에 멈췄어요.")
    return state("n", "확인 못 함")


def _place(kind: str, target: str, container_id: str, payload: dict, places: dict, profile) -> str:
    if kind == "notice":
        if target == "personal":
            return f"학생 안내 · 개인톡 ({_text(payload.get('name'))})"
        return "학생 안내 · 학급 단체톡"
    title = _text(payload.get("summary") if kind == "calendar" else payload.get("title"))
    saved = places.get((kind, title))
    if saved:
        return saved
    prefix = _KIND_LABELS[kind]
    calendars = (profile or {}).get("calendars") if isinstance(profile, dict) else None
    current_id = _text((calendars or {}).get(_TARGET_ID_FIELDS.get(target, "")))
    if container_id and current_id == container_id:
        # Only when this is still the saved target: then its current name is the right one (C1·C2).
        return f"{prefix} · {pipeline._target_label(profile, target)}"
    return f"{prefix} · {pipeline.TARGET_FALLBACK_LABELS.get(target, target)}"


def _saved_places(attempts: list[dict]) -> dict:
    places = {}
    for row in attempts:
        for item in _row_items(row):
            place = _shown_place(item.get("target"))
            if place:
                places[(_text(item.get("kind")), _text(item.get("title")))] = place
    return places


def _items(document, entry, latest, delivery, places: dict, profile, now: datetime, *,
           files_in_drive: bool = False, reasons=None) -> list[dict]:
    # files_in_drive: at least one file of the message is in Drive now. With an outbox entry the rows below
    # carry the payloads that were handed over, so an item without Drive files there never got any.
    late = bool(files_in_drive and isinstance(entry, dict) and entry.get("actions"))
    skipped = bool(delivery and delivery.get("skipped"))
    old = bool(delivery and delivery.get("old"))
    live = {_text(action.get("key")): action for action in ((delivery or {}).get("actions") or [])
            if isinstance(action, dict)}
    rows = _action_rows(document, entry)
    if not rows:
        # No saved message: only what the record row itself kept (titles and results).
        items = []
        for item in _row_items(latest):
            kind = _text(item.get("kind"))
            if kind not in _KIND_ORDER:
                continue
            items.append({
                "key": "", "kind": kind, "place": _shown_place(item.get("target")) or _KIND_LABELS[kind],
                "title": _text(item.get("title")),
                "when": _start_text(item.get("when")) if kind == "calendar" and item.get("when") else "",
                # An old row kept only the start; nothing more is made up for it.
                "date_text": (_start_text(item.get("when")) if kind == "calendar" and item.get("when") else ""),
                "priority": priority_of(item.get("title")), "body": "", "activity": "", "files": "",
                **_action_state(kind, _text(item.get("result")), detail=_shown_text(item.get("detail"))),
            })
        return sorted(items, key=lambda item: _KIND_ORDER[item["kind"]])
    stored = _stored_results(document)
    items = []
    for row in rows:
        kind = _text(row.get("kind"))
        payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
        if kind not in _KIND_ORDER:
            continue
        key = _text(row.get("action_key"))
        target = _text(row.get("target"))
        action = live.get(key)
        saved = stored.get(key) or {}
        if action is not None:
            state = _action_state(kind, _text(action.get("status")), _text(action.get("code")),
                                  skipped=skipped, old=old)
            # REG-REASON-AI-01: the sentence the AI wrote for this line in the state it has now, kept on this PC
            # (reg_reason). Without one the fixed sentence above stays. Nothing is asked here (BOARD-01).
            written = "" if skipped or not reasons else reg_reason.shown(
                reasons, key, _text(action.get("status")), _text(action.get("code")))
            if written:
                state = {**state, "reason": written, "reason_ai": True}
            at = _iso_when(action.get("at"), now)
            activity = f"{_REGISTERED_AT_LABELS[kind]} {at}" if at and _text(action.get("status")) in _DONE else ""
            # The live answer first; an item that was only found again keeps what was saved about its files.
            files = _files_text(kind, _text(action.get("status")), action) or _files_text(kind, _text(action.get("status")), saved)
        else:
            state = _action_state(kind, _text(saved.get("status")), detail=_shown_text(saved.get("detail")))
            at = _short_when(saved.get("_when"), now) if saved.get("_when") else ""
            activity = f"{_REGISTERED_AT_LABELS[kind]} {at}" if at and _text(saved.get("status")) in _DONE else ""
            files = _files_text(kind, _text(saved.get("status")), saved)
        if (late and not files and kind == "calendar" and not payload.get("attachments")
                and _text((action if action is not None else saved).get("status")) in _DONE):
            files = _LATE_FILES_TEXT
        if kind == "notice":
            title = "학급 단체톡 안내" if target != "personal" else f"{_text(payload.get('name'))} 학생 개인톡 안내"
            body = _text(payload.get("content"))
        elif kind == "calendar":
            title, body = _text(payload.get("summary")), _text(payload.get("description"))
        else:
            title, body = _text(payload.get("title")), _text(payload.get("notes"))
        items.append({
            "key": key, "kind": kind,
            "place": _place(kind, target, _text(row.get("container_id")), payload, places, profile),
            "title": title, "when": calendar_when_text(payload) if kind == "calendar" else "",
            "date_text": _item_date_text(kind, payload, now.date()),
            "priority": priority_of(title, body) if kind != "notice" else "",
            "body": body, "activity": activity, "files": files, **state,
        })
    return sorted(items, key=lambda item: _KIND_ORDER[item["kind"]])


def button_guidance(text) -> str:
    """A press's sentence with the window's [다시 등록하기] in place of the hotkey (as pipeline.record_reregister_stop)."""
    text = _text(text)
    for press in ("같은 메시지에서 단축키를 다시 눌러 주세요", "단축키를 다시 눌러 주세요"):
        text = text.replace(press, reregister.BUTTON_GUIDE)
    return text


def _lead(latest, delivery, unread: bool, retryable: bool, ai_wait: str = "") -> dict | None:
    """The one sentence above the tabs: the reason, then what the teacher can do."""
    if ai_wait == "live":
        return {"tone": "muted", "text": _shown_text(latest.get("reason"))}
    if ai_wait == "ended":
        return {"tone": "bad", "text": AI_WAIT_ENDED_TEXT}
    if unread:
        return {"tone": "muted", "text": "등록 상태 기록을 읽지 못해 지금 상태를 확인하지 못했어요. 아래는 처리할 때 저장된 내용이에요."}
    if delivery is not None:
        actions = [action for action in (delivery.get("actions") or []) if isinstance(action, dict)]
        statuses = [_text(action.get("status")) for action in actions]
        if delivery.get("old"):
            return {"tone": "warn", "text": f"7일 넘게 등록하지 못한 메시지예요. [{reregister.RECORD_TAB}]에서 지금 보낼지 골라 주세요."}
        if any(status in _DECIDE for status in statuses) or (delivery.get("skipped") and "in-progress" in statuses):
            return {"tone": "warn", "text": f"등록 결과를 확인하지 못한 항목이 있어요. Google에 이미 만들어졌을 수 있어요. [{reregister.RECORD_TAB}]에서 어느 항목인지 볼 수 있어요."}
        if any(action.get("status") == "rejected" and action.get("code") == _PERMISSION_CODE for action in actions):
            return {"tone": "warn", "text": f"Google 권한이 없어 등록하지 못한 항목이 있어요. [{reregister.RECORD_TAB}]에서 어느 항목인지 볼 수 있어요."}
        if any(status in _REFUSED for status in statuses):
            return {"tone": "bad", "text": f"등록하지 못한 항목이 있어요. [{reregister.RECORD_TAB}]에서 이유를 확인해 주세요."}
        if delivery.get("skipped") and "deferred" in statuses:
            return {"tone": "muted", "text": "보내지 않기로 한 항목이에요."}
        if any(status not in _DONE for status in statuses):
            return {"tone": "muted", "text": "아직 등록하지 못한 항목이 있어요. 로그인되어 있으면 자동으로 다시 시도해요."}
        return None
    if latest.get("ok") is True:
        return None
    guide = (f"[{reregister.RECORD_TAB}]의 [더보기] → [못 한 등록만 다시 보내기]를 누르면 실패한 항목만 다시 등록해요."
             if retryable else _shown_text(latest.get("retry")))
    text = "\n".join(part for part in (_shown_text(latest.get("reason")), guide) if part)
    return {"tone": "bad", "text": text} if text else None


# AI-OFF-01 (owner 2026-12-09): the actions that need an AI are off, with this reason, while none is connected.
AI_OFF_TEXT = "AI가 연결되지 않았어요. [기본 설정 → AI 연결]에서 연결하면 쓸 수 있어요."


def ai_off_now(config_dir) -> bool:
    """AI-OFF-01: no AI to send to now (pipeline._ai_off on this PC's settings). Not known: False, and the press
    itself says what it met."""
    try:
        from brity_bridge.settings import load_settings

        return pipeline._ai_off(load_settings(paths.settings_path(Path(config_dir))), config_dir)
    except Exception:  # noqa: BLE001 - unsure is not "off"
        return False


# REREG-01 (owner 2026-11-26): [다시 등록하기] beside the status of an opened note. Always drawn; it works only
# for a note that ended 등록 못 함 with nothing registered and nothing handed over, whose message is saved here,
# that no AI wait, press or earlier button press is working on. Otherwise it is off with a short reason.
_REREG_NOTHING_LABELS = frozenset({"등록할 것 없음", "등록 꺼 둠", "미리보기"})
_REREG_PROGRESS = {"capture": "메시지를 다시 만드는 중이에요…", "analyze": "내용을 분석하는 중이에요…",
                   "upload": "첨부파일을 Google Drive에 올리는 중이에요…", "register": "Google에 등록하는 중이에요…"}


def reregister_view(config_dir: Path, source_hash: str, label: str, delivery, unread: bool, ai_wait: str,
                    original_state: str, *, own_request: bool = False) -> dict:
    """own_request: the helper checking again for the request it claimed itself (that request is not "busy")."""
    from brity_bridge import reregister
    from brity_bridge.history import HistoryStore

    view = {"available": False, "reason": "", "state": "", "progress_text": "", "last": None}
    off = _gate_off(_sync_info(config_dir, source_hash))
    if off:
        # The note's registration was made on another PC and the last read of the server refused a registration
        # from here. `reason_code` names the sentence of the string catalogue (design §5.4). A note that was not
        # read yet follows the ordinary rules below; the press reads the server first (bridge, helper).
        from brity_bridge import note_files

        view.update(reason=note_files.text(off), reason_code=off)
        return view
    try:
        state, request = reregister.request_state(config_dir, source_hash)
    except Exception:  # noqa: BLE001 - unsure: the button stays off
        view["reason"] = reregister.REASON_UNKNOWN
        return view
    if own_request:
        state = ""
    if state == "done" and not reregister.is_reanalyze(request):
        view["last"] = {"ok": bool(request.get("ok")), "text": _shown_text(request.get("message"))}
    if state in ("queued", "running") and reregister.is_reanalyze(request):
        # REANALYZE-01: [다시 분석] of this note is running; this button waits for it.
        view.update(state="", reason=reregister.REASON_RUNNING)
        return view
    if state in ("queued", "running"):
        view.update(state=state, reason=reregister.REASON_RUNNING,
                    progress_text="다시 등록할 차례를 기다리는 중이에요…")
        if state == "running":
            progress = capture_store.read_progress(paths.bridge_state_dir(config_dir))
            if progress.get("active") and progress.get("step") in _REREG_PROGRESS:
                view["progress_text"] = _REREG_PROGRESS[progress["step"]]
                if progress["step"] == "analyze" and progress.get("message"):
                    # AI-SHOWN-01: the AI and model the run sends to, ahead of the progress words.
                    view["progress_text"] = f"{progress['message'][:60]} · {view['progress_text']}"
        return view
    try:
        history = HistoryStore(paths.history_path(config_dir))
        history.load()
        completed = history.is_completed(source_hash)
    except Exception:  # noqa: BLE001 - the duplicate record cannot be read: never offer a second registration
        view["reason"] = reregister.REASON_UNKNOWN
        return view
    if original_state == "busy":
        # NOTE-LOCK-READ-01: the lock still held after the wait is not by itself a run of this note.
        reason = reregister.REASON_RUNNING if _outline_running(config_dir, source_hash) else reregister.REASON_UNKNOWN
    elif ai_wait == "live":
        reason = reregister.REASON_AI_WAIT
    elif unread:
        reason = reregister.REASON_UNKNOWN
    elif delivery and any(action.get("status") in outbox.UNRESOLVED for action in delivery.get("actions") or ()):
        reason = reregister.REASON_DELIVERY
    elif completed or label == "등록함":
        reason = reregister.REASON_REGISTERED
    elif label == "일부만 등록":
        reason = reregister.REASON_PARTIAL
    elif delivery is not None:
        reason = reregister.REASON_DELIVERY
    elif label in _REREG_NOTHING_LABELS:
        reason = reregister.REASON_NOTHING
    elif label not in ("등록 못 함", "AI 없이 저장"):   # AI-OFF-01: a note kept without an AI registered nothing either
        reason = reregister.REASON_NOT_FAILED
    elif original_state != "saved":
        reason = reregister.REASON_UNSAVED
    else:
        reason = AI_OFF_TEXT if ai_off_now(config_dir) else ""
    view.update(available=not reason, reason=reason)
    return view


def _outline_running(config_dir, source_hash: str) -> bool:
    """Whether a 요약정리 run of this note is really going (this app's own job or the helper's file)."""
    try:
        return structure_summary.status(config_dir, source_hash).get("state") == "running"
    except Exception:  # noqa: BLE001 - not known: not shown as running
        return False


def reanalyze_view(config_dir: Path, source_hash: str, original_state: str, ai_wait: str,
                   outline_running: bool | None = None, document=None) -> dict:
    """REANALYZE-01 (owner 2026-12-03): [다시 분석] of a handled note. Always drawn; off with its reason while the note
    is being processed or waits for the AI, or when its message was not saved here. Its last result for a while.
    NOTE-LOCK-READ-01 (LOCK/PEND, C6/C8): 「처리 중이에요」 only for a [다시 분석]/[다시 등록] request that is queued or
    running, or a 요약정리 run that is going. A read that did not get the note's lock is "not known", never busy."""
    from brity_bridge import reanalyze, reregister

    # ONE-AGAIN-BUTTON-01: the grey line names attachments only for a note that has them.
    view = {"available": False, "reason": "", "state": "", "progress_text": "", "last": None,
            "hint": reanalyze.hint(document) if document is not None else reanalyze.HINT}
    try:
        state, request = reregister.request_state(config_dir, source_hash)
    except Exception:  # noqa: BLE001 - unsure: the button stays off
        view["reason"] = reregister.REASON_UNKNOWN
        return view
    if state == "done" and reregister.is_reanalyze(request):
        view["last"] = {"ok": bool(request.get("ok")), "text": _shown_text(request.get("message"))}
    if state in ("queued", "running"):
        mine = reregister.is_reanalyze(request)
        view.update(state=state if mine else "", reason=reanalyze.REASON_RUNNING,
                    progress_text="다시 분석하는 중이에요… 이 창을 닫아도 계속해요." if mine else "")
        return view
    if original_state == "busy":
        running = _outline_running(config_dir, source_hash) if outline_running is None else outline_running
        view["reason"] = reanalyze.REASON_RUNNING if running else reregister.REASON_UNKNOWN
    elif ai_wait == "live":
        view["reason"] = reanalyze.REASON_AI_WAIT
    elif original_state != "saved":
        view["reason"] = reanalyze.REASON_UNSAVED
    view["available"] = not view["reason"]
    return view


def reregister_state(config_dir, source_hash, *, own_request: bool = False) -> dict:
    """reregister_view() for one note from its own records (the bridge and the helper check again with it)."""
    config_dir = Path(config_dir)
    source_hash = _text(source_hash)
    state_dir = paths.bridge_state_dir(config_dir)
    if not _SOURCE_HASH_RE.fullmatch(source_hash):
        return {"available": False, "reason": "", "state": "", "progress_text": "", "last": None}
    attempts = capture_store.read_board_attempts(state_dir, source_hash, "")
    if not attempts:
        return {"available": False, "reason": "", "state": "", "progress_text": "", "last": None}
    latest = attempts[-1]
    account = _session_account(config_dir)
    _entry, delivery, unread = _delivery(config_dir, source_hash, account)
    _document, original_state = _message(state_dir, source_hash, account, DETAIL_LOCK_WAIT)
    ai_wait = _ai_wait_state(config_dir, latest)
    _tone, label = _message_status(latest, delivery, unread, ai_wait)
    return reregister_view(config_dir, source_hash, label, delivery, unread, ai_wait, original_state,
                           own_request=own_request)


# HOTKEY-OUT-01: the kinds that were turned off when the press was processed, as grey lines.
_OFF_LABELS = {
    "work_calendar": "행정 업무 일정",
    "school_calendar": "학사일정 캘린더 일정",
    "work_tasks": "행정 업무 할 일 체크리스트",
    "homeroom_tasks": "조종례 담임 안내 할 일 체크리스트",
    "student_notices": "학생 안내 초안",
}
_OFF_FIXED_NOTE = "꺼 둔 종류는 나중에 켜도 이미 처리한 이 메시지에는 추가로 만들지 않아요."
_OFF_AGAIN_NOTE = "[기본 설정 → 메신저 내 단축키 입력 후 생성]에서 켠 뒤 같은 쪽지에서 단축키를 다시 누르면 등록해요."


def _off_lines(document, latest, has_items: bool) -> list[str]:
    """What was recorded at processing time, never the current setting: the checked content's own
    record when there is one, else the opened attempt's."""
    recovery = _recovery(document) if isinstance(document, dict) else {}
    kinds = recovery.get("outputs_off") if isinstance(recovery.get("checked_actions"), list) else None
    if not isinstance(kinds, list):
        kinds = latest.get("outputs_off")
    lines = [f"{_OFF_LABELS[kind]} · 꺼 두어 만들지 않음" for kind in _OFF_LABELS
             if isinstance(kinds, list) and kind in kinds]
    if lines:
        lines.append(_OFF_FIXED_NOTE if has_items else _OFF_AGAIN_NOTE)
    return lines


def _empty_text(latest, original_state: str) -> str:
    if latest.get("ok") is True:
        if latest.get("stage") == "duplicate":
            return "이미 등록한 메시지라 새로 만들지 않았어요."
        if latest.get("outputs_all_off") is True:
            return "단축키로 만들 것을 모두 꺼 두어 분석하지 않고 쪽지만 보관했어요."
        if latest.get("ai_off") is True:
            return "AI가 연결되지 않아 분석하지 않고 쪽지만 저장했어요. [기본 설정 → AI 연결]에서 연결한 뒤 같은 쪽지에서 단축키를 다시 누르면 등록해요."
        if latest.get("outputs_off"):
            return "켜 둔 종류로는 등록할 것이 없어 아무것도 만들지 않았어요."
        return "분석 결과 일정·할 일이 없어 아무것도 만들지 않았어요."
    if original_state == "other-owner":
        return _ORIGINAL_MISSING["other-owner"]
    if original_state == "busy":
        return _ORIGINAL_MISSING["busy"]
    return "등록하지 못해 등록한 내용이 없어요."


def _drive_open_url(link: str, account: str | None, name: str = "") -> str:
    """What [Google Drive에서 열기] opens: the file's own Drive link, through Google's account
    chooser when the signed-in account is known, so a browser on another account still opens it (LOGIN-23).
    HWP-DOWNLOAD-01: for a 한글 file (name ends in .hwp or .hwpx) the link is its download form, because
    Drive's viewer cannot show it; the button is then [Google Drive에서 내려받기]."""
    if not drive_attachments.is_drive_link(link):
        return ""
    if drive_attachments.downloads_instead(name):
        # The download names the account itself (authuser); the account chooser loses it on the way (403).
        return drive_attachments.download_link(link, account or "")
    if account:
        try:
            from dashboard import external_url
            return external_url.with_google_account(link, account)
        except Exception:  # noqa: BLE001 - the plain Drive link still opens the file
            pass
    return link


def _cloud_record(attempts: list[dict]) -> tuple[dict, str]:
    """(Drive state and link by file name, sentence) of the attempt that tells the most:
    the newest one whose files are all in Drive, else the newest one that has a Drive state."""
    stated = [row for row in attempts if _text(row.get("attachment_cloud_status"))]
    source = next((row for row in reversed(stated) if row.get("attachment_cloud_status") == "uploaded"),
                  stated[-1] if stated else None)
    if source is None:
        return {}, ""
    by_name = {}
    for entry in source.get("attachment_files") or ():
        if isinstance(entry, dict) and _text(entry.get("name")) and _text(entry.get("cloud")):
            by_name[_text(entry.get("name"))] = (_text(entry.get("cloud")), _text(entry.get("cloud_link")))
    return by_name, _shown_text(source.get("attachment_cloud_detail"))


def _not_sent_text(document, name: str, method: str) -> str:
    """IMG-NOT-SENT-01 (C11): why a picture or scanned PDF that was read is not in the analysis, from what the
    record confirms. The AI is named only when a saved run of this note lists the file among the ones it was
    not handed (runs[].analysis_ai); Codex takes pictures, so there it was the count or the size of one request."""
    from brity_bridge import ai_cli

    scanned = method == "pdf-media"
    provider = meta_why = ""
    runs = document.get("runs") if isinstance(document, dict) else None
    for run in reversed(runs if isinstance(runs, list) else []):
        meta = run.get("analysis_ai") if isinstance(run, dict) else None
        if isinstance(meta, dict) and name in (meta.get("attachments_not_read") or ()):
            provider, meta_why = _text(meta.get("provider")), _text(meta.get("not_sent_why"))
            break
    if meta_why == "server-size":
        # NOTE-AI-KEYS-01: sent through the admin's key, which takes no uploaded file (note_ai_server.LARGE_NOT_SENT).
        return "관리자가 저장한 AI 키로는 이렇게 큰 파일을 보낼 수 없어 이 파일 내용은 분석에서 뺐어요"
    label = ai_cli.LABELS.get(provider, "")
    if not label:
        return "스캔한 PDF의 내용은 AI에 보내지 못해 분석에서 뺐어요" if scanned else _ANALYSIS_LABELS["excluded-not-sent"]
    if scanned:
        return f"고른 AI({label})에는 스캔한 PDF를 보낼 수 없어 이 파일 내용은 분석에서 뺐어요"
    if provider == "codex_cli":
        return (f"한 번에 보낼 수 있는 그림 수({ai_cli.MAX_IMAGES}장)나 용량({ai_cli.IMAGE_LIMIT_BYTES // (1024 * 1024)}MB)을 넘어 "
                "이 그림 내용은 분석에서 뺐어요")
    return f"고른 AI({label})에는 그림을 보낼 수 없어 그림 내용은 분석에서 뺐어요"


def _later_drive_links(config_dir, source_hash) -> dict:
    """ATTACH-SHOWN-01: file name -> Drive link of a file that a later note_drive.sync (the helper filling the
    note's folder, or [다시 분석]) put in Drive after the press that could not (e.g. signed out then). One read of
    this PC's note-drive record; nothing is written or sent. No record, an unreadable one, or one name with two
    different files gives no link for that file, so the table keeps what the press recorded (C6, C7)."""
    record = note_drive.read_record(config_dir, source_hash) if config_dir is not None else None
    rows = drive_attachments.clean_rows(record.get("rows")) if isinstance(record, dict) else None
    links: dict = {}
    for row in rows or ():
        if row.get("state") in drive_attachments.LINKED_STATES and row.get("file_url"):
            links.setdefault(row["name"], set()).add(row["file_url"])
    return {name: next(iter(found)) for name, found in links.items() if len(found) == 1}


def _attachments(attempts: list[dict], document, account: str | None = None, later: dict | None = None) -> dict:
    # The file rows and their sentences come from one attempt (2026-11-26): the newest one that made the
    # registration, not a later repeat press, whose own reading said "read" of a file the registering
    # run had left out. A record with no such attempt keeps the newest one with files, as before.
    source = capture_store.files_attempt(attempts)
    files = []
    if source is not None:
        for entry in source["attachment_files"]:
            if isinstance(entry, dict) and _text(entry.get("name")):
                files.append({
                    "name": _text(entry.get("name")),
                    "read": _ANALYSIS_LABELS.get(_text(entry.get("analysis")), ""),
                    "link": _LINK_LABELS.get(_text(entry.get("calendar_link")), ""),
                    "analysis": _text(entry.get("analysis")), "calendar_link": _text(entry.get("calendar_link")),
                    "read_method": _text(entry.get("read_method")),
                })
    else:
        names = next((row["attachment_names"] for row in reversed(attempts)
                      if isinstance(row.get("attachment_names"), list) and row["attachment_names"]), [])
        files = [{"name": _text(name), "read": "", "link": "", "analysis": "", "calendar_link": ""}
                 for name in names if _text(name)]
    cloud, cloud_note = _cloud_record(attempts)
    ai_notes = _unread_ai_notes(document)
    again = _reanalysis_reads(document, source)
    steps_of = _unread_steps(document, source, bool(again))
    for file in files:
        state, link = cloud.get(file["name"], ("", ""))
        if state not in drive_attachments.LINKED_STATES and later:
            # ATTACH-SHOWN-01: the file went to Drive after this press; the press's "not uploaded" is not shown.
            found = later.get(file["name"]) or next((url for known, url in later.items() if _same_name(file["name"], known)), "")
            if found:
                state, link = "uploaded", found
        file["cloud"] = _CLOUD_LABELS.get(state, "")
        # The button is always drawn; it opens something only for a file that is in Drive.
        file["cloud_url"] = (_drive_open_url(link, account, file["name"])
                             if state in drive_attachments.LINKED_STATES else "")
        # HWP-DOWNLOAD-01: the button says what it does, also while it is off (C11).
        file["cloud_download"] = drive_attachments.downloads_instead(file["name"])
        # ATT-TABLE-01 (owner 2026-11-26 「3개 다 필요 없는 정보야 … 그냥 파일 이름이 잘 보이게 해」): only a
        # problem of this file is told, in one short line under its name; a file that is fine has none.
        analysis = file.pop("analysis")
        method = file.pop("read_method", "")
        # IMG-NOT-SENT-01: an older record wrote "unsupported format" for a picture or scanned PDF that was read
        # and only not handed to the AI. It is judged here when read; the saved row is not rewritten.
        if analysis == "excluded-unsupported" and method in pipeline.NOT_SENT_METHODS:
            analysis = "excluded-not-sent"
        # REANALYZE-01 (owner 2026-12-03): a newer [다시 분석] read tells how the file was read now; the label of
        # the press or merge before it (e.g. an .odt an older version could not read) is not shown any more.
        reread = again.get(file["name"], "")
        if reread == "missing":
            analysis = "not-read"
        elif reread:
            analysis = reread
            file["read"] = _ANALYSIS_LABELS.get(reread, "")
        file["problem"] = _file_problem(analysis, file.pop("calendar_link"), state)
        if analysis == "excluded-not-sent":
            file["problem"] = _not_sent_text(document, file["name"], method)
            file["read"] = file["problem"]
        if reread == "missing":
            file["problem"] = "이 컴퓨터에서 찾지 못했어요"
        if analysis == "excluded-unread-here" and ai_notes.get(file["name"]):
            # UNREAD-AI-01: the AI's sentence from this note's outline request, made from the facts each
            # reader found; without it the fixed sentence above stays.
            file["problem"] = ai_notes[file["name"]]
        if analysis == "excluded-unread-here" and Path(file["name"]).suffix.lower() in _ODF_SUFFIXES:
            # ODF-REASON-01 (C11): an OpenDocument file is told by the built-in reader's confirmed reason; Office
            # would not help, so no sentence about a program is shown for it (also not an older AI sentence).
            from brity_bridge import office_read

            file["problem"] = office_read.odf_reason_message(steps_of.get(file["name"], ""))
        if (source is not None and source.get("attachment_reason_code") == "missing"
                and file["problem"] in ("", _ANALYSIS_LABELS["not-read"]) and not _file_here(document, file["name"])):
            file["problem"] = "이 컴퓨터에서 찾지 못했어요"   # the press (or 다시 등록하기) stopped on this file
        file["drive_why"] = "" if file["cloud_url"] else _drive_why(state, source)
    note = _shown_text(source.get("attachment_link_detail")) if source is not None else next(
        (_shown_text(row.get("attachment_link_detail")) for row in reversed(attempts)
         if _shown_text(row.get("attachment_link_detail"))), "")
    message = document.get("message") if isinstance(document, dict) else None
    folder = _text(message.get("attachment_dir")) if isinstance(message, dict) and files else ""
    # The notice of the same attempt the file rows come from (ATT-OFFICE-01).
    unread_note = _shown_text(source.get("attachment_unread_note")) if source is not None else ""
    if again and all(state == "included" for state in again.values()):
        unread_note = ""   # REANALYZE-01: the newer read left no file out
    return {"files": files, "note": note, "cloud_note": cloud_note, "unread_note": unread_note, "folder": folder}


_REREAD_ANALYSIS = {"read": "included", "media": "included", "same": "included",
                    "unread": "excluded-unread-here", "unsupported": "excluded-unsupported", "missing": "missing"}


def _reanalysis_reads(document, source) -> dict:
    """REANALYZE-01: file name -> the analysis state of the newest [다시 분석] read, when that read is newer than
    the attempt the file rows come from (a later press or [다시 등록하기] tells its own reading). {} otherwise."""
    again = document.get("reanalysis") if isinstance(document, dict) else None
    if not isinstance(again, dict) or not isinstance(again.get("files"), list):
        return {}
    when = _text((source or {}).get("when"))
    if when and _text(again.get("at")) < when:
        return {}
    found = {}
    for row in again["files"]:
        if isinstance(row, dict) and _text(row.get("name")) and _text(row.get("state")) in _REREAD_ANALYSIS:
            # A file read in one original and the same content again in another counts as read.
            name = _text(row.get("name"))
            state = _REREAD_ANALYSIS[_text(row.get("state"))]
            if found.get(name) != "included":
                found[name] = state
    return found


def _unread_steps(document, source, reread: bool) -> dict:
    """ODF-REASON-01: file name -> what each reader found for a file left out ("hwp:failed;direct:encrypted"), from
    the newer [다시 분석] read when there is one, else from the attempt the file rows come from."""
    if reread:
        again = document.get("reanalysis") if isinstance(document, dict) else None
        rows = again.get("unread_facts") if isinstance(again, dict) else None
    else:
        rows = (source or {}).get("attachment_files")
    found = {}
    for row in rows if isinstance(rows, list) else ():
        if isinstance(row, dict) and _text(row.get("name")):
            found.setdefault(_text(row.get("name")), _text(row.get("steps") if reread else row.get("read_steps")))
    return found


def _unread_ai_notes(document) -> dict:
    """UNREAD-AI-01: file name -> the AI's sentence about why it could not be read, from the saved outline."""
    saved = document.get("structure_summary") if isinstance(document, dict) else None
    notes = saved.get("unread_notes") if isinstance(saved, dict) else None
    return {_text(row.get("name")): _shown_text(row.get("text")) for row in notes or ()
            if isinstance(row, dict) and _text(row.get("name")) and _shown_text(row.get("text"))}


def _drive_why(state: str, source) -> str:
    """Why [Google Drive에서 열기] is off for a file (DRIVE-ALWAYS-01): the upload's own state when it has one,
    else what this press did. A message with nothing to register is uploaded too since 2026-12-02, so "no
    calendar item" is a reason only for a message handled before that."""
    if state and state not in drive_attachments.LINKED_STATES:
        return _CLOUD_LABELS.get(state, "Google Drive에 올리지 못했어요")
    if state:
        return "Google Drive 주소를 확인하지 못했어요"
    if source is not None and source.get("drive_files_off") is True:
        return "이 쪽지를 처리할 때 Google Drive 올리기를 꺼 두어 올리지 않았어요"
    if source is not None and source.get("ok") is not True:
        return "등록을 마치지 못해 Google Drive에 아직 올리지 않았어요"
    if source is not None and source.get("attachment_link_status") == "no-calendar":
        return "이 쪽지를 처리할 때는 일정이 없는 쪽지의 첨부파일을 Google Drive에 올리지 않았어요"
    return "이 쪽지를 처리할 때 Google Drive에 올리지 않았어요"


def _file_here(document, name: str) -> bool:
    """Whether a file of the note is in the folder it was read from (one stat, nothing opened)."""
    message = document.get("message") if isinstance(document, dict) else None
    folder = _text(message.get("attachment_dir")) if isinstance(message, dict) else ""
    try:
        return bool(folder) and Path(folder, Path(name).name).is_file()
    except (OSError, ValueError):
        return True   # unsure: not told as missing


_LINK_PROBLEMS = {"not-confirmed": "일정에 넣었는지 확인하지 못했어요"}


def _file_problem(analysis: str, calendar_link: str, cloud_state: str) -> str:
    """ATT-TABLE-01: the one thing that went wrong for a file, or "" (read, and in Drive or on this PC only by choice)."""
    if analysis and analysis != "included":
        return _ANALYSIS_LABELS.get(analysis, "")
    if cloud_state and cloud_state not in drive_attachments.LINKED_STATES and cloud_state not in ("reused", "same", "uploaded"):
        return _CLOUD_LABELS.get(cloud_state, "")
    return _LINK_PROBLEMS.get(calendar_link, "")


def _sender_text(attempts: list[dict], document) -> str:
    """Who sent the message and when, if the capture kept them (a screen capture keeps neither)."""
    message = document.get("message") if isinstance(document, dict) else None
    message = message if isinstance(message, dict) else {}

    def kept(field: str, row_field: str) -> str:
        value = " ".join(_text(message.get(field)).split())[:64]
        if value:
            return value
        return next((_text(row.get(row_field)).strip() for row in reversed(attempts)
                     if _text(row.get(row_field)).strip()), "")

    sender, sent = kept("sender", "message_sender"), kept("sent_at", "message_sent_at")
    try:
        sent = f"{datetime.fromisoformat(sent):%Y-%m-%d %H:%M}" if sent else ""
    except ValueError:
        pass  # shown as it was read
    parts = (f"보낸 사람 {sender}" if sender else "", f"보낸 때 {sent}" if sent else "")
    return " · ".join(part for part in parts if part)


def _split_text(counts: dict[str, int], total: int, done: int | None = None) -> str:
    """The sentence under 등록한 항목 (REG-ITEMS-01): what this message made, and how much of it is registered."""
    if not total:
        return ""
    parts = _counts_text(counts, "", "건")
    kinds = sum(1 for kind in _KIND_ORDER if counts.get(kind))
    made = parts if kinds == 1 else f"{parts}, 모두 {total}건"
    if done is None or done >= total:
        return f"이 메시지에서 {made}을 등록했어요."
    if done == 0:
        return f"이 메시지에서 등록할 항목은 {made}이에요. 아직 등록하지 못했어요."
    return f"이 메시지에서 등록할 항목은 {made}이에요. 그중 {done}건을 등록했어요."


def _long_summary(document) -> str:
    """The shortened text the AI analysed when the attachments were too long (gemini_analyze)."""
    text = _text(_recovery(document).get("analysis_input_text")) or next(
        (_text(run.get("analysis_input_text")) for run in reversed(_runs(document))
         if _text(run.get("analysis_input_text"))), "")
    return text.split(_LONG_SUMMARY_MARK, 1)[1].strip() if _LONG_SUMMARY_MARK in text else ""


def _merged_earlier_rows(state_dir: Path, document, account: str | None) -> list[dict]:
    """NOTE-MERGE-01: the 처리 기록 rows the picked notes had before they were merged, each marked with the
    original it belongs to (① 쪽지). A picked note that was itself a merged note brings its own originals' rows
    too. A row that registered something the merge removed says so."""
    numbers = {leaf["source_hash"]: note_merge.number(index) for index, leaf in enumerate(note_merge.leaves(document))}
    out: list[dict] = []
    seen: set[str] = set()

    def walk(current) -> None:
        merge = note_merge.merge_of(current) or {}
        removed = {_text(row.get("source_hash")) for row in merge.get("removals") or ()
                   if isinstance(row, dict) and row.get("status") == "removed"}
        for picked in note_merge.picked_hashes(current):
            if picked in seen:
                continue
            seen.add(picked)
            try:
                rows = capture_store.read_board_attempts(state_dir, picked, "")
            except OSError:
                rows = []
            inner, _state = _message(state_dir, picked, account, 1.0)
            nested = inner is not None and note_merge.merge_of(inner) is not None
            if nested:
                walk(inner)
            label = "앞서 통합한 쪽지" if nested else (f"{numbers[picked]} 쪽지" if picked in numbers else "원래 쪽지")
            for row in rows:
                failed = row.get("ok") is False
                registered = any(item.get("result") in _DONE for item in _row_items(row))
                summary, reason = _shown_text(row.get("summary")), _shown_text(row.get("reason")) if failed else ""
                if nested and row.get("ok") is True and row.get("stage") == "done" and isinstance(row.get("merge"), dict):
                    summary, reason = note_merge.history_text(row["merge"], row)
                if not failed and registered and picked in removed:
                    reason = (reason + " " if reason else "") + "통합하면서 지웠어요."
                out.append({"when_text": _full_when(row.get("when")), "summary": summary, "reason": reason,
                            "source": label, "_when": _text(row.get("when"))})

    walk(document)
    return out


def detail(config_dir, source_hash, when="") -> dict:
    """Everything one press produced for the opened board row, ready to draw and print.

    check_problems (validator wording) stays out, as on the board before this view.
    """
    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    source_hash = _text(source_hash)
    if source_hash and not _SOURCE_HASH_RE.fullmatch(source_hash):
        return {"found": False}
    attempts = capture_store.read_board_attempts(state_dir, source_hash, _text(when))
    if not attempts:
        return {"found": False}
    latest = attempts[-1]
    now = datetime.now()
    account = _session_account(config_dir)
    entry, delivery, unread = _delivery(config_dir, source_hash, account)
    info = _sync_info(config_dir, source_hash)
    document, original_state = _message(state_dir, source_hash, account, DETAIL_LOCK_WAIT)
    retryable = False
    if (entry is None and not unread and original_state in {"saved", "missing"}
            and latest.get("ok") is False and latest.get("retry")):
        retryable = pipeline.saved_capture_retry_available(config_dir, source_hash, _text(latest.get("when")))
    items = _items(document, entry, latest, delivery, _saved_places(attempts),
                   pipeline._load_profile(config_dir), now,
                   files_in_drive=any(state in drive_attachments.LINKED_STATES
                                      for state, _link in _cloud_record(attempts)[0].values()),
                   # Only for a registration this PC made: another PC's record is shown as it was recorded.
                   reasons=None if _elsewhere(info) else reg_reason.read(config_dir, source_hash))
    if _elsewhere(info):
        for item in items:
            # Recorded by the PC that registered it; this PC has not checked it and cannot decide it (C6, C8).
            item["elsewhere"] = True
    long_summary = _long_summary(document)
    counts = {kind: sum(item["kind"] == kind for item in items) for kind in _KIND_ORDER}
    ai_wait = _ai_wait_state(config_dir, latest)
    tone, label = _message_status(latest, delivery, unread, ai_wait)
    original = _original(document, original_state)
    # NOTE-MERGE-01: a merged note shows its original notes: numbered head lines, each original's own 원문,
    # the files by the note they came with, and the originals' earlier 처리 기록 rows with the merge row.
    merged = note_merge.merge_of(document) if document is not None else None
    merged_view = None
    if merged:
        merged_view = {"count": len(note_merge.leaves(document)), "lines": note_merge.origin_lines(document, now)}
        originals = []
        for index, leaf in enumerate(note_merge.leaves(document)):
            leaf_document, leaf_state = _message(state_dir, leaf["source_hash"], account, 1.0)
            originals.append({**_original(leaf_document, leaf_state), "no": note_merge.number(index)})
        original = {**original, "saved": any(row["saved"] for row in originals) or original["saved"], "merged": originals}
    old = bool(delivery and delivery.get("old") and not delivery.get("skipped"))
    # The outline summary a button press made (SUMMARY-OUTLINE-01): the checked outline saved in this
    # message's file, and whether the button can work now. Read from this PC only.
    outline = structure_summary.view(config_dir, document, source_hash)
    message = document.get("message") if isinstance(document, dict) else None
    if isinstance(outline.get("meta"), dict) and outline["meta"].get("files") and isinstance(message, dict):
        # ORIG-HEAD-01: the card's head shows each file with its size on this PC, as the 메시지 원문 head does.
        outline["meta"]["file_rows"] = [{"name": name, "size": _local_size_text(message, name)}
                                        for name in outline["meta"]["files"]]
    # A retried attempt is folded into one row that keeps the time of the attempt it replaced.
    first_when = _text(attempts[0].get("original_when")) or _text(attempts[0].get("when"))
    title = _remember_title(source_hash, account,
                            structure_summary.note_title(document) if document is not None else "")
    rereg = reregister_view(config_dir, source_hash, label, delivery, unread, ai_wait, original_state)
    again = reanalyze_view(config_dir, source_hash, original_state, ai_wait,
                           outline_running=(outline.get("run") or {}).get("state") == "running", document=document)
    lead = _lead(latest, delivery, unread, retryable, ai_wait)
    if rereg.get("available") or rereg.get("state") in ("queued", "running"):
        # REREG-BUTTON-01 (C11): in this window the way to run the note again is its own [다시 등록하기],
        # not the Brity hotkey (also while that button runs). The capture toast and the status window keep
        # the press wording.
        if lead:
            lead = {**lead, "text": button_guidance(lead.get("text"))}
        if rereg.get("last"):
            rereg["last"] = {**rereg["last"], "text": button_guidance(rereg["last"].get("text"))}
    shown_tone, shown_label = _merged_status(tone, label, latest)
    split_text = _split_text(counts, len(items), sum(item["status"]["tone"] == "g" for item in items))
    if merged_view and split_text.startswith("이 메시지에서 "):
        split_text = f"쪽지 {merged_view['count']}개를 통합한 내용으로 " + split_text[len("이 메시지에서 "):]
    attachments = _attachments(attempts, document, account,
                               _later_drive_links(config_dir, source_hash) if original_state == "saved" else None)
    attempt_rows = [
        {"when_text": _full_when(row.get("when")), "summary": _shown_text(row.get("summary")),
         "reason": _shown_text(row.get("reason")) if row.get("ok") is False else "",
         # REREG-01: an attempt started by [다시 등록하기] instead of a hotkey press.
         "source": reregister.SOURCE_LABEL if row.get("trigger") == "reregister" else "",
         "_when": _text(row.get("when"))}
        for row in attempts
    ]
    if merged_view:
        for file in attachments["files"]:
            file["origin"] = note_merge.file_origin(document, file["name"])
            file["origin_no"] = note_merge.number(file["origin"]) if file["origin"] >= 0 else ""
        # Files of one original stay together, in the order of the originals (a file no original names comes last).
        attachments["files"].sort(key=lambda file: file["origin"] if file["origin"] >= 0 else len(merged_view["lines"]))
        for shown, row in zip(attempt_rows, attempts):
            if row.get("trigger") == note_merge.TRIGGER:
                shown["source"] = note_merge.SOURCE_LABEL
            if row.get("ok") is True and row.get("stage") == "done" and isinstance(row.get("merge"), dict):
                shown["summary"], shown["reason"] = note_merge.history_text(row["merge"], row)
        attempt_rows.extend(_merged_earlier_rows(state_dir, document, account))
        attempt_rows.sort(key=lambda shown: shown["_when"])
    for shown in attempt_rows:
        shown.pop("_when", None)
    # RUN-LOG-HIDE-01 (owner 2026-12-04): the 처리 기록 card only repeats the table above it when the note was
    # handled once and that one run succeeded. It is drawn for everything else: several runs, a failed run, a
    # repeated press, [다시 등록하기], a merge and its earlier rows. Decided here, the window only obeys.
    # A failed run that was retried is folded into one row that keeps the failed run's time (original_when):
    # that row is not one clean run, so the card stays.
    only = attempts[0] if len(attempts) == 1 and len(attempt_rows) == 1 and not merged_view else None
    attempts_card = not (only is not None and only.get("ok") is True and only.get("stage") in ("done", "ok")
                         and not _text(only.get("trigger"))
                         and _text(only.get("original_when")) in ("", _text(only.get("when"))))
    return {
        "found": True,
        "source_hash": source_hash,
        "when": _text(latest.get("when")),
        # 처리한 때 is the first processing (owner 2026-11-26); a later press is the last re-read.
        "when_text": _full_when(first_when or latest.get("when")),
        "last_when_text": _full_when(latest.get("when")) if first_when and first_when != _text(latest.get("when")) else "",
        "sender_text": _sender_text(attempts, document),
        "attempt_total": len(attempts),
        "status": {"tone": shown_tone, "label": shown_label},
        "preview": title or _preview(latest),
        "merge": merged_view,
        "lead": lead,
        "original": original,
        "items": items,
        "long_summary": long_summary,
        "outline": outline,
        "empty_text": _empty_text(latest, original_state),
        "off_lines": _off_lines(document, latest, bool(items)),
        "split_text": split_text,
        "notice_text": NOTICE_PLACE_TEXT if any(
            item["kind"] == "notice" and item["status"]["tone"] == "g" for item in items) else "",
        "attachments": attachments,
        "attempts": list(reversed(attempt_rows)),
        "attempts_card": attempts_card,
        "retry": {"available": bool(retryable)},
        "reregister": rereg,
        "reanalyze": again,
        # DRIVE-NOTE-FOLDER-01: this note's Google Drive folder as this PC's last sync found it.
        "drive_note": note_drive.view(config_dir, source_hash),
        # The note's record in Drive (note_restore): adopted = this PC took the note from another PC; here = the
        # newest revision this PC knows is its own; updated_at = when a newer revision replaced this PC's copy;
        # register_off = the code of why [AI로 처음부터 다시 등록] and [통합] are off here ("" when they are not).
        # elsewhere = the note's registration was made on another PC; gate = what the last read of the server in
        # this process said for such a note (_gate_view). files = the fetch of its attachments (note_files.view).
        "synced": {"adopted": bool(info.get("adopted")), "rev": info.get("rev") or 0, "here": bool(info.get("here")),
                   "updated_at": _text(info.get("updated_at")),
                   "register_off": _gate_off(info), "elsewhere": _elsewhere(info), "gate": _gate_view(info),
                   "files": note_files_view(config_dir, source_hash)},
        "decision_old": old,
        "attention": sum(item["status"]["tone"] == "y" for item in items),
        # MSG-ITEMS-01: the summary print is the outline and the shortened long text (not the registered items).
        "print": {"original": bool(original["saved"]), "summary": bool(long_summary or outline["layout"])},
    }


# ---------- PHONE-STAGES-01 (owner 2026-12-09, design §8.3): the 쪽지 screen text for the teacher phone app ----------
# The phone draws a note from its record in Drive; it never runs this file. The PC puts there the finished text of
# its own 쪽지 window, made by detail() above (one implementation of the status chip, the 등록내역 rows and the dates).
# Built from an allow-list, never by deleting from detail(): a field added to detail() later stays on the PC until it
# is named here. Nothing that only works on this PC passes: buttons, gates, AI waits, paths, file sizes of this PC.
PHONE_VIEW_SCHEMA = 1
PHONE_VIEW_KEYS = ("title", "when_text", "sender_text", "split_text")
PHONE_ORIGINAL_KEYS = ("saved", "missing_text", "body", "attachments", "first_seen_text", "formatted")
PHONE_HEAD_KEYS = ("title", "sender", "sent", "to", "files_note")
PHONE_ITEM_KEYS = ("key", "kind", "place", "title", "when", "date_text", "priority", "body", "activity", "files",
                   "status", "reason", "reason_ai", "elsewhere")


class ViewBusy(Exception):
    """The note's message file was held by a running operation: its screen text cannot be made now (not "no 원문")."""


def _phone_rows(rows) -> list[dict]:
    return [{"name": _text(row.get("name"))} for row in rows or () if isinstance(row, dict) and _text(row.get("name"))]


def _phone_original(original) -> dict:
    out = {key: original.get(key) for key in PHONE_ORIGINAL_KEYS}
    head = original.get("head")
    out["head"] = ({**{key: head.get(key) for key in PHONE_HEAD_KEYS}, "file_rows": _phone_rows(head.get("file_rows"))}
                   if isinstance(head, dict) else None)
    return out


def phone_view(config_dir, source_hash) -> dict | None:
    """The note's screen text for the phone, or None when this PC holds no row for it. Raises ViewBusy when the
    message file was busy (a view made then would say the 원문 is missing)."""
    shown = detail(config_dir, source_hash)
    if not shown.get("found"):
        return None
    original = shown["original"]
    if not original.get("saved") and original.get("missing_text") == _ORIGINAL_MISSING["busy"]:
        raise ViewBusy(source_hash)
    view = {"schema": PHONE_VIEW_SCHEMA, "status": {"tone": _text(shown["status"].get("tone")),
                                                     "label": _text(shown["status"].get("label"))},
            **{key: shown.get("preview" if key == "title" else key) for key in PHONE_VIEW_KEYS},
            "original": _phone_original(original),
            "items": [{key: item[key] for key in PHONE_ITEM_KEYS if key in item} for item in shown["items"]]}
    if original.get("merged"):
        # NOTE-MERGE-01: a merged note's 원문 is its original notes, numbered as on the PC.
        view["original"]["merged"] = [{**_phone_original(one), "no": _text(one.get("no"))} for one in original["merged"]]
    meta = (shown.get("outline") or {}).get("meta")
    meta = dict(meta) if isinstance(meta, dict) else {}
    if "file_rows" in meta:
        meta["file_rows"] = _phone_rows(meta["file_rows"])   # (a size is the size of the file on this PC)
    view["outline_meta"] = meta
    notice = _phone_notice(config_dir, source_hash)
    if notice is not None:
        view["notice"] = notice
    return view


_merged_seen: dict = {}


def _merged_away(state_dir) -> set:
    """NOTE-MERGE-01: the notes merged into another (daily_notices skips them), read again only when the capture file
    changed. Raises OSError when the file cannot be read."""
    path = capture_store.captures_path(state_dir)
    try:
        info = path.stat()
        mark = (str(path), info.st_mtime_ns, info.st_size)
    except FileNotFoundError:
        return set()
    if _merged_seen.get("mark") != mark:
        _merged_seen.clear()
        _merged_seen.update(mark=mark, hashes=capture_store.merged_from_hashes(capture_store._capture_rows(state_dir)))
    return _merged_seen["hashes"]


def _phone_notice(config_dir, source_hash) -> dict | None:
    """PHONE-NOTICE-01 (owner 2026-12-12 「지금 앱에 없는 것들 전부 다 만들어」): the note's 학생·학부모 알림장 for the phone, the
    same part daily_notices() lists on the PC ({"first": the day the note was first processed, "server_key", "title",
    "items", "headline"?}), or None when the note says nothing to students or parents (or its 종합 정리 is not saved yet).
    Whether it was sent is not in it: the phone asks the server (notice-note-status). Raises ViewBusy like phone_view."""
    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    document, state = _message(state_dir, source_hash, _session_account(config_dir), NOTICE_LOCK_WAIT)
    if state == "busy":
        raise ViewBusy(source_hash)
    message = document.get("message") if state == "saved" and isinstance(document, dict) else None
    try:
        merged = source_hash in _merged_away(state_dir)
    except OSError:
        return None   # not known whether it was merged: no notice this time (the view is made again later)
    if not isinstance(message, dict) or merged:
        return None   # (NOTE-MERGE-01: an original of a merged note has no notice of its own, as in daily_notices)
    seen = [when for when in (_text(message.get("first_seen")), *(_text(run.get("when")) for run in _runs(document)))
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}.*", when)]
    if not seen:
        return None
    try:
        part = (structure_summary.notice_part(document) if structure_summary.has_outline(document)
                else structure_summary.short_notice_part(document)) or {}
    except Exception:  # noqa: BLE001 - a record that cannot be read: the phone counts the note as not read (daily_notices: busy)
        part = {"broken": 1}
    if not part.get("items") and not part.get("broken"):
        return None
    return {"first": min(seen)[:10], "server_key": _notice_server_key(message, source_hash),
            "title": _text(part.get("title")) or "제목 없는 쪽지", "items": part.get("items") or [],
            **({"headline": part["headline"]} if isinstance(part.get("headline"), dict) else {}),
            **({"broken": part["broken"]} if part.get("broken") else {})}   # R2-03: pieces of it could not be read


def phone_props(view) -> dict:
    """The list properties of the record file (the phone's 쪽지 list reads them without opening the record). A value the
    server would refuse is left out (the server refuses the whole record write for one bad property)."""
    head = (view.get("original") or {}).get("head") if isinstance(view, dict) else None
    status = view.get("status") if isinstance(view, dict) and isinstance(view.get("status"), dict) else {}
    props = {"tmFiles": str(min(len(head.get("file_rows") or []), 9999) if isinstance(head, dict) else 0)}
    tone, label = _text(status.get("tone")), " ".join(_text(status.get("label")).split())
    if re.fullmatch(r"[a-z]{1,8}", tone):
        props["tmTone"] = tone
    if label:
        props["tmState"] = label
    notice = view.get("notice") if isinstance(view, dict) else None
    if isinstance(notice, dict) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", _text(notice.get("first"))):
        props["tmNotice"] = notice["first"]   # PHONE-NOTICE-01: the phone reads only these notes' records for its 알림장
    return props


# ---------- CHAT-IMAGE-01 (owner 2026-11-25): the 종합 정리 is the official source of the day's notice ----------
# The notice to students and to parents is the 학생·학부모 안내 part of the 종합 정리 of each note read
# today. No class-queue row is needed. Whether a note's notice went to a reader is kept on this PC, one
# small file a note (brity-bridge/notice-sent/<source hash>.json: times, request ids, results, counts;
# never notice text, a name or an address). It is written BEFORE the request leaves (result "pending"),
# so a send whose answer never came is known as unknown and is not sent again by itself (C7). A file that
# cannot be read blocks that note instead of offering it again. It is a file of its own, not a field of
# the message record: the helper rewrites that record while it works, and another account's record is
# never changed.
NOTICE_READERS = ("students", "parents")
# NOTICE-TAB-01 (owner 2026-11-27): a notice the note names students for goes 1:1 to those students
# (개인톡). The record keeps one entry a student under "personal" ({student id: entry}), so a student
# who was sent a notice is never sent it again, whatever group of students a later press makes.
# "skip": the teacher took this notice off today's list for that reader ([삭제]); it is never offered again.
NOTICE_PERSONAL = "personal"
NOTICE_PERSONAL_MAX = 200
_NOTICE_STUDENT_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_NOTICE_SIG_RE = re.compile(r"^[0-9.]{1,400}$")
NOTICE_SCAN = 400            # newest message files looked at (NOTICE-KEEP-01: any day)
NOTICE_JUST_SENT_S = 15      # a "pending" this young is a send that is just leaving, not an unknown one
_NOTICE_SENT_DIR = "notice-sent"
_NOTICE_RESULTS = ("pending", "sent", "unknown")
_NOTICE_SKIP = "skip"
_NOTICE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,100}$")
_NOTICE_COUNTS = ("recipients", "sent", "partly", "rejected", "unknown", "notAttempted", "noEmail")


def _notice_sent_path(state_dir: Path, source_hash: str) -> Path:
    return Path(state_dir) / _NOTICE_SENT_DIR / f"{source_hash}.json"


def _notice_entry(value) -> dict | None:
    """One reader's entry of a record, checked field by field; None when it is not one.

    {"tries"}: not sent (tries: how often a send is known to have delivered nothing), or
    {"tries", "result", "request_id", "at", "counts"?}; counts: what the parents' send reached, or
    {"tries", "result": "skip", "at"}: taken off the list by the teacher.
    "elsewhere": True (only with result "sent"): this PC did not send it; the entry was written from the server's
    record of a send this PC has no record of making (notice_finish, outcome "server")."""
    if not isinstance(value, dict):
        return None
    tries = value.get("tries", 0)
    if not isinstance(tries, int) or isinstance(tries, bool) or not 0 <= tries <= 99:
        return None
    entry = {"tries": tries}
    result = value.get("result")
    if result is None:
        return entry
    if result == _NOTICE_SKIP:
        if _parse_when(value.get("at")) is None:
            return None
        entry.update(result=result, at=value["at"])
        # "closed": the server refused this skip for good (its error code); it is not posted again (notice_finish "skip-closed").
        if isinstance(value.get("closed"), str) and re.fullmatch(r"[A-Z_]{1,40}", value["closed"]):
            entry["closed"] = value["closed"]
        return entry
    if result not in _NOTICE_RESULTS or not _NOTICE_ID_RE.fullmatch(_text(value.get("request_id"))) \
            or _parse_when(value.get("at")) is None:
        return None
    entry.update(result=result, request_id=value["request_id"], at=value["at"])
    if value.get("elsewhere") is True and result == "sent":
        entry["elsewhere"] = True
    counts = value.get("counts")
    if isinstance(counts, dict):
        entry["counts"] = {key: counts[key] for key in _NOTICE_COUNTS
                           if isinstance(counts.get(key), int) and not isinstance(counts.get(key), bool) and 0 <= counts[key] <= 500}
    return entry


def _read_notice_sent(state_dir: Path, source_hash: str, account: str | None) -> tuple[dict, bool]:
    """(record, blocked). No file: ({}, False). A file that cannot be read, is not a record of this
    kind, or belongs to another account: ({}, True): that note is not offered again (C7)."""
    path = _notice_sent_path(state_dir, source_hash)
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}, False
    except (OSError, ValueError):
        return {}, True
    if not isinstance(raw, dict) or raw.get("v") != 1 or (account is not None and raw.get("account") != account):
        return {}, True
    record = {}
    for reader in NOTICE_READERS:
        if reader in raw:
            entry = _notice_entry(raw[reader])
            if entry is None:
                return {}, True
            record[reader] = entry
    if NOTICE_PERSONAL in raw:
        people = raw[NOTICE_PERSONAL]
        if not isinstance(people, dict) or len(people) > NOTICE_PERSONAL_MAX:
            return {}, True
        record[NOTICE_PERSONAL] = {}
        for student, value in people.items():
            entry = _notice_entry(value) if isinstance(student, str) and _NOTICE_STUDENT_RE.fullmatch(student) else None
            if entry is None:
                return {}, True
            record[NOTICE_PERSONAL][student] = entry
    return record, False


def _write_notice_sent(state_dir: Path, source_hash: str, account: str | None, record: dict) -> None:
    from brity_bridge import atomic_io

    path = _notice_sent_path(state_dir, source_hash)
    path.parent.mkdir(parents=True, exist_ok=True)
    body = {"v": 1, "account": account or "", **{reader: record[reader] for reader in NOTICE_READERS if reader in record}}
    if record.get(NOTICE_PERSONAL):
        body[NOTICE_PERSONAL] = record[NOTICE_PERSONAL]
    atomic_io.atomic_write_text(path, json.dumps(body, ensure_ascii=False, indent=2) + "\n")


def _notice_state(entry: dict | None, blocked: bool, now: datetime, in_flight=()) -> dict:
    """What the window shows for one note and one reader: open, sending, sent, unknown, skip or blocked."""
    if blocked:
        return {"state": "blocked"}
    if not entry or "result" not in entry:
        return {"state": "open"}
    if entry["result"] == _NOTICE_SKIP:
        return {"state": "skip", "at": entry["at"][:16]}
    at = _parse_when(entry["at"])
    age = max(0, int((now - at).total_seconds())) if at else 0
    state = entry["result"]
    if state == "pending":
        # A send of this program that is still running is not an unknown one. After a restart, or when
        # its answer was lost, it is: the window asks the server about it later and never sends it again.
        state = "sending" if entry["request_id"] in in_flight or age < NOTICE_JUST_SENT_S else "unknown"
    view = {"state": state, "at": entry["at"][:16], "request_id": entry["request_id"], "age": age}
    if entry.get("counts"):
        view["counts"] = entry["counts"]
    return view


def _notice_done(record: dict) -> bool:
    """NOTICE-KEEP-01: an older note leaves the list once its notice went (or was taken off with [삭제]) for every
    reader this PC has an entry for, and for at least one. Pending or unknown keeps it there (shown, never re-sent, C7)."""
    entries = [record.get(reader) for reader in NOTICE_READERS if isinstance(record.get(reader), dict) and "result" in record[reader]]
    entries += [entry for entry in (record.get(NOTICE_PERSONAL) or {}).values() if isinstance(entry, dict) and "result" in entry]
    return bool(entries) and all(entry["result"] in ("sent", _NOTICE_SKIP) for entry in entries)


def _recent_note_hashes(state_dir: Path) -> tuple[list[str], int]:
    """NOTICE-KEEP-01: the newest NOTICE_SCAN message files of any day, oldest first (today's are among them), and how many
    files could not be looked at. No message folder yet is no note; a folder that cannot be read raises (PN-24: a failed
    read is never an empty list)."""
    found, unread = [], 0
    try:
        entries = list(os.scandir(message_archive.messages_dir(state_dir)))
    except FileNotFoundError:
        return [], 0
    for entry in entries:
        path = Path(entry.path)
        if path.suffix != ".json" or not _SOURCE_HASH_RE.fullmatch(path.stem):
            continue
        try:
            found.append((path.stat().st_mtime, path.stem))
        except FileNotFoundError:
            continue   # removed meanwhile
        except OSError:
            unread += 1
    return [stem for _when, stem in sorted(found)[-NOTICE_SCAN:]], unread


def _today_note_hashes(state_dir: Path, today: str) -> list[str]:
    try:
        start = datetime.strptime(today, "%Y-%m-%d").timestamp()
        files = sorted((path for path in message_archive.messages_dir(state_dir).glob("*.json")
                        if path.stat().st_mtime >= start), key=lambda path: path.stat().st_mtime)
    except (OSError, ValueError):
        return []
    return [path.stem for path in files[-NOTICE_SCAN:] if _SOURCE_HASH_RE.fullmatch(path.stem)]


def _outline_expected(document) -> bool:
    """False for a note too short for a 종합 정리 (structure_summary.too_short): it never gets one."""
    try:
        note = structure_summary.note_input(document)
        return bool(note) and not structure_summary.too_short(note)
    except Exception:  # noqa: BLE001 - a record that cannot be read is not counted as "not made"
        return False


NOTICE_LOCK_WAIT = 3.0   # seconds a daily_notices read waits for one note's lock


def daily_notices(config_dir, today="", in_flight=()) -> dict:
    """The notices of today, from this PC's files only (no request).

    {"notes": [{"key", "title", "items", "students": {...}, "parents": {...}, "personal": {...}}], "making": n,
     "missing": n, "busy": n (notes that could not be read now: read again), "switches": {"students", "parents"}, "homeroom": bool, "auto_outline": bool}
    notes: every note first processed today (its earliest saved time; a later press on an older note does
    not count) whose saved 종합 정리 says something to students or parents; "items" is
    structure_summary.notice_part(), in the order the notes were first processed. students/parents: _notice_state();
    personal: {"blocked": bool, "students": {student id: _notice_state()}} (only students this PC has an entry for). in_flight: request ids of sends that are running
    in this program. making: notes of today whose 종합 정리 is being made now. missing: notes of today
    that have none and are long enough for one (made later, they join the list).
    Only notes of the school year of `today` (from 1 March) are listed: what an earlier year said is not sent again (PN-06).
    Raises when the message folder or the capture rows cannot be read: the window then says so and sends nothing (PN-24)."""
    from brity_bridge.settings import chat_notice_switches, load_settings

    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    account = _session_account(config_dir)
    loaded = load_settings(paths.settings_path(config_dir))
    profile = structure_summary._saved_profile(config_dir)   # no profile that can be read: not judged here
    home = profile.get("homeroom") if profile else None
    homeroom = profile is None or bool(isinstance(home, dict) and home.get("enabled"))
    out = {"notes": [], "making": 0, "missing": 0, "busy": 0, "switches": chat_notice_switches(loaded, homeroom),
           "homeroom": homeroom, "auto_outline": getattr(loaded, "auto_outline", True) is not False}
    today = _text(today)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", today) or not any(out["switches"].values()):
        return out   # both readers are off: nothing is offered, counted or waited for
    now, found = datetime.now(), []
    year_from = f"{int(today[:4]) - (today[5:7] < '03')}-03-01"
    try:
        with capture_store.captures_path(state_dir).open("rb"):
            pass   # rows that cannot be read would bring the originals of a merged note back
    except FileNotFoundError:
        pass
    merged_away = capture_store.merged_from_hashes(capture_store._capture_rows(state_dir))   # NOTE-MERGE-01
    hashes, out["busy"] = _recent_note_hashes(state_dir)
    for source_hash in hashes:
        if source_hash in merged_away:
            continue   # its notice is the merged note's now
        # The tab strip, the tab and the Home tile read at the same moment (after ↻ all three do). Each read
        # holds the note's lock for one read, so a read that only tried once lost the note and its count was 0
        # while another reader listed the row (candidate 23). Wait for the lock; a note still held (a capture
        # is writing it) is counted as busy and the window reads again.
        try:
            document, state = _message(state_dir, source_hash, account, NOTICE_LOCK_WAIT)
        except (OSError, ValueError):   # this one file cannot be read: the others still can, and the window says how many
            state = "busy"
        if state == "busy":
            out["busy"] += 1
            continue
        message = document.get("message") if state == "saved" and isinstance(document, dict) else None
        if not isinstance(message, dict):
            continue
        # A note belongs to the day it was first processed (owner 2026-11-26): a later hotkey press, a
        # refreshed original or an outline made today never moves an older note into today's notices.
        seen = [when for when in (_text(message.get("first_seen")), *(_text(run.get("when")) for run in _runs(document)))
                if re.fullmatch(r"\d{4}-\d{2}-\d{2}.*", when)]
        first = min(seen) if seen else ""
        # NOTICE-KEEP-01 (owner 2026-12-12 「어제 그저게 처리해도 내가 안보냈으면 … 남아있어야지」): a note of an
        # earlier day stays on the list while its notice still waits for a reader (not sent, not taken off with
        # [삭제]). A note of today is listed as before, sent or not. Which day a note belongs to is unchanged.
        is_today = first.startswith(today)
        if not is_today and (not re.fullmatch(r"\d{4}-\d{2}-\d{2}.*", first) or first[:10] < year_from):
            continue
        if not is_today:
            # A record that cannot be read stays listed as "blocked": the window shows it and never sends it (C7).
            record, _blocked = _read_notice_sent(state_dir, source_hash, account)
            if _notice_done(record):
                continue
        if not structure_summary.has_outline(document):
            try:
                running = structure_summary.status(config_dir, source_hash).get("state") == "running"
            except Exception:  # noqa: BLE001 - a state that cannot be read is not "being made"
                running = False
            # An older note's 종합 정리 is not counted as being made or missing (those counts are today's);
            # it joins the list once one is saved.
            if running:
                out["making"] += 1 if is_today else 0
                continue
            if _outline_expected(document):
                out["missing"] += 1 if is_today else 0
                continue
        try:
            # SHORT-NOTICE-01: a note too short for an outline still offers the row that tells the teacher
            # to inform students or parents, straight from its body (no request).
            part = (structure_summary.notice_part(document) if structure_summary.has_outline(document)
                    else structure_summary.short_notice_part(document)) or {}
        except Exception:  # noqa: BLE001 - this one record cannot be read: the window says so, the others are listed
            out["busy"] += 1
            continue
        if not part.get("items"):
            out["busy"] += 1 if part.get("broken") else 0   # R2-03: it may say something, and nothing of it could be read
            continue
        record, blocked = _read_notice_sent(state_dir, source_hash, account)
        found.append((first, {
            "key": source_hash, "server_key": _notice_server_key(message, source_hash), "title": _text(part.get("title")) or "제목 없는 쪽지", "items": part["items"],
            **({"headline": part["headline"]} if isinstance(part.get("headline"), dict) else {}),   # NOTICE-HEAD-02
            **({"broken": part["broken"]} if part.get("broken") else {}),   # R2-03: pieces of it could not be read
            **{reader: _notice_state(record.get(reader), blocked, now, in_flight) for reader in NOTICE_READERS},
            NOTICE_PERSONAL: {"blocked": blocked, "students": {student: _notice_state(entry, False, now, in_flight)
                                                              for student, entry in (record.get(NOTICE_PERSONAL) or {}).items()}}}))
    out["notes"] = [note for _when, note in sorted(found, key=lambda pair: pair[0])]
    return out


def _notice_server_key(message: dict, source_hash: str) -> str:
    """The key the server keeps for this note (CHAT-IMAGE-01 review 2026-11-26): its note_key (DUP-LAYOUT-01: the
    same on every PC and window layout), so another PC sending the same note is told it already went. A record saved
    before note_key existed (or a note whose sender or sent time the screen did not tell) has none and cannot be
    computed from what was saved: it falls back to its source_hash, which another window layout does not share."""
    key = _text(message.get("note_key"))
    return key[:48] if re.fullmatch(r"[0-9a-f]{64}", key) else source_hash[:32]


NOTICE_LOOKUP_KEYS, NOTICE_LOOKUP_FILES = 20, 600


def notices_by_key(config_dir, keys) -> dict:
    """LOG-VIEW-01 (owner 2026-11-30): the notes this PC still has for the note keys of a past send (the keys
    the send gave the server), as daily_notices lists a note: {"notes": [{"key", "server_key", "title",
    "items"}]}. Any day; local files only, no request. A note that is gone, belongs to another account or
    says nothing to students or parents now is simply not in the answer."""
    wanted = {key for key in (keys if isinstance(keys, (list, tuple)) else ()) if isinstance(key, str)
              and re.fullmatch(r"[0-9a-f]{8,64}", key)}
    out = {"notes": []}
    if not wanted or len(wanted) > NOTICE_LOOKUP_KEYS:
        return out
    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    account = _session_account(config_dir)
    try:
        files = sorted(message_archive.messages_dir(state_dir).glob("*.json"), key=lambda path: path.stat().st_mtime, reverse=True)
    except OSError:
        return out
    for path in files[:NOTICE_LOOKUP_FILES]:
        if len(out["notes"]) == len(wanted):
            break
        document, state = _message(state_dir, path.stem, account, NOTICE_LOCK_WAIT)
        message = document.get("message") if state == "saved" and isinstance(document, dict) else None
        if not isinstance(message, dict):
            continue
        server_key = _notice_server_key(message, path.stem)
        if server_key not in wanted or any(note["server_key"] == server_key for note in out["notes"]):
            continue
        try:
            part = (structure_summary.notice_part(document) if structure_summary.has_outline(document)
                    else structure_summary.short_notice_part(document)) or {}
        except Exception:  # noqa: BLE001 - a record that cannot be read is not drawn again
            continue
        if part.get("items"):
            out["notes"].append({"key": path.stem, "server_key": server_key, "title": _text(part.get("title")) or "제목 없는 쪽지",
                                 "items": part["items"], **({"headline": part["headline"]} if isinstance(part.get("headline"), dict) else {})})
    return out


def _notice_request_id(today: str, reader: str, keys: list[str], tries: int) -> str:
    import hashlib

    return "nt" + hashlib.sha256(json.dumps([today, reader, sorted(keys), tries]).encode("utf-8")).hexdigest()[:46]


def _notice_students(students) -> list[str]:
    return [one for one in dict.fromkeys(students if isinstance(students, list) else [])
            if isinstance(one, str) and _NOTICE_STUDENT_RE.fullmatch(one)]


def _personal_begin(state_dir: Path, account, keys: list[str], today: str, students, sig) -> dict:
    """개인톡 (NOTICE-TAB-01): one note, the students who get exactly the same lines of it (sig: which lines).

    "pending" is written for every student before the request leaves. A student who is sent, being sent,
    unknown or taken off the list refuses the whole send: the window offers only students that are open.
    The id is the same for the same note, lines, day and number of sends known to have delivered nothing,
    so a press again goes on under it and the server reaches only the students it has not reached."""
    people = _notice_students(students)
    if len(keys) != 1 or not people or len(people) > NOTICE_PERSONAL_MAX or not isinstance(sig, str) or not _NOTICE_SIG_RE.fullmatch(sig):
        return {"refused": "invalid"}
    record, blocked = _read_notice_sent(state_dir, keys[0], account)
    if blocked:
        return {"refused": "blocked"}
    entries = dict(record.get(NOTICE_PERSONAL) or {})
    for student in people:
        result = (entries.get(student) or {}).get("result")
        if result in ("pending", "unknown"):
            return {"refused": "unknown"}
        if result in ("sent", _NOTICE_SKIP):
            return {"refused": result}
    if len(set(entries) | set(people)) > NOTICE_PERSONAL_MAX:
        return {"refused": "invalid"}
    tries = max((entries.get(student) or {}).get("tries", 0) for student in people)
    request_id = _notice_request_id(today, NOTICE_PERSONAL + ":" + sig, keys, tries)
    at = datetime.now().strftime(message_archive.TIME_FORMAT)
    for student in people:
        entries[student] = {"tries": tries, "result": "pending", "request_id": request_id, "at": at}
    record[NOTICE_PERSONAL] = entries
    _write_notice_sent(state_dir, keys[0], account, record)
    return {"request_id": request_id, "more": False}


def _personal_finish(state_dir: Path, account, key: str, request_id: str, outcome: str, students) -> int:
    """After a 개인톡 answer. students: {student id: "sent" | "unknown" | "none"} as the server told it.
    With outcome "sent", a student the answer does not name stays unknown (never offered again by itself, C7).
    "none" for one student keeps the send's id (a press again reaches that student under it); outcome "none"
    (the whole press delivered nothing) counts one more try, so the next press is a new send."""
    record, blocked = _read_notice_sent(state_dir, key, account)
    if blocked:
        return 0
    entries = dict(record.get(NOTICE_PERSONAL) or {})
    told = students if isinstance(students, dict) else {}
    saved = 0
    for student, entry in entries.items():
        if entry.get("request_id") != request_id or entry.get("result") not in ("pending", "unknown"):
            continue
        one = outcome if outcome != "sent" else told.get(student) if told.get(student) in ("sent", "unknown", "none") else "unknown"
        if one == "none":
            updated = {"tries": min(99, entry.get("tries", 0) + (1 if outcome == "none" else 0))}
        else:
            updated = {**entry, "result": one}
        checked = _notice_entry(updated)
        if checked is not None:
            entries[student] = checked
            saved += 1
    if saved:
        record[NOTICE_PERSONAL] = entries
        _write_notice_sent(state_dir, key, account, record)
    return saved


def notice_skip(config_dir, key, reader, students=None) -> dict:
    """[삭제] (NOTICE-TAB-01): the teacher takes one note's notice off today's list for one reader.

    {"saved": n, "send"?: {...}} or {"refused": reason}. Only a notice that is open is taken off: one that is being
    sent, unknown or sent is refused and nothing is changed. The note and its 종합 정리 are not touched, and there
    is no way back from here. reader "personal": the given students of that note.
    [삭제] follows the account (owner 2026-12-06, D6): "send" is the body of /v1/data/chat/notice-skip for this skip
    without its year ({"requestId", "noteKey", "audience"[, "studentIds"]}); the window posts it after this PC's
    record is written. The request id is made of what is skipped, so a skip that did not reach the server is sent
    again under the same id (the window calls this again for it: an entry that is a skip already keeps its time).
    No "send" when the note's key for the server cannot be read now."""
    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    account = _session_account(config_dir)
    if not isinstance(key, str) or not _SOURCE_HASH_RE.fullmatch(key) or reader not in (*NOTICE_READERS, NOTICE_PERSONAL):
        return {"refused": "invalid"}
    record, blocked = _read_notice_sent(state_dir, key, account)
    if blocked:
        return {"refused": "blocked"}
    at = datetime.now().strftime(message_archive.TIME_FORMAT)
    refusal = {"pending": "unknown", "unknown": "unknown", "sent": "sent"}
    if reader == NOTICE_PERSONAL:
        people = _notice_students(students)
        entries = dict(record.get(NOTICE_PERSONAL) or {})
        if not people or len(set(entries) | set(people)) > NOTICE_PERSONAL_MAX:
            return {"refused": "invalid"}
        for student in people:
            result = (entries.get(student) or {}).get("result")
            if result in refusal:
                return {"refused": refusal[result]}
        for student in people:
            if (entries.get(student) or {}).get("result") != _NOTICE_SKIP:
                entries[student] = {"tries": (entries.get(student) or {}).get("tries", 0), "result": _NOTICE_SKIP, "at": at}
        record[NOTICE_PERSONAL] = entries
        saved = len(people)
        people = [student for student in people if not entries[student].get("closed")]
        post = bool(people)
    else:
        people = None
        entry = record.get(reader) or {}
        post = not entry.get("closed")
        if entry.get("result") in refusal:
            return {"refused": refusal[entry["result"]]}
        if entry.get("result") != _NOTICE_SKIP:
            record[reader] = {"tries": entry.get("tries", 0), "result": _NOTICE_SKIP, "at": at}
        saved = 1
    _write_notice_sent(state_dir, key, account, record)
    send = _notice_skip_send(state_dir, key, account, reader, people) if post else None   # a refused skip is not posted again
    return {"saved": saved, **({"send": send} if send else {})}


def _notice_skip_send(state_dir: Path, key: str, account, reader: str, people) -> dict | None:
    """The body of /v1/data/chat/notice-skip for one skip, without the year. audience "student": the class group
    chat, or with studentIds the 1:1 notice of those students; "guardian": the guardians."""
    import hashlib

    document, state = _message(state_dir, key, account, NOTICE_LOCK_WAIT)
    message = document.get("message") if state == "saved" and isinstance(document, dict) else None
    if not isinstance(message, dict):
        return None
    note_key = _notice_server_key(message, key)
    audience = "guardian" if reader == "parents" else "student"
    students = sorted(people) if people and reader == NOTICE_PERSONAL else []   # the server refuses studentIds with "guardian"
    request_id = "nk" + hashlib.sha256(json.dumps([audience, note_key, students]).encode("utf-8")).hexdigest()[:46]
    return {"requestId": request_id, "noteKey": note_key, "audience": audience, **({"studentIds": students} if students else {})}


def _notice_skip_closed(state_dir: Path, account, keys, reader: str, students, code) -> int:
    """The server answered this PC's skip with a refusal that will not change (400 or 409): the skip stays as it is on
    this PC and is marked closed with the server's code, so it is not posted again. Only a skip entry is marked."""
    key = keys[0] if isinstance(keys, list) and len(keys) == 1 else None
    code = code.get("code") if isinstance(code, dict) else None
    if not isinstance(key, str) or not _SOURCE_HASH_RE.fullmatch(key) or not isinstance(code, str) or not re.fullmatch(r"[A-Z_]{1,40}", code):
        return 0
    record, blocked = _read_notice_sent(state_dir, key, account)
    if blocked:
        return 0
    if reader == NOTICE_PERSONAL:
        entries = dict(record.get(NOTICE_PERSONAL) or {})
        marked = [one for one in _notice_students(students) if (entries.get(one) or {}).get("result") == _NOTICE_SKIP]
        for one in marked:
            entries[one] = {**entries[one], "closed": code}
        record[NOTICE_PERSONAL] = entries
    else:
        entry = record.get(reader) or {}
        marked = [reader] if entry.get("result") == _NOTICE_SKIP else []
        if marked:
            record[reader] = {**entry, "closed": code}
    if marked:
        _write_notice_sent(state_dir, key, account, record)
    return len(marked)


def _notice_request_origin(state_dir: Path, account, request_id: str) -> str:
    """Whether this PC made the send named by a request id, from this PC's own files of this account:
    "here": its pictures were saved here at send time, or a notice-sent entry this PC wrote before sending names it;
    "elsewhere": every notice-sent record was read and none names it as this PC's own send;
    "": the records could not all be read (not known)."""
    if _notice_img_meta(_notice_img_dir(state_dir, request_id), account):
        return "here"
    try:
        files = [path for path in (Path(state_dir) / _NOTICE_SENT_DIR).glob("*.json") if _SOURCE_HASH_RE.fullmatch(path.stem)]
    except OSError:
        return ""
    if len(files) > NOTICE_ORIGIN_FILES:
        return ""
    whole = True
    for path in files:
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            whole = False
            continue
        if not isinstance(raw, dict) or (account is not None and raw.get("account") != account):
            continue
        people = raw.get(NOTICE_PERSONAL)
        for entry in [raw.get(reader) for reader in NOTICE_READERS] + (list(people.values()) if isinstance(people, dict) else []):
            if isinstance(entry, dict) and entry.get("request_id") == request_id and entry.get("elsewhere") is not True:
                return "here"
    return "elsewhere" if whole else ""


NOTICE_ORIGIN_FILES = 5000   # notice-sent records looked at for one request id


def _notice_server_sent(state_dir: Path, account, keys, reader: str, request_id: str, counts, students) -> int:
    """Notices from any PC (owner 2026-12-06, D6): the server's record says this note already went to this reader
    under request_id (/v1/data/chat/notice-note-status: sent or partly). An entry of this PC that is open (no
    result; a count of tries may be there) becomes "sent" under that id, so the note is not offered here again and
    a guardians' send can go on under it as on the PC that sent it. An entry with any result is left as it is: this
    PC's own record is never loosened from here (C7). personal: students = {student id: "sent"}."""
    at = datetime.now().strftime(message_archive.TIME_FORMAT)
    elsewhere = _notice_request_origin(state_dir, account, request_id) != "here"
    saved = 0
    for key in (keys if isinstance(keys, list) else [])[:50]:
        if not isinstance(key, str) or not _SOURCE_HASH_RE.fullmatch(key):
            continue
        record, blocked = _read_notice_sent(state_dir, key, account)
        if blocked:
            continue
        made = lambda old: _notice_entry({"tries": (old or {}).get("tries", 0), "result": "sent", "request_id": request_id, "at": at,   # noqa: E731
                                          **({"elsewhere": True} if elsewhere else {}),
                                          **({"counts": counts} if isinstance(counts, dict) and reader == "parents" else {})})
        changed = 0
        if reader == NOTICE_PERSONAL:
            entries = dict(record.get(NOTICE_PERSONAL) or {})
            for student in _notice_students([one for one, told in (students if isinstance(students, dict) else {}).items() if told == "sent"]):
                if "result" not in (entries.get(student) or {}) and len(set(entries) | {student}) <= NOTICE_PERSONAL_MAX:
                    entry = made(entries.get(student))
                    if entry is not None:
                        entries[student] = entry
                        changed += 1
            record[NOTICE_PERSONAL] = entries
        elif "result" not in (record.get(reader) or {}):
            entry = made(record.get(reader))
            if entry is not None:
                record[reader] = entry
                changed = 1
        if changed:
            _write_notice_sent(state_dir, key, account, record)
            saved += changed
    return saved


def notice_begin(config_dir, keys, reader, today, more=False, students=None, sig="") -> dict:
    """Before a send: write "pending" into every note's record and name the send.

    {"request_id", "more"} or {"refused": reason}. The id is the same for the same notes, reader, day
    and number of sends that are known to have delivered nothing, so a second window or PC that sends
    the same set is answered by the server with the first send's result. A note that is already sent,
    being sent, unknown or unreadable for this reader refuses the whole send.
    more (parents only): the teacher pressed again for the guardians the first send did not reach. It
    goes on under the first send's own id, with exactly its notes, so the server skips every guardian
    it already sent to and every one it does not know about."""
    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    account = _session_account(config_dir)
    keys = [key for key in dict.fromkeys(keys if isinstance(keys, list) else []) if isinstance(key, str) and _SOURCE_HASH_RE.fullmatch(key)]
    today, more = _text(today), more is True
    if reader == NOTICE_PERSONAL and not more and keys and re.fullmatch(r"\d{4}-\d{2}-\d{2}", today):
        return _personal_begin(state_dir, account, keys, today, students, sig)
    if reader not in NOTICE_READERS or not keys or len(keys) > 50 or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", today):
        return {"refused": "invalid"}
    if more and reader != "parents":
        return {"refused": "invalid"}
    records = {}
    for key in keys:
        record, blocked = _read_notice_sent(state_dir, key, account)
        if blocked:
            return {"refused": "blocked"}
        result = (record.get(reader) or {}).get("result")
        if result in ("pending", "unknown"):
            return {"refused": "unknown"}
        if result == _NOTICE_SKIP:
            return {"refused": _NOTICE_SKIP}
        if (result == "sent") != more:
            return {"refused": "invalid" if more else "sent"}
        records[key] = record
    tries = max((records[key].get(reader) or {}).get("tries", 0) for key in keys)
    if more:
        ids = {records[key][reader]["request_id"] for key in keys}
        if len(ids) != 1:
            return {"refused": "mixed"}
        request_id = next(iter(ids))
    else:
        request_id = _notice_request_id(today, reader, keys, tries)
    at = datetime.now().strftime(message_archive.TIME_FORMAT)
    for key in keys:
        entry = {"tries": tries, "result": "pending", "request_id": request_id, "at": at}
        if more and records[key][reader].get("counts"):
            entry["counts"] = records[key][reader]["counts"]   # what the first send reached stays known
        records[key][reader] = entry
    for key in keys:
        _write_notice_sent(state_dir, key, account, records[key])
    return {"request_id": request_id, "more": more}


def notice_finish(config_dir, keys, reader, request_id, outcome, counts=None, students=None) -> dict:
    """After the answer: "sent", "unknown", or "none" (it is known that this press delivered nothing).

    "none" offers the notes again under a new id, or, for a press that went on with an earlier send
    (its counts are kept), puts them back to "sent" with those counts. Only an entry that still names
    this request is changed, and a sent one only in its counts (a guardian's unknown result was decided).
    outcome "server" (notices from any PC): no send of this PC is finished; the server's record says the note went
    under request_id, and this PC's open entries take that over (_notice_server_sent)."""
    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    account = _session_account(config_dir)
    if outcome == "server" and _NOTICE_ID_RE.fullmatch(_text(request_id)) and reader in (*NOTICE_READERS, NOTICE_PERSONAL):
        return {"saved": _notice_server_sent(state_dir, account, keys, reader, request_id, counts, students)}
    if outcome == "skip-closed" and reader in (*NOTICE_READERS, NOTICE_PERSONAL):
        return {"saved": _notice_skip_closed(state_dir, account, keys, reader, students, counts)}
    if outcome not in ("sent", "unknown", "none") or not _NOTICE_ID_RE.fullmatch(_text(request_id)):
        return {"saved": 0}
    if reader == NOTICE_PERSONAL:
        return {"saved": sum(_personal_finish(state_dir, account, key, request_id, outcome, students)
                             for key in (keys if isinstance(keys, list) else [])[:50] if isinstance(key, str) and _SOURCE_HASH_RE.fullmatch(key))}
    if reader not in NOTICE_READERS:
        return {"saved": 0}
    saved = 0
    for key in (keys if isinstance(keys, list) else [])[:50]:
        if not isinstance(key, str) or not _SOURCE_HASH_RE.fullmatch(key):
            continue
        record, blocked = _read_notice_sent(state_dir, key, account)
        entry = record.get(reader)
        if blocked or not entry or entry.get("request_id") != request_id:
            continue
        if entry.get("result") == "sent" and not (outcome == "sent" and isinstance(counts, dict)):
            continue
        if outcome == "none" and not entry.get("counts"):
            updated = {"tries": min(99, entry.get("tries", 0) + 1)}
        elif outcome == "none":
            updated = {**entry, "result": "sent"}
        else:
            updated = {**entry, "result": outcome, **({"counts": counts} if isinstance(counts, dict) else {})}
        checked = _notice_entry(updated)
        if checked is None:
            continue
        record[reader] = checked
        _write_notice_sent(state_dir, key, account, record)
        saved += 1
    return {"saved": saved}


# ---------- SENT-LOG-GROUP-01 (owner 2026-12-04): the pictures of a notice send, kept on this PC only ----------
# The send log could not show what was sent: the server keeps no picture (R17, still so) and the note may be gone.
# So the PNGs of a notice send are saved once a request id, next to the notice-sent records
# (brity-bridge/notice-sent-img/<request id>/<n>.png and meta.json: account, school year, when, how many, and the
# kind and title of each note so the row can be named after the note is deleted). They are never uploaded, never
# written to a log, an error report or a diagnostic, and read only by the account that saved them. A folder is
# removed when its send has fallen out of the server's 300-row send log (notice_images_prune).
_NOTICE_IMG_DIR = "notice-sent-img"
_NOTICE_IMG_META = "meta.json"
NOTICE_IMG_MAX = 9                       # pages of one notice (attendance.js NC_MAX_PAGES)
NOTICE_IMG_BYTES = 5 * 1024 * 1024       # one picture
NOTICE_IMG_NAMES = 50                    # notes of one send
NOTICE_IMG_IDS = 400                     # request ids of one question
_NOTICE_IMG_STALE_S = 24 * 3600          # a folder without meta.json this old is a save that never finished
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


def _notice_img_dir(state_dir: Path, request_id: str) -> Path:
    return Path(state_dir) / _NOTICE_IMG_DIR / request_id


def _notice_img_names(value) -> list[dict]:
    names = []
    for one in (value if isinstance(value, list) else [])[:NOTICE_IMG_NAMES]:
        if isinstance(one, dict):
            names.append({"kind": _text(one.get("kind"))[:24], "title": _text(one.get("title"))[:120]})
    return names


def _notice_img_meta(folder: Path, account: str | None) -> dict | None:
    """The folder's meta.json when it is a finished save of this account, else None."""
    try:
        raw = json.loads((folder / _NOTICE_IMG_META).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(raw, dict) or raw.get("v") != 1 or (account is not None and raw.get("account") != account):
        return None
    count, saved, year = raw.get("count"), raw.get("saved"), raw.get("year")
    if not isinstance(count, int) or isinstance(count, bool) or not 1 <= count <= NOTICE_IMG_MAX:
        return None
    if not isinstance(saved, (int, float)) or isinstance(saved, bool):
        return None
    return {"count": count, "saved": float(saved), "year": year if isinstance(year, int) and not isinstance(year, bool) else 0,
            "names": _notice_img_names(raw.get("names"))}


def notice_images_save(config_dir, request_id, images, names=None, year=0) -> dict:
    """At send time: the PNGs (base64) of one request, once. {"saved": n}; 0 when this request already has its
    pictures (a press that goes on under an earlier send's id) or the pictures are not PNGs of the allowed size."""
    import base64
    import time

    from brity_bridge import atomic_io

    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    account = _session_account(config_dir)
    request_id = _text(request_id)
    if not _NOTICE_ID_RE.fullmatch(request_id) or not isinstance(images, list) or not 1 <= len(images) <= NOTICE_IMG_MAX:
        return {"saved": 0}
    pictures = []
    for value in images:
        try:
            data = base64.b64decode(value, validate=True) if isinstance(value, str) else b""
        except ValueError:
            data = b""
        if not data.startswith(_PNG_MAGIC) or len(data) > NOTICE_IMG_BYTES:
            return {"saved": 0}
        pictures.append(data)
    folder = _notice_img_dir(state_dir, request_id)
    if (folder / _NOTICE_IMG_META).exists():
        return {"saved": 0, "kept": True}
    folder.mkdir(parents=True, exist_ok=True)
    for number, data in enumerate(pictures, 1):
        (folder / f"{number}.png").write_bytes(data)
    meta = {"v": 1, "account": account or "", "year": year if isinstance(year, int) and not isinstance(year, bool) else 0,
            "saved": int(time.time()), "count": len(pictures), "names": _notice_img_names(names)}
    # meta.json is written last: a folder without it is a save that did not finish and is never shown.
    atomic_io.atomic_write_text(folder / _NOTICE_IMG_META, json.dumps(meta, ensure_ascii=False, indent=2) + "\n")
    return {"saved": len(pictures)}


def notice_images_list(config_dir, request_ids) -> dict:
    """Which of these sends have pictures on this PC, with the notes' kind and title: {"sends": {id: {"count", "names"}}}."""
    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    account = _session_account(config_dir)
    sends = {}
    for request_id in dict.fromkeys(request_ids if isinstance(request_ids, list) else []):
        if len(sends) >= NOTICE_IMG_IDS:
            break
        if not isinstance(request_id, str) or not _NOTICE_ID_RE.fullmatch(request_id):
            continue
        meta = _notice_img_meta(_notice_img_dir(state_dir, request_id), account)
        if meta:
            sends[request_id] = {"count": meta["count"], "names": meta["names"]}
    return {"sends": sends}


def notice_images_read(config_dir, request_id) -> dict:
    """The saved pictures of one send (base64 PNG) for the window that asked: {"images": [...], "names": [...]}.
    Nothing saved, another account's, or a file that is missing or not a PNG: {"images": [], "origin": ...}, where
    origin is _notice_request_origin(): "elsewhere" when this PC's records show it did not make this send."""
    import base64

    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    account = _session_account(config_dir)
    request_id = _text(request_id)
    if not _NOTICE_ID_RE.fullmatch(request_id):
        return {"images": []}
    folder = _notice_img_dir(state_dir, request_id)
    meta = _notice_img_meta(folder, account)
    if not meta:
        return {"images": [], "origin": _notice_request_origin(state_dir, account, request_id)}
    images = []
    for number in range(1, meta["count"] + 1):
        try:
            data = (folder / f"{number}.png").read_bytes()
        except OSError:
            return {"images": []}
        if not data.startswith(_PNG_MAGIC) or len(data) > NOTICE_IMG_BYTES:
            return {"images": []}
        images.append(base64.b64encode(data).decode("ascii"))
    return {"images": images, "names": meta["names"]}


def notice_images_prune(config_dir, keep, year, older_than) -> dict:
    """Removes the pictures of sends that fell out of the send log: folders of this account and this school year
    that are not among `keep` (the request ids the log still shows) and were saved before `older_than` (epoch
    seconds: the oldest row the log still shows, so a send whose row has not arrived yet is never removed).
    Another account's folder and another year's are left alone. A folder without meta.json that is a day old is
    a save that never finished and is removed too. {"removed": n}."""
    import shutil
    import time

    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    account = _session_account(config_dir)
    base = Path(state_dir) / _NOTICE_IMG_DIR
    if not isinstance(keep, list) or len(keep) > NOTICE_IMG_IDS or not isinstance(year, int) or isinstance(year, bool) \
            or not isinstance(older_than, (int, float)) or isinstance(older_than, bool) or older_than <= 0:
        return {"removed": 0}
    kept = {one for one in keep if isinstance(one, str)}
    removed = 0
    try:
        folders = [one for one in base.iterdir() if one.is_dir() and not one.is_symlink() and _NOTICE_ID_RE.fullmatch(one.name)]
    except OSError:
        return {"removed": 0}
    now = time.time()
    for folder in folders:
        if folder.name in kept:
            continue
        if (folder / _NOTICE_IMG_META).exists():
            meta = _notice_img_meta(folder, account)
            if not meta or meta["year"] != year or meta["saved"] >= older_than:
                continue
        else:
            try:
                if now - folder.stat().st_mtime < _NOTICE_IMG_STALE_S:
                    continue
            except OSError:
                continue
        try:
            shutil.rmtree(folder)
            removed += 1
        except OSError:
            continue
    return {"removed": removed}


# ---------- ATT-OPEN-01 (owner 2026-11-26): open an attachment from 처리한 메시지 ----------
# Inside Teacher Manager the file opens from this PC with its default program; the Drive link is used only
# when this PC no longer has the very file the note was read with.
ATTACHMENT_OPEN_DRIVE_TEXT = "이 컴퓨터에서 파일을 찾지 못해 Google Drive에서 열었어요."
# HWP-DOWNLOAD-01: a 한글 file is downloaded (Drive's viewer cannot show it).
ATTACHMENT_OPEN_DOWNLOAD_TEXT = "이 컴퓨터에서 파일을 찾지 못해 Google Drive에서 내려받도록 브라우저를 열었어요."
ATTACHMENT_OPEN_MISSING_TEXT = "이 컴퓨터에서 파일을 찾지 못했어요. Brity에서 첨부파일을 다시 내려받아 주세요."
ATTACHMENT_OPEN_BLOCKED_TEXT = "이 파일은 실행 프로그램이어서 Teacher Manager에서 열지 않아요. Brity 다운로드 폴더에서 파일을 확인해 주세요."


def _same_name(left: str, right: str) -> bool:
    return left == right or " ".join(left.split()) == " ".join(right.split())


def _note_files_unchanged(folder: Path, document, local_names: list[str], source_hash: str) -> bool:
    """True when the files in `folder` are byte for byte the ones this note was read with: the note's
    identity (body + file fingerprints, screen_read._screen_record) is made again and compared."""
    from brity_bridge import attach_read
    from brity_bridge.local_attachment_links import BlockedAttachmentType, resolve_local_attachment
    from brity_bridge.message_parse import compute_source_hash

    found = []
    for name in local_names:
        try:
            found.append(resolve_local_attachment(folder, name))
        except BlockedAttachmentType:
            found.append(folder / name)  # an unsupported type is no part of the identity (fingerprint_bundle)
        except Exception:  # noqa: BLE001 - a missing or renamed file: not the same files
            return False
    bundle = attach_read.fingerprint_bundle(tuple(found))
    if bundle is None:
        return False
    body = _text(document["message"].get("plain_text")).partition("\n\n[첨부파일:")[0]
    return compute_source_hash("", "", "\n".join([body, *bundle.fingerprints])) == source_hash


def attachment_open_target(config_dir, source_hash, name) -> dict:
    """Where one attachment of a saved note opens: {"state": "local", "path"} | {"state": "drive", "url"} |
    {"state": "missing"} | {"state": "blocked"}. Only a file named in this note's own record, inside the
    folder the note was read from (or the saved download folder), with no program type, opens locally."""
    from brity_bridge.local_attachment_links import (
        BLOCKED_SUFFIXES, AttachmentNotFound, BlockedAttachmentType, InvalidAttachmentName, resolve_local_attachment,
    )
    from brity_bridge.settings import load_settings

    config_dir = Path(config_dir)
    source_hash, name = _text(source_hash), _text(name)
    if not _SOURCE_HASH_RE.fullmatch(source_hash) or not name or len(name) > 260:
        return {"state": "missing"}
    if Path(name).suffix.casefold() in BLOCKED_SUFFIXES:
        return {"state": "blocked"}
    state_dir = paths.bridge_state_dir(config_dir)
    account = _session_account(config_dir)
    document, state = _message(state_dir, source_hash, account)
    message = document.get("message") if isinstance(document, dict) else None
    if state != "saved" or not isinstance(message, dict):
        return {"state": "missing"}
    if note_merge.merge_of(document):
        # NOTE-MERGE-01: the file is checked and opened as the file of the original note it came with; when
        # that note cannot open it, the merged note's own Drive link (below) is used.
        origin = note_merge.file_origin(document, name)
        if origin >= 0:
            target = attachment_open_target(config_dir, note_merge.leaves(document)[origin]["source_hash"], name)
            if target.get("state") != "missing":
                return target
    local_names = [_text(n) for n in (message.get("local_attachment_names") or []) if _text(n)]
    shown = [_text(n) for n in (message.get("attachment_names") or []) if _text(n)]
    attempts = capture_store.read_board_attempts(state_dir, source_hash, "")
    recorded = {_text(row.get("name")) for attempt in attempts for row in (attempt.get("attachment_files") or ())
                if isinstance(row, dict)}
    if not any(_same_name(name, known) for known in [*local_names, *shown, *recorded] if known):
        return {"state": "missing"}  # not a file of this note
    local = next((known for known in local_names if _same_name(name, known)), "")
    if not local:
        # A screen name (shortened, or with a copy number) of one of this note's own files.
        from brity_bridge import attach_read
        folder_text = _text(message.get("attachment_dir"))
        matched = attach_read.find_attachment_file(Path(folder_text), name) if folder_text else None
        local = matched.name if matched is not None and matched.name in local_names else ""
    if local:
        if Path(local).suffix.casefold() in BLOCKED_SUFFIXES:
            return {"state": "blocked"}
        folders = [_text(message.get("attachment_dir"))]
        try:
            folders.append(load_settings(paths.settings_path(config_dir)).brity_download_dir)
        except OSError:
            pass
        for folder_text in dict.fromkeys(f for f in folders if f):
            folder = Path(folder_text)
            try:
                path = resolve_local_attachment(folder, local)
            except BlockedAttachmentType:
                return {"state": "blocked"}
            except (AttachmentNotFound, InvalidAttachmentName, OSError):
                continue
            if _note_files_unchanged(folder.resolve(), document, local_names, source_hash):
                return {"state": "local", "path": path}
    cloud, _note = _cloud_record(attempts)
    for known, (cloud_state, link) in cloud.items():
        if _same_name(name, known) and cloud_state in drive_attachments.LINKED_STATES and link:
            url = _drive_open_url(link, account, known)
            if url:
                return {"state": "drive", "url": url, "download": drive_attachments.downloads_instead(known)}
    return {"state": "missing"}
