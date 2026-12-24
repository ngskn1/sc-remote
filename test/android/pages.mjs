// The Android app's pages in Chromium (phone-sized, with touch) against a real Linux PC running the agent, with a
// stand-in for the app's native side. The app itself is tested on an emulator (.github/workflows/android-test.yml).
//   node test/android/pages.mjs     (needs playwright, Xvfb, openbox, xterm, and server/node_modules)
import fs from 'fs'; import http from 'http'; import path from 'path'; import crypto from 'crypto'; import { spawn, execSync } from 'child_process'; import { createRequire } from 'module'; import { fileURLToPath } from 'url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), require = createRequire(import.meta.url);
const pw = await import(process.env.PLAYWRIGHT || 'playwright').then(m => m.default || m);
const S = process.env.OUT || '/tmp/android-pages', PC = S + '/pc', PHONE = S + '/phone', D = ':93';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; return c; };
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { try { v = await fn(); if (v) return v; } catch {} await sleep(150); } return v; };
fs.rmSync(S, { recursive: true, force: true });
for (const d of [S + '/root/agent', PC + '/docs', PHONE + '/Download', PHONE + '/DCIM/Camera', S + '/shots']) fs.mkdirSync(d, { recursive: true });
require(root + '/scripts/android-web.js').writeWeb(S + '/web');
const procs = []; const run = (c, a, o = {}) => { const p = spawn(c, a, { stdio: 'ignore', ...o }); procs.push(p); return p; };
process.on('exit', () => procs.forEach(p => { try { p.kill(); } catch {} }));

/* the PC */
run('node', [root + '/server/peer-server.js'], { env: { ...process.env, PORT: '9073', HOST: '127.0.0.1' } });
run('Xvfb', [D, '-screen', '0', '1600x900x24']); await sleep(1200);
const xenv = { ...process.env, DISPLAY: D, LC_ALL: 'C.UTF-8', HOME: PC };
run('openbox', [], { env: xenv }); await sleep(500);
const id = String(100000000 + crypto.randomInt(899999999)), salt = crypto.randomBytes(16).toString('hex'), password = 'phone-pass-1';
fs.writeFileSync(S + '/root/agent/access.json', JSON.stringify({ enabled: true, id, banner: false, consent: 'never', lang: 'en', salt, key: crypto.pbkdf2Sync(password, Buffer.from(salt, 'hex'), 150000, 32, 'sha256').toString('hex') }));
const agent = spawn(root + '/node_modules/electron/dist/electron', [root, '--no-sandbox', '--agent'], { env: { ...xenv, SCREENSHARE_EDITION: 'remote', SCREENSHARE_SERVER: '127.0.0.1:9073', SCREENSHARE_LAB_ROOT: S + '/root', SCREENSHARE_LANG: 'en', SCREENSHARE_PC_NAME: 'Test PC' }, stdio: ['ignore', fs.openSync(S + '/agent.txt', 'w'), fs.openSync(S + '/agent.txt', 'a')] });
procs.push(agent);
ok(await until(() => JSON.parse(fs.readFileSync(S + '/root/status.json', 'utf8')).state === 'online', 40000), 'the PC is online');
// what happens on the PC: a window that notes each mouse event, and a terminal that writes what is typed to a file
fs.writeFileSync(S + '/ev.py', `
import sys
from Xlib import X, display
d = display.Display(); s = d.screen()
w = s.root.create_window(800, 0, 800, 900, 0, s.root_depth, background_pixel=0x335577, override_redirect=1, event_mask=X.ButtonPressMask | X.ButtonReleaseMask | X.PointerMotionMask)
w.map(); d.flush()
f = open(sys.argv[1], 'a', buffering=1)
while True:
    e = d.next_event()
    if e.type == X.ButtonPress: f.write('down %d %d %d %d\\n' % (e.detail, e.root_x, e.root_y, e.state & 0x4d))
    elif e.type == X.ButtonRelease: f.write('up %d %d %d %d\\n' % (e.detail, e.root_x, e.root_y, e.state & 0x4d))
    elif e.type == X.MotionNotify: f.write('move 0 %d %d %d\\n' % (e.root_x, e.root_y, e.state & 0x100))
`);
run('python3', [S + '/ev.py', S + '/ev.txt'], { env: xenv });
run('xterm', ['-u8', '-geometry', '90x40+0+0', '-e', 'sh', '-c', `cat > ${S}/typed.txt`], { env: xenv });
fs.writeFileSync(PC + '/docs/relatório.txt', 'do PC '.repeat(100000)); fs.mkdirSync(PC + '/docs/pasta/sub', { recursive: true }); fs.writeFileSync(PC + '/docs/pasta/sub/a.txt', 'a');
const events = () => (fs.existsSync(S + '/ev.txt') ? fs.readFileSync(S + '/ev.txt', 'utf8').trim().split('\n').filter(Boolean).map(l => { const [k, b, x, y, st] = l.split(' '); return { k, b: +b, x: +x, y: +y, st: +st }; }) : []);
const clearEvents = () => fs.truncateSync(S + '/ev.txt', 0);
const buttons = () => events().filter(e => e.k !== 'move').map(e => e.k + e.b).join(' ');
const typed = () => fs.readFileSync(S + '/typed.txt', 'utf8');

