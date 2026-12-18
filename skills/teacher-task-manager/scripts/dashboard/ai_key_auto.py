"""AI-KEY-AUTO-01 (owner 2026-12-16): [API 키 자동으로 받기].

One press opens Google AI Studio's key page in a new window of the teacher's own browser. The teacher signs in
there (and presses any consent box of Google themself). This module then works the page with Windows UI Automation:
it takes the free key of the project named 「Teacher Manager」, making that project and key once when the list has
none, takes the key off the clipboard, puts the clipboard back, has Google check the key and hands it to the
personal Gemini key save.

Owner 2026-12-16 (「api는 무조건 자동복사. 나이많은 선생님들은 너무 어려운 일이야.」): the teacher is never asked to press
the copy button or the create button. The program looks and presses by itself, a bounded number of times. When it
cannot, the run ends as failed, the screen says so in one plain sentence, and a coded report goes to the developer.

What the run takes, makes and leaves (owner, 2026-12-16, the steps read on the real page in Chrome and Edge):
- A key whose project is 「Teacher Manager」 and whose row says that no billing is linked (「결제 설정」, the free
  tier): that key, by its row's copy button. Keys of other projects are never read, pressed or counted against it.
- A 「Teacher Manager」 key whose row shows a paid tier: not pressed ("billing-linked"), because a key with billing
  linked is charged for what is sent. A row that shows neither, or could not be read: not pressed
  ("billing-unknown", reported).
- No 「Teacher Manager」 key: one is made, each step pressed at most once in a run. The list must have stopped
  loading first (no progress mark, the same rows for a while; longer when it shows no key at all), so that a key
  that was only late is not made a second time. 「API 키 만들기」 -> the window 「새 키 만들기」 -> its project
  select -> 「프로젝트 만들기」 (or the project 「Teacher Manager」 when the select already lists one) -> the window
  「새 프로젝트 만들기」, the name 「Teacher Manager」, [프로젝트 만들기] -> the key name 「Teacher Manager」, [키 만들기]
  -> the window 「API 키 세부정보」, [키 복사]. The new key is saved only when the list then holds exactly one
  「Teacher Manager」 row and that row reads 「결제 설정」. A press whose answer never came is not made again; a press
  the look itself saw as not made may be tried again; a page that does not go on ends the run ("create-failed")
  with a report (C7). Only the windows this run opened are worked: one the teacher opened is left alone.
- Before every press the browser window is brought to the front, and the press is made only while it is in front
  (a press on a window behind did not open the page's windows).
- A key the teacher happens to copy on that page is taken without a word only while the list holds one key, free of
  billing.

What the real page taught on 2026-12-16 (the main session, Chrome, the window in front):
- Setting the value of the two name boxes through UI Automation is not taken by the page. The name is typed with the
  keyboard: the box gets the focus, Ctrl+A, the characters of 「Teacher Manager」, and only while the browser window
  is the foreground window and that box has the keyboard focus. The box is read back before the button is pressed.
- [키 만들기] has no Invoke; it is pressed by its expand action. [프로젝트 만들기] is off until the name is valid, so the
  buttons of the two windows are found also while they are off and pressed only once they are on.
- The script is longer than one Windows command line holds. It is kept in a file of the user's temp folder; the
  command line only reads that file, compares its SHA-256 and runs it (no script file is run, so no execution policy
  applies).

What this module never does: type or read a password, type anything but that one name into those two boxes, press a
consent, cookie or password box, press 「키 삭제」 or any control of another key or project, drive a hidden browser.
The key is held in memory only until it is saved: it is not logged, not reported, not returned to the screen and
not left on the clipboard (seen again when the run ends, also when it ends by an error). A failure report carries a
step code and a few counts, nothing read off the page.
"""
from __future__ import annotations

import base64
import ctypes
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from ctypes import wintypes
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

KEY_PAGE = "https://aistudio.google.com/api-keys"
USAGE_PAGE = "https://aistudio.google.com/usage"
RUNNING = ("opening", "login", "finding", "making", "checking", "cancelling")
LOGIN_SECONDS = 600.0      # the key list not showing yet (the teacher's sign-in, a window of Google's), summed over the run
KEY_SECONDS = 300.0        # the key page showing without a key taken, summed over the run; then the run ends as failed
UNREAD_SECONDS = 90.0      # the page showing while no look at it ever succeeded
BILLING_SECONDS = 12.0     # the Teacher Manager key's row not saying 「결제 설정」, unbroken (the cell may fill in after the row)
# Before a key is made the list must have stopped loading: no progress mark, the same number of keys and rows, for
# this long without a break. A list that shows other keys has loaded its rows; one that shows no key at all may only
# be late, so it is waited for longer (a key that was late would otherwise be made a second time).
SETTLE_SECONDS = 8.0
EMPTY_SECONDS = 25.0
SETTLE_LOOKS = 3           # looks in a row that saw that
BUSY_SECONDS = 40.0        # a progress mark that never leaves the page is not waited for longer than this, summed
STALL_SECONDS = 45.0       # a step of making the key was pressed and the page did not go on
PROJECT_SECONDS = 120.0    # the same, after [프로젝트 만들기] (Google makes the project)
CONFIRM_SECONDS = 40.0     # the new key was copied; how long its row's billing cell is waited for
RECHECK_SECONDS = 6.0      # Google refused the key this run made a moment ago: one more check after this long
NARROW_LOOKS = 2           # looks in a row that saw the key list as cards (a narrow window)
PRESS_WAIT_SECONDS = 3.0   # how long a pressed copy button may take to reach the clipboard
MAX_PRESSES = 5            # presses of a copy button in one run
PRESS_GAPS = (0.0, 8.0, 16.0, 32.0, 40.0)   # seconds after a press before the next one
STEADY_LOOKS = 2           # looks in a row that saw the same free Teacher Manager key before the press
MAX_OWN_COPIES = 3         # texts the teacher copied on the key page that were sent to Google's check
ACCOUNT_CHECK_SECONDS = 2.0  # how often the run asks whether the account that pressed the button is still signed in
# The steps of making the key. Each is pressed at most once in a run; "pick" answers "pick-new" (프로젝트 만들기) or
# "pick-old" (a project named Teacher Manager that the select already lists).
CREATE_STEPS = ("open", "menu", "pick", "project", "make", "close")
PRESSES = {"copy": ("copy",), "detail": ("detail",), "open": ("open",), "menu": ("menu",),
           "pick": ("pick-new", "pick-old"), "project": ("project",), "make": ("make",), "close": ("close",)}
# "open-late": the page's create button although a progress mark is still on the page (one that stayed for
# BUSY_SECONDS is taken as part of the page). It is the step "open".
PRESSES["open-late"] = ("open",)
STEP_OF = {"open-late": "open"}
ACTIONS = ("look", *PRESSES)
_STEP_MARKS = {"open": "o", "menu": "s", "pick": "i", "project": "j", "make": "k", "close": "c"}   # for a report
VIEWS = ("", "key", "menu", "project", "detail")
# What a key row's billing cell read: 0 the row was not read, 1 no billing linked (「결제 설정」), 2 a paid tier's
# words, 3 the row was read and shows neither.
BILL_FREE, BILL_PAID = 1, 2
PAGE_MARK = "ai studio"    # in the window title once a page of AI Studio (not the Google sign-in page) is showing
# The title of the page Google shows to an account that may not use AI Studio (seen in English only).
RESTRICTED_MARKS = ("access restricted",)
WIDE_ENOUGH = 1200         # a narrower window shows the key list as cards, whose copy buttons cannot be read
# Visible ASCII in one piece, the length the server takes for a key. No prefix rule: keys made since 2026-05 do
# not start with "AIza".
KEY_SHAPE = re.compile(r"[!-~]{20,200}")
# A text the teacher copied themself on the key page is looked at more narrowly, so that an address or a mail
# address copied there is left alone (not read as a key, not sent anywhere, not taken off the clipboard).
OWN_COPY_SHAPE = re.compile(r"[A-Za-z0-9._~+=-]{20,200}")
BROWSERS = ("chrome.exe", "msedge.exe", "whale.exe", "brave.exe")   # Chromium: --new-window, Chrome_WidgetWin_1
# Ended without a key because of what the list holds, not because the program failed: no report is sent.
# "billing-linked" is said only when a paid tier's words were read on the Teacher Manager key's row; a row that shows
# neither those nor 「결제 설정」 is "billing-unknown", which is reported.
NOT_TAKEN = ("billing-linked",)

