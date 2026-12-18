from __future__ import annotations

import json
import uuid
from collections import deque
from datetime import datetime, timedelta
from pathlib import Path

from brity_bridge import atomic_io

# 리치 기록(등록 항목 제목 포함)과 진행 상태는 설정폴더 로컬 파일에만 남는다. 외부 전송 없음.
# "upload": the message files are going to the Google Drive of the teacher (DRIVE-ATT-01).
PROGRESS_STEPS = ("capture", "analyze", "upload", "register", "done", "fail")
TIME_FORMAT = "%Y-%m-%d %H:%M:%S"
ACTIVE_MAX_AGE = timedelta(minutes=3)
FINISHED_LINGER = timedelta(seconds=10)
CHECK_DUE_SUMMARY = "할 일 날짜를 확인하지 못함"
CHECK_DUE_REASON = (
    "할 일 날짜를 올바르게 해석하지 못해 안전하게 중단했습니다. "
    "아무것도 등록하지 않았어요."
)
CHECK_GENERIC_SUMMARY = "등록할 내용을 확인하지 못함"
CHECK_GENERIC_REASON = "등록할 내용을 안전하게 확인하지 못해 아무것도 등록하지 않았어요."
CHECK_RETRY = "이 메시지를 Brity에서 다시 선택하고 단축키를 눌러 주세요."


def captures_path(state_dir: Path) -> Path:
    return Path(state_dir) / "captures.jsonl"


def progress_path(state_dir: Path) -> Path:
    return Path(state_dir) / "progress.json"


def _tail_missing_newline(path: Path) -> bool:
    try:
        with path.open("rb") as handle:
            handle.seek(0, 2)
            if handle.tell() == 0:
                return False
            handle.seek(-1, 2)
            return handle.read(1) != b"\n"
    except OSError:
        return False


