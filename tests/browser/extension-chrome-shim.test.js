// Extension pages run with a partial chrome.tabs API in Electron: query and
// update exist, create does not, and window.chrome is replaced while the
// extension starts. Both preloads install a bridge that extensions use to open
// their account/settings pages in Napture tabs. They also install a minimal
// tabs skeleton before page scripts so a bundled webextension-polyfill captures
// tabs.create instead of Electron's partial API.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Same brace-matching extractor used by main-process-logic.test.js, minus the
// regex handling these functions do not need.
function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`function ${name} not found`);

  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < source.length && source[j] !== ch) {
        if (source[j] === '\\') j++;
        j++;
      }
      i = j;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i = source.indexOf('\n', i);
      if (i === -1) break;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 1;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }

  throw new Error(`unbalanced braces while extracting ${name}`);
}

function createChrome() {
  return {
    runtime: { id: 'test-extension', getURL: jest.fn((p) => 'chrome-extension://test-extension' + p) },
    storage: { local: { get: jest.fn(), set: jest.fn() } },
    i18n: { getMessage: jest.fn() },
    tabs: {
      onUpdated: { addListener: jest.fn() },
      query: jest.fn(() => Promise.resolve(['native'])),
      update: jest.fn()
    }
  };
}

function loadInstaller(file, name) {
  const source = fs.readFileSync(path.resolve(__dirname, '../../napture', file), 'utf8');
  const code = extractFunction(source, name);

  const bridge = {
    create: jest.fn((props) => Promise.resolve({ id: 11, windowId: 3, url: props.url })),
    update: jest.fn((id, props) => Promise.resolve({ id, windowId: 3, url: props.url })),
    query: jest.fn(() => Promise.resolve([])),
    get: jest.fn((id) => Promise.resolve({ id })),
    reload: jest.fn(() => Promise.resolve(true)),
    getCurrent: jest.fn(() => Promise.resolve({ id: 12, windowId: 3 })),
    updateWindow: jest.fn(() => Promise.resolve({ id: 3, focused: true }))
  };
  const chrome = createChrome();
  const listeners = {};
  const timers = [];
  const window = {
    chrome,
    __naptureExtensionTabs: bridge,
    addEventListener: jest.fn((event, handler) => { listeners[event] = handler; })
  };

  const context = vm.createContext({
    window,
    Object,
    Promise,
    setInterval: jest.fn((fn) => { timers.push(fn); return timers.length; }),
    clearInterval: jest.fn(),
    console
  });
  vm.runInContext(`${code}\n${name}();`, context);

  return { window, chrome, bridge, listeners, timers };
}

const installers = [
  ['extension-popup-preload.js', 'installChromeShim'],
  ['tab-preload.js', 'installExtensionChromeShim']
];

function loadEarlyInstaller(file, { bridgeAvailable = true } = {}) {
  const source = fs.readFileSync(path.resolve(__dirname, '../../napture', file), 'utf8');
  const code = extractFunction(source, 'installEarlyExtensionTabs');
  const bridge = {
    create: jest.fn((props) => Promise.resolve({ id: 11, url: props.url })),
    update: jest.fn((id, props) => Promise.resolve({ id, url: props.url })),
    query: jest.fn(() => Promise.resolve([{ id: 11 }])),
    get: jest.fn((id) => Promise.resolve({ id })),
    reload: jest.fn(() => Promise.resolve(true)),
    getCurrent: jest.fn(() => Promise.resolve({ id: 12 })),
    updateWindow: jest.fn(() => Promise.resolve({ id: 3, focused: true }))
  };
  const chrome = createChrome();
  delete chrome.tabs.create;
  const timers = [];
  const window = { chrome };
  if (bridgeAvailable) window.__naptureExtensionTabs = bridge;

  const context = vm.createContext({
    window,
    Object,
    Promise,
    setTimeout: jest.fn((fn) => { timers.push(fn); return timers.length; }),
    console
  });
  vm.runInContext(`${code}\ninstallEarlyExtensionTabs();`, context);

  expect(source).toContain("webFrame.executeJavaScript('(' + installEarlyExtensionTabs.toString() + ')();')");
  return { window, chrome, bridge, timers };
}

