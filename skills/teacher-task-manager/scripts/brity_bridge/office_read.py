from __future__ import annotations

import base64
import json
import re
import subprocess
import time
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass, replace
from pathlib import Path

from brity_bridge import doc_text, process_win, xls_text

OFFICE_REQUIRED_MESSAGE = "이 첨부파일을 읽으려면 Microsoft Office가 필요해요."
BROKEN_MESSAGE = "첨부파일을 읽을 수 없어요. 파일의 암호나 상태를 확인해 주세요."
# READ-ORDER-01 (owner 2026-12-02 「xls doc 같은 건 원래 MS 거니까 MS 프로그램으로 불러서 읽고, 없으면 한글오피스로
# 읽고, 또 없으면 직접 읽기로 넘어가게 하자. hwp는 원래 한글이니까 한글로 읽고, 없으면 MS로 읽고, MS가 없으면 직접
# 읽고.」): each old format's readers in order. A program step is one hidden automation read, once, for
# PROGRAM_TIMEOUT_SECONDS; a program Windows does not know is "absent" at once (no wait). "direct" is the
# built-in reader (no program). The first step that gives text wins.
# Measured with Hancom Office 2024 (13.0) on this PC (ATT-OFFICE-01, 2026-11-23 and 2026-12-02): 한셀 and 한쇼 take
# the Excel and PowerPoint calls, without a window; 한글 (HWPFrame.HwpObject) opens a .hwp and gives its text.
# .doc has no Hancom step: Hword.Application never answered (it shows its start screen and waits), and 한글
# hands a .doc to the Hword window instead of opening it. .ppt has no built-in reader.
# READ-ORDER-01 widened (owner 2026-12-03 「다른것들도 정확하게 프로그램을 먼저 찾아서 돌리고, 직접읽기는 나중에 하게 해.
# 기다리는 시간이 좀 길어져도, 정확도가 더 중요하거든.」): every format an installed program can open is read by its own
# program first, then the other suite's, and the built-in reader is the last fallback. .hwpx has no Microsoft step
# (Word does not open it). .docx has no Hancom step, as .doc (Hword.Application never answered, measured). .pdf has no
# program step in this code: it stays with the built-in reader (attach_read._read_pdf).
READ_ORDER = {
    ".xls": ("excel", "hcell", "direct"),
    ".xlsx": ("excel", "hcell", "direct"),
    ".doc": ("word", "direct"),
    ".docx": ("word", "direct"),
    ".ppt": ("powerpoint", "hshow"),
    ".pptx": ("powerpoint", "hshow", "direct"),
    ".hwp": ("hwp", "word", "direct"),
    ".hwpx": ("hwp", "direct"),
    # ODF-READ-01 (owner 2026-12-02 「중요한 확장자가 odt」): OpenDocument (ISO/IEC 26300). Since 2026-12-03 the programs
    # come first like every other format (한컴오피스, then Microsoft Office), the built-in content.xml reader last.
    # Measured 2026-12-02 on this PC: 한글 COM does not open an .odt (3-5 seconds, no process left), so the cost is small.
    # Re-measured 2026-12-03 (owner 「odt는 한글 오피스안에 있는 프로그램이잖아… 못찾았니?」), Hancom Office 2024 13.0.0.4225:
    # HwpObject.Open() answers False in 0.1-0.4 s for two real .odt files with every format tried ("", "ODT", "odt",
    # "OPENDOCUMENT"), with the FileOpen action too, and with SetMessageBoxMode(0x2FFF1); no exception, no dialog.
    # 한글 2024 does not import ODT itself: the .odt file type belongs to 한워드 (HWord.Document.odt.130) and to the
    # separate ODT editor (Hwp.Document.odt.102, HwpODTCtrl\ODTEditor.exe). Hword.Application (one automation start)
    # did not answer within 60 s, as on 2026-12-02, so it gets no step (it would cost 80 s per file). The built-in
    # reader stays the fallback (odf-xml). 한셀 reads an .ods and 한쇼 an .odp (files they wrote, hancom-com).
    # .hwpx: 한글 read 8 of 10 real files (hancom-com, more text than the built-in reader); the other two hold one
    # picture and 13-19 characters of body text, 한글 gives an empty text for them and the built-in reader takes over.
    ".odt": ("hwp", "word", "direct"),
    ".ods": ("hcell", "excel", "direct"),
    ".odp": ("hshow", "powerpoint", "direct"),
}
# Owner 2026-12-03 (「80초로 할까?」 → yes): each program read waits at most 80 seconds (was 60). A timeout ends only the
# automation process this read started and removes only the "~$" lock file it made.
PROGRAM_TIMEOUT_SECONDS = 80.0
# The formats that were read only by the built-in reader before 2026-12-03 (they were never "office-required").
OPEN_XML_SUFFIXES = frozenset({".xlsx", ".docx", ".pptx", ".hwpx"})
# step -> (ProgID, process image name of its automation process)
_PROGRAMS = {
    "excel": ("Excel.Application", "EXCEL.EXE"), "word": ("Word.Application", "WINWORD.EXE"),
    "powerpoint": ("PowerPoint.Application", "POWERPNT.EXE"), "hcell": ("HCell.Application", "HCell.exe"),
    "hshow": ("HShow.Application", "HShow.exe"), "hwp": ("HWPFrame.HwpObject", "Hwp.exe"),
}
# Word opens a .hwp only with Microsoft's separate "Hanword HWP document converter for Microsoft Word"
# (microsoft.com/download id 36772 for Word 2007~2013, id 49152 for Word 2016). Without such an import
# converter registered, the Word step of a .hwp is "absent" at once instead of a 60-second wait.
_TEXT_CONVERTER_KEYS = (r"SOFTWARE\Microsoft\Shared Tools\Text Converters\Import",
                        r"SOFTWARE\WOW6432Node\Microsoft\Shared Tools\Text Converters\Import")


