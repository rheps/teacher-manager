"""도우미 창 아이콘 생성기 (WIN-TOOL-01, 3단계) — stdlib만.

투명 배경 + 파란 선(#3182F6)으로 그린 봉투. 시안(prototype-2026-12-07-home-two-cards.html)의 도우미 그림
(24 격자: 둥근 네모 2.5,5 19×14.5 r2.5, 덮개 3.5,7.5 → 12,13.5 → 20.5,7.5)과 같은 꼴이다.
그리는 방법은 make_attendance_icon.py와 같고, 그 스크립트의 모양 값만 바꿔 쓴다.
"""
from __future__ import annotations

from pathlib import Path

import make_attendance_icon as base

base._BOX = (2.5, 5.0, 21.5, 19.5, 2.5)
base._SEGMENTS = (((3.5, 7.5), (12.0, 13.5)), ((12.0, 13.5), (20.5, 7.5)))

if __name__ == "__main__":
    target = Path(__file__).resolve().parent / "notes.ico"
    target.write_bytes(base.build_ico())
    print(f"wrote {target} ({target.stat().st_size} bytes)")
