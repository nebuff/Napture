'use strict';

// Tab preload: injected into browsing WebContentsViews.
// Internal Napture pages (napture://) get the safe IPC bridge their chrome UI
// needs. External pages -- including local file:// documents -- get no bridge,
// and their fingerprint is sanitized to standard Google Chrome.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

// Chrome returns a WindowProxy to every script-initiated window.open(), even
// when the open carries no features. Electron reports such a call exactly like a
// target="_blank" link click, so Napture used to route it to a tab and deny it,
// handing the page null. Scripts that keep and poll that handle (Gleam's
// giveaway auth opens a placeholder window, pings it every 100 ms and waits for
// a reply) stopped halfway.
//
// Popups open in a glance window now, so the call goes to the main process,
// which shows the page in a glance and answers with an id. The page cannot see
// that window, so it gets a stand-in handle with the parts a page actually uses
// (closed, close(), focus(), postMessage()) and an event target for the replies
// it receives. A shift+click on a link opens the same window. Ordinary link
// clicks still open a tab; a blank URL still gets a real window, because pages
// write into that one before navigating it.
const argValue = (name) => {
  const prefix = `--${name}=`;
  const match = (process.argv || []).find((arg) => typeof arg === 'string' && arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : '';
};

// Set only when this page is the page of a glance window. It may not open
// another glance, and it gets the other side of the same handshake below.
const glanceId = argValue('napture-glance-id');
// True in a pinned or bookmarked tab: hyperlinks to another domain open in
// a glance instead of leaving the tab or opening a new tab.
let glanceLinkMode = false;
// The glance window only gets the opener origin. The main process sends the
// full opener URL later only when this page shares that origin.
let glanceOpenerOrigin = '';
try {
  const rawOpener = decodeURIComponent(argValue('napture-glance-opener-url') || '');
  if (rawOpener) {
    try {
      const parsed = new URL(rawOpener);
      glanceOpenerOrigin = parsed.origin && parsed.origin !== 'null' ? parsed.origin : '';
    } catch (e) {
      glanceOpenerOrigin = '';
    }
  }
} catch (e) {
  glanceOpenerOrigin = '';
}

function installGlanceLinks(bridge) {
  const markOpenedWindows = () => {
    const nativeOpen = window.open;
    if (typeof nativeOpen !== 'function' || nativeOpen.__naptureScriptOpen) return;

    const bridgeApi = window.__naptureGlanceBridge;
    const popups = new Map();
    const NO_WINDOW_TARGETS = { _self: true, _top: true, _parent: true };
    let lastPointerSource = null;
    const rectSource = (node) => {
      try {
        if (!node || typeof node.getBoundingClientRect !== 'function') return null;
        const rect = node.getBoundingClientRect();
        if (!rect || !(rect.width > 0) || !(rect.height > 0)) return null;
        return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
      } catch (e) {
        return null;
      }
    };
    const rememberPointer = (event) => {
      if (!event || event.button === 2) return;
      let node = event.target;
      try {
        const anchor = node && typeof node.closest === 'function' ? node.closest('a[href]') : null;
        if (anchor) node = anchor;
      } catch (e) {}
      lastPointerSource = rectSource(node) || {
        x: Number(event.clientX) || 0,
        y: Number(event.clientY) || 0,
        width: 0,
        height: 0
      };
    };
    try { document.addEventListener('pointerdown', rememberPointer, true); } catch (e) {}

    const originOf = (url) => {
      try { return new URL(url).origin; } catch (e) { return ''; }
    };
    const domainOf = (url) => {
      try {
        const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
        if (!host) return '';
        if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return host;
        const parts = host.split('.').filter(Boolean);
        if (parts.length <= 2) return host;
        const suffix2 = parts.slice(-2).join('.');
        if (/^(co|com|org|net|gov|edu|ac|ne|or|go)\.[a-z]{2}$/.test(suffix2)) return parts.slice(-3).join('.');
        return suffix2;
      } catch (e) {
        return '';
      }
    };
    const unwrapRedirectLink = (url) => {
      try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();
        if (/(^|\.)google\.[a-z]+(\.[a-z]+)?$/i.test(host) && parsed.pathname === '/url') {
          const target = parsed.searchParams.get('url') || parsed.searchParams.get('q');
          if (target && /^https?:\/\//i.test(target)) return target;
        }
        const isDuckDuckGo = host === 'duckduckgo.com' || host.endsWith('.duckduckgo.com');
        if (isDuckDuckGo && parsed.pathname === '/l/') {
          const target = parsed.searchParams.get('uddg');
          if (target && /^https?:\/\//i.test(target)) return target;
        }
      } catch (e) {}
      return url;
    };
    const sameDomain = (urlA, urlB) => {
      const a = domainOf(urlA);
      const b = domainOf(urlB);
      return !!a && a === b;
    };

    const createHandle = (id, url) => {
      const state = { closed: false, url: url || 'about:blank' };
      const location = {
        get href() { return state.url; },
        set href(value) { try { bridgeApi.navigate(id, String(value)); } catch (e) {} },
        get origin() { return originOf(state.url); },
        get host() { try { return new URL(state.url).host; } catch (e) { return ''; } },
        get protocol() { try { return new URL(state.url).protocol; } catch (e) { return ''; } },
        assign(value) { this.href = value; },
        replace(value) { this.href = value; },
        reload() {},
        toString() { return state.url; }
      };
      const handle = {
        close() { try { bridgeApi.close(id); } catch (e) {} },
        focus() { try { bridgeApi.focus(id); } catch (e) {} },
        blur() {},
        postMessage(data, targetOrigin) {
          try { bridgeApi.post(id, data, String(targetOrigin == null ? '*' : targetOrigin)); } catch (e) {}
        },
        get closed() { return state.closed; },
        get location() { return location; },
        get document() { return null; },
        get name() { return ''; },
        get length() { return 1; },
        get self() { return handle; },
        get window() { return handle; },
        get top() { return handle; },
        toString() { return '[object Window]'; }
      };
      popups.set(id, { handle, state });
      return handle;
    };

    const dispatchMessage = (id, data, origin) => {
      const entry = popups.get(id);
      if (!entry) return;
      const event = new MessageEvent('message', { data, origin: origin || '*' });
      // The receiving script checks `event.source === popup`, which only holds
      // for the handle it was given, so replace the read-only source.
      try { Object.defineProperty(event, 'source', { value: entry.handle, configurable: true }); } catch (e) {}
      window.dispatchEvent(event);
    };

    const markedOpen = function (url, target, features) {
      const hasFeatures = typeof features === 'string' && features.trim() !== '';
      const nextFeatures = hasFeatures ? features : 'popup';
      const rawUrl = url == null ? '' : String(url);
      // Pages often pass a path (Gleam's giveaway opens
      // "/contestant_backdoor/.../placeholder/twitchtv"); resolve it the way a
      // real window.open would, against this document.
      let absoluteUrl = '';
      try { absoluteUrl = rawUrl ? new URL(rawUrl, document.baseURI).href : ''; } catch (e) { absoluteUrl = ''; }
      const wantsOwnWindow = !absoluteUrl || !/^https?:/i.test(absoluteUrl) || NO_WINDOW_TARGETS[target] === true;
      if (!wantsOwnWindow && bridgeApi) {
        try {
          const opened = bridgeApi.open(absoluteUrl, target == null ? '_blank' : String(target), nextFeatures, lastPointerSource || undefined);
          if (opened && opened.id) return createHandle(opened.id, opened.url || absoluteUrl);
        } catch (e) {}
      }
      return nativeOpen.call(window, url, target, nextFeatures);
    };
    markedOpen.__naptureScriptOpen = true;
    try { window.open = markedOpen; } catch (e) {}

    // A click on a link shows it in a glance instead of leaving the page when
    // Shift is held or when the tab is pinned or bookmarked. The page's own
    // click handlers must not run as well, so this runs in the capture phase
    // and stops the event once it has decided.
    const openLinkInGlance = (event) => {
      if (!event || event.defaultPrevented || event.button !== 0) return;
      let pinnedOrBookmarked = false;
      try {
        pinnedOrBookmarked = !!(bridgeApi && typeof bridgeApi.linkMode === 'function' && bridgeApi.linkMode());
      } catch (e) {
        pinnedOrBookmarked = false;
      }
      if (!event.shiftKey && !pinnedOrBookmarked) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target;
      const anchor = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;
      if (!anchor) return;
      try { if (anchor.hasAttribute && anchor.hasAttribute('download')) return; } catch (e) {}
      let absoluteUrl = '';
      try { absoluteUrl = new URL(anchor.getAttribute('href') || '', document.baseURI).href; } catch (e2) { return; }
      if (!/^https?:/i.test(absoluteUrl)) return;
      // A link to the same document only scrolls; it does not leave the page.
      try {
        const current = new URL(window.location.href);
        const next = new URL(absoluteUrl);
        if (current.href.split('#')[0] === next.href.split('#')[0]) return;
      } catch (e4) {}
      const redirectTarget = unwrapRedirectLink(absoluteUrl);
      // In a pinned or bookmarked tab a link on the same domain stays in the
      // tab; only another domain opens in a glance. Shift+click always glances.
      if (!event.shiftKey && sameDomain(redirectTarget, window.location.href)) return;
      if (redirectTarget && /^https?:/i.test(redirectTarget)) absoluteUrl = redirectTarget;
      if (!bridgeApi || typeof bridgeApi.openLink !== 'function') return;
      let source = null;
      try {
        const rect = anchor.getBoundingClientRect();
        source = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
      } catch (e3) {
        source = { x: event.clientX || 0, y: event.clientY || 0, width: 0, height: 0 };
      }
      event.preventDefault();
      event.stopPropagation();
      try { bridgeApi.openLink(absoluteUrl, source); } catch (e2) {}
    };
    try { document.addEventListener('click', openLinkInGlance, true); } catch (e) {}

    // Answers from the main process land here: a reply for the page, a new URL
    // for the handle, or the glance closing.
    try {
      Object.defineProperty(window, '__naptureGlanceEvents', {
        configurable: true,
        value: {
          deliver(payload) {
            if (!payload || !payload.id) return;
            const entry = popups.get(payload.id);
            if (!entry) return;
            if (typeof payload.url === 'string' && payload.url) entry.state.url = payload.url;
            if (payload.closed) entry.state.closed = true;
            if (payload.hasData) dispatchMessage(payload.id, payload.data, payload.origin);
          }
        }
      });
    } catch (e) {}
  };

  try {
    if (bridge && typeof bridge.executeInMainWorld === 'function') {
      bridge.executeInMainWorld({ func: markOpenedWindows });
      return;
    }
  } catch (e) {}
  // Older Electron builds cannot run a function in the main world directly.
  try { webFrame.executeJavaScript(`(${markOpenedWindows.toString()})()`); } catch (e) {}
}

// The page of a glance has no real opener, because it is a view and not a child
// browsing context. Sign-in flows read window.opener, post the result to it and
// close themselves, so they get a stand-in that relays to the tab that opened
// the glance, and the tab's replies arrive as normal message events. The
// stand-in is built in the main world, where the page reads it.
function installGlanceOpener(bridge, openerOrigin, openerHref) {
  const origin = typeof openerOrigin === 'string' ? openerOrigin : '';
  const href = typeof openerHref === 'string' && openerHref ? openerHref : origin;
  try {
    if (bridge && typeof bridge.executeInMainWorld === 'function') {
      bridge.executeInMainWorld({ func: installGlanceOpenerMainWorld, args: [origin, href] });
      return;
    }
  } catch (e) {}
  try { webFrame.executeJavaScript(`(${installGlanceOpenerMainWorld.toString()})(${JSON.stringify(origin)}, ${JSON.stringify(href)})`); } catch (e) {}
}

function installGlanceOpenerMainWorld(openerOrigin, openerHref) {
  const host = window.__naptureGlanceHost;
  if (!host) return;
  const origin = (() => {
    try {
      const parsed = new URL(String(openerOrigin || ''));
      return parsed.origin && parsed.origin !== 'null' ? parsed.origin : '';
    } catch (e) { return ''; }
  })();
  let locationHref = origin;
  // Keep the full opener URL only when this page and the opener share an
  // origin. The main process makes the same check before it sends the URL;
  // this is a second guard inside the page's main world.
  const applyOpenerHref = (value) => {
    const candidate = typeof value === 'string' ? value : '';
    let candidateOrigin = '';
    try {
      const parsed = new URL(candidate);
      candidateOrigin = parsed.origin && parsed.origin !== 'null' ? parsed.origin : '';
    } catch (e) { candidateOrigin = ''; }
    let pageOrigin = '';
    try { pageOrigin = window.location.origin; } catch (e) { pageOrigin = ''; }
    if (origin && candidateOrigin === origin && pageOrigin === origin) {
      locationHref = candidate;
    } else {
      locationHref = origin;
    }
  };
  applyOpenerHref(openerHref);
  const openerLocation = {
    get href() { return locationHref; },
    get origin() { return origin; },
    get host() { try { return new URL(locationHref).host; } catch (e) { return ''; } },
    get protocol() { try { return new URL(locationHref).protocol; } catch (e) { return ''; } },
    toString() { return locationHref; }
  };
  const standIn = {
    postMessage(data, targetOrigin) {
      try { host.post(data, String(targetOrigin == null ? '*' : targetOrigin)); } catch (e) {}
    },
    focus() {},
    blur() {},
    close() { try { host.closeSelf(); } catch (e) {} },
    get closed() { return false; },
    get location() { return openerLocation; },
    get document() { return null; },
    toString() { return '[object Window]'; }
  };
  try {
    Object.defineProperty(window, '__naptureGlanceOpenerLocation', {
      configurable: true,
      value: { update: applyOpenerHref }
    });
  } catch (e) {}
  try {
    Object.defineProperty(window, 'opener', { configurable: true, get: () => standIn });
  } catch (e) {
    try { window.opener = standIn; } catch (e2) {}
  }
  // A login page closes itself when the flow is done.
  try {
    window.close = function () { try { host.closeSelf(); } catch (e) {} };
  } catch (e) {}
  try {
    Object.defineProperty(window, '__naptureGlanceEvents', {
      configurable: true,
      value: {
        deliver(payload) {
          if (!payload) return;
          const event = new MessageEvent('message', {
            data: payload.data,
            origin: typeof payload.origin === 'string' ? payload.origin : '*'
          });
          try { Object.defineProperty(event, 'source', { value: standIn, configurable: true }); } catch (e) {}
          window.dispatchEvent(event);
        }
      }
    });
  } catch (e) {}
}

if (glanceId) {
  // The page inside a glance gets the opener handshake and nothing else: no
  // bridge that could open windows, drive the browser or reach the header.
  try {
    contextBridge.exposeInMainWorld('__naptureGlanceHost', {
      post: (data, targetOrigin) => {
        try { ipcRenderer.send('glance:to-opener', { id: glanceId, data, targetOrigin }); } catch (e) {}
      },
      closeSelf: () => {
        try { ipcRenderer.send('glance:close', { id: glanceId }); } catch (e) {}
      }
    });
  } catch (e) {}

  ipcRenderer.on('glance:deliver', (event, payload) => {
    try {
      contextBridge.executeInMainWorld({
        func: (data) => {
          if (window.__naptureGlanceEvents) window.__naptureGlanceEvents.deliver(data);
        },
        args: [payload]
      });
    } catch (e) {}
  });

  // Ask the main process for the opener location allowed for this document.
  let glanceOpenerHref = glanceOpenerOrigin;
  try {
    const located = ipcRenderer.sendSync('glance:opener-location');
    if (located && typeof located.url === 'string' && located.url) glanceOpenerHref = located.url;
  } catch (e) {
    glanceOpenerHref = glanceOpenerOrigin;
  }
  installGlanceOpener(contextBridge, glanceOpenerOrigin, glanceOpenerHref);

  ipcRenderer.on('glance:opener-location', (event, payload) => {
    try {
      contextBridge.executeInMainWorld({
        func: (url) => {
          const tracker = window.__naptureGlanceOpenerLocation;
          if (tracker && typeof tracker.update === 'function') tracker.update(url);
        },
        args: [payload && typeof payload.url === 'string' ? payload.url : '']
      });
    } catch (e) {}
  });
} else {
  try {
    glanceLinkMode = ipcRenderer.sendSync('glance:link-mode') === true;
  } catch (e) {
    glanceLinkMode = false;
  }
  try {
    ipcRenderer.on('glance-link-mode', (event, enabled) => {
      glanceLinkMode = enabled === true;
    });
  } catch (e) {}
  try {
    contextBridge.exposeInMainWorld('__naptureGlanceBridge', {
      open: (url, target, features, source) => ipcRenderer.sendSync('glance:open', { url, target, features, source }),
      openLink: (url, source) => ipcRenderer.send('glance:open-link', { url, source }),
      linkMode: () => glanceLinkMode,
      navigate: (id, url) => ipcRenderer.send('glance:navigate', { id, url }),
      post: (id, data, targetOrigin) => ipcRenderer.send('glance:post', { id, data, targetOrigin }),
      close: (id) => ipcRenderer.send('glance:close', { id }),
      focus: (id) => ipcRenderer.send('glance:focus', { id })
    });
  } catch (e) {}

  ipcRenderer.on('glance:event', (event, payload) => {
    try {
      contextBridge.executeInMainWorld({
        func: (data) => {
          if (window.__naptureGlanceEvents) window.__naptureGlanceEvents.deliver(data);
        },
        args: [payload]
      });
    } catch (e) {}
  });

  // Register NetWatch before glance links so a click on a bad link is caught
  // first and shows the warning page instead of opening a glance.
  try { installNetWatchGuard(); } catch (e) {}
  installGlanceLinks(contextBridge);
}
try { installNetWatchGuard(); } catch (e) {}

// ---- YouTube video ads (issue #161) ----
// YouTube plays pre-rolls and mid-rolls from the same host and the same player
// payload as the video, so a filter list can only stop the ad endpoints; the
// ads themselves still arrive. Remove the ad breaks from the player response
// inside the page, before YouTube's player reads them, the way uBlock Origin's
// json-prune scriptlet does.
function isYouTubeHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'youtube.com' || host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com');
}

function isAdBlockEnabled() {
  try {
    return ipcRenderer.sendSync('napture:ad-block-enabled') !== false;
  } catch (e) {
    // A missing handler must not switch blocking off: the setting defaults on.
    return true;
  }
}

function installYouTubeAdblock() {
  try {
    if (window.__naptureYouTubeAdblock) return;
    window.__naptureYouTubeAdblock = true;

    var AD_FIELDS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];
    var AD_MARKERS = ['adPlacements', 'adSlots', 'playerAds'];

    var prune = function prune(value, depth) {
      if (!value || typeof value !== 'object' || depth > 3) return value;
      for (var i = 0; i < AD_FIELDS.length; i++) {
        var field = AD_FIELDS[i];
        if (!Object.prototype.hasOwnProperty.call(value, field)) continue;
        try {
          delete value[field];
        } catch (e) {
          try { value[field] = undefined; } catch (ignored) {}
        }
      }
      if (value.playerResponse && typeof value.playerResponse === 'object') {
        prune(value.playerResponse, depth + 1);
      }
      return value;
    };

    var looksLikeAdPayload = function (text) {
      for (var i = 0; i < AD_MARKERS.length; i++) {
        if (text.indexOf(AD_MARKERS[i]) !== -1) return true;
      }
      return false;
    };

    // The watch page's first player response is an inline
    // `var ytInitialPlayerResponse = {...}`. A configurable accessor catches that
    // assignment before YouTube's own scripts read the ads out of it.
    try {
      var playerResponse;
      try { playerResponse = window.ytInitialPlayerResponse; } catch (e) {}
      prune(playerResponse, 0);
      Object.defineProperty(window, 'ytInitialPlayerResponse', {
        configurable: true,
        enumerable: true,
        get: function () { return playerResponse; },
        set: function (next) { playerResponse = prune(next, 0); }
      });
    } catch (e) {}

    // Navigating inside YouTube fetches the next player response as JSON.
    var nativeParse = JSON.parse;
    JSON.parse = function parse(text, reviver) {
      var parsed = nativeParse.apply(this, arguments);
      try {
        if (typeof text === 'string' && looksLikeAdPayload(text)) prune(parsed, 0);
      } catch (e) {}
      return parsed;
    };

    if (window.Response && Response.prototype && typeof Response.prototype.json === 'function') {
      var nativeJson = Response.prototype.json;
      Response.prototype.json = function json() {
        return nativeJson.apply(this, arguments).then(function (body) {
          try { return prune(body, 0); } catch (e) { return body; }
        });
      };
    }
  } catch (e) {}
}

