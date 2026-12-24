# Input injector for X11 (Linux Mint Cinnamon and other X11 desktops).
# Uses the XTEST extension through ctypes, so it needs nothing beyond python3 and libXtst, which every
# X11 desktop already has. Reads one command per line on stdin:
#   M x y          move pointer to absolute root-window pixel x,y
#   B btn 1|0      press/release button (1 left, 2 middle, 3 right, 8 back, 9 forward)
#   W dx dy        scroll dx/dy notches (dy > 0 = down, dx > 0 = right)
#   K evdev 1|0    press/release a physical key (evdev code; X keycode = evdev + 8)
#   S ms           pause (used to script a drag-and-drop while the app is busy running it)
#   T hex          type text (UTF-8, as hex): whatever this PC's keyboard layout is, the text comes out as sent
import ctypes, sys, time
from ctypes import c_void_p, c_int, c_uint, c_ulong, c_char_p

try:
    X = ctypes.CDLL('libX11.so.6')
    T = ctypes.CDLL('libXtst.so.6')
except OSError as e:
    print('ERR missing X11 libraries: %s' % e, flush=True)
    sys.exit(2)

X.XOpenDisplay.restype = c_void_p
X.XOpenDisplay.argtypes = [c_char_p]
X.XFlush.argtypes = [c_void_p]
T.XTestQueryExtension.argtypes = [c_void_p, ctypes.POINTER(c_int), ctypes.POINTER(c_int), ctypes.POINTER(c_int), ctypes.POINTER(c_int)]
T.XTestFakeMotionEvent.argtypes = [c_void_p, c_int, c_int, c_int, c_ulong]
T.XTestFakeButtonEvent.argtypes = [c_void_p, c_uint, c_int, c_ulong]
T.XTestFakeKeyEvent.argtypes = [c_void_p, c_uint, c_int, c_ulong]

d = X.XOpenDisplay(None)
if not d:
    print('ERR cannot open the X display (is this a Wayland session? Log in with the default X11 session)', flush=True)
    sys.exit(3)
a, b, c_, e_ = c_int(), c_int(), c_int(), c_int()
if not T.XTestQueryExtension(d, ctypes.byref(a), ctypes.byref(b), ctypes.byref(c_), ctypes.byref(e_)):
    print('ERR the X server has no XTEST extension', flush=True)
    sys.exit(4)

def click(button, n):
    for _ in range(n):
        T.XTestFakeButtonEvent(d, button, 1, 0)
        T.XTestFakeButtonEvent(d, button, 0, 0)

# ---- typing text (from a phone's keyboard, which sends characters, not keys) ----
# Each character is looked up in the layout in use (plain, Shift, AltGr, both). One that the layout has no single
# key for (ã on ABNT2, where it takes ~ then a; or an emoji) gets one of the unused keycodes for as long as this
# helper runs.
X.XOpenDisplay.restype = c_void_p
X.XCloseDisplay.argtypes = [c_void_p]
X.XSync.argtypes = [c_void_p, c_int]
X.XDisplayKeycodes.argtypes = [c_void_p, ctypes.POINTER(c_int), ctypes.POINTER(c_int)]
X.XkbKeycodeToKeysym.restype = c_ulong
X.XkbKeycodeToKeysym.argtypes = [c_void_p, ctypes.c_ubyte, c_int, c_int]
X.XkbGetState.argtypes = [c_void_p, c_uint, c_void_p]
X.XGetKeyboardMapping.restype = ctypes.POINTER(c_ulong)
X.XGetKeyboardMapping.argtypes = [c_void_p, ctypes.c_ubyte, c_int, ctypes.POINTER(c_int)]
X.XChangeKeyboardMapping.argtypes = [c_void_p, c_int, c_int, ctypes.POINTER(c_ulong), c_int]
X.XFree.argtypes = [c_void_p]

SHIFT, LEVEL3 = 0xffe1, 0xfe03
spares = None        # unused keycodes, the one used longest ago first
borrowed = set()     # those given a character by this helper

def keysym(ch):
    c = ord(ch)
    if ch in '\r\n': return 0xff0d
    if ch == '\t': return 0xff09
    if ch == '\b': return 0xff08
    if c < 0x20 or c == 0x7f: return 0
    return c if c <= 0xff else 0x01000000 + c

