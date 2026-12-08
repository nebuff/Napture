// Preload for the standalone "What's new" window. The page is written to
// userData, so it only receives the small bridge it needs to close itself and
// hand links to the user's real browser.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureWhatsNew', {
  close: (options) => ipcRenderer.send('whats-new:close', options),
  openExternal: (url) => ipcRenderer.invoke('whats-new:open-external', url)
});
