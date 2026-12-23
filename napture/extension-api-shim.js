// Chrome extension API shim for service workers.
//
// Electron builds only a subset of Chromium's extension APIs. Permissions it
// does not implement (webNavigation, contextMenus, notifications, privacy and
// sidePanel today) are reported as "unknown" on load and the matching API
// object is undefined in the extension's JavaScript context. Extensions that
// touch one of those APIs at the top of their service worker never register:
// Bitwarden, for example, reads chrome.webNavigation.onCommitted while its
// background script initializes, so Chromium aborts the registration and the
// extension stays dead even though loadExtension() resolves.
//
// Electron offers no preload hook for extension service workers, but Napture
// owns the unpacked copy on disk, so extensions.js prepends SHIM_SOURCE to the
// worker script. The objects below keep feature detection and listener setup
// working without claiming capabilities the browser does not have: listeners
// never fire and the calls resolve as no-ops. Extension features that depend
// on these APIs (right-click menus, notifications, the side panel) remain
// unavailable until Electron implements them.
//
// Keep SHIM_SOURCE self-contained: it is copied verbatim into the extension.

'use strict';

const SHIM_MARKER = '/* napture-extension-api-shim:v11 */';

function installExtensionApiShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api) return;

  const event = () => ({
    addListener() {},
    removeListener() {},
    hasListener() {
      return false;
    }
  });

  // Never replace an API Electron did implement.
  const provide = (name, value) => {
    if (api[name]) return api[name];
    try {
      api[name] = value;
    } catch (e) {}
    return api[name];
  };

  // Electron implements a few namespaces only partially (chrome.extension,
  // chrome.windows in some contexts). Add the missing members without
  // replacing the working ones.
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

  const callbackThen = (callback, value, returned) => {
    if (typeof callback === 'function') callback(value);
    return Promise.resolve(returned === undefined ? value : returned);
  };

  // The worker has no IPC bridge to the main process. Actions that must open a
  // Napture tab or window are queued in the extension's own storage; the
  // extension popup or an open extension page reads the queue and forwards it
  // to the tab bridge.
  const queueOpenRequest = (kind, payload, callback) => {
    const KEY = '__napture_open_requests_v1';
    const finish = (result) => {
      if (typeof callback === 'function') {
        try { callback(result); } catch (e) {}
      }
      return Promise.resolve(result);
    };
    try {
      const storageLocal = api.storage && api.storage.local;
      if (!storageLocal || typeof storageLocal.get !== 'function' || typeof storageLocal.set !== 'function') {
        return finish(undefined);
      }
      storageLocal.get(KEY, function (data) {
        try {
          const list = data && Array.isArray(data[KEY]) ? data[KEY].slice() : [];
          list.push({ kind, payload: payload || {}, at: Date.now() });
          const written = storageLocal.set({ [KEY]: list });
          if (written && typeof written.catch === 'function') written.catch(() => {});
        } catch (e) {}
        finish(undefined);
      });
      return Promise.resolve(undefined);
    } catch (e) {
      return finish(undefined);
    }
  };
  if (api.runtime && typeof api.runtime.openOptionsPage !== 'function') {
    try {
      api.runtime.openOptionsPage = function (callback) {
        return queueOpenRequest('options', {}, callback);
      };
    } catch (e) {}
  }

  provide('webNavigation', {
    onBeforeNavigate: event(),
    onCommitted: event(),
    onCompleted: event(),
    onDOMContentLoaded: event(),
    onErrorOccurred: event(),
    onCreatedNavigationTarget: event(),
    onReferenceFragmentUpdated: event(),
    onHistoryStateUpdated: event(),
    onTabReplaced: event(),
    getFrame(details, callback) {
      return callbackThen(callback, null);
    },
    getAllFrames(details, callback) {
      return callbackThen(callback, []);
    }
  });

  provide('contextMenus', {
    create(details, callback) {
      const id = 'napture-' + Math.random().toString(36).slice(2);
      if (typeof callback === 'function') callback();
      return id;
    },
    update(id, details, callback) {
      if (typeof callback === 'function') callback();
    },
    remove(id, callback) {
      if (typeof callback === 'function') callback();
    },
    removeAll(callback) {
      if (typeof callback === 'function') callback();
    },
    onClicked: event()
  });

  provide('notifications', {
    create(id, options, callback) {
      const notificationId = typeof id === 'string'
        ? id
        : 'napture-' + Math.random().toString(36).slice(2);
      const done = typeof options === 'function' ? options : callback;
      if (typeof done === 'function') done(notificationId);
      return Promise.resolve(notificationId);
    },
    update(id, options, callback) {
      if (typeof callback === 'function') callback(true);
      return Promise.resolve(true);
    },
    clear(id, callback) {
      if (typeof callback === 'function') callback(true);
      return Promise.resolve(true);
    },
    getAll(callback) {
      return callbackThen(callback, {});
    },
    getPermissionLevel(callback) {
      return callbackThen(callback, 'denied');
    },
    onClicked: event(),
    onButtonClicked: event(),
    onClosed: event()
  });

  // chrome.privacy is installed by installNapturePrivacyShim below. It keeps
  // the settings in the extension's storage and reports them as controlled by
  // the extension once written, which is how extensions detect that they own
  // the browser's built-in autofill settings.

  provide('sidePanel', {
    setPanelBehavior(options, callback) {
      return callbackThen(callback, undefined);
    },
    getPanelBehavior(callback) {
      return callbackThen(callback, { openPanelOnActionClick: false });
    },
    setOptions(options, callback) {
      return callbackThen(callback, undefined);
    },
    getOptions(details, callback) {
      return callbackThen(callback, {});
    },
    open(options, callback) {
      return callbackThen(callback, undefined);
    },
    close(options, callback) {
      return callbackThen(callback, undefined);
    }
  });

  // MV2 extensions and some MV3 bundles still read chrome.browserAction.
  if (!api.browserAction && api.action) {
    try { api.browserAction = api.action; } catch (e) {}
  }

  // Dark Reader and other extensions probe these at startup and abort their
  // background script when chrome.extension is missing.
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

  // uBlock Origin Lite reads chrome.commands.onCommand while it starts.
  ensure('commands', {
    getAll(callback) {
      return callbackThen(callback, []);
    },
    onCommand: event()
  });

  // Bitwarden and 1Password watch chrome.idle to lock their vaults.
  ensure('idle', {
    queryState(detectionIntervalInSeconds, callback) {
      const done = typeof detectionIntervalInSeconds === 'function' ? detectionIntervalInSeconds : callback;
      return callbackThen(done, 'active');
    },
    setDetectionInterval() {},
    onStateChanged: event()
  });

  // Clipboard and DOM work that Chromium would run in an offscreen document has
  // no Electron equivalent; keep calls callable so extensions do not stall.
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

  // 1Password reads windows.WINDOW_ID_NONE and LastPass registers
  // windows.onFocusChanged during startup, before any data is available, so
  // the constants and event stubs must exist synchronously.
  ensure('windows', {
    WINDOW_ID_NONE: -1,
    WINDOW_ID_CURRENT: -2,
    onFocusChanged: event(),
    onCreated: event(),
    onRemoved: event(),
    onBoundsChanged: event()
  });

  // Electron 46 exposes a separate `browser` global that misses every API
  // installed above. LastPass reads browser.windows.onFocusChanged while its
  // worker starts, so mirror the shimmed chrome object onto browser.
  try {
    const root = typeof globalThis !== 'undefined' ? globalThis : null;
    if (root) {
      if (!root.browser) root.browser = api;
      else if (root.browser !== api) {
        for (const key of Object.keys(api)) {
          try { root.browser[key] = api[key]; } catch (e) {}
        }
      }
    }
  } catch (e) {}
}

