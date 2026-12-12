"""One Google Drive folder per handled note (DRIVE-NOTE-FOLDER-01, owner 2026-12-03).

「분석이 안된 거라도 구글 드라이브에 저장… 1. 메시지 원문 2. 첨부파일 3. 첨부파일을 포함하여 내용을 요약정리 가 드라이브에 각
메시지별로, (통합된건 통합된거 기준으로) 정리되어 올라가야」, 「복사해야해. 용량은 신경쓰지말고.」

Inside 「Teacher Manager 첨부파일」 every handled note gets the folder 「yyyy-MM-dd HH-mm · 제목」 (its send time) with
원문 (a Google Doc made from the saved body and its header block), a copy of each attachment, and 요약정리 (a Google
Doc made from the saved outline, replaced in place whenever the outline is made again). The server makes each item
once (its claim and a marker on the item, C7); this PC only sends what to put there and keeps the last answer in
state/note-drive/<note>.json for the message window. Nothing here ever blocks or changes a registration: every
function returns quietly and records what went wrong. No note text, file name or link is logged.
"""
from __future__ import annotations

import hashlib
import html
import json
import re
import threading
import time
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

from brity_bridge import atomic_io, drive_attachments, message_archive, paths, status_log

ROUTE = "/v1/data/brity-files/note"
CALL_SECONDS = 70.0      # the server's own work ends within 50 seconds
ROUNDS = 3               # a request whose time ended is sent again for what is left, at most this often
_HASH_RE = re.compile(r"^[0-9a-f]{64}$")
_SENT_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})(?:\([^)]*\))?\s+(\d{2}):(\d{2})")
_NAME_BAD_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f\x7f]')
_ATTACHMENT_SPLIT = "\n\n[첨부파일:"
_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()

# What the message window says for each state of the folder (status colours: grey while not settled, orange when the
# teacher has to act, green only for a folder the server answered as there now; C6, C8, C11).
STATE_TEXTS = {
    "ready": "Google Drive에 이 쪽지의 폴더(원문 · 첨부파일 · 요약정리)를 만들었어요.",
    "partial": "Google Drive 폴더는 만들었지만 일부를 아직 넣지 못했어요. [첨부파일 포함 내용 요약정리]의 [더보기] → [다시 분석]을 누르면 남은 것을 이어서 넣어요.",
    "off": "[단축키를 눌렀을 때 생성할 것]에서 Google Drive를 꺼 두어 폴더를 만들지 않았어요.",
    "signed-out": "Teacher Manager에 로그인되어 있지 않아 Google Drive 폴더를 만들지 못했어요.",
    "permission": "Google Drive 권한이 승인되어 있지 않아 폴더를 만들지 못했어요. [기본 설정 → Google 계정 로그인]의 [권한 다시 승인]을 눌러 주세요.",
    "storage-full": "Google Drive 저장 공간이 부족해 폴더를 채우지 못했어요.",
    "not-supported": "서버에서 쪽지별 Google Drive 폴더를 아직 만들 수 없어요.",
    "unknown": "Google Drive 폴더가 만들어졌는지 아직 확인하지 못했어요. 같은 폴더를 다시 만들지 않고 다음에 다시 확인해요.",
    "failed": "Google Drive 폴더를 만들지 못했어요. 원인은 확인하지 못했어요.",
}


def record_path(config_dir, source_hash: str) -> Path:
    return paths.bridge_state_dir(Path(config_dir)) / "note-drive" / f"{source_hash}.json"


