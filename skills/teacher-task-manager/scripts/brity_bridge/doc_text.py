"""옛 .doc(Word 97~2003 바이너리)에서 글자만 뽑는다. 표준 라이브러리 전용 (ATT-OFFICE-01).

.doc = CFB(OLE 복합 문서) 컨테이너 + WordDocument 스트림(FIB) + 0Table/1Table 스트림(조각 표).
MS-DOC 규격의 FIB → Clx → 조각 표(PlcPcd) 순서로 본문·각주·미주·글상자 글자를 읽는다.
서식 변환이 아니라 Gemini 분석용 글자 추출이 목적이다. 프로그램을 띄우지 않고 COM도 쓰지 않는다.
읽을 수 없는 파일(암호, 손상, Word 6/95, CFB가 아닌 파일)은 DocReadError 하나로 끝낸다.
"""
from __future__ import annotations

import bisect
import struct
from pathlib import Path

MAX_DOC_BYTES = 50 * 1024 * 1024  # attach_read.MAX_ATTACHMENT_BYTES와 같은 상한
MAX_TEXT_CHARS = 2_000_000
_MAX_PIECES = 200_000
_MAX_FKP_PAGES = 20_000
_MAX_FIELD_DEPTH = 1000
_CFB_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_FREE = 0xFFFFFFFF
_END = 0xFFFFFFFE
_NO_ENTRY = 0xFFFFFFFF
_SPRM_PFTTP = 0x2417  # 표의 줄 끝 문단
_ROW_END = ""  # 줄 끝 표시(안쪽에서만 쓰는 자리)

# MS-DOC 2.9.73 FcCompressed: 한 바이트 글자 가운데 이 값만 따로 바꾸고 나머지는 그 값 그대로다.
_COMPRESSED_MAP = {
    0x82: 0x201A, 0x83: 0x0192, 0x84: 0x201E, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
    0x88: 0x02C6, 0x89: 0x2030, 0x8A: 0x0160, 0x8B: 0x2039, 0x8C: 0x0152, 0x91: 0x2018,
    0x92: 0x2019, 0x93: 0x201C, 0x94: 0x201D, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
    0x98: 0x02DC, 0x99: 0x2122, 0x9A: 0x0161, 0x9B: 0x203A, 0x9C: 0x0153, 0x9F: 0x0178,
}


class DocReadError(Exception):
    pass


def _u16(data: bytes, offset: int) -> int:
    if offset < 0 or offset + 2 > len(data):
        raise DocReadError("자료가 모자람")
    return struct.unpack_from("<H", data, offset)[0]


def _u32(data: bytes, offset: int) -> int:
    if offset < 0 or offset + 4 > len(data):
        raise DocReadError("자료가 모자람")
    return struct.unpack_from("<I", data, offset)[0]