# The small notice above the browser. No line asks the teacher to press the copy button or the create button.
OVERLAY = {
    "login": "Google 로그인만 해 주세요.\n나머지는 자동으로 해요.",
    "finding": "API 키를 자동으로 가져오고 있어요.\nGoogle 동의 화면이 나오면 동의하는 대로 이어서 해요.",
    "making": "「Teacher Manager」 무료 API 키를 만들고 있어요.\n브라우저 화면은 그대로 두고 잠시 기다려 주세요.",
    "pressing": "API 키를 복사하고 있어요.",
    "checking": "가져온 API 키를 Google에 확인하고 있어요.",
    "saved": "API 키를 저장했어요.",
    "failed": "API 키를 받지 못했어요.\nTeacher Manager 화면에서 확인해 주세요.",
    "not-taken": "API 키를 가져오지 않았어요.\nTeacher Manager 화면에서 확인해 주세요.",
}
# The notice window's own title: not "Teacher Manager", which is how the dashboard's window is looked for.
OVERLAY_TITLE = "Teacher Manager 알림"


def key_shaped(text) -> bool:
    return isinstance(text, str) and KEY_SHAPE.fullmatch(text.strip()) is not None


def own_copy_shaped(text) -> bool:
    return isinstance(text, str) and OWN_COPY_SHAPE.fullmatch(text.strip()) is not None


# ----- the browser window (Win32) -----

class Desk:
    """The few window calls the watch needs. Own DLL objects: the shared ctypes.windll may carry other
    modules' restype/argtypes."""

    def __init__(self):
        self.user32 = ctypes.WinDLL("user32", use_last_error=True)
        self.kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        u, k = self.user32, self.kernel32
        self._enum_proc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        u.EnumWindows.argtypes = [self._enum_proc, wintypes.LPARAM]
        u.GetForegroundWindow.restype = wintypes.HWND
        u.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        u.GetWindowThreadProcessId.restype = wintypes.DWORD
        u.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        u.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        u.GetWindowTextLengthW.argtypes = [wintypes.HWND]
        u.IsWindow.argtypes = [wintypes.HWND]
        u.IsWindowVisible.argtypes = [wintypes.HWND]
        u.IsIconic.argtypes = [wintypes.HWND]
        u.GetWindow.argtypes = [wintypes.HWND, wintypes.UINT]
        u.GetWindow.restype = wintypes.HWND
        u.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        u.SetForegroundWindow.argtypes = [wintypes.HWND]
        u.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
        u.IsZoomed.argtypes = [wintypes.HWND]
        u.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
        u.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                                   ctypes.c_int, wintypes.UINT]
        u.GetSystemMetrics.argtypes = [ctypes.c_int]
        k.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        k.OpenProcess.restype = wintypes.HANDLE
        k.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR,
                                                 ctypes.POINTER(wintypes.DWORD)]
        k.CloseHandle.argtypes = [wintypes.HANDLE]

    def _process_name(self, hwnd) -> str:
        pid = wintypes.DWORD(0)
        self.user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        handle = self.kernel32.OpenProcess(0x1000, False, pid.value) if pid.value else None  # QUERY_LIMITED_INFORMATION
        if not handle:
            return ""
        try:
            buffer = ctypes.create_unicode_buffer(1024)
            size = wintypes.DWORD(len(buffer))
            if not self.kernel32.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
                return ""
            return buffer.value.rsplit("\\", 1)[-1].lower()
        finally:
            self.kernel32.CloseHandle(handle)

    def browser_windows(self, exe_name: str) -> list[int]:
        """Top-level, visible, titled windows of this browser. Class, owner and process only; no text is kept."""
        found: list[int] = []
        u = self.user32

        def visit(hwnd, _lparam):
            try:
                if not u.IsWindowVisible(hwnd) or u.GetWindow(hwnd, 4) or u.GetWindowTextLengthW(hwnd) <= 0:  # GW_OWNER
                    return True
                name = ctypes.create_unicode_buffer(64)
                u.GetClassNameW(hwnd, name, 64)
                if name.value == "Chrome_WidgetWin_1" and self._process_name(hwnd) == exe_name:
                    found.append(int(hwnd))
            except Exception:  # noqa: BLE001 - one unreadable window never ends the listing
                pass
            return True

        callback = self._enum_proc(visit)
        u.EnumWindows(callback, 0)
        return found

    def title(self, hwnd) -> str:
        if not hwnd:
            return ""
        buffer = ctypes.create_unicode_buffer(512)
        self.user32.GetWindowTextW(hwnd, buffer, 512)
        return buffer.value

    def alive(self, hwnd) -> bool:
        return bool(hwnd) and bool(self.user32.IsWindow(hwnd))

    def foreground(self) -> int:
        return int(self.user32.GetForegroundWindow() or 0)

    def front(self, hwnd) -> None:
        """Best effort: a page writes to the clipboard only while its window has the focus."""
        try:
            if self.user32.IsIconic(hwnd):
                self.user32.ShowWindow(hwnd, 9)  # SW_RESTORE
            self.user32.SetForegroundWindow(hwnd)
        except Exception:  # noqa: BLE001
            pass

    def widen(self, hwnd) -> None:
        """Best effort, for the window this run opened: a narrow window shows the key list as cards whose copy
        buttons are not readable. Its place and height stay; it is only made wide enough, inside the screen."""
        try:
            u = self.user32
            if u.IsZoomed(hwnd) or u.IsIconic(hwnd):
                return
            rect = wintypes.RECT()
            if not u.GetWindowRect(hwnd, ctypes.byref(rect)):
                return
            width, screen = rect.right - rect.left, int(u.GetSystemMetrics(0))  # SM_CXSCREEN
            if width >= WIDE_ENOUGH or screen < 800:
                return
            wide = min(WIDE_ENOUGH + 80, screen)
            left = max(0, min(rect.left, screen - wide))
            u.SetWindowPos(hwnd, None, left, rect.top, wide, rect.bottom - rect.top, 0x0004 | 0x0010)  # NOZORDER | NOACTIVATE
        except Exception:  # noqa: BLE001
            pass

    def maximize(self, hwnd) -> None:
        """Best effort, for the window this run opened and only after the key list was seen as cards in it."""
        try:
            if not self.user32.IsZoomed(hwnd):
                self.user32.ShowWindow(hwnd, 3)  # SW_MAXIMIZE
        except Exception:  # noqa: BLE001
            pass

    def close(self, hwnd) -> None:
        self.user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE: the browser closes its own window


def open_key_window(url: str, *, desk=None, default_exe=None, edge_exe=None, fallback_open=None,
                    launch=None, sleep=time.sleep) -> int:
    """Open `url` in a new window of the teacher's Chrome or Edge and return that window's handle.

    The default browser when it is a Chromium one, else Edge. 0 when the page was opened but its window could
    not be told apart (another kind of browser, or no new window appeared): then nothing is pressed in it by
    handle and nothing is closed afterwards. Raises when no browser could be started.
    """
    from dashboard import external_url

    exe = str((default_exe or external_url.https_handler_executable)() or "")
    if Path(exe).name.lower() not in BROWSERS:
        exe = str((edge_exe or external_url._find_edge_executable)() or "")
    name = Path(exe).name.lower()
    if not exe or name not in BROWSERS or sys.platform != "win32":
        (fallback_open or external_url.open_external_url)(url)
        return 0
    desk = desk or Desk()
    before = set(desk.browser_windows(name))
    # A GUI program: no console window. The browser stays when the app closes (not waited for).
    (launch or subprocess.Popen)([exe, "--new-window", url])  # noqa: S603 - the browser's own path and a checked https address
    for _ in range(40):
        sleep(0.25)
        fresh = [hwnd for hwnd in desk.browser_windows(name) if hwnd not in before]
        if fresh:
            return fresh[0]
    return 0




# ----- the key page (UI Automation, read by accessible name) -----

