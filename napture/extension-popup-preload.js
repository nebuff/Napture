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
  updateWindow: (id, props) => ipcRenderer.invoke('extensions:window-update', { id, props: props || {} })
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
      // Electron does not expose getCurrent to extension pages. Chrome returns
      // undefined for popup windows, which is what extensions such as Bitwarden
      // check to tell a popup apart from a tab.
      tabs.getCurrent = mark(() => Promise.resolve(undefined));
      const windows = window.chrome.windows || (window.chrome.windows = {});
      windows.update = mark((id, props) => callBridge('updateWindow', [id, props || {}]));
      windows.getCurrent = mark(() => Promise.resolve({ id: -1, focused: true }));
    }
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
      update: mark((id, props) => bridge.update(id, props || {})),
      getCurrent: mark(() => Promise.resolve(undefined))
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

try {
  if (contextBridge.executeInMainWorld) {
    contextBridge.executeInMainWorld({ func: installChromeShim });
  } else {
    webFrame.executeJavaScript('(' + installChromeShim.toString() + ')();');
  }
} catch (e) {
  console.error('Failed to install extension popup chrome shim:', e && e.message);
}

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
