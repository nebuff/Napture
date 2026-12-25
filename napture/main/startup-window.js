'use strict';

// Small splash window shown while the main process prepares the session
// (extensions, DRM, ad blocker) before the browser window appears. It uses the
// same rounded card as the updater and importer windows, and hands the screen
// over as soon as the first real window is ready.
const fs = require('fs');
const path = require('path');
const i18n = require('../i18n');
const { getStartupHtml } = require('../startup-ui');
const { lockNavigation } = require('./navigation-lock');

// Keep the splash up long enough that a fast start does not flash it.
const MIN_VISIBLE_MS = 450;

function createStartupWindow({ app, BrowserWindow, getForceDarkEnabled }) {
  let win = null;
  let shownAt = 0;
  let closeRequested = false;
  let closeTimer = null;
  let status = null;

  function isOpen() {
    return !!(win && !win.isDestroyed());
  }

  function sendStatus(next) {
    if (!isOpen() || !next) return;
    try {
      if (win.webContents.isLoading()) return;
      win.webContents.send('startup-progress', next);
    } catch (e) {}
  }

  function open() {
    if (isOpen()) return win;

    let logoBase64 = '';
    const logoPath = path.join(__dirname, '..', 'logo.png');
    try {
      if (fs.existsSync(logoPath)) logoBase64 = fs.readFileSync(logoPath).toString('base64');
    } catch (e) {}

    const winRef = new BrowserWindow({
      width: 460,
      height: 336,
      frame: false,
      transparent: true,
      resizable: false,
      center: true,
      show: false,
      alwaysOnTop: true,
      backgroundColor: '#00000000',
      title: i18n.tr('startup_title'),
      icon: logoPath,
      webPreferences: {
        preload: path.join(__dirname, '..', 'startup-preload.js'),
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true
      }
    });
    win = winRef;
    shownAt = 0;
    closeRequested = false;
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }

    lockNavigation(win.webContents);

    win.once('ready-to-show', () => {
      if (win !== winRef || winRef.isDestroyed() || closeRequested) return;
      winRef.show();
      shownAt = Date.now();
      if (status) sendStatus(status);
    });
    win.webContents.on('did-finish-load', () => {
      if (win !== winRef) return;
      if (status) sendStatus(status);
    });
    win.on('closed', () => {
      if (win === winRef) {
        win = null;
        shownAt = 0;
      }
    });

    try {
      const userData = app.getPath('userData');
      const htmlPath = path.join(userData, 'startup.html');
      let forceDarkMode = false;
      try {
        forceDarkMode = typeof getForceDarkEnabled === 'function' && !!getForceDarkEnabled();
      } catch (e) {}
      fs.writeFileSync(htmlPath, getStartupHtml(logoBase64, app.getVersion(), { forceDarkMode }), 'utf8');
      fs.writeFileSync(
        path.join(userData, 'startup-page.js'),
        fs.readFileSync(path.join(__dirname, '..', 'pages', 'startup-page.js'), 'utf8'),
        'utf8'
      );
      fs.writeFileSync(
        path.join(userData, 'locale.js'),
        i18n.clientLocaleCode(i18n.getActiveLanguage()),
        'utf8'
      );
      winRef.loadFile(htmlPath);
    } catch (e) {
      console.error('Failed to write/load the startup page:', e);
      try { winRef.destroy(); } catch (err) {}
      if (win === winRef) {
        win = null;
        shownAt = 0;
      }
    }
    return isOpen() ? win : null;
  }

  function setStatus(next) {
    if (!next || typeof next !== 'object') return;
    status = Object.assign({}, status || {}, next);
    sendStatus(status);
  }

  function close() {
    if (!isOpen()) return;
    closeRequested = true;
    const winRef = win;
    const finish = () => {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
      if (win !== winRef || winRef.isDestroyed()) return;
      try { winRef.close(); } catch (e) {}
    };
    if (!shownAt) {
      finish();
      return;
    }
    const remaining = MIN_VISIBLE_MS - (Date.now() - shownAt);
    if (remaining <= 0) finish();
    else if (!closeTimer) closeTimer = setTimeout(finish, remaining);
  }

  return { open, close, setStatus, isOpen };
}

module.exports = createStartupWindow;
