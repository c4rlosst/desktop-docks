const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const devices = require('./devices');
const audio = require('./audio');
const media = require('./media');

const POLL_MS = 30_000;
const AUDIO_POLL_EXPANDED_MS = 20_000;
const AUDIO_POLL_COLLAPSED_MS = 90_000; // only the collapsed summary needs it
const HISTORY_MAX_AGE = 24 * 3600 * 1000;
const HISTORY_MIN_GAP = 5 * 60 * 1000;
const WIN_W = 372; // 316px cards + 2 x 28px margin for the card shadow
const MARGIN = 28;
const GAP = 8;

const DOCKS = { devices: 'index.html', player: 'player.html' };

// The widgets are static UI, so software rendering costs nothing and saves the ~100 MB GPU
// process. (DOCK_GPU=1 turns acceleration back on for debugging.)
if (process.env.DOCK_GPU !== '1') app.disableHardwareAcceleration();
// Both docks come from the same app, so let them share a renderer process.
app.commandLine.appendSwitch('process-per-site');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

const wins = {}; // dock name -> BrowserWindow
const drags = new Map(); // window id -> drag in progress
let tray;
let state = { docks: {}, history: {}, player: true, autostartInit: false };
let lastSaved = '';
let lastDevices = [];
let lastAudio = [];
let lastMedia = null;
let audioWanted = true;
let audioTimer = null;

// ---- persistence --------------------------------------------------------------------------

const stateFile = () => path.join(app.getPath('userData'), 'state.json');

function loadState() {
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    state = { ...state, ...saved, docks: { ...(saved.docks || {}) } };
    if (saved.bounds && !saved.docks) state.docks.devices = saved.bounds; // older versions
    lastSaved = JSON.stringify(state);
  } catch { /* first run */ }
}

function saveState() {
  const json = JSON.stringify(state);
  if (json === lastSaved) return; // don't touch the disk when nothing changed
  try {
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), json);
    lastSaved = json;
  } catch { /* non-fatal */ }
}

// ---- windows ------------------------------------------------------------------------------

function defaultPosition(name) {
  const { workArea: w } = screen.getPrimaryDisplay();
  const slot = name === 'player' ? 1 : 0; // batteries bottom-right, player to its left
  return { x: w.x + w.width - WIN_W * (slot + 1) - 16 - GAP * slot, y: w.y + w.height - 340 };
}

// Keep a saved position only if it is still on a connected display.
function validPosition(pos) {
  if (!pos) return null;
  const onScreen = screen.getAllDisplays().some(({ workArea: w }) =>
    pos.x + 40 > w.x && pos.x < w.x + w.width - 40 && pos.y + 40 > w.y && pos.y < w.y + w.height - 40);
  return onScreen ? pos : null;
}

function createDock(name) {
  const pos = validPosition(state.docks[name]) || defaultPosition(name);
  const win = new BrowserWindow({
    ...pos,
    width: WIN_W,
    height: 200, // the renderer resizes the window to fit its content
    transparent: true,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, spellcheck: false },
  });
  if (process.env.DEBUG_HID) {
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.message ?? e));
  }
  win.setIgnoreMouseEvents(true, { forward: true }); // click-through until the pointer is over a card
  win.loadFile(path.join(__dirname, 'renderer', DOCKS[name]));
  win.once('ready-to-show', () => win.showInactive());
  win.on('closed', () => { delete wins[name]; });
  wins[name] = win;
  return win;
}

const winOf = (e) => BrowserWindow.fromWebContents(e.sender);
const nameOf = (win) => Object.keys(wins).find((k) => wins[k] === win);

function resizeToContent(win, height) {
  if (!win || win.isDestroyed() || !Number.isFinite(height)) return;
  const h = Math.max(120, Math.min(Math.round(height), 900));
  const b = win.getBounds();
  if (b.height === h) return;
  const { workArea } = screen.getDisplayMatching(b);
  // Grow upwards if the new height would run off the bottom of the screen.
  const y = Math.min(b.y, workArea.y + workArea.height - h - 8);
  win.setBounds({ x: b.x, y: Math.max(workArea.y, y), width: WIN_W, height: h });
}

function moveDuringDrag(win, d, x, y) {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  // The transparent margin may hang off-screen, the cards may not.
  const nx = Math.round(Math.min(Math.max(x, workArea.x - MARGIN), workArea.x + workArea.width - d.w + MARGIN));
  const ny = Math.round(Math.min(Math.max(y, workArea.y - MARGIN), workArea.y + workArea.height - d.h + MARGIN));
  // setBounds (not setPosition) so display scaling can't change the size mid-drag.
  win.setBounds({ x: nx, y: ny, width: d.w, height: d.h });
}