function applyYouTubeAdblock() {
  let hostname = '';
  try { hostname = window.location.hostname; } catch (e) { return; }
  if (!isYouTubeHost(hostname) || !isAdBlockEnabled()) return;
  // Main-world script executed at preload time, so it lands before the page's
  // own scripts and the inline player response is cleaned as it is assigned.
  const source = '(' + installYouTubeAdblock.toString() + ')();';
  try {
    const pending = webFrame.executeJavaScript(source);
    // A rejection here is not fatal for the page; never leave it unhandled.
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    return;
  } catch (e) {}
  try {
    if (contextBridge.executeInMainWorld) {
      contextBridge.executeInMainWorld({ func: installYouTubeAdblock });
    }
  } catch (e) {}
}

applyYouTubeAdblock();

const isExtensionPage = () => {
  try {
    return window.location.protocol === 'chrome-extension:';
  } catch (e) {
    return false;
  }
};

// Extension service workers cannot reach the tab bridge. Actions they queue in
// extension storage (tabs.create, windows.create, openOptionsPage) are read
// here while an extension page is open and forwarded to the main process.
const OPEN_REQUESTS_KEY = '__napture_open_requests_v1';
let openRequestsTimer = null;
function consumeOpenRequests() {
  if (typeof document !== 'undefined' && document.hidden) return;
  const code = '(function(){try{var c=window.chrome;if(!c||!c.storage||!c.storage.local)return;' +
    'var key=' + JSON.stringify(OPEN_REQUESTS_KEY) + ';' +
    'c.storage.local.get(key,function(data){var list=data&&data[key];if(!Array.isArray(list)||!list.length)return;' +
    'try{var clear={};clear[key]=[];c.storage.local.set(clear);}catch(e){}' +
    'var b=window.__naptureExtensionTabs;if(!b)return;' +
    'for(var i=0;i<list.length;i++){var req=list[i];try{' +
    'if(!req)continue;' +
    'if(req.kind==="options"&&typeof b.openOptionsPage==="function")b.openOptionsPage();' +
    'else if(req.kind==="window"&&typeof b.createWindow==="function")b.createWindow(req.payload||{});' +
    'else if(req.kind==="tab"&&typeof b.create==="function")b.create(req.payload||{});' +
    '}catch(e){}}});}catch(e){}})();';
  try { webFrame.executeJavaScript(code).catch(() => {}); } catch (e) {}
}
function startOpenRequestConsumer() {
  if (openRequestsTimer) return;
  consumeOpenRequests();
  openRequestsTimer = setInterval(consumeOpenRequests, 300);
}

