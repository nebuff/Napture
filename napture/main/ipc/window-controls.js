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
  // During HTML fullscreen the native view covers the whole window. Do not
  // replace the normal chrome bounds with the fullscreen layout, or leaving
  // fullscreen would restore the page at the wrong size.
  if (state.isHtmlFullscreen) return;
  state.lastViewportBounds = bounds;
  // Keep the measured chrome frame around: it is the fallback used after tab
  // switches (which deliberately drop the exact cached viewport bounds).
  // Custom top panels make the old fixed toolbar height wrong, so store the
  // actual left/top/right/bottom insets around the page. Resizing the window
  // then recomputes the page area without guessing panel heights.
  if (Number.isFinite(bounds.x) && Number.isFinite(bounds.y) &&
      Number.isFinite(bounds.width) && Number.isFinite(bounds.height)) {
    const content = win.getContentBounds();
    const left = Math.max(0, Math.round(bounds.x));
    const top = Math.max(0, Math.round(bounds.y));
    state.viewportInsets = {
      left,
      top,
      right: Math.max(0, content.width - left - Math.round(bounds.width)),
      bottom: Math.max(0, content.height - top - Math.round(bounds.height))
    };
    state.sidebarWidth = left;
  }
  resizeActiveView(win);
  if (state.isPageColorPickerVisible && state.pageColorPickerView) {
    const activeView = getActiveView(win);
    if (activeView) {
      try { state.pageColorPickerView.setBounds(activeView.getBounds()); } catch (e) {}
    }
  }
  if (state.activePermissionPrompt) layoutPermissionPrompt(win, state);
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
