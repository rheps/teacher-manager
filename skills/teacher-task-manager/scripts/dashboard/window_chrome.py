# skills/teacher-task-manager/scripts/dashboard/window_chrome.py
"""WIN-TOOL-01: what Windows draws around a Teacher Manager window (the native frame stays).

- caption colour: the window ground #F4F5F7 (`--tm-window`), text `--tm-ink`, border `--tm-frame`,
  with DwmSetWindowAttribute 35 / 36 / 34. Windows 11 (build 22000) and later; on Windows 10 the
  call fails and the caption keeps the system colour.
- a tool window's own icon (WM_SETICON) and its own taskbar identity (the window's
  System.AppUserModel.ID), so its taskbar button stands apart from Teacher Manager's.

Every step is best effort: a failure leaves the window as Windows drew it and never stops the app.
"""
from __future__ import annotations

import sys

# COLORREF is 0x00BBGGRR.
CAPTION_COLOR = 0x00F7F5F4   # --tm-window #F4F5F7
CAPTION_TEXT = 0x00281F19    # --tm-ink    #191F28
BORDER_COLOR = 0x00DBD6D1    # --tm-frame  #D1D6DB
_DWMWA_BORDER_COLOR, _DWMWA_CAPTION_COLOR, _DWMWA_TEXT_COLOR = 34, 35, 36
_SW_RESTORE = 9


def hwnd_of(window):
    """The top-level window handle of a pywebview window, or None."""
    try:
        from System import Func, Object  # pythonnet, loaded by pywebview on Windows

        form = window.native
        return int(form.Invoke(Func[Object](lambda: form.Handle.ToInt64()))) or None
    except Exception:  # noqa: BLE001 - not shown yet, already closed, or not Windows
        return None


def colour_caption(hwnd) -> bool:
    """Caption, caption text and border in the app's colours. False where Windows does not take them."""
    if not hwnd or sys.platform != "win32":
        return False
    try:
        import ctypes
        from ctypes import wintypes

        dwm = ctypes.windll.dwmapi.DwmSetWindowAttribute
        dwm.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]
        dwm.restype = ctypes.c_long
        done = True
        for attribute, colour in ((_DWMWA_CAPTION_COLOR, CAPTION_COLOR), (_DWMWA_TEXT_COLOR, CAPTION_TEXT),
                                  (_DWMWA_BORDER_COLOR, BORDER_COLOR)):
            value = wintypes.DWORD(colour)
            done = dwm(hwnd, attribute, ctypes.byref(value), ctypes.sizeof(value)) == 0 and done
        return done
    except Exception:  # noqa: BLE001
        return False


def to_front(window) -> bool:
    """Restore a minimized window and bring it to the front."""
    hwnd = hwnd_of(window)
    if not hwnd or sys.platform != "win32":
        return False
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        for fn in (user32.IsIconic, user32.SetForegroundWindow):
            fn.argtypes = [wintypes.HWND]
        user32.ShowWindowAsync.argtypes = [wintypes.HWND, ctypes.c_int]
        if user32.IsIconic(hwnd):
            user32.ShowWindowAsync(hwnd, _SW_RESTORE)
        return bool(user32.SetForegroundWindow(hwnd))
    except Exception:  # noqa: BLE001
        return False


def _set_window_app_id(hwnd, app_id: str, name: str, icon_path: str) -> bool:
    """The window's own System.AppUserModel.* values (its taskbar button), through its property store."""
    import ctypes
    from ctypes import wintypes

    class GUID(ctypes.Structure):
        _fields_ = [("a", wintypes.DWORD), ("b", wintypes.WORD), ("c", wintypes.WORD), ("d", ctypes.c_ubyte * 8)]

    class PROPERTYKEY(ctypes.Structure):
        _fields_ = [("fmtid", GUID), ("pid", wintypes.DWORD)]

    class PROPVARIANT(ctypes.Structure):
        _fields_ = [("vt", ctypes.c_ushort), ("r1", ctypes.c_ushort), ("r2", ctypes.c_ushort), ("r3", ctypes.c_ushort),
                    ("value", ctypes.c_void_p), ("more", ctypes.c_void_p)]

    def guid(text):
        out = GUID()
        ctypes.windll.ole32.CLSIDFromString(ctypes.c_wchar_p(text), ctypes.byref(out))
        return out

    def key(pid):
        return PROPERTYKEY(guid("{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}"), pid)

    shell32, ole32 = ctypes.windll.shell32, ctypes.windll.ole32
    shell32.SHGetPropertyStoreForWindow.argtypes = [wintypes.HWND, ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p)]
    shell32.SHGetPropertyStoreForWindow.restype = ctypes.c_long
    store = ctypes.c_void_p()
    iid = guid("{886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99}")   # IPropertyStore
    if shell32.SHGetPropertyStoreForWindow(hwnd, ctypes.byref(iid), ctypes.byref(store)) != 0 or not store:
        return False
    vtable = ctypes.cast(ctypes.cast(store, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))
    set_value = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.POINTER(PROPERTYKEY), ctypes.POINTER(PROPVARIANT))(vtable[6])
    commit = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p)(vtable[7])
    release = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vtable[2])
    try:
        done = True
        # The relaunch values first (Windows reads them when the ID is set); the ID last.
        # 2 RelaunchCommand, 4 RelaunchDisplayNameResource, 3 RelaunchIconResource, 5 ID.
        values = ((2, sys.executable), (4, name), (3, icon_path), (5, app_id))
        for pid, text in values:
            if not text:
                continue
            buffer = ctypes.create_unicode_buffer(text)
            variant = PROPVARIANT(vt=31, value=ctypes.cast(buffer, ctypes.c_void_p))   # VT_LPWSTR
            prop = key(pid)
            done = set_value(store, ctypes.byref(prop), ctypes.byref(variant)) == 0 and done
        commit(store)
        return done
    finally:
        release(store)
        del ole32


def dress(window, *, icon: str = "", app_id: str = "", name: str = "") -> dict:
    """Caption colour for every window; icon and taskbar identity for a tool window. What was done."""
    done = {"hwnd": False, "caption": False, "icon": False, "app_id": False}
    hwnd = hwnd_of(window)
    if not hwnd:
        return done
    done["hwnd"] = True
    done["caption"] = colour_caption(hwnd)
    if not icon:
        return done
    icon_path = ""
    try:
        from brity_bridge import app_icon, bundle_paths

        path = bundle_paths.bundle_root() / "assets" / icon
        if path.is_file():
            icon_path = str(path)
            done["icon"] = app_icon.apply_to_hwnd(hwnd, path=path)
    except Exception:  # noqa: BLE001
        pass
    if app_id and sys.platform == "win32":
        try:
            done["app_id"] = _set_window_app_id(hwnd, app_id, name, icon_path)
        except Exception:  # noqa: BLE001 - the window then shares Teacher Manager's taskbar button
            pass
    return done
