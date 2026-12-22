// Tab lifecycle and navigation IPC: creation/warmup, switching, closing,
// navigation, suggestions, tab ownership and previews, detaching and zoom.
// Window/tab state and the view pool stay in the main process; the reassigned
// media bookkeeping values are reached through getter/setter pairs.
const { computeSuggestionOverlayLayout } = require('../../suggestion-layout');
const { getArchiveFilePath } = require('../../tab-sleeper');
const {
  getDisplayUrl,
  getErrorPageRetryTarget,
  securityStateForUrl
} = require('../error-pages');

module.exports = function registerTabIpc(deps) {
  const {
    ipcMain,
    BrowserWindow,
    adoptDetachedTabIntoWindow,
    applyStoredThemeColorToWindow,
    applyTabBackgroundForUrl,
    broadcastMediaState,
    browserWindows,
    buildDomainSuggestions,
    buildSuggestionList,
    claimWarmWindow,
    clampSidebarWidth,
    clearOverlayTeardown,
    closeTabPopupWindows,
    closeGlance,
    raiseGlance,
    createBrowserWindow,
    fetchProviderSuggestions,
    fs,
    getActiveView,
    getArchivePath,
    getBookmarks,
    getMainWindow,
    getMediaState,
    getPooledView,
    getSetting,
    getTabContainerId,
    getWindowFromWebContents,
    getWindowState,
    hideContextMenu,
    hideExtensionPopup,
    hideOmnibarPopup,
    hidePageColorPicker,
    hideFindBar,
    hideSuggestionsView,
    initSuggestionsView,
    injectRoundingElements,
    isProviderSuggestionsEnabled,
    mediaFrameByTabId,
    mediaSessionTabIds,
    notifyZoomChanged,
    path,
    presentTabView,
    rehydrateArchivedTab,
    rememberTabContainer,
    replenishViewPool,
    resizeActiveView,
    restoreTabVideoDisplay,
    searchHistory,
    setViewBackgroundThrottled,
    setupTabView,
    maybePromptStoreExtensionInstall,
    stopMediaVideoStream,
    stopSidebarResizeTracking,
    stopTabPlayback,
    syncGlanceLinkModesForWindow,
    syncMediaStateToWindows,
    tabContainers,
    tabFavicons,
    tabThemeColors,
    tabViews,
    zoomPercentFor,
    getCachedMediaInfo,
    setCachedMediaInfo,
    getLastActiveMediaTabId,
    setLastActiveMediaTabId,
    getActiveStreamingTabId,
    isWarmWindowReady
  } = deps;

ipcMain.on('create-tab', (event, { tabId, url, defer, title, containerId, activate }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state) return;
  if (!getMainWindow()) return;
  if (url) url = getDisplayUrl(url);

  // If another window already owns this tab id (shared bookmark/pinned id),
  // do not create a duplicate WebContentsView. The requester should show the
  // remote-focus overlay instead.
  if (tabViews.has(tabId)) {
    let otherOwner = null;
    for (const w of browserWindows) {
      if (w === win || w.isDestroyed()) continue;
      const st = getWindowState(w);
      if (st && st.tabs.has(tabId)) { otherOwner = w; break; }
    }
    if (otherOwner) {
      try { win.webContents.send('tab-remote-focus', { tabId }); } catch (e) {}
      return;
    }
  }

  const tabContainerId = rememberTabContainer(tabId, containerId);
  state.tabs.add(tabId);
  const mruIndex = state.mruTabs.indexOf(tabId);
  if (mruIndex > -1) state.mruTabs.splice(mruIndex, 1);
  state.mruTabs.unshift(tabId);

  state.sleptTabs.delete(tabId);
  state.sleepingTabInfo.delete(tabId);

  // Lazy session restore: register the tab now, but do not spend a renderer
  // process on it until the user actually activates it.
  if (defer) {
    state.sleptTabs.add(tabId);
    state.sleepingTabInfo.set(tabId, { url, title: title || 'New Tab', containerId: tabContainerId });
    return;
  }

  const view = getPooledView(tabContainerId);
  setTimeout(() => replenishViewPool(tabContainerId), 500);

  applyTabBackgroundForUrl(view, url);
  tabViews.set(tabId, view);

  // Show the view before the first navigation. A deferred tab stays unloaded
  // until it is activated, so only a tab opened for the user right now is
  // presented up front.
  if (activate) {
    if (typeof hideFindBar === 'function') hideFindBar(win, { focusPage: false });
    presentTabView(win, state, tabId, view);
  }

  setupTabView(view, tabId, win);
  view._lastActiveAt = Date.now();

  // Load the initial page
  view.webContents.loadURL(url);
});

ipcMain.on('warmup-tab', (event, { tabId, url }) => {
  const warmWin = BrowserWindow.fromWebContents(event.sender);
  const warmState = getWindowState(warmWin);
  // Hover-prewarming a slept tab would immediately undo the memory saving.
  if (warmState && warmState.sleptTabs && warmState.sleptTabs.has(tabId)) return;

  let view = tabViews.get(tabId);
  if (view && (!view.webContents || view.webContents.isDestroyed() || (typeof view.webContents.isCrashed === 'function' && view.webContents.isCrashed()))) {
    tabViews.delete(tabId);
    view = null;
  }
  if (!view) {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    const warmContainerId = getTabContainerId(tabId);
    view = getPooledView(warmContainerId);
    setTimeout(() => replenishViewPool(warmContainerId), 500);
    applyTabBackgroundForUrl(view, url);
    view._isWarmingUp = true;
    tabViews.set(tabId, view);
    setupTabView(view, tabId, win);

    view.webContents.once('did-finish-load', () => {
      view._isWarmingUp = false;
    });

    const archiveFile = getArchiveFilePath({ path, getArchivePath }, tabId);
    if (archiveFile && fs.existsSync(archiveFile)) {
      rehydrateArchivedTab(view, tabId, url);
    } else {
      view.webContents.loadURL(url);
    }
  }

  // Preemptively wake up frozen view
  if (view && view.webContents) {
    try {
      setViewBackgroundThrottled(view, false);
      view.webContents.setAudioMuted(false);
      view.webContents.executeJavaScript('if (typeof window.__naptureResume === "function") window.__naptureResume();').catch(()=>{});
    } catch(e) {}
  }
});