@dataclass(frozen=True)
class OfficeReadResult:
    ok: bool
    text: str = ""
    message: str = ""
    timed_out: bool = False
    # What read the text, for the record and the log only (ATT-OFFICE-01); never shown on a screen:
    # "xls-direct" (built-in .xls reader), "ms-office-com", "hancom-com", "doc-text" (built-in .doc reader)
    # or "docx-as-doc".
    method: str = ""
    # XLS-DIRECT-01: what each reader tried said, when no reader read the file: short codes joined by ";"
    # ("direct:encrypted;excel:absent;hcell:timeout-60"). Facts for the outline request and the record; no name.
    steps: str = ""


def extract_docx_text(path: Path) -> str:
    with zipfile.ZipFile(path) as archive:
        root = ET.fromstring(archive.read("word/document.xml"))
    paragraphs: list[str] = []
    for paragraph in root.findall(".//{*}p"):
        text = "".join(
            node.text or "" for node in paragraph.iter() if node.tag.endswith("}t")
        ).strip()
        if text:
            paragraphs.append(text)
    return "\n".join(paragraphs)


def extract_pptx_text(path: Path) -> str:
    lines: list[str] = []
    with zipfile.ZipFile(path) as archive:
        names = [
            name
            for name in archive.namelist()
            if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)
        ]
        names.sort(key=lambda name: int(re.search(r"slide(\d+)\.xml$", name).group(1)))
        for name in names:
            root = ET.fromstring(archive.read(name))
            text = " ".join(
                node.text.strip()
                for node in root.iter()
                if node.tag.endswith("}t") and node.text and node.text.strip()
            )
            if text:
                lines.append(text)
    return "\n".join(lines)


# ---------- OpenDocument (.odt .ods .odp): content.xml, standard library only (ODF-READ-01) ----------
ODF_SUFFIXES = frozenset({".odt", ".ods", ".odp"})
_ODF_TEXT = "urn:oasis:names:tc:opendocument:xmlns:text:1.0"
_ODF_TABLE = "urn:oasis:names:tc:opendocument:xmlns:table:1.0"
_ODF_MAX_REPEAT = 200     # an empty cell or row repeated more than this is the sheet's empty rest
_ODF_MAX_CHARS = 2_000_000


def _local(tag) -> str:
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


def _odf_inline(element) -> str:
    """The letters of one paragraph: spans and links inside, text:s spaces, tabs and line breaks as one space."""
    parts = [element.text or ""]
    for child in element:
        tag = _local(child.tag)
        if tag == "s":
            try:
                count = int(child.get(f"{{{_ODF_TEXT}}}c") or 1)
            except ValueError:
                count = 1
            parts.append(" " * max(1, min(count, 100)))
        elif tag in ("tab", "line-break"):
            parts.append(" ")
        elif tag in ("annotation", "note-citation", "tracked-changes"):
            pass  # a comment or a note mark is not the document's own sentence
        else:
            parts.append(_odf_inline(child))
        parts.append(child.tail or "")
    return "".join(parts)


