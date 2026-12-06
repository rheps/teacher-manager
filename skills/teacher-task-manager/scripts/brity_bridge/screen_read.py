from __future__ import annotations

import base64
import json
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from brity_bridge import attach_read, process_win
from brity_bridge.message_parse import MessageRecord, compute_source_hash

_LIST_ITEM_RE = re.compile(r"^\d+_\d+_\d+$")
_SIZE_RE = re.compile(r"^\d[\d.,]*\s?(KB|MB|GB)$", re.IGNORECASE)
_LINE_TOLERANCE = 5     # 같은 줄로 볼 y 오차(px)
_BOUNDARY_MARGIN = 10   # 목록 오른끝에서 본문까지 여유(px)
_ATTACHMENT_LABEL = "첨부파일"
_ATTACHMENT_ACTIONS = {"다운로드", "열기"}
_ATTACHMENT_SUMMARY_PARTS = {"총", "합계", "개", "(", ")", "[", "]"}
_CAPTURE_ATTEMPTS = 3
_ATTACHMENT_WRAP_GAP = 30
_ATTACHMENT_WRAP_X_TOLERANCE = 40
ATTACHMENT_NAME_RETRY = (
    "Brity에서 같은 메시지를 연 채로 단축키를 다시 눌러 주세요. "
    "다시 실패하면 이 메시지의 일정과 할 일은 직접 등록해 주세요."
)


@dataclass
class ScreenElement:
    text: str
    ctrl: str
    x: int
    y: int
    w: int
    h: int
    aid: str
    node_id: str = ""
    ancestors: tuple[str, ...] = ()
    hierarchy_observed: bool = False


def parse_elements(raw: str) -> list[ScreenElement]:
    try:
        data = json.loads(raw)
    except ValueError:
        return []
    if isinstance(data, dict):
        data = [data]
    if not isinstance(data, list):
        return []
    elements: list[ScreenElement] = []
    for item in data:
        if not isinstance(item, dict):
            continue
        text = item.get("text")
        if not isinstance(text, str) or not text:
            continue
        numbers = {}
        for key in ("x", "y", "w", "h"):
            value = item.get(key)
            numbers[key] = int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else -1
        ancestors = item.get("ancestors")
        elements.append(ScreenElement(
            text=text, ctrl=str(item.get("ctrl") or ""),
            x=numbers["x"], y=numbers["y"], w=max(numbers["w"], 0), h=max(numbers["h"], 0),
            aid=str(item.get("aid") or ""),
            node_id=str(item.get("node_id") or ""),
            ancestors=tuple(value for value in ancestors if isinstance(value, str) and value)
            if isinstance(ancestors, list) else (),
            hierarchy_observed="ancestors" in item,
        ))
    return elements


def _group_lines(texts: list[ScreenElement]) -> list[list[ScreenElement]]:
    lines: list[list[ScreenElement]] = []
    for element in sorted(texts, key=lambda e: (e.y, e.x)):
        if lines and abs(element.y - lines[-1][0].y) <= _LINE_TOLERANCE:
            lines[-1].append(element)
        else:
            lines.append([element])
    return lines


def _content_elements(elements: list[ScreenElement]) -> list[ScreenElement]:
    """왼쪽 대화 목록을 빼고 오른쪽 본문에 속한 이름 있는 요소를 돌려준다."""
    named = [element for element in elements if element.text.strip()]
    list_edges = [
        element.x + element.w
        for element in elements
        if element.ctrl in ("Button", "ListItem") and _LIST_ITEM_RE.match(element.aid)
    ]
    if not list_edges:
        return named
    boundary = max(list_edges) + _BOUNDARY_MARGIN
    content = [element for element in named if element.x >= boundary]
    return content if any(element.ctrl == "Text" for element in content) else named


def _is_attachment_name_candidate(element: ScreenElement, size_x: int) -> bool:
    text = element.text.strip()
    if element.ctrl not in ("Text", "Button", "CheckBox") or element.x >= size_x:
        return False
    if text == _ATTACHMENT_LABEL or text in _ATTACHMENT_SUMMARY_PARTS:
        return False
    compact_text = re.sub(r"\s+", "", text)
    if any(compact_text.endswith(action) for action in _ATTACHMENT_ACTIONS):
        return False
    if _SIZE_RE.match(text) or text.isdecimal():
        return False
    return True


def _best_attachment_name_candidate(
    line: list[ScreenElement], size_x: int
) -> ScreenElement | None:
    candidates = [
        element for element in line
        if _is_attachment_name_candidate(element, size_x)
    ]
    return max(candidates, key=lambda element: len(element.text.strip()), default=None)


def _attachment_expected_count(elements: list[ScreenElement]) -> int | None:
    for line in _group_lines(_content_elements(elements)):
        ordered = [element.text.strip() for element in sorted(line, key=lambda item: item.x)]
        if _ATTACHMENT_LABEL not in ordered:
            continue
        for index, value in enumerate(ordered):
            combined = re.fullmatch(r"총\s*(\d+)", value)
            if combined:
                return int(combined.group(1))
            if value != "총":
                continue
            for following in ordered[index + 1 :]:
                if following.isdecimal():
                    return int(following)
                if following not in ("(", ")"):
                    break
        return None
    return None


def _has_attachment_evidence(elements: list[ScreenElement]) -> bool:
    content = _content_elements(elements)
    if any(
        element.ctrl == "CheckBox" and element.text.strip() == _ATTACHMENT_LABEL
        for element in content
    ):
        return True
    if any(
        element.ctrl == "Button" and element.text.strip() == "다운로드"
        for element in content
    ):
        return True
    lines = _group_lines(content)
    for line in lines:
        values = {element.text.strip() for element in line}
        has_size = any(_SIZE_RE.match(value) for value in values)
        if _ATTACHMENT_LABEL in values and has_size:
            return True
        if has_size and any(value in _ATTACHMENT_ACTIONS for value in values):
            return True
    return False


def _scoped_attachment_names(content: list[ScreenElement]) -> list[str] | None:
    """Use a size/name's shared file row, never spatially overlapping body text.

    None is only for legacy captures with no hierarchy field. A failed modern
    hierarchy read returns no names so capture_brity_text reports a name-read
    failure before any download lookup, analysis or Google write.
    """
    if not any(element.hierarchy_observed for element in content):
        return None
    groups: dict[str, list[ScreenElement]] = {}
    for element in content:
        scopes = ((element.node_id,) if element.node_id else ()) + element.ancestors
        for ancestor in dict.fromkeys(scopes):
            groups.setdefault(ancestor, []).append(element)
    names: list[str] = []
    used_scopes: set[str] = set()
    for size in (element for element in content if _SIZE_RE.fullmatch(element.text.strip())):
        resolved = False
        for scope in size.ancestors:
            members = groups.get(scope, [])
            sizes = [element for element in members if _SIZE_RE.fullmatch(element.text.strip())]
            # A page/list spanning several file rows is not a file item.
            if len(sizes) != 1:
                continue
            if any(element.text.strip() == _ATTACHMENT_LABEL for element in members):
                # Only a size on the header line is a summary. A broad ancestor
                # containing both the header and an unresolved file is unsafe.
                if any(element.text.strip() == _ATTACHMENT_LABEL
                       and abs(element.y - size.y) <= _LINE_TOLERANCE
                       for element in members):
                    resolved = True
                    break
                return []
            candidates = [element for element in members
                          if _is_attachment_name_candidate(element, 2**31 - 1)]
            if not candidates:
                continue
            controls = [element for element in candidates if element.ctrl in ("Button", "CheckBox")]
            if controls:
                labels = {element.text.strip() for element in controls}
                if len(labels) != 1:
                    return []  # Conflicting labels must not be guessed by length.
                name = next(iter(labels))
            else:
                # Wrapping is allowed only inside this independently bounded row.
                parts = []
                for line in _group_lines(candidates):
                    labels = {element.text.strip() for element in line}
                    if len(labels) != 1:
                        return []
                    parts.append(next(iter(labels)))
                name = " ".join(parts)
            if scope not in used_scopes:
                names.append(name)
                used_scopes.add(scope)
            resolved = True
            break
        if not resolved:
            return []
    return names


