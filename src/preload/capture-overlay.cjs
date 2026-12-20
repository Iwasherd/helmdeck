// Preload for the area-capture overlay: the page gets only these two IPC sends.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('captureOverlay', {
  selected: (reqId, displayId, rect) => ipcRenderer.send('capture-area:selected', reqId, displayId, rect),
  cancel: (reqId) => ipcRenderer.send('capture-area:cancel', reqId),
});