// chrome.windows does not exist in Electron at all, and password managers use
// it on startup (1Password reads windows.WINDOW_ID_NONE, LastPass registers
// windows.onFocusChanged). The worker cannot reach Napture's window bridge, so
// windows are derived from the live tab list Electron reports; the snapshot an
// extension popup publishes is only a fallback.
function installNaptureWindowsShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api || !api.runtime || !api.runtime.id) return false;
  let windows = api.windows;
  if (!windows) {
    try { api.windows = windows = {}; } catch (e) { return false; }
    if (!windows) return false;
  }
  try {
    const root = typeof globalThis !== 'undefined' ? globalThis : null;
    if (root) {
      if (!root.browser) root.browser = api;
      else if (root.browser !== api) {
        for (const key of Object.keys(api)) {
          try { root.browser[key] = api[key]; } catch (e) {}
        }
      }
    }
  } catch (e) {}
  if (windows.__naptureShimVersion === 10) return true;

  const storageLocal = api.storage && api.storage.local;
  if (!storageLocal || typeof storageLocal.get !== 'function') return false;

  // Read the manifest once, before extension code can change the API, and use
  // the same rules as the popup bridge for what this extension may see.
  const manifest = (() => {
    try { return api.runtime && typeof api.runtime.getManifest === 'function' ? (api.runtime.getManifest() || {}) : {}; } catch (e) { return {}; }
  })();
  const stringList = (value) => (Array.isArray(value) ? value.filter((entry) => typeof entry === 'string' && entry.length > 0) : []);
  const permissions = stringList(manifest.permissions);
  const hostPermissions = stringList(manifest.host_permissions);
  const patterns = [];
  for (const entry of permissions.concat(hostPermissions)) {
    if (entry !== '<all_urls>' && entry.indexOf('://') === -1) continue;
    if (patterns.indexOf(entry) === -1) patterns.push(entry);
  }
  const extensionId = api.runtime && typeof api.runtime.id === 'string' ? api.runtime.id : '';
  const access = {
    extensionId,
    canSeeAllTabs: permissions.indexOf('tabs') !== -1,
    patterns
  };
  const parseUrl = (rawUrl) => {
    if (typeof rawUrl !== 'string' || !rawUrl) return null;
    try {
      if (typeof URL === 'function') {
        const parsed = new URL(rawUrl);
        return { protocol: parsed.protocol, hostname: parsed.hostname, pathname: parsed.pathname, search: parsed.search };
      }
    } catch (e) {
      return null;
    }
    const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?/i.exec(rawUrl);
    if (!match) return null;
    let host = match[2];
    const at = host.lastIndexOf('@');
    if (at !== -1) host = host.slice(at + 1);
    host = host.replace(/:\d+$/, '').toLowerCase();
    return {
      protocol: match[1].toLowerCase() + ':',
      hostname: host,
      pathname: match[3] || '/',
      search: match[4] || ''
    };
  };
  const isOwnExtensionUrl = (rawUrl) => {
    if (!extensionId) return false;
    const parsed = parseUrl(rawUrl);
    return !!parsed && parsed.protocol === 'chrome-extension:' && parsed.hostname === extensionId;
  };
  const matchesPattern = (pattern, rawUrl) => {
    if (typeof pattern !== 'string' || !pattern) return false;
    if (pattern === '<all_urls>') {
      const parsed = parseUrl(rawUrl);
      return !!parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:');
    }
    const parts = /^(\*|https?|wss?|file|ftp|chrome-extension):\/\/([^/]*)(\/.*)?$/i.exec(pattern);
    if (!parts) return false;
    const parsed = parseUrl(rawUrl);
    if (!parsed) return false;
    const scheme = parts[1].toLowerCase();
    if (scheme === '*') {
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    } else if (parsed.protocol.replace(':', '').toLowerCase() !== scheme) {
      return false;
    }
    const host = parts[2].toLowerCase();
    const urlHost = parsed.hostname.toLowerCase();
    if (!urlHost) return false;
    if (host !== '*') {
      if (host.startsWith('*.')) {
        const base = host.slice(2);
        if (urlHost !== base && !urlHost.endsWith('.' + base)) return false;
      } else if (urlHost !== host) {
        return false;
      }
    }
    const path = parts[3] || '/*';
    const pathSource = path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    try {
      return new RegExp('^' + pathSource + '$').test(parsed.pathname + parsed.search);
    } catch (e) {
      return false;
    }
  };
  const canSeeTabUrl = (url) => {
    if (access.canSeeAllTabs) return true;
    if (isOwnExtensionUrl(url)) return true;
    return access.patterns.some((pattern) => matchesPattern(pattern, url));
  };
  const tabForAccess = (tab) => {
    if (!tab || typeof tab !== 'object') return tab;
    if (canSeeTabUrl(tab.url)) return tab;
    return Object.assign({}, tab, { url: '', title: '' });
  };
  const tabsForAccess = (tabs) => (Array.isArray(tabs) ? tabs : []).map(tabForAccess);

  const KEY = '__napture_tabs_snapshot_v1';
  // Same bound as the chrome.tabs shim: a snapshot left behind by an earlier
  // session describes tabs that are gone.
  const SNAPSHOT_MAX_AGE_MS = 5 * 60 * 1000;
  const freshSnapshot = (value) => {
    if (!value || typeof value !== 'object') return null;
    const updatedAt = Number(value.updatedAt);
    if (Number.isFinite(updatedAt) && updatedAt > 0 && Date.now() - updatedAt > SNAPSHOT_MAX_AGE_MS) return null;
    return value;
  };
  let cachedSnapshot = null;
  const readSnapshot = () => new Promise((resolve) => {
    let settled = false;
    const done = (data) => {
      if (settled) return;
      settled = true;
      const value = freshSnapshot(data && data[KEY]);
      if (value) cachedSnapshot = value;
      resolve(value || freshSnapshot(cachedSnapshot));
    };
    try {
      const pending = storageLocal.get(KEY, done);
      if (pending && typeof pending.then === 'function') pending.then(done, () => done(null));
      if (typeof setTimeout === 'function') setTimeout(() => done(null), 250);
    } catch (e) {
      done(null);
    }
  });
  const waitSnapshot = (deadline) => readSnapshot().then((snap) => {
    if (snap || typeof setTimeout !== 'function' || Date.now() >= deadline) return snap || { tabs: [] };
    return new Promise((resolve) => setTimeout(resolve, 100)).then(() => waitSnapshot(deadline));
  });

  // Electron reports every Napture tab (they are WebContentsViews) with its
  // window id and active flag, and unlike the popup snapshot it is always
  // current. Password managers read windows as soon as their worker starts -
  // which is the moment after a restart when no popup has published anything.
  const apiTabs = api.tabs || null;
  const nativeTabQuery = apiTabs && typeof apiTabs.__naptureNativeQuery === 'function'
    ? apiTabs.__naptureNativeQuery
    : (apiTabs && typeof apiTabs.query === 'function' ? apiTabs.query.bind(apiTabs) : null);
  const isWebTab = (tab) => /^(https?|file|ftp):/i.test(String((tab && tab.url) || ''));
  const liveState = () => new Promise((resolve) => {
    if (typeof nativeTabQuery !== 'function') { resolve(null); return; }
    try {
      Promise.resolve(nativeTabQuery({})).then((tabs) => {
        const pages = (Array.isArray(tabs) ? tabs : []).filter(isWebTab);
        if (!pages.length) { resolve(null); return; }
        const active = pages.find((tab) => tab && tab.active) || pages[0];
        resolve({ windowId: active.windowId, updatedAt: Date.now(), tabs: pages });
      }, () => resolve(null));
    } catch (e) {
      resolve(null);
    }
  });
  const readState = () => liveState().then((live) => live || waitSnapshot(Date.now() + 1500));

  const buildWindows = (snap, populate) => {
    const tabs = snap && Array.isArray(snap.tabs) ? snap.tabs : [];
    const byWindow = new Map();
    if (snap && snap.windowId !== null && snap.windowId !== undefined) byWindow.set(snap.windowId, []);
    for (const tab of tabs) {
      const id = tab.windowId === undefined ? -1 : tab.windowId;
      if (!byWindow.has(id)) byWindow.set(id, []);
      byWindow.get(id).push(tab);
    }
    if (!byWindow.size) byWindow.set(-1, []);
    const focusedId = snap && snap.windowId !== null && snap.windowId !== undefined
      ? snap.windowId
      : byWindow.keys().next().value;
    return Array.from(byWindow.entries()).map(([id, windowTabs]) => {
      const win = {
        id,
        focused: id === focusedId,
        alwaysOnTop: false,
        incognito: false,
        type: 'normal',
        state: 'normal',
        left: 0,
        top: 0,
        width: 0,
        height: 0
      };
      if (populate) win.tabs = tabsForAccess(windowTabs);
      return win;
    });
  };

  const settle = (value, callback) => {
    if (typeof callback === 'function' && typeof setTimeout === 'function') {
      setTimeout(() => { try { callback(value); } catch (e) {} }, 0);
    }
    return Promise.resolve(value);
  };
  const finish = (value, args) => {
    const callback = Array.prototype.slice.call(args).reverse().find((arg) => typeof arg === 'function');
    return settle(value, callback);
  };

  windows.getAll = function () {
    const options = arguments[0] && typeof arguments[0] === 'object' ? arguments[0] : {};
    return readState()
      .then((snap) => buildWindows(snap, options.populate))
      .then((list) => finish(list, arguments));
  };
  windows.getCurrent = function () {
    const options = arguments[0] && typeof arguments[0] === 'object' ? arguments[0] : {};
    return readState()
      .then((snap) => {
        const list = buildWindows(snap, options.populate);
        return list.find((win) => win.focused) || list[0];
      })
      .then((win) => finish(win, arguments));
  };
  windows.getLastFocused = windows.getCurrent;
  windows.create = function (options) {
    const args = arguments;
    const request = options && typeof options === 'object' ? options : {};
    const url = typeof request.url === 'string' ? request.url : '';
    const tab = url ? {
      id: -1,
      windowId: -1,
      index: 0,
      active: true,
      highlighted: true,
      selected: true,
      pinned: false,
      incognito: false,
      url,
      title: '',
      status: 'complete',
      audible: false,
      mutedInfo: { muted: false },
      discarded: false,
      autoDiscardable: true,
      groupId: -1
    } : null;
    const created = {
      id: -1,
      focused: true,
      alwaysOnTop: false,
      incognito: false,
      type: request.type || 'normal',
      state: 'normal',
      left: request.left || 0,
      top: request.top || 0,
      width: request.width || 0,
      height: request.height || 0
    };
    if (tab) created.tabs = [tab];
    const callback = Array.prototype.slice.call(args).reverse().find((arg) => typeof arg === 'function');
    try {
      if (storageLocal && typeof storageLocal.get === 'function' && typeof storageLocal.set === 'function') {
        storageLocal.get('__napture_open_requests_v1', function (data) {
          try {
            const key = '__napture_open_requests_v1';
            const list = data && Array.isArray(data[key]) ? data[key].slice() : [];
            list.push({ kind: 'window', payload: request, at: Date.now() });
            const written = storageLocal.set({ [key]: list });
            if (written && typeof written.catch === 'function') written.catch(() => {});
          } catch (e) {}
          finish(created, args);
        });
        return Promise.resolve(created);
      }
    } catch (e) {}
    return finish(created, args);
  };
  windows.get = function (id) {
    const options = arguments[1] && typeof arguments[1] === 'object' ? arguments[1] : {};
    const args = arguments;
    return readState().then((snap) => {
      const list = buildWindows(snap, options.populate);
      if (id === -2) return list.find((win) => win.focused) || list[0];
      return list.find((win) => win.id === id) || list[0];
    }).then((win) => finish(win, args));
  };
  for (const name of ['onFocusChanged', 'onCreated', 'onRemoved', 'onBoundsChanged']) {
    if (!windows[name]) {
      windows[name] = { addListener() {}, removeListener() {}, hasListener() { return false; } };
    }
  }
  windows.WINDOW_ID_NONE = -1;
  windows.WINDOW_ID_CURRENT = -2;

  // Password managers refresh their popup and toolbar state when the focused
  // window changes, and Electron reports no focus changes for Napture's
  // windows. Follow the window that owns the active tab and announce each
  // change the way Chrome does, including losing focus when no page is open.
  const focusListeners = [];
  const focusEvent = {
    addListener(fn) { if (typeof fn === 'function' && focusListeners.indexOf(fn) === -1) focusListeners.push(fn); },
    removeListener(fn) {
      const index = focusListeners.indexOf(fn);
      if (index !== -1) focusListeners.splice(index, 1);
    },
    hasListener(fn) { return focusListeners.indexOf(fn) !== -1; },
    hasListeners() { return focusListeners.length > 0; },
    __naptureEmit(args) {
      focusListeners.slice().forEach((fn) => {
        try { fn.apply(null, args); } catch (e) {}
      });
    }
  };
  const nativeFocusEvent = windows.onFocusChanged;
  try { windows.onFocusChanged = focusEvent; } catch (e) {}
  if (nativeFocusEvent && nativeFocusEvent !== focusEvent && typeof nativeFocusEvent.addListener === 'function') {
    try {
      nativeFocusEvent.addListener(function () { focusEvent.__naptureEmit(Array.prototype.slice.call(arguments)); });
    } catch (e) {}
  }
  let focusedWindowId = null;
  let focusPolling = false;
  const pollFocus = () => {
    // Nothing can focus or unfocus while the page is hidden, so stop asking
    // the browser until it is visible again (background tab, minimized popup).
    if (focusPolling || (typeof document !== 'undefined' && document.hidden)) return;
    focusPolling = true;
    liveState().then((live) => {
      focusPolling = false;
      const next = live && live.windowId !== undefined && live.windowId !== null
        ? live.windowId
        : windows.WINDOW_ID_NONE;
      // Chrome only reports changes after an extension subscribed, so the first
      // poll is the baseline.
      if (focusedWindowId === null) { focusedWindowId = next; return; }
      if (next === focusedWindowId) return;
      focusedWindowId = next;
      focusEvent.__naptureEmit([next]);
    }, () => { focusPolling = false; });
  };
  pollFocus();
  if (typeof setInterval === 'function') setInterval(pollFocus, 500);

  try { windows.__naptureShimVersion = 10; } catch (e) {}
  return windows.__naptureShimVersion === 10;
}

