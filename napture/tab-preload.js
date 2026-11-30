'use strict';

// Tab preload used for internal Napture pages.
const { contextBridge, ipcRenderer } = require('electron');


const isExtensionPage = () => {
  try {
    return window.location.protocol === 'chrome-extension:';
  } catch (e) {
    return false;
  }
};

// Extension pages opened in normal Napture tabs need the same chrome.tabs
// bridge as extension popup windows. Keep this installer in sync with
// napture/extension-popup-preload.js.
function installExtensionChromeShim() {
  const bridge = window.__naptureExtensionTabs;
  if (!bridge) return false;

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

  const buildTabs = (source, fallback) => {
    const tabs = {
      create: mark((props) => bridge.create(props || {})),
      query: mark((query) => bridge.query(query || {})),
      update: mark((id, props) => bridge.update(id, props || {}))
    };
    // Keep the events and constants Electron did implement (onUpdated, ...),
    // including any captured before Electron replaced window.chrome.
    copyMissing(tabs, fallback);
    copyMissing(tabs, source);
    return tabs;
  };

  const buildWindows = (source, fallback) => {
    const windows = {
      update: mark((id, props) => bridge.updateWindow(id, props || {})),
      getCurrent: mark(() => Promise.resolve({ id: -1, focused: true }))
    };
    copyMissing(windows, fallback);
    copyMissing(windows, source);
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
          previous.windows && previous.windows.update) {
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
      updateWindow: (id, props) => ipcRenderer.invoke('extensions:window-update', { id, props: props || {} })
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
        const callBridge = (method, args) => new Promise((resolve, reject) => {
          let attempts = 0;
          const run = () => {
            const bridge = window.__naptureExtensionTabs;
            if (bridge && typeof bridge[method] === 'function') {
              try { Promise.resolve(bridge[method].apply(bridge, args)).then(resolve, reject); }
              catch (e) { reject(e); }
              return;
            }
            if (++attempts > 1000) { reject(new Error('Napture extension bridge unavailable')); return; }
            setTimeout(run, 10);
          };
          run();
        });
        const mark = (fn) => {
          try { Object.defineProperty(fn, '__naptureShim', { value: true }); } catch (e) {}
          return fn;
        };
        const tabs = window.chrome.tabs;
        tabs.create = mark((props) => callBridge('create', [props || {}]));
        tabs.query = mark((query) => callBridge('query', [query || {}]));
        tabs.update = mark((id, props) => callBridge('update', [id, props || {}]));
        const windows = window.chrome.windows || (window.chrome.windows = {});
        windows.update = mark((id, props) => callBridge('updateWindow', [id, props || {}]));
        windows.getCurrent = mark(() => Promise.resolve({ id: -1, focused: true }));
      }
    } catch (e) {}
  }

  try {
    webFrame.executeJavaScript('(' + installEarlyExtensionTabs.toString() + ')();').catch(() => {});
  } catch (e) {}
  try {
    if (contextBridge.executeInMainWorld) {
      contextBridge.executeInMainWorld({ func: installExtensionChromeShim });
    }
  } catch (e) {
    console.error('Failed to install extension chrome shim:', e && e.message);
  }
}

const isInternalPage = () => {
  try {
    const proto = window.location.protocol;
    const host = (window.location.hostname || '').toLowerCase();
    if (proto === 'file:' || proto === 'napture:' || proto === 'about:' || proto === 'ne:' ) return true;
    return false;
  } catch (e) {
    return false;
  }
}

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

if (isInternalPage()) {
  try {
    contextBridge.exposeInMainWorld('naptureAPI', {
      getSettings: () => ipcRenderer.invoke('get-settings'),
      getDrmStatus,
      openSettingsWindow: (options) => ipcRenderer.send('open-settings-window', options),
      saveSetting: (key, value) => ipcRenderer.invoke('save-setting', { key, value })
    });
  } catch (e) {}
}
