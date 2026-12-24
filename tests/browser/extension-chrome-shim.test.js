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
    updateWindow: jest.fn(() => Promise.resolve({ id: 3, focused: true })),
    createWindow: jest.fn((options) => Promise.resolve({ id: 3, focused: true, tabs: [{ id: 11, url: options.url }] })),
    getAllWindows: jest.fn(() => Promise.resolve([{ id: 3, focused: true }])),
    getWindow: jest.fn((id, options) => Promise.resolve({ id, focused: true, options })),
    getLastFocusedWindow: jest.fn(() => Promise.resolve({ id: 3, focused: true }))
  };
  const chrome = createChrome();
  const listeners = {};
  const timers = [];
  const browser = {};
  const window = {
    chrome,
    browser,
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

  return { window, chrome, browser, bridge, listeners, timers };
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
    updateWindow: jest.fn(() => Promise.resolve({ id: 3, focused: true })),
    createWindow: jest.fn((options) => Promise.resolve({ id: 3, focused: true, tabs: [{ id: 11, url: options.url }] }))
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
    const { window, chrome, bridge } = loadEarlyInstaller(file);

    expect(window.browser).toBe(window.chrome);
    expect(window.browser.windows).toBe(chrome.windows);

    expect(typeof chrome.tabs.create).toBe('function');
    expect(typeof chrome.tabs.query).toBe('function');
    expect(typeof chrome.tabs.update).toBe('function');
    expect(typeof chrome.tabs.getCurrent).toBe('function');
    // Chrome returns undefined outside a tab (popup) and the calling tab inside
    // a tab; the early skeleton follows the same rule.
    await expect(chrome.tabs.getCurrent()).resolves.toEqual(file === 'extension-popup-preload.js' ? undefined : { id: 12 });
    expect(typeof chrome.windows.update).toBe('function');
    expect(typeof chrome.windows.create).toBe('function');

    await expect(chrome.tabs.create({ url: 'chrome-extension://test-extension/settings.html#/' }))
      .resolves.toMatchObject({ id: 11 });
    expect(bridge.create).toHaveBeenCalledWith({ url: 'chrome-extension://test-extension/settings.html#/' });

    await expect(chrome.windows.create({
      url: 'chrome-extension://test-extension/popup/index.html?uilocation=popout#/import',
      type: 'popup',
      width: 400,
      height: 630
    })).resolves.toMatchObject({ id: 3 });
    expect(bridge.createWindow).toHaveBeenCalledWith({
      url: 'chrome-extension://test-extension/popup/index.html?uilocation=popout#/import',
      type: 'popup',
      width: 400,
      height: 630
    });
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

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  function loadWorkerTabs(tabs, options = {}) {
    const manifest = options.manifest || { permissions: ['tabs'], host_permissions: [] };
    const snapshot = options.snapshot !== undefined ? options.snapshot : {
      windowId: 7,
      updatedAt: Date.now(),
      tabs: [
        { id: 1, windowId: 7, index: 0, active: true, highlighted: true, url: 'https://discord.com/channels/1', title: 'Discord | General', status: 'complete', pinned: false, audible: false, discarded: false },
        { id: 2, windowId: 7, index: 1, active: false, highlighted: false, url: 'https://example.com/', title: 'Example', status: 'complete', pinned: true, audible: false, discarded: false }
      ]
    };
    const chrome = {
      runtime: { id: 'test-extension', getManifest: () => manifest },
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
    const intervals = [];
    const context = vm.createContext({
      chrome, Promise, Date, Array, Object, String, RegExp, Map,
      setTimeout,
      setInterval: jest.fn((fn) => { intervals.push(fn); return intervals.length; }),
      console
    });
    vm.runInContext(`${code}\ninstallNaptureTabsShim();`, context);
    return { chrome, snapshot, intervals };
  }

  // Chrome reports tab lifecycle events for every navigation. Electron reports
  // none for Napture's WebContentsView tabs, so the shim publishes them from the
  // live tab list; drive that poller by hand here.
  function loadLiveWorkerTabs(initialTabs) {
    let tabsNow = initialTabs;
    const query = jest.fn(() => Promise.resolve(tabsNow));
    const chrome = {
      runtime: { id: 'test-extension', getManifest: () => ({ permissions: ['tabs'], host_permissions: [] }) },
      storage: {
        local: {
          get: (key, callback) => {
            const value = { [key]: { windowId: 0, updatedAt: Date.now(), tabs: [] } };
            if (callback) { callback(value); return undefined; }
            return Promise.resolve(value);
          }
        }
      },
      tabs: { query, get: jest.fn((id) => Promise.resolve(tabsNow.find((tab) => tab.id === id))) },
      webNavigation: {}
    };
    const intervals = [];
    const context = vm.createContext({
      chrome, Promise, Date, Array, Object, String, RegExp, Map,
      setTimeout,
      setInterval: jest.fn((fn) => { intervals.push(fn); return intervals.length; }),
      console
    });
    vm.runInContext(`${code}\ninstallNaptureTabsShim();`, context);
    return {
      chrome,
      intervals,
      setTabs: (next) => { tabsNow = next; },
      poll: async () => { intervals[intervals.length - 1](); await flush(); }
    };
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

  test('hides urls and titles from a background extension without tab access or host access', async () => {
    const { chrome } = loadWorkerTabs(undefined, {
      manifest: { permissions: ['storage'], host_permissions: [] }
    });

    const tabs = await chrome.tabs.query({});
    expect(tabs.map((tab) => tab.id)).toEqual([1, 2]);
    expect(tabs.map((tab) => tab.url)).toEqual(['', '']);
    expect(tabs.map((tab) => tab.title)).toEqual(['', '']);
    await expect(chrome.tabs.get(2)).resolves.toMatchObject({ id: 2, url: '', title: '' });
    await expect(chrome.tabs.query({ url: 'https://example.com/' })).resolves.toEqual([]);
    await expect(chrome.tabs.query({ title: 'Example' })).resolves.toEqual([]);
  });

  test('shows only the urls and titles covered by a host permission', async () => {
    const { chrome } = loadWorkerTabs(undefined, {
      manifest: { permissions: ['storage'], host_permissions: ['https://example.com/*'] }
    });

    const tabs = await chrome.tabs.query({});
    expect(tabs.find((tab) => tab.id === 1)).toMatchObject({ url: '', title: '' });
    expect(tabs.find((tab) => tab.id === 2)).toMatchObject({
      url: 'https://example.com/',
      title: 'Example'
    });
  });

  test('keeps native worker tabs that name a real page, and forwards native events', async () => {
    const nativeListeners = [];
    const nativeEvent = { addListener: jest.fn((fn) => { nativeListeners.push(fn); }) };
    const nativeTab = { id: 9, windowId: 7, url: 'https://news.example/', title: 'News' };
    const { chrome } = loadWorkerTabs({
      query: jest.fn(() => Promise.resolve([nativeTab])),
      get: jest.fn(() => Promise.resolve(nativeTab)),
      onUpdated: nativeEvent
    });

    await expect(chrome.tabs.query({ active: true })).resolves.toEqual([nativeTab]);
    await expect(chrome.tabs.get(9)).resolves.toEqual(nativeTab);

    // The event is replaced so it can also report Napture's own tabs, but an
    // event Electron does raise must still reach the extension's listeners.
    expect(chrome.tabs.onUpdated).not.toBe(nativeEvent);
    const received = [];
    chrome.tabs.onUpdated.addListener((tabId, changeInfo) => received.push([tabId, changeInfo]));
    nativeListeners.forEach((fn) => fn(9, { status: 'complete' }, nativeTab));
    expect(received).toEqual([[9, { status: 'complete' }]]);
  });

  test('reports tab creation, navigation and removal as Chrome does', async () => {
    const { chrome, setTabs, poll } = loadLiveWorkerTabs([]);
    await flush();

    const created = [];
    const updated = [];
    const activated = [];
    const removed = [];
    const committed = [];
    const completed = [];
    chrome.tabs.onCreated.addListener((tab) => created.push(tab));
    chrome.tabs.onUpdated.addListener((tabId, changeInfo) => updated.push([tabId, changeInfo]));
    chrome.tabs.onActivated.addListener((info) => activated.push(info));
    chrome.tabs.onRemoved.addListener((tabId, info) => removed.push([tabId, info]));
    chrome.webNavigation.onCommitted.addListener((details) => committed.push(details));
    chrome.webNavigation.onCompleted.addListener((details) => completed.push(details));

    const tab = { id: 4, windowId: 0, index: 0, active: true, url: 'https://login.example/', title: '' };
    setTabs([tab]);
    await poll();

    expect(created).toEqual([expect.objectContaining({ id: 4, url: 'https://login.example/' })]);
    expect(activated).toEqual([{ tabId: 4, windowId: 0 }]);
    // A page that just appeared is still loading, exactly like Chrome.
    expect(updated).toEqual([[4, { status: 'loading', url: 'https://login.example/' }]]);
    expect(committed).toEqual([]);

    setTabs([{ ...tab, title: 'Sign in' }]);
    await poll();

    expect(updated[1]).toEqual([4, { status: 'complete', url: 'https://login.example/', title: 'Sign in' }]);
    expect(committed).toEqual([expect.objectContaining({ tabId: 4, frameId: 0, url: 'https://login.example/' })]);
    expect(completed).toHaveLength(1);

    setTabs([{ ...tab, title: 'Sign in', url: 'https://login.example/next' }]);
    await poll();

    expect(updated[2]).toEqual([4, { status: 'loading', url: 'https://login.example/next' }]);
    expect(updated.some(([, change]) => change.status === 'complete')).toBe(true);

    setTabs([]);
    await poll();

    expect(removed).toEqual([[4, { windowId: 0, isWindowClosing: false }]]);
  });

  test('answers webNavigation frame queries from the live tab list', async () => {
    const { chrome, setTabs, poll } = loadLiveWorkerTabs([]);
    await flush();
    setTabs([{ id: 5, windowId: 0, index: 0, active: true, url: 'https://mail.example/', title: 'Mail' }]);
    await poll();

    await expect(chrome.webNavigation.getAllFrames({ tabId: 5 }))
      .resolves.toEqual([expect.objectContaining({ tabId: 5, frameId: 0, url: 'https://mail.example/' })]);
    await expect(chrome.webNavigation.getFrame({ tabId: 5, frameId: 0 }))
      .resolves.toEqual(expect.objectContaining({ frameId: 0, parentFrameId: -1 }));
    await expect(chrome.webNavigation.getAllFrames({ tabId: 404 })).resolves.toEqual([]);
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

  // A restart keeps the extension's storage but not the tabs the snapshot
  // named. Answering from it made password managers offer autofill for the
  // site that happened to be open before the restart.
  test('ignores a snapshot left by a previous session', async () => {
    const { chrome } = loadWorkerTabs(
      { query: jest.fn(() => Promise.resolve([{ id: 9, active: true, windowId: 0 }])) },
      {
        snapshot: {
          windowId: 7,
          updatedAt: Date.now() - 10 * 60 * 1000,
          tabs: [{ id: 1, windowId: 7, active: true, url: 'https://old-session.example/', title: 'Old' }]
        }
      }
    );

    await expect(chrome.tabs.query({ active: true, currentWindow: true }))
      .resolves.toEqual([{ id: 9, active: true, windowId: 0 }]);
  }, 10000);

  test('exposes the native query so chrome.windows can read live tabs', async () => {
    const nativeQuery = jest.fn(() => Promise.resolve([]));
    const { chrome } = loadWorkerTabs({ query: nativeQuery });

    expect(typeof chrome.tabs.__naptureNativeQuery).toBe('function');
    await expect(chrome.tabs.__naptureNativeQuery({})).resolves.toEqual([]);
    expect(nativeQuery).toHaveBeenCalledWith({});
  });
});

// chrome.contextMenus is missing in Electron. The worker keeps the registry,
// persists it for the main process, and turns the bridged click back into an
// onClicked event.
describe('service worker context menus shim', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../napture/extension-api-shim.js'), 'utf8');
  const code = extractFunction(source, 'installNaptureContextMenusShim');

  function loadWorkerMenus() {
    const store = {};
    let onMessage = null;
    const chrome = {
      runtime: {
        id: 'test-extension',
        onMessage: { addListener: (listener) => { onMessage = listener; } }
      },
      storage: {
        local: {
          get: (key, callback) => {
            callback({ [key]: store[key] });
            return undefined;
          },
          set: (value) => {
            Object.assign(store, value);
            return undefined;
          }
        }
      }
    };
    const context = vm.createContext({ chrome, Promise, Map, Set, Array, String, Object, Date, setTimeout, console });
    vm.runInContext(`${code}\ninstallNaptureContextMenusShim();`, context);
    return { chrome, store, fire: (message) => onMessage(message) };
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

  test('persists registered menus and applies update, remove and removeAll', async () => {
    const { chrome, store } = loadWorkerMenus();

    expect(chrome.contextMenus.create({ id: 'fill', title: 'Autofill', contexts: ['page'] })).toBe('fill');
    chrome.contextMenus.create({ id: 'parent', title: 'Password' });
    chrome.contextMenus.create({ id: 'child', parentId: 'parent', title: 'Copy' });
    chrome.contextMenus.update('fill', { enabled: false });
    await settle();

    expect(store.__napture_context_menus_v1).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'fill', title: 'Autofill', enabled: false })
    ]));
    expect(store.__napture_context_menus_v1.map((item) => item.id)).toEqual(expect.arrayContaining(['parent', 'child']));

    chrome.contextMenus.remove('parent');
    await settle();
    expect(store.__napture_context_menus_v1.map((item) => item.id)).toEqual(['fill']);

    chrome.contextMenus.removeAll();
    await settle();
    expect(store.__napture_context_menus_v1).toEqual([]);
  });

  test('dispatches onClicked from the bridged click message and toggles checkbox items', async () => {
    const { chrome, store, fire } = loadWorkerMenus();
    const listener = jest.fn();
    chrome.contextMenus.onClicked.addListener(listener);
    chrome.contextMenus.create({ id: 'check', title: 'Enabled', type: 'checkbox', checked: false });
    await settle();

    fire({
      type: '__napture_context_menu_clicked',
      info: { menuItemId: 'check', pageUrl: 'https://discord.com/' },
      tab: { id: 7 }
    });
    await settle();

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ menuItemId: 'check', checked: true, pageUrl: 'https://discord.com/' }),
      { id: 7 }
    );
    expect(store.__napture_context_menus_v1[0].checked).toBe(true);
  });

  test('ignores unrelated runtime messages', async () => {
    const { chrome, fire } = loadWorkerMenus();
    const listener = jest.fn();
    chrome.contextMenus.onClicked.addListener(listener);

    fire({ type: 'some-other-message' });
    await settle();

    expect(listener).not.toHaveBeenCalled();
  });
});

