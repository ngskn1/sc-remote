// The Android app updating itself from the published release, on an emulator: an old version (a debug build made with
// SC_ANDROID_VERSION=0.0.1) finds the latest release, checks and downloads it and hands it to Android, which asks. The
// old build has another key, so Android must then refuse it. Then the published APK itself is installed and opened.
//   node test/android/update.mjs <old debug apk>
import fs from 'fs'; import { execFileSync } from 'child_process';
const APP = 'io.github.ngskn1.scremote', OUT = process.env.OUT || '/tmp/android-update'; fs.mkdirSync(OUT + '/shots', { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; return c; };
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { try { v = await fn(); if (v) return v; } catch {} await sleep(400); } return v; };
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 1 << 28 }).toString(), sh = c => adb('shell', c);
const shot = n => { try { fs.writeFileSync(`${OUT}/shots/u${n}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 28 })); } catch {} };
sh('settings put global hide_error_dialogs 1');
try { adb('uninstall', APP); } catch {} adb('install', process.argv[2]); sh(`am start -W -n ${APP}/.MainActivity`);
let sock, n = 1; const calls = new Map(), states = [];
const page = await until(async () => { adb('forward', 'tcp:9334', `localabstract:webview_devtools_remote_${sh(`pidof ${APP}`).trim()}`); return (await (await fetch('http://127.0.0.1:9334/json')).json()).find(t => t.type === 'page'); }, 40000);
sock = new WebSocket(page.webSocketDebuggerUrl); await new Promise((a, b) => { sock.onopen = a; sock.onerror = b; }); sock.onmessage = m => { const r = JSON.parse(m.data); if (calls.has(r.id)) { calls.get(r.id)(r); calls.delete(r.id); } };
const js = code => new Promise((res, rej) => { const i = n++; calls.set(i, r => (r.result && !r.result.exceptionDetails ? res(r.result.result.value) : rej(new Error(JSON.stringify(r))))); sock.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: code, awaitPromise: true, returnByValue: true, userGesture: true } })); });
await until(() => js('document.body.dataset.ready'));
ok(await until(() => js(`/available/.test(document.getElementById('updText').textContent)`), 20000), 'an old version shows the notice by itself: ' + await js(`document.getElementById('updText').textContent`)); shot('1-notice');
await js(`document.getElementById('updBtn').click()`); ok(await until(() => js(`/permission/.test(document.getElementById('updText').textContent)`), 5000), 'first it explains the permission to install apps'); shot('2-permission');
sh(`appops set ${APP} REQUEST_INSTALL_PACKAGES allow`); await js(`document.getElementById('updBtn').click()`);
const ui = () => { sh('uiautomator dump /sdcard/ui.xml >/dev/null 2>&1'); return sh('cat /sdcard/ui.xml'); };
const button = await until(() => { const m = ui().match(/text="(Update|UPDATE|Install|INSTALL)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/); return m && [m[1], (+m[2] + +m[4]) / 2, (+m[3] + +m[5]) / 2]; }, 60000);
ok(!!button, 'downloaded and checked; Android asks to confirm: ' + (button && button[0])); shot('3-android-asks');
if (button) { sh(`input tap ${button[1]} ${button[2]}`); await sleep(6000); shot('4-refused'); ui().includes('text="OK"') && sh('input keyevent 4'); await sleep(1500); sh(`am start -n ${APP}/.MainActivity`);
  ok(await until(() => js(`/failed/.test(document.getElementById('updText').textContent)`), 10000), 'an update signed with another key is refused, and the app says so: ' + await js(`document.getElementById('updText').textContent`)); }
// the published APK
const rel = await (await fetch('https://api.github.com/repos/ngskn1/sc-remote/releases/latest', { headers: process.env.GH_TOKEN ? { authorization: 'Bearer ' + process.env.GH_TOKEN } : {} })).json(), a = rel.assets.find(x => x.name.endsWith('.apk'));
fs.writeFileSync(OUT + '/published.apk', Buffer.from(await (await fetch(a.browser_download_url)).arrayBuffer()));
adb('uninstall', APP); console.log(adb('install', OUT + '/published.apk').trim()); sh('logcat -c'); sh(`am start -W -n ${APP}/.MainActivity`); await sleep(5000); shot('5-published');
// (it can't be inspected like a debug build: it is in front, with its version, and the screenshot shows the page)
ok(new RegExp('ResumedActivity.*' + APP).test(sh('dumpsys activity activities')) && sh(`dumpsys package ${APP}`).includes('versionName=' + rel.tag_name.slice(1)), `the published ${a.name} installs and opens`);
ok(!adb('logcat', '-d', '-b', 'crash').includes(APP), 'no crashes');
console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); process.exit(bad ? 1 : 0);
