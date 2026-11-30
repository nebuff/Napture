'use strict';

// Tab preload used for internal Napture pages.
const { contextBridge, ipcRenderer } = require('electron');

function isInternalPage() {
  try {
    const proto = window.location.protocol;
    const host = (window.location.hostname || '').toLowerCase();
    if (proto === 'file:' || proto === 'napture:' || proto === 'about:' || proto === 'ne:' ) return true;
    return false;
  } catch (e) {
    return false;
  }
}

async function getDrmStatus() {
  const status = { version: null, source: null, disabled: false, pending: false, error: null };
  try {
    const base = await ipcRenderer.invoke('get-widevine-status');
    if (base && typeof base === 'object') Object.assign(status, base);
  } catch (err) {
    status.error = (err && err.message) || 'Widevine status unavailable';
  }

  if (typeof navigator === 'undefined' || typeof navigator.requestMediaKeySystemAccess !== 'function') {
    status.eme = { supported: false, error: 'Encrypted Media Extensions are unavailable' };
    return status;
  }

  try {
    const access = await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
      initDataTypes: ['cenc'],
      audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }]
    }]);
    status.eme = {
      supported: !!access,
      keySystem: (access && access.keySystem) || 'com.widevine.alpha'
    };
  } catch (err) {
    status.eme = { supported: false, error: (err && err.name) || 'NotSupportedError' };
  }
  return status;
}

if (isInternalPage()) {
  try {
    contextBridge.exposeInMainWorld('naptureAPI', {
      getSettings: () => ipcRenderer.invoke('get-settings'),
      getDrmStatus,
      openSettingsWindow: (options) => ipcRenderer.send('open-settings-window', options),
      saveSetting: (key, value) => ipcRenderer.invoke('save-setting', { key, value })
    });
  } catch (e) {}
}