_ACTION_PREFIXES = tuple(action + " " for action in sorted(_ATTACHMENT_ACTIONS))
_FILE_EXTENSION_RE = re.compile(r"\.[0-9A-Za-z]{1,8}$")


def _file_row_label(element: ScreenElement) -> tuple[str, bool] | None:
    """(full file name, is the download button) carried by a row control's label."""
    if element.ctrl not in ("Button", "CheckBox"):
        return None
    text = element.text.strip()
    is_download = False
    for prefix in _ACTION_PREFIXES:
        if text.startswith(prefix):
            text, is_download = text[len(prefix):].strip(), True
            break
    if not text or not _is_attachment_name_candidate(
        ScreenElement(text, element.ctrl, element.x, element.y, element.w, element.h, ""),
        2**31 - 1,
    ):
        return None
    return text, is_download


def _labelled_row_names(content: list[ScreenElement]) -> list[str]:
    """Names from file-row controls that carry the full name in their own labels.

    BRITY-ATT-ROWS-01. Brity's 쪽지 view (school PC UIA dump 2026-10-01) puts every attachment row
    element directly under one 상세 보기 Group in the control view, so no ancestor
    holds exactly one size and the scoped reader gets nothing. Each row does carry
    its whole name three times: CheckBox, name Button and `다운로드 <name>` Button.
    A row is two or more controls on one line agreeing on one full label, with a
    size Text on that line, and either a 다운로드 control or a file extension (so
    two `더보기` buttons are never a file). The name is a whole control label;
    Text is never joined, so body text behind a scrolled list cannot leak in.
    Rows stay separate by line, so two files with one name stay two rows. Every
    size must be the header total (첨부파일 on its line) or a row's size; any
    other size makes the whole read fail, as an unresolved scope does above.
    """
    sizes_y = [element.y for element in content if _SIZE_RE.fullmatch(element.text.strip())]
    header_y = [element.y for element in content if element.text.strip() == _ATTACHMENT_LABEL]
    rows: list[tuple[int, str, int, int, bool]] = []   # (first index, name, y, count, download)
    for index, element in enumerate(content):
        label = _file_row_label(element)
        if label is None:
            continue
        name, is_download = label
        for at, (first, row_name, row_y, count, download) in enumerate(rows):
            if row_name == name and abs(row_y - element.y) <= _LINE_TOLERANCE:
                rows[at] = (first, row_name, row_y, count + 1, download or is_download)
                break
        else:
            rows.append((index, name, element.y, 1, is_download))
    names: list[str] = []
    row_lines: list[int] = []
    for _first, name, row_y, count, download in sorted(rows):
        if count < 2 or not (download or _FILE_EXTENSION_RE.search(name)):
            continue
        if any(abs(size_y - row_y) <= _LINE_TOLERANCE for size_y in sizes_y):
            names.append(name)
            row_lines.append(row_y)
    for size_y in sizes_y:
        if not any(abs(size_y - line_y) <= _LINE_TOLERANCE for line_y in row_lines + header_y):
            return []
    return names


def _read_attachment_names(content: list[ScreenElement]) -> tuple[list[str], str]:
    """(names, method). Scoped rows first, full-label rows when no row scope exists."""
    scoped_names = _scoped_attachment_names(content)
    if scoped_names is None:
        return [], "legacy"
    if scoped_names:
        return scoped_names, "scoped"
    labelled = _labelled_row_names(content)
    return labelled, "label" if labelled else "none"


def assemble_message(elements: list[ScreenElement]) -> tuple[str, list[str]]:
    """요소 덤프에서 (본문 텍스트, 첨부파일명 목록)을 만든다. 순수 함수 — 시험 대상."""
    content = _content_elements(elements)
    text_lines = _group_lines([element for element in content if element.ctrl == "Text"])
    body = "\n".join(
        " ".join(element.text.strip() for element in line) for line in text_lines
    ).strip()
    read_names, method = _read_attachment_names(content)
    if method != "legacy":
        return body, read_names
    names: list[str] = []
    attachment_section_seen = False
    pending_fragment: tuple[int, ScreenElement] | None = None
    for line in _group_lines(content):
        if any(element.text.strip() == _ATTACHMENT_LABEL for element in line):
            attachment_section_seen = True
            pending_fragment = None
            continue  # 첨부 개수·전체 용량 머리줄은 실제 파일 행이 아니다.
        sizes = [element for element in line if _SIZE_RE.match(element.text.strip())]
        if not sizes:
            if attachment_section_seen:
                candidate = _best_attachment_name_candidate(line, 2**31 - 1)
                pending_fragment = (line[0].y, candidate) if candidate is not None else None
            continue
        size_x = min(element.x for element in sizes)
        candidate = _best_attachment_name_candidate(line, size_x)
        parts: list[str] = []
        if pending_fragment is not None:
            previous_y, previous = pending_fragment
            current_x = candidate.x if candidate is not None else previous.x
            if (
                0 < line[0].y - previous_y <= _ATTACHMENT_WRAP_GAP
                and abs(previous.x - current_x) <= _ATTACHMENT_WRAP_X_TOLERANCE
            ):
                parts.append(previous.text.strip())
        if candidate is not None:
            parts.append(candidate.text.strip())
        if parts:
            names.append(" ".join(parts))
        pending_fragment = None
    return body, names


# DUP-LAYOUT-01 — what the note says about itself, whatever the Brity window looks like. The body text
# above is joined by the position of its pieces on the screen, so another window width, zoom or
# [새 창으로 보기] gives other letters in another order (and another source_hash) for the same note.
# The pieces themselves and their order in the document do not change with the window.
_NOTE_SENT_RE = re.compile(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2})(?::\d{2})?")
_NOTE_TO_LABEL = "수신"


def note_identity(elements: list[ScreenElement]) -> dict | None:
    """{"sender", "sent", "title", "leaves"} of the note on the screen, or None when it is not told.

    Read from the elements in document order, never from their positions. The note's own head is
    told by its shape: the sent time, the label 수신 right after it, and right before it the
    sender's parts (name, school), which stand in a group of their own. The body is the one
    Document that does not hold the sent time. Only what stands in the smallest part of the
    window that holds both is the note: the title bar of a note's own window, the note list and
    the passing messages of the window are outside it. Anything unclear is None: the message is then told by
    source_hash alone, as before.
    """
    texts = [element for element in elements if element.ctrl == "Text" and element.text.strip()]
    at = next((index for index in range(1, len(texts) - 1)
               if _NOTE_SENT_RE.fullmatch(texts[index].text.strip())
               and texts[index + 1].text.strip() == _NOTE_TO_LABEL), None)
    if at is None or not texts[at].ancestors or not texts[at - 1].ancestors:
        return None
    sent = texts[at]
    documents = [element.node_id for element in elements
                 if element.ctrl == "Document" and element.node_id and element.node_id not in sent.ancestors]
    documents = [node for node in documents if any(node in element.ancestors for element in texts)]
    if len(set(documents)) != 1:
        return None
    body = documents[0]
    group = texts[at - 1].ancestors[0]
    if group == sent.ancestors[0]:
        return None
    start = at
    while start > 0 and texts[start - 1].ancestors and texts[start - 1].ancestors[0] == group:
        start -= 1
    inside = [element for element in texts if body in element.ancestors]
    chain = inside[0].ancestors[inside[0].ancestors.index(body) + 1:]
    scope = next((node for node in chain if node in sent.ancestors), "")
    if not scope:
        return None
    title = [element.text.strip() for element in texts[:start]
             if scope in element.ancestors and body not in element.ancestors]
    return {
        "sender": " ".join(element.text.strip() for element in texts[start:at]),
        "sent": _NOTE_SENT_RE.fullmatch(sent.text.strip()).group(1),
        "title": " ".join(title),
        "leaves": tuple(element.text for element in inside),
        "scope": scope,
    }


