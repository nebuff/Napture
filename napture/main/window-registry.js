// Window registry and lookups shared by the main-process modules. The state
// lives here so tabs, overlays and IPC all resolve the same window objects.
const { BrowserWindow } = require('electron');
const { tabViews } = require('./tab-registry');

const browserWindows = new Set();
const windowStates = new WeakMap();
let viewWindowResolver = null;

// Views that live outside the tab map (the glance page and overlay) can let the
// registry find the window that hosts them.
function setViewWindowResolver(resolver) {
  viewWindowResolver = typeof resolver === 'function' ? resolver : null;
}

function getMainWindow() {
  return BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0] || null;
}

function getWindowByTabId(tabId) {
  for (const win of browserWindows) {
    const state = getWindowState(win);
    if (state && state.tabs.has(tabId)) {
      return win;
    }
    if (state && state.sidePage && state.sidePage.tabId === tabId) {
      return win;
    }
    if (state && state.sidePages) {
      for (const record of state.sidePages.values()) {
        if (record && record.tabId === tabId) return win;
      }
    }
  }
  return null;
}

function getWindowFromWebContents(webContents) {
  if (!webContents) return null;
  let win = BrowserWindow.fromWebContents(webContents);
  if (win && !win.isDestroyed()) return win;
  for (const w of browserWindows) {
    if (w.isDestroyed()) continue;
    if (w.webContents === webContents) return w;
    const state = getWindowState(w);
    if (state) {
      if (state.suggestionsView && !state.suggestionsView.webContents.isDestroyed() && state.suggestionsView.webContents === webContents) return w;
      if (state.contextMenuView && !state.contextMenuView.webContents.isDestroyed() && state.contextMenuView.webContents === webContents) return w;
      if (state.omnibarPopupView && !state.omnibarPopupView.webContents.isDestroyed() && state.omnibarPopupView.webContents === webContents) return w;
      if (state.pageColorPickerView && !state.pageColorPickerView.webContents.isDestroyed() && state.pageColorPickerView.webContents === webContents) return w;
      if (state.permissionPromptView && !state.permissionPromptView.webContents.isDestroyed() && state.permissionPromptView.webContents === webContents) return w;
      if (state.extensionPopupView && !state.extensionPopupView.webContents.isDestroyed() && state.extensionPopupView.webContents === webContents) return w;
      if (state.sidePage && state.sidePage.view && state.sidePage.view.webContents === webContents) return w;
      if (state.sidePages) {
        for (const record of state.sidePages.values()) {
          if (record && record.view && record.view.webContents === webContents) return w;
        }
      }
      if (state.tabs) {
        for (const tabId of state.tabs) {
          const view = tabViews.get(tabId);
          if (view && !view.webContents.isDestroyed() && view.webContents === webContents) return w;
        }
      }
    }
  }
  if (viewWindowResolver) {
    try {
      const resolved = viewWindowResolver(webContents);
      if (resolved && (typeof resolved.isDestroyed !== 'function' || !resolved.isDestroyed())) return resolved;
    } catch (e) {}
  }
  return getMainWindow();
}

function getWindowState(win) {
  if (!win) return null;
  return windowStates.get(win) || null;
}

function getActiveView(win) {
  const state = getWindowState(win);
  if (!state || !state.activeTabId) return null;
  // A remote placeholder (tab focused in another window) sets activeTabId but is
  // deliberately NOT in this window's `tabs`. Its WebContentsView belongs to the
  // owner window, so returning it here would let this window resize/park someone
  // else's page (which made the real page disappear until it was refocused).
  if (!state.tabs.has(state.activeTabId)) return null;
  const view = tabViews.get(state.activeTabId);
  if (!view || !view.webContents || view.webContents.isDestroyed()) return null;
  if (typeof view.webContents.isCrashed === 'function' && view.webContents.isCrashed()) return null;
  return view;
}

module.exports = {
  browserWindows,
  windowStates,
  getMainWindow,
  getWindowByTabId,
  getWindowFromWebContents,
  setViewWindowResolver,
  getWindowState,
  getActiveView
};