# Prints one line of JSON with counts and two short codes. No name, no text of the page.
# The real page (Korean, 2026-12-16): each key row has a button named 「API 키 복사」 and reads, for a key this
# program made, 「…yD9Q Teacher Manager Teacher Manager gen-lang-client-… 2026. 12. 16. 결제 설정 무료 등급」 (the key's
# end, its name, its project's name and id, the day, the billing cell: 「결제 설정」 when no billing is linked, the
# billing account's name when one is). The page's create button reads 「key API 키 만들기」 (an icon's name and the
# label). Its windows: 「새 키 만들기」 (edit 「키 이름 지정」, a project select, 취소 / 키 만들기), the select's list
# (프로젝트 만들기, 프로젝트 가져오기, the projects), 「새 프로젝트 만들기」 (edit 「프로젝트 이름 지정」, 프로젝트 만들기),
# 「API 키 세부정보」 (클립보드에 키 복사 / 키 복사, 닫기, and 키 삭제 and cURL 빠른 시작 복사, which are never pressed).
# Seen on the real page (2026-12-16): the two edits do not take a value set through UI Automation (their text is
# typed with the keyboard); [프로젝트 만들기] is off while the name is the page's own 「Gemini 프로젝트」; [키 만들기] has
# no Invoke and is pressed by Expand; [프로젝트 만들기], the copy buttons and 닫기 have Invoke.
# The English names and the words of a paid tier are guesses from Google's wording and were not seen on a real page.
# $TmAction: "look" presses nothing. Any other action presses its one control, and only when this very look saw the
# state the press is for and the window is in front at that moment.
_PS_SCAN = r"""param([long]$TmHwnd = 0, [string]$TmAction = "look")
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type -Namespace TmKeyAuto -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
[StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
[StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
[StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
[StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }
[DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint count, INPUT[] inputs, int size);
public static INPUT Key(ushort vk, ushort scan, uint flags, IntPtr mark) {
  INPUT one = new INPUT(); one.type = 1; one.u.ki.wVk = vk; one.u.ki.wScan = scan; one.u.ki.dwFlags = flags; one.u.ki.dwExtraInfo = mark; return one;
}
// Ctrl+A and then the text, character by character (as characters, not as keys of the layout, so an input method
// that is in Hangul mode does not change them). Only while `target` is the foreground window and no Ctrl, Alt, Shift
// or Windows key is held. 1: sent. 3: the window was not in front. 4: such a key was held. 5: Windows did not take it.
public static int TypeOver(IntPtr target, string text, IntPtr mark) {
  int size = Marshal.SizeOf(typeof(INPUT));
  foreach (int held in new int[] { 0x10, 0x11, 0x12, 0x5B, 0x5C }) { if ((GetAsyncKeyState(held) & 0x8000) != 0) return 4; }
  if (GetForegroundWindow() != target) return 3;
  INPUT[] all = new INPUT[] { Key(0x11, 0, 0, mark), Key(0x41, 0, 0, mark), Key(0x41, 0, 2, mark), Key(0x11, 0, 2, mark) };
  if (SendInput((uint)all.Length, all, size) != all.Length) return 5;
  System.Threading.Thread.Sleep(120);
  foreach (char c in text) {
    if (GetForegroundWindow() != target) return 3;
    INPUT[] one = new INPUT[] { Key(0, c, 4, mark), Key(0, c, 6, mark) };
    if (SendInput(2, one, size) != 2) return 5;
    System.Threading.Thread.Sleep(12);
  }
  return 1;
}
'@
$target = [IntPtr]$TmHwnd
$action = $TmAction
$TM = "Teacher Manager"
# The mark of the app's own injected keys (brity_bridge.voice_typing_win.INJECT_MARK): its hotkey watch skips them.
$KeyMark = [IntPtr]0x544D5648
function Wake($h) {
  [TmKeyAuto.Win]::SendMessage($h, 0x003D, [IntPtr]::Zero, [IntPtr](-4)) | Out-Null
  [TmKeyAuto.Win]::SendMessage($h, 0x003D, [IntPtr]::Zero, [IntPtr](-25)) | Out-Null
}
Wake $target
$child = [TmKeyAuto.Win]::FindWindowEx($target, [IntPtr]::Zero, "Chrome_RenderWidgetHostHWND", $null)
while ($child -ne [IntPtr]::Zero) {
  Wake $child
  $child = [TmKeyAuto.Win]::FindWindowEx($target, $child, "Chrome_RenderWidgetHostHWND", $null)
}
$UA = "System.Windows.Automation"
$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$Scope = [System.Windows.Automation.TreeScope]::Descendants
$WK = [System.Windows.Automation.TreeWalker]::RawViewWalker
function OfType($type) { return New-Object "$UA.PropertyCondition" ($AE::ControlTypeProperty, $type) }
function AnyOf($types) { return New-Object "$UA.OrCondition" (,[System.Windows.Automation.Condition[]]($types | ForEach-Object { OfType $_ })) }
# The accessible name; a control that has none is read by its description (a tooltip).
function Label($cur) {
  $name = [string]$cur.Name
  if ($name.Trim() -ne "") { return $name.Trim() }
  return ([string]$cur.HelpText).Trim()
}
function Low([string]$name) { return $name.Trim().ToLowerInvariant() }
# 1: named as the key's copy button. 2: a copy button that names a key. Any other copy button is not a key's.
function RankCopy([string]$name) {
  $n = Low $name
  if ($n -eq "") { return 0 }
  foreach ($bad in @("curl", "code", "project", "link", "url", "prompt", "copyright", "billing", "account", "코드", "프로젝트", "링크", "주소", "결제", "계정")) {
    if ($n.Contains($bad)) { return 0 }
  }
  if ($n -match '^(\w+\s)?(copy (the )?api key|copy key|api 키 복사|키 복사)(하기)?$') { return 1 }
  $copy = $n.Contains("copy") -or $n.Contains("복사")
  if ($copy -and ($n.Contains("key") -or $n.Contains("키"))) { return 2 }
  return 0
}
# The page's own create button, and the buttons of its windows.
function IsCreate([string]$name) { return ((Low $name) -match '^(\w+\s)?(create (an )?api key|api 키 (만들기|생성))$') }
function IsMakeKey([string]$name) { return ((Low $name) -match '^([a-z_]+\s)?(키 만들기|create key)$') }
function IsMakeProject([string]$name) { return ((Low $name) -match '^(\w+\s)?(프로젝트 만들기|create (a )?(new )?project)$') }
function IsClose([string]$name) { return ((Low $name) -match '^(\w+\s)?(닫기|close)$') }
# The project's name as the page writes it: Teacher Manager, with its capitals. Before it only an icon's name (small
# letters and "_") may stand, after it only the project's id: 「My Teacher Manager」 is another project.
function IsTm([string]$name) { return ($name.Trim() -cmatch '^([a-z_]+\s)?Teacher Manager(\s+gen-lang-client-\d+)?$') }
# What a key's row shows while no billing is linked to its project (the free tier), and the words of a paid tier.
function IsFree([string]$name) { return ((Low $name) -match '^(\w+\s)?(결제 설정|set up billing)$') }
function IsPaid([string]$name) { return ((Low $name) -match '^(유료( 등급)?|등급 ?\d|\d ?등급|paid( tier)?|tier ?\d)$') }
# The table row a button sits in: the outermost row or cell above it, inside its table.
function RowOf($el) {
  $row = $null
  $cur = $WK.GetParent($el)
  for ($i = 0; $null -ne $cur -and $i -lt 14; $i++) {
    $type = $cur.Current.ControlType
    if ($type -eq $CT::Document -or $type -eq $CT::Table -or $type -eq $CT::DataGrid) { break }
    if ($type -eq $CT::DataItem) { $row = $cur }
    $cur = $WK.GetParent($cur)
  }
  return $row
}
# The words of a row in reading order, also the plain texts that are no controls: every text, and every button
# and link by its name (what is inside those is their own text and is not read again).
function Words($el, $list, $depth) {
  $c = $WK.GetFirstChild($el)
  while ($null -ne $c -and $list.Count -lt 90) {
    $cur = $c.Current
    $t = $cur.ControlType
    $leaf = ($t -eq $CT::Button -or $t -eq $CT::Hyperlink)
    if ($leaf -or $t -eq $CT::Text) {
      $l = Label $cur
      if ($l -ne "") { [void]$list.Add($l) }
    }
    if (-not $leaf -and $depth -lt 8) { Words $c $list ($depth + 1) }
    $c = $WK.GetNextSibling($c)
  }
}
# One key's row. row: it was found. tm: its project is Teacher Manager (a text that is exactly the project's name
# stands before the project's id, or the key's name and the project's name are both Teacher Manager).
# bill 1: the row says no billing is linked. 2: the row shows a paid tier's words (and not the free ones).
# 3: the row was read and shows neither. 0: the row could not be read.
function RowInfo($el) {
  $r = @{ row = 0; tm = 0; bill = 0 }
  try {
    $row = RowOf $el
    if ($null -eq $row) { return $r }
    $r.row = 1
    $labels = New-Object System.Collections.ArrayList
    Words $row $labels 0
    # The row's own name is all its words in one line.
    $whole = Label $row.Current
    $free = ((Low $whole) -match '(^|\s)(결제 설정|set up billing)(\s|$)')
    $paid = ((Low $whole) -match '(^|\s)(유료( 등급)?|등급 ?\d|\d ?등급|paid( tier)?|tier ?\d)(\s|$)')
    $same = 0
    for ($i = 0; $i -lt $labels.Count; $i++) {
      $l = [string]$labels[$i]
      if (IsFree $l) { $free = $true }
      if (IsPaid $l) { $paid = $true }
      if ($l -cmatch '^Teacher Manager\s+gen-lang-client-\d+$') { $r.tm = 1 }
      if ($l -ceq $TM) {
        $same++
        if ($i + 1 -lt $labels.Count -and ([string]$labels[$i + 1]) -match '^gen-lang-client-\d+$') { $r.tm = 1 }
      }
    }
    # The row's name alone cannot tell 「My Teacher Manager」 from the project: there only the key's name and the
    # project's name, both Teacher Manager, before the project's id count.
    if ($same -ge 2 -or $whole -cmatch '(^|\s)Teacher Manager\s+Teacher Manager\s+gen-lang-client-\d+(\s|$)') { $r.tm = 1 }
    if ($labels.Count -ge 2 -or $whole -ne "") { $r.bill = $(if ($free -and -not $paid) { 1 } elseif ($paid -and -not $free) { 2 } else { 3 }) }
  } catch { }
  return $r
}
$out = @{ doc = 0; buttons = 0; copy = 0; rowed = 0; create = 0; rows = 0; tabs = 0; tm = 0; bill = 0; solo = 0; rule = 0; proj = 0; opt = 0; val = 0; kb = 0; busy = 0; front = 1; view = ""; pressed = "" }
function InFront() { return ([TmKeyAuto.Win]::GetForegroundWindow() -eq $target) }
# The window is brought to the front; nothing is pressed or typed unless it is in front then.
function Front() {
  [TmKeyAuto.Win]::SetForegroundWindow($target) | Out-Null
  Start-Sleep -Milliseconds 150
  if (InFront) { return $true }
  $out.front = 0
  return $false
}
# A press: only while the window is in front. A control that has no Invoke (the real [키 만들기]) is pressed by its
# expand action.
function Press($el, $expand) {
  if ($null -eq $el) { return $false }
  if (-not (Front)) { return $false }
  $p = $null
  if ($expand -and $el.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) { $p.Expand(); return $true }
  if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return $true }
  if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select(); return $true }
  if ($el.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) { $p.Expand(); return $true }
  return $false
}
function Keys($text) { return [TmKeyAuto.Win]::TypeOver($target, $text, $KeyMark) }
# Whether an edit has the keyboard focus: its own word, or the focused element is it (or sits right inside it).
function HasFocus($el) {
  try { if ($el.Current.HasKeyboardFocus) { return $true } } catch { }
  try {
    $want = ($el.GetRuntimeId() -join ':')
    $f = $AE::FocusedElement
    for ($i = 0; $null -ne $f -and $i -lt 3; $i++) {
      if (($f.GetRuntimeId() -join ':') -eq $want) { return $true }
      $f = $WK.GetParent($f)
    }
  } catch { }
  return $false
}
# The name Teacher Manager in an edit. The page does not take a value set through UI Automation (seen 2026-12-16),
# so it is typed: the edit gets the focus and, only while the window is in front and the edit has the keyboard focus,
# Ctrl+A and the name. True only when the edit then reads exactly that name. kb, for a report: 1 typed, 2 the edit
# did not get the focus, 3 the window was not in front, 4 a Ctrl, Alt, Shift or Windows key was held, 5 Windows did
# not take the keys, 6 the edit read that name already.
function Fill($el) {
  $p = $null
  if ($null -eq $el -or -not $el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { return $false }
  if (([string]$p.Current.Value) -ceq $TM) { $out.kb = 6; return $true }
  if (-not (Front)) { $out.kb = 3; return $false }
  try { $el.SetFocus() } catch { }
  Start-Sleep -Milliseconds 250
  if (-not (HasFocus $el)) { $out.kb = 2; return $false }
  $out.kb = Keys $TM
  if ($out.kb -ne 1) { return $false }
  for ($i = 0; $i -lt 12; $i++) {
    Start-Sleep -Milliseconds 150
    if (([string]$p.Current.Value) -ceq $TM) { return $true }
  }
  return $false
}
# A window's own button is off until the page has taken the typed name: a short wait for it.
function Ready($el) {
  for ($i = 0; $i -lt 15; $i++) {
    if ($el.Current.IsEnabled) { return $true }
    Start-Sleep -Milliseconds 200
  }
  return $false
}
# The nearest control of a kind above a control, in the same window of the page: the select next to the key's
# name, the close button of the window that holds the new key's copy button.
function Near($el, $type, $closing) {
  $cur = $WK.GetParent($el)
  for ($i = 0; $null -ne $cur -and $i -lt 10; $i++) {
    if ($cur.Current.ControlType -eq $CT::Document) { break }
    foreach ($found in $cur.FindAll($Scope, (OfType $type))) {
      if (-not $closing -or (IsClose (Label $found.Current))) { return $found }
    }
    $cur = $WK.GetParent($cur)
  }
  return $null
}
try {
  $root = $AE::FromHandle($target)
  $docs = $root.FindAll($Scope, (OfType $CT::Document))
  if ($docs.Count -eq 0) {
    # The page's tree is built after the first question; one short wait.
    Start-Sleep -Milliseconds 700
    $docs = $root.FindAll($Scope, (OfType $CT::Document))
  }
  $out.doc = $docs.Count
  $copies = New-Object System.Collections.ArrayList
  $loose = New-Object System.Collections.ArrayList
  $seen = @{}
  $create = $null; $keyEdit = $null; $projEdit = $null; $makeKey = $null; $makeProj = $null; $optNew = $null; $optOld = $null
  $detail = $false
  $marks = AnyOf @($CT::Button, $CT::Hyperlink, $CT::Text, $CT::DataItem, $CT::Edit, $CT::ListItem, $CT::MenuItem, $CT::ProgressBar)
  foreach ($doc in $docs) {
    foreach ($el in $doc.FindAll($Scope, $marks)) {
      try {
        # A frame inside the page is a document inside a document: each control is counted once.
        $id = ($el.GetRuntimeId() -join ':')
        if ($seen.ContainsKey($id)) { continue }
        $seen[$id] = 1
        $cur = $el.Current
        $type = $cur.ControlType
        $label = Label $cur
        if ($type -eq $CT::DataItem) { $out.rows++; continue }
        # A progress mark on the page: the list may still be loading.
        if ($type -eq $CT::ProgressBar) { $out.busy++; continue }
        if ($type -eq $CT::Text) {
          if ((Low $label) -match '^(api 키 세부정보|api key details)$') { $detail = $true }
          continue
        }
        if ($type -eq $CT::Edit) {
          $n = Low $label
          if ($n -match '프로젝트 이름|name your project|project name') { $projEdit = $el }
          elseif ($n -match '키 이름|name your key|key name') { $keyEdit = $el }
          continue
        }
        if ($type -eq $CT::ListItem -or $type -eq $CT::MenuItem) {
          if (IsMakeProject $label) { $optNew = $el } elseif (IsTm $label) { $optOld = $el }
          continue
        }
        # Only buttons from here on: a link with a button's name is not pressed.
        if ($type -ne $CT::Button) { continue }
        $on = [bool]$cur.IsEnabled
        if ($on) { $out.buttons++ }
        if (IsCreate $label) { if ($on) { $out.create++; if ($null -eq $create) { $create = $el } }; continue }
        # The two windows' own buttons are kept also while they are off (the page turns them on once the name is typed).
        if (IsMakeKey $label) { $makeKey = $el; continue }
        if (IsMakeProject $label) { $makeProj = $el; continue }
        if (-not $on) { continue }
        $rank = RankCopy $label
        if ($rank -gt 0) {
          $info = RowInfo $el
          if ($info.row -eq 1) { [void]$copies.Add(@{ el = $el; rank = $rank; info = $info }) }
          else { [void]$loose.Add(@{ el = $el; rank = $rank; plain = ((Low $label) -match '^([a-z_]+\s)?(키 복사|copy key)$' -and -not (Low $label).Contains("api")) }) }
        }
      } catch { }
    }
  }
  # The browser's own tabs (class "Tab" in Chrome, "EdgeTab" in Edge), not tab controls of the page or of a side panel.
  foreach ($tab in $root.FindAll($Scope, (OfType $CT::TabItem))) {
    try { if ($tab.Current.ClassName -match '^(Edge)?Tab$') { $out.tabs++ } } catch { }
  }
  # Which of the page's windows is showing.
  if ($null -ne $projEdit) { $out.view = "project" }
  elseif ($null -ne $optNew -or $null -ne $optOld) { $out.view = "menu" }
  elseif ($detail) { $out.view = "detail" }
  elseif ($null -ne $keyEdit) { $out.view = "key" }
  # Every key's copy button is counted, also one scrolled out of view. A copy button outside a row is a key's
  # too (a narrow page shows cards), except the buttons of the key's own window.
  $out.rowed = $copies.Count
  $out.copy = $copies.Count + $(if ($out.view -eq "detail") { 0 } else { $loose.Count })
  $pick = $null
  foreach ($c in $copies) {
    if ($c.info.tm -ne 1) { continue }
    $out.tm++
    if ($null -eq $pick -or ($pick.info.bill -ne 1 -and $c.info.bill -eq 1)) { $pick = $c }
  }
  if ($null -ne $pick) { $out.bill = $pick.info.bill; $out.rule = $pick.rank }
  if ($out.copy -eq 1 -and $copies.Count -eq 1) { $out.solo = $copies[0].info.bill }
  $select = $null
  if ($out.view -eq "key") {
    $select = Near $keyEdit $CT::ComboBox $false
    if ($null -ne $select) {
      $out.proj = 2
      $shown = New-Object System.Collections.ArrayList
      [void]$shown.Add((Label $select.Current))
      $vp = $null
      if ($select.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) { [void]$shown.Add([string]$vp.Current.Value) }
      foreach ($t in $select.FindAll($Scope, (OfType $CT::Text))) { [void]$shown.Add((Label $t.Current)) }
      foreach ($t in $shown) { if (IsTm $t) { $out.proj = 1 } }
    }
  }
  if ($out.view -eq "menu") { $out.opt = $(if ($null -ne $optOld) { 1 } else { 2 }) }
  # The one press of this look.
  if ($action -eq "copy" -and $out.view -eq "" -and $null -ne $pick -and $pick.info.bill -eq 1) {
    if (Press $pick.el $false) { $out.pressed = "copy" }
  } elseif (($action -eq "open" -or $action -eq "open-late") -and $out.view -eq "" -and $out.tm -eq 0 -and ($out.busy -eq 0 -or $action -eq "open-late") -and $out.copy -eq $out.rowed -and $null -ne $create) {
    # "open-late": a progress mark that never left the page is not waited for any longer.
    if (Press $create $false) { $out.pressed = "open" }
  } elseif ($action -eq "menu" -and $out.view -eq "key" -and $out.proj -eq 2) {
    if (Press $select $true) { $out.pressed = "menu" }
  } elseif ($action -eq "pick" -and $out.view -eq "menu") {
    if ($null -ne $optOld) { if (Press $optOld $false) { $out.pressed = "pick-old" } }
    elseif (Press $optNew $false) { $out.pressed = "pick-new" }
  } elseif ($action -eq "project" -and $out.view -eq "project" -and $null -ne $makeProj) {
    if (Fill $projEdit) {
      $out.val = 1
      if ((Ready $makeProj) -and (Press $makeProj $false)) { $out.pressed = "project" }
    }
  } elseif ($action -eq "make" -and $out.view -eq "key" -and $out.proj -eq 1 -and $null -ne $makeKey) {
    if (Fill $keyEdit) {
      $out.val = 1
      if ((Ready $makeKey) -and (Press $makeKey $false)) { $out.pressed = "make" }
    }
  } elseif ($action -eq "detail" -and $out.view -eq "detail" -and $loose.Count -gt 0) {
    $btn = $loose[0]
    foreach ($c in $loose) { if ($c.plain) { $btn = $c; break } }
    if (Press $btn.el $false) { $out.pressed = "detail" }
  } elseif ($action -eq "close" -and $out.view -eq "detail" -and $loose.Count -gt 0) {
    if (Press (Near $loose[0].el $CT::Button $true) $false) { $out.pressed = "close" }
  }
} catch { $out.error = 1 }
Write-Output (ConvertTo-Json $out -Compress)
"""

