const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, nativeTheme, dialog, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const devices = require('./devices');
const audio = require('./audio');
const media = require('./media');
const system = require('./system');
const wallpaper = require('./wallpaper');
const themes = require('./theme');

const POLL_MS = 60_000; // batteries: once a minute
const POLL_DOWN_MS = 20_000; // while a device isn't connected, look again sooner so it shows up quickly
const AUDIO_POLL_EXPANDED_MS = 20_000;
const AUDIO_POLL_COLLAPSED_MS = 90_000; // only the collapsed summary needs it
const HISTORY_MAX_AGE = 24 * 3600 * 1000;
const HISTORY_MIN_GAP = 5 * 60 * 1000;
const WIN_W = 372; // 316px cards + 2 x 28px margin for the card shadow
const MARGIN = 28;
const GAP = 8;

// Every dock is a small transparent window with its own page. `slot` is its default place in
// the row along the bottom of the screen, counted from the right.
const DOCKS = {
  devices: { page: 'index.html', label: 'Devices & audio', slot: 0 },
  player: { page: 'player.html', label: 'Now Playing', slot: 1 },
  clock: { page: 'clock.html', label: 'Clock & calendar', slot: 2 },
  system: { page: 'system.html', label: 'System stats', slot: 3 },
};
const DEFAULT_ENABLED = { devices: true, player: true, clock: true, system: true };

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

const wins = {}; // dock name -> BrowserWindow
const drags = new Map(); // window id -> drag in progress
let tray;
let state = {
  docks: {}, // saved window positions
  history: {}, // battery history per device
  enabled: { ...DEFAULT_ENABLED }, // which docks are shown
  hiddenDevices: [], // device ids switched off in the tray
  audioSwitcher: true,
  wallpaper: { file: null, enabled: false, paused: false },
  theme: { ...themes.DEFAULT_THEME },
  autostartInit: false, // legacy
  autostartV2: false,
};
let lastSaved = '';
let lastDevices = [];
let lastAudio = [];
let lastMedia = null;
let lastSys = null;
let audioWanted = true;
let audioTimer = null;

// ---- persistence --------------------------------------------------------------------------

const stateFile = () => path.join(app.getPath('userData'), 'state.json');

function loadState() {
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile(), 'utf8').replace(/^﻿/, ''));
    state = { ...state, ...saved, docks: { ...(saved.docks || {}) } };
    if (saved.bounds && !saved.docks) state.docks.devices = saved.bounds; // oldest versions
    // Older versions only knew about the player toggle.
    state.enabled = { ...DEFAULT_ENABLED, ...(saved.enabled || (saved.player === false ? { player: false } : {})) };
    state.wallpaper = { file: null, enabled: false, paused: false, ...(saved.wallpaper || {}) };
    state.theme = themes.sanitize(saved.theme);
    lastSaved = JSON.stringify(state);
  } catch { /* first run */ }
}

function saveState() {
  if (process.env.DOCK_SHOT) return; // screenshot / test runs never touch the saved settings
  const json = JSON.stringify(state);
  if (json === lastSaved) return; // don't touch the disk when nothing changed
  try {
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), json);
    lastSaved = json;
  } catch { /* non-fatal */ }
}

// ---- rendering mode -----------------------------------------------------------------------

// The widgets are static UI, so software rendering costs nothing and saves the ~100 MB GPU
// process. (DOCK_GPU=1 turns acceleration back on for debugging.)
if (gotLock) loadState();
if (process.env.DOCK_THEME) { // dev: try a theme without saving it, e.g. {"mode":"light","accent":"#fb7185","tint":true}
  try { state.theme = themes.sanitize(JSON.parse(process.env.DOCK_THEME)); } catch { /* ignore */ }
}
if (process.env.DOCK_GPU !== '1') app.disableHardwareAcceleration();
// All docks come from the same app, so let them share a renderer process.
app.commandLine.appendSwitch('process-per-site');
// Chromium stops painting a window it thinks is covered, and a transparent one can come back as a
// white box. The docks are tiny, so keep them painting.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// ---- windows ------------------------------------------------------------------------------

