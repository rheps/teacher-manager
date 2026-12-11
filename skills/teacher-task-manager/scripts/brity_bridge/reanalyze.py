"""[다시 분석] of a note that was already handled (REANALYZE-01, owner 2026-12-03).

The note's attachments are read again with today's readers (READ-ORDER-01), the new text is kept as a field of its
own (the first record is never overwritten, C7), the 요약정리 is made again from the newest text (SHORT-NOTE-02
decides whether it is made), and the note's Google Drive folder is made or filled (DRIVE-NOTE-FOLDER-01). It does
not register anything in Google Calendar or Tasks: that stays with [AI로 처음부터 다시 등록]. Old notes are never
processed in bulk: only the teacher's press runs this, one note at a time, in the helper's queue (the Office
programs that read the files run there).

ONE-AGAIN-BUTTON-01 (owner 2026-12-04): [다시 분석] is the only button of the 요약정리 card ([다시 정리하기] and the
first-time [내용 정리하기] are gone), so it also makes the first 요약정리 of a note that has none. A note without
attachments has nothing to read again: that step is skipped and the 요약정리 is made from the saved text. A re-read
that fails no longer stops the 요약정리: it is made from the text this PC already keeps.
"""
from __future__ import annotations

from datetime import datetime
from pathlib import Path

from brity_bridge import message_archive, paths, status_log

TRIGGER = "reanalyze"
SOURCE_LABEL = "다시 분석"
QUEUED_TEXT = "다시 분석할 쪽지를 받아두었어요"
HINT = "첨부파일을 오늘의 방법으로 다시 읽고 요약정리와 Google Drive 폴더를 다시 만들어요. Google Calendar·Tasks에는 다시 등록하지 않아요."
# ONE-AGAIN-BUTTON-01: the same line for a note that came without attachments.
HINT_PLAIN = "요약정리와 Google Drive 폴더를 다시 만들어요. Google Calendar·Tasks에는 다시 등록하지 않아요."
# NOTES-WIN-01 (stage 3): [다시 분석] is an item of the 도우미 window's title-row [더보기].
NO_AI_TEXT = "AI가 연결되지 않아 요약정리는 만들지 않았어요. [기본 설정 → 개인 구독 중인 AI 연결]에서 연결할 수 있어요."
AGAIN_TEXT = "요약정리를 다시 만들지 못했어요. [더보기] → [다시 분석]을 다시 눌러 주세요."
OLD_AGAIN_TEXT = "요약정리를 다시 만들지 못했어요. [다시 분석]을 다시 눌러 주세요."
HELPER_OFF_TEXT = ("메신저 단축키 도우미가 꺼져 있어 다시 분석하지 못했어요. "
                   "Teacher Manager의 [기본 설정 → 동작 · 단축키 설정]에서 [메신저 단축키 다시 켜기]를 누른 뒤 다시 눌러 주세요.")
REASON_UNSAVED = "원문이 저장되지 않았어요"
REASON_RUNNING = "처리 중이에요"
REASON_AI_WAIT = "AI 대기 중이에요"
UNREAD_STATES = frozenset({"unread", "missing"})


class _NoFiles(Exception):
    """The note came without attachments: the re-read step is skipped (ONE-AGAIN-BUTTON-01)."""


def _log(config_dir, ok: bool, source_hash: str, detail: str) -> None:
    try:
        status_log.append_log(paths.logs_dir(Path(config_dir)), ok, "attachment", source_hash, f"reanalyze {detail}")
    except (OSError, ValueError):
        pass


def _ext(name: str) -> str:
    suffix = Path(str(name or "")).suffix.lower()
    return suffix if len(suffix) <= 8 and suffix[1:].isalnum() else "-"


def has_files(document) -> bool:
    """False only for a note known to have come without attachments (ONE-AGAIN-BUTTON-01). A merged note
    reads its original notes again, and a record that cannot be judged keeps the re-read: both are True."""
    try:
        from brity_bridge import note_merge, structure_summary

        if not isinstance(document, dict) or not isinstance(document.get("message"), dict) or note_merge.merge_of(document):
            return True
        return int(structure_summary.header_meta(document, {}).get("file_count") or 0) > 0
    except Exception:  # noqa: BLE001 - unsure: the files are looked for as before
        return True


def hint(document) -> str:
    """The grey line under the card: attachments are named only for a note that has them."""
    return HINT if has_files(document) else HINT_PLAIN


