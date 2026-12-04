'use strict';

// Preload for the card Napture paints around an in-app popup: the dimmed
// backdrop, the header with the page title and the close button.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('napturePopupChrome', {
  close: (id) => {
    if (!id) return;
    try { ipcRenderer.send('napture-popup:close', { id }); } catch (e) {}
  },
  onLayout: (callback) => {
    ipcRenderer.on('napture-popup:layout', (event, payload) => {
      try { callback(payload); } catch (e) {}
    });
  },
  onUpdate: (callback) => {
    ipcRenderer.on('napture-popup:update', (event, payload) => {
      try { callback(payload); } catch (e) {}
    });
  }
});