def give(kc, sym):
    a = (c_ulong * 2)(sym, sym)
    X.XChangeKeyboardMapping(d, kc, 2, a, 1)
    X.XSync(d, 0)

def layout():
    # through a new connection each time: it sees the layout as it is now (Xlib keeps an old copy otherwise)
    global spares
    q = X.XOpenDisplay(None)
    if not q: raise RuntimeError('cannot open the X display')
    try:
        st = (ctypes.c_ubyte * 64)()
        X.XkbGetState(q, 0x100, st)
        group, caps = st[0], bool(st[9] & 2)
        lo, hi, per = c_int(), c_int(), c_int()
        X.XDisplayKeycodes(q, ctypes.byref(lo), ctypes.byref(hi))
        found = {}
        for level in (0, 1, 2, 3):
            for kc in range(lo.value, hi.value + 1):
                s = X.XkbKeycodeToKeysym(q, kc, group, level) or (X.XkbKeycodeToKeysym(q, kc, 0, level) if group else 0)
                if s and s not in found: found[s] = (kc, level)
        if spares is None:
            n = hi.value - lo.value + 1
            m = X.XGetKeyboardMapping(q, lo.value, n, ctypes.byref(per))
            spares = [lo.value + i for i in range(n) if not any(m[i * per.value + j] for j in range(per.value))]
            X.XFree(m)
        return found, caps
    finally:
        X.XCloseDisplay(q)

def tap(kc, *mods):
    for m in mods: T.XTestFakeKeyEvent(d, m, 1, 0)
    T.XTestFakeKeyEvent(d, kc, 1, 0)
    T.XTestFakeKeyEvent(d, kc, 0, 0)
    for m in reversed(mods): T.XTestFakeKeyEvent(d, m, 0, 0)

def type_text(text):
    found, caps = layout()
    shift, alt = found.get(SHIFT), found.get(LEVEL3)
    # Caps Lock is on over there: off while typing (some letters would come out in capitals), then on again
    lock = found.get(0xffe5) if caps and any(ch.lower() != ch.upper() for ch in text) else None
    if lock: tap(lock[0])
    for ch in text:
        sym = keysym(ch)
        if not sym: continue
        at = found.get(sym) or (found.get(0x01000000 + ord(ch)) if sym >= 0xa0 and sym < 0x100 else None)
        if at and at[0] not in borrowed:
            kc, level = at
            if (level & 1 and not shift) or (level & 2 and not alt): at = None
            else: tap(kc, *([alt[0]] if level & 2 else []), *([shift[0]] if level & 1 else []))
        elif at: tap(at[0])
        if not at:
            if not spares: raise RuntimeError('no free key to type %r with' % ch)
            kc = spares.pop(0); spares.append(kc)
            for s in [s for s, v in found.items() if v[0] == kc]: del found[s]
            give(kc, sym); borrowed.add(kc); found[sym] = (kc, 0)
            tap(kc)
        X.XFlush(d)
    if lock: tap(lock[0])

print('READY', flush=True)
while True:
    line = sys.stdin.readline()
    if not line:
        break
    p = line.split()
    if not p:
        continue
    try:
        cmd = p[0]
        if cmd == 'M':
            T.XTestFakeMotionEvent(d, -1, int(p[1]), int(p[2]), 0)
        elif cmd == 'B':
            T.XTestFakeButtonEvent(d, int(p[1]), 1 if p[2] == '1' else 0, 0)
        elif cmd == 'W':
            dx, dy = int(p[1]), int(p[2])
            if dy: click(5 if dy > 0 else 4, min(abs(dy), 20))
            if dx: click(7 if dx > 0 else 6, min(abs(dx), 20))
        elif cmd == 'K':
            T.XTestFakeKeyEvent(d, int(p[1]) + 8, 1 if p[2] == '1' else 0, 0)
        elif cmd == 'T':
            type_text(bytes.fromhex(p[1]).decode('utf-8', 'ignore'))
        elif cmd == 'S':
            X.XFlush(d)
            time.sleep(min(int(p[1]), 5000) / 1000.0)
        X.XFlush(d)
    except Exception as ex:
        print('ERR %s' % ex, flush=True)
for kc in borrowed:
    give(kc, 0)
