from __future__ import annotations

import re
from dataclasses import replace
from pathlib import Path

from brity_bridge.proposal_check import BODY_MAX, CheckError, CheckedAction

LOCAL_ATTACHMENT_HEADER = "📎 첨부파일"
# DRIVE-LINK-01 (owner 2026-11-26): beside a file that is not in Google Drive, so its link opens on this PC only.
LOCAL_ONLY_NOTE = " (이 컴퓨터에서만 열려요)"
# HWP-DOWNLOAD-01 (owner 2026-11-27): beside a 한글 file that is in Google Drive, followed by its download link.
DOWNLOAD_NOTE = " 내려받기"
LOCAL_ATTACHMENT_HOST = "127.0.0.1"
LOCAL_ATTACHMENT_PORT = 49271
SHORT_LINK_ID_LENGTH = 16
_SOURCE_HASH_RE = re.compile(r"^[0-9a-f]{64}$")
_SHORT_LINK_RE = re.compile(r"^https?://127\.0\.0\.1:49271/a/[0-9a-f]{16}$")
_LEGACY_LINK_PREFIX = f"http://{LOCAL_ATTACHMENT_HOST}:{LOCAL_ATTACHMENT_PORT}/open?name="
_ADMINISTRATIVE_PREFIX_RE = re.compile(
    # REG-DESC-SHAPE-01: the department after "(첨부)" may be missing, "(기관-번호 (첨부)) 제목". Left on, the AI
    # (which drops the prefix) and the program named one file two ways and the 📎 block came out twice.
    r"^\([^()\r\n]+-\d+\s+\((?:첨부|본문)\)(?:\s+[^()\r\n]+)?\)\s+(?P<title>\S.*)$"
)
WINDOWS_PACKAGE_SUFFIXES = {
    ".appinstaller", ".appx", ".appxbundle", ".appxupload",
    ".msix", ".msixbundle", ".msixupload",
}
PYTHON_LAUNCH_SUFFIXES = {".py", ".pyc", ".pyo", ".pyw", ".pyz", ".pyzw"}
BLOCKED_SUFFIXES = WINDOWS_PACKAGE_SUFFIXES | PYTHON_LAUNCH_SUFFIXES | {
    ".exe", ".com", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".vbe",
    ".js", ".jse", ".wsf", ".wsh", ".scr", ".msi", ".msp", ".mst",
    ".reg", ".lnk", ".url", ".hta", ".cpl", ".chm", ".jar",
    ".ade", ".adp", ".application", ".appref-ms", ".bas", ".gadget",
    ".inf", ".ins", ".isp", ".job", ".mde", ".msc", ".msh", ".msh1",
    ".msh2", ".mshxml", ".msh1xml", ".msh2xml", ".ocx", ".pcd", ".pif",
    ".scf", ".sct", ".shb", ".shs", ".vb", ".ws", ".wsc",
}


class InvalidAttachmentName(Exception):
    pass


class AttachmentNotFound(Exception):
    pass


class BlockedAttachmentType(Exception):
    pass


def attachment_display_name(name: object) -> str:
    """원본 파일은 그대로 두고 캘린더에 보여 줄 행정 접두어만 뺀다."""
    original = str(name or "").strip()
    match = _ADMINISTRATIVE_PREFIX_RE.fullmatch(original)
    if match is None:
        return original
    title = match.group("title").strip()
    return title or original


def build_local_attachment_url(source_hash: str) -> str:
    normalized = str(source_hash or "").casefold()
    if not _SOURCE_HASH_RE.fullmatch(normalized):
        raise ValueError("invalid source hash")
    short_id = normalized[:SHORT_LINK_ID_LENGTH]
    return f"http://{LOCAL_ATTACHMENT_HOST}:{LOCAL_ATTACHMENT_PORT}/a/{short_id}"


def _without_existing_attachment_lines(description: object, names: tuple[str, ...]) -> str:
    exact_names = {str(name) for name in names}
    kept: list[str] = []
    for line in str(description or "").splitlines():
        stripped = line.strip()
        if stripped.startswith(LOCAL_ATTACHMENT_HEADER):
            continue
        if stripped in exact_names:
            continue
        if stripped.startswith(("- ", "• ")) and stripped[2:].strip() in exact_names:
            continue
        # DRIVE-LINK-01: a file line of the block with its Drive link or its "this PC only" note.
        if stripped.startswith("- ") and any(
                stripped[2:].startswith(name + suffix) for name in exact_names
                for suffix in (": ", LOCAL_ONLY_NOTE, DOWNLOAD_NOTE + ": ")):
            continue
        if stripped.startswith(_LEGACY_LINK_PREFIX) or _SHORT_LINK_RE.fullmatch(stripped):
            continue
        if not stripped and (not kept or not kept[-1].strip()):
            continue
        kept.append(line.rstrip())
    return "\n".join(kept).rstrip()


