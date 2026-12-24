'use strict';

// Secondary windows and overlays only run Napture's own local pages. They must
// receive a narrow preload bridge for the page they show, and the main process
// must deny navigation and new windows for them.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const NAPTURE = path.join(ROOT, 'napture');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function loadBridge(file) {
  const source = read(path.join('napture', file));
  const calls = [];
  const listeners = [];

  const ipcRenderer = {
    send: (channel, ...args) => calls.push({ type: 'send', channel, args }),
    invoke: (channel, ...args) => {
      calls.push({ type: 'invoke', channel, args });
      return Promise.resolve();
    },
    sendSync: (channel) => {
      calls.push({ type: 'sendSync', channel });
      return 'en-US';
    },
    on: (channel, fn) => listeners.push({ channel, fn }),
    removeListener: (channel, fn) => {
      const index = listeners.findIndex((entry) => entry.channel === channel && entry.fn === fn);
      if (index !== -1) listeners.splice(index, 1);
    }
  };

  let exposedName = null;
  let exposedApi = null;
  const contextBridge = {
    exposeInMainWorld: (name, api) => {
      exposedName = name;
      exposedApi = api;
    }
  };
  const customRequire = (id) => {
    if (id === 'electron') return { contextBridge, ipcRenderer };
    if (id === './i18n') return { t: (key) => `t:${key}`, getLocale: () => ({}) };
    throw new Error(`Unexpected require in ${file}: ${id}`);
  };

  vm.runInNewContext(
    source,
    { require: customRequire, process: { argv: [] }, console, setTimeout, clearTimeout },
    { filename: file }
  );

  return { name: exposedName, api: exposedApi, calls, listeners };
}

const expectedKeys = {
    'settings-preload.js': [
      'checkForUpdates', 'clearAllSiteData', 'clearBrowsingData', 'clearContainerData',
      'clearSiteData', 'createContainer', 'deleteContainer', 'deleteNapture', 'devClearSwapArchive',
      'devClearTestData', 'devGetState', 'devOpenPath', 'devReloadChrome',
      'devRunMemorySaver', 'devSeedTestData', 'devToggleDevTools', 'downloadUpdatePackage',
      'extensionsInstall', 'extensionsList', 'extensionsRemove', 'getContainers',
      'getDrmStatus', 'getNetworkSpeed', 'getSettings', 'getSiteData', 'getSystemPageTheme', 'grimoireStatus',
      'grimoireUnlink', 'importBookmarksFile', 'importBrowserData', 'installUpdate',
      'isDefaultBrowser', 'makeDefaultBrowser', 'onBrowserDataImported', 'onContainersChanged',
      'onExtensionsChanged', 'onSettingChanged', 'onSettingsNavigate', 'onSiteDataChanged',
      'onSystemPageThemeChanged', 'onUpdateDownloadProgress', 'onUpdateDownloadState', 'openExternal',
      'openGrimoireShelf', 'openNetWatchBlocklist', 'replayTour', 'resetAllData', 'resetAllSettings',
      'saveBookmarksTree', 'saveSetting', 'selectDownloadDirectory', 'setBlockAiSiteRules',
      'setContainerSite', 'setSiteAdblockAllowlist', 'syncCheckLink', 'syncChooseFirstSync',
      'syncCreateLinkCode', 'syncGetStatus', 'syncJoinLinkCode', 'syncNow', 'syncUnlink',
      'triggerToolbarCustomize', 'updateContainer'
    ],
    'tour-thanks-preload.js': ['windowClose'],
    'updater-preload.js': [
      'cancelUpdate', 'onUpdateDownloadCancelled', 'onUpdateDownloadError', 'onUpdateDownloadProgress'
    ],
    'permission-prompt-preload.js': [
      'onPermissionPrompt', 'respondPermission', 'setPermissionPromptHeight', 'translate'
    ],
    'omnibar-popup-preload.js': [
      'activeWidgetsOverlayHover', 'getHistory', 'getRecentDownloads', 'getSuggestions',
      'hideOmnibarPopup', 'loadFaviconImage', 'omnibarPopupAction', 'onDownloadUpdated',
      'setOmnibarPopupHeight', 'startDragDownload', 'updateSuggestionsOverlay'
    ],
    'context-menu-preload.js': [
      'bookmarkMenuDrag', 'contextMenuAction', 'loadFaviconImage', 'setContextMenuHovered'
    ],
    'page-color-picker-preload.js': ['cancelPageColorPick', 'finishPageColorPick'],
    'importer-preload.js': ['onImportProgress'],
    'sync-progress-preload.js': ['cancelSync', 'closeWindow', 'onSyncProgress'],
    'startup-preload.js': ['cancelSync', 'onStartupProgress'],
  'suggestions-preload.js': ['selectSuggestion']
};

