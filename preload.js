// preload.js — safe bridge between the renderer UI and the main process.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('api', {
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: (patch) => ipcRenderer.invoke('save-config', patch),
  startServices: () => ipcRenderer.invoke('start-services'),
  stopServices: () => ipcRenderer.invoke('stop-services'),
  restartServices: () => ipcRenderer.invoke('restart-services'),
  getState: () => ipcRenderer.invoke('get-state'),
  adjustPoints: (id, amount) => ipcRenderer.invoke('adjust-points', { id, amount }),
  setPoints: (id, amount) => ipcRenderer.invoke('set-points', { id, amount }),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  // live events
  onFeed: (cb) => ipcRenderer.on('feed', (_e, d) => cb(d)),
  onWinner: (cb) => ipcRenderer.on('winner', (_e, d) => cb(d)),
  onStatus: (cb) => ipcRenderer.on('status', (_e, d) => cb(d)),
  onPoints: (cb) => ipcRenderer.on('points', (_e, d) => cb(d)),
})