# CHATROOM-01 (owner 2026-12-03 「채팅방에서 단축키를 눌렀을때, 채팅방 전체를 다 읽을 수가 없으니까 그냥
# 안된다고 쪽지만 된다고 우측하단에 뜨게 해줘」): a group chat room is never read as a note. The room and a
# note open in the same Brity main window (same class Chrome_WidgetWin_1, title "Brity Messenger"), so the
# window itself cannot tell them apart; the room is told by what only a room shows: a day divider
# ("2026년 10월 2일 (금)") and a read count ("2명 읽음"), each a Text of its own. A note's head (sent time
# and 수신, note_identity) or the label 수신 anywhere means it is not a room. Only when every sign agrees is
# the capture refused; any doubt reads the screen as before.
_CHAT_DAY_RE = re.compile(r"\d{4}년 \d{1,2}월 \d{1,2}일 \([월화수목금토일]\)")
_CHAT_READ_RE = re.compile(r"\d+명 읽음")
CHAT_ROOM_REASON = "chat-room"
CHAT_ROOM_TEXT = "채팅방은 읽을 수 없어요. 쪽지 창에서 단축키를 눌러 주세요."


def chat_room_signal(elements: list[ScreenElement], note: dict | None) -> str:
    """Empty for a note (or any doubt), else the counts that told a chat room, for the log (no text)."""
    if note is not None:
        return ""
    texts = [element.text.strip() for element in elements if element.ctrl == "Text"]
    if any(text == _NOTE_TO_LABEL for text in texts):
        return ""
    days = sum(1 for text in texts if _CHAT_DAY_RE.fullmatch(text))
    reads = sum(1 for text in texts if _CHAT_READ_RE.fullmatch(text))
    if days < 1 or reads < 1:
        return ""
    return f"screen-chatroom refused day_dividers={days} read_counts={reads} note=none label_to=0"


