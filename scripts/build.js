// Builds a standalone Windows app folder: release/DesktopDocks/DesktopDocks.exe
//
// No installer tooling: an Electron app is just the Electron runtime plus an `app` folder in
// resources/, with the executable renamed. Run `npm run build`, then launch the .exe (or let it
// start itself with Windows; the packaged app turns that on the first time it runs).
const fs = require('fs');
const path = require('path');
const { execSync, execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'node_modules', 'electron', 'dist');
const out = path.join(root, 'release', 'DesktopDocks');
const app = path.join(out, 'resources', 'app');

if (!fs.existsSync(path.join(dist, 'electron.exe'))) {
  throw new Error('Electron runtime not found. Run `npm install` (and `node node_modules/electron/install.js` if the binary is missing).');
}

// Never package code that doesn't parse: a syntax error only shows up as a crash dialog at launch.
function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? jsFiles(p) : p.endsWith('.js') ? [p] : [];
  });
}
const broken = [];
for (const file of [...jsFiles(path.join(root, 'src')), ...jsFiles(__dirname)]) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    broken.push(`${path.relative(root, file)}\n${String(err.stderr || err.message).trim()}`);
  }
}
if (broken.length) {
  console.error('Not building: syntax errors found.\n\n' + broken.join('\n\n'));
  process.exit(1);
}

// Refuse to overwrite a running copy: Windows would fail halfway and leave a broken folder.
// The guard goes first, or it would relaunch the app we are about to remove.
for (const exe of ['DocksGuard.exe', 'DesktopDocks.exe']) {
  try {
    execSync(`taskkill /IM ${exe} /F`, { stdio: 'ignore' });
    console.log(`Stopped the running ${exe}`);
  } catch { /* not running */ }
}

console.log('Copying Electron runtime…');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(dist, out, { recursive: true });

// Slim it down: one locale, no default app, no licence dump.
for (const f of fs.readdirSync(path.join(out, 'locales'))) {
  if (f !== 'en-US.pak') fs.rmSync(path.join(out, 'locales', f));
}
fs.rmSync(path.join(out, 'resources', 'default_app.asar'), { force: true });
fs.rmSync(path.join(out, 'LICENSES.chromium.html'), { force: true });
fs.renameSync(path.join(out, 'electron.exe'), path.join(out, 'DesktopDocks.exe'));

console.log('Copying the app…');
fs.mkdirSync(app, { recursive: true });
const pkg = require(path.join(root, 'package.json'));
fs.writeFileSync(
  path.join(app, 'package.json'),
  JSON.stringify({ name: pkg.name, version: pkg.version, main: pkg.main }, null, 2)
);
fs.cpSync(path.join(root, 'src'), path.join(app, 'src'), { recursive: true });
fs.cpSync(path.join(root, 'assets'), path.join(app, 'assets'), { recursive: true });

// Pre-compile the native helpers so the packaged app never needs a compiler.
const { compileHelper } = require(path.join(root, 'src', 'native', 'compile.js'));
for (const h of [
  { file: 'media/MediaHelper', needsWinmd: true, note: 'Now Playing will use the slower PowerShell helper' },
  { file: 'system/StatsHelper', needsWinmd: false, note: 'the System dock will show no GPU data' },
  { file: 'wallpaper/AttachWallpaper', needsWinmd: false, note: 'it will be compiled on first use instead' },
  { file: 'wallpaper/CoverHelper', needsWinmd: false, note: 'it will be compiled on first use instead' },
]) {
  const out = path.join(app, 'src', h.file + '.exe');
  const src = path.join(root, 'src', h.file + '.cs');
  if (compileHelper(src, out, h.needsWinmd)) console.log('Compiled', path.basename(out));
  else console.warn(`Could not compile ${path.basename(out)}; ${h.note}.`);
}

// The guard sits next to DesktopDocks.exe: it starts the app and restarts it after a crash.
if (compileHelper(path.join(root, 'src', 'guard', 'DocksGuard.cs'), path.join(out, 'DocksGuard.exe'), false, 'winexe')) {
  console.log('Compiled DocksGuard.exe');
} else {
  console.warn('Could not compile DocksGuard.exe; the app will not restart itself after a crash.');
}

// Production dependencies only (Electron itself is a devDependency).
const deps = execSync('npm ls --omit=dev --all --parseable', { cwd: root, encoding: 'utf8' })
  .split(/\r?\n/)
  .filter((p) => p && path.resolve(p) !== path.resolve(root));
for (const dep of deps) {
  fs.cpSync(dep, path.join(app, path.relative(root, dep)), { recursive: true });
}

// node-hid ships prebuilt binaries for every platform; keep the one we run on.
const prebuilds = path.join(app, 'node_modules', 'node-hid', 'prebuilds');
for (const d of fs.readdirSync(prebuilds)) {
  if (d !== 'HID-win32-x64') fs.rmSync(path.join(prebuilds, d), { recursive: true, force: true });
}

console.log('\nBuilt:', path.join(out, 'DesktopDocks.exe'));