// Keyboard focus follows a native WebContentsView, and parking that view does
// not hand focus back to the window's own web contents. Focus the chrome once
// when editing opens; page-view keys are forwarded into it as a fallback.
function focusWindowChrome(win) {
  if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) return;
  try { win.focus(); } catch (e) {}
  try { win.webContents.focus(); } catch (e) {}
}

ipcMain.on('set-toolbar-customizing', (event, isCustomizing) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (state) {
    state.isToolbarCustomizing = isCustomizing;
    const view = getActiveView(win);
    if (isCustomizing) {
      // Detach the page view instead of only parking it. An attached child
      // WebContentsView can keep native keyboard focus (notably on Wayland),
      // leaving the editor fields unable to receive typing. With the view out
      // of the window hierarchy the chrome web contents is the only focus
      // target.
      if (view && win.contentView && win.contentView.children.includes(view)) {
        try { win.contentView.removeChildView(view); } catch (e) {}
      }
      resizeActiveView(win);
      focusWindowChrome(win);
    } else {
      resizeActiveView(win);
      // Put the page back below the browser chrome and its popups.
      if (view && win.contentView && !win.contentView.children.includes(view)) {
        try {
          win.contentView.addChildView(view, 0);
          for (const overlay of [state.suggestionsView, state.contextMenuView, state.omnibarPopupView]) {
            if (overlay && win.contentView.children.includes(overlay)) {
              win.contentView.removeChildView(overlay);
              win.contentView.addChildView(overlay);
            }
          }
        } catch (e) {}
      }
      if (view && view.webContents && !view.webContents.isDestroyed()) {
        try { view.webContents.focus(); } catch (e) {}
      }
    }
  }
});

// Pins are the same pinned tab in every window, so their live tab ids are
// shared by URL: a window that has not opened a pin yet can open it with the
// id another window already displays and get the "Focus here" screen instead
// of a second copy of the page (issue #127). Built from the live window states
// so ids of closed windows disappear on their own.
function collectSharedPinnedTabs() {
  const shared = [];
  for (const w of browserWindows) {
    if (w.isDestroyed()) continue;
    const state = getWindowState(w);
    if (!state || !Array.isArray(state.pinnedTabEntries)) continue;
    for (const entry of state.pinnedTabEntries) {
      if (!entry || entry.tabId == null || !entry.url) continue;
      shared.push({ tabId: entry.tabId, url: entry.url, containerId: entry.containerId || 'none' });
    }
  }
  return shared;
}

function broadcastSharedPinnedTabs() {
  const shared = collectSharedPinnedTabs();
  for (const w of browserWindows) {
    if (w.isDestroyed()) continue;
    try { w.webContents.send('pinned-tabs-shared', shared); } catch (e) {}
  }
}

ipcMain.on('sync-pinned-tabs', (event, pinnedTabs) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (!state) return;
  // Accepts the url-carrying entries the renderer sends now, plus bare ids.
  const entries = (Array.isArray(pinnedTabs) ? pinnedTabs : [])
    .map(entry => (typeof entry === 'string' ? { tabId: entry, url: null } : entry))
    .filter(entry => entry && entry.tabId != null);
  state.pinnedTabs = new Set(entries.map(entry => entry.tabId));
  state.pinnedTabEntries = entries.filter(entry => entry.url);
  broadcastSharedPinnedTabs();
  if (typeof syncGlanceLinkModesForWindow === 'function') {
    try { syncGlanceLinkModesForWindow(win); } catch (e) {}
  }
});

// Bookmarked tabs keep their page like pinned tabs: hyperlinks, popups and
// redirects they open go to a glance instead of a new tab or window.
ipcMain.on('sync-bookmark-tabs', (event, bookmarkTabs) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (!state) return;
  const entries = (Array.isArray(bookmarkTabs) ? bookmarkTabs : [])
    .map(entry => (entry && typeof entry === 'object' ? entry.tabId : entry))
    .filter(tabId => tabId != null);
  state.bookmarkTabs = new Set(entries);
  if (typeof syncGlanceLinkModesForWindow === 'function') {
    try { syncGlanceLinkModesForWindow(win); } catch (e) {}
  }
});

ipcMain.handle('get-shared-pinned-tabs', () => collectSharedPinnedTabs());

ipcMain.on('toggle-mute-tab', (event, tabId) => {
  const browserWindow = BrowserWindow.fromWebContents(event.sender);
  if (!browserWindow) return;
  const view = tabViews.get(tabId);
  if (view && view.webContents) {
    const isMuted = view.webContents.isAudioMuted();
    view.webContents.setAudioMuted(!isMuted);
    const rawUrl = view.webContents.getURL();
    browserWindow.webContents.send('tab-navigated', {
      tabId,
      url: getDisplayUrl(rawUrl),
      title: view.webContents.getTitle(),
      securityState: securityStateForUrl(rawUrl),
      isMuted: !isMuted
    });
  }
});