_PS_SCRIPT = r"""
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace Native -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
'@
$procName = "__PROC__"
$target = [IntPtr]::Zero
$fg = [Native.Win]::GetForegroundWindow()
if ($fg -ne [IntPtr]::Zero) {
  $fgPid = [uint32]0
  [Native.Win]::GetWindowThreadProcessId($fg, [ref]$fgPid) | Out-Null
  $p = Get-Process -Id $fgPid -ErrorAction SilentlyContinue
  if ($p -and $p.ProcessName -ieq $procName) { $target = $fg }
}
if ($target -eq [IntPtr]::Zero) {
  $p = Get-Process -Name $procName -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne "" -and $_.MainWindowTitle -ne "Log in" } |
    Select-Object -First 1
  if ($p) { $target = $p.MainWindowHandle }
}
if ($target -eq [IntPtr]::Zero) { Write-Output "[]"; exit 3 }
[Native.Win]::SendMessage($target, 0x003D, [IntPtr]::Zero, [IntPtr](-4)) | Out-Null
[Native.Win]::SendMessage($target, 0x003D, [IntPtr]::Zero, [IntPtr](-25)) | Out-Null
$root = [System.Windows.Automation.AutomationElement]::FromHandle($target)
$found = $null
for ($i = 0; $i -lt 6; $i++) {
  Start-Sleep -Milliseconds 700
  $found = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  if ($found.Count -gt 30) { break }
}
$out = New-Object System.Collections.ArrayList
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$ancestorCache = @{}
$rootId = $root.GetRuntimeId() -join ':'
$ancestorCache[$rootId] = @()
function Get-ElementAncestors($element, $elementId) {
  try {
    if ($ancestorCache.ContainsKey($elementId)) { return $ancestorCache[$elementId] }
    $parents = New-Object 'System.Collections.Generic.List[string]'
    $current = $walker.GetParent($element)
    for ($depth = 0; $null -ne $current -and $depth -lt 32; $depth++) {
      $parentId = $current.GetRuntimeId() -join ':'
      if (-not $parentId) { return @() }
      $parents.Add($parentId)
      if ($ancestorCache.ContainsKey($parentId)) {
        foreach ($ancestorId in $ancestorCache[$parentId]) { $parents.Add($ancestorId) }
        $ancestorCache[$elementId] = $parents.ToArray()
        return $ancestorCache[$elementId]
      }
      $current = $walker.GetParent($current)
    }
  } catch { }
  # A missing hierarchy must not silently re-enable position-only name joining.
  return @()
}
foreach ($e in $found) {
  $n = $e.Current.Name
  if (-not $n) { continue }
  $x = -1; $y = -1; $w = 0; $h = 0
  try {
    $r = $e.Current.BoundingRectangle
    if (-not [double]::IsInfinity($r.X)) { $x = [int]$r.X; $y = [int]$r.Y; $w = [int]$r.Width; $h = [int]$r.Height }
  } catch {}
  $nodeId = ''; $ancestors = @()
  try {
    $nodeId = $e.GetRuntimeId() -join ':'
    $ancestors = @(Get-ElementAncestors $e $nodeId)
  } catch { }
  [void]$out.Add(@{ text = $n; ctrl = ($e.Current.ControlType.ProgrammaticName -replace 'ControlType\.', ''); x = $x; y = $y; w = $w; h = $h; aid = [string]$e.Current.AutomationId; node_id = $nodeId; ancestors = $ancestors })
}
# BRITY-FORMAT-01: the message body's own formatting, read leaf by leaf in tree order.
# Read only (no input, no scroll). Any doubt gives state=fallback and the capture goes on as before.
$fmt = @{ state = 'fallback'; reason = 'no-document' }
try {
  # A later read of the same capture skips this walk; the first read's result is reused.
  if (-not __FORMAT__) { throw 'skipped' }
  $fsw = [Diagnostics.Stopwatch]::StartNew()
  $TP = [System.Windows.Automation.TextPattern]
  $CT = [System.Windows.Automation.ControlType]
  $docCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $CT::Document)
  $docs = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $docCond)
  $bodyDoc = $null; $bodyDocs = 0; $provider = $null; $providerId = ''
  foreach ($d in $docs) {
    if ($null -eq $provider) {
      $pat = $null
      if ($d.TryGetCurrentPattern($TP::Pattern, [ref]$pat)) { $provider = $pat; $providerId = $d.GetRuntimeId() -join ':' }
    }
    if ([string]$d.Current.ClassName -like '*directMessageBodyInnerHTMLBox*') { $bodyDoc = $d; $bodyDocs++ }
  }
  if ($bodyDocs -gt 1) { $fmt.reason = 'many-documents' }
  elseif ($null -ne $bodyDoc -and $null -eq $provider) { $fmt.reason = 'no-textpattern' }
  elseif ($null -ne $bodyDoc) {
    $bodyId = $bodyDoc.GetRuntimeId() -join ':'
    if ($bodyId -eq $providerId) { $bodyRange = $provider.DocumentRange } else { $bodyRange = $provider.RangeFromChild($bodyDoc) }
    $fmtRuns = New-Object System.Collections.ArrayList
    $ftb = New-Object System.Collections.ArrayList
    $fs = @{ para = 0; open = $false; href = ''; table = $null; row = -1; inRow = $false; inCell = $false; tablesOk = $true; cells = 0 }
    $fmtAttrs = @{ c = $TP::ForegroundColorAttribute; b = $TP::BackgroundColorAttribute; s = $TP::FontSizeAttribute; w = $TP::FontWeightAttribute; u = $TP::UnderlineStyleAttribute; f = $TP::FontNameAttribute }
    # BRITY-TABLE-01: the body's elements are read in one cached request (raw view) and walked from
    # the cache; only the text attributes of each leaf are asked one by one (the walk element by
    # element took most of the 3 s). Table rows, cells and spans come from the same walk, a link's
    # address from its Value. When the request with the table values fails, the body is read once
    # more without them (formatting as before, no tables). Read only. No function is called per
    # element: a function call costs more here than the cached read itself.
    $AEP = [System.Windows.Automation.AutomationElement]
    $GI = [System.Windows.Automation.GridItemPattern]; $GP = [System.Windows.Automation.GridPattern]
    $pRs = $GI::RowSpanProperty; $pCs = $GI::ColumnSpanProperty; $pGr = $GP::RowCountProperty; $pGc = $GP::ColumnCountProperty
    $pV = [System.Windows.Automation.ValuePattern]::ValueProperty; $pK = $AEP::ClassNameProperty; $pR = $AEP::BoundingRectangleProperty
    $ft = $null
    foreach ($extra in @($true, $false)) {
      try {
        $fq = New-Object System.Windows.Automation.CacheRequest
        $fq.TreeScope = [System.Windows.Automation.TreeScope]::Subtree
        $fq.TreeFilter = [System.Windows.Automation.Automation]::RawViewCondition
        $fq.Add($AEP::ControlTypeProperty); $fq.Add($AEP::NameProperty)
        if ($extra) { foreach ($fpp in @($pRs, $pCs, $pGr, $pGc, $pV, $pK, $pR)) { $fq.Add($fpp) } }
        $ft = $bodyDoc.GetUpdatedCache($fq)
        $fs.tablesOk = $extra
        break
      } catch { $ft = $null }
    }
    function Add-FormatNodes($kids) {
      foreach ($child in $kids) {
        if ($fsw.ElapsedMilliseconds -gt 3000) { throw 'timeout' }
        if ($fmtRuns.Count -ge 3000) { throw 'too-long' }
        $type = $child.Cached.ControlType
        $grand = $child.CachedChildren
        $hasChild = $grand.Count -gt 0
        if (-not $hasChild -and $type -eq $CT::Text) {
          $run = @{ p = $fs.para; t = [string]$child.Cached.Name }
          if ($fs.href) { $run.h = $fs.href }
          if ($fs.inCell) { try { $q = $child.GetCachedPropertyValue($pR, $true); if ($q.Width -gt 0) { $run.x = [int]$q.X; $run.r = [int]$q.Right } } catch {} }
          $range = $provider.RangeFromChild($child)
          foreach ($key in $fmtAttrs.Keys) {
            $value = $range.GetAttributeValue($fmtAttrs[$key])
            if ([object]::ReferenceEquals($value, $TP::MixedAttributeValue) -or [object]::ReferenceEquals($value, $AEP::NotSupported)) { continue }
            if ($key -eq 'f') { $run[$key] = [string]$value } elseif ($key -eq 's') { $run[$key] = [double]$value } else { $run[$key] = [int]$value }
          }
          [void]$fmtRuns.Add($run); $fs.open = $true
          continue
        }
        # Table bookkeeping never changes the paragraph numbering below and never fails the read.
        $tr = $null; $cr = $null; $rowWas = $null
        if ($fs.tablesOk -and $type -ne $CT::Hyperlink -and $type -ne $CT::Text -and ($null -ne $fs.table -or ($hasChild -and $type -eq $CT::Table))) {
          try {
            if ($null -eq $fs.table) {
              if (([string]$child.GetCachedPropertyValue($pK)) -notlike 'cui-div*') {
                $rows = $child.GetCachedPropertyValue($pGr, $true); $cols = $child.GetCachedPropertyValue($pGc, $true)
                $tr = @{ rows = $(if ($rows -is [int]) { $rows } else { -1 }); cols = $(if ($cols -is [int]) { $cols } else { -1 }); cells = (New-Object System.Collections.ArrayList) }
                $fs.table = $tr; $fs.row = -1; $fs.inRow = $false; $fs.inCell = $false
              }
            } elseif (-not $fs.inCell) {
              $rs = $child.GetCachedPropertyValue($pRs, $true); $cs = $child.GetCachedPropertyValue($pCs, $true)
              $isCell = $rs -is [int]
              $isRow = $false
              if (-not $isCell -and $hasChild) {
                foreach ($kid in $grand) { if ($kid.GetCachedPropertyValue($pRs, $true) -is [int]) { $isRow = $true; break } }
                if (-not $isRow -and -not $fs.inRow -and $type -eq $CT::DataItem) { $isRow = $true }
              }
              if (-not $isCell -and -not $isRow -and $hasChild -and $fs.inRow) { $isCell = $true; $rs = 0; $cs = 0 }
              if ($isCell) {
                if ($fs.cells -ge 4000) { throw 'cells' }
                $fs.cells++
                if ($fs.row -lt 0) { $fs.row = 0 }
                $x = -1; $y = -1; $w = 0; $h = 0
                $rect = $child.GetCachedPropertyValue($pR, $true)
                if ($rect -is [System.Windows.Rect] -and -not $rect.IsEmpty -and -not [double]::IsInfinity($rect.X)) { $x = [int]$rect.X; $y = [int]$rect.Y; $w = [int]$rect.Width; $h = [int]$rect.Height }
                $cr = @{ row = $fs.row; rs = [int]$rs; cs = $(if ($cs -is [int]) { $cs } else { 0 }); x = $x; y = $y; w = $w; h = $h }
                $fs.inCell = $true
              } elseif ($hasChild) {
                $rowWas = $fs.inRow
                if ($isRow) { $fs.row++; $fs.inRow = $true } else { $fs.inRow = $false }
              }
            }
          } catch { $fs.tablesOk = $false; $tr = $null; $cr = $null }
        }
        if ($null -ne $cr) {
          if ($fs.open) { $fs.para++; $fs.open = $false }
          $cr.p0 = $fs.para
        }
        if ($hasChild -and ($type -eq $CT::Hyperlink -or $type -eq $CT::Text)) {
          $hrefWas = $fs.href
          if ($type -eq $CT::Hyperlink -and $fs.tablesOk) {
            $link = $null
            try { $link = $child.GetCachedPropertyValue($pV, $true) } catch { $link = $null }
            if ($link -is [string] -and $link.Length -le 2000 -and $link -match '^https?://') { $fs.href = $link }
          }
          Add-FormatNodes $grand
          $fs.href = $hrefWas
        } elseif ($hasChild) {
          if ($fs.open) { $fs.para++; $fs.open = $false }
          Add-FormatNodes $grand
          if ($fs.open) { $fs.para++; $fs.open = $false }
        } elseif ($type -eq $CT::Group) {
          if ($fs.open) { $fs.para++; $fs.open = $false }
          $fs.para++
        }
        if ($null -ne $cr) {
          if ($fs.open) { $fs.para++; $fs.open = $false }
          $last = $fs.para - 1
          if ($last -lt $cr.p0) { $cr.p0 = -1; $last = -1 }
          if ($null -ne $fs.table) {
            [void]$fs.table.cells.Add([int[]]@($cr.row, $cr.rs, $cr.cs, $cr.x, $cr.y, $cr.w, $cr.h, $cr.p0, $last))
          }
          $fs.inCell = $false
        }
        if ($null -ne $rowWas) { $fs.inRow = $rowWas }
        if ($null -ne $tr) {
          if ($tr.cells.Count -gt 0) { [void]$ftb.Add($tr) }
          $fs.table = $null; $fs.inRow = $false; $fs.inCell = $false
        }
      }
    }
    if ($null -eq $ft) { throw 'no-cache' }
    Add-FormatNodes $ft.CachedChildren
    if ($fs.open) { $fs.para++ }
    # U+FFFC stands in the range text for an object with no text of its own (Brity's closing
    # cui-div frame, a picture): it is no letter of the body, so it is left out on both sides.
    $objectChar = [string][char]0xFFFC
    $leafText = ((($fmtRuns | ForEach-Object { $_.t }) -join '') -replace '\s+', '').Replace($objectChar, '')
    $rangeText = (([string]$bodyRange.GetText(-1)) -replace '\s+', '').Replace($objectChar, '')
    if ($fmtRuns.Count -eq 0) { $fmt.reason = 'empty' }
    elseif ($leafText -cne $rangeText) { $fmt.reason = 'mismatch' }
    else {
      $fmt = @{ state = 'ok'; doc = $bodyId; paras = $fs.para; runs = @($fmtRuns) }
      if ($fs.tablesOk) { $fmt.tables = @($ftb) }
    }
  }
  $fmt.ms = [int]$fsw.ElapsedMilliseconds
} catch {
  $why = [string]$_.Exception.Message
  if ($why -ne 'timeout' -and $why -ne 'too-long' -and $why -ne 'skipped') { $why = 'error' }
  $fmt = @{ state = 'fallback'; reason = $why }
}
[void]$out.Add(@{ tm_format = $fmt })
Write-Output (ConvertTo-Json -InputObject @($out) -Compress -Depth 8)
"""