/* the phone: a stand-in for android/src */
const st = { store: null, session: null, log: [], clip: [], service: [], opened: [], handles: new Map(), n: 1, access: true };
const inPhone = p => { const r = path.resolve(p); if (!r.startsWith(PHONE)) throw new Error('outside the phone: ' + p); return r; };
const freeName = (dir, n) => { const e = path.extname(n), b = n.slice(0, n.length - e.length); let x = n; for (let i = 2; fs.existsSync(path.join(dir, x)); i++) x = `${b} (${i})${e}`; return x; };
const native = {
  info: () => ({ version: '9.9.9', device: 'Test Phone', locale: 'en-US', feedbackUrl: 'https://example.com' }),
  storeGet: () => (st.store ? JSON.parse(st.store) : null), storeSet: s => { st.store = s; },
  encrypt: s => 'E' + Buffer.from(s).toString('hex'), decrypt: s => Buffer.from(s.slice(1), 'hex').toString(),
  setSession: s => { st.session = JSON.parse(s); }, getSession: () => st.session,
  log: m => { st.log.push(m); }, insets: () => null, keyboard: on => { st.kb = on; }, haptic: () => { st.haptics = (st.haptics || 0) + 1; }, rotate: () => null,
  session: (on, title) => { st.service.push([on, title]); }, clipWatch: on => { st.watch = on; }, clipSet: s => { st.clip.push(s); },
  updateGet: () => ({ state: 'none' }), updateCheck: () => ({ ok: true, upd: { state: 'available', version: '10.0.0' } }), updateInstall: () => null, updateDismiss: () => ({ state: 'none' }), openUrl: () => null,
  fsIsDir: p => fs.existsSync(p) && fs.statSync(p).isDirectory(), fsPlaces: () => ({ home: PHONE, downloads: PHONE + '/Download', camera: PHONE + '/DCIM/Camera' }), fsDownloads: () => { fs.mkdirSync(PHONE + '/Download/SC-Remote', { recursive: true }); return PHONE + '/Download/SC-Remote'; },
  fsList: p => { const d = inPhone(p || PHONE); return { path: d, parent: d === PHONE ? null : path.dirname(d), sep: '/', home: PHONE, needAccess: !st.access, entries: fs.readdirSync(d).map(n => { const s = fs.statSync(path.join(d, n)); return { name: n, dir: s.isDirectory(), size: s.size, mtime: s.mtimeMs }; }) }; },
  fsOpenRead: p => { const fd = fs.openSync(inPhone(p), 'r'); st.handles.set(st.n, fd); return { handle: st.n++, size: fs.fstatSync(fd).size, name: path.basename(p) }; },
  fsOpenWrite: (d, n) => { const p = path.join(inPhone(d), freeName(d, n)); st.handles.set(st.n, fs.openSync(p, 'wx')); return { handle: st.n++, path: p }; },
  fsOpenWriteRel: (d, r) => { const p = inPhone(path.join(d, r)); fs.mkdirSync(path.dirname(p), { recursive: true }); st.handles.set(st.n, fs.openSync(p, 'w')); return { handle: st.n++, path: p }; },
  fsWrite: (h, b) => { fs.writeSync(st.handles.get(h), Buffer.from(b, 'base64')); }, fsClose: (h, rm) => { fs.closeSync(st.handles.get(h)); st.handles.delete(h); if (rm) fs.rmSync(rm); },
  fsUnique: (d, l) => JSON.parse(l).map(n => freeName(d, n)), fsMkdirRel: (d, r) => { fs.mkdirSync(path.join(inPhone(d), r), { recursive: true }); }, fsOpen: p => { st.opened.push(p); },
  fsWalk: l => { const items = []; let total = 0; const add = (a, rel) => { const s = fs.statSync(a); if (s.isDirectory()) { items.push({ path: a, rel, dir: true, size: 0 }); for (const n of fs.readdirSync(a)) add(a + '/' + n, rel + '/' + n); } else { items.push({ path: a, rel, dir: false, size: s.size }); total += s.size; } }; const L = JSON.parse(l); L.forEach(p => add(inPhone(p), path.basename(p))); return { items, total, roots: L.map(p => path.basename(p)) }; },
  askFileAccess: () => { st.asked = true; },
};
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__fs/read') { const b = Buffer.alloc(+u.searchParams.get('len')); const n = fs.readSync(st.handles.get(+u.searchParams.get('h')), b, 0, b.length, +u.searchParams.get('off')); res.end(b.subarray(0, n)); return; }
  const f = path.join(S, 'web', path.basename(u.pathname)); if (!fs.existsSync(f)) { res.statusCode = 404; res.end(); return; }
  res.setHeader('content-type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] || 'text/plain'); res.end(fs.readFileSync(f));
}).listen(0); const port = server.address().port;

