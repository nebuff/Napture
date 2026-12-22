// Omnibar popup IPC (downloads/history palette) and the page-click dismissal
// hook. The popup view lives on the window state owned by the main process.
const { openDownloadedFileSafely, fileNameFromPath, mimeTypeFromFileName } = require('../../download-safety');

// Same target rules as the downloads IPC: a recorded id wins, and any path the
// page names must be an absolute file inside a download folder.
function createDownloadTargetResolver({ app, fs, path, getSetting, getDownloadHistory, activeDownloadItems }) {
  const readSetting = typeof getSetting === 'function' ? getSetting : () => '';
  const readHistory = typeof getDownloadHistory === 'function' ? getDownloadHistory : () => [];
  const items = activeDownloadItems instanceof Map ? activeDownloadItems : new Map();

  function getDownloadRoots() {
    const roots = [];
    const configuredDir = readSetting('downloadPath', '');
    if (configuredDir && typeof configuredDir === 'string') roots.push(configuredDir);
    try {
      roots.push(app.getPath('downloads'));
    } catch (e) {}
    return Array.from(new Set(roots.map((dir) => path.resolve(dir))));
  }

  function isInsideDownloadFolder(candidate) {
    return getDownloadRoots().some((root) => candidate === root || candidate.startsWith(root + path.sep));
  }

  function isFileOnDisk(filePath) {
    try {
      if (typeof fs.statSync === 'function') return fs.statSync(filePath).isFile();
      return typeof fs.existsSync === 'function' && fs.existsSync(filePath);
    } catch (e) {
      return false;
    }
  }

  function findRecordedDownload(id) {
    if (!id || typeof id !== 'string') return null;
    const record = (readHistory() || []).find((entry) => entry && entry.id === id);
    if (record && typeof record.path === 'string' && record.path) return record;
    const item = items.get(id);
    if (item) {
      let recordedPath = null;
      try {
        recordedPath = typeof item.getSavePath === 'function' ? item.getSavePath() : null;
      } catch (e) {}
      if (recordedPath) {
        let recordedName = path.basename(recordedPath);
        try {
          if (typeof item.getFilename === 'function') recordedName = item.getFilename() || recordedName;
        } catch (e) {}
        return { id, path: recordedPath, name: recordedName };
      }
    }
    return null;
  }

  return function resolveDownloadTarget(itemData) {
    const sent = typeof itemData === 'string'
      ? itemData
      : itemData && typeof itemData === 'object'
        ? itemData
        : null;

    const record = findRecordedDownload(sent && typeof sent === 'object' ? sent.id : sent);
    if (record) {
      const recorded = path.resolve(record.path);
      if (!isFileOnDisk(recorded)) {
        return { ok: false, error: 'The downloaded file is no longer on disk.' };
      }
      const recordedName = fileNameFromPath(recorded);
      return {
        ok: true,
        filePath: recorded,
        fileName: recordedName,
        mimeType: mimeTypeFromFileName(recordedName)
      };
    }

    const claimed = typeof sent === 'string' ? sent : sent && sent.path;
    if (!claimed || typeof claimed !== 'string') {
      return { ok: false, error: 'No download was named.' };
    }
    if (!path.isAbsolute(claimed)) {
      return { ok: false, error: 'The download path must be absolute.' };
    }
    const resolved = path.resolve(claimed);
    if (!isInsideDownloadFolder(resolved)) {
      return { ok: false, error: 'The download path is outside the download folder.' };
    }
    if (!isFileOnDisk(resolved)) {
      return { ok: false, error: 'The downloaded file is not on disk.' };
    }
    const resolvedName = fileNameFromPath(resolved);
    return {
      ok: true,
      filePath: resolved,
      fileName: resolvedName,
      mimeType: mimeTypeFromFileName(resolvedName)
    };
  };
}

