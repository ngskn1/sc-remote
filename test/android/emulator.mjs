// The real app on an Android emulator (or a phone with USB debugging), controlling a Linux PC that runs the agent on
// this machine: touches, typing and Android's own buttons go in through adb. .github/workflows/android-test.yml
//   node test/android/emulator.mjs dist-remote/SC-Remote-debug.apk
import fs from 'fs'; import path from 'path'; import crypto from 'crypto'; import { spawn, execFileSync } from 'child_process'; import { fileURLToPath } from 'url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), APK = process.argv[2];
const S = process.env.OUT || '/tmp/android-emulator', PC = S + '/pc', D = ':94', APP = 'io.github.ngskn1.scremote';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; return c; };
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { try { v = await fn(); if (v) return v; } catch {} await sleep(300); } return v; };
fs.rmSync(S, { recursive: true, force: true }); for (const d of [S + '/root/agent', PC + '/docs', S + '/shots']) fs.mkdirSync(d, { recursive: true });
const procs = []; const run = (c, a, o = {}) => { const p = spawn(c, a, { stdio: 'ignore', ...o }); procs.push(p); return p; };
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 1 << 28 }).toString(), sh = c => adb('shell', c);
const shot = n => { try { fs.writeFileSync(`${S}/shots/${n}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 28 })); } catch {} };
const finish = () => { shot('99-end'); try { fs.writeFileSync(S + '/logcat.txt', adb('logcat', '-d')); } catch {} console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); procs.forEach(p => { try { p.kill(); } catch {} }); process.exit(bad ? 1 : 0); };
setTimeout(() => { console.log('FAIL out of time'); bad++; finish(); }, 12 * 60 * 1000).unref();
process.on('unhandledRejection', e => { console.log('FAIL ' + (e.stack || e)); bad++; finish(); });

/* the PC */
run('Xvfb', [D, '-screen', '0', '1600x900x24']); await sleep(1500);
const xenv = { ...process.env, DISPLAY: D, LC_ALL: 'C.UTF-8', HOME: PC };
run('openbox', [], { env: xenv }); await sleep(500);
const id = String(100000000 + crypto.randomInt(899999999)), salt = crypto.randomBytes(16).toString('hex'), password = 'phone' + crypto.randomBytes(5).toString('hex');
fs.writeFileSync(S + '/root/agent/access.json', JSON.stringify({ enabled: true, id, banner: false, consent: 'never', lang: 'en', salt, key: crypto.pbkdf2Sync(password, Buffer.from(salt, 'hex'), 150000, 32, 'sha256').toString('hex') }));
run(root + '/node_modules/electron/dist/electron', [root, '--no-sandbox', '--agent'], { env: { ...xenv, SCREENSHARE_EDITION: 'remote', SCREENSHARE_LAB_ROOT: S + '/root', SCREENSHARE_LANG: 'en', SCREENSHARE_PC_NAME: 'Test PC' }, stdio: ['ignore', fs.openSync(S + '/agent.txt', 'w'), fs.openSync(S + '/agent.txt', 'a')] });
const status = () => JSON.parse(fs.readFileSync(S + '/root/status.json', 'utf8')).state;
ok(await until(() => status() === 'online', 60000), 'the PC is online');
fs.writeFileSync(S + '/ev.py', `
import sys
from Xlib import X, display
d = display.Display(); s = d.screen()
w = s.root.create_window(800, 0, 800, 900, 0, s.root_depth, background_pixel=0x335577, override_redirect=1, event_mask=X.ButtonPressMask | X.ButtonReleaseMask)
w.map(); d.flush(); f = open(sys.argv[1], 'a', buffering=1)
while True:
    e = d.next_event()
    if e.type in (X.ButtonPress, X.ButtonRelease): f.write('%s%d\\n' % ('down' if e.type == X.ButtonPress else 'up', e.detail))
`);
run('python3', [S + '/ev.py', S + '/ev.txt'], { env: xenv }); run('xterm', ['-u8', '-geometry', '90x40+0+0', '-e', 'sh', '-c', `cat > ${S}/typed.txt`], { env: xenv });
const events = () => (fs.existsSync(S + '/ev.txt') ? fs.readFileSync(S + '/ev.txt', 'utf8').trim().split('\n').join(' ') : ''), clearEvents = () => fs.writeFileSync(S + '/ev.txt', '');
const typed = () => fs.readFileSync(S + '/typed.txt', 'utf8');
const doc = crypto.randomBytes(2 * 1024 * 1024 + 77); fs.writeFileSync(PC + '/docs/dados ção.bin', doc);

/* the phone */
adb('wait-for-device'); sh('input keyevent 82'); sh('settings put global hide_error_dialogs 1'); sh('settings put secure show_ime_with_hard_keyboard 1'); sh('settings put secure immersive_mode_confirmations confirmed'); sh('settings put global device_name "Test Phone"');
sh('logcat -c'); try { adb('uninstall', APP); } catch {}
console.log(adb('install', '-r', APK).trim()); sh(`pm grant ${APP} android.permission.POST_NOTIFICATIONS || true`);
console.log('Android ' + sh('getprop ro.build.version.release').trim() + ', WebView ' + (sh('dumpsys package com.google.android.webview').match(/versionName=(\S+)/) || [])[1]);
sh(`am start -W -n ${APP}/.MainActivity`);
// the page inside the app, through the WebView's debugging port (debug builds only)
let sock = null, n = 1; const calls = new Map();
async function attach() {
  const list = await until(async () => {
    const pid = sh(`pidof ${APP}`).trim(); if (!pid) return null;
    adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
    const l = await (await fetch('http://127.0.0.1:9333/json')).json(); return l.find(t => t.type === 'page');
  }, 40000);
  if (!list) throw new Error('the app\'s page did not open');
  if (sock) sock.close();
  sock = new WebSocket(list.webSocketDebuggerUrl); await new Promise((a, b) => { sock.onopen = a; sock.onerror = b; });
  sock.onmessage = m => { const r = JSON.parse(m.data); if (calls.has(r.id)) { calls.get(r.id)(r); calls.delete(r.id); } };
}
const js = code => new Promise((res, rej) => { const i = n++; calls.set(i, r => (r.result && !r.result.exceptionDetails ? res(r.result.result.value) : rej(new Error(JSON.stringify(r.error || r.result.exceptionDetails))))); sock.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: code, awaitPromise: true, returnByValue: true, userGesture: true } })); });
const screen = async () => js('({ w: innerWidth, h: innerHeight, d: devicePixelRatio })');
const tapAt = async (x, y) => { const { d } = await screen(); sh(`input tap ${Math.round(x * d)} ${Math.round(y * d)}`); };
const tapOn = async sel => { const p = await js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); await tapAt(...p); };
const swipe = async (x1, y1, x2, y2, ms = 300) => { const { d } = await screen(); sh(`input swipe ${[x1, y1, x2, y2].map(v => Math.round(v * d)).join(' ')} ${ms}`); };
const page = p => until(() => js(`location.pathname === '/${p}.html' && document.readyState === 'complete'`), 20000);
await attach(); ok(await until(() => js('document.body.dataset.ready')), 'the app opens'); await sleep(800); shot('01-home');
ok((await js('window.isSecureContext')) === true && (await js('getComputedStyle(document.documentElement).getPropertyValue("--top")')) !== '0px', 'the page leaves room for the status bar');

await tapOn('#cid'); await sleep(1500); sh(`input text ${id}`); shot('02-keyboard-home');
ok(await until(() => js('parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ime")) > 100'), 5000), 'and for the keyboard');
await js(`document.getElementById('cpw').focus()`); await sleep(500); sh(`input text ${password}`); await sleep(300);
await js(`document.getElementById('cname').value = 'Lab'`); await js(`document.getElementById('connect').click()`);
const video = () => js(`document.getElementById('screen').videoWidth === 1600 && document.getElementById('overlay').classList.contains('hidden')`);
await page('session'); const seen = await until(video, 60000);
if (!ok(seen, 'connected, and the picture is showing')) { console.log('overlay: ' + await js(`document.getElementById('omsg').textContent`).catch(() => '')); finish(); }
await sleep(1500); shot('03-gestures'); await tapOn('#thelp .tbox > button'); await sleep(500); shot('04-connected');
ok(status() === 'connected' && /Test Phone/.test(fs.readFileSync(S + '/root/history.json', 'utf8')), 'the PC\'s history shows the phone\'s name');
ok(/isForeground=true/.test(sh(`dumpsys activity services ${APP}`)), 'a notification keeps the session going');

/* fingers */
const { w, h } = await screen(), low = h * 0.8;
await swipe(w * 0.3, low, w * 0.6, low, 400); await sleep(400);
clearEvents(); await tapAt(w * 0.5, low); await sleep(900); ok(events() === 'down1 up1', 'tap: click (' + events() + ')');
clearEvents(); await swipe(w * 0.5, low, w * 0.5, low, 900); await sleep(500); ok(events() === 'down3 up3', 'hold and lift: right-click (' + events() + ')');
for (let i = 0; i < 4; i++) await swipe(w * 0.8, low, w * 0.2, low, 300);
await tapAt(w * 0.5, low); await sleep(600);

/* keyboard */
await tapOn('#tKbd'); ok(await until(() => js('parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ime")) > 100'), 8000), 'the phone\'s keyboard opens over the picture'); await sleep(800); shot('05-keyboard');
sh('input text ola'); await sleep(700); await tapOn('#tkeys button[data-code="Tab"]'); await sleep(500);
sh('input keyevent 66'); ok(await until(() => typed() === 'ola\t\n', 8000), 'typing and keys arrive in order: ' + JSON.stringify(typed()));
{ // the letters of Android's own keyboard, tapped where they are: q w e on its first row of letters
  const ime = await js('parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ime"))'), before = typed().length;
  for (const k of [0, 1, 2]) { await tapAt(w * (0.05 + 0.1 * k), h - ime + ime * 0.27); await sleep(250); }
  sh('input keyevent 66'); const got = await until(() => typed().length > before + 1 && typed().slice(before), 8000); shot('06-typed'); ok(got && /\n$/.test(got) && got.trim().length >= 2, 'tapping the on-screen keyboard types on the PC: ' + JSON.stringify(got));
}
sh('input keyevent 4'); ok(await until(() => js(`!document.body.classList.contains('kbd')`), 5000), 'Back closes the keyboard and the key row'); await sleep(500);

/* rotating */
await js('R.phone.rotate()'); ok(await until(() => js('innerWidth > innerHeight'), 8000), 'Rotate'); await sleep(1500); shot('07-landscape');
{ const r = await js('(() => { const b = document.getElementById("screen").getBoundingClientRect(); return [b.top, b.height, innerHeight]; })()'); ok(r[1] > r[2] * 0.85, 'landscape: the picture uses the height (' + r.map(Math.round) + ')'); }
await js('R.phone.rotate()'); await until(() => js('innerWidth < innerHeight'), 8000); await sleep(1000);

/* clipboard, through Android's clipboard */
await js(`$('tMenu').click()`); await sleep(400); shot('08-menu'); await js(`$('filesBtn').click()`); const names = () => js(`[...document.querySelectorAll('#list .ent .n')].map(x => x.textContent.slice(3).trim()).join('|')`);
ok(await until(async () => (await names()).includes('docs'), 20000), 'the PC\'s files are listed');
const xclip = t => run('bash', ['-c', `printf '%s' '${t}' | timeout 60 xclip -selection clipboard -i`], { env: xenv });
xclip('texto do PC'); await sleep(3500);
const pasted = await until(async () => {
  await js(`$('path').focus(); $('path').select()`); await sleep(300); sh('input keycombination 113 50');
  return until(async () => (await js(`$('path').value`)) === 'texto do PC', 3000);
}, 20000);
ok(pasted, 'text copied on the PC can be pasted on the phone: ' + JSON.stringify(await js(`$('path').value`)));
await js(`$('path').value = 'do celular 123'; $('path').focus(); $('path').select(); document.execCommand('copy')`);
ok(await until(() => execFileSync('timeout', ['2', 'xclip', '-selection', 'clipboard', '-o'], { env: xenv }).toString() === 'do celular 123', 8000), 'text copied on the phone can be pasted on the PC');
sh('input keyevent 4'); await sleep(800);

/* files */
await js(`openDir(home + '/docs')`); await until(async () => (await names()).includes('dados')); shot('09-files');
await tapOn('#list .ent .go'); ok(await until(() => +sh(`stat -c %s "/sdcard/Download/SC-Remote/dados ção.bin" 2>/dev/null || echo 0`) === doc.length, 20000), 'downloads to Download/SC-Remote');
await sleep(500); const sum = sh(`sha256sum "/sdcard/Download/SC-Remote/dados ção.bin"`).slice(0, 64); ok(sum === crypto.createHash('sha256').update(doc).digest('hex'), 'and the file is the same');
await js(`showTab('local')`); await js(`openLocal(dlDir)`); await until(async () => (await names()).includes('dados')); shot('10-files-phone'); await js(`openLocal('')`); await sleep(700); shot('11-files-access'); ok(await js(`!!document.querySelector('.ent.access')`), 'the phone\'s folders: offers to ask for access'); await js(`openLocal(dlDir)`); await sleep(600);
fs.renameSync(PC + '/docs/dados ção.bin', PC + '/original.bin'); await tapOn('#list .ent .go'); ok(await until(() => fs.readFileSync(PC + '/docs/dados ção.bin').equals(doc), 20000), 'uploads it back');
await js(`$('files').classList.add('hidden')`);

/* in the background */
sh('input keyevent 3'); await sleep(25000); ok(status() === 'connected', 'still connected after 25 s in the background'); shot('12-away');
sh(`am start -n ${APP}/.MainActivity`); await sleep(2500); ok(await video() && status() === 'connected', 'and there on coming back');
clearEvents(); await swipe(w * 0.2, low, w * 0.8, low, 300); await swipe(w * 0.2, low, w * 0.8, low, 300); await tapAt(w * 0.5, low); await sleep(900); ok(events() === 'down1 up1', 'and still controls the PC');

/* leaving, and coming back with the saved password */
sh('input keyevent 4'); ok(await until(() => js(`!!document.getElementById('task')`), 5000), 'Back asks before disconnecting'); await sleep(300); shot('13-leave'); await tapOn('#task button.danger'); ok(await page('home'), 'and goes back to the list');
ok(await until(() => status() === 'online', 6000), 'the PC knows right away'); ok(await until(() => !/isForeground=true/.test(sh(`dumpsys activity services ${APP}`)), 8000), 'the notification is gone');
const stored = sh(`run-as ${APP} cat shared_prefs/sc.xml`); ok(/Lab/.test(stored) && !stored.includes(password), 'the saved password is encrypted');
sh(`am force-stop ${APP}`); sh(`am start -W -n ${APP}/.MainActivity`); await attach(); await until(() => js('document.body.dataset.ready')); await sleep(500); shot('14-saved');
await tapOn('.pc .go'); await page('session'); ok(await until(video, 60000), 'after a restart, one tap connects with the saved password');
await js(`$('disc').click()`); await page('home'); await until(() => js('document.body.dataset.ready'));
const upd = await js('R.updateCheck()'); ok(upd.ok, 'checks for updates (the signature of the published manifest is right): ' + JSON.stringify(upd.upd));
const crashes = adb('logcat', '-d', '-b', 'crash'); ok(!crashes.includes(APP), 'no crashes' + (crashes.includes(APP) ? '\n' + crashes.slice(0, 3000) : ''));
finish();