const browser = await pw.chromium.launch({ args: ['--no-sandbox'], ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
page.on('pageerror', e => { bad++; console.log('FAIL page error: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')); });
page.on('console', m => { if (m.type() === 'error') console.log('  console: ' + m.text()); });
await page.exposeBinding('__native', async (_s, m, args) => { if (!native[m]) throw new Error('no native ' + m); return native[m](...JSON.parse(args)); });
await page.addInitScript(() => { window.SCNative = { post: (id, m, a) => { window.__native(m, a).then(v => window.__sc.reply(id, true, v), e => window.__sc.reply(id, false, String(e.message || e).replace(/^.*?Error: /, ''))); } }; });
const shot = n => page.screenshot({ path: `${S}/shots/${n}.png` });

/* fingers */
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i })) });
const tap = async (x, y, ms = 50) => { await touch('touchStart', [[x, y]]); await sleep(ms); await touch('touchEnd', []); };
const drag = async (from, to, { steps = 12, wait = 16, hold = 0, end = true } = {}) => {      // from/to: one point per finger
  await touch('touchStart', from.slice(0, 1)); if (from.length > 1) await touch('touchStart', from);
  if (hold) await sleep(hold);
  for (let i = 1; i <= steps; i++) { await touch('touchMove', from.map(([x, y], n) => [x + (to[n][0] - x) * i / steps, y + (to[n][1] - y) * i / steps])); await sleep(wait); }
  if (end) await touch('touchEnd', []);
};

