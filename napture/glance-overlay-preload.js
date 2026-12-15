'use strict';

// Preload for the glance overlay: the trusted local document that paints the
// dimmed background, the animated panel shell and the round close/expand
// buttons. Only this document gets the bridge; the page inside the glance
// gets the ordinary tab preload and cannot reach the overlay.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureGlanceOverlay', {
  init: () => {
    try { return ipcRenderer.sendSync('glance:overlay-init'); } catch (e) { return null; }
  },
  onMessage: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('glance:overlay-message', (event, payload) => {
      try { callback(payload); } catch (e) {}
    });
  },
  openDone: (id) => {
    if (!id) return;
    try { ipcRenderer.send('glance:overlay-open-done', { id }); } catch (e) {}
  },
  closeDone: (id) => {
    if (!id) return;
    try { ipcRenderer.send('glance:overlay-close-done', { id }); } catch (e) {}
  },
  action: (id, action) => {
    if (!id || !action) return;
    try { ipcRenderer.send('glance:overlay-action', { id, action }); } catch (e) {}
  }
});
