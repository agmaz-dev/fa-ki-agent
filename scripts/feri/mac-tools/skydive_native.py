"""Zero-dependency native macOS Skydive engine (pure ctypes).

Uses macOS system frameworks directly (ApplicationServices, CoreGraphics,
CoreFoundation, libobjc) so it works inside FA KI Agent's bundled Python 3.12
without pyautogui or pyobjc.
"""

from __future__ import annotations

import ctypes
import ctypes.util
import math
import re
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

ALLOWED_KEYS: Dict[str, int] = {
    "enter": 36,
    "return": 36,
    "tab": 48,
    "space": 49,
    "backspace": 51,
    "delete": 117,
    "escape": 53,
    "esc": 53,
    "left": 123,
    "right": 124,
    "down": 125,
    "up": 126,
}

# Letter / common keycodes on US/DE layout for allowed hotkeys
_CHAR_KEYCODES: Dict[str, int] = {
    "a": 0,
    "c": 8,
    "l": 37,
    "t": 17,
    "v": 9,
    "w": 13,
    "z": 6,
    "space": 49,
}

ALLOWED_HOTKEYS = {
    "cmd+l",
    "cmd+v",
    "cmd+c",
    "cmd+t",
    "cmd+w",
    "cmd+a",
    "cmd+z",
    "cmd+space",
}

INTERACTIVE_ROLES = {
    "AXButton",
    "AXTextField",
    "AXTextArea",
    "AXSearchField",
    "AXComboBox",
    "AXPopUpButton",
    "AXCheckBox",
    "AXRadioButton",
    "AXMenuItem",
    "AXMenuBarItem",
    "AXLink",
    "AXTab",
    "AXTabButton",
    "AXDisclosureTriangle",
    "AXSlider",
    "AXSegmentedControl",
    "AXStaticText",
}

CLICKABLE_PRIORITY_ROLES = {
    "AXButton",
    "AXTextField",
    "AXTextArea",
    "AXSearchField",
    "AXComboBox",
    "AXPopUpButton",
    "AXCheckBox",
    "AXRadioButton",
    "AXMenuItem",
    "AXLink",
    "AXTab",
    "AXTabButton",
}

# CoreGraphics constants
_kCGHIDEventTap = 0
_kCGEventMouseMoved = 5
_kCGEventLeftMouseDown = 1
_kCGEventLeftMouseUp = 2
_kCGEventRightMouseDown = 3
_kCGEventRightMouseUp = 4
_kCGMouseButtonLeft = 0
_kCGMouseButtonRight = 1
_kCGMouseEventClickState = 1
_kCGScrollEventUnitLine = 1
_kCGEventFlagMaskCommand = 1 << 20
_kCFStringEncodingUTF8 = 0x08000100
_kAXValueCGPointType = 1
_kAXValueCGSizeType = 2
_kCFBooleanTrue = None


class _CGPoint(ctypes.Structure):
    _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double)]


class _CGSize(ctypes.Structure):
    _fields_ = [("width", ctypes.c_double), ("height", ctypes.c_double)]


class _CGRect(ctypes.Structure):
    _fields_ = [("origin", _CGPoint), ("size", _CGSize)]


_FRAMEWORKS: Optional[Dict[str, Any]] = None


