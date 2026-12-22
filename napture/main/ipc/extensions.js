// Extension IPC: toolbar popup lifecycle, the chrome.tabs / chrome.windows
// bridge and the extension store commands. Extension state and the popup
// machinery stay in the main process; this module only maps channels onto it.
const path = require('path');
const { fileURLToPath } = require('url');
const {
  createTabAccess,
  tabsForAccess,
  tabForAccess,
  windowsForAccess,
  checkTabNavigation,
  canSeeTabUrl,
  canChangeTabUrl
} = require('../../extension-tab-access');

const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;

function isValidExtensionId(id) {
  return typeof id === 'string' && EXTENSION_ID_PATTERN.test(id);
}

// Only Napture's own settings surfaces manage installed extensions: the
// settings window's local file and the internal settings page in a tab.
function isTrustedExtensionFrame(frame, settingsFile) {
  if (!frame) return false;
  let url;
  try {
    if (frame.parent) return false;
    url = new URL(String(frame.url || ''));
  } catch (e) {
    return false;
  }
  if (url.protocol === 'napture:') return true;
  if (url.protocol !== 'file:' || !settingsFile) return false;
  try {
    const file = path.resolve(fileURLToPath(url));
    const settings = path.resolve(settingsFile);
    return process.platform === 'win32' ? file.toLowerCase() === settings.toLowerCase() : file === settings;
  } catch (e) {
    return false;
  }
}

