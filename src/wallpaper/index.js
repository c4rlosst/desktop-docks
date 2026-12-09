// Animated wallpaper: a full-screen window that plays a video or animated image, attached to
// the desktop layer (behind the icons) by AttachWallpaper.exe.
//
// It pauses itself whenever you can't see it, so it costs almost nothing most of the time:
//   - the tray's Pause item,
//   - the screen is locked,
//   - a maximized or fullscreen window covers the desktop (CoverHelper.exe watches for that).
const { BrowserWindow, screen } = require('electron');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');
const path = require('path');
const { resolveHelperExe, createHelper } = require('../native/helper');

const VIDEO = new Set(['.mp4', '.webm', '.m4v', '.mov', '.ogv']);
const IMAGE = new Set(['.gif', '.webp', '.apng', '.png', '.jpg', '.jpeg', '.svg']);
const EXTENSIONS = [...VIDEO, ...IMAGE].map((e) => e.slice(1));

const cover = createHelper({ source: path.join(__dirname, 'CoverHelper.cs') });

let win = null;
let current = null; // { file, preload }
const reasons = { user: false, locked: false, covered: false };

const kindOf = (file) => (VIDEO.has(path.extname(file).toLowerCase()) ? 'video' : 'image');

function sendPause() {
  if (win && !win.isDestroyed()) {
    win.webContents.send('wallpaper-pause', reasons.user || reasons.locked || reasons.covered);
  }
}

function attach(w) {
  return new Promise((resolve) => {
    const exe = resolveHelperExe(path.join(__dirname, 'AttachWallpaper.cs'));
    if (!exe) return resolve({ ok: false, reason: 'Could not build the desktop attach helper.' });
    const display = screen.getPrimaryDisplay();
    const r = screen.dipToScreenRect(null, display.bounds); // physical pixels
    const hwnd = w.getNativeWindowHandle().readBigUInt64LE(0).toString();
    execFile(exe, [hwnd, r.x, r.y, r.width, r.height].map(String), { windowsHide: true, timeout: 10000 }, (err, stdout, stderr) => {
      if (err) resolve({ ok: false, reason: (stderr || err.message).trim() });
      else resolve({ ok: true, layout: stdout.trim() });
    });
  });
}

async function show(file, preload) {
  hide();
  current = { file, preload };
  const display = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    ...display.bounds,
    frame: false,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    enableLargerThanScreen: true,
    backgroundColor: '#000000',
    webPreferences: { preload, contextIsolation: true, spellcheck: false, backgroundThrottling: false },
  });
  const mine = win;
  mine.on('closed', () => { if (win === mine) win = null; });
  await mine.loadFile(path.join(__dirname, '..', 'renderer', 'wallpaper.html'), {
    query: { src: pathToFileURL(file).href, kind: kindOf(file) },
  });
  if (mine.isDestroyed()) return { ok: false, reason: 'closed' };
  mine.showInactive();
  const res = await attach(mine);
  if (!res.ok) {
    if (!mine.isDestroyed()) mine.destroy(); // never leave a full-screen window covering the desktop
    return res;
  }
  reasons.covered = false;
  sendPause();
  cover.start((m) => { reasons.covered = !!m.covered; sendPause(); });
  return res;
}

function hide() {
  cover.stop();
  if (win && !win.isDestroyed()) win.destroy();
  win = null;
}

// The tray's Pause item.
function setPaused(on) {
  reasons.user = !!on;
  sendPause();
}

// Screen lock / unlock.
function setLocked(on) {
  reasons.locked = !!on;
  sendPause();
}

// Keep it on the right screen if the resolution or monitors change.
function refit() {
  if (win && !win.isDestroyed() && current) show(current.file, current.preload);
}

module.exports = { show, hide, setPaused, setLocked, refit, isActive: () => !!win, EXTENSIONS };
