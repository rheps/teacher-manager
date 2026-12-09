"""VOICE-WINH-01 (owner 2026-12-04): turns on Windows voice typing by sending Win+H.

A page inside WebView2 cannot press Win+H, so the program sends the two keys with SendInput after
the page has put the caret in its text box. Windows does the listening and the recognition; this
module adds no engine, no company and no key. It cannot know whether a word was recognised.

What Windows does with the keys (seen on Windows 11 26300, 2026-12-04):
- no panel yet: the small voice typing panel opens and listens ("듣는 중…");
- panel open and listening: listening pauses, the panel stays;
- panel open and paused: listening starts again;
- no text box has the caret: the panel says to select a text box.
The panel is an `ApplicationFrameWindow` (explorer.exe, no title) that holds a
`Windows.UI.Core.CoreWindow` of TextInputHost.exe; a closed panel is cloaked. Windows 10 has Win+H
too (a dictation bar, without Korean); its window is not looked for here, so there the answer says
only that the keys were sent.
"""
from __future__ import annotations

import ctypes
import os
import sys
import time
from ctypes import wintypes

# Marks the injected keys (KBDLLHOOKSTRUCT.dwExtraInfo) so the program's own low-level hotkey hook
# (hotkey_win.ModifierHotkeyListener, ctrl+alt+win) leaves them alone.
INJECT_MARK = 0x544D5648  # "TMVH"

VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN, VK_H = 0x10, 0x11, 0x12, 0x5B, 0x5C, 0x48
INPUT_KEYBOARD = 1
KEYEVENTF_KEYUP = 0x0002
DWMWA_CLOAKED = 14
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
HELD_WAIT_SECONDS = 0.6
PANEL_WAIT_SECONDS = 1.5
PANEL_MAX_HEIGHT_96 = 200   # the voice panel is about 100px high at 100%; the emoji panel (same host) is 400px

WHY_NOT_WINDOWS = "이 기능은 Windows에서만 쓸 수 있어요."
WHY_NOT_FRONT = "Teacher Manager 창이 맨 앞에 있지 않아 Windows 음성 입력 키(Win+H)를 보내지 않았어요. 입력 칸을 누른 뒤 다시 눌러 주세요."
WHY_KEYS_HELD = "Ctrl·Alt·Shift·Windows 키가 눌려 있어 Windows 음성 입력 키(Win+H)를 보내지 않았어요. 키에서 손을 떼고 다시 눌러 주세요."
WHY_REFUSED = "Windows가 음성 입력 키(Win+H)를 받지 않았어요. 키보드에서 Windows 키와 H를 함께 눌러 보세요."


class _KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t)]


class _MOUSEINPUT(ctypes.Structure):   # only so that INPUT has its real size
    _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("mouseData", wintypes.DWORD),
                ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t)]


class _INPUTUNION(ctypes.Union):
    _fields_ = [("ki", _KEYBDINPUT), ("mi", _MOUSEINPUT)]


class _INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", _INPUTUNION)]


class _Win:
    """Own DLL objects: the shared ctypes.windll may carry other modules' restype/argtypes."""

    def __init__(self):
        self.user32 = ctypes.WinDLL("user32", use_last_error=True)
        self.kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        self.dwmapi = ctypes.WinDLL("dwmapi")
        u, k = self.user32, self.kernel32
        u.GetForegroundWindow.restype = wintypes.HWND
        u.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        u.GetWindowThreadProcessId.restype = wintypes.DWORD
        u.GetAsyncKeyState.argtypes = [ctypes.c_int]
        u.GetAsyncKeyState.restype = ctypes.c_short
        u.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(_INPUT), ctypes.c_int]
        u.SendInput.restype = wintypes.UINT
        u.FindWindowExW.argtypes = [wintypes.HWND, wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR]
        u.FindWindowExW.restype = wintypes.HWND
        u.IsWindowVisible.argtypes = [wintypes.HWND]
        u.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
        k.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        k.OpenProcess.restype = wintypes.HANDLE
        k.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR,
                                                 ctypes.POINTER(wintypes.DWORD)]
        k.CloseHandle.argtypes = [wintypes.HANDLE]
        self.dwmapi.DwmGetWindowAttribute.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]


def _window_pid(win: _Win, hwnd) -> int:
    pid = wintypes.DWORD(0)
    win.user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return int(pid.value)


def _process_name(win: _Win, pid: int) -> str:
    handle = win.kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return ""
    try:
        buffer = ctypes.create_unicode_buffer(520)
        size = wintypes.DWORD(520)
        if not win.kernel32.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
            return ""
        return buffer.value.rsplit("\\", 1)[-1].lower()
    finally:
        win.kernel32.CloseHandle(handle)


def _panel_open(win: _Win):
    """True when the Windows 11 voice typing panel is on screen, False when it is not.

    Looks only at window class, owner process, cloak state and size; reads no text.
    """
    u = win.user32
    try:
        scale = max(1.0, u.GetDpiForSystem() / 96.0)
    except (AttributeError, OSError):
        scale = 1.0
    frame = u.FindWindowExW(None, None, "ApplicationFrameWindow", None)
    while frame:
        core = u.FindWindowExW(frame, None, "Windows.UI.Core.CoreWindow", None)
        if core and u.IsWindowVisible(frame):
            cloaked = wintypes.DWORD(0)
            win.dwmapi.DwmGetWindowAttribute(frame, DWMWA_CLOAKED, ctypes.byref(cloaked), ctypes.sizeof(cloaked))
            rect = wintypes.RECT()
            u.GetWindowRect(frame, ctypes.byref(rect))
            height = rect.bottom - rect.top
            if (not cloaked.value and 0 < height <= PANEL_MAX_HEIGHT_96 * scale
                    and _process_name(win, _window_pid(win, core)) == "textinputhost.exe"):
                return True
        frame = u.FindWindowExW(None, frame, "ApplicationFrameWindow", None)
    return False


