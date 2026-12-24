// Preload for extension popup windows.
// Electron's popup chrome object does not expose chrome.tabs, which extensions
// use to open their sign-in, settings and full-page views. This bridges a
// minimal chrome.tabs/chrome.windows implementation to the main process so
// those actions open in Napture tabs like they do in Chrome.

const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('__naptureExtensionTabs', {
  create: (props) => ipcRenderer.invoke('extensions:tabs-create', props || {}),
  update: (id, props) => ipcRenderer.invoke('extensions:tabs-update', { id, props: props || {} }),
  query: (query) => ipcRenderer.invoke('extensions:tabs-query', query || {}),
  get: (id) => ipcRenderer.invoke('extensions:tabs-get', id),
  reload: (id) => ipcRenderer.invoke('extensions:tabs-reload', id),
  contextMenusChanged: () => ipcRenderer.send('extensions:context-menus-changed'),
  updateWindow: (id, props) => ipcRenderer.invoke('extensions:window-update', { id, props: props || {} }),
  createWindow: (options) => ipcRenderer.invoke('extensions:windows-create', options || {}),
  getAllWindows: (options) => ipcRenderer.invoke('extensions:windows-get-all', options || {}),
  getWindow: (id, options) => ipcRenderer.invoke('extensions:windows-get', { id, options: options || {} }),
  getLastFocusedWindow: (options) => ipcRenderer.invoke('extensions:windows-get-last-focused', options || {}),
  openOptionsPage: () => ipcRenderer.invoke('extensions:open-options-page')
});