function resetPositions() {
  state.docks = {};
  for (const [name, win] of Object.entries(wins)) {
    const { x, y } = defaultPosition(name);
    const b = win.getBounds();
    win.setBounds({ x, y, width: WIN_W, height: b.height });
  }
  saveState();
}

// ---- tray ---------------------------------------------------------------------------------

const loginOpts = () => ({ path: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] });

function buildTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png')));
  tray.setToolTip('Desktop Docks');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Refresh now', click: () => { pollDevices(); refreshAudio(); } },
    {
      label: 'Now Playing dock',
      type: 'checkbox',
      checked: state.player,
      click: (item) => { state.player = item.checked; saveState(); applyPlayer(); },
    },
    {
      label: 'Start with Windows',
      type: 'checkbox',
      checked: app.getLoginItemSettings(loginOpts()).openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, ...loginOpts() }),
    },
    { label: 'Reset dock positions', click: resetPositions },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

// ---- batteries ----------------------------------------------------------------------------

function recordHistory(id, percent) {
  const now = Date.now();
  const list = (state.history[id] || []).filter(([t]) => now - t < HISTORY_MAX_AGE);
  const last = list[list.length - 1];
  if (!last || now - last[0] >= HISTORY_MIN_GAP || last[1] !== percent) list.push([now, percent]);
  state.history[id] = list;
}

async function pollDevices() {
  lastDevices = await Promise.all(devices.map(async (d) => {
    let result;
    try {
      result = await d.poll();
    } catch (err) {
      result = { state: 'error', detail: err.message };
    }
    if (result.state === 'ok') recordHistory(d.id, result.percent);
    return { id: d.id, name: d.name, kind: d.kind, ...result, history: state.history[d.id] || [] };
  }));
  saveState();
  wins.devices?.webContents.send('devices', lastDevices);
  return lastDevices;
}

// ---- audio --------------------------------------------------------------------------------

async function refreshAudio() {
  try {
    lastAudio = await audio.list();
  } catch (err) {
    console.error('[audio]', err.message);
    return lastAudio;
  }
  wins.devices?.webContents.send('audio', lastAudio);
  return lastAudio;
}

// Polling is the expensive part (it spawns PowerShell), so do it rarely while collapsed.
function scheduleAudio() {
  clearTimeout(audioTimer);
  audioTimer = setTimeout(async () => {
    await refreshAudio();
    scheduleAudio();
  }, audioWanted ? AUDIO_POLL_EXPANDED_MS : AUDIO_POLL_COLLAPSED_MS);
}

// ---- now playing --------------------------------------------------------------------------

function onMedia(m) {
  // Artwork is only sent when the track changes, so keep the previous one for new windows.
  lastMedia = m.available === false ? m : { ...lastMedia, ...m };
  wins.player?.webContents.send('media', m);
}

function applyPlayer() {
  if (state.player) {
    if (!wins.player) createDock('player');
    media.start(onMedia);
  } else {
    media.stop();
    lastMedia = null;
    wins.player?.close();
  }
}

// ---- IPC ----------------------------------------------------------------------------------

function registerIpc() {
  ipcMain.on('ready', (e) => {
    const win = winOf(e);
    const name = nameOf(win);
    if (name === 'devices') {
      if (lastDevices.length) win.webContents.send('devices', lastDevices);
      if (lastAudio.length) win.webContents.send('audio', lastAudio);
    } else if (name === 'player' && lastMedia) {
      win.webContents.send('media', lastMedia);
    }
  });
  ipcMain.on('interactive', (e, on) => winOf(e)?.setIgnoreMouseEvents(!on, { forward: true }));
  ipcMain.on('resize', (e, height) => resizeToContent(winOf(e), height));

  ipcMain.on('drag-start', (e, x, y) => {
    const win = winOf(e);
    if (!win) return;
    const b = win.getBounds();
    drags.set(win.id, { sx: x, sy: y, bx: b.x, by: b.y, w: b.width, h: b.height });
  });
  ipcMain.on('drag-move', (e, x, y) => {
    const win = winOf(e);
    const d = win && drags.get(win.id);
    if (d) moveDuringDrag(win, d, d.bx + x - d.sx, d.by + y - d.sy);
  });
  ipcMain.on('drag-end', (e) => {
    const win = winOf(e);
    if (!win || !drags.delete(win.id)) return;
    const { x, y } = win.getBounds();
    state.docks[nameOf(win)] = { x, y };
    saveState();
  });

  ipcMain.on('audio-wanted', (_e, on) => {
    if (audioWanted === !!on) return;
    audioWanted = !!on;
    if (audioWanted) refreshAudio(); // just expanded: show fresh data
    scheduleAudio();
  });
  ipcMain.handle('audio:set', async (_e, id) => {
    try {
      await audio.setDefault(id);
    } catch (err) {
      console.error('[audio]', err.message);
    }
    return refreshAudio(); // always report the real state back, success or not
  });
  ipcMain.on('media-cmd', (_e, cmd) => media.command(cmd));
}