def _load_frameworks() -> Dict[str, Any]:
    global _FRAMEWORKS, _kCFBooleanTrue
    if _FRAMEWORKS is not None:
        return _FRAMEWORKS
    if sys.platform != "darwin":
        raise RuntimeError("Skydive ist nur unter macOS verfügbar.")

    cf = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    cg = ctypes.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    ax = ctypes.CDLL("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices")
    ctypes.CDLL("/System/Library/Frameworks/AppKit.framework/AppKit")
    objc = ctypes.CDLL("/usr/lib/libobjc.dylib")

    # CoreFoundation
    cf.CFStringCreateWithCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32]
    cf.CFStringCreateWithCString.restype = ctypes.c_void_p
    cf.CFStringGetCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_long, ctypes.c_uint32]
    cf.CFStringGetCString.restype = ctypes.c_bool
    cf.CFStringGetLength.argtypes = [ctypes.c_void_p]
    cf.CFStringGetLength.restype = ctypes.c_long
    cf.CFGetTypeID.argtypes = [ctypes.c_void_p]
    cf.CFGetTypeID.restype = ctypes.c_ulong
    cf.CFStringGetTypeID.argtypes = []
    cf.CFStringGetTypeID.restype = ctypes.c_ulong
    cf.CFBooleanGetTypeID.argtypes = []
    cf.CFBooleanGetTypeID.restype = ctypes.c_ulong
    cf.CFBooleanGetValue.argtypes = [ctypes.c_void_p]
    cf.CFBooleanGetValue.restype = ctypes.c_bool
    cf.CFNumberGetTypeID.argtypes = []
    cf.CFNumberGetTypeID.restype = ctypes.c_ulong
    cf.CFNumberGetValue.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]
    cf.CFNumberGetValue.restype = ctypes.c_bool
    cf.CFArrayGetTypeID.argtypes = []
    cf.CFArrayGetTypeID.restype = ctypes.c_ulong
    cf.CFArrayGetCount.argtypes = [ctypes.c_void_p]
    cf.CFArrayGetCount.restype = ctypes.c_long
    cf.CFArrayGetValueAtIndex.argtypes = [ctypes.c_void_p, ctypes.c_long]
    cf.CFArrayGetValueAtIndex.restype = ctypes.c_void_p
    cf.CFRelease.argtypes = [ctypes.c_void_p]
    cf.CFRelease.restype = None
    cf.CFRetain.argtypes = [ctypes.c_void_p]
    cf.CFRetain.restype = ctypes.c_void_p
    _kCFBooleanTrue = ctypes.c_void_p.in_dll(cf, "kCFBooleanTrue")

    # CoreGraphics
    cg.CGMainDisplayID.argtypes = []
    cg.CGMainDisplayID.restype = ctypes.c_uint32
    cg.CGDisplayBounds.argtypes = [ctypes.c_uint32]
    cg.CGDisplayBounds.restype = _CGRect
    cg.CGPreflightScreenCaptureAccess.argtypes = []
    cg.CGPreflightScreenCaptureAccess.restype = ctypes.c_bool
    cg.CGEventCreate.argtypes = [ctypes.c_void_p]
    cg.CGEventCreate.restype = ctypes.c_void_p
    cg.CGEventGetLocation.argtypes = [ctypes.c_void_p]
    cg.CGEventGetLocation.restype = _CGPoint
    cg.CGEventCreateMouseEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint32, _CGPoint, ctypes.c_uint32]
    cg.CGEventCreateMouseEvent.restype = ctypes.c_void_p
    cg.CGEventSetIntegerValueField.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int64]
    cg.CGEventSetIntegerValueField.restype = None
    cg.CGEventCreateKeyboardEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint16, ctypes.c_bool]
    cg.CGEventCreateKeyboardEvent.restype = ctypes.c_void_p
    cg.CGEventKeyboardSetUnicodeString.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_void_p]
    cg.CGEventKeyboardSetUnicodeString.restype = None
    cg.CGEventSetFlags.argtypes = [ctypes.c_void_p, ctypes.c_uint64]
    cg.CGEventSetFlags.restype = None
    cg.CGEventCreateScrollWheelEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_int32]
    cg.CGEventCreateScrollWheelEvent.restype = ctypes.c_void_p
    cg.CGEventPost.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
    cg.CGEventPost.restype = None
    cg.CGWarpMouseCursorPosition.argtypes = [_CGPoint]
    cg.CGWarpMouseCursorPosition.restype = ctypes.c_int32
    cg.CGAssociateMouseAndMouseCursorPosition.argtypes = [ctypes.c_bool]
    cg.CGAssociateMouseAndMouseCursorPosition.restype = ctypes.c_int32

    # ApplicationServices (Accessibility)
    ax.AXIsProcessTrusted.argtypes = []
    ax.AXIsProcessTrusted.restype = ctypes.c_bool
    ax.AXUIElementCreateApplication.argtypes = [ctypes.c_int]
    ax.AXUIElementCreateApplication.restype = ctypes.c_void_p
    ax.AXUIElementCopyAttributeValue.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
    ax.AXUIElementCopyAttributeValue.restype = ctypes.c_int32
    ax.AXUIElementSetAttributeValue.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
    ax.AXUIElementSetAttributeValue.restype = ctypes.c_int32
    ax.AXValueGetValue.argtypes = [ctypes.c_void_p, ctypes.c_int32, ctypes.c_void_p]
    ax.AXValueGetValue.restype = ctypes.c_bool

    # Objective-C runtime for fast frontmostApplication lookup
    objc.objc_getClass.argtypes = [ctypes.c_char_p]
    objc.objc_getClass.restype = ctypes.c_void_p
    objc.sel_registerName.argtypes = [ctypes.c_char_p]
    objc.sel_registerName.restype = ctypes.c_void_p
    objc.objc_msgSend.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    objc.objc_msgSend.restype = ctypes.c_void_p

    _FRAMEWORKS = {"cf": cf, "cg": cg, "ax": ax, "objc": objc}
    return _FRAMEWORKS


