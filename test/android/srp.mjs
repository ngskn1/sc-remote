// The phone's half of the sign-in (android/web/srp-client.js, browser crypto) against the PC's (remote/srp.js).
import fs from 'fs'; import crypto from 'crypto'; import { createRequire } from 'module'; import path from 'path'; import { fileURLToPath } from 'url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const srp = createRequire(import.meta.url)(root + '/remote/srp.js');
globalThis.window = globalThis;
(0, eval)(fs.readFileSync(root + '/android/web/srp-client.js', 'utf8'));
let bad = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; };
const rounds = +fs.readFileSync(root + '/remote/host-main.js', 'utf8').match(/PBKDF2_ROUNDS = ([\d_]+)/)[1].replace(/_/g, '');
for (let i = 0; i < 6; i++) {
  const password = ['senha-ção-1', 'abcdef', 'p w 😀'][i % 3], salt = crypto.randomBytes(16).toString('hex'), nonce = crypto.randomBytes(32).toString('hex');
  const key = crypto.pbkdf2Sync(password, Buffer.from(salt, 'hex'), rounds, 32, 'sha256').toString('hex');
  const c = { nonce, salt, hostFp: 'sha-256 AA:BB', clientFp: 'sha-256 CC:DD' };
  const h = srp.hostStart(key);
  const a = await window.srpClient.answer({ password, B: h.B, ...c });
  ok(srp.hostFinish(key, h.b, h.B, a.A, a.m1, c) === a.m2, `right password (${password}): both proofs match`);
  if (i) continue;
  ok(srp.hostFinish(key, h.b, h.B, a.A, a.m1, { ...c, clientFp: 'sha-256 EE:FF' }) === null, 'another connection: refused');
  const w = await window.srpClient.answer({ password: password + 'x', B: h.B, ...c });
  ok(srp.hostFinish(key, h.b, h.B, w.A, w.m1, c) === null, 'wrong password: refused');
  ok(await window.srpClient.answer({ password, B: srp.GROUP.N.toString(16), ...c }) === null, 'a PC\'s half that is a multiple of N: refused');
}
process.exit(bad ? 1 : 0);