describe.each(installers)('%s early extension tabs bootstrap', (file) => {
  test('adds tabs.create before page scripts so the extension polyfill captures it', async () => {
    const { chrome, bridge } = loadEarlyInstaller(file);

    expect(typeof chrome.tabs.create).toBe('function');
    expect(typeof chrome.tabs.query).toBe('function');
    expect(typeof chrome.tabs.update).toBe('function');
    expect(typeof chrome.tabs.getCurrent).toBe('function');
    // Chrome returns undefined outside a tab (popup) and the calling tab inside
    // a tab; the early skeleton follows the same rule.
    await expect(chrome.tabs.getCurrent()).resolves.toEqual(file === 'extension-popup-preload.js' ? undefined : { id: 12 });
    expect(typeof chrome.windows.update).toBe('function');

    await expect(chrome.tabs.create({ url: 'chrome-extension://test-extension/settings.html#/' }))
      .resolves.toMatchObject({ id: 11 });
    expect(bridge.create).toHaveBeenCalledWith({ url: 'chrome-extension://test-extension/settings.html#/' });
  });

  test('waits for the context bridge instead of dropping an early call', async () => {
    const { window, chrome, bridge, timers } = loadEarlyInstaller(file, { bridgeAvailable: false });
    const pending = chrome.tabs.create({ url: 'chrome-extension://test-extension/settings.html' });

    expect(bridge.create).not.toHaveBeenCalled();
    window.__naptureExtensionTabs = bridge;
    timers[0]();

    await expect(pending).resolves.toMatchObject({ id: 11 });
    expect(bridge.create).toHaveBeenCalledWith({ url: 'chrome-extension://test-extension/settings.html' });
  });
});

describe('service worker tabs shim', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../napture/extension-api-shim.js'), 'utf8');
  const code = extractFunction(source, 'installNaptureTabsShim');

  function loadWorkerTabs(tabs) {
    const snapshot = {
      windowId: 7,
      tabs: [
        { id: 1, windowId: 7, index: 0, active: true, highlighted: true, url: 'https://discord.com/channels/1', title: 'Discord | General', status: 'complete', pinned: false, audible: false, discarded: false },
        { id: 2, windowId: 7, index: 1, active: false, highlighted: false, url: 'https://example.com/', title: 'Example', status: 'complete', pinned: true, audible: false, discarded: false }
      ]
    };
    const chrome = {
      runtime: { id: 'test-extension' },
      storage: {
        local: {
          get: (key, callback) => {
            const value = { [key]: snapshot };
            if (callback) {
              callback(value);
              return undefined;
            }
            return Promise.resolve(value);
          }
        }
      },
      tabs: tabs || {}
    };
    const context = vm.createContext({
      chrome, Promise, Date, Array, Object, String, RegExp,
      setTimeout,
      console
    });
    vm.runInContext(`${code}\ninstallNaptureTabsShim();`, context);
    return { chrome, snapshot };
  }

  test('answers background queries from the popup tab snapshot', async () => {
    const { chrome, snapshot } = loadWorkerTabs();

    await expect(chrome.tabs.query({ active: true, currentWindow: true })).resolves.toEqual([snapshot.tabs[0]]);
    await expect(chrome.tabs.query({ url: 'https://example.com/' })).resolves.toEqual([snapshot.tabs[1]]);
    await expect(chrome.tabs.query({ url: 'https://*.com/*', currentWindow: true })).resolves.toEqual(snapshot.tabs);
    await expect(chrome.tabs.get(2)).resolves.toEqual(snapshot.tabs[1]);

    const callbackResult = await new Promise((resolve) => chrome.tabs.query({ active: true }, resolve));
    expect(callbackResult).toEqual([snapshot.tabs[0]]);
    await expect(chrome.tabs.getCurrent()).resolves.toBeUndefined();
  });

  test('keeps native worker tabs that name a real page, and native events', async () => {
    const nativeEvent = { addListener: jest.fn() };
    const nativeTab = { id: 9, windowId: 7, url: 'https://news.example/', title: 'News' };
    const { chrome } = loadWorkerTabs({
      query: jest.fn(() => Promise.resolve([nativeTab])),
      get: jest.fn(() => Promise.resolve(nativeTab)),
      onUpdated: nativeEvent
    });

    await expect(chrome.tabs.query({ active: true })).resolves.toEqual([nativeTab]);
    await expect(chrome.tabs.get(9)).resolves.toEqual(nativeTab);
    expect(chrome.tabs.onUpdated).toBe(nativeEvent);
  });

  // Electron's worker only knows the popup page as a tab, and without the
  // "tabs" permission it reports it without a url. Proton Pass then thinks the
  // current site is nothing and shows no matching logins.
  test('replaces a url-less native worker tab with the real snapshot tab', async () => {
    const { chrome, snapshot } = loadWorkerTabs({
      query: jest.fn(() => Promise.resolve([{ id: 9, active: true, windowId: 0 }])),
      get: jest.fn(() => Promise.resolve({ id: 9, active: true, windowId: 0 }))
    });

    await expect(chrome.tabs.query({ active: true, currentWindow: true })).resolves.toEqual([snapshot.tabs[0]]);
    await expect(chrome.tabs.get(9)).resolves.toEqual({ id: 9, active: true, windowId: 0 });
  });

  // Electron drops chrome.storage again a moment after the worker starts, so
  // reads must use the handle captured while the shim installed.
  test('still reads the snapshot after chrome.storage disappears', async () => {
    const { chrome, snapshot } = loadWorkerTabs();

    delete chrome.storage;

    await expect(chrome.tabs.query({ active: true })).resolves.toEqual([snapshot.tabs[0]]);
  });
});