// Keep in sync with napture/extension-api-shim.js and
// napture/extension-popup-preload.js. Extension pages (settings, dashboards)
// read these APIs too, and Electron leaves several of them undefined.
function installNaptureExtensionApiShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api || !api.runtime || !api.runtime.id) return false;
  try {
    if (typeof window !== 'undefined' && window) {
      const prior = window.__naptureBrowserAlias || (window.browser && window.browser !== api ? window.browser : null);
      if (prior && prior !== api) {
        try { window.__naptureBrowserAlias = prior; } catch (e) {}
        for (const key of Object.keys(api)) {
          try { prior[key] = api[key]; } catch (e) {}
        }
      }
      if (window.browser !== api) window.browser = api;
    }
  } catch (e) {}
  if (api.__naptureApiShimVersion === 7) return true;
  try { api.__naptureApiShimVersion = 7; } catch (e) {}

  const event = () => ({
    addListener() {},
    removeListener() {},
    hasListener() {
      return false;
    }
  });
  const callbackThen = (callback, value) => {
    if (typeof callback === 'function') {
      try { callback(value); } catch (e) {}
    }
    return Promise.resolve(value);
  };
  const provide = (name, value) => {
    if (api[name]) return api[name];
    try { api[name] = value; } catch (e) {}
    return api[name];
  };
  // Electron implements a few namespaces only partially; add missing members
  // without replacing the working ones.
  const ensure = (name, defaults) => {
    let target = api[name];
    if (!target) {
      try { api[name] = target = {}; } catch (e) { return null; }
    }
    if (!target) return null;
    for (const key of Object.keys(defaults)) {
      if (target[key] !== undefined) continue;
      try { target[key] = defaults[key]; } catch (e) {}
    }
    return target;
  };

  if (!api.browserAction && api.action) {
    try { api.browserAction = api.action; } catch (e) {}
  }
  ensure('extension', {
    inIncognitoContext: false,
    lastError: undefined,
    getURL(path) {
      try { return api.runtime.getURL(path); } catch (e) { return ''; }
    },
    getViews() {
      return [];
    },
    getBackgroundPage() {
      return undefined;
    },
    isAllowedFileSchemeAccess(callback) {
      return callbackThen(callback, false);
    },
    isAllowedIncognitoAccess(callback) {
      return callbackThen(callback, false);
    }
  });
  // Chrome opens the extension's options page through runtime.openOptionsPage.
  // Electron leaves it missing, so Settings buttons in extension popups and
  // pages called that throw and look dead. Route it to the main process, which
  // reads the manifest and opens the page in a Napture tab.
  const runtimeApi = api.runtime || null;
  if (runtimeApi && (!runtimeApi.openOptionsPage || runtimeApi.openOptionsPage.__naptureShim !== true)) {
    const openOptionsPage = function (callback) {
      let pending;
      try {
        const bridge = typeof window !== 'undefined' ? window.__naptureExtensionTabs : null;
        pending = bridge && typeof bridge.openOptionsPage === 'function'
          ? Promise.resolve(bridge.openOptionsPage())
          : Promise.reject(new Error('Napture extension bridge unavailable'));
      } catch (e) {
        pending = Promise.reject(e);
      }
      if (typeof callback === 'function') {
        pending.then(() => { try { callback(); } catch (e) {} }, () => { try { callback(); } catch (e) {} });
        return Promise.resolve();
      }
      return pending;
    };
    try { Object.defineProperty(openOptionsPage, '__naptureShim', { value: true }); } catch (e) {}
    try { runtimeApi.openOptionsPage = openOptionsPage; } catch (e) {}
  }
  ensure('commands', {
    getAll(callback) {
      return callbackThen(callback, []);
    },
    onCommand: event()
  });
  ensure('idle', {
    queryState(detectionIntervalInSeconds, callback) {
      const done = typeof detectionIntervalInSeconds === 'function' ? detectionIntervalInSeconds : callback;
      return callbackThen(done, 'active');
    },
    setDetectionInterval() {},
    onStateChanged: event()
  });
  ensure('offscreen', {
    createDocument(options, callback) {
      return callbackThen(callback, undefined);
    },
    closeDocument(callback) {
      return callbackThen(callback, undefined);
    },
    hasDocument(callback) {
      return callbackThen(callback, false);
    },
    Reason: {}
  });
  // Menus registered from an extension page (a popup, an options page) live in
  // their own storage key so they never fight the worker's registry; the main
  // process merges both. Mutations are queued, and every change asks the main
  // process to re-read the registry so the next right-click shows the items.
  const menus = api.contextMenus || (() => {
    try { return (api.contextMenus = {}); } catch (e) { return null; }
  })();
  if (menus && !menus.__napturePageShim) {
    try { menus.__napturePageShim = true; } catch (e) {}
    const MENU_KEY = '__napture_context_menus_page_v1';
    const menuStorage = () => (api.storage && api.storage.local && typeof api.storage.local.get === 'function')
      ? api.storage.local
      : null;
    const clickListeners = new Set();
    let seq = 0;
    let queue = Promise.resolve();

    const notifyChanged = () => {
      try {
        const bridge = window.__naptureExtensionTabs;
        if (bridge && typeof bridge.contextMenusChanged === 'function') bridge.contextMenusChanged();
      } catch (e) {}
    };
    const read = () => new Promise((resolve) => {
      const local = menuStorage();
      if (!local) return resolve([]);
      let settled = false;
      const done = (data) => {
        if (settled) return;
        settled = true;
        const value = data && data[MENU_KEY];
        resolve(Array.isArray(value) ? value.slice() : []);
      };
      try {
        const pending = local.get(MENU_KEY, done);
        if (pending && typeof pending.then === 'function') pending.then(done, () => done(null));
        setTimeout(() => done(null), 250);
      } catch (e) {
        done(null);
      }
    });
    const write = (items) => {
      const local = menuStorage();
      try {
        if (local && typeof local.set === 'function') {
          const pending = local.set({ [MENU_KEY]: items });
          if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        }
      } catch (e) {}
      notifyChanged();
    };
    // create() is synchronous in Chrome, so queue the read-modify-write and let
    // the caller keep going with the id it got back.
    const mutate = (fn) => {
      const run = queue.then(read).then((items) => {
        fn(items);
        write(items);
      }).catch(() => {});
      queue = run;
      return run;
    };
    const normalize = (details) => {
      const id = details && details.id !== undefined && details.id !== null
        ? String(details.id)
        : 'napture-page-' + (++seq) + '-' + Math.random().toString(36).slice(2, 7);
      return {
        id,
        title: details && typeof details.title === 'string' ? details.title : '',
        parentId: details && details.parentId !== undefined && details.parentId !== null ? String(details.parentId) : null,
        contexts: details && Array.isArray(details.contexts) && details.contexts.length ? details.contexts.slice() : ['page'],
        type: details && details.type ? details.type : 'normal',
        checked: !!(details && details.checked === true),
        enabled: !(details && details.enabled === false),
        visible: !(details && details.visible === false),
        documentUrlPatterns: details && Array.isArray(details.documentUrlPatterns) ? details.documentUrlPatterns.slice() : [],
        targetUrlPatterns: details && Array.isArray(details.targetUrlPatterns) ? details.targetUrlPatterns.slice() : []
      };
    };
    const withoutTree = (items, id) => {
      const doomed = [String(id)];
      for (let i = 0; i < doomed.length; i++) {
        for (const item of items) {
          if (item && String(item.parentId) === doomed[i] && doomed.indexOf(String(item.id)) === -1) {
            doomed.push(String(item.id));
          }
        }
      }
      return items.filter((item) => doomed.indexOf(String(item && item.id)) === -1);
    };
    const settle = (callback) => {
      if (typeof callback !== 'function') return;
      setTimeout(() => { try { callback(); } catch (e) {} }, 0);
    };

    menus.create = (details, callback) => {
      const item = normalize(details || {});
      mutate((items) => {
        const index = items.findIndex((entry) => String(entry.id) === item.id);
        if (index === -1) items.push(item);
        else items[index] = Object.assign({}, items[index], item);
      });
      settle(callback);
      return item.id;
    };
    menus.update = (id, props, callback) => {
      const patch = props && typeof props === 'object' ? props : {};
      mutate((items) => {
        const entry = items.find((item) => String(item.id) === String(id));
        if (!entry) return;
        for (const key of Object.keys(patch)) {
          if (key === 'id' || key === 'onclick') continue;
          entry[key] = key === 'parentId' && patch[key] !== null ? String(patch[key]) : patch[key];
        }
      });
      settle(callback);
    };
    menus.remove = (id, callback) => {
      mutate((items) => {
        const next = withoutTree(items, id);
        items.length = 0;
        for (const item of next) items.push(item);
      });
      settle(callback);
    };
    menus.removeAll = (callback) => {
      mutate((items) => { items.length = 0; });
      settle(callback);
    };
    menus.onClicked = {
      addListener(fn) { if (typeof fn === 'function') clickListeners.add(fn); },
      removeListener(fn) { clickListeners.delete(fn); },
      hasListener(fn) { return clickListeners.has(fn); },
      hasListeners() { return clickListeners.size > 0; }
    };
    // The main process dispatches clicks through chrome.runtime so a page that
    // registered a menu also sees the click while it is still open.
    try {
      const onMessage = api.runtime && api.runtime.onMessage;
      if (onMessage && typeof onMessage.addListener === 'function') {
        onMessage.addListener((message) => {
          if (!message || message.type !== '__napture_context_menu_clicked' || !message.info) return undefined;
          for (const listener of Array.from(clickListeners)) {
            try { listener(message.info, message.tab); } catch (e) {}
          }
          return undefined;
        });
      }
    } catch (e) {}
  }
  try {
    if (typeof window !== 'undefined' && window) {
      const prior = window.__naptureBrowserAlias || (window.browser && window.browser !== api ? window.browser : null);
      if (prior && prior !== api) {
        try { window.__naptureBrowserAlias = prior; } catch (e) {}
        for (const key of Object.keys(api)) {
          try { prior[key] = api[key]; } catch (e) {}
        }
      }
      if (window.browser !== api) window.browser = api;
    }
  } catch (e) {}
  return true;
}

// Keep in sync with napture/extension-popup-preload.js. Electron's
// permissions.request rejects inside Napture's views ("Could not find an active
// window"), so optional permissions the manifest declares are granted here and
// remembered in the extension's own storage.
function installNapturePermissionsShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api || !api.permissions || !api.storage || !api.storage.local ||
      !api.runtime || typeof api.runtime.getManifest !== 'function' || !api.runtime.id) {
    return false;
  }
  try {
    if (typeof window !== 'undefined' && window) {
      const prior = window.__naptureBrowserAlias || (window.browser && window.browser !== api ? window.browser : null);
      if (prior && prior !== api) {
        try { window.__naptureBrowserAlias = prior; } catch (e) {}
        for (const key of Object.keys(api)) {
          try { prior[key] = api[key]; } catch (e) {}
        }
      }
      if (window.browser !== api) window.browser = api;
    }
  } catch (e) {}
  const permissions = api.permissions;
  if (permissions.__naptureShim) return true;
  try { permissions.__naptureShim = true; } catch (e) { return false; }

  const KEY = '__napture_granted_permissions_v1';
  let manifest = {};
  try { manifest = api.runtime.getManifest() || {}; } catch (e) {}
  const required = Array.isArray(manifest.permissions) ? manifest.permissions.slice() : [];
  const optional = Array.isArray(manifest.optional_permissions) ? manifest.optional_permissions.slice() : [];
  const hosts = Array.isArray(manifest.host_permissions) ? manifest.host_permissions.slice() : [];
  const optionalHosts = Array.isArray(manifest.optional_host_permissions) ? manifest.optional_host_permissions.slice() : [];

  const readGrants = () => new Promise((resolve) => {
    let settled = false;
    const done = (data) => {
      if (settled) return;
      settled = true;
      const value = data && data[KEY];
      resolve(value && typeof value === 'object' ? {
        permissions: Array.isArray(value.permissions) ? value.permissions : [],
        origins: Array.isArray(value.origins) ? value.origins : []
      } : { permissions: [], origins: [] });
    };
    try {
      const pending = api.storage.local.get(KEY, done);
      if (pending && typeof pending.then === 'function') pending.then(done, () => done(null));
      setTimeout(() => done(null), 200);
    } catch (e) {
      done(null);
    }
  });

  const writeGrants = (grants) => {
    try {
      const pending = api.storage.local.set({ [KEY]: grants });
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (e) {}
  };

  const wanted = (details) => ({
    permissions: details && Array.isArray(details.permissions) ? details.permissions.slice() : [],
    origins: details && Array.isArray(details.origins) ? details.origins.slice() : []
  });

  // Manifest patterns such as https://*/* cover narrower requested origins
  // like https://account.proton.me/*; Chrome checks coverage, not equality.
  const parseOriginPattern = (value) => {
    const text = String(value || '').trim().toLowerCase();
    if (!text) return null;
    if (text === '<all_urls>') return { all: true };
    const match = /^([^:\/]+):\/\/([^\/]*)(\/.*)?$/.exec(text);
    if (!match) return null;
    let host = match[2];
    let port = '';
    const portMatch = /^([^\]]*):(\d+|\*)$/.exec(host);
    if (portMatch) { host = portMatch[1]; port = portMatch[2]; }
    return { all: false, scheme: match[1], host, port, path: match[3] || '/*' };
  };
  const hostCovered = (declared, requested) => {
    if (declared === '*') return true;
    if (requested === '*') return false;
    if (!declared.startsWith('*.')) {
      return !requested.startsWith('*.') && declared === requested;
    }
    const base = declared.slice(2);
    if (requested.startsWith('*.')) {
      const requestBase = requested.slice(2);
      return requestBase === base || requestBase.endsWith('.' + base);
    }
    return requested === base || requested.endsWith('.' + base);
  };
  const pathCovered = (declared, requested) => {
    if (declared === '/*' || declared === '/' || declared === '*' || declared === requested) return true;
    if (requested.indexOf('*') !== -1) return false;
    const parts = declared.split('*');
    if (parts.length === 1) return false;
    let index = 0;
    if (!declared.startsWith('*')) {
      if (!requested.startsWith(parts[0])) return false;
      index = parts[0].length;
    }
    for (let i = 1; i < parts.length; i++) {
      if (!parts[i]) continue;
      const found = requested.indexOf(parts[i], index);
      if (found === -1) return false;
      index = found + parts[i].length;
    }
    return declared.endsWith('*') || requested.endsWith(parts[parts.length - 1]);
  };
  const originCovered = (declaredValue, requestedValue) => {
    const declaredText = String(declaredValue || '').trim();
    const requestedText = String(requestedValue || '').trim();
    if (!declaredText || !requestedText) return false;
    if (declaredText === requestedText) return true;
    if (declaredText === '<all_urls>') return true;
    if (requestedText === '<all_urls>') return false;
    const declared = parseOriginPattern(declaredText);
    const requested = parseOriginPattern(requestedText);
    if (!declared || !requested) return false;
    if (declared.all) return true;
    if (requested.all) return false;
    if (declared.scheme === '*') {
      if (requested.scheme !== 'http' && requested.scheme !== 'https') return false;
    } else if (declared.scheme !== requested.scheme) return false;
    if (!hostCovered(declared.host, requested.host)) return false;
    if (declared.port && declared.port !== '*' && declared.port !== requested.port) return false;
    return pathCovered(declared.path, requested.path);
  };

  const covered = (grants, details) => {
    const want = wanted(details);
    return want.permissions.every((p) => required.indexOf(p) !== -1 || grants.permissions.indexOf(p) !== -1) &&
      want.origins.every((o) =>
        hosts.some((h) => originCovered(h, o)) ||
        grants.origins.some((g) => originCovered(g, o))
      );
  };

  const settle = (value, callback) => {
    if (typeof callback === 'function') {
      setTimeout(() => { try { callback(value); } catch (e) {} }, 0);
    }
    return Promise.resolve(value);
  };

  const nativeContains = typeof permissions.contains === 'function' ? permissions.contains.bind(permissions) : null;
  const nativeRemove = typeof permissions.remove === 'function' ? permissions.remove.bind(permissions) : null;
  const nativeGetAll = typeof permissions.getAll === 'function' ? permissions.getAll.bind(permissions) : null;

  permissions.contains = (details, callback) => {
    let nativeResult = Promise.resolve(false);
    try { if (nativeContains) nativeResult = Promise.resolve(nativeContains(details)); } catch (e) {}
    return nativeResult.catch(() => false)
      .then((ok) => (ok ? true : readGrants().then((grants) => covered(grants, details))))
      .then((ok) => settle(ok, callback));
  };

  permissions.request = (details, callback) => {
    const want = wanted(details);
    const allowed = want.permissions.every((p) => required.indexOf(p) !== -1 || optional.indexOf(p) !== -1) &&
      want.origins.every((o) =>
        hosts.some((h) => originCovered(h, o)) ||
        optionalHosts.some((h) => originCovered(h, o))
      );
    if (!allowed) return settle(false, callback);
    return readGrants().then((grants) => {
      const next = { permissions: grants.permissions.slice(), origins: grants.origins.slice() };
      want.permissions.forEach((p) => { if (next.permissions.indexOf(p) === -1) next.permissions.push(p); });
      want.origins.forEach((o) => { if (next.origins.indexOf(o) === -1) next.origins.push(o); });
      writeGrants(next);
      return true;
    }).then((ok) => settle(ok, callback));
  };

  permissions.remove = (details, callback) => {
    const want = wanted(details);
    let nativeDone = Promise.resolve(true);
    try { if (nativeRemove) nativeDone = Promise.resolve(nativeRemove(details)).catch(() => true); } catch (e) {}
    return readGrants().then((grants) => {
      writeGrants({
        permissions: grants.permissions.filter((p) => want.permissions.indexOf(p) === -1),
        origins: grants.origins.filter((o) => want.origins.indexOf(o) === -1)
      });
      return nativeDone.then(() => true);
    }).then((ok) => settle(ok, callback));
  };

  permissions.getAll = (callback) => {
    let nativeResult = Promise.resolve(null);
    try { if (nativeGetAll) nativeResult = Promise.resolve(nativeGetAll()).catch(() => null); } catch (e) {}
    return Promise.all([nativeResult, readGrants()]).then(([nativeGrants, grants]) => {
      const nativePerms = nativeGrants && Array.isArray(nativeGrants.permissions) ? nativeGrants.permissions : [];
      const nativeOrigins = nativeGrants && Array.isArray(nativeGrants.origins) ? nativeGrants.origins : [];
      return settle({
        permissions: Array.from(new Set(required.concat(nativePerms, grants.permissions))),
        origins: Array.from(new Set(hosts.concat(nativeOrigins, grants.origins)))
      }, callback);
    });
  };

  return true;
}