ipcMain.on('switch-tab', (event, { tabId, url }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (win && !win.isDestroyed()) {
    hideContextMenu(win);
    hideOmnibarPopup(win);
    hideExtensionPopup(win);
    if (state && state.isPageColorPickerVisible) hidePageColorPicker(win, state);
  }
  if (!win || !state) return;
  if (!getMainWindow()) return;
  if (typeof hideFindBar === 'function') hideFindBar(win);

  // A glance belongs to the tab that opened it; switching tabs closes it
  // before the old tab is parked.
  if (state.activeTabId && state.activeTabId !== tabId) {
    try { closeGlance(win, { keepFocus: true }); } catch (e) {}
  }

  // Remote tab: owned by another window. Park the current view so the
  // renderer's blurred overlay is visible, and track the remote id without
  // stealing the WebContentsView.
  if (!state.tabs.has(tabId)) {
    let remoteOwner = null;
    for (const w of browserWindows) {
      if (w === win || w.isDestroyed()) continue;
      const st = getWindowState(w);
      if (st && st.tabs.has(tabId)) { remoteOwner = w; break; }
    }
    if (remoteOwner) {
      try {
        const prevId = state.activeTabId;
        // Only park a view this window actually owns. A remote placeholder id
        // resolves to the *other* window's live WebContentsView.
        if (prevId && state.tabs.has(prevId)) {
          const prevView = tabViews.get(prevId);
          if (prevView && prevView.webContents && !prevView.webContents.isDestroyed()) {
            try {
              const b = typeof prevView.getBounds === 'function' ? prevView.getBounds() : null;
              const w0 = (b && b.width > 0) ? b.width : 800;
              const h0 = (b && b.height > 0) ? b.height : 600;
              prevView.setBounds({ x: -10000, y: -10000, width: w0, height: h0 });
              if (win.contentView && win.contentView.children.includes(prevView)) {
                try { win.contentView.removeChildView(prevView); } catch (e) {}
              }
            } catch (e) {}
          }
        }
      } catch (e) {}
      state.activeTabId = tabId;
      try { win.webContents.send('tab-remote-focus', { tabId }); } catch (e) {}
      try { if (getCachedMediaInfo()) broadcastMediaState({ tabId: getCachedMediaInfo().tabId, state: getCachedMediaInfo().playing ? 'playing' : 'paused', mediaInfo: getCachedMediaInfo() }); } catch (e) {}
      return;
    }
  }

  // Ownership mismatch (a close raced with a switch): if this window has no
  // record of the tab, adopt it only when a live view still exists. A truly
  // stale id must not leave the window with an active tab that can never render.
  if (!state.tabs.has(tabId)) {
    if (!tabViews.has(tabId)) return;
    state.tabs.add(tabId);
  }

  // Activating a slept tab hydrates it below from its archive (or URL).
  state.sleptTabs.delete(tabId);
  state.sleepingTabInfo.delete(tabId);

  // Stop the preview stream only when switching INTO the tab that is streaming
  // the video, so the page takes over. Switching between other tabs must keep
  // the stream and floating watermark running without a blink.
  const switchMediaState = getMediaState(win);
  if (switchMediaState && switchMediaState.activeStreamingTabId === tabId) {
    stopMediaVideoStream(tabId, win);
  }

  // Track MRU
  const mruIndex = state.mruTabs.indexOf(tabId);
  if (mruIndex > -1) state.mruTabs.splice(mruIndex, 1);
  state.mruTabs.unshift(tabId);

  // Only the previously active view needs to be parked offscreen. Every other
  // background view is already offscreen, so tab switching stays O(1) rather
  // than issuing two native calls for every open tab.
  const previousActiveId = state.activeTabId;
  // Skip remote placeholders: their id maps to the owner window's view, and
  // parking it here hid the page in the other window until it was refocused.
  if (previousActiveId && previousActiveId !== tabId && state.tabs.has(previousActiveId)) {
    const previousView = tabViews.get(previousActiveId);
    if (previousView && previousView.webContents && !previousView.webContents.isDestroyed()) {
      // The user was just using this tab; its idle clock starts now.
      previousView._lastActiveAt = Date.now();
      try {
        const b = typeof previousView.getBounds === 'function' ? previousView.getBounds() : null;
        const w = (b && b.width > 0) ? b.width : 800;
        const h = (b && b.height > 0) ? b.height : 600;
        previousView.setBounds({ x: -10000, y: -10000, width: w, height: h });
      } catch (e) {}
    }
  }

  state.tabs.forEach(tId => {
    if (tId === tabId) return;
    const otherView = tabViews.get(tId);
    if (!otherView || !otherView.webContents || otherView.webContents.isDestroyed()) return;
    // Already-throttled tabs cannot be playing media; only the previous active
    // tab and media tabs are still unthrottled at this point, so the native
    // isCurrentlyAudible() probe is limited to those.
    try { const _swMs = getMediaState(win); if (otherView._backgroundThrottled === true && _swMs && _swMs.activeStreamingTabId !== tId && getActiveStreamingTabId() !== tId) return; } catch (e) { if (otherView._backgroundThrottled === true && getActiveStreamingTabId() !== tId) return; }
    const isAudible = typeof otherView.webContents.isCurrentlyAudible === 'function' && otherView.webContents.isCurrentlyAudible();
    let isStreaming = (getActiveStreamingTabId() === tId);
    try { const _swMs2 = getMediaState(win); if (_swMs2 && _swMs2.activeStreamingTabId === tId) isStreaming = true; } catch (e) {}
    setViewBackgroundThrottled(otherView, !(isAudible || isStreaming));
  });

  state.activeTabId = tabId;
  state.lastViewportBounds = null;
  let newActiveView = getActiveView(win);

  // Recreate discarded or destroyed view in the tab's own container session.
  if (!newActiveView) {
    const tabContainerId = getTabContainerId(tabId);
    newActiveView = getPooledView(tabContainerId);
    setTimeout(() => replenishViewPool(tabContainerId), 500);
    applyTabBackgroundForUrl(newActiveView, url);
    tabViews.set(tabId, newActiveView);
    // A restored tab hydrates its first document below; present the view first
    // so streaming pages initialize while visible (issue #60).
    presentTabView(win, state, tabId, newActiveView);
    setupTabView(newActiveView, tabId, win);

    const targetUrl = getDisplayUrl((url && url !== 'about:blank') ? url : 'napture://welcome');
    const archiveFile = getArchiveFilePath({ path, getArchivePath }, tabId);
    if (archiveFile && fs.existsSync(archiveFile)) {
      rehydrateArchivedTab(newActiveView, tabId, targetUrl);
    } else {
      newActiveView.webContents.once('did-finish-load', () => {
          newActiveView.webContents.executeJavaScript(`if (typeof window.__naptureResume === "function") window.__naptureResume("${tabId}");`).catch(()=>{});
      });
      newActiveView.webContents.loadURL(targetUrl);
    }
  } else if (newActiveView && newActiveView.webContents) {
    // Resume frozen view
    try {
      setViewBackgroundThrottled(newActiveView, false);
      newActiveView.webContents.setAudioMuted(false);
      const isCrashed = typeof newActiveView.webContents.isCrashed === 'function' ? newActiveView.webContents.isCrashed() : false;
      const currentUrl = newActiveView.webContents.getURL();
      if (isCrashed || !currentUrl || currentUrl === 'about:blank') {
        const targetUrl = getDisplayUrl((url && url !== 'about:blank') ? url : 'napture://welcome');
        newActiveView.webContents.loadURL(targetUrl).catch(() => {});
      }
    } catch(e) {}
  }

  if (newActiveView && newActiveView.webContents && !newActiveView.webContents.isDestroyed()) {
    newActiveView._isWarmingUp = false;
    newActiveView._lastActiveAt = Date.now();
    // Authoritative loading state for the tab that just became active. An
    // earlier start/stop pair may have been missed or routed to another window,
    // so re-sync here instead of trusting a stale `isLoading` flag.
    try {
      win.webContents.send('tab-loading-state', { tabId, isLoading: !!newActiveView.webContents.isLoading() });
    } catch (e) {}
    if (typeof newActiveView.setVisible === 'function') {
      newActiveView.setVisible(true);
    }
    setViewBackgroundThrottled(newActiveView, false);
    // Also report the tab's own level: the navigation payload only arrives once
    // the view has a URL, and a welcome tab still needs the badge reset.
    notifyZoomChanged(win, newActiveView, tabId);
    hideSuggestionsView(win);

    // Apply valid viewport bounds BEFORE mounting to contentView so Chromium initializes with correct dimensions
    resizeActiveView(win, true, true);
    restoreTabVideoDisplay(tabId);

    if (win.contentView) {
      if (!win.contentView.children.includes(newActiveView)) {
        // Keep page content below the renderer-owned browser chrome and its HTML popups.
        win.contentView.addChildView(newActiveView, 0);
      } else {
        // Re-add at the bottom of the z-order without detaching the frame sink.
        win.contentView.addChildView(newActiveView, 0);
      }
      // Re-append active popups to ensure they render on top of tab view
      if (state.suggestionsView && win.contentView.children.includes(state.suggestionsView)) {
        win.contentView.removeChildView(state.suggestionsView);
        win.contentView.addChildView(state.suggestionsView);
      }
      if (state.contextMenuView && win.contentView.children.includes(state.contextMenuView)) {
        win.contentView.addChildView(state.contextMenuView);
      }
      if (state.omnibarPopupView && win.contentView.children.includes(state.omnibarPopupView)) {
        win.contentView.addChildView(state.omnibarPopupView);
      }
    }
    // The view was already sized with the same live bounds before mounting; a
    // second immediate resize here repeated two native setBounds calls and an
    // invalidate on every switch. The 50 ms tick below re-checks after mount.
    // If live bounds yielded empty width/height (e.g. window minimized or race condition), enforce fallback minimum layout
    try {
      const currentBounds = typeof newActiveView.getBounds === 'function' ? newActiveView.getBounds() : null;
      if (currentBounds && (currentBounds.width <= 0 || currentBounds.height <= 0)) {
        const { width: winW, height: winH } = win.getContentBounds();
        const fallbackX = Number.isFinite(state.sidebarWidth) ? state.sidebarWidth : 240;
        const fallbackW = Math.max(100, winW - fallbackX - 12);
        const fallbackH = Math.max(100, winH - 48 - 4 - 12);
        if (typeof newActiveView.setBorderRadius === 'function') {
          try { newActiveView.setBorderRadius(state.isHtmlFullscreen ? 0 : 12); } catch (e) {}
        }
        newActiveView.setBounds({ x: fallbackX, y: 52, width: fallbackW - 1, height: fallbackH });
        newActiveView.setBounds({ x: fallbackX, y: 52, width: fallbackW, height: fallbackH });
      }
    } catch (e) {}
    newActiveView.webContents.focus();

    // Trigger resume script and repaint nudge after remounting and un-throttling
    try {
      newActiveView.webContents.executeJavaScript(`
        if (typeof window.__naptureResume === "function") window.__naptureResume("${tabId}");
        if (document.body) {
          const oldOp = document.body.style.opacity;
          document.body.style.opacity = '0.9999';
          requestAnimationFrame(() => {
            document.body.style.opacity = oldOp;
          });
        }
        document.querySelectorAll("video").forEach(v => {
          if (!v.paused) {
            v.dispatchEvent(new Event("timeupdate"));
          }
        });
      `).catch(()=>{});
    } catch(e) {}

    if (typeof newActiveView.webContents.invalidate === 'function') {
      try { newActiveView.webContents.invalidate(); } catch(e) {}
    }

    // Schedule secondary delayed resize tick and invalidate call to force Chromium compositor surface repaints
    setTimeout(() => {
      if (!win.isDestroyed() && state.activeTabId === tabId) {
        resizeActiveView(win, true);
        if (newActiveView && newActiveView.webContents && !newActiveView.webContents.isDestroyed()) {
          if (typeof newActiveView.webContents.invalidate === 'function') {
            try { newActiveView.webContents.invalidate(); } catch(e) {}
          }
        }
      }
    }, 50);

    // Scrollbar styling is injected once per document by setupTabView. Do not
    // insert another stylesheet on every switch; that forced a full style
    // recalc and accumulated duplicate CSS in long-lived pages.
    injectRoundingElements(newActiveView.webContents);

    // Sync the switched view's URL/history state to the address bar. An error
    // page reports the address that failed, never the internal napture:// route.
    const rawViewUrl = newActiveView.webContents.getURL();
    const viewUrl = getDisplayUrl(rawViewUrl);
    const effectiveNavUrl = (viewUrl && viewUrl !== 'about:blank') ? viewUrl : ((url && url !== 'about:blank') ? url : '');
    if (effectiveNavUrl) {
      win.webContents.send('tab-navigated', {
        tabId,
        url: effectiveNavUrl,
        title: newActiveView.webContents.getTitle() || 'New Tab',
        securityState: securityStateForUrl(rawViewUrl),
        canGoBack: newActiveView.webContents.navigationHistory ? newActiveView.webContents.navigationHistory.canGoBack() : false,
        canGoForward: newActiveView.webContents.navigationHistory ? newActiveView.webContents.navigationHistory.canGoForward() : false,
        zoomPercent: zoomPercentFor(newActiveView)
      });
    }
  }
  // A tab that finished loading a Chrome Web Store page in the background did
  // not show its install prompt yet; offer it once the tab is visible.
  try {
    if (typeof maybePromptStoreExtensionInstall === 'function' && newActiveView && newActiveView.webContents && !newActiveView.webContents.isDestroyed()) {
      maybePromptStoreExtensionInstall(newActiveView.webContents, tabId, newActiveView.webContents.getURL());
    }
  } catch (e) {}

  // Re-apply this tab's own dynamic-background tone. Without this, switching to
  // a tab that was moved here (or adding one) left the previous tab's tint in
  // place until the page happened to navigate again.
  applyStoredThemeColorToWindow(win, tabId);

  // Tab visibility changed: re-evaluate the global video-popup suppression
  // (popup shows only when NO window is displaying the playing tab).
  try { if (getCachedMediaInfo()) broadcastMediaState({ tabId: getCachedMediaInfo().tabId, state: getCachedMediaInfo().playing ? 'playing' : 'paused', mediaInfo: getCachedMediaInfo() }); } catch (e) {}
});