# BRITY-FORMAT-01 — the body's formatting for the 원문 tab and print only.
# It never feeds the body text used for analysis or source_hash (C7).
_FORMAT_FONT_RE = re.compile(r"^[0-9A-Za-z가-힣 _-]{1,40}$")
_FORMAT_MAX_RUNS = 3000


def _format_color(value) -> str:
    """UIA gives a COLORREF (0x00BBGGRR). Anything else is no colour."""
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 0xFFFFFF:
        return ""
    return f"#{value & 0xFF:02x}{(value >> 8) & 0xFF:02x}{(value >> 16) & 0xFF:02x}"


def _format_run(text: str, item: dict) -> dict:
    run: dict = {"text": text}
    color = _format_color(item.get("c"))
    background = _format_color(item.get("b"))
    # White letters with no or a white background cannot be seen on the white page: default colour.
    if color == "#ffffff" and background in ("", "#ffffff"):
        color = ""
    if color and color != "#000000":
        run["color"] = color
    if background and background != "#ffffff":
        run["background"] = background
    size = item.get("s")
    if isinstance(size, (int, float)) and not isinstance(size, bool) and 6 <= size <= 40:
        run["size_pt"] = round(float(size), 1)
    weight = item.get("w")
    if isinstance(weight, int) and not isinstance(weight, bool) and weight >= 600:
        run["bold"] = True
    underline = item.get("u")
    if isinstance(underline, int) and not isinstance(underline, bool) and underline > 0:
        run["underline"] = True
    font = item.get("f")
    if isinstance(font, str) and _FORMAT_FONT_RE.fullmatch(font):
        run["font"] = font
    href = format_href(item.get("h"))
    if href:
        run["href"] = href
    return run


def format_href(value) -> str:
    """A link's address as it may be stored and shown: a whole http(s) address, else ""."""
    if not isinstance(value, str) or not 10 <= len(value) <= 2000 or re.search(r"[\s<>\"'`\\\x00-\x1f]", value):
        return ""
    try:
        parts = urlsplit(value)
    except ValueError:
        return ""
    return value if parts.scheme in ("http", "https") and parts.hostname else ""


# BRITY-TABLE-01 — the tables of the body, from the collector's rows, cells and spans.
_TABLE_MAX = 60
_TABLE_MAX_ROWS = 400
_TABLE_MAX_COLS = 40
_TABLE_X_TOLERANCE = 2   # px: neighbouring cells share a border line


def _edge_groups(values: list[int]) -> list[int]:
    """Sorted edge positions, values within the tolerance of the one before counted as one."""
    edges: list[int] = []
    for value in sorted(set(values)):
        if not edges or value - edges[-1] > _TABLE_X_TOLERANCE:
            edges.append(value)
    return edges


def _edge_index(edges: list[int], value: int) -> int:
    return max(index for index, edge in enumerate(edges) if edge <= value + _TABLE_X_TOLERANCE)


def _grid_from_spans(cells: list[dict], grid_rows: int, grid_cols: int) -> list[dict] | None:
    """Column of every cell by filling the rows in order with the cells' own spans.

    Brity's GridItem.Column is wrong after a merged cell (measured 2026-11-25), so it is never
    read. None when a span is missing, the result does not match the Grid counts, or the cells'
    left edges do not agree with the columns found (then the rectangles decide).
    """
    if any(cell["rs"] < 1 or cell["cs"] < 1 for cell in cells):
        return None
    taken: set[tuple[int, int]] = set()
    placed, column, row_now = [], 0, -1
    for cell in cells:
        if cell["row"] != row_now:
            row_now, column = cell["row"], 0
        while (row_now, column) in taken:
            column += 1
        if column + cell["cs"] > _TABLE_MAX_COLS:
            return None
        for r in range(row_now, row_now + cell["rs"]):
            for c in range(column, column + cell["cs"]):
                if (r, c) in taken:
                    return None
                taken.add((r, c))
        placed.append({**cell, "r": row_now, "c": column})
        column += cell["cs"]
    rows = max(cell["r"] + cell["rs"] for cell in placed)
    cols = max(cell["c"] + cell["cs"] for cell in placed)
    if (grid_rows > 0 and grid_rows != rows) or (grid_cols > 0 and grid_cols != cols):
        return None
    lefts: dict[int, list[int]] = {}
    for cell in placed:
        if cell["x"] >= 0 and cell["w"] > 0:
            lefts.setdefault(cell["c"], []).append(cell["x"])
    before = None
    for column in sorted(lefts):
        if max(lefts[column]) - min(lefts[column]) > _TABLE_X_TOLERANCE:
            return None
        if before is not None and min(lefts[column]) - before <= _TABLE_X_TOLERANCE:
            return None
        before = max(lefts[column])
    return placed


def _grid_from_rects(cells: list[dict]) -> list[dict] | None:
    """Rows, columns and spans from the cells' rectangles alone: a left edge is a column line,
    a top edge a row line, and a cell covers the lines inside it. None when a cell has no
    rectangle or two cells would take the same place."""
    if any(cell["x"] < 0 or cell["w"] <= 0 or cell["h"] <= 0 for cell in cells):
        return None
    xs = _edge_groups([cell["x"] for cell in cells])
    ys = _edge_groups([cell["y"] for cell in cells])
    if len(xs) > _TABLE_MAX_COLS or len(ys) > _TABLE_MAX_ROWS:
        return None
    taken: set[tuple[int, int]] = set()
    placed = []
    for cell in cells:
        r, c = _edge_index(ys, cell["y"]), _edge_index(xs, cell["x"])
        rs = sum(1 for edge in ys[r:] if edge < cell["y"] + cell["h"] - 2 * _TABLE_X_TOLERANCE) or 1
        cs = sum(1 for edge in xs[c:] if edge < cell["x"] + cell["w"] - 2 * _TABLE_X_TOLERANCE) or 1
        for row in range(r, r + rs):
            for column in range(c, c + cs):
                if (row, column) in taken:
                    return None
                taken.add((row, column))
        placed.append({**cell, "r": r, "c": c, "rs": rs, "cs": cs})
    return placed


def _cell_look(paragraphs: list[list[dict]], first: int, last: int) -> tuple[str, bool]:
    """(the one background colour of the cell's text or "", whether all its text is bold)."""
    runs = [run for paragraph in paragraphs[first:last + 1] for run in paragraph]
    seen = [run for run in runs if run["text"].strip()] or runs
    colours = {run.get("background", "") for run in seen}
    background = colours.pop() if len(colours) == 1 else ""
    bold = bool(seen) and any(run["text"].strip() for run in seen) and all(run.get("bold") is True for run in seen)
    return background, bold


