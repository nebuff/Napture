'use strict';

// Preload for the address-bar suggestions overlay. The view only returns the
// row the user picked.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureAPI', {
  selectSuggestion: (sug) => ipcRenderer.send('select-suggestion', sug)
});