ipcMain.on('set-sidebar-resizing', (event, payload) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state) return;

  stopSidebarResizeTracking(state);

  const isResizing = payload && typeof payload === 'object' ? payload.isResizing : payload;
  if (!isResizing) return;

  const activeView = getActiveView(win);
  if (!activeView || !activeView.webContents || activeView.webContents.isDestroyed()) return;

  const startWidth = clampSidebarWidth(payload && payload.width, win);
  const rawStartClientX = payload && payload.clientX;
  const startClientX = rawStartClientX !== null && rawStartClientX !== undefined && Number.isFinite(Number(rawStartClientX))
    ? Number(rawStartClientX)
    : NaN;

  const sendWidth = (clientX) => {
    if (!Number.isFinite(clientX)) return;
    const width = Number.isFinite(startClientX)
      ? startWidth + (clientX - startClientX)
      : clientX;
    // Send the raw width: the renderer clamps the maximum and treats values
    // below the minimum as a request to collapse into the icon rail.
    const rounded = Math.round(width);
    if (rounded === state.sidebarResizeLastWidth) return;
    state.sidebarResizeLastWidth = rounded;
    win.webContents.send('sidebar-resize-move', rounded);
  };

  const finish = () => {
    if (!win.isDestroyed()) {
      win.webContents.send('sidebar-resize-end');
    }
    stopSidebarResizeTracking(state);
  };

  const mouseHandler = (mouseEvent, mouse) => {
    if (!mouse) return;
    // A mouse-down over the page means any previous drag already ended without
    // us seeing its mouse-up; let this fresh click through and stop tracking.
    if (mouse.type === 'mouseDown') {
      finish();
      return;
    }
    // While the user is dragging the resizer, the page must not react to the
    // pointer (text selection, link clicks, hover/scroll).
    if (mouseEvent && typeof mouseEvent.preventDefault === 'function') {
      mouseEvent.preventDefault();
    }
    if (mouse.type === 'mouseUp') {
      finish();
      return;
    }
    if (mouse.type !== 'mouseMove') return;

    // `globalX` is in screen DIP coordinates, so subtracting the content
    // origin yields the same window-relative X the chrome sees as `clientX`.
    // Reject out-of-window values: some platforms leave it unset (0), and a
    // bogus value must not snap the sidebar to its minimum.
    let clientX = NaN;
    try {
      const contentBounds = win.getContentBounds();
      if (Number.isFinite(mouse.globalX)) {
        const candidate = mouse.globalX - contentBounds.x;
        if (candidate >= -1 && candidate <= contentBounds.width + 1) {
          clientX = candidate;
        }
      }
    } catch (e) {}
    if (!Number.isFinite(clientX) && typeof mouse.x === 'number' && typeof activeView.getBounds === 'function') {
      const bounds = activeView.getBounds();
      if (bounds) clientX = bounds.x + mouse.x;
    }
    sendWidth(clientX);
  };

  state.sidebarResizeWebContents = activeView.webContents;
  state.sidebarResizeMouseHandler = mouseHandler;
  state.sidebarResizeLastWidth = null;
  activeView.webContents.on('before-mouse-event', mouseHandler);

  // Safety net in case the matching mouse-up never reaches us (for example the
  // drag was released outside the window).
  state.sidebarResizeTimeout = setTimeout(finish, 60000);
  if (state.sidebarResizeTimeout.unref) state.sidebarResizeTimeout.unref();
});