_CENTRE_PAD_MAX = 14     # px: the widest cell padding taken for a left-aligned cell's own
_CENTRE_GAP_MORE = 4     # px: a centred text starts at least this much further in than that


def _centred_cells(cells: list[dict], edges: dict[int, tuple[int, int]]) -> set[int]:
    """Which cells (by position in the list) hold text set in the middle of the cell.

    `edges`: for every collector paragraph with text, its left and right end on the screen. A cell is
    centred when the space left and right of its text is the same and clearly more than the space
    before the text of the table's other cells. A text that fills its cell, or that cannot be told,
    stays as it was (no alignment). Nothing is asked of the screen for this.
    """
    gaps: dict[int, tuple[int, int, int]] = {}
    for index, cell in enumerate(cells):
        ends = [edges[p] for p in range(cell["p0"], cell["p1"] + 1) if p in edges] if cell["p0"] >= 0 else []
        if not ends or cell["x"] < 0 or cell["w"] <= 0:
            continue
        left = min(end[0] for end in ends) - cell["x"]
        right = cell["x"] + cell["w"] - max(end[1] for end in ends)
        if left >= 0 and right >= 0:
            gaps[index] = (left, right, cell["w"])
    if not gaps:
        return set()
    pad = min(min(left for left, _right, _width in gaps.values()), _CENTRE_PAD_MAX)
    return {index for index, (left, right, width) in gaps.items()
            if min(left, right) >= pad + _CENTRE_GAP_MORE and abs(left - right) <= max(3, min(8, width * 0.04))}


def _format_tables(found, spans: list[tuple[int, int]], paragraphs: list[list[dict]],
                   edges: dict[int, tuple[int, int]] | None = None) -> tuple[list[dict], str]:
    """(tables for the record, how they were told) from the collector's tables.

    `spans`: for every collector paragraph number, the first and last final paragraph it
    became. A table that cannot be told (no spans and no rectangles, cells that overlap,
    paragraphs of the table outside every cell) is left out: its text stays plain paragraphs,
    as before. A table without any text is Brity's own frame or an empty box and is left out.
    `edges`: where each collector paragraph's text starts and ends on the screen (_centred_cells).
    """
    tables: list[dict] = []
    how = {"spans": 0, "rects": 0, "none": 0}
    floor = 0
    for raw in (found if isinstance(found, list) else [])[:_TABLE_MAX]:
        cells = []
        rows_seen: dict[int, int] = {}
        try:
            for item in raw["cells"]:
                row, rs, cs, x, y, w, h, p0, p1 = (int(value) for value in item)
                first, last = -1, -1
                if 0 <= p0 <= p1 < len(spans):
                    first, last = spans[p0][0], spans[p1][1]
                cells.append({"row": rows_seen.setdefault(row, len(rows_seen)), "rs": rs, "cs": cs,
                              "x": x, "y": y, "w": w, "h": h, "first": first, "last": last, "p0": p0, "p1": p1})
            grid_rows, grid_cols = int(raw.get("rows", -1)), int(raw.get("cols", -1))
        except (KeyError, TypeError, ValueError):
            how["none"] += 1
            continue
        held = [cell for cell in cells if cell["first"] != -1]
        if not held or not any(run["text"].strip() for cell in held
                               for paragraph in paragraphs[cell["first"]:cell["last"] + 1] for run in paragraph):
            continue
        placed = _grid_from_spans(cells, grid_rows, grid_cols)
        method = "spans"
        if placed is None:
            placed, method = _grid_from_rects(cells), "rects"
        start, end = min(cell["first"] for cell in held), max(cell["last"] for cell in held)
        covered = sorted((cell["first"], cell["last"]) for cell in held)
        whole = (all(a[1] < b[0] for a, b in zip(covered, covered[1:]))
                 and sum(b - a + 1 for a, b in covered) == end - start + 1)
        if placed is None or not whole or start < floor:
            how["none"] += 1
            continue
        floor = end + 1
        try:
            for index in _centred_cells(placed, edges or {}):
                placed[index]["align"] = "center"
        except Exception:  # noqa: BLE001 - the alignment is optional and never drops a table
            pass
        rows = max(cell["r"] + cell["rs"] for cell in placed)
        cols = max(cell["c"] + cell["cs"] for cell in placed)
        out, header_like = [], {}
        for cell in sorted(placed, key=lambda cell: (cell["r"], cell["c"])):
            made = {"r": cell["r"], "c": cell["c"], "rs": cell["rs"], "cs": cell["cs"]}
            background, bold = "", False
            if cell["first"] != -1:
                made["paras"] = [cell["first"], cell["last"]]
                background, bold = _cell_look(paragraphs, cell["first"], cell["last"])
            if background:
                made["bg"] = background
            if cell.get("align") == "center":
                made["align"] = "center"
            header_like.setdefault(cell["r"], []).append(bool(background) and bold)
            out.append(made)
        # Header rows: the first rows whose every cell is bold on a shaded ground, grown over a
        # header cell that spans further down (a two-level header). Never the whole table.
        header = 0
        while header < rows and header_like.get(header) and all(header_like[header]):
            header += 1
        if header:
            reach = max(cell["r"] + cell["rs"] for cell in out if cell["r"] < header)
            if reach > header and all(header_like.get(row) and all(header_like[row]) for row in range(header, reach)):
                header = reach
        if header >= rows or any(cell["r"] < header < cell["r"] + cell["rs"] for cell in out):
            header = 0
        tables.append({"rows": rows, "cols": cols, "header_rows": header, "cells": out})
        how[method] += 1
    return tables, " ".join(f"{key}={value}" for key, value in how.items() if value)


_STORED_COLOR_RE = re.compile(r"^#[0-9a-f]{6}$")


def stored_tables(saved, count: int) -> list[dict]:
    """The saved tables of the body (BRITY-TABLE-01), checked value by value: [{rows, cols,
    header_rows, first, last, cells: [{r, c, rs, cs, bg?, paras?}]}], `first`/`last` being the
    table's paragraphs. A table that does not fit the paragraphs (cells that overlap, a cell
    outside the grid, paragraphs of the table in no cell) is left out: its paragraphs are then
    drawn one under another, as a record without tables is. Tables are kept in body order."""
    def whole(value, low, high):
        return isinstance(value, int) and not isinstance(value, bool) and low <= value <= high

    out, floor = [], 0
    for table in saved if isinstance(saved, list) else []:
        if not isinstance(table, dict) or not isinstance(table.get("cells"), list):
            continue
        rows, cols, header = table.get("rows"), table.get("cols"), table.get("header_rows", 0)
        if not (whole(rows, 1, 400) and whole(cols, 1, 40) and whole(header, 0, rows - 1) and len(table["cells"]) <= rows * cols):
            continue
        cells, taken, ranges, good = [], set(), [], True
        for cell in table["cells"]:
            if not isinstance(cell, dict):
                good = False
                break
            r, c, rs, cs = cell.get("r"), cell.get("c"), cell.get("rs", 1), cell.get("cs", 1)
            if not (whole(r, 0, rows - 1) and whole(c, 0, cols - 1) and whole(rs, 1, rows - r) and whole(cs, 1, cols - c)):
                good = False
                break
            place = {(row, column) for row in range(r, r + rs) for column in range(c, c + cs)}
            if place & taken:
                good = False
                break
            taken |= place
            made = {"r": r, "c": c, "rs": rs, "cs": cs}
            if isinstance(cell.get("bg"), str) and _STORED_COLOR_RE.fullmatch(cell["bg"]):
                made["bg"] = cell["bg"]
            if cell.get("align") == "center":   # optional; a record made before it has none
                made["align"] = "center"
            paras = cell.get("paras")
            if paras is not None:
                if not (isinstance(paras, list) and len(paras) == 2 and whole(paras[0], 0, count - 1) and whole(paras[1], paras[0], count - 1)):
                    good = False
                    break
                made["paras"] = [paras[0], paras[1]]
                ranges.append((paras[0], paras[1]))
            cells.append(made)
        ranges.sort()
        if (not good or not ranges or ranges[0][0] < floor
                or any(a[1] >= b[0] for a, b in zip(ranges, ranges[1:]))
                or sum(b - a + 1 for a, b in ranges) != ranges[-1][1] - ranges[0][0] + 1):
            continue
        floor = ranges[-1][1] + 1
        out.append({"rows": rows, "cols": cols, "header_rows": header, "first": ranges[0][0], "last": ranges[-1][1],
                    "cells": sorted(cells, key=lambda cell: (cell["r"], cell["c"]))})
    return out


