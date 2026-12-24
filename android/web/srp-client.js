// The connecting side of the password sign-in (remote/srp.js explains it), with the browser's own crypto: the desktop
// app does this in Node. test/android/srp.mjs checks it against remote/srp.js.
'use strict';
(function () {
  const N = BigInt('0x' +
    'FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DD' +
    'EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED' +
    'EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F' +
    '83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B' +
    'E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA0510' +
    '15728E5A8AAAC42DAD33170D04507A33A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7' +
    'ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6BF12FFA06D98A0864D87602733EC86A64521F2B18177B200C' +
    'BBE117577A615D6C770988C0BAD946E208E24FA074E5AB3143DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF');
  const G = 5n, BYTES = 384, ROUNDS = 150000;            // (rounds: PBKDF2_ROUNDS in remote/host-main.js)
  const utf8 = s => new TextEncoder().encode(s);
  const toHex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const fromHex = h => new Uint8Array((h.match(/../g) || []).map(x => parseInt(x, 16)));
  const big = b => BigInt('0x' + (toHex(b) || '0'));
  const pad = n => fromHex(n.toString(16).padStart(BYTES * 2, '0'));
  const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
  const sha = async (...parts) => new Uint8Array(await crypto.subtle.digest('SHA-256', join(...parts)));
  function modpow(base, exp, mod) {
    let r = 1n; base %= mod;
    while (exp > 0n) { if (exp & 1n) r = r * base % mod; base = base * base % mod; exp >>= 1n; }
    return r;
  }

  // what to send (A, m1) and what the PC must answer (m2); null if the PC's half makes no sense
  async function answer({ password, salt, nonce, B: Bhex, hostFp, clientFp }) {
    if (typeof password !== 'string' || !/^([0-9a-f]{2}){8,64}$/.test(salt || '') || !/^[0-9a-f]{64}$/.test(nonce || '')) return null;
    if (typeof Bhex !== 'string' || !/^[0-9a-f]+$/.test(Bhex) || Bhex.length > BYTES * 2) return null;
    const B = BigInt('0x' + Bhex);
    if (B >= N || B % N === 0n) return null;
    const secret = await crypto.subtle.importKey('raw', utf8(password), 'PBKDF2', false, ['deriveBits']);
    const x = big(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(salt), iterations: ROUNDS }, secret, 256));
    const a = big(crypto.getRandomValues(new Uint8Array(32)));
    const A = modpow(G, a, N);
    const k = big(await sha(pad(N), pad(G))), u = big(await sha(pad(A), pad(B)));
    if (u === 0n) return null;
    const base = ((B - k * modpow(G, x, N)) % N + N) % N;
    const S = modpow(base, a + u * x, N);
    const K = await crypto.subtle.importKey('raw', await sha(pad(S)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = async text => toHex(await crypto.subtle.sign('HMAC', K, utf8(text)));
    const Ahex = A.toString(16), context = [nonce, salt, hostFp, clientFp].join('|');
    const m1 = await mac(`SC-Remote sign-in 1, client|${Ahex}|${B.toString(16)}|${context}`);
    return { A: Ahex, m1, m2: await mac(`SC-Remote sign-in 1, host|${m1}|${Ahex}|${B.toString(16)}|${context}`) };
  }
  window.srpClient = { answer };
})();