// Password managers touch chrome.windows while their worker starts; Electron
// exposes no such API at all, so windows come from the popup tab snapshot.
describe('service worker windows shim', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../napture/extension-api-shim.js'), 'utf8');
  const code = extractFunction(source, 'installNaptureWindowsShim');

  function loadWorkerWindows(windows, options = {}) {
    const manifest = options.manifest || { permissions: ['tabs'], host_permissions: [] };
    const snapshot = options.snapshot !== undefined ? options.snapshot : {
      windowId: 7,
      updatedAt: Date.now(),
      tabs: [
        { id: 1, windowId: 7, index: 0, active: true, url: 'https://discord.com/channels/1', title: 'Discord' },
        { id: 2, windowId: 7, index: 1, active: false, url: 'https://example.com/', title: 'Example' },
        { id: 3, windowId: 8, index: 0, active: true, url: 'https://second.example/', title: 'Second' }
      ]
    };
    const chrome = {
      runtime: { id: 'test-extension', getManifest: () => manifest },
      storage: {
        local: {
          get: (key, callback) => {
            callback(snapshot ? { [key]: snapshot } : {});
            return undefined;
          }
        }
      },
      tabs: options.tabs,
      windows
    };
    const intervals = [];
    const context = vm.createContext({
      chrome, Promise, Date, Array, Object, String, Map,
      setTimeout,
      setInterval: jest.fn((fn) => { intervals.push(fn); return intervals.length; }),
      console
    });
    vm.runInContext(`${code}\ninstallNaptureWindowsShim();`, context);
    return { chrome, intervals, poll: async () => { intervals[intervals.length - 1](); await new Promise((r) => setTimeout(r, 0)); } };
  }

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  test('describes real windows from the popup tab snapshot', async () => {
    const { chrome } = loadWorkerWindows();

    const windows = await chrome.windows.getAll({ populate: true });
    expect(windows).toEqual([
      expect.objectContaining({ id: 7, focused: true, type: 'normal', state: 'normal' }),
      expect.objectContaining({ id: 8, focused: false })
    ]);
    expect(windows[0].tabs.map((tab) => tab.id)).toEqual([1, 2]);
    expect(windows[1].tabs.map((tab) => tab.id)).toEqual([3]);

    await expect(chrome.windows.getCurrent()).resolves.toMatchObject({ id: 7, focused: true });
    await expect(chrome.windows.getLastFocused()).resolves.toMatchObject({ id: 7 });
    await expect(chrome.windows.get(8)).resolves.toMatchObject({ id: 8 });
    await expect(chrome.windows.get(chrome.windows.WINDOW_ID_CURRENT)).resolves.toMatchObject({ id: 7 });
    // Unknown ids resolve to the current window instead of throwing.
    await expect(chrome.windows.get(999)).resolves.toMatchObject({ id: 7 });

    expect(chrome.windows.WINDOW_ID_NONE).toBe(-1);
    expect(chrome.windows.WINDOW_ID_CURRENT).toBe(-2);
    expect(typeof chrome.windows.onFocusChanged.addListener).toBe('function');
  });

  test('supports callback-style window getters', async () => {
    const { chrome } = loadWorkerWindows();

    const result = await new Promise((resolve) => chrome.windows.getAll({ populate: false }, resolve));
    expect(result.map((win) => win.id)).toEqual([7, 8]);
  });

  test('hides window tab urls and titles from a background extension without tab access', async () => {
    const { chrome } = loadWorkerWindows(undefined, {
      manifest: { permissions: ['storage'], host_permissions: [] }
    });

    const windows = await chrome.windows.getAll({ populate: true });
    const tabs = windows.flatMap((win) => win.tabs || []);
    expect(tabs.map((tab) => tab.id)).toEqual([1, 2, 3]);
    expect(tabs.map((tab) => tab.url)).toEqual(['', '', '']);
    expect(tabs.map((tab) => tab.title)).toEqual(['', '', '']);
  });

  // Right after a restart no popup has published a snapshot yet, but Electron
  // already reports every Napture tab with its window and active flag.
  test('describes the browser from the live tab list when no popup has run', async () => {
    const { chrome } = loadWorkerWindows(undefined, {
      snapshot: null,
      tabs: {
        query: () => Promise.resolve([
          { id: 4, windowId: 9, index: 0, active: true, url: 'https://bank.example/login', title: 'Bank' },
          { id: 5, windowId: 9, index: 1, active: false, url: 'https://news.example/', title: 'News' },
          { id: 6, windowId: 9, index: 2, active: false, url: 'chrome-extension://test-extension/popup.html' }
        ])
      }
    });

    const current = await chrome.windows.getCurrent({ populate: true });
    expect(current).toMatchObject({ id: 9, focused: true, type: 'normal' });
    expect(current.tabs.map((tab) => tab.id)).toEqual([4, 5]);
    await expect(chrome.windows.getAll({ populate: false })).resolves.toEqual([
      expect.objectContaining({ id: 9, focused: true })
    ]);
  });

  test('prefers the live tab list over a snapshot from a previous session', async () => {
    const { chrome } = loadWorkerWindows(undefined, {
      snapshot: {
        windowId: 7,
        updatedAt: Date.now() - 10 * 60 * 1000,
        tabs: [{ id: 1, windowId: 7, active: true, url: 'https://old-session.example/', title: 'Old' }]
      },
      tabs: {
        query: () => Promise.resolve([
          { id: 8, windowId: 3, active: true, url: 'https://bank.example/login', title: 'Bank' }
        ])
      }
    });

    const current = await chrome.windows.getCurrent({ populate: true });
    expect(current.id).toBe(3);
    expect(current.tabs.map((tab) => tab.id)).toEqual([8]);
  });

  // Chrome reports which window has focus so extensions can refresh their
  // popup and toolbar; Electron reports nothing. Follow the window holding the
  // active tab and announce changes, including losing focus when no page is
  // open (Chrome's WINDOW_ID_NONE).
  test('announces window focus changes without native focus events', async () => {
    let pages = [
      { id: 1, windowId: 7, active: true, url: 'https://bank.example/login', title: 'Bank' },
      { id: 2, windowId: 8, active: false, url: 'https://news.example/', title: 'News' }
    ];
    const { chrome, poll } = loadWorkerWindows(undefined, {
      snapshot: null,
      tabs: { __naptureNativeQuery: () => Promise.resolve(pages), query: () => Promise.resolve(pages) }
    });
    await flush();

    const focused = [];
    chrome.windows.onFocusChanged.addListener((id) => focused.push(id));
    expect(chrome.windows.onFocusChanged.hasListeners()).toBe(true);

    // Only changes after the extension subscribed are reported.
    await poll();
    expect(focused).toEqual([]);

    pages = pages.map((tab) => ({ ...tab, active: tab.id === 2 }));
    await poll();
    expect(focused).toEqual([8]);

    pages = [];
    await poll();
    expect(focused).toEqual([8, chrome.windows.WINDOW_ID_NONE]);

    await expect(chrome.windows.getLastFocused()).resolves.toMatchObject({ id: -1 });
  });

  test('does not resurrect windows named only by an old snapshot', async () => {
    const { chrome } = loadWorkerWindows(undefined, {
      snapshot: {
        windowId: 7,
        updatedAt: Date.now() - 10 * 60 * 1000,
        tabs: [{ id: 1, windowId: 7, active: true, url: 'https://old-session.example/', title: 'Old' }]
      },
      tabs: { query: () => Promise.resolve([]) }
    });

    await expect(chrome.windows.getAll({ populate: true })).resolves.toEqual([
      expect.objectContaining({ id: -1, tabs: [] })
    ]);
  }, 10000);
});

