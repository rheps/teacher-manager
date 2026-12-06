"""옛 .xls(Excel 97~2003, BIFF8)에서 시트 이름과 칸의 글자·숫자를 뽑는다. 표준 라이브러리 전용 (XLS-DIRECT-01).

.xls = CFB(OLE 복합 문서) 컨테이너 + Workbook 스트림(BIFF8 레코드). doc_text의 CFB 읽개(_Cfb)를 그대로 쓴다.
읽는 것: 공유 문자열(SST), LABELSST, LABEL, RSTRING, NUMBER, RK, MULRK, FORMULA의 계산 결과(+STRING),
BOOLERR의 참·거짓. 날짜 서식(기본 날짜 서식 번호와 y·m·d·h·s가 든 사용자 서식)의 숫자는 날짜로 쓴다.
서식 변환이 아니라 쪽지 분석과 내용 요약정리에 넣을 글자 추출이 목적이다. 프로그램을 띄우지 않고 COM도 쓰지 않는다.
읽을 수 없는 파일은 XlsReadError 하나로 끝내고, 그 code(기록용 짧은 말)로 까닭을 남긴다.
"""
from __future__ import annotations

import re
import struct
from datetime import datetime, timedelta
from pathlib import Path

from brity_bridge.doc_text import MAX_DOC_BYTES, DocReadError, _Cfb

MAX_TEXT_CHARS = 2_000_000
_MAX_CELLS = 1_000_000
_MAX_SST = 2_000_000
_MAX_SHEETS = 500

_BOF, _EOF, _CONTINUE = 0x0809, 0x000A, 0x003C
_FILEPASS, _DATEMODE, _FORMAT, _XF, _BOUNDSHEET, _SST = 0x002F, 0x0022, 0x041E, 0x00E0, 0x0085, 0x00FC
_LABELSST, _LABEL, _RSTRING, _NUMBER, _RK, _MULRK = 0x00FD, 0x0204, 0x00D6, 0x0203, 0x027E, 0x00BD
_FORMULA, _STRING, _BOOLERR = 0x0006, 0x0207, 0x0205

# Built-in number formats that show a date or a time (Excel's own list; 27~36 and 50~58 are the
# East Asian date formats, which a Korean workbook uses).
_DATE_FORMATS = frozenset({14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47, *range(27, 37), *range(50, 59)})
_QUOTED_RE = re.compile(r'"[^"]*"|\\.|\[[^\]]*\]|_.|\*.')


