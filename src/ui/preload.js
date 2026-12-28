'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lend', {
  act: (name, ...args) => ipcRenderer.invoke('act', name, ...args),
  input: (event) => ipcRenderer.send('input', event),
  onTell: (fn) => ipcRenderer.on('tell', (_e, message) => fn(message)),
});