ipcMain.on('close-tab', (event, tabId) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state) return;
  if (!state.tabs.has(tabId)) return; // Security check to prevent race conditions across windows
  if (state.activeTabId === tabId && typeof hideFindBar === 'function') hideFindBar(win, { focusPage: false });

  state.sleptTabs.delete(tabId);
  state.sleepingTabInfo.delete(tabId);

  const mruIndex = state.mruTabs.indexOf(tabId);
  if (mruIndex > -1) state.mruTabs.splice(mruIndex, 1);
  state.tabs.delete(tabId);

  // A window the page opened with window.open() (a popup video player, an
  // autoplay advert, an OAuth helper) is a separate renderer with its own
  // audio, so it has to be closed with the tab it belongs to or it keeps
  // playing after the tab is gone (issue #164).
  try { closeTabPopupWindows(tabId); } catch (e) {}

  // Clear shared media tracking if it belongs to the closing tab.
  mediaSessionTabIds.delete(tabId);
  mediaFrameByTabId.delete(tabId);
  if (getCachedMediaInfo() && getCachedMediaInfo().tabId === tabId) {
    setCachedMediaInfo(null);
  }
  if (getLastActiveMediaTabId() === tabId) {
    setLastActiveMediaTabId(null);
  }
  try { stopMediaVideoStream(tabId); } catch (e) {}
  syncMediaStateToWindows();
  broadcastMediaState({ tabId, state: 'stopped', mediaInfo: null });

  tabFavicons.delete(tabId);
  tabThemeColors.delete(tabId);
  tabContainers.delete(tabId);

  // Another window may be showing this tab purely as a remote placeholder.
  // Its active id is now dead; clear it so layout/navigation cannot latch onto
  // the id of a tab that no longer exists anywhere. Runs for slept tabs too,
  // which have no view and return below.
  for (const other of browserWindows) {
    if (other === win || other.isDestroyed()) continue;
    const otherState = getWindowState(other);
    if (otherState && otherState.activeTabId === tabId && !otherState.tabs.has(tabId)) {
      otherState.activeTabId = null;
      try { other.webContents.send('tab-remote-focus', { tabId: null }); } catch (e) {}
    }
  }

  const view = tabViews.get(tabId);
  if (!view) {
    // The tab was asleep/lazy and has no renderer; drop its archive too.
    const archiveFile = getArchiveFilePath({ path, getArchivePath }, tabId);
    if (archiveFile) {
      try { fs.unlinkSync(archiveFile); } catch (e) {}
    }
    return;
  }

  if (state.activeTabId === tabId) {
    state.activeTabId = null;
  }

  if (win && !win.isDestroyed() && win.contentView && win.contentView.children.includes(view)) {
    try {
      win.contentView.removeChildView(view);
    } catch (e) {}
  }

  // Cut the sound before the renderer goes away: destroying a WebContents asks
  // Chromium to end the renderer, which is not instant, and until it finishes
  // the page's audio output could still be heard after the tab had closed
  // (issue #164).
  stopTabPlayback(view.webContents);

  try {
    view.webContents.destroy();
  } catch (e) {}

  tabViews.delete(tabId);
});

