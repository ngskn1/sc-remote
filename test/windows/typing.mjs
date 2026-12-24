// Text sent by a phone, typed on Windows by both input helpers: the service's (windows/Helper.cs) and the portable
// app's (remote/inject-windows.ps1), into a text box, with a US and a Brazilian (ABNT2) keyboard layout.
import fs from 'fs'; import path from 'path'; import { spawn } from 'child_process'; import { fileURLToPath } from 'url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), OUT = path.join(process.env.RUNNER_TEMP || '.', 'typed.txt');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const enc = s => Buffer.from(s, 'utf16le').toString('base64');
const BOX = lang => `
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object Windows.Forms.Form; $f.TopMost = $true; $f.StartPosition = 'Manual'; $f.Location = '100,100'; $f.Size = '700,400'
$t = New-Object Windows.Forms.TextBox; $t.Multiline = $true; $t.AcceptsTab = $true; $t.AcceptsReturn = $true; $t.Dock = 'Fill'; $f.Controls.Add($t)
$f.Add_Shown({ $f.Activate(); $t.Focus(); [Windows.Forms.InputLanguage]::CurrentInputLanguage = [Windows.Forms.InputLanguage]::FromCulture([Globalization.CultureInfo]'${lang}') })
$w = New-Object Windows.Forms.Timer; $w.Interval = 200; $w.Add_Tick({ [IO.File]::WriteAllText('${OUT}', $t.Text) }); $w.Start()
[Windows.Forms.Application]::Run($f)`;
const HELPERS = {
  'the service\'s helper': () => spawn(path.join(root, 'windows', 'bin', 'ScreenShareRemoteHelper.exe'), ['input'], { stdio: ['pipe', 'pipe', 'inherit'] }),
  'the portable app\'s helper': () => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc(fs.readFileSync(path.join(root, 'remote', 'inject-windows.ps1'), 'utf8'))], { stdio: ['pipe', 'pipe', 'ignore'] }),
};
const TEXTS = ['Olá, você! ', 'ação não é à toa: ', 'ÇÃÕÉ ', ' dir C:\\x | findstr "a" && {}[]<>?/~^`\'@#%&*()_+-=;:\n', '€ “aspas” … 日本 😀\tfim\n'];
for (const [name, start] of Object.entries(HELPERS)) for (const lang of ['en-US', 'pt-BR']) {
  fs.rmSync(OUT, { force: true });
  const box = spawn('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', enc(BOX(lang))], { stdio: 'ignore' });
  for (let i = 0; i < 60 && !fs.existsSync(OUT); i++) await sleep(500);
  const h = start(); let said = ''; h.stdout.on('data', d => { said += d; });
  for (let i = 0; i < 60 && !/READY/.test(said); i++) await sleep(500);
  const w = l => h.stdin.write(l + '\n');
  w('M 400 300'); w('B 1 1'); w('B 1 0'); await sleep(500);
  for (const t of TEXTS) { w('T ' + Buffer.from(t, 'utf8').toString('hex')); await sleep(100); }
  await sleep(1500);
  const got = fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n'), want = TEXTS.join('');
  console.log((got === want ? 'PASS ' : 'FAIL ') + `${name}, ${lang}` + (got === want ? '' : `\n  want ${JSON.stringify(want)}\n  got  ${JSON.stringify(got)}\n  said ${said}`)); if (got !== want) bad++;
  h.stdin.end(); box.kill(); await sleep(800);
}
console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); process.exit(bad ? 1 : 0);
