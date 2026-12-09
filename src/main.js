const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const devices = require('./devices');
const audio = require('./audio');

const POLL_MS = 30_000;
const AUDIO_POLL_MS = 15_000;
const HISTORY_MAX_AGE = 24 * 3600 * 1000;
const HISTORY_MIN_GAP = 5 * 60 * 1000;
const WIN_W = 372; // 316px cards + 2 x 28px margin for the card shadow
const WIN_H = 320; // initial only: the renderer resizes the window to fit its content

if (!app.requestSingleInstanceLock()) app.quit();

let win;
let tray;
let state = { locked: true, bounds: null, history: {} };
let lastPayload = [];
let lastAudio = [];

const stateFile = () => path.join(app.getPath('userData'), 'state.json');

function loadState() {
  try {
    state = { ...state, ...JSON.parse(fs.readFileSync(stateFile(), 'utf8')) };
  } catch { /* first run */ }
}

function saveState() {
  try {
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify(state));
  } catch { /* non-fatal */ }
}

function defaultPosition() {
  const { workArea } = screen.getPrimaryDisplay();
  return { x: workArea.x + workArea.width - WIN_W - 16, y: workArea.y + workArea.height - WIN_H - 16 };
}

// Keep a saved position only if it is still on a connected display.
function validPosition(pos) {
  if (!pos) return null;
  const onScreen = screen.getAllDisplays().some(({ workArea: w }) =>
    pos.x + 40 > w.x && pos.x < w.x + w.width - 40 && pos.y + 40 > w.y && pos.y < w.y + w.height - 40);
  return onScreen ? pos : null;
}

function createWindow() {
  const pos = validPosition(state.bounds) || defaultPosition();
  win = new BrowserWindow({
    ...pos,
    width: WIN_W,
    height: WIN_H,
    transparent: true,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
  });
  if (process.env.DEBUG_HID) {
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.message ?? e));
    win.webContents.on('preload-error', (_e, p, err) => console.log('[preload-error]', err));
  }
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.showInactive());
  win.on('moved', () => {
    const [x, y] = win.getPosition();
    state.bounds = { x, y };
    saveState();
  });
  applyLock();
}

function applyLock() {
  if (!win) return;
  // Locked: clicks fall through to the desktop, except over the audio switcher
  // (the renderer flips this via the 'interactive' message while hovering it).
  if (state.locked) win.setIgnoreMouseEvents(true, { forward: true });
  else win.setIgnoreMouseEvents(false);
  win.webContents.send('mode', state.locked ? 'locked' : 'unlocked');
}

function buildTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png')));
  tray.setToolTip('Desktop Docks');
  const rebuild = () => tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Refresh now', click: () => { poll(); refreshAudio(); } },
    {
      label: state.locked ? 'Unlock to move' : 'Lock in place',
      click: () => { state.locked = !state.locked; saveState(); applyLock(); rebuild(); },
    },
    {
      label: 'Start with Windows',
      type: 'checkbox',
      checked: app.getLoginItemSettings({ path: process.execPath, args: loginArgs() }).openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, path: process.execPath, args: loginArgs() }),
    },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
  rebuild();
}

const loginArgs = () => (app.isPackaged ? [] : [app.getAppPath()]);

function recordHistory(id, percent) {
  const now = Date.now();
  const list = (state.history[id] || []).filter(([t]) => now - t < HISTORY_MAX_AGE);
  const last = list[list.length - 1];
  if (!last || now - last[0] >= HISTORY_MIN_GAP || last[1] !== percent) list.push([now, percent]);
  state.history[id] = list;
}

async function poll() {
  const results = await Promise.all(devices.map(async (d) => {
    let result;
    try {
      result = await d.poll();
    } catch (err) {
      result = { state: 'error', detail: err.message };
    }
    if (result.state === 'ok') recordHistory(d.id, result.percent);
    return { id: d.id, name: d.name, kind: d.kind, ...result, history: state.history[d.id] || [] };
  }));
  lastPayload = results;
  saveState();
  if (win && !win.isDestroyed()) win.webContents.send('devices', results);
  return results;
}

async function refreshAudio() {
  try {
    lastAudio = await audio.list();
  } catch (err) {
    console.error('[audio]', err.message);
    return lastAudio;
  }
  if (win && !win.isDestroyed()) win.webContents.send('audio', lastAudio);
  return lastAudio;
}

function resizeToContent(height) {
  if (!win || win.isDestroyed() || !Number.isFinite(height)) return;
  const h = Math.max(120, Math.min(Math.round(height), 900));
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  // Grow upwards if the new height would run off the bottom of the screen.
  const y = Math.min(b.y, workArea.y + workArea.height - h - 8);
  win.setBounds({ x: b.x, y: Math.max(workArea.y, y), width: WIN_W, height: h });
}

// Sample data so every visual state can be checked without the hardware on.
function demoPayload() {
  const now = Date.now();
  const hist = (from, to) => Array.from({ length: 24 }, (_, i) => [now - (23 - i) * 3600e3, Math.round(from + (to - from) * (i / 23))]);
  return [
    { id: 'headset', name: 'Arctis 9', kind: 'headphones', state: 'ok', percent: 78, charging: false, history: hist(100, 78) },
    { id: 'mouse', name: 'RAKK Magan', kind: 'mouse', state: 'ok', percent: 14, charging: true, history: hist(60, 14) },
  ];
}

async function screenshotAndQuit(file) {
  if (process.env.DOCK_DEMO) {
    lastPayload = demoPayload();
    win.webContents.send('devices', lastPayload);
  } else {
    await poll();
  }
  await refreshAudio();
  if (process.env.DOCK_COLLAPSED) {
    await win.webContents.executeJavaScript('document.getElementById("audio-toggle").click()');
  }
  await new Promise((r) => setTimeout(r, 1800)); // let ring animations settle
  if (process.env.DEBUG_HID) {
    console.log('[dom]', await win.webContents.executeJavaScript(
      'document.getElementById("dock").children.length + " cards, hasDock=" + (typeof window.bridge)'));
  }
  const img = await win.webContents.capturePage();
  fs.writeFileSync(file, img.toPNG());
  app.quit();
}

app.whenReady().then(() => {
  loadState();
  createWindow();
  buildTray();
  ipcMain.on('ready', () => {
    applyLock();
    if (lastPayload.length) win.webContents.send('devices', lastPayload);
    if (lastAudio.length) win.webContents.send('audio', lastAudio);
  });
  ipcMain.on('interactive', (_e, on) => {
    if (state.locked && win) win.setIgnoreMouseEvents(!on, { forward: true });
  });
  ipcMain.on('resize', (_e, height) => resizeToContent(height));
  ipcMain.handle('audio:set', async (_e, id) => {
    try {
      await audio.setDefault(id);
    } catch (err) {
      console.error('[audio]', err.message);
    }
    return refreshAudio(); // always report the real state back, success or not
  });
  if (process.env.DOCK_SHOT) {
    win.webContents.once('did-finish-load', () => screenshotAndQuit(process.env.DOCK_SHOT));
    return;
  }
  poll();
  refreshAudio();
  setInterval(poll, POLL_MS);
  setInterval(refreshAudio, AUDIO_POLL_MS);
});

app.on('second-instance', () => win && win.showInactive());
app.on('window-all-closed', () => app.quit());
