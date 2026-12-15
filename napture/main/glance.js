'use strict';

// The glance window: a small frameless window that shows one page on top of the
// tab that opened it, like Arc's peek or Zen's glance.
//
// It takes the place of the themed popup card Napture used to draw over the
// page when a link called window.open(). A pointer to a link opens it too
// (shift+click, and the link context menu's "Open in Glance").
//
// The window draws only its header (favicon, title, address, close button and a
// progress line). The page itself runs in a WebContentsView below that header
// with the same preload, sandbox flags and session a tab page gets, so a site
// in a glance can never reach the browser chrome.
//
// Kept free of `electron` so the geometry, the size memory and the window
// bookkeeping can be tested without a display (tests/browser/glance.test.js).

const GLANCE_DEFAULT_WIDTH = 480;
const GLANCE_DEFAULT_HEIGHT = 640;
const GLANCE_MIN_WIDTH = 320;
const GLANCE_MIN_HEIGHT = 360;
const GLANCE_HEADER_HEIGHT = 42;
const GLANCE_EDGE_GAP = 16;
const GLANCE_SETTINGS_KEY = 'glanceWindow';

// A window request that asks for real window chrome belongs to a payment,
// checkout or banking flow: those pages read window.outerWidth and drive their
// own window, which a view inside the browser cannot offer. They keep a real
// window (the old path). Everything else opens in a glance.
const OWN_WINDOW_FEATURES = ['menubar', 'toolbar', 'location', 'status', 'scrollbars', 'directories'];

function normalizeArea(area) {
  const source = area && typeof area === 'object' ? area : {};
  const pick = (name, fallback, min) => {
    const value = Number(source[name]);
    return Number.isFinite(value) && value >= min ? Math.round(value) : fallback;
  };
  return {
    x: Number.isFinite(Number(source.x)) ? Math.round(Number(source.x)) : 0,
    y: Number.isFinite(Number(source.y)) ? Math.round(Number(source.y)) : 0,
    width: pick('width', 1280, 1),
    height: pick('height', 800, 1)
  };
}

// True when the page asked for window features a glance cannot give it.
function needsOwnWindow(features) {
  if (typeof features !== 'string' || !features.trim()) return false;
  for (const part of features.split(',')) {
    const key = part.split('=')[0].trim().toLowerCase();
    if (OWN_WINDOW_FEATURES.indexOf(key) !== -1) return true;
  }
  return false;
}

// Keeps the whole glance window inside the browser window it belongs to.
function clampGlanceBounds(host, wanted) {
  const area = normalizeArea(host);
  const source = wanted && typeof wanted === 'object' ? wanted : {};
  const maxWidth = Math.max(GLANCE_MIN_WIDTH, area.width - GLANCE_EDGE_GAP * 2);
  const maxHeight = Math.max(GLANCE_MIN_HEIGHT, area.height - GLANCE_EDGE_GAP * 2);
  const width = Math.min(Math.max(Math.round(Number(source.width) || GLANCE_DEFAULT_WIDTH), GLANCE_MIN_WIDTH), maxWidth);
  const height = Math.min(Math.max(Math.round(Number(source.height) || GLANCE_DEFAULT_HEIGHT), GLANCE_MIN_HEIGHT), maxHeight);

  const minX = area.x + GLANCE_EDGE_GAP;
  const minY = area.y + GLANCE_EDGE_GAP;
  const maxX = area.x + area.width - width - GLANCE_EDGE_GAP;
  const maxY = area.y + area.height - height - GLANCE_EDGE_GAP;
  const wantedX = Number.isFinite(Number(source.x)) ? Math.round(Number(source.x)) : maxX;
  const wantedY = Number.isFinite(Number(source.y)) ? Math.round(Number(source.y)) : minY;

  return {
    x: Math.min(Math.max(wantedX, minX), Math.max(minX, maxX)),
    y: Math.min(Math.max(wantedY, minY), Math.max(minY, maxY)),
    width,
    height
  };
}

