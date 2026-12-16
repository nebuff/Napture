'use strict';

// Secondary windows and overlays only show Napture's own local UI. They never
// need to navigate to another page or open a child window, so deny both in the
// main process.
function lockNavigation(webContents) {
  if (!webContents) return;

  if (typeof webContents.setWindowOpenHandler === 'function') {
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  }

  if (typeof webContents.on !== 'function') return;

  const deny = (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
  };
  webContents.on('will-navigate', deny);
  webContents.on('will-redirect', deny);
  webContents.on('will-frame-navigate', deny);
}

module.exports = { lockNavigation };
