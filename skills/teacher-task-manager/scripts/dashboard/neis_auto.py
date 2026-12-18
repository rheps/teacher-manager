"""NEIS-AUTO-01: what the 월별 출결 나이스 자동 입력 screen asks for. One browser and one job at a time, in memory only.

open    the program's own Edge (or Chrome) on the portal; the teacher signs in there
read    the table of each asked day, for the comparison the screen works out (neis-check.js, no AI)
enter   the days without a mismatch: enter, [저장], then read the day again. Before [저장] every value that was in the
        table at the comparison must still be there, sign for sign, and nobody else's row may differ: what NEIS already
        holds is never changed (owner 2026-12-16), so a page that changed such a value is not saved. A day the screen
        marked `close` (the teacher chose 「마감까지 하기」, owner 2026-12-16) is then closed with [출결마감] and read once
        more; only a day before today, and only when the rest of the class's table is as it was compared. 마감취소 is
        never pressed.
The first thing that is not as expected stops the job; the answer says which days are done. Nothing is sent again by itself.
"""
from __future__ import annotations

import datetime
import hashlib
import json
import os
import re
import threading
import time
from pathlib import Path

from dashboard import neis_browser
from dashboard.neis_browser import NeisError

SWITCH = "neis-auto.on"     # until the owner opens the feature to everyone: a file in the program's data folder
ENTERED = "neis-entered.json"   # SHEET-NEIS-COL-01: in the signed-in account's own folder on this PC
_FILE = threading.Lock()
CHECKS = "neis-checks"      # NEIS-LOG-01: one file per comparison, in the signed-in account's own folder on this PC
KEEP_CHECKS = 60
_CHECK_ID = re.compile(r"^\d{8}-\d{6}-\d{3}$")


def available(root) -> bool:
    return os.environ.get("TM_NEIS_AUTO") == "1" or (Path(root) / SWITCH).is_file()


def entered(folder) -> dict:
    """SHEET-NEIS-COL-01: {"date|n|name": {"src", "at"}} of the student-days this program entered in NEIS and read back
    equal after [저장]. No file yet = nothing entered; a file that cannot be read raises (it is never taken for empty)."""
    path = Path(folder) / ENTERED
    if not path.exists():
        return {}
    rows = json.loads(path.read_text(encoding="utf-8")).get("rows")
    if not isinstance(rows, dict):
        raise ValueError("neis-entered")
    return rows


def record(folder, date: str, items: list[dict]) -> None:
    """SHEET-NEIS-COL-01: called when a day was read back equal after [저장] (state saved), never before. src is the text
    of the sheet's rows the item was made from (neis-check.js src); an item without one is not recorded."""
    with _FILE:
        rows = entered(folder)
        at = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
        for item in items:
            if isinstance(item.get("src"), str) and item["src"]:
                rows[f"{date}|{item['n']}|{item['name']}"] = {"src": item["src"], "at": at}
        path = Path(folder) / ENTERED
        part = path.with_name(path.name + ".part")
        part.write_text(json.dumps({"v": 1, "rows": rows}, ensure_ascii=False), encoding="utf-8")
        os.replace(part, path)


def _check_path(folder, cid) -> Path:
    if not isinstance(cid, str) or not _CHECK_ID.match(cid):
        raise ValueError("neis-check-id")
    return Path(folder) / CHECKS / f"{cid}.json"


def keep_check(folder, log: dict) -> dict:
    """NEIS-LOG-01 (owner 2026-12-18: a comparison must stay, kept by the date and time it ran, so the screen can be left
    and the work picked up again): the screen's record of one comparison, written whole each time it changes (the days
    read, then what was entered). Its id is the time the comparison started (20261218-143205-123). The oldest go past
    KEEP_CHECKS."""
    if not isinstance(log, dict):
        raise ValueError("neis-check")
    path = _check_path(folder, log.get("id"))
    text = json.dumps(log, ensure_ascii=False)
    if len(text) > 8_000_000:
        raise ValueError("neis-check-size")
    with _FILE:
        path.parent.mkdir(parents=True, exist_ok=True)
        part = path.with_name(path.name + ".part")
        part.write_text(text, encoding="utf-8")
        os.replace(part, path)
        for old in sorted(path.parent.glob("*.json"))[:-KEEP_CHECKS]:
            old.unlink(missing_ok=True)
    return {"id": log["id"]}


def checks(folder) -> list[dict]:
    """NEIS-LOG-01: the kept comparisons, newest first, each without its rows (head only). A file that cannot be read is
    listed as such, never left out."""
    out = []
    for path in sorted((Path(folder) / CHECKS).glob("*.json"), reverse=True):
        cid = path.stem
        if not _CHECK_ID.match(cid):
            continue
        try:
            log = json.loads(path.read_text(encoding="utf-8"))
            out.append({"id": cid, **(log.get("head") if isinstance(log.get("head"), dict) else {})})
        except (OSError, ValueError):
            out.append({"id": cid, "broken": True})
    return out


def check(folder, cid) -> dict:
    return json.loads(_check_path(folder, cid).read_text(encoding="utf-8"))


