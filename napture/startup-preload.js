'use strict';

// Preload for the standalone startup splash window. The page is written to
// userData, so it only gets the status updates the splash renders.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureAPI', {
  onStartupProgress: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('startup-progress', subscription);
    return () => ipcRenderer.removeListener('startup-progress', subscription);
  },
  cancelSync: () => ipcRenderer.invoke('startup:cancel-sync')
});