ipcMain.on('navigate', (event, url) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) {
    hideContextMenu(win);
    hideOmnibarPopup(win);
    hideExtensionPopup(win);
    try { closeGlance(win, { keepFocus: true }); } catch (e) {}
  }
  const state = getWindowState(win);
  if (!win || !state) return;
  if (typeof hideFindBar === 'function') hideFindBar(win);
  let activeView = getActiveView(win);
  // Never mint a view for a remote placeholder: its id already belongs to the
  // owner window's live view, and overwriting `tabViews` would orphan that page
  // (it vanished until the owner window was refocused). Navigating is a no-op
  // while this window is showing "this tab is already focused elsewhere".
  const ownsActiveTab = !!(state.activeTabId && state.tabs.has(state.activeTabId));
  if (!activeView && state.activeTabId && ownsActiveTab) {
    const tabContainerId = getTabContainerId(state.activeTabId);
    activeView = getPooledView(tabContainerId);
    setTimeout(() => replenishViewPool(tabContainerId), 500);
    tabViews.set(state.activeTabId, activeView);
    setupTabView(activeView, state.activeTabId, win);
    if (typeof activeView.setVisible === 'function') {
      activeView.setVisible(true);
    }
    resizeActiveView(win);
    if (win.contentView) {
      // Keep the loaded page below the renderer-owned browser chrome and its HTML popups.
      win.contentView.addChildView(activeView, 0);
      if (state.suggestionsView && win.contentView.children.includes(state.suggestionsView)) {
        win.contentView.removeChildView(state.suggestionsView);
        win.contentView.addChildView(state.suggestionsView);
      }
      if (state.contextMenuView && win.contentView.children.includes(state.contextMenuView)) {
        win.contentView.addChildView(state.contextMenuView);
      }
      if (state.omnibarPopupView && win.contentView.children.includes(state.omnibarPopupView)) {
        win.contentView.addChildView(state.omnibarPopupView);
      }
    }
    resizeActiveView(win);
  }
  if (activeView && !activeView.webContents.isDestroyed()) {
    activeView.webContents.loadURL(url).catch(err => {
      console.error(`Failed to load URL: ${url}`, err);
    });
  }
});

ipcMain.on('go-back', (event) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  if (typeof hideFindBar === 'function') hideFindBar(win);
  const activeView = getActiveView(win);
  if (activeView && !activeView.webContents.isDestroyed() && activeView.webContents.navigationHistory.canGoBack()) {
    activeView.webContents.navigationHistory.goBack();
  }
});

ipcMain.on('go-forward', (event) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  if (typeof hideFindBar === 'function') hideFindBar(win);
  const activeView = getActiveView(win);
  if (activeView && !activeView.webContents.isDestroyed() && activeView.webContents.navigationHistory.canGoForward()) {
    activeView.webContents.navigationHistory.goForward();
  }
});

ipcMain.on('reload', (event) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  if (typeof hideFindBar === 'function') hideFindBar(win);
  const activeView = getActiveView(win);
  if (activeView && !activeView.webContents.isDestroyed()) {
    // Swallow duplicate reload requests (double click, key repeat, shortcut and
    // button firing together) so a burst cannot turn into a reload loop.
    const now = Date.now();
    const lastReload = activeView._lastReloadAt || 0;
    if (now - lastReload < 400) return;
    activeView._lastReloadAt = now;
    // Reload on an error screen means retry the site that failed, not reload
    // the internal error document. Ctrl+R, the toolbar button and the context
    // menu all arrive here.
    const retryTarget = getErrorPageRetryTarget(activeView.webContents.getURL());
    if (retryTarget) {
      activeView.webContents.loadURL(retryTarget).catch(() => {});
      return;
    }
    activeView.webContents.reload();
  }
});

