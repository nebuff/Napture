// Frameless window control IPC: minimise/maximise/close, viewport resize and
// the address-bar focus hook. Registered through a factory so the main process
// keeps ownership of window and tab state.
module.exports = function registerWindowControlIpc(deps) {
  const {
    ipcMain,
    BrowserWindow,
    screen,
    getWindowState,
    getActiveView,
    resizeActiveView,
    layoutPermissionPrompt,
    initSuggestionsView
  } = deps;

  const AUTO_HIDE_EDGE_NAMES = new Set(['left', 'right', 'top', 'bottom']);
  const AUTO_HIDE_EDGE_HIT = 12;
  const AUTO_HIDE_EDGE_POLL_MS = 50;

  function stopAutoHideEdgePolling(state) {
    if (!state) return;
    if (state.autoHideEdgeTimer) {
      clearInterval(state.autoHideEdgeTimer);
      state.autoHideEdgeTimer = null;
    }
    state.autoHideEdgeHovered = null;
    state.autoHidePopupOpenLast = null;
  }

  // Native popups live in separate views above the renderer, so DOM checks
  // cannot see them. Treat any visible popup as a reason to keep an open
  // auto-hide panel in place until the popup closes.
  function hasOpenAutoHidePopup(state) {
    if (!state) return false;
    if (state.isOmnibarPopupVisible || state.isContextMenuVisible ||
        state.isPageColorPickerVisible || state.activePermissionPrompt ||
        state.extensionPopupView) return true;
    const suggestionsView = state.suggestionsView;
    if (suggestionsView && typeof suggestionsView.getBounds === 'function') {
      try {
        const bounds = suggestionsView.getBounds();
        if (bounds && bounds.width > 0 && bounds.height > 0) return true;
      } catch (e) {}
    }
    return false;
  }

  // OS window borders can consume pointer movement near the window edge for
  // resizing, so the renderer never sees the hover that should open a hidden
  // panel. Poll the real cursor in screen coordinates instead; this also
  // catches the pointer leaving an open panel through that border.
  function updateAutoHideEdgePolling(win, state) {
    if (!win || win.isDestroyed() || !state) return;
    const edges = Array.isArray(state.autoHideEdges) ? state.autoHideEdges : [];
    const needsPolling = state.autoHideOpen || edges.length > 0;
    if (!needsPolling || state.isHtmlFullscreen) {
      stopAutoHideEdgePolling(state);
      return;
    }
    if (state.autoHideEdgeTimer) return;
    state.autoHideEdgeTimer = setInterval(() => {
      if (!win || win.isDestroyed()) {
        stopAutoHideEdgePolling(state);
        return;
      }
      const currentEdges = Array.isArray(state.autoHideEdges) ? state.autoHideEdges : [];
      if ((!state.autoHideOpen && currentEdges.length === 0) || state.isHtmlFullscreen || state.isToolbarCustomizing) {
        stopAutoHideEdgePolling(state);
        return;
      }
      const popupOpen = hasOpenAutoHidePopup(state);
      if (state.autoHidePopupOpenLast !== popupOpen) {
        state.autoHidePopupOpenLast = popupOpen;
        try { win.webContents.send('auto-hide-popup-open', popupOpen); } catch (e) {}
      }
      let cursor;
      let bounds;
      try {
        cursor = screen.getCursorScreenPoint();
        bounds = win.getContentBounds();
      } catch (e) {
        return;
      }
      if (!cursor || !bounds) return;
      const relX = cursor.x - bounds.x;
      const relY = cursor.y - bounds.y;
      const inside = relX >= 0 && relY >= 0 && relX < bounds.width && relY < bounds.height;
      if (state.autoHideOpen) {
        // Report the real pointer while a panel is open. The titlebar drag
        // region consumes DOM mouse events, so blank header space never gets
        // mousemove or :hover and the renderer cannot otherwise tell that the
        // pointer is still on the panel.
        if (inside && win.isVisible() && !win.isMinimized() && win.isFocused()) {
          try { win.webContents.send('auto-hide-pointer-position', { x: relX, y: relY }); } catch (e) {}
        } else {
          // Leaving the window through the border (or losing focus) never
          // reaches renderer mouse events, so mirror it as a page hover.
          const now = Date.now();
          if (!state.autoHideOverPageSentAt || now - state.autoHideOverPageSentAt >= 100) {
            state.autoHideOverPageSentAt = now;
            try { win.webContents.send('auto-hide-pointer-over-page'); } catch (e) {}
          }
        }
        return;
      }
      if (!win.isVisible() || win.isMinimized() || !win.isFocused() || !inside) {
        state.autoHideEdgeHovered = null;
        return;
      }
      let hit = null;
      let best = AUTO_HIDE_EDGE_HIT + 1;
      if (currentEdges.includes('left') && relX <= AUTO_HIDE_EDGE_HIT && relX < best) { best = relX; hit = 'left'; }
      if (currentEdges.includes('right') && bounds.width - relX <= AUTO_HIDE_EDGE_HIT && bounds.width - relX < best) { best = bounds.width - relX; hit = 'right'; }
      if (currentEdges.includes('top') && relY <= AUTO_HIDE_EDGE_HIT && relY < best) { best = relY; hit = 'top'; }
      if (currentEdges.includes('bottom') && bounds.height - relY <= AUTO_HIDE_EDGE_HIT) { hit = 'bottom'; }
      if (hit === state.autoHideEdgeHovered) return;
      state.autoHideEdgeHovered = hit;
      if (hit) {
        try { win.webContents.send('auto-hide-edge-hover', hit); } catch (e) {}
      }
    }, AUTO_HIDE_EDGE_POLL_MS);
  }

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

ipcMain.on('auto-hide-open', (event, open) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state) return;
  state.autoHideOpen = !!open;
  state.autoHideOverPageSentAt = 0;
  updateAutoHideEdgePolling(win, state);
});

ipcMain.on('auto-hide-edges', (event, edges) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state) return;
  state.autoHideEdges = Array.isArray(edges)
    ? edges.filter((edge) => AUTO_HIDE_EDGE_NAMES.has(edge))
    : [];
  updateAutoHideEdgePolling(win, state);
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
