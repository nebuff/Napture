'use strict';

// Preload for the "update available" popup. It only offers the two actions the
// card has: start the install (always a click) or dismiss the prompt.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureAPI', {
  installUpdate: () => ipcRenderer.invoke('install-update'),
  dismissUpdatePrompt: () => ipcRenderer.invoke('dismiss-update-prompt')
});
