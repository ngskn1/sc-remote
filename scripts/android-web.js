// Puts together the pages of SC-Remote for Android: the desktop's session page and shared scripts, plus android/web.
//   node scripts/android-web.js <folder>
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const { version, repo } = require('../build/sc-remote/release.json');
const config = require('../build/remote.config.js');

function writeWeb(out) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const f of ['i18n.js', 'remote-common.js', 'peerjs.min.js']) fs.copyFileSync(path.join(root, 'app', f), path.join(out, f));
  for (const f of ['bridge.js', 'srp-client.js', 'touch.js', 'touch.css', 'home.html']) fs.copyFileSync(path.join(root, 'android', 'web', f), path.join(out, f));
  let page = fs.readFileSync(path.join(root, 'app', 'remote-session.html'), 'utf8');
  const put = (at, text) => { if (page.split(at).length !== 2) throw new Error('remote-session.html changed: "' + at + '" is not there once'); page = page.replace(at, () => text); };
  put('<title>ScreenShare remote</title>', '<title>SC-Remote</title>\n<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover, interactive-widget=overlays-content">');
  put('<script src="i18n.js"></script>', '<script src="i18n.js"></script>\n<script src="srp-client.js"></script>\n<script src="bridge.js"></script>');
  put('</style>\n</head>', '</style>\n<link rel="stylesheet" href="touch.css">\n</head>');
  // the touch controls go in after the page has set its language, and before it connects
  put('\n  connect();\n})();\n</script>', '\n  await new Promise((ok, no) => { const s = document.createElement(\'script\'); s.src = \'touch.js\'; s.onload = ok; s.onerror = no; document.body.append(s); });\n  connect();\n})();\n</script>');
  fs.writeFileSync(path.join(out, 'session.html'), page);
  const u = config.extraMetadata.update;
  fs.writeFileSync(path.join(out, 'config.json'), JSON.stringify({ version, manifestUrl: u.manifestUrl, publicKey: u.publicKey,
    allowedPrefix: `https://github.com/${repo}/releases/download/`, feedbackUrl: config.extraMetadata.feedbackUrl }, null, 2));
}
module.exports = { writeWeb };
if (require.main === module) { writeWeb(path.resolve(process.argv[2] || 'build/android/web')); console.log('ok'); }
