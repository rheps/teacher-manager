# skills/teacher-task-manager/scripts/dashboard/tool_windows.py
"""WIN-TOOL-01 (owner 2026-12-08): 출결관리 and 경기도교육청 Brity messenger 도우미, each its own top-level window.

One process, one `Api`. Home is the first pywebview window; a tool window is a second pywebview
window that loads its own small page and shares that `Api` through `ToolApi`.

- `open_tool(webview, api, kind, jump)` makes the window, or brings the open one to the front.
- A request of a tool page arrives through `ToolApi.account_call`, which marks the calling thread
  with that window; `calling_window(webview)` is how bridge.py finds the window that asked
  (a save dialog, a screenshot of a card). Without a mark it is Home.
- Closing: Home closing closes every tool window (`watch_home`). A press on a tool window's own
  close button is first handed to its page (`TMToolWindow.requestClose`), so the row being edited is
  saved as on leaving; the page answers with `close_tool(kind)`. A page that never started is closed
  at once.
- Looks: the native Windows frame stays; `window_chrome.py` colours the caption and sets the
  window's own icon and taskbar identity.

Nothing here reads or writes account data, and nothing is logged.
"""
from __future__ import annotations

import json
import re
import sys
import threading
from dataclasses import dataclass, field
from pathlib import Path

WEB_DIR = Path(__file__).resolve().parent / "web"

# Under 1100px the page starts with its menu closed (MENU-LEFT-01); 1200 opens it with the menu open.
TOOL_WINDOW_WIDTH = 1200
TOOL_WINDOW_HEIGHT_FALLBACK = 700
TOOL_WINDOW_HEIGHT_RATIO = 0.88
TOOL_WINDOW_MIN_SIZE = (900, 640)


@dataclass(frozen=True)
class ToolSpec:
    kind: str
    title: str
    page: str
    icon: str      # file name under assets/
    app_id: str    # the window's own taskbar identity


TOOLS = {
    "timetable": ToolSpec(
        kind="timetable", title="수업 시간표 관리", page="timetable-window.html",
        icon="", app_id="BigSilverEduLab.TeacherManager.Timetable"),
    "attendance": ToolSpec(
        kind="attendance", title="출결관리", page="attendance-window.html",
        icon="attendance.ico", app_id="BigSilverEduLab.TeacherManager.Attendance"),
    # PARENT-NOTICE-04 (owner 2026-12-16): 학부모 알림장, sent to the student·parent app.
    "family": ToolSpec(
        kind="family", title="학부모 알림장", page="family-window.html",
        icon="notes.ico", app_id="BigSilverEduLab.TeacherManager.Family"),
    "notes": ToolSpec(
        kind="notes", title="경기도교육청 Brity messenger 도우미", page="notes-window.html",
        icon="notes.ico", app_id="BigSilverEduLab.TeacherManager.Notes"),
}


@dataclass
class _Open:
    spec: ToolSpec
    window: object
    owner: ToolApi
    jump: dict | None = None
    started: bool = False        # the page asked for its start values: it can be asked to close
    close_allowed: bool = False
    lock: threading.Lock = field(default_factory=threading.Lock)


_lock = threading.RLock()
_open: dict[str, _Open] = {}
_home = None
_home_known = False   # main() registered Home; without it (a fake screen module) the first window is Home
_caller = threading.local()
_doc = None      # REPORT-DOC-WINDOW-01: the open 출결 신고서 window, at most one


class ToolApi:
    """The js_api of a tool window: the same requests as Home, marked with the window that asked."""

    def __init__(self, api, kind: str, context=None):
        self._api = api
        self._kind = kind
        self._context = context

    def account_call(self, name, args, expected_token=None):
        entry = _entry(self._kind)
        if self._kind == "timetable":
            # Never let a retired page borrow its replacement's window or session.
            if not entry or entry.owner is not self or entry.close_allowed:
                return {"ok": False}
            session, live, _ = self._context
            if name in ("tool_window_start", "close_tool_window"):
                if args != ["timetable"]:
                    return {"ok": False}
            elif not live or name not in ("data_call", "timetable_save_file") or expected_token != list(session):
                return {"ok": False}
        _caller.window = entry.window if entry else None
        try:
            result = self._api.account_call(name, args, expected_token)
            if self._kind == "timetable" and name == "tool_window_start" and result.get("ok"):
                # A session change between clicking Home and loading the page can only start a sample.
                if result.get("session") != list(session):
                    result["data"]["jump"] = None
            return result
        finally:
            _caller.window = None

    def log_attendance_ui_event(self, payload=None):
        return self._api.log_attendance_ui_event(payload)


