from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta, timezone

TITLE_MAX = 1000
BODY_MAX = 30000
# REG-DESC-SHAPE-01: Google Tasks takes at most 8,192 characters of notes
# (https://developers.google.com/workspace/tasks/reference/rest/v1/tasks). Counted in UTF-16 units, the
# larger of the two ways an emoji can be counted. Calendar's description limit is not documented: BODY_MAX stays.
TASK_NOTES_MAX = 8192
TASK_NOTES_CUT_LINE = "… (Google Tasks 메모 한도 8,192자를 넘어 뒤 내용은 뺐어요.)"

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_TASK_PERIOD_SUFFIX_RE = re.compile(r"\s*\(\d+(?:\s*[-~]\s*\d+)?교시\)\s*$")
_SEOUL_TIMEZONE = timezone(timedelta(hours=9))

CALENDAR_TARGET_ID_FIELDS = {
    "work_calendar": "work_calendar_id",
    "school_calendar": "school_calendar_id",
}
TASK_TARGET_ID_FIELDS = {
    "homeroom_tasks": "homeroom_tasks_id",
    "work_tasks": "work_tasks_id",
}
NOTICE_AUDIENCES = ("personal", "class")


class CheckError(Exception):
    def __init__(self, problems: list[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


@dataclass
class CheckedAction:
    kind: str
    target: str
    google_id: str
    payload: dict
    action_key: str


def build_action_key(kind: str, target: str, date_text: str, title: str) -> str:
    digest = hashlib.sha256(title.encode("utf-8")).hexdigest()[:8]
    return f"{kind}:{target}:{date_text}:{digest}"


# REG-DUPKEY-01 (owner 2026-12-07): a key carries the day and the title, not the time. Two events of one note
# with the same day and title and different times had one key: the server registered the first and refused the
# second (REGISTRATION_INTENT_CONFLICT), and the one answer kept per key hid the first's. The first event of
# a key keeps the key as it is (old notes and duplicate protection are unchanged); a later event at another
# time gets "|at:<start>-<end>" (the digits of month, day, hour and minute), placed before a merge tail.
# Events with the same key and the same time stay one item. Tasks are not touched: one task per key.
_MERGE_TAIL_MARK = "|merge:"


def _event_span(payload) -> str:
    def part(side: str) -> str:
        value = payload.get(side) if isinstance(payload, dict) else None
        text = str(value.get("dateTime") or value.get("date") or "") if isinstance(value, dict) else ""
        return re.sub(r"\D", "", text[5:16])
    return f"{part('start')}-{part('end')}"


def distinct_event_keys(items) -> list:
    """The keys of (kind, key, payload) rows, in order, with the tail above where it is needed. Running it
    again on its own result changes nothing."""
    first: dict = {}
    keys = []
    for kind, key, payload in items:
        key = str(key or "")
        span = _event_span(payload)
        if kind != "calendar" or not key or span == "-" or first.setdefault(key, span) == span:
            keys.append(key)
            continue
        base, mark, rest = key.partition(_MERGE_TAIL_MARK)
        keys.append(f"{base}|at:{span}{mark}{rest}")
    return keys


def split_same_key_events(actions: list) -> list:
    keys = distinct_event_keys((action.kind, action.action_key, action.payload) for action in actions)
    return [action if key == action.action_key else replace(action, action_key=key)
            for action, key in zip(actions, keys)]


def task_title_without_period_suffix(title: str) -> str:
    return _TASK_PERIOD_SUFFIX_RE.sub("", str(title or "")).strip()


# PERIOD-STATED-01 (owner 2026-11-30 「붙이지 마」): a work title ends in "(n교시)" only when the note itself
# gives a period or a clock time for that item. The program can tell when the note names the item's day:
# if every line that names that day has neither a period nor a clock time, the suffix is the time block's
# own period (업무 시간 배치), not the note's, and it is taken off. A day the note does not name in digits
# ("내일", "금요일") is left to the analysis rule.
_NOTE_CLOCK_RE = re.compile(r"\d{1,2}\s?:\s?\d{2}|\d{1,2}\s?시(?!간)")
_NOTE_PERIOD_RE = re.compile(r"\d\s*교시")


def _day_patterns(day: date) -> re.Pattern:
    month, dom = day.month, day.day
    return re.compile(rf"(?<!\d){month}\s?월\s?{dom}\s?일|(?<![\d.])0?{month}\s?[./]\s?0?{dom}(?!\d)")


_NOTE_DEADLINE_RE = re.compile(r"까지|기한|마감")
_BLOCK_MAX = timedelta(hours=4)


def _block_at_day_end(payload: dict, work_end: str) -> dict | None:
    """The event's start and end moved so that it ends at the teacher's leaving time on its own day, with
    the length the analysis gave. None when the leaving time or the block cannot be read: nothing is guessed."""
    clock = re.fullmatch(r"\s*([01]?\d|2[0-3]):([0-5]\d)\s*", str(work_end or ""))
    try:
        start = datetime.fromisoformat(str(payload["start"]["dateTime"]))
        end = datetime.fromisoformat(str(payload["end"]["dateTime"]))
    except (KeyError, TypeError, ValueError):
        return None
    if not clock or start.tzinfo is None or end.tzinfo is None or not timedelta(0) < end - start <= _BLOCK_MAX:
        return None
    new_end = start.replace(hour=int(clock.group(1)), minute=int(clock.group(2)), second=0, microsecond=0)
    new_start = new_end - (end - start)
    if new_start.date() != start.date():
        return None
    return {"start": {**payload["start"], "dateTime": new_start.isoformat()}, "end": {**payload["end"], "dateTime": new_end.isoformat()}}


def drop_unstated_period_suffix(
    actions: list[CheckedAction], note_text: str, sent_at: str = "", work_end: str = "",
) -> list[CheckedAction]:
    """Work events the note gives only a date for (PERIOD-STATED-01): no "(n교시)" suffix, and a deadline
    ("…까지", 기한, 마감) ends at the teacher's leaving time (owner 2026-11-30: an all-day entry goes unseen).
    action_key stays, so duplicate protection is the same for old and new notes. Without a readable leaving
    time the block stays where the analysis put it."""
    sent_clock = (re.search(r"\d{1,2}:\d{2}", str(sent_at or "")) or [""])[0]
    lines = [line for line in str(note_text or "").splitlines() if not (sent_clock and sent_clock in line)]
    result = []
    for action in actions:
        start = action.payload.get("start", {}) if action.kind == "calendar" else {}
        if action.target != "work_calendar" or not isinstance(start, dict) or not start.get("dateTime"):
            result.append(action)
            continue
        try:
            day = date.fromisoformat(str(start["dateTime"])[:10])
        except ValueError:
            result.append(action)
            continue
        named = [line for line in lines if _day_patterns(day).search(line)]
        if named and not any(_NOTE_CLOCK_RE.search(_day_patterns(day).sub(" ", line)) or _NOTE_PERIOD_RE.search(line) for line in named):
            title = str(action.payload.get("summary", "") or "")
            payload = {**action.payload, "summary": task_title_without_period_suffix(title)}
            moved = _block_at_day_end(payload, work_end) if any(_NOTE_DEADLINE_RE.search(line) for line in named) else None
            if moved:
                payload.update(moved)
            action = CheckedAction(kind=action.kind, target=action.target, google_id=action.google_id,
                                   payload=payload, action_key=action.action_key)
        result.append(action)
    return result


def _real_newlines(text) -> str:
    """AI가 줄바꿈 대신 적은 역슬래시+n 두 글자를 실제 줄바꿈으로 바꾼다(캘린더 설명·할 일 메모)."""
    return str(text).replace("\\r\\n", "\n").replace("\\n", "\n")


# REG-DESC-SHAPE-01 (owner 2026-12-07 「4. 글자.」): the AI writes structure with line marks only and this one
# function draws the symbols, so every description and Tasks note has one shape. Plain characters only (no
# HTML: Calendar cannot colour it and other calendar apps show the tags as text).
#   "## 이름"  section name  -> "이름", one empty line above it
#   "- 글"     level 1       -> "• 글"
#   "-- 글"    level 2       -> three no-break spaces + "– 글" (Google joins ordinary leading spaces)
#   "1. 글"    step in order -> "① 글" (only a run that counts 1, 2, 3 …, so "12. 14.(월)" stays a date)
# A line without a mark is kept as it is. A bullet the AI typed itself ("* ", "· ", "• ", "□ ", "▶ " …, or
# an indented "- ") gets the same shape; "-5점" has no space after the sign and is not a bullet. The lines
# under "📎 첨부파일" are left alone: local_attachment_links tells the file lines by their "- ".
# Running it on its own result changes nothing (the work Tasks copy and a second check pass through it).
SUB_INDENT = "\u00a0" * 3
_ORDER_MARKS = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳"
_ATTACHMENT_SECTION = "📎 첨부파일"
_GAP = r"[ \t\u00a0]+"
_SECTION_LINE_RE = re.compile(rf"^#{{1,6}}{_GAP}(\S.*)$")
_SUB_LINE_RE = re.compile(rf"^(?:--|[–—]){_GAP}(\S.*)$")
_ITEM_LINE_RE = re.compile(rf"^[-*·•ㆍ‧∙◦○●▪▫■□▶▷►◆◇]{_GAP}(\S.*)$")
_STEP_LINE_RE = re.compile(rf"^(\d{{1,2}})[.)]{_GAP}(\S.*)$")
_DATE_START_RE = re.compile(r"^\d{1,2}\s*[.)]")


def shape_body(text) -> str:
    out: list[str] = []
    step = 0
    in_files = False
    for raw in str(text).split("\n"):
        line = raw.rstrip()
        body = line.strip()
        if not body:
            in_files = False
            if out and out[-1]:
                out.append("")
            continue
        section = _SECTION_LINE_RE.match(body)
        if section:
            if out and out[-1]:
                out.append("")
            out.append(section.group(1))
            step = 0
            in_files = section.group(1).startswith(_ATTACHMENT_SECTION)
            continue
        if body.startswith(_ATTACHMENT_SECTION):
            in_files = True
            out.append(line)
            continue
        if in_files:
            out.append(line)
            continue
        indented = len(line) - len(line.lstrip()) >= 2
        sub = _SUB_LINE_RE.match(body)
        item = _ITEM_LINE_RE.match(body)
        if sub or (item and indented):
            out.append(f"{SUB_INDENT}– {(sub or item).group(1)}")
            continue
        if item:
            out.append(f"• {item.group(1)}")
            continue
        numbered = None if indented else _STEP_LINE_RE.match(body)
        if numbered:
            number = int(numbered.group(1))
            first = number == 1 and not _DATE_START_RE.match(numbered.group(2))
            if number <= len(_ORDER_MARKS) and (first or (step and number == step + 1)):
                step = number
                out.append(f"{_ORDER_MARKS[number - 1]} {numbered.group(2)}")
                continue
        out.append(line)
    while out and not out[-1]:
        out.pop()
    return "\n".join(out)


def _units(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def fit_task_notes(notes: str) -> str:
    """The work Tasks copy of an event description that is longer than Tasks takes: whole lines are left
    off the end and the last line says so (C11: never cut without saying it)."""
    if _units(notes) <= TASK_NOTES_MAX:
        return notes
    room = TASK_NOTES_MAX - _units(TASK_NOTES_CUT_LINE) - 2
    lines = notes.split("\n")
    while len(lines) > 1 and _units("\n".join(lines)) > room:
        lines.pop()
    head = "\n".join(lines)
    while _units(head) > room:
        head = head[:-1]
    return f"{head.rstrip()}\n\n{TASK_NOTES_CUT_LINE}"


def _check_text(value: str, limit: int, label: str, problems: list[str], units: bool = False) -> None:
    if (_units(value) if units else len(value)) > limit:
        problems.append(f"{label}이 {limit:,}자를 넘음")
    if _CONTROL_RE.search(value):
        problems.append(f"{label}에 제어 문자가 있음")


def _parse_timed(value: str, label: str, problems: list[str]) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        problems.append(f"{label} 형식이 잘못됨")
        return None
    if parsed.tzinfo is None:
        problems.append(f"{label}에 시간대 표시가 없음")
        return None
    return parsed


def _parse_date(value: str, label: str, problems: list[str]) -> date | None:
    if not _DATE_RE.match(value):
        problems.append(f"{label}은 종일 일정이라 YYYY-MM-DD여야 함")
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        problems.append(f"{label} 형식이 잘못됨")
        return None


def _parse_task_reference_date(
    value: str, label: str, today: date, problems: list[str]
) -> date | None:
    """AI의 할 일 기준값을 한국 날짜 하나로 정규화한다.

    이 날짜는 중복 확인에만 쓰며 Google Tasks 본문에는 보내지 않는다.
    """

    if not isinstance(value, str):
        problems.append(f"{label} 형식이 잘못됨")
        return None
    text = value.strip()
    if not text:
        return today
    if _DATE_RE.match(text):
        try:
            return date.fromisoformat(text)
        except ValueError:
            problems.append(f"{label} 형식이 잘못됨")
            return None

    iso_text = text[:-1] + "+00:00" if text.endswith("Z") else text
    try:
        parsed = datetime.fromisoformat(iso_text)
    except ValueError:
        problems.append(f"{label} 형식이 잘못됨")
        return None
    if parsed.tzinfo is None:
        problems.append(f"{label} 형식이 잘못됨 (시간대 표시 필요)")
        return None
    return parsed.astimezone(_SEOUL_TIMEZONE).date()


def _check_event(
    event: dict, index: int, profile_calendars: dict, problems: list[str], unused_targets=(),
) -> CheckedAction | None:
    label = f"calendar_events[{index}]"
    target = event["target"]
    id_field = CALENDAR_TARGET_ID_FIELDS.get(target)
    if id_field is None:
        problems.append(f"{label} 허용되지 않은 대상")
        return None
    google_id = profile_calendars.get(id_field, "")
    # HOTKEY-OUT-01: a calendar the teacher turned off is never written to, so its ID may be empty.
    if not google_id and target not in unused_targets:
        problems.append(f"{label} 대상 {target}의 실제 ID가 설정에 없음")
        return None

    _check_text(event["summary"], TITLE_MAX, f"{label} 제목", problems)
    description = shape_body(_real_newlines(event["description"]))
    _check_text(description, BODY_MAX, f"{label} 설명", problems)

    if event["all_day"]:
        start = _parse_date(event["start"], f"{label} 시작", problems)
        end = _parse_date(event["end"], f"{label} 끝", problems)
        if start is None or end is None:
            return None
        if end < start:
            problems.append(f"{label} 끝 날짜가 시작보다 빠름")
            return None
        payload = {
            "summary": event["summary"],
            "description": description,
            "start": {"date": start.isoformat()},
            "end": {"date": (end + timedelta(days=1)).isoformat()},
        }
        date_text = start.isoformat()
    else:
        start = _parse_timed(event["start"], f"{label} 시작", problems)
        end = _parse_timed(event["end"], f"{label} 끝", problems)
        if start is None or end is None:
            return None
        if end <= start:
            problems.append(f"{label} 끝 시각이 시작보다 뒤가 아님")
            return None
        payload = {
            "summary": event["summary"],
            "description": description,
            "start": {"dateTime": event["start"], "timeZone": "Asia/Seoul"},
            "end": {"dateTime": event["end"], "timeZone": "Asia/Seoul"},
        }
        date_text = start.date().isoformat()

    return CheckedAction(
        kind="calendar",
        target=target,
        google_id=google_id,
        payload=payload,
        action_key=build_action_key("calendar", target, date_text, event["summary"]),
    )


def _check_task(
    task: dict,
    index: int,
    profile: dict,
    today: date,
    problems: list[str],
) -> CheckedAction | None:
    label = f"tasks[{index}]"
    target = task["target"]
    id_field = TASK_TARGET_ID_FIELDS.get(target)
    if id_field is None:
        problems.append(f"{label} 허용되지 않은 대상")
        return None
    if target == "homeroom_tasks" and not profile.get("homeroom", {}).get("enabled"):
        problems.append(f"{label} 비담임 설정이라 담임 Tasks를 만들 수 없음")
        return None
    google_id = profile.get("calendars", {}).get(id_field, "")
    if not google_id:
        problems.append(f"{label} 대상 {target}의 실제 ID가 설정에 없음")
        return None

    title = task_title_without_period_suffix(task["title"])
    _check_text(title, TITLE_MAX, f"{label} 제목", problems)
    notes = shape_body(_real_newlines(task["notes"]))
    _check_text(notes, TASK_NOTES_MAX, f"{label} 메모", problems, units=True)
    reference_date = _parse_task_reference_date(
        task["due"], f"{label} due", today, problems
    )
    if reference_date is None:
        return None
    if not title:
        problems.append(f"{label} 제목이 비어 있음")
        return None

    return CheckedAction(
        kind="task",
        target=target,
        google_id=google_id,
        payload={"title": title, "notes": notes},
        action_key=build_action_key("task", target, reference_date.isoformat(), title),
    )


def _notice_payload(notice, homeroom_enabled: bool) -> dict | None:
    """학생 안내 한 줄 검사 — 문제가 있으면 그 줄만 조용히 버린다(전체 실패 아님)."""
    if not isinstance(notice, dict) or not homeroom_enabled:
        return None
    audience = str(notice.get("audience", "")).strip()
    if audience not in NOTICE_AUDIENCES:
        return None
    content = str(notice.get("content", "")).strip()
    if not content or len(content) > BODY_MAX or _CONTROL_RE.search(content):
        return None
    name = str(notice.get("name", "")).strip()
    if audience == "personal" and not name:
        return None
    payload = {"content": content}
    if audience == "personal":
        payload["name"] = name
    return payload


def filter_proposal(proposal: dict, outputs: dict) -> dict:
    """HOTKEY-OUT-01: leave out, before any check, what the teacher turned off.

    Work events are kept while work Tasks is on: the Tasks items are made from them, and the
    events themselves are dropped after that step (drop_unused_events).
    """
    keep_work = outputs.get("work_calendar", True) or outputs.get("work_tasks", True)
    kept = dict(proposal)
    kept["calendar_events"] = [
        event for event in proposal.get("calendar_events") or []
        if not isinstance(event, dict)
        or (keep_work if event.get("target") == "work_calendar"
            else outputs.get("school_calendar", True) if event.get("target") == "school_calendar" else True)
    ]
    if not outputs.get("homeroom_tasks", True):
        kept["tasks"] = [task for task in proposal.get("tasks") or []
                         if not isinstance(task, dict) or task.get("target") != "homeroom_tasks"]
    return kept


def has_switched_off_items(proposal: dict, outputs_off) -> bool:
    """True when the AI proposed at least one item of a kind the teacher turned off."""
    off = set(outputs_off or ())
    for key in ("calendar_events", "tasks"):
        for item in proposal.get(key) or []:
            if isinstance(item, dict) and item.get("target") in off:
                return True
    return False


def drop_unused_events(actions: list[CheckedAction], outputs: dict) -> list[CheckedAction]:
    """HOTKEY-OUT-01: remove the events of a calendar that is turned off (after the Tasks copies)."""
    return [action for action in actions
            if action.kind != "calendar" or outputs.get(action.target, True)]


def check_proposal(
    proposal: dict, profile: dict, notice_sheet_id: str = "", today: date | None = None,
    unused_targets=(),
) -> list[CheckedAction]:
    problems: list[str] = []
    actions: list[CheckedAction] = []
    profile_calendars = profile.get("calendars", {})
    reference_date = today or date.today()

    for index, event in enumerate(proposal.get("calendar_events", [])):
        action = _check_event(event, index, profile_calendars, problems, unused_targets)
        if action is not None:
            actions.append(action)

    for index, task in enumerate(proposal.get("tasks", [])):
        action = _check_task(task, index, profile, reference_date, problems)
        if action is not None:
            actions.append(action)

    if problems:
        raise CheckError(problems)

    homeroom_enabled = bool(profile.get("homeroom", {}).get("enabled"))
    date_text = reference_date.isoformat()
    for notice in proposal.get("student_notices") or []:
        payload = _notice_payload(notice, homeroom_enabled)
        if payload is None:
            continue
        audience = str(notice.get("audience", "")).strip()
        actions.append(
            CheckedAction(
                kind="notice",
                target=audience,
                google_id=notice_sheet_id,
                payload=payload,
                action_key=build_action_key(
                    "notice", audience, date_text,
                    payload.get("name", "") + "|" + payload["content"],
                ),
            )
        )
    return actions


def add_work_task_copies(
    actions: list[CheckedAction], profile: dict, *, list_required: bool = False,
) -> list[CheckedAction]:
    """업무 캘린더 일정마다 업무 할일 목록에 같은 제목의 체크리스트 항목을 덧붙인다.

    업무Tasks목록이 아직 연결되지 않았으면 아무것도 더하지 않는다. AI 제안이 아니라
    이 단계에서 복제해야 업무 일정이 항상 캘린더와 체크리스트 양쪽에 등록된다.
    """
    tasklist_id = str(profile.get("calendars", {}).get("work_tasks_id") or "")
    result = list(actions)
    if not tasklist_id:
        # HOTKEY-OUT-01: with the work calendar off the Tasks copy is the only thing a work event
        # makes, so a missing list is said as the cause instead of making nothing.
        if list_required and any(a.kind == "calendar" and a.target == "work_calendar" for a in actions):
            raise CheckError(["업무 Tasks 대상 work_tasks의 실제 ID가 설정에 없음"])
        return result

    existing_keys = {action.action_key for action in actions}
    for action in actions:
        if action.kind != "calendar" or action.target != "work_calendar":
            continue
        start = action.payload.get("start", {})
        date_text = start.get("date") or str(start.get("dateTime", ""))[:10]
        if not date_text:
            continue
        # TITLE-SAME-01 (owner 2026-11-27 「같은 제목으로 달게 해줘」, 교시 「있으면 좋겠어」): the work task copy takes
        # the event's title unchanged, period suffix included, so the two lines read as one thing. Its key stays
        # the one built from the title without the suffix: duplicate protection is the same for old and new notes.
        title = str(action.payload.get("summary", "") or "").strip()
        key = build_action_key("task", "work_tasks", date_text, task_title_without_period_suffix(title))
        if key in existing_keys:
            continue
        existing_keys.add(key)
        result.append(
            CheckedAction(
                kind="task",
                target="work_tasks",
                google_id=tasklist_id,
                payload={
                    "title": title,
                    "notes": fit_task_notes(action.payload.get("description", "")),
                },
                action_key=key,
            )
        )
    return result