// chrome.privacy is missing in Electron ("Permission 'privacy' is unknown"),
// yet extensions use it to take over the browser's own autofill behaviour.
// Bitwarden's "make Bitwarden your default password manager" callout writes
// privacy.services.*.set(...) and reads the values back to tell whether it owns
// the setting, so without the API its Continue button rejected and nothing
// happened. Settings live in the extension's own storage, which the popup, the
// settings page and the worker all read, and report
// controlled_by_this_extension once set, which is what extensions check for.
function installNapturePrivacyShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api || !api.storage || !api.storage.local || typeof api.storage.local.get !== 'function') {
    return false;
  }
  let privacy = null;
  try { privacy = api.privacy || (api.privacy = {}); } catch (e) { return false; }
  if (!privacy) return false;
  try {
    if (typeof window !== 'undefined' && window) {
      const prior = window.__naptureBrowserAlias || (window.browser && window.browser !== api ? window.browser : null);
      if (prior && prior !== api) {
        try { window.__naptureBrowserAlias = prior; } catch (e) {}
        for (const key of Object.keys(api)) {
          try { prior[key] = api[key]; } catch (e) {}
        }
      }
      if (window.browser !== api) window.browser = api;
    }
  } catch (e) {}
  if (privacy.__naptureShim) return true;
  try { privacy.__naptureShim = true; } catch (e) { return false; }

  const KEY = '__napture_privacy_settings_v1';
  const local = () => (api.storage && api.storage.local && typeof api.storage.local.get === 'function')
    ? api.storage.local
    : null;
  const values = {};

  const readValues = () => new Promise((resolve) => {
    const store = local();
    if (!store) {
      resolve(values);
      return;
    }
    let settled = false;
    const done = (data) => {
      if (settled) return;
      settled = true;
      const stored = data && data[KEY];
      if (stored && typeof stored === 'object') {
        for (const name of Object.keys(stored)) values[name] = Boolean(stored[name]);
      }
      resolve(values);
    };
    try {
      const pending = store.get(KEY, done);
      if (pending && typeof pending.then === 'function') pending.then(done, () => done(null));
      if (typeof setTimeout === 'function') setTimeout(() => done(null), 200);
    } catch (e) {
      done(null);
    }
  });

  const writeValues = () => {
    const store = local();
    if (!store || typeof store.set !== 'function') return Promise.resolve();
    try {
      const pending = store.set({ [KEY]: Object.assign({}, values) });
      if (pending && typeof pending.then === 'function') {
        return pending.then(() => undefined, () => undefined);
      }
    } catch (e) {}
    return Promise.resolve();
  };

  // Extensions walk the tree (privacy.network.networkPredictionEnabled.get) and
  // only the leaves answer, so every node is a setting that also grows children
  // on demand.
  const nodes = {};
  const nodeFor = (path) => {
    if (nodes[path]) return nodes[path];
    const listeners = [];
    const notify = (value, levelOfControl) => {
      listeners.slice().forEach((fn) => {
        try { fn({ value, levelOfControl }); } catch (e) {}
      });
    };
    const setting = {
      get(details, callback) {
        const done = typeof details === 'function' ? details : callback;
        return readValues().then(() => {
          const owned = Object.prototype.hasOwnProperty.call(values, path);
          const result = {
            value: owned ? values[path] : true,
            levelOfControl: owned ? 'controlled_by_this_extension' : 'controllable_by_this_extension'
          };
          if (typeof done === 'function') {
            try { done(result); } catch (e) {}
          }
          return result;
        });
      },
      set(details, callback) {
        const next = details && typeof details === 'object' && 'value' in details
          ? Boolean(details.value)
          : true;
        values[path] = next;
        return writeValues().then(() => {
          notify(next, 'controlled_by_this_extension');
          if (typeof callback === 'function') {
            try { callback(); } catch (e) {}
          }
          return undefined;
        });
      },
      clear(details, callback) {
        const done = typeof details === 'function' ? details : callback;
        delete values[path];
        return writeValues().then(() => {
          notify(true, 'controllable_by_this_extension');
          if (typeof done === 'function') {
            try { done(); } catch (e) {}
          }
          return undefined;
        });
      },
      onChange: {
        addListener(fn) {
          if (typeof fn === 'function' && listeners.indexOf(fn) === -1) listeners.push(fn);
        },
        removeListener(fn) {
          const index = listeners.indexOf(fn);
          if (index !== -1) listeners.splice(index, 1);
        },
        hasListener(fn) {
          return listeners.indexOf(fn) !== -1;
        }
      }
    };
    const node = typeof Proxy === 'function' ? new Proxy(setting, {
      get(target, name) {
        if (typeof name !== 'string' || name === 'then') return target[name];
        if (Object.prototype.hasOwnProperty.call(target, name)) return target[name];
        return nodeFor(path + '.' + name);
      }
    }) : setting;
    nodes[path] = node;
    return node;
  };

  ['network', 'services', 'websites'].forEach((name) => {
    const node = nodeFor(name);
    try { privacy[name] = node; } catch (e) {}
  });
  if (!privacy.services) return false;

  return true;
}

// Extension pages opened in normal Napture tabs need the same chrome.tabs
// bridge as extension popup windows. Keep this installer in sync with
// napture/extension-popup-preload.js.
function installExtensionChromeShim() {
  const bridge = window.__naptureExtensionTabs;
  if (!bridge) return false;

  // Keep Electron's separate browser object in sync for scripts that already
  // captured it, while window.browser points at the latest repaired chrome.
  const syncBrowser = (source) => {
    try {
      if (!source) return;
      const targets = [window.__naptureBrowserAlias, window.browser];
      if (window.browser && window.browser !== source && !window.__naptureBrowserAlias) {
        try { window.__naptureBrowserAlias = window.browser; } catch (e) {}
      }
      for (const target of targets) {
        if (!target || target === source) continue;
        for (const key of Object.keys(source)) {
          try { target[key] = source[key]; } catch (e) {}
        }
      }
      if (window.browser !== source) window.browser = source;
    } catch (e) {}
  };

  const mark = (fn) => {
    try { Object.defineProperty(fn, '__naptureShim', { value: true }); } catch (e) {}
    return fn;
  };

  const copyMissing = (target, source) => {
    if (!source) return;
    for (const key of Object.keys(source)) {
      if (Object.prototype.hasOwnProperty.call(target, key)) continue;
      try { target[key] = source[key]; } catch (e) {}
    }
  };

  const noopEvent = () => ({
    addListener() {},
    removeListener() {},
    hasListener() {
      return false;
    }
  });
  const bridged = (method, args, callback) => {
    const promise = bridge[method].apply(bridge, args);
    if (typeof callback === 'function') promise.then(callback, () => callback(undefined));
    return promise;
  };
  const buildTabs = (source, fallback) => {
    const tabs = {
      create: mark((props, callback) => bridged('create', [props || {}], callback)),
      query: mark((query, callback) => bridged('query', [query || {}], callback)),
      update: mark((id, props, callback) => bridged('update', [id, props || {}], callback)),
      get: mark((id, callback) => bridged('get', [id], callback)),
      reload: mark((id, callback) => bridged('reload', [id], callback)),
      getCurrent: mark((callback) => bridged('getCurrent', [], callback))
    };
    // Keep the events and constants Electron did implement (onUpdated, ...),
    // including any captured before Electron replaced window.chrome.
    copyMissing(tabs, fallback);
    copyMissing(tabs, source);
    // Tab events are not forwarded by Electron's extension bridge yet; keep
    // listener registration working so password managers do not crash.
    for (const eventName of ['onActivated', 'onActiveChanged', 'onCreated', 'onUpdated', 'onRemoved',
      'onHighlighted', 'onMoved', 'onReplaced', 'onAttached', 'onDetached', 'onZoomChange']) {
      if (!tabs[eventName]) tabs[eventName] = noopEvent();
    }
    return tabs;
  };

  const buildWindows = (source, fallback) => {
    const windowArgs = (options, callback) => ({
      options: options && typeof options === 'object' ? options : {},
      callback: typeof options === 'function' ? options : callback
    });
    const windows = {
      update: mark((id, props, callback) => bridged('updateWindow', [id, props || {}], callback)),
      // Extensions open persistent popouts (Bitwarden's import page) through
      // chrome.windows.create; without it the click throws and nothing happens.
      create: mark((options, callback) => {
        const args = windowArgs(options, callback);
        return bridged('createWindow', [args.options], args.callback);
      }),
      getAll: mark((options, callback) => {
        const args = windowArgs(options, callback);
        return bridged('getAllWindows', [args.options], args.callback);
      }),
      get: mark((id, options, callback) => {
        const args = windowArgs(options, callback);
        return bridged('getWindow', [id, args.options], args.callback);
      }),
      getCurrent: mark((options, callback) => {
        const args = windowArgs(options, callback);
        return bridged('getWindow', [-2, args.options], args.callback);
      }),
      getLastFocused: mark((options, callback) => {
        const args = windowArgs(options, callback);
        return bridged('getLastFocusedWindow', [args.options], args.callback);
      })
    };
    copyMissing(windows, fallback);
    copyMissing(windows, source);
    windows.WINDOW_ID_NONE = -1;
    windows.WINDOW_ID_CURRENT = -2;
    for (const eventName of ['onFocusChanged', 'onCreated', 'onRemoved', 'onBoundsChanged']) {
      if (!windows[eventName]) {
        windows[eventName] = { addListener() {}, removeListener() {}, hasListener() { return false; } };
      }
    }
    return windows;
  };

  const ensure = () => {
    try {
      const nativeChrome = window.chrome;
      if (!nativeChrome) return false;
      const previous = window.__naptureChromeShim;
      if (previous && nativeChrome === previous &&
          previous.tabs && previous.tabs.create && previous.tabs.create.__naptureShim &&
          previous.tabs.query && previous.tabs.query.__naptureShim &&
          previous.tabs.update && previous.tabs.update.__naptureShim &&
          previous.windows && previous.windows.update &&
          previous.windows.create && previous.windows.create.__naptureShim) {
        syncBrowser(previous);
        return true;
      }

      // Keep APIs captured before Electron replaced the chrome object: runtime,
      // storage and i18n stay callable for the life of the page.
      const stable = {};
      if (previous) {
        for (const key of Object.keys(previous)) {
          try { stable[key] = previous[key]; } catch (e) {}
        }
      }
      for (const key of Object.keys(nativeChrome)) {
        try {
          const value = nativeChrome[key];
          if (value !== undefined) stable[key] = value;
        } catch (e) {}
      }

      stable.tabs = buildTabs(stable.tabs, previous && previous.tabs);
      stable.windows = buildWindows(stable.windows, previous && previous.windows);
      const runtime = stable.runtime || (stable.runtime = {});
      if (!runtime.openOptionsPage || runtime.openOptionsPage.__naptureShim !== true) {
        const openOptionsPage = function (callback) {
          let pending;
          try {
            pending = bridge && typeof bridge.openOptionsPage === 'function'
              ? Promise.resolve(bridge.openOptionsPage())
              : Promise.reject(new Error('Napture extension bridge unavailable'));
          } catch (e) {
            pending = Promise.reject(e);
          }
          if (typeof callback === 'function') {
            pending.then(() => { try { callback(); } catch (e) {} }, () => { try { callback(); } catch (e) {} });
            return Promise.resolve();
          }
          return pending;
        };
        try { Object.defineProperty(openOptionsPage, '__naptureShim', { value: true }); } catch (e) {}
        try { runtime.openOptionsPage = openOptionsPage; } catch (e) {}
      }

      try {
        Object.defineProperty(window, 'chrome', {
          configurable: true,
          enumerable: true,
          writable: true,
          value: stable
        });
      } catch (e) {
        window.chrome = stable;
      }
      window.__naptureChromeShim = stable;
      syncBrowser(stable);
      return true;
    } catch (e) {
      return false;
    }
  };

  ensure();
  try {
    if (!window.__naptureChromeTimer) {
      window.__naptureChromeTimer = setInterval(ensure, 100);
    }
    if (!window.__naptureChromeListeners) {
      window.__naptureChromeListeners = true;
      // A click that opens an extension page must see the shim, so repair right
      // before the page's own handlers run.
      for (const eventName of ['pointerdown', 'keydown', 'focus']) {
        window.addEventListener(eventName, ensure, true);
      }
    }
  } catch (e) {}
  return true;
}

