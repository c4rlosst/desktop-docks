const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bridge', {
  // data from the main process
  onUpdate: (cb) => ipcRenderer.on('devices', (_e, payload) => cb(payload)),
  onAudio: (cb) => ipcRenderer.on('audio', (_e, payload) => cb(payload)),
  onMedia: (cb) => ipcRenderer.on('media', (_e, payload) => cb(payload)),
  onSys: (cb) => ipcRenderer.on('sys', (_e, payload) => cb(payload)),
  onWallpaperPause: (cb) => ipcRenderer.on('wallpaper-pause', (_e, paused) => cb(paused)),
  onTheme: (cb) => ipcRenderer.on('theme', (_e, payload) => cb(payload)), // { theme, resolved }
  // theme window
  getTheme: () => ipcRenderer.invoke('theme:get'),
  setTheme: (patch) => ipcRenderer.invoke('theme:set', patch),
  // actions
  setAudio: (id) => ipcRenderer.invoke('audio:set', id),
  audioWanted: (on) => ipcRenderer.send('audio-wanted', !!on),
  mediaCmd: (cmd) => ipcRenderer.send('media-cmd', cmd),
  // window behaviour (see renderer/common.js)
  setInteractive: (on) => ipcRenderer.send('interactive', !!on),
  dragStart: (x, y) => ipcRenderer.send('drag-start', x, y),
  dragMove: (x, y) => ipcRenderer.send('drag-move', x, y),
  dragEnd: () => ipcRenderer.send('drag-end'),
  resize: (height) => ipcRenderer.send('resize', height),
  ready: () => ipcRenderer.send('ready'),
});
