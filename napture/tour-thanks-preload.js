'use strict';

// Preload for the tour's thank-you window. The page is local, so it only gets
// the call it uses to close itself.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureAPI', {
  windowClose: () => ipcRenderer.send('window-close')
});