describe.each(installers)('%s extension chrome shim', (file, name) => {
  test('adds chrome.tabs and chrome.windows methods backed by the tab bridge', async () => {
    const { window, bridge } = loadInstaller(file, name);
    const tabs = window.chrome.tabs;

    expect(typeof tabs.create).toBe('function');
    expect(typeof tabs.query).toBe('function');
    expect(typeof tabs.update).toBe('function');
    // Bitwarden reads chrome.tabs.getCurrent while its popup boots; Electron
    // does not implement it.
    expect(typeof tabs.getCurrent).toBe('function');
    await expect(tabs.getCurrent()).resolves.toEqual(file === 'extension-popup-preload.js' ? undefined : { id: 12, windowId: 3 });
    expect(typeof window.chrome.windows.update).toBe('function');
    expect(typeof window.chrome.windows.getCurrent).toBe('function');

    await expect(tabs.create({ url: 'chrome-extension://test-extension/settings.html#/' }))
      .resolves.toMatchObject({ id: 11 });
    expect(bridge.create).toHaveBeenCalledWith({ url: 'chrome-extension://test-extension/settings.html#/' });

    bridge.query.mockResolvedValueOnce([{ id: 11 }]);
    await expect(tabs.query({ url: 'chrome-extension://test-extension/settings.html' }))
      .resolves.toEqual([{ id: 11 }]);
    expect(bridge.query).toHaveBeenCalledWith({ url: 'chrome-extension://test-extension/settings.html' });

    await tabs.update(11, { active: true, url: 'chrome-extension://test-extension/settings.html#/account' });
    expect(bridge.update).toHaveBeenCalledWith(11, {
      active: true,
      url: 'chrome-extension://test-extension/settings.html#/account'
    });

    await expect(window.chrome.windows.update(3, { focused: true }))
      .resolves.toMatchObject({ id: 3, focused: true });
    expect(bridge.updateWindow).toHaveBeenCalledWith(3, { focused: true });
  });

  test('keeps the extension APIs and tab events Electron already exposed', () => {
    const { window, chrome } = loadInstaller(file, name);

    expect(window.chrome.runtime).toBe(chrome.runtime);
    expect(window.chrome.storage).toBe(chrome.storage);
    expect(window.chrome.i18n).toBe(chrome.i18n);
    expect(window.chrome.tabs.onUpdated).toBe(chrome.tabs.onUpdated);
  });

  test('rebuilds the wrapper after Electron replaces window.chrome', async () => {
    const { window, chrome, timers } = loadInstaller(file, name);

    window.chrome = { tabs: {} };
    expect(typeof window.chrome.tabs.create).not.toBe('function');

    timers[0]();

    expect(typeof window.chrome.tabs.create).toBe('function');
    // runtime/storage and tab events survive even though the replacement lost them.
    expect(window.chrome.runtime).toBe(chrome.runtime);
    expect(window.chrome.storage).toBe(chrome.storage);
    expect(window.chrome.tabs.onUpdated).toBe(chrome.tabs.onUpdated);
    await expect(window.chrome.tabs.create({ url: 'chrome-extension://test-extension/settings.html#/' }))
      .resolves.toMatchObject({ id: 11 });
  });

  test('repairs the shim before a click handler runs', () => {
    const { window, listeners } = loadInstaller(file, name);

    window.chrome = {};
    expect(typeof listeners.pointerdown).toBe('function');

    listeners.pointerdown();

    expect(typeof window.chrome.tabs.create).toBe('function');
    expect(typeof window.chrome.windows.update).toBe('function');
  });

  test('leaves a healthy wrapper untouched', () => {
    const { window, timers } = loadInstaller(file, name);
    const wrapped = window.chrome;

    timers[0]();

    expect(window.chrome).toBe(wrapped);
  });
});
