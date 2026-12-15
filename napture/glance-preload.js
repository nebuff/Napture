'use strict';

// Preload for the header Napture paints around a glance page: favicon, title,
// address and close button. Only this trusted header document gets it; the page
// inside the glance gets the same preload a normal tab page gets.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureGlance', {
  close: (id) => {
    if (!id) return;
    try { ipcRenderer.send('glance:close', { id }); } catch (e) {}
  },
  onState: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('glance:state', (event, payload) => {
      try { callback(payload); } catch (e) {}
    });
  }
});
