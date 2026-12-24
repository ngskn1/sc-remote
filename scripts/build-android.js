// Builds SC-Remote for Android (an APK) with the Android SDK's own tools: no Gradle, no libraries to download.
//   node scripts/build-android.js            dist-remote/SC-Remote-<version>.apk, signed with the release key
//                                            (SC_REMOTE_UPDATE_KEY or SC_REMOTE_UPDATE_KEY_FILE, as in release-remote.js)
//   node scripts/build-android.js --debug    dist-remote/SC-Remote-debug.apk, for tests: any key, and its pages can be inspected
//   node scripts/build-android.js --test-key dist-remote/SC-Remote-test.apk: like the real one, but signed with a throwaway
//                                            key, to try on a phone (uninstall it before installing a released version)
// Needs a JDK (17+) and ANDROID_HOME with a platform (35+) and build-tools (GitHub's runners have them).
//
// Android only installs an update over an app signed with the same key and certificate, so android/signing-cert.pem
// (the public certificate of the release key) must never change.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { writeWeb } = require('./android-web');

const root = path.join(__dirname, '..'), debug = process.argv.includes('--debug'), testKey = debug || process.argv.includes('--test-key');
const VERSION = process.env.SC_ANDROID_VERSION || require('../build/sc-remote/release.json').version;
const MIN = 26, TARGET = 35;
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
const fail = m => { console.error('android: ' + m); process.exit(1); };
if (!sdk) fail('set ANDROID_HOME to the Android SDK');
const newest = (dir, re) => { const l = fs.readdirSync(path.join(sdk, dir)).filter(n => re.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })); if (!l.length) fail('no ' + dir + ' in the Android SDK'); return path.join(sdk, dir, l[l.length - 1]); };
const jar = path.join(newest('platforms', /^android-(3[5-9]|[4-9]\d)$/), 'android.jar'), tools = newest('build-tools', /^\d+\.\d+\.\d+$/);
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] });
const tool = (name, ...args) => run(path.join(tools, name), ...args);

const out = path.join(root, 'build', 'android'), at = (...p) => path.join(out, ...p);
fs.rmSync(out, { recursive: true, force: true });
for (const d of ['gen', 'classes', 'dex']) fs.mkdirSync(at(d), { recursive: true });
writeWeb(at('assets', 'web'));
if (process.env.SC_ANDROID_VERSION) { const f = at('assets', 'web', 'config.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), version: VERSION })); }

const [a, b, c] = VERSION.split('.').map(Number);
tool('aapt2', 'compile', '--dir', path.join(root, 'android', 'res'), '-o', at('res.zip'));
tool('aapt2', 'link', '-I', jar, '--manifest', path.join(root, 'android', 'AndroidManifest.xml'), '--java', at('gen'), '-A', at('assets'),
     '--min-sdk-version', String(MIN), '--target-sdk-version', String(TARGET), '--version-code', String(a * 1000000 + b * 1000 + c), '--version-name', VERSION,
     ...(debug ? ['--debug-mode'] : []), '-o', at('app.apk'), at('res.zip'));
const files = (dir, ext) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? [path.join(dir, e.name)] : []));
run('javac', '-nowarn', '-Xlint:-options', '-encoding', 'UTF-8', '-source', '17', '-target', '17', '-XDstringConcat=inline', '-classpath', jar, '-d', at('classes'),
    ...files(path.join(root, 'android', 'src'), '.java'), ...files(at('gen'), '.java'));
tool('d8', debug ? '--debug' : '--release', '--min-api', String(MIN), '--lib', jar, '--output', at('dex'), ...files(at('classes'), '.class'));
execFileSync('zip', ['-q', '-j', at('app.apk'), at('dex', 'classes.dex')], { stdio: 'inherit' });
tool('zipalign', '-f', '-p', '4', at('app.apk'), at('aligned.apk'));

const dist = path.join(root, 'dist-remote'), apk = path.join(dist, debug ? 'SC-Remote-debug.apk' : testKey ? 'SC-Remote-test.apk' : `SC-Remote-${VERSION}.apk`);
fs.mkdirSync(dist, { recursive: true });
if (testKey) {
  const ks = process.env.SC_ANDROID_DEBUG_KEYSTORE || at('debug.jks');
  if (!fs.existsSync(ks)) run('keytool', '-genkeypair', '-keystore', ks, '-storepass', 'android', '-alias', 'debug', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=SC-Remote test');
  tool('apksigner', 'sign', '--ks', ks, '--ks-pass', 'pass:android', '--out', apk, at('aligned.apk'));
} else {
  let pem = process.env.SC_REMOTE_UPDATE_KEY || '';
  if (!pem && process.env.SC_REMOTE_UPDATE_KEY_FILE) pem = fs.readFileSync(process.env.SC_REMOTE_UPDATE_KEY_FILE, 'utf8');
  if (!pem) fail('no release key: set SC_REMOTE_UPDATE_KEY (or build with --debug)');
  const key = crypto.createPrivateKey(pem), certFile = path.join(root, 'android', 'signing-cert.pem'), cert = new crypto.X509Certificate(fs.readFileSync(certFile));
  if (!cert.checkPrivateKey(key)) fail('android/signing-cert.pem is not the certificate of this key');
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'sc-')), der = path.join(tmp, 'key.pk8');       // (apksigner reads it from a file)
  try {
    fs.writeFileSync(der, key.export({ type: 'pkcs8', format: 'der' }), { mode: 0o600 });
    tool('apksigner', 'sign', '--key', der, '--cert', certFile, '--out', apk, at('aligned.apk'));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
fs.rmSync(apk + '.idsig', { force: true });
tool('apksigner', 'verify', '--print-certs', apk);
console.log(`built ${path.relative(root, apk)} (${(fs.statSync(apk).size / 1024).toFixed(0)} KB)`);