def _cf_str(cf: Any, text: str) -> ctypes.c_void_p:
    return cf.CFStringCreateWithCString(None, text.encode("utf-8"), _kCFStringEncodingUTF8)


def _cf_to_str(cf: Any, ref: Any, limit: int = 100) -> str:
    if not ref:
        return ""
    tid = cf.CFGetTypeID(ref)
    if tid == cf.CFStringGetTypeID():
        buf_size = max(256, cf.CFStringGetLength(ref) * 4 + 8)
        buf = ctypes.create_string_buffer(buf_size)
        if cf.CFStringGetCString(ref, buf, buf_size, _kCFStringEncodingUTF8):
            text = " ".join(buf.value.decode("utf-8", errors="ignore").split()).strip()
            return text[: limit - 1] + "…" if len(text) > limit else text
    elif tid == cf.CFBooleanGetTypeID():
        return "1" if cf.CFBooleanGetValue(ref) else "0"
    elif tid == cf.CFNumberGetTypeID():
        val = ctypes.c_double()
        if cf.CFNumberGetValue(ref, 6, ctypes.byref(val)):  # kCFNumberDoubleType
            s = str(int(val.value)) if val.value.is_integer() else f"{val.value:.4g}"
            return s[:limit]
    return ""


def _ax_copy(fw: Dict[str, Any], element: Any, attr: str) -> Any:
    cf, ax = fw["cf"], fw["ax"]
    key = _cf_str(cf, attr)
    out = ctypes.c_void_p()
    try:
        err = ax.AXUIElementCopyAttributeValue(element, key, ctypes.byref(out))
        if err == 0 and out.value:
            return out.value
        return None
    finally:
        cf.CFRelease(key)


def _ax_point(fw: Dict[str, Any], ref: Any) -> Optional[Tuple[float, float]]:
    if not ref:
        return None
    pt = _CGPoint()
    if fw["ax"].AXValueGetValue(ref, _kAXValueCGPointType, ctypes.byref(pt)):
        return float(pt.x), float(pt.y)
    return None


def _ax_size(fw: Dict[str, Any], ref: Any) -> Optional[Tuple[float, float]]:
    if not ref:
        return None
    sz = _CGSize()
    if fw["ax"].AXValueGetValue(ref, _kAXValueCGSizeType, ctypes.byref(sz)):
        return float(sz.width), float(sz.height)
    return None


def is_accessibility_trusted() -> bool:
    try:
        return bool(_load_frameworks()["ax"].AXIsProcessTrusted())
    except Exception:
        return False


def is_screen_capture_trusted() -> bool:
    try:
        return bool(_load_frameworks()["cg"].CGPreflightScreenCaptureAccess())
    except Exception:
        return False


def screen_size() -> Tuple[int, int]:
    fw = _load_frameworks()
    rect = fw["cg"].CGDisplayBounds(fw["cg"].CGMainDisplayID())
    return max(1, int(rect.size.width)), max(1, int(rect.size.height))