// ---- dev helpers: screenshots with sample data --------------------------------------------

function demoDevices() {
  const now = Date.now();
  const hist = (from, to) => Array.from({ length: 24 }, (_, i) => [now - (23 - i) * 3600e3, Math.round(from + (to - from) * (i / 23))]);
  return [
    { id: 'headset', name: 'Arctis 9', kind: 'headphones', state: 'ok', percent: 78, charging: false, history: hist(100, 78) },
    { id: 'mouse', name: 'RAKK Magan', kind: 'mouse', state: 'ok', percent: 14, charging: true, history: hist(60, 14) },
  ];
}

function demoMedia() {
  const art = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 92 92"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#7dd3fc"/><stop offset="1" stop-color="#a78bfa"/></linearGradient></defs>' +
    '<rect width="92" height="92" fill="url(#g)"/><circle cx="46" cy="46" r="20" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="3"/></svg>');
  return { available: true, title: 'Midnight City', artist: 'M83', album: "Hurry Up, We're Dreaming", playing: true, position: 83, duration: 244, art };
}

async function runShot(name) {
  const demo = !!process.env.DOCK_DEMO;
  if (name === 'devices') {
    if (demo) lastDevices = demoDevices(); else await pollDevices();
    await refreshAudio();
  } else {
    lastMedia = demoMedia();
  }
  const win = createDock(name);
  win.webContents.once('did-finish-load', async () => {
    if (process.env.DOCK_COLLAPSED) {
      await win.webContents.executeJavaScript('document.getElementById("audio-toggle")?.click()');
    }
    if (process.env.DOCK_TEST_DRAG) await testDrag(win);
    await new Promise((r) => setTimeout(r, 2000)); // let animations and the resize settle
    fs.writeFileSync(process.env.DOCK_SHOT, (await win.webContents.capturePage()).toPNG());
    app.quit();
  });
}

// Drives the same bridge calls the renderer makes during a long-press drag, with explicit
// screen coordinates (synthetic mouse events carry none), and reports where the window ends up.
async function testDrag(win) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(800);
  const before = win.getBounds();
  const name = nameOf(win);
  const savedBefore = state.docks[name];
  await win.webContents.executeJavaScript(
    'window.bridge.dragStart(500, 500); window.bridge.dragMove(560, 540); window.bridge.dragMove(620, 580); window.bridge.dragEnd();');
  await wait(300);
  const after = win.getBounds();
  console.log(`[drag-test] moved dx=${after.x - before.x} dy=${after.y - before.y} (expected 120, 80)`);
  console.log('[drag-test] saved position:', JSON.stringify(state.docks[name]), 'window now at', after.x, after.y);
  // Don't leave the test position in the user's real settings.
  if (savedBefore) state.docks[name] = savedBefore; else delete state.docks[name];
  saveState();
}

// Puts a solid red window behind the dock and photographs that screen region, to prove the
// transparent margin really is transparent (and not a black box) with the current GPU setting.
async function bgTest(outFile) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const red = new BrowserWindow({ x: 200, y: 200, width: 460, height: 640, frame: false, focusable: false, show: false, skipTaskbar: true, backgroundColor: '#ff0000' });
  red.loadURL('data:text/html,<body style="margin:0;background:%23f00"></body>');
  red.showInactive();
  await wait(600);
  lastDevices = demoDevices();
  const win = createDock('devices');
  await wait(1500);
  win.setBounds({ x: 230, y: 220, width: WIN_W, height: 560 });
  await wait(2500);
  const ps = "Add-Type -AssemblyName System.Drawing; $b = New-Object Drawing.Bitmap 460,640; " +
    "$g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(200,200,0,0,$b.Size); $b.Save('" + outFile + "')";
  require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-Command', ps]);
  app.quit();
}

// ---- start --------------------------------------------------------------------------------

if (gotLock) {
  app.whenReady().then(() => {
    loadState();
    registerIpc();
    if (process.env.DOCK_BGTEST) return bgTest(process.env.DOCK_BGTEST);
    if (process.env.DOCK_SHOT) return runShot(process.env.DOCK_NAME || 'devices');

    createDock('devices');
    buildTray();
    applyPlayer();
    pollDevices();
    refreshAudio();
    scheduleAudio();
    setInterval(pollDevices, POLL_MS);

    // The packaged app starts with Windows by default; the tray checkbox turns it off.
    if (app.isPackaged && !state.autostartInit) {
      app.setLoginItemSettings({ openAtLogin: true, ...loginOpts() });
      state.autostartInit = true;
      saveState();
    }
  });
  app.on('before-quit', () => media.stop());
  app.on('window-all-closed', () => { /* tray app: keep running */ });
}
