// Side page IPC: opens a configured site in a native WebContentsView docked to
// the left or right of the page area. A side page is a real loaded page: it
// uses the same view setup as a tab (preload, container session, media
// tracking, shortcuts), and closing it only hides the live view. Opening the
// same Custom Link again shows the page exactly as it was, without reloading.
module.exports = function registerSidePageIpc(deps) {
  const {
    ipcMain,
    BrowserWindow,
    getWindowFromWebContents,
    getWindowState,
    getPooledView,
    replenishViewPool,
    rememberTabContainer,
    setupTabView,
    desktopUserAgent,
    getDesktopUserAgent,
    mobileUserAgent,
    setViewBackgroundThrottled,
    stopTabPlayback,
    stopMediaVideoStream,
    broadcastMediaState,
    syncMediaStateToWindows,
    tabViews,
    tabFavicons,
    tabThemeColors,
    tabContainers,
    mediaSessionTabIds,
    mediaFrameByTabId,
    getCachedMediaInfo,
    setCachedMediaInfo,
    getLastActiveMediaTabId,
    setLastActiveMediaTabId,
    closeGlanceForTab,
    layoutGlanceForWindow
  } = deps;

  const OFFSCREEN_X = -10000;
  const OFFSCREEN_Y = -10000;
  const DEFAULT_WIDTH = 360;
  const DEFAULT_HEIGHT = 640;
  const FALLBACK_MOBILE_USER_AGENT = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.35 Mobile Safari/537.36';
  // WebContents ids for side pages that ask for mobile sites. The session header
  // hook reads this set so the mobile User-Agent and client hints reach the site.
  const mobileRequestContents = new Set();
  function currentDesktopUserAgent() {
    if (typeof getDesktopUserAgent === 'function') {
      try {
        const value = getDesktopUserAgent();
        if (typeof value === 'string' && value) return value;
      } catch (e) {}
    }
    return typeof desktopUserAgent === 'string' && desktopUserAgent ? desktopUserAgent : '';
  }
  const resolvedDesktopUserAgent = currentDesktopUserAgent();
  const resolvedMobileUserAgent = (() => {
    if (typeof mobileUserAgent === 'string' && mobileUserAgent) return mobileUserAgent;
    const match = resolvedDesktopUserAgent.match(/Chrome\/([\d.]+)/);
    if (match) {
      return 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + match[1] + ' Mobile Safari/537.36';
    }
    return FALLBACK_MOBILE_USER_AGENT;
  })();

  function contentIdFor(view) {
    const wc = view && view.webContents;
    const id = wc && wc.id;
    return id === undefined || id === null ? null : id;
  }

  // Apply the User-Agent for the record's current mode. setupTabView already
  // sets the desktop agent, so the mobile agent is applied here for side pages
  // that request a mobile site.
  function applyRecordUserAgent(record) {
    const view = record && record.view;
    const wc = view && view.webContents;
    if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) return;
    const id = contentIdFor(view);
    if (record.requestMobileSite) {
      if (id !== null) mobileRequestContents.add(id);
      try { wc.setUserAgent(resolvedMobileUserAgent); } catch (e) {}
    } else {
      if (id !== null) mobileRequestContents.delete(id);
      const desktop = currentDesktopUserAgent();
      if (desktop) {
        try { wc.setUserAgent(desktop); } catch (e) {}
      }
    }
  }

  function getUserAgentForRequest(details) {
    if (!details || !mobileRequestContents.size) return '';
    let id = details.webContentsId;
    if ((id === undefined || id === null) && details.webContents) {
      try { id = details.webContents.id; } catch (e) { id = null; }
    }
    if (id === undefined || id === null) return '';
    return mobileRequestContents.has(id) ? resolvedMobileUserAgent : '';
  }

  function senderWindow(event) {
    const win = getWindowFromWebContents(event.sender) || BrowserWindow.fromWebContents(event.sender);
    return win && !win.isDestroyed() ? win : null;
  }

  function normalizeBounds(bounds) {
    if (!bounds || typeof bounds !== 'object') return null;
    const x = Math.round(Number(bounds.x));
    const y = Math.round(Number(bounds.y));
    const width = Math.round(Number(bounds.width));
    const height = Math.round(Number(bounds.height));
    if (![x, y, width, height].every(Number.isFinite)) return null;
    if (width <= 0 || height <= 0) return null;
    return { x: x, y: y, width: width, height: height };
  }

  function getSidePages(state) {
    if (!state.sidePages) state.sidePages = new Map();
    return state.sidePages;
  }

  function isViewAlive(view) {
    return !!(view && view.webContents && !view.webContents.isDestroyed());
  }

  function isAudible(view) {
    try {
      return isViewAlive(view) && typeof view.webContents.isCurrentlyAudible === 'function'
        && view.webContents.isCurrentlyAudible();
    } catch (e) {
      return false;
    }
  }

  function getNavigationState(record) {
    const wc = record && record.view && record.view.webContents;
    const fallback = { canGoBack: false, canGoForward: false };
    if (!wc || wc.isDestroyed()) return fallback;
    try {
      const history = wc.navigationHistory;
      if (history && typeof history.canGoBack === 'function') {
        return {
          canGoBack: !!history.canGoBack(),
          canGoForward: typeof history.canGoForward === 'function' ? !!history.canGoForward() : false
        };
      }
    } catch (e) {}
    try {
      return {
        canGoBack: typeof wc.canGoBack === 'function' ? !!wc.canGoBack() : false,
        canGoForward: typeof wc.canGoForward === 'function' ? !!wc.canGoForward() : false
      };
    } catch (e) {
      return fallback;
    }
  }

  function sendSidePageState(win, record) {
    if (!win || win.isDestroyed() || !record || !win.webContents || win.webContents.isDestroyed()) return;
    const wc = record.view && record.view.webContents;
    const nav = getNavigationState(record);
    let url = record.url || '';
    let title = '';
    if (wc && !wc.isDestroyed()) {
      try { url = wc.getURL() || url; } catch (e) {}
      try { title = wc.getTitle() || ''; } catch (e) {}
    }
    try {
      win.webContents.send('side-page-state', {
        widgetId: record.widgetId || null,
        url: url,
        title: title,
        loading: !!record.loading,
        canGoBack: nav.canGoBack,
        canGoForward: nav.canGoForward
      });
    } catch (e) {}
  }

  function navigateRecord(record, action) {
    const wc = record && record.view && record.view.webContents;
    if (!wc || wc.isDestroyed()) return;
    try {
      if (action === 'back') {
        if (wc.navigationHistory && typeof wc.navigationHistory.goBack === 'function') wc.navigationHistory.goBack();
        else if (typeof wc.goBack === 'function') wc.goBack();
      } else if (action === 'forward') {
        if (wc.navigationHistory && typeof wc.navigationHistory.goForward === 'function') wc.navigationHistory.goForward();
        else if (typeof wc.goForward === 'function') wc.goForward();
      } else if (action === 'reload') {
        if (typeof wc.reload === 'function') wc.reload();
      }
    } catch (e) {}
  }

  // Keep the live view loaded but offscreen, like a background tab. Audio and
  // page state keep running; showing it again reuses the same document.
  function parkRecord(win, record) {
    if (!record) return;
    record.visible = false;
    try {
      if (typeof closeGlanceForTab === 'function' && record.tabId) {
        closeGlanceForTab(record.tabId, { keepFocus: true });
      }
    } catch (e) {}
    const view = record.view;
    if (!isViewAlive(view)) return;
    try {
      const bounds = typeof view.getBounds === 'function' ? view.getBounds() : null;
      const width = bounds && bounds.width > 0 ? bounds.width : (record.bounds && record.bounds.width) || DEFAULT_WIDTH;
      const height = bounds && bounds.height > 0 ? bounds.height : (record.bounds && record.bounds.height) || DEFAULT_HEIGHT;
      view.setBounds({ x: OFFSCREEN_X, y: OFFSCREEN_Y, width: width, height: height });
    } catch (e) {}
    setViewBackgroundThrottled(view, !isAudible(view));
  }

  // Remove a side page from every shared registry. The caller decides whether
  // the native view must also be detached first.
  function clearRecord(state, record) {
    if (!record) return;
    const sideContentId = contentIdFor(record.view);
    if (sideContentId !== null) mobileRequestContents.delete(sideContentId);
    if (state) {
      if (state.sidePage === record) state.sidePage = null;
      if (state.sidePages) state.sidePages.delete(record.key);
    }
    if (record.tabId) {
      try {
        if (typeof closeGlanceForTab === 'function') closeGlanceForTab(record.tabId, { keepFocus: true });
      } catch (e) {}
      try { stopMediaVideoStream(record.tabId); } catch (e) {}
      try { mediaSessionTabIds && mediaSessionTabIds.delete(record.tabId); } catch (e) {}
      try { mediaFrameByTabId && mediaFrameByTabId.delete(record.tabId); } catch (e) {}
      try {
        const cached = getCachedMediaInfo && getCachedMediaInfo();
        if (cached && cached.tabId === record.tabId && setCachedMediaInfo) setCachedMediaInfo(null);
      } catch (e) {}
      try {
        if (getLastActiveMediaTabId && getLastActiveMediaTabId() === record.tabId && setLastActiveMediaTabId) {
          setLastActiveMediaTabId(null);
        }
      } catch (e) {}
      try { tabViews.delete(record.tabId); } catch (e) {}
      try { tabFavicons && tabFavicons.delete(record.tabId); } catch (e) {}
      try { tabThemeColors && tabThemeColors.delete(record.tabId); } catch (e) {}
      try { tabContainers && tabContainers.delete(record.tabId); } catch (e) {}
      try { syncMediaStateToWindows && syncMediaStateToWindows(); } catch (e) {}
      try { broadcastMediaState && broadcastMediaState({ tabId: record.tabId, state: 'stopped', mediaInfo: null }); } catch (e) {}
    }
    const view = record.view;
    if (isViewAlive(view)) {
      try {
        if (stopTabPlayback) stopTabPlayback(view.webContents);
        view.webContents.destroy();
      } catch (e) {}
    }
  }

  function destroyRecord(win, state, record) {
    if (!record) return;
    try {
      if (win && !win.isDestroyed() && record.view && win.contentView && win.contentView.children.includes(record.view)) {
        win.contentView.removeChildView(record.view);
      }
    } catch (e) {}
    clearRecord(state, record);
  }

  function createRecord(win, state, key, data) {
    const tabId = 'sidepage:' + win.id + ':' + key;
    const containerId = rememberTabContainer(tabId, null);
    const view = getPooledView(containerId);
    try { setTimeout(() => replenishViewPool(containerId), 500); } catch (e) {}
    // Match the 12px rounded card frame drawn by the renderer (1px border).
    if (typeof view.setBorderRadius === 'function') {
      try { view.setBorderRadius(11); } catch (e) {}
    }
    const record = {
      key: key,
      tabId: tabId,
      view: view,
      url: typeof data.url === 'string' ? data.url.trim() : '',
      side: data.side === 'left' ? 'left' : 'right',
      widgetId: data.widgetId || null,
      requestMobileSite: data.requestMobileSite !== false,
      visible: false,
      loading: false,
      bounds: normalizeBounds(data.bounds)
    };
    tabViews.set(tabId, view);
    setupTabView(view, tabId, win);
    applyRecordUserAgent(record);

    const webContents = view.webContents;
    const refreshState = () => {
      if (state.sidePage === record) sendSidePageState(win, record);
    };
    webContents.on('did-navigate', refreshState);
    webContents.on('did-navigate-in-page', refreshState);
    webContents.on('page-title-updated', refreshState);
    webContents.on('did-start-loading', () => {
      record.loading = true;
      refreshState();
    });
    webContents.on('did-stop-loading', () => {
      record.loading = false;
      refreshState();
    });
    webContents.on('before-input-event', (event, input) => {
      if (input && input.type === 'keyDown' && input.key === 'Escape' && !win.isDestroyed()) {
        if (state.sidePage !== record) return;
        parkRecord(win, record);
        state.sidePage = null;
        try { win.webContents.send('side-page-closed'); } catch (e) {}
      }
    });
    webContents.on('destroyed', () => {
      if (!state.sidePages || state.sidePages.get(record.key) !== record) return;
      const wasActive = state.sidePage === record;
      clearRecord(state, record);
      if (wasActive && win && !win.isDestroyed()) {
        try { win.webContents.send('side-page-closed'); } catch (e) {}
      }
    });
    return record;
  }

  function showRecord(win, state, record, data) {
    const view = record.view;
    if (!isViewAlive(view)) return false;
    const previous = state.sidePage;
    if (previous && previous !== record) {
      parkRecord(win, previous);
    }
    state.sidePage = record;
    record.visible = true;
    record.side = data.side === 'left' ? 'left' : 'right';
    if (data.widgetId) record.widgetId = data.widgetId;
    const bounds = normalizeBounds(data.bounds) || record.bounds || {
      x: 0, y: 0, width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT
    };
    record.bounds = bounds;
    if (typeof view.setVisible === 'function') {
      try { view.setVisible(true); } catch (e) {}
    }
    if (win.contentView && !win.contentView.children.includes(view)) {
      try { win.contentView.addChildView(view, 0); } catch (e) {}
    }
    try { view.setBounds(bounds); } catch (e) {}
    setViewBackgroundThrottled(view, false);
    sendSidePageState(win, record);
    return true;
  }

  function openSidePage(win, payload) {
    if (!win || win.isDestroyed()) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    const url = typeof data.url === 'string' ? data.url.trim() : '';
    if (!url) return;
    const state = getWindowState(win);
    if (!state) return;
    const pages = getSidePages(state);
    const key = data.widgetId ? ('widget:' + String(data.widgetId)) : ('url:' + url);

    let record = pages.get(key);
    if (record && !isViewAlive(record.view)) {
      destroyRecord(win, state, record);
      pages.delete(key);
      record = null;
    }

    // Only one side page is shown at once, but the others stay alive like
    // background tabs so switching back never refreshes them.
    for (const other of pages.values()) {
      if (other !== record && other.visible) parkRecord(win, other);
    }
    if (state.sidePage && state.sidePage !== record) {
      parkRecord(win, state.sidePage);
      state.sidePage = null;
    }

    if (!record) {
      record = createRecord(win, state, key, data);
      pages.set(key, record);
      const shown = showRecord(win, state, record, data);
      if (!shown) {
        destroyRecord(win, state, record);
        pages.delete(key);
        return;
      }
      try { record.view.webContents.loadURL(url).catch(() => {}); } catch (e) {}
      try { record.view.webContents.focus(); } catch (e) {}
      return;
    }

    const urlChanged = record.url !== url;
    const requestMobileSite = data.requestMobileSite !== false;
    const mobileChanged = record.requestMobileSite !== requestMobileSite;
    record.url = url;
    if (mobileChanged) {
      record.requestMobileSite = requestMobileSite;
      applyRecordUserAgent(record);
    }
    showRecord(win, state, record, data);
    if (urlChanged) {
      try { record.view.webContents.loadURL(url).catch(() => {}); } catch (e) {}
    } else if (mobileChanged) {
      navigateRecord(record, 'reload');
    }
    try { record.view.webContents.focus(); } catch (e) {}
  }

  function closeSidePage(win) {
    if (!win || win.isDestroyed()) return;
    const state = getWindowState(win);
    if (!state || !state.sidePage) return;
    const record = state.sidePage;
    state.sidePage = null;
    parkRecord(win, record);
    // Hand the keyboard back to the page behind the side page.
    try {
      const activeView = state.activeTabId ? tabViews.get(state.activeTabId) : null;
      if (activeView && activeView.webContents && !activeView.webContents.isDestroyed()) {
        activeView.webContents.focus();
      } else if (win.webContents && !win.webContents.isDestroyed()) {
        win.webContents.focus();
      }
    } catch (e) {}
  }

  ipcMain.on('side-page:open', (event, payload) => {
    openSidePage(senderWindow(event), payload);
  });

  ipcMain.on('side-page:set-bounds', (event, bounds) => {
    const win = senderWindow(event);
    if (!win) return;
    const state = getWindowState(win);
    if (!state || !state.sidePage) return;
    const record = state.sidePage;
    if (!isViewAlive(record.view)) return;
    const next = normalizeBounds(bounds);
    if (!next) return;
    record.bounds = next;
    if (win.contentView && !win.contentView.children.includes(record.view)) {
      try { win.contentView.addChildView(record.view, 0); } catch (e) {}
    }
    try { record.view.setBounds(next); } catch (e) {}
    try {
      if (typeof layoutGlanceForWindow === 'function') layoutGlanceForWindow(win);
    } catch (e) {}
  });

  function activeRecordForEvent(event) {
    const win = senderWindow(event);
    if (!win || win.isDestroyed()) return null;
    const state = getWindowState(win);
    const record = state && state.sidePage;
    if (!record || !isViewAlive(record.view)) return null;
    return { win: win, record: record };
  }

  ipcMain.on('side-page:back', (event) => {
    const active = activeRecordForEvent(event);
    if (!active) return;
    navigateRecord(active.record, 'back');
    sendSidePageState(active.win, active.record);
  });

  ipcMain.on('side-page:forward', (event) => {
    const active = activeRecordForEvent(event);
    if (!active) return;
    navigateRecord(active.record, 'forward');
    sendSidePageState(active.win, active.record);
  });

  ipcMain.on('side-page:reload', (event) => {
    const active = activeRecordForEvent(event);
    if (!active) return;
    navigateRecord(active.record, 'reload');
    sendSidePageState(active.win, active.record);
  });

  ipcMain.on('side-page:close', (event) => {
    closeSidePage(senderWindow(event));
  });

  return {
    openSidePage: openSidePage,
    closeSidePage: closeSidePage,
    getUserAgentForRequest: getUserAgentForRequest
  };
};