function defaultPosition(name) {
  const { workArea: w } = screen.getPrimaryDisplay();
  const slot = DOCKS[name].slot;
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
    backgroundColor: '#00000000', // fully transparent, never the default white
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
  win.loadFile(path.join(__dirname, 'renderer', DOCKS[name].page), { query: { theme: JSON.stringify(resolvedTheme()) } });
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

// ---- which docks / devices are shown ------------------------------------------------------

const visibleDevices = () => devices.filter((d) => !state.hiddenDevices.includes(d.id));
const devicesHaveContent = () => visibleDevices().length > 0 || state.audioSwitcher;
const wantsDock = (name) => !!state.enabled[name] && (name !== 'devices' || devicesHaveContent());

// Opens or closes a dock to match the settings, and starts or stops whatever feeds it, so a
// hidden dock costs nothing.
function applyDock(name) {
  const want = wantsDock(name);
  if (want && !wins[name]) createDock(name);
  if (!want && wins[name]) wins[name].close();

  if (name === 'player') {
    if (want) media.start(onMedia);
    else { media.stop(); lastMedia = null; }
  } else if (name === 'system') {
    if (want) system.start(onSys);
    else { system.stop(); lastSys = null; }
  } else if (name === 'devices') {
    if (want) { pollDevices(); refreshAudio(); }
  }
}

function setDockEnabled(name, on) {
  state.enabled[name] = on;
  saveState();
  applyDock(name);
}

function setDeviceVisible(id, on) {
  const hidden = new Set(state.hiddenDevices);
  if (on) hidden.delete(id); else hidden.add(id);
  state.hiddenDevices = [...hidden];
  saveState();
  lastDevices = lastDevices.filter((d) => !hidden.has(d.id));
  wins.devices?.webContents.send('devices', lastDevices);
  applyDock('devices');
  if (on) pollDevices();
}

function setAudioSwitcher(on) {
  state.audioSwitcher = on;
  saveState();
  applyDock('devices');
  refreshAudio();
}

// ---- theme --------------------------------------------------------------------------------

// What the docks need: "Match Windows" resolved to light or dark.
function resolvedTheme() {
  const t = state.theme;
  const mode = t.mode === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : t.mode;
  return { mode, accent: t.accent, tint: t.tint && !!t.accent, bars: t.bars, status: t.status };
}

const themePayload = () => ({ theme: state.theme, resolved: resolvedTheme(), modes: themes.MODES, colors: themes.COLORS, statuses: themes.STATUS });

function setTheme(patch) {
  state.theme = themes.sanitize(patch, state.theme);
  saveState();
  const payload = themePayload();
  for (const w of Object.values(wins)) if (!w.isDestroyed()) w.webContents.send('theme', payload);
  if (themeWin && !themeWin.isDestroyed()) themeWin.webContents.send('theme', payload);
  refreshTray();
  return payload;
}

let themeWin = null;
function openThemeWindow() {
  if (themeWin && !themeWin.isDestroyed()) { themeWin.show(); themeWin.focus(); return; }
  themeWin = new BrowserWindow({
    width: 440,
    height: 870,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    autoHideMenuBar: true,
    title: 'Desktop Docks - Theme',
    backgroundColor: '#12141f',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, spellcheck: false },
  });
  themeWin.removeMenu();
  themeWin.loadFile(path.join(__dirname, 'renderer', 'theme.html'));
  themeWin.on('closed', () => { themeWin = null; });
}

// ---- animated wallpaper -------------------------------------------------------------------

async function applyWallpaper() {
  const w = state.wallpaper;
  wallpaper.setPaused(w.paused);
  if (!w.enabled || !w.file) { wallpaper.hide(); return; }
  if (!fs.existsSync(w.file)) {
    w.enabled = false;
    saveState();
    refreshTray();
    return;
  }
  const res = await wallpaper.show(w.file, path.join(__dirname, 'preload.js'));
  if (!res.ok) {
    console.error('[wallpaper]', res.reason);
    w.enabled = false;
    saveState();
    refreshTray();
    dialog.showErrorBox('Animated wallpaper', 'Could not attach the wallpaper to the desktop.\n\n' + res.reason);
  }
}

async function chooseWallpaper() {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Choose a video or animation for your wallpaper',
    filters: [{ name: 'Video or animation', extensions: wallpaper.EXTENSIONS }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths[0]) return;
  state.wallpaper = { ...state.wallpaper, file: filePaths[0], enabled: true };
  saveState();
  refreshTray();
  applyWallpaper();
}

// ---- tray ---------------------------------------------------------------------------------

