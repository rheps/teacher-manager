"""NEIS-AUTO-01: the browser window the program opens for NEIS, and the few things it does in it.

Edge first, then Chrome, in a profile of its own (never the teacher's everyday window). The program talks to it through
a pair of inherited pipes (--remote-debugging-pipe), so no port is open and no other program on the PC can drive the
signed-in window. Clicks and keys go to that window only; the PC's own mouse does not move.

The teacher signs in with the certificate. This module never types a password, never presses 마감취소, and uses no AI.
[출결마감] is pressed only by close_day(), which neis_auto calls for a day the teacher asked to close (owner 2026-12-16).
Every cell is found by the name NEIS gives it (「9행 마감」) at the moment it is needed, never by a stored place, and the
student's number and name are read again before each press. What is not as expected stops the run.
"""
from __future__ import annotations

import json
import msvcrt
import os
import re
import subprocess
import threading
import time
from pathlib import Path

PORTAL = "https://goe.eduptl.kr/"
NEIS_HOST = "https://goe.neis.go.kr/"
_FLAGS = ["--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--window-size=1400,950",
          "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
          "--disable-background-timer-throttling", "--disable-features=CalculateNativeWinOcclusion"]


# 출결마감 was never pressed on the real NEIS from this program (2026-12-16). These two are what the practice page says
# (scripts/neis-dev): the question after [출결마감] and the notice after it. A dialog that says anything else is not
# answered: the run stops and the teacher reads it. Add a real sentence here only after it was seen on the real NEIS.
CLOSE_ASK = re.compile(r"^(출결\s*)?마감\s*하시겠습니까\s*\??$")
CLOSE_DONE = re.compile(r"^(출결\s*)?마감\s*되었습니다\s*\.?$")

# NEIS-SLOW-01 (owner 2026-12-18, after NEIS was overloaded at school): how long a slow NEIS is waited for, in seconds.
# SLOW: the first screen, each menu, the attendance page, the grade and class. SLOW_DAY: the table of one day.
SLOW, SLOW_DAY = 60.0, 90.0


class NeisError(Exception):
    """A stop with a code the screen has a sentence for."""

    def __init__(self, code: str, detail: str = ""):
        super().__init__(code)
        self.code, self.detail = code, detail