def _odf_cell(cell) -> str:
    return " / ".join(text for text in (" ".join(_odf_inline(p).split()) for p in cell.iter()
                                        if _local(p.tag) in ("p", "h")) if text)


def _odf_rows(table) -> list[str]:
    """One line per row of one table, its cells joined by a tab; repeated rows and cells are written out
    while they hold text (an empty run is the sheet's empty rest)."""
    lines: list[str] = []

    def rows_of(parent):
        for child in parent:
            tag = _local(child.tag)
            if tag == "table-row":
                yield child
            elif tag in ("table-header-rows", "table-rows", "table-row-group"):
                yield from rows_of(child)

    for row in rows_of(table):
        cells: list[str] = []
        for cell in row:
            if _local(cell.tag) not in ("table-cell", "covered-table-cell"):
                continue
            text = _odf_cell(cell)
            try:
                repeat = int(cell.get(f"{{{_ODF_TABLE}}}number-columns-repeated") or 1)
            except ValueError:
                repeat = 1
            cells.extend([text] * (min(repeat, _ODF_MAX_REPEAT) if text or repeat <= _ODF_MAX_REPEAT else 1))
        while cells and not cells[-1]:
            cells.pop()
        if not cells:
            continue
        try:
            repeat = int(row.get(f"{{{_ODF_TABLE}}}number-rows-repeated") or 1)
        except ValueError:
            repeat = 1
        lines.extend(["\t".join(cells)] * min(repeat, _ODF_MAX_REPEAT))
    return lines


def _odf_blocks(element, out: list[str], spreadsheet: bool) -> None:
    for child in element:
        tag = _local(child.tag)
        if tag in ("p", "h"):
            text = " ".join(_odf_inline(child).split())
            if text:
                out.append(text)
        elif tag == "table":
            rows = _odf_rows(child)
            if rows:
                name = " ".join(str(child.get(f"{{{_ODF_TABLE}}}name") or "").split())
                out.append(f"[시트: {name}]" if spreadsheet else "[표]")
                out.extend(rows)
        elif tag in ("annotation", "tracked-changes", "forms", "scripts", "font-face-decls", "automatic-styles"):
            continue
        else:
            _odf_blocks(child, out, spreadsheet)


def extract_odf_text(path: Path) -> str:
    """The text of an .odt, .ods or .odp from its content.xml: paragraphs and list items one per line, a
    table as "[표]" (a sheet as "[시트: 이름]") and one tab-separated line per row, slides in order."""
    with zipfile.ZipFile(path) as archive:
        root = ET.fromstring(archive.read("content.xml"))
    body = next((child for child in root if _local(child.tag) == "body"), None)
    out: list[str] = []
    if body is not None:
        _odf_blocks(body, out, spreadsheet=Path(path).suffix.lower() == ".ods")
    text = "\n".join(out).strip()
    if len(text) > _ODF_MAX_CHARS:
        raise RuntimeError("too big")
    return text


# ODF-REASON-01 (rule C11, 2026-12-03): an OpenDocument file nothing read is told by the built-in reader's own
# confirmed reason. Microsoft Office would not help with it (and TM must not depend on Office), so the
# OFFICE_REQUIRED_MESSAGE sentence is never used for these formats.
ODF_DAMAGED_MESSAGE = "파일이 손상되었거나 형식이 맞지 않아 읽지 못했어요."
ODF_REASON_MESSAGES = {
    "encrypted": "암호가 걸린 파일이라 읽지 못했어요.",
    "broken": ODF_DAMAGED_MESSAGE,
    "not-zip": ODF_DAMAGED_MESSAGE,
    "no-content": ODF_DAMAGED_MESSAGE,
    "empty": "파일 안에 읽을 글자가 없어요.",
}
ODF_UNKNOWN_MESSAGE = "이 파일을 읽지 못했어요."