def _read_again(config_dir: Path, source_hash: str, document: dict, download_dir: str) -> dict:
    """{"plain_text", "files": [{name, state, method, ms}], "unread_facts": [...]} of a new read, or raises the
    rebuild's own refusal (reregister.Refused / attach_read.AttachmentBlocked)."""
    from brity_bridge import note_merge, reregister

    if note_merge.merge_of(document):
        state_dir = paths.bridge_state_dir(config_dir)
        rows = note_merge.leaves(document)
        documents = {row["source_hash"]: message_archive.load(state_dir, row["source_hash"]) or {} for row in rows}
        plain, _read, _local, found = note_merge._combined_text(rows, documents, download_dir)
        files = [{"name": row.get("name", ""), "state": row.get("state", ""), "method": row.get("method", ""),
                  "ms": int(row.get("ms") or 0)} for row in found["files"]]
        facts = [{"name": row.get("name", ""), "steps": row.get("steps", "")} for row in found["files"]
                 if row.get("state") in UNREAD_STATES]
        return {"plain_text": plain, "files": files, "unread_facts": facts}
    from brity_bridge import note_files

    message = document.get("message") or {}
    if note_files.is_note_folder(config_dir, source_hash, message.get("attachment_dir")):
        # A note taken from another PC whose files were fetched from its Drive folder (note_files): each file is
        # read on its own, so a file that could not be brought here is listed as not read and the rest is read
        # (the press's rebuild would stop at the first file that is not on this PC).
        leaf = {"source_hash": source_hash}
        found = note_merge.reread_attachments([leaf], {source_hash: document}, "", mark_origin=False)
        main = str(message.get("plain_text") or "").partition(note_merge._ATTACHMENT_SPLIT)[0]
        plain = main + "".join("\n\n" + block.rstrip("\n") for block in found["blocks"])
        files = [{"name": row.get("name", ""), "state": row.get("state", ""), "method": row.get("method", ""),
                  "ms": int(row.get("ms") or 0)} for row in found["files"]]
        facts = [{"name": row.get("name", ""), "steps": row.get("steps", "")} for row in found["files"]
                 if row.get("state") in UNREAD_STATES]
        return {"plain_text": plain, "files": files, "unread_facts": facts}
    record, _note = reregister.rebuild(config_dir, source_hash, Path(download_dir or ""))
    local = list(record.local_attachment_names)
    reads = list(record.attachment_reads)
    steps = list(record.attachment_read_steps)
    unread = set(record.unread_attachment_names)
    files = []
    for index, name in enumerate(local):
        method, ms = (reads[index] if index < len(reads) else ("", 0))
        files.append({"name": name, "state": "unread" if name in unread else "read", "method": str(method or ""), "ms": int(ms or 0)})
    facts = [{"name": name, "steps": steps[index] if index < len(steps) else ""} for index, name in enumerate(local) if name in unread]
    return {"plain_text": record.plain_text, "files": files, "unread_facts": facts}


def _prepare(config_dir: Path, source_hash: str, progress=None) -> dict:
    """{"stop": sentence} when this press ends here, else {"lines": [...]} of what is told with the result."""
    from brity_bridge import note_drive, note_files, note_restore

    lines: list[str] = []
    try:
        hashes = note_files.notes_of(config_dir, source_hash) or [source_hash]
        checked = [note for note in dict.fromkeys([source_hash, *hashes])
                   if isinstance(note_drive.record_state(config_dir, note).get("rev"), int)]
        if checked and progress is not None:
            progress(note_files.text("NOTE_CHECKING_LINE"))
        taken = False
        for note in checked:
            answer = note_restore.check_before_change(config_dir, note)
            if not answer.get("ok"):
                _log(config_dir, False, source_hash, f"refused=record-check code={str(answer.get('code') or '-')[:40]}")
                return {"stop": note_files.text("NOTE_CHECK_FAILED")}
            taken = taken or bool(answer.get("adopted"))
        if taken:
            lines.append(note_files.text("NOTE_UPDATED_FROM_OTHER"))
        if not note_files.needs_fetch(config_dir, [source_hash]):
            return {"lines": lines}
        note = (lambda done, total: progress(note_files.text("NOTE_FILES_FETCHING", done=done, total=total))) if progress is not None else None
        result = note_files.fetch(config_dir, [source_hash], progress=note)
        _log(config_dir, result["state"] in ("ready", "none"), source_hash,
             f"fetch state={result['state']} files={result['done']}/{result['total']} code={result['code'] or '-'}")
        if result["state"] == "stopped" and result["code"] != "NOTE_FILES_NOT_SUPPORTED":
            return {"stop": note_files.text(result["code"]) or note_files.text("NOTE_FILES_STOPPED")}
        if result["state"] == "stopped":
            lines.append(note_files.text(result["code"]))   # this server has no download: the saved text is used
        lines.extend(note_files.failed_lines(result))
        return {"lines": lines}
    except Exception as error:  # noqa: BLE001 - nothing was changed: the press ends and can be pressed again
        _log(config_dir, False, source_hash, f"refused=prepare error={type(error).__name__}")
        return {"stop": note_files.text("NOTE_CHECK_FAILED")}


