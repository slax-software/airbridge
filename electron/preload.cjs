const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('airbridgeDesktop', {
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
  revealFile: (filePath) => ipcRenderer.send('file:reveal', filePath),
})