def odf_confirmed_message(steps: str) -> str:
    """ODF-REASON-01: the sentence of the built-in reader's confirmed reason in `steps` ("hwp:failed;direct:encrypted"),
    or "" when the steps hold no such reason."""
    for code in reversed(str(steps or "").split(";")):
        reader, _, result = code.strip().partition(":")
        if reader == "direct" and result in ODF_REASON_MESSAGES:
            return ODF_REASON_MESSAGES[result]
    return ""


def odf_reason_message(steps: str) -> str:
    """ODF-REASON-01: the sentence shown for an OpenDocument file that no step read."""
    return odf_confirmed_message(steps) or ODF_UNKNOWN_MESSAGE


LEFT_OUT_MESSAGES = frozenset({OFFICE_REQUIRED_MESSAGE, ODF_UNKNOWN_MESSAGE, *ODF_REASON_MESSAGES.values()})


def is_left_out(result: "OfficeReadResult") -> bool:
    """True when no step read the file: only this file is left out and the message goes on (ATT-OFFICE-01)."""
    return not result.ok and result.message in LEFT_OUT_MESSAGES


def _raw_zip_text(text: str) -> bool:
    """True when a program's "text" of an OpenDocument file is the zip container itself read as plain text."""
    head = str(text or "").lstrip()[:4000]
    return head.startswith("PK") and any(mark in head for mark in ("mimetype", "content.xml", "META-INF"))


def _odf_encrypted(path: Path) -> bool:
    try:
        with zipfile.ZipFile(path) as archive:
            return b"encryption-data" in archive.read("META-INF/manifest.xml")
    except (OSError, zipfile.BadZipFile, KeyError, RuntimeError):
        return False


_EXCEL_READER = r"""
$app = New-Object -ComObject __PROGID__
$app.Visible = $false
$app.DisplayAlerts = $false
$document = $app.Workbooks.Open($path, 0, $true)
$lines = New-Object System.Collections.Generic.List[string]
foreach ($sheet in $document.Worksheets) {
  $range = $sheet.UsedRange
  for ($row = 1; $row -le $range.Rows.Count; $row++) {
    $cells = New-Object System.Collections.Generic.List[string]
    for ($column = 1; $column -le $range.Columns.Count; $column++) {
      $value = $range.Cells.Item($row, $column).Text
      $cells.Add([string]$value)
    }
    if (($cells -join '').Trim()) { $lines.Add($cells -join "`t") }
  }
}
$text = $lines -join "`n"
"""
_SHOW_READER = r"""
$app = New-Object -ComObject __PROGID__
$document = $app.Presentations.Open($path, $true, $true, $false)
$lines = New-Object System.Collections.Generic.List[string]
foreach ($slide in $document.Slides) {
  foreach ($shape in $slide.Shapes) {
    if ($shape.HasTextFrame -and $shape.TextFrame.HasText) {
      $lines.Add([string]$shape.TextFrame.TextRange.Text)
    }
  }
}
$text = $lines -join "`n"
"""
# Word: ConfirmConversions off, read-only. A .hwp opens only through a registered HWP import converter.
_WORD_READER = r"""
$app = New-Object -ComObject Word.Application
$app.Visible = $false
$app.DisplayAlerts = 0
$document = $app.Documents.Open($path, $false, $true)
$text = $document.Content.Text
"""
# 한글: the window is hidden before the file is opened; Open() saying False is a read that failed (exit 6).
# HWP-SECURITY-01: "TeacherManager" is the module the installer registers (HKCU\Software\HNC\HwpAutomation\Modules,
# Hancom's FilePathCheckerModuleExample.dll), so 한글 opens the file without its 「접근 허용」 window. Without it
# (source run, value removed) 한글 asks as before and an unanswered window ends in the direct read.
# The format is "HWP" for a .hwp and "" (found from the file) for an .odt.
_HWP_READER = r"""
$app = New-Object -ComObject HWPFrame.HwpObject
try { $app.XHwpWindows.Item(0).Visible = $false } catch {}
try { [void]$app.RegisterModule('FilePathCheckDLL', 'TeacherManager') } catch {}
if (-not $app.Open($path, '__FORMAT__', 'forceopen:true;suspendpassword:true;versionwarning:false')) { exit 6 }
$text = $app.GetTextFile('TEXT', '')
"""
_CLOSE = {
    "excel": "if ($null -ne $document) { $document.Close($false) }\nif ($null -ne $app) { $app.Quit() }",
    "hcell": "if ($null -ne $document) { $document.Close($false) }\nif ($null -ne $app) { $app.Quit() }",
    "word": "if ($null -ne $document) { $document.Close($false) }\nif ($null -ne $app) { $app.Quit() }",
    "powerpoint": "if ($null -ne $document) { $document.Close() }\nif ($null -ne $app) { $app.Quit() }",
    "hshow": "if ($null -ne $document) { $document.Close() }\nif ($null -ne $app) { $app.Quit() }",
    "hwp": "if ($null -ne $app) { try { $app.Clear(1) } catch {}; $app.Quit() }",
}