// The downloads row belongs to the omnibar popup view (or the window chrome).
// A web page that reaches this channel is refused.
function isTrustedOpenDownloadSender(event, win, state) {
  const sender = event && event.sender;
  if (!sender) return false;
  const frameUrl = event.senderFrame && typeof event.senderFrame.url === 'string'
    ? event.senderFrame.url
    : '';
  if (/^(https?|ftp):/i.test(frameUrl)) return false;
  let senderUrl = '';
  try {
    senderUrl = typeof sender.getURL === 'function' ? (sender.getURL() || '') : '';
  } catch (e) {
    senderUrl = '';
  }
  if (/^(https?|ftp):/i.test(senderUrl)) return false;

  const popupView = state && state.omnibarPopupView;
  const popupContents = popupView && popupView.webContents;
  if (popupContents) {
    return popupContents === sender || !!(win && win.webContents && win.webContents === sender);
  }
  if (win && win.webContents && win.webContents === sender) return true;
  return !frameUrl || /^file:/i.test(frameUrl);
}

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
    clearAllHistory,
    getSetting,
    getDownloadHistory,
    activeDownloadItems
  } = deps;

  const resolveDownloadTarget = createDownloadTargetResolver({
    app,
    fs,
    path,
    getSetting,
    getDownloadHistory,
    activeDownloadItems
  });

  ipcMain.on('toggle-omnibar-popup', (event, { type, rect, data } = {}) => {
    const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    if (!win || win.isDestroyed()) return;
    const state = getWindowState(win);
    if (!state) return;

    // The Active Widgets menu and the collapsed link bar are hover surfaces.
    // Re-showing them refreshes the content instead of dismissing it while the
    // pointer is still on it.
    if (state.isOmnibarPopupVisible && state.activeOmnibarPopupType === type && type !== 'active-widgets' && type !== 'linkbar') {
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

    // The link bar overlay has a fixed view size; its inner bar animates in CSS.
    if (state.activeOmnibarPopupType === 'linkbar') return;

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
  // the menu stays up until the pointer leaves it. The link bar buttons keep
  // the bar itself open while their menu or action runs.
  const KEEPS_MENU_OPEN = new Set([
    'pause-download',
    'resume-download',
    'cancel-download',
    'active-widget-click',
    'linkbar-security-menu',
    'linkbar-container-menu',
    'linkbar-page-actions-menu',
    'linkbar-permission-menu',
    'linkbar-zoom-reset'
  ]);

  ipcMain.on('omnibar-popup-action', async (event, { action, data } = {}) => {
    const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    if (win && !win.isDestroyed()) {
      const state = getWindowState(win);
      // The link bar closes when the pointer leaves it, but its menus live in a
      // separate view: keep the bar up while one of those menus is open. Do not
      // tell the chrome renderer it closed either, so its own state matches the
      // bar that is still on screen.
      const linkbarMenuOpen = action === 'linkbar-close' && state &&
        state.activeOmnibarPopupType === 'linkbar' && state.isContextMenuVisible;
      if (linkbarMenuOpen) return;
      if (!KEEPS_MENU_OPEN.has(action)) {
        hideOmnibarPopup(win);
        // hideOmnibarPopup already sends linkbar-close to the chrome renderer.
        if (action === 'linkbar-close') return;
      }
      if (action === 'open-download') {
        if (!isTrustedOpenDownloadSender(event, win, state)) return;
        const payload = data && typeof data === 'object' ? data : {};
        let claimed = typeof payload.path === 'string' ? payload.path : '';
        if (!claimed && typeof payload.name === 'string' && payload.name) {
          try {
            claimed = path.join(app.getPath('downloads'), payload.name);
          } catch (e) {
            claimed = '';
          }
        }
        const target = resolveDownloadTarget({
          id: typeof payload.id === 'string' ? payload.id : undefined,
          path: claimed
        });
        if (!target.ok) {
          if (!claimed) {
            try {
              shell.openPath(app.getPath('downloads'));
            } catch (e) {}
          }
          return;
        }
        await openDownloadedFileSafely({
          filePath: target.filePath,
          fileName: target.fileName,
          mimeType: target.mimeType,
          shell,
          dialog,
          parent: win
        });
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