describe('extension API shim for omitted APIs', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../napture/extension-api-shim.js'), 'utf8');
  const code = extractFunction(source, 'installExtensionApiShim');

  function loadApi() {
    const chrome = {
      runtime: { id: 'test-extension', getURL: (p) => 'chrome-extension://test-extension' + p },
      tabs: { onUpdated: { addListener: jest.fn() } },
      action: { onClicked: { addListener: jest.fn() } }
    };
    const context = vm.createContext({ chrome, Promise, Object, Proxy });
    vm.runInContext(`${code}\ninstallExtensionApiShim();`, context);
    return chrome;
  }

  test('provides commands, extension, idle, offscreen and the MV2 alias', async () => {
    const chrome = loadApi();

    expect(chrome.browserAction).toBe(chrome.action);
    await expect(chrome.commands.getAll()).resolves.toEqual([]);
    expect(typeof chrome.commands.onCommand.addListener).toBe('function');
    await expect(new Promise((resolve) => chrome.extension.isAllowedFileSchemeAccess(resolve))).resolves.toBe(false);
    await expect(new Promise((resolve) => chrome.extension.isAllowedIncognitoAccess(resolve))).resolves.toBe(false);
    expect(chrome.extension.getURL('/popup.html')).toBe('chrome-extension://test-extension/popup.html');
    await expect(chrome.idle.queryState(60)).resolves.toBe('active');
    expect(typeof chrome.idle.onStateChanged.addListener).toBe('function');
    await expect(chrome.offscreen.createDocument({})).resolves.toBeUndefined();
    expect(typeof chrome.webNavigation.onCommitted.addListener).toBe('function');
  });

  test('never replaces APIs Electron implements', async () => {
    const chrome = {
      runtime: { id: 'test-extension', getURL: (p) => 'chrome-extension://test-extension' + p },
      action: { onClicked: { addListener: jest.fn() } },
      commands: { getAll: () => Promise.resolve(['native']), onCommand: { addListener: jest.fn() } }
    };

    vm.runInContext(`${code}\ninstallExtensionApiShim();`, vm.createContext({ chrome, Promise, Object, Proxy }));

    await expect(chrome.commands.getAll()).resolves.toEqual(['native']);
    expect(chrome.browserAction).toBe(chrome.action);
  });

  test('mirrors shimmed APIs onto Electron separate browser global', async () => {
    const chrome = {
      runtime: { id: 'test-extension', getURL: (p) => 'chrome-extension://test-extension' + p },
      tabs: { onUpdated: { addListener: jest.fn() } },
      action: { onClicked: { addListener: jest.fn() } }
    };
    const browser = { runtime: chrome.runtime, tabs: chrome.tabs };
    const context = vm.createContext({ chrome, browser, Promise, Object, Proxy });

    vm.runInContext(`${code}\ninstallExtensionApiShim();`, context);

    expect(browser.windows).toBe(chrome.windows);
    expect(browser.contextMenus).toBe(chrome.contextMenus);
    expect(typeof browser.windows.onFocusChanged.addListener).toBe('function');
  });

  // Electron ships a partial chrome.extension in workers; Dark Reader aborts
  // when isAllowedFileSchemeAccess is missing from it.
  test('completes a partially implemented chrome.extension', async () => {
    const chrome = {
      runtime: { id: 'test-extension', getURL: (p) => 'chrome-extension://test-extension' + p },
      extension: { getURL: (p) => 'native' + p },
      action: { onClicked: { addListener: jest.fn() } }
    };

    vm.runInContext(`${code}\ninstallExtensionApiShim();`, vm.createContext({ chrome, Promise, Object, Proxy }));

    await expect(new Promise((resolve) => chrome.extension.isAllowedFileSchemeAccess(resolve))).resolves.toBe(false);
    expect(chrome.extension.getURL('/x')).toBe('native/x');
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
    expect(typeof window.chrome.windows.create).toBe('function');

    await expect(tabs.create({ url: 'chrome-extension://test-extension/settings.html#/' }))
      .resolves.toMatchObject({ id: 11 });
    expect(bridge.create).toHaveBeenCalledWith({ url: 'chrome-extension://test-extension/settings.html#/' });

    // Bitwarden opens its import page through chrome.windows.create; a missing
    // method made the menu item throw and look unresponsive.
    await expect(window.chrome.windows.create({
      url: 'chrome-extension://test-extension/popup/index.html?uilocation=popout#/import',
      type: 'popup'
    })).resolves.toMatchObject({ id: 3 });
    expect(bridge.createWindow).toHaveBeenCalledWith({
      url: 'chrome-extension://test-extension/popup/index.html?uilocation=popout#/import',
      type: 'popup'
    });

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

    // chrome.windows is missing in Electron; password managers use it at boot.
    await expect(window.chrome.windows.getAll({ populate: true }))
      .resolves.toEqual([{ id: 3, focused: true }]);
    expect(bridge.getAllWindows).toHaveBeenCalledWith({ populate: true });
    await expect(window.chrome.windows.get(3, { populate: true }))
      .resolves.toMatchObject({ id: 3 });
    expect(bridge.getWindow).toHaveBeenCalledWith(3, { populate: true });
    await expect(window.chrome.windows.getLastFocused())
      .resolves.toMatchObject({ id: 3, focused: true });
    expect(bridge.getLastFocusedWindow).toHaveBeenCalledWith({});
    expect(window.chrome.windows.WINDOW_ID_NONE).toBe(-1);
    expect(window.chrome.windows.WINDOW_ID_CURRENT).toBe(-2);
    expect(typeof window.chrome.windows.onFocusChanged.addListener).toBe('function');
  });

  test('keeps the extension APIs and tab events Electron already exposed', () => {
    const { window, chrome } = loadInstaller(file, name);

    expect(window.chrome.runtime).toBe(chrome.runtime);
    expect(window.chrome.storage).toBe(chrome.storage);
    expect(window.chrome.i18n).toBe(chrome.i18n);
    expect(window.chrome.tabs.onUpdated).toBe(chrome.tabs.onUpdated);
  });

  test('mirrors repaired chrome onto the separate browser global', () => {
    const { window, browser } = loadInstaller(file, name);

    expect(window.browser).toBe(window.chrome);
    expect(browser.windows).toBe(window.chrome.windows);
    expect(typeof browser.tabs.create).toBe('function');
    expect(typeof browser.windows.onFocusChanged.addListener).toBe('function');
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
    expect(typeof window.chrome.windows.create).toBe('function');
  });

  test('leaves a healthy wrapper untouched', () => {
    const { window, timers } = loadInstaller(file, name);
    const wrapped = window.chrome;

    timers[0]();

    expect(window.chrome).toBe(wrapped);
  });
});

