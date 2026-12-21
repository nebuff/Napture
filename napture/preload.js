// Electron Preload script - Exposes safe IPC bridge methods to renderer contexts
// Do not create new modals; reuse existing ones.

const { contextBridge, ipcRenderer } = require('electron');

// Localization for the chrome UI. The i18n module has no dependencies, so the
// preload can load it directly and hand the renderer synchronous translations.
let i18n = null;
try {
  i18n = require('./i18n');
} catch (e) {
  i18n = null;
}

let currentLanguage = 'en-US';
try {
  currentLanguage = ipcRenderer.sendSync('get-language') || 'en-US';
} catch (e) {
  currentLanguage = 'en-US';
}

// Main appends this flag to process.argv before the window is created, so the
// renderer knows synchronously whether translucent dynamic tints are safe.
let windowMaterialEnabled = (() => {
  try {
    return Array.isArray(process.argv) && process.argv.includes('--napture-window-material=1');
  } catch (e) {
    return false;
  }
})();

// Keep the value current for a renderer that starts after a compositor
// fallback was already reported (the renderer listener may not exist yet).
ipcRenderer.on('window-material-changed', (event, data) => {
  windowMaterialEnabled = !!(data && data.enabled);
});

contextBridge.exposeInMainWorld('naptureAPI', {
  windowMaterialEnabled,
  isWindowMaterialEnabled: () => windowMaterialEnabled,
  onWindowMaterialChanged: (callback) => {
    const subscription = (event, data) => callback(data || { enabled: false });
    ipcRenderer.on('window-material-changed', subscription);
    return () => ipcRenderer.removeListener('window-material-changed', subscription);
  },
  getLanguage: () => currentLanguage,
  translate: (key, params, lang) => (i18n
    ? i18n.t(key, lang || currentLanguage, params)
    : key),
  getLocale: (lang) => (i18n ? i18n.getLocale(lang || currentLanguage) : {}),
  onLanguageChanged: (callback) => {
    const subscription = (event, data) => {
      if (data && data.lang) currentLanguage = data.lang;
      callback(data || {});
    };
    ipcRenderer.on('language-changed', subscription);
    return () => ipcRenderer.removeListener('language-changed', subscription);
  },
  // Renderer to Main Process calls
  createTab: (tabId, url, options) => ipcRenderer.send('create-tab', {
    tabId,
    url,
    defer: !!(options && options.defer),
    title: options && options.title,
    containerId: options && options.containerId,
    activate: !!(options && options.activate)
  }),
  switchTab: (payload) => ipcRenderer.send('switch-tab', payload),
  toggleMuteTab: (tabId) => ipcRenderer.send('toggle-mute-tab', tabId),
  closeTab: (tabId) => ipcRenderer.send('close-tab', tabId),
  navigate: (url) => ipcRenderer.send('navigate', url),
  goBack: () => ipcRenderer.send('go-back'),
  goForward: () => ipcRenderer.send('go-forward'),
  reload: () => ipcRenderer.send('reload'),
  windowMinimize: () => ipcRenderer.send('window-minimize'),
  windowMaximize: () => ipcRenderer.send('window-maximize'),
  windowClose: () => ipcRenderer.send('window-close'),
  resizeViewContents: (bounds) => ipcRenderer.send('resize-view-contents', bounds),
  setChromeSurface: (color) => ipcRenderer.send('chrome-surface-updated', { color }),
  setDraggingState: (isDragging) => ipcRenderer.send('set-dragging-state', isDragging),
  setSidebarResizing: (isResizing, info) => ipcRenderer.send('set-sidebar-resizing', {
    isResizing,
    width: info && info.width,
    clientX: info && info.clientX
  }),
  setAutoHideOpen: (open) => ipcRenderer.send('auto-hide-open', !!open),
  setAutoHideEdges: (edges) => ipcRenderer.send('auto-hide-edges', Array.isArray(edges) ? edges : []),
  onAutoHideEdgeHover: (callback) => {
    const subscription = (event, edge) => callback(edge);
    ipcRenderer.on('auto-hide-edge-hover', subscription);
    return () => ipcRenderer.removeListener('auto-hide-edge-hover', subscription);
  },
  onAutoHidePointerOverPage: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('auto-hide-pointer-over-page', subscription);
    return () => ipcRenderer.removeListener('auto-hide-pointer-over-page', subscription);
  },
  onAutoHidePointerPosition: (callback) => {
    const subscription = (event, point) => callback(point);
    ipcRenderer.on('auto-hide-pointer-position', subscription);
    return () => ipcRenderer.removeListener('auto-hide-pointer-position', subscription);
  },
  onAutoHidePopupOpen: (callback) => {
    const subscription = (event, open) => callback(!!open);
    ipcRenderer.on('auto-hide-popup-open', subscription);
    return () => ipcRenderer.removeListener('auto-hide-popup-open', subscription);
  },
  setSuggestionsHeight: (height) => ipcRenderer.send('set-suggestions-height', height),
  getSuggestions: (query) => ipcRenderer.invoke('get-suggestions', query),
  updateSuggestionsOverlay: (payload) => ipcRenderer.send('update-suggestions-overlay', payload),
  selectSuggestion: (sug) => ipcRenderer.send('select-suggestion', sug),
  detachTab: (data) => ipcRenderer.send('detach-tab', data),
  adoptTabToWindow: (data) => ipcRenderer.send('adopt-tab-to-window', data),
  getTabOwner: (tabId) => ipcRenderer.invoke('get-tab-owner', { tabId }),
  getTabPreview: (tabId) => ipcRenderer.invoke('get-tab-preview', { tabId }),
  loadFaviconImage: (url) => ipcRenderer.invoke('load-favicon-image', url),
  getTabOwnerByUrl: (url) => ipcRenderer.invoke('get-tab-owner-by-url', { url }),
  warmupTab: (data) => ipcRenderer.send('warmup-tab', data),
  syncPinnedTabs: (pinnedTabs) => ipcRenderer.send('sync-pinned-tabs', pinnedTabs),
  getSharedPinnedTabs: () => ipcRenderer.invoke('get-shared-pinned-tabs'),
  onPinnedTabsShared: (callback) => {
    const subscription = (event, entries) => callback(entries);
    ipcRenderer.on('pinned-tabs-shared', subscription);
    return () => ipcRenderer.removeListener('pinned-tabs-shared', subscription);
  },
  syncBookmarkTabs: (ids) => ipcRenderer.send('sync-bookmark-tabs', ids),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  getWhatsNewCardState: () => ipcRenderer.invoke('whats-new:get-card-state'),
  dismissWhatsNewCard: () => ipcRenderer.invoke('whats-new:dismiss-card'),
  openWhatsNew: (options) => ipcRenderer.invoke('whats-new:open', options),
  onWhatsNewCard: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('whats-new-card', subscription);
    return () => ipcRenderer.removeListener('whats-new-card', subscription);
  },
  installUpdate: () => ipcRenderer.invoke('install-update'),
  cancelUpdate: () => ipcRenderer.invoke('cancel-update'),
  downloadUpdatePackage: () => ipcRenderer.invoke('download-update-package'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  onUpdateDownloadProgress: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('update-download-progress', subscription);
    return () => ipcRenderer.removeListener('update-download-progress', subscription);
  },
  onUpdateDownloadError: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('update-download-error', subscription);
    return () => ipcRenderer.removeListener('update-download-error', subscription);
  },
  onUpdateDownloadCancelled: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('update-download-cancelled', subscription);
    return () => ipcRenderer.removeListener('update-download-cancelled', subscription);
  },
  onUpdateDownloadState: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('update-download-state', subscription);
    return () => ipcRenderer.removeListener('update-download-state', subscription);
  },
  // Development console events (check now, force a widget state). Main only
  // sends these from an unpackaged build.
  onDevConsoleEvent: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('dev-console-event', subscription);
    return () => ipcRenderer.removeListener('dev-console-event', subscription);
  },
  // Settings > Developer. Main registers these channels only in unpackaged
  // builds; packaged production and beta builds reject every call below.
  devGetState: () => ipcRenderer.invoke('dev:get-state'),
  devSeedTestData: (options) => ipcRenderer.invoke('dev:seed-test-data', options),
  devClearTestData: () => ipcRenderer.invoke('dev:clear-test-data'),
  devRunMemorySaver: () => ipcRenderer.invoke('dev:run-memory-saver'),
  devReloadChrome: () => ipcRenderer.invoke('dev:reload-chrome'),
  devToggleDevTools: () => ipcRenderer.invoke('dev:toggle-devtools'),
  devClearSwapArchive: () => ipcRenderer.invoke('dev:clear-swap-archive'),
  devOpenPath: (target) => ipcRenderer.invoke('dev:open-path', target),
  onDevSeedAction: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('dev-seed-action', subscription);
    return () => ipcRenderer.removeListener('dev-seed-action', subscription);
  },
  controlMedia: (action, value) => ipcRenderer.send('control-media', { action, value }),
  getActiveMediaInfo: () => ipcRenderer.invoke('get-active-media-info'),
  onMediaStateChanged: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('media-state-changed', subscription);
    return () => ipcRenderer.removeListener('media-state-changed', subscription);
  },
  onMediaVolumeUpdated: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('media-volume-updated', subscription);
    return () => ipcRenderer.removeListener('media-volume-updated', subscription);
  },
  startMediaVideoStream: (tabId) => ipcRenderer.send('start-media-video-stream', { tabId }),
  stopMediaVideoStream: (tabId) => ipcRenderer.send('stop-media-video-stream', { tabId }),
  setMediaWatermark: (payload) => {
    const data = payload && typeof payload === 'object' ? payload : {};
    ipcRenderer.send('set-media-watermark', {
      visible: !!data.visible,
      tabId: data.tabId || null,
      aspect: Number(data.aspect) || 0
    });
  },
  onMediaVideoFrame: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('media-video-frame', subscription);
    return () => ipcRenderer.removeListener('media-video-frame', subscription);
  },

  // Main to Renderer Process subscriptions
  onSuggestionSelected: (callback) => {
    const subscription = (event, sug) => callback(sug);
    ipcRenderer.on('suggestion-selected', subscription);
    return () => ipcRenderer.removeListener('suggestion-selected', subscription);
  },
  onTabLoadingState: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('tab-loading-state', subscription);
    return () => ipcRenderer.removeListener('tab-loading-state', subscription);
  },
  onTabNavigated: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('tab-navigated', subscription);
    return () => ipcRenderer.removeListener('tab-navigated', subscription);
  },
  onTabTitleUpdated: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('tab-title-updated', subscription);
    return () => ipcRenderer.removeListener('tab-title-updated', subscription);
  },
  onTabSlept: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('tab-slept', subscription);
    return () => ipcRenderer.removeListener('tab-slept', subscription);
  },
  onTabFaviconUpdated: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('tab-favicon-updated', subscription);
    return () => ipcRenderer.removeListener('tab-favicon-updated', subscription);
  },
  onOpenUrlInNewTab: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('open-url-in-new-tab', subscription);
    return () => ipcRenderer.removeListener('open-url-in-new-tab', subscription);
  },
  onTourCloseSite: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('tour-close-site', subscription);
    return () => ipcRenderer.removeListener('tour-close-site', subscription);
  },
  onTriggerResize: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('trigger-resize', subscription);
    return () => ipcRenderer.removeListener('trigger-resize', subscription);
  },
  onWindowMaximizeState: (callback) => {
    const subscription = (event, isMaximized) => callback(isMaximized);
    ipcRenderer.on('window-maximize-state', subscription);
    return () => ipcRenderer.removeListener('window-maximize-state', subscription);
  },
  onOsWindowFocusChanged: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('os-window-focus-changed', subscription);
    return () => ipcRenderer.removeListener('os-window-focus-changed', subscription);
  },
  getOsWindowFocused: () => ipcRenderer.invoke('get-os-window-focused'),
  isMediaTabVisible: (tabId) => ipcRenderer.invoke('is-media-tab-visible', { tabId }),
  onThemeColorUpdated: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('theme-color-updated', subscription);
    return () => ipcRenderer.removeListener('theme-color-updated', subscription);
  },
  onSystemPageThemeChanged: (callback) => {
    const subscription = (event, theme) => callback(theme);
    ipcRenderer.on('system-page-theme-changed', subscription);
    return () => ipcRenderer.removeListener('system-page-theme-changed', subscription);
  },
  onShortcutAction: (callback) => {
    const subscription = (event, action, data) => callback(action, data);
    ipcRenderer.on('shortcut-action', subscription);
    return () => ipcRenderer.removeListener('shortcut-action', subscription);
  },
  onAdoptTab: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('adopt-tab', subscription);
    return () => ipcRenderer.removeListener('adopt-tab', subscription);
  },
  onRemoveTab: (callback) => {
    const subscription = (event, tabId) => callback(tabId);
    ipcRenderer.on('remove-tab', subscription);
    return () => ipcRenderer.removeListener('remove-tab', subscription);
  },
  onTabRemoteFocus: (callback) => {
    const subscription = (event, data) => callback(data && data.tabId ? data.tabId : data);
    ipcRenderer.on('tab-remote-focus', subscription);
    return () => ipcRenderer.removeListener('tab-remote-focus', subscription);
  },
  onTabAdoptedByAnotherWindow: (callback) => {
    const subscription = (event, tabId) => callback(tabId);
    ipcRenderer.on('tab-adopted-by-another-window', subscription);
    return () => ipcRenderer.removeListener('tab-adopted-by-another-window', subscription);
  },
  zoomIn: () => ipcRenderer.send('zoom-in'),
  zoomOut: () => ipcRenderer.send('zoom-out'),
  zoomReset: () => ipcRenderer.send('zoom-reset'),
  zoomTo: (percent) => ipcRenderer.send('zoom-set', percent),
  onZoomChanged: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('zoom-changed', subscription);
    return () => ipcRenderer.removeListener('zoom-changed', subscription);
  },
  onPasteAndGo: (callback) => {
    const subscription = (event, text) => callback(text);
    ipcRenderer.on('paste-and-go', subscription);
    return () => ipcRenderer.removeListener('paste-and-go', subscription);
  },
  readClipboardText: () => ipcRenderer.invoke('clipboard:read-text'),
  openShortcutsWindow: () => ipcRenderer.send('open-shortcuts-window'),
  openNewWindow: () => ipcRenderer.send('open-new-window'),
  openAboutWindow: () => ipcRenderer.send('open-about-window'),
  openSettingsWindow: (options) => ipcRenderer.send('open-settings-window', options),
  onSettingsNavigate: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('settings-navigate', subscription);
    return () => ipcRenderer.removeListener('settings-navigate', subscription);
  },
  getSettings: () => ipcRenderer.invoke('get-settings'),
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
  saveSetting: (key, value) => ipcRenderer.invoke('save-setting', { key, value }),
  // Settings > Appearance > Replay the tour.
  replayTour: () => ipcRenderer.invoke('tour:replay'),
  // Link-bar page actions (three-dot menu).
  startPageColorPick: () => ipcRenderer.invoke('start-page-color-pick'),
  finishPageColorPick: (payload) => ipcRenderer.send('finish-page-color-pick', payload),
  cancelPageColorPick: () => ipcRenderer.send('cancel-page-color-pick'),
  onPageColorPicked: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('page-color-picked', subscription);
    return () => ipcRenderer.removeListener('page-color-picked', subscription);
  },
  inspectActiveTab: () => ipcRenderer.invoke('inspect-active-tab'),
  viewPageSource: () => ipcRenderer.invoke('page-actions-view-source'),
  savePageAs: () => ipcRenderer.invoke('page-actions-save-as'),
  toggleReaderMode: () => ipcRenderer.invoke('page-actions-toggle-reader-mode'),
  onReaderModeState: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('reader-mode-state', subscription);
    return () => ipcRenderer.removeListener('reader-mode-state', subscription);
  },
  getContainers: () => ipcRenderer.invoke('containers:get-state'),
  createContainer: (data) => ipcRenderer.invoke('containers:create', data),
  updateContainer: (id, patch) => ipcRenderer.invoke('containers:update', { id, patch }),
  deleteContainer: (id) => ipcRenderer.invoke('containers:delete', { id }),
  setContainerSite: (url, containerId) => ipcRenderer.invoke('containers:set-site', { url, containerId }),
  clearContainerData: (id) => ipcRenderer.invoke('containers:clear-data', { id }),
  getSiteData: (containerId) => ipcRenderer.invoke('site-data:list', { containerId }),
  clearSiteData: (payload) => ipcRenderer.invoke('site-data:clear', payload),
  clearAllSiteData: (containerId) => ipcRenderer.invoke('site-data:clear-all', { containerId }),
  clearPageSiteData: (payload) => ipcRenderer.invoke('page-actions-clear-site-data', payload),
  getAdblockSiteState: () => ipcRenderer.invoke('adblock:site-state'),
  setSiteAdblockAllowlist: (payload) => ipcRenderer.invoke('adblock:set-site-allowlist', payload),
  getBlockAiSiteState: () => ipcRenderer.invoke('block-ai:site-state'),
  setBlockAiSiteRules: (payload) => ipcRenderer.invoke('block-ai:set-site-features', payload),
  // Link-bar permission badge and the three-dot Permissions submenu.
  getSitePermissions: () => ipcRenderer.invoke('permissions:site'),
  setSitePermission: (payload) => ipcRenderer.invoke('permissions:set', payload),
  // Site permission prompt (camera, microphone, notifications, location, clipboard).
  onPermissionPrompt: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('permission-prompt:show', subscription);
    return () => ipcRenderer.removeListener('permission-prompt:show', subscription);
  },
  onShowToast: (callback) => {
    const subscription = (event, message) => callback(message);
    ipcRenderer.on('show-toast', subscription);
    return () => ipcRenderer.removeListener('show-toast', subscription);
  },
  respondPermission: (payload) => ipcRenderer.send('permission-prompt:respond', payload),
  setPermissionPromptHeight: (height) => ipcRenderer.send('permission-prompt:resize', height),
  onContainersChanged: (callback) => {
    const subscription = (event, state) => callback(state);
    ipcRenderer.on('containers-changed', subscription);
    return () => ipcRenderer.removeListener('containers-changed', subscription);
  },
  onSiteDataChanged: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('site-data-changed', subscription);
    return () => ipcRenderer.removeListener('site-data-changed', subscription);
  },
  extensionsList: () => ipcRenderer.invoke('extensions:list'),
  extensionsInstall: (input) => ipcRenderer.invoke('extensions:install', input),
  extensionsRemove: (extensionId) => ipcRenderer.invoke('extensions:remove', extensionId),
  openExtensionPopup: (payload) => ipcRenderer.send('extensions:open-popup', payload),
  hideExtensionPopup: () => ipcRenderer.send('hide-extension-popup'),
  openSidePage: (payload) => ipcRenderer.send('side-page:open', payload),
  setSidePageBounds: (bounds) => ipcRenderer.send('side-page:set-bounds', bounds),
  closeSidePage: () => ipcRenderer.send('side-page:close'),
  sidePageBack: () => ipcRenderer.send('side-page:back'),
  sidePageForward: () => ipcRenderer.send('side-page:forward'),
  sidePageReload: () => ipcRenderer.send('side-page:reload'),
  onSidePageClosed: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('side-page-closed', subscription);
    return () => ipcRenderer.removeListener('side-page-closed', subscription);
  },
  onSidePageState: (callback) => {
    const subscription = (event, state) => callback(state);
    ipcRenderer.on('side-page-state', subscription);
    return () => ipcRenderer.removeListener('side-page-state', subscription);
  },
  onActivateTab: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('activate-tab', subscription);
    return () => ipcRenderer.removeListener('activate-tab', subscription);
  },
  onExtensionsChanged: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('extensions-changed', subscription);
    return () => ipcRenderer.removeListener('extensions-changed', subscription);
  },
  saveAllSettings: (settings) => ipcRenderer.invoke('save-all-settings', settings),
  closeSecondaryWindows: () => ipcRenderer.send('close-secondary-windows'),
  onAddressBarFocused: () => ipcRenderer.send('address-bar-focused'),
  getDownloadsHistory: () => ipcRenderer.invoke('get-downloads-history'),
  getHistory: (query, limit) => ipcRenderer.invoke('get-history', query, limit),
  deleteHistoryItem: (id) => ipcRenderer.invoke('delete-history-item', id),
  deleteHistoryItems: (ids) => ipcRenderer.invoke('delete-history-items', ids),
  clearAllHistory: () => ipcRenderer.invoke('clear-all-history'),
  getRecentDownloads: () => ipcRenderer.invoke('get-recent-downloads'),
  onDownloadUpdated: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('download-updated', subscription);
    return () => ipcRenderer.removeListener('download-updated', subscription);
  },
  onDownloadStarted: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('download-started', subscription);
    return () => ipcRenderer.removeListener('download-started', subscription);
  },
  onCloseAllPopups: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('close-all-popups', subscription);
    return () => ipcRenderer.removeListener('close-all-popups', subscription);
  },
  onClosePopupsKeepSecondary: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('close-popups-keep-secondary', subscription);
    return () => ipcRenderer.removeListener('close-popups-keep-secondary', subscription);
  },
  openDownloadedFile: (itemData) => ipcRenderer.send('open-downloaded-file', itemData),
  // Starts a native drag so the file can be dropped on the desktop, a file
  // manager or a page.
  startDragDownload: (itemData) => ipcRenderer.send('start-drag-download', itemData),
  showDownloadedFileInFolder: (itemData) => ipcRenderer.send('show-downloaded-file-in-folder', itemData),
  pauseDownload: (id) => ipcRenderer.invoke('pause-download', id),
  resumeDownload: (id) => ipcRenderer.invoke('resume-download', id),
  cancelDownload: (id) => ipcRenderer.invoke('cancel-download', id),
  deleteDownloadItem: (id) => ipcRenderer.invoke('delete-download-item', id),
  clearDownloadsHistory: () => ipcRenderer.invoke('clear-downloads-history'),
  openDownloadsFolder: () => ipcRenderer.invoke('open-downloads-folder'),
  getFileIcon: (filePath) => ipcRenderer.invoke('get-file-icon', filePath),
  // Built-in media downloader (yt-dlp backend).
  startMediaDownload: (payload) => ipcRenderer.invoke('start-media-download', payload),
  onMediaDownloadError: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('media-download-error', subscription);
    return () => ipcRenderer.removeListener('media-download-error', subscription);
  },
  onMediaDownloadFinished: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('media-download-finished', subscription);
    return () => ipcRenderer.removeListener('media-download-finished', subscription);
  },
  onOpenHistoryUrl: (callback) => {
    const subscription = (event, url) => callback(url);
    ipcRenderer.on('open-history-url', subscription);
    return () => ipcRenderer.removeListener('open-history-url', subscription);
  },
  onHtmlFullscreenState: (callback) => {
    const subscription = (event, isFullscreen) => callback(isFullscreen);
    ipcRenderer.on('html-fullscreen-state', subscription);
    return () => ipcRenderer.removeListener('html-fullscreen-state', subscription);
  },
  onSidebarResizeMove: (callback) => {
    const subscription = (event, width) => callback(width);
    ipcRenderer.on('sidebar-resize-move', subscription);
    return () => ipcRenderer.removeListener('sidebar-resize-move', subscription);
  },
  onSidebarResizeEnd: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('sidebar-resize-end', subscription);
    return () => ipcRenderer.removeListener('sidebar-resize-end', subscription);
  },
  addBookmark: (title, url, parentId, isFolder) => ipcRenderer.invoke('add-bookmark', { title, url, parentId, isFolder }),
  removeBookmark: (id) => ipcRenderer.invoke('remove-bookmark', id),
  getBookmarks: () => ipcRenderer.invoke('get-bookmarks'),
  getBookmarksTree: () => ipcRenderer.invoke('get-bookmarks-tree'),
  initEmptyBookmarksTree: () => ipcRenderer.invoke('init-empty-bookmarks-tree'),
  saveBookmarksTree: (tree) => ipcRenderer.invoke('save-bookmarks-tree', tree),
  savePinnedSites: (sites) => ipcRenderer.invoke('save-pinned-sites', sites),
  saveSession: (tabs) => ipcRenderer.invoke('save-session', tabs),
  loadSession: () => ipcRenderer.invoke('load-session'),
  consumeUpdateRestart: () => ipcRenderer.invoke('consume-update-restart'),
  selectDownloadDirectory: () => ipcRenderer.invoke('select-download-directory'),
  importBrowserData: (browser, types) => ipcRenderer.invoke('import-browser-data', browser, types),
  importBookmarksFile: (filePath) => ipcRenderer.invoke('import-bookmarks-file', filePath),
  onBrowserDataImported: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('browser-data-imported', subscription);
    return () => ipcRenderer.removeListener('browser-data-imported', subscription);
  },
  onImportProgress: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('import-progress', subscription);
    return () => ipcRenderer.removeListener('import-progress', subscription);
  },
  clearBrowsingData: (options) => ipcRenderer.invoke('clear-browsing-data', options),
  resetAllSettings: () => ipcRenderer.invoke('reset-all-settings'),
  resetAllData: () => ipcRenderer.invoke('reset-all-data'),
  onResetAllCompleted: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('reset-all-completed', subscription);
    return () => ipcRenderer.removeListener('reset-all-completed', subscription);
  },
  optimizeDatabase: () => ipcRenderer.invoke('optimize-database'),
  getSystemPageTheme: () => ipcRenderer.invoke('system-page-theme'),
  isDefaultBrowser: () => ipcRenderer.invoke('is-default-browser'),
  makeDefaultBrowser: () => ipcRenderer.invoke('make-default-browser'),
  onSettingChanged: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('setting-changed', subscription);
    return () => ipcRenderer.removeListener('setting-changed', subscription);
  },
  // Napture Zero-Knowledge Sync APIs
  // Grimoire link (napture://grimoire and Settings > Grimoire).
  grimoireStatus: () => ipcRenderer.invoke('grimoire:status'),
  grimoireDiscover: () => ipcRenderer.invoke('grimoire:discover'),
  // Pairing by comparing a number: begin shows it, reveal makes the Kindle show it, confirm or cancel.
  grimoirePairBegin: (deviceId) => ipcRenderer.invoke('grimoire:pair-begin', deviceId),
  grimoirePairReveal: () => ipcRenderer.invoke('grimoire:pair-reveal'),
  grimoirePairConfirm: () => ipcRenderer.invoke('grimoire:pair-confirm'),
  grimoirePairCancel: () => ipcRenderer.invoke('grimoire:pair-cancel'),
  grimoireUnlink: (linkId) => ipcRenderer.invoke('grimoire:unlink', linkId),
  grimoireManifest: (linkId, force) => ipcRenderer.invoke('grimoire:manifest', { linkId, force }),
  grimoireThumbnail: (linkId, notebookId, revision) => ipcRenderer.invoke('grimoire:thumbnail', { linkId, notebookId, revision }),
  grimoireFolderFace: (linkId, path, version) => ipcRenderer.invoke('grimoire:folder-face', { linkId, path, version }),
  grimoirePage: (linkId, notebookId, page, layer) => ipcRenderer.invoke('grimoire:page', { linkId, notebookId, page, layer }),
  // While the page shows a Kindle, the link holds a request there that answers when its library changes.
  grimoireWatch: (linkId, on) => ipcRenderer.invoke('grimoire:watch', { linkId, on }),
  // The Kindle reports a change in its Library: the shelf reads the listing again at once.
  onGrimoireChanged: (callback) => {
    const changed = (event, data) => callback(data || {});
    ipcRenderer.on('grimoire:changed', changed);
    return () => ipcRenderer.removeListener('grimoire:changed', changed);
  },
  // A PDF was picked for the Kindle: the page says "Sending" from now, not while the picker is open.
  onGrimoirePdfPicked: (callback) => {
    const picked = (event, data) => callback(data || {});
    ipcRenderer.on('grimoire:add-pdf-picked', picked);
    return () => ipcRenderer.removeListener('grimoire:add-pdf-picked', picked);
  },
  // The Kindle asks its user about the PDF ('asking'), then takes it ('sending').
  onGrimoirePdfState: (callback) => {
    const changed = (event, data) => callback(data || {});
    ipcRenderer.on('grimoire:add-pdf-state', changed);
    return () => ipcRenderer.removeListener('grimoire:add-pdf-state', changed);
  },
  // Live view: the Kindle's own /live page, in a native view over the pane whose rectangle the
  // page measures (the page talks to the Kindle itself, with the session the Kindle minted).
  grimoireLivePageOpen: (linkId, rect) => ipcRenderer.invoke('grimoire:live-page-open', { linkId, rect }),
  grimoireLivePageRect: (rect) => ipcRenderer.invoke('grimoire:live-page-rect', rect),
  grimoireLivePageClose: (linkId) => ipcRenderer.invoke('grimoire:live-page-close', linkId),
  onGrimoireLivePageFailed: (done) => {
    const failed = () => done();
    ipcRenderer.on('grimoire:live-page-failed', failed);
    return () => ipcRenderer.removeListener('grimoire:live-page-failed', failed);
  },
  onGrimoireLivePageEscape: (done) => {
    const escape = () => done();
    ipcRenderer.on('grimoire:live-page-escape', escape);
    return () => ipcRenderer.removeListener('grimoire:live-page-escape', escape);
  },
  // While the Kindle asks its user whether this computer may watch, and while the streams start.
  onGrimoireLivePageState: (callback) => {
    const changed = (event, data) => callback(data || {});
    ipcRenderer.on('grimoire:live-page-state', changed);
    return () => ipcRenderer.removeListener('grimoire:live-page-state', changed);
  },
  grimoireCache: (linkId) => ipcRenderer.invoke('grimoire:cache', linkId),
  grimoireAddPdf: (linkId) => ipcRenderer.invoke('grimoire:add-pdf', linkId),
  grimoireAddPdfCancel: () => ipcRenderer.invoke('grimoire:add-pdf-cancel'),
  openGrimoireShelf: () => ipcRenderer.invoke('grimoire:open-shelf'),
  getSyncStatus: () => ipcRenderer.invoke('sync:get-status'),
  initSyncGroup: (name) => ipcRenderer.invoke('sync:init-group', name),
  generatePairingCode: () => ipcRenderer.invoke('sync:generate-code'),
  joinSyncGroup: (code, name) => ipcRenderer.invoke('sync:join-group', { code, name }),
  unlinkDevice: (deviceId) => ipcRenderer.invoke('sync:unlink-device', deviceId),
  renameSyncDevice: (deviceId, name) => ipcRenderer.invoke('sync:rename-device', { deviceId, name }),
  leaveSyncGroup: () => ipcRenderer.invoke('sync:leave-group'),
  syncNow: () => ipcRenderer.invoke('sync:sync-now'),
  setSyncOption: (options) => ipcRenderer.invoke('sync:set-option', options),
  allowCertificateError: (targetUrl) => ipcRenderer.invoke('allow-certificate-error', targetUrl),
  netwatchContinue: (targetUrl) => ipcRenderer.invoke('netwatch:continue', targetUrl),
  openNetWatchBlocklist: () => ipcRenderer.invoke('netwatch:open-blocklist'),
  getNetworkSpeed: () => ipcRenderer.invoke('network-limiter:get-speed'),
  onClosePopups: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('close-popups', subscription);
    ipcRenderer.on('close-all-popups', subscription);
    return () => {
      ipcRenderer.removeListener('close-popups', subscription);
      ipcRenderer.removeListener('close-all-popups', subscription);
    };
  },
  showTabContextMenu: (items, coords) => ipcRenderer.send('show-tab-context-menu', items, coords),
  onTabContextMenuAction: (callback) => {
    const subscription = (event, action, payload) => callback(action, payload);
    ipcRenderer.on('tab-context-menu-action', subscription);
    return () => ipcRenderer.removeListener('tab-context-menu-action', subscription);
  },
  contextMenuAction: (index) => ipcRenderer.send('context-menu-action', index),
  onContextMenuClosed: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('context-menu-closed', subscription);
    return () => ipcRenderer.removeListener('context-menu-closed', subscription);
  },
  onUpdateMenu: (callback) => {
    const subscription = (event, html, styles, x, y) => callback(html, styles, x, y);
    ipcRenderer.on('update-menu', subscription);
    return () => ipcRenderer.removeListener('update-menu', subscription);
  },
  showToolbarFolderMenu: (data) => ipcRenderer.send('show-toolbar-folder-menu', data),
  hideToolbarFolderMenu: () => ipcRenderer.send('hide-toolbar-folder-menu'),
  // A bookmark dragged in the folder menu: the overlay reports the pointer and
  // the row under it, and the chrome renders the drop.
  bookmarkMenuDrag: (data) => ipcRenderer.send('bookmark-menu-drag', data),
  onBookmarkMenuDrag: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('bookmark-menu-drag', subscription);
    return () => ipcRenderer.removeListener('bookmark-menu-drag', subscription);
  },
  setContextMenuHovered: (hovered) => ipcRenderer.send('context-menu-hovered', !!hovered),
  onToolbarFolderItemClicked: (callback) => {
    const subscription = (event, child) => callback(child);
    ipcRenderer.on('toolbar-folder-item-clicked', subscription);
    return () => ipcRenderer.removeListener('toolbar-folder-item-clicked', subscription);
  },
  triggerToolbarCustomize: () => ipcRenderer.invoke('trigger-toolbar-customize'),
  setToolbarCustomizing: (isCustomizing) => ipcRenderer.send('set-toolbar-customizing', isCustomizing),
  onStartToolbarCustomize: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('start-toolbar-customize', subscription);
    return () => ipcRenderer.removeListener('start-toolbar-customize', subscription);
  },
  toggleOmnibarPopup: (payload) => ipcRenderer.send('toggle-omnibar-popup', payload),
  hideOmnibarPopup: () => ipcRenderer.send('hide-omnibar-popup'),
  hideFindBar: () => ipcRenderer.send('find-bar:close'),
  // Compact Active Widgets menus are rendered in the native popup overlay above
  // the page. Returning true tells the renderer not to fall back to a DOM menu
  // (which the native page view would cover).
  showActiveWidgetsOverlay: (payload) => {
    const data = payload && typeof payload === 'object' ? payload : {};
    ipcRenderer.send('toggle-omnibar-popup', {
      type: 'active-widgets',
      rect: data.rect || null,
      data: {
        html: typeof data.html === 'string' ? data.html : '',
        width: data.width,
        height: data.height,
        placement: data.placement
      }
    });
    return true;
  },
  hideActiveWidgetsOverlay: () => ipcRenderer.send('hide-omnibar-popup'),
  activeWidgetsOverlayHover: (hovered) => ipcRenderer.send('active-widgets-overlay-hover', !!hovered),
  onActiveWidgetsOverlayHover: (callback) => {
    const subscription = (event, hovered) => callback(!!hovered);
    ipcRenderer.on('active-widgets-overlay-hover', subscription);
    return () => ipcRenderer.removeListener('active-widgets-overlay-hover', subscription);
  },
  onActiveWidgetsOverlayClosed: (callback) => {
    const subscription = () => callback();
    ipcRenderer.on('active-widgets-overlay-closed', subscription);
    return () => ipcRenderer.removeListener('active-widgets-overlay-closed', subscription);
  },
  setOmnibarPopupHeight: (height) => ipcRenderer.send('set-omnibar-popup-height', height),
  omnibarPopupAction: (action, data) => ipcRenderer.send('omnibar-popup-action', { action, data }),
  onOmnibarPopupAction: (callback) => {
    const subscription = (event, data) => callback(data);
    ipcRenderer.on('omnibar-popup-action', subscription);
    return () => ipcRenderer.removeListener('omnibar-popup-action', subscription);
  }
});