// Where a new glance opens: the size and offset the user last used, or the
// default size in the top-right corner of the page area. The offset is stored
// against the browser window, so a restored glance follows that window instead
// of sitting at a desktop coordinate that may now be somewhere else.
function rememberedGlanceBounds(host, memory) {
  const area = normalizeArea(host);
  const stored = memory && typeof memory === 'object' ? memory : {};
  const width = Number(stored.width) > 0 ? Number(stored.width) : GLANCE_DEFAULT_WIDTH;
  const height = Number(stored.height) > 0 ? Number(stored.height) : GLANCE_DEFAULT_HEIGHT;
  const offsetX = Number.isFinite(Number(stored.offsetX)) ? Number(stored.offsetX) : null;
  const offsetY = Number.isFinite(Number(stored.offsetY)) ? Number(stored.offsetY) : null;
  const widthUsed = Math.min(width, Math.max(GLANCE_MIN_WIDTH, area.width - GLANCE_EDGE_GAP * 2));
  return clampGlanceBounds(area, {
    width,
    height,
    x: offsetX == null ? area.x + area.width - widthUsed - GLANCE_EDGE_GAP : area.x + offsetX,
    y: offsetY == null ? area.y + GLANCE_EDGE_GAP : area.y + offsetY
  });
}

// The record saved between launches. Only the size and the offset within the
// browser window are kept; an absolute screen position would restore a glance
// onto a monitor that is no longer there.
function glanceMemoryFrom(bounds, host) {
  const area = normalizeArea(host);
  const rect = bounds && typeof bounds === 'object' ? bounds : {};
  return {
    width: Math.round(Number(rect.width) || GLANCE_DEFAULT_WIDTH),
    height: Math.round(Number(rect.height) || GLANCE_DEFAULT_HEIGHT),
    offsetX: Math.round((Number(rect.x) || area.x) - area.x),
    offsetY: Math.round((Number(rect.y) || area.y) - area.y)
  };
}

// The address the header shows: the site name with a lock when the connection
// is secure, and the path so a redirect that moves to another page is visible.
function glanceAddress(url) {
  const text = typeof url === 'string' ? url : '';
  let parsed = null;
  try { parsed = new URL(text); } catch (e) { parsed = null; }
  if (!parsed) {
    return { url: text, host: '', path: '', secure: false, siteName: text };
  }
  const secure = parsed.protocol === 'https:' || parsed.protocol === 'napture:' || parsed.protocol === 'about:';
  const host = parsed.host || parsed.protocol.replace(/:$/, '');
  if (host === 'about') {
    return { url: text, host: 'about:blank', path: '', secure, siteName: 'about:blank' };
  }
  const hostName = host.replace(/^www\./i, '');
  const path = (parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '') + (parsed.search || '');
  return {
    url: text,
    host,
    path,
    secure,
    siteName: hostName,
    label: hostName + path
  };
}

// Which window a window.open() request belongs to. A glance is for links and
// sign-in flows; a request that needs real window chrome (a payment window)
// keeps the old real-window path.
function glanceTarget(details) {
  const request = details && typeof details === 'object' ? details : {};
  if (needsOwnWindow(request.features)) return 'window';
  return 'glance';
}