if (isExtensionPage()) {
  try {
    contextBridge.exposeInMainWorld('__naptureExtensionTabs', {
      create: (props) => ipcRenderer.invoke('extensions:tabs-create', props || {}),
      update: (id, props) => ipcRenderer.invoke('extensions:tabs-update', { id, props: props || {} }),
      query: (query) => ipcRenderer.invoke('extensions:tabs-query', query || {}),
      get: (id) => ipcRenderer.invoke('extensions:tabs-get', id),
      reload: (id) => ipcRenderer.invoke('extensions:tabs-reload', id),
      getCurrent: () => ipcRenderer.invoke('extensions:tabs-get-current'),
      contextMenusChanged: () => ipcRenderer.send('extensions:context-menus-changed'),
      updateWindow: (id, props) => ipcRenderer.invoke('extensions:window-update', { id, props: props || {} }),
      createWindow: (options) => ipcRenderer.invoke('extensions:windows-create', options || {}),
      getAllWindows: (options) => ipcRenderer.invoke('extensions:windows-get-all', options || {}),
      getWindow: (id, options) => ipcRenderer.invoke('extensions:windows-get', { id, options: options || {} }),
      getLastFocusedWindow: (options) => ipcRenderer.invoke('extensions:windows-get-last-focused', options || {}),
      openOptionsPage: () => ipcRenderer.invoke('extensions:open-options-page')
    });
  } catch (e) {
    console.error('Failed to expose extension tab bridge:', e && e.message);
  }

  // Extensions such as Proton Pass bundle webextension-polyfill, which builds
  // its browser.tabs API from the chrome.tabs it sees while the page and its
  // deferred bundles initialize. contextBridge.executeInMainWorld runs after
  // those scripts, so the polyfill would capture Electron's chrome without
  // tabs.create and later menu clicks would silently fail. webFrame's script
  // runs before page scripts; install a lazily-bridged skeleton there so the
  // polyfill captures working tabs methods at init. The resolver reads the
  // context bridge at call time because it is not exposed this early yet.
  function installEarlyExtensionTabs() {
    try {
      if (window.chrome && window.chrome.tabs) {
        // Chrome's extension APIs take an optional callback. webextension-polyfill
        // (used by Proton Pass and Bitwarden) always calls them callback-style and
        // ignores the return value, so callbacks must fire or every awaited tabs
        // and windows call hangs and looks like a dead button.
        const callBridge = (method, args, callback) => {
          const done = typeof callback === 'function' ? callback : null;
          const promise = new Promise((resolve, reject) => {
            let attempts = 0;
            const run = () => {
              const bridge = window.__naptureExtensionTabs;
              if (bridge && typeof bridge[method] === 'function') {
                try {
                  Promise.resolve(bridge[method].apply(bridge, args)).then(
                    (value) => {
                      if (done) { try { done(value); } catch (e) {} }
                      resolve(value);
                    },
                    (err) => {
                      if (done) { try { done(undefined); } catch (e) {} }
                      reject(err);
                    }
                  );
                } catch (e) {
                  if (done) { try { done(undefined); } catch (err) {} }
                  reject(e);
                }
                return;
              }
              if (++attempts > 1000) {
                if (done) { try { done(undefined); } catch (e) {} }
                reject(new Error('Napture extension bridge unavailable'));
                return;
              }
              setTimeout(run, 10);
            };
            run();
          });
          // Callback-only callers ignore the promise; keep them from throwing an
          // unhandled rejection when a bridge call fails.
          if (done) promise.catch(() => {});
          return promise;
        };
        const mark = (fn) => {
          try { Object.defineProperty(fn, '__naptureShim', { value: true }); } catch (e) {}
          return fn;
        };
        const tabs = window.chrome.tabs;
        tabs.create = mark((props, callback) => callBridge('create', [props || {}], callback));
        tabs.query = mark((query, callback) => callBridge('query', [query || {}], callback));
        tabs.update = mark((id, props, callback) => callBridge('update', [id, props || {}], callback));
        tabs.get = mark((id, callback) => callBridge('get', [id], callback));
        tabs.reload = mark((id, callback) => callBridge('reload', [id], callback));
        // Chrome returns undefined when the caller is not a tab (popup), which
        // extensions such as Bitwarden use to tell a popup apart from a tab.
        tabs.getCurrent = mark((callback) => callBridge('getCurrent', [], callback));
        const windows = window.chrome.windows || (window.chrome.windows = {});
        const windowOptions = (options) => (options && typeof options === 'object' ? options : {});
        windows.update = mark((id, props, callback) => callBridge('updateWindow', [id, props || {}], callback));
        windows.create = mark((options, callback) => callBridge('createWindow', [windowOptions(options)], callback));
        windows.getAll = mark((options, callback) => callBridge('getAllWindows', [windowOptions(options)], callback));
        windows.get = mark((id, options, callback) => callBridge('getWindow', [id, windowOptions(options)], callback));
        windows.getCurrent = mark((options, callback) => callBridge('getWindow', [-2, windowOptions(options)], callback));
        windows.getLastFocused = mark((options, callback) => callBridge('getLastFocusedWindow', [windowOptions(options)], callback));
        windows.WINDOW_ID_NONE = -1;
        windows.WINDOW_ID_CURRENT = -2;
        for (const eventName of ['onFocusChanged', 'onCreated', 'onRemoved', 'onBoundsChanged']) {
          if (!windows[eventName]) windows[eventName] = { addListener() {}, removeListener() {}, hasListener() { return false; } };
        }
        const runtime = window.chrome.runtime || (window.chrome.runtime = {});
        if (typeof runtime.openOptionsPage !== 'function' || !runtime.openOptionsPage.__naptureShim) {
          runtime.openOptionsPage = mark((callback) => callBridge('openOptionsPage', [], callback));
        }
      }
      // Electron exposes a separate `browser` object with missing APIs. Mirror
      // chrome onto it and alias it before page scripts run so
      // webextension-polyfill builds from the complete chrome object.
      try {
        if (window.chrome) {
          if (window.browser && window.browser !== window.chrome) {
            for (const key of Object.keys(window.chrome)) {
              try { window.browser[key] = window.chrome[key]; } catch (e) {}
            }
          }
          window.browser = window.chrome;
        }
      } catch (e) {}
    } catch (e) {}
  }

  try {
    webFrame.executeJavaScript('(' + installEarlyExtensionTabs.toString() + ')();').catch(() => {});
  } catch (e) {}
  try {
    if (contextBridge.executeInMainWorld) {
      contextBridge.executeInMainWorld({ func: installExtensionChromeShim });
      contextBridge.executeInMainWorld({ func: installNapturePermissionsShim });
      contextBridge.executeInMainWorld({ func: installNapturePrivacyShim });
      contextBridge.executeInMainWorld({ func: installNaptureExtensionApiShim });
    }
  } catch (e) {
    console.error('Failed to install extension chrome shim:', e && e.message);
  }

  // Electron swaps window.chrome while an extension starts; re-apply the
  // permission shim so the patched methods stay on the live object.
  const refreshPermissionsShim = () => {
    // Re-patching only matters while the extension page can run; background
    // tabs do not need three script injections every two seconds.
    if (typeof document !== 'undefined' && document.hidden) return;
    try {
      if (contextBridge.executeInMainWorld) {
        contextBridge.executeInMainWorld({ func: installNapturePermissionsShim });
        contextBridge.executeInMainWorld({ func: installNapturePrivacyShim });
        contextBridge.executeInMainWorld({ func: installNaptureExtensionApiShim });
      }
    } catch (e) {}
  };
  setTimeout(refreshPermissionsShim, 400);
  setInterval(refreshPermissionsShim, 2000);
  try { startOpenRequestConsumer(); } catch (e) {}
}

const isInternalPage = () => {
  try {
    const proto = window.location.protocol;
    // A local file is untrusted content (a downloaded page, an attachment); it
    // must not get the bridge that can drive the browser, the updater and the
    // shell. Only documents Napture itself serves are privileged.
    if (proto === 'napture:') return true;
    return false;
  } catch (e) {
    return false;
  }
};

async function getDrmStatus() {
  const status = { version: null, source: null, disabled: false, pending: false, error: null };
  try {
    const base = await ipcRenderer.invoke('get-widevine-status');
    if (base && typeof base === 'object') Object.assign(status, base);
  } catch (err) {
    status.error = (err && err.message) || 'Widevine status unavailable';
  }

  if (typeof navigator === 'undefined' || typeof navigator.requestMediaKeySystemAccess !== 'function') {
    status.eme = { supported: false, error: 'Encrypted Media Extensions are unavailable' };
    return status;
  }

  try {
    const access = await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
      initDataTypes: ['cenc'],
      audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }]
    }]);
    status.eme = {
      supported: !!access,
      keySystem: (access && access.keySystem) || 'com.widevine.alpha'
    };
  } catch (err) {
    status.eme = { supported: false, error: (err && err.name) || 'NotSupportedError' };
  }
  return status;
}

