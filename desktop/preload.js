// Safe bridge between the web UI and the desktop shell (the page itself has no Node.js access).
const { contextBridge, ipcRenderer } = require('electron');

const info = ipcRenderer.sendSync('app-info');

contextBridge.exposeInMainWorld('docsmithDesktop', {
  platform: info.platform,
  version: info.version,
  takeOpenedFile: () => ipcRenderer.invoke('take-opened-file'),
  onOpenFile: (cb) => ipcRenderer.on('open-file', (_e, file) => cb(file)),
  saveFile: (name, data) => ipcRenderer.invoke('save-file', name, data),
});