def browsers() -> list[tuple[str, str]]:
    roots = [os.environ.get(k, "") for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    out = []
    for name, tail in (("Edge", r"Microsoft\Edge\Application\msedge.exe"), ("Chrome", r"Google\Chrome\Application\chrome.exe")):
        path = next((os.path.join(r, tail) for r in roots if r and os.path.isfile(os.path.join(r, tail))), "")
        if path:
            out.append((name, path))
    return out


class Browser:
    """One browser process and its DevTools pipe."""

    def __init__(self, name: str, exe: str, profile: Path, url: str = PORTAL):
        self.name = name
        self._id, self._lock = 0, threading.Lock()
        self._wait: dict[int, list] = {}
        self.dead = False
        profile.mkdir(parents=True, exist_ok=True)
        to_r, to_w = os.pipe()
        from_r, from_w = os.pipe()
        handles = [msvcrt.get_osfhandle(to_r), msvcrt.get_osfhandle(from_w)]
        for h in handles:
            os.set_handle_inheritable(h, True)
        info = subprocess.STARTUPINFO()
        info.lpAttributeList = {"handle_list": handles}
        try:
            self.process = subprocess.Popen(
                [exe, f"--user-data-dir={profile}", f"--remote-debugging-io-pipes={handles[0]},{handles[1]}", *_FLAGS, url],
                startupinfo=info, close_fds=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except OSError as error:
            for fd in (to_r, to_w, from_r, from_w):
                os.close(fd)
            raise NeisError("BROWSER_START") from error
        os.close(to_r)
        os.close(from_w)
        self._out, self._in = to_w, from_r
        threading.Thread(target=self._read, name="neis-pipe", daemon=True).start()

    def _read(self):
        buffer = b""
        while True:
            try:
                part = os.read(self._in, 1 << 16)
            except OSError:
                part = b""
            if not part:
                break
            buffer += part
            *messages, buffer = buffer.split(b"\0")
            for raw in messages:
                message = json.loads(raw)
                slot = self._wait.pop(message.get("id", 0), None)
                if slot:
                    slot[1] = message
                    slot[0].set()
        self.dead = True
        for slot in list(self._wait.values()):
            slot[0].set()

    def call(self, method: str, params: dict | None = None, session: str = "", timeout: float = 20.0) -> dict:
        if self.dead:
            raise NeisError("BROWSER_CLOSED")
        slot = [threading.Event(), None]
        with self._lock:
            self._id += 1
            number = self._id
            self._wait[number] = slot
            message = {"id": number, "method": method, "params": params or {}}
            if session:
                message["sessionId"] = session
            data = json.dumps(message).encode() + b"\0"
            try:
                while data:
                    data = data[os.write(self._out, data):]
            except OSError as error:
                self.dead = True
                raise NeisError("BROWSER_CLOSED") from error
        if not slot[0].wait(timeout):
            self._wait.pop(number, None)
            raise NeisError("NO_ANSWER", method)
        if slot[1] is None:
            raise NeisError("BROWSER_CLOSED")
        if "error" in slot[1]:
            raise NeisError("PAGE_GONE", method)
        return slot[1].get("result", {})

    def pages(self) -> list[dict]:
        return [t for t in self.call("Target.getTargets")["targetInfos"] if t.get("type") == "page"]

    def attach(self, target_id: str) -> str:
        session = self.call("Target.attachToTarget", {"targetId": target_id, "flatten": True})["sessionId"]
        # The window may be covered or minimized while the teacher works on something else.
        self.call("Emulation.setFocusEmulationEnabled", {"enabled": True}, session)
        self.call("Page.setWebLifecycleState", {"state": "active"}, session)
        self.call("Page.startScreencast", {"format": "jpeg", "quality": 10, "everyNthFrame": 10}, session)
        return session

    def close(self):
        try:
            self.call("Browser.close", timeout=5)
        except NeisError:
            pass
        try:
            self.process.wait(5)
        except subprocess.TimeoutExpired:
            self.process.terminate()


# The page side. It only reads, and says where a named thing is now; the press itself is a real mouse event.
PAGE_JS = r"""
(() => {
  const shown = e => !!e && e.getClientRects().length > 0;
  const label = e => (e.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
  const text = e => (e.textContent || '').replace(/\s+/g, ' ').trim();
  const all = (s, r) => [...(r || document).querySelectorAll(s)].filter(shown);
  const grid = () => all('[role=grid]').find(g => label(g) === '일일출결관리 테이블');
  const dialog = () => all('[role=dialog],[role=alertdialog]').pop() || null;
  const off = e => /cl-disabled/.test(e.className) || e.getAttribute('aria-disabled') === 'true';
  const button = (name, root) => all('[role=button],button', root).find(b => (label(b) || text(b)) === name || text(b) === name);
  const combo = head => { const c = all('[role=combobox]').find(x => label(x).startsWith(head + ',')); return c ? label(c).split(',').pop().trim() : ''; };
  const CELL = /^(\d+)행 (?:마지막 (?:행|열) )*(번호|성명|마감|조회|\d교시|종례|사유)(?: (.*))?$/;
  const cells = () => { const out = [], g = grid(); if (!g) return out;
    for (const c of g.querySelectorAll('[role=gridcell]')) { const m = label(c).match(CELL); if (m) out.push({ row: +m[1], col: m[2], el: c,
      value: (m[3] || '').replace(/편집창|읽기전용/g, '').trim() }); }
    return out; };
  const heading = () => { const w = document.createTreeWalker(document.body || document, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const m = n.data.match(/(\d+)학년 (\d+)반 ([\d.]+)\((.)\)/); if (m && shown(n.parentElement)) return { grade: m[1], cls: m[2], date: m[3] }; } return null; };
  const loading = () => { const w = document.createTreeWalker(document.body || document, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) if (n.data.includes('로딩 중') && shown(n.parentElement)) return true; return false; };
  const api = {
    state() {
      const date = all('input').find(i => label(i) === '일자'), save = button('저장'), shut = button('출결마감'), d = dialog(), rows = {};
      const says = e => { const c = e.cloneNode(true); c.querySelectorAll('[role=button],button').forEach(b => b.remove()); return text(c).slice(0, 300); };
      for (const c of cells()) { const r = rows[c.row] = rows[c.row] || { row: c.row, marks: {} };
        if (c.col === '번호') r.n = c.value; else if (c.col === '성명') r.name = c.value; else if (c.col === '마감') r.close = c.value;
        else if (c.col === '사유') { const i = c.el.querySelector('input'); r.reason = (i && i.value) || c.value || text(c.el); }
        else r.marks[c.col] = c.value; }
      const g = grid(), cols = g ? [...g.querySelectorAll('[role=columnheader]')].map(label).filter(x => /^(조회|\d교시|종례)$/.test(x)) : [];
      // NEIS-ROWS-01: 「Total 21」 above the table (seen on the owner's screen 2026-12-18): how many rows the table has.
      let total = 0; { const w = document.createTreeWalker(document.body || document, NodeFilter.SHOW_TEXT); let n;
        while ((n = w.nextNode())) { const m = n.data.trim().match(/^Total\s*(\d+)$/); if (m && shown(n.parentElement)) { total = +m[1]; break; } } }
      return { attendance: !!date && !!g, date: date ? date.value : '', head: heading(), loading: loading(), total, grade: combo('계열학년학과'), cls: combo('반'),
        year: combo('학년도'), cols, rows: Object.values(rows), canSave: !!save && !off(save), canClose: !!shut && !off(shut),
        dialog: d ? { text: text(d).slice(0, 300), says: says(d), buttons: all('[role=button],button', d).map(text).filter(Boolean) } : null };
    },
    find(what) {
      const d = dialog();
      if (what.cell) { const list = cells(), one = list.filter(c => c.col === '번호' && c.value === what.n).map(c => c.row);
        if (one.length !== 1 || !list.some(c => c.row === one[0] && c.col === '성명' && c.value === what.name)) return null;
        const c = list.find(x => x.row === one[0] && x.col === what.cell); return c ? c.el : null; }
      if (what.radio) return d && all('[role=radio]', d).find(r => (label(r) || text(r)) === what.radio);
      if (what.checked) return d && all('[role=radio]', d).find(r => (label(r) || text(r)) === what.checked && r.getAttribute('aria-checked') === 'true');
      if (what.reason) return d && all('input', d).find(i => !['radio', 'checkbox'].includes(i.type));
      if (what.answer) return d && button(what.answer, d);
      if (what.button) return button(what.button);
      if (what.date) return all('input').find(i => label(i) === '일자');
      if (what.menu) { const item = name => [...document.querySelectorAll('a')].filter(x => shown(x) && [...x.querySelectorAll('*')].some(y => shown(y) &&
          [...y.childNodes].some(n => n.nodeType === 3 && n.data.trim() === name)));
        if (what.menu === 'top') return item('학급담임')[0];
        if (what.menu === 'leaf') return item('출결관리').find(x => !x.getAttribute('role'));
        const head = item('학적')[0];
        return head && item('출결관리').find(x => x.getAttribute('role') === 'link' && (head.compareDocumentPosition(x) & 4)); }
      return null;
    },
    place(what) {
      const e = api.find(what); if (!e) return { found: false };
      if (off(e)) return { found: true, off: true };
      let r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      const hit = () => { const h = document.elementFromPoint(x, y); return !!h && (h === e || e.contains(h)); };
      if (!hit()) { e.scrollIntoView({ block: 'center' }); r = e.getBoundingClientRect(); x = r.x + r.width / 2; y = r.y + r.height / 2; }
      return { found: true, x, y, hit: hit(), value: e.value || '' };
    },
    // NEIS-ROWS-01: where the mouse wheel turns the table: over a 성명 cell in view (never a cell that is edited), at the
    // height of the middle of the table's part on screen.
    spot() {
      const g = grid(); if (!g) return null;
      const r = g.getBoundingClientRect(), top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
      const name = cells().filter(c => c.col === '성명' && shown(c.el)).map(c => c.el.getBoundingClientRect()).find(b => b.width > 0);
      if (bottom - top < 24 || !name) return null;
      return { x: name.x + name.width / 2, y: (top + bottom) / 2 };
    },
    // NEIS-SLOW-01: the first screen is drawn, nothing is loading, no window is open, and 학급담임 (or, on the
    // attendance page, the date field) is what a press at its place would reach.
    ready() {
      const d = dialog(), at = !!grid() && !!api.find({ date: 1 });
      const box = d ? (c => { c.querySelectorAll('[role=button],button').forEach(b => b.remove()); return text(c).slice(0, 300) || text(d).slice(0, 300); })(d.cloneNode(true)) : '';
      const spot = document.readyState === 'complete' && !loading() && !d ? api.place(at ? { date: 1 } : { menu: 'top' }) : {};
      return { ok: !!spot.found && !spot.off && !!spot.hit, dialog: !!d, says: box };
    },
  };
  return api;
})()
"""


class NeisPage:
    """The NEIS tab. Every public step either did what it says or raises NeisError."""

    def __init__(self, browser: Browser, session: str, cancelled=lambda: False):
        self._b, self._s, self._cancelled = browser, session, cancelled

    def _eval(self, expression: str):
        out = self._b.call("Runtime.evaluate", {"expression": expression, "returnByValue": True}, self._s)
        if "exceptionDetails" in out:
            raise NeisError("PAGE_CHANGED", "script")
        return out["result"].get("value")

    def state(self) -> dict:
        return self._eval(f"{PAGE_JS}.state()")

    def place(self, **what) -> dict:
        return self._eval(f"{PAGE_JS}.place({json.dumps(what, ensure_ascii=False)})")

    def until(self, test, code: str, seconds: float = 12.0, pause: float = 0.08):
        end = time.monotonic() + seconds
        while True:
            if self._cancelled():
                raise NeisError("CANCELLED")
            value = test()
            if value:
                return value
            if time.monotonic() > end:
                raise NeisError(code)
            time.sleep(pause)

    def click(self, code: str = "PAGE_CHANGED", seconds: float = 6.0, **what):
        spot = self.until(lambda: (p := self.place(**what))["found"] and (p.get("off") or p.get("hit")) and p, code, seconds)
        if spot.get("off"):
            # The detail of a DIALOG stop is quoted on the screen as what the window says: never a word of our own.
            raise NeisError(code, "" if code == "DIALOG" else "disabled")
        for kind in ("mousePressed", "mouseReleased"):
            self._b.call("Input.dispatchMouseEvent",
                         {"type": kind, "x": spot["x"], "y": spot["y"], "button": "left", "clickCount": 1}, self._s)

    def key(self, name: str, code: int, text: str = "", modifiers: int = 0):
        base = {"key": name, "code": name if len(name) > 1 else f"Digit{name}", "windowsVirtualKeyCode": code, "modifiers": modifiers}
        self._b.call("Input.dispatchKeyEvent", {**base, "type": "keyDown", **({"text": text} if text else {})}, self._s)
        self._b.call("Input.dispatchKeyEvent", {**base, "type": "keyUp"}, self._s)

    # ---- getting to the page and the day

    def wait_ready(self, seconds: float = SLOW):
        """NEIS-SLOW-01 (owner 2026-12-18): before the first press, wait until NEIS's first screen is drawn and 학급담임
        can be pressed. Right after the sign-in NEIS may still be loading or going to another address, so here, and only
        here, a page that cannot be asked yet is one that is not ready. A window that is already open (a notice of NEIS)
        is the teacher's to close: nothing in it is pressed. Still not ready at the end: DIALOG with the window's own
        words when one is open, otherwise MENU."""
        end, last = time.monotonic() + seconds, {}
        while True:
            if self._cancelled():
                raise NeisError("CANCELLED")
            try:
                last = self._eval(f"{PAGE_JS}.ready()") or {}
            except NeisError as error:
                if error.code not in ("PAGE_GONE", "PAGE_CHANGED"):
                    raise
                last = {}
            if last.get("ok"):
                return
            if time.monotonic() > end:
                raise NeisError("DIALOG", last.get("says") or "") if last.get("dialog") else NeisError("MENU")
            time.sleep(0.25)

    def open_attendance(self):
        """학급담임 → 학적 → 출결관리 → 출결관리, only when the page is not open yet."""
        self.wait_ready()
        if not self.state()["attendance"]:
            self.click("MENU", SLOW, menu="top")
            self.click("MENU", SLOW, menu="mega")
            self.click("MENU", SLOW, menu="leaf")
            self.until(lambda: self.state()["attendance"], "MENU", SLOW)
        # The page is drawn before NEIS fills in the homeroom class. One that stays empty is told apart from another
        # class by the class check (neis_auto._class): LOADING, not OTHER_CLASS.
        try:
            self.until(lambda: (now := self.state())["grade"] and now["cls"], "CLASS", SLOW)
        except NeisError as error:
            if error.code != "CLASS":
                raise

    def settled(self, day: str) -> dict:
        """The table of `day` (2026.11.27.), once the date field, the heading and the rows all say so."""
        state = self.state()
        head = state.get("head") or {}
        if state["dialog"]:
            raise NeisError("DIALOG", state["dialog"].get("says") or state["dialog"]["text"])
        return state if (not state["loading"] and state["rows"] and state["date"] == day and head.get("date") == day) else {}

    def go(self, iso: str, fresh: bool = False) -> dict:
        day = iso.replace("-", ".") + "."
        if not fresh and (state := self.settled(day)):
            return state
        for _ in range(3):
            if self.state()["date"] == day:
                break
            self.click(date=1)
            self.key("Home", 36)
            self.key("End", 35, modifiers=8)
            self.key("Delete", 46)
            time.sleep(0.2)
            self.key("Home", 36)
            for digit in iso.replace("-", ""):
                self.key(digit, 48 + int(digit), digit)
                time.sleep(0.12)
            self.key("Tab", 9)
            time.sleep(0.3)
        if self.state()["date"] != day:
            raise NeisError("DATE")
        self.until(lambda: not self.state()["loading"], "LOADING", SLOW_DAY)
        self.click(button="조회")
        time.sleep(0.5)
        empty = [0.0]

        def loaded():
            # A day without classes: NEIS empties the table and keeps the old heading.
            now = self.state()
            if now["rows"] or now["loading"] or now["date"] != day or now["dialog"]:
                empty[0] = 0.0
            else:
                empty[0] = empty[0] or time.monotonic()
                if time.monotonic() - empty[0] > 3:
                    return now
            return self.settled(day)

        state = self.until(loaded, "LOADING", SLOW_DAY)
        if not state["rows"]:
            return state
        # Two equal readings: the rows can still be filling in when the heading changes.
        while True:
            time.sleep(0.25)
            again = self.until(lambda: self.settled(day), "LOADING", SLOW_DAY)
            if again["rows"] == state["rows"]:
                return self.whole(iso, again)
            state = again

    # ---- every row of the table (NEIS-ROWS-01)

    def _wheel(self, dy: int, iso: str):
        spot = self._eval(f"{PAGE_JS}.spot()")
        if not spot:
            raise NeisError("TABLE_PART", iso)
        self._b.call("Input.dispatchMouseEvent", {"type": "mouseWheel", "x": spot["x"], "y": spot["y"], "deltaX": 0, "deltaY": dy}, self._s)
        time.sleep(0.3)

    @staticmethod
    def _same(a: dict, b: dict) -> bool:
        return all(a.get(k) == b.get(k) for k in ("n", "name", "close", "reason", "marks"))

    def whole(self, iso: str, state: dict | None = None) -> dict:
        """NEIS-ROWS-01 (owner 2026-12-18: on 11/5 a subject teacher's mark of a student did not come up in the
        comparison): every row of the day's table, not only the rows drawn now. A table may draw only the rows in view, and
        it may stand scrolled down, so the table is turned with the mouse wheel over a 성명 cell, down until no new row comes
        twice and then up until no new row comes twice, and read at each turn. A row read twice must say the same both
        times, and the rows must follow on without a gap. Otherwise TABLE_PART: the day is not compared from a part of
        its table. The wheel only scrolls; nothing in the table is pressed."""
        state = state or self.state()
        if not state["rows"]:
            return state
        seen: dict = {}

        def take(now: dict):
            if now["dialog"]:
                raise NeisError("DIALOG", now["dialog"].get("says") or now["dialog"]["text"])
            if now["date"] != state["date"] or now["cols"] != state["cols"]:
                raise NeisError("TABLE_PART", iso)
            for r in now["rows"]:
                if not self._same(seen.setdefault(r["row"], r), r):
                    raise NeisError("TABLE_PART", iso)

        def sweep(dy: int):
            still = 0
            for _ in range(60):
                ends = (min(seen), max(seen))
                self._wheel(dy, iso)
                take(self.until(lambda: (s := self.state()) and not s["loading"] and s, "LOADING", SLOW_DAY))
                still = still + 1 if (min(seen), max(seen)) == ends else 0
                if still >= 2:
                    return
            raise NeisError("TABLE_PART", iso)

        take(state)
        sweep(360)
        sweep(-360)
        rows = sorted(seen)
        if rows != list(range(rows[0], rows[-1] + 1)) or (state.get("total") and len(rows) != state["total"]):
            raise NeisError("TABLE_PART", iso)
        return {**state, "rows": [seen[k] for k in rows]}

    def reveal(self, n: str, name: str):
        """NEIS-ROWS-01: the student's row drawn, turning the table up and then down when it is not."""
        has = lambda s: any(r.get("n") == n and r.get("name") == name for r in s["rows"])
        if has(self.state()):
            return
        for dy in (-360, 360):
            last, still = None, 0
            for _ in range(60):
                self._wheel(dy, "")
                now = self.state()
                if has(now):
                    return
                drawn = sorted(r["row"] for r in now["rows"])
                still = still + 1 if drawn == last else 0
                last = drawn
                if still >= 2:
                    break
        raise NeisError("STUDENT", f"{n} {name}")

    @staticmethod
    def row(state: dict, n: str, name: str) -> dict:
        found = [r for r in state["rows"] if r.get("n") == n and r.get("name") == name]
        if len(found) != 1:
            raise NeisError("STUDENT", f"{n} {name}")
        return found[0]

    # ---- one student

    def enter(self, item: dict):
        """item: {n, name, cat 질병, kind 지각, reason, marks [조회, 1교시], both}. Nothing is saved here.
        both (a 지각 and a 조퇴 of one day entered as one kind, owner 2026-12-16): the cells of the other kind are marked
        first, under that kind, and then the kind is set to the one asked for; marks stay when the kind changes (seen on
        NEIS 2026-12-15). So no press ever clears a cell: a mark a subject teacher made is not taken away and made again."""
        n, name, want = item["n"], item["name"], set(item["marks"])
        close = item["cat"] + item["kind"]
        self.reveal(n, name)
        if item.get("both"):
            if item["kind"] not in ("지각", "조퇴"):
                raise NeisError("PLAN", f"{n} {name}")
            other = "조퇴" if item["kind"] == "지각" else "지각"
            state = self.state()
            cols = state["cols"]
            first, last = self._run(cols, want, other), self._run(cols, want, item["kind"])
            if not first or not last or first & last or first | last != want:
                raise NeisError("PLAN", f"{n} {name}")
            self._decide(item, other)
            have = {c for c, v in self.row(self.state(), n, name)["marks"].items() if v}
            if not have <= want:
                raise NeisError("NOT_AS_ENTERED", f"{n} {name}")
            self._marks({**item, "kind": other}, have | first)
        self._decide(item, item["kind"])
        self._marks(item, want)
        row = self.row(self.state(), n, name)
        if (row.get("reason") or "") != item["reason"] or row.get("close") != close:
            raise NeisError("NOT_AS_ENTERED", f"{n} {name}")

    @staticmethod
    def _run(cols: list, want: set, kind: str) -> set:
        """The cells a 지각 covers (from 조회 on) or a 조퇴 (back from 종례), of a day that has both."""
        run = set()
        for col in (cols if kind == "지각" else reversed(cols)):
            if col not in want:
                break
            run.add(col)
        return run

    def _decide(self, item: dict, kind: str):
        """The window 「출결마감구분」 of the student: 종류, 구분, 사유, [적용]. Only the table changes."""
        n, name = item["n"], item["name"]
        self.click(cell="마감", n=n, name=name)
        self.until(lambda: self.place(radio=kind)["found"], "PAGE_CHANGED", 8)
        # 종류 first: choosing it clears 구분.
        for choice in (kind, item["cat"]):
            self.click(radio=choice)
            self.until(lambda: self.place(checked=choice)["found"], "PAGE_CHANGED", 5)
        if self.place(reason=1).get("value", "") != item["reason"]:
            self.click(reason=1)
            self.key("a", 65, modifiers=2)
            self.key("Delete", 46)
            if item["reason"]:
                self._b.call("Input.insertText", {"text": item["reason"]}, self._s)
            self.until(lambda: self.place(reason=1).get("value", "") == item["reason"], "PAGE_CHANGED", 5)
        self.click(answer="적용")
        try:
            self.until(lambda: not self.state()["dialog"], "DIALOG", 8)
        except NeisError as error:
            box = self.state()["dialog"] if error.code == "DIALOG" else None
            if not box:
                raise
            # A window is still open. This one itself (it still has [적용]): the program filled it, so it is not a notice
            # in which nothing was pressed. A window NEIS put over it was not touched: its words go to the screen.
            if self.place(answer="적용")["found"]:
                raise NeisError("NOT_AS_ENTERED", f"{n} {name}") from error
            raise NeisError("DIALOG", box.get("says") or box["text"]) from error
        self.until(lambda: self.row(self.state(), n, name).get("close") == item["cat"] + kind, "PAGE_CHANGED", 8)

    def _marks(self, item: dict, want: set):
        """Press period cells until the row shows exactly `want`. 지각 marks or clears from 조회 to the cell, 조퇴 from
        the cell to 종례, 결과 one cell; every press is read back, so a page that behaves otherwise stops the run.
        For 지각 the last empty cell that is wanted is pressed, for 조퇴 the first: each press then settles that cell and
        every wanted cell on its side. A press here only ever marks. A marked cell that is not wanted is never pressed
        away: it stops the run (neis-check.js lists a day whose marks go beyond the record, so this is a page that is not
        as it was compared, or one that behaves otherwise)."""
        n, name, kind = item["n"], item["name"], item["kind"]

        def now():
            state = self.state()
            marks = self.row(state, n, name)["marks"]
            return state["cols"], {c for c in state["cols"] if marks.get(c)}

        for _ in range(12):
            cols, have = now()
            if have == want:
                return
            wrong = [c for c in cols if c in want and c not in have]
            if kind == "결석" or not wrong or have - want:
                raise NeisError("NOT_AS_ENTERED", f"{n} {name}")
            cell = wrong[-1] if kind == "지각" else wrong[0]
            self.click(cell=cell, n=n, name=name)
            before = have
            self.until(lambda: now()[1] != before, "NOT_AS_ENTERED", 4)
        raise NeisError("NOT_AS_ENTERED", f"{n} {name}")

    def save(self):
        """[저장] (a temporary save; the day stays open). A question about saving is answered, anything else stops."""
        self.click("SAVE", button="저장")
        end, answered = time.monotonic() + 15, 0
        quiet = 0.0
        while time.monotonic() < end:
            state = self.state()
            box = state["dialog"]
            if box:
                yes = next((b for b in ("예", "확인") if b in box["buttons"]), "")
                if "마감" in box["text"] or "저장" not in box["text"] or not yes or answered >= 2:
                    raise NeisError("DIALOG", box.get("says") or box["text"])
                self.click("DIALOG", answer=yes)
                answered += 1
                quiet = 0.0
                time.sleep(0.4)
            elif state["loading"]:
                quiet = 0.0
            else:
                quiet = quiet or time.monotonic()
                if time.monotonic() - quiet > 1.2:
                    return
            time.sleep(0.15)
        raise NeisError("SAVE_UNKNOWN")

    def close_day(self):
        """[출결마감] of the day on screen, pressed once. Only the question about closing (CLOSE_ASK) and then the notice
        that it was closed (CLOSE_DONE) are answered; any other window stops the run unanswered. Whether the day is closed
        is for the caller to read again: nothing here is pressed a second time (C7). 마감취소 is never pressed."""
        self.click("CLOSE", button="출결마감")
        end, answered = time.monotonic() + 20, 0
        quiet = 0.0
        while time.monotonic() < end:
            state = self.state()
            box = state["dialog"]
            if box:
                yes = next((b for b in ("예", "확인") if b in box["buttons"]), "")
                known = (CLOSE_ASK, CLOSE_DONE)[answered] if answered < 2 else None
                if not yes or not known or not known.match((box.get("says") or "").strip()):
                    raise NeisError("DIALOG", box.get("says") or box["text"])
                self.click("DIALOG", answer=yes)
                answered += 1
                quiet = 0.0
                time.sleep(0.4)
            elif state["loading"]:
                quiet = 0.0
            else:
                quiet = quiet or time.monotonic()
                if time.monotonic() - quiet > 1.2:
                    return
            time.sleep(0.15)
        raise NeisError("CLOSE_UNKNOWN")
