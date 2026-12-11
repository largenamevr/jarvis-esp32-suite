#!/usr/bin/env python3
"""Universal zero-dependency virtual keyboard & mouse bridge (Linux /dev/uinput, Windows SendInput, macOS CoreGraphics/osascript)."""
import ctypes
import json
import os
import platform
import subprocess
import sys
import time

SYSTEM = platform.system()

# ---------- Linux (/dev/uinput) ----------
if SYSTEM == 'Linux':
    import fcntl
    import struct

    EV_SYN, EV_KEY, EV_REL, SYN_REPORT = 0x00, 0x01, 0x02, 0x00
    REL_X, REL_Y, REL_WHEEL = 0x00, 0x01, 0x08
    BTN_LEFT, BTN_RIGHT, BTN_MIDDLE = 0x110, 0x111, 0x112
    UI_SET_EVBIT, UI_SET_KEYBIT, UI_SET_RELBIT = 0x40045564, 0x40045565, 0x40045566
    UI_DEV_CREATE, UI_DEV_DESTROY, BUS_USB = 0x5501, 0x5502, 0x03

    LINUX_KEY = {
        'esc': 1, 'escape': 1,
        '1': 2, '2': 3, '3': 4, '4': 5, '5': 6, '6': 7, '7': 8, '8': 9, '9': 10, '0': 11,
        '-': 12, '=': 13, 'backspace': 14, 'tab': 15,
        'q': 16, 'w': 17, 'e': 18, 'r': 19, 't': 20, 'y': 21, 'u': 22, 'i': 23, 'o': 24, 'p': 25,
        '[': 26, ']': 27, 'enter': 28, 'return': 28, 'ctrl': 29, 'control': 29,
        'a': 30, 's': 31, 'd': 32, 'f': 33, 'g': 34, 'h': 35, 'j': 36, 'k': 37, 'l': 38,
        ';': 39, "'": 40, '`': 41, 'shift': 42, '\\': 43,
        'z': 44, 'x': 45, 'c': 46, 'v': 47, 'b': 48, 'n': 49, 'm': 50,
        ',': 51, '.': 52, '/': 53, 'alt': 56, 'space': 57, 'capslock': 58,
        'f1': 59, 'f2': 60, 'f3': 61, 'f4': 62, 'f5': 63, 'f6': 64,
        'f7': 65, 'f8': 66, 'f9': 67, 'f10': 68, 'f11': 87, 'f12': 88,
        'home': 102, 'up': 103, 'pageup': 104, 'left': 105, 'right': 106,
        'end': 107, 'down': 108, 'pagedown': 109, 'insert': 110, 'delete': 111, 'del': 111,
        'super': 125, 'meta': 125, 'win': 125, 'cmd': 125,
    }
    SHIFT_MAP = {
        '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
        '_': '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '~': '`',
        '<': ',', '>': '.', '?': '/',
    }

    class LinuxUInputHID:
        def __init__(self):
            self.fd = os.open('/dev/uinput', os.O_WRONLY | os.O_NONBLOCK)
            fcntl.ioctl(self.fd, UI_SET_EVBIT, EV_KEY)
            fcntl.ioctl(self.fd, UI_SET_EVBIT, EV_REL)
            for r in (REL_X, REL_Y, REL_WHEEL):
                fcntl.ioctl(self.fd, UI_SET_RELBIT, r)
            for code in range(1, 128):
                fcntl.ioctl(self.fd, UI_SET_KEYBIT, code)
            for btn in (BTN_LEFT, BTN_RIGHT, BTN_MIDDLE):
                fcntl.ioctl(self.fd, UI_SET_KEYBIT, btn)
            name = b'Jarvis Virtual HID'.ljust(80, b'\x00')
            dev = struct.pack('80sHHHHI', name, BUS_USB, 0x1234, 0x5678, 1, 0) + (b'\x00' * (64 * 4 * 4))
            os.write(self.fd, dev)
            fcntl.ioctl(self.fd, UI_DEV_CREATE)
            time.sleep(0.2)

        def emit(self, ev_type, code, value):
            now = time.time()
            sec = int(now)
            usec = int((now - sec) * 1_000_000)
            os.write(self.fd, struct.pack('llHHi', sec, usec, ev_type, code, value))

        def syn(self):
            self.emit(EV_SYN, SYN_REPORT, 0)

        def tap_key(self, code, shift=False):
            if shift:
                self.emit(EV_KEY, LINUX_KEY['shift'], 1); self.syn()
            self.emit(EV_KEY, code, 1); self.syn(); time.sleep(0.012)
            self.emit(EV_KEY, code, 0); self.syn()
            if shift:
                self.emit(EV_KEY, LINUX_KEY['shift'], 0); self.syn()
            time.sleep(0.012)

        def type_text(self, text, enter=False):
            for ch in text:
                if ch == '\n': self.tap_key(LINUX_KEY['enter'])
                elif ch == '\t': self.tap_key(LINUX_KEY['tab'])
                elif ch == ' ': self.tap_key(LINUX_KEY['space'])
                elif 'a' <= ch <= 'z': self.tap_key(LINUX_KEY[ch])
                elif 'A' <= ch <= 'Z': self.tap_key(LINUX_KEY[ch.lower()], shift=True)
                elif ch in LINUX_KEY: self.tap_key(LINUX_KEY[ch])
                elif ch in SHIFT_MAP: self.tap_key(LINUX_KEY[SHIFT_MAP[ch]], shift=True)
            if enter:
                self.tap_key(LINUX_KEY['enter'])

        def press_combo(self, combo):
            parts = [p.strip().lower() for p in combo.split('+') if p.strip()]
            codes = [LINUX_KEY[p] for p in parts if p in LINUX_KEY]
            if len(codes) != len(parts):
                raise ValueError(f'Unknown key in combo: {combo}')
            for c in codes:
                self.emit(EV_KEY, c, 1); self.syn(); time.sleep(0.015)
            time.sleep(0.025)
            for c in reversed(codes):
                self.emit(EV_KEY, c, 0); self.syn(); time.sleep(0.012)

        def mouse_move(self, dx, dy):
            steps = max(1, min(20, int(max(abs(dx), abs(dy)) / 12) + 1))
            rem_x, rem_y = float(dx), float(dy)
            for i in range(steps):
                sx = int(round(rem_x / (steps - i)))
                sy = int(round(rem_y / (steps - i)))
                rem_x -= sx; rem_y -= sy
                if sx: self.emit(EV_REL, REL_X, sx)
                if sy: self.emit(EV_REL, REL_Y, sy)
                self.syn(); time.sleep(0.008)

        def mouse_click(self, button='left', double_click=False):
            btn = {'left': BTN_LEFT, 'right': BTN_RIGHT, 'middle': BTN_MIDDLE}.get(button.lower(), BTN_LEFT)
            for _ in range(2 if double_click else 1):
                self.emit(EV_KEY, btn, 1); self.syn(); time.sleep(0.025)
                self.emit(EV_KEY, btn, 0); self.syn(); time.sleep(0.05)

        def mouse_scroll(self, amount):
            ticks = max(-20, min(20, int(amount)))
            step = 1 if ticks > 0 else -1
            for _ in range(abs(ticks)):
                self.emit(EV_REL, REL_WHEEL, step); self.syn(); time.sleep(0.02)

        def close(self):
            try: fcntl.ioctl(self.fd, UI_DEV_DESTROY)
            finally: os.close(self.fd)


# ---------- Windows (user32.SendInput) ----------
elif SYSTEM == 'Windows':
    WIN_VK = {
        'backspace': 0x08, 'tab': 0x09, 'enter': 0x0D, 'return': 0x0D, 'shift': 0x10,
        'ctrl': 0x11, 'control': 0x11, 'alt': 0x12, 'esc': 0x1B, 'escape': 0x1B,
        'space': 0x20, 'pageup': 0x21, 'pagedown': 0x22, 'end': 0x23, 'home': 0x24,
        'left': 0x25, 'up': 0x26, 'right': 0x27, 'down': 0x28, 'insert': 0x2D, 'delete': 0x2E, 'del': 0x2E,
        'super': 0x5B, 'meta': 0x5B, 'win': 0x5B, 'cmd': 0x5B,
    }
    for i in range(1, 13): WIN_VK[f'f{i}'] = 0x6F + i
    for ch in '0123456789': WIN_VK[ch] = ord(ch)
    for ch in 'abcdefghijklmnopqrstuvwxyz': WIN_VK[ch] = ord(ch.upper())

    class WindowsHID:
        def __init__(self):
            self.user32 = ctypes.windll.user32

        def type_text(self, text, enter=False):
            KEYEVENTF_UNICODE, KEYEVENTF_KEYUP = 0x0004, 0x0002
            for ch in text:
                vk = ord(ch)
                self.user32.keybd_event(0, vk, KEYEVENTF_UNICODE, 0)
                self.user32.keybd_event(0, vk, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0)
                time.sleep(0.01)
            if enter:
                self.press_combo('enter')

        def press_combo(self, combo):
            parts = [p.strip().lower() for p in combo.split('+') if p.strip()]
            vks = [WIN_VK[p] for p in parts if p in WIN_VK]
            for vk in vks:
                self.user32.keybd_event(vk, 0, 0, 0); time.sleep(0.015)
            for vk in reversed(vks):
                self.user32.keybd_event(vk, 0, 2, 0); time.sleep(0.015)

        def mouse_move(self, dx, dy):
            self.user32.mouse_event(0x0001, int(dx), int(dy), 0, 0)

        def mouse_click(self, button='left', double_click=False):
            down, up = {'left': (0x02, 0x04), 'right': (0x08, 0x10), 'middle': (0x20, 0x40)}.get(button.lower(), (0x02, 0x04))
            for _ in range(2 if double_click else 1):
                self.user32.mouse_event(down, 0, 0, 0, 0); time.sleep(0.02)
                self.user32.mouse_event(up, 0, 0, 0, 0); time.sleep(0.05)

        def mouse_scroll(self, amount):
            self.user32.mouse_event(0x0800, 0, 0, int(amount) * 120, 0)

        def close(self):
            pass


# ---------- macOS (osascript / CoreGraphics) ----------
else:
    class MacOSHID:
        def type_text(self, text, enter=False):
            esc = text.replace('\\', '\\\\').replace('"', '\\"')
            script = f'tell application "System Events" to keystroke "{esc}"'
            subprocess.run(['osascript', '-e', script], check=True)
            if enter:
                self.press_combo('enter')

        def press_combo(self, combo):
            parts = [p.strip().lower() for p in combo.split('+') if p.strip()]
            mods = []
            key = parts[-1]
            for m in parts[:-1]:
                if m in ('cmd', 'super', 'meta', 'win'): mods.append('command down')
                elif m in ('ctrl', 'control'): mods.append('control down')
                elif m == 'alt': mods.append('option down')
                elif m == 'shift': mods.append('shift down')
            code_map = {'enter': 36, 'return': 36, 'tab': 48, 'space': 49, 'backspace': 51, 'esc': 53, 'escape': 53, 'left': 123, 'right': 124, 'down': 125, 'up': 126}
            mod_str = f' using {{{", ".join(mods)}}}' if mods else ''
            if key in code_map:
                script = f'tell application "System Events" to key code {code_map[key]}{mod_str}'
            else:
                script = f'tell application "System Events" to keystroke "{key}"{mod_str}'
            subprocess.run(['osascript', '-e', script], check=True)

        def mouse_move(self, dx, dy):
            raise RuntimeError('Install cliclick on macOS for mouse_move')

        def mouse_click(self, button='left', double_click=False):
            raise RuntimeError('Install cliclick on macOS for mouse_click')

        def mouse_scroll(self, amount):
            raise RuntimeError('Install cliclick on macOS for mouse_scroll')

        def close(self):
            pass


def create_hid():
    if SYSTEM == 'Linux':
        return LinuxUInputHID()
    if SYSTEM == 'Windows':
        return WindowsHID()
    return MacOSHID()


def main():
    try:
        hid = create_hid()
    except Exception as e:
        print(json.dumps({'ready': False, 'error': str(e), 'platform': SYSTEM}), flush=True)
        sys.exit(1)

    print(json.dumps({'ready': True, 'platform': SYSTEM}), flush=True)
    try:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                cmd = json.loads(line)
                op = cmd.get('op')
                if op == 'type':
                    hid.type_text(str(cmd.get('text', '')), bool(cmd.get('enter', False)))
                    print(json.dumps({'ok': True, 'msg': 'Typed text'}), flush=True)
                elif op == 'key':
                    hid.press_combo(str(cmd.get('combo', '')))
                    print(json.dumps({'ok': True, 'msg': f"Pressed {cmd.get('combo')}"}), flush=True)
                elif op == 'move':
                    hid.mouse_move(int(cmd.get('dx', 0)), int(cmd.get('dy', 0)))
                    print(json.dumps({'ok': True, 'msg': f"Moved mouse ({cmd.get('dx', 0)}, {cmd.get('dy', 0)})"}), flush=True)
                elif op == 'click':
                    hid.mouse_click(str(cmd.get('button', 'left')), bool(cmd.get('double', False)))
                    print(json.dumps({'ok': True, 'msg': f"Clicked {cmd.get('button', 'left')}"}), flush=True)
                elif op == 'scroll':
                    hid.mouse_scroll(int(cmd.get('amount', 0)))
                    print(json.dumps({'ok': True, 'msg': f"Scrolled {cmd.get('amount', 0)}"}), flush=True)
                else:
                    print(json.dumps({'ok': False, 'error': f'Unknown op: {op}'}), flush=True)
            except Exception as e:
                print(json.dumps({'ok': False, 'error': str(e)}), flush=True)
    finally:
        hid.close()


if __name__ == '__main__':
    main()
