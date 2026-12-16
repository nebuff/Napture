'use strict';

// Preload for the page colour picker overlay. The page only reports the picked
// colour or a cancel.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureAPI', {
  finishPageColorPick: (payload) => ipcRenderer.send('finish-page-color-pick', payload),
  cancelPageColorPick: () => ipcRenderer.send('cancel-page-color-pick')
});
