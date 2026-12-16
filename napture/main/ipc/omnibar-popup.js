// Omnibar popup IPC (downloads/history palette) and the page-click dismissal
// hook. The popup view lives on the window state owned by the main process.
const { openDownloadedFileSafely, fileNameFromPath, mimeTypeFromFileName } = require('../../download-safety');

module.exports = function registerOmnibarPopupIpc(deps) {
  const {
    ipcMain,
    app,
    fs,
    path,
    shell,
    dialog,
    nativeTheme,
    BrowserWindow,
    browserWindows,
    getWindowFromWebContents,
    getWindowState,
    showOmnibarPopup,
    positionOmnibarPopup,
    activeWidgetPopupPosition,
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

    // The Active Widgets menu is a hover surface. Re-showing it refreshes the
    // snapshot instead of dismissing it while the pointer is still on it.
    if (state.isOmnibarPopupVisible && state.activeOmnibarPopupType === type && type !== 'active-widgets') {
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

  // The native menu is a separate view, so its pointer enter/leave has to be
  // relayed to the chrome renderer. The renderer keeps the menu open while the
  // pointer is inside the overlay and closes it when the pointer leaves.
  ipcMain.on('active-widgets-overlay-hover', (event, hovered) => {
    const win = getWindowFromWebContents(event.sender);
    if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) return;
    win.webContents.send('active-widgets-overlay-hover', !!hovered);
  });

  ipcMain.on('set-omnibar-popup-height', (event, height) => {
    const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    if (!win || win.isDestroyed()) return;
    const state = getWindowState(win);
    if (!state || !state.omnibarPopupView || !state.isOmnibarPopupVisible) return;

    const winContentBounds = win.getContentBounds ? win.getContentBounds() : win.getBounds();
    const currentBounds = state.omnibarPopupView.getBounds();
    const isActiveWidgets = state.activeOmnibarPopupType === 'active-widgets';
    const measuredHeight = Math.max(80, Math.round(Number(height) || 80));
    let availableHeight = winContentBounds.height - currentBounds.y - 12;
    let nextX = currentBounds.x;
    let nextY = currentBounds.y;

    // Regular menus are placed from the measured height, not from the open-time
    // estimate: a download row is about twice as tall as an item, so an
    // estimate-based y left the taller menu below the window edge and the space
    // clamp below then cut its bottom off. This also runs when the menu grows
    // while open, so a new download row moves the menu up instead of clipping.
    if (!isActiveWidgets && typeof positionOmnibarPopup === 'function') {
      const position = positionOmnibarPopup(
        winContentBounds,
        state.activeOmnibarPopupType,
        state.lastOmnibarPopupRect,
        currentBounds.width,
        measuredHeight
      );
      nextX = position.x;
      nextY = position.y;
      availableHeight = winContentBounds.height - nextY - 8;
    }

    // Keep an Active Widgets menu on its chosen side of the icon. In particular,
    // a menu above a bottom bar must not grow down over the bar, and a menu below
    // a top bar must not flip while its measured height replaces the estimate.
    if (isActiveWidgets && state.lastOmnibarPopupRect) {
      const rect = state.lastOmnibarPopupRect;
      if (state.lastOmnibarPopupPlacement === 'above') {
        availableHeight = rect.top - 8;
      } else if (state.lastOmnibarPopupPlacement === 'below') {
        availableHeight = winContentBounds.height - rect.bottom - 16;
      } else if (state.lastOmnibarPopupPlacement === 'right' || state.lastOmnibarPopupPlacement === 'left') {
        // A rail icon can sit near the bottom while the menu has a whole
        // window of free space above it. Let the position clamp move the menu
        // up; capping it to the space below the icon only adds a scrollbar.
        availableHeight = winContentBounds.height - 16;
      }
    }

    const maxHeight = Math.max(100, availableHeight);
    const clampedHeight = Math.min(measuredHeight, maxHeight);

    // Re-anchor with the final height so the menu stays next to the hovered
    // icon while still remaining fully inside the window.
    if (isActiveWidgets && state.lastOmnibarPopupRect && typeof activeWidgetPopupPosition === 'function') {
      const position = activeWidgetPopupPosition(
        winContentBounds,
        state.lastOmnibarPopupRect,
        currentBounds.width,
        clampedHeight,
        state.lastOmnibarPopupPlacement
      );
      nextX = position.x;
      nextY = position.y;
    }

    state.omnibarPopupView.setBounds({
      x: nextX,
      y: nextY,
      width: currentBounds.width,
      height: clampedHeight
    });
  });

  // Pause/resume/cancel act on the download the menu is showing, so the menu
  // stays open (and repaints itself from the resulting download update).
  // Active Widgets card controls (media pause/next, ...) also act in place:
  // the menu stays up until the pointer leaves it.
  const KEEPS_MENU_OPEN = new Set([
    'pause-download',
    'resume-download',
    'cancel-download',
    'active-widget-click'
  ]);

  ipcMain.on('omnibar-popup-action', async (event, { action, data }) => {
    const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    if (win && !win.isDestroyed()) {
      if (!KEEPS_MENU_OPEN.has(action)) hideOmnibarPopup(win);
      if (action === 'open-download') {
        let targetPath = data && data.path;
        if (!targetPath && data && data.name) {
          targetPath = path.join(app.getPath('downloads'), data.name);
        }
        if (targetPath && fs.existsSync(targetPath)) {
          const targetName = fileNameFromPath(targetPath);
          await openDownloadedFileSafely({
            filePath: targetPath,
            fileName: targetName,
            mimeType: mimeTypeFromFileName(targetName),
            shell,
            dialog,
            parent: win
          });
        } else {
          shell.openPath(app.getPath('downloads'));
        }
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
