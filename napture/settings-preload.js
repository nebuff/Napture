'use strict';

// Preload for the Settings window. The page is local, so it gets only the
// bridge methods it needs to read and change settings.
const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel, callback) => {
  const subscription = (event, ...args) => callback(...args);
  ipcRenderer.on(channel, subscription);
  return () => ipcRenderer.removeListener(channel, subscription);
};

contextBridge.exposeInMainWorld('naptureAPI', {
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  downloadUpdatePackage: () => ipcRenderer.invoke('download-update-package'),
  onUpdateDownloadProgress: (callback) => subscribe('update-download-progress', (data) => callback(data)),
  onUpdateDownloadState: (callback) => subscribe('update-download-state', (data) => callback(data)),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSetting: (key, value) => ipcRenderer.invoke('save-setting', { key, value }),
  openNetWatchBlocklist: () => ipcRenderer.invoke('netwatch:open-blocklist'),
  getNetworkSpeed: () => ipcRenderer.invoke('network-limiter:get-speed'),
  onSettingChanged: (callback) => subscribe('setting-changed', (data) => callback(data)),
  onSettingsNavigate: (callback) => subscribe('settings-navigate', (data) => callback(data)),
  getDrmStatus: async () => {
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
      // AAC is what Spotify uses; a successful access object means the CDM is
      // installed and EME can create a MediaKeys session for it.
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
  },
  replayTour: () => ipcRenderer.invoke('tour:replay'),
  triggerToolbarCustomize: () => ipcRenderer.invoke('trigger-toolbar-customize'),
  importBookmarksFile: (filePath) => ipcRenderer.invoke('import-bookmarks-file', filePath),
  importBrowserData: (browser, types) => ipcRenderer.invoke('import-browser-data', browser, types),
  onBrowserDataImported: (callback) => subscribe('browser-data-imported', (data) => callback(data)),
  saveBookmarksTree: (tree, options) => ipcRenderer.invoke('save-bookmarks-tree', tree, options),
  selectDownloadDirectory: () => ipcRenderer.invoke('select-download-directory'),
  resetAllSettings: () => ipcRenderer.invoke('reset-all-settings'),
  resetAllData: () => ipcRenderer.invoke('reset-all-data'),
  deleteNapture: (confirmation) => ipcRenderer.invoke('delete-napture', confirmation),
  clearBrowsingData: (options) => ipcRenderer.invoke('clear-browsing-data', options),
  isDefaultBrowser: () => ipcRenderer.invoke('is-default-browser'),
  makeDefaultBrowser: () => ipcRenderer.invoke('make-default-browser'),
  getSystemPageTheme: () => ipcRenderer.invoke('system-page-theme'),
  onSystemPageThemeChanged: (callback) => subscribe('system-page-theme-changed', (theme) => callback(theme)),
  extensionsList: () => ipcRenderer.invoke('extensions:list'),
  extensionsInstall: (input) => ipcRenderer.invoke('extensions:install', input),
  extensionsRemove: (extensionId) => ipcRenderer.invoke('extensions:remove', extensionId),
  onExtensionsChanged: (callback) => subscribe('extensions-changed', (data) => callback(data)),
  getContainers: () => ipcRenderer.invoke('containers:get-state'),
  createContainer: (data) => ipcRenderer.invoke('containers:create', data),
  updateContainer: (id, patch) => ipcRenderer.invoke('containers:update', { id, patch }),
  deleteContainer: (id) => ipcRenderer.invoke('containers:delete', { id }),
  setContainerSite: (url, containerId) => ipcRenderer.invoke('containers:set-site', { url, containerId }),
  clearContainerData: (id) => ipcRenderer.invoke('containers:clear-data', { id }),
  onContainersChanged: (callback) => subscribe('containers-changed', (state) => callback(state)),
  getSiteData: (containerId) => ipcRenderer.invoke('site-data:list', { containerId }),
  clearSiteData: (payload) => ipcRenderer.invoke('site-data:clear', payload),
  clearAllSiteData: (containerId) => ipcRenderer.invoke('site-data:clear-all', { containerId }),
  setSiteAdblockAllowlist: (payload) => ipcRenderer.invoke('adblock:set-site-allowlist', payload),
  setBlockAiSiteRules: (payload) => ipcRenderer.invoke('block-ai:set-site-features', payload),
  onSiteDataChanged: (callback) => subscribe('site-data-changed', () => callback()),
  syncGetStatus: () => ipcRenderer.invoke('sync:get-status'),
  syncCreateLinkCode: (name) => ipcRenderer.invoke('sync:create-link-code', name),
  syncCheckLink: () => ipcRenderer.invoke('sync:check-link'),
  syncJoinLinkCode: (code, name) => ipcRenderer.invoke('sync:join-link-code', { code, name }),
  syncChooseFirstSync: (choice) => ipcRenderer.invoke('sync:choose-first-sync', choice),
  syncNow: () => ipcRenderer.invoke('sync:sync-now'),
  syncUnlink: () => ipcRenderer.invoke('sync:unlink'),
  grimoireStatus: () => ipcRenderer.invoke('grimoire:status'),
  grimoireUnlink: (linkId) => ipcRenderer.invoke('grimoire:unlink', linkId),
  openGrimoireShelf: () => ipcRenderer.invoke('grimoire:open-shelf'),
  devGetState: () => ipcRenderer.invoke('dev:get-state'),
  devSeedTestData: (options) => ipcRenderer.invoke('dev:seed-test-data', options),
  devClearTestData: () => ipcRenderer.invoke('dev:clear-test-data'),
  devRunMemorySaver: () => ipcRenderer.invoke('dev:run-memory-saver'),
  devReloadChrome: () => ipcRenderer.invoke('dev:reload-chrome'),
  devToggleDevTools: () => ipcRenderer.invoke('dev:toggle-dev-tools'),
  devClearSwapArchive: () => ipcRenderer.invoke('dev:clear-swap-archive'),
  devOpenPath: (target) => ipcRenderer.invoke('dev:open-path', target)
});