// Internal pages share the browser-chrome bridge so settings, history,
// downloads and containers keep working in tabs. Keep this surface in sync with
// napture/preload.js — except for the one-shot update-restart marker, which only
// the browser window itself may consume.
if (isInternalPage()) {
  try {
    contextBridge.exposeInMainWorld('naptureAPI', {
      // Renderer to Main Process calls
      createTab: (tabId, url, options) => ipcRenderer.send('create-tab', {
        tabId,
        url,
        defer: !!(options && options.defer),
        title: options && options.title,
        containerId: options && options.containerId,
        activate: !!(options && options.activate)
      }),
      switchTab: (payload) => ipcRenderer.send('switch-tab', payload),
      toggleMuteTab: (tabId) => ipcRenderer.send('toggle-mute-tab', tabId),
      closeTab: (tabId) => ipcRenderer.send('close-tab', tabId),
      navigate: (url) => ipcRenderer.send('navigate', url),
      goBack: () => ipcRenderer.send('go-back'),
      goForward: () => ipcRenderer.send('go-forward'),
      reload: () => ipcRenderer.send('reload'),
      windowMinimize: () => ipcRenderer.send('window-minimize'),
      windowMaximize: () => ipcRenderer.send('window-maximize'),
      windowClose: () => ipcRenderer.send('window-close'),
      resizeViewContents: (bounds) => ipcRenderer.send('resize-view-contents', bounds),
      setDraggingState: (isDragging) => ipcRenderer.send('set-dragging-state', isDragging),
      setSidebarResizing: (isResizing, info) => ipcRenderer.send('set-sidebar-resizing', {
        isResizing,
        width: info && info.width,
        clientX: info && info.clientX
      }),
      setSuggestionsHeight: (height) => ipcRenderer.send('set-suggestions-height', height),
      getSuggestions: (query) => ipcRenderer.invoke('get-suggestions', query),
      updateSuggestionsOverlay: (payload) => ipcRenderer.send('update-suggestions-overlay', payload),
      selectSuggestion: (sug) => ipcRenderer.send('select-suggestion', sug),
      detachTab: (data) => ipcRenderer.send('detach-tab', data),
      adoptTabToWindow: (data) => ipcRenderer.send('adopt-tab-to-window', data),
      getTabOwner: (tabId) => ipcRenderer.invoke('get-tab-owner', { tabId }),
      getTabPreview: (tabId) => ipcRenderer.invoke('get-tab-preview', { tabId }),
      getTabOwnerByUrl: (url) => ipcRenderer.invoke('get-tab-owner-by-url', { url }),
      warmupTab: (data) => ipcRenderer.send('warmup-tab', data),
      syncPinnedTabs: (ids) => ipcRenderer.send('sync-pinned-tabs', ids),
      syncBookmarkTabs: (ids) => ipcRenderer.send('sync-bookmark-tabs', ids),
      isFlatpak: () => ipcRenderer.invoke('is-flatpak'),
      checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
      installUpdate: () => ipcRenderer.invoke('install-update'),
      cancelUpdate: () => ipcRenderer.invoke('cancel-update'),
      downloadUpdatePackage: () => ipcRenderer.invoke('download-update-package'),
      openExternal: (url) => ipcRenderer.invoke('open-external', url),
      onUpdateDownloadProgress: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('update-download-progress', subscription);
        return () => ipcRenderer.removeListener('update-download-progress', subscription);
      },
      onUpdateDownloadError: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('update-download-error', subscription);
        return () => ipcRenderer.removeListener('update-download-error', subscription);
      },
      onUpdateDownloadCancelled: (callback) => {
        const subscription = () => callback();
        ipcRenderer.on('update-download-cancelled', subscription);
        return () => ipcRenderer.removeListener('update-download-cancelled', subscription);
      },
      onUpdateDownloadState: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('update-download-state', subscription);
        return () => ipcRenderer.removeListener('update-download-state', subscription);
      },
      controlMedia: (action, value) => ipcRenderer.send('control-media', { action, value }),
      getActiveMediaInfo: () => ipcRenderer.invoke('get-active-media-info'),
      onMediaStateChanged: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('media-state-changed', subscription);
        return () => ipcRenderer.removeListener('media-state-changed', subscription);
      },
      onMediaVolumeUpdated: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('media-volume-updated', subscription);
        return () => ipcRenderer.removeListener('media-volume-updated', subscription);
      },
      startMediaVideoStream: (tabId) => ipcRenderer.send('start-media-video-stream', { tabId }),
      stopMediaVideoStream: (tabId) => ipcRenderer.send('stop-media-video-stream', { tabId }),
      onMediaVideoFrame: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('media-video-frame', subscription);
        return () => ipcRenderer.removeListener('media-video-frame', subscription);
      },

      // Main to Renderer Process subscriptions
      onSuggestionSelected: (callback) => {
        const subscription = (event, sug) => callback(sug);
        ipcRenderer.on('suggestion-selected', subscription);
        return () => ipcRenderer.removeListener('suggestion-selected', subscription);
      },
      onTabLoadingState: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('tab-loading-state', subscription);
        return () => ipcRenderer.removeListener('tab-loading-state', subscription);
      },
      onTabNavigated: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('tab-navigated', subscription);
        return () => ipcRenderer.removeListener('tab-navigated', subscription);
      },
      onTabTitleUpdated: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('tab-title-updated', subscription);
        return () => ipcRenderer.removeListener('tab-title-updated', subscription);
      },
      onTabSlept: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('tab-slept', subscription);
        return () => ipcRenderer.removeListener('tab-slept', subscription);
      },
      onTabFaviconUpdated: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('tab-favicon-updated', subscription);
        return () => ipcRenderer.removeListener('tab-favicon-updated', subscription);
      },
      onOpenUrlInNewTab: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('open-url-in-new-tab', subscription);
        return () => ipcRenderer.removeListener('open-url-in-new-tab', subscription);
      },
      onTriggerResize: (callback) => {
        const subscription = () => callback();
        ipcRenderer.on('trigger-resize', subscription);
        return () => ipcRenderer.removeListener('trigger-resize', subscription);
      },
      onWindowMaximizeState: (callback) => {
        const subscription = (event, isMaximized) => callback(isMaximized);
        ipcRenderer.on('window-maximize-state', subscription);
        return () => ipcRenderer.removeListener('window-maximize-state', subscription);
      },
      onOsWindowFocusChanged: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('os-window-focus-changed', subscription);
        return () => ipcRenderer.removeListener('os-window-focus-changed', subscription);
      },
      // Pages only care whether their window has focus; the main process now
      // also reports whether any Napture window does (issue #25).
      getOsWindowFocused: () => ipcRenderer.invoke('get-os-window-focused')
        .then((state) => (state && typeof state === 'object' ? !!state.focused : !!state)),
      isMediaTabVisible: (tabId) => ipcRenderer.invoke('is-media-tab-visible', { tabId }),
      onThemeColorUpdated: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('theme-color-updated', subscription);
        return () => ipcRenderer.removeListener('theme-color-updated', subscription);
      },
      onSystemPageThemeChanged: (callback) => {
        const subscription = (event, theme) => callback(theme);
        ipcRenderer.on('system-page-theme-changed', subscription);
        return () => ipcRenderer.removeListener('system-page-theme-changed', subscription);
      },
      onShortcutAction: (callback) => {
        const subscription = (event, action, data) => callback(action, data);
        ipcRenderer.on('shortcut-action', subscription);
        return () => ipcRenderer.removeListener('shortcut-action', subscription);
      },
      onAdoptTab: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('adopt-tab', subscription);
        return () => ipcRenderer.removeListener('adopt-tab', subscription);
      },
      onRemoveTab: (callback) => {
        const subscription = (event, tabId) => callback(tabId);
        ipcRenderer.on('remove-tab', subscription);
        return () => ipcRenderer.removeListener('remove-tab', subscription);
      },
      onTabRemoteFocus: (callback) => {
        const subscription = (event, data) => callback(data && data.tabId ? data.tabId : data);
        ipcRenderer.on('tab-remote-focus', subscription);
        return () => ipcRenderer.removeListener('tab-remote-focus', subscription);
      },
      onTabAdoptedByAnotherWindow: (callback) => {
        const subscription = (event, tabId) => callback(tabId);
        ipcRenderer.on('tab-adopted-by-another-window', subscription);
        return () => ipcRenderer.removeListener('tab-adopted-by-another-window', subscription);
      },
      zoomIn: () => ipcRenderer.send('zoom-in'),
      zoomOut: () => ipcRenderer.send('zoom-out'),
      zoomReset: () => ipcRenderer.send('zoom-reset'),
      openShortcutsWindow: () => ipcRenderer.send('open-shortcuts-window'),
      openNewWindow: () => ipcRenderer.send('open-new-window'),
      openAboutWindow: () => ipcRenderer.send('open-about-window'),
      openSettingsWindow: (options) => ipcRenderer.send('open-settings-window', options),
      onSettingsNavigate: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('settings-navigate', subscription);
        return () => ipcRenderer.removeListener('settings-navigate', subscription);
      },
      // Settings > Developer, for the in-tab settings page. Main registers these
      // channels only in unpackaged builds; packaged production and beta builds
      // never render the section, so no call below is ever made there.
      devGetState: () => ipcRenderer.invoke('dev:get-state'),
      devSeedTestData: (options) => ipcRenderer.invoke('dev:seed-test-data', options),
      devClearTestData: () => ipcRenderer.invoke('dev:clear-test-data'),
      devRunMemorySaver: () => ipcRenderer.invoke('dev:run-memory-saver'),
      devReloadChrome: () => ipcRenderer.invoke('dev:reload-chrome'),
      devToggleDevTools: () => ipcRenderer.invoke('dev:toggle-devtools'),
      devClearSwapArchive: () => ipcRenderer.invoke('dev:clear-swap-archive'),
      devOpenPath: (target) => ipcRenderer.invoke('dev:open-path', target),
      getSettings: () => ipcRenderer.invoke('get-settings'),
      getDrmStatus,
      saveSetting: (key, value) => ipcRenderer.invoke('save-setting', { key, value }),
      getContainers: () => ipcRenderer.invoke('containers:get-state'),
      createContainer: (data) => ipcRenderer.invoke('containers:create', data),
      updateContainer: (id, patch) => ipcRenderer.invoke('containers:update', { id, patch }),
      deleteContainer: (id) => ipcRenderer.invoke('containers:delete', { id }),
      setContainerSite: (url, containerId) => ipcRenderer.invoke('containers:set-site', { url, containerId }),
      clearContainerData: (id) => ipcRenderer.invoke('containers:clear-data', { id }),
      getSiteData: (containerId) => ipcRenderer.invoke('site-data:list', { containerId }),
      clearSiteData: (payload) => ipcRenderer.invoke('site-data:clear', payload),
      clearAllSiteData: (containerId) => ipcRenderer.invoke('site-data:clear-all', { containerId }),
      setSiteAdblockAllowlist: (payload) => ipcRenderer.invoke('adblock:set-site-allowlist', payload),
      setBlockAiSiteRules: (payload) => ipcRenderer.invoke('block-ai:set-site-features', payload),
      onContainersChanged: (callback) => {
        const subscription = (event, state) => callback(state);
        ipcRenderer.on('containers-changed', subscription);
        return () => ipcRenderer.removeListener('containers-changed', subscription);
      },
      onSiteDataChanged: (callback) => {
        const subscription = () => callback();
        ipcRenderer.on('site-data-changed', subscription);
        return () => ipcRenderer.removeListener('site-data-changed', subscription);
      },
      extensionsList: () => ipcRenderer.invoke('extensions:list'),
      extensionsInstall: (input) => ipcRenderer.invoke('extensions:install', input),
      extensionsRemove: (extensionId) => ipcRenderer.invoke('extensions:remove', extensionId),
      openExtensionPopup: (payload) => ipcRenderer.send('extensions:open-popup', payload),
      onExtensionsChanged: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('extensions-changed', subscription);
        return () => ipcRenderer.removeListener('extensions-changed', subscription);
      },
      saveAllSettings: (settings) => ipcRenderer.invoke('save-all-settings', settings),
      closeSecondaryWindows: () => ipcRenderer.send('close-secondary-windows'),
      onAddressBarFocused: () => ipcRenderer.send('address-bar-focused'),
      getDownloadsHistory: () => ipcRenderer.invoke('get-downloads-history'),
      getHistory: (query, limit) => ipcRenderer.invoke('get-history', query, limit),
      deleteHistoryItem: (id) => ipcRenderer.invoke('delete-history-item', id),
      deleteHistoryItems: (ids) => ipcRenderer.invoke('delete-history-items', ids),
      clearAllHistory: () => ipcRenderer.invoke('clear-all-history'),
      getRecentDownloads: () => ipcRenderer.invoke('get-recent-downloads'),
      // Starts a native drag so a downloaded file can be dropped on the
      // desktop, a file manager or a page.
      startDragDownload: (itemData) => ipcRenderer.send('start-drag-download', itemData),
      onDownloadUpdated: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('download-updated', subscription);
        return () => ipcRenderer.removeListener('download-updated', subscription);
      },
      onDownloadStarted: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('download-started', subscription);
        return () => ipcRenderer.removeListener('download-started', subscription);
      },
      onCloseAllPopups: (callback) => {
        const subscription = () => callback();
        ipcRenderer.on('close-all-popups', subscription);
        return () => ipcRenderer.removeListener('close-all-popups', subscription);
      },
      onClosePopupsKeepSecondary: (callback) => {
        const subscription = () => callback();
        ipcRenderer.on('close-popups-keep-secondary', subscription);
        return () => ipcRenderer.removeListener('close-popups-keep-secondary', subscription);
      },
      openDownloadedFile: (itemData) => ipcRenderer.send('open-downloaded-file', itemData),
      showDownloadedFileInFolder: (itemData) => ipcRenderer.send('show-downloaded-file-in-folder', itemData),
      pauseDownload: (id) => ipcRenderer.invoke('pause-download', id),
      resumeDownload: (id) => ipcRenderer.invoke('resume-download', id),
      cancelDownload: (id) => ipcRenderer.invoke('cancel-download', id),
      deleteDownloadItem: (id) => ipcRenderer.invoke('delete-download-item', id),
      clearDownloadsHistory: () => ipcRenderer.invoke('clear-downloads-history'),
      openDownloadsFolder: () => ipcRenderer.invoke('open-downloads-folder'),
      getFileIcon: (filePath) => ipcRenderer.invoke('get-file-icon', filePath),
      onOpenHistoryUrl: (callback) => {
        const subscription = (event, url) => callback(url);
        ipcRenderer.on('open-history-url', subscription);
        return () => ipcRenderer.removeListener('open-history-url', subscription);
      },
      onHtmlFullscreenState: (callback) => {
        const subscription = (event, isFullscreen) => callback(isFullscreen);
        ipcRenderer.on('html-fullscreen-state', subscription);
        return () => ipcRenderer.removeListener('html-fullscreen-state', subscription);
      },
      onSidebarResizeMove: (callback) => {
        const subscription = (event, width) => callback(width);
        ipcRenderer.on('sidebar-resize-move', subscription);
        return () => ipcRenderer.removeListener('sidebar-resize-move', subscription);
      },
      onSidebarResizeEnd: (callback) => {
        const subscription = () => callback();
        ipcRenderer.on('sidebar-resize-end', subscription);
        return () => ipcRenderer.removeListener('sidebar-resize-end', subscription);
      },
      addBookmark: (title, url, parentId, isFolder) => ipcRenderer.invoke('add-bookmark', { title, url, parentId, isFolder }),
      removeBookmark: (id) => ipcRenderer.invoke('remove-bookmark', id),
      getBookmarks: () => ipcRenderer.invoke('get-bookmarks'),
      getBookmarksTree: () => ipcRenderer.invoke('get-bookmarks-tree'),
      initEmptyBookmarksTree: () => ipcRenderer.invoke('init-empty-bookmarks-tree'),
      saveBookmarksTree: (tree) => ipcRenderer.invoke('save-bookmarks-tree', tree),
      savePinnedSites: (sites) => ipcRenderer.invoke('save-pinned-sites', sites),
      saveSession: (tabs) => ipcRenderer.invoke('save-session', tabs),
      loadSession: () => ipcRenderer.invoke('load-session'),
      selectDownloadDirectory: () => ipcRenderer.invoke('select-download-directory'),
      importBrowserData: (browser, types) => ipcRenderer.invoke('import-browser-data', browser, types),
      importBookmarksFile: (filePath) => ipcRenderer.invoke('import-bookmarks-file', filePath),
      onBrowserDataImported: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('browser-data-imported', subscription);
        return () => ipcRenderer.removeListener('browser-data-imported', subscription);
      },
      onImportProgress: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('import-progress', subscription);
        return () => ipcRenderer.removeListener('import-progress', subscription);
      },
      clearBrowsingData: (options) => ipcRenderer.invoke('clear-browsing-data', options),
      resetAllSettings: () => ipcRenderer.invoke('reset-all-settings'),
      resetAllData: () => ipcRenderer.invoke('reset-all-data'),
      deleteNapture: (confirmation) => ipcRenderer.invoke('delete-napture', confirmation),
      onResetAllCompleted: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('reset-all-completed', subscription);
        return () => ipcRenderer.removeListener('reset-all-completed', subscription);
      },
      optimizeDatabase: () => ipcRenderer.invoke('optimize-database'),
      getSystemPageTheme: () => ipcRenderer.invoke('system-page-theme'),
      isDefaultBrowser: () => ipcRenderer.invoke('is-default-browser'),
      makeDefaultBrowser: () => ipcRenderer.invoke('make-default-browser'),
      onSettingChanged: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('setting-changed', subscription);
        return () => ipcRenderer.removeListener('setting-changed', subscription);
      },
      // Napture Zero-Knowledge Sync APIs
      // Grimoire link (napture://grimoire and Settings > Grimoire).
      grimoireStatus: () => ipcRenderer.invoke('grimoire:status'),
      grimoireDiscover: () => ipcRenderer.invoke('grimoire:discover'),
      // Pairing by comparing a number: begin shows it, reveal makes the Kindle show it, confirm or cancel.
      grimoirePairBegin: (deviceId) => ipcRenderer.invoke('grimoire:pair-begin', deviceId),
      grimoirePairReveal: () => ipcRenderer.invoke('grimoire:pair-reveal'),
      grimoirePairConfirm: () => ipcRenderer.invoke('grimoire:pair-confirm'),
      grimoirePairCancel: () => ipcRenderer.invoke('grimoire:pair-cancel'),
      grimoireUnlink: (linkId) => ipcRenderer.invoke('grimoire:unlink', linkId),
      grimoireManifest: (linkId, force) => ipcRenderer.invoke('grimoire:manifest', { linkId, force }),
      grimoireThumbnail: (linkId, notebookId, revision) => ipcRenderer.invoke('grimoire:thumbnail', { linkId, notebookId, revision }),
      grimoireFolderFace: (linkId, path, version) => ipcRenderer.invoke('grimoire:folder-face', { linkId, path, version }),
      grimoirePage: (linkId, notebookId, page, layer) => ipcRenderer.invoke('grimoire:page', { linkId, notebookId, page, layer }),
      // While the page shows a Kindle, the link holds a request there that answers when its library changes.
      grimoireWatch: (linkId, on) => ipcRenderer.invoke('grimoire:watch', { linkId, on }),
      // The Kindle reports a change in its Library: the shelf reads the listing again at once.
      onGrimoireChanged: (callback) => {
        const changed = (event, data) => callback(data || {});
        ipcRenderer.on('grimoire:changed', changed);
        return () => ipcRenderer.removeListener('grimoire:changed', changed);
      },
      // Live view: the Kindle's own /live page, in a native view over the pane whose rectangle the
      // page measures (the page talks to the Kindle itself, with the session the Kindle minted).
      grimoireLivePageOpen: (linkId, rect) => ipcRenderer.invoke('grimoire:live-page-open', { linkId, rect }),
      grimoireLivePageRect: (rect) => ipcRenderer.invoke('grimoire:live-page-rect', rect),
      grimoireLivePageClose: (linkId) => ipcRenderer.invoke('grimoire:live-page-close', linkId),
      onGrimoireLivePageFailed: (done) => {
        const failed = () => done();
        ipcRenderer.on('grimoire:live-page-failed', failed);
        return () => ipcRenderer.removeListener('grimoire:live-page-failed', failed);
      },
      onGrimoireLivePageEscape: (done) => {
        const escape = () => done();
        ipcRenderer.on('grimoire:live-page-escape', escape);
        return () => ipcRenderer.removeListener('grimoire:live-page-escape', escape);
      },
      // While the Kindle asks its user whether this computer may watch, and while the streams start.
      onGrimoireLivePageState: (callback) => {
        const changed = (event, data) => callback(data || {});
        ipcRenderer.on('grimoire:live-page-state', changed);
        return () => ipcRenderer.removeListener('grimoire:live-page-state', changed);
      },
      grimoireCache: (linkId) => ipcRenderer.invoke('grimoire:cache', linkId),
      grimoireAddPdf: (linkId) => ipcRenderer.invoke('grimoire:add-pdf', linkId),
      grimoireAddPdfCancel: () => ipcRenderer.invoke('grimoire:add-pdf-cancel'),
      // A PDF was picked for the Kindle: the page says "Sending" from now, not while the picker is open.
      onGrimoirePdfPicked: (callback) => {
        const picked = (event, data) => callback(data || {});
        ipcRenderer.on('grimoire:add-pdf-picked', picked);
        return () => ipcRenderer.removeListener('grimoire:add-pdf-picked', picked);
      },
      // The Kindle asks its user about the PDF ('asking'), then takes it ('sending').
      onGrimoirePdfState: (callback) => {
        const changed = (event, data) => callback(data || {});
        ipcRenderer.on('grimoire:add-pdf-state', changed);
        return () => ipcRenderer.removeListener('grimoire:add-pdf-state', changed);
      },
      openGrimoireShelf: () => ipcRenderer.invoke('grimoire:open-shelf'),
      syncGetStatus: () => ipcRenderer.invoke('sync:get-status'),
      syncCreateLinkCode: (name) => ipcRenderer.invoke('sync:create-link-code', name),
      syncCheckLink: () => ipcRenderer.invoke('sync:check-link'),
      syncJoinLinkCode: (code, name) => ipcRenderer.invoke('sync:join-link-code', { code, name }),
      syncChooseFirstSync: (choice) => ipcRenderer.invoke('sync:choose-first-sync', choice),
      syncNow: () => ipcRenderer.invoke('sync:sync-now'),
      syncUnlink: () => ipcRenderer.invoke('sync:unlink'),
      allowCertificateError: (targetUrl) => ipcRenderer.invoke('allow-certificate-error', targetUrl),
      netwatchContinue: (targetUrl) => ipcRenderer.invoke('netwatch:continue', targetUrl),
      openNetWatchBlocklist: () => ipcRenderer.invoke('netwatch:open-blocklist'),
      getNetworkSpeed: () => ipcRenderer.invoke('network-limiter:get-speed'),
      onClosePopups: (callback) => {
        const subscription = () => callback();
        ipcRenderer.on('close-popups', subscription);
        ipcRenderer.on('close-all-popups', subscription);
        return () => {
          ipcRenderer.removeListener('close-popups', subscription);
          ipcRenderer.removeListener('close-all-popups', subscription);
        };
      },
      showTabContextMenu: (items, coords) => ipcRenderer.send('show-tab-context-menu', items, coords),
      onTabContextMenuAction: (callback) => {
        const subscription = (event, action, payload) => callback(action, payload);
        ipcRenderer.on('tab-context-menu-action', subscription);
        return () => ipcRenderer.removeListener('tab-context-menu-action', subscription);
      },
      contextMenuAction: (index) => ipcRenderer.send('context-menu-action', index),
      onContextMenuClosed: (callback) => {
        const subscription = () => callback();
        ipcRenderer.on('context-menu-closed', subscription);
        return () => ipcRenderer.removeListener('context-menu-closed', subscription);
      },
      onUpdateMenu: (callback) => {
        const subscription = (event, html, styles, x, y) => callback(html, styles, x, y);
        ipcRenderer.on('update-menu', subscription);
        return () => ipcRenderer.removeListener('update-menu', subscription);
      },
      showToolbarFolderMenu: (data) => ipcRenderer.send('show-toolbar-folder-menu', data),
      onToolbarFolderItemClicked: (callback) => {
        const subscription = (event, child) => callback(child);
        ipcRenderer.on('toolbar-folder-item-clicked', subscription);
        return () => ipcRenderer.removeListener('toolbar-folder-item-clicked', subscription);
      },
      triggerToolbarCustomize: () => ipcRenderer.invoke('trigger-toolbar-customize'),
      setToolbarCustomizing: (isCustomizing) => ipcRenderer.send('set-toolbar-customizing', isCustomizing),
      onStartToolbarCustomize: (callback) => {
        const subscription = () => callback();
        ipcRenderer.on('start-toolbar-customize', subscription);
        return () => ipcRenderer.removeListener('start-toolbar-customize', subscription);
      },
      toggleOmnibarPopup: (payload) => ipcRenderer.send('toggle-omnibar-popup', payload),
      hideOmnibarPopup: () => ipcRenderer.send('hide-omnibar-popup'),
      setOmnibarPopupHeight: (height) => ipcRenderer.send('set-omnibar-popup-height', height),
      omnibarPopupAction: (action, data) => ipcRenderer.send('omnibar-popup-action', { action, data }),
      onOmnibarPopupAction: (callback) => {
        const subscription = (event, data) => callback(data);
        ipcRenderer.on('omnibar-popup-action', subscription);
        return () => ipcRenderer.removeListener('omnibar-popup-action', subscription);
      }
    });
  } catch (e) {}
}