// chrome.privacy is missing in Electron, so Bitwarden's "make Bitwarden your
// default password manager" callout rejected while writing the browser's
// autofill settings and the button looked dead.
describe.each(['extension-api-shim.js', 'extension-popup-preload.js', 'tab-preload.js'])(
  '%s privacy shim',
  (file) => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../napture', file), 'utf8');
    const code = extractFunction(source, 'installNapturePrivacyShim');

    function loadPrivacy(stored) {
      const store = Object.assign({}, stored);
      const chrome = {
        storage: {
          local: {
            get: (key, callback) => {
              callback({ [key]: store[key] });
            },
            set: (value) => {
              Object.assign(store, value);
            }
          }
        }
      };
      const context = vm.createContext({ chrome, Promise, Object, Proxy, setTimeout, console });
      vm.runInContext(`${code}\ninstallNapturePrivacyShim();`, context);
      return { chrome, store };
    }

    test('reports unowned settings as controllable and remembers writes', async () => {
      const { chrome, store } = loadPrivacy();

      await expect(chrome.privacy.services.passwordSavingEnabled.get({}))
        .resolves.toEqual({ value: true, levelOfControl: 'controllable_by_this_extension' });

      await chrome.privacy.services.autofillAddressEnabled.set({ value: false });
      await chrome.privacy.services.autofillCreditCardEnabled.set({ value: false });
      await chrome.privacy.services.passwordSavingEnabled.set({ value: false });

      expect(store.__napture_privacy_settings_v1).toMatchObject({
        'services.passwordSavingEnabled': false,
        'services.autofillAddressEnabled': false,
        'services.autofillCreditCardEnabled': false
      });
      // Bitwarden only counts the override as applied when the setting names
      // this extension as its controller.
      await expect(chrome.privacy.services.passwordSavingEnabled.get({}))
        .resolves.toEqual({ value: false, levelOfControl: 'controlled_by_this_extension' });
    });

    test('reads settings another context persisted', async () => {
      const { chrome } = loadPrivacy({
        __napture_privacy_settings_v1: { 'services.passwordSavingEnabled': false }
      });

      const result = await new Promise((resolve) =>
        chrome.privacy.services.passwordSavingEnabled.get({}, resolve));

      expect(result).toEqual({ value: false, levelOfControl: 'controlled_by_this_extension' });
      // Nodes stay plain objects so awaiting one never stalls on a thenable.
      expect(chrome.privacy.network.networkPredictionEnabled.then).toBeUndefined();
    });
  }
);

