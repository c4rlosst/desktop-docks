const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bridge', {
  onUpdate: (cb) => ipcRenderer.on('devices', (_e, payload) => cb(payload)),
  onAudio: (cb) => ipcRenderer.on('audio', (_e, payload) => cb(payload)),
  onMode: (cb) => ipcRenderer.on('mode', (_e, mode) => cb(mode)),
  setAudio: (id) => ipcRenderer.invoke('audio:set', id),
  setInteractive: (on) => ipcRenderer.send('interactive', !!on),
  resize: (height) => ipcRenderer.send('resize', height),
  ready: () => ipcRenderer.send('ready'),
});
