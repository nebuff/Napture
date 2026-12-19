'use strict';

const { isAuthOrSensitiveUrl, unwrapRedirectUrl } = require('../shared-utils');

// Glance: a Zen-style preview overlay drawn inside the browser window.
//
// Zen opens a glance as a panel over the current tab instead of a separate
// window. The page behind scales down and fades, the panel starts at the link
// that was clicked and springs out along an arc to 80% of the page width,
// running a little past the page at the top and bottom, and a column of round
// buttons sits beside it.
// Clicking outside, Escape, the close button or a tab switch closes it along
// the same arc.
//
// Napture keeps the page in its own sandboxed WebContentsView (the same
// preload and session a tab page gets) and paints the animation, backdrop and
// buttons in a transparent overlay view underneath that page view. The
// overlay view covers the page viewport plus the small gutter around the page
// card, so the backdrop reaches the chrome edge without covering any browser
// panel or widget. The page view sits above the panel area, while the margins
// stay clickable.
//
// Kept free of `electron` so the geometry and bookkeeping can be tested
// without a display (tests/browser/glance.test.js).

const GLANCE_PANEL_WIDTH_RATIO = 0.8;
// The overlay fills the small gutter around the page card, matching
// #viewport-container's padding (4px on the top/left, 12px on the right/bottom).
// It stops there, so no chrome panel or dock is covered.
const GLANCE_SURROUND_INSETS = { left: 4, top: 4, right: 12, bottom: 12 };
// The panel sits inside the overlay frame and uses that gutter to overhang the
// page a little at the top and bottom. The small frame insets keep a gap to the
// chrome panels and leave room for the shadow to fade inside the overlay.
const GLANCE_PANEL_FRAME_TOP = 3;
const GLANCE_PANEL_FRAME_BOTTOM = 8;
const GLANCE_PANEL_RADIUS = 16;
const GLANCE_BACKGROUND_SCALE = 0.97;
const GLANCE_BACKGROUND_OPACITY = 0.3;
const GLANCE_OPEN_BOUNCE = 0.2;
const GLANCE_ANIMATION_DURATION = 400;
const GLANCE_CONTROLS_WIDTH = 58;
const GLANCE_CONTROLS_HEIGHT = 32;
const GLANCE_CONTROLS_HEADER_HEIGHT = 38;
const GLANCE_CONTROLS_INSET = 4;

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

function winAlive(win) {
  if (!win) return false;
  try {
    return typeof win.isDestroyed === 'function' ? !win.isDestroyed() : true;
  } catch (e) {
    return false;
  }
}

function contentsAlive(contents) {
  if (!contents) return false;
  try {
    return typeof contents.isDestroyed === 'function' ? !contents.isDestroyed() : true;
  } catch (e) {
    return false;
  }
}

// The origin used to decide whether a glance page may hear its opener's full
// URL. A URL without a usable origin (an opaque origin such as file: or data:)
// never matches.
function originOfUrl(url) {
  try {
    const parsed = new URL(String(url || ''));
    if (!parsed.origin || parsed.origin === 'null') return '';
    return parsed.origin;
  } catch (e) {
    return '';
  }
}

