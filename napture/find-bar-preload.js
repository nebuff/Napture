'use strict';

// Preload for the in-page find bar overlay.
const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel, callback) => {
  const subscription = (event, ...args) => callback(...args);
  ipcRenderer.on(channel, subscription);
  return () => ipcRenderer.removeListener(channel, subscription);
};

contextBridge.exposeInMainWorld('findBarAPI', {
  query: (payload) => ipcRenderer.send('find-bar:query', payload || {}),
  next: (forward) => ipcRenderer.send('find-bar:next', { forward: forward !== false }),
  close: () => ipcRenderer.send('find-bar:close'),
  onShow: (callback) => subscribe('find-bar:show', (data) => callback(data || {})),
  onResult: (callback) => subscribe('find-bar:result', (data) => callback(data || {}))
});
