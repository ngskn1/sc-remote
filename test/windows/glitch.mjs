// One-frame glitches in the picture (GitHub Actions, windows-glitch.yml): SC-Remote installed with its service, a second
// copy of the app on the same PC connects. On top of everything, a window shows a "desktop" (magenta stripes), then
// covers it with grey and moves a green square. Every frame the app receives is checked: a correct picture never
// shows magenta after that, nor two squares. (Same PC: no network loss, so what shows up comes from capture/encoding.)
import { _electron as electron } from 'playwright';
import fs from 'fs'; import path from 'path'; import crypto from 'crypto'; import { execFileSync } from 'child_process';

const OUT = path.resolve('test-output'); fs.mkdirSync(OUT, { recursive: true });
const APP = process.env.SC_APP || 'C:\\Program Files\\SC-Remote\\SC-Remote.exe';
const DATA = 'C:\\ProgramData\\SC-Remote';
const AGENT_LOG = path.join(DATA, 'agent', 'profile', 'remote.log');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; return c; };
const until = async (fn, ms = 20000, step = 300) => { const end = Date.now() + ms; let v; while (Date.now() < end) { try { v = await fn(); if (v) return v; } catch {} await sleep(step); } return v; };
const ps = cmd => { try { return execFileSync('powershell.exe', ['-NoProfile', '-Sta', '-Command', cmd], { encoding: 'utf8' }).trim(); } catch (e) { return 'ERROR ' + String(e.stderr || e.message).split('\n')[0]; } };
// the clipboard's file list as the signed-in user's programs see it (.NET/OLE, as Explorer reads it), with retries
const userFileList = () => ps("for ($i = 0; $i -lt 10; $i++) { try { $l = [System.Windows.Forms.Clipboard]::GetFileDropList(); $l | ForEach-Object { $_ }; break } catch { Start-Sleep -Milliseconds 200 } }; if ($i -eq 10) { 'CLIPBOARD UNREADABLE' }".replace('for (', 'Add-Type -AssemblyName System.Windows.Forms; for ('));
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return `(${e.code})`; } };
let agentLogMark = 0;
const agentLogSince = () => { const all = read(AGENT_LOG); const s = all.slice(agentLogMark); agentLogMark = all.length; return s.trim(); };
const section = t => console.log(`\n==================== ${t} ====================`);

/* ---------- this PC's remote access: a password, on ---------- */
section('setup');
console.log('signed in:', ps('query user'));
const id = String(100000000 + crypto.randomInt(899999999));
const salt = crypto.randomBytes(16).toString('hex'), password = 'e2e-' + crypto.randomBytes(6).toString('hex');
fs.writeFileSync(path.join(DATA, 'agent', 'access.json'), JSON.stringify({ enabled: true, id, banner: false, consent: 'never', lang: 'en', salt,
  key: crypto.pbkdf2Sync(password, Buffer.from(salt, 'hex'), 150000, 32, 'sha256').toString('hex') }, null, 2));
const status = () => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'status.json'), 'utf8')); } catch { return {}; } };
const online = await until(() => status().state === 'online' && status().id === id, 90000, 1000);
console.log('status.json:', JSON.stringify(status()));
console.log('agent processes:', ps("Get-CimInstance Win32_Process -Filter \"Name='SC-Remote.exe'\" | ForEach-Object { $o = Invoke-CimMethod -InputObject $_ -MethodName GetOwner; \"$($_.ProcessId) session $($_.SessionId) $($o.Domain)\\$($o.User) $($_.CommandLine.Substring(0, [Math]::Min(90, $_.CommandLine.Length)))\" }"));
console.log('session.json:', read(path.join(DATA, 'session.json')));
if (!ok(online, 'the service started the agent and it is online with ID ' + id)) {
  console.log('--- service.log\n' + read(path.join(DATA, 'agent', 'service.log')).slice(-4000));
  console.log('--- agent log\n' + read(AGENT_LOG).slice(-4000));
  process.exit(1);
}
agentLogSince();

/* ---------- the other copy of the app connects ---------- */
section('connect');
const CLIENT = path.join(OUT, 'client');
fs.mkdirSync(path.join(CLIENT, 'Roaming'), { recursive: true }); fs.mkdirSync(path.join(CLIENT, 'Local'), { recursive: true });
const app = await electron.launch({ executablePath: APP, args: [], timeout: 60000,
  env: { ...process.env, APPDATA: path.join(CLIENT, 'Roaming'), LOCALAPPDATA: path.join(CLIENT, 'Local'), SCREENSHARE_LANG: 'en',
         // one machine, one clipboard: this copy (the controller) doesn't touch it, so only the PC's side does
         SCREENSHARE_TEST: '1', SCREENSHARE_TEST_CONTROLLER_NO_CLIPBOARD: '1',
         // copies of 100 KB or more ask first here (2 GB normally)
         SCREENSHARE_TEST_CLIP_LIMIT: '100000' } });
