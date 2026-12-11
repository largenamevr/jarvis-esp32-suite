#!/usr/bin/env python3
"""
Zero-dependency X11/XTest input controller for Jarvis Virtual Desktop (:99).
Uses libX11.so.6 and libXtst.so.6 via ctypes — never touches the host's real mouse/keyboard.
Reads newline-delimited JSON commands on stdin, writes JSON responses on stdout.
"""
import ctypes
import json
import os
import sys
import time

DISPLAY_NAME = os.environ.get("VDESKTOP_DISPLAY", ":99").encode("utf-8")

x11 = ctypes.CDLL("libX11.so.6")
xtst = ctypes.CDLL("libXtst.so.6")

x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
x11.XFlush.argtypes = [ctypes.c_void_p]
x11.XStringToKeysym.argtypes = [ctypes.c_char_p]
x11.XStringToKeysym.restype = ctypes.c_ulong
x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
x11.XKeysymToKeycode.restype = ctypes.c_uint

xtst.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]
xtst.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
xtst.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]

dpy = None
for _ in range(25):
    dpy = x11.XOpenDisplay(DISPLAY_NAME)
    if dpy:
        break
    time.sleep(0.15)

if not dpy:
    print(json.dumps({"ready": False, "error": f"Cannot open X11 display {DISPLAY_NAME.decode()}"}), flush=True)
    sys.exit(1)

SHIFT_KC = x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(b"Shift_L"))

CHAR_KEYSYMS = {
    " ": ("space", False), "\n": ("Return", False), "\t": ("Tab", False),
    "-": ("minus", False), "_": ("underscore", True), "=": ("equal", False), "+": ("plus", True),
    "[": ("bracketleft", False), "{": ("braceleft", True), "]": ("bracketright", False), "}": ("braceright", True),
    "\\": ("backslash", False), "|": ("bar", True), ";": ("semicolon", False), ":": ("colon", True),
    "'": ("apostrophe", False), '"': ("quotedbl", True), ",": ("comma", False), "<": ("less", True),
    ".": ("period", False), ">": ("greater", True), "/": ("slash", False), "?": ("question", True),
    "`": ("grave", False), "~": ("asciitilde", True),
    "!": ("exclam", True), "@": ("at", True), "#": ("numbersign", True), "$": ("dollar", True),
    "%": ("percent", True), "^": ("asciicircum", True), "&": ("ampersand", True), "*": ("asterisk", True),
    "(": ("parenleft", True), ")": ("parenright", True),
}

KEY_ALIASES = {
    "enter": "Return", "return": "Return", "esc": "Escape", "escape": "Escape",
    "tab": "Tab", "space": "space", "backspace": "BackSpace", "bs": "BackSpace",
    "del": "Delete", "delete": "Delete", "up": "Up", "down": "Down", "left": "Left", "right": "Right",
    "home": "Home", "end": "End", "pageup": "Prior", "pagedown": "Next",
    "ctrl": "Control_L", "control": "Control_L", "alt": "Alt_L", "shift": "Shift_L", "super": "Super_L", "meta": "Super_L",
}

def press_kc(kc, down):
    if kc:
        xtst.XTestFakeKeyEvent(dpy, kc, 1 if down else 0, 0)

def type_char(ch):
    shift = False
    if ch in CHAR_KEYSYMS:
        sym_name, shift = CHAR_KEYSYMS[ch]
        ks = x11.XStringToKeysym(sym_name.encode())
    elif "A" <= ch <= "Z":
        shift = True
        ks = x11.XStringToKeysym(ch.lower().encode())
    else:
        ks = x11.XStringToKeysym(ch.encode())
    kc = x11.XKeysymToKeycode(dpy, ks)
    if not kc:
        return
    if shift and SHIFT_KC:
        press_kc(SHIFT_KC, True)
    press_kc(kc, True)
    press_kc(kc, False)
    if shift and SHIFT_KC:
        press_kc(SHIFT_KC, False)

def send_combo(combo):
    parts = [p.strip() for p in str(combo).split("+") if p.strip()]
    kcs = []
    for p in parts:
        sym_name = KEY_ALIASES.get(p.lower(), p)
        ks = x11.XStringToKeysym(sym_name.encode())
        if not ks and len(sym_name) == 1:
            ks = x11.XStringToKeysym(sym_name.lower().encode())
        kc = x11.XKeysymToKeycode(dpy, ks)
        if kc:
            kcs.append(kc)
    for kc in kcs:
        press_kc(kc, True)
    for kc in reversed(kcs):
        press_kc(kc, False)

print(json.dumps({"ready": True, "display": DISPLAY_NAME.decode()}), flush=True)

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    req_id = None
    try:
        cmd = json.loads(line)
        req_id = cmd.get("id")
        op = cmd.get("op")
        if op == "move":
            x, y = int(cmd.get("x", 0)), int(cmd.get("y", 0))
            xtst.XTestFakeMotionEvent(dpy, -1, x, y, 0)
            x11.XFlush(dpy)
            out = {"id": req_id, "ok": True, "msg": f"Moved to ({x},{y})"}
        elif op == "click":
            x, y = int(cmd.get("x", 0)), int(cmd.get("y", 0))
            btn_map = {"left": 1, "middle": 2, "right": 3}
            btn = btn_map.get(str(cmd.get("button", "left")).lower(), 1)
            xtst.XTestFakeMotionEvent(dpy, -1, x, y, 0)
            clicks = 2 if cmd.get("double") else 1
            for _ in range(clicks):
                xtst.XTestFakeButtonEvent(dpy, btn, 1, 0)
                xtst.XTestFakeButtonEvent(dpy, btn, 0, 0)
            x11.XFlush(dpy)
            out = {"id": req_id, "ok": True, "msg": f"Clicked ({x},{y})"}
        elif op == "scroll":
            amt = int(cmd.get("amount", 0))
            btn = 4 if amt > 0 else 5
            for _ in range(min(15, abs(amt))):
                xtst.XTestFakeButtonEvent(dpy, btn, 1, 0)
                xtst.XTestFakeButtonEvent(dpy, btn, 0, 0)
            x11.XFlush(dpy)
            out = {"id": req_id, "ok": True, "msg": f"Scrolled {amt}"}
        elif op == "type":
            text = str(cmd.get("text", ""))
            for ch in text:
                type_char(ch)
            if cmd.get("enter"):
                send_combo("Return")
            x11.XFlush(dpy)
            out = {"id": req_id, "ok": True, "msg": f"Typed {len(text)} chars"}
        elif op == "key":
            combo = str(cmd.get("combo", ""))
            send_combo(combo)
            x11.XFlush(dpy)
            out = {"id": req_id, "ok": True, "msg": f"Pressed {combo}"}
        else:
            out = {"id": req_id, "ok": False, "error": f"Unknown op: {op}"}
        print(json.dumps(out), flush=True)
    except Exception as e:
        print(json.dumps({"id": req_id, "ok": False, "error": str(e)}), flush=True)