_SCAN_COUNTS = ("doc", "buttons", "copy", "rowed", "create", "rows", "tabs", "tm", "bill", "solo", "rule",
                "proj", "opt", "val", "kb", "busy", "front")
_ALL_PRESSED = tuple(name for names in PRESSES.values() for name in names)
SCRIPT_FOLDER = "TeacherManager"   # under the user's temp folder


def _script_file(text: str, folder=None) -> tuple[Path, str]:
    """The script as a file, written once (a file with the same bytes is left as it is). Returns its path and the
    SHA-256 of its bytes: the command line compares that before it runs the text, so a file that was changed or cut
    short since is not run."""
    data = text.encode("utf-8")
    digest = hashlib.sha256(data).hexdigest().upper()
    folder = Path(folder) if folder else Path(tempfile.gettempdir()) / SCRIPT_FOLDER
    path = folder / f"key-page-{digest[:16].lower()}.ps1"
    try:
        if path.read_bytes() == data:
            return path, digest
    except OSError:
        pass
    folder.mkdir(parents=True, exist_ok=True)
    part = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.part")
    part.write_bytes(data)
    os.replace(part, path)
    return path, digest


def scan_command(hwnd: int, action: str, *, script: str | None = None, folder=None) -> list[str]:
    """The command of one look. The script is far longer than a Windows command line (32,767 characters), so the
    line only names its file: it reads the file's bytes, compares their SHA-256 and runs the text with the window
    and the action. No script file is run, so the PC's execution policy for script files does not apply."""
    if action not in ACTIONS:
        raise ValueError("action")
    path, digest = _script_file(_PS_SCAN if script is None else script, folder)
    quoted = str(path).replace("'", "''")
    boot = (f"$b=[IO.File]::ReadAllBytes('{quoted}');"
            "$h=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b)).Replace('-','');"
            f"if($h -ne '{digest}'){{exit 3}};"
            f"& ([scriptblock]::Create([Text.Encoding]::UTF8.GetString($b))) {int(hwnd)} '{action}'")
    encoded = base64.b64encode(boot.encode("utf-16-le")).decode("ascii")
    return ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded]