// Napture NetWatch page guard for web pages. It stops clicks on links to a bad
// or lookalike domain, hides embedded frames from those domains and shows a
// small notice bar, and reports a visible password form that claims a brand on
// another domain so the main process can show the warning page. Normal pages
// are not changed: the click check is a fast in-memory lookup.
// var so the early call above can reach it before this line runs.
var netwatchGuardInstalled = false;
function installNetWatchGuard() {
  if (netwatchGuardInstalled) return;
  let protocol = '';
  try { protocol = window.location.protocol; } catch (e) { return; }
  if (protocol !== 'http:' && protocol !== 'https:') return;
  if (typeof document === 'undefined') return;
  netwatchGuardInstalled = true;

  const checkUrl = (url) => {
    try {
      const result = ipcRenderer.sendSync('netwatch:check-url-sync', url);
      return result && result.suspicious ? result : null;
    } catch (e) {
      return null;
    }
  };

  const resolveHref = (raw) => {
    try {
      const parsed = new URL(raw, window.location.href);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      return parsed.href;
    } catch (e) {
      return '';
    }
  };

  // Stop a link click on a bad target before the page navigates.
  document.addEventListener('click', (event) => {
    if (!event || event.defaultPrevented) return;
    if (typeof event.button === 'number' && event.button !== 0) return;
    let anchor = null;
    try {
      const target = event.target;
      anchor = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;
    } catch (e) {
      anchor = null;
    }
    if (!anchor) return;
    const targetAttr = String(anchor.getAttribute('target') || '').toLowerCase();
    if (targetAttr && targetAttr !== '_self' && targetAttr !== '_top' && targetAttr !== '_parent') return;
    const href = resolveHref(anchor.getAttribute('href') || anchor.href || '');
    if (!href) return;
    const result = checkUrl(href);
    if (!result) return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
    else if (typeof event.stopPropagation === 'function') event.stopPropagation();
    try { ipcRenderer.send('netwatch:show-warning', { url: href, reason: result.reason }); } catch (e) {}
  }, true);

  // Embedded frames from a bad or lookalike domain are hidden and noted in a
  // small bar drawn in a closed shadow root so page CSS cannot touch it.
  const blockedFrameDomains = new Set();
  let bannerHost = null;
  let bannerMessage = null;

  const showBanner = () => {
    try {
      const root = document.documentElement || document.body;
      if (!root) return;
      if (!bannerHost || !bannerHost.isConnected) {
        bannerHost = document.createElement('div');
        bannerHost.id = 'napture-netwatch-banner';
        bannerHost.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; right: 0; z-index: 2147483647;';
        const shadow = typeof bannerHost.attachShadow === 'function'
          ? bannerHost.attachShadow({ mode: 'closed' })
          : bannerHost;
        const bar = document.createElement('div');
        bar.style.cssText = 'display:flex;align-items:center;gap:12px;padding:10px 14px;background:#2a1618;color:#ffe9e9;font:13px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;border-bottom:1px solid #6b2b31;box-shadow:0 2px 12px rgba(0,0,0,.35);';
        const text = document.createElement('div');
        text.style.cssText = 'flex:1;min-width:0;overflow-wrap:anywhere;';
        const title = document.createElement('strong');
        title.textContent = 'Napture NetWatch';
        bannerMessage = document.createElement('span');
        bannerMessage.style.cssText = 'margin-left:6px;color:#ffc9c9;';
        text.appendChild(title);
        text.appendChild(bannerMessage);
        const back = document.createElement('button');
        back.type = 'button';
        back.textContent = 'Go back to safety';
        back.style.cssText = 'flex-shrink:0;padding:5px 10px;border:1px solid #8a3a42;border-radius:8px;background:#4a2227;color:#fff;font:inherit;cursor:pointer;';
        back.addEventListener('click', () => {
          try {
            if (window.history.length > 1) window.history.back();
            else window.location.replace('napture://welcome');
          } catch (e) {}
        });
        const dismiss = document.createElement('button');
        dismiss.type = 'button';
        dismiss.textContent = 'Dismiss';
        dismiss.style.cssText = 'flex-shrink:0;padding:5px 10px;border:1px solid transparent;border-radius:8px;background:transparent;color:#ffc9c9;font:inherit;cursor:pointer;';
        dismiss.addEventListener('click', () => { try { bannerHost.remove(); } catch (e) {} });
        bar.appendChild(text);
        bar.appendChild(back);
        bar.appendChild(dismiss);
        shadow.appendChild(bar);
        root.appendChild(bannerHost);
      }
      if (bannerMessage) {
        const list = Array.from(blockedFrameDomains);
        bannerMessage.textContent = 'Blocked a dangerous embedded frame' + (list.length ? ' from ' + list.join(', ') : '') + '. This page may be a scam.';
      }
    } catch (e) {}
  };

  const hideFrame = (frame) => {
    try {
      frame.setAttribute('data-napture-netwatch-blocked', '1');
      frame.style.setProperty('display', 'none', 'important');
      frame.style.setProperty('visibility', 'hidden', 'important');
    } catch (e) {}
  };

  const scanIframes = () => {
    let frames;
    try { frames = document.querySelectorAll('iframe[src], frame[src]'); } catch (e) { return; }
    if (!frames || !frames.length) return;
    let changed = false;
    for (let i = 0; i < frames.length; i += 1) {
      const frame = frames[i];
      if (!frame || frame.getAttribute('data-napture-netwatch-blocked') === '1') continue;
      const href = resolveHref(frame.getAttribute('src') || '');
      if (!href) continue;
      const result = checkUrl(href);
      if (!result) continue;
      hideFrame(frame);
      const label = result.domain || href;
      if (label && !blockedFrameDomains.has(label)) {
        blockedFrameDomains.add(label);
        changed = true;
      }
    }
    if (changed) showBanner();
  };

  // A visible password input whose form or title names a brand is reported to
  // the main process, which decides whether to show the warning page.
  let lastReportSig = '';
  const collectFormText = (input) => {
    const parts = [];
    try {
      if (input.getAttribute) {
        for (const attr of ['placeholder', 'aria-label', 'name', 'id', 'title', 'autocomplete']) {
          const value = input.getAttribute(attr);
          if (value) parts.push(value);
        }
      }
      let form = null;
      try { form = input.closest ? input.closest('form') : null; } catch (e) { form = null; }
      if (form) {
        const text = String(form.innerText || form.textContent || '').trim();
        if (text) parts.push(text.slice(0, 2000));
      } else {
        let ancestor = input.parentElement;
        let depth = 0;
        while (ancestor && depth < 3) {
          const text = String(ancestor.innerText || ancestor.textContent || '').trim();
          if (text) parts.push(text.slice(0, 600));
          ancestor = ancestor.parentElement;
          depth += 1;
        }
      }
    } catch (e) {}
    return parts.join(' ').slice(0, 4000);
  };

  const scanPasswordClaims = () => {
    let inputs;
    try { inputs = document.querySelectorAll('input[type="password"]'); } catch (e) { return; }
    if (!inputs || !inputs.length) return;
    let text = '';
    for (let i = 0; i < inputs.length; i += 1) {
      const input = inputs[i];
      if (!input || input.disabled) continue;
      try {
        const rects = input.getClientRects ? input.getClientRects() : [];
        if (rects && rects.length === 0) continue;
      } catch (e) {}
      const part = collectFormText(input);
      if (part) text += ' ' + part;
    }
    text = text.trim();
    if (!text) return;
    const title = document.title || '';
    const sig = (window.location.href || '') + '|' + title + '|' + text;
    if (sig === lastReportSig) return;
    lastReportSig = sig;
    try {
      ipcRenderer.send('netwatch:report-page', {
        title,
        text: text.slice(0, 4000),
        hasPassword: true,
        hasBadIframe: blockedFrameDomains.size > 0
      });
    } catch (e) {}
  };

  let iframeTimer = 0;
  let claimTimer = 0;
  const scheduleScans = () => {
    if (!iframeTimer) iframeTimer = setTimeout(() => { iframeTimer = 0; scanIframes(); }, 150);
    if (!claimTimer) claimTimer = setTimeout(() => { claimTimer = 0; scanPasswordClaims(); }, 500);
  };

  const start = () => {
    scanIframes();
    scanPasswordClaims();
    try {
      if (typeof MutationObserver === 'function' && document.documentElement) {
        const observer = new MutationObserver((mutations) => {
          for (let i = 0; i < mutations.length; i += 1) {
            const mutation = mutations[i];
            if (mutation.type === 'attributes' || (mutation.addedNodes && mutation.addedNodes.length)) {
              scheduleScans();
              return;
            }
          }
        });
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['src', 'type', 'placeholder', 'aria-label']
        });
      }
    } catch (e) {}
    try { window.addEventListener('load', scheduleScans, { once: true }); } catch (e) {}
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}

// Intercept page clicks to auto-dismiss open browser popups/menus (throttled).
// Preloads run in the main frame only, so presses inside iframes are dismissed
// by the main process (before-mouse-event), which sees every frame.
let lastClickDismissTime = 0;
window.addEventListener('pointerdown', (e) => {
  if (e && e.button === 2) return; // Right-click will trigger context-menu event; do not send page-clicked to prevent race conditions!
  const now = Date.now();
  if (now - lastClickDismissTime > 200) {
    lastClickDismissTime = now;
    try { ipcRenderer.send('page-clicked'); } catch (e) {}
  }
}, { capture: true, passive: true });