// The packaged exe and a dev run (`npm start`) must not share one startup entry: both are named
// "electron.app.Electron" by default, so whichever ran last used to overwrite the other.
// The packaged app starts through DocksGuard.exe, which brings the docks back if they crash.
const guardExe = () => {
  const p = path.join(path.dirname(process.execPath), 'DocksGuard.exe');
  return app.isPackaged && fs.existsSync(p) ? p : null;
};
const loginOpts = () => ({
  name: app.isPackaged ? 'DesktopDocks' : 'DesktopDocks-dev',
  path: guardExe() || process.execPath,
  args: app.isPackaged ? [] : [app.getAppPath()],
});

// Electron's getLoginItemSettings ignores a custom entry name, so ask the registry directly.
const RUN_KEY = ['HKCU', 'Software', 'Microsoft', 'Windows', 'CurrentVersion', 'Run'].join(String.fromCharCode(92));
function launchesAtLogin() {
  try {
    const out = execFileSync('reg.exe', ['query', RUN_KEY, '/v', loginOpts().name], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    return out.toString().includes(loginOpts().name);
  } catch {
    return false; // value not there
  }
}

function buildMenu() {
  return Menu.buildFromTemplate([
    { label: 'Docks', enabled: false },
    ...Object.entries(DOCKS).map(([name, d]) => ({
      label: d.label,
      type: 'checkbox',
      checked: !!state.enabled[name],
      click: (item) => setDockEnabled(name, item.checked),
    })),
    { type: 'separator' },
    {
      label: 'Show in devices dock',
      submenu: [
        ...devices.map((d) => ({
          label: d.name,
          type: 'checkbox',
          checked: !state.hiddenDevices.includes(d.id),
          click: (item) => setDeviceVisible(d.id, item.checked),
        })),
        { type: 'separator' },
        { label: 'Audio switcher', type: 'checkbox', checked: state.audioSwitcher, click: (item) => setAudioSwitcher(item.checked) },
      ],
    },
    {
      label: 'Animated wallpaper',
      submenu: [
        {
          label: state.wallpaper.file ? 'On: ' + path.basename(state.wallpaper.file) : 'On',
          type: 'checkbox',
          enabled: !!state.wallpaper.file,
          checked: state.wallpaper.enabled,
          click: (item) => { state.wallpaper.enabled = item.checked; saveState(); refreshTray(); applyWallpaper(); },
        },
        { label: 'Choose video or animation…', click: chooseWallpaper },
        {
          label: 'Pause',
          type: 'checkbox',
          enabled: state.wallpaper.enabled,
          checked: state.wallpaper.paused,
          click: (item) => { state.wallpaper.paused = item.checked; saveState(); wallpaper.setPaused(item.checked); },
        },
        {
          label: 'Remove',
          enabled: !!state.wallpaper.file,
          click: () => { state.wallpaper = { file: null, enabled: false, paused: false }; saveState(); refreshTray(); applyWallpaper(); },
        },
      ],
    },
    {
      label: 'Theme',
      submenu: [
        ...themes.MODES.map((m) => ({
          label: m.name,
          type: 'radio',
          checked: state.theme.mode === m.id,
          click: () => setTheme({ mode: m.id }),
        })),
        { type: 'separator' },
        ...themes.COLORS.map((c) => ({
          label: c.name,
          type: 'radio',
          checked: state.theme.accent === c.accent,
          click: () => setTheme({ accent: c.accent, tint: !!c.accent }),
        })),
        {
          label: themes.COLORS.some((c) => c.accent === state.theme.accent) ? 'Custom color…' : 'Custom: ' + state.theme.accent,
          type: 'radio',
          checked: !themes.COLORS.some((c) => c.accent === state.theme.accent),
          click: openThemeWindow,
        },
        { type: 'separator' },
        { label: 'Theme window…', click: openThemeWindow },
      ],
    },
    { type: 'separator' },
    { label: 'Refresh now', click: () => { pollDevices(); refreshAudio(); } },
    {
      label: 'Start with Windows',
      type: 'checkbox',
      checked: launchesAtLogin(),
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, ...loginOpts() }),
    },
    { label: 'Reset dock positions', click: resetPositions },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);
}

function buildTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png')));
  tray.setToolTip('Desktop Docks');
  refreshTray();
}

const refreshTray = () => tray?.setContextMenu(buildMenu());

// ---- batteries ----------------------------------------------------------------------------