def run(config_dir, source_hash: str, settings, still_current=None, progress=None) -> tuple[bool, str]:
    """One [다시 분석] run in the helper: (ok, the sentence for the teacher). Never raises."""
    from brity_bridge import attach_read, note_drive, reregister, structure_summary

    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    document = message_archive.load(state_dir, source_hash)
    if not isinstance(document, dict) or not isinstance(document.get("message"), dict):
        return False, reregister.UNSAVED_TEXT
    lines = []
    read_ok = False
    short = False
    # Spec §3.9, §3.5 (W12): a note that has a record in Drive may have been changed on another PC, and a note
    # taken from another PC has no file here. Before anything is changed the record is read once and a newer one
    # is taken; then the files this PC lacks are fetched from the note's Drive folder (note_files). A check that
    # could not be read or a fetch that stopped ends this press with its sentence: nothing was changed, and the
    # next press goes on where the fetch stopped. A file that is gone, too large or changed is that file's own
    # answer; it is told below as not read and the rest goes on (C11).
    fetched = _prepare(config_dir, source_hash, progress)
    if fetched.get("stop"):
        return False, fetched["stop"]
    lines.extend(fetched["lines"])
    document = message_archive.load(state_dir, source_hash)
    if not isinstance(document, dict) or not isinstance(document.get("message"), dict):
        return False, reregister.UNSAVED_TEXT
    with_files = has_files(document)
    if with_files and progress is not None:
        progress("첨부 읽는 중")
    try:
        if not with_files:
            raise _NoFiles()
        found = _read_again(config_dir, source_hash, document, str(getattr(settings, "brity_download_dir", "") or ""))
    except _NoFiles:
        # ONE-AGAIN-BUTTON-01: nothing to read again; the 요약정리 is made from the saved text.
        read_ok = True
        _log(config_dir, True, source_hash, "read=skipped files=0")
    except reregister.Refused as error:
        _log(config_dir, False, source_hash, "refused=rebuild")
        lines.append(error.message)
    except attach_read.AttachmentBlocked as error:
        _log(config_dir, False, source_hash, f"refused=attachment-{error.reason}")
        lines.append(error.message or "첨부파일을 다시 읽지 못했어요.")
    except Exception as error:  # noqa: BLE001 - the Drive folder below still goes on
        _log(config_dir, False, source_hash, f"error={type(error).__name__}")
        lines.append("첨부파일을 다시 읽지 못했어요. 원인은 확인하지 못했어요.")
    else:
        for row in found["files"]:
            # READ-ORDER-01 (2026-12-03): the measured time per file and method, for real times on school PCs.
            _log(config_dir, row["state"] not in UNREAD_STATES, source_hash,
                 f"file ext={_ext(row['name'])} state={row['state'] or '-'} method={row['method'] or '-'} ms={row['ms']}")
        value = {"at": datetime.now().strftime(message_archive.TIME_FORMAT), **found}
        if message_archive.save_reanalysis(state_dir, source_hash, value):
            read_ok = True
            total = len(found["files"])
            unread = sum(1 for row in found["files"] if row["state"] in UNREAD_STATES)
            lines.append(f"첨부파일 {total}개를 다시 읽었어요" + (f"(읽지 못한 파일 {unread}개)." if unread else ".") if total
                         else "다시 읽을 첨부파일이 없어 원문으로 다시 정리해요.")
        else:
            lines.append("다시 읽은 내용을 이 컴퓨터에 저장하지 못했어요. 처음 기록은 그대로예요.")
    # ONE-AGAIN-BUTTON-01: this is the card's only button, so the 요약정리 is made also when the files
    # could not be read again (from the text this PC already keeps).
    if progress is not None:
        progress("요약정리 만드는 중")
    try:
        started = structure_summary.start(config_dir, source_hash, still_current=still_current)
        state = started.get("state") if isinstance(started, dict) else ""
        if state == "running":
            lines.append("요약정리를 다시 만드는 중이에요. 다 만들면 Google Drive의 요약정리도 바꿔요.")
        elif state == "refused" and started.get("reason") == "too-short":
            short = True   # SHORT-NOTE-DRIVE-01: said below, once Drive answered for its 요약정리
        elif state == "refused" and started.get("reason") == "key-missing":
            lines.append(NO_AI_TEXT)   # AI-OFF-01: the files and the Drive folder still go on
        else:
            lines.append(AGAIN_TEXT)
    except Exception:  # noqa: BLE001
        lines.append(AGAIN_TEXT)
    if progress is not None:
        progress("Google Drive 폴더 만드는 중")
    record = note_drive.sync(config_dir, source_hash, settings=settings)
    if short:
        # SHORT-NOTE-DRIVE-01 (owner 2026-12-04): a short note's 요약정리 in Drive is its own rows, made without the AI.
        # It is said as done only when the server answered that document as there (C6, C11).
        in_drive = isinstance(record.get("summary"), dict) and record["summary"].get("status") == "ready"
        lines.append("짧은 쪽지라 Google Drive의 요약정리에 내용을 그대로 실었어요." if in_drive
                     else "짧은 쪽지라 AI 요약정리는 만들지 않았어요.")
    lines.append(note_drive.STATE_TEXTS.get(record.get("state") or "failed", note_drive.STATE_TEXTS["failed"]))
    _log(config_dir, read_ok, source_hash, f"done drive={record.get('state') or '-'}")
    return read_ok, " ".join(lines)