describe('Secondary window and overlay preload bridges', () => {
  test.each(Object.entries(expectedKeys))('%s exposes only the APIs its page needs', (file, keys) => {
    const bridge = loadBridge(file);

    expect(bridge.name).toBe('naptureAPI');
    expect(Object.keys(bridge.api).sort()).toEqual([...keys].sort());
  });

  test('each bridge reaches its own IPC channel', () => {
    const settings = loadBridge('settings-preload.js');
    settings.api.saveSetting('theme', 'dark');
    expect(settings.calls).toContainEqual({
      type: 'invoke',
      channel: 'save-setting',
      args: [{ key: 'theme', value: 'dark' }]
    });

    const tourThanks = loadBridge('tour-thanks-preload.js');
    tourThanks.api.windowClose();
    expect(tourThanks.calls).toContainEqual({ type: 'send', channel: 'window-close', args: [] });

    const updater = loadBridge('updater-preload.js');
    updater.api.cancelUpdate();
    expect(updater.calls).toContainEqual({ type: 'invoke', channel: 'cancel-update', args: [] });

    const permission = loadBridge('permission-prompt-preload.js');
    permission.api.respondPermission({ requestId: 1, choice: 'allow' });
    expect(permission.calls).toContainEqual({
      type: 'send',
      channel: 'permission-prompt:respond',
      args: [{ requestId: 1, choice: 'allow' }]
    });

    const omnibar = loadBridge('omnibar-popup-preload.js');
    omnibar.api.omnibarPopupAction('open-url', { url: 'napture://downloads' });
    expect(omnibar.calls).toContainEqual({
      type: 'send',
      channel: 'omnibar-popup-action',
      args: [{ action: 'open-url', data: { url: 'napture://downloads' } }]
    });

    const contextMenu = loadBridge('context-menu-preload.js');
    contextMenu.api.contextMenuAction(3);
    expect(contextMenu.calls).toContainEqual({
      type: 'send',
      channel: 'context-menu-action',
      args: [3]
    });

    const colorPicker = loadBridge('page-color-picker-preload.js');
    colorPicker.api.finishPageColorPick({ color: '#112233' });
    expect(colorPicker.calls).toContainEqual({
      type: 'send',
      channel: 'finish-page-color-pick',
      args: [{ color: '#112233' }]
    });

    const suggestions = loadBridge('suggestions-preload.js');
    suggestions.api.selectSuggestion({ url: 'https://example.com' });
    expect(suggestions.calls).toContainEqual({
      type: 'send',
      channel: 'select-suggestion',
      args: [{ url: 'https://example.com' }]
    });
  });

  test('event subscriptions in the narrow bridges can be removed', () => {
    const permission = loadBridge('permission-prompt-preload.js');
    const seen = [];
    const off = permission.api.onPermissionPrompt((payload) => seen.push(payload));

    expect(permission.listeners).toHaveLength(1);
    expect(permission.listeners[0].channel).toBe('permission-prompt:show');
    permission.listeners[0].fn({}, { requestId: 7 });
    expect(seen).toEqual([{ requestId: 7 }]);

    off();
    expect(permission.listeners).toHaveLength(0);

    const importer = loadBridge('importer-preload.js');
    importer.api.onImportProgress(() => {});
    expect(importer.listeners.map((entry) => entry.channel)).toEqual(['import-progress']);
  });
});

describe('Main-process navigation lock', () => {
  const { lockNavigation } = require('../../napture/main/navigation-lock');

  test('denies new windows and every navigation event', () => {
    const handlers = {};
    const webContents = {
      setWindowOpenHandler: jest.fn(),
      on: jest.fn((event, handler) => { handlers[event] = handler; })
    };

    lockNavigation(webContents);

    expect(webContents.setWindowOpenHandler).toHaveBeenCalledTimes(1);
    const openHandler = webContents.setWindowOpenHandler.mock.calls[0][0];
    expect(openHandler({ url: 'https://example.com' })).toEqual({ action: 'deny' });

    for (const eventName of ['will-navigate', 'will-redirect', 'will-frame-navigate']) {
      expect(typeof handlers[eventName]).toBe('function');
      const event = { preventDefault: jest.fn() };
      handlers[eventName](event);
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
    }
  });
});