function recordHistory(id, percent) {
  const now = Date.now();
  const list = (state.history[id] || []).filter(([t]) => now - t < HISTORY_MAX_AGE);
  const last = list[list.length - 1];
  if (!last || now - last[0] >= HISTORY_MIN_GAP || last[1] !== percent) list.push([now, percent]);
  state.history[id] = list;
}

async function pollDevices() {
  if (!wins.devices) return lastDevices; // nobody is looking: don't wake the dongles
  lastDevices = await Promise.all(visibleDevices().map(async (d) => {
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

let pollTimer = null;
function schedulePoll() {
  clearTimeout(pollTimer);
  const someoneDown = lastDevices.some((d) => d.state !== 'ok');
  pollTimer = setTimeout(async () => {
    await pollDevices();
    schedulePoll();
  }, someoneDown ? POLL_DOWN_MS : POLL_MS);
}

// ---- audio --------------------------------------------------------------------------------

async function refreshAudio() {
  if (!wins.devices && !process.env.DOCK_SHOT) return lastAudio;
  if (!state.audioSwitcher) {
    lastAudio = [];
  } else {
    try {
      lastAudio = await audio.list();
    } catch (err) {
      console.error('[audio]', err.message);
      return lastAudio;
    }
  }
  wins.devices?.webContents.send('audio', lastAudio);
  return lastAudio;
}

// Polling is the expensive part (it spawns PowerShell), so do it rarely while collapsed.
function scheduleAudio() {
  clearTimeout(audioTimer);
  audioTimer = setTimeout(async () => {
    if (state.audioSwitcher && wins.devices) await refreshAudio();
    scheduleAudio();
  }, audioWanted ? AUDIO_POLL_EXPANDED_MS : AUDIO_POLL_COLLAPSED_MS);
}

// ---- now playing / system -----------------------------------------------------------------

function onMedia(m) {
  // Artwork is only sent when the track changes, so keep the previous one for new windows.
  lastMedia = m.available === false ? m : { ...lastMedia, ...m };
  wins.player?.webContents.send('media', m);
}

function onSys(s) {
  lastSys = s;
  wins.system?.webContents.send('sys', s);
}

// ---- IPC ----------------------------------------------------------------------------------

function registerIpc() {
  ipcMain.on('ready', (e) => {
    const win = winOf(e);
    const name = nameOf(win);
    if (name === 'devices') {
      if (lastDevices.length) win.webContents.send('devices', lastDevices);
      win.webContents.send('audio', lastAudio);
    } else if (name === 'player' && lastMedia) {
      win.webContents.send('media', lastMedia);
    } else if (name === 'system' && lastSys) {
      win.webContents.send('sys', lastSys);
    }
  });
  ipcMain.handle('theme:get', () => themePayload());
  ipcMain.handle('theme:set', (_e, patch) => setTheme(patch));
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

function demoSys() {
  return { cpu: 34, threads: 16, ram: { used: 11.2 * 2 ** 30, total: 31.9 * 2 ** 30 }, gpu: { util: 71, vram: 2.4 * 2 ** 30 } };
}

async function runShot(name) {
  const demo = !!process.env.DOCK_DEMO;
  if (name === 'devices') {
    if (demo) lastDevices = demoDevices(); else await pollDevicesForShot();
    await refreshAudio();
  } else if (name === 'player') {
    lastMedia = demoMedia();
  } else if (name === 'system') {
    lastSys = demo ? demoSys() : null;
    if (!demo) {
      await new Promise((resolve) => { system.start((s) => { lastSys = s; }); setTimeout(resolve, 7000); });
    }
  }
  const win = createDock(name);
  win.webContents.once('did-finish-load', async () => {
    if (process.env.DOCK_COLLAPSED) {
      await win.webContents.executeJavaScript('document.getElementById("audio-toggle")?.click()');
    }
    if (process.env.DOCK_TEST_DRAG) await testDrag(win);
    await new Promise((r) => setTimeout(r, 2000)); // let animations and the resize settle
    fs.writeFileSync(process.env.DOCK_SHOT, (await win.webContents.capturePage()).toPNG());
    system.stop();
    app.quit();
  });
}

// Drives the theme window the way a person would (click a swatch, drag the picker, flip the
// tint switch) and reports what a live dock ends up looking like. Saves nothing.
async function themeTest(outFile) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  lastMedia = demoMedia();
  const dock = createDock('player');
  await new Promise((r) => dock.webContents.once('did-finish-load', r));
  openThemeWindow();
  await new Promise((r) => themeWin.webContents.once('did-finish-load', r));
  await wait(600);
  const t = themeWin.webContents;
  const dockState = () => dock.webContents.executeJavaScript(
    '(() => { const r = document.documentElement; return JSON.stringify({ mode: r.dataset.mode, accent: r.style.getPropertyValue("--accent") || null, tint: r.dataset.tint || null, card: getComputedStyle(document.querySelector(".card")).backgroundImage.slice(0, 60) }); })()');
  const step = async (label, js) => { await t.executeJavaScript(`(() => { ${js} })()`); await wait(400); console.log(`[theme-test] ${label}: theme=${JSON.stringify(state.theme)} dock=${await dockState()}`); };

  console.log('[theme-test] start: theme=' + JSON.stringify(state.theme) + ' dock=' + await dockState());
  await step('click "Light"', 'document.querySelector(\'#modes [data-id="light"]\').click()');
  await step('click "Rose"', 'document.querySelector(\'#colors [data-accent="#fb7185"]\').click()');
  await step('picker -> #22c55e', 'const p = document.getElementById("picker"); p.value = "#22c55e"; p.dispatchEvent(new Event("input", { bubbles: true }))');
  await step('hex -> 8b5cf6', 'const h = document.getElementById("hex"); h.value = "8b5cf6"; h.dispatchEvent(new Event("input", { bubbles: true }))');
  await step('hex -> junk (ignored)', 'const h = document.getElementById("hex"); h.value = "zzz"; h.dispatchEvent(new Event("input", { bubbles: true }))');
  await step('tint off', 'document.getElementById("tint").click()');
  await step('click "Match Windows"', 'document.querySelector(\'#modes [data-id="system"]\').click()');
  await step('click "Default"', 'document.querySelector(\'#colors .default\').click()');
  await step('reset button', 'document.getElementById("reset").click()');
  await step('click "Ocean"', 'document.querySelector(\'#colors [data-accent="#38bdf8"]\').click()');
  // bars & rings
  const bars = () => dock.webContents.executeJavaScript(
    '(() => { const s = document.documentElement.style; return JSON.stringify({ ok: s.getPropertyValue("--ok") || null, mid: s.getPropertyValue("--mid") || null, low: s.getPropertyValue("--low") || null, chg: s.getPropertyValue("--chg") || null }); })()');
  const stepB = async (label, js) => { await t.executeJavaScript(`(() => { ${js} })()`); await wait(400); console.log(`[theme-test] ${label}: bars=${JSON.stringify(state.theme.bars)} status=${JSON.stringify(state.theme.status)} dock=${await bars()}`); };
  await stepB('level Good -> #ff00aa', 'const i = document.querySelector(\'#levels [data-id="ok"] input\'); i.value = "#ff00aa"; i.dispatchEvent(new Event("input", { bubbles: true }))');
  await stepB('level Low  -> #00ffcc', 'const i = document.querySelector(\'#levels [data-id="low"] input\'); i.value = "#00ffcc"; i.dispatchEvent(new Event("input", { bubbles: true }))');
  await stepB('Good Reset', 'document.querySelector(\'#levels [data-id="ok"] button\').click()');
  await stepB('"One color"', 'document.querySelector(\'#barmode [data-bars="one"]\').click()');
  await stepB('one color -> #a3e635', 'const i = document.getElementById("barpicker"); i.value = "#a3e635"; i.dispatchEvent(new Event("input", { bubbles: true }))');
  await stepB('"By level"', 'document.querySelector(\'#barmode [data-bars="level"]\').click()');
  await stepB('reset button', 'document.getElementById("reset").click()');
  await step('click "Ocean" again', 'document.querySelector(\'#colors [data-accent="#38bdf8"]\').click()');
  await stepB('level Fair -> #f97316 (kept for screenshot)', 'const i = document.querySelector(\'#levels [data-id="mid"] input\'); i.value = "#f97316"; i.dispatchEvent(new Event("input", { bubbles: true }))');
  await wait(500);
  if (outFile) fs.writeFileSync(outFile, (await themeWin.webContents.capturePage()).toPNG());
  app.quit();
}

// Reads real batteries for a screenshot without needing the dock window to exist yet.
async function pollDevicesForShot() {
  lastDevices = await Promise.all(visibleDevices().map(async (d) => {
    const result = await d.poll().catch((err) => ({ state: 'error', detail: err.message }));
    return { id: d.id, name: d.name, kind: d.kind, ...result, history: state.history[d.id] || [] };
  }));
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
  const win = createDock(process.env.DOCK_NAME || 'devices');
  await wait(1500);
  win.setBounds({ x: 230, y: 220, width: WIN_W, height: 560 });
  await wait(2500);
  const ps = "Add-Type -AssemblyName System.Drawing; $b = New-Object Drawing.Bitmap 460,640; " +
    "$g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(200,200,0,0,$b.Size); $b.Save('" + outFile + "')";
  require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-Command', ps]);
  app.quit();
}

// Attaches a wallpaper, briefly shows the desktop (Win+D equivalent), photographs the screen and
// restores the user's windows. Does not touch saved settings.
async function wallTest(file, outFile) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const res = await wallpaper.show(file, path.join(__dirname, 'preload.js'));
  console.log('[wall-test]', JSON.stringify(res));
  if (!outFile) { // inspection mode: stay attached for a while so another tool can examine the desktop
    await wait(25000);
    wallpaper.hide();
    return app.quit();
  }
  await wait(3000);
  const ps =
    "Add-Type -AssemblyName System.Windows.Forms, System.Drawing; " +
    "Add-Type -Namespace W -Name K -MemberDefinition '[System.Runtime.InteropServices.DllImport(\"user32.dll\")] public static extern void keybd_event(byte vk, byte scan, int flags, int extra);'; " +
    "function WinD { [W.K]::keybd_event(0x5B,0,0,0); [W.K]::keybd_event(0x44,0,0,0); [W.K]::keybd_event(0x44,0,2,0); [W.K]::keybd_event(0x5B,0,2,0) }; " +
    "WinD; Start-Sleep -Seconds 2; $s = [Windows.Forms.Screen]::PrimaryScreen.Bounds; " +
    "$b = New-Object Drawing.Bitmap $s.Width, $s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen($s.Location, [Drawing.Point]::Empty, $s.Size); " +
    "$b.Save('" + outFile + "'); Start-Sleep -Milliseconds 500; WinD";
  require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-Command', ps]);
  wallpaper.hide();
  app.quit();
}

// ---- start --------------------------------------------------------------------------------

if (gotLock) {
  app.whenReady().then(() => {
    registerIpc();
    if (process.env.DOCK_BGTEST) return bgTest(process.env.DOCK_BGTEST);
    if (process.env.DOCK_WALLTEST) return wallTest(process.env.DOCK_WALLTEST, process.env.DOCK_SHOT);
    if (process.env.DOCK_THEMETEST) return themeTest(process.env.DOCK_SHOT);
    if (process.env.DOCK_SHOT) return runShot(process.env.DOCK_NAME || 'devices');

    buildTray();
    applyWallpaper(); // first, so the docks open on top of it
    for (const name of Object.keys(DOCKS)) applyDock(name);
    scheduleAudio();
    schedulePoll();

    // A hidden wallpaper shouldn't keep decoding video: pause while the screen is locked.
    powerMonitor.on('lock-screen', () => wallpaper.setLocked(true));
    powerMonitor.on('unlock-screen', () => wallpaper.setLocked(false));
    screen.on('display-metrics-changed', () => wallpaper.refit());
    nativeTheme.on('updated', () => { if (state.theme.mode === 'system') setTheme({}); }); // Windows switched light/dark

    // The packaged app starts with Windows by default; the tray checkbox turns it off.
    if (app.isPackaged && !state.autostartV2) {
      app.setLoginItemSettings({ openAtLogin: false }); // remove the old shared "electron.app.Electron" entry
      app.setLoginItemSettings({ openAtLogin: true, ...loginOpts() });
      state.autostartV2 = true;
      state.autostartGuard = !!guardExe();
      saveState();
    } else if (app.isPackaged && guardExe() && !state.autostartGuard) {
      // Point an existing entry at the guard, but only if the user hasn't switched it off.
      if (launchesAtLogin()) app.setLoginItemSettings({ openAtLogin: true, ...loginOpts() });
      state.autostartGuard = true;
      saveState();
    }
  });
  app.on('before-quit', () => { media.stop(); system.stop(); });
  app.on('window-all-closed', () => { /* tray app: keep running */ });
}