def _entry(kind):
    with _lock:
        return _open.get(str(kind or ""))


def _alive(webview, window) -> bool:
    try:
        return window is not None and window in webview.windows
    except Exception:  # noqa: BLE001
        return False


def home_window(webview):
    """Home: the window main() made first. None when it is gone."""
    with _lock:
        home, known = _home, _home_known
    if known:
        return home if _alive(webview, home) else None
    try:
        return webview.windows[0] if webview.windows else None
    except Exception:  # noqa: BLE001
        return None


def calling_window(webview):
    """The window whose page made the request on this thread; Home when the request is Home's."""
    window = getattr(_caller, "window", None)
    if _alive(webview, window):
        return window
    return home_window(webview)


def calling_kind() -> str:
    """The kind of the tool window that made the request on this thread, or ''."""
    window = getattr(_caller, "window", None)
    with _lock:
        for kind, entry in _open.items():
            if entry.window is window and window is not None:
                return kind
    return ""


def watch_home(webview, window) -> None:
    """Remember Home. When Home closes, every tool window closes with it."""
    global _home, _home_known
    with _lock:
        _home, _home_known = window, True

    def closed():
        global _home
        with _lock:
            _home = None
        close_all(webview)

    try:
        window.events.closed += closed
    except Exception:  # noqa: BLE001 - without the event the tool windows are closed by quit_app only
        pass


def _initial_size():
    """(width, height, x, y). TOOL-WIN-PLACE-01 (owner 2026-12-09 「출결이든 메신저도우미든, 켜면, 화면 아래로 내려가있는
    창 일부가 있네」): without x/y Windows cascaded each new window 26px further down, so after a few openings its bottom
    went under the taskbar. The window is put in the middle of the work area, like Home (HOME-FIXED-01); x/y stay None
    (Windows decides) only when the work area cannot be read."""
    width, height = TOOL_WINDOW_WIDTH, TOOL_WINDOW_HEIGHT_FALLBACK
    if sys.platform != "win32":
        return width, height, None, None
    try:
        import ctypes
        from ctypes import wintypes

        area = wintypes.RECT()
        if ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(area), 0):
            scale = 1.0
            try:
                scale = max(1.0, ctypes.windll.user32.GetDpiForSystem() / 96)
            except Exception:  # noqa: BLE001
                pass
            usable_w, usable_h = (area.right - area.left) / scale, (area.bottom - area.top) / scale
            if usable_h > 0:
                height = max(TOOL_WINDOW_MIN_SIZE[1], round(usable_h * TOOL_WINDOW_HEIGHT_RATIO))
            if usable_w > 0:
                width = max(TOOL_WINDOW_MIN_SIZE[0], min(width, round(usable_w)))
            if usable_w > 0 and usable_h > 0:
                left, top = area.left / scale, area.top / scale
                return width, height, round(left + max(0, (usable_w - width) / 2)), round(top + max(0, (usable_h - height) / 2))
    except Exception:  # noqa: BLE001 - the fallback size opens too
        pass
    return width, height, None, None


def _front(window) -> None:
    from dashboard import window_chrome

    window_chrome.to_front(window)


def focus_home(webview) -> bool:
    home = home_window(webview)
    if home is None:
        return False
    _front(home)
    return True