def resolve_local_attachment(download_dir: Path, name: str) -> Path:
    if (
        not isinstance(name, str)
        or not name
        or name in {".", ".."}
        or "/" in name
        or "\\" in name
        or ":" in name
        or name.endswith((".", " "))
        or any(ord(char) < 32 or ord(char) == 127 for char in name)
        or Path(name).name != name
    ):
        raise InvalidAttachmentName
    configured_root = Path(download_dir)
    if not configured_root.is_absolute():
        raise AttachmentNotFound
    try:
        root = configured_root.resolve(strict=True)
        if not root.is_dir():
            raise AttachmentNotFound
        entries = list(root.iterdir())
    except (OSError, RuntimeError) as error:
        raise AttachmentNotFound from error
    exact_entry = next((entry for entry in entries if entry.name == name), None)
    if exact_entry is None:
        if any(entry.name.casefold() == name.casefold() for entry in entries):
            raise InvalidAttachmentName
        raise AttachmentNotFound
    try:
        candidate = exact_entry.resolve(strict=True)
    except (OSError, RuntimeError) as error:
        raise AttachmentNotFound from error
    if candidate.parent != root:
        raise InvalidAttachmentName
    if not candidate.is_file():
        raise AttachmentNotFound
    if candidate.suffix.casefold() in BLOCKED_SUFFIXES:
        raise BlockedAttachmentType
    return candidate


def add_local_attachment_links(
    actions: list[CheckedAction], names: tuple[str, ...], source_hash: str
) -> list[CheckedAction]:
    if not names:
        return list(actions)
    if not any(action.kind == "calendar" for action in actions):
        return list(actions)
    try:
        link = build_local_attachment_url(source_hash)
    except ValueError as error:
        raise CheckError(["첨부파일 연결 주소를 만들 수 없음"]) from error
    unique_names = tuple(dict.fromkeys(str(name) for name in names))
    display_names = tuple(attachment_display_name(name) for name in unique_names)
    attachment_lines = [LOCAL_ATTACHMENT_HEADER]
    attachment_lines.extend(f"- {name}" for name in display_names)
    attachment_lines.append(link)
    attachment_block = "\n".join(attachment_lines)
    result: list[CheckedAction] = []
    for action in actions:
        if action.kind != "calendar":
            result.append(action)
            continue
        payload = dict(action.payload)
        old_description = _without_existing_attachment_lines(
            payload.get("description", ""), unique_names + display_names
        )
        payload["description"] = (
            f"{old_description}\n\n{attachment_block}"
            if old_description
            else attachment_block
        )
        if len(payload["description"]) > BODY_MAX:
            raise CheckError(["첨부파일 안내를 넣으면 일정 설명이 너무 길어짐"])
        payload.pop("attachments", None)
        result.append(replace(action, payload=payload))
    return result


def relink_attachment_block(
    actions: list[CheckedAction], names: tuple[str, ...], source_hash: str, drive_links: dict,
    download_links: dict | None = None,
) -> list[CheckedAction]:
    """DRIVE-ATT-01 (owner 2026-11-26, replaces DRIVE-LINK-01's description rule): a file that is put on
    the calendar item as a Google Drive attachment (its Drive link, drive_links: file name -> link, is in
    that item's payload "attachments") is not written in the description at all: the event shows it as a
    file. Only the files that are not on the event (upload failed, Drive switch off, not known, over
    Calendar's 25 limit) keep the 📎 block with "(이 컴퓨터에서만 열려요)" and the local link. When every
    file is on the event there is no 📎 block. Run before the payloads are handed over, so the description
    is registered once. Tasks and notices are left as they are; a description that would become too long
    keeps its block as it was.

    HWP-DOWNLOAD-01 (owner 2026-11-27): the file shown on the event opens Google Drive's viewer, which cannot
    show a 한글 file. Such a file that is in Drive (download_links: file name -> its download link) also gets
    a line "- 이름 내려받기: 주소" in the 📎 block; pressing that link downloads the file."""
    if not names or not any(action.kind == "calendar" for action in actions):
        return list(actions)
    unique_names = tuple(dict.fromkeys(str(name) for name in names))
    display_names = tuple(attachment_display_name(name) for name in unique_names)
    try:
        local_link = build_local_attachment_url(source_hash)
    except ValueError:
        return list(actions)
    result: list[CheckedAction] = []
    for action in actions:
        if action.kind != "calendar":
            result.append(action)
            continue
        payload = dict(action.payload)
        on_event = {
            str(entry.get("fileUrl") or "")
            for entry in (payload.get("attachments") or ())
            if isinstance(entry, dict)
        }
        local_lines = [
            f"- {shown}{LOCAL_ONLY_NOTE}"
            for name, shown in zip(unique_names, display_names)
            if not (drive_links or {}).get(name) or str(drive_links[name]) not in on_event
        ]
        download_lines = [
            f"- {shown}{DOWNLOAD_NOTE}: {download_links[name]}"
            for name, shown in zip(unique_names, display_names)
            if (download_links or {}).get(name)
        ]
        old = _without_existing_attachment_lines(payload.get("description", ""), unique_names + display_names)
        if local_lines or download_lines:
            block = "\n".join([LOCAL_ATTACHMENT_HEADER, *download_lines, *local_lines,
                               *([local_link] if local_lines else [])])
            description = f"{old}\n\n{block}" if old else block
        else:
            description = old
        if len(description) > BODY_MAX:
            result.append(action)
            continue
        payload["description"] = description
        result.append(replace(action, payload=payload))
    return result