def parse_format(raw: str) -> tuple[list[list[dict]] | None, str, str]:
    """(paragraphs or None, body Document id, log line) from the collector's tm_format item."""
    paragraphs, doc, line, _tables = parse_format_tables(raw)
    return paragraphs, doc, line


def parse_format_tables(raw: str) -> tuple[list[list[dict]] | None, str, str, list[dict]]:
    """(paragraphs or None, body Document id, log line, tables) from the collector's tm_format item.

    A paragraph is a list of runs; an empty list is an empty line. A line break
    inside a leaf starts a new paragraph, and one at the very end of a block does
    not add a line. The log line carries counts only. `tables` (BRITY-TABLE-01) is
    [] when none was read or none could be told; a failure there never drops the paragraphs.
    """
    try:
        data = json.loads(raw)
    except ValueError:
        return None, "", "", []
    found = None
    for item in data if isinstance(data, list) else []:
        if isinstance(item, dict) and isinstance(item.get("tm_format"), dict):
            found = item["tm_format"]
    if found is None:
        return None, "", "", []
    ms = found.get("ms") if isinstance(found.get("ms"), int) else "?"
    if found.get("state") != "ok":
        reason = str(found.get("reason") or "")
        reason = reason if re.fullmatch(r"[a-z-]{1,24}", reason) else "unknown"
        return None, "", f"screen-format state=fallback reason={reason} ms={ms}", []
    runs, count = found.get("runs"), found.get("paras")
    shape_failure = f"screen-format state=fallback reason=shape ms={ms}"
    if (
        not isinstance(runs, list) or not runs or len(runs) > _FORMAT_MAX_RUNS
        or isinstance(count, bool) or not isinstance(count, int)
        or not 0 < count <= 2 * _FORMAT_MAX_RUNS
    ):
        return None, "", shape_failure, []
    blocks: list[list[dict]] = [[] for _ in range(count)]
    edges: dict[int, tuple[int, int]] = {}   # where a paragraph's text in a table cell starts and ends (px)
    for item in runs:
        index = item.get("p") if isinstance(item, dict) else None
        if (
            isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < count
            or not isinstance(item.get("t"), str)
        ):
            return None, "", shape_failure, []
        blocks[index].append(item)
        left, right = item.get("x"), item.get("r")
        if type(left) is int and type(right) is int and left < right and item["t"].strip():
            was = edges.get(index, (left, right))
            edges[index] = (min(was[0], left), max(was[1], right))
    paragraphs: list[list[dict]] = []
    spans: list[tuple[int, int]] = []   # collector paragraph -> (first, last) final paragraph
    for block in blocks:
        lines: list[list[dict]] = [[]]
        for item in block:
            pieces = item["t"].replace("\r\n", "\n").replace("\r", "\n").split("\n")
            for at, piece in enumerate(pieces):
                if at:
                    lines.append([])
                if piece:
                    lines[-1].append(_format_run(piece, item))
        if len(lines) > 1 and not lines[-1]:
            lines.pop()
        spans.append((len(paragraphs), len(paragraphs) + len(lines) - 1))
        paragraphs.extend(lines)
    tables, how = [], ""
    if "tables" in found:
        try:
            tables, how = _format_tables(found.get("tables"), spans, paragraphs, edges)
        except Exception:  # noqa: BLE001 - table structure is optional and never fails the formatting
            tables, how = [], "error=1"
        how = f" tables={len(tables)}" + (f" ({how})" if how else "")
    links = sum(1 for paragraph in paragraphs for run in paragraph if run.get("href"))
    return paragraphs, str(found.get("doc") or ""), (
        f"screen-format state=ok runs={len(runs)} paras={len(paragraphs)} ms={ms}{how} links={links}"
    ), tables


def _format_head(elements: list[ScreenElement], doc: str) -> str | None:
    """Old-style text of everything outside the body Document (title, sender, time, file rows).

    None when no Text can be placed inside the body: the two parts cannot be told apart.
    The title bar of a note's own window is no line of the note (DUP-LAYOUT-01).
    """
    if not doc:
        return None
    texts = [element for element in _content_elements(elements) if element.ctrl == "Text"]
    outside = [
        element for element in texts
        if doc != element.node_id and doc not in element.ancestors
    ]
    if len(outside) == len(texts):
        return None
    scope = (note_identity(elements) or {}).get("scope")
    if scope:
        outside = [element for element in outside if scope in element.ancestors]
    return "\n".join(
        " ".join(element.text.strip() for element in line) for line in _group_lines(outside)
    ).strip()


def _formatted_body(raw: str, elements: list[ScreenElement]) -> tuple[dict | None, str]:
    paragraphs, doc, line, tables = parse_format_tables(raw)
    if paragraphs is None:
        return None, line
    head = _format_head(elements, doc)
    if head is None:
        return None, "screen-format state=fallback reason=no-body-elements"
    made = {"head": head, "paragraphs": paragraphs}
    if tables:
        # BRITY-TABLE-01: an optional field. A reader that does not know it shows the same
        # paragraphs one under another, as before.
        made["tables"] = tables
    return made, line


_MIN_BODY_CHARS = 10
_BRITY_PROCESS_NAME = "BrityMessenger"


@dataclass
class ScreenCapture:
    ok: bool
    reason: str
    body: str
    attachments: list[str]
    attempt_count: int = 1
    # `총 N` on the screen and how many file names were read.
    attachment_expected: int | None = None
    attachment_read: int | None = None
    # Counts only (no file names, no message text) for the bridge log.
    diagnostic: str = ""
    # BRITY-FORMAT-01: {"head", "paragraphs"} for the 원문 tab and print, or None (text only, as before).
    formatted: dict | None = None
    format_diagnostic: str = ""
    # DUP-LAYOUT-01: note_identity() of the read the body came from, or None.
    note: dict | None = None


def _attachment_diagnostic(
    elements: list[ScreenElement], names: list[str], expected: int | None
) -> str:
    content = _content_elements(elements)
    _names, method = _read_attachment_names(content)
    sizes = sum(1 for element in content if _SIZE_RE.fullmatch(element.text.strip()))
    return (
        f"screen-attachments method={method} read={len(names)} "
        f"expected={'?' if expected is None else expected} sizes={sizes}"
    )


def _compact_script(script: str) -> str:
    """The script without indentation, empty lines and comment lines.

    BRITY-TABLE-01: Windows takes at most 32,767 characters on one command line, and the script
    goes there as base64 of UTF-16 (2.67 characters per character). No line of the script depends
    on its indentation, and the one here-string holds no line that starts with "#".
    """
    lines = (line.strip() for line in script.splitlines())
    return "\n".join(line for line in lines if line and not line.startswith("#"))