// Extension pages (settings, dashboards) also boot code that reads APIs
// Electron leaves undefined. Both preloads install the same small shim.
describe.each(['extension-popup-preload.js', 'tab-preload.js'])('%s page API shim', (file) => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../napture', file), 'utf8');
  const code = extractFunction(source, 'installNaptureExtensionApiShim');

  function loadPageApi() {
    const chrome = {
      runtime: { id: 'test-extension', getURL: (p) => 'chrome-extension://test-extension' + p },
      action: { onClicked: { addListener: jest.fn() } }
    };
    vm.runInContext(`${code}\ninstallNaptureExtensionApiShim();`, vm.createContext({ chrome, Promise, Object }));
    return chrome;
  }

  test('provides the APIs extensions probe on load', async () => {
    const chrome = loadPageApi();

    expect(chrome.browserAction).toBe(chrome.action);
    await expect(chrome.commands.getAll()).resolves.toEqual([]);
    await expect(new Promise((resolve) => chrome.extension.isAllowedFileSchemeAccess(resolve))).resolves.toBe(false);
    expect(chrome.extension.getURL('/settings.html')).toBe('chrome-extension://test-extension/settings.html');
    await expect(chrome.idle.queryState(60)).resolves.toBe('active');
    await expect(chrome.offscreen.hasDocument()).resolves.toBe(false);
  });

  test('bridges context menus registered from the page', async () => {
    const store = {};
    let onMessage = null;
    const chrome = {
      runtime: {
        id: 'test-extension',
        getURL: (p) => 'chrome-extension://test-extension' + p,
        onMessage: { addListener: (fn) => { onMessage = fn; } }
      },
      storage: {
        local: {
          get(key, callback) { callback({ [key]: store[key] }); },
          set(value) { Object.assign(store, value); }
        }
      }
    };
    const changed = jest.fn();
    const context = vm.createContext({
      chrome,
      Promise,
      Object,
      setTimeout,
      window: { __naptureExtensionTabs: { contextMenusChanged: changed } }
    });
    vm.runInContext(`${code}\ninstallNaptureExtensionApiShim();`, context);
    const menus = chrome.contextMenus;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    expect(menus.create({ id: 'fill', title: 'Autofill', contexts: ['page'] })).toBe('fill');
    menus.create({ id: 'parent', title: 'Password' });
    menus.create({ id: 'child', parentId: 'parent', title: 'Copy' });
    await settle();

    expect(store.__napture_context_menus_page_v1.map((item) => item.id)).toEqual(['fill', 'parent', 'child']);
    expect(changed).toHaveBeenCalled();

    const listener = jest.fn();
    menus.onClicked.addListener(listener);
    onMessage({ type: '__napture_context_menu_clicked', info: { menuItemId: 'fill' }, tab: { id: 4 } });
    expect(listener).toHaveBeenCalledWith({ menuItemId: 'fill' }, { id: 4 });

    menus.remove('parent');
    await settle();
    expect(store.__napture_context_menus_page_v1.map((item) => item.id)).toEqual(['fill']);

    menus.removeAll();
    await settle();
    expect(store.__napture_context_menus_page_v1).toEqual([]);
  });
});
