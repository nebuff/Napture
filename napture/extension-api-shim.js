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

const SHIM_MARKER = '/* napture-extension-api-shim:v6 */';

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

  // chrome.privacy is a tree of setting objects, e.g.
  // privacy.network.networkPredictionEnabled.get(...). Return the same inert
  // setting for any property so extensions can walk the tree safely.
  const privacySetting = () => {
    const setting = {
      get(details, callback) {
        return callbackThen(callback, { value: false, levelOfControl: 'not_controllable' });
      },
      set(details, callback) {
        return callbackThen(callback, undefined);
      },
      clear(details, callback) {
        return callbackThen(callback, undefined);
      },
      onChange: event()
    };
    if (typeof Proxy !== 'function') return setting;
    return new Proxy(setting, {
      get(target, name) {
        return name in target ? target[name] : setting;
      }
    });
  };

  provide('privacy', {
    network: privacySetting(),
    services: privacySetting(),
    websites: privacySetting()
  });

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
}

// chrome.windows does not exist in Electron at all, and password managers use
// it on startup (1Password reads windows.WINDOW_ID_NONE, LastPass registers
// windows.onFocusChanged). The worker cannot reach Napture's window bridge, so
// windows are derived from the same tab snapshot the popup publishes.
function installNaptureWindowsShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api || !api.runtime || !api.runtime.id) return false;
  let windows = api.windows;
  if (!windows) {
    try { api.windows = windows = {}; } catch (e) { return false; }
    if (!windows) return false;
  }
  if (windows.__naptureShimVersion === 6) return true;

  const storageLocal = api.storage && api.storage.local;
  if (!storageLocal || typeof storageLocal.get !== 'function') return false;

  const KEY = '__napture_tabs_snapshot_v1';
  let cachedSnapshot = null;
  const readSnapshot = () => new Promise((resolve) => {
    let settled = false;
    const done = (data) => {
      if (settled) return;
      settled = true;
      const value = data && data[KEY];
      if (value && typeof value === 'object') cachedSnapshot = value;
      resolve(value && typeof value === 'object' ? value : cachedSnapshot);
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
      if (populate) win.tabs = windowTabs.slice();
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
    return waitSnapshot(Date.now() + 1500)
      .then((snap) => buildWindows(snap, options.populate))
      .then((list) => finish(list, arguments));
  };
  windows.getCurrent = function () {
    const options = arguments[0] && typeof arguments[0] === 'object' ? arguments[0] : {};
    return waitSnapshot(Date.now() + 1500)
      .then((snap) => buildWindows(snap, options.populate).find((win) => win.focused) || buildWindows(snap, options.populate)[0])
      .then((win) => finish(win, arguments));
  };
  windows.getLastFocused = windows.getCurrent;
  windows.get = function (id) {
    const options = arguments[1] && typeof arguments[1] === 'object' ? arguments[1] : {};
    const args = arguments;
    return waitSnapshot(Date.now() + 1500).then((snap) => {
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
  try { windows.__naptureShimVersion = 6; } catch (e) {}
  return windows.__naptureShimVersion === 6;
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

  const covered = (grants, details) => {
    const want = wanted(details);
    return want.permissions.every((p) => required.indexOf(p) !== -1 || grants.permissions.indexOf(p) !== -1) &&
      want.origins.every((o) => hosts.indexOf(o) !== -1 || grants.origins.indexOf(o) !== -1);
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
      want.origins.every((o) => hosts.indexOf(o) !== -1 || optionalHosts.indexOf(o) !== -1 || o === '<all_urls>');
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

// Electron's extension service worker sees only its own window contents as
// tabs (the popup page itself), and without the "tabs" permission it does not
// even report a url. Password managers ask their worker for the active tab
// when the popup opens, so they matched nothing. Extension popups publish a
// snapshot of Napture's real tabs into the extension's own storage; the shim
// prefers that snapshot whenever the native answer does not name a web page.
function installNaptureTabsShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api || !api.runtime || !api.runtime.id) return false;
  let tabs = api.tabs;
  if (!tabs) {
    try { api.tabs = tabs = {}; } catch (e) { return false; }
    if (!tabs) return false;
  }
  if (tabs.__naptureShimVersion === 6) return true;

  // Electron hands the worker a chrome object whose storage disappears again
  // shortly after startup, so keep the handle captured at install time.
  const storageLocal = api.storage && api.storage.local;
  if (!storageLocal || typeof storageLocal.get !== 'function') return false;

  const KEY = '__napture_tabs_snapshot_v1';
  let cachedSnapshot = null;
  const readSnapshot = () => new Promise((resolve) => {
    let settled = false;
    const done = (data) => {
      if (settled) return;
      settled = true;
      const value = data && data[KEY];
      if (value && typeof value === 'object') cachedSnapshot = value;
      // A storage read made after Electron dropped chrome.storage fails; the
      // last snapshot is still a better answer than no active tab at all.
      resolve(value && typeof value === 'object' ? value : cachedSnapshot);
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
    const windowId = snap && snap.windowId;
    const tabsInSnapshot = snap && Array.isArray(snap.tabs) ? snap.tabs : [];
    return tabsInSnapshot.filter((tab) => {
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

  const nativeQuery = typeof tabs.query === 'function' ? tabs.query.bind(tabs) : null;
  const shimQuery = (query, callback) => {
    const q = query || {};
    let nativeResult = Promise.resolve(null);
    try { if (nativeQuery) nativeResult = Promise.resolve(nativeQuery(q)).catch(() => null); } catch (e) {}
    return nativeResult.then((nativeTabs) => {
      if (Array.isArray(nativeTabs) && nativeTabs.some(isWebTab)) return nativeTabs;
      // The popup writes its first snapshot a moment after the worker starts;
      // wait rather than answer with the popup page as the current site.
      return waitSnapshot(Date.now() + 1500).then((snap) => preferSnapshot(nativeTabs, snap, q));
    }).then((result) => settle(result, callback));
  };
  const nativeGet = typeof tabs.get === 'function' ? tabs.get.bind(tabs) : null;
  const shimGet = (id, callback) => {
    let nativeResult = Promise.resolve(null);
    try { if (nativeGet) nativeResult = Promise.resolve(nativeGet(id)).catch(() => null); } catch (e) {}
    return nativeResult.then((tab) => {
      if (tab && isWebTab(tab)) return tab;
      return waitSnapshot(Date.now() + 1500).then((snap) => (snap.tabs || []).find((item) => item.id === id) || tab || undefined);
    }).then((result) => settle(result, callback));
  };

  try {
    tabs.query = shimQuery;
    tabs.get = shimGet;
    if (typeof tabs.getCurrent !== 'function') tabs.getCurrent = (callback) => settle(undefined, callback);
    if (typeof tabs.sendMessage !== 'function') tabs.sendMessage = () => Promise.resolve();
    const eventNames = ['onActivated', 'onActiveChanged', 'onCreated', 'onUpdated', 'onRemoved',
      'onHighlighted', 'onMoved', 'onReplaced', 'onAttached', 'onDetached', 'onZoomChange'];
    for (const name of eventNames) {
      if (!tabs[name]) {
        tabs[name] = { addListener() {}, removeListener() {}, hasListener() { return false; } };
      }
    }
    tabs.__naptureSnapshotShim = true;
    tabs.__naptureShimVersion = 6;
  } catch (e) {}
  return tabs.__naptureShimVersion === 6;
}

// The whole shim sits inside one IIFE: a previously shimmed worker copy may
// still carry an older shim block above this one, and top-level function
// declarations would otherwise collide (the later one wins).
const SHIM_SOURCE = `${SHIM_MARKER}\n(function () {\n${installExtensionApiShim.toString()}\n${installNapturePermissionsShim.toString()}\n${installNaptureTabsShim.toString()}\n${installNaptureWindowsShim.toString()}\ntry { installExtensionApiShim(); } catch (e) {}\nvar permissionAttempts = 0;\n(function runPermissions() {\n  var ready = false;\n  try { ready = installNapturePermissionsShim(); } catch (e) {}\n  if (!ready && ++permissionAttempts < 100 && typeof setTimeout === 'function') setTimeout(runPermissions, 100);\n})();\nvar tabAttempts = 0;\n(function runTabs() {\n  var ready = false;\n  try { ready = installNaptureTabsShim(); } catch (e) {}\n  if (!ready && ++tabAttempts < 100 && typeof setTimeout === 'function') setTimeout(runTabs, 150);\n})();\nvar windowAttempts = 0;\n(function runWindows() {\n  var ready = false;\n  try { ready = installNaptureWindowsShim(); } catch (e) {}\n  if (!ready && ++windowAttempts < 100 && typeof setTimeout === 'function') setTimeout(runWindows, 150);\n})();\n})();\n`;

module.exports = {
  SHIM_MARKER,
  SHIM_SOURCE,
  installExtensionApiShim,
  installNapturePermissionsShim,
  installNaptureTabsShim,
  installNaptureWindowsShim
};
