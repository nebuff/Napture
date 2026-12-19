'use strict';

// In-page find bar. The page is a native WebContentsView, so the bar also
// needs its own small WebContentsView above the page. Electron's findInPage
// API does the matching, highlighting and scrolling inside the page.
const FIND_BAR_WIDTH = 420;
const FIND_BAR_HEIGHT = 46;
const FIND_BAR_MARGIN = 14;
const FIND_BAR_TEARDOWN_MS = 60000;

module.exports = function createFindBar(deps) {
  const {
    WebContentsView,
    ipcMain,
    path,
    lockNavigation,
    getWindowFromWebContents,
    getWindowState,
    getActiveView,
    nativeTheme,
    sitePalette,
    resolveStoredThemeColor,
    getAppLang
  } = deps;

  const isAlive = (contents) => !!(contents && !(typeof contents.isDestroyed === 'function' && contents.isDestroyed()));

  function clearTeardown(state) {
    if (state && state.findBarTeardownTimer) {
      clearTimeout(state.findBarTeardownTimer);
      state.findBarTeardownTimer = null;
    }
  }

  function resetFindState(state) {
    state.findBarVisible = false;
    state.findBarQuery = '';
    state.findBarMatchCase = false;
    state.findBarResult = null;
    state.findBarRequestId = 0;
    state.findBarTabId = null;
  }

  function detachPageListeners(state) {
    const listeners = state && state.findBarPageListeners;
    if (!listeners) return;
    state.findBarPageListeners = null;
    const contents = listeners.webContents;
    if (!isAlive(contents)) return;
    try { contents.removeListener('found-in-page', listeners.onFound); } catch (e) {}
    try { contents.removeListener('did-start-navigation', listeners.onNavigate); } catch (e) {}
    try { contents.removeListener('destroyed', listeners.onDestroyed); } catch (e) {}
  }

  function detachViewFromWindow(win, view) {
    if (!win || !view || win.isDestroyed()) return;
    try {
      if (win.contentView && win.contentView.children && win.contentView.children.includes(view)) {
        win.contentView.removeChildView(view);
      }
    } catch (e) {}
  }

  function destroyView(win, state) {
    clearTeardown(state);
    detachPageListeners(state);
    const view = state.findBarView;
    state.findBarView = null;
    state.findBarLoaded = false;
    state.findBarVisible = false;
    if (!view) return;
    detachViewFromWindow(win, view);
    try {
      if (isAlive(view.webContents)) view.webContents.destroy();
    } catch (e) {}
  }

  function scheduleTeardown(win, state) {
    clearTeardown(state);
    const timer = setTimeout(() => {
      if (state.findBarTeardownTimer !== timer) return;
      state.findBarTeardownTimer = null;
      if (state.findBarVisible || !win || win.isDestroyed()) return;
      destroyView(win, state);
    }, FIND_BAR_TEARDOWN_MS);
    if (timer.unref) timer.unref();
    state.findBarTeardownTimer = timer;
  }

  function getTheme(state) {
    let isLight = !nativeTheme.shouldUseDarkColors;
    let palette = null;
    try {
      const themeColor = resolveStoredThemeColor(state.activeTabId);
      const pagePalette = sitePalette.buildSitePalette(themeColor);
      if (pagePalette) {
        isLight = pagePalette.isLight;
        palette = pagePalette.tokens;
      }
    } catch (e) {}
    return { isLight, palette };
  }

  function sendShow(win, state) {
    const view = state.findBarView;
    if (!view || !isAlive(view.webContents)) return;
    const theme = getTheme(state);
    state.findBarTheme = theme;
    try {
      view.webContents.send('find-bar:show', {
        query: state.findBarQuery || '',
        matchCase: !!state.findBarMatchCase,
        isLight: theme.isLight,
        palette: theme.palette,
        result: state.findBarResult || null
      });
    } catch (e) {}
  }

  function sendResult(state) {
    const view = state.findBarView;
    if (!view || !isAlive(view.webContents)) return;
    try {
      view.webContents.send('find-bar:result', state.findBarResult || {
        activeMatchOrdinal: 0,
        matches: 0,
        finalUpdate: true
      });
    } catch (e) {}
  }

  function focusBar(view) {
    if (!view || !isAlive(view.webContents)) return;
    try { view.webContents.focus(); } catch (e) {}
  }

  function attachPageListeners(win, state, contents) {
    if (!isAlive(contents)) return;
    const existing = state.findBarPageListeners;
    if (existing && existing.webContents === contents) return;
    detachPageListeners(state);

    const onFound = (event, result) => {
      if (!state.findBarVisible) return;
      const listeners = state.findBarPageListeners;
      if (!listeners || listeners.webContents !== contents) return;
      if (result && result.requestId != null && state.findBarRequestId > 0 && result.requestId !== state.findBarRequestId) {
        return;
      }
      state.findBarResult = {
        activeMatchOrdinal: result && Number(result.activeMatchOrdinal) ? Number(result.activeMatchOrdinal) : 0,
        matches: result && Number(result.matches) ? Number(result.matches) : 0,
        finalUpdate: !!(result && result.finalUpdate)
      };
      sendResult(state);
    };

    const onNavigate = (event, url, isInPlace, isMainFrame) => {
      const mainFrame = typeof isMainFrame === 'boolean' ? isMainFrame : !!(event && event.isMainFrame);
      const sameDocument = typeof isInPlace === 'boolean'
        ? isInPlace
        : !!(event && (event.isSameDocument || event.isInPlace));
      if (!mainFrame || sameDocument) return;
      close(win);
    };

    const onDestroyed = () => {
      close(win, { focusPage: false });
    };

    contents.on('found-in-page', onFound);
    contents.on('did-start-navigation', onNavigate);
    contents.on('destroyed', onDestroyed);
    state.findBarPageListeners = { webContents: contents, onFound, onNavigate, onDestroyed };
  }

  function ensureView(win, state) {
    if (state.findBarView && isAlive(state.findBarView.webContents)) return state.findBarView;
    clearTeardown(state);
    detachPageListeners(state);

    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        preload: path.join(__dirname, '..', 'find-bar-preload.js'),
        nodeIntegration: false,
        contextIsolation: true
      }
    });
    try { lockNavigation(view.webContents); } catch (e) {}
    view.setBackgroundColor('#00000000');
    view.setBounds({ x: 0, y: 0, width: 0, height: 0 });

    view.webContents.on('before-input-event', (event, input) => {
      if (input && input.type === 'keyDown' && input.key === 'Escape') {
        event.preventDefault();
        close(win);
      }
    });
    view.webContents.on('destroyed', () => {
      if (state.findBarView !== view) return;
      clearTeardown(state);
      detachPageListeners(state);
      state.findBarView = null;
      state.findBarLoaded = false;
      state.findBarVisible = false;
    });

    state.findBarView = view;
    state.findBarLoaded = false;
    state.findBarVisible = false;

    view.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'find-bar.html'), {
      query: { lang: getAppLang() }
    }).then(() => {
      if (state.findBarView !== view) return;
      state.findBarLoaded = true;
      if (!state.findBarVisible) return;
      sendShow(win, state);
      focusBar(view);
    }).catch((err) => {
      console.error('[FindBar] Failed to load find bar:', err);
    });

    return view;
  }

  function runFind(win, state, options = {}) {
    const listeners = state.findBarPageListeners;
    const contents = listeners && listeners.webContents;
    if (!isAlive(contents)) return;
    const query = String(state.findBarQuery || '');

    if (!query) {
      try { contents.stopFindInPage('clearSelection'); } catch (e) {}
      state.findBarRequestId = 0;
      state.findBarResult = { activeMatchOrdinal: 0, matches: 0, finalUpdate: true };
      sendResult(state);
      return;
    }

    try {
      const requestId = contents.findInPage(query, {
        forward: options.forward !== false,
        findNext: !!options.findNext,
        matchCase: !!state.findBarMatchCase
      });
      state.findBarRequestId = requestId;
    } catch (e) {
      state.findBarRequestId = 0;
      state.findBarResult = { activeMatchOrdinal: 0, matches: 0, finalUpdate: true };
      sendResult(state);
    }
  }

  function layout(win) {
    const state = getWindowState(win);
    if (!state || !state.findBarVisible || !state.findBarView) return;
    const view = state.findBarView;
    if (!isAlive(view.webContents)) {
      close(win, { focusPage: false });
      return;
    }
    const activeView = getActiveView(win);
    if (!activeView || typeof activeView.getBounds !== 'function') return;
    let bounds;
    try { bounds = activeView.getBounds(); } catch (e) { return; }
    if (!bounds || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) return;
    if (bounds.width <= 0 || bounds.height <= 0 || bounds.x < -1000 || bounds.y < -1000) return;

    const availableWidth = Math.floor(bounds.width - FIND_BAR_MARGIN * 2);
    if (availableWidth < 160) return;
    const width = Math.min(FIND_BAR_WIDTH, availableWidth);
    const height = FIND_BAR_HEIGHT;
    let x = Math.round(bounds.x + bounds.width - width - FIND_BAR_MARGIN);
    let y = Math.round(bounds.y + FIND_BAR_MARGIN);
    if (x < bounds.x + 8) x = Math.round(bounds.x + 8);
    if (y + height > bounds.y + bounds.height - 8) {
      y = Math.max(Math.round(bounds.y + 8), Math.round(bounds.y + bounds.height - height - 8));
    }

    try { view.setBounds({ x, y, width, height }); } catch (e) {}
  }

  function close(win, options = {}) {
    const state = getWindowState(win);
    if (!state) return;
    const wasVisible = !!state.findBarVisible;
    state.findBarVisible = false;
    const listeners = state.findBarPageListeners;
    const page = listeners && listeners.webContents;
    detachPageListeners(state);
    if (isAlive(page)) {
      try { page.stopFindInPage('clearSelection'); } catch (e) {}
    }

    const view = state.findBarView;
    if (view) {
      detachViewFromWindow(win, view);
      try { view.setBounds({ x: 0, y: 0, width: 0, height: 0 }); } catch (e) {}
      if (wasVisible && isAlive(view.webContents)) {
        try {
          view.webContents.executeJavaScript('if (window.hideFindBar) window.hideFindBar();').catch(() => {});
        } catch (e) {}
      }
      if (state.findBarLoaded) scheduleTeardown(win, state);
    }

    if (options.focusPage !== false && wasVisible) {
      const activeView = getActiveView(win);
      if (activeView && isAlive(activeView.webContents)) {
        try { activeView.webContents.focus(); } catch (e) {}
      }
    }
  }

  function open(win) {
    if (!win || win.isDestroyed()) return false;
    const state = getWindowState(win);
    if (!state || state.isToolbarCustomizing) return false;
    const activeView = getActiveView(win);
    if (!activeView || !isAlive(activeView.webContents)) return false;

    const view = ensureView(win, state);
    if (state.findBarTabId !== state.activeTabId) {
      state.findBarQuery = '';
      state.findBarMatchCase = false;
      state.findBarResult = null;
      state.findBarTabId = state.activeTabId;
    }
    state.findBarVisible = true;
    state.findBarRequestId = 0;
    attachPageListeners(win, state, activeView.webContents);
    layout(win);

    if (win.contentView && win.contentView.children && !win.contentView.children.includes(view)) {
      try { win.contentView.addChildView(view); } catch (e) {}
    }

    if (state.findBarQuery) {
      runFind(win, state, { forward: true, findNext: true });
    }
    if (state.findBarLoaded) {
      sendShow(win, state);
      focusBar(view);
    }
    return true;
  }

  function findNext(win, forward = true) {
    const state = getWindowState(win);
    if (!state) return;
    if (!state.findBarVisible) {
      open(win);
      return;
    }
    if (!state.findBarQuery) return;
    runFind(win, state, { forward: forward !== false, findNext: false });
  }

  function isOpen(win) {
    const state = getWindowState(win);
    return !!(state && state.findBarVisible);
  }

  function destroyForWindow(win) {
    const state = getWindowState(win);
    if (!state) return;
    resetFindState(state);
    destroyView(win, state);
  }

  function isFindBarSender(sender, win, state) {
    return !!(win && state && state.findBarView && state.findBarView.webContents === sender);
  }

  ipcMain.on('find-bar:query', (event, payload) => {
    const win = getWindowFromWebContents(event.sender);
    const state = getWindowState(win);
    if (!isFindBarSender(event.sender, win, state) || !state.findBarVisible) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    const text = typeof data.text === 'string' ? data.text : '';
    const matchCase = !!data.matchCase;
    if (text === state.findBarQuery && matchCase === state.findBarMatchCase) return;
    state.findBarQuery = text;
    state.findBarMatchCase = matchCase;
    state.findBarResult = null;
    runFind(win, state, { forward: true, findNext: true });
  });

  ipcMain.on('find-bar:next', (event, payload) => {
    const win = getWindowFromWebContents(event.sender);
    const state = getWindowState(win);
    if (!isFindBarSender(event.sender, win, state) || !state.findBarVisible) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    findNext(win, data.forward !== false);
  });

  ipcMain.on('find-bar:close', (event) => {
    const win = getWindowFromWebContents(event.sender);
    const state = getWindowState(win);
    if (!state || !win || win.isDestroyed()) return;
    // The chrome renderer also sends this on Escape; only close when the bar
    // belongs to that window (the page view is not the bar overlay).
    if (state.findBarVisible) close(win);
  });

  return {
    open,
    close,
    findNext,
    isOpen,
    layout,
    destroyForWindow
  };
};
