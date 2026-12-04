// Frameless window control IPC: minimise/maximise/close, viewport resize and
// the address-bar focus hook. Registered through a factory so the main process
// keeps ownership of window and tab state.
module.exports = function registerWindowControlIpc(deps) {
  const {
    ipcMain,
    BrowserWindow,
    getWindowState,
    getActiveView,
    resizeActiveView,
    layoutPermissionPrompt,
    layoutInAppPopup,
    initSuggestionsView
  } = deps;

// Frameless Window Control Handlers
ipcMain.on('window-minimize', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) {
    win.minimize();
  }
});

ipcMain.on('window-maximize', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) {
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
  }
});

ipcMain.on('window-close', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) {
    win.close();
  }
});

ipcMain.on('resize-view-contents', (event, bounds) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state) return;
  if (!bounds || typeof bounds !== 'object') return;
  if (bounds.width <= 0 || bounds.height <= 0) return;
  state.lastViewportBounds = bounds;
  // Keep the sidebar offset around: it is the fallback used after tab switches
  // (which deliberately drop the cached viewport bounds).
  if (Number.isFinite(bounds.x)) state.sidebarWidth = Math.round(bounds.x);
  resizeActiveView(win);
  if (state.isPageColorPickerVisible && state.pageColorPickerView) {
    const activeView = getActiveView(win);
    if (activeView) {
      try { state.pageColorPickerView.setBounds(activeView.getBounds()); } catch (e) {}
    }
  }
  if (state.activePermissionPrompt) layoutPermissionPrompt(win, state);
  if (state.inAppPopup) layoutInAppPopup(state.inAppPopup);
});

ipcMain.on('address-bar-focused', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const state = getWindowState(win);
  if (!state) return;

  if (!state.suggestionsView) {
    initSuggestionsView(win, state);
  }
});

ipcMain.on('set-suggestions-height', () => {});

ipcMain.on('set-dragging-state', (event, isDragging) => {
  // No-op: views are positioned from the renderer's measured viewport bounds.
});
};
