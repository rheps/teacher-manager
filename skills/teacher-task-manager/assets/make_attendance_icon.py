"""출결관리 창 아이콘 생성기 (WIN-TOOL-01) — stdlib만.

투명 배경 + 파란 선(#3182F6)으로 그린 달력과 체크. 시안(prototype-2026-12-07-home-two-cards.html)의
출결관리 그림(24 격자: 둥근 네모 3.5,5 17×15.5 r2.5, 고리 둘, 체크)과 같은 꼴이다.
teacher-manager.ico(파란 V)는 make_icon.py가 만들며 이 스크립트는 건드리지 않는다.
"""
from __future__ import annotations

from pathlib import Path

import make_icon

BLUE = make_icon.BLUE
SIZES = make_icon.SIZES
# 작은 크기에서는 선이 사라지지 않게 조금 굵게 그린다 (24 격자 기준 반두께).
_HALF = {256: 0.95, 48: 1.0, 32: 1.1, 16: 1.25}
_BOX = (3.5, 5.0, 20.5, 20.5, 2.5)  # x0, y0, x1, y1, 모서리
_SEGMENTS = (
    ((8.0, 3.0), (8.0, 6.5)), ((16.0, 3.0), (16.0, 6.5)),
    ((8.5, 13.5), (11.0, 16.0)), ((11.0, 16.0), (15.5, 11.5)),
)
_PAD = 1.0  # 24 격자 둘레에 두는 여백 없이 꽉 채우면 16px에서 잘려 보인다


def _box_distance(x: float, y: float) -> float:
    x0, y0, x1, y1, r = _BOX
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    qx, qy = abs(x - cx) - ((x1 - x0) / 2 - r), abs(y - cy) - ((y1 - y0) / 2 - r)
    outside = (max(qx, 0.0) ** 2 + max(qy, 0.0) ** 2) ** 0.5
    return abs(outside + min(max(qx, qy), 0.0) - r)


def _render(size: int) -> bytes:
    half = _HALF.get(size, 1.0)
    span = 24.0 + 2 * _PAD - 4.0   # 그림은 3~20.5 사이라 조금 키운다
    origin = 2.0 - _PAD

    def inside(u: float, v: float) -> bool:
        x, y = origin + u * span, origin + v * span - 0.25
        if _box_distance(x, y) <= half:
            return True
        return any(make_icon._dist_seg(x, y, ax, ay, bx, by) <= half for (ax, ay), (bx, by) in _SEGMENTS)

    ss = make_icon.SS
    big = size * ss
    out = bytearray(size * size * 4)
    for py in range(size):
        for px in range(size):
            hit = 0
            for sy in range(ss):
                for sx in range(ss):
                    hit += inside((px * ss + sx + 0.5) / big, (py * ss + sy + 0.5) / big)
            i = (py * size + px) * 4
            out[i], out[i + 1], out[i + 2] = BLUE
            out[i + 3] = 255 * hit // (ss * ss)
    return bytes(out)


def build_ico() -> bytes:
    import struct

    images = [(size, make_icon._png(size, _render(size))) for size in SIZES]
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries, blobs = bytearray(), bytearray()
    for size, png in images:
        dim = 0 if size >= 256 else size
        entries += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png), offset)
        blobs += png
        offset += len(png)
    return header + bytes(entries) + bytes(blobs)


if __name__ == "__main__":
    target = Path(__file__).resolve().parent / "attendance.ico"
    target.write_bytes(build_ico())
    print(f"wrote {target} ({target.stat().st_size} bytes)")