describe('Secondary windows and overlays use narrow bridges with navigation locked', () => {
  const mainJs = read('napture/main.js');
  const overlaysJs = read('napture/main/overlays.js');
  const updaterJs = read('napture/main/updater.js');

  test('main.js wires the narrow preloads and locks the secondary windows', () => {
    expect(mainJs).toMatch(/settingsWindow = new BrowserWindow\([\s\S]*?preload: path\.join\(__dirname, 'settings-preload\.js'\)[\s\S]*?lockNavigation\(settingsWindow\.webContents\)/);
    expect(mainJs).toMatch(/const win = new BrowserWindow\([\s\S]*?preload: path\.join\(__dirname, 'tour-thanks-preload\.js'\)[\s\S]*?lockNavigation\(win\.webContents\)/);
    expect(mainJs).toMatch(/importerWindow = new BrowserWindow\([\s\S]*?preload: path\.join\(__dirname, 'importer-preload\.js'\)[\s\S]*?lockNavigation\(importerWindow\.webContents\)/);
    expect(mainJs).toMatch(/syncProgressWindow = new BrowserWindow\([\s\S]*?preload: path\.join\(__dirname, 'sync-progress-preload\.js'\)[\s\S]*?lockNavigation\(syncProgressWindow\.webContents\)/);
    expect(mainJs).toMatch(/state\.suggestionsView = new WebContentsView\([\s\S]*?preload: path\.join\(__dirname, 'suggestions-preload\.js'\)[\s\S]*?lockNavigation\(state\.suggestionsView\.webContents\)/);

    // Only the browser chrome windows keep the full bridge.
    const fullBridgeUses = mainJs.match(/preload: path\.join\(__dirname, 'preload\.js'\)/g) || [];
    expect(fullBridgeUses).toHaveLength(2);
    expect(mainJs).toMatch(/createWarmWindow\(\)[\s\S]*?preload: path\.join\(__dirname, 'preload\.js'\)/);
    expect(mainJs).toMatch(/function createBrowserWindow[\s\S]*?preload: path\.join\(__dirname, 'preload\.js'\)/);
  });

  test('overlays.js wires the narrow preloads and locks each overlay view', () => {
    expect(overlaysJs).toMatch(/state\.omnibarPopupView = new WebContentsView\([\s\S]*?preload: path\.join\(__dirname, '\.\.', 'omnibar-popup-preload\.js'\)[\s\S]*?lockNavigation\(state\.omnibarPopupView\.webContents\)/);
    expect(overlaysJs).toMatch(/state\.contextMenuView = new WebContentsView\([\s\S]*?preload: path\.join\(__dirname, '\.\.', 'context-menu-preload\.js'\)[\s\S]*?lockNavigation\(state\.contextMenuView\.webContents\)/);
    expect(overlaysJs).toMatch(/state\.pageColorPickerView = new WebContentsView\([\s\S]*?preload: path\.join\(__dirname, '\.\.', 'page-color-picker-preload\.js'\)[\s\S]*?lockNavigation\(state\.pageColorPickerView\.webContents\)/);
    expect(overlaysJs).toMatch(/const view = new WebContentsView\([\s\S]*?preload: path\.join\(__dirname, '\.\.', 'permission-prompt-preload\.js'\)[\s\S]*?lockNavigation\(view\.webContents\)/);
    expect(overlaysJs).not.toContain("'preload.js'");
  });

  test('updater.js wires its narrow preload and locks the updater window', () => {
    expect(updaterJs).toMatch(/const win = new BrowserWindow\([\s\S]*?preload: path\.join\(__dirname, '\.\.', 'updater-preload\.js'\)[\s\S]*?lockNavigation\(win\.webContents\)/);
    expect(updaterJs).not.toContain("path.join(__dirname, '..', 'preload.js')");
  });

  test('every narrow preload file exists', () => {
    for (const file of Object.keys(expectedKeys)) {
      expect(fs.existsSync(path.join(NAPTURE, file))).toBe(true);
    }
  });
});