def append_capture(state_dir: Path, entry: dict) -> Path:
    path = captures_path(state_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    # 크래시로 잘린 꼬리(개행 없음)에 새 기록이 한 줄로 병합되면 새 기록이
    # 파싱 불가로 조용히 사라진다 — 개행을 보정하고 이어 쓴다.
    lead = "\n" if _tail_missing_newline(path) else ""
    with path.open("a", encoding="utf-8") as handle:
        handle.write(lead + json.dumps(entry, ensure_ascii=False) + "\n")
    return path


SYNCED_FIELD = "synced"   # the mark of a row brought from the note's record in Google Drive (note_restore)


def _raw_capture_rows(state_dir: Path):
    """The rows as the file holds them, in file order."""
    try:
        handle = captures_path(state_dir).open("r", encoding="utf-8", errors="replace")
    except OSError:
        return
    with handle:
        for line in handle:
            try:
                parsed = json.loads(line)
            except ValueError:
                continue  # 깨진 줄은 그 줄만 건너뛴다
            if isinstance(parsed, dict):
                yield parsed


def _capture_rows(state_dir: Path):
    """The rows every reader works from. A file without a row brought from another PC is read exactly as it
    is written (file order, one row at a time). A file that holds such a row (its `synced` mark, see the rule at
    the top of note_restore.py) is read in the order of the rows' own `when`: the file is append-only, so a note
    another PC handled last week is appended today, and its place is the one its time gives it. The sort is
    stable (equal times keep the file order) and a row without a time stays behind the row before it."""
    rows = list(_raw_capture_rows(state_dir))
    if not any(SYNCED_FIELD in row for row in rows):
        return iter(rows)
    keyed, last = [], ""
    for row in rows:
        when = row.get("when")
        last = when if isinstance(when, str) and when else last
        keyed.append((last, row))
    keyed.sort(key=lambda pair: pair[0])
    return iter([row for _key, row in keyed])


def rows_by_note(state_dir: Path) -> dict[str, list[dict]]:
    """Every saved row by its note (source hash), each list in file order. Rows without a hash are left out.
    One read of the file; nothing is folded or reworded (the note's record in Drive carries the rows as saved)."""
    found: dict[str, list[dict]] = {}
    for row in _raw_capture_rows(state_dir):
        source_hash = str(row.get("source_hash") or "")
        if source_hash:
            found.setdefault(source_hash, []).append(row)
    return found


def note_rows(state_dir: Path, source_hash: str) -> list[dict]:
    """The saved rows of one note, in file order."""
    source_hash = str(source_hash or "")
    return [row for row in _raw_capture_rows(state_dir) if source_hash and row.get("source_hash") == source_hash]


def _display_capture(row: dict) -> dict:
    """Hide legacy validator wording without modifying the saved history file."""

    if row.get("stage") != "check":
        return row
    shown = dict(row)
    legacy_text = " ".join(
        str(row.get(field, "")) for field in ("summary", "reason")
    )
    due_problem = any(
        marker in legacy_text
        for marker in ("due 형식", "RFC3339", "할 일 날짜")
    )
    shown["summary"] = CHECK_DUE_SUMMARY if due_problem else CHECK_GENERIC_SUMMARY
    shown["reason"] = CHECK_DUE_REASON if due_problem else CHECK_GENERIC_REASON
    shown["retry"] = CHECK_RETRY
    return shown


def merge_retry_items(previous_items, retry_items) -> list[dict]:
    """Keep earlier successes and replace matching failed rows with retry outcomes."""

    merged = [dict(item) for item in (previous_items or []) if isinstance(item, dict)]
    for retry_item in retry_items or []:
        if not isinstance(retry_item, dict):
            continue
        current = dict(retry_item)
        key = tuple(str(current.get(field) or "") for field in ("kind", "target", "title"))
        replace_at = next(
            (
                index
                for index, old in enumerate(merged)
                if old.get("result") == "failed"
                and tuple(str(old.get(field) or "") for field in ("kind", "target", "title"))
                == key
            ),
            None,
        )
        if replace_at is None:
            merged.append(current)
        else:
            merged[replace_at] = current
    return merged


def _merged_retry_capture(previous: dict, retry: dict) -> dict:
    shown = dict(retry)
    previous_items = [item for item in (previous.get("items") or []) if isinstance(item, dict)]
    retry_items = [item for item in (retry.get("items") or []) if isinstance(item, dict)]
    shown["items"] = (
        [dict(item) for item in retry_items]
        if len(retry_items) >= len(previous_items)
        else merge_retry_items(previous_items, retry_items)
    )
    shown.setdefault("original_when", previous.get("original_when") or previous.get("when") or "")
    for field in (
        "message_sender",
        "message_sent_at",
        "message_preview",
        "attachment_count",
        "attachment_names",
        "attachment_analyzed_names",
        "attachment_skipped_names",
        "attachment_unread_names",
        "attachment_unread_note",
        "attachment_reason_code",
        "attachment_link_status",
        "attachment_link_detail",
        "attachment_files",
        "attachment_cloud_status",
        "attachment_cloud_detail",
        "merged_from",
        "merge",
    ):
        if field not in shown and field in previous:
            shown[field] = previous[field]
    summary = str(shown.get("summary") or "")
    if shown.get("ok") is True and "실패했던 항목을 다시 처리" not in summary:
        shown["summary"] = f"실패했던 항목을 다시 처리했습니다 ({summary})."
    return _display_capture(shown)


def _current_capture_rows(state_dir: Path) -> list[dict]:
    """Return one current screen row per retry chain while keeping the raw audit append-only."""

    visible = []
    for row in _capture_rows(state_dir):
        source_hash = str(row.get("source_hash") or "")
        retry_of_when = str(row.get("retry_of_when") or "")
        if source_hash and retry_of_when:
            replace_at = next(
                (
                    index
                    for index in range(len(visible) - 1, -1, -1)
                    if str(visible[index].get("source_hash") or "") == source_hash
                    and str(visible[index].get("when") or "") == retry_of_when
                ),
                None,
            )
            if replace_at is not None:
                previous = visible.pop(replace_at)
                visible.append(_merged_retry_capture(previous, row))
                continue
        visible.append(_display_capture(row))
    return visible


def read_captures(state_dir: Path, limit: int = 20) -> list[dict]:
    wanted = max(0, int(limit))
    if wanted == 0:
        return []
    rows = deque(maxlen=wanted)
    rows.extend(_current_capture_rows(state_dir))
    return list(reversed(rows))


def latest_successful_done(state_dir: Path, source_hash: str) -> dict | None:
    """Return the newest successful completed capture for a message hash."""

    if not source_hash:
        return None
    latest = None
    for row in _capture_rows(state_dir):
        if (
            row.get("source_hash") == source_hash
            and row.get("ok") is True
            and row.get("stage") == "done"
        ):
            latest = row
    return latest


def find_capture(state_dir: Path, source_hash: str, when: str = "") -> dict | None:
    """Return the newest capture matching one message and optional attempt time."""

    if not source_hash:
        return None
    latest = None
    for row in _capture_rows(state_dir):
        if row.get("source_hash") != source_hash:
            continue
        if when and row.get("when") != when:
            continue
        latest = _display_capture(row)
    return latest


def read_capture_page(state_dir: Path, page: int = 1, page_size: int = 10) -> dict:
    size = max(1, int(page_size))
    rows = _current_capture_rows(state_dir)
    total = len(rows)
    total_pages = (total + size - 1) // size
    current = min(max(1, int(page)), total_pages or 1)

    newest_end = total - ((current - 1) * size)
    newest_start = max(0, newest_end - size)
    selected = rows[newest_start:newest_end]
    selected.reverse()
    return {
        "items": selected,
        "page": current,
        "page_size": size,
        "total": total,
        "total_pages": total_pages,
    }


def merged_from_hashes(rows) -> set[str]:
    """NOTE-MERGE-01: the source hashes that a merged note's capture row names in `merged_from`."""
    hidden: set[str] = set()
    for row in rows:
        named = row.get("merged_from") if isinstance(row, dict) else None
        if isinstance(named, list):
            hidden.update(item for item in named if isinstance(item, str) and len(item) == 64)
    return hidden


def _require_readable_captures(state_dir: Path) -> None:
    """No file yet is an empty board. A file that cannot be opened is a failed read, not an empty one."""

    try:
        with captures_path(state_dir).open("rb"):
            pass
    except FileNotFoundError:
        return


def read_board_page(state_dir: Path, page: int = 1, page_size: int = 10, hide=None) -> dict:
    """One board row per message, newest first (owner 2026-11-20).

    Attempts with the same source hash fold into the newest one. A row without a hash
    (the screen was not read) stays its own row. Nothing in the saved file is rewritten.
    The message keeps the place of its FIRST processing (owner 2026-11-26): a later press on
    the same note updates the row but does not move it to the top.
    hide(source_hash) -> bool: messages it is true for are left out before the pages are cut; "hidden" counts them.
    """

    size = max(1, int(page_size))
    _require_readable_captures(state_dir)
    groups: dict[str, dict] = {}
    rows = _current_capture_rows(state_dir)
    # NOTE-MERGE-01: a note that a merged note's row names is not a row of its own any more; a later press on
    # it folds into nothing here (its record stays in the file). The merged note is ordered by its own first
    # row, the time of the merge.
    merged_away = merged_from_hashes(rows)
    for index, row in enumerate(rows):
        key = str(row.get("source_hash") or "") or f"#{index}"
        if key in merged_away:
            continue
        previous = groups.get(key)  # updated in place, so the first processing orders the message
        groups[key] = {
            "row": row,
            "attempts": (previous["attempts"] if previous else 0) + 1,
            "first_when": previous["first_when"] if previous
            else str(row.get("original_when") or row.get("when") or ""),
        }
    ordered = [group for key, group in groups.items() if hide is None or key.startswith("#") or not hide(key)]
    total = len(ordered)
    total_pages = (total + size - 1) // size
    current = min(max(1, int(page)), total_pages or 1)
    newest_end = total - ((current - 1) * size)
    selected = ordered[max(0, newest_end - size):newest_end]
    selected.reverse()
    return {
        "items": selected,
        "page": current,
        "page_size": size,
        "total": total,
        "total_pages": total_pages,
        "hidden": len(groups) - total,
    }


def read_board_attempts(state_dir: Path, source_hash: str, when: str = "") -> list[dict]:
    """Every attempt behind one board row, oldest first."""

    _require_readable_captures(state_dir)
    source_hash = str(source_hash or "")
    rows = _current_capture_rows(state_dir)
    if source_hash:
        return [row for row in rows if str(row.get("source_hash") or "") == source_hash]
    when = str(when or "")
    return [
        row for row in rows
        if not str(row.get("source_hash") or "") and str(row.get("when") or "") == when
    ][-1:]


def files_attempt(attempts) -> dict | None:
    """The attempt whose attachment rows tell a message's files (2026-11-26): the newest one that made the
    registration, not a later repeat press, whose own reading said "read" of a file the registering run had
    left out. Else the newest one with files. The message window and the outline's file facts use this one."""
    with_files = [row for row in attempts or () if isinstance(row, dict)
                  and isinstance(row.get("attachment_files"), list) and row["attachment_files"]]
    return next((row for row in reversed(with_files) if row.get("ok") is True and row.get("stage") != "duplicate"),
                with_files[-1] if with_files else None)


class ProgressWriter:
    """캡처 1회의 진행 단계를 progress.json에 남긴다. 쓰기 실패가 캡처를 막으면 안 된다.

    run_id는 시작 시각과 무작위 꼬리를 함께 쓴다. 맡겨 둔 메시지가 아주 빠르게
    이어져 같은 초에 시작돼도 대시보드가 서로 다른 처리로 알아봐야 한다.
    """

    def __init__(self, state_dir: Path, now: datetime | None = None):
        self.state_dir = Path(state_dir)
        started = now or datetime.now()
        self.run_id = f"cap-{int(started.timestamp())}-{uuid.uuid4().hex[:8]}"

    def emit(self, step: str, message: str = "", now: datetime | None = None) -> None:
        if step not in PROGRESS_STEPS:
            raise ValueError(f"unknown step: {step}")
        body = {
            "run_id": self.run_id,
            "step": step,
            "when": (now or datetime.now()).strftime(TIME_FORMAT),
        }
        if message:
            body["message"] = message
        try:
            # 대시보드가 캡처 중 0.4초 간격으로 읽는다 — 제자리 쓰기면
            # truncate~write 사이 읽기가 빈 파일을 보고 진행 카드를 지운다.
            atomic_io.atomic_write_text(
                progress_path(self.state_dir), json.dumps(body, ensure_ascii=False) + "\n"
            )
        except OSError:
            pass


def read_progress(state_dir: Path, now: datetime | None = None) -> dict:
    inactive = {"active": False}
    try:
        raw = json.loads(progress_path(state_dir).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return inactive
    if not isinstance(raw, dict):
        return inactive
    try:
        written = datetime.strptime(str(raw.get("when", "")), TIME_FORMAT)
    except ValueError:
        return inactive
    age = (now or datetime.now()) - written
    if age > ACTIVE_MAX_AGE:
        return inactive  # 헬퍼 강제 종료 등으로 오래 남은 상태
    if raw.get("step") in ("done", "fail") and age > FINISHED_LINGER:
        return inactive
    return {
        "active": True,
        "run_id": str(raw.get("run_id", "")),
        "step": str(raw.get("step", "")),
        "when": str(raw.get("when", "")),
        "message": str(raw.get("message", "")),
    }