/* ---- the list of PCs and signing in ---- */
await page.goto(`http://localhost:${port}/home.html?server=127.0.0.1:9073`); await page.waitForSelector('body[data-ready]');
await shot('01-home');
await page.fill('#cid', id); ok((await page.inputValue('#cid')) === id.replace(/(\d{3})(?=\d)/g, '$1 '), 'the ID is grouped as it is typed');
await page.click('#connect'); ok(/password/i.test(await page.textContent('#cmsg')), 'no password: says so');
await page.fill('#cpw', 'wrong-one'); await page.fill('#cname', 'Lab'); await page.click('#connect');
const video = () => page.evaluate(() => { const v = document.getElementById('screen'); return !!v && v.videoWidth === 1600 && document.getElementById('overlay').classList.contains('hidden'); });
ok(await until(() => page.evaluate(() => !document.getElementById('retryBox').classList.contains('hidden')), 30000), 'wrong password: asked again');
await shot('02-wrong-password');
await page.fill('#pw', password); await page.click('#retry');
ok(await until(video, 40000), 'connected, and the picture is showing');
ok(st.store && /E[0-9a-f]+/.test(JSON.parse(st.store).saved[0].pw) && !st.store.includes(password), 'the PC is saved, its password encrypted');
ok(await until(() => page.$('#thelp')), 'the gestures are shown the first time'); await shot('03-gestures');
await page.tap('#thelp .tbox > button');
ok(await until(() => st.service.at(-1)[0] === true && st.service.at(-1)[1] === 'Connected to Lab', 3000), 'the app is told a session is on');
await until(() => page.evaluate(() => document.getElementById('tcur').style.display === 'block')); await shot('04-portrait');