def _default_ps_runner(script: str, timeout: float) -> tuple[int, str]:
    encoded = base64.b64encode(_compact_script(script).encode("utf-16-le")).decode("ascii")
    return process_win.run_captured(
        ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
         "-EncodedCommand", encoded],
        timeout=timeout,
    )


def capture_brity_text(runner=None, timeout: float = 20.0) -> ScreenCapture:
    runner = runner or _default_ps_runner
    base_script = _PS_SCRIPT.replace("__PROC__", _BRITY_PROCESS_NAME)
    # BRITY-FORMAT-01: the formatting walk runs once per body text, not once per read.
    # A format is used only with the body of the read that collected it (that read
    # checked leaf text == body text); a final body no read collected for gets none.
    formats: dict[str, tuple[dict | None, str]] = {}
    last_body: str | None = None
    no_attachment: ScreenCapture | None = None
    attachment_failure: ScreenCapture | None = None
    last_failure = ScreenCapture(False, "화면 요소를 받지 못했습니다", "", [])

    for _attempt in range(_CAPTURE_ATTEMPTS):
        attempt_count = _attempt + 1
        collect_format = last_body is None or last_body not in formats
        script = base_script.replace("__FORMAT__", "$true" if collect_format else "$false")
        try:
            code, output = runner(script, timeout)
        except (OSError, subprocess.TimeoutExpired) as error:
            last_failure = ScreenCapture(
                False, f"화면 읽기 실행 실패: {error}", "", [], attempt_count
            )
            continue
        if code == 3:
            return ScreenCapture(
                False, "로그인된 Brity 창을 찾지 못했습니다", "", [], attempt_count
            )
        if code != 0:
            last_failure = ScreenCapture(
                False,
                f"화면 읽기 도구가 실패했습니다(코드 {code})",
                "",
                [],
                attempt_count,
            )
            continue
        start, end = output.find("["), output.rfind("]")
        if start == -1 or end <= start:
            last_failure = ScreenCapture(
                False, "화면 요소를 받지 못했습니다", "", [], attempt_count
            )
            continue
        elements = parse_elements(output[start : end + 1])
        body, names = assemble_message(elements)
        if collect_format:
            try:
                formats[body] = _formatted_body(output[start : end + 1], elements)
            except Exception:  # noqa: BLE001 - formatting is optional and never fails a capture
                formats[body] = (None, "screen-format state=fallback reason=parse")
        last_body = body
        try:
            note = note_identity(elements)
        except Exception:  # noqa: BLE001 - it only helps to tell a known note and never fails a capture
            note = None
        try:
            chat_signal = chat_room_signal(elements, note)
        except Exception:  # noqa: BLE001 - a doubt reads the screen as before (CHATROOM-01)
            chat_signal = ""
        if chat_signal:
            return ScreenCapture(
                False, CHAT_ROOM_REASON, "", [], attempt_count, diagnostic=chat_signal,
            )
        formatted, format_line = formats.get(
            body, (None, "screen-format state=fallback reason=body-changed")
        )
        if len(body) < _MIN_BODY_CHARS:
            last_failure = ScreenCapture(
                False, "읽은 내용이 너무 짧습니다", "", [], attempt_count
            )
            continue
        if _has_attachment_evidence(elements):
            expected_count = _attachment_expected_count(elements)
            names_complete = bool(names)
            if expected_count is not None:
                names_complete = len(names) == expected_count
            diagnostic = _attachment_diagnostic(elements, names, expected_count)
            if names_complete:
                return ScreenCapture(
                    True, "", body, names, attempt_count, expected_count, len(names), diagnostic,
                    formatted, format_line, note,
                )
            # Only an exact `총 N` match registers; a partial list is never guessed (C7).
            attachment_failure = ScreenCapture(
                False, "첨부파일 이름을 읽지 못했습니다", body, [], attempt_count,
                expected_count, len(names), diagnostic,
            )
            continue
        candidate = ScreenCapture(
            True, "", body, [], attempt_count, formatted=formatted, format_diagnostic=format_line, note=note
        )
        if no_attachment is None or len(candidate.body) > len(no_attachment.body):
            no_attachment = candidate

    # 한 번이라도 첨부 흔적을 봤다면, 다른 읽기에서 잠깐 사라졌어도 본문만 등록하지 않는다.
    if attachment_failure is not None:
        attachment_failure.attempt_count = attempt_count
        return attachment_failure
    if no_attachment is not None:
        return no_attachment
    return last_failure


def capture_failure_message(reason: str) -> str:
    """실패 이유에 맞춰 사용자가 바로 다시 시도할 수 있게 안내한다."""
    if "찾지 못" in reason:
        return "브리티 메신저를 열고 읽을 대화방을 띄운 뒤 단축키를 다시 눌러 주세요."
    if "첨부파일 이름" in reason:
        # Rows below the 5-row attachment box are read too (BRITY-ATT-ROWS-01),
        # so asking the teacher to show every row cannot help.
        return ATTACHMENT_NAME_RETRY
    if "너무 짧" in reason or "요소를 받지 못" in reason:
        return "읽을 메시지가 화면에 보이게 한 뒤 단축키를 다시 눌러 주세요."
    return (
        "브리티 대화방과 메시지를 바꾸지 말고 단축키를 다시 눌러 주세요. "
        "다른 프로그램을 앞으로 띄우는 것은 괜찮아요."
    )


def fingerprint_record(capture: ScreenCapture, attachment_paths: tuple[Path, ...]) -> MessageRecord | None:
    """build_screen_record() without the text of any attachment: the same source_hash, for a look at
    whether this message is already completed. Never analysed, and never saved as a new message."""
    bundle = attach_read.fingerprint_bundle(attachment_paths)
    return None if bundle is None else _screen_record(capture, bundle)


def build_screen_record(
    capture: ScreenCapture,
    download_dir: Path,
    attachment_paths: tuple[Path, ...] | None = None,
) -> tuple[MessageRecord, str]:
    """캡처 결과를 본문과 읽을 수 있는 첨부 묶음이 포함된 기록으로 만든다."""
    if attachment_paths is None:
        bundle = attach_read.prepare_attachment_bundle(Path(download_dir), capture.attachments)
    else:
        bundle = attach_read.prepare_resolved_attachment_bundle(attachment_paths)
    record = _screen_record(capture, bundle)
    note = ""
    # Files this PC could not open have their own notice in the result itself (ATT-OFFICE-01).
    unsupported = [name for name in bundle.skipped_names if name not in bundle.unread_names]
    if unsupported:
        note = "읽을 수 없는 첨부파일은 제외하고 처리했습니다: " + ", ".join(unsupported)
    return record, note


def _screen_record(capture: ScreenCapture, bundle: attach_read.AttachmentBundle) -> MessageRecord:
    plain = capture.body if not bundle.block else capture.body + "\n\n" + bundle.block
    identity_text = "\n".join([capture.body, *bundle.fingerprints])
    return MessageRecord(
        source="brity-screen",
        sender="",
        sent_at="",
        plain_text=plain,
        html="",
        source_hash=compute_source_hash("", "", identity_text),
        attachment_count=bundle.count,
        attachment_names=bundle.names,
        media_parts=bundle.media_parts,
        local_attachment_names=bundle.local_names,
        screen_attempt_count=capture.attempt_count,
        attachment_attempt_count=bundle.attempt_count,
        unread_attachment_names=bundle.unread_names,
        attachment_reads=bundle.reads,
        attachment_read_steps=bundle.read_steps,
        # Display and print only: not part of plain_text or source_hash (BRITY-FORMAT-01, C7).
        formatted_body=getattr(capture, "formatted", None),
        # For telling a note this PC already holds (DUP-LAYOUT-01): source_hash stays what it is.
        note=getattr(capture, "note", None),
        screen_body=capture.body,
        attachment_fingerprints=tuple(bundle.fingerprints),
    )