def _modifier_held(win: _Win) -> bool:
    return any(win.user32.GetAsyncKeyState(vk) & 0x8000 for vk in (VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN))


def _send_win_h(win: _Win) -> int:
    keys = ((VK_LWIN, 0), (VK_H, 0), (VK_H, KEYEVENTF_KEYUP), (VK_LWIN, KEYEVENTF_KEYUP))
    inputs = (_INPUT * len(keys))()
    for item, (vk, flags) in zip(inputs, keys):
        item.type = INPUT_KEYBOARD
        item.u.ki = _KEYBDINPUT(vk, 0, flags, 0, INJECT_MARK)
    return int(win.user32.SendInput(len(keys), inputs, ctypes.sizeof(_INPUT)))


def press_voice_typing(*, own_pid: int | None = None, sleep=time.sleep, clock=time.monotonic) -> dict:
    """Sends Win+H once to the program's own front window.

    {"sent": True, "panel": "opened" | "was_open" | "unknown"} or {"sent": False, "why": sentence}.
    "opened": the panel was not there before and is there now. "was_open": it was already there, so
    this press paused or resumed listening (which one cannot be known). "unknown": the keys went out
    and no panel was seen (Windows 10, or Windows did not open it).
    """
    if sys.platform != "win32":
        return {"sent": False, "why": WHY_NOT_WINDOWS}
    win = _Win()
    front = win.user32.GetForegroundWindow()
    if not front or _window_pid(win, front) != (own_pid if own_pid is not None else os.getpid()):
        return {"sent": False, "why": WHY_NOT_FRONT}
    # A held Ctrl/Alt/Shift would turn Win+H into another shortcut (and Ctrl+Alt+Win is this program's own).
    deadline = clock() + HELD_WAIT_SECONDS
    while _modifier_held(win):
        if clock() >= deadline:
            return {"sent": False, "why": WHY_KEYS_HELD}
        sleep(0.05)
    try:
        before = _panel_open(win)
    except OSError:
        before = None
    if _send_win_h(win) != 4:
        return {"sent": False, "why": WHY_REFUSED}
    if before:
        return {"sent": True, "panel": "was_open"}
    deadline = clock() + PANEL_WAIT_SECONDS
    while before is not None:
        sleep(0.1)
        try:
            if _panel_open(win):
                return {"sent": True, "panel": "opened"}
        except OSError:
            break
        if clock() >= deadline:
            break
    return {"sent": True, "panel": "unknown"}


VK_P = 0x50
PRINT_NOT_FRONT = "Teacher Manager 창이 맨 앞에 있지 않아 인쇄를 시작하지 않았어요. 문서를 한 번 누른 뒤 다시 눌러 주세요."
PRINT_KEYS_HELD = "Ctrl·Alt·Shift·Windows 키가 눌려 있어 인쇄를 시작하지 않았어요. 키에서 손을 떼고 다시 눌러 주세요."
PRINT_REFUSED = "Windows가 인쇄 키(Ctrl+P)를 받지 않았어요. 문서를 누른 뒤 키보드에서 Ctrl과 P를 함께 눌러 주세요."


def press_print(*, own_pid: int | None = None, sleep=time.sleep, clock=time.monotonic) -> dict:
    """LEFT-MENU-02 (owner 2026-12-09): [인쇄] of the 출결 신고서 만들기 screen.

    The page has already put the keyboard focus in the Google Docs frame (another site's page, which the
    program's page cannot tell to print); this sends Ctrl+P once to the program's own front window, so
    Google Docs opens its own print window. {"sent": True} or {"sent": False, "why": sentence}.
    """
    if sys.platform != "win32":
        return {"sent": False, "why": WHY_NOT_WINDOWS}
    win = _Win()
    front = win.user32.GetForegroundWindow()
    if not front or _window_pid(win, front) != (own_pid if own_pid is not None else os.getpid()):
        return {"sent": False, "why": PRINT_NOT_FRONT}
    deadline = clock() + HELD_WAIT_SECONDS
    while _modifier_held(win):
        if clock() >= deadline:
            return {"sent": False, "why": PRINT_KEYS_HELD}
        sleep(0.05)
    keys = ((VK_CONTROL, 0), (VK_P, 0), (VK_P, KEYEVENTF_KEYUP), (VK_CONTROL, KEYEVENTF_KEYUP))
    inputs = (_INPUT * len(keys))()
    for item, (vk, flags) in zip(inputs, keys):
        item.type = INPUT_KEYBOARD
        item.u.ki = _KEYBDINPUT(vk, 0, flags, 0, INJECT_MARK)
    if int(win.user32.SendInput(len(keys), inputs, ctypes.sizeof(_INPUT))) != 4:
        return {"sent": False, "why": PRINT_REFUSED}
    return {"sent": True}