def read_record(config_dir, source_hash: str) -> dict | None:
    if not _HASH_RE.fullmatch(str(source_hash or "")):
        return None
    try:
        value = json.loads(record_path(config_dir, source_hash).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def _save_record(config_dir, source_hash: str, value: dict) -> None:
    try:
        path = record_path(config_dir, source_hash)
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_io.atomic_write_text(path, json.dumps(value, ensure_ascii=False, indent=1))
    except (OSError, ValueError, TypeError):
        pass  # the window then says the folder state is not known


def _log(config_dir, ok: bool, source_hash: str, detail: str) -> None:
    try:
        status_log.append_log(paths.logs_dir(Path(config_dir)), ok, "attachment-link", source_hash, f"note-drive {detail}")
    except (OSError, ValueError):
        pass


def _text(value) -> str:
    return str(value or "")


def _esc(value) -> str:
    return html.escape(_text(value), quote=False)


# ---------- the folder name ----------

def folder_name(document, meta: dict | None = None) -> str:
    """「yyyy-MM-dd HH-mm · 제목」 from the note's send time (the first one of a merged note), safe for Windows and
    Drive (no : / \\ * ? " < > |), at most 120 letters. The time the hotkey read the note stands in for a send time
    the record does not hold."""
    from brity_bridge import structure_summary

    meta = meta if meta is not None else structure_summary.header_meta(document)
    message = document.get("message") if isinstance(document, dict) else {}
    found = _SENT_RE.search(_text(meta.get("sent"))) or _SENT_RE.search(_text((message or {}).get("first_seen")))
    stamp = f"{found.group(1)}-{found.group(2)}-{found.group(3)} {found.group(4)}-{found.group(5)}" if found else ""
    title = _NAME_BAD_RE.sub(" ", _text(meta.get("title")))
    title = re.sub(r"\s+", " ", title).strip() or "제목 없음"
    name = f"{stamp} · {title}" if stamp else title
    return name[:120].strip()


# ---------- DRIVE-DOC-SAME-01 (owner 2026-12-04): the Docs look like the app ----------
# 「드라이브에 들어가는 모든 데이터는 앱에서 보는 것과 동일해야지」. The 요약정리 Doc is the app's 요약정리 card as it is
# printed (dashboard/web/app.js outlineHtml(layout, forPrint=true), OUTLINE_CSS, OUTLINE_BOX_CLASS): the same parts in
# the same order with the same names, read through the same functions the message window reads them with
# (structure_summary._card_meta / _fresh_marks / read_text, capture_view._original). The 원문 Doc is the 메시지 원문 tab.
# Google Docs' HTML import keeps inline styles and table cells (background, edges, width) and drops classes, flex,
# grid and rounded corners, so every style is written inline and a box is a table cell.
# 4: OUTLINE-WRITE-01 (2026-12-07) — the 요약정리 Doc draws an outline the AI wrote (layout v4): whom a task asks before its
#    title, its lead sentence, the small headings of the 학생·학부모 안내 box, a 「쪽지 원문」 line, the 확인 범위 lines.
DOC_FORMAT_REV = 4   # raised when the HTML of these Docs changes: a note synced with an older number is written again once

# The colours of the card: app.css :root --tm-* tokens resolved to hex. This is the one place they are written in Python.
_C = {
    "ink": "#191F28",        # --tm-ink
    "ink2": "#333D4B",       # --tm-ink2
    "sub": "#6B7684",        # --tm-sub
    "faint": "#8B95A1",      # --tm-faint
    "ghost": "#B0B8C1",      # --tm-ghost
    "frame": "#D1D6DB",      # --tm-frame
    "line": "#E5E8EB",       # --tm-line
    "fill": "#F2F4F6",       # --tm-fill
    "surface": "#F9FAFB",    # --tm-surface
    "white": "#FFFFFF",      # --tm-white
    "due": "#D11A2A",        # --tm-ol-due (a date, a time, a deadline)
    "key": "#1E3A8A",        # --tm-ol-key (a key word)
    "todo": "#0F766E",       # --tm-ol-todo
    "warn": "#B45309",       # --tm-ol-warn
    "warn-soft": "#FFF1E0",  # --tm-ol-warn-soft
    "student": "#7E22CE",    # --tm-ol-student
    "change": "#4D7C0F",     # --tm-ol-change
    "plan": "#0369A1",       # --tm-ol-plan
    "contact": "#7A4B12",    # --tm-ol-contact
    "ref": "#475569",        # --tm-ol-ref
}
# app.js OUTLINE_BOX_CLASS: the colour of each box by the name it was saved with; another name is grey.
_BOX_COLOUR = {"주의사항": "warn", "학생·학부모 안내": "student", "변경": "change", "예정": "plan", "문의처": "contact", "참고": "ref"}
_FONT = "font-family:'Malgun Gothic',sans-serif"
SUMMARY_NAME = "첨부파일 포함 내용 요약정리"   # app.js CAP_NAMES.summaryTab
ORIGINAL_NAME = "메시지 원문"                 # app.js CAP_TABS
TODO_NAME = "할 일"
SUMMARY_MARK = "요약"                        # the grey mark on words the AI wrote (app.js .ol-sum)
TABLE_UNKNOWN = "줄·칸 모양을 알 수 없어 한 줄씩 보여요"   # app.js OUTLINE_TABLE_UNKNOWN
LONG_SUMMARY_NAME = "긴 글을 줄인 내용"
_CELL_SHORT = 10          # app.js OUTLINE_CELL_SHORT
_LINE_BUDGET = 1500       # app.js outlineHtml: lines drawn at most
_HEX_RE = re.compile(r"^#[0-9a-f]{6}$")
_RUN_FONT_RE = re.compile(r"^[0-9A-Za-z가-힣 _-]{1,40}$")
_TABLE = "<table cellspacing=\"0\" cellpadding=\"0\" style=\"border-collapse:collapse;width:100%\">"


def _word(value) -> str:
    return _esc(value.strip()) if isinstance(value, str) else ""


def _items(value) -> list:
    return value if isinstance(value, list) else []


def _p(inner: str, size: float = 11, colour: str = "ink", *, bold: bool = False, left: float = 0, hang: float = 0,
       top: float = 0, bottom: float = 3) -> str:
    """One paragraph: its place on the <p>, its letters on a <span> (Docs reads both)."""
    block = f"margin:{top:g}pt 0 {bottom:g}pt {left:g}pt;" + (f"text-indent:-{hang:g}pt;" if hang else "") + "line-height:1.5"
    text = f"{_FONT};font-size:{size:g}pt;color:{_C[colour]};font-weight:{700 if bold else 400}"
    return f"<p style=\"{block}\"><span style=\"{text}\">{inner or '&nbsp;'}</span></p>"


def _mark(inner: str, colour: str, *, bold: bool = True, size: float | None = None, underline: bool = False) -> str:
    style = f"color:{_C[colour]};font-weight:{700 if bold else 400}" + (f";font-size:{size:g}pt" if size else "") \
        + (";text-decoration:underline" if underline else "")
    return f"<span style=\"{style}\">{inner}</span>"


def _tag(text: str, colour: str = "sub", ground: str = "fill", bold: bool = False) -> str:
    """A small quiet mark after or before a text (요약, AI, 주의, 첨부): the app's rounded chip as a shaded word."""
    return (f"<span style=\"font-size:8.5pt;font-weight:{700 if bold else 400};color:{_C[colour]};"
            f"background-color:{_C[ground]}\">&nbsp;{_esc(text)}&nbsp;</span>")


def _edges(top: str = "white", right: str = "white", bottom: str = "white", left: str = "white", left_pt: float = 0.75) -> str:
    """Every side of a cell said by itself: a side that is not to be seen has the colour of its ground."""
    return (f"border-top:0.75pt solid {_C[top]};border-right:0.75pt solid {_C[right]};"
            f"border-bottom:0.75pt solid {_C[bottom]};border-left:{left_pt:g}pt solid {_C[left]}")


def _h(level: int, text: str) -> str:
    size = {1: 16, 2: 12.5}.get(level, 11.5)
    return (f"<h{level} style=\"margin:{0 if level == 1 else 10}pt 0 6pt 0;line-height:1.4\"><span style=\"{_FONT};font-size:{size:g}pt;"
            f"color:{_C['ink']};font-weight:700\">{_esc(text)}</span></h{level}>")


def _page(parts) -> str:
    return "<html><head><meta charset=\"utf-8\"></head><body>" + "".join(part for part in parts if part) + "</body></html>"


# ---------- the header block (the card's .ol-meta, the 원문 tab's head rows) ----------

def _head_rows(meta: dict, *, seen: bool = False, sizes: dict | None = None) -> list[tuple[str, str]]:
    """(label, value as HTML) as the app labels them (ORIG-HEAD-01, LABEL-SENT-TIME-01): 제목 · 발신자 · 발송 날짜 및
    시간 · 수신인 · (the card only) 메시지 읽은 시각 · 첨부파일, each file on its own line with its size on this PC."""
    sizes = sizes or {}
    files = [name for name in _items(meta.get("files")) if isinstance(name, str) and name.strip()][:40]
    lines = [_esc(name) + (f" ({_esc(sizes[name])})" if _text(sizes.get(name)).strip() else "") for name in files]
    if _word(meta.get("files_note")):
        lines.append(_word(meta.get("files_note")))
    rows = [("제목", _word(meta.get("title"))), ("발신자", _word(meta.get("sender"))), ("발송 날짜 및 시간", _word(meta.get("sent"))),
            ("수신인", _word(meta.get("to")))]
    if seen:
        rows.append(("메시지 읽은 시각", _word(meta.get("seen"))))
    rows.append(("첨부파일", "<br>".join(lines)))
    return [(label, value) for label, value in rows if value]


def _head_table(meta: dict, *, seen: bool = False, sizes: dict | None = None) -> str:
    rows = _head_rows(meta, seen=seen, sizes=sizes)
    out = []
    for index, (label, value) in enumerate(rows):
        top = "line" if index == 0 else "surface"
        bottom = "line" if index == len(rows) - 1 else "surface"
        out.append(
            f"<tr><td style=\"width:92pt;vertical-align:top;background-color:{_C['surface']};padding:2pt 6pt 2pt 9pt;"
            f"{_edges(top, 'surface', bottom, 'line')}\">{_p(_esc(label), 9.5, 'sub', bottom=0)}</td>"
            f"<td style=\"vertical-align:top;background-color:{_C['surface']};padding:2pt 9pt 2pt 4pt;"
            f"{_edges(top, 'line', bottom, 'surface')}\">{_p(value, 9.5, 'ink2', bottom=0)}</td></tr>")
    return f"{_TABLE}{''.join(out)}</table>" + _p("", 4, bottom=0) if out else ""


def _sizes(document, names) -> dict:
    """ORIG-HEAD-01: each file's size on this PC, as the card and the 원문 head show it ("" when it is not here)."""
    try:
        from brity_bridge import capture_view

        message = document.get("message") if isinstance(document, dict) else None
        return {name: capture_view._local_size_text(message, name) for name in names or ()} if isinstance(message, dict) else {}
    except Exception:  # noqa: BLE001 - a size is display only
        return {}


# ---------- 원문 ----------

def _rich_run(run: dict, min_pt: float = 0) -> str:
    """app.js captureRichRunStyle: only values of the allowed shape are written."""
    style = [_FONT if not (isinstance(run.get("font"), str) and _RUN_FONT_RE.fullmatch(run["font"]))
             else f"font-family:'{run['font']}','Malgun Gothic',sans-serif"]
    colour = run.get("color") if isinstance(run.get("color"), str) and _HEX_RE.fullmatch(run["color"]) else _C["ink"]
    style.append(f"color:{colour}")
    if isinstance(run.get("background"), str) and _HEX_RE.fullmatch(run["background"]):
        style.append(f"background-color:{run['background']}")
    size = run.get("size_pt")
    if isinstance(size, (int, float)) and not isinstance(size, bool) and 6 <= size <= 40:
        size = round(max(float(size), min_pt), 1)   # inside a table the note's 7-8pt letters stay readable
    else:
        size = 9 if min_pt else 11
    style.append(f"font-size:{size:g}pt")
    style.append(f"font-weight:{700 if run.get('bold') is True else 400}")
    if run.get("underline") is True:
        style.append("text-decoration:underline")
    return f"<span style=\"{';'.join(style)}\">{_esc(run.get('text'))}</span>"


def _rich_paragraph(runs, min_pt: float = 0) -> str:
    spans = "".join(_rich_run(run, min_pt) for run in _items(runs) if isinstance(run, dict) and isinstance(run.get("text"), str) and run["text"])
    return f"<p style=\"margin:0 0 2pt 0;line-height:1.5\">{spans or '&nbsp;'}</p>"


def _whole(value, low: int, high: int) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and low <= value <= high


def _rich_table(table: dict, paragraphs: list) -> str:
    """app.js captureRichTableHtml: the rows, columns and merged cells the capture stored; header rows shaded."""
    head = table.get("header_rows") if _whole(table.get("header_rows"), 0, table["rows"] - 1) else 0
    rows: dict[int, list] = {}
    for cell in table["cells"]:
        if isinstance(cell, dict) and _whole(cell.get("r"), 0, table["rows"] - 1):
            rows.setdefault(cell["r"], []).append(cell)
    out = []
    for r in sorted(rows):
        cells = []
        for cell in sorted(rows[r], key=lambda one: one.get("c") if isinstance(one.get("c"), int) else 0):
            paras = cell.get("paras")
            lines = ""
            if isinstance(paras, list) and len(paras) == 2 and _whole(paras[0], 0, len(paragraphs) - 1) and _whole(paras[1], paras[0], len(paragraphs) - 1):
                lines = "".join(_rich_paragraph(runs, 8) for runs in paragraphs[paras[0]:paras[1] + 1])
            span = (f" rowspan=\"{cell['rs']}\"" if _whole(cell.get("rs"), 2, 400) else "") + (f" colspan=\"{cell['cs']}\"" if _whole(cell.get("cs"), 2, 40) else "")
            ground = cell["bg"] if isinstance(cell.get("bg"), str) and _HEX_RE.fullmatch(cell["bg"]) else _C["fill"] if r < head else _C["white"]
            align = ";text-align:center" if cell.get("align") == "center" or r < head else ""
            cells.append(f"<td{span} style=\"vertical-align:middle;background-color:{ground};padding:3pt 5pt;"
                         f"border:0.75pt solid {_C['frame']}{align}\">{lines or _rich_paragraph([], 8)}</td>")
        out.append(f"<tr>{''.join(cells)}</tr>")
    return f"<table cellspacing=\"0\" cellpadding=\"0\" style=\"border-collapse:collapse\">{''.join(out)}</table>" + _p("", 4, bottom=0) if out else ""


def _rich_body(formatted) -> str:
    """app.js captureRichBodyHtml: "" when the record holds no usable formatting (the plain text is drawn then)."""
    paragraphs = formatted.get("paragraphs") if isinstance(formatted, dict) else None
    if not isinstance(paragraphs, list) or not paragraphs or not all(isinstance(runs, list) for runs in paragraphs):
        return ""
    starts = {}
    for table in _items(formatted.get("tables")):
        if (isinstance(table, dict) and isinstance(table.get("cells"), list) and _whole(table.get("rows"), 1, 400)
                and _whole(table.get("first"), 0, len(paragraphs) - 1) and _whole(table.get("last"), table["first"], len(paragraphs) - 1)):
            starts[table["first"]] = table
    out, at = [], 0
    while at < len(paragraphs):
        table = starts.get(at)
        if table:
            out.append(_rich_table(table, paragraphs))
            at = table["last"] + 1
        else:
            out.append(_rich_paragraph(paragraphs[at]))
            at += 1
    return "".join(out)


def _plain_rows(text: str) -> str:
    out = []
    for row in _text(text).split("\n"):
        if re.fullmatch(r"[①-⑳] 쪽지", row.strip()):
            out.append(_h(2, row.strip()))
        else:
            out.append(_p(_esc(row), 11, "ink", bottom=2))
    return "".join(out)


def _original_one(document, one: dict, *, alone: bool) -> str:
    """One note as the 메시지 원문 tab draws it (app.js captureOriginalOneHtml / capturePrintOriginalOne): its head
    rows, its body as it looked (else its text), and the attachment list for a record without head rows."""
    head = one.get("head") if isinstance(one.get("head"), dict) else None
    formatted = one.get("formatted") if isinstance(one.get("formatted"), dict) else None
    rich = _rich_body(formatted) if one.get("body") else ""
    parts = []
    if head:
        rows = [row for row in _items(head.get("file_rows")) if isinstance(row, dict) and isinstance(row.get("name"), str)]
        parts.append(_head_table({**head, "files": [row["name"] for row in rows]},
                                 sizes={row["name"]: _text(row.get("size")) for row in rows}))
    elif rich and _text(formatted.get("head")).strip():
        parts.append("".join(_p(_esc(row), 9.5, "ink2", bottom=1) for row in _text(formatted.get("head")).split("\n")) + _p("", 4, bottom=0))
    parts.append(rich or _plain_rows(one.get("body")))
    if not head and alone:
        try:
            from brity_bridge import structure_summary

            names = [name for name in _items(structure_summary.header_meta(document).get("files")) if isinstance(name, str) and name.strip()]
        except Exception:  # noqa: BLE001 - the list is display only
            names = []
        if names:
            parts.append(_h(2, f"첨부파일 {len(names)}개") + "".join(_p(_esc(name), 11, "ink", bottom=2) for name in names))
    return "".join(parts)


def original_html(document, meta: dict | None = None, config_dir=None) -> str:
    """The 원문 Doc, as the app's 메시지 원문 tab: the head rows (제목 · 발신자 · 발송 날짜 및 시간 · 수신인 · 첨부파일 with
    sizes) and the note's body as it was saved (its formatted body and tables when the capture kept them, else its
    text). A merged note: ① ② … each original note under its number, as the tab shows them (`config_dir` is where
    the originals are read from; without it, or when one cannot be read, the merged text with its ① 쪽지 rows)."""
    from brity_bridge import capture_view, note_merge

    parts = [_h(1, ORIGINAL_NAME)]
    try:
        leaves = note_merge.leaves(document) if note_merge.merge_of(document) else []
        blocks: list[str] = []
        if leaves and config_dir is not None:
            state_dir = paths.bridge_state_dir(Path(config_dir))
            for index, leaf in enumerate(leaves):
                leaf_document = message_archive.load(state_dir, _text(leaf.get("source_hash")))
                one = capture_view._original(leaf_document, "") if isinstance(leaf_document, dict) else {}
                if not one.get("saved"):
                    blocks = []
                    break
                blocks.append(_h(2, f"{note_merge.number(index)} {ORIGINAL_NAME}") + _original_one(leaf_document, one, alone=False))
        if not blocks:
            one = capture_view._original(document, "")
            if not one.get("saved"):
                raise ValueError("no saved body")
            blocks = [_original_one(document, one, alone=True)]
        return _page(parts + blocks)
    except Exception:  # noqa: BLE001 - a record the tab's reader cannot take: its head and its text as they are
        from brity_bridge import structure_summary

        message = document.get("message") if isinstance(document, dict) and isinstance(document.get("message"), dict) else {}
        meta = meta if meta is not None else structure_summary.header_meta(document)
        body = _text(message.get("plain_text")).partition(_ATTACHMENT_SPLIT)[0]
        return _page(parts + [_head_table(meta, sizes=_sizes(document, meta.get("files"))), _plain_rows(body)])


# ---------- 요약정리 ----------

def _runs_html(runs) -> str:
    """app.js runs(): red bold with a line under it is a date, a time or a deadline (.ol-d); navy bold a key word (.ol-k)."""
    out = []
    for run in _items(runs):
        if not isinstance(run, dict) or not isinstance(run.get("t"), str):
            continue
        piece = _esc(run["t"])
        if run.get("m") == "d":
            piece = _mark(piece, "due", underline=True)
        elif run.get("m") == "k":
            piece = _mark(piece, "key")
        out.append(piece)
    return "".join(out)


def _table_html(item) -> str:
    """A table of the outline (app.js table(), on paper: all of it). With the stored structure or the rows and
    columns an older record tells: a real table, header cells shaded. Else one paragraph of a cell a line with
    the label paragraphs small and bold; no column is made up."""
    from brity_bridge import structure_summary

    try:
        made = structure_summary._notice_table(item)
    except Exception:  # noqa: BLE001 - a table this cannot read draws nothing
        made = None
    if not made or not made.get("cells"):
        return ""
    caption = f"{_esc(made['caption'])} · " if made.get("caption") else ""
    if made.get("list"):
        rows = "".join(_p(_esc("".join(cell["lines"][:1])), 8 if cell.get("shade") else 8.5, "sub" if cell.get("shade") else "ink2",
                          bold=bool(cell.get("shade")), top=2 if cell.get("shade") else 0, bottom=1) for cell in made["cells"])
        return _p(f"{caption}표 (칸 {len(made['cells'])}개) · {TABLE_UNKNOWN}", 8.5, "sub", bold=True, bottom=1) + rows
    stored = isinstance(item.get("grid"), dict)
    head = made.get("head") if _whole(made.get("head"), 0, max(0, int(made.get("rows") or 1) - 1)) else 0
    grid: dict[int, list] = {}
    for cell in made["cells"]:
        if isinstance(cell, dict) and isinstance(cell.get("r"), int) and isinstance(cell.get("c"), int):
            grid.setdefault(cell["r"], []).append(cell)
    out = []
    for r in sorted(grid):
        cells = []
        for cell in sorted(grid[r], key=lambda one: one["c"]):
            texts = [line for line in _items(cell.get("lines")) if isinstance(line, str) and line.strip()]
            brief = all(len(text) <= _CELL_SHORT for text in texts)
            inner = ("<br>" if stored or not brief else ", ").join(_esc(text) for text in texts)
            span = (f" rowspan=\"{cell['rs']}\"" if _whole(cell.get("rs"), 2, 400) else "") + (f" colspan=\"{cell['cs']}\"" if _whole(cell.get("cs"), 2, 40) else "")
            header = r < head
            ground = _C["fill"] if header or (stored and cell.get("shade")) else _C["white"]
            bold = header or (not stored and cell["c"] == 0)
            align = ";text-align:center" if header and stored else ""
            cells.append(f"<td{span} style=\"vertical-align:{'middle' if stored else 'top'};background-color:{ground};padding:3pt 5pt;"
                         f"border:0.75pt solid {_C['line']}{align}\">{_p(inner, 8.5, 'sub' if header else 'ink' if bold else 'ink2', bold=bold, bottom=0)}</td>")
        out.append(f"<tr>{''.join(cells)}</tr>")
    body = (int(made.get("rows") or 0) or len(grid)) - head
    return (_p(f"{caption}표 ({body}줄)", 8.5, "sub", bold=True, bottom=1)
            + f"<table cellspacing=\"0\" cellpadding=\"0\" style=\"border-collapse:collapse\">{''.join(out)}</table>" + _p("", 3, bottom=0))


def _line(item, budget: list) -> tuple[str, str] | None:
    """("table", block) | ("text", inline) | None for one sentence of the outline (app.js line()): the small heading
    the note wrote above it, the sentence, and the file it was read from."""
    if not isinstance(item, dict) or budget[0] <= 0:
        return None
    if any(isinstance(cell, str) and cell.strip() for cell in _items(item.get("table"))):
        made = _table_html(item)
        if made:
            budget[0] -= 1
            return "table", made
        return None
    text = _runs_html(item.get("runs"))
    if not text:
        return None
    budget[0] -= 1
    head = f"{_mark(_word(item.get('head')), 'sub', bold=False, size=9)}{_mark(' │ ', 'frame', bold=False)}" if _word(item.get("head")) else ""
    source = f" {_tag('첨부 · ' + item['file'].strip())}" if _word(item.get("file")) else ""
    return "text", head + text + source


def _says_date(steps, due) -> bool:
    """app.js outlineSaysDate (DUE-MARK-01): the task's own lines already say this date."""
    want = re.sub(r"\s+", "", _text(due))
    if not want:
        return False
    texts: list[str] = []

    def walk(item) -> None:
        if not isinstance(item, dict):
            return
        if isinstance(item.get("head"), str):
            texts.append(item["head"])
        texts.append("".join(run["t"] for run in _items(item.get("runs")) if isinstance(run, dict) and isinstance(run.get("t"), str)))
        texts.extend(cell for cell in _items(item.get("table")) if isinstance(cell, str))
        for note in _items(item.get("notes")):
            walk(note)

    for step in _items(steps):
        walk(step)
    return any(want in re.sub(r"\s+", "", text) for text in texts)


def _tasks_html(layout: dict, budget: list) -> str:
    """The 할 일 box (app.js tasks): a numbered title (AI mark, the deadline in red unless the lines say it), the
    note's own heading, then the steps (①②③ for a real sequence, a dot else, no mark for one) and their notes."""
    out = []
    for number, task in enumerate(_items(layout.get("tasks"))):
        if not isinstance(task, dict):
            continue
        plain = task.get("plain") is True
        base = 0 if plain else 18
        steps = []
        for step in _items(task.get("steps")):
            made = _line(step, budget)
            if not made:
                continue
            notes = []
            for note in _items(step.get("notes")):
                got = _line(note, budget)
                if got:
                    notes.append((got, "q" if isinstance(note, dict) and note.get("q") is True else isinstance(note, dict) and note.get("tag") == "주의"))
            steps.append((made, notes))
        if not steps:
            continue
        kind = "one" if len(steps) == 1 else "seq" if task.get("ordered") is True else "dot"
        title = (f"{_word(task.get('who'))} · " if _word(task.get("who")) else "") + _word(task.get("title"))   # OUTLINE-WRITE-01
        ai = f" {_tag('AI')}" if title and task.get("ai") is True else ""
        due = ""
        if _word(task.get("due")) and not _says_date(task.get("steps"), task.get("due")):
            due = "&nbsp;&nbsp;" + (_mark(_word(task["due"]), "sub", bold=False, size=10.5) if task.get("due_plain") is True
                                    else _mark(_word(task["due"]), "due", underline=True))
        lead = "" if plain else _mark(f"{number + 1}.", "todo") + " "
        block = [_p(lead + title + ai + due, 10.5 if plain else 11.5, "ink2" if plain else "ink", bold=True, top=8 if out else 0, bottom=3)]
        lead_made = _line(task.get("lead"), budget) if isinstance(task.get("lead"), dict) else None
        if lead_made and lead_made[0] == "text":
            # OUTLINE-WRITE-01: the sentence the AI wrote of who does what by when, and the note's own sentence under
            # it when the review did not clear it.
            block.append(_p(lead_made[1], 11, "ink", left=base, bottom=3))
            for under in _items(task.get("lead_notes")):
                got = _line(under, budget)
                if got and got[0] == "text":
                    block.append(_quote_p(got[1], base + 10))
        elif _word(task.get("heading")):
            block.append(_p(_word(task["heading"]), 9, "sub", left=base, bottom=3))
        for index, ((shape, html_), notes) in enumerate(steps):
            sign = "" if kind == "one" else (_mark((chr(0x2460 + index) if index < 20 else f"({index + 1})"), "ink2") if kind == "seq"
                                             else _mark("•", "ink2")) + " "   # OUTLINE-BULLET-01: dot, then dash
            hang = 0 if kind == "one" else 15
            if shape == "table":
                block.append((_p(sign, 11, "ink", left=base, bottom=1) if sign else "") + html_)
            else:
                block.append(_p(sign + html_, 11, "ink", left=base + hang, hang=hang, bottom=3))
            for (note_shape, note_html), warn in notes:
                if note_shape == "table":
                    block.append(note_html)
                elif warn == "q":
                    block.append(_quote_p(note_html, base + hang + 10))
                elif warn:
                    block.append(_p(f"{_tag('주의', 'warn', 'warn-soft', bold=True)} {note_html}", 10, "ink2", left=base + hang + 10, bottom=2))
                else:
                    block.append(_p(f"{_mark('–', 'faint')} {note_html}", 10, "ink2", left=base + hang + 19, hang=9, bottom=2))
        out.append("".join(block))
    return "".join(out)


def _quote_p(inner: str, left: float) -> str:
    """OUTLINE-WRITE-01: the note's own sentence under a line the review did not clear (app.js .ol-q): small, quiet,
    on the surface ground. Never left out and never folded."""
    return (f"<p style=\"margin:1pt 0 4pt {left}pt;font-size:9.5pt;line-height:1.5;color:{_C['ink2']};background-color:{_C['surface']}\">"
            f"{inner}</p>")


def _scope_html(layout: dict) -> str:
    """OUTLINE-WRITE-01: the card's 확인 범위 lines (layout["scope"]), as the run found them; an amber one is something
    the teacher should look at."""
    rows = [row for row in _items(layout.get("scope")) if isinstance(row, dict) and _word(row.get("t"))][:30]
    if not rows:
        return ""
    return _quiet_box(_p("확인 범위", 9, "sub", bold=True, bottom=1)
                      + "".join(_p(_word(row["t"]), 9, "warn" if row.get("w") is True else "sub", bottom=0) for row in rows))


def _quiet_box(inner: str) -> str:
    """The card's light box (.ol-hl): one table cell with the surface ground and a thin edge."""
    return (f"{_TABLE}<tr><td style=\"background-color:{_C['surface']};padding:6pt 9pt;border:0.75pt solid {_C['line']}\">{inner}</td></tr></table>"
            + _p("", 4, bottom=0))


def _headline_html(layout: dict) -> str:
    """NOTICE-HEAD-01: the two lines the AI wrote of what the notice is, with the grey 요약 mark (app.js .ol-hl)."""
    found = layout.get("headline") if isinstance(layout.get("headline"), dict) else {}
    kind, gist = _word(found.get("kind")), _word(found.get("gist"))
    if not kind or not gist:
        return ""
    return _quiet_box(_p(kind + " " + _tag(SUMMARY_MARK), 12, "ink", bold=True, bottom=1) + _p(gist, 10.5, "ink2", bottom=0))


def _sections_html(layout: dict, budget: list, headline: str) -> tuple[list[tuple[str, str | None, str]], bool]:
    """([(box name, its colour, its content)], whether the headline was put at the head of 학생·학부모 안내)."""
    from brity_bridge import structure_summary

    rows, placed = [], False
    for section in _items(layout.get("sections")):
        if not isinstance(section, dict) or not _word(section.get("name")):
            continue
        name = section["name"].strip()
        colour = _BOX_COLOUR.get(name)
        grey = section.get("grey") is True
        parts = []
        for part in _items(section.get("parts")):
            if not isinstance(part, dict):
                continue
            body = []
            if _word(part.get("ext")):
                body.append(_p(_word(part["ext"]), 11, "ink2", bottom=3))
            else:
                for item in _items(part.get("lines")):
                    made = _line(item, budget)
                    if not made:
                        continue
                    shape, html_ = made
                    if shape == "table":
                        body.append(html_)
                        continue
                    if item.get("q") is True:   # OUTLINE-WRITE-01: the note's own sentence
                        body.append(_quote_p(html_, 9))
                        continue
                    quiet = grey or item.get("paired") is True
                    if _word(item.get("before")) and _word(item.get("after")):
                        # A change with both values: old → new on its own row, the sentence grey under it.
                        body.append(_p(f"<span style=\"color:{_C['sub']};text-decoration:line-through\">{_word(item['before'])}</span> "
                                       f"{_mark('→', 'faint', bold=False)} {_mark(_word(item['after']), 'ink')}", 11, "ink", bottom=1))
                        quiet = True
                    body.append(_p(f"{_mark('•', 'ink2')} {html_}", 9.5 if quiet else 11, "sub" if quiet else "ink",
                                   left=9, hang=9, bottom=3))
            if not body:
                continue
            if _word(part.get("sub")):
                body.insert(0, _p(_word(part["sub"]), 9, colour or "sub", bold=True, top=2, bottom=1))
            parts.append("".join(body))
        if not parts:
            continue
        if isinstance(section.get("more"), int) and not isinstance(section.get("more"), bool) and section["more"] > 0:
            parts.append(_p(f"… 이 밖에 {section['more']}줄이 더 있어요. 첨부파일에서 확인해 주세요.", 9, "sub", bottom=2))
        lead = ""
        if headline and not placed and name == structure_summary.NOTICE_SECTION:
            lead, placed = headline, True
        rows.append((_esc(name), colour, lead + "".join(parts)))
    return rows, placed


def _boxes_table(rows) -> str:
    """The boxes of the card as one table: a box a row, its name in the left cell with the box's colour as a bar on
    its left edge (.ol-lab), its lines in the right cell, a thin line between boxes (.ol-row)."""
    out = []
    for index, (name, colour, content, size) in enumerate(rows):
        # The line between two boxes is said by both rows (collapsed edges: the upper cell's side would win).
        top = "white" if index == 0 else "line"
        bottom = "white" if index == len(rows) - 1 else "line"
        out.append(
            f"<tr><td style=\"width:88pt;vertical-align:top;padding:8pt 6pt 8pt 6pt;{_edges(top=top, bottom=bottom, left=colour or 'frame', left_pt=3)}\">"
            f"{_p(name, size, colour or 'sub', bold=True, bottom=0)}</td>"
            f"<td style=\"vertical-align:top;padding:8pt 0 6pt 8pt;{_edges(top=top, bottom=bottom)}\">{content}</td></tr>")
    return f"{_TABLE}{''.join(out)}</table>" if out else ""


def _card_meta(document, note, fallback: dict | None) -> dict:
    from brity_bridge import structure_summary

    try:
        meta = structure_summary._card_meta(document, note)   # the card's own 제목 row (NOTE-TITLE-HEAD-01)
    except Exception:  # noqa: BLE001
        meta = None
    return meta or (fallback if fallback is not None else structure_summary.header_meta(document))


def _long_summary(document) -> str:
    try:
        from brity_bridge import capture_view

        return _text(capture_view._long_summary(document)).strip()
    except Exception:  # noqa: BLE001 - display only
        return ""


SHORT_NOTE_LINE = "짧은 쪽지라 내용을 그대로 실었어요."
SHORT_NOTE_HEAD = "쪽지 내용"


def _registered_name(document) -> str:
    """The one name the registration analysis already gave this note, or "": the title of its only calendar
    event or task in the saved proposal (made when the note was handled; no request is sent here). A note whose
    analysis made no item, or several, has no single name, and none is chosen for it."""
    recovery = document.get("recovery") if isinstance(document.get("recovery"), dict) else {}
    proposal = recovery.get("proposal") if isinstance(recovery.get("proposal"), dict) else None
    if proposal is None:
        runs = document.get("runs") if isinstance(document.get("runs"), list) else []
        proposal = next((run["proposal"] for run in reversed(runs)
                         if isinstance(run, dict) and isinstance(run.get("proposal"), dict)), {})
    names = [_text(item.get(key)).strip() for kind, key in (("calendar_events", "summary"), ("tasks", "title"))
             for item in proposal.get(kind) or () if isinstance(item, dict)]
    return " ".join(names[0].split())[:120] if len(names) == 1 and names[0] else ""


def short_summary_html(document, meta: dict | None = None) -> str:
    """SHORT-NOTE-DRIVE-01 (owner 2026-12-04): the 요약정리 Doc of a note too short for an outline
    (structure_summary.too_short: no attachment and under 150 letters or two sentences at most). The same header
    block and look as every 요약정리 (DRIVE-DOC-SAME-01), then the note's own rows as they are in a 쪽지 내용 box,
    and one line that says so. No request is made and no headline is invented: the one name the registration
    analysis gave (its only calendar event or task) stands above the rows with the 요약 mark, when the note has
    exactly one. "" for a note that is not short (it waits for its outline) or holds no text."""
    from brity_bridge import structure_summary

    if not isinstance(document, dict):
        return ""
    note = structure_summary.note_input(document)
    if not note or not structure_summary.too_short(note):
        return ""
    rows = [row.strip() for row in note.get("body_lines") or () if isinstance(row, str) and row.strip()]
    if not rows:
        return ""
    card = _card_meta(document, note, meta)
    parts = [_h(1, SUMMARY_NAME), _head_table(card, seen=True, sizes=_sizes(document, card.get("files")))]
    name = _registered_name(document)
    if name:
        parts.append(_quiet_box(_p(_esc(name) + " " + _tag(SUMMARY_MARK), 12, "ink", bold=True, bottom=0)))
    parts.append(_boxes_table([(SHORT_NOTE_HEAD, None, "".join(_p(_esc(row), 11, "ink", bottom=3) for row in rows), 10.5)]))
    parts.append(_p(_esc(SHORT_NOTE_LINE), 9, "sub", top=6))
    return _page(parts)


def summary_html(document, meta: dict | None = None) -> str:
    """The 요약정리 Doc: the app's 요약정리 card as it is printed (DRIVE-DOC-SAME-01), from the saved outline
    (structure_summary layout v3) read the way the message window reads it. In order: what was left out or
    shortened (the card's own line), the header block, a forwarded note's line, the 요약 headline (at the head of
    학생·학부모 안내, else here), 할 일, each box with its name and colour, and 긴 글을 줄인 내용 when the note has one.
    SUMMARY-FOLD-02 (owner 2026-12-03): like the printed card it leaves out 그 밖의 내용 and 인사말·맺음말
    (layout["rest"], layout["folded"]); the 원문 Doc keeps every sentence. A note without a saved outline gets
    short_summary_html(): its own rows when it is too short for one, else ""."""
    from brity_bridge import structure_summary

    saved = document.get("structure_summary") if isinstance(document, dict) else None
    layout = saved.get("layout") if isinstance(saved, dict) else None
    if not isinstance(layout, dict) or not structure_summary._drawable(layout):
        return short_summary_html(document, meta)
    note, read_line = None, ""
    try:
        # What the window does before it draws (structure_summary.view): the note as the outline's maker read it,
        # today's date rule on the red marks and the stored structure of each table. No request, nothing saved.
        note = structure_summary.note_input(document, structure_summary.input_limit(str(saved.get("provider") or "")))
        message = document.get("message") if isinstance(document.get("message"), dict) else {}
        hint = not str(message.get("html") or "").strip() and not (note or {}).get("tables")
        layout = structure_summary._fresh_marks(layout, note, hint)
        # A written outline says what was read and checked in its own 확인 범위 lines.
        read_line = "" if structure_summary.written(layout) else _text(structure_summary.read_text(document, note)).strip()
    except Exception:  # noqa: BLE001 - the saved outline is drawn as it is
        layout = saved["layout"]
    card = _card_meta(document, note, meta)
    budget = [_LINE_BUDGET]
    headline = _headline_html(layout)
    todo = _tasks_html(layout, budget)
    sections, placed = _sections_html(layout, budget, headline)
    rows = ([(TODO_NAME, "todo", todo, 12)] if todo else []) + [(name, colour, content, 10.5) for name, colour, content in sections]
    parts = [_h(1, SUMMARY_NAME), _p(_esc(read_line), 9, "sub", bottom=4) if read_line else "",
             _head_table(card, seen=True, sizes=_sizes(document, card.get("files")))]
    for block in _items(layout.get("forwarded"))[:5]:
        if isinstance(block, dict):   # FW-HEAD-01: on paper the one line only
            parts.append(_p("전달된 쪽지" + (f" · 원래 보낸 사람 {_word(block.get('sender'))}" if _word(block.get("sender")) else "")
                            + (f" · 보낸 때 {_word(block.get('sent'))}" if _word(block.get("sent")) else ""), 9, "sub", left=9, bottom=6))
    if headline and not placed:
        parts.append(headline)
    parts.append(_boxes_table(rows))
    parts.append(_scope_html(layout))
    long_text = _long_summary(document)
    if long_text:
        parts.append(_h(2, LONG_SUMMARY_NAME) + "".join(_p(_esc(row), 11, "ink", bottom=2) for row in long_text.split("\n")))
    return _page(parts)


# ---------- the sync ----------

def _lock_of(key: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(key, threading.Lock())


def _state_of(code: str) -> str:
    return {"GOOGLE_PERMISSION_REQUIRED": "permission", "DRIVE_STORAGE_FULL": "storage-full",
            "DRIVE_NOTE_UNKNOWN": "unknown", "DRIVE_FOLDER_UNKNOWN": "unknown"}.get(_text(code), "failed")


def _flat_rows(config_dir, document, source_hash, settings, client, note) -> list[dict]:
    """The note's files in Drive (DRIVE-ALWAYS-01), each with its key. A file that is there is answered from the
    server's own record, so nothing is uploaded twice; a missing one is uploaded first, straight into this note's
    folder (ATTACH-ONCE-01, owner 2026-12-04: `note` carries the folder name; files uploaded before that stay in
    「Teacher Manager 첨부파일」 and are copied from there as before)."""
    message = document.get("message") or {}
    names = tuple(_text(name) for name in message.get("local_attachment_names") or () if _text(name))
    if not names:
        return []
    recovery = document.get("recovery") if isinstance(document.get("recovery"), dict) else {}
    previous = drive_attachments.clean_rows(recovery.get("attachment_uploads"))
    saved = read_record(config_dir, source_hash) or {}
    older = drive_attachments.clean_rows(saved.get("rows"))
    by_name = {row["name"]: row for row in (previous or []) + (older or []) if row.get("key") and row.get("state") in drive_attachments.LINKED_STATES}
    if all(name in by_name for name in names):
        return [by_name[name] for name in names]
    folder = _text(message.get("attachment_dir")) or _text(getattr(settings, "brity_download_dir", ""))
    return drive_attachments.upload_message_files(Path(folder), names, client, previous=list(by_name.values()) or previous, note=note)


def _client(config_dir):
    from brity_bridge import account_sessions, pipeline

    if account_sessions.read_state(Path(config_dir)).get("phase") != "active":
        return None, "signed-out"
    client = pipeline.outbox_helper_for_folder(Path(config_dir))
    return (client, "") if client is not None else (None, "failed")


def _call(client, body: dict):
    try:
        return client.data_call(ROUTE, body, deadline=time.monotonic() + CALL_SECONDS)
    except Exception:  # noqa: BLE001 - not answered
        return None


def sync(config_dir, source_hash: str, *, parts=("original", "files", "summary"), settings=None, origin: str = "",
         refresh: bool = False) -> dict:
    """Make or fill this note's Drive folder. Returns the saved record. Never raises. `origin`: a word put before
    the log line's codes ("backfill" for DRIVE-BACKFILL-01), so one note is one line whoever asked.
    `refresh` (DRIVE-DOC-SAME-01): the Docs of a folder that is there are written again in place. No folder is made,
    and a refresh that did not go through leaves the saved record exactly as it was (the answer then is only
    {"state": why}, never saved)."""
    mark = f"{origin} " if origin else ""
    try:
        with _lock_of(f"{config_dir}|{source_hash}"):
            return _sync(Path(config_dir), str(source_hash or ""), tuple(parts), settings, mark, refresh)
    except Exception as error:  # noqa: BLE001 - a Drive folder never stops anything else
        _log(config_dir, False, source_hash, f"{mark}error={type(error).__name__}")
        if refresh:
            return {"state": "failed"}
        value = {**(read_record(config_dir, source_hash) or {}), "state": "failed", "at": datetime.now().strftime(message_archive.TIME_FORMAT)}
        _save_record(config_dir, source_hash, value)
        return value


def _sync(config_dir: Path, source_hash: str, parts: tuple, settings, mark: str = "", refresh: bool = False) -> dict:
    from brity_bridge import note_merge, pipeline, settings as settings_module, structure_summary

    if not _HASH_RE.fullmatch(source_hash):
        return {}
    document = message_archive.load(paths.bridge_state_dir(config_dir), source_hash)
    if not isinstance(document, dict) or not isinstance(document.get("message"), dict):
        return {}
    from brity_bridge import account_sessions

    session = account_sessions.read_state(config_dir)
    if session.get("managed") and document.get("account_owner") != session.get("account"):
        return {}   # another account's note: its folder is that account's
    settings = settings or settings_module.load_settings(paths.settings_path(config_dir))
    saved = read_record(config_dir, source_hash) or {}
    now = datetime.now().strftime(message_archive.TIME_FORMAT)
    if getattr(settings, "out_drive_files", True) is False:
        if refresh:
            return {"state": "off"}
        value = {**saved, "state": "off", "at": now}
        _save_record(config_dir, source_hash, value)
        return value
    client, why = _client(config_dir)
    if client is None:
        if refresh:
            return {"state": why}
        value = {**saved, "state": why, "at": now}
        _save_record(config_dir, source_hash, value)
        return value
    meta = structure_summary.header_meta(document)
    name = folder_name(document, meta)
    note = pipeline._drive_note(config_dir, SimpleNamespace(source_hash=source_hash))
    body: dict = {"note": {key: value for key, value in note.items() if key not in ("files", "folder")}, "folderName": name}
    if refresh:
        body["refresh"] = True   # the server writes into a folder that is there and never makes one for this
    rows: list[dict] = []
    if "original" in parts:
        body["original"] = {"html": original_html(document, meta, config_dir)}
    if "summary" in parts:
        made = summary_html(document, meta)
        if made:
            body["summary"] = {"html": made}
    if "files" in parts:
        rows = _flat_rows(config_dir, document, source_hash, settings, client, note)
        own = note.get("files") if isinstance(note.get("files"), dict) else {}
        keys, files = set(), []
        for row in rows:
            if row.get("key") and row.get("state") in drive_attachments.LINKED_STATES and row["key"] not in keys:
                keys.add(row["key"])
                from brity_bridge.local_attachment_links import attachment_display_name

                entry = {"key": row["key"], "name": (attachment_display_name(row["name"]) or row["name"])[:255]}
                if isinstance(own.get(row["name"]), dict):
                    entry["note"] = dict(own[row["name"]])
                files.append(entry)
        body["files"] = files
    answer = None
    result: dict = {}
    sent_kinds = [kind for kind in ("original", "summary") if kind in body]
    for _round in range(ROUNDS):
        answer = _call(client, body)
        status = getattr(answer, "status", 0) if answer is not None else 0
        got = getattr(answer, "body", None) if answer is not None else None
        if status != 200 or not isinstance(got, dict):
            break
        result = {**result, **{key: got[key] for key in ("folder", "original", "summary", "marked") if key in got}}
        result["files"] = {**result.get("files", {}), **{item.get("key"): item for item in got.get("files") or () if isinstance(item, dict)}}
        # What the time of one request did not reach is sent again, the rest is not (each item is made once).
        again = {key: body[key] for key in ("original", "summary") if isinstance(got.get(key), dict) and got[key].get("code") == "BRITY_TIME_LIMIT"}
        left = [entry for entry in body.get("files") or () if (result["files"].get(entry["key"]) or {}).get("code") == "BRITY_TIME_LIMIT"]
        if not again and not left:
            break
        body = {"note": body["note"], "folderName": name, **({"refresh": True} if refresh else {}), **again, "files": left}
    status = getattr(answer, "status", 0) if answer is not None else 0
    folder = result.get("folder") if isinstance(result.get("folder"), dict) else None
    if refresh:
        # DRIVE-DOC-SAME-01: only a refresh that wrote every Doc it sent changes the record (its format number and
        # the Docs' answers). Anything else leaves the record as it was; the next start of the helper tries again.
        written = bool(folder) and folder.get("status") == "ready" and all(
            (result.get(kind) or {}).get("status") == "ready" for kind in sent_kinds)
        if not written:
            code = "folder-absent" if folder and folder.get("status") == "absent" else _text(
                (folder or {}).get("code") or next(((result.get(kind) or {}).get("code") for kind in ("original", "summary")
                                                    if (result.get(kind) or {}).get("status") not in (None, "ready")), ""))
            if code == "folder-absent":
                # The teacher removed the folder (or it was never settled): nothing is made for a refresh, and it is
                # not asked again for this format.
                _save_record(config_dir, source_hash, {**saved, "format": DOC_FORMAT_REV})
            _log(config_dir, code == "folder-absent", source_hash, f"{mark}refresh not-written code={code[:40] or '-'} http={status}")
            return {"state": "absent" if code == "folder-absent" else "not-written", "code": code[:40]}
        value = {**saved, "format": DOC_FORMAT_REV, "refreshed_at": now}
        for kind in ("original", "summary"):
            item = result.get(kind)
            if isinstance(item, dict):
                value[kind] = {key: item.get(key) for key in ("status", "url", "code") if item.get(key)}
        _save_record(config_dir, source_hash, value)
        _log(config_dir, True, source_hash, f"{mark}refresh written original={(result.get('original') or {}).get('status', '-')}"
                                            f" summary={(result.get('summary') or {}).get('status', '-')}")
        return value
    if not folder:
        code = ""
        got = getattr(answer, "body", None) if answer is not None else None
        if isinstance(got, dict):
            code = _text(got.get("error"))
        state = ("not-supported" if status == 404 else "signed-out" if status == 401 or getattr(answer, "session_ended", False)
                 else "permission" if code == "GOOGLE_PERMISSION_REQUIRED" else "failed")
        value = {**saved, "state": state, "at": now, "code": code[:40]}
        _save_record(config_dir, source_hash, value)
        _log(config_dir, False, source_hash, f"{mark}state={state} http={status}")
        return value
    files_out = []
    for row in rows:
        item = (result.get("files") or {}).get(row.get("key")) or {}
        files_out.append({"name": row.get("name"), "key": row.get("key", ""),
                          "status": item.get("status") or ("missing" if not row.get("key") else "deferred"),
                          "code": _text(item.get("code") or (row.get("state") if row.get("state") not in drive_attachments.LINKED_STATES else ""))[:40]})
    value = {"at": now, "folder": {key: folder.get(key) for key in ("status", "url", "name", "code") if folder.get(key)},
             "rows": rows or saved.get("rows") or [], "files": files_out or saved.get("files") or []}
    if saved.get("format"):
        value["format"] = saved["format"]
    if isinstance(saved.get("record"), dict):
        value["record"] = saved["record"]   # the note's record in Drive: what this PC last wrote or took (below)
    for kind in ("original", "summary"):
        item = result.get(kind) if isinstance(result.get(kind), dict) else saved.get(kind)
        if isinstance(item, dict):
            value[kind] = {key: item.get(key) for key in ("status", "url", "code") if item.get(key)}
    if folder.get("status") != "ready":
        value["state"] = _state_of(folder.get("code"))
    else:
        missing = [kind for kind in ("original",) if (value.get(kind) or {}).get("status") != "ready"]
        missing += [row for row in value["files"] if row.get("status") != "ready"]
        if (value.get("summary") or {}).get("status") not in (None, "ready"):
            missing.append("summary")
        value["state"] = "partial" if missing else "ready"
    # DRIVE-DOC-SAME-01: both Docs were sent in today's format and Drive took them (a note with no 요약정리 yet has none
    # to send): the refresh pass has nothing to do for this note.
    if ("original" in parts and "summary" in parts and (value.get("original") or {}).get("status") == "ready"
            and (not isinstance(result.get("summary"), dict) or result["summary"].get("status") == "ready")):
        value["format"] = DOC_FORMAT_REV
    _save_record(config_dir, source_hash, value)
    _log(config_dir, value["state"] == "ready", source_hash,
         f"{mark}state={value['state']} files={sum(1 for row in value['files'] if row.get('status') == 'ready')}/{len(value['files'])}"
         f" original={(value.get('original') or {}).get('status', '-')} summary={(value.get('summary') or {}).get('status', '-')}")
    # NOTE-MERGE-01 + DRIVE-NOTE-FOLDER-01: the original notes keep their folders (C7) and say where the merge went.
    if folder.get("status") == "ready" and note_merge.merge_of(document):   # (a refresh returned above)
        for leaf in note_merge.leaves(document):
            leaf_hash = _text(leaf.get("source_hash"))
            if not _HASH_RE.fullmatch(leaf_hash) or (read_record(config_dir, leaf_hash) or {}).get("merged_into") == name:
                continue
            leaf_note = {key: " ".join(_text(leaf.get(key)).split())[:limit]
                         for key, limit in (("title", 100), ("sender", 80), ("sent", 32), ("to", 80), ("seen", 16))}
            leaf_note = {key: text for key, text in leaf_note.items() if text}
            leaf_note["id"] = leaf_hash
            got = _call(client, {"note": leaf_note, "mergedInto": name, "create": False})
            marked = isinstance(getattr(got, "body", None), dict) and got.body.get("marked") is True
            if marked:
                _save_record(config_dir, leaf_hash, {**(read_record(config_dir, leaf_hash) or {}), "merged_into": name})
    # The note's record (tm-note.json) follows what was just put in the folder. Its own request, after the others:
    # it names the links the answer above gave, and a large record must not share a body with the Docs.
    if folder.get("status") == "ready" and record_feature(config_dir, client):
        write_record(config_dir, source_hash, client, mark=mark, locked=True)
        value = read_record(config_dir, source_hash) or value
    return value


# ---------- the note's record in its Drive folder (tm-note.json): the note on another PC ----------
# Design: docs/superpowers/specs/2026-12-06-account-settings-and-notes-sync-design.en.md §3.3, §3.9. The rule for
# revisions and for captures.jsonl is written at the top of note_restore.py; this part builds and sends the record.
#
# The record is this PC's copy of the note as one JSON text: the message file (without this PC's paths and the
# account address), the note's rows of captures.jsonl, its registration entry when that is settled, the links of
# its Drive folder and its merge relations. What this PC last wrote or took is kept in the note's own
# state/note-drive/<note>.json under "record" (never in the message file: the helper rewrites that file while it
# works). Nothing of the record is logged: the note's first 12 letters, a revision number and a code only.
RECORD_FEATURE = "brity-note-record"
# PHONE-STAGES-01: the server serves the teacher phone app; the record then also carries its list properties.
PHONE_FEATURE = "phone-app"
NOTICE_FEATURE = "brity-note-notice"   # PHONE-NOTICE-01: the server takes the tmNotice list property
RECORD_READ_ROUTE = "/v1/data/brity-files/notes/record"
RECORD_LIST_ROUTE = "/v1/data/brity-files/notes/list"
RECORD_SCHEMA = 1
RECORD_MAX_BYTES = 900_000          # the server takes 900 KB
RECORD_READ_SECONDS = 40.0
FEATURES_FRESH = 600.0              # how long one answer of /v1/me about the server's features is used
_LOCAL_MESSAGE_FIELDS = ("attachment_dir", "local_attachment_names")   # this PC's folder and file names
_LOCAL_DOCUMENT_FIELDS = ("account_owner",)                             # filled in by the PC that takes the record
_TRIM_FIELDS = ("html", "formatted_body", "formatted_body_before")      # left out of a record over the limit
# A registration entry whose every action has an answer that no helper will change by itself. "unknown" and
# "needs-decision" wait for the teacher on the PC that holds the entry, and an action without a result is still
# in that PC's queue: such an entry is not settled and does not travel.
OUTBOX_SETTLED = frozenset({"created", "duplicate", "rejected", "refused", "not-registered"})
_features: dict = {}
_devices: dict = {}


def device_id(config_dir) -> str:
    """This PC's own id (the one its sign-in uses), "" when it cannot be read. It names the writer of a record."""
    try:
        from brity_bridge import account_sessions
        from dashboard import server_session

        root = str(account_sessions.root_config_dir(config_dir))
        if root not in _devices:
            _devices[root] = _text(server_session.load_device_id(root))
        return _devices[root]
    except Exception:  # noqa: BLE001 - a record without a device name is still a record
        return ""


def _server_features(config_dir, client) -> frozenset | None:
    """The feature list of the server this PC talks to (/v1/me), None when it could not be read (asked again at the
    next call). One answer is used for FEATURES_FRESH seconds."""
    key = (str(config_dir), _text(getattr(client, "email", "")))
    now = time.monotonic()
    known = _features.get(key)
    if known and now - known[0] < FEATURES_FRESH:
        return known[1]
    try:
        answer = client.data_call("/v1/me", deadline=time.monotonic() + 20.0)
        body = getattr(answer, "body", None)
        if getattr(answer, "status", 0) != 200 or not isinstance(body, dict) or not isinstance(body.get("features"), list):
            return None
        found = frozenset(_text(item) for item in body["features"])
    except Exception:  # noqa: BLE001
        return None
    _features[key] = (now, found)
    return found


def record_feature(config_dir, client) -> bool:
    """Whether the server this PC talks to keeps note records (its feature list in /v1/me). Without the feature,
    or when the list could not be read, no record route is called and everything is as before it existed."""
    return RECORD_FEATURE in (_server_features(config_dir, client) or ())


def phone_feature(config_dir, client) -> bool:
    """PHONE-STAGES-01: whether the server serves the teacher phone app. Without it the record still carries the
    phone's screen text, but no list properties are sent and a change of that text alone is not uploaded."""
    return PHONE_FEATURE in (_server_features(config_dir, client) or ())


def record_state(config_dir, source_hash: str) -> dict:
    """What this PC last wrote or took of the note's record ({} when neither): rev, digest (this PC's content
    then), remote (the digest inside the record in Drive then), writer, at, modified, origin, adopted, adopting,
    outbox, sizes, trimmed, updated."""
    found = (read_record(config_dir, source_hash) or {}).get("record")
    return dict(found) if isinstance(found, dict) else {}


def _save_record_state(config_dir, source_hash: str, state: dict) -> None:
    _save_record(config_dir, source_hash, {**(read_record(config_dir, source_hash) or {}), "record": state})


def row_identity(row: dict) -> str:
    """One saved row, whatever PC holds it: its content without the mark of where it came from."""
    plain = {key: value for key, value in row.items() if key != "synced"}
    return hashlib.sha256(json.dumps(plain, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()


def record_rows(rows) -> list[dict]:
    """The note's rows as a record carries them: without the mark, in the order of their own time (equal times by
    content), so two PCs that hold the same rows make the same list."""
    plain = [{key: value for key, value in row.items() if key != "synced"} for row in rows or () if isinstance(row, dict)]
    return sorted(plain, key=lambda row: (_text(row.get("when")), json.dumps(row, ensure_ascii=False, sort_keys=True)))


def record_message(document: dict) -> dict:
    """The message file as it travels: without this PC's folder and file names and without the account address."""
    out = {key: value for key, value in document.items() if key not in _LOCAL_DOCUMENT_FIELDS}
    message = document.get("message")
    if isinstance(message, dict):
        out["message"] = {key: value for key, value in message.items() if key not in _LOCAL_MESSAGE_FIELDS}
    return out


def outbox_part(config_dir, source_hash: str, state: dict) -> dict:
    """The registration entry of this note for the record: the entry of this PC when every action is settled
    (without the account address and the subject key), {"settled": False} while it is not, and for a note this PC
    has no entry of, what the record it took said (kept as it came)."""
    from brity_bridge import outbox

    try:
        entry = outbox.read_entry(config_dir, source_hash)
    except Exception:  # noqa: BLE001 - an entry that cannot be read is not settled
        return {"settled": False}
    if entry is None:
        kept = state.get("outbox")
        # "entry": "none" says this PC holds no registration entry for the note at all (nothing waits in its queue),
        # which {"settled": False} alone does not tell another PC (note_restore.register_gate).
        return dict(kept) if isinstance(kept, dict) and isinstance(kept.get("settled"), bool) else {"settled": False, "entry": "none"}
    try:
        results = {_text(row.get("actionKey")): row for row in entry.get("results") or () if isinstance(row, dict)}
        actions = [action for action in entry.get("actions") or () if isinstance(action, dict)]
        allowed = OUTBOX_SETTLED | {"", "deferred"} if entry.get("choice") == "skip" else OUTBOX_SETTLED
        settled = all(_text((results.get(_text(action.get("actionKey"))) or {}).get("status")) in allowed
                      for action in actions)
    except Exception:  # noqa: BLE001
        return {"settled": False}
    if not settled:
        return {"settled": False}
    return {"settled": True, **{key: entry.get(key) for key in ("requestId", "schoolYear", "capture", "actions", "results", "choice")}}


def _file_size(document: dict, name: str) -> int:
    message = document.get("message") if isinstance(document.get("message"), dict) else {}
    folder = _text(message.get("attachment_dir"))
    try:
        path = Path(folder) / Path(name).name
        return path.stat().st_size if folder and path.is_file() else 0
    except (OSError, ValueError):
        return 0


def drive_part(document: dict, saved: dict, state: dict) -> dict:
    """The links of the note's folder as this PC's last sync (or the record it took) left them, and each file in
    Drive with the key its upload used and its size in bytes (what a download needs; the size of a file that is
    not on this PC any more is the one known before)."""
    sizes = state.get("sizes") if isinstance(state.get("sizes"), dict) else {}
    part: dict = {"state": _text(saved.get("state"))}
    if isinstance(saved.get("format"), int):
        part["format"] = saved["format"]   # DRIVE-DOC-SAME-01: the format its Docs were last written in
    for kind in ("folder", "original", "summary"):
        item = saved.get(kind)
        if isinstance(item, dict):
            part[kind] = {key: item.get(key) for key in ("status", "url", "name") if item.get(key)}
    status = {_text(row.get("key")): _text(row.get("status")) for row in saved.get("files") or () if isinstance(row, dict)}
    files, seen = [], set()
    for row in drive_attachments.clean_rows(saved.get("rows")) or ():
        key = row.get("key")
        if not key or key in seen or row.get("state") not in drive_attachments.LINKED_STATES:
            continue
        seen.add(key)
        size = _file_size(document, row["name"]) or (sizes.get(key) if isinstance(sizes.get(key), int) else 0)
        files.append({"name": row["name"], "key": key, "size": size, "url": _text(row.get("file_url")),
                      "state": row["state"], "title": _text(row.get("title")), "mime_type": _text(row.get("mime_type")),
                      "status": status.get(key, "")})
    part["files"] = files
    return part


def record_content(config_dir, source_hash: str, document: dict | None = None, rows=None) -> dict | None:
    """Everything of the record that is the note itself (no revision, no writer). None when this PC holds no
    readable message for the note. `rows`: the note's saved rows when the caller read the file already."""
    from brity_bridge import capture_store, note_merge

    config_dir = Path(config_dir)
    state_dir = paths.bridge_state_dir(config_dir)
    document = document if document is not None else message_archive.load(state_dir, source_hash)
    if not isinstance(document, dict) or not isinstance(document.get("message"), dict):
        return None
    saved = read_record(config_dir, source_hash) or {}
    state = saved.get("record") if isinstance(saved.get("record"), dict) else {}
    rows = rows if rows is not None else capture_store.note_rows(state_dir, source_hash)
    return {
        "message": record_message(document),
        "rows": record_rows(rows),
        "outbox": outbox_part(config_dir, source_hash, state),
        "drive": drive_part(document, saved, state),
        "merge": {"leaves": [_text(leaf.get("source_hash")) for leaf in note_merge.leaves(document)],
                  "merged_into": _text(saved.get("merged_into"))},
    }


def content_digest(content: dict) -> str:
    return hashlib.sha256(json.dumps(content, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()


def _iso_now() -> str:
    from datetime import timedelta, timezone

    return datetime.now(timezone(timedelta(hours=9))).isoformat(timespec="seconds")


def record_json(source_hash: str, rev: int, content: dict, digest: str, writer: dict, origin: dict,
                trimmed: bool = False, view: dict | None = None) -> tuple[str, bool]:
    """(the record as the text that is sent, whether the body's formatting was left out to fit). "" when the note
    does not fit even then (it is not sent). A record this PC took trimmed stays marked trimmed (`trimmed`).
    `view`: the phone's screen text (PHONE-STAGES-01), outside the content and its digest."""
    def text_of(body: dict, cut: bool) -> str:
        return json.dumps({"schema": RECORD_SCHEMA, "rev": rev, "note": source_hash, "writer": writer, "origin": origin,
                           "digest": digest, **body, **({"view": view} if view is not None else {}),
                           **({"trimmed": True} if cut else {})}, ensure_ascii=False, separators=(",", ":"))

    made = text_of(content, trimmed)
    if len(made.encode("utf-8")) <= RECORD_MAX_BYTES:
        return made, trimmed
    # PHONE-STAGES-01: the phone's copy of the 원문 goes first (the phone then draws the message's plain text).
    if isinstance(view, dict) and view.get("original") is not None:
        view = {**view, "original": None, "original_left_out": True}
        made = text_of(content, trimmed)
        if len(made.encode("utf-8")) <= RECORD_MAX_BYTES:
            return made, trimmed
    # OUTLINE-WRITE-01: the 요약정리's element list goes first (the drawn outline, its lines' element ids, the review's
    # verdicts and the counts stay). The PC that takes the record then has the 요약정리 without the list; it is made
    # again there only by [다시 분석].
    summary = (content["message"] or {}).get("structure_summary")
    if isinstance(summary, dict) and summary.get("elements"):
        lean = {**content, "message": {**content["message"], "structure_summary": {
            **{key: value for key, value in summary.items() if key != "elements"}, "elements_left_out": True}}}
        made = text_of(lean, trimmed)
        if len(made.encode("utf-8")) <= RECORD_MAX_BYTES:
            return made, trimmed
        content = lean
    message = dict(content["message"])
    message["message"] = {key: value for key, value in (message.get("message") or {}).items() if key not in _TRIM_FIELDS}
    made = text_of({**content, "message": message}, True)
    return (made, True) if len(made.encode("utf-8")) <= RECORD_MAX_BYTES else ("", True)


def check_record(text, source_hash: str) -> tuple[dict | None, str]:
    """(the record, "") when `text` is a record of this note this version can take, else (None, why): "invalid"
    (not a record of this note, or a part has the wrong shape) or "schema" (written by a newer version)."""
    try:
        value = json.loads(text) if isinstance(text, str) else None
    except ValueError:
        return None, "invalid"
    if not isinstance(value, dict) or value.get("note") != source_hash:
        return None, "invalid"
    schema = value.get("schema")
    if not isinstance(schema, int) or isinstance(schema, bool) or schema < 1:
        return None, "invalid"
    if schema > RECORD_SCHEMA:
        return None, "schema"
    rev, document, rows = value.get("rev"), value.get("message"), value.get("rows")
    if not isinstance(rev, int) or isinstance(rev, bool) or rev < 1:
        return None, "invalid"
    if (not isinstance(document, dict) or document.get("source_hash") != source_hash
            or not isinstance(document.get("message"), dict) or not isinstance(document["message"].get("plain_text", ""), str)
            or not isinstance(document.get("runs", []), list)):
        return None, "invalid"
    if not isinstance(rows, list) or len(rows) > 2000 or not all(
            isinstance(row, dict) and row.get("source_hash") == source_hash and isinstance(row.get("when"), str) for row in rows):
        return None, "invalid"
    for key in ("outbox", "drive", "merge", "writer", "origin"):
        if not isinstance(value.get(key, {}), dict):
            return None, "invalid"
    if not isinstance(value.get("outbox", {}).get("settled", False), bool):
        return None, "invalid"
    return value, ""


def read_remote(client, source_hash: str) -> dict:
    """One read of the note's record from the server: {"state": "ok", "rev", "modified", "record"} |
    {"state": "absent"} | {"state": "skip", "code"} (a record this version cannot take) | {"state": "stop", "code"}
    (not answered, deferred or refused: nothing is known, which is never "absent")."""
    try:
        answer = client.data_call(RECORD_READ_ROUTE, {"note": source_hash}, deadline=time.monotonic() + RECORD_READ_SECONDS)
    except Exception:  # noqa: BLE001
        return {"state": "stop", "code": "not-answered"}
    status, body = getattr(answer, "status", 0), getattr(answer, "body", None)
    if status != 200 or not isinstance(body, dict):
        code = _text(body.get("error")) if isinstance(body, dict) else ""
        return {"state": "stop", "code": (code or f"http-{status}")[:40]}
    if body.get("status") == "absent":
        return {"state": "absent"}
    if body.get("status") != "ok":
        code = _text(body.get("code"))[:40]
        if code in ("NOTE_RECORD_TOO_LARGE", "NOTE_RECORD_INVALID"):
            return {"state": "skip", "code": code}
        return {"state": "stop", "code": code or "not-ok"}
    record, why = check_record(body.get("record"), source_hash)
    if record is None:
        return {"state": "skip", "code": why}
    return {"state": "ok", "rev": record["rev"], "modified": _text(body.get("modifiedTime"))[:40], "record": record}


def phone_view(config_dir, source_hash: str) -> tuple[dict | None, str]:
    """PHONE-STAGES-01: (the note's screen text for the phone, its digest). The digest of None is the digest of {}.
    Raises capture_view.ViewBusy when the message file is in use."""
    from brity_bridge import capture_view   # (capture_view imports this module)

    view = capture_view.phone_view(config_dir, source_hash)
    return view, content_digest(view or {})


def view_due(config_dir, source_hash: str) -> bool:
    """PHONE-STAGES-01: whether this PC would send the note's record again for its phone screen text alone: it wrote
    the revision in Drive and the text it makes now differs from the one it sent. Raises capture_view.ViewBusy."""
    state = record_state(config_dir, source_hash)
    device = device_id(config_dir)
    if not isinstance(state.get("rev"), int) or not device or _text(state.get("writer")) != device:
        return False
    return phone_view(config_dir, source_hash)[1] != state.get("view")


def write_record(config_dir, source_hash: str, client, *, server: dict | None = None, mark: str = "",
                 locked: bool = False, rows=None) -> str:
    """Write this PC's copy of the note as the record in its Drive folder, when it differs from what this PC last
    wrote or took. Returns "same" (nothing sent), "written", "written-view" (only the phone's screen text changed:
    sent with the same revision), "skip:<code>" (this note is left alone) or
    "stop:<code>" (the server did not take or answer it: the copy stays unwritten until the next sync or pass).
    Never raises. `server`: what a list just told of the record in Drive ({"rev": n, "modified": "..."}; rev 0 when
    the list did not hold the note); without it the record is read first, so a revision another PC wrote meanwhile
    is seen. `locked`: the caller holds this note's lock."""
    try:
        if locked:
            return _write_record(Path(config_dir), source_hash, client, server, mark, rows)
        with _lock_of(f"{config_dir}|{source_hash}"):
            return _write_record(Path(config_dir), source_hash, client, server, mark, rows)
    except Exception as error:  # noqa: BLE001 - a record never stops anything else
        _log(config_dir, False, source_hash, f"{mark}record error={type(error).__name__}")
        return "stop:error"


def _write_record(config_dir: Path, source_hash: str, client, server, mark: str, rows) -> str:
    from brity_bridge import capture_view, pipeline

    saved = read_record(config_dir, source_hash) or {}
    folder = saved.get("folder")
    if not isinstance(folder, dict) or folder.get("status") != "ready":
        return "skip:no-folder"
    state = dict(saved.get("record")) if isinstance(saved.get("record"), dict) else {}
    if state.get("adopting"):
        return "skip:adopting"   # a record this PC began to take is taken to its end first (note_restore)
    document = message_archive.load(paths.bridge_state_dir(config_dir), source_hash)
    content = record_content(config_dir, source_hash, document, rows)
    if content is None:
        return "skip:unreadable"
    digest = content_digest(content)
    try:
        view, view_digest = phone_view(config_dir, source_hash)
    except capture_view.ViewBusy:
        _log(config_dir, True, source_hash, f"{mark}record skip=view-busy")
        return "skip:view-busy"   # the message file is in use: written at the next sync or sweep, never without its view
    if isinstance(view, dict) and view.get("notice") is not None and NOTICE_FEATURE not in (_server_features(config_dir, client) or ()):
        # PHONE-NOTICE-01: a server that does not list the notice cannot take its tmNotice. The view goes without the
        # notice and the digest saved is that view's, so the record goes again (with tmNotice) once the server lists it.
        view = {key: value for key, value in view.items() if key != "notice"}
        view_digest = content_digest(view)
    known = state.get("rev") if isinstance(state.get("rev"), int) else 0
    listed = server.get("rev") if isinstance(server, dict) and isinstance(server.get("rev"), int) else None
    same_content = bool(known and state.get("digest") == digest and not (listed is not None and listed < known))
    if same_content and state.get("view") == view_digest:
        return "same"   # (a list that shows an older revision than this PC wrote: this PC's copy is written again)
    if digest in (state.get("too_large"), state.get("absent_for")):
        return "same"   # this very content was refused for its size, or its folder was gone: not sent again
    device = device_id(config_dir)
    foreign = False
    if same_content:
        # PHONE-STAGES-01: only the phone's screen text changed. It goes with the revision Drive holds (no new
        # revision: no other PC takes the note again for it) and only from the PC that wrote that revision (a PC that
        # took the note makes its own screen and does not put it over the writer's).
        if not device or _text(state.get("writer")) != device or not phone_feature(config_dir, client):
            return "same"
        if server is None:
            got = read_remote(client, source_hash)
            if got["state"] == "stop":
                _log(config_dir, False, source_hash, f"{mark}record not-written read={got['code']}")
                return f"stop:{got['code']}"
            if got["state"] != "ok" or got["rev"] != known or _text(got["record"].get("digest")) != _text(state.get("remote")):
                return "same"   # another revision, or none this PC can read: the restore pass decides, not this
        elif listed != known or (state.get("modified") and _text(server.get("modified")) != _text(state.get("modified"))):
            return "same"
    elif server is None:
        got = read_remote(client, source_hash)
        if got["state"] == "stop":
            _log(config_dir, False, source_hash, f"{mark}record not-written read={got['code']}")
            return f"stop:{got['code']}"
        server_rev = got.get("rev", 0) if got["state"] == "ok" else 0
        if got["state"] == "ok":
            foreign = server_rev > known or (server_rev == known and _text(got["record"].get("digest")) != _text(state.get("remote")))
        elif got["state"] == "skip":
            server_rev, foreign = known, True   # a record this version cannot read: this PC's copy goes over it
    else:
        server_rev = server.get("rev") if isinstance(server.get("rev"), int) else 0
        foreign = server_rev > known or bool(known and server_rev == known and state.get("modified")
                                             and _text(server.get("modified")) != _text(state.get("modified")))
    rev = known if same_content else max(server_rev, known) + 1
    try:
        from dashboard import version

        app = _text(version.APP_VERSION)
    except Exception:  # noqa: BLE001
        app = ""
    writer = {"device": device, "at": _iso_now(), "app": app}
    origin = state.get("origin") if isinstance(state.get("origin"), dict) and state["origin"] else {
        "device": device, "at": _text((document.get("message") or {}).get("first_seen"))}
    text, trimmed = record_json(source_hash, rev, content, digest, writer, origin, state.get("trimmed") is True, view)
    sent_view = view
    if not text and isinstance(view, dict) and view.get("notice") is not None:
        # PHONE-NOTICE-01: a note that does not fit with its notice goes without it, as it went before the notice was
        # in the view (the note's record comes first). The phone does not list it; the digest saved stays the whole
        # view's, so it is not tried again until the note changes.
        sent_view = {key: value for key, value in view.items() if key != "notice"}
        text, trimmed = record_json(source_hash, rev, content, digest, writer, origin, state.get("trimmed") is True, sent_view)
    if not text:
        _save_record_state(config_dir, source_hash, {**state, "too_large": digest})
        _log(config_dir, False, source_hash, f"{mark}record skip=too-large")
        return "skip:too-large"
    note = pipeline._drive_note(config_dir, SimpleNamespace(source_hash=source_hash))
    body = {"note": {key: value for key, value in note.items() if key not in ("files", "folder")},
            "folderName": _text(folder.get("name")) or _text(note.get("folder")) or source_hash[:12],
            "create": False, "record": {"json": text, "rev": rev}}
    if sent_view is not None and phone_feature(config_dir, client):
        props = capture_view.phone_props(sent_view)   # the phone's 쪽지 list reads these
        if NOTICE_FEATURE not in (_server_features(config_dir, client) or ()):
            props.pop("tmNotice", None)   # an older server refuses the whole record write for a property it does not know
        body["record"]["props"] = props
    answer = _call(client, body)
    status = getattr(answer, "status", 0) if answer is not None else 0
    got = getattr(answer, "body", None) if answer is not None else None
    part = got.get("record") if isinstance(got, dict) and isinstance(got.get("record"), dict) else {}
    if status == 200 and part.get("status") == "ready":
        sizes = {row["key"]: row["size"] for row in content["drive"]["files"] if row.get("size")}
        fresh = {key: value for key, value in state.items() if key not in ("too_large", "absent_for", "modified")}
        _save_record_state(config_dir, source_hash, {**fresh, "rev": rev, "digest": digest, "remote": digest, "writer": device,
                                                     "at": writer["at"], "origin": origin, "sizes": sizes, "view": view_digest,
                                                     **({"trimmed": True} if trimmed else {})})
        _log(config_dir, True, source_hash, f"{mark}record written rev={rev}" + (" view" if same_content else "")
             + (" conflict kept=local" if foreign else ""))
        return "written-view" if same_content else "written"
    folder_answer = got.get("folder") if isinstance(got, dict) and isinstance(got.get("folder"), dict) else {}
    if status == 200 and folder_answer.get("status") == "absent":
        # The folder is not in Drive any more (the teacher removed it): no record is made for it, and this content
        # is not offered again.
        _save_record_state(config_dir, source_hash, {**state, "absent_for": digest})
        _log(config_dir, True, source_hash, f"{mark}record skip=folder-absent")
        return "skip:folder-absent"
    code = _text(part.get("code") or folder_answer.get("code") or (got.get("error") if isinstance(got, dict) else ""))[:40]
    _log(config_dir, False, source_hash, f"{mark}record not-written code={code or '-'} http={status}")
    return f"stop:{code or f'http-{status}'}"


# Only the helper process talks to the server for a note folder. The message window (another process) that saved an
# outline leaves a small request file and wakes the helper (the same window message as [다시 등록하기]); the helper
# also takes the files left while it was closed when it starts.
IN_HELPER = False


def requests_dir(config_dir) -> Path:
    return paths.bridge_state_dir(Path(config_dir)) / "note-drive-requests"


def after_summary(config_dir, source_hash: str) -> None:
    """A 요약정리 was saved: its Doc in Drive is written again (the same file). Never raises."""
    try:
        if IN_HELPER:
            sync_later(config_dir, source_hash, parts=("summary",))
            return
        if not _HASH_RE.fullmatch(str(source_hash or "")):
            return
        folder = requests_dir(config_dir)
        folder.mkdir(parents=True, exist_ok=True)
        atomic_io.atomic_write_text(folder / f"{source_hash}.json", json.dumps({"parts": ["summary"], "at": time.time()}))
        from dashboard import engine

        engine.post_helper_reregister()
    except Exception:  # noqa: BLE001 - the next press or [다시 분석] writes it
        pass


def take_requests(config_dir, settings=None) -> int:
    """The helper's half: each waiting request file is removed and its note synced on a thread. Returns the count."""
    taken = 0
    try:
        names = sorted(requests_dir(config_dir).iterdir())
    except OSError:
        return 0
    for path in names:
        source_hash = path.stem
        if path.suffix != ".json" or not _HASH_RE.fullmatch(source_hash):
            continue
        try:
            path.unlink()
        except OSError:
            continue
        sync_later(config_dir, source_hash, parts=("summary",), settings=settings)
        taken += 1
    return taken


def sync_later(config_dir, source_hash: str, *, parts=("original", "files", "summary"), settings=None) -> None:
    """sync() on a thread of its own, so the result toast or the outline job is never held up by Drive."""
    threading.Thread(target=sync, args=(config_dir, source_hash), kwargs={"parts": parts, "settings": settings},
                     name="tm-note-drive", daemon=True).start()


# ---------- DRIVE-BACKFILL-01 (owner 2026-12-04): folders for the notes that have none ----------
# Notes handled before DRIVE-NOTE-FOLDER-01, or whose folder could not be made when they were handled, get it from
# the helper by itself: after its start and sign-in, while no press is being handled, one note at a time with a
# pause. It runs the same sync() from what this PC already keeps (원문, the saved files, the saved 요약정리 or a short
# note's own rows): no AI request, no new read of an attachment, nothing registered. The server's claim makes each
# item once (C7), so a pass cut off anywhere is simply taken up at the next start. One pass a sign-in: a general
# stop (offline, signed out, permission, Drive turned off, an unknown result) ends it quietly until the next start.
BACKFILL_FIRST_WAIT = 45.0     # after the helper's start
BACKFILL_POLL = 30.0           # how often sign-in and idleness are looked at while no pass has run
BACKFILL_PAUSE = 6.0           # between two notes
BACKFILL_FRESH = 900.0         # a pass whose file is older than this is not believed to be running
BACKFILL_TEXTS = {
    "running": "지금 이 쪽지의 Google Drive 폴더를 만드는 중이에요.",
    "queued": "Google Drive 폴더가 없는 쪽지의 폴더를 차례로 만드는 중이에요. 이 쪽지는 차례를 기다리고 있어요.",
}
_FILLED_STATES = frozenset({"ready", "partial"})
# One pass at a time in this helper: this one and the record pass (note_restore) share the server's limit of note
# requests a minute, and each paces itself for that limit alone.
PASS_LOCK = threading.Lock()


def backfill_path(config_dir) -> Path:
    return paths.bridge_state_dir(Path(config_dir)) / "note-drive-backfill.json"


def _backfill_read(config_dir) -> dict:
    try:
        value = json.loads(backfill_path(config_dir).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _backfill_write(config_dir, value: dict) -> None:
    try:
        path = backfill_path(config_dir)
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_io.atomic_write_text(path, json.dumps(value, ensure_ascii=False, indent=1))
    except (OSError, ValueError, TypeError):
        pass  # the window then says nothing of the pass; the pass itself goes on


def backfill_place(config_dir, source_hash: str) -> str:
    """"running" | "queued" | "": this note's place in a pass that is going now (its file is fresh and the helper
    that wrote it lives). A pass that ended or whose helper closed says nothing (C6: no stale progress)."""
    from brity_bridge import reregister

    found = _backfill_read(config_dir).get("pass")
    if not isinstance(found, dict) or found.get("state") != "running":
        return ""
    at = found.get("at") if isinstance(found.get("at"), (int, float)) else 0.0
    if time.time() - at > BACKFILL_FRESH or not reregister._pid_alive(found.get("pid")):
        return ""
    if found.get("current") == source_hash:
        return "running"
    return "queued" if source_hash in (found.get("queued") or ()) else ""


def backfill_candidates(config_dir, account: str | None = None) -> tuple[list[str], dict[str, str]]:
    """(the notes to fill in order, {note: why it is left out}). A note is filled when this PC holds its message,
    it belongs to `account` (None: not asked), no merged note took it in (NOTE-MERGE-01: the merged note has the
    folder) and its record names no folder. Notes that failed before come last, so one bad note never holds up
    the others."""
    from brity_bridge import note_merge

    state_dir = paths.bridge_state_dir(Path(config_dir))
    tries = _backfill_read(config_dir).get("tries")
    tries = tries if isinstance(tries, dict) else {}
    documents: dict[str, dict | None] = {}
    try:
        names = sorted(message_archive.messages_dir(state_dir).iterdir())
    except OSError:
        return [], {}
    for path in names:
        if path.suffix == ".json" and _HASH_RE.fullmatch(path.stem):
            documents[path.stem] = message_archive.load(state_dir, path.stem)
    merged_away = {_text(leaf.get("source_hash")) for document in documents.values() if isinstance(document, dict)
                   for leaf in note_merge.leaves(document)}
    todo, left = [], {}
    for source_hash, document in documents.items():
        record = read_record(config_dir, source_hash) or {}
        if isinstance(record.get("folder"), dict):
            continue   # made, or its result is the server's to find again (never made twice from here)
        if record.get("merged_into") or source_hash in merged_away:
            left[source_hash] = "merged-away"
        elif not isinstance(document, dict) or not isinstance(document.get("message"), dict):
            left[source_hash] = "unreadable"
        elif account is not None and document.get("account_owner") != account:
            left[source_hash] = "other-account"
        else:
            todo.append(source_hash)
    todo.sort(key=lambda source_hash: (int(tries.get(source_hash) or 0), source_hash))
    return todo, left


def refresh_candidates(config_dir, account: str | None = None) -> list[str]:
    """DRIVE-DOC-SAME-01: the notes whose Drive folder is there and whose Docs were last written in an older format
    (their record's "format" is not DOC_FORMAT_REV). Each gets one in-place write of 원문 and 요약정리 (the same file
    IDs): no upload, no copy, no folder. A note this PC cannot read or that is another account's is not one."""
    state_dir = paths.bridge_state_dir(Path(config_dir))
    try:
        names = sorted(message_archive.messages_dir(state_dir).iterdir())
    except OSError:
        return []
    todo = []
    for path in names:
        if path.suffix != ".json" or not _HASH_RE.fullmatch(path.stem):
            continue
        record = read_record(config_dir, path.stem) or {}
        folder = record.get("folder")
        if not isinstance(folder, dict) or folder.get("status") != "ready" or record.get("format") == DOC_FORMAT_REV:
            continue
        document = message_archive.load(state_dir, path.stem)
        if not isinstance(document, dict) or not isinstance(document.get("message"), dict):
            continue
        if account is not None and document.get("account_owner") != account:
            continue
        todo.append(path.stem)
    return todo


def _backfill_busy(config_dir: Path, source_hash: str) -> bool:
    """This note is being handled now ([다시 등록하기], [다시 분석], a merge, its 요약정리 run, or its file is held)."""
    from brity_bridge import reregister, structure_summary
    from brity_bridge.message_operation import MessageOperationBusy, message_operation_lock

    try:
        if reregister.processing(config_dir, source_hash):
            return True
        if structure_summary.status(config_dir, source_hash).get("state") == "running":
            return True
        with message_operation_lock(paths.bridge_state_dir(config_dir), source_hash, timeout=0.0):
            return False
    except MessageOperationBusy:
        return True
    except Exception:  # noqa: BLE001 - unsure: left for the next start
        return True


def backfill_pass(config_dir, token, stop, idle=None) -> dict:
    """One pass for the signed-in account `token` = (account, generation). Returns its counts. Never raises."""
    import os

    from brity_bridge import account_sessions, settings as settings_module

    config_dir = Path(config_dir)
    counts = {"made": 0, "skipped": 0, "left": 0, "stop": "", "refreshed": 0, "refresh_skipped": 0, "refresh_left": 0}
    todo: list[str] = []
    redo: list[str] = []
    tries: dict[str, int] = {}

    def live() -> str:
        """"" while the pass may go on, else the code of why it ends."""
        if stop.is_set():
            return "helper-closing"
        try:
            session = account_sessions.read_state(config_dir)
        except Exception:  # noqa: BLE001
            return "session-unread"
        if session.get("phase") != "active" or (session.get("account"), session.get("generation")) != tuple(token):
            return "account"
        if getattr(settings_module.load_settings(paths.settings_path(config_dir)), "out_drive_files", True) is False:
            return "drive-off"
        return ""

    try:
        counts["stop"] = live()
        if counts["stop"]:
            return counts
        todo, left = backfill_candidates(config_dir, token[0])
        for source_hash, why in left.items():
            if why != "merged-away":   # a merged-away original is not a gap: its merged note has the folder
                counts["skipped"] += 1
                _log(config_dir, True, source_hash, f"backfill skip={why}")
        redo = refresh_candidates(config_dir, token[0])
        if not todo and not redo:
            return counts
        saved = _backfill_read(config_dir).get("tries")
        tries.update({key: int(value or 0) for key, value in (saved if isinstance(saved, dict) else {}).items() if key in todo})
        for index, source_hash in enumerate(todo):
            if index and stop.wait(BACKFILL_PAUSE):
                counts["stop"] = "helper-closing"
                break
            while idle is not None and not idle():   # a press is being handled: it goes first
                if stop.wait(5.0):
                    break
            counts["stop"] = live()
            if counts["stop"]:
                break
            if _backfill_busy(config_dir, source_hash):
                counts["skipped"] += 1
                _log(config_dir, True, source_hash, "backfill skip=busy")
                continue
            tries[source_hash] = tries.get(source_hash, 0) + 1
            _backfill_write(config_dir, {"tries": tries, "pass": {
                "state": "running", "pid": os.getpid(), "at": time.time(), "current": source_hash, "queued": todo[index + 1:]}})
            record = sync(config_dir, source_hash, settings=None, origin="backfill")
            state = _text(record.get("state"))
            if state in _FILLED_STATES:
                counts["made"] += 1
                tries.pop(source_hash, None)
            elif not state:
                counts["skipped"] += 1   # sync() left it alone (not this account's, or its message is gone)
                tries.pop(source_hash, None)
                _log(config_dir, True, source_hash, "backfill skip=not-synced")
            else:
                counts["stop"] = state   # offline, signed out, permission, storage, unknown: quiet until the next start
                break
        # DRIVE-DOC-SAME-01: then the Docs written in an older format, the same way: one note at a time with the same
        # pause, a press goes first, a general stop ends it until the next start. The folders made above carry
        # today's format already. Only 원문 and 요약정리 are sent (no file part): nothing is uploaded or copied.
        for index, source_hash in enumerate(redo):
            if counts["stop"]:
                break
            if (index or todo) and stop.wait(BACKFILL_PAUSE):
                counts["stop"] = "helper-closing"
                break
            while idle is not None and not idle():
                if stop.wait(5.0):
                    break
            counts["stop"] = live()
            if counts["stop"]:
                break
            if (read_record(config_dir, source_hash) or {}).get("format") == DOC_FORMAT_REV:
                continue   # written meanwhile ([다시 분석], or the pass above)
            if _backfill_busy(config_dir, source_hash):
                counts["refresh_skipped"] += 1
                _log(config_dir, True, source_hash, "refresh skip=busy")
                continue
            _backfill_write(config_dir, {"tries": tries, "pass": {
                "state": "running", "pid": os.getpid(), "at": time.time(), "current": "", "queued": []}})
            record = sync(config_dir, source_hash, parts=("original", "summary"), settings=None, origin="backfill", refresh=True)
            state = _text(record.get("state"))
            if record.get("format") == DOC_FORMAT_REV and state != "absent":
                counts["refreshed"] += 1
            elif state == "absent" or not state:
                counts["refresh_skipped"] += 1   # its folder is not there any more, or sync() left the note alone
                if not state:
                    _log(config_dir, True, source_hash, "refresh skip=not-synced")
            else:
                counts["stop"] = f"refresh-{_text(record.get('code')) or state}"[:40]
                break
    except Exception as error:  # noqa: BLE001 - never stops the helper
        counts["stop"] = f"error-{type(error).__name__}"
    finally:
        try:
            if todo or redo:
                counts["left"] = len(backfill_candidates(config_dir, token[0])[0])
                counts["refresh_left"] = len(refresh_candidates(config_dir, token[0]))
                _backfill_write(config_dir, {"tries": tries, "pass": {
                    "state": "stopped" if counts["stop"] else "done", "pid": os.getpid(), "at": time.time(),
                    "code": counts["stop"][:40], "made": counts["made"], "skipped": counts["skipped"], "left": counts["left"],
                    "refreshed": counts["refreshed"], "refresh_skipped": counts["refresh_skipped"], "refresh_left": counts["refresh_left"]}})
                _log(config_dir, not counts["stop"], "",
                     f"backfill end made={counts['made']} skipped={counts['skipped']} left={counts['left']}"
                     f" refreshed={counts['refreshed']} refresh_skipped={counts['refresh_skipped']} refresh_left={counts['refresh_left']}"
                     f" stop={counts['stop'] or '-'}")
        except Exception:  # noqa: BLE001
            pass
    return counts


def backfill_loop(config_dir_of, stop, idle=None) -> None:
    """The helper's thread: one pass for each sign-in it sees (account and generation), started when the account
    is active and no press is being handled. It never repeats a pass by itself: what a pass could not do waits
    for the next start of the helper."""
    from brity_bridge import account_sessions

    seen: set = set()
    wait = BACKFILL_FIRST_WAIT
    while not stop.wait(wait):
        wait = BACKFILL_POLL
        try:
            config_dir = Path(config_dir_of())
            session = account_sessions.read_state(config_dir)
            token = (session.get("account"), session.get("generation"))
            if session.get("phase") != "active" or token in seen or (idle is not None and not idle()):
                continue
            seen.add(token)
            with PASS_LOCK:
                backfill_pass(config_dir, token, stop, idle)
        except Exception:  # noqa: BLE001 - not signed in or its files are busy: looked at again later
            continue


def view(config_dir, source_hash: str) -> dict:
    """The message window's part: {"state", "text", "tone", "url", "name"}. tone: g only when the server answered the
    folder as there in this PC's last sync (C6), warn for what the teacher has to do, muted otherwise."""
    record = read_record(config_dir, source_hash) or {}
    state = _text(record.get("state"))
    folder = record.get("folder") if isinstance(record.get("folder"), dict) else {}
    url = _text(folder.get("url")) if folder.get("status") == "ready" and _text(folder.get("url")).startswith("https://drive.google.com/") else ""
    if not isinstance(record.get("folder"), dict) and not record.get("merged_into"):
        # DRIVE-BACKFILL-01: the helper is making the folders of older notes now; said only while its pass lives.
        waiting = backfill_place(config_dir, source_hash)
        if waiting:
            return {"state": f"backfill-{waiting}", "text": BACKFILL_TEXTS[waiting], "tone": "muted", "url": "", "name": "", "at": ""}
    if not state:
        return {"state": "", "text": "아직 이 쪽지의 Google Drive 폴더를 만들지 않았어요. [첨부파일 포함 내용 요약정리]의 [더보기] → [다시 분석]을 누르면 만들어요.",
                "tone": "muted", "url": "", "name": "", "at": ""}
    tone = "g" if state == "ready" else "warn" if state in ("permission", "storage-full", "partial") else "muted"
    text = STATE_TEXTS.get(state, STATE_TEXTS["failed"])
    if record.get("merged_into"):
        text += f" 통합됨 → {record['merged_into']}"
    return {"state": state, "text": text, "tone": tone, "url": url, "name": _text(folder.get("name")), "at": _text(record.get("at"))}