// Optional permissions (clipboardRead/clipboardWrite, extra origins, ...) are
// normally granted through a browser prompt. Electron's permissions.request
// rejects inside Napture's WebContentsView popups ("Could not find an active
// window"), so password managers asked again on every popup open. Grant what
// the manifest already declares as optional and remember it in the extension's
// own storage, which the popup and settings pages read without a bridge.
function installNapturePermissionsShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api || !api.permissions || !api.storage || !api.storage.local ||
      !api.runtime || typeof api.runtime.getManifest !== 'function' || !api.runtime.id) {
    return false;
  }
  try {
    const root = typeof globalThis !== 'undefined' ? globalThis : null;
    if (root) {
      if (!root.browser) root.browser = api;
      else if (root.browser !== api) {
        for (const key of Object.keys(api)) {
          try { root.browser[key] = api[key]; } catch (e) {}
        }
      }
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
    const root = typeof globalThis !== 'undefined' ? globalThis : null;
    if (root) {
      if (!root.browser) root.browser = api;
      else if (root.browser !== api) {
        for (const key of Object.keys(api)) {
          try { root.browser[key] = api[key]; } catch (e) {}
        }
      }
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

// chrome.contextMenus is missing in Electron. Menus are registered by the
// extension (usually in its worker) and need to reach Napture's right-click
// menu in the main process, which a worker cannot call. Store the registry in
// the extension's own storage so an extension page (or a hidden one opened by
// the main process) can hand it over, and dispatch clicks from a runtime
// message back into chrome.contextMenus.onClicked.
function installNaptureContextMenusShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api || !api.runtime || !api.runtime.id) return false;
  let menus = api.contextMenus;
  if (!menus) {
    try { api.contextMenus = menus = {}; } catch (e) { return false; }
    if (!menus) return false;
  }
  try {
    const root = typeof globalThis !== 'undefined' ? globalThis : null;
    if (root) {
      if (!root.browser) root.browser = api;
      else if (root.browser !== api) {
        for (const key of Object.keys(api)) {
          try { root.browser[key] = api[key]; } catch (e) {}
        }
      }
    }
  } catch (e) {}
  if (menus.__naptureShimVersion === 10) return true;

  // Registration often happens at the very top of the worker, before Electron
  // exposes chrome.storage; keep the registry in memory and persist as soon as
  // storage becomes readable.
  const storageLocal = api.storage && api.storage.local;
  const storage = () => (storageLocal && typeof storageLocal.get === 'function')
    ? storageLocal
    : (api.storage && api.storage.local && typeof api.storage.local.get === 'function' ? api.storage.local : null);

  const KEY = '__napture_context_menus_v1';
  const clickHandlers = new Map();
  const clickListeners = [];
  let items = null;
  let queue = Promise.resolve();

  const readItems = () => new Promise((resolve) => {
    const local = storage();
    if (!local) {
      items = items || [];
      resolve(items);
      return;
    }
    let settled = false;
    const done = (data) => {
      if (settled) return;
      settled = true;
      const stored = data && Array.isArray(data[KEY]) ? data[KEY] : [];
      if (!items) items = stored.slice();
      else {
        // Menus created synchronously at boot win over an older stored copy.
        for (const entry of stored) {
          if (!items.some((item) => String(item.id) === String(entry.id))) items.push(entry);
        }
      }
      resolve(items);
    };
    try {
      const pending = local.get(KEY, done);
      if (pending && typeof pending.then === 'function') pending.then(done, () => done(null));
      if (typeof setTimeout === 'function') setTimeout(() => done(null), 250);
    } catch (e) {
      done(null);
    }
  });
  const persist = () => {
    try {
      const pending = storageLocal.set({ [KEY]: items });
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (e) {}
  };
  const ensureItems = () => (items ? Promise.resolve(items) : readItems());
  const mutate = (change) => {
    if (!items) items = [];
    try { change(); } catch (e) {}
    queue = queue.then(() => { persist(); }).catch(() => {});
    return queue;
  };
  const done = (callback, value) => {
    if (typeof callback === 'function') {
      try { callback(value); } catch (e) {}
    }
  };
  const findItem = (id) => (items || []).find((item) => String(item.id) === String(id));
  const nextId = () => 'napture-' + Math.random().toString(36).slice(2, 10);
  const strings = (value) => (Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : []);

  menus.create = (props, callback) => {
    const options = props || {};
    const id = options.id !== undefined && options.id !== null && options.id !== '' ? options.id : nextId();
    if (!items) items = [];
    const entry = {
      id,
      parentId: options.parentId !== undefined && options.parentId !== null ? options.parentId : null,
      title: typeof options.title === 'string' ? options.title : '',
      contexts: options.contexts && options.contexts.length ? Array.from(options.contexts) : ['page'],
      documentUrlPatterns: strings(options.documentUrlPatterns),
      targetUrlPatterns: strings(options.targetUrlPatterns),
      enabled: options.enabled !== false,
      visible: options.visible !== false,
      type: options.type === 'checkbox' || options.type === 'radio' ? options.type : 'normal',
      checked: options.checked === true
    };
    const existing = items.findIndex((item) => String(item.id) === String(entry.id));
    if (existing === -1) items.push(entry);
    else items[existing] = entry;
    if (typeof options.onclick === 'function') clickHandlers.set(String(entry.id), options.onclick);
    mutate(() => {});
    done(callback);
    return id;
  };

  const applyUpdate = (id, props) => {
    const options = props || {};
    const item = findItem(id);
    if (!item) return;
    if (typeof options.title === 'string') item.title = options.title;
    if (options.contexts && options.contexts.length) item.contexts = Array.from(options.contexts);
    if (Array.isArray(options.documentUrlPatterns)) item.documentUrlPatterns = strings(options.documentUrlPatterns);
    if (Array.isArray(options.targetUrlPatterns)) item.targetUrlPatterns = strings(options.targetUrlPatterns);
    if (typeof options.enabled === 'boolean') item.enabled = options.enabled;
    if (typeof options.visible === 'boolean') item.visible = options.visible;
    if (typeof options.checked === 'boolean') item.checked = options.checked;
    if (options.type === 'checkbox' || options.type === 'radio' || options.type === 'normal') item.type = options.type;
    if (typeof options.onclick === 'function') clickHandlers.set(String(item.id), options.onclick);
  };
  menus.update = (id, props, callback) => {
    mutate(() => applyUpdate(id, props));
    done(callback);
  };

  menus.remove = (id, callback) => {
    mutate(() => {
      const target = findItem(id);
      if (!target) return;
      const doomed = new Set([String(target.id)]);
      // Children of a removed submenu disappear with it, like Chrome.
      let grew = true;
      while (grew) {
        grew = false;
        for (const item of items) {
          if (item.parentId === null || item.parentId === undefined) continue;
          if (doomed.has(String(item.parentId)) && !doomed.has(String(item.id))) {
            doomed.add(String(item.id));
            grew = true;
          }
        }
      }
      items = items.filter((item) => !doomed.has(String(item.id)));
      for (const key of Array.from(clickHandlers.keys())) {
        if (doomed.has(key)) clickHandlers.delete(key);
      }
    });
    done(callback);
  };

  menus.removeAll = (callback) => {
    mutate(() => {
      items = [];
      clickHandlers.clear();
    });
    done(callback);
  };

  menus.onClicked = {
    addListener(listener) {
      if (typeof listener === 'function' && clickListeners.indexOf(listener) === -1) clickListeners.push(listener);
    },
    removeListener(listener) {
      const index = clickListeners.indexOf(listener);
      if (index !== -1) clickListeners.splice(index, 1);
    },
    hasListener(listener) {
      return clickListeners.indexOf(listener) !== -1;
    }
  };

  const dispatchClick = (info, tab) => {
    const item = findItem(info.menuItemId);
    if (!item || !item.visible) return;
    if (item.type === 'checkbox') {
      item.checked = !item.checked;
    } else if (item.type === 'radio') {
      for (const sibling of items) {
        if (sibling !== item && sibling.type === 'radio' && sibling.parentId === item.parentId) sibling.checked = false;
      }
      item.checked = true;
    }
    if (item.type === 'checkbox' || item.type === 'radio') persist();
    const payload = Object.assign({}, info, {
      menuItemId: item.id,
      parentMenuItemId: item.parentId === null || item.parentId === undefined ? undefined : item.parentId,
      wasChecked: typeof info.wasChecked === 'boolean' ? info.wasChecked : undefined,
      checked: item.checked
    });
    const handler = clickHandlers.get(String(item.id));
    if (typeof handler === 'function') {
      try { handler(payload, tab); } catch (e) {}
    }
    for (const listener of clickListeners.slice()) {
      try { listener(payload, tab); } catch (e) {}
    }
  };

  try {
    if (typeof api.runtime.onMessage.addListener === 'function') {
      api.runtime.onMessage.addListener((message) => {
        if (!message || typeof message !== 'object' || message.type !== '__napture_context_menu_clicked') return false;
        ensureItems().then(() => dispatchClick(message.info || {}, message.tab || null)).catch(() => {});
        return false;
      });
    }
  } catch (e) {}

  // Pick up menus left in storage by an earlier worker instance.
  readItems().then(() => persist()).catch(() => {});
  try { menus.__naptureShimVersion = 10; } catch (e) {}
  return menus.__naptureShimVersion === 10;
}

// Electron's worker reports Napture's tabs but no window id or active flag it
// can trust once an extension page is focused, and without the "tabs"
// permission some of them carry no url. Password managers ask their worker for
// the active tab as soon as it starts, so an answer that names only the popup
// page means no autofill. Extension popups publish a snapshot of Napture's real
// tabs into the extension's own storage; the shim prefers that snapshot
// whenever the native answer does not name a web page, and ignores one left
// behind by an earlier session.
function installNaptureTabsShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api || !api.runtime || !api.runtime.id) return false;
  let tabs = api.tabs;
  if (!tabs) {
    try { api.tabs = tabs = {}; } catch (e) { return false; }
    if (!tabs) return false;
  }
  try {
    const root = typeof globalThis !== 'undefined' ? globalThis : null;
    if (root) {
      if (!root.browser) root.browser = api;
      else if (root.browser !== api) {
        for (const key of Object.keys(api)) {
          try { root.browser[key] = api[key]; } catch (e) {}
        }
      }
    }
  } catch (e) {}
  if (tabs.__naptureShimVersion === 10) return true;

  // Electron hands the worker a chrome object whose storage disappears again
  // shortly after startup, so keep the handle captured at install time.
  const storageLocal = api.storage && api.storage.local;
  if (!storageLocal || typeof storageLocal.get !== 'function') return false;

  // Read the manifest once, before extension code can change the API, and use
  // the same rules as the popup bridge for what this extension may see.
  const manifest = (() => {
    try { return api.runtime && typeof api.runtime.getManifest === 'function' ? (api.runtime.getManifest() || {}) : {}; } catch (e) { return {}; }
  })();
  const stringList = (value) => (Array.isArray(value) ? value.filter((entry) => typeof entry === 'string' && entry.length > 0) : []);
  const permissions = stringList(manifest.permissions);
  const hostPermissions = stringList(manifest.host_permissions);
  const patterns = [];
  for (const entry of permissions.concat(hostPermissions)) {
    if (entry !== '<all_urls>' && entry.indexOf('://') === -1) continue;
    if (patterns.indexOf(entry) === -1) patterns.push(entry);
  }
  const extensionId = api.runtime && typeof api.runtime.id === 'string' ? api.runtime.id : '';
  const access = {
    extensionId,
    canSeeAllTabs: permissions.indexOf('tabs') !== -1,
    patterns
  };
  const parseUrl = (rawUrl) => {
    if (typeof rawUrl !== 'string' || !rawUrl) return null;
    try {
      if (typeof URL === 'function') {
        const parsed = new URL(rawUrl);
        return { protocol: parsed.protocol, hostname: parsed.hostname, pathname: parsed.pathname, search: parsed.search };
      }
    } catch (e) {
      return null;
    }
    const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?/i.exec(rawUrl);
    if (!match) return null;
    let host = match[2];
    const at = host.lastIndexOf('@');
    if (at !== -1) host = host.slice(at + 1);
    host = host.replace(/:\d+$/, '').toLowerCase();
    return {
      protocol: match[1].toLowerCase() + ':',
      hostname: host,
      pathname: match[3] || '/',
      search: match[4] || ''
    };
  };
  const isOwnExtensionUrl = (rawUrl) => {
    if (!extensionId) return false;
    const parsed = parseUrl(rawUrl);
    return !!parsed && parsed.protocol === 'chrome-extension:' && parsed.hostname === extensionId;
  };
  const matchesPattern = (pattern, rawUrl) => {
    if (typeof pattern !== 'string' || !pattern) return false;
    if (pattern === '<all_urls>') {
      const parsed = parseUrl(rawUrl);
      return !!parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:');
    }
    const parts = /^(\*|https?|wss?|file|ftp|chrome-extension):\/\/([^/]*)(\/.*)?$/i.exec(pattern);
    if (!parts) return false;
    const parsed = parseUrl(rawUrl);
    if (!parsed) return false;
    const scheme = parts[1].toLowerCase();
    if (scheme === '*') {
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    } else if (parsed.protocol.replace(':', '').toLowerCase() !== scheme) {
      return false;
    }
    const host = parts[2].toLowerCase();
    const urlHost = parsed.hostname.toLowerCase();
    if (!urlHost) return false;
    if (host !== '*') {
      if (host.startsWith('*.')) {
        const base = host.slice(2);
        if (urlHost !== base && !urlHost.endsWith('.' + base)) return false;
      } else if (urlHost !== host) {
        return false;
      }
    }
    const path = parts[3] || '/*';
    const pathSource = path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    try {
      return new RegExp('^' + pathSource + '$').test(parsed.pathname + parsed.search);
    } catch (e) {
      return false;
    }
  };
  const canSeeTabUrl = (url) => {
    if (access.canSeeAllTabs) return true;
    if (isOwnExtensionUrl(url)) return true;
    return access.patterns.some((pattern) => matchesPattern(pattern, url));
  };
  const tabForAccess = (tab) => {
    if (!tab || typeof tab !== 'object') return tab;
    if (canSeeTabUrl(tab.url)) return tab;
    return Object.assign({}, tab, { url: '', title: '' });
  };
  const tabsForAccess = (tabs) => (Array.isArray(tabs) ? tabs : []).map(tabForAccess);

  const KEY = '__napture_tabs_snapshot_v1';
  // A snapshot only describes the browser that wrote it. One published by a
  // popup in an earlier session still sits in storage after a restart and names
  // tabs (and an active URL) that no longer exist, so password managers were
  // offered autofill for the wrong site until a popup rewrote it. Live tab data
  // is preferred everywhere; this bounds how old a fallback may be.
  const SNAPSHOT_MAX_AGE_MS = 5 * 60 * 1000;
  const freshSnapshot = (value) => {
    if (!value || typeof value !== 'object') return null;
    const updatedAt = Number(value.updatedAt);
    if (Number.isFinite(updatedAt) && updatedAt > 0 && Date.now() - updatedAt > SNAPSHOT_MAX_AGE_MS) return null;
    return value;
  };
  let cachedSnapshot = null;
  const readSnapshot = () => new Promise((resolve) => {
    let settled = false;
    const done = (data) => {
      if (settled) return;
      settled = true;
      const value = freshSnapshot(data && data[KEY]);
      if (value) cachedSnapshot = value;
      // A storage read made after Electron dropped chrome.storage fails; the
      // last snapshot is still a better answer than no active tab at all.
      resolve(value || freshSnapshot(cachedSnapshot));
    };
    try {
      const pending = storageLocal.get(KEY, done);
      if (pending && typeof pending.then === 'function') pending.then(done, () => done(null));
      if (typeof setTimeout === 'function') setTimeout(() => done(null), 250);
    } catch (e) {
      done(null);
    }
  });
  // The popup writes the snapshot while it boots, which can be a moment after
  // the worker starts handling the open-popup message; wait briefly for it.
  const waitSnapshot = (deadline) => readSnapshot().then((snap) => {
    if (snap || typeof setTimeout !== 'function' || Date.now() >= deadline) return snap || { tabs: [] };
    return new Promise((resolve) => setTimeout(resolve, 100)).then(() => waitSnapshot(deadline));
  });

  const escapePattern = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const urlMatches = (url, match) => {
    const target = String(url || '');
    const wanted = String(match || '');
    if (wanted === '<all_urls>') return /^(https?|file|ftp):/i.test(target);
    if (wanted.indexOf('*') === -1) return target === wanted;
    return new RegExp('^' + wanted.split('*').map(escapePattern).join('.*') + '$').test(target);
  };

  const matches = (tab, query) => {
    const q = query || {};
    if (!tab || typeof tab !== 'object') return false;
    if (q.active !== undefined && !!tab.active !== !!q.active) return false;
    if (q.highlighted !== undefined && !!tab.highlighted !== !!q.highlighted) return false;
    if (q.pinned !== undefined && !!tab.pinned !== !!q.pinned) return false;
    if (q.audible !== undefined && !!tab.audible !== !!q.audible) return false;
    if (q.discarded !== undefined && !!tab.discarded !== !!q.discarded) return false;
    if (q.index !== undefined && tab.index !== q.index) return false;
    if (q.windowId !== undefined && tab.windowId !== q.windowId) return false;
    if (q.status && tab.status !== q.status) return false;
    if (q.title && !urlMatches(tab.title, q.title)) return false;
    if (q.url) {
      const patterns = Array.isArray(q.url) ? q.url : [q.url];
      if (!patterns.some((pattern) => urlMatches(tab.url, pattern))) return false;
    }
    return true;
  };
  const fromSnapshot = (snap, query) => {
    const q = query || {};
    const fresh = freshSnapshot(snap);
    const windowId = fresh && fresh.windowId;
    const tabsInSnapshot = fresh && Array.isArray(fresh.tabs) ? fresh.tabs : [];
    // Blank first, then match, so a query cannot reveal a hidden address.
    return tabsForAccess(tabsInSnapshot).filter((tab) => {
      if ((q.currentWindow === true || q.lastFocusedWindow === true) &&
          q.windowId === undefined && windowId !== null && windowId !== undefined &&
          tab.windowId !== windowId) return false;
      return matches(tab, q);
    });
  };

  const settle = (value, callback) => {
    if (typeof callback === 'function' && typeof setTimeout === 'function') {
      setTimeout(() => { try { callback(value); } catch (e) {} }, 0);
    }
    return Promise.resolve(value);
  };
  const OPEN_KEY = '__napture_open_requests_v1';
  const queueOpen = (kind, payload, callback, result) => {
    try {
      if (storageLocal && typeof storageLocal.get === 'function' && typeof storageLocal.set === 'function') {
        storageLocal.get(OPEN_KEY, function (data) {
          try {
            const list = data && Array.isArray(data[OPEN_KEY]) ? data[OPEN_KEY].slice() : [];
            list.push({ kind, payload: payload || {}, at: Date.now() });
            const written = storageLocal.set({ [OPEN_KEY]: list });
            if (written && typeof written.catch === 'function') written.catch(() => {});
          } catch (e) {}
          settle(result, callback);
        });
        return Promise.resolve(result);
      }
    } catch (e) {}
    return settle(result, callback);
  };

  // Napture's tab snapshot describes the pages the user is actually browsing;
  // Electron's native worker tabs describe only the extension's own window.
  const isWebTab = (tab) => /^(https?|file|ftp):/i.test(String((tab && tab.url) || ''));
  const preferSnapshot = (nativeTabs, snap, q) => {
    const list = Array.isArray(nativeTabs) ? nativeTabs : [];
    const snapshotTabs = fromSnapshot(snap, q);
    if (!snapshotTabs.length) return list;
    if (!list.length || !list.some(isWebTab)) return snapshotTabs;
    return list;
  };

  const rawNativeQuery = typeof tabs.query === 'function' ? tabs.query.bind(tabs) : null;
  const sanitizeQuery = (query) => {
    const copy = Object.assign({}, query || {});
    delete copy.url;
    delete copy.title;
    return copy;
  };
  const nativeQuery = rawNativeQuery
    ? (query) => Promise.resolve(rawNativeQuery(sanitizeQuery(query))).then((list) => (Array.isArray(list) ? tabsForAccess(list) : list))
    : null;
  const shimQuery = (query, callback) => {
    const q = query || {};
    let nativeResult = Promise.resolve(null);
    try { if (nativeQuery) nativeResult = Promise.resolve(nativeQuery(q)).catch(() => null); } catch (e) {}
    return nativeResult.then((nativeTabs) => {
      const addressQuery = { url: q.url, title: q.title };
      const filteredNative = Array.isArray(nativeTabs)
        ? nativeTabs.filter((tab) => matches(tab, addressQuery))
        : nativeTabs;
      if (Array.isArray(filteredNative) && filteredNative.some(isWebTab)) return filteredNative;
      // The popup writes its first snapshot a moment after the worker starts;
      // wait rather than answer with the popup page as the current site.
      return waitSnapshot(Date.now() + 1500).then((snap) => preferSnapshot(filteredNative, snap, q));
    }).then((result) => settle(tabsForAccess(result), callback));
  };
  const nativeGet = typeof tabs.get === 'function' ? tabs.get.bind(tabs) : null;
  const shimGet = (id, callback) => {
    let nativeResult = Promise.resolve(null);
    try { if (nativeGet) nativeResult = Promise.resolve(nativeGet(id)).catch(() => null); } catch (e) {}
    return nativeResult.then((tab) => {
      if (tab && isWebTab(tab)) return tab;
      return waitSnapshot(Date.now() + 1500).then((snap) => (snap.tabs || []).find((item) => item.id === id) || tab || undefined);
    }).then((result) => settle(tabForAccess(result), callback));
  };

  // Chrome fires tab lifecycle and webNavigation events for every navigation.
  // Electron fires none of them for the WebContentsView tabs Napture uses, so a
  // password manager never learns that a page loaded: Proton Pass injects its
  // field client and then waits for an event that never arrives, which leaves
  // both autofill and the inline icon dead. The live tab list is accurate, so
  // publish Chrome-shaped events by diffing it, and keep forwarding any event
  // Electron does deliver.
  const makeEvent = () => {
    const listeners = [];
    return {
      addListener(fn) { if (typeof fn === 'function' && listeners.indexOf(fn) === -1) listeners.push(fn); },
      removeListener(fn) {
        const index = listeners.indexOf(fn);
        if (index !== -1) listeners.splice(index, 1);
      },
      hasListener(fn) { return listeners.indexOf(fn) !== -1; },
      hasListeners() { return listeners.length > 0; },
      __naptureEmit(args) {
        listeners.slice().forEach((fn) => {
          try { fn.apply(null, args); } catch (e) {}
        });
      }
    };
  };

  const tabEvents = {};
  ['onActivated', 'onActiveChanged', 'onCreated', 'onUpdated', 'onRemoved',
    'onHighlighted', 'onMoved', 'onReplaced', 'onAttached', 'onDetached', 'onZoomChange']
    .forEach((name) => {
      const synthetic = makeEvent();
      tabEvents[name] = synthetic;
      const nativeEvent = tabs[name];
      try { tabs[name] = synthetic; } catch (e) {}
      if (nativeEvent && nativeEvent !== synthetic && typeof nativeEvent.addListener === 'function') {
        try {
          nativeEvent.addListener(function () { synthetic.__naptureEmit(Array.prototype.slice.call(arguments)); });
        } catch (e) {}
      }
    });

  const webNav = api.webNavigation;
  const webNavEvents = {};
  if (webNav) {
    ['onBeforeNavigate', 'onCommitted', 'onDOMContentLoaded', 'onCompleted', 'onErrorOccurred',
      'onReferenceFragmentUpdated', 'onHistoryStateUpdated', 'onCreatedNavigationTarget', 'onTabReplaced']
      .forEach((name) => {
        const synthetic = makeEvent();
        webNavEvents[name] = synthetic;
        try { webNav[name] = synthetic; } catch (e) {}
      });
  }
  const emitWebNav = (name, details) => {
    const event = webNavEvents[name];
    if (event) event.__naptureEmit([details]);
  };

  const summarizeTab = (tab) => ({
    id: tab && tab.id,
    windowId: tab && tab.windowId,
    index: tab && tab.index,
    url: String((tab && tab.url) || ''),
    title: String((tab && tab.title) || ''),
    status: (tab && tab.status) || 'complete',
    active: !!(tab && tab.active),
    pinned: !!(tab && tab.pinned),
    audible: !!(tab && tab.audible),
    discarded: !!(tab && tab.discarded)
  });
  const frameDetails = (tab, timeStamp) => ({
    tabId: tab.id,
    frameId: 0,
    parentFrameId: -1,
    url: tab.url,
    timeStamp: timeStamp || Date.now(),
    transitionType: 'link',
    transitionQualifiers: [],
    documentLifecycle: 'active',
    frameType: 'outermost_frame'
  });

  let lastTabs = null;
  let lastActiveId = null;
  const loadingTabs = new Map();
  const publishTabState = (list) => {
    const current = (Array.isArray(list) ? list : []).map(summarizeTab);
    const previous = lastTabs;
    lastTabs = current;
    const active = current.find((tab) => tab.active) || null;
    if (!previous) {
      // Chrome only reports changes after an extension subscribed; take the
      // tabs that already exist as the baseline.
      lastActiveId = active ? active.id : null;
      return;
    }
    const before = new Map(previous.map((tab) => [tab.id, tab]));
    const after = new Map(current.map((tab) => [tab.id, tab]));
    const now = Date.now();
    current.forEach((tab) => {
      const old = before.get(tab.id);
      if (!old) {
        tabEvents.onCreated.__naptureEmit([tab]);
        loadingTabs.set(tab.id, tab.url);
        tabEvents.onUpdated.__naptureEmit([tab.id, { status: 'loading', url: tab.url }, tab]);
        emitWebNav('onBeforeNavigate', frameDetails(tab, now));
        return;
      }
      if (old.url !== tab.url) {
        loadingTabs.set(tab.id, tab.url);
        tabEvents.onUpdated.__naptureEmit([tab.id, { status: 'loading', url: tab.url }, tab]);
        emitWebNav('onBeforeNavigate', frameDetails(tab, now));
        return;
      }
      if (loadingTabs.get(tab.id) === tab.url) {
        loadingTabs.delete(tab.id);
        tabEvents.onUpdated.__naptureEmit([tab.id, { status: 'complete', url: tab.url, title: tab.title }, tab]);
        emitWebNav('onCommitted', frameDetails(tab, now));
        emitWebNav('onDOMContentLoaded', frameDetails(tab, now));
        emitWebNav('onCompleted', frameDetails(tab, now));
        return;
      }
      if (old.title !== tab.title) {
        tabEvents.onUpdated.__naptureEmit([tab.id, { title: tab.title }, tab]);
      }
    });
    previous.forEach((tab) => {
      if (after.has(tab.id)) return;
      loadingTabs.delete(tab.id);
      tabEvents.onRemoved.__naptureEmit([tab.id, { windowId: tab.windowId, isWindowClosing: false }]);
    });
    if (active && active.id !== lastActiveId) {
      lastActiveId = active.id;
      tabEvents.onActivated.__naptureEmit([{ tabId: active.id, windowId: active.windowId }]);
      tabEvents.onHighlighted.__naptureEmit([{ windowId: active.windowId, tabIds: [active.id] }]);
    } else if (!active) {
      lastActiveId = null;
    }
  };

  let polling = false;
  const pollTabState = () => {
    if (polling || typeof nativeQuery !== 'function') return;
    if (typeof document !== 'undefined' && document.hidden) return;
    polling = true;
    let pending;
    try {
      pending = Promise.resolve(nativeQuery({}));
    } catch (e) {
      polling = false;
      return;
    }
    pending.then((list) => {
      polling = false;
      publishTabState(list);
    }, () => { polling = false; });
  };
  pollTabState();
  if (typeof setInterval === 'function') setInterval(pollTabState, 500);

  if (webNav) {
    const framesFor = (tabId) => {
      const tab = (lastTabs || []).find((item) => item.id === tabId);
      return tab ? [frameDetails(tab)] : [];
    };
    webNav.getAllFrames = (details, callback) => settle(framesFor(details && details.tabId), callback);
    webNav.getFrame = (details, callback) => settle(framesFor(details && details.tabId)[0], callback);
  }

  try {
    tabs.query = shimQuery;
    tabs.get = shimGet;
    // chrome.tabs.create is missing in Electron's worker. Queue the request for
    // an open extension page to forward to Napture's tab bridge.
    tabs.create = function (props, callback) {
      const request = props && typeof props === 'object' ? props : {};
      const url = typeof request.url === 'string' ? request.url : 'about:blank';
      const active = request.active !== false;
      const tab = {
        id: -1,
        windowId: -1,
        index: 0,
        active,
        highlighted: active,
        selected: active,
        pinned: false,
        incognito: false,
        url,
        title: '',
        status: 'complete',
        audible: false,
        mutedInfo: { muted: false },
        discarded: false,
        autoDiscardable: true,
        groupId: -1
      };
      return queueOpen('tab', { url, active, windowId: request.windowId }, callback, tab);
    };
    // Other shims (chrome.windows) read the live tab list through this; the
    // snapshot they used before only existed while a popup was open.
    if (nativeQuery) tabs.__naptureNativeQuery = nativeQuery;
    if (typeof tabs.getCurrent !== 'function') tabs.getCurrent = (callback) => settle(undefined, callback);
    if (typeof tabs.sendMessage !== 'function') tabs.sendMessage = () => Promise.resolve();
    tabs.__naptureSnapshotShim = true;
    tabs.__naptureShimVersion = 10;
  } catch (e) {}
  return tabs.__naptureShimVersion === 10;
}