def scan(hwnd: int, action: str = "look", runner=None, timeout: float = 30.0) -> dict:
    """One look at the key page ("look"), or the look and one press (ACTIONS): the press is made by the script only
    when that same look saw the state it is for and the window was in front. Returns counts, the window of the page
    that is showing ("view") and what was pressed; {} when the look itself failed (then nothing is known, also not
    whether a press was made). `runner(command, timeout)` stands in for the process start."""
    if not hwnd or action not in ACTIONS:
        return {}
    from brity_bridge import process_win

    try:
        command = scan_command(hwnd, action)
        _code, output = (runner or (lambda made, wait: process_win.run_captured(made, timeout=wait)))(command, timeout)
        line = next((row for row in reversed(str(output or "").splitlines()) if row.strip().startswith("{")), "")
        found = json.loads(line) if line else {}
    except Exception:  # noqa: BLE001 - a failed look is "nothing seen", never a guess
        return {}
    if not isinstance(found, dict) or not found or found.get("error"):
        return {}
    made = {}
    for key in _SCAN_COUNTS:
        try:
            made[key] = int(found.get(key) or 0)
        except (TypeError, ValueError):
            made[key] = 0
    made["view"] = found.get("view") if found.get("view") in VIEWS else ""
    made["pressed"] = found.get("pressed") if found.get("pressed") in _ALL_PRESSED else ""
    return made


# ----- the small notice above the browser -----

