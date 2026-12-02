// Builds SC-Remote's small Linux helper (linux/sc-cursor.c: hides this PC's pointer while it is controlled) into
// build/linux-bin/, which the Linux packages carry as resources/bin. Needs a C compiler and the X11 headers
// (Debian/Ubuntu: sudo apt install gcc libx11-dev libxfixes-dev libxcursor-dev libxi-dev). Elsewhere it does nothing.
// SC_REQUIRE_LINUX_BIN=1 (the release builds): a failure stops the build instead of leaving the helper out.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, '..', 'build', 'linux-bin');
fs.mkdirSync(out, { recursive: true });
if (process.platform !== 'linux') { console.log('linux-bin: not on Linux, skipped'); process.exit(0); }
try {
  execFileSync('cc', ['-O2', '-Wall', '-o', path.join(out, 'sc-cursor'), path.join(__dirname, '..', 'linux', 'sc-cursor.c'), '-lX11', '-lXfixes', '-lXcursor', '-lXi'], { stdio: 'inherit' });
  console.log('linux-bin: built sc-cursor');
} catch (e) {
  console.error('linux-bin: could not build sc-cursor (' + e.message.split('\n')[0] + '); "Hide its pointer" won\'t work on Linux PCs from this build');
  if (process.env.SC_REQUIRE_LINUX_BIN) process.exit(1);
}
