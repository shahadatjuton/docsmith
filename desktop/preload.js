// Safe bridge between the web UI and the desktop shell (the page itself has no Node.js access).
const { contextBridge, ipcRenderer } = require('electron');

const info = ipcRenderer.sendSync('app-info');

contextBridge.exposeInMainWorld('docsmithDesktop', {
  platform: info.platform,
  version: info.version,
  takeOpenedFiles: () => ipcRenderer.invoke('take-opened-files'),
  onOpenFiles: (cb) => ipcRenderer.on('open-files', (_e, req) => cb(req)),
  saveFile: (name, data) => ipcRenderer.invoke('save-file', name, data),
  aiKeyStatus: () => ipcRenderer.invoke('ai-key-status'),
  setAiKey: (key) => ipcRenderer.invoke('set-ai-key', key),
});
