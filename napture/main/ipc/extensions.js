// Extension IPC: toolbar popup lifecycle, the chrome.tabs / chrome.windows
// bridge and the extension store commands. Extension state and the popup
// machinery stay in the main process; this module only maps channels onto it.
module.exports = function registerExtensionIpc(deps) {
  const {
    ipcMain,
    BrowserWindow,
    browserWindows,
    getWindowFromWebContents,
    getWindowState,
    tabViews,
    extensionHost,
    openExtensionTab,
    openExtensionPopup,
    getExtensionTargetWindow,
    collectExtensionTabs,
    collectExtensionWindows,
    getWindowTabsSnapshot,
    extensionIdFromWebContents,
    refreshExtensionContextMenus,
    extensionTabs,
    findRealTabLocation,
    tabMatchesQuery,
    addExtensionToolbarButton,
    removeExtensionToolbarButton,
    broadcastExtensionsChanged,
    destroyExtensionPopupsForExtension,
    extensionContextMenus,
    extensionMenuSyncAt,
    fitExtensionPopupToContent,
    extensionPopupSizeFor,
    hideExtensionPopup,
    suspendedExtensionPopups,
    getExtensionPopupView,
    getExtensionPopupZoomFactor
  } = deps;

  ipcMain.on('extensions:popup-resize', (event, measurement) => {
    const extensionPopupView = getExtensionPopupView();
    if (extensionPopupView && extensionPopupView.webContents === event.sender) {
      fitExtensionPopupToContent(measurement);
      return;
    }
    // A suspended popup may still move to a different screen while hidden;
    // remember the new size so it reopens at the right height.
    for (const record of suspendedExtensionPopups.values()) {
      if (record.view && record.view.webContents === event.sender) {
        record.size = extensionPopupSizeFor(measurement, record.zoom) || record.size;
        return;
      }
    }
  });

  ipcMain.on('extensions:popup-zoom', (event) => {
    const extensionPopupView = getExtensionPopupView();
    event.returnValue = extensionPopupView && extensionPopupView.webContents === event.sender
      ? getExtensionPopupZoomFactor()
      : 1;
  });

  ipcMain.on('hide-extension-popup', (event) => {
    const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    if (win && !win.isDestroyed()) hideExtensionPopup(win);
  });

  ipcMain.handle('extensions:tabs-create', (event, props) => openExtensionTab(props, event.sender));

  // chrome.windows.create is how extensions open a persistent popout: Bitwarden
  // routes its import page through one, so a missing method left the menu item
  // looking dead. Napture opens that page in a tab, the same mapping used for
  // extension sign-in and settings links; the page outlives the toolbar popup
  // closing itself and the extension gets back the window descriptor it asked for.
  ipcMain.handle('extensions:windows-create', (event, options) => {
    const request = options && typeof options === 'object' ? options : {};
    const win = getExtensionTargetWindow(event.sender) || BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return null;
    const tab = openExtensionTab(
      { url: typeof request.url === 'string' ? request.url : '' },
      event.sender
    );
    const windowInfo = collectExtensionWindows(false).find((entry) => entry.id === win.id) || null;
    if (!windowInfo) return null;
    windowInfo.tabs = getWindowTabsSnapshot(win).concat(tab ? [tab] : []);
    return windowInfo;
  });

  ipcMain.on('extensions:context-menus-changed', (event) => {
    const extensionId = extensionIdFromWebContents(event.sender);
    if (!extensionId) return;
    refreshExtensionContextMenus(extensionId).catch(() => {});
  });

  ipcMain.handle('extensions:tabs-update', (event, { id, props }) => {
    const request = props || {};
    const synthetic = extensionTabs.get(id);
    if (synthetic) {
      const nextUrl = typeof request.url === 'string' ? request.url : '';
      if (nextUrl && nextUrl !== synthetic.url) {
        synthetic.url = nextUrl;
        const win = getExtensionTargetWindow(event.sender);
        if (win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
          win.webContents.send('open-url-in-new-tab', { url: nextUrl });
        }
      }
      return synthetic;
    }

    const location = findRealTabLocation(id);
    if (!location) return null;
    if (typeof request.url === 'string' && request.url && location.view) {
      try { location.view.webContents.loadURL(request.url); } catch (e) {}
    }
    if (request.active === true) {
      try {
        if (location.win.isMinimized()) location.win.restore();
        location.win.show();
        location.win.focus();
        location.win.webContents.send('activate-tab', { tabId: id });
      } catch (e) {}
    }
    return collectExtensionTabs().find((tab) => tab.id === id) || null;
  });

  ipcMain.handle('extensions:tabs-get', (event, id) => {
    return collectExtensionTabs().find((tab) => tab.id === id) || null;
  });

  // Chrome returns undefined from tabs.getCurrent() outside a tab (popup) and the
  // calling tab itself when the extension page runs in a normal tab.
  ipcMain.handle('extensions:tabs-get-current', (event) => {
    const win = getWindowFromWebContents(event.sender);
    if (!win || win.isDestroyed()) return null;
    const state = getWindowState(win);
    if (!state) return null;
    for (const tabId of state.tabs) {
      const view = tabViews.get(tabId);
      if (view && view.webContents === event.sender) {
        return getWindowTabsSnapshot(win).find((tab) => tab.id === tabId) || null;
      }
    }
    return null;
  });

  ipcMain.handle('extensions:tabs-reload', (event, id) => {
    const location = findRealTabLocation(id);
    if (!location || !location.view || !location.view.webContents || location.view.webContents.isDestroyed()) return false;
    try { location.view.webContents.reload(); } catch (e) { return false; }
    return true;
  });

  ipcMain.handle('extensions:tabs-query', (event, query) => {
    const senderWin = getWindowFromWebContents(event.sender);
    const focusedWin = BrowserWindow.getFocusedWindow();
    const context = {
      currentWindowId: senderWin && !senderWin.isDestroyed() ? senderWin.id : -1,
      lastFocusedWindowId: focusedWin && !focusedWin.isDestroyed() ? focusedWin.id : -1
    };
    return collectExtensionTabs().filter((tab) => tabMatchesQuery(tab, query || {}, context));
  });

  // Service workers cannot reach the tab bridge. Extension popups publish this
  // snapshot into the extension's own storage while they are open, which lets the
  // worker's chrome.tabs shim answer background queries (Proton Pass asks its
  // worker about the active tab when the popup opens).
  ipcMain.on('extensions:tabs-snapshot', (event) => {
    const win = getWindowFromWebContents(event.sender);
    event.returnValue = win && !win.isDestroyed()
      ? { windowId: win.id, updatedAt: Date.now(), tabs: getWindowTabsSnapshot(win) }
      : { windowId: null, updatedAt: Date.now(), tabs: [] };
  });

  ipcMain.handle('extensions:window-update', (event, { id, props }) => {
    const win = BrowserWindow.fromId(id);
    if (!win || win.isDestroyed()) return null;
    if (!props || props.focused !== false) win.focus();
    return { id: win.id, focused: true };
  });

  ipcMain.handle('extensions:windows-get-all', (event, options) => {
    return collectExtensionWindows(!!(options && options.populate));
  });

  ipcMain.handle('extensions:windows-get', (event, request) => {
    const id = request && typeof request === 'object' ? request.id : request;
    const options = request && typeof request === 'object' ? request.options : null;
    const windows = collectExtensionWindows(!!(options && options.populate));
    if (id === -2) return windows.find((win) => win.focused) || windows[0] || null;
    return windows.find((win) => win.id === id) || null;
  });

  ipcMain.handle('extensions:windows-get-last-focused', (event, options) => {
    const windows = collectExtensionWindows(!!(options && options.populate));
    return windows.find((win) => win.focused) || windows[0] || null;
  });

  ipcMain.handle('extensions:list', () => extensionHost.list());

  ipcMain.handle('extensions:install', async (event, input) => {
    const ext = await extensionHost.installFromStore(input);
    addExtensionToolbarButton(ext);
    broadcastExtensionsChanged();
    refreshExtensionContextMenus(ext.id).catch(() => {});
    return ext;
  });

  ipcMain.handle('extensions:remove', async (event, extensionId) => {
    const list = await extensionHost.remove(extensionId);
    destroyExtensionPopupsForExtension(extensionId);
    removeExtensionToolbarButton(extensionId);
    extensionContextMenus.delete(extensionId);
    extensionMenuSyncAt.delete(extensionId);
    broadcastExtensionsChanged();
    return list;
  });

  ipcMain.on('extensions:open-popup', (event, payload) => {
    openExtensionPopup(event, payload);
  });
};