class XlsReadError(Exception):
    """code: "not-cfb", "no-workbook", "old-format", "encrypted", "broken", "too-big" (record and log only)."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _records(data: bytes, start: int = 0):
    """(type, [record data, continue data, …]) from `start` until the end of the stream."""
    pos, size = start, len(data)
    pending = None
    while pos + 4 <= size:
        kind, length = struct.unpack_from("<HH", data, pos)
        body = data[pos + 4 : pos + 4 + length]
        if len(body) < length:
            raise XlsReadError("broken")
        pos += 4 + length
        if kind == _CONTINUE and pending is not None:
            pending[1].append(body)
            continue
        if pending is not None:
            yield pending
        pending = (kind, [body])
    if pending is not None:
        yield pending


class _Reader:
    """Reads one record and its CONTINUE parts. A string's characters that go on in the next part
    start that part with one option byte (MS-XLS 2.5.293/2.5.294); every other field just goes on."""

    def __init__(self, segments, offset: int = 0) -> None:
        self.segments = list(segments)
        self.index = 0
        self.pos = offset

    def _left(self) -> int:
        return len(self.segments[self.index]) - self.pos

    def _next(self) -> None:
        self.index += 1
        self.pos = 0
        if self.index >= len(self.segments):
            raise XlsReadError("broken")

    def raw(self, count: int) -> bytes:
        out = bytearray()
        while count > 0:
            if self.index >= len(self.segments):
                raise XlsReadError("broken")
            left = self._left()
            if left <= 0:
                self._next()
                continue
            take = min(left, count)
            out += self.segments[self.index][self.pos : self.pos + take]
            self.pos += take
            count -= take
        return bytes(out)

    def _chars(self, count: int, wide: bool) -> str:
        parts = []
        while count > 0:
            left = self._left()
            if left <= 0:
                self._next()
                wide = bool(self.raw(1)[0] & 0x01)
                continue
            width = 2 if wide else 1
            take = min(count, left // width)
            if take <= 0:
                raise XlsReadError("broken")
            chunk = self.segments[self.index][self.pos : self.pos + take * width]
            self.pos += take * width
            parts.append(chunk.decode("utf-16-le", errors="replace") if wide else chunk.decode("latin-1"))
            count -= take
        return "".join(parts)

    def string(self, length_bytes: int = 2) -> str:
        """XLUnicodeString / XLUnicodeRichExtendedString (length in 1 or 2 bytes)."""
        if self.index < len(self.segments) and self._left() <= 0:
            self._next()  # a string that starts a CONTINUE part has no extra option byte before it
        count = self.raw(length_bytes)[0] if length_bytes == 1 else struct.unpack("<H", self.raw(2))[0]
        flags = self.raw(1)[0]
        runs = struct.unpack("<H", self.raw(2))[0] if flags & 0x08 else 0
        extra = struct.unpack("<I", self.raw(4))[0] if flags & 0x04 else 0
        text = self._chars(count, bool(flags & 0x01))
        if runs:
            self.raw(4 * runs)
        if extra:
            if extra > MAX_DOC_BYTES:
                raise XlsReadError("broken")
            self.raw(extra)
        return text


def _rk(value: int) -> float:
    if value & 0x02:
        number = float(struct.unpack("<i", struct.pack("<I", value & 0xFFFFFFFC))[0] >> 2)
    else:
        number = struct.unpack("<d", struct.pack("<Q", (value & 0xFFFFFFFC) << 32))[0]
    return number / 100.0 if value & 0x01 else number


def _is_date_format(code: int, custom: dict) -> bool:
    if code in _DATE_FORMATS:
        return True
    text = custom.get(code)
    if not text or text.strip().lower() == "general":
        return False
    shown = _QUOTED_RE.sub("", text.split(";", 1)[0]).lower()
    return any(letter in shown for letter in "ymdhs") and "@" not in shown


def _number_text(value: float, as_date: bool, date1904: bool) -> str:
    if as_date and 0 <= value < 2958466:
        base = datetime(1904, 1, 1) if date1904 else datetime(1899, 12, 30)
        moment = base + timedelta(days=value)
        if value < 1:
            return moment.strftime("%H:%M")
        if abs(value - round(value)) < 1e-9:
            return moment.strftime("%Y-%m-%d")
        return (moment + timedelta(seconds=30)).strftime("%Y-%m-%d %H:%M")
    if value != value or value in (float("inf"), float("-inf")):
        return ""
    if value.is_integer() and abs(value) < 1e15:
        return str(int(value))
    return f"{value:.15g}"


def extract_xls_text(path: Path) -> str:
    """All worksheets' text, a "[시트: 이름]" line before each sheet's rows, the cells of a row joined
    by tabs. "" when the workbook has no text. Raises XlsReadError (FileNotFoundError and other OSError
    go up to the caller, as for doc_text)."""
    path = Path(path)
    if path.stat().st_size > MAX_DOC_BYTES:
        raise XlsReadError("too-big")
    raw = path.read_bytes()
    try:
        container = _Cfb(raw)
    except DocReadError as error:
        raise XlsReadError("not-cfb" if raw[:8] != b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" else "broken") from error
    if "WORKBOOK" not in container.top:
        raise XlsReadError("old-format" if "BOOK" in container.top else "no-workbook")
    try:
        data = container.stream("Workbook")
    except DocReadError as error:
        raise XlsReadError("broken") from error
    try:
        return _workbook_text(data)
    except (struct.error, IndexError, ValueError, OverflowError) as error:
        raise XlsReadError("broken") from error


def _workbook_text(data: bytes) -> str:
    sheets: list[tuple[int, int, str]] = []
    shared: list[str] = []
    custom: dict[int, str] = {}
    formats: list[int] = []
    date1904 = False
    first = True
    for kind, parts in _records(data):
        body = parts[0]
        if first:
            if kind != _BOF or len(body) < 4:
                raise XlsReadError("broken")
            version, substream = struct.unpack_from("<HH", body, 0)
            if version != 0x0600 or substream != 0x0005:
                raise XlsReadError("old-format")
            first = False
            continue
        if kind == _EOF:
            break
        if kind == _FILEPASS:
            raise XlsReadError("encrypted")
        if kind == _DATEMODE and len(body) >= 2:
            date1904 = struct.unpack_from("<H", body, 0)[0] == 1
        elif kind == _FORMAT and len(body) >= 5:
            reader = _Reader(parts, 2)
            custom[struct.unpack_from("<H", body, 0)[0]] = reader.string(2)
        elif kind == _XF and len(body) >= 4:
            formats.append(struct.unpack_from("<H", body, 2)[0])
        elif kind == _BOUNDSHEET and len(body) >= 8:
            offset, _state, sheet_type = struct.unpack_from("<IBB", body, 0)
            name = _Reader(parts, 6).string(1)
            if len(sheets) < _MAX_SHEETS:
                sheets.append((offset, sheet_type, name))
        elif kind == _SST and len(body) >= 8:
            total = min(struct.unpack_from("<I", body, 4)[0], _MAX_SST)
            reader = _Reader(parts, 8)
            for _ in range(total):
                try:
                    shared.append(reader.string(2))
                except XlsReadError:
                    break  # a cut table keeps the strings read so far
    if first:
        raise XlsReadError("broken")
    date_xf = [_is_date_format(code, custom) for code in formats]
    out: list[str] = []
    total_chars = 0
    for offset, sheet_type, name in sheets:
        if sheet_type != 0 or offset >= len(data):
            continue  # a chart, a macro or a VB module sheet holds no cells
        rows = _sheet_cells(data, offset, shared, date_xf, date1904)
        if not rows:
            continue
        lines = [f"[시트: {name}]"]
        first_column = min(column for cells in rows.values() for column in cells)
        for row in sorted(rows):
            cells = rows[row]
            line = "\t".join(cells.get(column, "") for column in range(first_column, max(cells) + 1)).rstrip()
            if line.strip():
                lines.append(line)
        if len(lines) < 2:
            continue
        block = "\n".join(lines)
        total_chars += len(block) + 1
        if total_chars > MAX_TEXT_CHARS:
            raise XlsReadError("too-big")
        out.append(block)
    return "\n\n".join(out).strip()


def _sheet_cells(data: bytes, offset: int, shared, date_xf, date1904) -> dict[int, dict[int, str]]:
    rows: dict[int, dict[int, str]] = {}
    count = 0
    formula_at = None  # (row, column) of a FORMULA whose text result follows in a STRING record

    def put(row: int, column: int, text: str) -> None:
        nonlocal count
        text = text.replace("\r\n", " ").replace("\n", " ").replace("\t", " ").strip()
        if not text:
            return
        count += 1
        if count > _MAX_CELLS:
            raise XlsReadError("too-big")
        rows.setdefault(row, {})[column] = text

    def number(row: int, column: int, xf: int, value: float) -> None:
        as_date = 0 <= xf < len(date_xf) and date_xf[xf]
        put(row, column, _number_text(value, as_date, date1904))

    started = False
    nested = 0  # an embedded chart or object substream (its own BOF … EOF) holds no cells of this sheet
    for kind, parts in _records(data, offset):
        body = parts[0]
        if not started:
            if kind != _BOF:
                return {}
            started = True
            continue
        if kind == _BOF:
            nested += 1
            continue
        if kind == _EOF:
            if nested:
                nested -= 1
                continue
            break
        if nested:
            continue
        if kind == _STRING and formula_at is not None:
            put(*formula_at, _Reader(parts).string(2))
            formula_at = None
            continue
        formula_at = None
        if kind in (_LABELSST, _NUMBER, _RK, _FORMULA, _BOOLERR, _LABEL, _RSTRING) and len(body) < 6:
            continue
        if kind == _LABELSST and len(body) >= 10:
            row, column, _xf, index = struct.unpack_from("<HHHI", body, 0)
            if index < len(shared):
                put(row, column, shared[index])
        elif kind in (_LABEL, _RSTRING) and len(body) >= 9:
            row, column = struct.unpack_from("<HH", body, 0)
            put(row, column, _Reader(parts, 6).string(2))
        elif kind == _NUMBER and len(body) >= 14:
            row, column, xf = struct.unpack_from("<HHH", body, 0)
            number(row, column, xf, struct.unpack_from("<d", body, 6)[0])
        elif kind == _RK and len(body) >= 10:
            row, column, xf, value = struct.unpack_from("<HHHI", body, 0)
            number(row, column, xf, _rk(value))
        elif kind == _MULRK and len(body) >= 12:
            row, first = struct.unpack_from("<HH", body, 0)
            for index in range((len(body) - 6) // 6):
                xf, value = struct.unpack_from("<HI", body, 4 + index * 6)
                number(row, first + index, xf, _rk(value))
        elif kind == _FORMULA and len(body) >= 14:
            row, column, xf = struct.unpack_from("<HHH", body, 0)
            result = body[6:14]
            if result[6:8] == b"\xff\xff":
                if result[0] == 0:
                    formula_at = (row, column)
                elif result[0] == 1:
                    put(row, column, "TRUE" if result[2] else "FALSE")
            else:
                number(row, column, xf, struct.unpack("<d", result)[0])
        elif kind == _BOOLERR and len(body) >= 8:
            row, column = struct.unpack_from("<HH", body, 0)
            if body[7] == 0:
                put(row, column, "TRUE" if body[6] else "FALSE")
    return rows
