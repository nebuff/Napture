'use strict';

// Preload for the standalone updater window. The page is written to userData,
// so it only gets the progress events and the cancel call.
const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel, callback) => {
  const subscription = (event, ...args) => callback(...args);
  ipcRenderer.on(channel, subscription);
  return () => ipcRenderer.removeListener(channel, subscription);
};

contextBridge.exposeInMainWorld('naptureAPI', {
  cancelUpdate: () => ipcRenderer.invoke('cancel-update'),
  onUpdateDownloadProgress: (callback) => subscribe('update-download-progress', (data) => callback(data)),
  onUpdateDownloadError: (callback) => subscribe('update-download-error', (data) => callback(data)),
  onUpdateDownloadCancelled: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('update-download-cancelled', subscription);
    return () => ipcRenderer.removeListener('update-download-cancelled', subscription);
  }
});