/* ---- trackpad ---- */
const pointer = () => page.evaluate(() => { const m = document.getElementById('tcur').style.transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px/); return [+m[1], +m[2]]; });
const at = () => execSync(`xdotool getmouselocation --shell`, { env: xenv }).toString().match(/\d+/g).slice(0, 2).map(Number);
const p0 = await pointer(); await drag([[200, 700]], [[260, 680]]); const p1 = await pointer(); await sleep(200);
ok(p1[0] > p0[0] + 20 && p1[1] < p0[1], `one finger moves the pointer (${p0} → ${p1})`);
const [ax, ay] = at(), want = await page.evaluate(() => { const r = document.getElementById('screen').getBoundingClientRect(), m = document.getElementById('tcur').style.transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px/); return [(+m[1] - r.left) / r.width * 1600, (+m[2] - r.top) / r.height * 900]; });
ok(Math.abs(ax - want[0]) < 4 && Math.abs(ay - want[1]) < 4, `and it is there on the PC too (${ax},${ay}; drawn at ${want.map(Math.round)})`);
clearEvents(); await tap(200, 700); await sleep(500); ok(buttons() === 'down1 up1', 'tap: click (' + buttons() + ')');
clearEvents(); await tap(200, 700); await sleep(70); await tap(200, 700); await sleep(500); ok(buttons() === 'down1 up1 down1 up1', 'two taps: double-click (' + buttons() + ')');
clearEvents(); await tap(200, 700, 600); await sleep(300); ok(buttons() === 'down3 up3' && st.haptics === 1, 'hold and lift: right-click (' + buttons() + ')');
clearEvents(); await touch('touchStart', [[150, 700]]); await touch('touchStart', [[150, 700], [230, 700]]); await sleep(60); await touch('touchEnd', []); await sleep(300); ok(buttons() === 'down3 up3', 'two fingers tap: right-click (' + buttons() + ')');
clearEvents(); await drag([[200, 700]], [[250, 720]], { hold: 600 }); await sleep(300);
{ const e = events(), d = e.findIndex(x => x.k === 'down'), u = e.findIndex(x => x.k === 'up'); ok(buttons() === 'down1 up1' && u - d > 3 && e[u].x > e[d].x + 60, `hold and drag: drags (${buttons()}, ${e[u] && e[u].x - e[d].x} px)`); }
clearEvents(); await tap(200, 700); await sleep(60); await drag([[200, 700]], [[150, 700]]); await sleep(300);
{ const e = events(), d = e.findIndex(x => x.k === 'down'), u = e.findIndex(x => x.k === 'up'); ok(buttons() === 'down1 up1' && e[u].x < e[d].x - 60, `tap, then drag: drags, with one press (${buttons()})`); }
clearEvents(); await drag([[150, 750], [230, 750]], [[150, 600], [230, 600]]); await sleep(300); ok(/^(down5 up5 ?){3,}$/.test(buttons()), `two fingers up: scrolls down (${(buttons().match(/down5/g) || []).length} notches)`);
clearEvents(); await drag([[150, 600], [230, 600]], [[150, 700], [230, 700]]); await sleep(300); ok(/^(down4 up4 ?){2,}$/.test(buttons()), 'two fingers down: scrolls up');
const scaleOf = () => page.evaluate(() => +document.getElementById('screen').style.transform.match(/scale\(([\d.]+)/)[1]);
clearEvents(); await drag([[180, 450], [230, 450]], [[80, 450], [330, 450]]); const z = await scaleOf(); ok(z > 2.5 && buttons() === '', `pinch: zooms in (${z.toFixed(1)}×), without clicking`);
await shot('05-zoomed');
await drag([[200, 700]], [[330, 700]], { steps: 30 });
{ const [x] = await pointer(), left = await page.evaluate(() => document.getElementById('screen').getBoundingClientRect().left); ok(x < 412 - 40 && x > 200 && left < -420, `zoomed in: the picture follows the pointer (${[x, left].map(Math.round)})`); }

/* ---- keyboard ---- */
await page.evaluate(() => { document.getElementById('tMenu').click(); }); await sleep(300); await shot('06-menu');
await page.evaluate(() => { [...document.querySelectorAll('.tacts button')].find(b => /Fit/.test(b.textContent)).click(); });
ok(await scaleOf() === 1, 'Fit to screen');
execSync('xdotool mousemove 300 300', { env: xenv });
for (let i = 0; i < 5; i++) await drag([[300, 700]], [[180, 700]]);          // over to the terminal, on the left
await tap(200, 700); await sleep(300);
await page.tap('#tKbd'); await page.evaluate(() => window.__sc.event('insets', { top: 0, bottom: 0, left: 0, right: 0, ime: 320 })); await sleep(300);
ok(st.kb === true && await page.evaluate(() => document.activeElement.id) === 'tkb', 'the keyboard opens'); await shot('07-keyboard');
const ime = t => cdp.send('Input.insertText', { text: t });
const compose = async (...steps) => { for (const s of steps) { await cdp.send('Input.imeSetComposition', { text: s, selectionStart: s.length, selectionEnd: s.length }); await sleep(30); } };
await ime('o'); await ime('i'); await ime(' ');
await compose('v', 'vo', 'voce', 'você'); await ime('você'); await ime(' ');                    // word being written, then corrected
await ime('ação 😀 {x}'); await ime('\n');
ok(await until(() => typed() === 'oi você ação 😀 {x}\n', 6000), 'typed text arrives as written: ' + JSON.stringify(typed()));
await ime('abc'); await page.keyboard.press('Backspace'); await sleep(50);
await page.evaluate(() => { const k = document.getElementById('tkb'); k.value = k.value.slice(0, -2); k.dispatchEvent(new Event('input')); });
await ime('Z\n'); ok(await until(() => typed().endsWith('{x}\nZ\n'), 6000), 'Backspace deletes: ' + JSON.stringify(typed().slice(-8)));
const key = l => page.evaluate(x => { [...document.querySelectorAll('#tkeys button')].find(b => b.textContent === x).click(); }, l);
await ime('lost'); await key('Ctrl'); ok(await page.evaluate(() => document.querySelector('#tkeys .once').textContent) === 'Ctrl', 'Ctrl stays on for the next key'); await ime('u'); await ime('kept\n');
ok(await until(() => typed().endsWith('Z\nkept\n'), 6000), 'Ctrl + U clears the line, and Ctrl is off again: ' + JSON.stringify(typed().slice(-8)));
clearEvents(); await key('Ctrl'); 
for (let i = 0; i < 6; i++) await drag([[150, 500]], [[330, 500]]);
clearEvents(); await tap(200, 500); await sleep(400); { const e = events().filter(x => x.k !== 'move'); ok(e.length && (e[0].st & 4) === 4, 'Ctrl + tap: click with Ctrl held'); }
await page.evaluate(() => window.__sc.event('insets', { top: 0, bottom: 0, left: 0, right: 0, ime: 0 })); await sleep(100);
ok(await page.evaluate(() => !document.body.classList.contains('kbd')), 'closing the keyboard with the phone\'s button puts the key row away');

/* ---- as a touch screen ---- */
await page.evaluate(() => { const s = [...document.querySelectorAll('.tfield select')].find(x => [...x.options].some(o => o.value === 'touch')); s.value = 'touch'; s.onchange(); });
const spot = await page.evaluate(() => { const r = document.getElementById('screen').getBoundingClientRect(); return [r.left + r.width * 0.75, r.top + r.height * 0.5]; });
clearEvents(); await tap(...spot); await sleep(300); { const e = events().find(x => x.k === 'down'); ok(e && Math.abs(e.x - 1200) < 8 && Math.abs(e.y - 450) < 8, `touch mode: a tap clicks there (${e && [e.x, e.y]})`); }
clearEvents(); await tap(...spot, 600); await sleep(300); ok(buttons() === 'down3 up3', 'touch mode: hold and lift: right-click');
clearEvents(); await drag([[spot[0], spot[1] + 30]], [[spot[0], spot[1] - 60]]); await sleep(300); ok(/^(down5 up5 ?)+$/.test(buttons()), 'touch mode: dragging scrolls (' + buttons().slice(0, 23) + ')');

/* ---- landscape ---- */
await page.setViewportSize({ width: 915, height: 412 }); await sleep(400);
{ const r = await page.evaluate(() => { const b = document.getElementById('screen').getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map(Math.round); }); ok(r[3] === 412 && Math.abs(r[0] - (915 - r[2]) / 2) <= 1, 'landscape: the picture fills the height, centred (' + r + ')'); }
await shot('08-landscape'); await page.evaluate(() => document.getElementById('tMenu').click()); await sleep(300); await shot('09-landscape-menu'); await page.evaluate(() => window.__sc.back());
await page.setViewportSize({ width: 412, height: 915 }); await sleep(300);

/* ---- clipboard ---- */
execSync(`printf 'texto do PC' | timeout 60 xclip -selection clipboard -i &`, { env: xenv, shell: '/bin/bash', stdio: 'ignore' });
ok(await until(() => st.clip.includes('texto do PC'), 8000), 'text copied on the PC reaches the phone');
await page.evaluate(() => window.__sc.event('clip', 'do celular é'));
ok(await until(() => execSync('timeout 2 xclip -selection clipboard -o', { env: xenv }).toString() === 'do celular é', 8000), 'text copied on the phone reaches the PC');

/* ---- files ---- */
await page.evaluate(() => { document.getElementById('tMenu').click(); }); await sleep(250); await page.tap('#filesBtn');
const entries = () => page.$$eval('#list .ent .n', l => l.map(x => x.textContent.slice(3).trim()));
ok(await until(async () => (await entries()).includes('docs'), 15000), 'the PC\'s files are listed');
await shot('10-files');
await page.evaluate(() => openDir(remoteView.path + '/docs')); await until(async () => (await entries()).includes('relatório.txt'));
await page.locator('#list .ent', { hasText: 'relatório.txt' }).tap();
ok(await until(() => fs.existsSync(PHONE + '/Download/SC-Remote/relatório.txt') && fs.statSync(PHONE + '/Download/SC-Remote/relatório.txt').size === 600000, 15000), 'a tap downloads a file to Download/SC-Remote');
await until(() => page.$eval('#transfers .tr a', a => a.textContent === 'Show')); await page.locator('#transfers .tr a').first().tap(); await sleep(200); ok(st.opened[0] && st.opened[0].endsWith('relatório.txt'), 'Show opens it');
await page.locator('#list .ent', { hasText: 'pasta' }).locator('.go').tap();
ok(await until(() => fs.existsSync(PHONE + '/Download/SC-Remote/pasta/sub/a.txt'), 15000), 'a whole folder can be downloaded');
const big = crypto.randomBytes(3 * 1024 * 1024 + 123);
await page.setInputFiles('#picker', [{ name: 'foto ção.jpg', mimeType: 'image/jpeg', buffer: big }, { name: 'foto ção.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('two') }]);
ok(await until(() => fs.existsSync(PC + '/docs/foto ção.jpg') && fs.readFileSync(PC + '/docs/foto ção.jpg').equals(big), 20000), 'picked photos are uploaded to the folder open on the PC');
ok(await until(() => fs.existsSync(PC + '/docs/foto ção (2).jpg'), 5000), 'two with the same name are both kept');
fs.writeFileSync(PHONE + '/DCIM/Camera/IMG_1.jpg', 'img'); await page.tap('#tabLocal'); await until(async () => (await entries()).includes('DCIM')); await shot('11-files-phone');
await page.evaluate(() => openLocal(places.camera)); await until(async () => (await entries()).includes('IMG_1.jpg')); await page.locator('#list .ent', { hasText: 'IMG_1.jpg' }).tap();
ok(await until(() => fs.existsSync(PC + '/docs/IMG_1.jpg'), 10000), 'a file of the phone is uploaded from its own tab');
st.access = false; await page.evaluate(() => openLocal('')); await until(() => page.$('.ent.access')); await shot('12-files-access'); await page.tap('.ent.access button'); ok(st.asked, 'without access to the phone\'s files: explains, and asks for it');
await page.evaluate(() => window.__sc.back()); await page.evaluate(() => { document.getElementById('files').classList.add('hidden'); });
execSync(`printf 'copy\\nfile://${PC}/docs/pasta' | timeout 60 xclip -selection clipboard -t x-special/gnome-copied-files -i &`, { env: xenv, shell: '/bin/bash', stdio: 'ignore' });
ok(await until(() => page.$('.act.ask'), 10000), 'files copied on the PC: the phone asks whether to save them'); await shot('13-ask'); await page.locator('.act.ask a').first().tap();
ok(await until(() => fs.existsSync(PHONE + '/Download/SC-Remote/pasta (2)/sub/a.txt'), 10000), 'and saves them');

/* ---- in the background, and leaving ---- */
const frames = () => page.evaluate(async () => { let n = 0; (await call.peerConnection.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') n = r.framesReceived; }); return n; });
const hide = h => page.evaluate(x => { Object.defineProperty(document, 'hidden', { value: x, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, h);
const churn = setInterval(() => { try { execSync(`xdotool mousemove ${900 + Math.floor(Math.random() * 600)} 400`, { env: xenv }); } catch {} }, 60);
await sleep(500); await hide(true); await sleep(1500); const f0 = await frames(); await sleep(2000); const f1 = await frames(); await hide(false); await sleep(2500); const f2 = await frames(); clearInterval(churn);
ok(f1 - f0 <= 1 && f2 > f1 + 3, `in the background the picture is paused, and comes back (${f1 - f0} frames away, ${f2 - f1} after)`);
await page.evaluate(() => window.__sc.back()); ok(await until(() => page.$('#task')), 'Back asks before disconnecting'); await shot('14-leave');
await page.locator('#task button.danger').tap(); ok(await until(() => /home\.html/.test(page.url())), 'and goes back to the list'); await page.waitForSelector('body[data-ready]');
ok(await until(() => JSON.parse(fs.readFileSync(S + '/root/status.json', 'utf8')).state === 'online', 5000) && st.service.at(-1)[0] === false, 'the PC and the app know the session is over');
await shot('15-home-saved');
await page.tap('.pc .go'); ok(await until(video, 30000), 'one tap connects to the saved PC');
await page.evaluate(() => document.getElementById('disc').click()); await until(() => /home\.html/.test(page.url())); await page.waitForSelector('body[data-ready]');
await page.selectOption('#lang', 'pt'); await sleep(500); await page.waitForSelector('body[data-ready]'); await shot('16-home-pt'); ok(/Seus PCs/.test(await page.textContent('main')), 'in Portuguese');
await page.tap('.pc .go'); await until(video, 30000); await page.evaluate(() => document.getElementById('tMenu').click()); await sleep(300); await shot('17-menu-pt');
await page.evaluate(() => document.getElementById('disc').click()); await until(() => /home\.html/.test(page.url())); await page.waitForSelector('body[data-ready]');
await page.tap('.pc .del'); await page.tap('.pc .del'); ok(await until(async () => !(await page.$('.pc'))), 'forgetting a PC');
console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); await browser.close(); process.exit(bad ? 1 : 0);
