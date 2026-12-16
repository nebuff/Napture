'use strict';

// Preload for the trusted local mini toolbar of a real popup window. The page
// inside the popup keeps the ordinary tab preload and cannot reach this bridge.
const { contextBridge, ipcRenderer } = require('electron');

let i18n = null;
try {
  i18n = require('./i18n');
} catch (e) {
  i18n = null;
}

let currentLanguage = 'en-US';
try {
  currentLanguage = ipcRenderer.sendSync('get-language') || 'en-US';
} catch (e) {
  currentLanguage = 'en-US';
}

contextBridge.exposeInMainWorld('napturePopupChrome', {
  init: () => {
    try { return ipcRenderer.sendSync('popup-chrome:init'); } catch (e) { return null; }
  },
  onState: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const subscription = (event, state) => {
      try { callback(state); } catch (e) {}
    };
    ipcRenderer.on('popup-chrome:state', subscription);
    return () => ipcRenderer.removeListener('popup-chrome:state', subscription);
  },
  action: (action) => {
    if (!action || typeof action !== 'string') return;
    try { ipcRenderer.send('popup-chrome:action', { action }); } catch (e) {}
  },
  setSecurityPopover: (open) => {
    try { ipcRenderer.send('popup-chrome:popover', { open: !!open }); } catch (e) {}
  },
  getLanguage: () => currentLanguage,
  translate: (key, params, lang) => (i18n ? i18n.t(key, lang || currentLanguage, params) : key)
});