const M = await app.firstWindow(); await M.waitForLoadState();
const [s] = await Promise.all([app.waitForEvent('window'), M.evaluate(o => window.remoteApp.connect(o), { id, password, name: 'Windows PC', remember: false })]);
await s.waitForLoadState();
const videoSize = () => s.evaluate(() => { const v = document.getElementById('screen'); return v && v.videoWidth ? `${v.videoWidth}x${v.videoHeight}` : ''; });
const overlay = () => s.evaluate(() => document.getElementById('overlay').classList.contains('hidden') ? '' : document.getElementById('omsg').textContent);
const acts = () => s.evaluate(() => [...document.querySelectorAll('#acts .act')].map(a => a.textContent.replace(/\s+/g, ' ').trim()));
const toastText = () => s.evaluate(() => document.getElementById('toast').classList.contains('hidden') ? '' : document.getElementById('toast').textContent);
const connected = await until(async () => (await videoSize()) !== '', 90000, 500);
ok(connected, `connected and showing the PC's screen (${await videoSize()}); overlay: "${await overlay()}"`);
await s.screenshot({ path: path.join(OUT, '1-connected.png') });
console.log('agent log:\n' + agentLogSince());
if (!connected) { await app.close().catch(() => {}); process.exit(1); }

const results = [];
// the test screen, on top of everything (a window of this app's own main process)
await app.evaluate(({ BrowserWindow, screen }) => {
  const b = screen.getPrimaryDisplay().bounds;
  const w = new BrowserWindow({ ...b, frame: false, alwaysOnTop: true, skipTaskbar: true, backgroundColor: '#ff00ff', focusable: false });
  w.setAlwaysOnTop(true, 'screen-saver');
  w.loadURL('data:text/html,' + encodeURIComponent(`<body style="margin:0;overflow:hidden;background:repeating-linear-gradient(90deg,#ff00ff 0 40px,#202020 40px 80px)">
<div id="win" style="position:fixed;inset:0;background:#808080;display:none"><div id="sq" style="position:absolute;top:40%;left:0;width:12vh;height:12vh;background:#00ff00"></div>
<div style="position:absolute;left:5%;top:10%;font:24px sans-serif;color:#222">Text that stays still, like File Explorer · Lorem ipsum dolor sit amet</div></div>
<script>setTimeout(() => { document.getElementById('win').style.display = 'block'; let x = 0;
  const sq = document.getElementById('sq'); setInterval(() => { x = (x + 23) % (innerWidth - 120); sq.style.left = x + 'px'; }, 33); }, 3000);</script></body>`));
  globalThis.__pattern = w;
});
await sleep(6000);
await s.evaluate(() => {
  const v = document.getElementById('screen'), c = document.createElement('canvas'), W = 320, H = 200; c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  window.glitch = { frames: 0, magenta: 0, ghost: 0, examples: [] };
  const each = () => {
    g.drawImage(v, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data;
    let mag = 0; const cols = new Uint8Array(W);
    for (let i = 0, p = 0; i < W * Math.floor(H * 0.85) * 4; i += 4, p++) {      // (not the taskbar)
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      if (r > 200 && gg < 80 && b > 200) mag++;
      if (gg > 180 && r < 100 && b < 100) cols[p % W] = 1;
    }
    let blobs = 0; for (let x = 0; x < W; x++) if (cols[x] && (x === 0 || !cols[x - 1])) blobs++;
    const st = window.glitch; st.frames++;
    if (mag > 20) st.magenta++;
    if (blobs > 1) st.ghost++;
    if ((mag > 20 || blobs > 1) && st.examples.length < 3) st.examples.push({ mag, blobs, at: st.frames, png: c.toDataURL('image/png') });
    v.requestVideoFrameCallback(each);
  };
  v.requestVideoFrameCallback(each);
});
const rtp = () => s.evaluate(async () => { const r = await call.peerConnection.getStats(); let o = {}; r.forEach(x => { if (x.type === 'inbound-rtp' && x.kind === 'video') o = { lost: x.packetsLost, nack: x.nackCount, pli: x.pliCount, fps: x.framesPerSecond, decoded: x.framesDecoded, dropped: x.framesDropped, decoder: x.decoderImplementation, size: x.frameWidth + 'x' + x.frameHeight }; }); return o; });
for (const [codec, fps, sharp] of [['VP8', 30, true], ['H264', 30, true], ['VP9', 30, true], ['VP8', 60, false]]) {
  section(`${codec}, ${fps} fps, ${sharp ? 'sharp text' : 'smooth'}`);
  await s.evaluate(([c, f, sh]) => {
    const changed = q.codec !== c; q.codec = c; q.fps = f; q.sharp = sh;
    send({ t: 'quality', fps: f, sharp: sh, ...(changed ? { codec: c } : {}) });
  }, [codec, fps, sharp]);
  await sleep(8000);
  await s.evaluate(() => Object.assign(window.glitch, { frames: 0, magenta: 0, ghost: 0, examples: [] }));
  await sleep(25000);
  const st = await s.evaluate(() => ({ ...window.glitch }));
  const r = await rtp();
  if (st.examples[0]) console.log(`PNG ${codec}-${fps} ${st.examples[0].png.split(',')[1]}`);
  for (const [i, e] of st.examples.entries()) fs.writeFileSync(path.join(OUT, `glitch-${codec}-${fps}-${i}.png`), Buffer.from(e.png.split(',')[1], 'base64'));
  console.log(JSON.stringify({ codec, fps, sharp, frames: st.frames, desktopShown: st.magenta, twoSquares: st.ghost, examples: st.examples.map(({ png, ...e }) => e), rtp: r }));
  results.push({ codec, fps, ...st });
}
console.log('agent log:\n' + agentLogSince());
await app.evaluate(() => globalThis.__pattern && globalThis.__pattern.close()).catch(() => {});
await app.close().catch(() => {});
const bad = results.filter(r => r.magenta || r.ghost);
console.log(bad.length ? `\nGLITCHES in ${bad.length} of ${results.length} runs` : '\nno glitches');
process.exit(0);
