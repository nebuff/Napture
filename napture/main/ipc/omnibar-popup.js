// Omnibar popup IPC (downloads/history palette) and the page-click dismissal
// hook. The popup view lives on the window state owned by the main process.
module.exports = function registerOmnibarPopupIpc(deps) {
  const {
    ipcMain,
    app,
    fs,
    path,
    shell,
    nativeTheme,
    BrowserWindow,
    browserWindows,
    getWindowFromWebContents,
    getWindowState,
    showOmnibarPopup,
    hideOmnibarPopup,
    dismissPagePopups,
    resolveStoredThemeColor,
    sitePalette,
    setDownloadHistory,
    saveDownloadHistory,
    clearAllHistory
  } = deps;

  ipcMain.on('toggle-omnibar-popup', (event, { type, rect, data } = {}) => {
    const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    if (!win || win.isDestroyed()) return;
    const state = getWindowState(win);
    if (!state) return;

    if (state.isOmnibarPopupVisible && state.activeOmnibarPopupType === type) {
      hideOmnibarPopup(win);
      return;
    }

    const themeColor = resolveStoredThemeColor(state.activeTabId);
    const pagePalette = sitePalette.buildSitePalette(themeColor);
    const isLight = pagePalette ? pagePalette.isLight : !nativeTheme.shouldUseDarkColors;
    showOmnibarPopup(win, type, rect, isLight, pagePalette ? pagePalette.tokens : null, data || null);
  });

  ipcMain.on('hide-omnibar-popup', (event) => {
    const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    if (win && !win.isDestroyed()) {
      hideOmnibarPopup(win);
    }
  });

  ipcMain.on('set-omnibar-popup-height', (event, height) => {
    const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    if (!win || win.isDestroyed()) return;
    const state = getWindowState(win);
    if (!state || !state.omnibarPopupView || !state.isOmnibarPopupVisible) return;

    const winContentBounds = win.getContentBounds ? win.getContentBounds() : win.getBounds();
    const currentBounds = state.omnibarPopupView.getBounds();
    const maxHeight = Math.max(100, winContentBounds.height - currentBounds.y - 12);
    const clampedHeight = Math.min(Math.max(Math.round(height), 80), maxHeight);

    state.omnibarPopupView.setBounds({
      x: currentBounds.x,
      y: currentBounds.y,
      width: currentBounds.width,
      height: clampedHeight
    });
  });

  ipcMain.on('omnibar-popup-action', (event, { action, data }) => {
    const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    if (win && !win.isDestroyed()) {
      hideOmnibarPopup(win);
      if (action === 'open-download') {
        let targetPath = data && data.path;
        if (!targetPath && data && data.name) {
          targetPath = path.join(app.getPath('downloads'), data.name);
        }
        if (targetPath && fs.existsSync(targetPath)) {
          shell.openPath(targetPath);
        } else {
          shell.openPath(app.getPath('downloads'));
        }
      } else if (action === 'open-downloads-folder') {
        shell.openPath(app.getPath('downloads'));
      } else if (action === 'clear-downloads') {
        setDownloadHistory([]);
        saveDownloadHistory();
        win.webContents.send('download-updated', []);
      } else if (action === 'clear-history') {
        clearAllHistory();
        win.webContents.send('omnibar-popup-action', { action, data });
      } else {
        win.webContents.send('omnibar-popup-action', { action, data });
      }
    }
  });

  ipcMain.on('page-clicked', (event) => {
    const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    dismissPagePopups(win);
  });
};
