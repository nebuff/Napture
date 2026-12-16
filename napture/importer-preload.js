'use strict';

// Preload for the standalone importer progress window. The page is written to
// userData, so it only gets the progress subscription it renders.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureAPI', {
  onImportProgress: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('import-progress', subscription);
    return () => ipcRenderer.removeListener('import-progress', subscription);
  }
});
