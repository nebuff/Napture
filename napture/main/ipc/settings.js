// Settings reset and database maintenance IPC. The teardown spans every
// session and open window, so those helpers are injected from the main process
// rather than reimplemented here.
const blockAi = require('../../block-ai');
const { getPanelLayoutTheme } = require('../../panel-layout-themes');

module.exports = function registerSettingsIpc(deps) {
  const {
    ipcMain,
    app,
    BrowserWindow,
    fs,
    path,
    DEFAULT_MEMORY_TARGET_MB,
    getSetting,
    setSetting,
    resetAllSettings,
    resetAllData,
    optimizeDatabase,
    refreshAllTabBackgrounds,
    getMainWindow,
    containerStore,
    getArchivePath,
    saveDownloadHistory,
    setDownloadHistory,
    syncEngine,
    getAllBrowserSessions,
    tabContainers,
    destroyViewPool,
    browserWindows,
    getWindowState,
    tabViews,
    getSettingsWindow,
    onBlockAiSettingsChanged,
    onUserAgentSettingChanged,
    onNetworkLimiterSettingsChanged,
    onForceDarkModeSettingChanged
  } = deps;

  function getDefaultSettings() {
    const defaultLayoutPreset = getPanelLayoutTheme('chrome');
    return {
      profileName: 'Default User',
      panelLayout: defaultLayoutPreset ? JSON.stringify(defaultLayoutPreset.layout) : undefined,
      theme: 'dark',
      dynamicBackground: true,
      customBackgroundRules: '[]',
      forceDarkMode: false,
      roundedCorners: true,
      enableAnimations: true,
      showHomeBtn: true,
      sidebarWidth: 240,
      sidebarCollapsed: false,
      homeUrl: 'napture://welcome',
      toolbarLayout: JSON.stringify([
        { id: 'home-btn', type: 'system', name: 'Home Button', enabled: true },
        { id: 'sep-1', type: 'separator', name: 'Fixed Separator', enabled: true },
        { id: 'back-btn', type: 'system', name: 'Back Button', enabled: true },
        { id: 'forward-btn', type: 'system', name: 'Forward Button', enabled: true },
        { id: 'reload-btn', type: 'system', name: 'Reload Button', enabled: true },
        { id: 'margin-1', type: 'margin', name: 'Flexible Space', enabled: true },
        { id: 'address-container', type: 'system', name: 'Address Bar & Search', enabled: true }
      ]),
      sidebarBottomLayout: JSON.stringify([
        { id: 'downloads-btn', type: 'system', name: 'Recent Downloads', enabled: true },
        { id: 'history-btn', type: 'system', name: 'Browsing History', enabled: true },
        { id: 'newtab-btn', type: 'system', name: 'New Tab', enabled: true }
      ]),
      defaultZoom: '100',
      folderHoverOpen: false,
      openFolderInMenu: false,
      switchToExistingTab: true,
      fontFamily: 'Inter, Outfit, sans-serif',
      fontSize: 'medium',
      searchEngine: 'duckduckgo',
      addressSuggestions: true,
      inlineAutocomplete: true,
      showFullUrl: false,
      safeBrowsing: 'standard',
      blockCookies: 'incognito',
      cookiePopups: 'reject_all',
      doNotTrack: false,
      sendNaptureUserAgent: true,
      httpsOnly: false,
      adBlock: true,
      adBlockAllowlist: [],
      customFilters: '',
      netwatch: true,
      blockAi: false,
      blockAiFeatures: blockAi.FEATURE_ORDER.slice(),
      blockAiSites: {},
      dnsProvider: 'system',
      customDnsPrimary: '',
      customDnsSecondary: '',
      secureDns: 'cloudflare',
      secureDnsEnabled: false,
      customDohUrl: '',
      dnsOverHttpsMode: 'secure',
      networkLimiterEnabled: false,
      networkLimiterCap: '1mb',
      startupMode: 'restore_all',
      customStartupUrl: '',
      downloadPath: app.getPath('downloads'),
      askSaveLocation: false,
      showDownloadsOverlay: true,
      language: 'en-US',
      spellCheck: true,
      offerTranslate: true,
      memorySaver: true,
      memoryTarget: DEFAULT_MEMORY_TARGET_MB,
      batterySaver: false,
      performanceMode: 'balanced',
      hardwareAcceleration: true,
      liveCaptions: false,
      caretBrowsing: false,
      highContrastOutline: false,
      autoDownloadUpdates: true
    };
  }

  ipcMain.handle('reset-all-settings', () => {
    const defaults = getDefaultSettings();
    // Containers and their site assignments are browsing data, not display
    // preferences. Keep them when resetting preference values.
    const savedContainers = getSetting('containers', null);
    const savedContainerSites = getSetting('containerSites', null);
    resetAllSettings(defaults);
    try {
      if (savedContainers !== null) setSetting('containers', savedContainers);
      if (savedContainerSites !== null) setSetting('containerSites', savedContainerSites);
    } catch (e) {}
    refreshAllTabBackgrounds();
    if (typeof onBlockAiSettingsChanged === 'function') {
      try { onBlockAiSettingsChanged(); } catch (e) {}
    }
    if (typeof onUserAgentSettingChanged === 'function') {
      try { onUserAgentSettingChanged(defaults.sendNaptureUserAgent); } catch (e) {}
    }
    if (typeof onNetworkLimiterSettingsChanged === 'function') {
      try { onNetworkLimiterSettingsChanged(); } catch (e) {}
    }
    if (typeof onForceDarkModeSettingChanged === 'function') {
      try { onForceDarkModeSettingChanged(defaults.forceDarkMode); } catch (e) {}
    }
    const focusedWindow = BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    if (focusedWindow && !focusedWindow.isDestroyed()) {
      getMainWindow().webContents.send('setting-changed', { key: 'ALL_RESET', value: defaults });
    }
    return defaults;
  });

  ipcMain.handle('reset-all-data', async () => {
    const defaults = getDefaultSettings();
    const containerIdsBeforeReset = containerStore.getContainers().map((container) => container.id);
    // Break any sync link first so the other computer is refused on its next
    // sync and keeps its data. Only this computer is cleared below.
    if (syncEngine && typeof syncEngine.unlink === 'function') {
      try {
        await syncEngine.unlink();
      } catch (e) {}
    }
    resetAllData(defaults);
    if (typeof onBlockAiSettingsChanged === 'function') {
      try { onBlockAiSettingsChanged(); } catch (e) {}
    }
    if (typeof onUserAgentSettingChanged === 'function') {
      try { onUserAgentSettingChanged(defaults.sendNaptureUserAgent); } catch (e) {}
    }
    if (typeof onForceDarkModeSettingChanged === 'function') {
      try { onForceDarkModeSettingChanged(defaults.forceDarkMode); } catch (e) {}
    }

    // Sleep archives can contain page state; reset-all-data must remove them.
    try {
      const archiveDir = getArchivePath();
      for (const name of fs.readdirSync(archiveDir)) {
        if (!name.endsWith('.json')) continue;
        try { fs.unlinkSync(path.join(archiveDir, name)); } catch (e) {}
      }
    } catch (e) {}

    // Clear download history
    setDownloadHistory([]);
    saveDownloadHistory();

    // Reset cookie sync state
    if (syncEngine && typeof syncEngine.resetCookiesSyncState === 'function') {
      syncEngine.resetCookiesSyncState();
    }

    // Clear session storage data (cookies, storage, cache) in every container.
    const resetSessions = getAllBrowserSessions();
    for (const containerId of containerIdsBeforeReset) {
      try { resetSessions.push(containerStore.getSessionForContainer(containerId)); } catch (e) {}
    }
    for (const targetSession of resetSessions) {
      try {
        await targetSession.clearStorageData({
          storages: ['cookies', 'localStorage', 'sessionStorage', 'appcache', 'shadercache', 'cachestorage', 'serviceworkers', 'indexdb', 'websql']
        });
        await targetSession.cookies.flushStore();
        await targetSession.clearCache();
        await targetSession.clearHostResolverCache();
      } catch (e) {
        console.error('Error clearing session storage data:', e);
      }
    }
    tabContainers.clear();
    destroyViewPool();

    // Reset tab views and state across all open browser windows
    if (typeof browserWindows !== 'undefined' && browserWindows) {
      for (const win of browserWindows) {
        if (!win || win.isDestroyed()) continue;
        const state = getWindowState(win);
        if (state) {
          for (const tabId of Array.from(state.tabs)) {
            const view = tabViews.get(tabId);
            if (view) {
              try {
                if (state.activeTabId === tabId) {
                  win.contentView.removeChildView(view);
                }
                view.webContents.destroy();
              } catch (err) {}
              tabViews.delete(tabId);
            }
          }
          state.tabs.clear();
          state.mruTabs = [];
          state.pinnedTabs.clear();
          state.pinnedTabEntries = [];
          if (state.bookmarkTabs) state.bookmarkTabs.clear();
          state.sleptTabs.clear();
          state.sleepingTabInfo.clear();
          state.activeTabId = null;
        }
        if (!win.isDestroyed()) {
          win.webContents.send('reset-all-completed');
          win.webContents.send('setting-changed', { key: 'ALL_RESET', value: defaults });
        }
      }
    }

    const settingsWindow = getSettingsWindow();
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('reset-all-completed');
      settingsWindow.webContents.send('setting-changed', { key: 'ALL_RESET', value: defaults });
    }

    return defaults;
  });

  ipcMain.handle('optimize-database', () => {
    return optimizeDatabase();
  });
};