def open_tool(webview, api, kind, jump=None, *, session=None) -> dict:
    """Open the tool window, or bring the open one to the front. {"opened": bool, "focused": bool}."""
    spec = TOOLS.get(str(kind or ""))
    if spec is None:
        raise ValueError("unknown tool window")
    jump = jump if isinstance(jump, dict) else None
    context = None
    if spec.kind == "timetable":
        # This is a UI choice only. School access is still checked by the server and by the save dialog.
        live = bool(session and session[0] and jump and jump.get("live") is True)
        context = (tuple(session or ()), live)
        tab = jump.get("tab") if jump else None
        home_class = str(jump.get("homeClass", "")) if live else ""
        if not re.fullmatch(r"(?:[1-9]|1[0-2])-[1-9][0-9]?", home_class):
            home_class = ""
        context = (*context, home_class)
        jump = {"live": live}
        if isinstance(tab, str) and tab:
            jump["tab"] = tab
    retired = None
    try:
        with _lock:
            entry = _open.get(spec.kind)
            if entry is not None and not _alive(webview, entry.window):
                _open.pop(spec.kind, None)
                entry = None
            if entry is not None and spec.kind == "timetable" and (entry.close_allowed or entry.owner._context != context):
                # The incoming page must own a fresh bridge. A late close from the old one is ignored.
                retired = _open.pop(spec.kind)
                retired.close_allowed = True
                entry = None
            if entry is None:
                width, height, x, y = _initial_size()
                owner = ToolApi(api, spec.kind, context)
                window = webview.create_window(
                    spec.title, url=str(WEB_DIR / spec.page), js_api=owner,
                    width=width, height=height, x=x, y=y,
                    min_size=(TOOL_WINDOW_MIN_SIZE[0], min(TOOL_WINDOW_MIN_SIZE[1], height)),
                )
                entry = _Open(spec=spec, window=window, owner=owner, jump=jump)
                _open[spec.kind] = entry
                _wire(webview, entry)
                return {"opened": True, "focused": False}
    finally:
        # Never destroy while holding the window lock. The closed event takes that lock too.
        if retired is not None:
            _destroy(webview, retired)
    _front(entry.window)
    if jump and (spec.kind != "timetable" or "tab" in jump):
        _run_js(entry.window, "window.TMToolWindow && window.TMToolWindow.jump(%s)" % json.dumps(jump))
    return {"opened": False, "focused": True}


def _wire(webview, entry: _Open) -> None:
    window = entry.window

    def shown():
        from dashboard import window_chrome

        window_chrome.dress(window, icon=entry.spec.icon, app_id=entry.spec.app_id, name=entry.spec.title)

    def closing():
        # Runs on the UI thread. False cancels this close: the page is asked first, and answers with close_tool.
        if entry.close_allowed or not entry.started or home_window(webview) is None:
            return None
        threading.Thread(target=ask_page, daemon=True).start()
        return False

    def ask_page():
        # The page answers True when it took the press. A page that cannot (it failed to load) must still close.
        try:
            taken = window.evaluate_js("!!(window.TMToolWindow && window.TMToolWindow.requestClose())")
        except Exception:  # noqa: BLE001
            taken = False
        if taken is not True:
            close_tool(webview, entry.spec.kind, expected=entry)

    def closed():
        with _lock:
            if _open.get(entry.spec.kind) is not entry:
                return
            _open.pop(entry.spec.kind, None)
        if entry.spec.kind == "attendance":
            close_report_doc(webview)
        home = home_window(webview)
        if home is not None:
            _run_js(home, "window.TMHomeWindows && window.TMHomeWindows.closed(%s)" % json.dumps(entry.spec.kind))

    for event, handler in (("shown", shown), ("closing", closing), ("closed", closed)):
        try:
            getattr(window.events, event).__iadd__(handler)
        except Exception:  # noqa: BLE001
            pass
    # A window made while the program runs is already on screen when create_window returns, so `shown` has fired.
    try:
        if window.events.shown.is_set():
            threading.Thread(target=shown, daemon=True).start()
    except Exception:  # noqa: BLE001
        pass


def _run_js(window, script: str) -> None:
    try:
        window.evaluate_js(script)
    except Exception:  # noqa: BLE001 - a window that is closing has no page to run it
        pass