def cursor_position() -> Tuple[float, float]:
    fw = _load_frameworks()
    ev = fw["cg"].CGEventCreate(None)
    if not ev:
        return 0.0, 0.0
    try:
        pt = fw["cg"].CGEventGetLocation(ev)
        return float(pt.x), float(pt.y)
    finally:
        fw["cf"].CFRelease(ev)


_APP_ALIASES: Tuple[Tuple[str, ...], ...] = (
    ("rechner", "calculator"),
    ("systemeinstellungen", "system settings", "systempreferences"),
    ("notizen", "notes"),
    ("nachrichten", "messages"),
)


def _parse_lsappinfo_output(output: str) -> Tuple[str, str, int]:
    name_m = re.search(r'^"([^"]+)"', output, re.M)
    bid_m = re.search(r'bundleID="([^"]+)"', output)
    pid_m = re.search(r"\bpid\s*=\s*(\d+)", output)
    return (
        name_m.group(1).strip() if name_m else "Unbekannt",
        bid_m.group(1).strip() if bid_m else "",
        int(pid_m.group(1)) if pid_m else 0,
    )


def _frontmost_app_lsappinfo() -> Optional[Tuple[str, str, int]]:
    try:
        front = subprocess.run(
            ["/usr/bin/lsappinfo", "front"],
            capture_output=True,
            text=True,
            timeout=2,
        )
        asn = front.stdout.strip()
        if front.returncode != 0 or not asn:
            return None
        info = subprocess.run(
            ["/usr/bin/lsappinfo", "info", "-only", "name,bundleid,pid", asn],
            capture_output=True,
            text=True,
            timeout=2,
        )
        if info.returncode != 0 or not info.stdout.strip():
            return None
        name, bundle_id, pid = _parse_lsappinfo_output(info.stdout)
        if pid > 0:
            return name, bundle_id, pid
    except Exception:
        return None
    return None


def _app_matches(target: str, app_name: str, bundle_id: str) -> bool:
    want = target.strip().lower()
    if not want:
        return False
    haystack = f"{app_name} {bundle_id}".lower().replace("\xad", "")
    if want in haystack:
        return True
    for group in _APP_ALIASES:
        if any(alias in want for alias in group) and any(alias in haystack for alias in group):
            return True
    return False


def frontmost_app() -> Tuple[str, str, int]:
    live = _frontmost_app_lsappinfo()
    if live is not None:
        return live
    fw = _load_frameworks()
    cf, objc = fw["cf"], fw["objc"]
    msg = objc.objc_msgSend
    try:
        # Fallback when lsappinfo is unavailable (note: NSWorkspace can cache without an NSRunLoop).
        cls = objc.objc_getClass(b"NSWorkspace")
        shared = msg(cls, objc.sel_registerName(b"sharedWorkspace"))
        app = msg(shared, objc.sel_registerName(b"frontmostApplication"))
        if not app:
            return "Unbekannt", "", 0
        name_ref = msg(app, objc.sel_registerName(b"localizedName"))
        bid_ref = msg(app, objc.sel_registerName(b"bundleIdentifier"))
        pid_fn = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)(
            ctypes.cast(objc.objc_msgSend, ctypes.c_void_p).value
        )
        pid = int(pid_fn(app, objc.sel_registerName(b"processIdentifier")))
        return _cf_to_str(cf, name_ref, 80) or "Unbekannt", _cf_to_str(cf, bid_ref, 120), pid
    except Exception:
        return "Unbekannt", "", 0


def status() -> Dict[str, Any]:
    app_name, bundle_id, pid = frontmost_app()
    sw, sh = screen_size()
    return {
        "accessibility_granted": is_accessibility_trusted(),
        "screen_capture_granted": is_screen_capture_trusted(),
        "screen_width": sw,
        "screen_height": sh,
        "active_app": app_name,
        "bundle_id": bundle_id,
        "pid": pid,
    }