module.exports = function registerExtensionIpc(deps) {
  const {
    ipcMain,
    BrowserWindow,
    settingsFile,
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

  // The extension that sent the message, taken from the page the message came
  // from. A caller cannot name another extension, and an id that does not match
  // an installed extension gets no tab data at all.
  function tabAccessFor(event) {
    const id = extensionIdFromWebContents(event && event.sender, event && event.senderFrame);
    if (!id) return null;
    let declared = null;
    try { declared = extensionHost.getPermissions(id); } catch (e) { declared = null; }
    if (!declared) return null;
    return createTabAccess(declared);
  }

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

  ipcMain.handle('extensions:tabs-create', (event, props) => {
    const access = tabAccessFor(event);
    if (!access) return null;
    return tabForAccess(access, openExtensionTab(props, event.sender));
  });

  // chrome.runtime.openOptionsPage opens the options page declared in the
  // manifest. Electron does not implement it, so extension popups and pages
  // route it here and the page opens in a normal Napture tab.
  ipcMain.handle('extensions:open-options-page', (event) => {
    const access = tabAccessFor(event);
    if (!access) return false;
    const extensionId = extensionIdFromWebContents(event.sender, event.senderFrame);
    if (!extensionId) return false;
    let url = null;
    try {
      if (extensionHost && typeof extensionHost.getOptionsPageUrl === 'function') {
        url = extensionHost.getOptionsPageUrl(extensionId);
      }
    } catch (e) {
      url = null;
    }
    if (!url) return false;
    return Boolean(openExtensionTab({ url }, event.sender));
  });

  // chrome.windows.create is how extensions open a persistent popout: Bitwarden
  // routes its import page through one, so a missing method left the menu item
  // looking dead. Napture opens that page in a tab, the same mapping used for
  // extension sign-in and settings links; the page outlives the toolbar popup
  // closing itself and the extension gets back the window descriptor it asked for.
  ipcMain.handle('extensions:windows-create', (event, options) => {
    const access = tabAccessFor(event);
    if (!access) return null;
    const request = options && typeof options === 'object' ? options : {};
    const win = getExtensionTargetWindow(event.sender) || BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return null;
    const tab = openExtensionTab(
      { url: typeof request.url === 'string' ? request.url : '' },
      event.sender
    );
    const windowInfo = collectExtensionWindows(false).find((entry) => entry.id === win.id) || null;
    if (!windowInfo) return null;
    windowInfo.tabs = tabsForAccess(access, getWindowTabsSnapshot(win).concat(tab ? [tab] : []));
    return windowInfo;
  });

  ipcMain.on('extensions:context-menus-changed', (event) => {
    const extensionId = extensionIdFromWebContents(event.sender);
    if (!extensionId) return;
    refreshExtensionContextMenus(extensionId).catch(() => {});
  });

  ipcMain.handle('extensions:tabs-update', async (event, { id, props }) => {
    const access = tabAccessFor(event);
    if (!access) return null;
    const request = props || {};
    const synthetic = extensionTabs.get(id);
    if (synthetic) {
      const nextUrl = typeof request.url === 'string' ? request.url : '';
      if (nextUrl && nextUrl !== synthetic.url) {
        const check = checkTabNavigation(access, synthetic.url, nextUrl);
        if (!check.ok) throw new Error(check.error);
        synthetic.url = nextUrl;
        const win = getExtensionTargetWindow(event.sender);
        if (win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
          win.webContents.send('open-url-in-new-tab', { url: nextUrl });
        }
      }
      return tabForAccess(access, synthetic);
    }

    const location = findRealTabLocation(id);
    if (!location) return null;
    if (typeof request.url === 'string' && request.url && location.view) {
      let currentUrl = '';
      try { currentUrl = location.view.webContents.getURL() || ''; } catch (e) { currentUrl = ''; }
      const check = checkTabNavigation(access, currentUrl, request.url);
      if (!check.ok) throw new Error(check.error);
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
    const updated = collectExtensionTabs().find((tab) => tab.id === id) || null;
    return tabForAccess(access, updated);
  });

  ipcMain.handle('extensions:tabs-get', (event, id) => {
    const access = tabAccessFor(event);
    if (!access) return null;
    const tab = collectExtensionTabs().find((entry) => entry.id === id) || null;
    return tabForAccess(access, tab);
  });

  // Chrome returns undefined from tabs.getCurrent() outside a tab (popup) and the
  // calling tab itself when the extension page runs in a normal tab.
  ipcMain.handle('extensions:tabs-get-current', (event) => {
    const access = tabAccessFor(event);
    if (!access) return null;
    const win = getWindowFromWebContents(event.sender);
    if (!win || win.isDestroyed()) return null;
    const state = getWindowState(win);
    if (!state) return null;
    for (const tabId of state.tabs) {
      const view = tabViews.get(tabId);
      if (view && view.webContents === event.sender) {
        const tab = getWindowTabsSnapshot(win).find((entry) => entry.id === tabId) || null;
        return tabForAccess(access, tab);
      }
    }
    return null;
  });

  ipcMain.handle('extensions:tabs-reload', (event, id) => {
    const access = tabAccessFor(event);
    if (!access) return false;
    const location = findRealTabLocation(id);
    if (!location || !location.view || !location.view.webContents || location.view.webContents.isDestroyed()) return false;
    let currentUrl = '';
    try { currentUrl = location.view.webContents.getURL() || ''; } catch (e) { currentUrl = ''; }
    if (!canChangeTabUrl(access, currentUrl)) return false;
    try { location.view.webContents.reload(); } catch (e) { return false; }
    return true;
  });

  ipcMain.handle('extensions:tabs-query', (event, query) => {
    const access = tabAccessFor(event);
    if (!access) return [];
    const senderWin = getWindowFromWebContents(event.sender);
    const focusedWin = BrowserWindow.getFocusedWindow();
    const context = {
      currentWindowId: senderWin && !senderWin.isDestroyed() ? senderWin.id : -1,
      lastFocusedWindowId: focusedWin && !focusedWin.isDestroyed() ? focusedWin.id : -1
    };
    const redacted = tabsForAccess(access, collectExtensionTabs());
    return redacted.filter((tab) => tabMatchesQuery(tab, query || {}, context));
  });

  // Service workers cannot reach the tab bridge. Extension popups publish this
  // snapshot into the extension's own storage while they are open, which lets the
  // worker's chrome.tabs shim answer background queries (Proton Pass asks its
  // worker about the active tab when the popup opens).
  ipcMain.on('extensions:tabs-snapshot', (event) => {
    const access = tabAccessFor(event);
    const win = getWindowFromWebContents(event.sender);
    if (!access) {
      event.returnValue = { windowId: null, updatedAt: Date.now(), tabs: [] };
      return;
    }
    event.returnValue = win && !win.isDestroyed()
      ? { windowId: win.id, updatedAt: Date.now(), tabs: tabsForAccess(access, getWindowTabsSnapshot(win)) }
      : { windowId: null, updatedAt: Date.now(), tabs: [] };
  });

  ipcMain.handle('extensions:window-update', (event, { id, props }) => {
    const access = tabAccessFor(event);
    if (!access) return null;
    const win = BrowserWindow.fromId(id);
    if (!win || win.isDestroyed()) return null;
    const tabs = getWindowTabsSnapshot(win);
    if (!tabs.some((tab) => canSeeTabUrl(access, tab && tab.url))) return null;
    if (!props || props.focused !== false) win.focus();
    return { id: win.id, focused: true };
  });

  ipcMain.handle('extensions:windows-get-all', (event, options) => {
    const access = tabAccessFor(event);
    if (!access) return [];
    return windowsForAccess(access, collectExtensionWindows(!!(options && options.populate)));
  });

  ipcMain.handle('extensions:windows-get', (event, request) => {
    const access = tabAccessFor(event);
    if (!access) return null;
    const id = request && typeof request === 'object' ? request.id : request;
    const options = request && typeof request === 'object' ? request.options : null;
    const windows = collectExtensionWindows(!!(options && options.populate));
    const found = id === -2 ? (windows.find((win) => win.focused) || windows[0] || null)
      : (windows.find((win) => win.id === id) || null);
    return found ? windowsForAccess(access, [found])[0] || null : null;
  });

  ipcMain.handle('extensions:windows-get-last-focused', (event, options) => {
    const access = tabAccessFor(event);
    if (!access) return null;
    const windows = collectExtensionWindows(!!(options && options.populate));
    const found = windows.find((win) => win.focused) || windows[0] || null;
    return found ? windowsForAccess(access, [found])[0] || null : null;
  });

  function hasTrustedWindow(event) {
    const sender = event && event.sender;
    if (!sender) return false;
    let win = null;
    try {
      win = typeof getWindowFromWebContents === 'function' ? getWindowFromWebContents(sender) : null;
    } catch (e) {
      win = null;
    }
    if (!win && BrowserWindow && typeof BrowserWindow.fromWebContents === 'function') {
      try { win = BrowserWindow.fromWebContents(sender); } catch (e) { win = null; }
    }
    return Boolean(win && (typeof win.isDestroyed !== 'function' || !win.isDestroyed()));
  }

  function isTrustedExtensionSender(event) {
    if (!event || !event.sender) return false;
    if (!hasTrustedWindow(event)) return false;
    return isTrustedExtensionFrame(event.senderFrame, settingsFile);
  }

  ipcMain.handle('extensions:list', () => extensionHost.list());

  ipcMain.handle('extensions:install', async (event, input) => {
    const ext = await extensionHost.installFromStore(input);
    addExtensionToolbarButton(ext);
    broadcastExtensionsChanged();
    refreshExtensionContextMenus(ext.id).catch(() => {});
    return ext;
  });

  ipcMain.handle('extensions:remove', async (event, extensionId) => {
    if (!isTrustedExtensionSender(event)) {
      throw new Error('Not allowed');
    }
    if (!isValidExtensionId(extensionId)) {
      throw new Error('Invalid extension ID');
    }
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
