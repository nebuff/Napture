'use strict';

// Preload for the site permission prompt overlay. The card only translates its
// fallback text, reports its height and sends the answer back.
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

contextBridge.exposeInMainWorld('naptureAPI', {
  translate: (key, params, lang) => (i18n
    ? i18n.t(key, lang || currentLanguage, params)
    : key),
  onPermissionPrompt: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('permission-prompt:show', subscription);
    return () => ipcRenderer.removeListener('permission-prompt:show', subscription);
  },
  respondPermission: (payload) => ipcRenderer.send('permission-prompt:respond', payload),
  setPermissionPromptHeight: (height) => ipcRenderer.send('permission-prompt:resize', height)
});