def start(kind) -> dict:
    """The page of a tool window asks once for what it opens on. {"kind", "jump"}."""
    entry = _entry(kind)
    if entry is None or (kind == "timetable" and getattr(_caller, "window", None) is not entry.window):
        return {"kind": str(kind or ""), "jump": None}
    with entry.lock:
        jump, entry.jump = entry.jump, None
        if kind == "timetable":
            # Only the tab hint is one-shot. A reload uses this instance's original mode.
            jump = {**(jump or {}), "live": entry.owner._context[1], "homeClass": entry.owner._context[2]}
        entry.started = True
    return {"kind": entry.spec.kind, "jump": jump}


def close_later(webview, kind) -> None:
    """A delayed close must never destroy a replacement window opened during the delay."""
    entry = _entry(kind)
    caller = getattr(_caller, "window", None)
    if entry and (kind != "timetable" or caller is None or caller is entry.window):
        threading.Timer(0.05, lambda: close_tool(webview, kind, expected=entry)).start()


def close_tool(webview, kind, *, expected=None) -> bool:
    with _lock:
        entry = _entry(kind)
        if entry is None or (expected is not None and entry is not expected):
            return False
        entry.close_allowed = True
    return _destroy(webview, entry)


def _destroy(webview, entry) -> bool:
    if _alive(webview, entry.window):
        try:
            entry.window.destroy()
        except Exception:  # noqa: BLE001
            return False
    return True


def close_all(webview) -> int:
    with _lock:
        kinds = list(_open)
    close_report_doc(webview)   # the 신고서 window belongs to the account on screen too (C8)
    return sum(1 for kind in kinds if close_tool(webview, kind))



DOC_TITLE = "출결 신고서 - Google 문서"   # never "Teacher Manager": three places find Home by that title
_DOC_SIZE = (1100, 1000)   # wide enough for Google Docs' whole toolbar


def show_report_doc(webview, url) -> dict:
    """REPORT-DOC-WINDOW-01 (owner 2026-12-09 「응 그렇게 해줘」): the 출결 신고서 opens in a window of its own,
    not in a frame of the 출결관리 page. A top-level Google page uses its own sign-in, so Google's cookie
    question (a box WebView2 draws, which the program cannot shape) never comes up; signing in happens on
    Google's own page in this window. One window: a second 신고서 loads into it. Only Google's page is in it (no js_api)."""
    global _doc
    with _lock:
        window = _doc if _alive(webview, _doc) else None
    if window is not None:
        try:
            if str(window.get_current_url() or "").split("#")[0] != url:
                window.load_url(url)
        except Exception:  # noqa: BLE001
            pass
        _front(window)
        return {"opened": False, "focused": True}
    width, height = _DOC_SIZE
    place = {}
    entry = _entry("attendance")
    if entry is not None:
        try:
            height = max(640, int(entry.window.height) - 80)
            place = {"x": int(entry.window.x) + max(0, (int(entry.window.width) - width) // 2), "y": int(entry.window.y) + 40}
        except Exception:  # noqa: BLE001
            place = {}
    window = webview.create_window(DOC_TITLE, url=str(url), width=width, height=height, **place)
    with _lock:
        _doc = window

    def closed():
        global _doc
        with _lock:
            if _doc is window:
                _doc = None
        entry = _entry("attendance")
        if entry is not None and _alive(webview, entry.window):
            _run_js(entry.window, "window.TMReportDocClosed && window.TMReportDocClosed()")

    try:
        window.events.closed += closed
    except Exception:  # noqa: BLE001
        pass
    return {"opened": True, "focused": False}


def front_report_doc(webview) -> bool:
    """[인쇄]: the 신고서 window to the front, so the program's Ctrl+P reaches Google Docs. False when it is not open."""
    with _lock:
        window = _doc if _alive(webview, _doc) else None
    if window is None:
        return False
    _front(window)
    return True


def close_report_doc(webview) -> bool:
    with _lock:
        window = _doc if _alive(webview, _doc) else None
    if window is None:
        return False
    try:
        window.destroy()
    except Exception:  # noqa: BLE001
        return False
    return True