function createGlanceController(deps) {
  const options = deps && typeof deps === 'object' ? deps : {};
  const {
    BrowserWindow,
    WebContentsView,
    path,
    nativeTheme,
    getSetting,
    setSetting,
    getWindowByTabId,
    getWindowFromWebContents,
    findTabIdForWebContents,
    flushSession,
    log
  } = options;

  const glances = new Map(); // tabId -> record
  let nextId = 0;

  const warn = (...args) => {
    try { (log || console.warn)(...args); } catch (e) {}
  };

  function readMemory() {
    try {
      return typeof getSetting === 'function' ? getSetting(GLANCE_SETTINGS_KEY, {}) : {};
    } catch (e) {
      return {};
    }
  }

  function writeMemory(memory) {
    try {
      if (typeof setSetting === 'function') setSetting(GLANCE_SETTINGS_KEY, memory);
    } catch (e) {}
  }

  function contentSize(win) {
    try {
      if (win && typeof win.getContentBounds === 'function') {
        const bounds = win.getContentBounds();
        if (bounds && bounds.width > 0 && bounds.height > 0) return bounds;
      }
    } catch (e) {}
    return { x: 0, y: 0, width: 1280, height: 800 };
  }

  function alive(win) {
    if (!win) return false;
    try {
      return typeof win.isDestroyed === 'function' ? !win.isDestroyed() : true;
    } catch (e) {
      return false;
    }
  }

  function getById(id) {
    if (!id) return null;
    for (const record of glances.values()) {
      if (record.id === id) return record;
    }
    return null;
  }

  function layoutContentView(record) {
    if (!record || record.closed) return;
    const win = record.win;
    if (!alive(win)) return;
    let bounds = null;
    try { bounds = win.getContentBounds ? win.getContentBounds() : win.getBounds(); } catch (e) { bounds = null; }
    if (!bounds || !(bounds.width > 0) || !(bounds.height > 0)) return;
    try {
      record.contentView.setBounds({
        x: 0,
        y: GLANCE_HEADER_HEIGHT,
        width: Math.max(1, Math.round(bounds.width)),
        height: Math.max(1, Math.round(bounds.height) - GLANCE_HEADER_HEIGHT)
      });
    } catch (e) {}
  }

  function sendToChrome(record, payload) {
    const win = record && record.win;
    if (!alive(win)) return;
    try {
      if (win.webContents && !win.webContents.isDestroyed()) win.webContents.send('glance:state', payload);
    } catch (e) {}
  }

  // The header always shows the page that is really loaded, so a redirect from
  // the opener to the provider and back is visible while it happens.
  function updateChrome(record) {
    if (!record || record.closed) return;
    const contents = record.contentView && record.contentView.webContents;
    if (!contents || contents.isDestroyed()) return;
    let url = record.url;
    let title = '';
    try { url = contents.getURL() || record.url; } catch (e) {}
    try { title = contents.getTitle() || ''; } catch (e) {}
    record.url = url;
    sendToChrome(record, {
      id: record.id,
      title: title || url || 'Glance',
      url,
      favicon: record.favicon || '',
      address: glanceAddress(url),
      loading: !!record.loading
    });
  }

  function rememberBounds(record) {
    if (!record || record.closed) return;
    const win = record.win;
    if (!alive(win)) return;
    let bounds = null;
    try { bounds = win.getBounds(); } catch (e) { bounds = null; }
    if (!bounds) return;
    record.bounds = bounds;
    const host = contentSize(record.host);
    record.offset = { x: bounds.x - host.x, y: bounds.y - host.y };
    writeMemory(glanceMemoryFrom(bounds, host));
  }

  // Keeps the glance over the browser window as it moves, is resized or is
  // restored from a maximised state.
  function followHost(record) {
    if (!record || record.closed || !alive(record.win)) return;
    const host = contentSize(record.host);
    const offset = record.offset || { x: 0, y: 0 };
    const bounds = clampGlanceBounds(host, {
      x: host.x + offset.x,
      y: host.y + offset.y,
      width: record.bounds ? record.bounds.width : GLANCE_DEFAULT_WIDTH,
      height: record.bounds ? record.bounds.height : GLANCE_DEFAULT_HEIGHT
    });
    record.bounds = bounds;
    try { record.win.setBounds(bounds); } catch (e) {}
  }

  function notifyOpener(record, payload) {
    const contents = record && record.openerContents;
    if (!contents || typeof contents.isDestroyed !== 'function' || contents.isDestroyed()) return;
    try { contents.send('glance:event', Object.assign({ id: record.id }, payload)); } catch (e) {}
  }

  function finalize(record, optionsIn) {
    if (!record || record.closed) return;
    record.closed = true;
    const keepFocus = !!(optionsIn && optionsIn.keepFocus);
    if (glances.get(record.tabId) === record) glances.delete(record.tabId);

    try { record.host.removeListener('move', record.follow); } catch (e) {}
    try { record.host.removeListener('resize', record.follow); } catch (e) {}
    try { record.host.removeListener('maximize', record.follow); } catch (e) {}
    try { record.host.removeListener('unmaximize', record.follow); } catch (e) {}
    if (record.openerDestroyedHandler && record.openerContents && !record.openerContents.isDestroyed()) {
      try { record.openerContents.removeListener('destroyed', record.openerDestroyedHandler); } catch (e) {}
    }
    record.openerDestroyedHandler = null;

    // A sign-in that closes itself has just written cookies and DOM storage
    // into this session; flush it before the renderer goes away (issue #115).
    let guestSession = null;
    try {
      if (record.contentView && record.contentView.webContents && !record.contentView.webContents.isDestroyed()) {
        guestSession = record.contentView.webContents.session;
      }
    } catch (e) {}

    try {
      if (record.win && alive(record.win) && record.win.contentView && record.contentView &&
          record.win.contentView.children && record.win.contentView.children.includes(record.contentView)) {
        record.win.contentView.removeChildView(record.contentView);
      }
    } catch (e) {}
    try {
      if (record.contentView && record.contentView.webContents && !record.contentView.webContents.isDestroyed()) {
        record.contentView.webContents.destroy();
      }
    } catch (e) {}
    try {
      if (alive(record.win)) record.win.destroy();
    } catch (e) {}
    try { if (typeof flushSession === 'function') flushSession(guestSession); } catch (e) {}

    notifyOpener(record, { closed: true });

    // Focus and scroll position go back to the page: the glance never touched
    // the tab's view, so its scroll offset is exactly where it was.
    if (!keepFocus && record.openerContents && !record.openerContents.isDestroyed()) {
      try { record.openerContents.focus(); } catch (e) {}
    }
  }

  function closeForTab(tabId, closeOptions) {
    const record = tabId ? glances.get(tabId) : null;
    if (!record) return 0;
    finalize(record, closeOptions);
    return 1;
  }

  function closeForWindow(win) {
    let closed = 0;
    for (const record of Array.from(glances.values())) {
      if (record.host === win) {
        finalize(record, { keepFocus: true });
        closed += 1;
      }
    }
    return closed;
  }

  function closeAll() {
    let closed = 0;
    for (const record of Array.from(glances.values())) {
      finalize(record, { keepFocus: true });
      closed += 1;
    }
    return closed;
  }

  function closeById(id) {
    const record = getById(id);
    if (!record) return false;
    finalize(record);
    return true;
  }

  function open(openOptions) {
    const request = openOptions && typeof openOptions === 'object' ? openOptions : {};
    const url = typeof request.url === 'string' ? request.url.trim() : '';
    if (!/^https?:/i.test(url)) return null;

    const openerContents = request.openerContents || null;
    let tabId = request.tabId || null;
    if (!tabId && typeof findTabIdForWebContents === 'function') {
      try { tabId = findTabIdForWebContents(openerContents); } catch (e) { tabId = null; }
    }
    let host = tabId && typeof getWindowByTabId === 'function' ? getWindowByTabId(tabId) : null;
    if ((!host || !alive(host)) && typeof getWindowFromWebContents === 'function') {
      host = getWindowFromWebContents(openerContents);
    }
    if (!host || !alive(host)) return null;

    // One glance at a time per tab: a second one replaces the first instead of
    // stacking windows.
    if (tabId) closeForTab(tabId);

    const id = 'glance-' + (++nextId);
    const hostBounds = contentSize(host);
    const bounds = rememberedGlanceBounds(hostBounds, readMemory());

    let win = null;
    try {
      win = new BrowserWindow({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        parent: host,
        frame: false,
        resizable: true,
        movable: true,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        show: false,
        hasShadow: true,
        backgroundColor: nativeTheme && nativeTheme.shouldUseDarkColors ? '#1b1c22' : '#ffffff',
        webPreferences: {
          preload: path.join(__dirname, '..', 'glance-preload.js'),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webviewTag: false
        }
      });
    } catch (err) {
      warn('[Glance] Could not create the window:', err && err.message);
      return null;
    }

    const guestPreferences = {
      // The same preload, isolation and sandbox a normal tab page gets: a
      // glance is untrusted web content and must never reach the browser.
      preload: path.join(__dirname, '..', 'tab-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      webviewTag: false,
      additionalArguments: [
        '--napture-glance-id=' + id,
        '--napture-glance-opener-url=' + encodeURIComponent(glanceAddress(openerContents && openerContents.getURL ? openerContents.getURL() : '').url)
      ]
    };
    // Same session as the tab that opened it, so the login page sees the
    // cookies and storage the tab already has and writes its callback back
    // into the same jar.
    if (openerContents && openerContents.session) guestPreferences.session = openerContents.session;
    const userAgent = typeof options.getUserAgent === 'function' ? options.getUserAgent() : (options.userAgent || '');
    if (userAgent) guestPreferences.userAgent = userAgent;

    let contentView = null;
    try {
      contentView = new WebContentsView({ webPreferences: guestPreferences });
      contentView.setBackgroundColor(nativeTheme && nativeTheme.shouldUseDarkColors ? '#1b1c22' : '#ffffff');
      if (typeof contentView.setBorderRadius === 'function') contentView.setBorderRadius(0);
    } catch (err) {
      warn('[Glance] Could not create the page view:', err && err.message);
      try { if (alive(win)) win.destroy(); } catch (e) {}
      return null;
    }

    const record = {
      id,
      tabId,
      host,
      win,
      contentView,
      openerContents,
      url,
      favicon: '',
      loading: true,
      bounds,
      offset: { x: bounds.x - hostBounds.x, y: bounds.y - hostBounds.y },
      closed: false,
      armed: false,
      follow: null,
      openerDestroyedHandler: null
    };

    try {
      win.contentView.addChildView(contentView);
    } catch (err) {
      warn('[Glance] Could not attach the page view:', err && err.message);
      try { contentView.webContents.destroy(); } catch (e) {}
      try { if (alive(win)) win.destroy(); } catch (e) {}
      return null;
    }
    if (tabId) glances.set(tabId, record);
    layoutContentView(record);

    try {
      win.loadFile(path.join(__dirname, '..', 'renderer', 'glance.html'), {
        query: {
          id,
          dark: nativeTheme && nativeTheme.shouldUseDarkColors ? '1' : '0'
        }
      }).catch((err) => warn('[Glance] Failed to load the header:', err && err.message));
    } catch (e) {}

    const contents = contentView.webContents;
    try { if (userAgent) contents.setUserAgent(userAgent); } catch (e) {}
    if (options.secureGlanceContents) {
      try { options.secureGlanceContents(contents, record); } catch (e) {}
    }

    contents.on('page-title-updated', () => updateChrome(record));
    contents.on('did-navigate', () => updateChrome(record));
    contents.on('did-navigate-in-page', () => updateChrome(record));
    contents.on('page-favicon-updated', (event, favicons) => {
      if (Array.isArray(favicons) && favicons[0]) {
        record.favicon = favicons[0];
        updateChrome(record);
      }
    });
    contents.on('did-start-loading', () => {
      record.loading = true;
      updateChrome(record);
    });
    contents.on('did-stop-loading', () => {
      record.loading = false;
      updateChrome(record);
    });
    // Escape closes the glance from either side of the window: the page keeps
    // the keyboard while a login form is open, and the header has it after a
    // click on the address.
    contents.on('before-input-event', (event, input) => {
      if (input && input.type === 'keyDown' && input.key === 'Escape') finalize(record);
    });
    try {
      win.webContents.on('before-input-event', (event, input) => {
        if (input && input.type === 'keyDown' && input.key === 'Escape') finalize(record);
      });
    } catch (e) {}

    contents.once('destroyed', () => finalize(record, { keepFocus: true }));
    // Clicking anywhere outside the glance leaves it, the way a peek closes:
    // the browser window takes the focus back and the glance goes away. A blur
    // before the window has had the focus once is the window manager settling
    // the new window, not a click outside it.
    win.once('focus', () => { record.armed = true; });
    win.on('blur', () => { if (record.armed) finalize(record); });
    win.on('closed', () => finalize(record, { keepFocus: true }));
    // No resize may take the window outside the browser window, whatever asked
    // for it.
    win.on('will-resize', (event, nextBounds) => {
      if (!nextBounds) return;
      const clamped = clampGlanceBounds(contentSize(record.host), nextBounds);
      const same = clamped.x === nextBounds.x && clamped.y === nextBounds.y &&
        clamped.width === nextBounds.width && clamped.height === nextBounds.height;
      if (same) return;
      try { if (event && typeof event.preventDefault === 'function') event.preventDefault(); } catch (e) {}
      try { win.setBounds(clamped); } catch (e) {}
    });
    win.on('resize', () => layoutContentView(record));
    win.on('resized', () => rememberBounds(record));
    win.on('moved', () => rememberBounds(record));

    record.follow = () => followHost(record);
    try {
      host.on('move', record.follow);
      host.on('resize', record.follow);
      host.on('maximize', record.follow);
      host.on('unmaximize', record.follow);
    } catch (e) {}

    if (openerContents && typeof openerContents.once === 'function') {
      record.openerDestroyedHandler = () => finalize(record, { keepFocus: true });
      try { openerContents.once('destroyed', record.openerDestroyedHandler); } catch (e) {}
    }

    try {
      win.show();
      win.focus();
    } catch (e) {}
    try { contents.focus(); } catch (e) {}
    updateChrome(record);

    contents.loadURL(url).catch((err) => warn('[Glance] Failed to load', url, err && err.message));

    return record;
  }

  // The opener's page keeps a stand-in handle. A message it posts to that handle
  // arrives here and is delivered to the glance page.
  function postToGlance(id, sender, payload) {
    const record = getById(id);
    if (!record || record.closed) return false;
    if (!sender || record.openerContents !== sender) return false;
    const contents = record.contentView && record.contentView.webContents;
    if (!contents || contents.isDestroyed()) return false;
    const openerUrl = record.openerContents && record.openerContents.getURL ? record.openerContents.getURL() : '';
    let origin = '';
    try { origin = new URL(openerUrl).origin; } catch (e) { origin = ''; }
    try {
      contents.send('glance:deliver', { data: payload && payload.data, origin });
    } catch (e) {
      return false;
    }
    return true;
  }

  // The glance page posts back: the opener gets a normal message event whose
  // source is the handle it holds, which is what login flows wait for.
  function postToOpener(id, sender, payload) {
    const record = getById(id);
    if (!record || record.closed) return false;
    const contents = record.contentView && record.contentView.webContents;
    if (!contents || contents.isDestroyed() || contents !== sender) return false;
    const pageUrl = contents.getURL ? contents.getURL() : '';
    let origin = '';
    try { origin = new URL(pageUrl).origin; } catch (e) { origin = ''; }
    notifyOpener(record, { hasData: true, data: payload && payload.data, origin });
    return true;
  }

  function senderAllowed(record, sender) {
    if (!record || !sender) return false;
    if (record.openerContents === sender) return true;
    const contents = record.contentView && record.contentView.webContents;
    if (contents && contents === sender) return true;
    try {
      if (record.win && !record.win.isDestroyed() && record.win.webContents === sender) return true;
    } catch (e) {}
    return false;
  }

  // The close button, Escape in the header, and window.close() inside the page
  // all land here. Only the three documents of this glance may call it.
  function closeFrom(id, sender) {
    const record = getById(id);
    if (!record || record.closed) return false;
    if (!senderAllowed(record, sender)) return false;
    finalize(record);
    return true;
  }

  function focusFrom(id, sender) {
    const record = getById(id);
    if (!record || record.closed || record.openerContents !== sender) return false;
    try { record.contentView.webContents.focus(); } catch (e) {}
    return true;
  }

  function navigateFrom(id, sender, url) {
    const record = getById(id);
    if (!record || record.closed || record.openerContents !== sender) return false;
    const target = typeof url === 'string' ? url.trim() : '';
    if (!/^https?:/i.test(target)) return false;
    try { record.contentView.webContents.loadURL(target).catch(() => {}); } catch (e) { return false; }
    return true;
  }

  function countForTab(tabId) {
    return tabId && glances.has(tabId) ? 1 : 0;
  }

  function count() {
    return glances.size;
  }

  return {
    open,
    closeById,
    closeForTab,
    closeForWindow,
    closeAll,
    closeFrom,
    focusFrom,
    navigateFrom,
    postToGlance,
    postToOpener,
    getById,
    countForTab,
    count,
    // Exposed for the IPC layer and for tests.
    updateChrome
  };
}

module.exports = {
  GLANCE_DEFAULT_WIDTH,
  GLANCE_DEFAULT_HEIGHT,
  GLANCE_MIN_WIDTH,
  GLANCE_MIN_HEIGHT,
  GLANCE_HEADER_HEIGHT,
  GLANCE_EDGE_GAP,
  GLANCE_SETTINGS_KEY,
  createGlanceController,
  clampGlanceBounds,
  rememberedGlanceBounds,
  glanceMemoryFrom,
  glanceAddress,
  glanceTarget,
  needsOwnWindow
};