class Overlay:
    """The app's own always-on-top status window (the helper's hotkey toast), so the teacher sees what the
    program is doing while the browser is in front."""

    def __init__(self):
        self._toast = None
        self._text = ""

    def say(self, text: str) -> None:
        try:
            from brity_bridge import capture_toast

            if self._toast is None or self._toast.wait_closed(0):
                # The window closes itself after three minutes; a longer wait gets a new one.
                self._toast = capture_toast.CaptureToast(window_title=OVERLAY_TITLE)
                self._toast.show(text)
            elif text != self._text:
                self._toast.update(text)
            self._text = text
        except Exception:  # noqa: BLE001 - the notice never stops the work
            pass

    def end(self, text: str = "", seconds: float = 0.0) -> None:
        try:
            if self._toast is None or self._toast.wait_closed(0):
                return
            if text:
                self._toast.update(text)
            self._toast.close(seconds)
        except Exception:  # noqa: BLE001
            pass


# ----- the job -----

@dataclass
class Deps:
    url: str
    open_window: Callable[[str], int]     # the new browser window's handle, 0 when unknown; raises when not opened
    verify: Callable[[str], str]          # Google's answer about the key: "ok", "invalid", or what stopped the check
    save: Callable[[str], None]           # the personal Gemini key save; raises when not saved
    current: Callable[[], bool]           # still the account that pressed the button
    # A step code and counts for the developer (no key, no account, no page text). True when the report was kept
    # for sending.
    report: Callable[[str, str], object]
    desk: object = None
    clip: object = None
    scan: Callable[[int, str], dict] = scan
    overlay: object = None
    clock: Callable[[], float] = time.monotonic
    sleep: Callable[[float], None] = time.sleep


class _Job:
    def __init__(self, owner):
        self.owner = owner
        self.phase = "opening"
        self.code = ""
        self.closed = False      # the browser window this run opened was closed by it (seen gone)
        self.reported = False    # a failure report was kept for sending
        self.seen = False        # the screen drew how this run ended
        self.cancel = threading.Event()
        self.thread = None
        self.lock = threading.Lock()

    def set(self, phase: str, code: str = "") -> None:
        with self.lock:
            # A cancel that was asked for is not painted over by the step that was running.
            if self.phase == "cancelling" and phase in RUNNING:
                return
            self.phase, self.code = phase, code

    def view(self) -> dict:
        with self.lock:
            return {"phase": self.phase, "code": self.code, "closed": self.closed, "reported": self.reported,
                    "seen": self.seen}


_IDLE = {"phase": "idle", "code": "", "closed": False, "reported": False, "seen": True}
_job: _Job | None = None
_lock = threading.Lock()


def status(owner, seen: bool = False) -> dict:
    """What the screen draws. A job of another account (or none) reads as idle. `seen`: the screen drew this
    run's ending; a later visit is then not shown it again as that visit's own result."""
    job = _job
    if job is None or job.owner != owner:
        return dict(_IDLE)
    view = job.view()
    if seen and view["phase"] not in RUNNING:
        with job.lock:
            job.seen = True
    return view


def running(owner) -> bool:
    job = _job
    return job is not None and job.owner == owner and job.thread is not None and job.thread.is_alive()


def start(owner, deps: Deps) -> dict:
    """One background run at a time. A run already going for this account is followed, not started twice."""
    global _job
    with _lock:
        job = _job
        if job is not None and job.thread is not None and job.thread.is_alive():
            if job.owner == owner:
                return {**job.view(), "started": False}
            job.cancel.set()   # the account changed: that run ends by itself and saves nothing
        job = _Job(owner)
        job.thread = threading.Thread(target=_run, args=(job, deps), name="ai-key-auto", daemon=True)
        _job = job
        job.thread.start()
        return {**job.view(), "started": True}


def cancel(owner) -> dict:
    job = _job
    if job is not None and job.owner == owner and job.thread is not None and job.thread.is_alive():
        job.cancel.set()
        with job.lock:
            if job.phase in RUNNING:
                job.phase, job.code = "cancelling", ""
    return status(owner)


def _put_back(clip, snapshot, texts, sleep, tries: int = 3) -> bool:
    """Put back what was on the clipboard before the press (or empty it) and see that none of `texts` is there.
    False when that could not be seen (the clipboard was busy): the caller tries again when the run ends."""
    from brity_bridge import clipboard_win

    empty = clipboard_win.ClipboardSnapshot(text=None, html=None)
    for _ in range(max(1, tries)):
        try:
            before = clip.sequence_number()
            clip.restore_snapshot(snapshot if snapshot is not None else empty)
            moved = clip.sequence_number() != before
            text = clip.read_snapshot().text
        except Exception:  # noqa: BLE001
            moved, text = False, None
        if text is not None:
            if text.strip() not in texts:
                return True
        elif moved:
            return True   # no text is there now (emptied, or what was there before was not text)
        sleep(0.2)
    return False


def _scrub(clip, held: dict, sleep) -> None:
    """The run ended, by any way: the key is not left on the clipboard."""
    try:
        pending = held.get("pending")
        if pending is not None:
            snapshot, at = pending
            # A press whose copy was never read: whatever it put there since does not stay.
            if clip.sequence_number() != at:
                held["restore"], held["dirty"] = snapshot, True
        texts = held["texts"]
        if not held.get("dirty"):
            if not texts:
                return
            now = clip.read_snapshot().text
            if now is None or now.strip() not in texts:
                return   # put back earlier and still so (a later copy of the teacher's is left alone)
        _put_back(clip, held.get("restore"), texts, sleep, tries=15)
    except Exception:  # noqa: BLE001 - never stops the ending
        pass


def _run(job: _Job, deps: Deps) -> None:
    overlay = deps.overlay or Overlay()
    held = {"texts": set(), "restore": None, "pending": None, "dirty": False}
    clip = deps.clip
    try:
        if clip is None:
            from brity_bridge import clipboard_win as clip
        outcome, code, detail = _watch(job, deps, overlay, clip, held)
    except Exception:  # noqa: BLE001 - the cause is not known; nothing of the error text is kept (it may hold page text)
        outcome, code, detail = "failed", "error", ""
    finally:
        if clip is not None:
            _scrub(clip, held, deps.sleep)
        held["texts"].clear()
    reported = False
    if detail is not None:
        try:
            reported = bool(deps.report(code, detail))
        except Exception:  # noqa: BLE001 - a report is best effort
            reported = False
    with job.lock:
        job.phase, job.code, job.reported = outcome, code, reported
    if outcome == "saved":
        overlay.end(OVERLAY["saved"], 4)
    elif outcome == "failed":
        overlay.end(OVERLAY["not-taken" if code in NOT_TAKEN or code == "billing-unknown" else "failed"], 6)
    else:
        overlay.end()


