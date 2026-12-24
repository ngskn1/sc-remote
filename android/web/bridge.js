// SC-Remote for Android: gives the pages the same "remoteApp" they have on a computer (remote-preload.js), on top of
// the app's native side (android/src: window.SCNative). Every call is SCNative.post(id, method, JSON arguments); the
// answer comes back through __sc.reply, and things that happen by themselves through __sc.event.
'use strict';
(function () {
  const waiting = new Map(), listeners = {};
  let next = Math.floor(Math.random() * 1e9);            // (an answer meant for the page before this one finds nobody here)
  const call = (method, ...args) => new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    SCNative.post(id, method, JSON.stringify(args));
  });
  const on = (name, cb) => { (listeners[name] = listeners[name] || []).push(cb); };
  const emit = (name, data) => { for (const cb of listeners[name] || []) cb(data); };
  window.__sc = {
    reply(id, ok, value) { const w = waiting.get(id); if (!w) return; waiting.delete(id); ok ? w.resolve(value) : w.reject(new Error(String(value))); },
    event: emit,
    back: () => (window.phoneBack ? !!window.phoneBack() : false),      // the phone's Back: true = dealt with here
    call, on,
  };

  /* ---- settings: one JSON document kept by the app (passwords in it are encrypted with a key Android guards) ---- */
  let settings = null;
  const loaded = (async () => { settings = (await call('storeGet')) || {}; if (typeof settings !== 'object') settings = {}; return settings; })();
  const write = patch => { Object.assign(settings, patch); return call('storeSet', JSON.stringify(settings)); };
  const saved = () => settings.saved || [];
  const publicSaved = () => saved().map(s => ({ id: s.id, name: s.name, hasPassword: !!s.pw }));
  const open = async s => { try { return s && s.pw ? await call('decrypt', s.pw) : ''; } catch { return ''; } };

  let creds = null, info = null;
  const getInfo = async () => {
    if (info) return info;
    await loaded;
    const i = await call('info');
    return (info = { ...i, product: 'SC-Remote', lang: settings.lang || (/^pt/i.test(i.locale) ? 'pt' : 'en'), chooseLang: true, canHost: false, canUpdate: true, feedback: !!i.feedbackUrl });
  };
  const trim = (map, key, value) => {                    // per-PC notes: the 100 most recent PCs
    const all = { ...(map || {}) }; delete all[key];
    if (value != null) all[key] = value;
    const keys = Object.keys(all); for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete all[k];
    return all;
  };
  const paths = v => (Array.isArray(v) ? v.map(String).filter(p => p && p.length <= 1000).slice(-20) : []);

  /* ---- files ---- */
  // Files chosen with Android's own picker reach the page as File objects, without a path. They get a made-up one
  // (picked:<n>/<name>), which the calls below read from the File itself.
  const picked = new Map(), openPicked = new Map();
  let pickN = 1;
  const isPicked = p => typeof p === 'string' && p.startsWith('picked:');
  const fileOf = p => { const f = picked.get(p); if (!f) throw new Error('that file is no longer available: pick it again'); return f; };
  const b64 = bytes => {
    if (bytes.toBase64) return bytes.toBase64();
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  let lastFileUse = 0;
  const joinPath = (base, name) => String(base).replace(/\/+$/, '') + '/' + name;

  window.remoteApp = {
    platform: 'android',
    appInfo: getInfo,
    setLang: async l => { await loaded; await write({ lang: l === 'pt' ? 'pt' : 'en' }); },
    openFeedback: async () => call('openUrl', (await getInfo()).feedbackUrl),
    log: m => call('log', String(m)),
    setTitle: async () => {},

    // PCs
    saved: async () => { await loaded; return publicSaved(); },
    forget: async id => { await loaded; await write({ saved: saved().filter(s => s.id !== id) }); return publicSaved(); },
    connect: async ({ id, password, name, remember }) => {
      await loaded;
      id = String(id || '').replace(/\D/g, '');
      if (id.length !== 9) throw new Error('The ID has 9 digits');
      const existing = saved().find(s => s.id === id);
      const pw = password || await open(existing);
      if (!pw) throw new Error('Enter the password');
      await call('setSession', JSON.stringify({ mode: 'password', id, peerId: 'rdesk-' + id, password: pw, name: name || (existing && existing.name) || '', remember: !!remember }));
      location.href = 'session.html' + location.search;
    },
    creds: async () => {
      const s = await call('getSession');
      if (!s) return null;
      const i = await getInfo();
      creds = { ...s, me: i.device || 'Android' };
      return { ...creds };
    },
    pakeAnswer: q => window.srpClient.answer(q),
    // the password worked: keep the PC (if it was to be remembered, or is in the list already)
    signedIn: async password => {
      if (!creds || typeof password !== 'string' || !password) return false;
      await loaded;
      creds.password = password;
      const existing = saved().find(s => s.id === creds.id);
      if (!creds.remember && !existing) return false;
      const name = creds.name || (existing && existing.name) || creds.id;
      if (existing && existing.name === name && await open(existing) === password) return false;
      await write({ saved: [...saved().filter(s => s.id !== creds.id), { id: creds.id, name, pw: await call('encrypt', password) }] });
      return true;
    },

    // updates
    updateInfo: () => call('updateGet'),
    updateCheck: () => call('updateCheck'),
    updateInstall: () => call('updateInstall'),
    updateDismiss: () => call('updateDismiss'),
    onUpdate: cb => on('update', cb),

    // clipboard (text; files and pictures copied on the PC are offered for saving instead)
    clipWatch: x => call('clipWatch', !!x),
    clipSet: p => (p && p.kind === 'text' ? call('clipSet', String(p.data)) : Promise.resolve()),
    onClip: cb => on('clip', text => cb({ kind: 'text', data: text })),

    // files
    filesDir: async dir => {
      if (!creds) return null;
      await loaded;
      if (dir == null) return (settings.fileDirs || {})[creds.id] || null;
      await write({ fileDirs: trim(settings.fileDirs, creds.id, String(dir).slice(0, 1000)) });
      return true;
    },
    filePrefs: async patch => {
      if (!creds) return null;
      await loaded;
      if (patch) {
        const w = {};
        if ('remoteFavs' in patch) { const l = paths(patch.remoteFavs); w.remoteFavs = trim(settings.remoteFavs, creds.id, l.length ? l : null); }
        if ('localFavs' in patch) w.localFavs = paths(patch.localFavs);
        if ('downloadDir' in patch) w.downloadDir = patch.downloadDir ? String(patch.downloadDir) : null;
        if ('localDir' in patch) w.localDir = patch.localDir ? String(patch.localDir) : null;
        await write(w);
        return true;
      }
      const usable = async p => (p && await call('fsIsDir', p) ? p : null);
      return { remoteFavs: (settings.remoteFavs || {})[creds.id] || [], localFavs: settings.localFavs || [],
               downloadDir: await usable(settings.downloadDir), localDir: await usable(settings.localDir) };
    },
    askFileAccess: () => call('askFileAccess'),
    onFileAccess: cb => on('fileAccess', cb),
    fsPlaces: () => call('fsPlaces'),
    fsDownloads: () => call('fsDownloads'),
    fsList: async dir => {
      const d = await call('fsList', dir || null);
      const cmp = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
      d.entries.sort((a, b) => (b.dir - a.dir) || cmp(a.name, b.name));
      return d;
    },
    fsOpenRead: async p => {
      if (!isPicked(p)) return call('fsOpenRead', p);
      const f = fileOf(p), handle = 'p' + (pickN++);
      openPicked.set(handle, f);
      return { handle, size: f.size, name: f.name };
    },
    fsRead: async (h, off, len) => {
      lastFileUse = Date.now();
      if (openPicked.has(h)) return new Uint8Array(await openPicked.get(h).slice(off, off + len).arrayBuffer());
      const r = await fetch(`/__fs/read?h=${h}&off=${off}&len=${len}`);
      if (!r.ok) throw new Error('could not read the file');
      return new Uint8Array(await r.arrayBuffer());
    },
    fsOpenWrite: (dir, name) => call('fsOpenWrite', dir, name),
    fsOpenWriteRel: (base, rel) => call('fsOpenWriteRel', base, rel),
    fsWrite: (h, data) => { lastFileUse = Date.now(); return call('fsWrite', h, b64(data instanceof Uint8Array ? data : new Uint8Array(data))); },
    fsClose: (h, removePath) => (openPicked.delete(h) ? Promise.resolve() : call('fsClose', h, removePath || null)),
    fsReveal: p => call('fsOpen', p),
    fsWalk: async list => {
      const mine = list.filter(isPicked), theirs = list.filter(p => !isPicked(p));
      const w = theirs.length ? await call('fsWalk', JSON.stringify(theirs)) : { items: [], total: 0, roots: [] };
      const used = new Set(w.roots);
      for (const p of mine) {
        const f = fileOf(p), dot = f.name.lastIndexOf('.');
        let name = f.name;                               // (two picked files can have the same name)
        for (let n = 2; used.has(name); n++) name = dot > 0 ? `${f.name.slice(0, dot)} (${n})${f.name.slice(dot)}` : `${f.name} (${n})`;
        used.add(name); w.roots.push(name);
        w.items.push({ path: p, rel: name, dir: false, size: f.size }); w.total += f.size;
      }
      return w;
    },
    fsUnique: (base, names) => call('fsUnique', base, JSON.stringify(names)),
    fsMkdirRel: (base, rel) => call('fsMkdirRel', base, rel),
    fsJoin: async (base, names) => names.map(n => joinPath(base, n)),
    pathForFile: f => { const p = `picked:${pickN++}/${f.name}`; picked.set(p, f); if (picked.size > 500) picked.delete(picked.keys().next().value); return p; },

    // the phone itself (touch.js)
    phone: {
      keyboard: show => call('keyboard', !!show),
      haptic: () => call('haptic'),
      rotate: () => call('rotate'),
      session: (active, title, end) => call('session', !!active, title || '', end || ''),   // keeps the connection up in the background
      onInsets: cb => on('insets', cb),
      insets: () => call('insets'),
      onDisconnect: cb => on('disconnect', cb),                           // "Disconnect" in the notification
      lastFileUse: () => lastFileUse,
    },
  };
  // the pages close their window on a computer: here that's going back to the list of PCs
  window.close = () => { if (/session\.html/.test(location.pathname)) location.replace('home.html' + location.search); };
})();