// Report genuine user activity (clicks, typing, scrolling) so the main-process
// memory saver can tell an idle background tab from one the user just used.
// Passive capture listeners keep this off the input hot path, and the throttle
// keeps IPC down to at most one message per tab every few seconds.
let lastActivityReportAt = 0;
const ACTIVITY_REPORT_INTERVAL_MS = 5000;
function reportUserActivity(event) {
  // Ignore script-generated events (scrollTo, dispatched KeyboardEvent, ...).
  if (event && event.isTrusted === false) return;
  const now = Date.now();
  if (now - lastActivityReportAt < ACTIVITY_REPORT_INTERVAL_MS) return;
  lastActivityReportAt = now;
  try { ipcRenderer.send('tab-user-activity'); } catch (e) {}
}

for (const activityEvent of ['pointerdown', 'keydown', 'wheel', 'scroll', 'touchstart', 'input']) {
  window.addEventListener(activityEvent, reportUserActivity, { capture: true, passive: true });
}
window.addEventListener('focus', reportUserActivity, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) reportUserActivity();
});

// Reader mode closes itself from inside the page (exit button, Esc). Tell the
// main process so the three-dot menu label can follow.
document.addEventListener('napture-reader-mode-closed', () => {
  try { ipcRenderer.send('reader-mode-view-closed'); } catch (e) {}
});

// Text size and theme picked inside the view are browser preferences; relay
// them so the main process can store them for the next article.
document.addEventListener('napture-reader-prefs', (event) => {
  try { ipcRenderer.send('reader-mode-prefs', event && event.detail ? event.detail : null); } catch (e) {}
});

// Floating video watermark: the main process sends frames while the Active
// Widgets area cannot show its inline video. The preview is a fixed canvas
// inside the page with `pointer-events: none`, so clicks and wheel input pass
// straight through to the page. A closed shadow root keeps page CSS out.
(() => {
  if (!ipcRenderer || typeof ipcRenderer.on !== 'function') return;
  const HOST_TAG = 'napture-media-watermark';
  let visible = false;
  let hovered = false;
  let host = null;
  let canvas = null;
  let ctx = null;
  let pendingSize = null;
  let pendingFrame = null;
  let decoding = false;
  let frameToken = 0;

  function setImportant(el, prop, value) {
    if (!el || !el.style) return;
    try { el.style.setProperty(prop, value, 'important'); } catch (e) {}
  }

  function closeBitmap(bitmap) {
    if (bitmap && typeof bitmap.close === 'function') {
      try { bitmap.close(); } catch (e) {}
    }
  }

  function applyHostSize() {
    if (!host || !canvas || !pendingSize) return;
    setImportant(host, 'width', `${pendingSize.width}px`);
    setImportant(host, 'height', `${pendingSize.height}px`);
    const dpr = Math.max(1, Math.min(3, Number(window.devicePixelRatio) || 1));
    const pixelWidth = Math.max(1, Math.round(pendingSize.width * dpr));
    const pixelHeight = Math.max(1, Math.round(pendingSize.height * dpr));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
  }

  function applyHover() {
    setImportant(host, 'opacity', hovered ? '0.5' : '1');
  }

  function clearCanvas() {
    if (!ctx || !canvas) return;
    try { ctx.clearRect(0, 0, canvas.width, canvas.height); } catch (e) {}
  }

  function showHost() {
    if (!host) return;
    setImportant(host, 'display', 'block');
    try {
      if (host.hasAttribute && host.hasAttribute('popover') &&
          typeof host.showPopover === 'function' &&
          !(host.matches && host.matches(':popover-open'))) {
        host.showPopover();
      }
    } catch (e) {}
  }

  function hideHost() {
    if (!host) return;
    try {
      if (typeof host.hidePopover === 'function' && host.matches && host.matches(':popover-open')) {
        host.hidePopover();
      }
    } catch (e) {}
    setImportant(host, 'display', 'none');
  }

  function ensureHost() {
    if (!pendingSize) return false;
    if (host && host.isConnected) return true;
    host = null;
    canvas = null;
    ctx = null;
    const parent = document.body || document.documentElement;
    if (!parent || typeof document.createElement !== 'function') return false;
    try {
      const nextHost = document.createElement(HOST_TAG);
      nextHost.setAttribute('aria-hidden', 'true');
      setImportant(nextHost, 'position', 'fixed');
      setImportant(nextHost, 'inset', 'auto 16px 16px auto');
      setImportant(nextHost, 'top', 'auto');
      setImportant(nextHost, 'left', 'auto');
      setImportant(nextHost, 'right', '16px');
      setImportant(nextHost, 'bottom', '16px');
      setImportant(nextHost, 'box-sizing', 'border-box');
      setImportant(nextHost, 'width', `${pendingSize.width}px`);
      setImportant(nextHost, 'height', `${pendingSize.height}px`);
      setImportant(nextHost, 'z-index', '2147483647');
      setImportant(nextHost, 'pointer-events', 'none');
      setImportant(nextHost, 'user-select', 'none');
      setImportant(nextHost, 'display', 'block');
      setImportant(nextHost, 'margin', '0');
      setImportant(nextHost, 'padding', '0');
      setImportant(nextHost, 'border', 'none');
      setImportant(nextHost, 'background', 'transparent');
      setImportant(nextHost, 'overflow', 'hidden');
      setImportant(nextHost, 'border-radius', '10px');
      setImportant(nextHost, 'box-shadow', '0 8px 24px rgba(0, 0, 0, 0.35)');
      setImportant(nextHost, 'opacity', hovered ? '0.5' : '1');
      setImportant(nextHost, 'transition', 'opacity 0.16s ease');

      let mount = nextHost;
      if (typeof nextHost.attachShadow === 'function') {
        mount = nextHost.attachShadow({ mode: 'closed' });
      }
      const nextCanvas = document.createElement('canvas');
      setImportant(nextCanvas, 'display', 'block');
      setImportant(nextCanvas, 'width', '100%');
      setImportant(nextCanvas, 'height', '100%');
      setImportant(nextCanvas, 'pointer-events', 'none');
      setImportant(nextCanvas, 'border-radius', '10px');
      setImportant(nextCanvas, 'background', 'transparent');
      mount.appendChild(nextCanvas);
      // A manual popover lives in the top layer: site transforms, overflow,
      // and modal dialogs cannot hide or move the preview. Older engines fall
      // back to a normal fixed-position child.
      try {
        nextHost.setAttribute('popover', 'manual');
        parent.appendChild(nextHost);
      } catch (e) {
        try { parent.appendChild(nextHost); } catch (e2) {}
      }
      host = nextHost;
      canvas = nextCanvas;
      ctx = typeof nextCanvas.getContext === 'function' ? nextCanvas.getContext('2d') : null;
      applyHostSize();
      showHost();
      return true;
    } catch (e) {
      host = null;
      canvas = null;
      ctx = null;
      return false;
    }
  }

  function frameToBlob(dataUrl) {
    const comma = dataUrl.indexOf(',');
    const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    const raw = atob(base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Blob([bytes], { type: 'image/jpeg' });
  }

  function createBitmap(dataUrl) {
    if (typeof createImageBitmap === 'function' && typeof Blob === 'function' && typeof atob === 'function') {
      try {
        return createImageBitmap(frameToBlob(dataUrl));
      } catch (e) {}
    }
    return new Promise((resolve, reject) => {
      if (typeof Image !== 'function') {
        reject(new Error('No image decoder available'));
        return;
      }
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Frame decode failed'));
      img.src = dataUrl;
    });
  }

  function decodeNext() {
    if (decoding) return;
    if (!visible || !pendingFrame || !host || !ctx || !canvas) return;
    decoding = true;
    const token = frameToken;
    const dataUrl = pendingFrame;
    pendingFrame = null;
    createBitmap(dataUrl).then((bitmap) => {
      if (token !== frameToken || !visible || !host || !ctx || !canvas) {
        closeBitmap(bitmap);
        return;
      }
      try {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      } catch (e) {}
      closeBitmap(bitmap);
    }).catch(() => {}).finally(() => {
      decoding = false;
      if (visible && pendingFrame && host) decodeNext();
    });
  }

  function rememberSize(size) {
    if (!size || typeof size !== 'object') return;
    const width = Math.round(Number(size.width));
    const height = Math.round(Number(size.height));
    if (width > 0 && height > 0) pendingSize = { width, height };
  }

  function show(payload) {
    if (!payload || typeof payload !== 'object') return;
    visible = true;
    hovered = !!payload.hovered;
    rememberSize(payload.size);
    frameToken++;
    pendingFrame = null;
    const hasFrame = typeof payload.frame === 'string' && !!payload.frame;
    if (ensureHost()) {
      applyHostSize();
      applyHover();
      showHost();
      if (hasFrame) pendingFrame = payload.frame;
      else clearCanvas();
    } else if (hasFrame) {
      pendingFrame = payload.frame;
    }
    if (pendingFrame && !decoding) decodeNext();
  }

  function receiveFrame(payload) {
    if (!payload || typeof payload.frame !== 'string' || !payload.frame) return;
    const wasVisible = visible;
    visible = true;
    rememberSize(payload.size);
    pendingFrame = payload.frame;
    if (ensureHost()) {
      if (!wasVisible) showHost();
      applyHostSize();
      applyHover();
      if (!decoding) decodeNext();
    }
  }

  function hide() {
    visible = false;
    hovered = false;
    pendingSize = null;
    pendingFrame = null;
    frameToken++;
    // Keep the host and its last painted canvas alive but hidden. Switching
    // back to this tab shows the existing frame at once while the next frame
    // decodes, so the watermark does not blink.
    hideHost();
  }

  try {
    ipcRenderer.on('media-watermark-show', (event, payload) => show(payload));
    ipcRenderer.on('media-watermark-frame', (event, payload) => receiveFrame(payload));
    ipcRenderer.on('media-watermark-hover', (event, isHovered) => {
      hovered = !!isHovered;
      applyHover();
    });
    ipcRenderer.on('media-watermark-hide', () => hide());
    document.addEventListener('DOMContentLoaded', () => {
      if (!visible) return;
      if (ensureHost()) {
        applyHostSize();
        applyHover();
        if (pendingFrame && !decoding) decodeNext();
      }
    }, { once: true });
  } catch (e) {}
})();

const initScript = `
(function() {
  try {
    const uaMatch = (navigator.userAgent || '').match(/Chrome\\/([0-9]+(?:\\.[0-9]+)*)/);
    const chromeVer = uaMatch ? uaMatch[1] : '131.0.6778.86';
    const chromeMaj = chromeVer.split('.')[0] || '131';
    const isMobileUserAgent = /Mobile/i.test(navigator.userAgent || '');

    // 1. Sanitize navigator.userAgentData to remove Electron brands and supply Google Chrome
    if (typeof NavigatorUAData !== 'undefined' && NavigatorUAData.prototype) {
      try {
        Object.defineProperty(NavigatorUAData.prototype, 'mobile', {
          get: function() { return isMobileUserAgent; },
          configurable: true,
          enumerable: true
        });
      } catch(e) {}
      const cleanBrands = [
        { brand: 'Chromium', version: chromeMaj },
        { brand: 'Not_A Brand', version: '24' },
        { brand: 'Google Chrome', version: chromeMaj }
      ];
      const cleanFullVersionList = [
        { brand: 'Chromium', version: chromeVer },
        { brand: 'Not_A Brand', version: '24.0.0.0' },
        { brand: 'Google Chrome', version: chromeVer }
      ];

      try {
        Object.defineProperty(NavigatorUAData.prototype, 'brands', {
          get: function() { return cleanBrands; },
          configurable: true,
          enumerable: true
        });
      } catch(e) {}

      if (navigator.userAgentData) {
        const originalGetHighEntropyValues = navigator.userAgentData.getHighEntropyValues;
        if (typeof originalGetHighEntropyValues === 'function') {
          navigator.userAgentData.getHighEntropyValues = function(hints) {
            return originalGetHighEntropyValues.call(this, hints).then(res => {
              if (res) {
                res.brands = cleanBrands;
                if (res.fullVersionList) {
                  res.fullVersionList = cleanFullVersionList;
                }
                if (res.uaFullVersion) {
                  res.uaFullVersion = chromeVer;
                }
              }
              return res;
            });
          };
        }
      }
    }

    // 2. Add standard Google Chrome window.chrome properties (csi, loadTimes, app)
    if (!window.chrome) {
      window.chrome = {};
    }
    if (!window.chrome.app) {
      window.chrome.app = {
        isInstalled: false,
        InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
        RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
        getDetails: function() { return null; },
        getIsInstalled: function() { return false; },
        installState: function(cb) { if (cb) cb('not_installed'); },
        runningState: function() { return 'cannot_run'; }
      };
    }
    if (!window.chrome.csi) {
      window.chrome.csi = function() {
        return {
          onloadT: Date.now(),
          pageT: (performance.now() || 0),
          startE: Date.now() - 100,
          tran: 15
        };
      };
    }
    if (!window.chrome.loadTimes) {
      window.chrome.loadTimes = function() {
        return {
          commitLoadTime: Date.now() / 1000,
          connectionInfo: 'http/1.1',
          finishDocumentLoadTime: Date.now() / 1000,
          finishLoadTime: Date.now() / 1000,
          firstPaintAfterLoadTime: 0,
          firstPaintTime: Date.now() / 1000,
          navigationType: 'Other',
          npnNegotiatedProtocol: 'unknown',
          requestTime: (Date.now() - 100) / 1000,
          startLoadTime: (Date.now() - 100) / 1000,
          wasAlternateProtocolAvailable: false,
          wasFetchedViaSpdy: false,
          wasNpnNegotiated: false
        };
      };
    }

    // 3. Remove navigator.webdriver automation flag if present and sanitize vendor
    if (Object.getOwnPropertyDescriptor(Navigator.prototype, 'webdriver')) {
      try {
        Object.defineProperty(Navigator.prototype, 'webdriver', {
          get: () => undefined,
          configurable: true
        });
      } catch(e) {}
    }
    try {
      Object.defineProperty(Navigator.prototype, 'vendor', {
        get: () => 'Google Inc.',
        configurable: true
      });
    } catch(e) {}
  } catch (e) {}
})();
`;

try {
  webFrame.executeJavaScriptInIsolatedWorld(0, [{ code: initScript }]);
} catch (e) {}