def signature(state: dict) -> str:
    """The class's table as it was compared. A day whose table changed since is not entered."""
    rows = [[r.get("n"), r.get("name"), r.get("close"), r.get("reason"), sorted(r["marks"].items())] for r in state["rows"]]
    return hashlib.sha256(json.dumps([state["cols"], rows], ensure_ascii=False).encode()).hexdigest()[:24]


class NeisAuto:
    def __init__(self, portal: str = neis_browser.PORTAL, neis: str = neis_browser.NEIS_HOST):
        self._portal, self._neis = portal, neis
        self._lock = threading.RLock()
        self._browser = None
        self._job: dict = {}
        self._stop = threading.Event()

    # ---- the browser

    def open(self, profile_root, choice: str = "") -> dict:
        """choice: Edge or Chrome, as the teacher picked it; without one Edge first, then Chrome."""
        with self._lock:
            if self._browser and not self._browser.dead:
                self._front()
                return self.state()
            found = [b for b in neis_browser.browsers() if not choice or b[0] == choice]
            if not found:
                raise NeisError("NO_BROWSER")
            error = None
            for name, exe in found:
                try:
                    browser = neis_browser.Browser(name, exe, Path(profile_root) / f"neis-{name.lower()}", self._portal)
                    browser.call("Browser.getVersion", timeout=20)
                except NeisError as caught:
                    error = caught
                    continue
                self._browser, self._job = browser, {}
                return self.state()
            raise error or NeisError("BROWSER_START")

    def _front(self):
        page = next(iter(self._neis_pages() or self._browser.pages()), None)
        if page:
            self._browser.call("Target.activateTarget", {"targetId": page["targetId"]})

    def _neis_pages(self) -> list[dict]:
        return [p for p in self._browser.pages() if self._is_neis(p.get("url", ""))]

    def _is_neis(self, url: str) -> bool:
        """NEIS-URL-01 (owner 2026-12-18: teachers usually reach NEIS as goe.neis.go.kr, without /jsp/main.jsp): the NEIS
        first screen is either .../jsp/main.jsp or the host's own address. The host alone counts only where the portal is
        another host (the practice NEIS serves its portal at its root). Whether the page is ready is still decided by
        open_attendance (NEIS-SLOW-01)."""
        if not url.startswith(self._neis):
            return False
        rest = url[len(self._neis):].split("#", 1)[0].split("?", 1)[0]
        return "main.jsp" in url or (rest in ("", "index.jsp") and self._neis != self._portal)

    def state(self) -> dict:
        browser = self._browser
        phase, name = "closed", ""
        if browser and not browser.dead:
            name = browser.name
            try:
                phase = "ready" if self._neis_pages() else "signin"
            except NeisError:
                phase = "closed"
        job = dict(self._job)
        return {"phase": phase, "browser": name, "browsers": [b[0] for b in neis_browser.browsers()], "job": job}

    def close(self):
        self._stop.set()
        with self._lock:
            browser, self._browser = self._browser, None
            self._job = {}
        if browser and not browser.dead:
            browser.close()

    # ---- jobs

    def _start(self, kind: str, total: int, work, whole_days: bool = False) -> dict:
        """whole_days: [멈추기] is looked at between two days only, so a day is never left half entered or with a save
        or a closing whose result was not read."""
        with self._lock:
            if self._job.get("status") == "running":
                raise NeisError("BUSY")
            if not self._browser or self._browser.dead:
                raise NeisError("BROWSER_CLOSED")
            pages = self._neis_pages()
            if not pages:
                raise NeisError("SIGN_IN")
            self._stop = stop = threading.Event()
            job = self._job = {"kind": kind, "status": "running", "done": 0, "total": total, "at": "", "result": [], "error": None}
            browser = self._browser

        def run():
            try:
                session = browser.attach(pages[0]["targetId"])
                page = neis_browser.NeisPage(browser, session, (lambda: False) if whole_days else stop.is_set)
                page.stop_asked = stop.is_set
                try:
                    page.open_attendance()
                    work(page, job)
                finally:
                    try:
                        browser.call("Target.detachFromTarget", {"sessionId": session}, timeout=5)
                    except NeisError:
                        pass
                job["status"] = "done"
            except NeisError as error:
                job.update(status="stopped", error={"code": error.code, "detail": error.detail[:200]})
            except Exception as error:  # a bug must end the job, never leave it running
                job.update(status="stopped", error={"code": "PROGRAM", "detail": type(error).__name__})

        threading.Thread(target=run, name="neis-job", daemon=True).start()
        return self.state()

    def cancel(self) -> dict:
        self._stop.set()
        return self.state()

    @staticmethod
    def _class(state: dict, grade: str, cls: str):
        # NEIS-SLOW-01 (owner 2026-12-18): NEIS that has not filled in its grade or class after the wait in
        # open_attendance did not answer; that is not another class.
        if grade and cls and not (state["grade"] and state["cls"]):
            raise NeisError("LOADING")
        if not grade or not cls or state["grade"] != str(grade) or state["cls"] != str(cls):
            raise NeisError("OTHER_CLASS", f"{state['grade']}-{state['cls']}")

    def read(self, days: list[str], grade: str, cls: str) -> dict:
        days = sorted({str(d) for d in days})

        def work(page, job):
            self._class(page.state(), grade, cls)
            for day in days:
                job["at"] = day
                state = page.go(day, fresh=True)
                job["result"].append({"date": day, "cols": state["cols"] if state["rows"] else [], "rows": state["rows"],
                                      "closed": bool(state["rows"]) and not state["canSave"], "sig": signature(state)})
                job["done"] += 1

        return self._start("read", len(days), work)

    @staticmethod
    def _others(state: dict, items: list[dict]) -> list:
        """The rows of everybody this run does not enter, as they are compared before a closing."""
        mine = {(i["n"], i["name"]) for i in items}
        return [[r.get("n"), r.get("name"), r.get("close"), r.get("reason"), sorted(r["marks"].items())]
                for r in state["rows"] if (r.get("n"), r.get("name")) not in mine]

    @staticmethod
    def _signs(page, before: dict, now: dict, items: list[dict], day: str, code: str):
        """In the rows this run enters, every cell that had a sign at the comparison (a subject teacher's 「/」 or 「Ø」)
        still has that very sign. What NEIS already holds is never changed (owner 2026-12-16)."""
        for item in items:
            was, row = page.row(before, item["n"], item["name"]), page.row(now, item["n"], item["name"])
            if any(sign and row["marks"].get(col) != sign for col, sign in was["marks"].items()):
                raise NeisError(code, f"{day} {item['n']}")

    def enter(self, days: list[dict], grade: str, cls: str, saved=None) -> dict:
        """saved(date, items): told once for each day that was read back equal after [저장] (SHEET-NEIS-COL-01). A failure
        there never stops the job: the day is saved in NEIS all the same, and the sheet just shows no 「입력」 for it.
        days: [{date, sig, items, close}]. A day's answer: state changed | entering (stopped before [저장] was
        pressed) | unknown ([저장] was pressed and the day was not read again) | saved | same (nothing to enter), and
        close "" | unknown ([출결마감] was pressed and the day was not read again) | closed | changed (the table was not
        as compared, so it was left open)."""
        days = sorted(days, key=lambda d: d["date"])
        today = datetime.date.today().isoformat()

        def work(page, job):
            self._class(page.state(), grade, cls)
            for day in days:
                if page.stop_asked():
                    raise NeisError("CANCELLED")
                job["at"] = day["date"]
                items = list(day.get("items") or [])
                out = {"date": day["date"], "state": "entering", "count": len(items), "close": ""}
                job["result"].append(out)
                state = page.go(day["date"], fresh=True)
                if signature(state) != day["sig"] or not state["canSave"]:
                    out["state"] = "changed"      # somebody marked or closed it since the comparison
                    job["done"] += 1
                    continue
                again = state
                if items:
                    for item in items:
                        page.enter(item)
                    # Before [저장]: nobody else's row differs from the comparison, and no sign that was there changed.
                    ready = page.whole(day["date"])
                    if self._others(ready, items) != self._others(state, items):
                        raise NeisError("NOT_AS_ENTERED", day["date"])
                    self._signs(page, state, ready, items, day["date"], "NOT_AS_ENTERED")
                    out["state"] = "unknown"          # from the press on [저장] until the day is read again
                    try:
                        page.save()
                    except NeisError as error:
                        if error.code == "SAVE":      # [저장] could not be pressed at all
                            out["state"] = "entering"
                        raise
                    again = page.go(day["date"], fresh=True)
                    for item in items:
                        row = page.row(again, item["n"], item["name"])
                        if (row.get("close") != item["cat"] + item["kind"] or (row.get("reason") or "") != item["reason"]
                                or {c for c, v in row["marks"].items() if v} != set(item["marks"])):
                            raise NeisError("NOT_SAVED", f"{day['date']} {item['n']}")
                    self._signs(page, state, again, items, day["date"], "NOT_SAVED")
                    out["state"] = "saved"
                    if saved:
                        try:
                            saved(day["date"], items)
                        except Exception:
                            pass
                else:
                    out["state"] = "same"
                # 출결마감: never today or later, whatever the screen asked (owner 2026-12-16 「마감은 어제꺼 까지만」).
                if day.get("close") is True and day["date"] < today:
                    if self._others(again, items) != self._others(state, items) or not again["canSave"]:
                        out["close"] = "changed"
                    else:
                        out["close"] = "unknown"      # from the press on [출결마감] until the day is read again
                        try:
                            page.close_day()
                        except NeisError as error:
                            if error.code == "CLOSE":     # [출결마감] could not be pressed at all
                                out["close"] = ""
                            raise
                        after = page.go(day["date"], fresh=True)
                        if not after["rows"] or after["canSave"]:
                            raise NeisError("CLOSE_UNKNOWN", day["date"])
                        out["close"] = "closed"
                job["done"] += 1

        return self._start("enter", len(days), work, whole_days=True)