// Extensions such as Proton Pass bundle webextension-polyfill, which builds
// its browser.tabs API from the chrome.tabs it sees while the page and its
// deferred bundles initialize. contextBridge.executeInMainWorld runs after
// those scripts, so the polyfill would capture Electron's chrome without
// tabs.create and later menu clicks (Settings, sign-in, Expand) would silently
// fail. webFrame's script runs before page scripts; install a lazily-bridged
// skeleton there so the polyfill captures working tabs methods at init. The
// resolver reads the context bridge at call time because it is not exposed
// this early yet.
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
      // Electron does not expose getCurrent to extension pages. Chrome returns
      // undefined for popup windows, which is what extensions such as Bitwarden
      // check to tell a popup apart from a tab.
      tabs.getCurrent = mark((callback) => {
        if (typeof callback === 'function') { try { callback(undefined); } catch (e) {} }
        return Promise.resolve(undefined);
      });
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
      for (const name of ['onFocusChanged', 'onCreated', 'onRemoved', 'onBoundsChanged']) {
        if (!windows[name]) windows[name] = { addListener() {}, removeListener() {}, hasListener() { return false; } };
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

// Electron exposes a partial chrome.tabs API to extension pages: query and
// update exist, but create (which extensions use to open their account or
// settings page) does not. Electron also swaps window.chrome while the
// extension starts, which discarded a one-shot patch. Wrap window.chrome with
// the bridge and keep repairing it so links behave like they do in Chrome.
function installChromeShim() {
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
      getCurrent: mark(() => Promise.resolve(undefined))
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

// The extension service worker cannot call the tab bridge. Publish the real
// Napture tabs into the extension's storage while the popup is open so the
// worker's chrome.tabs shim can answer its background queries.
const TABS_SNAPSHOT_KEY = '__napture_tabs_snapshot_v1';
let tabsSnapshotTimer = null;
function publishTabsSnapshot() {
  if (typeof document !== 'undefined' && document.hidden) return;
  try {
    const snapshot = ipcRenderer.sendSync('extensions:tabs-snapshot');
    if (!snapshot || !Array.isArray(snapshot.tabs)) return;
    const code = '(function(){try{var c=window.chrome;if(c&&c.storage&&c.storage.local){' +
      'c.storage.local.set({' + JSON.stringify(TABS_SNAPSHOT_KEY) + ':' + JSON.stringify(snapshot) + '});}}catch(e){}})();';
    webFrame.executeJavaScript(code).catch(() => {});
  } catch (e) {}
}
function startTabsSnapshotPublisher() {
  if (tabsSnapshotTimer) return;
  publishTabsSnapshot();
  tabsSnapshotTimer = setInterval(publishTabsSnapshot, 1500);
}

// Optional permissions (clipboardRead/clipboardWrite, additional origins, ...)
// are normally granted through a browser prompt. Electron's
// permissions.request rejects inside a WebContentsView ("Could not find an
// active window"), so the extension asked every time its popup opened. Grant
// what the manifest already declares as optional and remember it in the
// extension's own storage, which extension pages can read without a bridge.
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

  // Keep in sync with napture/extension-api-shim.js.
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

// Keep in sync with napture/extension-api-shim.js.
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

try {
  if (contextBridge.executeInMainWorld) {
    contextBridge.executeInMainWorld({ func: installChromeShim });
    contextBridge.executeInMainWorld({ func: installNapturePermissionsShim });
    contextBridge.executeInMainWorld({ func: installNapturePrivacyShim });
    contextBridge.executeInMainWorld({ func: installNaptureExtensionApiShim });
  } else {
    webFrame.executeJavaScript('(' + installChromeShim.toString() + ')();');
    webFrame.executeJavaScript('(' + installNapturePermissionsShim.toString() + ')();');
    webFrame.executeJavaScript('(' + installNapturePrivacyShim.toString() + ')();');
    webFrame.executeJavaScript('(' + installNaptureExtensionApiShim.toString() + ')();');
  }
} catch (e) {
  console.error('Failed to install extension popup chrome shim:', e && e.message);
}

try { startTabsSnapshotPublisher(); } catch (e) {}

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
try { startOpenRequestConsumer(); } catch (e) {}

// Electron swaps window.chrome while an extension starts; re-apply the
// permission shim so the patched methods stay on the live object.
function refreshNapturePermissionsShim() {
  if (typeof document !== 'undefined' && document.hidden) return;
  try {
    if (contextBridge.executeInMainWorld) {
      contextBridge.executeInMainWorld({ func: installNapturePermissionsShim });
      contextBridge.executeInMainWorld({ func: installNapturePrivacyShim });
      contextBridge.executeInMainWorld({ func: installNaptureExtensionApiShim });
    } else {
      webFrame.executeJavaScript('(' + installNapturePermissionsShim.toString() + ')();').catch(() => {});
      webFrame.executeJavaScript('(' + installNapturePrivacyShim.toString() + ')();').catch(() => {});
      webFrame.executeJavaScript('(' + installNaptureExtensionApiShim.toString() + ')();').catch(() => {});
    }
  } catch (e) {}
}
setTimeout(refreshNapturePermissionsShim, 400);
setInterval(refreshNapturePermissionsShim, 2000);

// Extension popups follow the browser's Default zoom setting. Chromium restores
// the extension origin's previous page zoom on every navigation, which overrides
// it, so scale the popup document instead of using the page zoom.
let popupZoom = 1;
try {
  const factor = ipcRenderer.sendSync('extensions:popup-zoom');
  if (typeof factor === 'number' && factor > 0) popupZoom = factor;
} catch (e) {}

function applyPopupZoom() {
  try {
    if (!document.documentElement || Math.abs(popupZoom - 1) < 0.001) return;
    document.documentElement.style.setProperty('zoom', String(popupZoom), 'important');
  } catch (e) {}
}

applyPopupZoom();

// Chrome sizes extension popups to their content (max 800x600) instead of a
// fixed window. Report the laid-out size so the main process can fit the window.
let lastReportedPopupSize = null;

function reportPopupSize() {
  try {
    const body = document.body;
    if (!body) return;
    // Use layout metrics only (not getBoundingClientRect, which includes the
    // document zoom applied above) so the size is independent of the zoom.
    const width = Math.ceil(Math.max(body.offsetWidth || 0, body.scrollWidth || 0));
    const height = Math.ceil(Math.max(body.offsetHeight || 0, body.scrollHeight || 0));
    if (!width || !height) return;
    if (lastReportedPopupSize &&
        lastReportedPopupSize.width === width &&
        lastReportedPopupSize.height === height) {
      return;
    }
    lastReportedPopupSize = { width, height };
    ipcRenderer.send('extensions:popup-resize', { width, height });
  } catch (e) {}
}

// A popup that was hidden and is being restored may have changed screens while
// it was out of sight (email step to password step), so the main process asks
// for a fresh layout size before it repositions the popup.
ipcRenderer.on('extensions:popup-measure', () => {
  lastReportedPopupSize = null;
  reportPopupSize();
});

function watchPopupSize() {
  applyPopupZoom();
  reportPopupSize();
  try {
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => reportPopupSize());
      observer.observe(document.body);
      if (document.documentElement) observer.observe(document.documentElement);
    }
  } catch (e) {}
  try {
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => reportPopupSize()).catch(() => {});
    }
  } catch (e) {}
  [50, 150, 400, 1000, 2000].forEach((delay) => setTimeout(reportPopupSize, delay));
}

try {
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', watchPopupSize, { once: true });
    window.addEventListener('load', reportPopupSize, { once: true });
  } else {
    watchPopupSize();
  }
} catch (e) {}