def _program_script(path: Path, step: str) -> str:
    """The hidden PowerShell read of one file with one program (READ-ORDER-01)."""
    progid = _PROGRAMS[step][0]
    reader = {"excel": _EXCEL_READER, "hcell": _EXCEL_READER, "powerpoint": _SHOW_READER, "hshow": _SHOW_READER,
              "word": _WORD_READER, "hwp": _HWP_READER}[step].replace("__PROGID__", progid)
    reader = reader.replace("__FORMAT__", "HWP" if Path(path).suffix.lower() == ".hwp" else "")
    encoded_path = base64.b64encode(str(Path(path).resolve()).encode("utf-8")).decode("ascii")
    return rf"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$path = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{encoded_path}'))
$app = $null
$document = $null
try {{
{reader}
  @{{ok=$true;text=[string]$text}} | ConvertTo-Json -Compress
  exit 0
}} catch [System.Runtime.InteropServices.COMException] {{
  exit 4
}} catch {{
  exit 5
}} finally {{
{_CLOSE[step]}
}}
"""


def _default_runner(script: str, timeout: float) -> tuple[int, str]:
    encoded = base64.b64encode(script.encode("utf-16le")).decode("ascii")
    completed = subprocess.run(
        [
            "powershell",
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            encoded,
        ],
        capture_output=True,
        text=True,
        # 스크립트의 UTF-8 선언과 짝 — 로케일(cp949) 의존 디코드는 파이썬 3.15
        # (UTF-8 기본화)에서 전 한국어 Windows가 한꺼번에 어긋난다.
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
        **process_win.hidden_process_kwargs(),
    )
    # 디코드 실패로 리더 스레드가 죽으면 stdout이 None일 수 있다.
    return completed.returncode, completed.stdout or ""


def _stop_left_reader(image: str, started_at: float) -> None:
    """End the reader process this read started when the read timed out (a timeout leaves it).

    Only a process of this Windows session started for automation (`-Automation`, `/automation`) since this
    read began: a window the teacher opened has no such argument and is never touched.
    """
    script = (
        f"$since = [DateTimeOffset]::FromUnixTimeSeconds({int(started_at)}).LocalDateTime\n"
        "$session = (Get-Process -Id $PID).SessionId\n"
        f"Get-CimInstance Win32_Process -Filter \"Name='{image}'\" | "
        "Where-Object { $_.SessionId -eq $session -and $_.CommandLine -match '[-/]automation' "
        "-and $_.CreationDate -ge $since } | "
        "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }\n"
    )
    try:
        _default_runner(script, 15.0)
    except (OSError, subprocess.SubprocessError, ValueError):
        pass


def _com_registered(progid: str):
    """True/False whether Windows knows this automation program; None when it cannot be told."""
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, progid + r"\CLSID"):
            return True
    except FileNotFoundError:
        return False
    except (ImportError, OSError):
        return None


def _hwp_converter_registered():
    """True/False whether Word has an import converter for .hwp registered; None when it cannot be told."""
    try:
        import winreg
    except ImportError:
        return None
    for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        for key_path in _TEXT_CONVERTER_KEYS:
            try:
                with winreg.OpenKey(root, key_path) as key:
                    index = 0
                    while True:
                        try:
                            name = winreg.EnumKey(key, index)
                        except OSError:
                            break
                        index += 1
                        try:
                            with winreg.OpenKey(key, name) as entry:
                                extensions = str(winreg.QueryValueEx(entry, "Extensions")[0])
                        except OSError:
                            continue
                        if "hwp" in extensions.lower().split():
                            return True
            except FileNotFoundError:
                continue
            except OSError:
                return None
    return False


def _open_xml_text(path: Path) -> str:
    """The built-in reader of .xlsx/.docx/.pptx/.hwpx. Its errors (a broken zip, an encrypted part, a locked file) go
    up to attach_read.read_attachment as before 2026-12-03, so such a file is told as it was told then."""
    suffix = path.suffix.lower()
    if suffix == ".docx":
        return extract_docx_text(path)
    if suffix == ".pptx":
        return extract_pptx_text(path)
    from brity_bridge import attach_read

    return attach_read.extract_xlsx_text(path) if suffix == ".xlsx" else attach_read.extract_hwpx_text(path)


def _direct_text(path: Path) -> tuple[str, str]:
    """(text, step code) of the built-in reader: text "" with a code when it read nothing."""
    suffix = path.suffix.lower()
    try:
        if suffix == ".xls":
            text = xls_text.extract_xls_text(path)
        elif suffix == ".doc":
            try:
                text = doc_text.extract_doc_text(path)
            except doc_text.DocReadError:
                text = _docx_named_doc_text(path)
                if not text:
                    return "", "direct:broken"
                return text, "docx-as-doc"
        elif suffix in ODF_SUFFIXES:
            try:
                text = extract_odf_text(path)
            except zipfile.BadZipFile:
                return "", "direct:not-zip"
            except KeyError:
                return "", "direct:no-content"
            except (ET.ParseError, RuntimeError):
                # An encrypted OpenDocument keeps content.xml encrypted (META-INF/manifest.xml encryption-data).
                return "", "direct:encrypted" if _odf_encrypted(path) else "direct:broken"
        elif suffix == ".hwp":
            from brity_bridge import hwp_text

            ok, text = hwp_text.extract_hwp_text(path.read_bytes())
            if not ok:
                return "", "direct:broken"
        else:
            return "", "direct:none"
    except xls_text.XlsReadError as error:
        return "", f"direct:{error.code}"
    except FileNotFoundError:
        return "", "direct:missing"
    except OSError:
        return "", "direct:locked"
    text = (text or "").strip()
    return (text, "") if text else ("", "direct:empty")


_DIRECT_METHODS = {".xls": "xls-direct", ".doc": "doc-text", ".hwp": "hwp-text", ".odt": "odf-xml", ".ods": "odf-xml",
                   ".odp": "odf-xml", ".xlsx": "xlsx-xml", ".docx": "docx-xml", ".pptx": "pptx-xml", ".hwpx": "hwpx-xml"}


def extract_legacy_office_text(path: Path, runner=None, timeout: float | None = None) -> OfficeReadResult:
    """Read an old .xls/.doc/.ppt or a .hwp in READ_ORDER (READ-ORDER-01). Each program is tried once for
    `timeout` (PROGRAM_TIMEOUT_SECONDS); a program Windows does not know is skipped at once.

    OFFICE_REQUIRED_MESSAGE (an OpenDocument file: its ODF-REASON-01 sentence; see is_left_out()) means no step
    read the file: the caller leaves only this file's content out and goes on with the message. `steps` then says what each step found: "absent" (not on this PC), "com-error"
    (there but could not open the file), "failed", "timeout-80", or the built-in reader's own reason.
    """
    path = Path(path)
    run = runner or _default_runner
    wait = float(timeout) if timeout is not None else PROGRAM_TIMEOUT_SECONDS
    suffix = path.suffix.lower()
    steps: list[str] = []
    timed_out = False
    for step in READ_ORDER.get(suffix, ()):
        if step == "direct" and suffix in OPEN_XML_SUFFIXES:
            # As before 2026-12-03: what the built-in reader gives is the answer, an empty text included.
            return OfficeReadResult(True, text=(_open_xml_text(path) or "").strip(), method=_DIRECT_METHODS[suffix])
        if step == "direct":
            text, code = _direct_text(path)
            if text:
                return OfficeReadResult(True, text=text, method=code or _DIRECT_METHODS[suffix])
            steps.append(code)
            continue
        progid, image = _PROGRAMS[step]
        if runner is None and _com_registered(progid) is False:
            steps.append(f"{step}:absent")   # nothing is started, nothing is waited for
            continue
        if runner is None and step == "word" and suffix == ".hwp" and _hwp_converter_registered() is False:
            steps.append("word:no-converter")   # Word cannot open a .hwp without Microsoft's HWP converter
            continue
        lock = path.with_name("~$" + path.name)
        try:
            lock_before = lock.exists()
        except OSError:
            lock_before = True  # not known: never touched afterwards
        started_at = time.time()
        result = _read_with(run, _program_script(path, step), wait,
                            "ms-office-com" if step in ("excel", "word", "powerpoint") else "hancom-com")
        if result.ok and suffix in ODF_SUFFIXES and _raw_zip_text(result.text):
            # ODF-REASON-01 (measured 2026-12-03 on this PC): 한글 opens an OpenDocument file it cannot parse (a broken
            # or encrypted one) as plain text and gives the zip's own bytes ("PK…mimetypeapplication/…"). That is
            # not the document's text; the next step (in the end the built-in reader with its reason) goes on.
            steps.append(f"{step}:raw-bytes")
            continue
        if result.ok:
            return result
        if result.timed_out:
            timed_out = True
            steps.append(f"{step}:timeout-{int(wait)}")
            # A read that ended on its own already ran Quit() in the script's finally; a timeout leaves a process.
            if runner is None:
                _stop_left_reader(image, started_at)
                if not lock_before:
                    _remove_own_lock_file(lock, image, started_at)
        elif result.message == OFFICE_REQUIRED_MESSAGE:
            steps.append(f"{step}:com-error")
        else:
            steps.append(f"{step}:failed")
    joined = ";".join(steps)
    # ODF-REASON-01: an OpenDocument file is told by the built-in reader's reason, never "Office required".
    message = odf_reason_message(joined) if suffix in ODF_SUFFIXES else OFFICE_REQUIRED_MESSAGE
    return OfficeReadResult(False, message=message, timed_out=timed_out, steps=joined)


def _remove_own_lock_file(lock: Path, image: str, started_at: float) -> None:
    """The "~$" lock file the reader this read started left when it was stopped (READ-ORDER-01).

    Only when the lock was not there before the read, was made after the read began, is small, and no
    other process of that program is open in this Windows session (a teacher who opened the same file
    meanwhile owns the lock then). Anything not known leaves the file where it is."""
    try:
        info = lock.stat()
    except OSError:
        return
    if info.st_mtime < started_at - 2 or info.st_size > 64 * 1024:
        return
    script = (
        "$session = (Get-Process -Id $PID).SessionId\n"
        f"$open = @(Get-CimInstance Win32_Process -Filter \"Name='{image}'\" | "
        "Where-Object { $_.SessionId -eq $session })\n"
        "if ($open.Count -eq 0) { exit 0 } else { exit 3 }\n"
    )
    try:
        code, _output = _default_runner(script, 15.0)
    except (OSError, subprocess.SubprocessError, ValueError):
        return
    if code != 0:
        return
    try:
        lock.unlink()
    except OSError:
        pass


def _docx_named_doc_text(path: Path) -> str:
    """A .docx saved under the name .doc (a zip): read it as .docx. Anything else gives no text."""
    try:
        if not zipfile.is_zipfile(path):
            return ""
        with zipfile.ZipFile(path) as archive:
            if archive.getinfo("word/document.xml").file_size > doc_text.MAX_DOC_BYTES:
                return ""
        return extract_docx_text(path).strip()
    except (OSError, zipfile.BadZipFile, ET.ParseError, KeyError, ValueError, RuntimeError):
        return ""


def _read_with(run, script: str, timeout: float, method: str = "") -> OfficeReadResult:
    try:
        code, output = run(script, timeout)
    except subprocess.TimeoutExpired:
        return OfficeReadResult(False, message=BROKEN_MESSAGE, timed_out=True)
    except (OSError, subprocess.SubprocessError, ValueError):
        return OfficeReadResult(False, message=BROKEN_MESSAGE)
    if code == 4:
        return OfficeReadResult(False, message=OFFICE_REQUIRED_MESSAGE)
    if code != 0:
        return OfficeReadResult(False, message=BROKEN_MESSAGE)
    try:
        payload = json.loads((output or "").strip().splitlines()[-1])
    except (IndexError, ValueError):
        return OfficeReadResult(False, message=BROKEN_MESSAGE)
    text = str(payload.get("text") or "").strip() if isinstance(payload, dict) else ""
    if not text:
        return OfficeReadResult(False, message=BROKEN_MESSAGE)
    return OfficeReadResult(True, text=text, method=method)
