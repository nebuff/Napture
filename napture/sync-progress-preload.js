'use strict';

// Preload for the standalone first-sync progress window. The page is written
// to userData, so it only gets the progress subscription and its two buttons.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureAPI', {
  onSyncProgress: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('sync-progress', subscription);
    return () => ipcRenderer.removeListener('sync-progress', subscription);
  },
  cancelSync: () => ipcRenderer.invoke('sync:cancel-first-sync'),
  closeWindow: () => ipcRenderer.invoke('sync:close-progress')
});