// postMessage delivery accepts '*' or the exact origin of the receiver's
// current page. The receiver can navigate after the handle is created.
function targetOriginMatches(targetOrigin, receiverUrl) {
  if (targetOrigin === '*') return true;
  if (typeof targetOrigin !== 'string' || !targetOrigin) return false;
  const origin = originOfUrl(receiverUrl);
  if (!origin) return false;
  return targetOrigin === origin;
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

// A sign-in popup that reads a real window handle or window.opener (Google's
// Sign in with Google picker is the common one) cannot finish inside a glance:
// a glance page is a view with a stand-in opener and can end on a blank screen
// after authentication. Keep those requests in a real window.
function needsSignInWindow(details) {
  const request = details && typeof details === 'object' ? details : {};
  const url = typeof request.url === 'string' ? request.url.trim() : '';
  if (!url) return false;
  const target = unwrapRedirectUrl(url);
  return isAuthOrSensitiveUrl(target) || isAuthOrSensitiveUrl(url);
}

// A blank window (window.open('') or about:blank) is written into by the page
// afterwards: OAuth and "connect account" flows open it synchronously in the
// click handler, then navigate it once the request answers. A glance cannot
// load a blank URL, and a denied open hands the page null, which makes the
// site tell the user popups are blocked. Any URL a glance cannot show keeps a
// real window too.
function needsWindowUrl(details) {
  const request = details && typeof details === 'object' ? details : {};
  if (typeof request.url !== 'string') return false;
  const url = request.url.trim();
  return !url || !/^https?:/i.test(url);
}

// Which window a window.open() request belongs to. A glance is for links and
// ordinary popups; a sign-in endpoint, a blank window or a request that needs
// real window chrome (a payment window) keeps the old real-window path. A
// pinned or bookmarked tab forces every request into a glance, even one that
// would normally get its own window.
function glanceTarget(details, options) {
  const force = options === true || !!(
    options && typeof options === 'object' &&
    (options.force || options.forceGlance || options.pinned || options.bookmarked ||
      options.pinnedOrBookmarked || options.isPinnedOrBookmarked)
  );
  if (force) return 'glance';
  const request = details && typeof details === 'object' ? details : {};
  if (needsOwnWindow(request.features)) return 'window';
  if (needsSignInWindow(request)) return 'window';
  if (needsWindowUrl(request)) return 'window';
  return 'glance';
}

// The final panel covers 80% of the page viewport width, centered on the page,
// and fills the overlay frame vertically with a small gap at the top and
// bottom. That makes it a little longer than the page itself for depth while
// still stopping short of the chrome panels. Coordinates use the overlay's
// origin; pass `frame` when the page viewport starts inside a larger overlay.
function glancePanelRect(viewport, frame) {
  const page = normalizeArea(viewport);
  const bounds = normalizeArea(frame || viewport);
  const width = Math.max(1, Math.round(page.width * GLANCE_PANEL_WIDTH_RATIO));
  const x = page.x + Math.max(0, Math.round((page.width - width) / 2));
  const maxTop = Math.max(0, bounds.height - 1);
  const topInset = Math.min(GLANCE_PANEL_FRAME_TOP, maxTop);
  const maxBottom = Math.max(0, bounds.height - 1 - topInset);
  const bottomInset = Math.min(GLANCE_PANEL_FRAME_BOTTOM, maxBottom);
  return {
    x,
    y: bounds.y + topInset,
    width,
    height: Math.max(1, bounds.height - topInset - bottomInset)
  };
}

// Compact control pill floating in the sidebar header above a sidebar glance,
// level with the site's own toolbar and on its right.
function glanceControlsRect(area) {
  const bounds = normalizeArea(area);
  const width = Math.max(1, Math.min(GLANCE_CONTROLS_WIDTH, Math.max(1, bounds.width - GLANCE_CONTROLS_INSET * 2)));
  const height = Math.max(1, Math.min(GLANCE_CONTROLS_HEIGHT, bounds.height));
  return {
    x: Math.round(bounds.x + bounds.width - width - GLANCE_CONTROLS_INSET),
    y: Math.round(Math.max(0, bounds.y - GLANCE_CONTROLS_HEADER_HEIGHT)),
    width: Math.round(width),
    height: Math.round(height)
  };
}

// Where the animation starts. A link click sends the anchor's own rect; a
// script window.open() sends the last pointer position; with nothing to go on
// it grows out of the center of the page as a point.
function normalizeGlanceSource(source, viewport, zoom = 1) {
  const area = normalizeArea(viewport);
  const input = source && typeof source === 'object' ? source : {};
  const scale = Number.isFinite(Number(zoom)) && Number(zoom) > 0 ? Number(zoom) : 1;
  const hasX = Number.isFinite(Number(input.x));
  const hasY = Number.isFinite(Number(input.y));
  let x = hasX ? Number(input.x) : (Number.isFinite(Number(input.left)) ? Number(input.left) : area.width / 2);
  let y = hasY ? Number(input.y) : (Number.isFinite(Number(input.top)) ? Number(input.top) : area.height / 2);
  if (!hasX && !hasY && !Number.isFinite(Number(input.left)) && !Number.isFinite(Number(input.top))) {
    x = area.width / 2;
    y = area.height / 2;
  }
  let width = Number.isFinite(Number(input.width)) && Number(input.width) > 0 ? Number(input.width) : 0;
  let height = Number.isFinite(Number(input.height)) && Number(input.height) > 0 ? Number(input.height) : 0;
  x *= scale;
  y *= scale;
  width *= scale;
  height *= scale;
  const centerX = Math.min(Math.max(x + width / 2, 0), area.width);
  const centerY = Math.min(Math.max(y + height / 2, 0), area.height);
  return {
    x: Math.round((centerX - width / 2) * 100) / 100,
    y: Math.round((centerY - height / 2) * 100) / 100,
    width: Math.round(width * 100) / 100,
    height: Math.round(height * 100) / 100
  };
}

// The address the overlay preview shows: the site name with a lock when the
// connection is secure, and the path so a redirect is visible.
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

function createGlanceController(deps) {
  const options = deps && typeof deps === 'object' ? deps : {};
  const {
    WebContentsView,
    path,
    nativeTheme,
    getWindowByTabId,
    getWindowFromWebContents,
    getWindowState,
    findTabIdForWebContents,
    flushSession,
    log
  } = options;

  const glances = new Map(); // id -> record
  let nextId = 0;

  const warn = (...args) => {
    try { (log || console.warn)(...args); } catch (e) {}
  };

  function getById(id) {
    return id ? glances.get(id) || null : null;
  }

  function findRecordByView(contents) {
    if (!contents) return null;
    for (const record of glances.values()) {
      if (record.overlayView && record.overlayView.webContents === contents) return record;
      if (record.controlsView && record.controlsView.webContents === contents) return record;
    }
    return null;
  }

  function findRecordByPageContents(contents) {
    if (!contents) return null;
    for (const record of glances.values()) {
      if (record.pageView && record.pageView.webContents === contents) return record;
    }
    return null;
  }

  // The opener location a glance page may see: its full opener URL only when
  // the page and the opener share an origin, otherwise just the opener origin.
  function openerLocationUrlFor(record, pageUrl) {
    if (!record) return '';
    let openerUrl = record.openerUrl || '';
    try {
      if (contentsAlive(record.openerContents) && typeof record.openerContents.getURL === 'function') {
        const liveUrl = record.openerContents.getURL();
        if (typeof liveUrl === 'string' && liveUrl) openerUrl = liveUrl;
      }
    } catch (e) {}
    const openerOrigin = originOfUrl(openerUrl) || record.openerOrigin || '';
    const pageOrigin = originOfUrl(pageUrl);
    if (openerOrigin && pageOrigin && pageOrigin === openerOrigin) {
      return openerUrl || openerOrigin;
    }
    return record.openerOrigin || openerOrigin || '';
  }

  function openerLocationFor(contents, pageUrl) {
    const record = findRecordByPageContents(contents);
    if (!record || record.closed) return '';
    let currentUrl = typeof pageUrl === 'string' ? pageUrl : '';
    if (!currentUrl) {
      try {
        currentUrl = contents && typeof contents.getURL === 'function' ? (contents.getURL() || '') : '';
      } catch (e) {
        currentUrl = '';
      }
    }
    return openerLocationUrlFor(record, currentUrl);
  }

  function sendOpenerLocation(record, pageUrl) {
    if (!record || record.closed) return;
    const contents = record.pageView && record.pageView.webContents;
    if (!contentsAlive(contents)) return;
    let currentUrl = typeof pageUrl === 'string' ? pageUrl : '';
    if (!currentUrl) {
      try {
        currentUrl = typeof contents.getURL === 'function' ? (contents.getURL() || '') : '';
      } catch (e) {
        currentUrl = '';
      }
    }
    const url = openerLocationUrlFor(record, currentUrl);
    try {
      contents.send('glance:opener-location', { url });
    } catch (e) {}
  }

  function surfaceColor() {
    return '#171720';
  }

  // The chrome renderer reports the colour it paints its panels with, so the
  // glance backdrop can use the exact same dynamic tone (including custom page
  // colours). When no report has arrived yet, use the neutral panel colour.
  function surfaceForWindow(win) {
    let color = '';
    if (typeof options.getChromeSurface === 'function') {
      try { color = options.getChromeSurface(win); } catch (e) { color = ''; }
    }
    return typeof color === 'string' && color.trim() ? color.trim() : surfaceColor();
  }

  function contentArea(win) {
    try {
      if (win && typeof win.getContentBounds === 'function') {
        const bounds = win.getContentBounds();
        if (bounds && bounds.width > 0 && bounds.height > 0) {
          return {
            x: 0,
            y: 0,
            width: Math.max(1, Math.round(bounds.width)),
            height: Math.max(1, Math.round(bounds.height))
          };
        }
      }
    } catch (e) {}
    return { x: 0, y: 0, width: 1280, height: 800 };
  }

  // The overlay reaches just past the page viewport into the gutter around the
  // page card, matching #viewport-container's padding. It never goes past the
  // window content, so panels and docks stay uncovered.
  function frameAroundViewport(pageViewport, bounds) {
    const page = normalizeArea(pageViewport);
    const content = normalizeArea(bounds);
    const minX = Math.max(0, content.x);
    const minY = Math.max(0, content.y);
    const maxX = content.x + content.width;
    const maxY = content.y + content.height;
    const left = Math.max(minX, page.x - GLANCE_SURROUND_INSETS.left);
    const top = Math.max(minY, page.y - GLANCE_SURROUND_INSETS.top);
    const right = Math.min(maxX, page.x + page.width + GLANCE_SURROUND_INSETS.right);
    const bottom = Math.min(maxY, page.y + page.height + GLANCE_SURROUND_INSETS.bottom);
    return {
      x: left,
      y: top,
      width: Math.max(1, right - left),
      height: Math.max(1, bottom - top)
    };
  }

  function overlayScopeFor(pageViewport, bounds) {
    const page = normalizeArea(pageViewport);
    const frame = frameAroundViewport(page, bounds);
    return {
      frame,
      viewport: {
        x: page.x - frame.x,
        y: page.y - frame.y,
        width: page.width,
        height: page.height
      }
    };
  }

  // The overlay frame is the overlay's bounds in window coordinates.
  function resolveScope(win) {
    return overlayScopeFor(resolveWindowViewport(win), contentArea(win));
  }

  function resolveFrame(win) {
    return resolveScope(win).frame;
  }

  function validBounds(bounds) {
    if (!bounds || typeof bounds !== 'object') return null;
    const x = Number(bounds.x);
    const y = Number(bounds.y);
    const width = Number(bounds.width);
    const height = Number(bounds.height);
    if (!(width > 0) || !(height > 0)) return null;
    if (x < -100 || y < -100) return null; // parked offscreen
    return {
      x: Math.max(0, Math.round(x)),
      y: Math.max(0, Math.round(y)),
      width: Math.round(width),
      height: Math.round(height)
    };
  }

  // Rebuilds the page area from the chrome insets the renderer last measured,
  // matching resizeActiveView() in main.js.
  function viewportFromState(win) {
    const state = typeof getWindowState === 'function' ? getWindowState(win) : null;
    const content = contentArea(win);
    let x, y, w, h;
    if (state && state.lastViewportBounds && state.lastViewportBounds.width > 0 && state.lastViewportBounds.height > 0) {
      x = Math.max(0, Math.round(state.lastViewportBounds.x));
      y = Math.max(0, Math.round(state.lastViewportBounds.y));
      w = Math.max(0, Math.min(Math.round(state.lastViewportBounds.width), content.width - x));
      h = Math.max(0, Math.min(Math.round(state.lastViewportBounds.height), content.height - y));
    } else if (state && state.viewportInsets) {
      const insets = state.viewportInsets;
      x = Math.max(0, Math.min(Math.round(insets.left), content.width));
      y = Math.max(0, Math.min(Math.round(insets.top), content.height));
      w = Math.max(0, content.width - x - Math.max(0, Math.round(insets.right)));
      h = Math.max(0, content.height - y - Math.max(0, Math.round(insets.bottom)));
    } else {
      x = state && Number.isFinite(state.sidebarWidth) ? state.sidebarWidth : 240;
      y = 52;
      w = Math.max(0, content.width - x - 12);
      h = Math.max(0, content.height - 48 - 4 - 12);
    }
    if (!(w > 0) || !(h > 0)) {
      return { x: 0, y: 0, width: Math.max(1, content.width), height: Math.max(1, content.height) };
    }
    return { x, y, width: w, height: h };
  }

  function resolveWindowViewport(win) {
    let view = null;
    if (typeof options.getActiveView === 'function') {
      try { view = options.getActiveView(win); } catch (e) { view = null; }
    }
    if (view && typeof view.getBounds === 'function') {
      try {
        const bounds = validBounds(view.getBounds());
        if (bounds) return bounds;
      } catch (e) {}
    }
    return viewportFromState(win);
  }

  function findSidePageViewForContents(win, contents) {
    if (!contents) return null;
    const state = typeof getWindowState === 'function' ? getWindowState(win) : null;
    if (!state) return null;
    const matches = (record) => !!(record && record.view && record.view.webContents === contents);
    if (matches(state.sidePage)) return state.sidePage.view;
    if (state.sidePages && typeof state.sidePages.values === 'function') {
      for (const record of state.sidePages.values()) {
        if (matches(record)) return record.view;
      }
    }
    return null;
  }

  function isSidePageOpener(win, tabId, openerContents) {
    if (typeof tabId === 'string' && tabId.indexOf('sidepage:') === 0) return true;
    return !!findSidePageViewForContents(win, openerContents);
  }

  function resolveOpenerView(win, openerContents, tabId) {
    let view = null;
    if (tabId && typeof options.getTabView === 'function') {
      try { view = options.getTabView(tabId); } catch (e) { view = null; }
    }
    if (view && openerContents && view.webContents && view.webContents !== openerContents) view = null;
    if (!view) view = findSidePageViewForContents(win, openerContents);
    if (!view && openerContents && typeof options.getActiveView === 'function') {
      try {
        const active = options.getActiveView(win);
        if (active && active.webContents === openerContents) view = active;
      } catch (e) {}
    }
    return view;
  }

  function resolveViewport(win, openerContents, tabId) {
    const view = resolveOpenerView(win, openerContents, tabId);
    if (view && typeof view.getBounds === 'function') {
      try {
        const bounds = validBounds(view.getBounds());
        if (bounds) return bounds;
      } catch (e) {}
    }
    return resolveWindowViewport(win);
  }

  // A glance opened from a sidebar site stays inside that site's bounds and
  // fills it, instead of taking over the tab page area.
  function clampAreaToContent(area, content) {
    const page = normalizeArea(area);
    const bounds = normalizeArea(content);
    const minX = Math.max(0, bounds.x);
    const minY = Math.max(0, bounds.y);
    const maxX = bounds.x + bounds.width;
    const maxY = bounds.y + bounds.height;
    const left = Math.min(Math.max(page.x, minX), Math.max(minX, maxX - 1));
    const top = Math.min(Math.max(page.y, minY), Math.max(minY, maxY - 1));
    const right = Math.min(maxX, Math.max(left + 1, page.x + page.width));
    const bottom = Math.min(maxY, Math.max(top + 1, page.y + page.height));
    return {
      x: left,
      y: top,
      width: Math.max(1, right - left),
      height: Math.max(1, bottom - top)
    };
  }

  function scopeForOpener(win, openerContents, tabId, sidePage) {
    const viewportWindow = resolveViewport(win, openerContents, tabId);
    if (sidePage) {
      const frame = clampAreaToContent(viewportWindow, contentArea(win));
      return {
        frame: frame,
        viewport: { x: 0, y: 0, width: frame.width, height: frame.height }
      };
    }
    return overlayScopeFor(viewportWindow, contentArea(win));
  }

  function panelForScope(scope, sidePage) {
    if (sidePage) {
      return { x: 0, y: 0, width: Math.max(1, scope.viewport.width), height: Math.max(1, scope.viewport.height) };
    }
    return glancePanelRect(scope.viewport, { x: 0, y: 0, width: scope.frame.width, height: scope.frame.height });
  }

  function panelWindowBounds(record) {
    const frame = record.frame || { x: 0, y: 0 };
    const panel = record.panel;
    return {
      x: frame.x + panel.x,
      y: frame.y + panel.y,
      width: panel.width,
      height: panel.height
    };
  }

  function sendToOverlay(record, payload) {
    const view = record && record.overlayView;
    if (!view || !contentsAlive(view.webContents)) return false;
    try {
      view.webContents.send('glance:overlay-message', payload);
      return true;
    } catch (e) {
      return false;
    }
  }

  function notifyOpener(record, payload) {
    const contents = record && record.openerContents;
    if (!contentsAlive(contents)) return;
    try {
      contents.send('glance:event', Object.assign({ id: record.id }, payload));
    } catch (e) {}
  }

  function notifyClose(record) {
    if (!record || record.closeNotified) return;
    record.closeNotified = true;
    if (typeof options.onClose === 'function') {
      try { options.onClose(record); } catch (e) {}
    }
  }

  function updateChrome(record) {
    if (!record || record.closed) return;
    const contents = record.pageView && record.pageView.webContents;
    if (!contentsAlive(contents)) return;
    let url = record.url;
    let title = record.title;
    try { url = contents.getURL() || record.url; } catch (e) {}
    try { title = contents.getTitle() || ''; } catch (e) {}
    record.url = url;
    record.title = title;
    const address = glanceAddress(url);
    sendToOverlay(record, {
      type: 'state',
      state: {
        id: record.id,
        title: title || address.siteName || url || 'Glance',
        url,
        favicon: record.favicon || '',
        address,
        loading: !!record.loading
      }
    });
  }

  function revealPage(record) {
    if (!record || record.closed) return;
    const pageView = record.pageView;
    if (!pageView || !contentsAlive(pageView.webContents)) return;
    if (record.revealTimer) {
      clearTimeout(record.revealTimer);
      record.revealTimer = null;
    }
    try { if (typeof pageView.setVisible === 'function') pageView.setVisible(true); } catch (e) {}
    if (record.controlsView) {
      moveViewToTop(record.host, record.controlsView);
      try { if (typeof record.controlsView.setVisible === 'function') record.controlsView.setVisible(true); } catch (e) {}
    }
    try { pageView.webContents.focus(); } catch (e) {}
  }

  function captureBackground(record) {
    const view = record && record.openerView;
    if (!view || !contentsAlive(view.webContents)) return;
    const capture = view.webContents.capturePage;
    if (typeof capture !== 'function') return;
    let pending = null;
    try { pending = capture.call(view.webContents); } catch (e) { return; }
    if (!pending || typeof pending.then !== 'function') return;
    pending.then((image) => {
      if (!image || record.closed || record.closing) return;
      if (typeof image.isEmpty === 'function' && image.isEmpty()) return;
      let dataUrl = '';
      try {
        let out = image;
        const size = typeof image.getSize === 'function' ? image.getSize() : null;
        if (size && size.width > 1280 && typeof image.resize === 'function') {
          out = image.resize({ width: 1280 });
        }
        if (typeof out.toJPEG === 'function') {
          dataUrl = 'data:image/jpeg;base64,' + out.toJPEG(72).toString('base64');
        } else if (typeof out.toDataURL === 'function') {
          dataUrl = out.toDataURL();
        }
      } catch (e) {
        try { if (typeof image.toDataURL === 'function') dataUrl = image.toDataURL(); } catch (e2) { dataUrl = ''; }
      }
      if (!dataUrl) return;
      record.backgroundDataUrl = dataUrl;
      // The overlay may not have loaded its script yet: the init payload will
      // carry the snapshot in that case. Only send now when it is listening.
      if (record.overlayInited) sendToOverlay(record, { type: 'background', dataUrl });
    }).catch(() => {});
  }

  // Zen starts the opening from a snapshot of the clicked link itself. Capture
  // that small rect from the opener page so the panel shows it while it grows.
  function captureElementPreview(record, source) {
    if (!record || record.elementReady) return;
    const finish = (dataUrl) => {
      if (!record || record.closed) return;
      record.elementDataUrl = typeof dataUrl === 'string' ? dataUrl : '';
      record.elementReady = true;
      if (record.overlayInited) {
        sendToOverlay(record, { type: 'element-preview', dataUrl: record.elementDataUrl });
      }
    };
    const rect = source && typeof source === 'object' ? source : null;
    if (!rect || !(Number(rect.width) > 0) || !(Number(rect.height) > 0)) {
      finish('');
      return;
    }
    const view = record.openerView;
    if (!view || !contentsAlive(view.webContents)) { finish(''); return; }
    const capture = view.webContents.capturePage;
    if (typeof capture !== 'function') { finish(''); return; }
    let pending = null;
    try {
      let x = Math.max(0, Math.round(Number(rect.x) || 0));
      let y = Math.max(0, Math.round(Number(rect.y) || 0));
      let width = Math.max(1, Math.round(Number(rect.width)));
      let height = Math.max(1, Math.round(Number(rect.height)));
      try {
        const bounds = typeof view.getBounds === 'function' ? view.getBounds() : null;
        if (bounds && bounds.width > 0 && bounds.height > 0) {
          width = Math.min(width, Math.round(bounds.width));
          height = Math.min(height, Math.round(bounds.height));
          x = Math.min(x, Math.max(0, Math.round(bounds.width) - width));
          y = Math.min(y, Math.max(0, Math.round(bounds.height) - height));
        }
      } catch (e) {}
      pending = capture.call(view.webContents, { x, y, width, height });
    } catch (e) {
      finish('');
      return;
    }
    if (!pending || typeof pending.then !== 'function') { finish(''); return; }
    pending.then((image) => {
      if (!image || (typeof image.isEmpty === 'function' && image.isEmpty())) {
        finish('');
        return;
      }
      let dataUrl = '';
      try {
        if (typeof image.toDataURL === 'function') dataUrl = image.toDataURL();
      } catch (e) { dataUrl = ''; }
      if (!dataUrl) {
        try {
          if (typeof image.toJPEG === 'function') {
            dataUrl = 'data:image/jpeg;base64,' + image.toJPEG(80).toString('base64');
          }
        } catch (e) { dataUrl = ''; }
      }
      finish(dataUrl);
    }).catch(() => finish(''));
  }

  function moveViewToTop(win, view) {
    const children = win && win.contentView && win.contentView.children;
    if (!children || !view) return;
    try {
      if (!children.includes(view)) {
        win.contentView.addChildView(view);
        return;
      }
      if (children[children.length - 1] === view) return;
      win.contentView.removeChildView(view);
      win.contentView.addChildView(view);
    } catch (e) {}
  }

  // Chrome popups (omnibar, context menu, permission card) normally sit above
  // the tab view. A glance is a modal layer for the whole window, so it moves
  // back to the top whenever one of those panels is shown while it is open.
  function raiseForWindow(win) {
    if (!win || !winAlive(win)) return 0;
    let raised = 0;
    for (const record of glances.values()) {
      if (record.closed || record.host !== win) continue;
      moveViewToTop(win, record.overlayView);
      moveViewToTop(win, record.pageView);
      if (record.controlsView) moveViewToTop(win, record.controlsView);
      raised += 1;
    }
    return raised;
  }

  function senderAllowed(record, sender) {
    if (!record || !sender) return false;
    if (record.openerContents === sender) return true;
    if (record.pageView && record.pageView.webContents === sender) return true;
    if (record.overlayView && record.overlayView.webContents === sender) return true;
    if (record.controlsView && record.controlsView.webContents === sender) return true;
    return false;
  }

  function finalize(record, closeOptions) {
    if (!record || record.closed) return;
    notifyClose(record);
    record.closed = true;
    record.closing = false;
    if (record.closeTimer) {
      clearTimeout(record.closeTimer);
      record.closeTimer = null;
    }
    if (record.revealTimer) {
      clearTimeout(record.revealTimer);
      record.revealTimer = null;
    }
    if (glances.get(record.id) === record) glances.delete(record.id);

    if (record.openerDestroyedHandler && contentsAlive(record.openerContents)) {
      try { record.openerContents.removeListener('destroyed', record.openerDestroyedHandler); } catch (e) {}
    }
    record.openerDestroyedHandler = null;

    // A sign-in that closes itself has just written cookies and DOM storage
    // into this session; flush it before the renderer goes away (issue #115).
    let guestSession = null;
    try {
      if (record.pageView && record.pageView.webContents && !record.pageView.webContents.isDestroyed()) {
        guestSession = record.pageView.webContents.session;
      }
    } catch (e) {}

    const hostAlive = winAlive(record.host);
    for (const view of [record.pageView, record.overlayView, record.controlsView]) {
      if (!view) continue;
      try {
        if (hostAlive && record.host.contentView && record.host.contentView.children &&
            record.host.contentView.children.includes(view)) {
          record.host.contentView.removeChildView(view);
        }
      } catch (e) {}
      try {
        if (view.webContents && !view.webContents.isDestroyed()) view.webContents.destroy();
      } catch (e) {}
    }
    try { if (typeof flushSession === 'function') flushSession(guestSession); } catch (e) {}

    notifyOpener(record, { closed: true });

    const keepFocus = !!(closeOptions && closeOptions.keepFocus);
    if (!keepFocus && contentsAlive(record.openerContents)) {
      try { record.openerContents.focus(); } catch (e) {}
    }
  }

  // Starts the closing arc. The overlay animates back to the link position and
  // answers with overlayCloseDone; a timer makes sure a stalled renderer cannot
  // leave the glance stuck on screen.
  function requestClose(record, closeOptions) {
    if (!record || record.closed || record.closing) return false;
    notifyClose(record);
    const keepFocus = !!(closeOptions && closeOptions.keepFocus);
    if (closeOptions && closeOptions.immediate) {
      finalize(record, { keepFocus });
      return true;
    }
    record.closing = true;
    record.keepFocusOnClose = keepFocus;
    if (record.pageView && typeof record.pageView.setVisible === 'function') {
      try { record.pageView.setVisible(false); } catch (e) {}
    }
    if (record.controlsView && typeof record.controlsView.setVisible === 'function') {
      try { record.controlsView.setVisible(false); } catch (e) {}
    }
    if (!record.overlayView || !contentsAlive(record.overlayView.webContents)) {
      finalize(record, { keepFocus });
      return true;
    }
    sendToOverlay(record, { type: 'close' });
    record.closeTimer = setTimeout(() => {
      if (record.closing && !record.closed) {
        finalize(record, { keepFocus: record.keepFocusOnClose });
      }
    }, GLANCE_ANIMATION_DURATION + 500);
    if (record.closeTimer.unref) record.closeTimer.unref();
    return true;
  }

  function closeRecordImmediately(record, keepFocus) {
    if (!record || record.closed) return;
    finalize(record, { keepFocus });
  }

  function closeForTab(tabId, closeOptions) {
    if (!tabId) return 0;
    let closed = 0;
    for (const record of Array.from(glances.values())) {
      if (record.tabId !== tabId) continue;
      finalize(record, { keepFocus: !!(closeOptions && closeOptions.keepFocus) });
      closed += 1;
    }
    return closed;
  }

  function closeForWindow(win, closeOptions) {
    let closed = 0;
    for (const record of Array.from(glances.values())) {
      if (record.host !== win) continue;
      const keepFocus = closeOptions && typeof closeOptions.keepFocus === 'boolean' ? closeOptions.keepFocus : true;
      finalize(record, { keepFocus });
      closed += 1;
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

  function closeFrom(id, sender) {
    const record = getById(id);
    if (!record || record.closed) return false;
    if (!senderAllowed(record, sender)) return false;
    return requestClose(record, { keepFocus: false });
  }

  function focusFrom(id, sender) {
    const record = getById(id);
    if (!record || record.closed || record.openerContents !== sender) return false;
    try { record.pageView.webContents.focus(); } catch (e) {}
    return true;
  }

  function navigateFrom(id, sender, url) {
    const record = getById(id);
    if (!record || record.closed || record.openerContents !== sender) return false;
    const target = typeof url === 'string' ? url.trim() : '';
    if (!/^https?:/i.test(target)) return false;
    try { record.pageView.webContents.loadURL(target).catch(() => {}); } catch (e) { return false; }
    return true;
  }

  function postToGlance(id, sender, payload) {
    const record = getById(id);
    if (!record || record.closed) return false;
    if (!sender || record.openerContents !== sender) return false;
    const contents = record.pageView && record.pageView.webContents;
    if (!contentsAlive(contents)) return false;
    const pageUrl = contents.getURL ? contents.getURL() : '';
    if (!targetOriginMatches(payload && payload.targetOrigin, pageUrl)) return false;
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

  function postToOpener(id, sender, payload) {
    const record = getById(id);
    if (!record || record.closed) return false;
    const contents = record.pageView && record.pageView.webContents;
    if (!contentsAlive(contents) || contents !== sender) return false;
    const opener = record.openerContents;
    const openerUrl = opener && opener.getURL ? opener.getURL() : '';
    if (!targetOriginMatches(payload && payload.targetOrigin, openerUrl)) return false;
    const pageUrl = contents.getURL ? contents.getURL() : '';
    let origin = '';
    try { origin = new URL(pageUrl).origin; } catch (e) { origin = ''; }
    notifyOpener(record, { hasData: true, data: payload && payload.data, origin });
    return true;
  }

  function initPayloadFor(sender) {
    const record = findRecordByView(sender);
    if (!record || record.closed) return null;
    const dark = !!(nativeTheme && nativeTheme.shouldUseDarkColors);
    if (record.controlsView && record.controlsView.webContents === sender) {
      return {
        id: record.id,
        dark,
        controls: true,
        sidePage: !!record.sidePage
      };
    }
    record.overlayInited = true;
    const address = glanceAddress(record.url);
    const surface = surfaceForWindow(record.host);
    record.surface = surface;
    return {
      id: record.id,
      dark: !!(nativeTheme && nativeTheme.shouldUseDarkColors),
      surface,
      background: record.backgroundDataUrl || '',
      elementData: record.elementDataUrl || '',
      elementReady: !!record.elementReady,
      title: record.title || address.siteName || record.url || 'Glance',
      url: record.url,
      favicon: record.favicon || '',
      loading: !!record.loading,
      address,
      frame: Object.assign({}, record.frame),
      viewport: Object.assign({}, record.viewport),
      panel: Object.assign({}, record.panel),
      source: Object.assign({}, record.source),
      sidePage: !!record.sidePage,
      animationDuration: GLANCE_ANIMATION_DURATION
    };
  }

  function updateSurfaceForWindow(win, surface) {
    if (!win || !winAlive(win)) return 0;
    const color = typeof surface === 'string' && surface.trim() ? surface.trim() : '';
    if (!color) return 0;
    let updated = 0;
    for (const record of glances.values()) {
      if (record.closed || record.host !== win) continue;
      record.surface = color;
      sendToOverlay(record, { type: 'surface', surface: color });
      updated += 1;
    }
    return updated;
  }

  function overlayOpenDone(id, sender) {
    const record = getById(id);
    if (!record || record.closed || record.closing) return false;
    if (!record.overlayView || record.overlayView.webContents !== sender) return false;
    if (record.opened) return true;
    record.opened = true;
    revealPage(record);
    return true;
  }

  function overlayCloseDone(id, sender) {
    const record = getById(id);
    if (!record || record.closed) return false;
    if (!record.overlayView || record.overlayView.webContents !== sender) return false;
    if (!record.closing) return false;
    finalize(record, { keepFocus: !!record.keepFocusOnClose });
    return true;
  }

  function expandRecord(record) {
    if (!record || record.closed) return false;
    let url = record.url || '';
    try {
      const current = record.pageView && contentsAlive(record.pageView.webContents)
        ? record.pageView.webContents.getURL()
        : '';
      if (current) url = current;
    } catch (e) {}
    if (!/^https?:/i.test(url)) url = record.url;
    if (!/^https?:/i.test(url)) return false;
    const openerContents = record.openerContents;
    const tabId = record.tabId;
    const host = record.host;
    finalize(record, { keepFocus: true });
    try {
      if (typeof options.openInNewTab === 'function') {
        options.openInNewTab(url, { openerContents, tabId, host });
      } else if (winAlive(host) && host.webContents && !host.webContents.isDestroyed()) {
        host.webContents.send('open-url-in-new-tab', { url });
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function scopeForRecord(win, record) {
    if (!record.sidePage) {
      const scope = resolveScope(win);
      return { frame: scope.frame, viewport: scope.viewport, panel: panelForScope(scope, false) };
    }
    const scope = scopeForOpener(win, record.openerContents, record.tabId, true);
    return { frame: scope.frame, viewport: scope.viewport, panel: panelForScope(scope, true) };
  }

  function applyPageBorderRadius(record) {
    const view = record && record.pageView;
    if (!view || typeof view.setBorderRadius !== 'function') return;
    if (view.webContents && typeof view.webContents.isDestroyed === 'function' && view.webContents.isDestroyed()) return;
    const radius = record.sidePage ? 11 : GLANCE_PANEL_RADIUS;
    try { view.setBorderRadius(radius); } catch (e) {}
  }

  function applyRecordLayout(win, record) {
    if (!record || record.closed) return false;
    const scope = scopeForRecord(win, record);
    record.frame = scope.frame;
    record.viewport = scope.viewport;
    record.panel = scope.panel;
    try { record.overlayView.setBounds(record.frame); } catch (e) {}
    try { record.pageView.setBounds(panelWindowBounds(record)); } catch (e) {}
    applyPageBorderRadius(record);
    if (record.controlsView) {
      try { record.controlsView.setBounds(glanceControlsRect(record.frame)); } catch (e) {}
    }
    sendToOverlay(record, {
      type: 'layout',
      frame: Object.assign({}, record.frame),
      viewport: Object.assign({}, record.viewport),
      panel: Object.assign({}, record.panel)
    });
    return true;
  }

  function handleEscape(record) {
    if (!record || record.closed || record.closing) return;
    requestClose(record, { keepFocus: false });
  }

  function actionFrom(id, sender, action) {
    const record = getById(id);
    if (!record || record.closed) return false;
    const fromOverlay = !!(record.overlayView && record.overlayView.webContents === sender);
    const fromControls = !!(record.controlsView && record.controlsView.webContents === sender);
    if (!fromOverlay && !fromControls) return false;
    if (action === 'expand' || action === 'fullscreen') return expandRecord(record);
    if (action === 'close') return requestClose(record, { keepFocus: false });
    return false;
  }

  // Keeps the overlay and the page view on the tab area when the browser window
  // resizes or the chrome layout changes.
  function layoutForWindow(win) {
    if (!win || !winAlive(win)) return 0;
    let updated = 0;
    for (const record of glances.values()) {
      if (record.closed || record.host !== win) continue;
      if (applyRecordLayout(win, record)) updated += 1;
    }
    return updated;
  }

  function isView(contents) {
    if (!contents) return false;
    for (const record of glances.values()) {
      if (record.pageView && record.pageView.webContents === contents) return true;
      if (record.overlayView && record.overlayView.webContents === contents) return true;
      if (record.controlsView && record.controlsView.webContents === contents) return true;
    }
    return false;
  }

  // True when the opener tab is pinned or bookmarked. Such a tab sends links,
  // popups and redirects to another domain into a glance.
  function isPinnedOrBookmarkedContents(contents) {
    if (typeof options.isPinnedOrBookmarkedContents === 'function') {
      try { return !!options.isPinnedOrBookmarkedContents(contents); } catch (e) { return false; }
    }
    if (typeof options.isForcedGlanceContents === 'function') {
      try { return !!options.isForcedGlanceContents(contents, null); } catch (e) { return false; }
    }
    return false;
  }

  function isForcedGlanceContents(contents, url) {
    if (typeof options.isForcedGlanceContents !== 'function') return false;
    try { return !!options.isForcedGlanceContents(contents, url); } catch (e) { return false; }
  }

  function hostForContents(contents) {
    if (!contents) return null;
    for (const record of glances.values()) {
      if (record.closed || !winAlive(record.host)) continue;
      if (record.pageView && record.pageView.webContents === contents) return record.host;
      if (record.overlayView && record.overlayView.webContents === contents) return record.host;
      if (record.controlsView && record.controlsView.webContents === contents) return record.host;
    }
    return null;
  }

  function boundsForContents(contents) {
    if (!contents) return null;
    for (const record of glances.values()) {
      if (record.closed || !record.pageView) continue;
      if (record.pageView.webContents !== contents) continue;
      try {
        const bounds = validBounds(record.pageView.getBounds());
        if (bounds) return bounds;
      } catch (e) {}
      return null;
    }
    return null;
  }

  function tabIdForContents(contents) {
    if (!contents) return null;
    for (const record of glances.values()) {
      if (record.closed) continue;
      if ((record.pageView && record.pageView.webContents === contents) ||
          (record.overlayView && record.overlayView.webContents === contents) ||
          (record.controlsView && record.controlsView.webContents === contents)) {
        return record.tabId || null;
      }
    }
    return null;
  }

  function open(openOptions) {
    const request = openOptions && typeof openOptions === 'object' ? openOptions : {};
    const rawUrl = typeof request.url === 'string' ? request.url.trim() : '';
    // Search-engine redirect links show the destination page, not the wrapper.
    const unwrappedUrl = unwrapRedirectUrl(rawUrl);
    const url = typeof unwrappedUrl === 'string' ? unwrappedUrl.trim() : rawUrl;
    if (!/^https?:/i.test(url)) return null;

    const openerContents = request.openerContents || null;
    let tabId = request.tabId || null;
    if (!tabId && typeof findTabIdForWebContents === 'function') {
      try { tabId = findTabIdForWebContents(openerContents); } catch (e) { tabId = null; }
    }
    let host = null;
    if (tabId && typeof getWindowByTabId === 'function') {
      try { host = getWindowByTabId(tabId); } catch (e) { host = null; }
    }
    if ((!host || !winAlive(host)) && typeof getWindowFromWebContents === 'function') {
      try { host = getWindowFromWebContents(openerContents); } catch (e) { host = null; }
    }
    if (host && typeof getWindowState === 'function' && !getWindowState(host) && typeof options.getMainWindow === 'function') {
      try {
        const mainWin = options.getMainWindow();
        if (mainWin && winAlive(mainWin) && getWindowState(mainWin)) host = mainWin;
      } catch (e) {}
    }
    if (!host || !winAlive(host) || !host.contentView) return null;
    if (typeof getWindowState === 'function' && !getWindowState(host)) return null;

    // One glance per browser window: a second replaces the first instead of
    // stacking overlays.
    for (const existing of Array.from(glances.values())) {
      if (existing.host === host) closeRecordImmediately(existing, true);
    }

    const id = 'glance-' + (++nextId);
    const sidePage = isSidePageOpener(host, tabId, openerContents);
    const scope = scopeForOpener(host, openerContents, tabId, sidePage);
    const frame = scope.frame;
    const viewport = scope.viewport;
    let zoom = 1;
    try {
      if (openerContents && typeof openerContents.getZoomFactor === 'function') {
        zoom = Number(openerContents.getZoomFactor()) || 1;
      }
    } catch (e) { zoom = 1; }
    // The link rect arrives in page coordinates and the overlay starts a little
    // before the page origin, so shift it into overlay coordinates.
    const pageSource = normalizeGlanceSource(
      request.source,
      { x: 0, y: 0, width: viewport.width, height: viewport.height },
      zoom
    );
    const source = {
      x: Math.round((pageSource.x + viewport.x) * 100) / 100,
      y: Math.round((pageSource.y + viewport.y) * 100) / 100,
      width: pageSource.width,
      height: pageSource.height
    };
    const panel = panelForScope(scope, sidePage);
    const dark = !!(nativeTheme && nativeTheme.shouldUseDarkColors);
    const surface = surfaceForWindow(host);
    let openerView = resolveOpenerView(host, openerContents, tabId);
    if (!openerView || !openerContents || openerView.webContents !== openerContents) openerView = null;
    const openerUrl = openerContents && typeof openerContents.getURL === 'function'
      ? String(openerContents.getURL() || '')
      : '';
    const openerOrigin = originOfUrl(openerUrl);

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
        // Only the opener origin goes to the renderer. The full opener URL is
        // sent later by the main process after it verifies both origins match.
        '--napture-glance-opener-url=' + encodeURIComponent(openerOrigin)
      ]
    };
    // Same session as the tab that opened it, so the login page sees the
    // cookies and storage the tab already has and writes its callback back
    // into the same jar.
    if (openerContents && openerContents.session) guestPreferences.session = openerContents.session;
    const userAgent = typeof options.getUserAgent === 'function' ? options.getUserAgent() : (options.userAgent || '');
    if (userAgent) guestPreferences.userAgent = userAgent;

    let pageView = null;
    try {
      pageView = new WebContentsView({ webPreferences: guestPreferences });
      pageView.setBackgroundColor(surfaceColor());
      if (typeof pageView.setBorderRadius === 'function') {
        try { pageView.setBorderRadius(sidePage ? 11 : GLANCE_PANEL_RADIUS); } catch (e) {}
      }
      if (typeof pageView.setVisible === 'function') {
        try { pageView.setVisible(false); } catch (e) {}
      }
    } catch (err) {
      warn('[Glance] Could not create the page view:', err && err.message);
      return null;
    }

    let overlayView = null;
    try {
      overlayView = new WebContentsView({
        webPreferences: {
          preload: path.join(__dirname, '..', 'glance-overlay-preload.js'),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webSecurity: true,
          allowRunningInsecureContent: false,
          experimentalFeatures: false,
          webviewTag: false
        }
      });
      // Keep the overlay transparent until the page snapshot is decoded, so
      // the live tab underneath stays visible with no flash while it loads.
      overlayView.setBackgroundColor('#00000000');
    } catch (err) {
      warn('[Glance] Could not create the overlay view:', err && err.message);
      try { pageView.webContents.destroy(); } catch (e) {}
      return null;
    }

    let controlsView = null;
    if (sidePage) {
      try {
        controlsView = new WebContentsView({
          webPreferences: {
            preload: path.join(__dirname, '..', 'glance-overlay-preload.js'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            webSecurity: true,
            allowRunningInsecureContent: false,
            experimentalFeatures: false,
            webviewTag: false
          }
        });
        controlsView.setBackgroundColor('#00000000');
        if (typeof controlsView.setVisible === 'function') {
          try { controlsView.setVisible(false); } catch (e) {}
        }
      } catch (err) {
        warn('[Glance] Could not create the controls view:', err && err.message);
        controlsView = null;
      }
    }

    const address = glanceAddress(url);
    const record = {
      id,
      tabId,
      host,
      overlayView,
      pageView,
      controlsView,
      openerContents,
      openerView,
      openerUrl,
      openerOrigin,
      url,
      title: address.siteName || url,
      favicon: '',
      loading: true,
      frame,
      viewport,
      panel,
      source,
      sidePage,
      surface,
      backgroundDataUrl: '',
      elementDataUrl: '',
      elementReady: false,
      overlayInited: false,
      opened: false,
      closing: false,
      closed: false,
      closeNotified: false,
      keepFocusOnClose: false,
      closeTimer: null,
      revealTimer: null,
      openerDestroyedHandler: null
    };

    // Position the views before attaching them so the panel never flashes at
    // the wrong size.
    try {
      overlayView.setBounds(frame);
      pageView.setBounds(panelWindowBounds(record));
      host.contentView.addChildView(overlayView);
      host.contentView.addChildView(pageView);
      if (controlsView) {
        controlsView.setBounds(glanceControlsRect(frame));
        host.contentView.addChildView(controlsView);
      }
    } catch (err) {
      warn('[Glance] Could not attach the glance views:', err && err.message);
      try { pageView.webContents.destroy(); } catch (e) {}
      try { overlayView.webContents.destroy(); } catch (e) {}
      if (controlsView) { try { controlsView.webContents.destroy(); } catch (e) {} }
      return null;
    }

    glances.set(id, record);
    const contents = pageView.webContents;
    try { if (userAgent) contents.setUserAgent(userAgent); } catch (e) {}
    if (options.secureGlanceContents) {
      try { options.secureGlanceContents(contents, record); } catch (e) {}
    }
    try {
      overlayView.webContents.on('will-navigate', (event) => event.preventDefault());
      overlayView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      overlayView.webContents.on('before-input-event', (event, input) => {
        if (input && input.type === 'keyDown' && input.key === 'Escape') handleEscape(record);
      });
      overlayView.webContents.on('did-fail-load', () => {
        if (!record.opened && !record.closed && !record.closing) {
          record.opened = true;
          revealPage(record);
        }
      });
      if (controlsView) {
        controlsView.webContents.on('will-navigate', (event) => event.preventDefault());
        controlsView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        controlsView.webContents.on('before-input-event', (event, input) => {
          if (input && input.type === 'keyDown' && input.key === 'Escape') handleEscape(record);
        });
        controlsView.webContents.once('destroyed', () => finalize(record, { keepFocus: true }));
      }
    } catch (e) {}

    try {
      const pending = overlayView.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'glance-overlay.html'));
      if (pending && typeof pending.catch === 'function') {
        pending.catch((err) => warn('[Glance] Failed to load the overlay:', err && err.message));
      }
    } catch (e) {}
    if (controlsView) {
      try {
        const pendingControls = controlsView.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'glance-controls.html'));
        if (pendingControls && typeof pendingControls.catch === 'function') {
          pendingControls.catch((err) => warn('[Glance] Failed to load the controls:', err && err.message));
        }
      } catch (e) {}
    }

    contents.on('page-title-updated', () => updateChrome(record));
    contents.on('did-navigate', (event, navUrl) => {
      updateChrome(record);
      sendOpenerLocation(record, typeof navUrl === 'string' ? navUrl : '');
    });
    contents.on('did-navigate-in-page', (event, navUrl) => {
      updateChrome(record);
      sendOpenerLocation(record, typeof navUrl === 'string' ? navUrl : '');
    });
    contents.on('dom-ready', () => sendOpenerLocation(record));
    contents.on('did-finish-load', () => sendOpenerLocation(record));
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
    contents.on('before-input-event', (event, input) => {
      if (input && input.type === 'keyDown' && input.key === 'Escape') handleEscape(record);
    });
    contents.once('destroyed', () => finalize(record, { keepFocus: true }));

    if (openerContents && typeof openerContents.once === 'function') {
      record.openerDestroyedHandler = () => finalize(record, { keepFocus: true });
      try { openerContents.once('destroyed', record.openerDestroyedHandler); } catch (e) {}
    }

    updateChrome(record);
    try { contents.loadURL(url).catch((err) => warn('[Glance] Failed to load', url, err && err.message)); } catch (e) {}
    captureElementPreview(record, pageSource);
    captureBackground(record);

    // If the overlay renderer cannot start its animation, show the page after
    // the opening would have finished rather than leaving it hidden.
    record.revealTimer = setTimeout(() => {
      if (!record.opened && !record.closed && !record.closing) {
        record.opened = true;
        revealPage(record);
      }
    }, GLANCE_ANIMATION_DURATION + 700);
    if (record.revealTimer.unref) record.revealTimer.unref();

    return record;
  }

  function countForTab(tabId) {
    let count = 0;
    for (const record of glances.values()) {
      if (tabId && record.tabId === tabId) count += 1;
    }
    return count;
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
    initPayloadFor,
    openerLocationFor,
    overlayOpenDone,
    overlayCloseDone,
    actionFrom,
    layoutForWindow,
    raiseForWindow,
    updateSurfaceForWindow,
    isView,
    isPinnedOrBookmarkedContents,
    isForcedGlanceContents,
    hostForContents,
    boundsForContents,
    tabIdForContents,
    // Exposed for the IPC layer and for tests.
    updateChrome
  };
}

module.exports = {
  GLANCE_PANEL_WIDTH_RATIO,
  GLANCE_PANEL_FRAME_TOP,
  GLANCE_PANEL_FRAME_BOTTOM,
  GLANCE_SURROUND_INSETS,
  GLANCE_PANEL_RADIUS,
  GLANCE_BACKGROUND_SCALE,
  GLANCE_BACKGROUND_OPACITY,
  GLANCE_OPEN_BOUNCE,
  GLANCE_ANIMATION_DURATION,
  createGlanceController,
  glancePanelRect,
  glanceControlsRect,
  normalizeGlanceSource,
  glanceAddress,
  glanceTarget,
  needsOwnWindow
};