// The whole shim sits inside one IIFE so its function declarations stay out of
// the extension's global scope. extensions.js replaces an older block with this
// one when it patches the worker, so only one copy runs.
const SHIM_SOURCE = `${SHIM_MARKER}\n(function () {\n${installExtensionApiShim.toString()}\n${installNapturePermissionsShim.toString()}\n${installNapturePrivacyShim.toString()}\n${installNaptureTabsShim.toString()}\n${installNaptureWindowsShim.toString()}\n${installNaptureContextMenusShim.toString()}\ntry { installExtensionApiShim(); } catch (e) {}\nvar permissionAttempts = 0;\n(function runPermissions() {\n  var ready = false;\n  try { ready = installNapturePermissionsShim(); } catch (e) {}\n  if (!ready && ++permissionAttempts < 100 && typeof setTimeout === 'function') setTimeout(runPermissions, 100);\n})();\nvar privacyAttempts = 0;\n(function runPrivacy() {\n  var ready = false;\n  try { ready = installNapturePrivacyShim(); } catch (e) {}\n  if (!ready && ++privacyAttempts < 100 && typeof setTimeout === 'function') setTimeout(runPrivacy, 100);\n})();\nvar tabAttempts = 0;\n(function runTabs() {\n  var ready = false;\n  try { ready = installNaptureTabsShim(); } catch (e) {}\n  if (!ready && ++tabAttempts < 100 && typeof setTimeout === 'function') setTimeout(runTabs, 150);\n})();\nvar windowAttempts = 0;\n(function runWindows() {\n  var ready = false;\n  try { ready = installNaptureWindowsShim(); } catch (e) {}\n  if (!ready && ++windowAttempts < 100 && typeof setTimeout === 'function') setTimeout(runWindows, 150);\n})();\nvar menuAttempts = 0;\n(function runMenus() {\n  var ready = false;\n  try { ready = installNaptureContextMenusShim(); } catch (e) {}\n  if (!ready && ++menuAttempts < 100 && typeof setTimeout === 'function') setTimeout(runMenus, 150);\n})();\n})();\n`;

module.exports = {
  SHIM_MARKER,
  SHIM_SOURCE,
  installExtensionApiShim,
  installNapturePermissionsShim,
  installNapturePrivacyShim,
  installNaptureTabsShim,
  installNaptureWindowsShim,
  installNaptureContextMenusShim
};