ipcMain.handle('get-suggestions', async (event, query) => {
  const value = String(query == null ? '' : query).trim();
  if (!value) return ['', []];

  // Domain completion follows inlineAutocomplete; the search-engine list
  // follows the Search Engine Suggestions setting. Either one on its own is
  // enough to answer, so turning off inline completion does not hide the list.
  const inlineEnabled = getSetting('inlineAutocomplete', true) !== false;
  // Same default as the Settings toggle, so a profile that never saved the
  // setting does not show it enabled while the provider stays off.
  const providerEnabled = isProviderSuggestionsEnabled(getSetting('addressSuggestions', true));
  if (!inlineEnabled && !providerEnabled) return [value, []];

  // Local history and bookmarks always rank first and never leave the device.
  // A local match is a bare host name that starts with the typed text, so it can
  // also be used for inline completion. Wrap the DB reads so a locked database
  // cannot break the bar while the user is typing.
  let local = [];
  if (inlineEnabled) {
    try {
      local = buildDomainSuggestions(value, {
        history: searchHistory(value, 200) || [],
        bookmarks: getBookmarks() || []
      }, 5);
    } catch (e) {
      local = [];
    }
  }

  // Provider completions are optional and only requested when the user enabled
  // search-engine suggestions. They are phrases, not domains, so they are added
  // to the dropdown after the local domains instead of filtering them out.
  let remote = [];
  if (providerEnabled && value.length >= 2) {
    try {
      remote = await fetchProviderSuggestions(value, {
        engine: getSetting('searchEngine', 'duckduckgo'),
        timeoutMs: 400
      });
    } catch (e) {
      remote = [];
    }
  }

  return [value, buildSuggestionList(local, remote, 5)];
});

ipcMain.on('select-suggestion', (event, sug) => {
  const win = getWindowFromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state) return;
  if (state.suggestionsView) {
    state.suggestionsView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  }
  if (!win.isDestroyed()) {
    win.webContents.send('suggestion-selected', sug);
  }
});

ipcMain.on('adopt-tab-to-window', (event, { tabId }) => {
  const targetWin = BrowserWindow.fromWebContents(event.sender);
  let sourceWin = null;
  for (const win of browserWindows) {
    const state = getWindowState(win);
    if (state && state.tabs.has(tabId)) {
      sourceWin = win;
      break;
    }
  }

  if (sourceWin && sourceWin !== targetWin) {
    const sourceState = getWindowState(sourceWin);
    if (sourceState) {
      if (sourceState.activeTabId === tabId && typeof hideFindBar === 'function') hideFindBar(sourceWin, { focusPage: false });
      sourceState.tabs.delete(tabId);
      const mruIndex = sourceState.mruTabs.indexOf(tabId);
      if (mruIndex > -1) sourceState.mruTabs.splice(mruIndex, 1);
      if (sourceState.activeTabId === tabId) {
        sourceState.activeTabId = null;
      }
    }
    const view = tabViews.get(tabId);
    if (view && sourceWin.contentView) {
      try { sourceWin.contentView.removeChildView(view); } catch(e) {}
    }
    
    if (!sourceWin.isDestroyed()) {
      sourceWin.webContents.send('tab-adopted-by-another-window', tabId);
    }
  }

  const targetState = getWindowState(targetWin);
  if (targetState) {
    targetState.tabs.add(tabId);
  }
});

ipcMain.handle('get-tab-owner', (event, { tabId }) => {
  const reqWin = BrowserWindow.fromWebContents(event.sender);
  let ownerWin = null;
  for (const w of browserWindows) {
    if (w.isDestroyed()) continue;
    const st = getWindowState(w);
    if (st && st.tabs.has(tabId)) { ownerWin = w; break; }
  }
  if (!ownerWin) return { found: false, ownedByRequester: false, activeInOwner: false, url: null, title: null, favicon: null };
  const ownerState = getWindowState(ownerWin);
  const view = tabViews.get(tabId);
  let url = null, title = null;
  try {
    if (view && view.webContents && !view.webContents.isDestroyed()) {
      url = getDisplayUrl(view.webContents.getURL());
      title = view.webContents.getTitle();
    }
  } catch (e) {}
  return {
    found: true,
    ownedByRequester: ownerWin === reqWin,
    activeInOwner: !!(ownerState && ownerState.activeTabId === tabId),
    url, title,
    favicon: tabFavicons.get(tabId) || null
  };
});

ipcMain.handle('get-tab-owner-by-url', (event, { url }) => {
  try {
    const reqWin = BrowserWindow.fromWebContents(event.sender);
    if (!url) return { found: false };
    const cleanTarget = String(url).trim().toLowerCase().replace(/\/+$/, '');
    if (!cleanTarget) return { found: false };
    for (const w of browserWindows) {
      if (w.isDestroyed()) continue;
      const st = getWindowState(w);
      if (!st) continue;
      for (const tid of st.tabs) {
        const v = tabViews.get(tid);
        if (!v || !v.webContents || v.webContents.isDestroyed()) continue;
        try {
          const vu = String(getDisplayUrl(v.webContents.getURL()) || '').trim().toLowerCase().replace(/\/+$/, '');
          if (vu === cleanTarget) {
            return {
              found: true,
              ownedByRequester: w === reqWin,
              activeInOwner: !!(st && st.activeTabId === tid),
              tabId: tid,
              favicon: tabFavicons.get(tid) || null,
              title: (() => { try { return v.webContents.getTitle(); } catch (e) { return null; } })(),
              url: (() => { try { return getDisplayUrl(v.webContents.getURL()); } catch (e) { return url; } })()
            };
          }
        } catch (e) {}
      }
    }
    return { found: false };
  } catch (e) { return { found: false }; }
});

ipcMain.handle('get-tab-preview', async (event, { tabId }) => {
  try {
    const view = tabViews.get(tabId);
    if (!view || !view.webContents || view.webContents.isDestroyed()) return null;
    const img = await view.webContents.capturePage();
    if (!img || img.isEmpty()) return null;
    try {
      const resized = img.resize({ width: 640, quality: 'good' });
      return resized.toDataURL();
    } catch (e) {
      return img.toDataURL();
    }
  } catch (e) { return null; }
});