def scan_active_window(
    *,
    max_depth: int = 24,
    max_elements: int = 120,
    max_nodes_visited: int = 3000,
) -> Dict[str, Any]:
    fw = _load_frameworks()
    cf, ax = fw["cf"], fw["ax"]
    sw, sh = screen_size()
    trusted = is_accessibility_trusted()
    app_name, bundle_id, pid = frontmost_app()

    if not trusted or pid <= 0:
        return {
            "app_name": app_name,
            "bundle_id": bundle_id,
            "pid": pid,
            "window_title": "",
            "screen_width": sw,
            "screen_height": sh,
            "accessibility_granted": trusted,
            "elements": [],
            "error": None if trusted else "macOS-Freigabe 'Gerätesteuerung und Datenzugriff' fehlt.",
        }

    app_el = ax.AXUIElementCreateApplication(pid)
    if not app_el:
        return {
            "app_name": app_name,
            "bundle_id": bundle_id,
            "pid": pid,
            "window_title": "",
            "screen_width": sw,
            "screen_height": sh,
            "accessibility_granted": trusted,
            "elements": [],
            "error": "AXUIElementCreateApplication fehlgeschlagen.",
        }

    to_release: List[Any] = [app_el]
    try:
        for flag in ("AXManualAccessibility", "AXEnhancedUserInterface"):
            k = _cf_str(cf, flag)
            try:
                ax.AXUIElementSetAttributeValue(app_el, k, _kCFBooleanTrue)
            finally:
                cf.CFRelease(k)

        focused_win = _ax_copy(fw, app_el, "AXFocusedWindow")
        if focused_win:
            to_release.append(focused_win)
        else:
            wins = _ax_copy(fw, app_el, "AXWindows")
            if wins:
                to_release.append(wins)
                if cf.CFGetTypeID(wins) == cf.CFArrayGetTypeID() and cf.CFArrayGetCount(wins) > 0:
                    w0 = cf.CFArrayGetValueAtIndex(wins, 0)
                    if w0:
                        cf.CFRetain(w0)
                        to_release.append(w0)
                        focused_win = w0

        window_title = ""
        if focused_win:
            tref = _ax_copy(fw, focused_win, "AXTitle")
            if tref:
                window_title = _cf_to_str(cf, tref, 100)
                cf.CFRelease(tref)

        root = focused_win or app_el
        clickable: List[Dict[str, Any]] = []
        statics: List[Dict[str, Any]] = []
        seen: set[Tuple[str, str, int, int]] = set()
        nodes = 0
        stack: List[Tuple[Any, int]] = [(root, 0)]
        array_tid = cf.CFArrayGetTypeID()

        while stack and len(clickable) < max_elements and nodes < max_nodes_visited:
            node, depth = stack.pop()
            nodes += 1
            if not node or depth > max_depth:
                continue

            role_ref = _ax_copy(fw, node, "AXRole")
            role = _cf_to_str(cf, role_ref, 40) if role_ref else ""
            if role_ref:
                cf.CFRelease(role_ref)

            if role in INTERACTIVE_ROLES:
                pos_ref = _ax_copy(fw, node, "AXPosition")
                sz_ref = _ax_copy(fw, node, "AXSize")
                pos = _ax_point(fw, pos_ref) if pos_ref else None
                sz = _ax_size(fw, sz_ref) if sz_ref else None
                if pos_ref:
                    cf.CFRelease(pos_ref)
                if sz_ref:
                    cf.CFRelease(sz_ref)
                if pos and sz and sz[0] >= 6 and sz[1] >= 6:
                    cx = pos[0] + sz[0] / 2.0
                    cy = pos[1] + sz[1] / 2.0
                    if 0 <= cx < sw and 0 <= cy < sh:
                        def _attr_str(name: str) -> str:
                            r = _ax_copy(fw, node, name)
                            if not r:
                                return ""
                            try:
                                return _cf_to_str(cf, r, 80)
                            finally:
                                cf.CFRelease(r)

                        val = _attr_str("AXValue")
                        if role == "AXStaticText":
                            label = val or _attr_str("AXTitle") or _attr_str("AXDescription")
                        else:
                            label = (
                                _attr_str("AXTitle")
                                or _attr_str("AXDescription")
                                or _attr_str("AXPlaceholderValue")
                                or _attr_str("AXHelp")
                            )
                        if label or role in CLICKABLE_PRIORITY_ROLES:
                            sig = (role, label, int(cx // 8), int(cy // 8))
                            if sig not in seen:
                                seen.add(sig)
                                entry = {
                                    "id": 0,
                                    "role": role,
                                    "label": label,
                                    "value": val if role in {"AXTextField", "AXTextArea", "AXSearchField", "AXComboBox", "AXCheckBox"} else "",
                                    "x": round(max(0.0, min(0.999, cx / sw)), 4),
                                    "y": round(max(0.0, min(0.999, cy / sh)), 4),
                                }
                                if role in CLICKABLE_PRIORITY_ROLES:
                                    clickable.append(entry)
                                elif len(statics) < 25:
                                    statics.append(entry)

            children_ref = _ax_copy(fw, node, "AXChildren")
            if children_ref:
                if cf.CFGetTypeID(children_ref) == array_tid:
                    count = min(120, int(cf.CFArrayGetCount(children_ref)))
                    for i in range(count - 1, -1, -1):
                        ch = cf.CFArrayGetValueAtIndex(children_ref, i)
                        if ch:
                            cf.CFRetain(ch)
                            to_release.append(ch)
                            stack.append((ch, depth + 1))
                cf.CFRelease(children_ref)

        elements = (clickable + statics[:25])[:max_elements]
        for idx, el in enumerate(elements, start=1):
            el["id"] = idx

        return {
            "app_name": app_name,
            "bundle_id": bundle_id,
            "pid": pid,
            "window_title": window_title,
            "screen_width": sw,
            "screen_height": sh,
            "accessibility_granted": True,
            "elements": elements,
            "error": None,
        }
    finally:
        for obj in to_release:
            try:
                cf.CFRelease(obj)
            except Exception:
                pass


def format_window_scan(snap: Dict[str, Any]) -> str:
    lines = [
        f"Aktive App: {snap.get('app_name', 'Unbekannt')} (Fenster: {snap.get('window_title') or 'Unbenannt'})",
        f"Bildschirm: {snap.get('screen_width')}x{snap.get('screen_height')}",
    ]
    if snap.get("error"):
        lines.append(f"Hinweis: {snap['error']}")
    els = snap.get("elements") or []
    if not els:
        lines.append("Keine UI-Elemente erkannt.")
        return "\n".join(lines)
    lines.append("Erkannte UI-Elemente (normalisierte Koordinaten 0.00–1.00):")
    for el in els:
        short = str(el["role"]).removeprefix("AX")
        label = el.get("label") or "(ohne Titel)"
        val = f" = {el['value']!r}" if el.get("value") and el.get("value") != el.get("label") else ""
        lines.append(f"  [{el['id']}] {short} \"{label}\"{val} @ ({el['x']:.3f}, {el['y']:.3f})")
    return "\n".join(lines)


def _check_norm(value: float, name: str) -> float:
    v = float(value)
    if not 0.0 <= v < 1.0:
        raise ValueError(f"{name} muss zwischen 0.0 und 0.999 liegen.")
    return v


def _post_mouse(fw: Dict[str, Any], event_type: int, x: float, y: float, button: int = _kCGMouseButtonLeft, click_state: int = 0) -> None:
    cg, cf = fw["cg"], fw["cf"]
    ev = cg.CGEventCreateMouseEvent(None, event_type, _CGPoint(x, y), button)
    if not ev:
        return
    try:
        if click_state > 0:
            cg.CGEventSetIntegerValueField(ev, _kCGMouseEventClickState, click_state)
        cg.CGEventPost(_kCGHIDEventTap, ev)
    finally:
        cf.CFRelease(ev)


def _require_accessibility() -> None:
    if not is_accessibility_trusted():
        raise RuntimeError(
            "macOS-Freigabe 'Gerätesteuerung und Datenzugriff' fehlt für FA KI Agent. "
            "Bitte unter Systemeinstellungen → Datenschutz & Sicherheit → Gerätesteuerung und Datenzugriff aktivieren."
        )


def _ease_in_out(t: float) -> float:
    """Smootherstep: sanftes Beschleunigen und Abbremsen (keine Rucke am Start/Ziel)."""
    t = 0.0 if t < 0.0 else (1.0 if t > 1.0 else t)
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def _warp_cursor(fw: Dict[str, Any], x: float, y: float) -> None:
    """Setzt den Zeiger direkt (funktioniert auch ohne Bedienungshilfen-Freigabe)."""
    fw["cg"].CGWarpMouseCursorPosition(_CGPoint(x, y))


def _associate_cursor(fw: Dict[str, Any]) -> None:
    """Bindet den Zeiger wieder an die physische Maus (nach Warp)."""
    try:
        fw["cg"].CGAssociateMouseAndMouseCursorPosition(True)
    except Exception:
        pass


def smooth_move_norm(nx: float, ny: float, duration: Optional[float] = None) -> Tuple[int, int]:
    nx = _check_norm(nx, "x")
    ny = _check_norm(ny, "y")
    fw = _load_frameworks()
    sw, sh = screen_size()
    tx, ty = nx * sw, ny * sh
    sx, sy = cursor_position()
    dist = math.hypot(tx - sx, ty - sy)
    trusted = is_accessibility_trusted()
    if dist < 0.5:
        if trusted:
            _post_mouse(fw, _kCGEventMouseMoved, tx, ty)
        else:
            _warp_cursor(fw, tx, ty)
            _associate_cursor(fw)
        return int(round(tx)), int(round(ty))
    if duration is None:
        # Kurze Strecken zügig, weite Strecken ruhiger – immer eine weiche Gleitbewegung.
        duration = max(0.18, min(0.90, 0.16 + dist / 1400.0))
    duration = max(0.05, min(1.5, float(duration)))
    frame = 1.0 / 120.0  # 120 Hz: passt zum Display des MacBook
    steps = max(2, int(round(duration / frame)))
    start = time.perf_counter()
    for i in range(1, steps + 1):
        t = i / float(steps)
        eased = _ease_in_out(t)
        px, py = sx + (tx - sx) * eased, sy + (ty - sy) * eased
        if trusted:
            _post_mouse(fw, _kCGEventMouseMoved, px, py)
        else:
            # Cursor-Bewegung braucht keine Bedienungshilfen-Freigabe.
            _warp_cursor(fw, px, py)
        delay = start + duration * t - time.perf_counter()
        if delay > 0.0004:
            time.sleep(delay)
    # Zielpunkt exakt setzen (kein Rundungsrest) und finales Bewegungsereignis senden.
    if trusted:
        _post_mouse(fw, _kCGEventMouseMoved, tx, ty)
    else:
        _warp_cursor(fw, tx, ty)
        _associate_cursor(fw)
    ax, ay = cursor_position()
    if abs(ax - tx) > 1.5 or abs(ay - ty) > 1.5:
        _warp_cursor(fw, tx, ty)
        _associate_cursor(fw)
        if trusted:
            _post_mouse(fw, _kCGEventMouseMoved, tx, ty)
    return int(round(tx)), int(round(ty))


def click_norm(nx: float, ny: float, *, double_click: bool = False, right_click: bool = False, duration: Optional[float] = None) -> Tuple[int, int]:
    _require_accessibility()
    tx, ty = smooth_move_norm(nx, ny, duration=duration)
    fw = _load_frameworks()
    time.sleep(0.05)  # kurz warten, damit Hover/Buttons am Ziel reagieren
    if right_click:
        _post_mouse(fw, _kCGEventRightMouseDown, tx, ty, _kCGMouseButtonRight, 1)
        time.sleep(0.02)
        _post_mouse(fw, _kCGEventRightMouseUp, tx, ty, _kCGMouseButtonRight, 1)
    else:
        clicks = 2 if double_click else 1
        for c in range(1, clicks + 1):
            _post_mouse(fw, _kCGEventLeftMouseDown, tx, ty, _kCGMouseButtonLeft, c)
            time.sleep(0.02)
            _post_mouse(fw, _kCGEventLeftMouseUp, tx, ty, _kCGMouseButtonLeft, c)
            if c < clicks:
                time.sleep(0.05)
    return tx, ty


def type_text(text: str) -> None:
    if not text:
        raise ValueError("Text darf nicht leer sein.")
    _require_accessibility()
    fw = _load_frameworks()
    cg, cf = fw["cg"], fw["cf"]
    utf16 = text.encode("utf-16-le")
    units = len(utf16) // 2
    buf = (ctypes.c_uint16 * units).from_buffer_copy(utf16)
    for down in (True, False):
        ev = cg.CGEventCreateKeyboardEvent(None, 0, down)
        if not ev:
            continue
        try:
            cg.CGEventKeyboardSetUnicodeString(ev, units, buf)
            cg.CGEventPost(_kCGHIDEventTap, ev)
        finally:
            cf.CFRelease(ev)
        time.sleep(0.015)


def press_key(key: str) -> None:
    k = key.strip().lower()
    if k not in ALLOWED_KEYS:
        raise ValueError(f"Taste nicht erlaubt: {key!r}. Erlaubt: {', '.join(sorted(ALLOWED_KEYS))}")
    _require_accessibility()
    fw = _load_frameworks()
    cg, cf = fw["cg"], fw["cf"]
    code = ALLOWED_KEYS[k]
    for down in (True, False):
        ev = cg.CGEventCreateKeyboardEvent(None, code, down)
        if not ev:
            continue
        try:
            cg.CGEventPost(_kCGHIDEventTap, ev)
        finally:
            cf.CFRelease(ev)
        time.sleep(0.02)


def press_hotkey(combo: str) -> None:
    c = combo.strip().lower()
    if c not in ALLOWED_HOTKEYS:
        raise ValueError(f"Tastenkombination nicht erlaubt: {combo!r}. Erlaubt: {', '.join(sorted(ALLOWED_HOTKEYS))}")
    _require_accessibility()
    fw = _load_frameworks()
    cg, cf = fw["cg"], fw["cf"]
    _, key_name = c.split("+", 1)
    code = _CHAR_KEYCODES[key_name]
    for down in (True, False):
        ev = cg.CGEventCreateKeyboardEvent(None, code, down)
        if not ev:
            continue
        try:
            cg.CGEventSetFlags(ev, _kCGEventFlagMaskCommand)
            cg.CGEventPost(_kCGHIDEventTap, ev)
        finally:
            cf.CFRelease(ev)
        time.sleep(0.02)


def scroll(direction: str = "down", clicks: int = 3) -> None:
    d = direction.strip().lower()
    if d not in {"up", "down"}:
        raise ValueError("richtung muss 'up' oder 'down' sein.")
    _require_accessibility()
    n = max(1, min(10, int(clicks)))
    step = -1 if d == "down" else 1
    fw = _load_frameworks()
    cg, cf = fw["cg"], fw["cf"]
    for _ in range(n):
        ev = cg.CGEventCreateScrollWheelEvent(None, _kCGScrollEventUnitLine, 1, step)
        if not ev:
            return
        try:
            cg.CGEventPost(_kCGHIDEventTap, ev)
        finally:
            cf.CFRelease(ev)
        time.sleep(0.025)


def open_app(name: str) -> Tuple[str, str, int]:
    cleaned = name.strip()
    if not cleaned or len(cleaned) > 80 or any(ch in cleaned for ch in (";", "&", "|", "`", "$", "/", "\\", "\n", "\r")):
        raise ValueError(f"Ungültiger Programmname: {name!r}")
    subprocess.run(["/usr/bin/open", "-a", cleaned], check=True, timeout=10)
    deadline = time.monotonic() + 2.0
    last = frontmost_app()
    while time.monotonic() < deadline:
        if _app_matches(cleaned, last[0], last[1]):
            return last
        time.sleep(0.12)
        last = frontmost_app()
    return last
