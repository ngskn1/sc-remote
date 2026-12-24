// Touch controls for the session page on a phone (app/remote-session.html, whose functions this uses: send, video,
// token, hostCaps…). The phone works as a trackpad or, if chosen, as a touch screen; two fingers scroll, pinching
// zooms, and the on-screen keyboard types text on the PC.
'use strict';
(function () {
  const P = R.phone, root = document.documentElement, body = document.body, stage = $('stage');
  body.classList.add('phone');
  const el = (tag, id, html) => { const e = document.createElement(tag); if (id) e.id = id; if (html) e.innerHTML = html; return e; };
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const prefs = (() => { try { return JSON.parse(localStorage.getItem('phone-prefs')) || {}; } catch { return {}; } })();
  prefs.mode = prefs.mode === 'touch' ? 'touch' : 'pad';
  prefs.speed = [0.7, 1.2, 2].includes(prefs.speed) ? prefs.speed : 1.2;
  const savePhone = () => { try { localStorage.setItem('phone-prefs', JSON.stringify(prefs)); } catch {} };

  /* ---------------- page parts ---------------- */
  const ICON = {
    kbd: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h6"/></svg>',
    menu: '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  };
  const btns = el('div', 'tbtns', `<button id="tKbd" aria-label="${t('Keyboard')}">${ICON.kbd}</button><button id="tMenu" aria-label="${t('Menu')}">${ICON.menu}</button>`);
  const cur = el('div', 'tcur'), ripple = el('div', 'tripple'), scrim = el('div', 'tscrim'), keys = el('div', 'tkeys');
  const kb = el('textarea', 'tkb');
  for (const [k, v] of Object.entries({ autocomplete: 'off', autocorrect: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': t('Keyboard') })) kb.setAttribute(k, v);
  body.append(cur, ripple, btns, scrim, keys, kb);

  // the toolbar becomes a sheet at the bottom, opened with ☰
  const bar = $('bar');
  const field = (label, control) => { const l = el('label'); l.className = 'tfield'; const s = el('span'); s.textContent = t(label); l.append(s, control); return l; };
  const select = (options, value, change) => { const s = el('select'); for (const [v, text] of options) s.append(new Option(t(text), v)); s.value = String(value); s.onchange = () => change(s.value); return s; };
  const head = el('div'); head.className = 'thead';
  const disc = $('disc');
  head.append(bar.querySelector('.who'), $('lat'), disc);
  const acts = el('div'); acts.className = 'tacts';
  const action = (label, fn) => { const b = el('button'); b.textContent = t(label); b.onclick = () => { sheet(false); fn(); }; acts.append(b); return b; };
  $('filesBtn').addEventListener('click', () => sheet(false));
  acts.append($('filesBtn'));
  action('Rotate', () => P.rotate());
  action('Fit to screen', () => { view.z = 1; layout(); });
  action('Gestures', () => help(true));
  const keyList = $('keysMenu').querySelector('.items'); keyList.className = 'tkeylist';
  keyList.addEventListener('click', () => sheet(false));
  const displayField = field('Screen', $('display'));
  const grid = el('div'); grid.className = 'tgrid';
  grid.append(displayField,
    field('Your finger', select([['pad', 'moves the pointer'], ['touch', 'touches the screen']], prefs.mode, v => { prefs.mode = v; savePhone(); drawPointer(); })),
    field('Pointer speed', select([['0.7', 'Slow'], ['1.2', 'Normal'], ['2', 'Fast']], prefs.speed, v => { prefs.speed = +v; savePhone(); })),
    field('Picture', $('quality')), field('Frames per second', $('fps')), field('Codec', $('codec')));
  const checks = el('div'); checks.className = 'tchecks';
  checks.append($('clip').parentElement, $('hidePtr').parentElement);
  const audit = $('auditBtn'), rest = el('div'); rest.className = 'hidden'; rest.append(...bar.children);      // (parts only a computer uses)
  bar.append(head, acts, grid, checks, keyList, audit, rest);
  function sheet(open) {
    displayField.classList.toggle('hidden', displays.length < 2);
    bar.classList.toggle('open', open); scrim.classList.toggle('on', open);
    if (open) kbd(false);
  }
  $('tMenu').onclick = () => sheet(!bar.classList.contains('open'));
  scrim.onclick = () => sheet(false);
  $('tabLocal').textContent = t('On this phone');

  const helpBox = el('div', 'thelp');
  const helpRows = () => (prefs.mode === 'pad' ? [
    ['Drag one finger', 'move the pointer'], ['Tap', 'click'], ['Tap twice', 'double-click'],
    ['Hold, then lift', 'right-click (a tap with two fingers works too)'], ['Hold, then drag', 'drag something, or select text'],
    ['Drag two fingers', 'scroll'], ['Pinch', 'zoom in and out'], ['Tap with three fingers', 'middle-click'],
  ] : [
    ['Tap', 'click there'], ['Tap twice', 'double-click'], ['Hold, then lift', 'right-click'], ['Hold, then drag', 'drag something, or select text'],
    ['Drag one finger', 'scroll, or move around when zoomed in'], ['Drag two fingers', 'scroll'], ['Pinch', 'zoom in and out'],
  ]);
  function help(open) {
    if (!open) { helpBox.remove(); prefs.seenHelp = true; savePhone(); return; }
    const box = el('div'); box.className = 'tbox';
    const h = el('h3'); h.textContent = t('Gestures'); box.append(h);
    for (const [a, b] of helpRows()) { const r = el('div'); r.className = 'trow'; const x = el('b'), y = el('span'); x.textContent = t(a); y.textContent = t(b); r.append(x, y); box.append(r); }
    const ok = el('button'); ok.textContent = t('Got it'); ok.onclick = () => help(false); box.append(ok);
    helpBox.replaceChildren(box); body.append(helpBox);
  }

  // Back while connected asks first
  const askBox = el('div', 'task');
  function askLeave() {
    const box = el('div'); box.className = 'tbox';
    const h = el('h3'); h.textContent = t('Disconnect from {0}?', $('who').textContent);
    const row = el('div'); row.className = 'tacts';
    const no = el('button'); no.textContent = t('Stay'); no.onclick = () => askBox.remove();
    const yes = el('button'); yes.className = 'danger'; yes.textContent = t('Disconnect'); yes.onclick = () => { askBox.remove(); disc.click(); };
    row.append(no, yes); box.append(h, row); askBox.replaceChildren(box); body.append(askBox);
  }
  window.phoneBack = () => {
    if (askBox.isConnected) askBox.remove();
    else if (helpBox.isConnected) help(false);
    else if (!$('auditBox').classList.contains('hidden')) $('auditBox').classList.add('hidden');
    else if (bar.classList.contains('open')) sheet(false);
    else if (!$('files').classList.contains('hidden')) { const up = $('parent'); up.disabled ? $('files').classList.add('hidden') : up.click(); }
    else if (kbOpen) kbd(false);
    else if (token) askLeave();
    else disc.click();                          // (connecting, or an error is showing: back to the list)
    return true;
  };

  /* ---------------- the picture: zoom and position ---------------- */
  const ins = { top: 0, bottom: 0, left: 0, right: 0, ime: 0 };
  const view = { z: 1, x: 0, y: 0 };             // zoom (1 = whole screen visible) and the picture's corner
  const ptr = { x: 0.5, y: 0.5 };                // the pointer, as a fraction of the PC's screen
  let kbOpen = false, W = 0, H = 0;
  const KEYS_H = 46;
  const full = () => ({ l: ins.left, t: ins.top, w: innerWidth - ins.left - ins.right, h: innerHeight - ins.top - ins.bottom });
  // with the keyboard open the picture keeps its size; what is left above the keyboard follows the pointer
  const area = () => { const a = full(); return kbOpen ? { ...a, h: Math.max(80, innerHeight - ins.top - Math.max(ins.ime, ins.bottom) - KEYS_H) } : a; };
  function layout(follow = false) {
    const vw = video.videoWidth, vh = video.videoHeight; if (!vw || !vh) return;
    const f = full(), a = area(), s = Math.min(f.w / vw, f.h / vh);
    const bw = vw * s, bh = vh * s;
    W = bw * view.z; H = bh * view.z;
    if (follow) {
      const mx = Math.min(70, a.w * 0.18), my = Math.min(70, a.h * 0.18), px = view.x + ptr.x * W, py = view.y + ptr.y * H;
      if (px < mx) view.x += mx - px; else if (px > a.w - mx) view.x -= px - (a.w - mx);
      if (py < my) view.y += my - py; else if (py > a.h - my) view.y -= py - (a.h - my);
    }
    view.x = W <= a.w ? (a.w - W) / 2 : clamp(view.x, a.w - W, 0);
    view.y = H <= a.h ? (a.h - H) / 2 : clamp(view.y, a.h - H, 0);
    video.style.width = bw + 'px'; video.style.height = bh + 'px';
    video.style.transform = `translate(${a.l + view.x}px, ${a.t + view.y}px) scale(${view.z})`;
    drawPointer();
  }
  function zoomAt(cx, cy, z) {                   // keep the point under (cx, cy) where it is
    const a = area(), fx = (cx - a.l - view.x) / W, fy = (cy - a.t - view.y) / H;
    const before = view.z; view.z = clamp(z, 1, 10);
    W *= view.z / before; H *= view.z / before;
    view.x = cx - a.l - fx * W; view.y = cy - a.t - fy * H;
    layout();
  }
  const toPc = (cx, cy) => { const a = area(); return { x: (cx - a.l - view.x) / W, y: (cy - a.t - view.y) / H }; };
  addEventListener('resize', () => layout(true));
  video.addEventListener('resize', () => layout(true));
  video.addEventListener('playing', () => { layout(true); if (!prefs.seenHelp && !helpBox.isConnected) help(true); });
  P.onInsets(i => {
    const had = ins.ime; Object.assign(ins, i);
    for (const k of ['top', 'bottom', 'left', 'right', 'ime']) root.style.setProperty('--' + k, ins[k] + 'px');
    if (had > 0 && !ins.ime && kbOpen) kbd(false);        // closed with the phone's own button
    else place();
  });
  P.insets();

  /* ---------------- the pointer drawn here (the PC's own, a moment behind, is hidden there) ---------------- */
  const SHAPES = {
    default: [0, 0, '<path d="M2 2v17l4.2-3.9 2.7 6.3 3.2-1.4-2.7-6.1H15z"/>'],
    text: [11, 11, '<path d="M7 3h3l1 1 1-1h3v2h-3v12h3v2h-3l-1-1-1 1H7v-2h3V5H7z"/>'],
    pointer: [8, 1, '<path d="M7 2.5c0-2 3-2 3 0V9l6 1.3c1.6.4 2.4 1.3 2.2 3l-.7 4.2c-.3 2-1.500 3.500-3.500 3.500h-3.300c-1.300 0-2.200-.5-3-1.500l-4.200-5.600c-1.200-1.700.8-3 2-1.800L7 13.500z"/>'],
    'ew-resize': [11, 11, '<path d="M1 11l5-5v3.500h10V6l5 5-5 5v-3.500H6V16z"/>'],
    'ns-resize': [11, 11, '<path d="M11 1l5 5h-3.500v10H16l-5 5-5-5h3.500V6H6z"/>'],
    crosshair: [11, 11, '<path d="M10 1h2v9h9v2h-9v9h-2v-9H1v-2h9z"/>'],
    wait: [11, 11, '<circle cx="11" cy="11" r="8" stroke-width="3" fill="none" stroke="#fff"/><path d="M11 3a8 8 0 0 1 8 8" stroke="#5b8cff" stroke-width="3" fill="none"/>'],
  };
  SHAPES.progress = SHAPES.wait; SHAPES.grab = SHAPES.grabbing = SHAPES.pointer; SHAPES.move = SHAPES.crosshair;
  let shape = 'default', hidden = false, hot = [0, 0];
  function setShape(s) { shape = SHAPES[s] ? s : 'default'; const [hx, hy, path] = SHAPES[shape]; hot = [hx, hy]; cur.className = shape === 'wait' || shape === 'progress' ? 'spin' : ''; cur.innerHTML = `<svg viewBox="0 0 22 22">${path}</svg>`; drawPointer(); }
  function drawPointer() {
    const a = area(), show = hidden && token && prefs.mode === 'pad' && W > 0;
    cur.style.display = show ? 'block' : 'none';
    if (show) cur.style.transform = `translate(${a.l + view.x + ptr.x * W - hot[0]}px, ${a.t + view.y + ptr.y * H - hot[1]}px)`;
  }
  window.phoneUI = { pointer(isHidden, s) { hidden = isHidden; setShape(s || shape); } };
  setShape('default');

  /* ---------------- pointer and buttons on the PC ---------------- */
  let due = false;
  const flush = () => { if (due) { due = false; send({ t: 'm', x: ptr.x, y: ptr.y }); } };
  function pointTo(x, y) {
    ptr.x = clamp(x, 0, 1); ptr.y = clamp(y, 0, 1);
    if (!due) { due = true; requestAnimationFrame(flush); }
  }
  function nudge(dx, dy, dt) {                   // trackpad: slow movements are exact, quick ones go further
    const v = Math.hypot(dx, dy) / Math.max(dt, 4), g = prefs.speed * (1 + clamp((v - 0.35) * 1.1, 0, 1.8));
    if (!W) return;
    pointTo(ptr.x + dx * g / W, ptr.y + dy * g / H);
    layout(true);
  }
  let held = 0;                                  // the button being held for a drag
  const press = (b, d) => { flush(); send({ t: 'm', x: ptr.x, y: ptr.y }); send({ t: 'b', b, d: d ? 1 : 0 }); held = d ? b : 0; };
  const click = b => withMods(() => { press(b, true); press(b, false); });
  let scrollX = 0, scrollY = 0;
  function scroll(dx, dy) {                      // the page follows the fingers, like on the phone
    const STEP = 26; scrollX -= dx; scrollY -= dy;
    const nx = Math.trunc(scrollX / STEP), ny = Math.trunc(scrollY / STEP);
    if (nx || ny) { scrollX -= nx * STEP; scrollY -= ny * STEP; flush(); withMods(() => send({ t: 'w', dx: nx, dy: ny })); }
  }
  function showTap(x, y) { ripple.style.transform = `translate(${x - 18}px, ${y - 18}px)`; ripple.classList.remove('go'); void ripple.offsetWidth; ripple.classList.add('go'); }

  /* ---------------- gestures ---------------- */
  const HOLD = 420, SLOP = 9, TAP_LINK = 200;
  let g = null, tapUp = null;                    // tapUp: a trackpad tap whose button is still down for a moment
  const endTap = () => { if (tapUp) { clearTimeout(tapUp); tapUp = null; if (held === 1) press(1, false); } };
  const mid = ts => ({ x: (ts[0].clientX + ts[1].clientX) / 2, y: (ts[0].clientY + ts[1].clientY) / 2, d: Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY) });
  function cancel() { if (g) clearTimeout(g.timer); if (tapUp) { clearTimeout(tapUp); tapUp = null; } if (held) press(held, false); g = null; }

  stage.addEventListener('touchstart', e => {
    e.preventDefault();
    if (!token || !W) return;
    const ts = e.touches, a = ts[0], pad = prefs.mode === 'pad';
    if (ts.length === 1) {
      g = { state: 'wait', x: a.clientX, y: a.clientY, lx: a.clientX, ly: a.clientY, lt: e.timeStamp, t0: e.timeStamp, again: false };
      if (tapUp) { clearTimeout(tapUp); tapUp = null; g.again = true; }        // tapped just before: a double-click, or tap-and-drag
      g.timer = setTimeout(() => {
        if (!g || g.state !== 'wait' || g.again) return;
        if (!pad) { const p = toPc(g.x, g.y); pointTo(p.x, p.y); flush(); }
        g.state = 'armed'; P.haptic();
      }, HOLD);
    } else if (g && g.state !== 'drag') {
      clearTimeout(g.timer);
      if (g.again) { g.again = false; if (held) press(held, false); }
      if (ts.length === 2 && g.state !== 'three') { const m = mid(ts); g = { ...g, state: 'two', m0: m, m, z0: view.z, moved: false }; }
      else if (ts.length === 3) g = { ...g, state: 'three', moved: false };
      else g.state = 'done';
    }
  }, { passive: false });

  stage.addEventListener('touchmove', e => {
    e.preventDefault();
    if (!g) return;
    const ts = e.touches, a = ts[0], pad = prefs.mode === 'pad';
    if (ts.length === 1) {
      const far = Math.hypot(a.clientX - g.x, a.clientY - g.y) > SLOP;
      if (g.state === 'wait' && far) {
        clearTimeout(g.timer);
        g.state = g.again ? 'drag' : 'move'; g.lx = a.clientX; g.ly = a.clientY; g.lt = e.timeStamp;
        if (g.state === 'drag' && !held) press(1, true);
        return;
      }
      if (g.state === 'armed' && far) { g.state = 'drag'; press(1, true); if (pad) { g.lx = a.clientX; g.ly = a.clientY; g.lt = e.timeStamp; return; } }
      const dx = a.clientX - g.lx, dy = a.clientY - g.ly;
      if (g.state === 'move') {
        if (pad) nudge(dx, dy, e.timeStamp - g.lt);
        else if (view.z > 1.01) { view.x += dx; view.y += dy; layout(); }
        else {
          if (!g.at) { g.at = true; const p = toPc(g.x, g.y); pointTo(p.x, p.y); }      // scroll what is under the finger
          scroll(dx, dy);
        }
      } else if (g.state === 'drag') {
        if (pad) nudge(dx, dy, e.timeStamp - g.lt);
        else { const p = toPc(a.clientX, a.clientY); pointTo(p.x, p.y); }
      }
      g.lx = a.clientX; g.ly = a.clientY; g.lt = e.timeStamp;
    } else if (ts.length === 2 && ['two', 'scroll', 'pinch'].includes(g.state)) {
      const m = mid(ts);
      if (g.state === 'two') {
        const spread = Math.abs(m.d - g.m0.d), slide = Math.hypot(m.x - g.m0.x, m.y - g.m0.y);
        if (spread > 26 && spread > slide) { g.state = 'pinch'; g.m = m; g.d0 = m.d; g.z0 = view.z; return; }
        if (slide > 12) {
          g.state = 'scroll'; g.m = m;
          if (!pad) { const p = toPc(g.m0.x, g.m0.y); pointTo(p.x, p.y); }
          return;
        }
        return;
      }
      if (g.state === 'scroll') scroll(m.x - g.m.x, m.y - g.m.y);
      else { view.x += m.x - g.m.x; view.y += m.y - g.m.y; zoomAt(m.x, m.y, g.z0 * m.d / Math.max(20, g.d0)); }
      g.m = m;
    } else if (g.state === 'three') {
      const c = e.changedTouches[0]; g.travel = (g.travel || 0) + 1; if (g.travel > 12 && Math.hypot(c.clientX - g.x, c.clientY - g.y) > 400) g.moved = true;
    }
  }, { passive: false });

  stage.addEventListener('touchend', e => {
    e.preventDefault();
    if (!g || e.touches.length) return;          // (until every finger is up, the gesture stays what it was)
    clearTimeout(g.timer);
    const s = g, pad = prefs.mode === 'pad', quick = e.timeStamp - s.t0 < 450;
    g = null;
    if (s.state === 'wait') {
      if (!pad) { const p = toPc(s.x, s.y); if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return; pointTo(p.x, p.y); showTap(s.x, s.y); click(1); return; }
      if (s.again) { press(1, false); click(1); return; }            // the second tap: finish the first, click again
      if (mods.some(m => m.on)) { click(1); return; }
      // the button stays down for a moment: touching again at once drags (as on a laptop's touchpad)
      press(1, true); tapUp = setTimeout(() => { tapUp = null; if (held === 1) press(1, false); }, TAP_LINK);
    } else if (s.state === 'armed') { if (!pad) showTap(s.x, s.y); click(3); }
    else if (s.state === 'drag') press(1, false);
    else if (s.state === 'two' && quick) { if (!pad) { const p = toPc(s.x, s.y); pointTo(p.x, p.y); } click(3); }
    else if (s.state === 'three' && quick && !s.moved) click(2);
    else if (s.state === 'pinch' && view.z < 1.06) { view.z = 1; layout(); }
    if (s.again && s.state !== 'wait' && held) press(1, false);
  }, { passive: false });
  stage.addEventListener('touchcancel', cancel);
  addEventListener('blur', () => { endTap(); g = null; held = 0; for (const m of mods) m.set(''); });

  /* ---------------- keyboard ---------------- */
  // special keys, in a row above the on-screen keyboard. Ctrl, Alt, Shift and Win stay on for the next key or click;
  // holding one keeps it down until it's tapped again (Win on its own: tap it twice).
  const mods = [];
  const tapKey = c => { send({ t: 'k', c, d: 1 }); send({ t: 'k', c, d: 0 }); };
  function withMods(fn) {
    const once = mods.filter(m => m.on === 'once');
    for (const m of once) send({ t: 'k', c: m.code, d: 1 });
    fn();
    for (const m of [...once].reverse()) { send({ t: 'k', c: m.code, d: 0 }); m.set(''); }
  }
  const ROW = [['Esc', 'Escape'], ['Tab', 'Tab'], ['Ctrl', 'ControlLeft', 1], ['Alt', 'AltLeft', 1], ['Win', 'MetaLeft', 1], ['Shift', 'ShiftLeft', 1],
    ['←', 'ArrowLeft'], ['↑', 'ArrowUp'], ['↓', 'ArrowDown'], ['→', 'ArrowRight'], ['Del', 'Delete'], ['Home', 'Home'], ['End', 'End'], ['PgUp', 'PageUp'], ['PgDn', 'PageDown'],
    ['Ins', 'Insert'], ...Array.from({ length: 12 }, (_, i) => ['F' + (i + 1), 'F' + (i + 1)])];
  for (const [label, code, mod] of ROW) {
    const b = el('button'); b.textContent = label; b.tabIndex = -1; b.dataset.code = code;
    b.addEventListener('mousedown', e => e.preventDefault());        // (keeps the keyboard open)
    let timer = null, rep = null, long = false;
    const stop = () => { clearTimeout(timer); clearInterval(rep); if (rep) { rep = null; send({ t: 'k', c: code, d: 0 }); } };
    let m = null;
    if (mod) {
      m = { code, on: '', set(v) { if (m.on === 'lock' && v !== 'lock') send({ t: 'k', c: code, d: 0 }); if (v === 'lock' && m.on !== 'lock') send({ t: 'k', c: code, d: 1 }); m.on = v; b.className = v; } };
      mods.push(m);
    }
    b.addEventListener('touchstart', () => {
      long = false;
      timer = setTimeout(() => {
        long = true;
        if (m) { P.haptic(); m.set('lock'); return; }
        send({ t: 'k', c: code, d: 1 }); rep = setInterval(() => send({ t: 'k', c: code, d: 1, r: true }), 45);      // held: repeats
      }, 380);
    }, { passive: true });
    b.addEventListener('touchmove', () => { if (!rep) clearTimeout(timer); }, { passive: true });       // (scrolling the row)
    b.addEventListener('touchend', stop); b.addEventListener('touchcancel', stop);
    b.onclick = () => {
      if (long) { long = false; return; }
      if (!m) { withMods(() => tapKey(code)); return; }
      if (m.on === 'once' && code === 'MetaLeft') { m.set(''); tapKey(code); return; }
      m.set(m.on ? '' : 'once');
    };
    keys.append(b);
  }

  // characters as keys of a US keyboard: for shortcuts (Ctrl + c), and for PCs without "text" (older versions)
  const US = {};
  for (const c of 'abcdefghijklmnopqrstuvwxyz') { US[c] = ['Key' + c.toUpperCase()]; US[c.toUpperCase()] = ['Key' + c.toUpperCase(), 1]; }
  '1234567890'.split('').forEach((c, i) => { US[c] = ['Digit' + c]; US['!@#$%^&*()'[i]] = ['Digit' + c, 1]; });
  for (const [a, b, code] of [['-', '_', 'Minus'], ['=', '+', 'Equal'], ['[', '{', 'BracketLeft'], [']', '}', 'BracketRight'], ['\\', '|', 'Backslash'], [';', ':', 'Semicolon'],
    ["'", '"', 'Quote'], ['`', '~', 'Backquote'], [',', '<', 'Comma'], ['.', '>', 'Period'], ['/', '?', 'Slash']]) { US[a] = [code]; US[b] = [code, 1]; }
  US[' '] = ['Space']; US['\n'] = ['Enter']; US['\t'] = ['Tab'];
  let warned = false;
  function usKey(c) {
    const k = US[c];
    if (!k) { if (!warned) { warned = true; toast('That PC runs an older version, which can\'t type accents from a phone. Update it (SC-Remote 1.6 / ScreenShare 2.7).', 8000); } return; }
    if (k[1]) send({ t: 'k', c: 'ShiftLeft', d: 1 });
    tapKey(k[0]);
    if (k[1]) send({ t: 'k', c: 'ShiftLeft', d: 0 });
  }
  function typeText(s) {
    if (mods.some(m => m.on)) {                   // a shortcut: the first character is the key
      const [first, ...rest] = [...s]; withMods(() => usKey(first));
      if (rest.length) typeText(rest.join(''));
      return;
    }
    if (hostCaps.text) send({ t: 'text', s }); else for (const c of s) usKey(c);
  }

  // The on-screen keyboard writes into a hidden box, and what changes in it goes to the PC. The box always keeps some
  // spaces in front, so that Backspace has something to delete; autocorrect and swipe typing, which rewrite the last
  // word, come out as Backspaces and the new word.
  const FILL = '        ';
  let last = FILL, composing = false;
  const refill = () => { kb.value = last = FILL; kb.setSelectionRange(FILL.length, FILL.length); };
  kb.addEventListener('compositionstart', () => { composing = true; });
  kb.addEventListener('compositionend', () => { composing = false; });
  kb.addEventListener('input', () => {
    const now = kb.value;
    if (!token) { if (!composing) refill(); return; }
    let i = 0; while (i < last.length && i < now.length && last[i] === now[i]) i++;
    if (i && /[\ud800-\udbff]/.test(last[i - 1] || '')) i--;           // (never half an emoji)
    const gone = [...last.slice(i)].length, added = now.slice(i);
    last = now;
    for (let n = 0; n < gone; n++) withMods(() => tapKey('Backspace'));
    if (added) typeText(added);
    if (!composing && (now.length < 4 || now.length > 300 || /\n/.test(added))) refill();
  });
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === kb && !composing && kb.selectionStart !== kb.value.length) kb.setSelectionRange(kb.value.length, kb.value.length);
  });
  function kbd(open) {
    if (open === kbOpen) return;
    kbOpen = open; body.classList.toggle('kbd', open);
    if (open) { refill(); kb.focus({ preventScroll: true }); P.keyboard(true); }
    else { P.keyboard(false); kb.blur(); composing = false; for (const m of mods) m.set(''); }
    place();
  }
  $('tKbd').onclick = () => { sheet(false); kbd(!kbOpen); };
  function place() { root.style.setProperty('--kb', (kbOpen ? Math.max(ins.ime, ins.bottom) + KEYS_H : ins.bottom) + 'px'); layout(true); }

  /* ---------------- the floating buttons can be moved out of the way ---------------- */
  let bd = null;
  const putBtns = () => { const y = clamp(prefs.by ?? 0.5, 0.05, 0.95); btns.style.top = `calc(${y * 100}% - 48px)`; btns.classList.toggle('left', !!prefs.bl); };
  btns.addEventListener('touchstart', e => { const c = e.touches[0]; bd = { x: c.clientX, y: c.clientY, moved: false }; }, { passive: true });
  btns.addEventListener('touchmove', e => {
    const c = e.touches[0]; if (!bd) return;
    if (!bd.moved && Math.hypot(c.clientX - bd.x, c.clientY - bd.y) < 14) return;
    bd.moved = true; e.preventDefault(); prefs.by = c.clientY / innerHeight; prefs.bl = c.clientX < innerWidth / 2; putBtns();
  }, { passive: false });
  btns.addEventListener('touchend', e => { if (bd && bd.moved) { e.preventDefault(); savePhone(); } bd = null; });
  putBtns();

  /* ---------------- in the background ---------------- */
  // Android stops apps in the background unless they say they're busy: a session is, with a notification. The picture
  // is paused meanwhile; file transfers go on. After 10 minutes away with no transfer it disconnects.
  const AWAY = 10 * 60 * 1000;
  let was = null, away = 0;
  document.addEventListener('visibilitychange', () => {
    away = document.hidden ? Date.now() : 0;
    cancel();
    if (hostCaps.pause) send({ t: 'pause', on: document.hidden });
    if (!document.hidden) { video.play().catch(() => {}); lastPong = 0; }
  });
  setInterval(() => {
    const active = !!creds && !ended;
    if (active !== was) { was = active; P.session(active, t('Connected to {0}', $('who').textContent), t('Disconnect')); }
    if (away && active && Date.now() - away > AWAY && Date.now() - P.lastFileUse() > 60000) {
      ended = true; leave(); cleanupVideo(); dot('bad');
      setTimeout(() => { try { ctl && ctl.close(); } catch {} }, 300);
      overlay(t('Disconnected after 10 minutes in the background.'), '', 'again');
    }
    if (!token && !away) drawPointer();
  }, 700);
  P.onDisconnect(() => disc.click());
  R.onFileAccess(() => { if (!$('files').classList.contains('hidden')) openLocal(local ? local.path : '', true); });
})();
