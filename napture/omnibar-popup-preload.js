'use strict';

// Preload for the native dropdown overlays (downloads, history, containers and
// active widgets). The overlay only gets the menu actions and data it shows.
const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel, callback) => {
  const subscription = (event, ...args) => callback(...args);
  ipcRenderer.on(channel, subscription);
  return () => ipcRenderer.removeListener(channel, subscription);
};

contextBridge.exposeInMainWorld('naptureAPI', {
  startDragDownload: (itemData) => ipcRenderer.send('start-drag-download', itemData),
  loadFaviconImage: (url) => ipcRenderer.invoke('load-favicon-image', url),
  getRecentDownloads: () => ipcRenderer.invoke('get-recent-downloads'),
  onDownloadUpdated: (callback) => subscribe('download-updated', (data) => callback(data)),
  getHistory: (query, limit) => ipcRenderer.invoke('get-history', query, limit),
  getSuggestions: (query) => ipcRenderer.invoke('get-suggestions', query),
  updateSuggestionsOverlay: (payload) => ipcRenderer.send('update-suggestions-overlay', payload),
  hideOmnibarPopup: () => ipcRenderer.send('hide-omnibar-popup'),
  activeWidgetsOverlayHover: (hovered) => ipcRenderer.send('active-widgets-overlay-hover', !!hovered),
  setOmnibarPopupHeight: (height) => ipcRenderer.send('set-omnibar-popup-height', height),
  omnibarPopupAction: (action, data) => ipcRenderer.send('omnibar-popup-action', { action, data })
});
