'use strict';

// Preload for the native context menu overlay. The menu only reports its hover
// state, chosen row and bookmark drag, and loads favicon images for its rows.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureAPI', {
  loadFaviconImage: (url) => ipcRenderer.invoke('load-favicon-image', url),
  setContextMenuHovered: (hovered) => ipcRenderer.send('context-menu-hovered', !!hovered),
  contextMenuAction: (index) => ipcRenderer.send('context-menu-action', index),
  bookmarkMenuDrag: (data) => ipcRenderer.send('bookmark-menu-drag', data)
});