ipcMain.on('detach-tab', (event, { tabId, url, title, x, y, width, height }) => {
  if (!tabId) return;
  const sourceWin = BrowserWindow.fromWebContents(event.sender);

  // A duplicate drag-end must not spawn a second window for the same tab.
  for (const w of browserWindows) {
    if (w === sourceWin || w.isDestroyed()) continue;
    const st = getWindowState(w);
    if (st && st.tabs.has(tabId)) return;
  }

  const state = getWindowState(sourceWin);
  if (state) {
    if (state.activeTabId === tabId && typeof hideFindBar === 'function') hideFindBar(sourceWin, { focusPage: false });
    state.tabs.delete(tabId);
    const mruIndex = state.mruTabs.indexOf(tabId);
    if (mruIndex > -1) state.mruTabs.splice(mruIndex, 1);
    if (state.activeTabId === tabId) {
      state.activeTabId = null;
    }
    const view = tabViews.get(tabId);
    if (view && sourceWin) {
      try { sourceWin.contentView.removeChildView(view); } catch(e) {}
    }
  }

  // Try to use a pre-warmed window for instant detachment
  let newWin = (isWarmWindowReady()) ? claimWarmWindow(x, y, width, height) : null;

  if (newWin) {
    adoptDetachedTabIntoWindow(newWin, tabId, url, title);
  } else {
    // Fallback: cold-create a window
    newWin = createBrowserWindow({ x, y, width, height, isDetached: true });
    if (!newWin || newWin.isDestroyed()) return;
    newWin.show();
    adoptDetachedTabIntoWindow(newWin, tabId, url, title);
  }
});

ipcMain.on('update-suggestions-overlay', (event, { suggestions, bounds, isLight, selectedIndex = -1, palette = null }) => {
  const win = getWindowFromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state) return;
  
  if (!state.suggestionsView) {
    initSuggestionsView(win, state);
  }
  clearOverlayTeardown(state, 'suggestions');
  const suggestionsView = state.suggestionsView;

  // The dropdown is display-only: its WebContentsView must never keep native
  // keyboard focus (attaching or resizing one can take it, notably on Wayland).
  // Losing focus mid-word is what made the address bar look dehighlighted, so
  // hand the caret back to the bar before the next keystroke lands. When the
  // request came from the collapsed link bar overlay, that bar is the one
  // holding the caret.
  const senderIsLinkbarOverlay = !!(state.omnibarPopupView &&
    state.omnibarPopupView.webContents &&
    !state.omnibarPopupView.webContents.isDestroyed() &&
    state.omnibarPopupView.webContents === event.sender);
  const keepChromeFocused = () => {
    if (!win || win.isDestroyed() || !win.isFocused()) return;
    const target = senderIsLinkbarOverlay && state.omnibarPopupView
      ? state.omnibarPopupView.webContents
      : win.webContents;
    if (!target || target.isDestroyed() || target.isFocused()) return;
    try { target.focus(); } catch (e) {}
  };

  if (!suggestions || suggestions.length === 0) {
    hideSuggestionsView(win);
    return;
  }

  // The card is measured from the bar's own rect, so it stays centred on the
  // bar wherever the toolbar puts it: top toolbar, chrome panel, sidebar, or
  // against a window edge.
  const layout = computeSuggestionOverlayLayout(bounds, win.getContentBounds(), suggestions.length);

  const itemsHtml = suggestions.map((sug, idx) => {
    const isSelected = idx === selectedIndex;
    const escaped = sug.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const jsEscaped = escaped.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r');
    const isUrl = /^(https?:\/\/|[a-zA-Z0-9-]+\.[a-zA-Z]{2,})/i.test(sug);
    const iconSvg = isUrl
      ? `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>`
      : `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`;

    return `
      <div class="nb-list-item${isSelected ? ' is-highlighted' : ''}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" data-index="${idx}" onmousedown="event.preventDefault(); selectSug('${jsEscaped}')" onclick="selectSug('${jsEscaped}')">
        <span class="nb-list-item__icon">${iconSvg}</span>
        <span class="nb-list-item__title">${escaped}</span>
      </div>
    `;
  }).join('');

  if (!win.contentView.children.includes(suggestionsView)) {
    win.contentView.addChildView(suggestionsView);
    keepChromeFocused();
  }
  suggestionsView.setBounds(layout.view);
  if (typeof raiseGlance === 'function') {
    try { raiseGlance(win); } catch (e) {}
  }
  keepChromeFocused();

  const script = `if (window.updateContent) { window.updateContent(${JSON.stringify(itemsHtml)}, ${isLight ? 'true' : 'false'}, ${JSON.stringify(palette)}, ${JSON.stringify(layout.card)}); }`;
  suggestionsView.webContents.executeJavaScript(script).catch(() => {});
});

ipcMain.on('zoom-in', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const activeView = getActiveView(win);
  if (activeView && activeView.webContents) {
    const current = activeView.webContents.getZoomFactor();
    activeView.webContents.setZoomFactor(Math.min(current + 0.1, 3.0));
  }
  notifyZoomChanged(win, activeView);
});

ipcMain.on('zoom-out', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const activeView = getActiveView(win);
  if (activeView && activeView.webContents) {
    const current = activeView.webContents.getZoomFactor();
    activeView.webContents.setZoomFactor(Math.max(current - 0.1, 0.5));
  }
  notifyZoomChanged(win, activeView);
});

ipcMain.on('zoom-reset', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const activeView = getActiveView(win);
  if (activeView && activeView.webContents) {
    activeView.webContents.setZoomFactor(1.0);
  }
  notifyZoomChanged(win, activeView);
});

ipcMain.on('zoom-set', (event, percent) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const value = Number(percent);
  if (!Number.isFinite(value) || value <= 0) return;
  const activeView = getActiveView(win);
  if (activeView && activeView.webContents) {
    activeView.webContents.setZoomFactor(Math.min(Math.max(value / 100, 0.5), 3.0));
  }
  notifyZoomChanged(win, activeView);
});
};