def _watch(job: _Job, deps: Deps, overlay, clip, held: dict) -> tuple[str, str, str | None]:
    """Returns (the phase the job ends in, the code for the screen, the counts for a report or None for no report)."""
    if sys.platform != "win32" and deps.desk is None:
        return "failed", "error", None
    desk = deps.desk or Desk()
    job.set("opening")
    try:
        hwnd = int(deps.open_window(deps.url) or 0)
    except Exception:  # noqa: BLE001
        return "failed", "no-browser", "w0"
    ours = bool(hwnd)
    job.set("login")
    overlay.say(OVERLAY["login"])
    seq = clip.sequence_number()
    last_tick = deps.clock()
    account_checked = last_tick - ACCOUNT_CHECK_SECONDS
    away = 0.0             # seconds no page of AI Studio was showing (the teacher's sign-in)
    waiting = 0.0          # seconds AI Studio was showing but not the key page (a window of Google's, loading)
    ready = 0.0            # seconds the key page was showing
    listed = False         # the last good look saw the key page (a key, the create button, or one of its windows)
    looks_ok = 0           # looks that read a page
    last_scan = None       # when the page was last looked at
    seen: dict = {}        # the last good look's counts
    fresh = False          # `seen` is a look after which nothing was pressed: the next press may be decided from it
    scans_failed = 0
    widened = False
    steady = 0             # looks in a row that saw a free Teacher Manager key
    settle = 0             # looks in a row that saw the same key list, loaded, without a Teacher Manager key
    shape = None           # that list's counts (keys, rows): a list that still grows is not settled
    busy_for = 0.0         # seconds a progress mark was on the key list while a key would otherwise have been made
    busy_mark = None       # when the last look that saw such a mark was made
    cards = 0              # looks in a row that saw the key list as cards (copy buttons outside rows)
    maximized = False      # the window this run opened was maximized because of that
    since: dict = {}       # when an unbroken state began: "empty", "linked", "unknown", "many"
    tried = 0              # presses of a copy button so far
    not_front = 0          # looks that could not bring the page to the front (nothing was pressed then)
    next_press = 0.0
    pressed_at = 0.0
    snapshot = None        # the clipboard before our press, until that press's copy is seen
    source = ""            # which copy button that press was: "copy" (the key's row) or "detail" (the new key's window)
    last_press = ""        # how the last press ended: "", "none" (nothing copied), "other" (not a key)
    own_copies = 0         # texts the teacher copied that were sent to Google's check
    note = ""              # one more fact for the report
    steps: dict = {}       # the steps of making the key: name -> what was pressed, or "unknown" (tried, result not known)
    progress_at = 0.0      # when a step was last pressed, or the page last changed, while the key is being made
    new_key = ""           # the new key, copied from its window, until its row was read as free of billing
    new_key_at = 0.0
    typed = 0              # how the last typing of a name went (the script's "kb"), for a report

    def facts() -> str:
        done = "".join(_STEP_MARKS[name] + ("u" if how == "unknown" else "e" if how == "pick-old" else "")
                       for name, how in steps.items()) or "no"
        return (f"d{seen.get('doc', 0)} b{seen.get('buttons', 0)} c{seen.get('copy', 0)} y{seen.get('rowed', 0)} "
                f"r{seen.get('rows', 0)} k{seen.get('create', 0)} n{seen.get('tm', 0)} "
                f"l{seen.get('bill', 0)} g{seen.get('rule', 0)} j{seen.get('proj', 0)} e{seen.get('opt', 0)} "
                f"u{seen.get('busy', 0)} z{typed} m{int(maximized)} "
                f"v-{seen.get('view') or 'list'} x-{done} "
                f"t{tried} f{not_front} p-{last_press or 'no'} s{scans_failed} q{looks_ok} w{int(ours)} "
                f"a{int(away)} h{int(waiting)} o{int(ready)}" + (f" {note}" if note else ""))

    def end(phase: str, code: str = "", report: bool = False) -> tuple[str, str, str | None]:
        return phase, code, (facts() if report else None)

    def unbroken(name: str, now: float) -> float:
        """Seconds this state has lasted; the other unbroken states end."""
        for other in [key for key in since if key != name]:
            del since[other]
        return now - since.setdefault(name, now)

    def close_window() -> None:
        # Only the window this run opened, still on AI Studio, and with no tab added to it (asked now, not
        # remembered). "Closed" is said only once the window is seen gone.
        if not (ours and desk.alive(hwnd) and PAGE_MARK in desk.title(hwnd).casefold()):
            return
        if (deps.scan(hwnd, "look") or {}).get("tabs") != 1:
            return
        desk.close(hwnd)
        for _ in range(20):
            if not desk.alive(hwnd):
                job.closed = True
                return
            deps.sleep(0.1)

    def take(text: str, mine: bool):
        """Google's check of a copied text and the save. An ending, or None to go on looking."""
        nonlocal own_copies, seq, note
        job.set("checking")
        overlay.say(OVERLAY["checking"])

        def ask() -> str:
            try:
                return str(deps.verify(text) or "")
            except Exception:  # noqa: BLE001
                return "error"

        answer = ask()
        made_now = mine and bool(new_key) and text == new_key
        if made_now and answer in ("invalid", "forbidden"):
            # The key this run made a moment ago: Google's check may not know it yet. One more check after a few
            # seconds (a read of one model's data; nothing is made or pressed again).
            waited = 0.0
            while waited < RECHECK_SECONDS and not job.cancel.is_set():
                deps.sleep(0.5)
                waited += 0.5
            if job.cancel.is_set():
                return end("cancelled")
            answer = ask()
        # "forbidden" is Google refusing this key, like "invalid": it is not "could not be checked".
        refused_key = answer in ("invalid", "forbidden")
        if not mine and not refused_key:
            # The teacher's own copy was a key (or could not be checked): it does not stay on the clipboard.
            held["texts"].add(text)
            held["restore"] = None
            held["dirty"] = not _put_back(clip, None, held["texts"], deps.sleep)
            seq = clip.sequence_number()
        if job.cancel.is_set():
            return end("cancelled")
        if answer == "ok":
            if not deps.current():
                return end("failed", "account-changed")
            try:
                deps.save(text)
            except Exception:  # noqa: BLE001
                return end("failed", "save-failed", report=True)
            close_window()
            return end("saved")
        if not refused_key:
            # Not checked (network, limit, server): nothing is saved; pressing the app's button again fetches it again.
            note = "v-" + re.sub(r"[^a-z0-9-]", "-", answer.lower())[:24]
            return end("failed", "verify-unknown", report=True)
        if not mine:
            own_copies += 1
            job.set("making" if steps else "finding")
            return None
        # The Teacher Manager key, and Google does not take it. There is no other key to try. The key this run made
        # stays in the list: the next run takes it and makes nothing ("verify-new").
        note = "v-" + answer
        return end("failed", "verify-new" if made_now else "verify-invalid", report=True)

    def choose(now: float):
        """What the next look presses, from the last look after which nothing was pressed: (action, an ending or
        None). Nothing here presses; the script presses only when its own look sees the same state."""
        nonlocal steady, settle, shape, busy_for, busy_mark
        view = seen.get("view") or ""
        rows_tm = int(seen.get("tm") or 0)      # Teacher Manager keys the list shows
        teacher_manager = rows_tm > 0
        bill = int(seen.get("bill") or 0)
        if view != "" or not teacher_manager:
            steady = 0
        if view != "" or teacher_manager or not listed:
            settle, shape = 0, None
        if new_key:
            # The new key is in memory. It is saved only when the list holds exactly one Teacher Manager row and that
            # row reads 「결제 설정」: with two such rows the free one need not be the new key's.
            if rows_tm == 1 and bill == BILL_FREE:
                return "take", None
            if rows_tm == 1 and bill == BILL_PAID:
                # A paid tier's words were read on the new key's row.
                if unbroken("linked", now) >= BILLING_SECONDS:
                    return "look", end("failed", "billing-linked")
                return "look", None
            if rows_tm > 1:
                if unbroken("many", now) >= BILLING_SECONDS:
                    return "look", end("failed", "billing-unknown", report=True)
                return "look", None
            # No row yet, or a row whose billing cell shows nothing yet: waited for, then not known.
            since.clear()
            if now - new_key_at > CONFIRM_SECONDS:
                return "look", end("failed", "billing-unknown", report=True)
            # The key's own window may hide the list: it is closed once.
            return ("close" if view == "detail" and rows_tm == 0 and "close" not in steps else "look"), None
        if view == "detail":
            since.clear()
            # Only the window of the key this run made is copied from; a window the teacher opened is left alone.
            if "make" in steps and tried < MAX_PRESSES and now >= next_press:
                return "detail", None
            return "look", None
        if view in ("project", "menu", "key"):
            since.clear()
            # Only the windows this run opened are worked: one the teacher opened is left alone.
            if "open" not in steps:
                return "look", None
            if view == "project":
                return ("project" if "project" not in steps else "look"), None
            if view == "menu":
                return ("pick" if "pick" not in steps else "look"), None
            proj = int(seen.get("proj") or 0)
            if proj == 1:
                return ("make" if "make" not in steps else "look"), None
            if proj == 2 and "menu" not in steps and "project" not in steps:
                return "menu", None
            return "look", None
        if teacher_manager:
            settle, shape = 0, None
            if bill != BILL_FREE:
                steady = 0
                # Not pressed: a key with billing linked is charged for what is sent. "Linked" is said only when a
                # paid tier's words were read on the row; a row that shows neither is not known.
                if unbroken("linked" if bill == BILL_PAID else "unknown", now) >= BILLING_SECONDS:
                    return "look", (end("failed", "billing-linked") if bill == BILL_PAID
                                    else end("failed", "billing-unknown", report=True))
                return "look", None
            since.clear()
            steady += 1
            if steady >= STEADY_LOOKS and tried < MAX_PRESSES and now >= next_press:
                return "copy", None
            return "look", None
        steady = 0
        # The key list without a Teacher Manager key. One is made only when every key of the list was read with its
        # row (a narrow page shows cards, whose project cannot be read), no progress mark is on the page and the list
        # kept the same keys and rows for a while: longer when it shows no key at all, which may be a list that is
        # only late (a key that was late would be made a second time).
        keys, rowed = int(seen.get("copy") or 0), int(seen.get("rowed") or 0)
        readable = bool(seen.get("create")) and keys == rowed
        if not listed or not readable or steps:
            since.clear()
            settle, shape = 0, None
            return "look", None
        late = False
        if int(seen.get("busy") or 0) > 0:
            # Summed, and only so long: a mark that never leaves the page must not stop the run for good.
            if busy_mark is not None:
                busy_for += max(0.0, now - busy_mark)
            busy_mark = now
            if busy_for < BUSY_SECONDS:
                since.clear()
                settle, shape = 0, None
                return "look", None
            late = True
        else:
            busy_mark = None
        if shape != (keys, int(seen.get("rows") or 0)):
            shape = (keys, int(seen.get("rows") or 0))
            since.clear()
            settle = 0
        settle += 1
        if unbroken("empty", now) >= (SETTLE_SECONDS if keys else EMPTY_SECONDS) and settle >= SETTLE_LOOKS:
            return ("open-late" if late else "open"), None
        return "look", None

    while True:
        now = deps.clock()
        step, last_tick = max(0.0, now - last_tick), now
        if job.cancel.is_set():
            return end("cancelled")
        if now - account_checked >= ACCOUNT_CHECK_SECONDS:
            # Asked every few seconds, and once more right before the save.
            account_checked = now
            if not deps.current():
                return end("failed", "account-changed")
        if ours and not desk.alive(hwnd):
            return end("failed", "window-closed")
        # The window that was opened; when it could not be told apart, the front window once it shows AI Studio.
        page = hwnd if ours else desk.foreground()
        title = desk.title(page).casefold() if page else ""
        on_page = PAGE_MARK in title
        if on_page and any(mark in title for mark in RESTRICTED_MARKS):
            # Google's own page says this account may not use AI Studio.
            return end("failed", "access-restricted", report=True)
        if not on_page:
            away += step
        elif listed:
            ready += step
        else:
            waiting += step

        current_seq = clip.sequence_number()
        if current_seq != seq:
            seq = current_seq
            mine = snapshot is not None
            # Our own press, or a copy the teacher made on the key page while it is in front and the list holds
            # one key, free of billing. Anything else that was copied is not read.
            own = (not mine and not new_key and on_page and own_copies < MAX_OWN_COPIES and desk.foreground() == page
                   and seen.get("copy") == 1 and seen.get("solo") == 1)
            if mine or own:
                text = (clip.read_snapshot().text or "").strip()
                if mine:
                    good = key_shaped(text)
                    if good:
                        held["texts"].add(text)
                    held["restore"], held["pending"] = snapshot, None
                    held["dirty"] = not _put_back(clip, snapshot, held["texts"], deps.sleep)
                    seq = clip.sequence_number()
                    snapshot = None
                else:
                    good = own_copy_shaped(text)
                if good and mine and source == "detail":
                    # The new key, from its own window: kept in memory until its row was read.
                    new_key, new_key_at, fresh = text, deps.clock(), False
                    progress_at = new_key_at
                    text = ""
                elif good:
                    ended = take(text, mine)
                    text = ""
                    if ended is not None:
                        return ended
                elif mine:
                    text = ""
                    last_press = "other"
        elif snapshot is not None and deps.clock() - pressed_at > PRESS_WAIT_SECONDS:
            snapshot = None    # the press copied nothing; the clipboard is as it was
            held["pending"] = None
            last_press = "none"

        if not on_page:
            if away + waiting > LOGIN_SECONDS:
                return end("failed", "timeout-login", report=True)
            if job.phase != "login":
                job.set("login")
            overlay.say(OVERLAY["login"])
            deps.sleep(0.5)
            continue
        making = bool(steps) or bool(new_key)
        if job.phase != ("making" if making else "finding"):
            job.set("making" if making else "finding")
        overlay.say(OVERLAY["making" if making else "finding"])   # shown again if its window timed out
        if ours and not widened:
            widened = True
            desk.widen(hwnd)
        if snapshot is None:
            # The program could not: the run ends here and says so. Nobody is asked to press anything.
            if looks_ok == 0 and waiting > UNREAD_SECONDS:
                return end("failed", "page-unread", report=True)   # no look at the page ever read it
            if away + waiting > LOGIN_SECONDS:
                return end("failed", "timeout-login", report=True)
            if steps and not new_key and not tried:
                # A step was pressed (or tried without a known result) and the page did not go on: no step is
                # pressed a second time, so the run ends. The key may or may not exist; the next run looks first.
                limit = PROJECT_SECONDS if "project" in steps and "make" not in steps else STALL_SECONDS
                if now - progress_at > limit:
                    return end("failed", "create-failed", report=True)
            if cards >= NARROW_LOOKS:
                # The key list shows as cards (a narrow window): a key's project cannot be read there, so nothing
                # is pressed or made. The window this run opened is maximized once; a list that still shows as cards,
                # or a window that is not this run's, ends the run at once and the screen says why.
                if ours and not maximized and desk.alive(hwnd):
                    maximized, cards = True, 0
                    desk.maximize(hwnd)
                else:
                    return end("failed", "page-narrow", report=True)
            if tried >= MAX_PRESSES or ready > KEY_SECONDS:
                # A key that was seen and could not be copied (pressed without a copy, or never in front) is
                # "copy-failed"; a key that could not be made is "create-failed"; "copy-not-found" is for a
                # page on which neither was possible.
                found = tried or int(seen.get("tm") or 0) > 0
                return end("failed", "copy-failed" if found else "create-failed" if steps else "copy-not-found",
                           report=True)

        # Looks are a few seconds apart, further apart after the first minute on the page.
        every = 1.0 if making else 2.0 if ready + waiting < 60 else 4.0
        if snapshot is None and (last_scan is None or now - last_scan >= every):
            last_scan = now
            action = "look"
            if fresh:
                action, ended = choose(now)
                if ended is not None:
                    return ended
                if action == "take":
                    ended = take(new_key, True)
                    if ended is not None:
                        return ended
                    action = "look"
            if action != "look":
                # Before every press the window is brought to the front; a press that could not be made in front
                # is not made, and not counted.
                desk.front(page)
                if desk.foreground() != page:
                    not_front += 1
                    action = "look"
            if action in ("copy", "detail"):
                snapshot = clip.read_snapshot()
                seq = clip.sequence_number()
                held["pending"] = (snapshot, seq)
                source = action
                overlay.say(OVERLAY["pressing"])
            step_name = STEP_OF.get(action, action)
            if step_name in CREATE_STEPS:
                # Written down before the press: a press whose result is not known is never made again (C7).
                steps[step_name] = "unknown"
                if not progress_at or step_name == "open":
                    progress_at = now
                job.set("making")
                overlay.say(OVERLAY["making"])
            look = deps.scan(page, action) or {}
            # An answer is the script's own word about this look, also about its press: "pressed" names the press it
            # made, and an answer without one says that it made none (the page was not as the press needs it, the
            # window was not in front, the name could not be typed). Only a look without an answer leaves the press
            # unknown.
            answered = bool(look)
            read = bool(look.get("doc"))
            did = look.get("pressed") in PRESSES.get(action, ())
            if step_name in CREATE_STEPS:
                if look.get("kb"):
                    typed = int(look["kb"])
                if did:
                    steps[step_name] = look["pressed"]
                    progress_at = deps.clock()
                elif answered:
                    del steps[step_name]   # this look says that nothing was pressed: the step may be tried again
            elif action in ("copy", "detail"):
                if did or not answered:
                    # Pressed, or not known: the clipboard is watched either way, so a copied key never stays there.
                    tried += 1
                    pressed_at = deps.clock()
                    next_press = pressed_at + PRESS_GAPS[min(tried, len(PRESS_GAPS) - 1)]
                else:
                    # The page changed between the look and the press: it is looked at again.
                    snapshot, held["pending"] = None, None
                    steady = 0
            if answered and action != "look" and not did and not look.get("front"):
                not_front += 1      # the script found the window behind another at the moment of the press
            if not read:
                scans_failed += 1   # the page was not read: nothing is concluded from this look
                fresh = False
            else:
                looks_ok += 1
                if steps and (look.get("view") or "") != (seen.get("view") or ""):
                    progress_at = deps.clock()   # the page went on
                seen = look
                listed = bool(look.get("copy") or look.get("create") or look.get("view"))
                # The key list as cards: copy buttons that stand in no row, before anything was pressed.
                as_cards = (not (look.get("view") or "") and int(look.get("copy") or 0) > int(look.get("rowed") or 0)
                            and not steps and not new_key and not tried)
                cards = cards + 1 if as_cards else 0
                # A look that pressed shows the page before the press: the next press is decided from a new look.
                fresh = not did
        deps.sleep(0.3)