class _Cfb:
    """필요한 스트림만 읽는 작은 CFB 읽개. 모든 사슬은 구역 수만큼만 따라간다."""

    def __init__(self, raw: bytes) -> None:
        if len(raw) < 512 or raw[:8] != _CFB_MAGIC:
            raise DocReadError("CFB 파일이 아님")
        self.raw = raw
        major = _u16(raw, 26)
        sector_shift = _u16(raw, 30)
        mini_shift = _u16(raw, 32)
        if (major, sector_shift) not in ((3, 9), (4, 12)) or mini_shift != 6:
            raise DocReadError("CFB 머리가 잘못됨")
        self.sector_size = 1 << sector_shift
        self.mini_size = 1 << mini_shift
        self.sector_count = max(0, (len(raw) - self.sector_size) // self.sector_size + 1)
        self.mini_cutoff = _u32(raw, 56)
        per_sector = self.sector_size // 4

        difat = list(struct.unpack_from("<109I", raw, 76))
        sector, steps = _u32(raw, 68), 0
        while sector not in (_END, _FREE):
            steps += 1
            # FAT 구역은 파일의 구역 수보다 많을 수 없다. 자기 자신을 가리키는 사슬이 목록을 키우기 전에 끝낸다.
            if steps > self.sector_count or len(difat) > 109 + self.sector_count + per_sector:
                raise DocReadError("DIFAT 사슬이 잘못됨")
            entries = struct.unpack(f"<{per_sector}I", self._sector(sector))
            difat += entries[:-1]
            sector = entries[-1]
        fat: list[int] = []
        for fat_sector in difat:
            if fat_sector in (_END, _FREE):
                continue
            if len(fat) > 2 * self.sector_count + per_sector:
                raise DocReadError("FAT가 파일보다 큼")
            fat += struct.unpack(f"<{per_sector}I", self._sector(fat_sector))
        self.fat = fat

        directory = self._chain(_u32(raw, 48), None)
        self.entries: list[tuple[str, int, int, int, int, int, int]] = []
        for pos in range(0, len(directory) - 127, 128):
            chunk = directory[pos : pos + 128]
            name_len = _u16(chunk, 64)
            name = chunk[: max(0, min(name_len, 64) - 2)].decode("utf-16-le", errors="replace")
            left, right, child = struct.unpack_from("<III", chunk, 68)
            start = _u32(chunk, 116)
            size = struct.unpack_from("<Q", chunk, 120)[0]
            if major == 3:
                size &= 0xFFFFFFFF
            self.entries.append((name, chunk[66], left, right, child, start, size))
        if not self.entries or self.entries[0][1] != 5:
            raise DocReadError("루트 항목이 없음")
        root = self.entries[0]
        self._mini_container: bytes | None = None
        self._mini_fat: list[int] | None = None
        self._root_start, self._root_size = root[5], root[6]
        self._mini_fat_start = _u32(raw, 60)

        # 루트 바로 아래 항목만(끼워 넣은 개체 안의 같은 이름 스트림은 보지 않는다).
        self.top: dict[str, tuple[int, int]] = {}
        stack, seen = [root[4]], set()
        while stack:
            index = stack.pop()
            if index == _NO_ENTRY or index in seen or index >= len(self.entries):
                continue
            seen.add(index)
            name, kind, left, right, _child, start, size = self.entries[index]
            if kind == 2:
                self.top[name.upper()] = (start, size)  # CFB 이름은 대소문자를 가리지 않는다
            stack += [left, right]

    def _sector(self, sector: int) -> bytes:
        offset = (sector + 1) * self.sector_size
        data = self.raw[offset : offset + self.sector_size]
        if len(data) < self.sector_size:
            if not data:
                raise DocReadError("구역이 파일 밖에 있음")
            data = data + b"\x00" * (self.sector_size - len(data))
        return data

    def _chain(self, start: int, size: int | None) -> bytes:
        if size is not None and size > len(self.raw):
            raise DocReadError("스트림 크기가 파일보다 큼")
        out = bytearray()
        sector, steps = start, 0
        while sector not in (_END, _FREE):
            steps += 1
            if sector >= len(self.fat) or steps > self.sector_count:
                raise DocReadError("FAT 사슬이 잘못됨")
            out += self._sector(sector)
            if size is not None and len(out) >= size:
                break
            sector = self.fat[sector]
        return bytes(out if size is None else out[:size])

    def _mini(self, start: int, size: int) -> bytes:
        if self._mini_container is None:
            self._mini_container = self._chain(self._root_start, self._root_size)
            self._mini_fat = []
            raw_fat = self._chain(self._mini_fat_start, None)
            self._mini_fat = list(struct.unpack(f"<{len(raw_fat) // 4}I", raw_fat[: len(raw_fat) // 4 * 4]))
        container, mini_fat = self._mini_container, self._mini_fat or []
        if size > len(container):
            raise DocReadError("작은 스트림 크기가 잘못됨")
        out = bytearray()
        sector, steps = start, 0
        while sector not in (_END, _FREE) and len(out) < size:
            steps += 1
            if sector >= len(mini_fat) or steps > len(mini_fat):
                raise DocReadError("작은 FAT 사슬이 잘못됨")
            out += container[sector * self.mini_size : (sector + 1) * self.mini_size]
            sector = mini_fat[sector]
        return bytes(out[:size])

    def stream(self, name: str) -> bytes:
        if name.upper() not in self.top:
            raise DocReadError(f"{name} 스트림이 없음")
        start, size = self.top[name.upper()]
        data = self._mini(start, size) if size < self.mini_cutoff else self._chain(start, size)
        if len(data) < size:
            raise DocReadError("스트림이 잘림")
        return data


def _pieces(table: bytes, fc_clx: int, lcb_clx: int) -> list[tuple[int, int, int, bool]]:
    """조각 표 → (cp 시작, cp 끝, WordDocument 안의 자리, 한 바이트 글자인지)."""
    if lcb_clx <= 0 or fc_clx < 0 or fc_clx + lcb_clx > len(table):
        raise DocReadError("조각 표 자리가 잘못됨")
    clx = table[fc_clx : fc_clx + lcb_clx]
    pos = 0
    while pos < len(clx) and clx[pos] == 0x01:  # Prc: 건너뛴다
        pos += 3 + _u16(clx, pos + 1)
    if pos >= len(clx) or clx[pos] != 0x02:
        raise DocReadError("조각 표가 없음")
    lcb = _u32(clx, pos + 1)
    plc = clx[pos + 5 : pos + 5 + lcb]
    if len(plc) < lcb or lcb < 16 or (lcb - 4) % 12:
        raise DocReadError("조각 표 크기가 잘못됨")
    count = (lcb - 4) // 12
    if count > _MAX_PIECES:
        raise DocReadError("조각이 너무 많음")
    cps = struct.unpack_from(f"<{count + 1}I", plc, 0)
    pieces = []
    for index in range(count):
        fc_raw = _u32(plc, (count + 1) * 4 + index * 8 + 2)
        compressed = bool(fc_raw & 0x40000000)
        fc = fc_raw & 0x3FFFFFFF
        start, end = cps[index], cps[index + 1]
        if end < start:
            raise DocReadError("조각 순서가 잘못됨")
        pieces.append((start, end, fc // 2 if compressed else fc, compressed))
    return pieces


def _piece_text(word: bytes, piece: tuple[int, int, int, bool], cp_from: int, cp_to: int,
                row_ends: list[int] | tuple[int, ...] = ()) -> str:
    """조각의 글자. row_ends(표의 줄 끝 cp)에 있는 칸 표시(0x07)는 _ROW_END로 바꾼다.

    cp 한 자리는 UTF-16 코드 단위 하나다. BMP 밖 글자(대리 쌍)는 풀고 나면 글자 하나가 되므로
    두 바이트 조각의 줄 끝 자리는 풀기 전 바이트에서 바꾼다.
    """
    start, _end, offset, compressed = piece
    width = 1 if compressed else 2
    begin = offset + (cp_from - start) * width
    stop = offset + (cp_to - start) * width
    if begin < 0 or stop > len(word):
        raise DocReadError("글자 자리가 파일 밖에 있음")
    data = word[begin:stop]
    if compressed:
        text = data.decode("latin-1").translate(_COMPRESSED_MAP)  # 한 바이트가 글자 하나
        if row_ends:
            chars = list(text)
            for cp in row_ends:
                at = cp - cp_from
                if 0 <= at < len(chars) and chars[at] == "\x07":
                    chars[at] = _ROW_END
            text = "".join(chars)
        return text
    if row_ends:
        buffer = bytearray(data)
        for cp in row_ends:
            at = (cp - cp_from) * 2
            if at >= 0 and buffer[at : at + 2] == b"\x07\x00":
                buffer[at : at + 2] = _ROW_END.encode("utf-16-le")
        data = bytes(buffer)
    return data.decode("utf-16-le", errors="replace")


def _row_end_cps(word: bytes, table: bytes, pieces: list[tuple[int, int, int, bool]]) -> set[int]:
    """표의 줄 끝 표시(문단 속성 sprmPFTtp)가 있는 글자 자리. 못 읽으면 빈 집합(칸은 탭으로만 나뉜다)."""
    try:
        fc_plc, lcb_plc = _u32(word, 0x102), _u32(word, 0x106)
        if lcb_plc < 12 or fc_plc + lcb_plc > len(table):
            return set()
        count = (lcb_plc - 4) // 8
        if count > _MAX_FKP_PAGES:
            return set()
        ends: list[int] = []
        for index in range(count):
            page = (_u32(table, fc_plc + (count + 1) * 4 + index * 4) & 0x3FFFFF) * 512
            fkp = word[page : page + 512]
            if len(fkp) < 512:
                continue
            crun = fkp[511]
            if 4 * (crun + 1) + 13 * crun > 511:
                continue
            for run in range(crun):
                at = fkp[4 * (crun + 1) + 13 * run] * 2
                if not at or at + 2 > 511:
                    continue
                size = fkp[at] * 2 - 1
                at += 1
                if size < 0:
                    size = fkp[at] * 2
                    at += 1
                grpprl = fkp[at + 2 : min(at + size, 511)]  # istd 2바이트 뒤
                if _has_row_end(grpprl):
                    ends.append(_u32(fkp, 4 * (run + 1)))
        if len(ends) * len(pieces) > 5_000_000:
            return set()
        result = set()
        for fc_end in ends:
            for start, end, offset, compressed in pieces:
                width = 1 if compressed else 2
                last = fc_end - width
                if offset <= last < offset + (end - start) * width:
                    result.add(start + (last - offset) // width)
                    break
        return result
    except (DocReadError, struct.error, IndexError):
        return set()


def _has_row_end(grpprl: bytes) -> bool:
    pos = 0
    while pos + 2 <= len(grpprl):
        sprm = grpprl[pos] | (grpprl[pos + 1] << 8)
        pos += 2
        spra = sprm >> 13
        if spra == 6:
            if pos >= len(grpprl):
                return False
            if sprm == 0xD608:  # sprmTDefTable: 길이 2바이트
                if pos + 2 > len(grpprl):
                    return False
                size = (grpprl[pos] | (grpprl[pos + 1] << 8)) + 1
            elif sprm == 0xC615 and grpprl[pos] == 255:  # sprmPChgTabs의 긴 꼴은 풀지 않는다
                return False
            else:
                size = grpprl[pos] + 1
        else:
            size = (1, 1, 2, 4, 2, 2, 0, 3)[spra]
        if sprm == _SPRM_PFTTP and pos < len(grpprl) and grpprl[pos] == 1:
            return True
        pos += size
    return False


def _clean(text: str, fields: bool = True) -> str:
    out: list[str] = []
    # 필드: 0x13 시작 · 0x14 가름 · 0x15 끝. 시작~가름(명령)은 버리고 가름~끝(결과)만 남긴다.
    # hidden: 열린 필드마다 아직 명령 쪽인지. hiding: 그 가운데 참인 개수(글자마다 목록을 훑지 않는다).
    hidden: list[bool] = []
    hiding = 0
    for char in text:
        code = ord(char)
        if code == 0x13:
            if fields:
                if len(hidden) >= _MAX_FIELD_DEPTH:  # 지나치게 깊은 겹침: 짝이 맞지 않는 필드처럼 다룬다
                    return _clean(text, fields=False)
                hidden.append(True)
                hiding += 1
            continue
        if code == 0x14:
            if hidden and hidden[-1]:
                hidden[-1] = False
                hiding -= 1
            continue
        if code == 0x15:
            if hidden and hidden.pop():
                hiding -= 1
            continue
        if hiding:
            continue
        if char == _ROW_END:
            out.append("\n")
        elif code in (0x0D, 0x0B, 0x0C, 0x0A):
            out.append("\n")
        elif code == 0x07:
            out.append("\t")
        elif code == 0x1E:
            out.append("-")
        elif code == 0xA0:
            out.append(" ")
        elif code == 0x09 or code >= 0x20 and not 0x7F <= code <= 0x9F and not 0xE000 <= code <= 0xF8FF and code != 0xFFFD:
            out.append(char)
    if hidden:  # 짝이 맞지 않는 필드 표시: 숨기지 않고 표시 글자만 뺀다
        return _clean(text, fields=False)
    lines = [line.rstrip(" \t") for line in "".join(out).split("\n")]
    kept: list[str] = []
    for line in lines:
        if line.strip() or (kept and kept[-1]):
            kept.append(line if line.strip() else "")
    return "\n".join(kept).strip()


def extract_doc_text_from_bytes(raw: bytes) -> str:
    try:
        cfb = _Cfb(raw)
        word = cfb.stream("WordDocument")
        if _u16(word, 2) < 0x00C0:
            raise DocReadError("Word 6/95 문서는 읽지 않음")
        if len(word) < 0x1AA or _u16(word, 0) != 0xA5EC:
            raise DocReadError("Word 97~2003 문서가 아님")
        flags = _u16(word, 0x0A)
        if flags & 0x0100 or flags & 0x8000:
            raise DocReadError("암호가 걸린 문서")
        table = cfb.stream("1Table" if flags & 0x0200 else "0Table")
        ccp_text, ccp_ftn, ccp_hdd, _ccp_mcr, ccp_atn, ccp_edn, ccp_txbx = struct.unpack_from("<7i", word, 0x4C)
        if min(ccp_text, ccp_ftn, ccp_hdd, ccp_atn, ccp_edn, ccp_txbx) < 0:
            raise DocReadError("글자 수가 잘못됨")
        pieces = _pieces(table, _u32(word, 0x1A2), _u32(word, 0x1A6))
        row_ends = sorted(_row_end_cps(word, table, pieces))
        # 글자 순서: 본문 · 각주 · 머리말/꼬리말 · 메모 · 미주 · 글상자. 머리말과 메모는 뺀다.
        after_ftn = ccp_text + ccp_ftn
        after_atn = after_ftn + ccp_hdd + ccp_atn
        ranges = [(0, ccp_text), (ccp_text, after_ftn), (after_atn, after_atn + ccp_edn),
                  (after_atn + ccp_edn, after_atn + ccp_edn + ccp_txbx)]
        parts: list[str] = []
        total = 0
        for cp_from, cp_to in ranges:
            chunks: list[str] = []
            for piece in pieces:
                lo, hi = max(cp_from, piece[0]), min(cp_to, piece[1])
                if lo >= hi:
                    continue
                total += hi - lo
                if total > MAX_TEXT_CHARS:
                    raise DocReadError("글자가 너무 많음")
                marks = row_ends[bisect.bisect_left(row_ends, lo) : bisect.bisect_left(row_ends, hi)]
                chunks.append(_piece_text(word, piece, lo, hi, marks))
            cleaned = _clean("".join(chunks))
            if cleaned:
                parts.append(cleaned)
        return "\n\n".join(parts)
    except DocReadError:
        raise
    except (struct.error, IndexError, ValueError, OverflowError, MemoryError) as error:
        raise DocReadError("문서 구조를 읽지 못함") from error


def extract_doc_text(path: Path) -> str:
    """읽은 글자를 돌려준다. 읽을 수 없으면 DocReadError(파일을 열지 못하면 OSError)."""
    path = Path(path)
    if path.stat().st_size > MAX_DOC_BYTES:
        raise DocReadError("파일이 너무 큼")
    return extract_doc_text_from_bytes(path.read_bytes())
