// Napture Browser - Main Process & Window Management Engine
// Controls multi-window lifecycle, WebContentsView tabs, IPC message channels, and native menus.

process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

// `components` only exists in castlabs' Electron for Content Security builds;
// it installs and updates the Widevine CDM that packaged releases use.
const { app, BrowserWindow, WebContentsView, View, webContents, ipcMain, session, shell, Menu, clipboard, dialog, screen, nativeTheme, powerMonitor, components } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const {
  unwrapRedirectUrl,
  isAuthOrSensitiveUrl,
  isBlurBackgroundEnabled,
  stripTrackingParams,
  isPopupWindowRequest,
  popupWindowBounds,
  authPopupLayout
} = require('./shared-utils');
const externalProtocols = require('./external-protocols');
const {
  DEFAULT_MEMORY_TARGET_MB,
  getMemoryTargetBytes,
  classifyMemoryPressure,
  rankTabsForDiscard
} = require('./memory-manager');
const tabSleeper = require('./tab-sleeper');
const { MENU_GEOMETRY, menuOuterHeight, menuOuterWidth, menuDepth, menuChainWidth } = require('./styles/design-tokens');
const sitePalette = require('./site-palette');
const customBackgroundRules = require('./custom-background-rules');
const siteData = require('./site-data');
const permissionPrompts = require('./permission-prompts');
const faviconContrast = require('./favicon-contrast');
const mediaDownloader = require('./media-download-options');
const { getWidevineStatus, registerWidevineCdm, startWidevineComponents } = require('./widevine');
// The global design system, inlined into standalone overlay documents that are
// loaded from a data URL or a temp path where relative stylesheets cannot resolve.
let _designSystemCss = null;
function getDesignSystemCss() {
  if (_designSystemCss !== null) return _designSystemCss;
  try {
    _designSystemCss = fs.readFileSync(path.join(__dirname, 'styles', 'design-system.css'), 'utf8');
  } catch (e) {
    console.error('[DesignSystem] Failed to load design-system.css:', e);
    _designSystemCss = '';
  }
  return _designSystemCss;
}
const { initTelemetry } = require('./src/telemetry/telemetryClient');

// Isolate user data and single-instance locks in development to prevent clobbering or killing regular running Napture instances
if (app && !app.isPackaged) {
  try {
    app.setName('napture-dev');
    const devUserData = path.join(app.getPath('appData'), 'napture-dev');
    app.setPath('userData', devUserData);
  } catch (e) {}
}

// Initialize telemetry (DAU and unhandled error/crash interceptors)
try {
  initTelemetry();
} catch (e) {
  console.warn('[Telemetry] Failed to initialize telemetry:', e);
}

function isWindows11() {
  if (process.platform !== 'win32') return false;
  const release = os.release();
  const parts = release.split('.').map(n => parseInt(n, 10));
  const major = parts[0] || 0;
  const buildNumber = parts[2] || 0;
  return major > 10 || (major === 10 && buildNumber >= 22000);
}

let db = null;
const { initDB, searchHistory, addHistory, getSetting, setSetting, getAllSettings, saveAllSettings, clearAllHistory, deleteHistoryItem, deleteHistoryItems, resetAllSettings, resetAllData, clearAllBookmarks, clearAllSessions, optimizeDatabase, setHistoryChangeListener, getBookmarks } = require('./db/history');
const { buildDomainSuggestions, buildSuggestionList, fetchProviderSuggestions, isProviderSuggestionsEnabled } = require('./suggestions');
const containerStore = require('./containers');
containerStore.setSessionModule(session);

let downloadHistory = [];
const activeDownloadItems = new Map();

// ---- Per-site data & permissions (Settings > Site settings) ----
// Napture grants its supported permissions without a prompt, so this store
// keeps the last decision per origin. Settings uses it to show what each site
// can access and to reset those grants; a stored block is still enforced below.
function readSitePermissions() {
  const stored = getSetting('sitePermissions', {});
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}

function writeSitePermissions(permissions) {
  try {
    setSetting('sitePermissions', permissions && typeof permissions === 'object' && !Array.isArray(permissions) ? permissions : {});
  } catch (e) {
    console.error('Error saving site permissions:', e);
  }
  // Keep an open Site settings page in step with prompts answered elsewhere.
  try { broadcastSiteDataChanged(); } catch (e) {}
}

function getContainerIdForSession(targetSession) {
  const defaultId = containerStore.DEFAULT_CONTAINER_ID;
  try {
    if (!targetSession) return defaultId;
    if (targetSession === session.defaultSession) return defaultId;
    for (const container of containerStore.getContainers()) {
      try {
        if (containerStore.getSessionForContainer(container.id) === targetSession) return container.id;
      } catch (e) {}
    }
  } catch (e) {}
  return defaultId;
}

function getSitePermissionDecision(origin, permissionName, containerId = containerStore.DEFAULT_CONTAINER_ID) {
  const host = siteData.normalizeHost(origin);
  if (!host || !permissionName) return null;
  const wantedContainer = containerStore.normalizeContainerId(containerId);
  const store = readSitePermissions();
  for (const [key, record] of Object.entries(store)) {
    if (!record || typeof record !== 'object') continue;
    const parsed = siteData.parsePermissionStoreKey(key);
    if (parsed.containerId !== wantedContainer) continue;
    if (siteData.normalizeHost(parsed.origin) !== host) continue;
    const entry = record[permissionName];
    if (entry && entry.decision) return entry.decision;
  }
  return null;
}

function recordSitePermission(origin, permissionName, containerId = containerStore.DEFAULT_CONTAINER_ID, decision = 'allow') {
  const key = siteData.permissionStoreKey(containerId, origin);
  if (!key || !siteData.PERMISSION_LABELS[permissionName]) return;
  const storedDecision = decision === 'block' ? 'block' : 'allow';
  const store = readSitePermissions();
  const record = store[key] || {};
  const existing = record[permissionName];
  if (existing && existing.decision === storedDecision) return;
  record[permissionName] = { decision: storedDecision, updatedAt: Date.now() };
  store[key] = record;
  writeSitePermissions(store);
}

function storedPermissionDecision(origin, names, containerId) {
  return permissionPrompts.summarizeStoredDecisions(
    names.map((name) => getSitePermissionDecision(origin, name, containerId)).filter(Boolean)
  );
}

// "Allow this time" lives only for the page visit: the grant is dropped as soon
// as that tab navigates to a different origin, and when the tab is destroyed.
const ephemeralPermissions = new Map(); // webContents.id -> { origin, names:Set }
const ephemeralPermissionWatchers = new Set();

function watchEphemeralPermissionLifetime(webContents) {
  if (!webContents || ephemeralPermissionWatchers.has(webContents.id)) return;
  ephemeralPermissionWatchers.add(webContents.id);
  const forget = () => {
    ephemeralPermissions.delete(webContents.id);
    ephemeralPermissionWatchers.delete(webContents.id);
  };
  try { webContents.once('destroyed', forget); } catch (e) {}
  try {
    webContents.on('did-navigate', (event, url) => {
      const grant = ephemeralPermissions.get(webContents.id);
      if (!grant) return;
      const nextOrigin = siteData.normalizeOrigin(url);
      if (!nextOrigin || nextOrigin !== grant.origin) ephemeralPermissions.delete(webContents.id);
    });
  } catch (e) {}
}

function grantEphemeralPermission(webContents, origin, names) {
  if (!webContents || !origin) return;
  watchEphemeralPermissionLifetime(webContents);
  ephemeralPermissions.set(webContents.id, {
    origin: siteData.normalizeOrigin(origin),
    names: new Set(names)
  });
}

function hasEphemeralPermission(webContents, origin, names) {
  if (!webContents) return false;
  const grant = ephemeralPermissions.get(webContents.id);
  if (!grant) return false;
  if (grant.origin !== siteData.normalizeOrigin(origin)) return false;
  return names.every((name) => grant.names.has(name));
}

// Media downloads run through yt-dlp, not Chromium's DownloadItem, so they need
// their own process map for progress, cancellation and shutdown cleanup.
const activeMediaDownloads = new Map();
const downloadHistoryPath = () => path.join(app.getPath('userData'), 'downloads.json');

const browserWindows = new Set();
const windowStates = new WeakMap();

let contextMenuActions = new Map();
let currentContextMenuTarget = null;

function escapeHtml(str) {
  if (typeof str !== 'string') return String(str);
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function hideSuggestionsView(win) {
  if (!win) return;
  const state = getWindowState(win);
  if (state && state.suggestionsView) {
    state.suggestionsView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    if (win.contentView && win.contentView.children.includes(state.suggestionsView)) {
      win.contentView.removeChildView(state.suggestionsView);
    }
    scheduleOverlayTeardown(win, state, 'suggestions');
  }
}

function hideContextMenu(win) {
  if (!win) win = getMainWindow();
  if (!win) return;
  const state = getWindowState(win);
  if (state && state.contextMenuView) {
    const wasVisible = !!state.isContextMenuVisible;
    state.isContextMenuVisible = false;
    state.pendingContextMenu = null;
    try {
      state.contextMenuView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      if (typeof state.contextMenuView.setIgnoreMouseEvents === 'function') {
        state.contextMenuView.setIgnoreMouseEvents(true, { forward: true });
      }
      if (wasVisible && state.contextMenuView.webContents && !state.contextMenuView.webContents.isDestroyed()) {
        state.contextMenuView.webContents.executeJavaScript("if (window.hideContent) window.hideContent();").catch(() => {});
        try {
          if (!win.isDestroyed && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
            win.webContents.send('context-menu-closed');
          }
        } catch (e) {}
      }
    } catch (e) {
      console.error('[ContextMenu] hideContextMenu error:', e);
    }
    scheduleOverlayTeardown(win, state, 'contextMenu');
  }
  currentContextMenuTarget = null;
}

function hideOmnibarPopup(win) {
  if (!win) win = getMainWindow();
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (state && state.omnibarPopupView) {
    const wasVisible = !!state.isOmnibarPopupVisible;
    state.isOmnibarPopupVisible = false;
    state.activeOmnibarPopupType = null;
    state.pendingOmnibarPopup = null;
    try {
      state.omnibarPopupView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      if (typeof state.omnibarPopupView.setIgnoreMouseEvents === 'function') {
        state.omnibarPopupView.setIgnoreMouseEvents(true, { forward: true });
      }
      if (wasVisible && state.omnibarPopupView.webContents && !state.omnibarPopupView.webContents.isDestroyed()) {
        state.omnibarPopupView.webContents.executeJavaScript("if (window.hidePopup) window.hidePopup();").catch(() => {});
      }
    } catch (e) {
      console.error('[OmnibarPopup] hideOmnibarPopup error:', e);
    }
    scheduleOverlayTeardown(win, state, 'omnibar');
  }
}

// Popups that float above the page (context menu, omnibar popup, extension
// popup, chrome menus) close whenever the user presses inside the page itself.
// The page preload reports presses from the main frame, and before-mouse-event
// reports presses from every frame, so this is the one dismissal path.
function dismissPagePopups(win) {
  if (!win || win.isDestroyed()) return;
  hideContextMenu(win);
  hideOmnibarPopup(win);
  hideExtensionPopup(win);
  try {
    if (win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send('close-all-popups');
    }
  } catch (e) {}
}

function clearOverlayTeardown(state, key) {
  if (!state || !state._overlayTeardownTimers) return;
  const timer = state._overlayTeardownTimers[key];
  if (timer) {
    clearTimeout(timer);
    delete state._overlayTeardownTimers[key];
  }
}

// Hidden overlay views keep a whole renderer process alive. Tear them down after
// a minute of disuse; they are recreated on the next click.
function scheduleOverlayTeardown(win, state, key, delayMs = 60000) {
  if (!win || win.isDestroyed() || !state) return;
  state._overlayTeardownTimers = state._overlayTeardownTimers || {};
  clearOverlayTeardown(state, key);

  const timer = setTimeout(() => {
    if (!state._overlayTeardownTimers || state._overlayTeardownTimers[key] !== timer) return;
    delete state._overlayTeardownTimers[key];
    if (!win || win.isDestroyed()) return;

    const view = key === 'omnibar'
      ? state.omnibarPopupView
      : key === 'suggestions'
        ? state.suggestionsView
        : key === 'pageColor'
          ? state.pageColorPickerView
          : state.contextMenuView;
    if (!view) return;
    if (key === 'omnibar' && state.isOmnibarPopupVisible) return;
    if (key === 'pageColor' && state.isPageColorPickerVisible) return;

    try {
      if (win.contentView && win.contentView.children && win.contentView.children.includes(view)) {
        win.contentView.removeChildView(view);
      }
    } catch (e) {}
    try {
      if (view.webContents && !view.webContents.isDestroyed()) view.webContents.destroy();
    } catch (e) {}

    if (key === 'omnibar') {
      state.omnibarPopupView = null;
      state.isOmnibarPopupViewLoaded = false;
      state.pendingOmnibarPopup = null;
    } else if (key === 'suggestions') {
      state.suggestionsView = null;
      state.isSuggestionsViewLoaded = false;
    } else if (key === 'pageColor') {
      state.pageColorPickerView = null;
      state.isPageColorPickerLoaded = false;
      state.pendingPageColorPicker = null;
    } else {
      state.contextMenuView = null;
      state.isContextMenuViewLoaded = false;
      state.pendingContextMenu = null;
    }
  }, delayMs);
  if (timer.unref) timer.unref();
  state._overlayTeardownTimers[key] = timer;
}

// Overlay renderers are created lazily: every WebContentsView costs a full
// renderer process, and most windows never open the omnibar popup.
function initOmnibarPopupOverlay(win, state) {
  if (state.omnibarPopupView && state.omnibarPopupView.webContents && !state.omnibarPopupView.webContents.isDestroyed()) return;
  state.omnibarPopupView = null;
  state.isOmnibarPopupVisible = false;
  state.activeOmnibarPopupType = null;
  state.isOmnibarPopupViewLoaded = false;
  state.pendingOmnibarPopup = null;
  state.lastOmnibarPopupRect = null;
}

function ensureOmnibarPopupOverlay(win, state) {
  if (state.omnibarPopupView && state.omnibarPopupView.webContents && !state.omnibarPopupView.webContents.isDestroyed()) return state.omnibarPopupView;
  clearOverlayTeardown(state, 'omnibar');
  state.isOmnibarPopupViewLoaded = false;

  state.omnibarPopupView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  state.omnibarPopupView.setBackgroundColor('#00000000');
  if (typeof state.omnibarPopupView.setIgnoreMouseEvents === 'function') {
    state.omnibarPopupView.setIgnoreMouseEvents(true, { forward: true });
  }
  state.isOmnibarPopupVisible = false;
  state.activeOmnibarPopupType = null;
  state.isOmnibarPopupViewLoaded = false;
  state.pendingOmnibarPopup = null;
  state.lastOmnibarPopupRect = null;

  state.omnibarPopupView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  if (win && win.contentView && win.contentView.children && !win.contentView.children.includes(state.omnibarPopupView)) {
    win.contentView.addChildView(state.omnibarPopupView);
  }
  state.omnibarPopupView.webContents.loadFile(path.join(__dirname, 'renderer', 'omnibar-popup.html'), { query: { lang: appLang } })
    .then(() => {
      state.isOmnibarPopupViewLoaded = true;
      if (state.pendingOmnibarPopup) {
        const { type, rect, isLight, paletteTokens, popupData } = state.pendingOmnibarPopup;
        state.pendingOmnibarPopup = null;
        showOmnibarPopup(win, type, rect, isLight, paletteTokens, popupData);
      }
    })
    .catch((err) => {
      console.error('[OmnibarPopup] Failed to load omnibar popup:', err);
    });

  return state.omnibarPopupView;
}

function showOmnibarPopup(win, type, rect, isLight, paletteTokens = null, popupData = null) {
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state) return;

  clearOverlayTeardown(state, 'omnibar');
  if (!state.omnibarPopupView || !state.omnibarPopupView.webContents || state.omnibarPopupView.webContents.isDestroyed()) {
    state.omnibarPopupView = null;
    ensureOmnibarPopupOverlay(win, state);
  }

  state.lastOmnibarPopupRect = rect;
  const omnibarPopupView = state.omnibarPopupView;
  if (!omnibarPopupView || !omnibarPopupView.webContents || omnibarPopupView.webContents.isDestroyed()) return;

  if (!state.isOmnibarPopupViewLoaded) {
    state.pendingOmnibarPopup = { type, rect, isLight, paletteTokens, popupData };
    return;
  }

  const winContentBounds = win.getContentBounds ? win.getContentBounds() : win.getBounds();

  let htmlItems = '';
  let menuItemCount = 0;
  let menuDividerCount = 0;

  if (type === 'downloads') {
    const recent = (downloadHistory || []).slice(0, 5);
    if (recent.length === 0) {
      htmlItems += `<button class="nb-menu__item is-disabled" role="menuitem" aria-disabled="true"><span class="nb-menu__label">${escapeHtml(t('no_recent_downloads'))}</span></button>`;
      menuItemCount++;
    } else {
      recent.forEach((item) => {
        const safeName = escapeHtml(item.name || t('download'));
        let metaText = t('status_done');
        if (item.failed) {
          metaText = t('status_failed');
        } else if (!item.completed && !item.cancelled) {
          metaText = item.timeStr || (item.progress !== undefined ? `${item.progress}%` : t('status_downloading'));
        } else if (item.cancelled) {
          metaText = t('status_cancelled');
        } else if (item.sizeStr) {
          metaText = item.sizeStr;
        }
        const payloadStr = encodeURIComponent(JSON.stringify({ id: item.id || '', path: item.path || '', name: item.name || '' }));
        const iconMarkup = item.iconUrl
          ? `<img src="${item.iconUrl}" width="16" height="16" alt="" />`
          : `<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7 10 12 15 17 10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>`;
        htmlItems += `
          <button class="nb-menu__item" role="menuitem" data-action="open-download" data-payload="${payloadStr}">
            <span class="nb-menu__icon">${iconMarkup}</span>
            <span class="nb-menu__label">${safeName}</span>
            <span class="nb-menu__meta">${escapeHtml(metaText)}</span>
          </button>
        `;
        menuItemCount++;
      });
    }

    htmlItems += '<div class="nb-menu__divider" role="separator"></div>';
    menuDividerCount++;

    const showAllDownloadsPayload = encodeURIComponent(JSON.stringify({ url: 'napture://downloads', newTab: true }));
    htmlItems += `
      <button class="nb-menu__item" role="menuitem" data-action="open-url" data-payload="${showAllDownloadsPayload}">
        <span class="nb-menu__icon">
          <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>
        </span>
        <span class="nb-menu__label">${escapeHtml(t('show_all_downloads'))}</span>
        <span class="nb-menu__meta">Ctrl+J</span>
      </button>
    `;
    menuItemCount++;
  } else if (type === 'history') {
    const historyList = (typeof searchHistory === 'function' ? searchHistory('') : []) || [];
    const recent = historyList.slice(0, 5);
    if (recent.length === 0) {
      htmlItems += `<button class="nb-menu__item is-disabled" role="menuitem" aria-disabled="true"><span class="nb-menu__label">${escapeHtml(t('no_recent_history'))}</span></button>`;
      menuItemCount++;
    } else {
      recent.forEach((item) => {
        const safeTitle = escapeHtml(item.title || item.url || t('history_item'));
        let domain = '';
        try {
          if (item.url) domain = new URL(item.url).hostname;
        } catch(e) {}
        const faviconUrl = item.favicon_url || (domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32` : '');
        const iconMarkup = faviconUrl
          ? `<img src="${faviconUrl}" width="15" height="15" alt="" onerror="this.style.display='none'" />`
          : `<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <polyline points="12 6 12 12 16 14"></polyline>
            </svg>`;
        let timeStr = '';
        const timestamp = item.last_visited_timestamp || item.timestamp;
        if (timestamp) {
          try {
            timeStr = new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          } catch(e) {}
        }
        const itemPayloadStr = encodeURIComponent(JSON.stringify({ url: item.url, newTab: false }));
        htmlItems += `
          <button class="nb-menu__item" role="menuitem" data-action="open-url" data-payload="${itemPayloadStr}">
            <span class="nb-menu__icon">${iconMarkup}</span>
            <span class="nb-menu__label">${safeTitle}</span>
            ${timeStr ? `<span class="nb-menu__meta">${escapeHtml(timeStr)}</span>` : ''}
          </button>
        `;
        menuItemCount++;
      });
    }

    htmlItems += '<div class="nb-menu__divider" role="separator"></div>';
    menuDividerCount++;

    const showAllHistoryPayload = encodeURIComponent(JSON.stringify({ url: 'napture://history', newTab: true }));
    htmlItems += `
      <button class="nb-menu__item" role="menuitem" data-action="open-url" data-payload="${showAllHistoryPayload}">
        <span class="nb-menu__icon">
          <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none">
            <circle cx="12" cy="12" r="10"></circle>
            <polyline points="12 6 12 12 16 14"></polyline>
          </svg>
        </span>
        <span class="nb-menu__label">${escapeHtml(t('show_all_history'))}</span>
        <span class="nb-menu__meta">Ctrl+H</span>
      </button>
      <button class="nb-menu__item" role="menuitem" data-action="clear-history">
        <span class="nb-menu__icon">
          <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
        </span>
        <span class="nb-menu__label">${escapeHtml(t('clear_recent_history'))}</span>
      </button>
    `;
    menuItemCount += 2;
  } else if (type === 'containers') {
    const containers = popupData && Array.isArray(popupData.containers) ? popupData.containers : [];
    const currentId = popupData && popupData.currentId ? String(popupData.currentId) : 'none';
    const assignedId = popupData && popupData.assignedId ? String(popupData.assignedId) : null;
    const isAssign = !!(popupData && popupData.mode === 'assign');

    const containerChoice = (id, name, color) => {
      const payload = encodeURIComponent(JSON.stringify({ containerId: id }));
      const hint = isAssign
        ? (assignedId === id ? t('assigned') : '')
        : (currentId === id ? t('current') : '');
      const swatch = id === 'none'
        ? '<span class="container-swatch is-none"></span>'
        : `<span class="container-swatch" style="background:${escapeHtml(color || 'transparent')}"></span>`;
      htmlItems += `
        <button class="nb-menu__item" role="menuitem" data-action="container-pick" data-payload="${payload}">
          <span class="nb-menu__icon">${swatch}</span>
          <span class="nb-menu__label">${escapeHtml(name)}</span>
          ${hint ? `<span class="nb-menu__meta">${hint}</span>` : ''}
        </button>
      `;
      menuItemCount++;
    };

    containerChoice('none', t('no_container'), null);
    containers.forEach((container) => {
      containerChoice(String(container.id), container.name || container.id, container.color);
    });

    htmlItems += '<div class="nb-menu__divider" role="separator"></div>';
    menuDividerCount++;
    htmlItems += `
      <button class="nb-menu__item" role="menuitem" data-action="container-manage">
        <span class="nb-menu__label">${escapeHtml(t('manage_containers'))}</span>
      </button>
    `;
    menuItemCount++;
  }

  const menuWidth = type === 'containers' ? 260 : 300;
  const menuHeight = menuOuterHeight(menuItemCount, menuDividerCount);

  let x = winContentBounds.width - menuWidth - 10;
  let y = 54;

  if (rect) {
    if (typeof rect.left === 'number' && rect.left < 150) {
      // Sidebar button: position popup as a flyout to the right of the sidebar button
      x = Math.round(rect.right + 6);
      y = Math.round(rect.top);
    } else if (typeof rect.right === 'number') {
      // Toolbar button. The container chooser opens from the badge toward the
      // right so it reads as attached to the badge; other toolbar popups keep
      // their right-aligned placement.
      x = type === 'containers' ? Math.round(rect.left) : Math.round(rect.right - menuWidth);
      y = Math.round(rect.bottom + 4);
    }
  }

  if (y + menuHeight > winContentBounds.height - 8) {
    if (rect && typeof rect.top === 'number' && rect.left >= 150) {
      y = Math.max(8, Math.round(rect.top - menuHeight - 4));
    } else {
      y = Math.max(8, winContentBounds.height - menuHeight - 8);
    }
  }
  if (x + menuWidth > winContentBounds.width - 8) {
    x = Math.max(8, winContentBounds.width - menuWidth - 8);
  }
  if (x < 8) x = 8;

  if (win.contentView && win.contentView.children) {
    if (!win.contentView.children.includes(omnibarPopupView)) {
      win.contentView.addChildView(omnibarPopupView);
    } else {
      const idx = win.contentView.children.indexOf(omnibarPopupView);
      if (idx !== win.contentView.children.length - 1) {
        win.contentView.addChildView(omnibarPopupView);
      }
    }
  }

  if (typeof omnibarPopupView.setIgnoreMouseEvents === 'function') {
    omnibarPopupView.setIgnoreMouseEvents(false);
  }

  omnibarPopupView.setBounds({ x, y, width: menuWidth, height: menuHeight });
  state.isOmnibarPopupVisible = true;
  state.activeOmnibarPopupType = type;

  const argsArray = [htmlItems, isLight, paletteTokens];

  const updateScript = `(function() {
    const args = ${JSON.stringify(argsArray)};
    if (window.updateContent) {
      window.updateContent.apply(null, args);
    } else {
      window.pendingUpdate = args;
      let attempts = 0;
      const interval = setInterval(function() {
        attempts++;
        if (window.updateContent) {
          clearInterval(interval);
          window.updateContent.apply(null, window.pendingUpdate || args);
        } else if (attempts >= 20) {
          clearInterval(interval);
        }
      }, 10);
    }
  })();`;

  omnibarPopupView.webContents.executeJavaScript(updateScript).catch((err) => {
    console.error('[OmnibarPopup] executeJavaScript failed:', err);
    state.omnibarPopupView = null;
    hideOmnibarPopup(win);
  });
}

function initContextMenuOverlay(win, state) {
  if (state.contextMenuView && state.contextMenuView.webContents && !state.contextMenuView.webContents.isDestroyed()) return;
  state.contextMenuView = null;
  state.isContextMenuViewLoaded = false;
  state.isContextMenuVisible = false;
  state.pendingContextMenu = null;
}

function ensureContextMenuOverlay(win, state) {
  if (state.contextMenuView && state.contextMenuView.webContents && !state.contextMenuView.webContents.isDestroyed()) return state.contextMenuView;
  clearOverlayTeardown(state, 'contextMenu');
  state.isContextMenuViewLoaded = false;
  state.contextMenuView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  state.contextMenuView.setBackgroundColor('#00000000');
  if (typeof state.contextMenuView.setIgnoreMouseEvents === 'function') {
    state.contextMenuView.setIgnoreMouseEvents(true, { forward: true });
  }
  state.isContextMenuViewLoaded = false;

  const popupHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:;">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; -webkit-user-select: none; }
    /* Tokens and components: napture/styles/design-system.css */
    ${getDesignSystemCss()}
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: transparent !important;
      margin: 0;
      padding: 0;
    }
    #menuRoot {
      position: absolute;
      inset: 0;
    }
    /* The overlay is sized to the parent menu plus its nested panel. */
    .nb-menu {
      position: absolute;
      top: 0;
      left: 0;
      width: ${MENU_GEOMETRY.width}px;
      height: auto;
      transform-origin: top left;
      animation: nb-pop-in var(--nb-duration-fast) var(--nb-ease-out);
    }
    .nb-menu--submenu {
      left: ${MENU_GEOMETRY.width + MENU_GEOMETRY.submenuGap}px;
      z-index: 1;
    }
    .nb-menu__icon .container-swatch {
      display: inline-block;
      width: 10px;
      height: 10px;
      border-radius: var(--nb-radius-full);
    }
    .nb-menu__icon .container-swatch.is-none {
      background: transparent;
      border: 1px dashed var(--nb-border-strong);
    }
    /* Near the right edge the parent stays under the pointer and the nested
       panel opens to its left. */
    body[data-submenu-side="left"] .nb-menu {
      left: ${MENU_GEOMETRY.width + MENU_GEOMETRY.submenuGap}px;
    }
    body[data-submenu-side="left"] .nb-menu--submenu {
      left: 0;
    }
    .nb-menu.is-hidden {
      display: none !important;
    }
  </style>
</head>
<body>
  <div id="menuRoot">
    <div class="nb-menu" id="menuContainer" role="menu"></div>
    <div class="nb-menu nb-menu--submenu is-hidden" id="submenuContainer" role="menu"></div>
  </div>
  <script>
    const POPUP_TOKENS = ${JSON.stringify(sitePalette.POPUP_TOKENS)};
    const MENU_STEP = ${MENU_GEOMETRY.submenuGap + MENU_GEOMETRY.width};
    let menuDepthLevels = 0;

    function triggerAction(index) {
      if (window.naptureAPI && window.naptureAPI.contextMenuAction) {
        window.naptureAPI.contextMenuAction(index);
      }
    }
    // Every nesting level gets its own panel, so Download Media › Audio › MP3 ›
    // 192 kbps works. Panels are created on demand and positioned from the
    // depth the main process reserved room for.
    function rootMenu() {
      return document.getElementById('menuContainer');
    }
    function panelForLevel(level) {
      if (level <= 0) return rootMenu();
      return document.getElementById(level === 1 ? 'submenuContainer' : 'submenuContainer' + level);
    }
    function panelFor(level) {
      const existing = panelForLevel(level);
      if (existing) return existing;
      const host = document.getElementById('menuRoot');
      if (!host) return null;
      const panel = document.createElement('div');
      panel.className = 'nb-menu nb-menu--submenu is-hidden';
      panel.id = 'submenuContainer' + level;
      panel.setAttribute('role', 'menu');
      host.appendChild(panel);
      return panel;
    }
    function placePanel(panel, level) {
      if (!panel) return;
      panel.dataset.level = String(level);
      const side = document.body.getAttribute('data-submenu-side') === 'left' ? 'left' : 'right';
      const left = side === 'left' ? (menuDepthLevels - level) * MENU_STEP : level * MENU_STEP;
      panel.style.left = left + 'px';
    }
    function levelOf(item) {
      const panel = item ? item.closest('.nb-menu') : null;
      return panel && panel.dataset.level ? Number(panel.dataset.level) : 0;
    }
    function clearExpanded() {
      document.querySelectorAll('.nb-menu__item[aria-expanded="true"]').forEach(function(el) {
        el.setAttribute('aria-expanded', 'false');
      });
    }
    function closeFrom(level) {
      for (let l = Math.max(1, level); l <= menuDepthLevels; l++) {
        const panel = panelForLevel(l);
        if (!panel) continue;
        panel.classList.add('is-hidden');
        panel.innerHTML = '';
      }
      clearExpanded();
    }
    function closeSubmenu() {
      closeFrom(1);
    }
    function openSubmenu(index, item) {
      const data = (window.__submenus || [])[index];
      const level = levelOf(item);
      const panel = panelFor(level + 1);
      if (!data || !panel) return;
      if (item.getAttribute('aria-expanded') === 'true') return;
      closeFrom(level + 2);
      panel.innerHTML = data.html;
      placePanel(panel, level + 1);
      panel.classList.remove('is-hidden');
      // Line the panel up with the row that opened it, inside this overlay.
      const parentTop = level > 0 ? panelForLevel(level).offsetTop : 0;
      const maxTop = Math.max(0, window.innerHeight - panel.offsetHeight);
      panel.style.top = Math.max(0, Math.min(parentTop + item.offsetTop, maxTop)) + 'px';
      clearExpanded();
      item.setAttribute('aria-expanded', 'true');
    }
    window.hideContent = function() {
      const container = document.getElementById('menuContainer');
      closeSubmenu();
      if (container) container.classList.add('is-hidden');
    };
    window.__submenus = [];
    window.pendingUpdate = null;
    // The design system owns the skin; the palette carries the page tone.
    window.updateContent = function(html, isLight, palette, submenus, submenuSide, depth) {
      window.pendingUpdate = null;
      const container = document.getElementById('menuContainer');
      if (!container) return;

      document.documentElement.setAttribute('data-nb-theme', isLight ? 'light' : 'dark');
      document.body.setAttribute('data-submenu-side', submenuSide === 'left' ? 'left' : 'right');
      POPUP_TOKENS.forEach(function(name) {
        document.documentElement.style.removeProperty(name);
      });
      if (palette) {
        Object.keys(palette).forEach(function(name) {
          document.documentElement.style.setProperty(name, palette[name]);
        });
      }

      window.__submenus = Array.isArray(submenus) ? submenus : [];
      menuDepthLevels = Number(depth) > 0 ? Number(depth) : (window.__submenus.length ? 1 : 0);
      // Panels left over from a deeper previous menu must not resurface.
      for (let l = menuDepthLevels + 1; l <= 8; l++) {
        const stale = panelForLevel(l);
        if (!stale) continue;
        stale.classList.add('is-hidden');
        stale.innerHTML = '';
      }
      closeSubmenu();
      container.innerHTML = html;
      container.classList.remove('is-hidden');
      placePanel(container, 0);
    };
    if (window.pendingUpdate) {
      window.updateContent.apply(null, window.pendingUpdate);
    }

    // One listener covers the parent menu and every nested panel.
    const menuRoot = document.getElementById('menuRoot');
    if (menuRoot) {
      menuRoot.addEventListener('pointerover', function(event) {
        const item = event.target.closest('.nb-menu__item');
        if (!item) return;
        if (item.classList.contains('is-disabled')) {
          closeFrom(levelOf(item) + 1);
          return;
        }
        if (item.dataset.submenu !== undefined) {
          openSubmenu(Number(item.dataset.submenu), item);
        } else {
          closeFrom(levelOf(item) + 1);
        }
      });
      menuRoot.addEventListener('click', function(event) {
        const item = event.target.closest('.nb-menu__item.has-submenu');
        if (!item) return;
        event.preventDefault();
        if (item.getAttribute('aria-expanded') === 'true') {
          closeFrom(levelOf(item) + 1);
        } else {
          openSubmenu(Number(item.dataset.submenu), item);
        }
      });
    }

    document.addEventListener('keydown', function(e) {
      if (e.key !== 'Escape') return;
      let deepest = 0;
      for (let l = menuDepthLevels; l >= 1; l--) {
        const panel = panelForLevel(l);
        if (panel && !panel.classList.contains('is-hidden')) {
          deepest = l;
          break;
        }
      }
      if (deepest > 0) closeFrom(deepest);
      else triggerAction(-1);
    });
    document.addEventListener('pointerdown', function(e) {
      if (!e.target.closest('.nb-menu__item')) {
        triggerAction(-1);
      }
    });
    document.addEventListener('contextmenu', function(e) {
      e.preventDefault();
      if (!e.target.closest('.nb-menu__item')) {
        triggerAction(-1);
      }
    });
  </script>
</body>
</html>`;

  state.contextMenuView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  if (win && win.contentView && win.contentView.children && !win.contentView.children.includes(state.contextMenuView)) {
    win.contentView.addChildView(state.contextMenuView);
  }
  state.contextMenuView.webContents.once('did-finish-load', () => {
    state.isContextMenuViewLoaded = true;
    const pending = state.pendingContextMenu;
    state.pendingContextMenu = null;
    if (pending) {
      showCustomContextMenu(pending.template, pending.x, pending.y, pending.target);
    }
  });
  state.contextMenuView.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(popupHtml));
}

function showCustomContextMenu(template, x, y, webContentsTarget) {
  try {
    const win = getWindowFromWebContents(webContentsTarget) || getMainWindow();
    if (!win || win.isDestroyed() || !Array.isArray(template) || template.length === 0) return;
    const state = getWindowState(win);
    if (!state) return;

    hideExtensionPopup(win);
    clearOverlayTeardown(state, 'contextMenu');
    if (!state.contextMenuView || !state.contextMenuView.webContents || state.contextMenuView.webContents.isDestroyed()) {
      state.contextMenuView = null;
      ensureContextMenuOverlay(win, state);
    }
    if (!state.isContextMenuViewLoaded) {
      state.pendingContextMenu = { template, x, y, target: webContentsTarget };
      return;
    }
    const contextMenuView = state.contextMenuView;
    if (!contextMenuView || !contextMenuView.webContents || contextMenuView.webContents.isDestroyed()) return;

    currentContextMenuTarget = webContentsTarget;
    contextMenuActions.clear();

    const submenus = [];
    let nextActionIndex = 0;

    const renderItems = (items) => {
      let html = '';
      let itemCount = 0;
      let dividerCount = 0;

      items.forEach((item) => {
        if (!item) return;
        if (item.type === 'separator') {
          dividerCount++;
          html += '<div class="nb-menu__divider" role="separator"></div>';
          return;
        }

        itemCount++;
        let label = item.label;
        if (!label && item.role) {
          if (item.role === 'selectAll') label = 'Select All';
          else label = item.role.charAt(0).toUpperCase() + item.role.slice(1);
        }
        if (!label) label = 'Item';
        const isDisabled = item.enabled === false;
        const children = Array.isArray(item.submenu) ? item.submenu.filter(Boolean) : [];
        const iconHtml = typeof item.icon === 'string' && item.icon
          ? `<span class="nb-menu__icon" aria-hidden="true">${item.icon}</span>`
          : '';

        if (children.length > 0) {
          // Reserve this panel's slot before rendering its rows: deeper panels
          // claim their own slots first, so capturing the index afterwards would
          // point every level at the same (deepest) panel.
          const submenuIndex = submenus.length;
          submenus.push({ html: '', height: 0 });
          const submenu = renderItems(children);
          submenus[submenuIndex] = { html: submenu.html, height: submenu.height };
          html += `
            <button type="button" class="nb-menu__item has-submenu${isDisabled ? ' is-disabled' : ''}" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-submenu="${submenuIndex}"${isDisabled ? ' aria-disabled="true"' : ''}>
              ${iconHtml}
              <span class="nb-menu__label">${escapeHtml(label)}</span>
              <span class="nb-menu__chevron" aria-hidden="true"></span>
            </button>
          `;
          return;
        }

        const actionIndex = nextActionIndex++;
        contextMenuActions.set(actionIndex, item);
        const accelHtml = item.accelerator
          ? `<span class="nb-menu__meta">${escapeHtml(item.accelerator)}</span>`
          : '';

        html += `
          <button type="button" class="nb-menu__item${isDisabled ? ' is-disabled' : ''}" role="menuitem"${isDisabled ? ' aria-disabled="true"' : ''} onclick="if(!this.classList.contains('is-disabled')) { triggerAction(${actionIndex}); }">
            ${iconHtml}
            <span class="nb-menu__label">${escapeHtml(label)}</span>
            ${accelHtml}
          </button>
        `;
      });

      return {
        html,
        itemCount,
        dividerCount,
        height: menuOuterHeight(itemCount, dividerCount)
      };
    };

    const parentMenu = renderItems(template);
    const menuDepthCount = menuDepth(template);
    const hasSubmenus = menuDepthCount > 0;
    const menuStep = MENU_GEOMETRY.submenuGap + MENU_GEOMETRY.width;
    const menuWidth = menuDepthCount > 1 ? menuChainWidth(menuDepthCount) : menuOuterWidth(hasSubmenus);
    const menuHeight = Math.max(
      parentMenu.height,
      ...submenus.map((submenu) => submenu.height)
    );

    const themeColor = resolveStoredThemeColor(state.activeTabId);
    const pagePalette = sitePalette.buildSitePalette(themeColor);
    const isLight = pagePalette ? pagePalette.isLight : !nativeTheme.shouldUseDarkColors;
    const paletteTokens = pagePalette ? pagePalette.tokens : null;

    const winContentBounds = win.getContentBounds ? win.getContentBounds() : win.getBounds();
    const parentWidth = MENU_GEOMETRY.width;
    let finalX = typeof x === 'number' ? Math.round(x) : 100;
    let finalY = typeof y === 'number' ? Math.round(y) : 100;
    let submenuSide = 'right';

    // Keep the parent menu under the pointer. If a nested panel would run off
    // the right edge, reserve its width on the left instead.
    finalX = Math.max(8, Math.min(finalX, winContentBounds.width - parentWidth - 8));
    if (hasSubmenus && finalX + menuWidth > winContentBounds.width - 8) {
      const leftViewX = finalX - menuDepthCount * menuStep;
      if (leftViewX >= 8) {
        submenuSide = 'left';
        finalX = leftViewX;
      } else {
        finalX = Math.max(8, winContentBounds.width - menuWidth - 8);
      }
    }
    if (finalY + menuHeight > winContentBounds.height) {
      finalY = Math.max(8, winContentBounds.height - menuHeight - 8);
    }

    if (win.contentView && win.contentView.children) {
      if (!win.contentView.children.includes(contextMenuView)) {
        win.contentView.addChildView(contextMenuView);
      } else {
        const idx = win.contentView.children.indexOf(contextMenuView);
        if (idx !== win.contentView.children.length - 1) {
          win.contentView.addChildView(contextMenuView);
        }
      }
    }
    if (typeof contextMenuView.setIgnoreMouseEvents === 'function') {
      contextMenuView.setIgnoreMouseEvents(false);
    }
    contextMenuView.setBounds({ x: finalX, y: finalY, width: menuWidth, height: menuHeight });
    state.isContextMenuVisible = true;
    if (typeof contextMenuView.webContents.invalidate === 'function') {
      try { contextMenuView.webContents.invalidate(); } catch(e) {}
    }

    const argsArray = [
      parentMenu.html,
      isLight,
      paletteTokens,
      submenus.map((submenu) => ({ html: submenu.html })),
      submenuSide,
      menuDepthCount
    ];

    const updateScript = `(function() {
      const args = ${JSON.stringify(argsArray)};
      if (window.updateContent) {
        window.updateContent.apply(null, args);
      } else {
        window.pendingUpdate = args;
        let attempts = 0;
        const interval = setInterval(function() {
          attempts++;
          if (window.updateContent) {
            clearInterval(interval);
            window.updateContent.apply(null, window.pendingUpdate || args);
          } else if (attempts >= 20) {
            clearInterval(interval);
            if (window.naptureAPI && window.naptureAPI.contextMenuAction) {
              window.naptureAPI.contextMenuAction(-1);
            }
          }
        }, 10);
      }
    })();`;

    contextMenuView.webContents.executeJavaScript(updateScript).catch((err) => {
      console.error('[ContextMenu] executeJavaScript failed:', err);
      state.contextMenuView = null;
      hideContextMenu(win);
    });
  } catch (err) {
    console.error('[ContextMenu] showCustomContextMenu error:', err);
    hideContextMenu(win);
  }
}

// ---- Link-bar page actions: screenshot eyedropper overlay ----
// Settings has its own eyedropper, but the Page Actions menu lives in the chrome
// above the native page view. This overlay is a WebContentsView that sits in the
// tab's exact bounds, shows a frozen screenshot of the page, and reports the
// clicked pixel. That keeps sampling working regardless of page CSP, canvas
// tainting or cross-origin restrictions.
function initPageColorPickerOverlay(win, state) {
  if (state.pageColorPickerView && state.pageColorPickerView.webContents && !state.pageColorPickerView.webContents.isDestroyed()) return;
  state.pageColorPickerView = null;
  state.isPageColorPickerVisible = false;
  state.isPageColorPickerLoaded = false;
  state.pendingPageColorPicker = null;
  state.pageColorPickerUrl = '';
}

function ensurePageColorPickerOverlay(win, state) {
  if (state.pageColorPickerView && state.pageColorPickerView.webContents && !state.pageColorPickerView.webContents.isDestroyed()) {
    return state.pageColorPickerView;
  }
  clearOverlayTeardown(state, 'pageColor');
  state.isPageColorPickerLoaded = false;

  state.pageColorPickerView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  state.pageColorPickerView.setBackgroundColor('#00000000');
  if (typeof state.pageColorPickerView.setIgnoreMouseEvents === 'function') {
    state.pageColorPickerView.setIgnoreMouseEvents(true, { forward: true });
  }
  state.pageColorPickerView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  if (win && win.contentView && win.contentView.children && !win.contentView.children.includes(state.pageColorPickerView)) {
    win.contentView.addChildView(state.pageColorPickerView);
  }

  state.pageColorPickerView.webContents.loadFile(path.join(__dirname, 'renderer', 'page-color-picker.html'), { query: { lang: appLang } })
    .then(() => {
      state.isPageColorPickerLoaded = true;
      if (state.pendingPageColorPicker) {
        const pending = state.pendingPageColorPicker;
        state.pendingPageColorPicker = null;
        showPageColorPicker(win, state, pending.view, pending.shot);
      }
    })
    .catch((err) => {
      console.error('[PageColorPicker] Failed to load overlay:', err);
      state.pageColorPickerView = null;
      state.isPageColorPickerVisible = false;
    });

  return state.pageColorPickerView;
}

function showPageColorPicker(win, state, view, shot) {
  if (!win || win.isDestroyed() || !state || !view) return;
  clearOverlayTeardown(state, 'pageColor');
  const overlay = ensurePageColorPickerOverlay(win, state);
  if (!overlay) return;
  if (!state.isPageColorPickerLoaded) {
    state.pendingPageColorPicker = { view, shot };
    return;
  }

  let bounds;
  try { bounds = view.getBounds(); } catch (e) { bounds = null; }
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
    try { bounds = state.lastViewportBounds; } catch (e) { bounds = null; }
  }
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;

  if (win.contentView && win.contentView.children) {
    if (!win.contentView.children.includes(overlay)) {
      win.contentView.addChildView(overlay);
    } else {
      const idx = win.contentView.children.indexOf(overlay);
      if (idx !== win.contentView.children.length - 1) {
        win.contentView.addChildView(overlay);
      }
    }
  }
  if (typeof overlay.setIgnoreMouseEvents === 'function') {
    overlay.setIgnoreMouseEvents(false);
  }
  overlay.setBounds(bounds);
  state.isPageColorPickerVisible = true;
  state.pageColorPickerUrl = shot && shot.url ? shot.url : '';

  const payload = JSON.stringify(shot || {});
  // Build the call without a template literal: a URL containing a backtick must
  // not be able to terminate the injected script.
  overlay.webContents.executeJavaScript('window.showShot && window.showShot(' + payload + ');').catch((err) => {
    console.error('[PageColorPicker] Failed to show screenshot:', err);
  });
}

function hidePageColorPicker(win, state) {
  if (!win || win.isDestroyed() || !state || !state.pageColorPickerView) return;
  const wasVisible = !!state.isPageColorPickerVisible;
  state.isPageColorPickerVisible = false;
  state.pageColorPickerUrl = '';
  state.pendingPageColorPicker = null;
  try {
    state.pageColorPickerView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    if (typeof state.pageColorPickerView.setIgnoreMouseEvents === 'function') {
      state.pageColorPickerView.setIgnoreMouseEvents(true, { forward: true });
    }
  } catch (e) {}
  if (wasVisible) {
    const activeView = getActiveView(win);
    if (activeView && activeView.webContents && !activeView.webContents.isDestroyed()) {
      try { activeView.webContents.focus(); } catch (e) {}
    }
  }
  scheduleOverlayTeardown(win, state, 'pageColor');
}

// ---- Site permission prompts (camera, microphone, notifications, location) ----
// The card is a WebContentsView floating above the page, like the eyedropper
// overlay, so it is never covered by the native page view and never affects
// page layout. Requests are queued per window: one prompt is visible at a time.
let permissionPromptSequence = 0;

function initPermissionPromptOverlay(win, state) {
  if (state.permissionPromptView && state.permissionPromptView.webContents && !state.permissionPromptView.webContents.isDestroyed()) return;
  state.permissionPromptView = null;
  state.isPermissionPromptLoaded = false;
  state.permissionPromptHeight = 0;
  state.permissionPromptQueue = [];
  state.activePermissionPrompt = null;
}

function ensurePermissionPromptOverlay(win, state) {
  if (state.permissionPromptView && state.permissionPromptView.webContents && !state.permissionPromptView.webContents.isDestroyed()) {
    return state.permissionPromptView;
  }
  if (!win || win.isDestroyed() || !win.contentView) return null;

  const view = new WebContentsView({
    webPreferences: {
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  state.permissionPromptView = view;
  state.isPermissionPromptLoaded = false;
  view.setBackgroundColor('#00000000');
  try { view.setBorderRadius(16); } catch (e) {}
  view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  win.contentView.addChildView(view);

  view.webContents.loadFile(path.join(__dirname, 'renderer', 'permission-prompt.html'), { query: { lang: appLang } })
    .then(() => {
      if (state.permissionPromptView !== view) return;
      state.isPermissionPromptLoaded = true;
      sendActivePermissionPrompt(win, state);
    })
    .catch((err) => {
      console.error('[PermissionPrompt] Failed to load overlay:', err);
      if (state.permissionPromptView === view) {
        state.permissionPromptView = null;
        state.isPermissionPromptLoaded = false;
      }
      cancelActivePermissionPrompt(win, state);
    });

  return view;
}

function isPermissionPromptWebContents(target) {
  if (!target) return false;
  for (const win of browserWindows) {
    if (win.isDestroyed()) continue;
    const state = getWindowState(win);
    if (state && state.permissionPromptView && !state.permissionPromptView.webContents.isDestroyed()
      && state.permissionPromptView.webContents === target) return true;
  }
  return false;
}

function permissionPromptLabel(kind, names) {
  if (kind === 'camera') {
    return names.includes('microphone')
      ? { label: t('permission_use_camera_and_microphone'), template: '' }
      : { label: t('permission_use_cameras', { count: 1 }), template: t('permission_use_cameras', { count: '{count}' }) };
  }
  if (kind === 'microphone') {
    return { label: t('permission_use_microphones', { count: 1 }), template: t('permission_use_microphones', { count: '{count}' }) };
  }
  if (kind === 'notifications') return { label: t('permission_show_notifications'), template: '' };
  if (kind === 'geolocation') return { label: t('permission_know_location'), template: '' };
  if (kind === 'clipboard') return { label: t('permission_read_clipboard'), template: '' };
  return { label: '', template: '' };
}

function buildPermissionPromptPayload(request) {
  const config = permissionPrompts.PERMISSION_KINDS[request.prompt.kind] || {};
  const text = permissionPromptLabel(request.prompt.kind, request.prompt.names);
  return {
    requestId: request.id,
    host: request.host,
    kind: request.prompt.kind,
    deviceKind: config.deviceKind || '',
    choices: request.prompt.choices || config.choices || ['block', 'allow'],
    label: text.label,
    labelTemplate: text.template,
    labels: {
      wantsTo: t('permission_wants_to'),
      allow: t('permission_allow'),
      block: t('permission_block'),
      allowWhileVisiting: t('permission_allow_while_visiting'),
      allowOnce: t('permission_allow_once'),
      neverAllow: t('permission_never_allow'),
      preview: t('permission_preview'),
      stopPreview: t('permission_stop_preview'),
      systemDefault: t('permission_system_default'),
      camera: t('permission_camera'),
      microphone: t('permission_microphone'),
      device: t('permission_device'),
      close: t('permission_prompt_close')
    }
  };
}

function sendActivePermissionPrompt(win, state) {
  const view = state.permissionPromptView;
  const request = state.activePermissionPrompt;
  if (!win || win.isDestroyed() || !view || !request) return;
  if (!state.isPermissionPromptLoaded || view.webContents.isDestroyed()) return;
  try {
    view.webContents.send('permission-prompt:show', buildPermissionPromptPayload(request));
  } catch (e) {
    return;
  }
  layoutPermissionPrompt(win, state);
  try { view.webContents.focus(); } catch (e) {}
}

function layoutPermissionPrompt(win, state) {
  const view = state.permissionPromptView;
  if (!win || win.isDestroyed() || !view || !state.activePermissionPrompt) return;

  let base = null;
  const activeView = getActiveView(win);
  if (activeView) {
    try { base = activeView.getBounds(); } catch (e) { base = null; }
  }
  if (!base && state.lastViewportBounds) base = state.lastViewportBounds;
  if (!base) {
    const bounds = win.getContentBounds();
    base = { x: 0, y: 52, width: bounds.width, height: Math.max(1, bounds.height - 64) };
  }
  if (!base || base.width <= 0 || base.height <= 0) return;

  const width = Math.min(372, Math.max(240, base.width - 16));
  const measured = Number(state.permissionPromptHeight) || 240;
  const height = Math.max(160, Math.min(measured, Math.max(160, base.height - 16)));
  const x = Math.max(base.x + 8, base.x + base.width - width - 8);
  const y = base.y + 8;

  try {
    if (win.contentView && win.contentView.children) {
      const children = win.contentView.children;
      if (!children.includes(view) || children[children.length - 1] !== view) {
        win.contentView.addChildView(view);
      }
    }
    view.setBounds({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });
  } catch (e) {}
}

function destroyPermissionPromptView(win, state) {
  const view = state.permissionPromptView;
  state.permissionPromptView = null;
  state.isPermissionPromptLoaded = false;
  state.permissionPromptHeight = 0;
  if (!view) return;
  try {
    if (win && !win.isDestroyed() && win.contentView && win.contentView.children && win.contentView.children.includes(view)) {
      win.contentView.removeChildView(view);
    }
  } catch (e) {}
  try {
    if (view.webContents && !view.webContents.isDestroyed()) view.webContents.destroy();
  } catch (e) {}
  if (win && !win.isDestroyed()) {
    const active = getActiveView(win);
    if (active && active.webContents && !active.webContents.isDestroyed()) {
      try { active.webContents.focus(); } catch (e) {}
    }
  }
}

function showNextPermissionPrompt(win, state) {
  if (!win || win.isDestroyed() || !state) return;
  if (state.activePermissionPrompt) return;

  // An earlier answer in the same batch (or in Settings) may already cover the
  // queued request; resolve those instead of asking the same question twice.
  while (state.permissionPromptQueue.length > 0) {
    const next = state.permissionPromptQueue.shift();
    if (!next || next.settled) continue;
    const decision = storedPermissionDecision(next.origin, next.prompt.names, next.containerId);
    if (decision === 'block') {
      settlePermissionRequest(next, false);
      continue;
    }
    if (decision === 'allow' || hasEphemeralPermission(next.webContents, next.origin, next.prompt.names)) {
      for (const name of next.prompt.names) recordSitePermission(next.origin, name, next.containerId, 'allow');
      settlePermissionRequest(next, true);
      continue;
    }
    state.activePermissionPrompt = next;
    break;
  }

  if (!state.activePermissionPrompt) {
    destroyPermissionPromptView(win, state);
    return;
  }
  ensurePermissionPromptOverlay(win, state);
  if (state.isPermissionPromptLoaded) sendActivePermissionPrompt(win, state);
}

function settlePermissionRequest(request, granted) {
  if (!request || request.settled) return false;
  request.settled = true;
  if (request.cleanup) {
    try { request.cleanup(); } catch (e) {}
    request.cleanup = null;
  }
  try { request.resolve(!!granted); } catch (e) {}
  return true;
}

function cleanupPermissionRequest(request) {
  return settlePermissionRequest(request, false);
}

function cancelPermissionRequest(request) {
  if (!request || request.settled) return;
  const win = request.win;
  const state = win && !win.isDestroyed() ? getWindowState(win) : null;

  if (state && state.activePermissionPrompt === request) {
    state.activePermissionPrompt = null;
    cleanupPermissionRequest(request);
    destroyPermissionPromptView(win, state);
    showNextPermissionPrompt(win, state);
    return;
  }
  if (state) {
    const index = state.permissionPromptQueue.indexOf(request);
    if (index !== -1) state.permissionPromptQueue.splice(index, 1);
  }
  cleanupPermissionRequest(request);
}

function cancelActivePermissionPrompt(win, state) {
  if (!state || !state.activePermissionPrompt) return;
  const request = state.activePermissionPrompt;
  state.activePermissionPrompt = null;
  cleanupPermissionRequest(request);
  destroyPermissionPromptView(win, state);
  showNextPermissionPrompt(win, state);
}

function requestSitePermissionDecision(win, webContents, origin, containerId, prompt) {
  return new Promise((resolve) => {
    const state = getWindowState(win);
    if (!state) {
      resolve(false);
      return;
    }
    const request = {
      id: ++permissionPromptSequence,
      win,
      webContents,
      origin,
      host: siteData.normalizeHost(origin),
      containerId,
      prompt,
      resolve,
      settled: false,
      cleanup: null
    };

    const onNavigate = (event, url, isInPlace, isMainFrame) => {
      if (isMainFrame) cancelPermissionRequest(request);
    };
    const onDestroyed = () => cancelPermissionRequest(request);
    request.cleanup = () => {
      try { webContents.removeListener('did-start-navigation', onNavigate); } catch (e) {}
      try { webContents.removeListener('destroyed', onDestroyed); } catch (e) {}
    };
    try { webContents.on('did-start-navigation', onNavigate); } catch (e) {}
    try { webContents.once('destroyed', onDestroyed); } catch (e) {}

    state.permissionPromptQueue.push(request);
    showNextPermissionPrompt(win, state);
  });
}

function respondToPermissionPrompt(win, state, payload) {
  const request = state && state.activePermissionPrompt;
  if (!request || !payload) return;
  if (Number(payload.requestId) !== request.id) return;
  if (!permissionPrompts.isValidAnswer(payload.choice, request.prompt.kind)) return;

  let granted = false;
  const names = request.prompt.names || [];
  if (payload.choice === 'allow') {
    for (const name of names) recordSitePermission(request.origin, name, request.containerId, 'allow');
    granted = true;
  } else if (payload.choice === 'once') {
    grantEphemeralPermission(request.webContents, request.origin, names);
    granted = true;
  } else if (payload.choice === 'block') {
    for (const name of names) recordSitePermission(request.origin, name, request.containerId, 'block');
  }

  state.activePermissionPrompt = null;
  settlePermissionRequest(request, granted);
  destroyPermissionPromptView(win, state);
  showNextPermissionPrompt(win, state);
  return granted;
}

ipcMain.on('permission-prompt:respond', (event, payload) => {
  const win = getWindowFromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state || !state.permissionPromptView) return;
  if (event.sender !== state.permissionPromptView.webContents) return;
  respondToPermissionPrompt(win, state, payload);
});

ipcMain.on('permission-prompt:resize', (event, height) => {
  const win = getWindowFromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state || !state.permissionPromptView) return;
  if (event.sender !== state.permissionPromptView.webContents) return;
  const value = Number(height);
  if (!Number.isFinite(value) || value <= 0) return;
  state.permissionPromptHeight = Math.round(value);
  layoutPermissionPrompt(win, state);
});

function getPageActionTarget(event) {
  const win = getWindowFromWebContents(event.sender);
  if (!win || win.isDestroyed()) return null;
  const state = getWindowState(win);
  const view = getActiveView(win);
  if (!state || !view || !view.webContents || view.webContents.isDestroyed()) return null;
  let url = '';
  try { url = view.webContents.getURL(); } catch (e) {}
  if (!url || isWelcomeUrl(url) || url.startsWith('napture://') || url.startsWith('ne://') || url.startsWith('about:')) return null;
  return { win, state, view, url };
}

// ---------------------------------------------------------------------------
// Reader Mode (issue #107)
// ---------------------------------------------------------------------------
// reader-mode.js runs inside the tab's page so extraction sees the live DOM.
let readerModeSourceCache = null;

function readReaderModeSource() {
  if (readerModeSourceCache !== null) return readerModeSourceCache;
  try {
    readerModeSourceCache = fs.readFileSync(path.join(__dirname, 'reader-mode.js'), 'utf8');
  } catch (err) {
    console.error('[ReaderMode] Failed to load reader-mode.js:', err);
    readerModeSourceCache = '';
  }
  return readerModeSourceCache;
}

// Text size and theme picked inside the reader view are browsing preferences,
// not page state, so they live in the settings store and are restored on open.
const READER_FONT_SCALES = [0.9, 1, 1.15, 1.3, 1.5];
const READER_THEMES = ['auto', 'light', 'sepia', 'dark'];

function normalizeReaderModePreferences(value) {
  const source = value && typeof value === 'object' ? value : {};
  const requested = Number(source.fontSize);
  const fontSize = isFinite(requested) && requested > 0
    ? READER_FONT_SCALES.reduce((best, step) => (
      Math.abs(step - requested) < Math.abs(best - requested) ? step : best
    ), READER_FONT_SCALES[0])
    : 1;
  const theme = READER_THEMES.indexOf(source.theme) !== -1 ? source.theme : 'auto';
  return { fontSize, theme };
}

function readReaderModePreferences() {
  try {
    return normalizeReaderModePreferences(getSetting('readerModePrefs', {}));
  } catch (e) {
    return { fontSize: 1, theme: 'auto' };
  }
}

function saveReaderModePreferences(value) {
  const prefs = normalizeReaderModePreferences(value);
  try { setSetting('readerModePrefs', prefs); } catch (e) {}
  return prefs;
}

// Wraps an expression in the reader-mode module. The namespace the module
// installs is restored afterwards, so the page never sees Napture's globals.
function buildReaderModeScript(expression) {
  return [
    '(function () {',
    '  var previous = window.NaptureReaderMode;',
    '  try {',
    readReaderModeSource(),
    '    if (!window.NaptureReaderMode) return { ok: false, active: false, available: false, error: "unavailable" };',
    '    return ' + expression + ';',
    '  } catch (err) {',
    '    return { ok: false, active: false, available: false, error: String((err && err.message) || err) };',
    '  } finally {',
    '    try {',
    '      if (previous === undefined) delete window.NaptureReaderMode;',
    '      else window.NaptureReaderMode = previous;',
    '    } catch (e) {}',
    '  }',
    '})()'
  ].join('\n');
}

function findTabIdForWebContents(contents) {
  if (!contents) return null;
  for (const [tabId, view] of tabViews) {
    if (view && view.webContents && !view.webContents.isDestroyed() && view.webContents === contents) return tabId;
  }
  return null;
}

function sendReaderModeState(tabId, state) {
  if (!tabId) return;
  const targetWin = getWindowByTabId(tabId);
  if (!targetWin || targetWin.isDestroyed()) return;
  try {
    targetWin.webContents.send('reader-mode-state', Object.assign({ tabId }, state));
  } catch (e) {}
}

// Decides whether the three-dot menu shows a Reader Mode entry for this tab.
async function refreshReaderModeState(tabId, contents) {
  if (!contents || contents.isDestroyed()) return null;
  let url = '';
  try { url = contents.getURL(); } catch (e) {}
  if (!/^https?:/i.test(url)) {
    sendReaderModeState(tabId, { available: false, active: false });
    return null;
  }
  try {
    const state = await contents.executeJavaScript(buildReaderModeScript('window.NaptureReaderMode.scan(document)'), false);
    const payload = {
      available: !!(state && state.available),
      active: !!(state && state.active),
      title: (state && state.title) || ''
    };
    // A reload or navigation dropped the overlay: stop tinting the window with
    // a reading tone that is no longer on screen.
    if (!payload.active) {
      const view = tabViews.get(tabId);
      if (view) view._naptureReaderThemeColor = null;
    }
    sendReaderModeState(tabId, payload);
    return payload;
  } catch (err) {
    sendReaderModeState(tabId, { available: false, active: false });
    return null;
  }
}

ipcMain.handle('start-page-color-pick', async (event) => {
  const target = getPageActionTarget(event);
  if (!target) return { error: 'Open a website tab first, then pick a color from it.' };
  const { win, state, view, url } = target;
  try {
    hideContextMenu(win);
    hideOmnibarPopup(win);
    const image = await view.webContents.capturePage();
    if (!image || image.isEmpty()) {
      return { error: 'The page could not be captured. Open a website tab and try again.' };
    }
    const size = image.getSize();
    const existingRule = customBackgroundRules.findRuleForUrl(readCustomBackgroundRules(), url);
    showPageColorPicker(win, state, view, {
      dataUrl: image.toDataURL(),
      url,
      width: size.width,
      height: size.height,
      includeSubdomains: !!(existingRule && existingRule.includeSubdomains)
    });
    return { ok: true };
  } catch (e) {
    return { error: 'The page could not be captured. Open a website tab and try again.' };
  }
});

ipcMain.on('finish-page-color-pick', (event, payload) => {
  const win = getWindowFromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state || !state.pageColorPickerView) return;
  if (event.sender !== state.pageColorPickerView.webContents) return;
  const color = customBackgroundRules.normalizeColor(payload && payload.color);
  if (!color) return;
  const url = state.pageColorPickerUrl || '';
  if (!url) return;
  hidePageColorPicker(win, state);
  try {
    win.webContents.send('page-color-picked', {
      url,
      color,
      includeSubdomains: !!(payload && payload.includeSubdomains)
    });
  } catch (e) {}
});

ipcMain.on('cancel-page-color-pick', (event) => {
  const win = getWindowFromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state || !state.pageColorPickerView) return;
  if (event.sender !== state.pageColorPickerView.webContents) return;
  hidePageColorPicker(win, state);
});

ipcMain.handle('inspect-active-tab', (event) => {
  const target = getPageActionTarget(event);
  if (!target) return false;
  try {
    const contents = target.view.webContents;
    if (typeof contents.isDevToolsOpened === 'function' && contents.isDevToolsOpened()) {
      contents.focus();
      return true;
    }
    contents.openDevTools({ mode: 'detach' });
    return true;
  } catch (e) {
    return false;
  }
});

ipcMain.handle('page-actions-view-source', (event) => {
  const target = getPageActionTarget(event);
  if (!target) return false;
  try {
    const sourceUrl = /^(https?|file):/i.test(target.url) ? `view-source:${target.url}` : target.url;
    target.win.webContents.send('open-url-in-new-tab', {
      url: sourceUrl,
      containerId: getTabContainerId(target.state.activeTabId)
    });
    return true;
  } catch (e) {
    return false;
  }
});

ipcMain.handle('page-actions-save-as', (event) => {
  const target = getPageActionTarget(event);
  if (!target) return false;
  try {
    target.view.webContents.downloadURL(target.url);
    return true;
  } catch (e) {
    return false;
  }
});

// The tone the reader view should adopt: a custom per-site rule wins, then the
// tone the page already reported. The master Dynamic Background toggle turns
// the whole thing off, exactly like the chrome tint.
function getReaderThemeColor(tabId, contents) {
  try {
    if (getSetting('dynamicBackground', true) === false) return null;
  } catch (e) {}
  let url = '';
  try { url = contents.getURL(); } catch (e) {}
  const customColor = getCustomPageBackground(url);
  if (customColor) return customColor;
  if (tabThemeColors.has(tabId)) return tabThemeColors.get(tabId) || null;
  try {
    const cached = resolveCachedThemeColor(url);
    if (cached !== undefined) return cached;
  } catch (e) {}
  return null;
}

// Reader mode paints its own surface over the page, so the window's dynamic
// background follows the reading tone while it is open and returns to the
// page's own tone afterwards. The reading tone lives on the view so it is
// dropped together with the tab that owned it.
function applyReaderChromeTint(win, tabId, view) {
  if (!tabId) return;
  const targetWin = win && !win.isDestroyed() ? win : getWindowByTabId(tabId);
  const targetView = view || tabViews.get(tabId);
  const readerTone = targetView && targetView._naptureReaderThemeColor;
  const color = readerTone || resolveStoredThemeColor(tabId);
  if (color === undefined) return;
  if (targetView && typeof targetView._naptureSetMaskColor === 'function') {
    try { targetView._naptureSetMaskColor(color || 'transparent'); } catch (e) {}
  }
  if (targetWin && !targetWin.isDestroyed()) {
    try { targetWin.webContents.send('theme-color-updated', { tabId, color: color || null }); } catch (e) {}
  }
}

ipcMain.handle('page-actions-toggle-reader-mode', async (event) => {
  const target = getPageActionTarget(event);
  if (!target) return { ok: false, active: false, available: false, error: 'no-page' };
  const contents = target.view.webContents;
  const tabId = findTabIdForWebContents(contents);
  try {
    const labels = {
      view: t('reader_mode'),
      exit: t('reader_mode_exit'),
      by: t('reader_mode_by'),
      readingTime: t('reader_mode_reading_time'),
      fontSize: t('reader_mode_font_size'),
      fontSmaller: t('reader_mode_font_smaller'),
      fontLarger: t('reader_mode_font_larger'),
      theme: t('reader_mode_theme'),
      themeAuto: t('reader_mode_theme_auto'),
      themeLight: t('reader_mode_theme_light'),
      themeSepia: t('reader_mode_theme_sepia'),
      themeDark: t('reader_mode_theme_dark')
    };
    // The reader surface picks up the page's dynamic background tone, so the
    // reading view and the window stay in step instead of clashing.
    const readerTone = tabId ? getReaderThemeColor(tabId, contents) : null;
    const result = await contents.executeJavaScript(
      buildReaderModeScript(
        'window.NaptureReaderMode.toggleReaderMode(document, { labels: ' + JSON.stringify(labels) +
        ', themeColor: ' + JSON.stringify(readerTone) +
        ', preferences: ' + JSON.stringify(readReaderModePreferences()) + ' })'
      ),
      false
    );
    if (tabId && result) {
      target.view._naptureReaderThemeColor = result.active ? (result.themeColor || null) : null;
      sendReaderModeState(tabId, {
        available: result.available !== false,
        active: !!result.active
      });
      applyReaderChromeTint(target.win || getWindowByTabId(tabId), tabId, target.view);
    }
    return result || { ok: false, active: false, available: false };
  } catch (err) {
    return { ok: false, active: false, available: false, error: String((err && err.message) || err) };
  }
});

// The reader view also closes itself (exit button, Esc); keep the menu label
// and the window tint in sync when that happens.
ipcMain.on('reader-mode-view-closed', (event) => {
  const tabId = findTabIdForWebContents(event.sender);
  if (!tabId) return;
  const view = tabViews.get(tabId);
  if (view) view._naptureReaderThemeColor = null;
  sendReaderModeState(tabId, { available: true, active: false });
  applyReaderChromeTint(getWindowByTabId(tabId), tabId, view);
});

// Text size or theme changed inside the view: remember it, and let the window
// tint follow the surface the reader actually chose.
ipcMain.on('reader-mode-prefs', (event, detail) => {
  saveReaderModePreferences(detail);
  const tabId = findTabIdForWebContents(event.sender);
  if (!tabId) return;
  const view = tabViews.get(tabId);
  if (view) view._naptureReaderThemeColor = (detail && detail.themeColor) || null;
  applyReaderChromeTint(getWindowByTabId(tabId), tabId, view);
});

ipcMain.on('show-tab-context-menu', (event, items, coords) => {
  try {
    const win = getWindowFromWebContents(event.sender) || getMainWindow();
    if (!win || win.isDestroyed() || !Array.isArray(items)) return;
    const menuState = getWindowState(win);
    if (menuState && menuState.isPageColorPickerVisible) hidePageColorPicker(win, menuState);

    const buildTemplate = (menuItems) => menuItems.map(item => {
      if (!item) return null;
      if (item.type === 'separator') return { type: 'separator' };
      const entry = {
        label: item.label,
        enabled: item.enabled !== false,
        icon: typeof item.icon === 'string' ? item.icon : null,
        accelerator: item.accelerator || null
      };
      if (Array.isArray(item.submenu) && item.submenu.length > 0) {
        entry.submenu = buildTemplate(item.submenu);
        return entry;
      }
      entry.click = () => {
        try {
          if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
            win.webContents.send('tab-context-menu-action', item.action, item.payload);
          }
        } catch (err) {
          console.error('[ContextMenu] tab-context-menu-action click error:', err);
        }
      };
      return entry;
    }).filter(Boolean);

    const template = buildTemplate(items);

    showCustomContextMenu(template, coords ? coords.x : null, coords ? coords.y : null, event.sender);
  } catch (err) {
    console.error('[ContextMenu] show-tab-context-menu error:', err);
  }
});

ipcMain.on('show-toolbar-folder-menu', (event, data) => {
  try {
    const win = getWindowFromWebContents(event.sender) || getMainWindow();
    if (!win || win.isDestroyed() || !data || !Array.isArray(data.items)) return;

    const template = data.items.map((child) => {
      if (!child) return null;
      if (child.type === 'separator') return { type: 'separator' };
      return {
        label: child.name || child.id || t('item'),
        click: () => {
          try {
            if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
              win.webContents.send('toolbar-folder-item-clicked', child);
            }
          } catch (err) {
            console.error('[ContextMenu] toolbar-folder-item-clicked error:', err);
          }
        }
      };
    }).filter(Boolean);

    showCustomContextMenu(template, data.x, data.y, event.sender);
  } catch (err) {
    console.error('[ContextMenu] show-toolbar-folder-menu error:', err);
  }
});

// Runs an edit role (cut/copy/paste/...) against the webContents the menu was
// opened over. The menu overlay holds focus while it is up, so the target is
// focused again first and the command runs on the next tick.
function executeContextMenuRole(item, target) {
  if (!item || !item.role) return;
  if (!target || target.isDestroyed() || (typeof target.isCrashed === 'function' && target.isCrashed())) return;

  const applyEdit = () => {
    if (!target || target.isDestroyed() || (typeof target.isCrashed === 'function' && target.isCrashed())) return;
    try {
      switch (item.role.toLowerCase()) {
        case 'cut': if (typeof target.cut === 'function') target.cut(); break;
        case 'copy': if (typeof target.copy === 'function') target.copy(); break;
        case 'paste': if (typeof target.paste === 'function') target.paste(); break;
        case 'selectall': if (typeof target.selectAll === 'function') target.selectAll(); break;
        case 'undo': if (typeof target.undo === 'function') target.undo(); break;
        case 'redo': if (typeof target.redo === 'function') target.redo(); break;
      }
    } catch (err) {
      console.error('[ContextMenu] Role action error:', err);
    }
  };

  try {
    if (typeof target.focus === 'function') target.focus();
  } catch (err) {
    console.error('[ContextMenu] Role focus error:', err);
  }
  setTimeout(applyEdit, 0);
}

// Middle-click paste in the address bar reads the clipboard before navigating.
ipcMain.handle('clipboard:read-text', () => {
  try {
    return clipboard.readText();
  } catch (err) {
    return '';
  }
});

ipcMain.on('context-menu-action', (event, index) => {
  try {
    const targetWin = getWindowFromWebContents(event.sender) || getMainWindow();
    // hideContextMenu() drops the shared target, so keep it for the edit roles.
    const menuTarget = currentContextMenuTarget;
    if (targetWin && !targetWin.isDestroyed()) {
      hideContextMenu(targetWin);
    }
    if (index === -1 || typeof index !== 'number') return;
    const item = contextMenuActions.get(index);
    if (item && item.click) {
      try {
        item.click();
      } catch (err) {
        console.error('[ContextMenu] Action click error:', err);
      }
    }
    executeContextMenuRole(item, menuTarget);
  } catch (err) {
    console.error('[ContextMenu] context-menu-action error:', err);
  }
});

const handleContextMenu = (e, params, targetWebContents) => {
  try {
    if (!targetWebContents || targetWebContents.isDestroyed() || (typeof targetWebContents.isCrashed === 'function' && targetWebContents.isCrashed())) return;

    const template = [];
    const sourceContainerId = getContainerForWebContents(targetWebContents);

    // The address bar is the browser chrome's own field, and it is the only
    // chrome surface whose right-click reaches the native menu (the toolbar
    // consumes its own). "Paste and Go" belongs to that field; a page's inputs
    // keep the stock edit menu.
    const chromeWindow = getWindowFromWebContents(targetWebContents);
    const isChromeTarget = !!(chromeWindow && !chromeWindow.isDestroyed() && chromeWindow.webContents === targetWebContents);
    const pasteAndGoItem = isChromeTarget ? {
      label: t('paste_and_go'),
      click: () => {
        let text = '';
        try { text = clipboard.readText(); } catch (err) {}
        if (!text || !text.trim()) return;
        try {
          if (!chromeWindow.isDestroyed() && chromeWindow.webContents && !chromeWindow.webContents.isDestroyed()) {
            chromeWindow.webContents.send('paste-and-go', text);
          }
        } catch (err) {
          console.error('[ContextMenu] Paste and go error:', err);
        }
      }
    } : null;

    // Extension items sit at the top of the menu, like Chrome.
    try {
      const extensionEntries = buildExtensionContextMenuEntries(
        params,
        targetWebContents,
        getWindowFromWebContents(targetWebContents) || getMainWindow()
      );
      if (extensionEntries.length) template.push(...extensionEntries, { type: 'separator' });
    } catch (err) {
      console.error('[ContextMenu] extension menu error:', err);
    }

    // Right-click targets can be opened into any container without leaving the
    // menu: one parent row, the container list as a nested panel.
    let containerChoices = [];
    try { containerChoices = containerStore.getContainers(); } catch (err) {}
    const openUrlInNewTab = (url, containerId, ignoreAssignment = false) => {
      try {
        const mw = getWindowFromWebContents(targetWebContents) || getMainWindow();
        if (mw && !mw.isDestroyed() && mw.webContents && !mw.webContents.isDestroyed()) {
          const destinationContainerId = ignoreAssignment
            ? containerId
            : containerStore.resolveOpenContainerId(url, containerId);
          mw.webContents.send('open-url-in-new-tab', { url, containerId: destinationContainerId });
        }
      } catch (err) {
        console.error('[ContextMenu] open-url-in-new-tab error:', err);
      }
    };
    const containerMenuItems = (url) => {
      const items = [{ label: t('no_container'), click: () => openUrlInNewTab(url, 'none', true) }];
      if (containerChoices.length > 0) {
        items.push({ type: 'separator' });
        containerChoices.forEach((container) => {
          items.push({ label: container.name, click: () => openUrlInNewTab(url, container.id, true) });
        });
      }
      return items;
    };

    if (params && params.selectionText && params.selectionText.trim().length > 0) {
      if (params.isEditable) {
        template.push(
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
          ...(pasteAndGoItem ? [{ type: 'separator' }, pasteAndGoItem] : []),
          { type: 'separator' }
        );
      } else {
        template.push(
          { role: 'copy' },
          { type: 'separator' }
        );
      }
      const selectedText = params.selectionText.trim();
      const shortText = selectedText.length > 25 ? selectedText.substring(0, 25) + '...' : selectedText;
      template.push({
        label: t('search_google_for', { query: shortText }),
        click: () => {
          try {
            const mw = getMainWindow();
            if (mw && !mw.isDestroyed() && mw.webContents && !mw.webContents.isDestroyed()) {
              const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(selectedText)}`;
              mw.webContents.send('open-url-in-new-tab', { url: searchUrl, containerId: sourceContainerId });
            }
          } catch (err) {
            console.error('[ContextMenu] Search click error:', err);
          }
        }
      });
      template.push({ type: 'separator' });
    } else if (params && params.isEditable) {
      template.push(
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        ...(pasteAndGoItem ? [{ type: 'separator' }, pasteAndGoItem] : []),
        { type: 'separator' }
      );
    }

    if (params && params.linkURL) {
      template.push(
        {
          label: t('open_link_new_tab'),
          click: () => openUrlInNewTab(params.linkURL, sourceContainerId)
        },
        {
          label: t('open_link_container_tab'),
          submenu: containerMenuItems(params.linkURL)
        },
        {
          label: t('copy_link_address'),
          click: () => {
            try {
              clipboard.writeText(params.linkURL);
            } catch (err) {
              console.error('[ContextMenu] Copy link click error:', err);
            }
          }
        },
        {
          // Campaign and click identifiers (utm_*, fbclid, gclid, ...) only
          // track the visit, so a clean copy opens the same page without them.
          label: t('copy_clean_link'),
          click: () => {
            try {
              clipboard.writeText(stripTrackingParams(params.linkURL));
            } catch (err) {
              console.error('[ContextMenu] Copy clean link click error:', err);
            }
          }
        },
        { type: 'separator' }
      );
    }

    if (params && params.mediaType === 'image') {
      template.push(
        {
          label: t('open_image_new_tab'),
          click: () => openUrlInNewTab(params.srcURL, sourceContainerId)
        },
        {
          label: t('open_image_container_tab'),
          submenu: containerMenuItems(params.srcURL)
        },
        {
          label: t('save_image_as'),
          click: () => {
            if (targetWebContents && !targetWebContents.isDestroyed()) {
              try {
                targetWebContents.downloadURL(params.srcURL);
              } catch (err) {
                console.error('[ContextMenu] Save image error:', err);
              }
            }
          }
        },
        {
          label: t('copy_image'),
          click: () => {
            // Copy the image itself, not its URL: copyImageAt hands Chromium the
            // hit-test point so it copies the decoded source image (including
            // data:, blob: and cross-origin sources) to the clipboard.
            try {
              if (targetWebContents && !targetWebContents.isDestroyed() && typeof targetWebContents.focus === 'function') {
                targetWebContents.focus();
              }
            } catch (err) {}
            setTimeout(() => {
              if (!targetWebContents || targetWebContents.isDestroyed()) return;
              try {
                if (typeof targetWebContents.copyImageAt === 'function') {
                  targetWebContents.copyImageAt(params.x, params.y);
                }
              } catch (err) {
                console.error('[ContextMenu] Copy image error:', err);
              }
            }, 0);
          }
        },
        {
          label: t('copy_image_address'),
          click: () => {
            try {
              clipboard.writeText(params.srcURL);
            } catch (err) {
              console.error('[ContextMenu] Copy image address error:', err);
            }
          }
        },
        { type: 'separator' }
      );
    }

    if (params && params.mediaType === 'video') {
      template.push(
        {
          label: t('open_video_new_tab'),
          click: () => openUrlInNewTab(params.srcURL, sourceContainerId)
        },
        {
          label: t('save_video_frame_as'),
          click: () => {
            if (targetWebContents && !targetWebContents.isDestroyed()) {
              try {
                if (typeof targetWebContents.saveVideoFrameAs === 'function') {
                  targetWebContents.saveVideoFrameAs(params.x, params.y);
                }
              } catch (err) {
                console.error('[ContextMenu] Save video frame error:', err);
              }
            }
          }
        },
        {
          label: t('copy_image'),
          click: () => {
            // Copy the frame on screen, not the video URL: copyVideoFrameAt
            // hands Chromium the hit-test point so it copies the current frame
            // (including same-origin blob and MSE sources) to the clipboard.
            try {
              if (targetWebContents && !targetWebContents.isDestroyed() && typeof targetWebContents.focus === 'function') {
                targetWebContents.focus();
              }
            } catch (err) {}
            setTimeout(() => {
              if (!targetWebContents || targetWebContents.isDestroyed()) return;
              try {
                if (typeof targetWebContents.copyVideoFrameAt === 'function') {
                  targetWebContents.copyVideoFrameAt(params.x, params.y);
                }
              } catch (err) {
                console.error('[ContextMenu] Copy video frame error:', err);
              }
            }, 0);
          }
        },
        {
          label: t('copy_video_address'),
          click: () => {
            try {
              clipboard.writeText(params.srcURL);
            } catch (err) {
              console.error('[ContextMenu] Copy video address error:', err);
            }
          }
        },
        { type: 'separator' }
      );
    }

    if (params && !params.linkURL && params.mediaType === 'none' && (!params.selectionText || params.selectionText.trim().length === 0)) {
      template.push(
        {
          label: t('back'),
          accelerator: 'Alt+Left',
          enabled: (targetWebContents && !targetWebContents.isDestroyed() && targetWebContents.navigationHistory) ? targetWebContents.navigationHistory.canGoBack() : false,
          click: () => {
            if (targetWebContents && !targetWebContents.isDestroyed()) {
              try { targetWebContents.goBack(); } catch (err) {}
            }
          }
        },
        {
          label: t('forward'),
          accelerator: 'Alt+Right',
          enabled: (targetWebContents && !targetWebContents.isDestroyed() && targetWebContents.navigationHistory) ? targetWebContents.navigationHistory.canGoForward() : false,
          click: () => {
            if (targetWebContents && !targetWebContents.isDestroyed()) {
              try { targetWebContents.goForward(); } catch (err) {}
            }
          }
        },
        {
          label: t('reload'),
          accelerator: 'Ctrl+R',
          click: () => {
            if (targetWebContents && !targetWebContents.isDestroyed()) {
              try { targetWebContents.reload(); } catch (err) {}
            }
          }
        },
        ...(pasteAndGoItem ? [{ type: 'separator' }, pasteAndGoItem] : []),
        { type: 'separator' },
        {
          label: t('save_as'),
          accelerator: 'Ctrl+S',
          click: () => {
            if (targetWebContents && !targetWebContents.isDestroyed()) {
              try {
                const currentUrl = targetWebContents.getURL();
                if (currentUrl) targetWebContents.downloadURL(currentUrl);
              } catch (err) {}
            }
          }
        },
        {
          label: t('print'),
          accelerator: 'Ctrl+P',
          click: () => {
            if (targetWebContents && !targetWebContents.isDestroyed()) {
              try { targetWebContents.print(); } catch (err) {}
            }
          }
        },
        { type: 'separator' }
      );
    }

    template.push(
      {
        label: t('view_page_source'),
        accelerator: 'Ctrl+U',
        click: () => {
          try {
            const mw = getMainWindow();
            if (mw && !mw.isDestroyed() && targetWebContents && !targetWebContents.isDestroyed()) {
              const currentUrl = targetWebContents.getURL() || '';
              const sourceUrl = currentUrl.startsWith('http') || currentUrl.startsWith('file') ? `view-source:${currentUrl}` : currentUrl;
              if (sourceUrl) mw.webContents.send('open-url-in-new-tab', { url: sourceUrl, containerId: sourceContainerId });
            }
          } catch (err) {}
        }
      },
      {
        label: t('inspect_element'),
        accelerator: 'Ctrl+Shift+I',
        click: () => {
          if (targetWebContents && !targetWebContents.isDestroyed()) {
            try {
              if (typeof targetWebContents.inspectElement === 'function') {
                targetWebContents.inspectElement(params.x, params.y);
              }
              if (typeof targetWebContents.isDevToolsOpened === 'function' && !targetWebContents.isDevToolsOpened()) {
                if (typeof targetWebContents.openDevTools === 'function') {
                  targetWebContents.openDevTools();
                }
              }
            } catch (err) {
              console.error('[ContextMenu] Inspect failed:', err);
            }
          }
        }
      }
    );

    let posX = (params && typeof params.x === 'number') ? params.x : 100;
    let posY = (params && typeof params.y === 'number') ? params.y : 100;
    const win = getWindowFromWebContents(targetWebContents) || getMainWindow();
    if (win && !win.isDestroyed() && targetWebContents && !targetWebContents.isDestroyed()) {
      const state = getWindowState(win);
      if (state && state.activeTabId && state.tabs.has(state.activeTabId)) {
        const activeView = tabViews.get(state.activeTabId);
        if (activeView && activeView.webContents && !activeView.webContents.isDestroyed() && activeView.webContents === targetWebContents) {
          try {
            const viewBounds = activeView.getBounds();
            if (viewBounds) {
              posX += viewBounds.x || 0;
              posY += viewBounds.y || 0;
            }
          } catch (err) {}
        }
      }
    }

    showCustomContextMenu(template, posX, posY, targetWebContents);
  } catch (err) {
    console.error('[ContextMenu] handleContextMenu error:', err);
  }
};

function getMainWindow() {
  return BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0] || null;
}

function getWindowByTabId(tabId) {
  for (const win of browserWindows) {
    const state = getWindowState(win);
    if (state && state.tabs.has(tabId)) {
      return win;
    }
  }
  return null;
}

function getWindowFromWebContents(webContents) {
  if (!webContents) return null;
  let win = BrowserWindow.fromWebContents(webContents);
  if (win && !win.isDestroyed()) return win;
  for (const w of browserWindows) {
    if (w.isDestroyed()) continue;
    if (w.webContents === webContents) return w;
    const state = getWindowState(w);
    if (state) {
      if (state.suggestionsView && !state.suggestionsView.webContents.isDestroyed() && state.suggestionsView.webContents === webContents) return w;
      if (state.contextMenuView && !state.contextMenuView.webContents.isDestroyed() && state.contextMenuView.webContents === webContents) return w;
      if (state.omnibarPopupView && !state.omnibarPopupView.webContents.isDestroyed() && state.omnibarPopupView.webContents === webContents) return w;
      if (state.pageColorPickerView && !state.pageColorPickerView.webContents.isDestroyed() && state.pageColorPickerView.webContents === webContents) return w;
      if (state.permissionPromptView && !state.permissionPromptView.webContents.isDestroyed() && state.permissionPromptView.webContents === webContents) return w;
      if (state.extensionPopupView && !state.extensionPopupView.webContents.isDestroyed() && state.extensionPopupView.webContents === webContents) return w;
      if (state.tabs) {
        for (const tabId of state.tabs) {
          const view = tabViews.get(tabId);
          if (view && !view.webContents.isDestroyed() && view.webContents === webContents) return w;
        }
      }
    }
  }
  return getMainWindow();
}

function getWindowState(win) {
  if (!win) return null;
  return windowStates.get(win) || null;
}

function getActiveView(win) {
  const state = getWindowState(win);
  if (!state || !state.activeTabId) return null;
  // A remote placeholder (tab focused in another window) sets activeTabId but is
  // deliberately NOT in this window's `tabs`. Its WebContentsView belongs to the
  // owner window, so returning it here would let this window resize/park someone
  // else's page (which made the real page disappear until it was refocused).
  if (!state.tabs.has(state.activeTabId)) return null;
  const view = tabViews.get(state.activeTabId);
  if (!view || !view.webContents || view.webContents.isDestroyed()) return null;
  if (typeof view.webContents.isCrashed === 'function' && view.webContents.isCrashed()) return null;
  return view;
}

// A link to another application on the machine (a desktop client's login
// callback included) is handed to the OS, like Chrome and Firefox do. Electron
// never does that by itself, so a browser-based login could not return to the
// app that started it (issue #98).
const recentExternalProtocolPrompts = new Map();

async function openExternalProtocol(win, rawUrl) {
  const protocol = externalProtocols.parseExternalProtocol(rawUrl);
  if (!protocol) return false;

  const promptKey = `${protocol.scheme}|${protocol.url}`;
  const now = Date.now();
  const lastPromptedAt = recentExternalProtocolPrompts.get(promptKey) || 0;
  if (now - lastPromptedAt < 3000) return false;
  recentExternalProtocolPrompts.set(promptKey, now);
  if (recentExternalProtocolPrompts.size > 50) {
    for (const [key, at] of recentExternalProtocolPrompts) {
      if (now - at > 60000) recentExternalProtocolPrompts.delete(key);
    }
  }

  const options = {
    type: 'question',
    buttons: [t('external_protocol_open'), t('external_protocol_cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    title: t('external_protocol_title'),
    message: t('external_protocol_message', { scheme: protocol.scheme }),
    detail: t('external_protocol_detail', { url: protocol.url })
  };

  let choice = null;
  try {
    choice = win && !win.isDestroyed()
      ? await dialog.showMessageBox(win, options)
      : await dialog.showMessageBox(options);
  } catch (e) {
    return false;
  }
  if (!choice || choice.response !== 0) return false;

  try {
    await shell.openExternal(protocol.url);
    return true;
  } catch (e) {
    return false;
  }
}

// Hands a navigation that targets another application to the OS instead of
// letting it fail as an unknown URL scheme. `will-navigate` covers a page
// assignment and `will-redirect` covers an HTTP redirect to that URL.
function watchExternalProtocols(contents, getWindow) {
  if (!contents || contents.isDestroyed()) return;
  const handler = (event, url, isInPlace, isMainFrame) => {
    if (isMainFrame === false) return;
    const protocol = externalProtocols.parseExternalProtocol(url);
    if (!protocol) return;
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    openExternalProtocol(typeof getWindow === 'function' ? getWindow() : null, protocol.url);
  };
  contents.on('will-navigate', handler);
  contents.on('will-redirect', handler);
}

// Options for a window a page opened and keeps a handle to. The window belongs
// to the profile of the page that opened it, not to the container a fresh tab
// for the URL would get: the opener polls its own cookies and localStorage to
// finish the flow, and window.open() children otherwise inherit that session
// anyway. The sanitized Chrome UA is set here as well, because a popup's first
// request (Google's OAuth endpoints especially) can start before
// did-create-window runs and must never carry the Electron user agent.
function popupWindowOptions(features, containerId) {
  const bounds = popupWindowBounds(features);
  const partition = containerStore.getPartitionForContainer(containerId);
  return {
    autoHideMenuBar: true,
    width: bounds.width,
    height: bounds.height,
    ...(bounds.x == null ? {} : { x: bounds.x }),
    ...(bounds.y == null ? {} : { y: bounds.y }),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      userAgent: cleanUserAgent,
      preload: path.join(__dirname, 'tab-preload.js'),
      ...(partition ? { partition } : {})
    }
  };
}

// ---- In-app popups (window.open) ----
// A script-opened popup is drawn inside the Napture window instead of in a
// separate OS window: a dimmed backdrop with a header the browser paints, and
// the page in a view below it. The opener never sees that layout, so the tab
// preload hands it a stand-in handle and the popup preload hands the page a
// stand-in opener; the main process relays messages between the two, which is
// what keeps close(), closed, postMessage() and window.close() working for
// flows like Gleam's giveaway login.
const inAppPopups = new Map();
let nextInAppPopupId = 0;

function inAppPopupById(id) {
  return typeof id === 'string' && id ? inAppPopups.get(id) || null : null;
}

function inAppPopupViewport(win) {
  const state = getWindowState(win);
  const activeView = state ? getActiveView(win) : null;
  if (activeView) {
    try {
      const bounds = activeView.getBounds();
      if (bounds && bounds.width > 0 && bounds.height > 0) return bounds;
    } catch (e) {}
  }
  if (state && state.lastViewportBounds && state.lastViewportBounds.width > 0 && state.lastViewportBounds.height > 0) {
    return state.lastViewportBounds;
  }
  try {
    const [width, height] = win.getContentSize();
    if (width > 0 && height > 0) return { x: 0, y: 0, width, height };
  } catch (e) {}
  return { x: 0, y: 0, width: 900, height: 700 };
}

function popupUrlOrigin(url) {
  try { return new URL(String(url)).origin; } catch (e) { return ''; }
}

function layoutInAppPopup(popup) {
  if (!popup || popup.closed) return;
  const win = popup.win;
  if (!win || win.isDestroyed()) return;
  const viewport = inAppPopupViewport(win);
  popup.viewport = viewport;
  const layout = authPopupLayout(viewport, popup.requested);
  popup.layout = layout;
  const relative = (rect) => ({
    x: rect.x - viewport.x,
    y: rect.y - viewport.y,
    width: rect.width,
    height: rect.height
  });
  try {
    popup.backdropView.setBounds({ x: viewport.x, y: viewport.y, width: viewport.width, height: viewport.height });
  } catch (e) {}
  try { popup.contentView.setBounds(layout.content); } catch (e) {}
  try {
    popup.backdropView.webContents.send('napture-popup:layout', {
      card: relative(layout.card),
      header: relative(layout.header)
    });
  } catch (e) {}
}

function notifyInAppPopupOpener(popup, payload) {
  const contents = popup && popup.openerContents;
  if (!contents || contents.isDestroyed()) return;
  try { contents.send('napture-popup:event', Object.assign({ id: popup.id }, payload)); } catch (e) {}
}

function updateInAppPopupChrome(popup) {
  if (!popup || popup.closed) return;
  const contents = popup.contentView && popup.contentView.webContents;
  if (!contents || contents.isDestroyed()) return;
  const url = contents.getURL();
  try {
    popup.backdropView.webContents.send('napture-popup:update', {
      title: contents.getTitle() || url || popup.url,
      url: url || popup.url,
      favicon: popup.favicon || ''
    });
  } catch (e) {}
  if (url && url !== popup.url) {
    popup.url = url;
    // The opener may read `popup.location.href`; same-origin flows check it.
    notifyInAppPopupOpener(popup, { url });
  }
}

// Chromium writes cookies out every 30 seconds (or 512 operations) and keeps
// DOM storage in memory until it commits it, so a view that is torn down right
// after its page signed in can take that write with it. The next launch then
// opened a profile without the login: a Discord sign-in finishes the OAuth
// callback and closes its popup in the same breath, and Discord keeps the
// session in localStorage (issue #115). Flushing the session as the view goes
// away keeps the profile on disk in step with what the page just stored.
function flushSessionData(targetSession) {
  if (!targetSession) return;
  try {
    if (typeof targetSession.flushStorageData === 'function') targetSession.flushStorageData();
  } catch (e) {}
  try {
    const cookies = targetSession.cookies;
    if (cookies && typeof cookies.flushStore === 'function') {
      Promise.resolve(cookies.flushStore()).catch(() => {});
    }
  } catch (e) {}
}

function destroyInAppPopup(popup, options) {
  if (!popup || popup.closed) return;
  popup.closed = true;
  inAppPopups.delete(popup.id);
  const win = popup.win;
  // Capture the session before the views are destroyed; a login flow that just
  // closed the popup has written its cookies/localStorage into it.
  let popupSession = null;
  try {
    if (popup.contentView && popup.contentView.webContents && !popup.contentView.webContents.isDestroyed()) {
      popupSession = popup.contentView.webContents.session;
    }
  } catch (e) {}
  const state = win && !win.isDestroyed() ? getWindowState(win) : null;
  if (state && state.inAppPopup === popup) state.inAppPopup = null;
  try {
    if (popup.resizeHandler && win && !win.isDestroyed()) win.removeListener('resize', popup.resizeHandler);
  } catch (e) {}
  popup.resizeHandler = null;
  try {
    if (popup.openerDestroyedHandler && popup.openerContents && !popup.openerContents.isDestroyed()) {
      popup.openerContents.removeListener('destroyed', popup.openerDestroyedHandler);
    }
  } catch (e) {}
  popup.openerDestroyedHandler = null;
  try {
    if (win && !win.isDestroyed() && win.contentView) {
      if (win.contentView.children.includes(popup.contentView)) win.contentView.removeChildView(popup.contentView);
      if (win.contentView.children.includes(popup.backdropView)) win.contentView.removeChildView(popup.backdropView);
    }
  } catch (e) {}
  try {
    if (popup.contentView && popup.contentView.webContents && !popup.contentView.webContents.isDestroyed()) {
      popup.contentView.webContents.destroy();
    }
  } catch (e) {}
  try {
    if (popup.backdropView && popup.backdropView.webContents && !popup.backdropView.webContents.isDestroyed()) {
      popup.backdropView.webContents.destroy();
    }
  } catch (e) {}
  try { flushSessionData(popupSession); } catch (e) {}
  notifyInAppPopupOpener(popup, { closed: true });
  const opener = popup.openerContents;
  if (!(options && options.keepFocus) && opener && !opener.isDestroyed()) {
    try { opener.focus(); } catch (e) {}
  }
}

function destroyInAppPopupsForWindow(win) {
  if (!win) return;
  for (const popup of Array.from(inAppPopups.values())) {
    if (popup && popup.win === win) destroyInAppPopup(popup, { keepFocus: true });
  }
}

function openInAppPopup(win, openerContents, payload) {
  if (!win || win.isDestroyed() || !openerContents || openerContents.isDestroyed()) return null;
  const url = payload && typeof payload.url === 'string' ? payload.url.trim() : '';
  if (!/^https?:/i.test(url)) return null;
  const state = getWindowState(win);
  if (!state) return null;

  // One popup at a time per window, like a modal: a second open replaces the
  // first instead of stacking cards.
  if (state.inAppPopup) destroyInAppPopup(state.inAppPopup, { keepFocus: true });

  const id = 'napture-popup-' + (++nextInAppPopupId);
  const bounds = popupWindowBounds(payload && payload.features);

  const backdropView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'popup-chrome-preload.js')
    }
  });
  backdropView.setBackgroundColor('#00000000');
  backdropView.setBounds({ x: 0, y: 0, width: 0, height: 0 });

  const contentView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      userAgent: cleanUserAgent,
      // Same session as the page that opened it: the popup has to see the
      // cookies and storage that page just wrote, and the callback has to write
      // back into the same jar.
      session: openerContents.session,
      preload: path.join(__dirname, 'popup-preload.js'),
      additionalArguments: [
        '--napture-popup-id=' + id,
        '--napture-popup-opener-url=' + encodeURIComponent(openerContents.getURL() || '')
      ]
    }
  });
  contentView.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1b1c22' : '#ffffff');
  if (typeof contentView.setBorderRadius === 'function') contentView.setBorderRadius(10);

  const popup = {
    id,
    win,
    openerContents,
    backdropView,
    contentView,
    url,
    favicon: '',
    requested: { width: bounds.width, height: bounds.height },
    viewport: null,
    layout: null,
    resizeHandler: null,
    openerDestroyedHandler: null,
    closed: false
  };
  inAppPopups.set(id, popup);
  state.inAppPopup = popup;

  try {
    win.contentView.addChildView(backdropView);
    win.contentView.addChildView(contentView);
  } catch (e) {
    destroyInAppPopup(popup, { keepFocus: true });
    return null;
  }

  layoutInAppPopup(popup);

  backdropView.webContents.loadFile(path.join(__dirname, 'renderer', 'auth-popup.html'), {
    query: { popup: id, dark: nativeTheme.shouldUseDarkColors ? '1' : '0' }
  }).catch((err) => console.error('[Popups] Failed to load the popup frame:', err));

  const contents = contentView.webContents;
  contents.setUserAgent(cleanUserAgent);
  watchExternalProtocols(contents, () => win);
  contents.setWindowOpenHandler((details) => {
    if (externalProtocols.parseExternalProtocol(details.url)) {
      openExternalProtocol(win, details.url);
      return { action: 'deny' };
    }
    const targetUrl = unwrapRedirectUrl(details.url);
    if (targetUrl && targetUrl !== 'about:blank' && win && !win.isDestroyed()) {
      win.webContents.send('open-url-in-new-tab', { url: targetUrl });
    }
    return { action: 'deny' };
  });

  contents.on('page-title-updated', () => updateInAppPopupChrome(popup));
  contents.on('did-navigate', () => updateInAppPopupChrome(popup));
  contents.on('did-navigate-in-page', () => updateInAppPopupChrome(popup));
  contents.on('page-favicon-updated', (event, favicons) => {
    if (Array.isArray(favicons) && favicons[0]) {
      popup.favicon = favicons[0];
      updateInAppPopupChrome(popup);
    }
  });
  contents.on('before-input-event', (event, input) => {
    if (input && input.type === 'keyDown' && input.key === 'Escape') destroyInAppPopup(popup);
  });
  backdropView.webContents.on('before-input-event', (event, input) => {
    if (input && input.type === 'keyDown' && input.key === 'Escape') destroyInAppPopup(popup);
  });
  contents.once('destroyed', () => destroyInAppPopup(popup, { keepFocus: true }));

  popup.resizeHandler = () => layoutInAppPopup(popup);
  win.on('resize', popup.resizeHandler);
  popup.openerDestroyedHandler = () => destroyInAppPopup(popup, { keepFocus: true });
  openerContents.once('destroyed', popup.openerDestroyedHandler);

  contents.loadURL(url).catch((err) => {
    console.error('[Popups] Failed to load', url, err && err.message);
  });
  try { contents.focus(); } catch (e) {}

  return popup;
}

ipcMain.on('napture-popup:open', (event, payload) => {
  const openerContents = event.sender;
  const win = getWindowFromWebContents(openerContents);
  const url = payload && typeof payload.url === 'string' ? payload.url.trim() : '';
  // A sign-in popup belongs to the page that opened it: the identity provider
  // hands the result back through `window.opener`, and Google's Sign in with
  // Google picker (`accounts.google.com/gsi/select`) needs a real window there.
  // A view drawn inside the Napture window can only offer the stand-in from
  // popup-preload, which left the picker on an empty grey card (issue #121).
  // Answering null lets the page's own window.open() run, and
  // setWindowOpenHandler already keeps auth endpoints in a real popup window
  // with a real opener.
  if (isAuthOrSensitiveUrl(url)) {
    event.returnValue = null;
    return;
  }
  const popup = openInAppPopup(win, openerContents, payload || {});
  event.returnValue = popup ? { id: popup.id, url: popup.url } : null;
});

ipcMain.on('napture-popup:post', (event, payload) => {
  const popup = inAppPopupById(payload && payload.id);
  if (!popup || popup.closed || popup.openerContents !== event.sender) return;
  const contents = popup.contentView && popup.contentView.webContents;
  if (!contents || contents.isDestroyed()) return;
  const openerUrl = popup.openerContents.getURL ? popup.openerContents.getURL() : '';
  try {
    contents.send('napture-popup:deliver', {
      data: payload.data,
      origin: popupUrlOrigin(openerUrl)
    });
  } catch (e) {}
});

ipcMain.on('napture-popup:to-opener', (event, payload) => {
  const popup = inAppPopupById(payload && payload.id);
  if (!popup || popup.closed) return;
  const contents = popup.contentView && popup.contentView.webContents;
  if (!contents || contents.isDestroyed() || contents !== event.sender) return;
  notifyInAppPopupOpener(popup, {
    hasData: true,
    data: payload.data,
    origin: popupUrlOrigin(contents.getURL())
  });
});

ipcMain.on('napture-popup:close', (event, payload) => {
  const popup = inAppPopupById(payload && payload.id);
  if (!popup || popup.closed) return;
  const fromOpener = popup.openerContents === event.sender;
  const fromPopup = popup.contentView && popup.contentView.webContents === event.sender;
  const fromFrame = popup.backdropView && popup.backdropView.webContents === event.sender;
  if (!fromOpener && !fromPopup && !fromFrame) return;
  destroyInAppPopup(popup);
});

ipcMain.on('napture-popup:focus', (event, payload) => {
  const popup = inAppPopupById(payload && payload.id);
  if (!popup || popup.closed || popup.openerContents !== event.sender) return;
  try { popup.contentView.webContents.focus(); } catch (e) {}
});

ipcMain.on('napture-popup:navigate', (event, payload) => {
  const popup = inAppPopupById(payload && payload.id);
  if (!popup || popup.closed || popup.openerContents !== event.sender) return;
  const target = payload && typeof payload.url === 'string' ? payload.url : '';
  if (!/^https?:/i.test(target)) return;
  try { popup.contentView.webContents.loadURL(target).catch(() => {}); } catch (e) {}
});

// Ensure we eat up the original pendingOpenUrl
let pendingOpenUrl = null;

app.on('open-url', (event, url) => {
  event.preventDefault();
  const win = getMainWindow();
  if (win && !win.isDestroyed()) {
    win.webContents.send('open-url-in-new-tab', { url });
  } else {
    pendingOpenUrl = url;
  }
});

app.on('open-file', (event, filepath) => {
  event.preventDefault();
  const url = 'file://' + filepath;
  const win = getMainWindow();
  if (win && !win.isDestroyed()) {
    win.webContents.send('open-url-in-new-tab', { url });
  } else {
    pendingOpenUrl = url;
  }
});

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (event, commandLine, workingDirectory) => {
    isUpdating = false;
    let win = getMainWindow();
    if (!win || win.isDestroyed()) {
      win = createBrowserWindow();
      win.once('ready-to-show', () => {
        if (win && !win.isDestroyed()) {
          win.show();
          win.focus();
        }
      });
    } else {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    if (win && !win.isDestroyed()) {
      const targetUrl = commandLine.find(arg => arg !== '.' && !arg.startsWith('-') && (arg.startsWith('http://') || arg.startsWith('https://') || arg.startsWith('napture://') || arg.startsWith('ne://') || arg.endsWith('.html') || arg.endsWith('.htm')));
      if (targetUrl) {
        let url = targetUrl;
        if ((url.endsWith('.html') || url.endsWith('.htm')) && !url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('file://')) {
          url = 'file://' + path.resolve(workingDirectory, url);
        }
        win.webContents.send('open-url-in-new-tab', { url: url });
      }
    }
  });
}

const { registerCustomProtocols, setupProtocolHandlers } = require('./protocol-handler');
const i18n = require('./i18n');
// String lookup for menus and dialogs built by the main process.
function t(key, params) {
  return i18n.tr(key, params);
}
const { buildSettingsPage, DEFAULT_TOOLBAR_LAYOUT } = require('./settings-ui');
const extensionHost = require('./extensions');
const syncEngine = require('./db/sync-engine');

// Enforce hardware acceleration toggle before app ready
try {
  if (getSetting('hardwareAcceleration', true) === false) {
    app.disableHardwareAcceleration();
  }
} catch (e) {}

// Configure high-performance web compatibility and GPU rendering flags
// Fixes rendering of YouTube sidebars, Shadow DOM web components, and Discord canvas/WebGL profile decorations
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-features', 'WebGL,WebAssembly');
} else {
  app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization,WebGL,WebAssembly,VaapiVideoDecoder');
}
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');

// Apply configured language before app is ready
initDB();
const appLang = getSetting('language', 'en-US');
i18n.setActiveLanguage(appLang);
app.commandLine.appendSwitch('lang', appLang);
if (process.platform !== 'linux') {
  app.commandLine.appendSwitch('enable-gpu-rasterization');
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
  app.commandLine.appendSwitch('enable-accelerated-2d-canvas');
  app.commandLine.appendSwitch('enable-zero-copy');
  app.commandLine.appendSwitch('enable-native-gpu-memory-buffers');
}

// Optimize base performance and minimize lightweight operation
app.commandLine.appendSwitch('no-pings');
app.commandLine.appendSwitch('disable-features', 'ProactiveTabDiscarding,Vulkan');
if (process.platform === 'linux') {
  // Detect whether we're on Wayland or X11 and set the correct platform.
  // Forcing x11 on a Wayland session causes blank/unpainted windows.
  const isWayland = !!process.env.WAYLAND_DISPLAY;
  if (isWayland) {
    app.commandLine.appendSwitch('ozone-platform', 'wayland');
    app.commandLine.appendSwitch('enable-features', 'WaylandWindowDecorations');
  } else {
    app.commandLine.appendSwitch('ozone-platform', 'x11');
  }
  app.commandLine.appendSwitch('disable-dev-shm-usage');
  // Only force software rendering if explicitly requested (e.g. headless CI)
  if (process.env.ELECTRON_DISABLE_HW_ACCEL) {
    try { app.disableHardwareAcceleration(); } catch (e) {}
    app.commandLine.appendSwitch('disable-gpu');
    app.commandLine.appendSwitch('use-gl', 'swiftshader');
    app.commandLine.appendSwitch('disable-vulkan');
    app.commandLine.appendSwitch('disable-gpu-sandbox');
  }
}
// Suppress non-fatal Chromium internal LOG_ERROR outputs (e.g. XGetWindowAttributes failed for window)
app.commandLine.appendSwitch('log-level', '3');

// Optimize base performance
app.commandLine.appendSwitch('disable-metrics');
app.commandLine.appendSwitch('disable-metrics-repo');
app.commandLine.appendSwitch('disable-telemetry');
app.commandLine.appendSwitch('disable-breakpad');
app.commandLine.appendSwitch('disable-crash-reporter');

// Use a standard Chrome User-Agent instead of Firefox to prevent Cloudflare/WAF bot detection.
// Cloudflare blocks requests with a 406 Not Acceptable and fails captchas if the User-Agent claims to be Firefox but the underlying engine behaves like Chromium.
const getPlatformUA = () => {
  if (process.platform === 'darwin') return 'Macintosh; Intel Mac OS X 10_15_7';
  if (process.platform === 'linux') return 'X11; Linux x86_64';
  return 'Windows NT 10.0; Win64; x64';
};
const getDeclaredVersion = (field) => {
  try {
    const vPath = fs.existsSync(path.join(__dirname, 'versions.json'))
      ? path.join(__dirname, 'versions.json')
      : path.join(__dirname, '..', 'versions.json');
    if (fs.existsSync(vPath)) {
      const vData = JSON.parse(fs.readFileSync(vPath, 'utf8'));
      if (vData[field]) return vData[field];
    }
  } catch (e) {}
  return null;
};
// The running engine is the source of truth for the User-Agent. versions.json is
// only a fallback: it is a single file shared by every platform, so a value
// written from one platform's Chrome release made macOS/Windows claim a stale
// Chromium version that also disagreed with the real sec-ch-ua client hints.
const activeChromiumVersion = process.versions.chrome || getDeclaredVersion('chromiumVersion') || '134.0.6998.35';
const activeElectronVersion = process.versions.electron || getDeclaredVersion('electronVersion') || 'Unknown';
const cleanUserAgent = `Mozilla/5.0 (${getPlatformUA()}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${activeChromiumVersion} Safari/537.36`;
app.userAgentFallback = cleanUserAgent;

// Spotify and other DRM services need a Widevine CDM, which stock Electron
// does not ship. Content Security builds install it through the component
// updater instead; only fall back to a locally installed CDM when that API is
// unavailable, so the two mechanisms never fight over the same switch.
if (!components || typeof components.whenReady !== 'function') {
  try {
    registerWidevineCdm({ app });
  } catch (e) {
    console.warn('[Widevine] Failed to initialise CDM support:', e && e.message);
  }
}

// Register protocol privileges before app is ready
registerCustomProtocols();

const allowedCertificateOrigins = new Set();

app.on('certificate-error', (event, webContents, url, error, certificate, callback) => {
  try {
    const origin = new URL(url).origin;
    const host = new URL(url).hostname;
    if (allowedCertificateOrigins.has(origin) || allowedCertificateOrigins.has(host) || allowedCertificateOrigins.has(url)) {
      event.preventDefault();
      callback(true);
      return;
    }
  } catch (e) {}
  event.preventDefault();
  callback(false);
});

ipcMain.handle('allow-certificate-error', (event, targetUrl) => {
  if (!targetUrl) return false;
  try {
    const parsed = new URL(targetUrl);
    allowedCertificateOrigins.add(parsed.origin);
    allowedCertificateOrigins.add(parsed.hostname);
    allowedCertificateOrigins.add(targetUrl);
    return true;
  } catch (e) {
    allowedCertificateOrigins.add(targetUrl);
    return true;
  }
});

function injectRoundingElements(webContents) {
  // WebContentsView now natively clips corners via setBorderRadius(12)
}

const tabViews = new Map(); // tabId -> WebContentsView
const tabContainers = new Map(); // tabId -> container id (none = default session)
const tabFavicons = new Map(); // tabId -> last favicon URL seen (for cross-window UI)
const tabThemeColors = new Map(); // tabId -> last auto-detected dynamic-background colour (null = none)

// Custom per-domain rules override the automatically extracted tone. The parsed
// list is cached against the raw stored value so navigation stays cheap.
let customBackgroundRulesCache = { raw: '', rules: [] };

function readCustomBackgroundRules() {
  let raw = '';
  try { raw = getSetting('customBackgroundRules', ''); } catch (e) { return []; }
  if (raw == null) raw = '';
  if (typeof raw !== 'string') {
    try { raw = JSON.stringify(raw); } catch (e) { raw = ''; }
  }
  if (customBackgroundRulesCache.raw !== raw) {
    customBackgroundRulesCache = { raw: raw, rules: customBackgroundRules.parseRules(raw) };
  }
  return customBackgroundRulesCache.rules;
}

function getCustomPageBackground(url) {
  if (!url) return null;
  const rule = customBackgroundRules.findRuleForUrl(readCustomBackgroundRules(), url);
  return rule ? rule.color : null;
}
const configuredContainerSessions = new WeakSet();
// Container tabs render in their own Electron session, which keeps a separate
// extension registry: every installed extension has to be loaded into that
// session too before its content scripts run in container tabs.
const extensionSessionSetup = new WeakSet();

function registerExtensionsForSession(targetSession) {
  if (!targetSession || extensionSessionSetup.has(targetSession)) return;
  extensionSessionSetup.add(targetSession);
  try {
    Promise.resolve(extensionHost.addSession(targetSession)).catch(() => {});
  } catch (e) {}
}

// Set inside app.whenReady() once the ad blocker and privacy handlers exist.
// Container sessions created before that point simply stay unconfigured until
// the first tab asks for one.
let configureContainerSession = null;

function getTabContainerId(tabId) {
  return containerStore.normalizeContainerId(tabContainers.get(tabId));
}

function rememberTabContainer(tabId, containerId) {
  let id = containerStore.normalizeContainerId(containerId);
  if (id !== containerStore.DEFAULT_CONTAINER_ID && !containerStore.getContainer(id)) {
    id = containerStore.DEFAULT_CONTAINER_ID;
  }
  if (id === containerStore.DEFAULT_CONTAINER_ID) tabContainers.delete(tabId);
  else tabContainers.set(tabId, id);
  return id;
}

function ensureContainerSessionConfigured(containerId) {
  const id = containerStore.normalizeContainerId(containerId);
  const sess = containerStore.getSessionForContainer(id);
  if (id === containerStore.DEFAULT_CONTAINER_ID) return sess;
  if (sess && configureContainerSession && !configuredContainerSessions.has(sess)) {
    configuredContainerSessions.add(sess);
    try { configureContainerSession(sess); } catch (e) {
      console.error('[Containers] Failed to configure session:', e);
    }
  }
  if (sess) registerExtensionsForSession(sess);
  return sess;
}

function getContainerForWebContents(contents) {
  if (!contents) return containerStore.DEFAULT_CONTAINER_ID;
  for (const [tabId, view] of tabViews) {
    if (view && !view.webContents.isDestroyed() && view.webContents === contents) return getTabContainerId(tabId);
  }
  return containerStore.DEFAULT_CONTAINER_ID;
}

function getAllBrowserSessions() {
  const list = [session.defaultSession];
  for (const container of containerStore.getContainers()) {
    try { list.push(containerStore.getSessionForContainer(container.id)); } catch (e) {}
  }
  return list;
}

function getContainerState() {
  return {
    containers: containerStore.getContainers(),
    sites: containerStore.readSites(),
    defaultContainerId: containerStore.DEFAULT_CONTAINER_ID
  };
}

// Settings pages can live in the chrome window, a separate settings window or
// an internal tab, so site-data refreshes go to every renderer.
function broadcastToAllRenderers(channel, payload) {
  const sent = new Set();
  const send = (target) => {
    if (!target || target.isDestroyed() || sent.has(target.id)) return;
    sent.add(target.id);
    try { target.send(channel, payload); } catch (e) {}
  };
  for (const win of browserWindows) {
    if (!win || win.isDestroyed()) continue;
    send(win.webContents);
    const state = getWindowState(win);
    if (state && state.tabs) {
      for (const tabId of state.tabs) {
        const view = tabViews.get(tabId);
        if (view) send(view.webContents);
      }
    }
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) send(settingsWindow.webContents);
  if (warmWindow && !warmWindow.isDestroyed()) send(warmWindow.webContents);
}

function broadcastSiteDataChanged() {
  broadcastToAllRenderers('site-data-changed', {});
}

function broadcastContainersChanged() {
  const payload = getContainerState();
  for (const win of browserWindows) {
    if (win && !win.isDestroyed()) {
      try { win.webContents.send('containers-changed', payload); } catch (e) {}
    }
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    try { settingsWindow.webContents.send('containers-changed', payload); } catch (e) {}
  }
}

function closeTabsInContainer(containerId) {
  const id = containerStore.normalizeContainerId(containerId);
  if (id === containerStore.DEFAULT_CONTAINER_ID) return [];
  const closed = [];
  for (const win of browserWindows) {
    if (!win || win.isDestroyed()) continue;
    const state = getWindowState(win);
    if (!state) continue;
    for (const tabId of Array.from(state.tabs)) {
      if (getTabContainerId(tabId) !== id) continue;
      closed.push(tabId);
      const view = tabViews.get(tabId);
      if (view) {
        try {
          if (win.contentView && win.contentView.children.includes(view)) win.contentView.removeChildView(view);
          if (view.webContents && !view.webContents.isDestroyed()) view.webContents.destroy();
        } catch (e) {}
        tabViews.delete(tabId);
      }
      state.tabs.delete(tabId);
      state.sleptTabs.delete(tabId);
      state.sleepingTabInfo.delete(tabId);
      const mruIndex = state.mruTabs.indexOf(tabId);
      if (mruIndex > -1) state.mruTabs.splice(mruIndex, 1);
      if (state.activeTabId === tabId) state.activeTabId = null;
      tabContainers.delete(tabId);
      tabFavicons.delete(tabId);
      tabThemeColors.delete(tabId);
      try { fs.unlinkSync(path.join(getArchivePath(), `${tabId}.json`)); } catch (e) {}
      try { win.webContents.send('remove-tab', tabId); } catch (e) {}
    }
  }
  return closed;
}

function initSuggestionsView(win, state) {
  if (state.suggestionsView) return;
  clearOverlayTeardown(state, 'suggestions');

  state.suggestionsView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  state.suggestionsView.setBackgroundColor('#00000000');
  state.isSuggestionsViewLoaded = false;

  const popupHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:;">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; }
    /* Tokens and components: napture/styles/design-system.css */
    ${getDesignSystemCss()}
    html, body {
      background: transparent !important;
      overflow: hidden;
      margin: 0;
      /* The view is offset by this padding to leave room for the card shadow. */
      padding: 16px;
      width: 100vw;
      height: 100vh;
    }
  </style>
</head>
<body>
  <div id="card" class="nb-menu nb-menu--list" role="listbox"></div>
  <script>
    const POPUP_TOKENS = ${JSON.stringify(sitePalette.POPUP_TOKENS)};

    function selectSug(sug) {
      if (window.naptureAPI && window.naptureAPI.selectSuggestion) {
        window.naptureAPI.selectSuggestion(sug);
      }
    }
    // The design system owns the menu and row skin; the palette carries the page tone.
    window.updateContent = function(html, isLight) {
      const palette = arguments[2];
      document.documentElement.setAttribute('data-nb-theme', isLight ? 'light' : 'dark');
      POPUP_TOKENS.forEach(function(name) {
        document.documentElement.style.removeProperty(name);
        document.body.style.removeProperty(name);
      });
      if (palette) {
        Object.keys(palette).forEach(function(name) {
          document.documentElement.style.setProperty(name, palette[name]);
          document.body.style.setProperty(name, palette[name]);
        });
      }
      const card = document.getElementById('card');
      if (card) card.innerHTML = html;
    };
  </script>
</body>
</html>`;

  win.contentView.addChildView(state.suggestionsView);
  state.suggestionsView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  state.suggestionsView.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(popupHtml));
  state.isSuggestionsViewLoaded = true;
}

// ---- Warm Window Pool for instant tab detachment ----
// Pre-creates a hidden BrowserWindow with index.html fully loaded so
// dragging a tab out doesn't have to wait for cold window creation.
let warmWindow = null;
let warmWindowReady = false;

function setupKdePlasmaBlur() {
  if (process.platform !== 'linux') return;
  const isKde = (process.env.XDG_CURRENT_DESKTOP || '').toUpperCase().includes('KDE');
  if (!isKde) return;

  try {
    const homeDir = os.homedir();
    const kwinRulesPath = path.join(homeDir, '.config', 'kwinrulesrc');
    let content = '';
    if (fs.existsSync(kwinRulesPath)) {
      content = fs.readFileSync(kwinRulesPath, 'utf8');
    }

    if (!content.includes('Description=Napture Blur')) {
      const { exec } = require('child_process');
      const kwrite = fs.existsSync('/usr/bin/kwriteconfig6') ? 'kwriteconfig6' : (fs.existsSync('/usr/bin/kwriteconfig5') ? 'kwriteconfig5' : null);
      if (kwrite) {
        const match = content.match(/rules=([^\r\n]*)/);
        const existingRules = match && match[1] ? match[1].split(',').filter(Boolean) : [];
        let nextId = 1;
        while (existingRules.includes(String(nextId))) {
          nextId++;
        }
        existingRules.push(String(nextId));

        exec(`${kwrite} --file kwinrulesrc --group General --key rules "${existingRules.join(',')}" && ` +
             `${kwrite} --file kwinrulesrc --group General --key count "${existingRules.length}" && ` +
             `${kwrite} --file kwinrulesrc --group "${nextId}" --key Description "Napture Blur" && ` +
             `${kwrite} --file kwinrulesrc --group "${nextId}" --key wmclass "napture" && ` +
             `${kwrite} --file kwinrulesrc --group "${nextId}" --key wmclassmatch "2" && ` +
             `${kwrite} --file kwinrulesrc --group "${nextId}" --key wmclasscomplete "false" && ` +
             `${kwrite} --file kwinrulesrc --group "${nextId}" --key blur "true" && ` +
             `${kwrite} --file kwinrulesrc --group "${nextId}" --key blurrule "2" && ` +
             `${kwrite} --file kwinrulesrc --group "${nextId}" --key types "1" && ` +
             `(qdbus-qt6 org.kde.KWin /KWin reconfigure || qdbus org.kde.KWin /KWin reconfigure || true)`, () => {});
      }
    }
  } catch (e) {}
}

function applyLinuxWindowBlur(win) {
  if (process.platform !== 'linux' || !win || win.isDestroyed()) return;
  setupKdePlasmaBlur();
  try {
    const handle = win.getNativeWindowHandle();
    if (!handle || handle.length < 4) return;
    const xid = handle.readUInt32LE(0);
    if (xid) {
      const { exec } = require('child_process');
      exec(`xprop -id ${xid} -f _KDE_NET_WM_BLUR_BEHIND_REGION 32c -set _KDE_NET_WM_BLUR_BEHIND_REGION 0`, () => {});
    }
  } catch (e) {}
}

// True while a Napture window owns OS focus. When the whole app is in the
// background every window returns false, even though its window may still be
// visible on screen.
function isAnyBrowserWindowFocused(except) {
  for (const w of browserWindows) {
    if (!w || w === except || w.isDestroyed()) continue;
    try {
      if (w.isFocused()) return true;
    } catch (e) {}
  }
  return false;
}

// Focus-follow for the shared multimedia preview. `focused` says whether this
// window owns the OS focus and `appFocused` whether any Napture window does.
// Renderers keep the video preview when the whole app loses focus to another
// application (issue #25); only a switch to another Napture window hands the
// shared preview over.
function notifyWindowFocusChange(win, focused) {
  if (!win || win.isDestroyed()) return;
  const appFocused = focused || isAnyBrowserWindowFocused(win);
  try {
    win.webContents.send('os-window-focus-changed', { focused, appFocused });
  } catch (e) {}

  if (!focused) return;
  // The window that just gained focus owns the shared preview. Tell the others
  // to drop it, including a window that kept showing it while the app was in
  // the background.
  for (const other of browserWindows) {
    if (!other || other === win || other.isDestroyed()) continue;
    try { other.webContents.send('os-window-focus-changed', { focused: false, appFocused: true }); } catch (e) {}
  }
}

function createWarmWindow() {
  if (warmWindow && !warmWindow.isDestroyed()) return; // already have one
  warmWindowReady = false;

  const isBlurEnabled = isBlurBackgroundEnabled();

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 450,
    show: false,
    title: 'Napture',
    icon: path.join(__dirname, 'logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    },
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: isBlurEnabled ? '#00000000' : '#171720',
    transparent: isBlurEnabled && process.platform !== 'win32',
    ...(isBlurEnabled && process.platform === 'win32' ? { backgroundMaterial: isWindows11() ? 'mica' : 'acrylic' } : {}),
    ...(isBlurEnabled && process.platform === 'darwin' ? { vibrancy: 'under-window', visualEffectState: 'active' } : {})
  });

  const state = {
    isDetached: true,
    mruTabs: [],
    activeTabId: null,
    lastViewportBounds: null,
    isHtmlFullscreen: false,
    tabs: new Set(),
    pinnedTabs: new Set(),
    // Tabs registered with the window but intentionally running no renderer
    // process (lazy session restore or memory-saver sleep). They hydrate on
    // first activation, like Firefox/Chrome's unloaded tabs.
    sleptTabs: new Set(),
    sleepingTabInfo: new Map(),
    isSuggestionsViewLoaded: false
  };
  windowStates.set(win, state);
  initContextMenuOverlay(win, state);
  initOmnibarPopupOverlay(win, state);
  initPageColorPickerOverlay(win, state);
  initPermissionPromptOverlay(win, state);
  // Note: do NOT add to browserWindows yet – it's not a real window until claimed

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  setupKeyboardShortcuts(win.webContents);
  win.webContents.on('context-menu', (e, params) => handleContextMenu(e, params, win.webContents));

  win.once('ready-to-show', () => {
    warmWindowReady = true;
    if (isBlurEnabled) applyLinuxWindowBlur(win);
  });

  // If it gets closed before we use it, clear references
  win.on('closed', () => {
    if (warmWindow === win) {
      warmWindow = null;
      warmWindowReady = false;
    }
  });

  warmWindow = win;
}

function claimWarmWindow(x, y, width, height) {
  const win = warmWindow;
  warmWindow = null;
  warmWindowReady = false;

  if (!win || win.isDestroyed()) {
    // fallback: create a cold window
    return null;
  }

  const isBlurEnabled = isBlurBackgroundEnabled();

  // Promote to a real browser window
  browserWindows.add(win);
  win.setBounds({
    x,
    y,
    width: width ? Math.max(640, width) : 1200,
    height: height ? Math.max(450, height) : 800
  });
  win.setBackgroundColor(isBlurEnabled ? '#00000000' : '#171720');
  win.setOpacity(1);
  win.show();
  if (isBlurEnabled) applyLinuxWindowBlur(win);

  // Wire up standard window events
  win.on('resize', () => {
    resizeActiveView(win);
    if (win) win.webContents.send('trigger-resize');
  });
  wireWindowMoveSync(win);
  win.on('maximize', () => {
    if (win) win.webContents.send('window-maximize-state', true);
  });
  win.on('unmaximize', () => {
    if (win) win.webContents.send('window-maximize-state', false);
  });
  win.on('focus', () => {
    applyPerformanceModeToWindow(win, true);
    notifyWindowFocusChange(win, true);
    try { if (cachedMediaInfo) win.webContents.send('media-state-changed', { tabId: cachedMediaInfo.tabId, state: cachedMediaInfo.playing ? 'playing' : 'paused', mediaInfo: cachedMediaInfo }); } catch (e) {}
  });
  win.on('blur', () => {
    applyPerformanceModeToWindow(win, false);
    notifyWindowFocusChange(win, false);
    hideExtensionPopup(win);
  });
  win.on('close', () => {
    saveCurrentSessionFromMain();
  });
  win.on('closed', () => {
    destroyInAppPopupsForWindow(win);
    destroySuspendedExtensionPopupsForWindow(win);
    browserWindows.delete(win);
    const state = getWindowState(win);
    if (state) {
      // The renderers destroyed below hold the tab's DOM storage and pending
      // cookies. Flush those sessions once every tab is gone so signing in and
      // closing the window never loses the login on the next start (issue #115).
      const sessionsToFlush = new Set();
      for (const tabId of state.tabs) {
        const view = tabViews.get(tabId);
        if (view) {
          try { sessionsToFlush.add(view.webContents.session); } catch (e) {}
          try { view.webContents.destroy(); } catch(e) {}
          tabViews.delete(tabId);
        }
        tabFavicons.delete(tabId);
        tabThemeColors.delete(tabId);
        tabContainers.delete(tabId);
      }
      if (state.suggestionsView) {
        try { state.suggestionsView.webContents.destroy(); } catch(e) {}
        state.suggestionsView = null;
      }
      if (state.omnibarPopupView) {
        try { state.omnibarPopupView.webContents.destroy(); } catch(e) {}
        state.omnibarPopupView = null;
      }
      if (state.contextMenuWin && !state.contextMenuWin.isDestroyed()) {
        state.contextMenuWin.destroy();
        state.contextMenuWin = null;
      }
      for (const tabSession of sessionsToFlush) {
        try { flushSessionData(tabSession); } catch (e) {}
      }
    }
    if (browserWindows.size === 0 && !isUpdating && !isImporting) {
      tabViews.clear();
      tabContainers.clear();
      destroyViewPool();
      if (process.platform !== 'darwin') {
        app.quit();
      }
    }
  });

  return win;
}

function createBrowserWindow(options = {}) {
  const minWidth = options.minWidth || 640;
  const minHeight = options.minHeight || 450;
  const isBlurEnabled = isBlurBackgroundEnabled();

  const win = new BrowserWindow({
    width: options.width ? Math.max(minWidth, options.width) : 1200,
    height: options.height ? Math.max(minHeight, options.height) : 800,
    minWidth: minWidth,
    minHeight: minHeight,
    x: options.x,
    y: options.y,
    title: 'Napture',
    icon: path.join(__dirname, 'logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    },
    frame: false,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: isBlurEnabled ? '#00000000' : '#171720',
    transparent: isBlurEnabled && process.platform !== 'win32',
    ...(isBlurEnabled && process.platform === 'win32' ? { backgroundMaterial: isWindows11() ? 'mica' : 'acrylic' } : {}),
    ...(isBlurEnabled && process.platform === 'darwin' ? { vibrancy: 'under-window', visualEffectState: 'active' } : {})
  });

  const state = {
    isDetached: !!options.isDetached,
    mruTabs: [],
    activeTabId: null,
    lastViewportBounds: null,
    isHtmlFullscreen: false,
    tabs: new Set(),
    pinnedTabs: new Set(),
    // Tabs registered with the window but intentionally running no renderer
    // process (lazy session restore or memory-saver sleep). They hydrate on
    // first activation, like Firefox/Chrome's unloaded tabs.
    sleptTabs: new Set(),
    sleepingTabInfo: new Map(),
    isSuggestionsViewLoaded: false
  };
  windowStates.set(win, state);
  browserWindows.add(win);
  initContextMenuOverlay(win, state);
  initOmnibarPopupOverlay(win, state);
  initPageColorPickerOverlay(win, state);
  initPermissionPromptOverlay(win, state);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  setupKeyboardShortcuts(win.webContents);
  // Chrome UI right-clicks (address bar inputs, empty toolbar space) are not
  // handled by the renderer, so they need the main-process edit menu.
  win.webContents.on('context-menu', (e, params) => handleContextMenu(e, params, win.webContents));

  win.webContents.on('console-message', (event, ...args) => {
    let msg, lvl, line, src;
    if (event && typeof event === 'object' && event.message !== undefined) {
      msg = event.message;
      lvl = event.level;
      line = event.lineNumber || event.line;
      src = event.sourceId;
    } else {
      lvl = args[0];
      msg = args[1];
      line = args[2];
      src = args[3];
    }
    console.log(`[Renderer Console] ${msg}`);
  });
  win.webContents.on('render-process-gone', (e, d) => console.error('[Renderer Process Gone]', d));
  win.webContents.on('unresponsive', () => console.error('[Renderer Unresponsive]'));

  win.on('show', () => {
    if (isBlurEnabled) applyLinuxWindowBlur(win);
  });

  win.once('ready-to-show', () => {
    win.setBackgroundColor(isBlurEnabled ? '#00000000' : '#171720');
    win.show();
    if (isBlurEnabled) applyLinuxWindowBlur(win);

    // Handle cold start URLs from process.argv or macOS open-url
    if (pendingOpenUrl) {
      win.webContents.send('open-url-in-new-tab', { url: pendingOpenUrl });
      pendingOpenUrl = null;
    } else {
      const targetUrl = process.argv.find(arg => arg !== '.' && !arg.startsWith('-') && (arg.startsWith('http://') || arg.startsWith('https://') || arg.startsWith('napture://') || arg.startsWith('ne://') || arg.endsWith('.html') || arg.endsWith('.htm')));
      if (targetUrl) {
        let url = targetUrl;
        if ((url.endsWith('.html') || url.endsWith('.htm')) && !url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('file://')) {
          url = 'file://' + path.resolve(process.cwd(), url);
        }
        win.webContents.send('open-url-in-new-tab', { url: url });
      }
    }
  });

  win.on('resize', () => {
    resizeActiveView(win, true);
    if (win) {
      win.webContents.send('trigger-resize');
    }
  });
  wireWindowMoveSync(win);

  win.on('maximize', () => {
    if (win) {
      win.webContents.send('window-maximize-state', true);
    }
  });

  win.on('unmaximize', () => {
    if (win) {
      win.webContents.send('window-maximize-state', false);
    }
  });

  win.on('focus', () => {
    applyPerformanceModeToWindow(win, true);
    notifyWindowFocusChange(win, true);
    try { if (cachedMediaInfo) win.webContents.send('media-state-changed', { tabId: cachedMediaInfo.tabId, state: cachedMediaInfo.playing ? 'playing' : 'paused', mediaInfo: cachedMediaInfo }); } catch (e) {}
  });

  win.on('blur', () => {
    applyPerformanceModeToWindow(win, false);
    notifyWindowFocusChange(win, false);
    hideExtensionPopup(win);
  });

  win.on('close', () => {
    saveCurrentSessionFromMain();
  });

  win.on('closed', () => {
      destroySuspendedExtensionPopupsForWindow(win);
      browserWindows.delete(win);
      const state = getWindowState(win);
      if (state) {
        stopSidebarResizeTracking(state);
        // Commit the tabs' pending cookies and DOM storage after their
        // renderers are gone, so a login the page just stored survives the
        // restart that follows closing the window (issue #115).
        const closedTabSessions = new Set();
        for (const tabId of state.tabs) {
          const view = tabViews.get(tabId);
          if (view) {
            try { closedTabSessions.add(view.webContents.session); } catch (e) {}
            try { view.webContents.destroy(); } catch(e) {}
            tabViews.delete(tabId);
          }
          tabFavicons.delete(tabId);
          tabThemeColors.delete(tabId);
        }
        if (state.suggestionsView) {
          try { state.suggestionsView.webContents.destroy(); } catch(e) {}
          state.suggestionsView = null;
        }
        if (state.omnibarPopupView) {
          try { state.omnibarPopupView.webContents.destroy(); } catch(e) {}
          state.omnibarPopupView = null;
        }
        if (state.pageColorPickerView) {
          try { state.pageColorPickerView.webContents.destroy(); } catch(e) {}
          state.pageColorPickerView = null;
        }
        if (state.permissionPromptView) {
          try { state.permissionPromptView.webContents.destroy(); } catch(e) {}
          state.permissionPromptView = null;
        }
        for (const closedTabSession of closedTabSessions) {
          try { flushSessionData(closedTabSession); } catch (e) {}
        }
      }
      if (browserWindows.size === 0 && !isUpdating && !isImporting) {
        tabViews.clear();
        destroyViewPool();
        if (warmWindow && !warmWindow.isDestroyed()) {
          try { warmWindow.destroy(); } catch(e) {}
          warmWindow = null;
          warmWindowReady = false;
        }
        if (process.platform !== 'darwin') {
          app.quit();
        }
      }
    });

  return win;
}

function resizeActiveView(win, useLiveBounds = false, forceNudge = false) {
  const activeView = getActiveView(win);
  const state = getWindowState(win);
  if (!activeView || !win || !state) return;

  const { width: winW, height: winH } = win.getContentBounds();

  if (state.isHtmlFullscreen) {
    if (typeof activeView.setBorderRadius === 'function') {
      try { activeView.setBorderRadius(0); } catch (e) {}
    }
    activeView.setBounds({ x: 0, y: 0, width: winW, height: winH });
    return;
  }

  // The toolbar customizer lives in the renderer beneath the native
  // WebContentsView. Park the view so it is visible instead of being covered.
  if (state.isToolbarCustomizing) {
    activeView.setBounds({ x: -10000, y: -10000, width: Math.max(1, winW), height: Math.max(1, winH) });
    return;
  }

  // Ensure uniform 12px rounded corner cutout on the native WebContentsView
  if (typeof activeView.setBorderRadius === 'function') {
    try { activeView.setBorderRadius(12); } catch (e) {}
  }

  // Compute bounds matching #viewport-placeholder. Callers that pass
  // useLiveBounds (window resize, tab switch) rebuild the layout from the
  // cached sidebar offset; otherwise the renderer's last measured bounds win.
  let x, y, w, h;

  if (!useLiveBounds && state.lastViewportBounds && state.lastViewportBounds.width > 0 && state.lastViewportBounds.height > 0) {
    x = Math.max(0, Math.round(state.lastViewportBounds.x));
    y = Math.max(0, Math.round(state.lastViewportBounds.y));
    w = Math.max(0, Math.min(Math.round(state.lastViewportBounds.width), winW - x));
    h = Math.max(0, Math.min(Math.round(state.lastViewportBounds.height), winH - y));
  } else {
    // Layout constants: cached sidebar width, right/bottom padding 12px,
    // header height 48px, top padding 4px.
    x = Number.isFinite(state.sidebarWidth) ? state.sidebarWidth : 240;
    y = 52;
    w = Math.max(0, winW - x - 12);
    h = Math.max(0, winH - 48 - 4 - 12);
  }

  if (forceNudge && w > 1) {
    try { activeView.setBounds({ x, y, width: w - 1, height: h }); } catch (e) {}
  }
  activeView.setBounds({ x, y, width: w, height: h });
  if (activeView && activeView.webContents && !activeView.webContents.isDestroyed()) {
    try {
      if (typeof activeView.webContents.invalidate === 'function') {
        activeView.webContents.invalidate();
      }
    } catch (e) {}
  }
}

// The page lives in a native WebContentsView, so dragging a window (especially
// across monitors with different scale factors) can leave that view stale and
// looking blank/glitched until the next resize. Re-sync and repaint the active
// view whenever the window moves so the tab never appears to vanish.
function wireWindowMoveSync(win) {
  if (!win || win.isDestroyed()) return;
  let settleTimer = null;
  const sync = () => {
    if (!win || win.isDestroyed()) return;
    try { resizeActiveView(win, true); } catch (e) {}
    const view = getActiveView(win);
    if (view && view.webContents && !view.webContents.isDestroyed()) {
      try {
        if (typeof view.webContents.invalidate === 'function') view.webContents.invalidate();
      } catch (e) {}
    }
    // Once the drag settles, let the chrome re-measure its viewport so the
    // native view lands on exact bounds (moving across monitors changes DPI).
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = null;
      if (!win || win.isDestroyed()) return;
      try { resizeActiveView(win, true); } catch (e) {}
      try { win.webContents.send('trigger-resize'); } catch (e) {}
    }, 120);
  };
  win.on('move', sync);
  win.on('moved', sync);
  win.on('restore', sync);
}

// IPC Handlers: Controlling Viewports from UI

const viewPools = new Map(); // container id -> pre-warmed WebContentsViews
let _archivePath = null;

function getArchivePath() {
  if (!_archivePath) {
    _archivePath = path.join(app.getPath('userData'), 'SwapArchive');
    if (!fs.existsSync(_archivePath)) {
      fs.mkdirSync(_archivePath, { recursive: true });
    }
  }
  return _archivePath;
}

// Helper to rehydrate an archived tab. New archives store the Chromium
// navigation history (including page state for scroll/form values), so a slept
// tab comes back with working back/forward rather than a single fresh entry.
const rehydrateArchivedTab = (view, tabId, url) =>
  tabSleeper.rehydrateArchivedTab(getTabSleeperRuntime(), view, tabId, url);

function createViewForPool(containerId = containerStore.DEFAULT_CONTAINER_ID) {
  const normalizedContainerId = containerStore.normalizeContainerId(containerId);
  const webPreferences = {
    preload: path.join(__dirname, 'tab-preload.js'),
    userAgent: cleanUserAgent,
    sandbox: true,
    nodeIntegration: false,
    contextIsolation: true,
    javascript: true,
    webSecurity: true,
    safeDialogs: true
  };
  const partition = containerStore.getPartitionForContainer(normalizedContainerId);
  if (partition) webPreferences.partition = partition;

  const view = new WebContentsView({ webPreferences });
  view._naptureContainerId = normalizedContainerId;

  // Attach a temporary listener to self-prune if the process dies while in the pool.
  const crashHandler = () => {
    const pool = viewPools.get(normalizedContainerId) || [];
    const idx = pool.indexOf(view);
    if (idx !== -1) pool.splice(idx, 1);
  };
  // Store the handler on the view to easily remove it later when taken out of pool
  view._poolCrashHandler = crashHandler;
  view.webContents.once('render-process-gone', crashHandler);

  if (typeof view.setBorderRadius === 'function') {
    try { view.setBorderRadius(12); } catch (e) {}
  }

  return view;
}

function getPooledView(containerId = containerStore.DEFAULT_CONTAINER_ID) {
  const normalizedContainerId = containerStore.normalizeContainerId(containerId);
  ensureContainerSessionConfigured(normalizedContainerId);
  const pool = viewPools.get(normalizedContainerId) || [];
  let viewToReturn = null;
  while (pool.length > 0) {
    const view = pool.pop();
    if (view && view.webContents && !view.webContents.isDestroyed()) {
      const isCrashed = typeof view.webContents.isCrashed === 'function' ? view.webContents.isCrashed() : false;
      if (!isCrashed) {
        if (view._poolCrashHandler) {
          view.webContents.removeListener('render-process-gone', view._poolCrashHandler);
          delete view._poolCrashHandler;
        }
        viewToReturn = view;
        break;
      }
    }
    // If it was destroyed or crashed, we just pop another one.
  }
  if (!viewToReturn) {
    viewToReturn = createViewForPool(normalizedContainerId);
  }
  viewToReturn._createdAt = Date.now();
  return viewToReturn;
}

let viewPoolTrimTimer = null;

function destroyViewPool(containerId = null) {
  if (viewPoolTrimTimer) {
    clearTimeout(viewPoolTrimTimer);
    viewPoolTrimTimer = null;
  }
  const ids = containerId == null
    ? Array.from(viewPools.keys())
    : [containerStore.normalizeContainerId(containerId)];
  for (const id of ids) {
    const pool = viewPools.get(id) || [];
    for (const view of pool) {
      try {
        if (view && view.webContents && !view.webContents.isDestroyed()) view.webContents.destroy();
      } catch (e) {}
    }
    viewPools.delete(id);
  }
}

// Keep at most one blank renderer warm per container. Two pre-warmed processes
// cost memory permanently, and pools are torn down after a minute without use.
function scheduleViewPoolTrim() {
  if (viewPoolTrimTimer) clearTimeout(viewPoolTrimTimer);
  viewPoolTrimTimer = setTimeout(() => {
    viewPoolTrimTimer = null;
    destroyViewPool();
  }, 90000);
  if (viewPoolTrimTimer.unref) viewPoolTrimTimer.unref();
}

function replenishViewPool(containerId = containerStore.DEFAULT_CONTAINER_ID) {
  const normalizedContainerId = containerStore.normalizeContainerId(containerId);
  const pool = (viewPools.get(normalizedContainerId) || []).filter(v => v && v.webContents && !v.webContents.isDestroyed() && !(typeof v.webContents.isCrashed === 'function' && v.webContents.isCrashed()));
  viewPools.set(normalizedContainerId, pool);

  if (pool.length < 1) {
    ensureContainerSessionConfigured(normalizedContainerId);
    pool.push(createViewForPool(normalizedContainerId));
  }
  scheduleViewPoolTrim();
}

function getActivePerformanceMode() {
  const perfMode = getSetting('performanceMode', null);
  if (perfMode) return perfMode;
  const battSaver = getSetting('batterySaver', false);
  return battSaver ? 'battery_saver' : 'balanced';
}

function getFrameRateForState(isWindowFocused = true, isActiveTab = true) {
  const mode = getActivePerformanceMode();
  if (mode === 'battery_saver') {
    if (!isWindowFocused) return 15;
    if (!isActiveTab) return 15;
    return 30;
  } else if (mode === 'performance') {
    if (!isWindowFocused) return 60;
    if (!isActiveTab) return 30;
    return 144;
  } else {
    // 'balanced' (default)
    if (!isWindowFocused) return 30;
    if (!isActiveTab) return 30;
    return 60;
  }
}

function applyPerformanceMode(mode = null) {
  const activeMode = mode || getActivePerformanceMode();
  for (const win of browserWindows) {
    if (!win || win.isDestroyed()) continue;
    applyPerformanceModeToWindow(win, win.isFocused(), activeMode);
  }
}

// Track throttling state locally so repeated focus/tab switches do not spam
// Chromium with native calls that set the same value again.
function setViewBackgroundThrottled(view, throttled) {
  if (!view || !view.webContents || view.webContents.isDestroyed()) return;
  if (view._backgroundThrottled === throttled) return;
  try {
    view.webContents.setBackgroundThrottling(throttled);
    view._backgroundThrottled = throttled;
  } catch (e) {}
}

function applyPerformanceModeToWindow(win, isFocused = true, mode = null) {
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state) return;

  // 'mode' is retained for a future frame-rate implementation; throttling only
  // needs to know whether a tab is foreground or audible.
  void mode;

  state.tabs.forEach(tabId => {
    const view = tabViews.get(tabId);
    if (!view || !view.webContents || view.webContents.isDestroyed()) return;
    const isActive = (tabId === state.activeTabId);
    const isAudible = typeof view.webContents.isCurrentlyAudible === 'function' && view.webContents.isCurrentlyAudible();
    setViewBackgroundThrottled(view, !(isActive || isAudible));
  });
}

function setupTabView(view, tabId, win) {
  const webContents = view.webContents;
  if (!webContents || webContents.isDestroyed()) return;
  if (webContents._naptureSetup) return;
  webContents._naptureSetup = true;
  let injectedCssUrl = null;

  try {
    webContents.setUserAgent(cleanUserAgent);
  } catch (e) {}

  setupKeyboardShortcuts(webContents);

  // Track real use, not just activation time. Without this a tab that was
  // actively used for an hour looked idle for an hour the moment the user
  // switched away, and the memory saver immediately archived it.
  const markTabUsed = () => { view._lastActiveAt = Date.now(); };
  webContents.on('focus', markTabUsed);
  webContents.on('before-input-event', (event, input) => {
    if (input && (input.type === 'keyDown' || input.type === 'char')) markTabUsed();
  });
  // Throttled reports from tab-preload.js (clicks, scrolling, typing).
  webContents.on('ipc-message', (event, channel) => {
    if (channel === 'tab-user-activity') markTabUsed();
  });

  const getTargetWin = () => getWindowByTabId(tabId) || win;
  const state = getWindowState(win);

  // Configure initial non-zero bounds so view is never zero-sized when created/warmed
  if (win && !win.isDestroyed()) {
    try {
      const { width: winW, height: winH } = win.getContentBounds();
      const initialX = state && Number.isFinite(state.sidebarWidth) ? state.sidebarWidth : 240;
      const initialW = Math.max(100, winW - initialX - 12);
      const initialH = Math.max(100, winH - 48 - 4 - 12);
      if (typeof view.setBorderRadius === 'function') {
        try { view.setBorderRadius(12); } catch (e) {}
      }
      const isTabActive = state ? (state.activeTabId === tabId) : false;
      if (isTabActive) {
        view.setBounds({ x: initialX, y: 52, width: initialW, height: initialH });
      } else {
        view.setBounds({ x: -10000, y: -10000, width: initialW, height: initialH });
      }
    } catch (e) {}
  }

  // Apply background throttling based on active performance mode
  const isTabActive = state ? (state.activeTabId === tabId) : false;
  const isAudible = typeof webContents.isCurrentlyAudible === 'function' && webContents.isCurrentlyAudible();
  setViewBackgroundThrottled(view, !isTabActive && !isAudible);

  const setWebContentsMaskColor = (colorHex) => {
    if (!webContents || webContents.isDestroyed()) return;
    const url = (webContents.getURL() || '').toLowerCase();
    const isInternalPage = !url || isWelcomeUrl(url) || url.startsWith('napture://') || url.startsWith('ne://') || url.startsWith('about:');
    // Internal pages (especially a new tab opened inside a container) paint their
    // own transparent surface. A late tone from the previous page must never
    // become the WebContentsView background, or the whole new tab turns that
    // page's colour.
    const targetColor = isInternalPage ? 'transparent' : (colorHex || 'transparent');

    // Fix: Only make the tab view transparent if it's an internal page to avoid massive lag
    if (isInternalPage) {
      view.setBackgroundColor('#00000000');
    } else if (targetColor === 'transparent') {
      view.setBackgroundColor('#171720');
    } else {
      view.setBackgroundColor(targetColor);
    }

    webContents.executeJavaScript(`
      (function() {
        if (document.documentElement) {
          document.documentElement.style.setProperty('--napture-mask-color', '${targetColor}', 'important');
        }
      })()
    `).catch(() => {});
  };
  // Re-parented views keep their mask helper so another window can re-apply
  // this tab's tone without re-running the page-side extraction.
  view._naptureSetMaskColor = setWebContentsMaskColor;

  // Handle navigation failures gracefully with dedicated internal error page
  const handleNavFailure = (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (errorCode === -3) return; // Ignore ERR_ABORTED (user cancellation / redirects)
    if (view._isWarmingUp) return;
    if (isMainFrame === false) return;
    if (!validatedURL || validatedURL.startsWith('napture://error') || validatedURL.startsWith('ne://error') || validatedURL.startsWith('about:blank')) return;

    // Some platforms report a URL that belongs to another application as a
    // failed load; hand it to the OS instead of showing an error page.
    const externalProtocol = externalProtocols.parseExternalProtocol(validatedURL);
    if (externalProtocol) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      openExternalProtocol(getTargetWin() || getMainWindow(), externalProtocol.url);
      return;
    }

    const errorUrl = `napture://error/network?url=${encodeURIComponent(validatedURL)}&code=${errorCode}&desc=${encodeURIComponent(errorDescription || '')}`;
    setImmediate(() => {
      if (!webContents.isDestroyed()) {
        webContents.loadURL(errorUrl).catch(() => {});
      }
    });
  };

  webContents.on('did-fail-load', handleNavFailure);
  webContents.on('did-fail-provisional-load', handleNavFailure);

  // Handle render process crashes (e.g. from OOM or shared process being destroyed)
  webContents.on('render-process-gone', (event, details) => {
    const targetWin = getTargetWin();
    const state = targetWin ? getWindowState(targetWin) : null;
    if (details && (details.reason === 'oom' || details.reason === 'memory-eviction')) {
      try {
        const tabSession = ensureContainerSessionConfigured(getTabContainerId(tabId));
        tabSession.clearCache();
        tabSession.clearHostResolverCache();
      } catch(e) {}
    }
    if (state && state.activeTabId === tabId) {
      // Reload active tab to recover from blank screen, but never let a crashing
      // page reload in an endless loop.
      const now = Date.now();
      const crashHistory = (view._crashReloadTimes || []).filter((t) => now - t < 15000);
      crashHistory.push(now);
      view._crashReloadTimes = crashHistory;
      if (crashHistory.length > 3) {
        try {
          webContents.loadURL(`napture://error/network?url=${encodeURIComponent(webContents.getURL() || '')}&code=-1&desc=${encodeURIComponent(t('page_kept_crashing'))}`).catch(() => {});
        } catch (e) {}
      } else {
        webContents.reload();
      }
    } else {
      // Background tab: delete view so it gets cleanly recreated from the pool on switch
      try { webContents.destroy(); } catch(e) {}
      tabViews.delete(tabId);
    }
  });

  // Track page lifecycle and sync back to renderer

  webContents.on('did-start-navigation', (event, url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      injectedCssUrl = null;
      const activeWin = getTargetWin();
      const lowerUrl = (url || '').toLowerCase();
      const isInternal = lowerUrl.startsWith('napture://') || lowerUrl.startsWith('ne://') || lowerUrl.startsWith('about:');

      if (isInternal) {
        setWebContentsMaskColor('transparent');
        tabThemeColors.set(tabId, null);
        if (activeWin && !activeWin.isDestroyed()) {
          activeWin.webContents.send('theme-color-updated', { tabId, color: null });
        }
      } else {
        const cachedColor = themeColorCache.get(url);
        const autoColor = cachedColor === undefined ? undefined : (cachedColor === 'transparent' ? null : cachedColor);
        if (autoColor !== undefined) {
          tabThemeColors.set(tabId, autoColor);
        } else {
          // Unknown destination: drop the previous page's tone instead of
          // carrying it over until the new page reports its own.
          tabThemeColors.delete(tabId);
        }
        // A custom rule applies immediately, even before the page reports its
        // own tone.
        const effectiveColor = getCustomPageBackground(url) || autoColor;
        if (effectiveColor !== undefined) {
          setWebContentsMaskColor(effectiveColor || 'transparent');
          if (activeWin && !activeWin.isDestroyed()) {
            activeWin.webContents.send('theme-color-updated', { tabId, color: effectiveColor || null });
          }
        }
      }
      if (activeWin && !activeWin.isDestroyed()) {
        hideContextMenu(activeWin);
      }
    }
  });

  // Loading indicator state. Electron does not always deliver a matching
  // `did-stop-loading` (interrupted navigations, reloads of pages that keep a
  // request open, renderer swaps), which left the reload spinner spinning
  // forever while the page was already loaded. Every `true` is now guaranteed a
  // `false`: stop/finish/fail all clear it, and a watchdog fires if none arrive.
  let loadingWatchdog = null;
  const clearLoadingWatchdog = () => {
    if (loadingWatchdog) { clearTimeout(loadingWatchdog); loadingWatchdog = null; }
  };
  const sendTabLoadingState = (isLoading) => {
    const targetWin = getTargetWin();
    if (targetWin && !targetWin.isDestroyed()) {
      try { targetWin.webContents.send('tab-loading-state', { tabId, isLoading }); } catch (e) {}
    }
  };

  webContents.on('did-start-loading', () => {
    if (view._isWarmingUp) return;
    sendTabLoadingState(true);
    clearLoadingWatchdog();
    loadingWatchdog = setTimeout(() => {
      loadingWatchdog = null;
      if (!webContents.isDestroyed()) sendTabLoadingState(false);
    }, 15000);
  });

  webContents.on('did-stop-loading', () => {
    clearLoadingWatchdog();
    // Forward the stop even for warming-up views: a matching start may already
    // have been sent before the view was reused, and swallowing it strands the
    // spinner.
    sendTabLoadingState(false);
    try {
      const zoomSetting = require('./db/history').getSetting('defaultZoom', '100');
      const zoomFactor = parseInt(zoomSetting, 10) / 100;
      if (!isNaN(zoomFactor)) {
        webContents.setZoomFactor(zoomFactor);
      }
    } catch(e) {}
    notifyZoomChanged(getTargetWin(), view, tabId);
  });

  // Ctrl+wheel and pinch zoom change the factor directly, bypassing the zoom
  // IPC, so forward those too and the badge tracks every zoom path.
  webContents.on('zoom-changed', () => {
    const targetWin = getTargetWin();
    if (!targetWin || targetWin.isDestroyed()) return;
    notifyZoomChanged(targetWin, view, tabId);
  });

  webContents.on('destroyed', () => {
    clearLoadingWatchdog();
    mediaSessionTabIds.delete(tabId);
    mediaFrameByTabId.delete(tabId);
  });

  // Media earns the widget only once the user has actually heard it. Silent
  // playback (autoplay ads, GIF replacements) stays page decoration. The first
  // audible moment also covers playback whose media-started-playing event
  // arrives before Chromium reports the tab's audio state.
  const isAudibleNow = () => typeof webContents.isCurrentlyAudible === 'function' && webContents.isCurrentlyAudible();

  webContents.on('audio-state-changed', async (event) => {
    if (!event || webContents.isDestroyed()) return;
    if (!event.audible) {
      // The tab went quiet. A streaming player whose engine element keeps
      // playing while the site is paused never fires media-paused, so nothing
      // told the widget playback had stopped and its play/pause icon stayed on
      // the playing state. Re-read what the page publishes now that the sound
      // is gone (issue #116).
      if (!mediaSessionTabIds.has(tabId)) return;
      await updateCachedMediaInfo(webContents, tabId, undefined, getTargetWin());
      if (webContents.isDestroyed()) return;
      // Nothing left to show for this tab hides the widget, like a stop does.
      if (!cachedMediaInfo || cachedMediaInfo.tabId === tabId) {
        broadcastMediaState({
          tabId,
          state: cachedMediaInfo && cachedMediaInfo.playing ? 'playing' : 'paused',
          mediaInfo: cachedMediaInfo
        });
      }
      return;
    }
    if (!mediaSessionTabIds.has(tabId)) mediaSessionTabIds.add(tabId);
    setViewBackgroundThrottled(view, false);
    await updateCachedMediaInfo(webContents, tabId, true, getTargetWin());
    broadcastMediaState({ tabId, state: 'playing', mediaInfo: cachedMediaInfo });
  });

  webContents.on('media-started-playing', async () => {
    if (webContents.isDestroyed()) return;
    const audible = isAudibleNow();
    if (!audible && !mediaSessionTabIds.has(tabId)) {
      // Autoplay policy and the sites' own volume controls start live and
      // embedded streams muted, and a muted tab never becomes audible on its
      // own, so no audio-state-changed follows to detect it later. Probe on a
      // short schedule instead: the moment playback starts, a live player has
      // no duration yet and currentTime is still 0, so an immediate probe finds
      // nothing and a silent video stream (no audio track at all) would never
      // be probed again (issue #88). A streaming source still earns the widget
      // (and its unmute control), while a muted progressive ad or GIF stays
      // page decoration (issues #14 and #88).
      let streamInfo = null;
      for (const delay of [0, 700, 1800, 4000]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (webContents.isDestroyed() || mediaSessionTabIds.has(tabId)) return;
        const probe = await updateCachedMediaInfo(webContents, tabId, true, getTargetWin(), { probeOnly: true });
        if (probe && probe.tabId === tabId && probe.streaming) { streamInfo = probe; break; }
      }
      if (!streamInfo) return;
      mediaSessionTabIds.add(tabId);
      setViewBackgroundThrottled(view, false);
      const info = await updateCachedMediaInfo(webContents, tabId, true, getTargetWin());
      broadcastMediaState({ tabId, state: 'playing', mediaInfo: info || streamInfo });
      return;
    }
    if (audible) mediaSessionTabIds.add(tabId);
    await updateCachedMediaInfo(webContents, tabId, true, getTargetWin());
    setViewBackgroundThrottled(view, false);
    broadcastMediaState({ tabId, state: 'playing', mediaInfo: cachedMediaInfo });
  });

  webContents.on('media-paused', async () => {
    // Only sessions the user started get pause/resume controls; a paused ad or
    // decorative clip must not surface the widget either.
    if (!mediaSessionTabIds.has(tabId)) return;
    await updateCachedMediaInfo(webContents, tabId, false, getTargetWin());
    const ownerWin = getWindowByTabId(tabId);
    const ownerState = ownerWin ? getWindowState(ownerWin) : null;
    const isActive = ownerState ? (ownerState.activeTabId === tabId) : false;
    if (!isActive) {
      setViewBackgroundThrottled(view, true);
    }
    broadcastMediaState({ tabId, state: 'paused', mediaInfo: cachedMediaInfo });
  });

  const injectRoundingCSS = () => {
    if (webContents.isDestroyed()) return;
    // dom-ready, did-frame-finish-load, and did-finish-load can all fire for the
    // same document. Insert the stylesheet once per URL instead of three times.
    const currentUrl = webContents.getURL();
    if (injectedCssUrl === currentUrl) return;
    injectedCssUrl = currentUrl;
    webContents.insertCSS(`
      /* Custom styled scrollbars inside pages */
      ::-webkit-scrollbar {
        width: 10px !important;
        height: 10px !important;
      }
      ::-webkit-scrollbar-track {
        background: transparent !important;
      }
      ::-webkit-scrollbar-thumb {
        background-color: rgba(127, 140, 255, 0.4) !important;
        border: 2px solid transparent !important;
        background-clip: padding-box !important;
        border-radius: 10px !important;
      }
      ::-webkit-scrollbar-thumb:hover {
        background-color: rgba(127, 140, 255, 0.8) !important;
      }
    `, { cssOrigin: 'user' }).catch(() => {});
  };

  const extractThemeColor = () => {
    const targetWin = getTargetWin();
    if (!targetWin || !getActiveView(targetWin) || webContents.isDestroyed()) return;

    webContents.executeJavaScript(`
      (function() {
        // Safe color parser
        function parseColor(colorStr) {
          if (!colorStr) return null;
          const container = document.documentElement || document.body;
          if (!container) return null;
          const temp = document.createElement('div');
          temp.style.color = colorStr;
          container.appendChild(temp);
          const style = window.getComputedStyle(temp).color;
          container.removeChild(temp);

          const clean = style.replace('rgba(', '').replace('rgb(', '').replace(')', '');
          const parts = clean.split(',');
          if (parts.length >= 3) {
            const a = parts.length >= 4 ? parseFloat(parts[3].trim()) : 1;
            if (a < 0.1) return null; // Transparent
            return { r: parseInt(parts[0].trim()), g: parseInt(parts[1].trim()), b: parseInt(parts[2].trim()), a };
          }
          return null;
        }

        function rgbToHex(c) {
          if (!c) return null;
          const r = c.r.toString(16).padStart(2, '0');
          const g = c.g.toString(16).padStart(2, '0');
          const b = c.b.toString(16).padStart(2, '0');
          return '#' + r + g + b;
        }

        // 1. Explicit Meta Theme Color (<meta name="theme-color">)
        const darkMeta = document.querySelector('meta[name="theme-color"][media*="dark"]');
        const defaultMeta = document.querySelector('meta[name="theme-color"]:not([media])') || document.querySelector('meta[name="theme-color"]');
        const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        let explicitMetaColor = null;
        if (prefersDark && darkMeta && darkMeta.content) {
          explicitMetaColor = darkMeta.content;
        } else if (defaultMeta && defaultMeta.content) {
          explicitMetaColor = defaultMeta.content;
        }

        if (explicitMetaColor) {
          const parsedMeta = parseColor(explicitMetaColor);
          if (parsedMeta) {
            return { status: 'blended', color: rgbToHex(parsedMeta) };
          }
        }

        // 2. Computed Body or Document Background
        let primaryBgStr = null;
        const selectors = [
          'body',
          'html',
          '#app',
          '#root',
          '#main',
          'main',
          '#canvas',
          '[role="main"]',
          '.app',
          'body > div'
        ];

        for (let sel of selectors) {
          const el = document.querySelector(sel);
          if (el) {
            const bg = window.getComputedStyle(el).backgroundColor;
            if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
              const parsed = parseColor(bg);
              if (parsed && parsed.a >= 0.5) {
                primaryBgStr = bg;
                break;
              }
            }
          }
        }

        // If page is still loading stylesheets and body is plain unstyled default white, wait for full load
        const isUnstyledDefaultWhite = primaryBgStr && (primaryBgStr === 'rgb(255, 255, 255)' || primaryBgStr === '#ffffff') && document.styleSheets.length === 0;
        if (isUnstyledDefaultWhite && document.readyState !== 'complete') {
          return { status: 'pending' };
        }

        if (!primaryBgStr) {
          const loc = window.location.href.toLowerCase();
          if (loc.startsWith('napture://') || loc.startsWith('ne://') || loc.startsWith('about:')) {
            return { status: 'blended', color: null };
          }
          return { status: 'blended', color: '#ffffff' };
        }

        const primaryRGB = parseColor(primaryBgStr);
        if (!primaryRGB) {
          const loc = window.location.href.toLowerCase();
          if (loc.startsWith('napture://') || loc.startsWith('ne://') || loc.startsWith('about:')) {
            return { status: 'blended', color: null };
          }
          return { status: 'blended', color: '#ffffff' };
        }

        return { status: 'blended', color: rgbToHex(primaryRGB) };
      })()
    `).then(result => {
      const activeWin = getTargetWin();
      if (result && result.status === 'pending') return;
      const isBlended = result.status === 'blended';
      if (isBlended && result.color) {
        themeColorCache.set(webContents.getURL(), result.color);
      }
      if (isBlended && result.color === null) {
        themeColorCache.set(webContents.getURL(), 'transparent');
      }
      // Remember only the page's own tone per tab so the automatic colour is
      // restored if a custom rule is later removed.
      const autoThemeColor = isBlended ? (result.color || null) : null;
      tabThemeColors.set(tabId, autoThemeColor);
      // An explicit rule for this host wins over the detected tone. Reader
      // mode paints its own tone over the page, so a late extraction must not
      // repaint the chrome with the colour underneath it.
      const pageColor = getCustomPageBackground(webContents.getURL()) || autoThemeColor;
      const themeColor = view._naptureReaderThemeColor || pageColor;
      setWebContentsMaskColor(themeColor);

      if (activeWin && !activeWin.isDestroyed()) {
        activeWin.webContents.send('theme-color-updated', { tabId, color: themeColor || null });
      }
    }).catch(() => {
      const activeWin = getTargetWin();
      const url = webContents.getURL().toLowerCase();
      if (url.startsWith('napture://') || url.startsWith('ne://') || url.startsWith('about:')) {
        setWebContentsMaskColor('transparent');
        if (activeWin && !activeWin.isDestroyed()) {
          activeWin.webContents.send('theme-color-updated', { tabId, color: null });
        }
      } else {
        const fallbackColor = getCustomPageBackground(url) || '#ffffff';
        setWebContentsMaskColor(fallbackColor);
        if (activeWin && !activeWin.isDestroyed()) {
          activeWin.webContents.send('theme-color-updated', { tabId, color: fallbackColor });
        }
      }
    });
  };
  // Exposed so a window that adopts this tab can resolve its tone on demand
  // (a background tab never ran this while it was hidden).
  view._naptureExtractThemeColor = extractThemeColor;

  webContents.on('dom-ready', () => {
    injectRoundingCSS();
    injectRoundingElements(webContents);
  });
  webContents.on('did-frame-finish-load', (event) => {
    if (!event.isMainFrame) return;
    injectRoundingCSS();
    injectRoundingElements(webContents);
  });
  webContents.on('did-start-navigation', (event, url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      const _navWin = getTargetWin();
      // A new document ends the old page's media session, so its silent media
      // can never inherit playback controls from the previous page.
      mediaSessionTabIds.delete(tabId);
      mediaFrameByTabId.delete(tabId);
      if (cachedMediaInfo && cachedMediaInfo.tabId === tabId) {
        cachedMediaInfo = null;
      }
      if (lastActiveMediaTabId === tabId) {
        lastActiveMediaTabId = null;
      }
      syncMediaStateToWindows();
      try { stopMediaVideoStream(tabId); } catch (e) {}
      broadcastMediaState({ tabId, state: 'stopped', mediaInfo: null });
    }
  });
  webContents.on('did-navigate', () => {
    // Removed redundant injection
  });
  webContents.on('did-navigate-in-page', () => {
    // Removed redundant injection
  });
  webContents.on('did-finish-load', () => {
    // The main frame is done; clear any stale spinner even if the stop event
    // never arrives (long-lived subresource requests keep it pending).
    clearLoadingWatchdog();
    sendTabLoadingState(false);
    injectRoundingCSS();
    injectRoundingElements(webContents);
    extractThemeColor();
    // Whether this page has an extractable article decides if the three-dot
    // menu offers Reader Mode.
    refreshReaderModeState(tabId, webContents);

    // Add history tracking
    const url = webContents.getURL();
    const title = webContents.getTitle();
    addHistory(url, title, null);
  });

  const sendNavUpdate = () => {
    const win = getWindowByTabId(tabId);
    if (win && !win.isDestroyed() && webContents && !webContents.isDestroyed()) {
      win.webContents.send('tab-navigated', {
        tabId,
        url: webContents.getURL(),
        title: webContents.getTitle(),
        canGoBack: webContents.navigationHistory ? webContents.navigationHistory.canGoBack() : false,
        canGoForward: webContents.navigationHistory ? webContents.navigationHistory.canGoForward() : false,
        zoomPercent: zoomPercentFor(view)
      });
    }
  };

  webContents.on('did-navigate', sendNavUpdate);
  webContents.on('did-navigate-in-page', sendNavUpdate);

  webContents.on('page-title-updated', (event, title) => {
    const targetWin = getTargetWin();
    if (targetWin && !targetWin.isDestroyed()) {
      targetWin.webContents.send('tab-title-updated', { tabId, title });
    }
    const url = webContents.getURL();
    addHistory(url, title, null);
  });

  webContents.on('page-favicon-updated', (event, favicons) => {
    const targetWin = getTargetWin();
    if (favicons && favicons.length > 0) {
      tabFavicons.set(tabId, favicons[0]);
    }
    if (favicons && favicons.length > 0 && targetWin && !targetWin.isDestroyed()) {
      targetWin.webContents.send('tab-favicon-updated', { tabId, favicon: favicons[0] });
      const url = webContents.getURL();
      const title = webContents.getTitle();
      addHistory(url, title, favicons[0]);
    }
  });

  // Custom NewebX Context Menu handler
  webContents.on('context-menu', (e, params) => handleContextMenu(e, params, webContents));

  // A link to another application (a desktop-client login callback included)
  // is handed to the OS instead of failing as an unknown URL scheme.
  watchExternalProtocols(webContents, () => getTargetWin() || win);

  // Capture link clicks configured with target="_blank" and open them in a tab,
  // while windows the page keeps a handle to stay real windows.
  webContents.setWindowOpenHandler((details) => {
    // A page may also try to open another application directly; hand that to
    // the OS instead of leaving an unopenable window.
    if (externalProtocols.parseExternalProtocol(details.url)) {
      openExternalProtocol(getTargetWin() || win, details.url);
      return { action: 'deny' };
    }

    const targetUrl = unwrapRedirectUrl(details.url);
    const sourceContainerId = getTabContainerId(tabId);
    const isAuthEndpoint = isAuthOrSensitiveUrl(targetUrl) || isAuthOrSensitiveUrl(details.url);

    // Denying the open would hand the page null instead of a window handle, and
    // redirect-based entry flows (Gleam's giveaway actions and OAuth hand-off)
    // poll and write into that handle, so they would stop halfway.
    if (isPopupWindowRequest(details) || isAuthEndpoint) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: popupWindowOptions(details.features, sourceContainerId)
      };
    }

    const destinationContainerId = containerStore.resolveOpenContainerId(targetUrl, sourceContainerId);
    const targetWin = getTargetWin() || getMainWindow();
    if (targetWin && !targetWin.isDestroyed()) {
      targetWin.webContents.send('open-url-in-new-tab', {
        url: targetUrl,
        containerId: destinationContainerId
      });
    }
    return { action: 'deny' };
  });

  webContents.on('did-create-window', (childWindow) => {
    if (!childWindow || childWindow.isDestroyed()) return;

    try {
      childWindow.webContents.setUserAgent(cleanUserAgent);
      childWindow.setMenuBarVisibility(false);
      childWindow.setAutoHideMenuBar(true);
    } catch (e) {}
    watchExternalProtocols(childWindow.webContents, () => childWindow);

    // A popup that opens another window used to fall through to Electron's
    // default BrowserWindow: a bare window outside Napture with none of the
    // browser's rules and no way back into a tab. Apply the same routing the
    // tab uses, so the popup's links behave like every other link.
    childWindow.webContents.setWindowOpenHandler((details) => {
      if (externalProtocols.parseExternalProtocol(details.url)) {
        openExternalProtocol(childWindow, details.url);
        return { action: 'deny' };
      }

      const childUrl = unwrapRedirectUrl(details.url);
      const sourceContainerId = getTabContainerId(tabId);
      const isAuthEndpoint = isAuthOrSensitiveUrl(childUrl) || isAuthOrSensitiveUrl(details.url);

      if (isPopupWindowRequest(details) || isAuthEndpoint) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: popupWindowOptions(details.features, sourceContainerId)
        };
      }

      const targetWin = getTargetWin() || getMainWindow();
      if (targetWin && !targetWin.isDestroyed()) {
        targetWin.webContents.send('open-url-in-new-tab', { url: childUrl });
      }
      return { action: 'deny' };
    });
  });

  // HTML Fullscreen support (YouTube, Vimeo, etc.)
  // When a page requests fullscreen, expand the view to cover the entire screen.
  // NOTE: pooled WebContentsViews are reused across windows, so always resolve
  // the owning window at event time instead of using the captured `win`.
  webContents.on('enter-html-full-screen', () => {
    const targetWin = getTargetWin();
    const targetState = targetWin ? getWindowState(targetWin) : null;
    if (targetState) targetState.isHtmlFullscreen = true;
    // Hide the rounded corner masks so fullscreen is truly edge-to-edge
    webContents.executeJavaScript(`
      (function() {
        const el = document.getElementById('napture-viewport-rounding');
        if (el) el.style.display = 'none';
      })()
    `).catch(() => {});
    if (targetWin && !targetWin.isDestroyed()) {
      targetWin.setFullScreen(true);
      targetWin.webContents.send('html-fullscreen-state', true);
      resizeActiveView(targetWin);
    }
  });

  webContents.on('leave-html-full-screen', () => {
    const targetWin = getTargetWin();
    const targetState = targetWin ? getWindowState(targetWin) : null;
    if (targetState) targetState.isHtmlFullscreen = false;
    // Restore the rounded corner masks
    webContents.executeJavaScript(`
      (function() {
        const el = document.getElementById('napture-viewport-rounding');
        if (el) el.style.display = '';
      })()
    `).catch(() => {});
    if (targetWin && !targetWin.isDestroyed()) {
      targetWin.setFullScreen(false);
      targetWin.webContents.send('html-fullscreen-state', false);
      resizeActiveView(targetWin);
    }
  });

}

// A tab the user is about to look at has to be laid out, attached, visible and
// unthrottled *before* its first document loads. A fresh tab used to navigate
// while its view was still parked offscreen at -10000,-10000, background
// throttled and detached from the window, so its first document started in a
// hidden frame and only became visible once the navigation was already running.
// Streaming players (YouTube, Floatplane) build their media pipeline from that
// first document and stalled until the page was reloaded in a visible view
// (issue #60).
function presentTabView(win, state, tabId, view) {
  if (!win || win.isDestroyed() || !state || !view) return false;
  const webContents = view.webContents;
  if (!webContents || webContents.isDestroyed()) return false;

  // Park the tab that was showing, exactly like a normal switch does. Skipping
  // this would leave the old view attached on top of the new one, because
  // `switch-tab` treats the tab as active already and parks nothing.
  const previousActiveId = state.activeTabId;
  if (previousActiveId && previousActiveId !== tabId && state.tabs.has(previousActiveId)) {
    const previousView = tabViews.get(previousActiveId);
    if (previousView && previousView.webContents && !previousView.webContents.isDestroyed()) {
      previousView._lastActiveAt = Date.now();
      try {
        const bounds = typeof previousView.getBounds === 'function' ? previousView.getBounds() : null;
        const width = (bounds && bounds.width > 0) ? bounds.width : 800;
        const height = (bounds && bounds.height > 0) ? bounds.height : 600;
        previousView.setBounds({ x: -10000, y: -10000, width, height });
      } catch (e) {}
    }
  }

  // Let resizeActiveView() below resolve this view, not the previous tab's.
  state.activeTabId = tabId;
  state.lastViewportBounds = null;

  if (typeof view.setVisible === 'function') {
    try { view.setVisible(true); } catch (e) {}
  }
  setViewBackgroundThrottled(view, false);
  try { webContents.setAudioMuted(false); } catch (e) {}

  // Size before mounting so Chromium creates the frame sink with real
  // dimensions instead of the offscreen parking bounds.
  resizeActiveView(win, true, true);

  if (win.contentView) {
    try {
      // Keep the page below the renderer-owned browser chrome and its popups.
      win.contentView.addChildView(view, 0);
      for (const overlay of [state.suggestionsView, state.contextMenuView, state.omnibarPopupView]) {
        if (overlay && win.contentView.children.includes(overlay)) {
          win.contentView.removeChildView(overlay);
          win.contentView.addChildView(overlay);
        }
      }
    } catch (e) {}
  }

  resizeActiveView(win, true, true);
  try { webContents.focus(); } catch (e) {}
  return true;
}

ipcMain.on('create-tab', (event, { tabId, url, defer, title, containerId, activate }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state) return;
  if (!getMainWindow()) return;

  // If another window already owns this tab id (shared bookmark/pinned id),
  // do not create a duplicate WebContentsView. The requester should show the
  // remote-focus overlay instead.
  if (tabViews.has(tabId)) {
    let otherOwner = null;
    for (const w of browserWindows) {
      if (w === win || w.isDestroyed()) continue;
      const st = getWindowState(w);
      if (st && st.tabs.has(tabId)) { otherOwner = w; break; }
    }
    if (otherOwner) {
      try { win.webContents.send('tab-remote-focus', { tabId }); } catch (e) {}
      return;
    }
  }

  const tabContainerId = rememberTabContainer(tabId, containerId);
  state.tabs.add(tabId);
  const mruIndex = state.mruTabs.indexOf(tabId);
  if (mruIndex > -1) state.mruTabs.splice(mruIndex, 1);
  state.mruTabs.unshift(tabId);

  state.sleptTabs.delete(tabId);
  state.sleepingTabInfo.delete(tabId);

  // Lazy session restore: register the tab now, but do not spend a renderer
  // process on it until the user actually activates it.
  if (defer) {
    state.sleptTabs.add(tabId);
    state.sleepingTabInfo.set(tabId, { url, title: title || 'New Tab', containerId: tabContainerId });
    return;
  }

  const view = getPooledView(tabContainerId);
  setTimeout(() => replenishViewPool(tabContainerId), 500);

  const isInternalUrl = !url || isWelcomeUrl(url) || url.startsWith('napture://') || url.startsWith('ne://') || url.startsWith('about:');
  if (isInternalUrl) {
    view.setBackgroundColor('#00000000');
  } else {
    view.setBackgroundColor('#ffffff');
  }
  tabViews.set(tabId, view);

  // Show the view before the first navigation. A deferred tab stays unloaded
  // until it is activated, so only a tab opened for the user right now is
  // presented up front.
  if (activate) presentTabView(win, state, tabId, view);

  setupTabView(view, tabId, win);
  view._lastActiveAt = Date.now();

  // Load the initial page
  view.webContents.loadURL(url);
});

ipcMain.on('warmup-tab', (event, { tabId, url }) => {
  const warmWin = BrowserWindow.fromWebContents(event.sender);
  const warmState = getWindowState(warmWin);
  // Hover-prewarming a slept tab would immediately undo the memory saving.
  if (warmState && warmState.sleptTabs && warmState.sleptTabs.has(tabId)) return;

  let view = tabViews.get(tabId);
  if (view && (!view.webContents || view.webContents.isDestroyed() || (typeof view.webContents.isCrashed === 'function' && view.webContents.isCrashed()))) {
    tabViews.delete(tabId);
    view = null;
  }
  if (!view) {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    const warmContainerId = getTabContainerId(tabId);
    view = getPooledView(warmContainerId);
    setTimeout(() => replenishViewPool(warmContainerId), 500);
    const isInternalUrl = !url || isWelcomeUrl(url) || url.startsWith('napture://') || url.startsWith('ne://') || url.startsWith('about:');
    if (isInternalUrl) {
      view.setBackgroundColor('#00000000');
    } else {
      view.setBackgroundColor('#ffffff');
    }
    view._isWarmingUp = true;
    tabViews.set(tabId, view);
    setupTabView(view, tabId, win);

    view.webContents.once('did-finish-load', () => {
      view._isWarmingUp = false;
    });

    if (fs.existsSync(path.join(getArchivePath(), `${tabId}.json`))) {
      rehydrateArchivedTab(view, tabId, url);
    } else {
      view.webContents.loadURL(url);
    }
  }

  // Preemptively wake up frozen view
  if (view && view.webContents) {
    try {
      setViewBackgroundThrottled(view, false);
      view.webContents.setAudioMuted(false);
      view.webContents.executeJavaScript('if (typeof window.__naptureResume === "function") window.__naptureResume();').catch(()=>{});
    } catch(e) {}
  }
});

ipcMain.on('set-toolbar-customizing', (event, isCustomizing) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (state) {
    state.isToolbarCustomizing = isCustomizing;
    resizeActiveView(win);
  }
});

ipcMain.on('sync-pinned-tabs', (event, pinnedTabIds) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (state) {
    state.pinnedTabs = new Set(pinnedTabIds);
  }
});

ipcMain.on('toggle-mute-tab', (event, tabId) => {
  const browserWindow = BrowserWindow.fromWebContents(event.sender);
  if (!browserWindow) return;
  const view = tabViews.get(tabId);
  if (view && view.webContents) {
    const isMuted = view.webContents.isAudioMuted();
    view.webContents.setAudioMuted(!isMuted);
    browserWindow.webContents.send('tab-navigated', {
      tabId,
      url: view.webContents.getURL(),
      title: view.webContents.getTitle(),
      isMuted: !isMuted
    });
  }
});

// Shared media state: every window shows the same widget so media playing in
// one window (e.g. YouTube on a second monitor) can be controlled from any
// other window. Per-window entries only hold video-stream intervals; the
// cached info / last-active tab are mirrored to the shared globals.
const mediaStateByWindow = new WeakMap();
function getMediaState(win) {
  if (!win) return null;
  let s = mediaStateByWindow.get(win);
  if (!s) {
    s = { cachedMediaInfo: null, lastActiveMediaTabId: null, activeStreamingTabId: null, videoStreamInterval: null };
    mediaStateByWindow.set(win, s);
  }
  return s;
}
function broadcastMediaState(payload) {
  for (const w of browserWindows) {
    try {
      if (w && !w.isDestroyed() && w.webContents && !w.webContents.isDestroyed()) {
        w.webContents.send('media-state-changed', payload);
      }
    } catch (e) {}
  }
}
function syncMediaStateToWindows() {
  for (const w of browserWindows) {
    if (!w || w.isDestroyed()) continue;
    try {
      const ms = getMediaState(w);
      if (ms) {
        ms.cachedMediaInfo = cachedMediaInfo;
        ms.lastActiveMediaTabId = lastActiveMediaTabId;
      }
    } catch (e) {}
  }
}
// Legacy globals kept for tab-sleeper runtime compat (resolved per owner window below).
let lastActiveMediaTabId = null;
let cachedMediaInfo = null;
let activeStreamingTabId = null;
let videoStreamInterval = null;

// Tabs where the user has intentionally started media. Incidental media —
// muted autoplay video ads, GIF-style clips in chats, decorative background
// loops — never makes a sound, so audibility is what separates a playback
// session the user asked for from page decoration that must not open the widget.
const mediaSessionTabIds = new Set();

// Shared page-side media classification, injected verbatim into every script
// that detects media, mirrors the playing video, or drives its controls.
// Chat apps and social sites render GIFs, stickers, avatar/profile animations
// and nameplates as <video> elements that autoplay with no player controls and
// no audio track. They are page decoration, not media the user asked to watch,
// so they must not open the multimedia widget or reach its Video Playback
// popup (issues #54 and #71).
const PAGE_MEDIA_HELPERS = `
  function hasAudioTrack(el) {
    try {
      if (typeof el.webkitAudioDecodedByteCount === 'number') return el.webkitAudioDecodedByteCount > 0;
      if (typeof el.mozHasAudio === 'boolean') return el.mozHasAudio;
    } catch (e) {}
    return true; // Unknown: let the other signals decide.
  }
  // A muted element is how sites (and autoplay policy) silence decorative
  // clips. Volume 0 is deliberately not treated as silenced: the widget's
  // volume control can reach 0, and the same player must stay detected so it
  // can be raised again.
  function isSilenced(el) {
    return !!el.muted;
  }
  // Streaming services (Spotify, Deezer, Apple Music, Tidal, SoundCloud, ...)
  // publish what is playing through the Media Session API. A page with a
  // now-playing session is a real player even when its audio engine is a
  // background <audio>/<video> hidden from assistive tech, is driven through
  // WebAudio, or lives in a child frame this document cannot read. No GIF,
  // autoplay ad or profile animation publishes now-playing metadata, so it is
  // the signal that separates streaming playback from page decoration
  // (issue #105).
  function hasActiveMediaSession() {
    try {
      const session = navigator.mediaSession;
      const metadata = session && session.metadata;
      if (!metadata) return false;
      return !!(metadata.title || metadata.artist);
    } catch (e) {
      return false;
    }
  }
  // Discord and other chat apps wrap GIFs, avatar/profile animations and
  // nameplates in an image role or hide them from assistive tech. A silent
  // audio track in a GIF transcode defeats the audio probe, so the wrapper is
  // the remaining tell. Wrappers can sit several levels above the <video> and
  // label the asset through alt/title/test-id or a gif/sticker class instead
  // of aria-label (issue #71).
  function isMarkedAsImage(el) {
    // aria-hidden/role=presentation hiding is how a streaming player keeps its
    // audio engine out of the accessibility tree too, so it only counts as a
    // decoration signal while no media session is publishing a track
    // (issue #105). GIF/sticker/avatar labels always count.
    const mediaSessionActive = hasActiveMediaSession();
    let node = el;
    for (let depth = 0; node && node.getAttribute && depth < 5; depth++, node = node.parentElement) {
      try {
        const role = node.getAttribute('role') || '';
        if (role === 'img') return true;
        if (role === 'presentation' || role === 'none' || node.getAttribute('aria-hidden') === 'true') {
          if (!mediaSessionActive) return true;
        }
        const labels = [
          node.getAttribute('aria-label'),
          node.getAttribute('alt'),
          node.getAttribute('title'),
          node.getAttribute('data-testid')
        ];
        for (const label of labels) {
          if (label && /(^|[^a-z])(gif|gifs|sticker|emoji|avatar|nameplate)([^a-z]|$)/i.test(label)) return true;
        }
        const classes = node.className;
        if (typeof classes === 'string' && /(^|[^a-z])(gif|sticker|emoji)([^a-z]|$)/i.test(classes)) return true;
      } catch (e) {}
    }
    return false;
  }
  // Every source a media element can play from: the resolved URL, its src
  // attribute, and any <source> children. Streaming players usually declare the
  // manifest through a child <source> together with its MIME type.
  function getMediaSources(el) {
    const urls = [];
    const types = [];
    try {
      if (el.currentSrc) urls.push(String(el.currentSrc));
      if (el.getAttribute) {
        const src = el.getAttribute('src');
        if (src) urls.push(String(src));
      }
      const children = el.querySelectorAll ? el.querySelectorAll('source') : [];
      for (const child of children) {
        if (!child.getAttribute) continue;
        const childSrc = child.getAttribute('src');
        if (childSrc) urls.push(String(childSrc));
        const childType = child.getAttribute('type');
        if (childType) types.push(String(childType));
      }
    } catch (e) {}
    return { urls, types };
  }
  // GIFs are animated pictures, never playable media. Some pages serve a GIF
  // straight from a .gif resource, and the GIF hosts/chat apps transcode them
  // to MP4 while keeping the GIF in the URL (X/Twitter /tweet_video/, Tenor
  // tenor.mp4, Giphy giphy.mp4), so neither can be a real video.
  function isGifSource(el) {
    try {
      const { urls, types } = getMediaSources(el);
      for (const type of types) {
        // A source declared with the GIF MIME type is still a GIF.
        if (/image\\/gif/i.test(type)) return true;
      }
      for (const url of urls) {
        if (/^data:image\\/gif/i.test(url)) return true;
        if (/\\.gif(?:\\.(?:mp4|webm|mov))?(?:$|[?#])/i.test(url)) return true;
        if (/\\/tweet_video\\//i.test(url)) return true;
        if (/\\/(?:giphy|tenor)\\.mp4(?:$|[?#])/i.test(url)) return true;
      }
    } catch (e) {}
    return false;
  }
  // Live and segmented streams (HLS .m3u8, DASH .mpd, Smooth Streaming) and
  // MediaSource/MediaStream playback are real players even while their audio is
  // still buffering, delivered as a separate rendition, or not decoded into
  // this element at all. A live stream also starts at currentTime 0. Reading
  // only the decoded-audio probe classified every one of them as a silent
  // GIF-style clip, so no streaming source reached the widget (issue #88).
  function isStreamingSource(el) {
    try {
      if (el.srcObject) return true;
      if (el.duration === Infinity) return true;
      const { urls, types } = getMediaSources(el);
      for (const type of types) {
        if (/mpegurl|dash\\+xml|vnd\\.ms-sstr|video\\/mp2t/i.test(type)) return true;
      }
      for (const url of urls) {
        if (/^blob:/i.test(url)) return true;
        if (/\\.(?:m3u8|mpd|ism|ismc)(?:$|[?#])/i.test(url)) return true;
      }
    } catch (e) {}
    return false;
  }
  // An animated picture, not a video: no controls to play it with and no audio
  // to hear. A plain <audio> element is media even when its track is silent.
  function isAnimatedPicture(el) {
    const tag = el.tagName ? el.tagName.toUpperCase() : '';
    // A GIF stays an animated picture even when the page gives it player
    // controls or a silent audio track to get past the audio probe.
    if (tag !== 'AUDIO' && (isGifSource(el) || isMarkedAsImage(el))) return true;
    // A streaming player is media whatever its decoded-audio probe says.
    if (isStreamingSource(el)) return false;
    if (el.controls) return false;
    if (!hasAudioTrack(el)) return tag !== 'AUDIO' || !!el.loop;
    return false;
  }
  // Streaming players are often encapsulated: custom elements keep the media in
  // an open shadow root, and pages embed players in child frames. A plain
  // document.querySelectorAll() sees neither, so the widget never detected
  // those sources (issue #88). Only walk the tree when the top document has no
  // usable media, so the common case stays a single fast query.
  function collectNestedMedia(root) {
    const found = [];
    const seen = new Set([root]);
    const walk = (scope) => {
      let all = [];
      try { all = Array.from(scope.querySelectorAll('*')); } catch (e) { return; }
      for (const el of all) {
        let shadow = null;
        try { shadow = el.shadowRoot; } catch (e) {}
        if (shadow && !seen.has(shadow)) {
          seen.add(shadow);
          try { found.push(...Array.from(shadow.querySelectorAll('video, audio'))); } catch (e) {}
          walk(shadow);
        }
        const tag = el.tagName ? el.tagName.toUpperCase() : '';
        if (tag === 'IFRAME' || tag === 'FRAME' || tag === 'OBJECT') {
          let doc = null;
          try { doc = el.contentDocument; } catch (e) {}
          if (doc && !seen.has(doc)) {
            seen.add(doc);
            try { found.push(...Array.from(doc.querySelectorAll('video, audio'))); } catch (e) {}
            walk(doc);
          }
        }
      }
    };
    walk(root);
    return found;
  }
  function findMediaElements() {
    let elements = [];
    try { elements = Array.from(document.querySelectorAll('video, audio')); } catch (e) {}
    for (const el of elements) {
      if (!isDecorative(el)) return elements;
    }
    // The top document holds only decoration (or nothing): look inside players.
    for (const el of collectNestedMedia(document)) elements.push(el);
    return elements;
  }
  // YouTube's thumbnail hover previews are real <video> elements that reuse the
  // main player's classes ('video-stream html5-main-video') inside their own
  // player (#inline-preview-player / ytdVideoPreviewPlayerContainer) or a
  // thumbnail renderer. The site starts one while the pointer is over a card
  // and stops it the moment the pointer leaves, so mistaking it for the page's
  // media made the widget open on, mirror, and pause a thumbnail instead of the
  // real player (issue #63).
  function isThumbnailPreview(el) {
    let node = el;
    for (let depth = 0; node && node.getAttribute && depth < 8; depth++, node = node.parentElement) {
      try {
        const tag = node.tagName ? node.tagName.toUpperCase() : '';
        if (tag === 'YTD-MOVING-THUMBNAIL-RENDERER' || tag === 'YTD-VIDEO-PREVIEW' || tag === 'YTD-THUMBNAIL') return true;
        if (node.id === 'inline-preview-player') return true;
        const classes = node.classList;
        if (classes && (classes.contains('ytd-thumbnail') ||
                        classes.contains('ytdVideoPreviewPlayerContainer') ||
                        classes.contains('ytdVideoPreviewPlayerContainerWrapper') ||
                        classes.contains('ytdVideoPreviewMediaContainer'))) return true;
      } catch (e) {}
    }
    return false;
  }
  // The page's real player, ignoring thumbnail hover previews that borrow its
  // classes so detection, mirroring and controls all target the same element.
  function findMainPlayer() {
    const players = findMediaElements().filter(el => {
      const classes = el.classList;
      if (!classes) return false;
      if (classes.contains('html5-main-video')) return true;
      return classes.contains('video-stream') && el.tagName && el.tagName.toUpperCase() === 'VIDEO';
    });
    for (const player of players) {
      if (!isThumbnailPreview(player)) return player;
    }
    return null;
  }
  // The page's own transport controls. A site that publishes a now-playing
  // session keeps playback state in its own player: pausing the element it
  // happens to expose stops the sound pipe without moving the site's queue
  // (Spotify's engine is a hidden encrypted element), and a player that lives
  // in a child frame has no element here at all. Pressing the control the user
  // would press keeps the queue, engine and player UI in sync, and it is the
  // only control that reaches a page whose audio engine is out of reach
  // (issue #111). The site-internal selectors come first; the label-based ones
  // are the generic fallback the previous/next control already used.
  function playerControlSelectors(action) {
    if (action === 'next') {
      return ['.ytp-next-button', '[data-testid="control-button-skip-forward"]', '[aria-label*="Next"]', '[title*="Next"]'];
    }
    if (action === 'previous') {
      return ['.ytp-prev-button', '[data-testid="control-button-skip-back"]', '[aria-label*="Previous"]', '[title*="Previous"]'];
    }
    return ['.ytp-play-button', '[data-testid="control-button-playpause"]'];
  }
  function findPlayerControl(action) {
    for (const selector of playerControlSelectors(action)) {
      let el = null;
      try { el = document.querySelector(selector); } catch (e) {}
      if (el && typeof el.click === 'function') return el;
    }
    return null;
  }
  function clickPlayerControl(action) {
    const control = findPlayerControl(action);
    if (!control) return false;
    try {
      control.click();
      return true;
    } catch (e) {
      return false;
    }
  }
  function isDecorative(el) {
    // A thumbnail's hover preview is page decoration whatever its classes say:
    // the site stops it the moment the pointer leaves the card.
    if (isThumbnailPreview(el)) return true;
    // The page's main video player is media even before its audio probe has
    // reported (just started, or muted from the site's own controls).
    const classes = el.classList;
    if (classes && (classes.contains('html5-main-video') || classes.contains('video-stream'))) return false;
    if (isAnimatedPicture(el)) return true;
    // A stream the user started stays the widget's media even after the site
    // mutes it from its own player: unmuting must still be possible.
    if (isStreamingSource(el)) return false;
    if (!isSilenced(el)) return false;
    // Muted with no audio track: a GIF-style loop or silent background ad.
    if (!hasAudioTrack(el)) return true;
    // Muted loop without controls: decorative motion, not a player.
    return !!el.loop && !el.controls;
  }
`;

function getMediaView(win) {
  const state = getWindowState(win);
  if (!state) return null;
  const ms = getMediaState(win);

  // 1. Check if this window's active tab is currently audible
  if (state.activeTabId) {
    const activeView = tabViews.get(state.activeTabId);
    if (activeView && activeView.webContents && !activeView.webContents.isDestroyed()) {
      try {
        if (activeView.webContents.isCurrentlyAudible()) {
          if (ms) ms.lastActiveMediaTabId = state.activeTabId;
          lastActiveMediaTabId = state.activeTabId;
          return { view: activeView, tabId: state.activeTabId };
        }
      } catch (e) {}
    }
  }

  // 2. Shared: any audible tab in ANY window wins (e.g. YouTube on monitor 2).
  for (const [tabId, view] of tabViews) {
    try {
      if (view && view.webContents && !view.webContents.isDestroyed() && view.webContents.isCurrentlyAudible()) {
        if (ms) ms.lastActiveMediaTabId = tabId;
        lastActiveMediaTabId = tabId;
        return { view, tabId };
      }
    } catch (e) {}
  }

  // 3. Fall back to last known shared media tab if it still exists anywhere.
  const sharedLast = lastActiveMediaTabId || (ms && ms.lastActiveMediaTabId);
  if (sharedLast && tabViews.has(sharedLast)) {
    const lastView = tabViews.get(sharedLast);
    if (lastView && lastView.webContents && !lastView.webContents.isDestroyed()) {
      return { view: lastView, tabId: sharedLast };
    }
  }
  const sharedCached = cachedMediaInfo && cachedMediaInfo.tabId;
  if (sharedCached && tabViews.has(sharedCached)) {
    const cachedView = tabViews.get(sharedCached);
    if (cachedView && cachedView.webContents && !cachedView.webContents.isDestroyed()) {
      return { view: cachedView, tabId: sharedCached };
    }
  }

  // 4. Fall back to this window's active tab only when it already has an
  // intentional media session. Probing every page would let a silent autoplay
  // ad or an inline GIF-style clip open the widget just by being on screen.
  if (state.activeTabId && mediaSessionTabIds.has(state.activeTabId)) {
    const activeView = tabViews.get(state.activeTabId);
    if (activeView && activeView.webContents && !activeView.webContents.isDestroyed()) {
      return { view: activeView, tabId: state.activeTabId };
    }
  }

  return null;
}
function getTabIdByView(targetView) {
  for (const [id, v] of tabViews) {
    if (v === targetView) return id;
  }
  return null;
}
// Embedded streaming players (Vimeo, Twitch, SoundCloud, Spotify, ...) run in
// child frames whose documents the top document cannot read when they are
// cross-origin. Probe each subframe from the main process and remember the one
// that owns the tab's media so detection, mirroring and controls all reach it
// (issue #88).
const mediaFrameByTabId = new Map();

function getMediaSubFrames(wc) {
  try {
    const main = wc.mainFrame;
    if (!main) return [];
    const frames = Array.isArray(main.framesInSubtree)
      ? main.framesInSubtree
      : (Array.isArray(main.frames) ? main.frames : []);
    return frames.filter((frame) => frame && frame !== main);
  } catch (e) {
    return [];
  }
}

function isMediaFrameAlive(frame) {
  try {
    return !!frame && (typeof frame.isDestroyed !== 'function' || !frame.isDestroyed());
  } catch (e) {
    return false;
  }
}

// Run a page-side media script in the frame that owns this tab's media, falling
// back to the top document and then every subframe. Null/undefined means "this
// frame has nothing to do with the script" (no media, nothing to restore), so
// the first real answer wins. A false answer is real: pausing a player reports
// false and must not be retried in every other frame.
async function executeMediaScript(wc, tabId, script) {
  const handled = (result) => result !== null && result !== undefined;
  const cachedFrame = mediaFrameByTabId.get(tabId);
  if (cachedFrame && isMediaFrameAlive(cachedFrame)) {
    try {
      const result = await cachedFrame.executeJavaScript(script);
      if (handled(result)) return result;
    } catch (e) {
      mediaFrameByTabId.delete(tabId);
    }
  }
  try {
    const result = await wc.executeJavaScript(script);
    if (handled(result)) {
      mediaFrameByTabId.delete(tabId);
      return result;
    }
  } catch (e) {}
  for (const frame of getMediaSubFrames(wc)) {
    if (!isMediaFrameAlive(frame)) continue;
    try {
      const result = await frame.executeJavaScript(script);
      if (handled(result)) {
        mediaFrameByTabId.set(tabId, frame);
        return result;
      }
    } catch (e) {}
  }
  return null;
}
// Global suppression: video popup shows only when NO window is actually
// displaying the playing tab. A remote placeholder (activeTabId pointing at a
// tab owned by another window) does not count — only the owner window
// displaying it counts as visible.
function isPlayingTabVisibleAnywhere(tabId) {
  if (!tabId) return false;
  for (const w of browserWindows) {
    if (!w || w.isDestroyed()) continue;
    const st = getWindowState(w);
    if (!st) continue;
    if (st.activeTabId === tabId && st.tabs.has(tabId)) return true;
  }
  return false;
}
ipcMain.handle('is-media-tab-visible', (event, { tabId }) => {
  try { return isPlayingTabVisibleAnywhere(tabId); } catch (e) { return false; }
});

ipcMain.on('control-media', async (event, { action, value }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const mediaTarget = getMediaView(win);
  if (!mediaTarget || !mediaTarget.view.webContents || mediaTarget.view.webContents.isDestroyed()) return;
  const wc = mediaTarget.view.webContents;
  const tabId = mediaTarget.tabId;

  if (action === 'play-pause') {
    executeMediaScript(wc, tabId, `
      (function() {
${PAGE_MEDIA_HELPERS}
        function findMedia() {
          const elements = findMediaElements().filter(el => !isDecorative(el));
          if (elements.length === 0) return null;
          return elements.find(el => !el.paused && (el.currentTime > 0 || isStreamingSource(el))) ||
                 findMainPlayer() ||
                 elements.find(el => el.duration > 0) ||
                 elements[0];
        }
        // A streaming service that publishes a now-playing session owns its
        // playback: press the control the user would press instead of pausing
        // an engine element the site does not follow (issue #111).
        if (hasActiveMediaSession() && clickPlayerControl('play-pause')) return 'dispatched';
        const v = findMedia();
        if (v) {
          const wasPaused = v.paused;
          try {
            if (wasPaused) { v.play(); } else { v.pause(); }
          } catch (e) {}
          if (v.paused !== wasPaused) return !v.paused;
        }
        // No element, or one that refused the toggle: the player is driven
        // somewhere this script cannot reach, so use the page's own control.
        if (clickPlayerControl('play-pause')) return 'dispatched';
        return null;
      })()
    `).then(async (result) => {
      if (typeof result === 'boolean') {
        await updateCachedMediaInfo(wc, tabId, result, win);
        broadcastMediaState({ tabId, state: result ? 'playing' : 'paused', mediaInfo: cachedMediaInfo });
        return;
      }
      // A player that only exposes a Media Session has no element to pause:
      // its audio engine is WebAudio, a hidden player library, or a frame the
      // page script cannot reach. The page's own control was already pressed
      // when there was one; otherwise route the control through the media-key
      // path next/previous already use. Either way the player answers a moment
      // later, so re-read the session state (#105, #111).
      if (result !== 'dispatched') {
        if (!wc || wc.isDestroyed()) return;
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'MediaPlayPause' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'MediaPlayPause' });
      }
      setTimeout(async () => {
        if (!wc || wc.isDestroyed()) return;
        await updateCachedMediaInfo(wc, tabId, undefined, win);
        const stillPlaying = !!(cachedMediaInfo && cachedMediaInfo.tabId === tabId && cachedMediaInfo.playing);
        broadcastMediaState({ tabId, state: stillPlaying ? 'playing' : 'paused', mediaInfo: cachedMediaInfo });
      }, 250);
    }).catch(() => {});
  } else if (action === 'next') {
    // The page's own control moves the queue that the site actually plays;
    // streaming services (Spotify) never react to the media key. Only fall back
    // to the key when no control was reachable, so a click is not doubled.
    executeMediaScript(wc, tabId, `
      (function() {
${PAGE_MEDIA_HELPERS}
        return clickPlayerControl('next') ? true : null;
      })()
    `).then((clicked) => {
      if (clicked || !wc || wc.isDestroyed()) return;
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'MediaNextTrack' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'MediaNextTrack' });
    }).catch(() => {});
  } else if (action === 'previous') {
    executeMediaScript(wc, tabId, `
      (function() {
${PAGE_MEDIA_HELPERS}
        return clickPlayerControl('previous') ? true : null;
      })()
    `).then((clicked) => {
      if (clicked || !wc || wc.isDestroyed()) return;
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'MediaPreviousTrack' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'MediaPreviousTrack' });
    }).catch(() => {});
  } else if (action === 'volume' || action === 'set-volume') {
    const isAbsolute = (action === 'set-volume');
    const change = typeof value === 'number' ? value : 0.05;
    executeMediaScript(wc, tabId, `
      (function() {
${PAGE_MEDIA_HELPERS}
        function findMedia() {
          const elements = findMediaElements().filter(el => !isDecorative(el));
          if (elements.length === 0) return null;
          return elements.find(el => !el.paused && (el.currentTime > 0 || isStreamingSource(el))) ||
                 findMainPlayer() ||
                 elements.find(el => el.duration > 0) ||
                 elements[0];
        }
        const v = findMedia();
        if (v) {
          let targetVol;
          if (${isAbsolute}) {
            targetVol = Math.max(0, Math.min(1, Math.round((${change}) * 100) / 100));
          } else {
            targetVol = Math.max(0, Math.min(1, Math.round((v.volume + (${change})) * 100) / 100));
          }
          v.volume = targetVol;
          if (v.volume > 0 && v.muted) {
            v.muted = false;
          }
          return { volume: v.volume, muted: v.muted };
        }
        return null;
      })()
    `).then(res => {
      if (res) {
        if (cachedMediaInfo) {
          cachedMediaInfo.volume = res.volume;
          cachedMediaInfo.muted = res.muted;
          syncMediaStateToWindows();
        }
        if (res.muted === false && wc.isAudioMuted()) {
          wc.setAudioMuted(false);
        }
        for (const w of browserWindows) {
          try { if (w && !w.isDestroyed()) w.webContents.send('media-volume-updated', res); } catch (e) {}
        }
      }
    }).catch(() => {});
  } else if (action === 'toggle-mute') {
    // Mute the tab's audio output rather than the <video>/<audio> element.
    // An element-level mute looks identical to an autoplay ad or GIF-style clip
    // to page-side media detection, which would close the widget (and take the
    // unmute button with it) the moment the user muted from here.
    const isMuted = !wc.isAudioMuted();
    wc.setAudioMuted(isMuted);
    let volume = 1;
    if (cachedMediaInfo && cachedMediaInfo.tabId === tabId) {
      cachedMediaInfo.muted = isMuted;
      if (typeof cachedMediaInfo.volume === 'number') volume = cachedMediaInfo.volume;
      syncMediaStateToWindows();
    }
    for (const w of browserWindows) {
      try { if (w && !w.isDestroyed()) w.webContents.send('media-volume-updated', { muted: isMuted, volume }); } catch (e) {}
    }
  }
});

const themeColorCache = new Map();

// Favicon contrast probes. The chrome renderer cannot read pixels from a
// cross-origin favicon image, so it asks for the bytes and measures them in a
// canvas. Chromium's HTTP cache usually serves the favicon the page already
// loaded, so this rarely costs a network round trip.
const faviconImageCache = new Map();
const FAVICON_IMAGE_CACHE_LIMIT = 250;
const FAVICON_IMAGE_TIMEOUT_MS = 6000;

function loadFaviconImageDataUrl(url) {
  if (!faviconContrast.isAnalyzableFaviconUrl(url)) return Promise.resolve(null);
  // A favicon declared inline is already readable and needs no fetch.
  if (/^data:image\//i.test(url)) return Promise.resolve(url);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FAVICON_IMAGE_TIMEOUT_MS);
  return session.defaultSession.fetch(url, {
    signal: controller.signal,
    headers: { Accept: 'image/*,*/*;q=0.8' }
  }).then((response) => {
    if (!response || !response.ok) return null;
    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > faviconContrast.FAVICON_IMAGE_MAX_BYTES) {
      return null;
    }
    return response.arrayBuffer().then((buffer) => {
      const bytes = Buffer.from(buffer);
      if (!bytes.length || bytes.length > faviconContrast.FAVICON_IMAGE_MAX_BYTES) return null;
      return faviconContrast.buildFaviconDataUrl(
        bytes.toString('base64'),
        response.headers.get('content-type')
      );
    });
  }).catch(() => null).finally(() => clearTimeout(timer));
}

ipcMain.handle('load-favicon-image', (event, faviconUrl) => {
  const url = typeof faviconUrl === 'string' ? faviconUrl : '';
  if (!url) return null;
  if (faviconImageCache.has(url)) return faviconImageCache.get(url);

  const probe = loadFaviconImageDataUrl(url);
  if (faviconImageCache.size >= FAVICON_IMAGE_CACHE_LIMIT) {
    const oldest = faviconImageCache.keys().next().value;
    if (oldest !== undefined) faviconImageCache.delete(oldest);
  }
  faviconImageCache.set(url, probe);
  return probe;
});

ipcMain.handle('get-active-media-info', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return null;
  const ms = getMediaState(win);
  const mediaTarget = getMediaView(win);
  if (mediaTarget && mediaTarget.view && mediaTarget.view.webContents && !mediaTarget.view.webContents.isDestroyed()) {
    await updateCachedMediaInfo(mediaTarget.view.webContents, mediaTarget.tabId, undefined, win);
  } else if (!cachedMediaInfo) {
    if (ms) ms.cachedMediaInfo = null;
  }
  // Shared: only discard when the tab is gone everywhere, not just in this window.
  if (cachedMediaInfo && cachedMediaInfo.tabId && !tabViews.has(cachedMediaInfo.tabId)) {
    cachedMediaInfo = null;
    syncMediaStateToWindows();
  }
  return cachedMediaInfo;
});

ipcMain.handle('get-os-window-focused', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  try {
    const focused = win ? win.isFocused() : true;
    return { focused, appFocused: focused || isAnyBrowserWindowFocused() };
  } catch (e) {
    return { focused: true, appFocused: true };
  }
});

// Streaming services can publish what is playing through the Media Session API
// while their audio engine stays out of reach: a hidden <audio> built by their
// player library, WebAudio output, a DRM/MSE element with no decoded audio
// bytes, or a cross-origin child frame the top document cannot read. The
// now-playing metadata is the same signal the OS media controls use, so it is
// the last-resort detection path (issue #105).
async function readMediaSessionInfo(wc, tabId) {
  if (!wc || wc.isDestroyed()) return null;
  try {
    return await executeMediaScript(wc, tabId, `
      (function() {
${PAGE_MEDIA_HELPERS}
        if (!hasActiveMediaSession()) return null;
        const session = navigator.mediaSession;
        const metadata = session.metadata;
        const arts = metadata.artwork;
        return {
          playing: session.playbackState !== 'paused',
          title: (metadata.title || '').trim(),
          artist: (metadata.artist || '').trim(),
          artwork: (arts && arts.length > 0) ? arts[arts.length - 1].src : null,
          volume: 1,
          muted: false,
          hasVideo: false,
          streaming: false,
          mediaSessionOnly: true
        };
      })()
    `);
  } catch (e) {
    return null;
  }
}

// `options.probeOnly` inspects the page without publishing the result to the
// shared widget state. The start-of-playback probe uses it so a muted
// progressive ad or GIF leaves no cached info behind that the widget could
// later pick up as decoration (issues #14 and #88).
async function updateCachedMediaInfo(wc, tabId, isPlaying, winHint, options) {
  const commit = !(options && options.probeOnly);
  if (!wc || wc.isDestroyed()) return null;
  try {
    const info = await executeMediaScript(wc, tabId, `
      (function() {
${PAGE_MEDIA_HELPERS}

        function findMedia() {
          const elements = findMediaElements().filter(el => !isDecorative(el));
          if (elements.length === 0) return null;

          // Audible media always counts. A muted streaming player counts too:
          // autoplay policy and the site's own volume control start live and
          // embedded players silently, and the widget is the unmute path. A
          // muted progressive clip stays an autoplay ad or GIF (issue #14).
          const reportable = (el) => !isSilenced(el) || isStreamingSource(el);

          // 1. Actively playing element
          const playing = elements.find(el => !el.paused && !el.ended && (el.currentTime > 0 || isStreamingSource(el)) && reportable(el));
          if (playing) return playing;

          // 2. Main video player (e.g. YouTube, Twitch) if actively playing or with watch progress.
          //    Keeps the widget when the user muted the main player from its own controls.
          const mainVideo = findMainPlayer();
          if (mainVideo && (!mainVideo.paused || mainVideo.currentTime > 0) && !mainVideo.ended) return mainVideo;

          // 3. Paused media with progress the user watched (never a muted silent ad)
          const pausedWithProgress = elements.find(el => el.paused && el.currentTime > 0 && !el.ended && reportable(el));
          if (pausedWithProgress) return pausedWithProgress;

          // 4. Check if MediaSession has active metadata indicating media interaction with playing/interacted element
          if (navigator.mediaSession && navigator.mediaSession.metadata && (navigator.mediaSession.metadata.title || navigator.mediaSession.metadata.artist)) {
            const activeEl = elements.find(el => !el.paused || el.currentTime > 0);
            if (activeEl) return activeEl;
          }

          // Do NOT return stagnant/unplayed video/audio elements (e.g. ad snippets, hover previews, tracking elements on eBay)
          return null;
        }

        const v = findMedia();
        if (!v) return null;

        let artwork = null;
        if (navigator.mediaSession && navigator.mediaSession.metadata && navigator.mediaSession.metadata.artwork) {
          const arts = navigator.mediaSession.metadata.artwork;
          if (arts && arts.length > 0) artwork = arts[arts.length - 1].src;
        }
        if (!artwork && v.poster) artwork = v.poster;
        // Only search DOM for cover/artwork if mediaSession/poster isn't present AND it's a dedicated media player element
        if (!artwork && (findMainPlayer() || (v.tagName && v.tagName.toUpperCase() === 'AUDIO'))) {
          const img = document.querySelector('.ytd-thumbnail img, meta[property="og:image"]');
          if (img) artwork = img.src || (img.content ? img.content : null);
        }
        let title = '';
        let artist = '';
        if (navigator.mediaSession && navigator.mediaSession.metadata) {
          title = navigator.mediaSession.metadata.title || '';
          artist = navigator.mediaSession.metadata.artist || '';
        }
        if (!title) {
          const titleEl = document.querySelector('h1.ytd-watch-metadata, .ytp-title-link, [class*="video-title"]');
          if (titleEl) title = titleEl.textContent || titleEl.innerText || '';
        }

        const isVideo = (v.tagName && v.tagName.toUpperCase() === 'VIDEO');
        const hasVideo = isVideo && (v.videoWidth > 0 && v.videoHeight > 0) && (!v.paused || v.currentTime > 0);

        // The element's paused flag is the truth only while the site does not
        // publish a now-playing session. A streaming player keeps the state in
        // its own player and merely pipes audio through an engine element it
        // never pauses (Spotify's hidden encrypted <video>), so reading the
        // element alone left the widget on the pause icon after the site was
        // paused (issue #116). The session state is the one the OS media
        // controls act on, so it wins for a streaming engine. A progressive
        // <video>/<audio> is the sound source itself: pausing it is heard, so
        // its own flag stays authoritative even on a page with a session.
        let playing = !v.paused;
        if (isStreamingSource(v) && hasActiveMediaSession()) {
          const sessionState = navigator.mediaSession.playbackState;
          if (sessionState === 'playing' || sessionState === 'paused') {
            playing = (sessionState === 'playing');
          }
        }

        return {
          playing: playing,
          title: (title || '').trim(),
          artist: (artist || '').trim(),
          artwork: artwork,
          volume: typeof v.volume === 'number' ? v.volume : 1,
          muted: !!(v.muted),
          hasVideo: !!hasVideo,
          streaming: !!isStreamingSource(v)
        };
      })()
    `);
    let playerInfo = info;
    if (!playerInfo) {
      // Only trust metadata for a tab that is producing sound or already had a
      // playback session the user started: an autoplay ad or GIF page that
      // happens to publish stale metadata must not open the widget (#105).
      const audibleNow = typeof wc.isCurrentlyAudible === 'function' && wc.isCurrentlyAudible();
      const sessionOwned = mediaSessionTabIds.has(tabId) || audibleNow;
      if (sessionOwned) playerInfo = await readMediaSessionInfo(wc, tabId);
    }
    const ownerWin = winHint || getWindowByTabId(tabId);
    const ms = ownerWin ? getMediaState(ownerWin) : null;
    if (playerInfo) {
      playerInfo.tabId = tabId;
      playerInfo.playing = (typeof isPlaying === 'boolean') ? isPlaying : playerInfo.playing;
      if (wc.isAudioMuted()) {
        playerInfo.muted = true;
      }
      if (!commit) return playerInfo;
      // Shared: every window mirrors the same cached info.
      cachedMediaInfo = playerInfo;
      lastActiveMediaTabId = tabId;
      if (ms) {
        ms.cachedMediaInfo = playerInfo;
        ms.lastActiveMediaTabId = tabId;
      }
      syncMediaStateToWindows();
    } else {
      if (!commit) return null;
      if (ms && ms.cachedMediaInfo && ms.cachedMediaInfo.tabId === tabId) {
        ms.cachedMediaInfo = null;
      }
      if (cachedMediaInfo && cachedMediaInfo.tabId === tabId) {
        cachedMediaInfo = null;
        syncMediaStateToWindows();
      }
    }
    return playerInfo;
  } catch (e) { return null; }
}

function restoreTabVideoDisplay(targetTabId) {
  if (!targetTabId) return;
  const view = tabViews.get(targetTabId);
  if (!view || !view.webContents || view.webContents.isDestroyed()) return;

  try {
    setViewBackgroundThrottled(view, false);
    if (typeof view.webContents.invalidate === 'function') {
      view.webContents.invalidate();
    }
    executeMediaScript(view.webContents, targetTabId, `
      (function() {
        try {
          if (window.__naptureCanvas) {
            try {
              window.__naptureCanvas.width = 1;
              window.__naptureCanvas.height = 1;
            } catch(e) {}
            window.__naptureCanvas = null;
            window.__naptureCtx = null;
          }
          const vids = Array.from(document.querySelectorAll('video'));
          for (const v of vids) {
            if (v) {
              const prevTransform = v.style.transform;
              v.style.transform = (prevTransform ? prevTransform + ' ' : '') + 'translateZ(0)';
              requestAnimationFrame(() => {
                try {
                  v.style.transform = prevTransform;
                } catch(e) {}
              });
              if (!v.paused) {
                try {
                  v.dispatchEvent(new Event('timeupdate'));
                  v.dispatchEvent(new Event('playing'));
                } catch(e) {}
              }
            }
          }
          const ytp = document.querySelector('#movie_player, .html5-video-player');
          if (ytp) {
            if (typeof ytp.wakeUpControls === 'function') {
              try { ytp.wakeUpControls(); } catch(e) {}
            }
            if (typeof ytp.setInternalSize === 'function') {
              try { ytp.setInternalSize(); } catch(e) {}
            }
          }
          window.dispatchEvent(new Event('resize'));
        } catch(e) {}
      })()
    `).catch(() => {});
  } catch(e) {}
}

function stopMediaVideoStream(tabId, winHint) {
  if (winHint && !winHint.isDestroyed()) {
    const ms = getMediaState(winHint);
    const targetTabId = tabId || ms.activeStreamingTabId;
    // Only restore the page when this window was actually mirroring a video.
    // Renderers report a stop on every media-info refresh, and restoring the
    // page runs its recovery hooks (the YouTube wakeUpControls call and a
    // repaint nudge), which flashed the player UI of a video that was simply
    // playing in another window (issue #58).
    const wasStreaming = !!ms.videoStreamInterval || !!ms.activeStreamingTabId;
    if (ms.videoStreamInterval) {
      clearInterval(ms.videoStreamInterval);
      ms.videoStreamInterval = null;
    }
    ms.activeStreamingTabId = null;
    if (!tabId) {
      activeStreamingTabId = null;
      videoStreamInterval = null;
    } else if (activeStreamingTabId === tabId) {
      activeStreamingTabId = null;
      videoStreamInterval = null;
    }
    if (wasStreaming && targetTabId) restoreTabVideoDisplay(targetTabId);
    return;
  }
  // No window hint: stop matching stream in every window (tab may have moved).
  let stoppedTab = tabId;
  let didStop = false;
  for (const w of browserWindows) {
    if (!w || w.isDestroyed()) continue;
    const ms = getMediaState(w);
    if (!tabId || ms.activeStreamingTabId === tabId) {
      if (ms.videoStreamInterval) {
        clearInterval(ms.videoStreamInterval);
        ms.videoStreamInterval = null;
        didStop = true;
      }
      if (ms.activeStreamingTabId) {
        didStop = true;
        if (!stoppedTab) stoppedTab = ms.activeStreamingTabId;
      }
      ms.activeStreamingTabId = null;
    }
  }
  if (videoStreamInterval) {
    try { clearInterval(videoStreamInterval); } catch (e) {}
    videoStreamInterval = null;
    didStop = true;
  }
  activeStreamingTabId = null;
  if (didStop && stoppedTab) restoreTabVideoDisplay(stoppedTab);
}

function startMediaVideoStream(win, tabId) {
  if (!tabId || !win || win.isDestroyed()) return;
  const state = getWindowState(win);
  const ms = getMediaState(win);
  if (state && state.activeTabId === tabId) {
    stopMediaVideoStream(tabId, win);
    return;
  }
  if (ms.activeStreamingTabId === tabId && ms.videoStreamInterval) return;

  stopMediaVideoStream(undefined, win);
  ms.activeStreamingTabId = tabId;
  activeStreamingTabId = tabId;

  const view = tabViews.get(tabId);
  if (view && view.webContents && !view.webContents.isDestroyed()) {
    setViewBackgroundThrottled(view, false);
  }

  let isCapturing = false;
  ms.videoStreamInterval = setInterval(async () => {
    const currentState = win && !win.isDestroyed() ? getWindowState(win) : null;
    const curMs = win && !win.isDestroyed() ? getMediaState(win) : null;
    const curStreaming = curMs ? curMs.activeStreamingTabId : null;
    if (curStreaming !== tabId || win.isDestroyed() || (currentState && currentState.activeTabId === tabId)) {
      stopMediaVideoStream(tabId, win);
      return;
    }

    if (isCapturing) return;
    isCapturing = true;

    try {
      const vView = tabViews.get(tabId);
      if (!vView || !vView.webContents || vView.webContents.isDestroyed()) {
        stopMediaVideoStream(tabId, win);
        return;
      }

      const wc = vView.webContents;
      const res = await executeMediaScript(wc, tabId, `
        (function() {
${PAGE_MEDIA_HELPERS}
          // Mirror only the media the widget reported, never an autoplaying
          // GIF or profile animation that happens to sit earlier in the DOM.
          function findVideo() {
            const vids = findMediaElements()
              .filter(el => el.tagName && el.tagName.toUpperCase() === 'VIDEO')
              .filter(v => !isDecorative(v));
            if (vids.length === 0) return null;
            // Prefer actively playing video
            const playing = vids.find(v => !v.paused && !v.ended && (v.currentTime > 0 || isStreamingSource(v)));
            if (playing) return playing;
            // Main video classes if playing or with progress
            const main = findMainPlayer();
            if (main && (!main.paused || main.currentTime > 0) && !main.ended) return main;
            // Largest video with progress or actively playing
            const withProgress = vids.filter(v => (v.videoWidth || v.clientWidth) > 0 && (!v.paused || v.currentTime > 0) && !v.ended);
            if (withProgress.length > 0) {
              withProgress.sort((a, b) => ((b.videoWidth || b.clientWidth) * (b.videoHeight || b.clientHeight)) - ((a.videoWidth || a.clientWidth) * (a.videoHeight || a.clientHeight)));
              return withProgress[0];
            }
            return null;
          }

          const v = findVideo();
          if (!v) return null;

          if (!window.__naptureCanvas) {
            window.__naptureCanvas = document.createElement('canvas');
            window.__naptureCtx = window.__naptureCanvas.getContext('2d', { willReadFrequently: true, alpha: false });
          }

          const canvas = window.__naptureCanvas;
          const ctx = window.__naptureCtx;
          const vw = v.videoWidth || v.clientWidth || 320;
          const vh = v.videoHeight || v.clientHeight || 180;
          // Keep the source aspect ratio so the sidebar can fit the video
          // without introducing letterbox bars of its own.
          const scale = Math.min(320 / vw, 240 / vh);
          const targetW = Math.max(1, Math.round(vw * scale));
          const targetH = Math.max(1, Math.round(vh * scale));

          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          try {
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            return { frame: canvas.toDataURL('image/jpeg', 0.65), width: vw, height: vh };
          } catch(err) {
            const rect = v.getBoundingClientRect();
            return {
              useCapturePage: true,
              width: vw,
              height: vh,
              rect: {
                x: Math.max(0, Math.round(rect.left)),
                y: Math.max(0, Math.round(rect.top)),
                width: Math.max(1, Math.round(rect.width)),
                height: Math.max(1, Math.round(rect.height))
              }
            };
          }
        })()
      `);

      const stillStreaming = win && !win.isDestroyed() && getMediaState(win).activeStreamingTabId === tabId;
      if (res && stillStreaming && !win.isDestroyed()) {
        if (res.frame) {
          win.webContents.send('media-video-frame', { tabId, frame: res.frame, width: res.width, height: res.height });
        } else if (res.useCapturePage && res.rect) {
          const image = await wc.capturePage(res.rect);
          if (image && !image.isEmpty() && getMediaState(win).activeStreamingTabId === tabId && !win.isDestroyed()) {
            const sourceW = res.width || res.rect.width || 320;
            const sourceH = res.height || res.rect.height || 180;
            const scale = Math.min(320 / sourceW, 240 / sourceH);
            const resized = image.resize({
              width: Math.max(1, Math.round(sourceW * scale)),
              height: Math.max(1, Math.round(sourceH * scale)),
              quality: 'good'
            });
            win.webContents.send('media-video-frame', {
              tabId,
              frame: resized.toDataURL(),
              width: sourceW,
              height: sourceH
            });
          }
        }
      }
    } catch(err) {
      // Ignore individual frame errors
    } finally {
      isCapturing = false;
    }
  }, 40);
}

ipcMain.on('start-media-video-stream', (event, { tabId }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && tabId) {
    startMediaVideoStream(win, tabId);
  }
});

ipcMain.on('stop-media-video-stream', (event, { tabId }) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  stopMediaVideoStream(tabId, w || undefined);
});

ipcMain.on('switch-tab', (event, { tabId, url }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (win && !win.isDestroyed()) {
    hideContextMenu(win);
    hideOmnibarPopup(win);
    hideExtensionPopup(win);
    if (state && state.isPageColorPickerVisible) hidePageColorPicker(win, state);
  }
  if (!win || !state) return;
  if (!getMainWindow()) return;

  // Remote tab: owned by another window. Park the current view so the
  // renderer's blurred overlay is visible, and track the remote id without
  // stealing the WebContentsView.
  if (!state.tabs.has(tabId)) {
    let remoteOwner = null;
    for (const w of browserWindows) {
      if (w === win || w.isDestroyed()) continue;
      const st = getWindowState(w);
      if (st && st.tabs.has(tabId)) { remoteOwner = w; break; }
    }
    if (remoteOwner) {
      try {
        const prevId = state.activeTabId;
        // Only park a view this window actually owns. A remote placeholder id
        // resolves to the *other* window's live WebContentsView.
        if (prevId && state.tabs.has(prevId)) {
          const prevView = tabViews.get(prevId);
          if (prevView && prevView.webContents && !prevView.webContents.isDestroyed()) {
            try {
              const b = typeof prevView.getBounds === 'function' ? prevView.getBounds() : null;
              const w0 = (b && b.width > 0) ? b.width : 800;
              const h0 = (b && b.height > 0) ? b.height : 600;
              prevView.setBounds({ x: -10000, y: -10000, width: w0, height: h0 });
              if (win.contentView && win.contentView.children.includes(prevView)) {
                try { win.contentView.removeChildView(prevView); } catch (e) {}
              }
            } catch (e) {}
          }
        }
      } catch (e) {}
      state.activeTabId = tabId;
      try { win.webContents.send('tab-remote-focus', { tabId }); } catch (e) {}
      try { if (cachedMediaInfo) broadcastMediaState({ tabId: cachedMediaInfo.tabId, state: cachedMediaInfo.playing ? 'playing' : 'paused', mediaInfo: cachedMediaInfo }); } catch (e) {}
      return;
    }
  }

  // Ownership mismatch (a close raced with a switch): if this window has no
  // record of the tab, adopt it only when a live view still exists. A truly
  // stale id must not leave the window with an active tab that can never render.
  if (!state.tabs.has(tabId)) {
    if (!tabViews.has(tabId)) return;
    state.tabs.add(tabId);
  }

  // Activating a slept tab hydrates it below from its archive (or URL).
  state.sleptTabs.delete(tabId);
  state.sleepingTabInfo.delete(tabId);

  // Stop video stream immediately when switching to the streaming tab to return video to the page
  stopMediaVideoStream(tabId, win);

  // Track MRU
  const mruIndex = state.mruTabs.indexOf(tabId);
  if (mruIndex > -1) state.mruTabs.splice(mruIndex, 1);
  state.mruTabs.unshift(tabId);

  // Only the previously active view needs to be parked offscreen. Every other
  // background view is already offscreen, so tab switching stays O(1) rather
  // than issuing two native calls for every open tab.
  const previousActiveId = state.activeTabId;
  // Skip remote placeholders: their id maps to the owner window's view, and
  // parking it here hid the page in the other window until it was refocused.
  if (previousActiveId && previousActiveId !== tabId && state.tabs.has(previousActiveId)) {
    const previousView = tabViews.get(previousActiveId);
    if (previousView && previousView.webContents && !previousView.webContents.isDestroyed()) {
      // The user was just using this tab; its idle clock starts now.
      previousView._lastActiveAt = Date.now();
      try {
        const b = typeof previousView.getBounds === 'function' ? previousView.getBounds() : null;
        const w = (b && b.width > 0) ? b.width : 800;
        const h = (b && b.height > 0) ? b.height : 600;
        previousView.setBounds({ x: -10000, y: -10000, width: w, height: h });
      } catch (e) {}
    }
  }

  state.tabs.forEach(tId => {
    if (tId === tabId) return;
    const otherView = tabViews.get(tId);
    if (!otherView || !otherView.webContents || otherView.webContents.isDestroyed()) return;
    // Already-throttled tabs cannot be playing media; only the previous active
    // tab and media tabs are still unthrottled at this point, so the native
    // isCurrentlyAudible() probe is limited to those.
    try { const _swMs = getMediaState(win); if (otherView._backgroundThrottled === true && _swMs && _swMs.activeStreamingTabId !== tId && activeStreamingTabId !== tId) return; } catch (e) { if (otherView._backgroundThrottled === true && activeStreamingTabId !== tId) return; }
    const isAudible = typeof otherView.webContents.isCurrentlyAudible === 'function' && otherView.webContents.isCurrentlyAudible();
    let isStreaming = (activeStreamingTabId === tId);
    try { const _swMs2 = getMediaState(win); if (_swMs2 && _swMs2.activeStreamingTabId === tId) isStreaming = true; } catch (e) {}
    setViewBackgroundThrottled(otherView, !(isAudible || isStreaming));
  });

  state.activeTabId = tabId;
  state.lastViewportBounds = null;
  let newActiveView = getActiveView(win);

  // Recreate discarded or destroyed view in the tab's own container session.
  if (!newActiveView) {
    const tabContainerId = getTabContainerId(tabId);
    newActiveView = getPooledView(tabContainerId);
    setTimeout(() => replenishViewPool(tabContainerId), 500);
    const isInternalUrl = !url || isWelcomeUrl(url) || url.startsWith('napture://') || url.startsWith('ne://') || url.startsWith('about:');
    if (isInternalUrl) {
      newActiveView.setBackgroundColor('#00000000');
    } else {
      newActiveView.setBackgroundColor('#ffffff');
    }
    tabViews.set(tabId, newActiveView);
    // A restored tab hydrates its first document below; present the view first
    // so streaming pages initialize while visible (issue #60).
    presentTabView(win, state, tabId, newActiveView);
    setupTabView(newActiveView, tabId, win);

    const targetUrl = (url && url !== 'about:blank') ? url : 'napture://welcome';
    if (fs.existsSync(path.join(getArchivePath(), `${tabId}.json`))) {
      rehydrateArchivedTab(newActiveView, tabId, targetUrl);
    } else {
      newActiveView.webContents.once('did-finish-load', () => {
          newActiveView.webContents.executeJavaScript(`if (typeof window.__naptureResume === "function") window.__naptureResume("${tabId}");`).catch(()=>{});
      });
      newActiveView.webContents.loadURL(targetUrl);
    }
  } else if (newActiveView && newActiveView.webContents) {
    // Resume frozen view
    try {
      setViewBackgroundThrottled(newActiveView, false);
      newActiveView.webContents.setAudioMuted(false);
      const isCrashed = typeof newActiveView.webContents.isCrashed === 'function' ? newActiveView.webContents.isCrashed() : false;
      const currentUrl = newActiveView.webContents.getURL();
      if (isCrashed || !currentUrl || currentUrl === 'about:blank') {
        const targetUrl = (url && url !== 'about:blank') ? url : 'napture://welcome';
        newActiveView.webContents.loadURL(targetUrl).catch(() => {});
      }
    } catch(e) {}
  }

  if (newActiveView && newActiveView.webContents && !newActiveView.webContents.isDestroyed()) {
    newActiveView._isWarmingUp = false;
    newActiveView._lastActiveAt = Date.now();
    // Authoritative loading state for the tab that just became active. An
    // earlier start/stop pair may have been missed or routed to another window,
    // so re-sync here instead of trusting a stale `isLoading` flag.
    try {
      win.webContents.send('tab-loading-state', { tabId, isLoading: !!newActiveView.webContents.isLoading() });
    } catch (e) {}
    if (typeof newActiveView.setVisible === 'function') {
      newActiveView.setVisible(true);
    }
    setViewBackgroundThrottled(newActiveView, false);
    // Also report the tab's own level: the navigation payload only arrives once
    // the view has a URL, and a welcome tab still needs the badge reset.
    notifyZoomChanged(win, newActiveView, tabId);
    hideSuggestionsView(win);

    // Apply valid viewport bounds BEFORE mounting to contentView so Chromium initializes with correct dimensions
    resizeActiveView(win, true, true);
    restoreTabVideoDisplay(tabId);

    if (win.contentView) {
      if (!win.contentView.children.includes(newActiveView)) {
        // Keep page content below the renderer-owned browser chrome and its HTML popups.
        win.contentView.addChildView(newActiveView, 0);
      } else {
        // Re-add at the bottom of the z-order without detaching the frame sink.
        win.contentView.addChildView(newActiveView, 0);
      }
      // Re-append active popups to ensure they render on top of tab view
      if (state.suggestionsView && win.contentView.children.includes(state.suggestionsView)) {
        win.contentView.removeChildView(state.suggestionsView);
        win.contentView.addChildView(state.suggestionsView);
      }
      if (state.contextMenuView && win.contentView.children.includes(state.contextMenuView)) {
        win.contentView.addChildView(state.contextMenuView);
      }
      if (state.omnibarPopupView && win.contentView.children.includes(state.omnibarPopupView)) {
        win.contentView.addChildView(state.omnibarPopupView);
      }
    }
    resizeActiveView(win, true, true);
    // If live bounds yielded empty width/height (e.g. window minimized or race condition), enforce fallback minimum layout
    try {
      const currentBounds = typeof newActiveView.getBounds === 'function' ? newActiveView.getBounds() : null;
      if (currentBounds && (currentBounds.width <= 0 || currentBounds.height <= 0)) {
        const { width: winW, height: winH } = win.getContentBounds();
        const fallbackX = Number.isFinite(state.sidebarWidth) ? state.sidebarWidth : 240;
        const fallbackW = Math.max(100, winW - fallbackX - 12);
        const fallbackH = Math.max(100, winH - 48 - 4 - 12);
        if (typeof newActiveView.setBorderRadius === 'function') {
          try { newActiveView.setBorderRadius(state.isHtmlFullscreen ? 0 : 12); } catch (e) {}
        }
        newActiveView.setBounds({ x: fallbackX, y: 52, width: fallbackW - 1, height: fallbackH });
        newActiveView.setBounds({ x: fallbackX, y: 52, width: fallbackW, height: fallbackH });
      }
    } catch (e) {}
    newActiveView.webContents.focus();

    // Trigger resume script and repaint nudge after remounting and un-throttling
    try {
      newActiveView.webContents.executeJavaScript(`
        if (typeof window.__naptureResume === "function") window.__naptureResume("${tabId}");
        if (document.body) {
          const oldOp = document.body.style.opacity;
          document.body.style.opacity = '0.9999';
          requestAnimationFrame(() => {
            document.body.style.opacity = oldOp;
          });
        }
        document.querySelectorAll("video").forEach(v => {
          if (!v.paused) {
            v.dispatchEvent(new Event("timeupdate"));
          }
        });
      `).catch(()=>{});
    } catch(e) {}

    if (typeof newActiveView.webContents.invalidate === 'function') {
      try { newActiveView.webContents.invalidate(); } catch(e) {}
    }

    // Schedule secondary delayed resize tick and invalidate call to force Chromium compositor surface repaints
    setTimeout(() => {
      if (!win.isDestroyed() && state.activeTabId === tabId) {
        resizeActiveView(win, true);
        if (newActiveView && newActiveView.webContents && !newActiveView.webContents.isDestroyed()) {
          if (typeof newActiveView.webContents.invalidate === 'function') {
            try { newActiveView.webContents.invalidate(); } catch(e) {}
          }
        }
      }
    }, 50);

    // Scrollbar styling is injected once per document by setupTabView. Do not
    // insert another stylesheet on every switch; that forced a full style
    // recalc and accumulated duplicate CSS in long-lived pages.
    injectRoundingElements(newActiveView.webContents);

    // Sync the switched view's URL/history state to the address bar
    const viewUrl = newActiveView.webContents.getURL();
    const effectiveNavUrl = (viewUrl && viewUrl !== 'about:blank') ? viewUrl : ((url && url !== 'about:blank') ? url : '');
    if (effectiveNavUrl) {
      win.webContents.send('tab-navigated', {
        tabId,
        url: effectiveNavUrl,
        title: newActiveView.webContents.getTitle() || 'New Tab',
        canGoBack: newActiveView.webContents.navigationHistory ? newActiveView.webContents.navigationHistory.canGoBack() : false,
        canGoForward: newActiveView.webContents.navigationHistory ? newActiveView.webContents.navigationHistory.canGoForward() : false,
        zoomPercent: zoomPercentFor(newActiveView)
      });
    }
  }
  // Re-apply this tab's own dynamic-background tone. Without this, switching to
  // a tab that was moved here (or adding one) left the previous tab's tint in
  // place until the page happened to navigate again.
  applyStoredThemeColorToWindow(win, tabId);

  // Tab visibility changed: re-evaluate the global video-popup suppression
  // (popup shows only when NO window is displaying the playing tab).
  try { if (cachedMediaInfo) broadcastMediaState({ tabId: cachedMediaInfo.tabId, state: cachedMediaInfo.playing ? 'playing' : 'paused', mediaInfo: cachedMediaInfo }); } catch (e) {}
});

// Frameless Window Control Handlers
ipcMain.on('window-minimize', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) {
    win.minimize();
  }
});

ipcMain.on('window-maximize', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) {
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
  }
});

ipcMain.on('window-close', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) {
    win.close();
  }
});

ipcMain.on('resize-view-contents', (event, bounds) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state) return;
  if (!bounds || typeof bounds !== 'object') return;
  if (bounds.width <= 0 || bounds.height <= 0) return;
  state.lastViewportBounds = bounds;
  // Keep the sidebar offset around: it is the fallback used after tab switches
  // (which deliberately drop the cached viewport bounds).
  if (Number.isFinite(bounds.x)) state.sidebarWidth = Math.round(bounds.x);
  resizeActiveView(win);
  if (state.isPageColorPickerVisible && state.pageColorPickerView) {
    const activeView = getActiveView(win);
    if (activeView) {
      try { state.pageColorPickerView.setBounds(activeView.getBounds()); } catch (e) {}
    }
  }
  if (state.activePermissionPrompt) layoutPermissionPrompt(win, state);
  if (state.inAppPopup) layoutInAppPopup(state.inAppPopup);
});

ipcMain.on('address-bar-focused', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const state = getWindowState(win);
  if (!state) return;

  if (!state.suggestionsView) {
    initSuggestionsView(win, state);
  }
});

ipcMain.on('set-suggestions-height', () => {});

ipcMain.on('set-dragging-state', (event, isDragging) => {
  // No-op: views are positioned from the renderer's measured viewport bounds.
});

// The page is a native view layered above the chrome, so it swallows pointer
// events once the cursor crosses the sidebar edge. Mirror them back to the
// chrome renderer through `before-mouse-event`, using screen-relative deltas
// so the width can never jump because a view was repositioned mid-frame.
const SIDEBAR_WIDTH_MIN = 200;
const SIDEBAR_WIDTH_MAX = 520;
const SIDEBAR_WIDTH_DEFAULT = 240;

function getSidebarWidthLimits(win) {
  const { width: winWidth } = win.getContentBounds();
  return {
    min: SIDEBAR_WIDTH_MIN,
    max: Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, winWidth - 360))
  };
}

function clampSidebarWidth(value, win) {
  const width = Number(value);
  if (!Number.isFinite(width)) return SIDEBAR_WIDTH_DEFAULT;
  const { min, max } = getSidebarWidthLimits(win);
  return Math.round(Math.min(max, Math.max(min, width)));
}

function stopSidebarResizeTracking(state) {
  if (!state) return;
  if (state.sidebarResizeTimeout) {
    clearTimeout(state.sidebarResizeTimeout);
    state.sidebarResizeTimeout = null;
  }
  if (state.sidebarResizeMouseHandler && state.sidebarResizeWebContents && !state.sidebarResizeWebContents.isDestroyed()) {
    state.sidebarResizeWebContents.removeListener('before-mouse-event', state.sidebarResizeMouseHandler);
  }
  state.sidebarResizeWebContents = null;
  state.sidebarResizeMouseHandler = null;
  state.sidebarResizeLastWidth = null;
}

ipcMain.on('set-sidebar-resizing', (event, payload) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state) return;

  stopSidebarResizeTracking(state);

  const isResizing = payload && typeof payload === 'object' ? payload.isResizing : payload;
  if (!isResizing) return;

  const activeView = getActiveView(win);
  if (!activeView || !activeView.webContents || activeView.webContents.isDestroyed()) return;

  const startWidth = clampSidebarWidth(payload && payload.width, win);
  const rawStartClientX = payload && payload.clientX;
  const startClientX = rawStartClientX !== null && rawStartClientX !== undefined && Number.isFinite(Number(rawStartClientX))
    ? Number(rawStartClientX)
    : NaN;

  const sendWidth = (clientX) => {
    if (!Number.isFinite(clientX)) return;
    const width = Number.isFinite(startClientX)
      ? startWidth + (clientX - startClientX)
      : clientX;
    // Send the raw width: the renderer clamps the maximum and treats values
    // below the minimum as a request to collapse into the icon rail.
    const rounded = Math.round(width);
    if (rounded === state.sidebarResizeLastWidth) return;
    state.sidebarResizeLastWidth = rounded;
    win.webContents.send('sidebar-resize-move', rounded);
  };

  const finish = () => {
    if (!win.isDestroyed()) {
      win.webContents.send('sidebar-resize-end');
    }
    stopSidebarResizeTracking(state);
  };

  const mouseHandler = (mouseEvent, mouse) => {
    if (!mouse) return;
    // A mouse-down over the page means any previous drag already ended without
    // us seeing its mouse-up; let this fresh click through and stop tracking.
    if (mouse.type === 'mouseDown') {
      finish();
      return;
    }
    // While the user is dragging the resizer, the page must not react to the
    // pointer (text selection, link clicks, hover/scroll).
    if (mouseEvent && typeof mouseEvent.preventDefault === 'function') {
      mouseEvent.preventDefault();
    }
    if (mouse.type === 'mouseUp') {
      finish();
      return;
    }
    if (mouse.type !== 'mouseMove') return;

    // `globalX` is in screen DIP coordinates, so subtracting the content
    // origin yields the same window-relative X the chrome sees as `clientX`.
    // Reject out-of-window values: some platforms leave it unset (0), and a
    // bogus value must not snap the sidebar to its minimum.
    let clientX = NaN;
    try {
      const contentBounds = win.getContentBounds();
      if (Number.isFinite(mouse.globalX)) {
        const candidate = mouse.globalX - contentBounds.x;
        if (candidate >= -1 && candidate <= contentBounds.width + 1) {
          clientX = candidate;
        }
      }
    } catch (e) {}
    if (!Number.isFinite(clientX) && typeof mouse.x === 'number' && typeof activeView.getBounds === 'function') {
      const bounds = activeView.getBounds();
      if (bounds) clientX = bounds.x + mouse.x;
    }
    sendWidth(clientX);
  };

  state.sidebarResizeWebContents = activeView.webContents;
  state.sidebarResizeMouseHandler = mouseHandler;
  state.sidebarResizeLastWidth = null;
  activeView.webContents.on('before-mouse-event', mouseHandler);

  // Safety net in case the matching mouse-up never reaches us (for example the
  // drag was released outside the window).
  state.sidebarResizeTimeout = setTimeout(finish, 60000);
  if (state.sidebarResizeTimeout.unref) state.sidebarResizeTimeout.unref();
});

ipcMain.on('close-tab', (event, tabId) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state) return;
  if (!state.tabs.has(tabId)) return; // Security check to prevent race conditions across windows

  state.sleptTabs.delete(tabId);
  state.sleepingTabInfo.delete(tabId);

  const mruIndex = state.mruTabs.indexOf(tabId);
  if (mruIndex > -1) state.mruTabs.splice(mruIndex, 1);
  state.tabs.delete(tabId);

  // Clear shared media tracking if it belongs to the closing tab.
  mediaSessionTabIds.delete(tabId);
  mediaFrameByTabId.delete(tabId);
  if (cachedMediaInfo && cachedMediaInfo.tabId === tabId) {
    cachedMediaInfo = null;
  }
  if (lastActiveMediaTabId === tabId) {
    lastActiveMediaTabId = null;
  }
  try { stopMediaVideoStream(tabId); } catch (e) {}
  syncMediaStateToWindows();
  broadcastMediaState({ tabId, state: 'stopped', mediaInfo: null });

  tabFavicons.delete(tabId);
  tabThemeColors.delete(tabId);
  tabContainers.delete(tabId);

  // Another window may be showing this tab purely as a remote placeholder.
  // Its active id is now dead; clear it so layout/navigation cannot latch onto
  // the id of a tab that no longer exists anywhere. Runs for slept tabs too,
  // which have no view and return below.
  for (const other of browserWindows) {
    if (other === win || other.isDestroyed()) continue;
    const otherState = getWindowState(other);
    if (otherState && otherState.activeTabId === tabId && !otherState.tabs.has(tabId)) {
      otherState.activeTabId = null;
      try { other.webContents.send('tab-remote-focus', { tabId: null }); } catch (e) {}
    }
  }

  const view = tabViews.get(tabId);
  if (!view) {
    // The tab was asleep/lazy and has no renderer; drop its archive too.
    try { fs.unlinkSync(path.join(getArchivePath(), `${tabId}.json`)); } catch (e) {}
    return;
  }

  if (state.activeTabId === tabId) {
    state.activeTabId = null;
  }

  if (win && !win.isDestroyed() && win.contentView && win.contentView.children.includes(view)) {
    try {
      win.contentView.removeChildView(view);
    } catch (e) {}
  }

  try {
    view.webContents.destroy();
  } catch (e) {}

  tabViews.delete(tabId);
});

ipcMain.on('navigate', (event, url) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) {
    hideContextMenu(win);
    hideOmnibarPopup(win);
    hideExtensionPopup(win);
  }
  const state = getWindowState(win);
  if (!win || !state) return;
  let activeView = getActiveView(win);
  // Never mint a view for a remote placeholder: its id already belongs to the
  // owner window's live view, and overwriting `tabViews` would orphan that page
  // (it vanished until the owner window was refocused). Navigating is a no-op
  // while this window is showing "this tab is already focused elsewhere".
  const ownsActiveTab = !!(state.activeTabId && state.tabs.has(state.activeTabId));
  if (!activeView && state.activeTabId && ownsActiveTab) {
    const tabContainerId = getTabContainerId(state.activeTabId);
    activeView = getPooledView(tabContainerId);
    setTimeout(() => replenishViewPool(tabContainerId), 500);
    tabViews.set(state.activeTabId, activeView);
    setupTabView(activeView, state.activeTabId, win);
    if (typeof activeView.setVisible === 'function') {
      activeView.setVisible(true);
    }
    resizeActiveView(win);
    if (win.contentView) {
      // Keep the loaded page below the renderer-owned browser chrome and its HTML popups.
      win.contentView.addChildView(activeView, 0);
      if (state.suggestionsView && win.contentView.children.includes(state.suggestionsView)) {
        win.contentView.removeChildView(state.suggestionsView);
        win.contentView.addChildView(state.suggestionsView);
      }
      if (state.contextMenuView && win.contentView.children.includes(state.contextMenuView)) {
        win.contentView.addChildView(state.contextMenuView);
      }
      if (state.omnibarPopupView && win.contentView.children.includes(state.omnibarPopupView)) {
        win.contentView.addChildView(state.omnibarPopupView);
      }
    }
    resizeActiveView(win);
  }
  if (activeView && !activeView.webContents.isDestroyed()) {
    activeView.webContents.loadURL(url).catch(err => {
      console.error(`Failed to load URL: ${url}`, err);
    });
  }
});

ipcMain.on('go-back', (event) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const activeView = getActiveView(win);
  if (activeView && !activeView.webContents.isDestroyed() && activeView.webContents.navigationHistory.canGoBack()) {
    activeView.webContents.navigationHistory.goBack();
  }
});

ipcMain.on('go-forward', (event) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const activeView = getActiveView(win);
  if (activeView && !activeView.webContents.isDestroyed() && activeView.webContents.navigationHistory.canGoForward()) {
    activeView.webContents.navigationHistory.goForward();
  }
});

ipcMain.on('reload', (event) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const activeView = getActiveView(win);
  if (activeView && !activeView.webContents.isDestroyed()) {
    // Swallow duplicate reload requests (double click, key repeat, shortcut and
    // button firing together) so a burst cannot turn into a reload loop.
    const now = Date.now();
    const lastReload = activeView._lastReloadAt || 0;
    if (now - lastReload < 400) return;
    activeView._lastReloadAt = now;
    activeView.webContents.reload();
  }
});

ipcMain.handle('get-suggestions', async (event, query) => {
  const value = String(query == null ? '' : query).trim();
  if (!value) return ['', []];

  // Domain completion follows inlineAutocomplete; the search-engine list
  // follows the Search Engine Suggestions setting. Either one on its own is
  // enough to answer, so turning off inline completion does not hide the list.
  const inlineEnabled = getSetting('inlineAutocomplete', true) !== false;
  // Same default as the Settings toggle, so a profile that never saved the
  // setting does not show it enabled while the provider stays off.
  const providerEnabled = isProviderSuggestionsEnabled(getSetting('addressSuggestions', true));
  if (!inlineEnabled && !providerEnabled) return [value, []];

  // Local history and bookmarks always rank first and never leave the device.
  // A local match is a bare host name that starts with the typed text, so it can
  // also be used for inline completion. Wrap the DB reads so a locked database
  // cannot break the bar while the user is typing.
  let local = [];
  if (inlineEnabled) {
    try {
      local = buildDomainSuggestions(value, {
        history: searchHistory(value, 200) || [],
        bookmarks: getBookmarks() || []
      }, 5);
    } catch (e) {
      local = [];
    }
  }

  // Provider completions are optional and only requested when the user enabled
  // search-engine suggestions. They are phrases, not domains, so they are added
  // to the dropdown after the local domains instead of filtering them out.
  let remote = [];
  if (providerEnabled && value.length >= 2) {
    try {
      remote = await fetchProviderSuggestions(value, {
        engine: getSetting('searchEngine', 'duckduckgo'),
        timeoutMs: 400
      });
    } catch (e) {
      remote = [];
    }
  }

  return [value, buildSuggestionList(local, remote, 5)];
});

ipcMain.on('select-suggestion', (event, sug) => {
  const win = getWindowFromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state) return;
  if (state.suggestionsView) {
    state.suggestionsView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  }
  if (!win.isDestroyed()) {
    win.webContents.send('suggestion-selected', sug);
  }
});

ipcMain.on('adopt-tab-to-window', (event, { tabId }) => {
  const targetWin = BrowserWindow.fromWebContents(event.sender);
  let sourceWin = null;
  for (const win of browserWindows) {
    const state = getWindowState(win);
    if (state && state.tabs.has(tabId)) {
      sourceWin = win;
      break;
    }
  }

  if (sourceWin && sourceWin !== targetWin) {
    const sourceState = getWindowState(sourceWin);
    if (sourceState) {
      sourceState.tabs.delete(tabId);
      const mruIndex = sourceState.mruTabs.indexOf(tabId);
      if (mruIndex > -1) sourceState.mruTabs.splice(mruIndex, 1);
      if (sourceState.activeTabId === tabId) {
        sourceState.activeTabId = null;
      }
    }
    const view = tabViews.get(tabId);
    if (view && sourceWin.contentView) {
      try { sourceWin.contentView.removeChildView(view); } catch(e) {}
    }
    
    if (!sourceWin.isDestroyed()) {
      sourceWin.webContents.send('tab-adopted-by-another-window', tabId);
    }
  }

  const targetState = getWindowState(targetWin);
  if (targetState) {
    targetState.tabs.add(tabId);
  }
});

// Cross-window tab ownership: lets a window show a premium placeholder
// when the user tries to open a pinned/bookmark tab focused elsewhere.
ipcMain.handle('get-tab-owner', (event, { tabId }) => {
  const reqWin = BrowserWindow.fromWebContents(event.sender);
  let ownerWin = null;
  for (const w of browserWindows) {
    if (w.isDestroyed()) continue;
    const st = getWindowState(w);
    if (st && st.tabs.has(tabId)) { ownerWin = w; break; }
  }
  if (!ownerWin) return { found: false, ownedByRequester: false, activeInOwner: false, url: null, title: null, favicon: null };
  const ownerState = getWindowState(ownerWin);
  const view = tabViews.get(tabId);
  let url = null, title = null;
  try {
    if (view && view.webContents && !view.webContents.isDestroyed()) {
      url = view.webContents.getURL();
      title = view.webContents.getTitle();
    }
  } catch (e) {}
  return {
    found: true,
    ownedByRequester: ownerWin === reqWin,
    activeInOwner: !!(ownerState && ownerState.activeTabId === tabId),
    url, title,
    favicon: tabFavicons.get(tabId) || null
  };
});

ipcMain.handle('get-tab-owner-by-url', (event, { url }) => {
  try {
    const reqWin = BrowserWindow.fromWebContents(event.sender);
    if (!url) return { found: false };
    const cleanTarget = String(url).trim().toLowerCase().replace(/\/+$/, '');
    if (!cleanTarget) return { found: false };
    for (const w of browserWindows) {
      if (w.isDestroyed()) continue;
      const st = getWindowState(w);
      if (!st) continue;
      for (const tid of st.tabs) {
        const v = tabViews.get(tid);
        if (!v || !v.webContents || v.webContents.isDestroyed()) continue;
        try {
          const vu = String(v.webContents.getURL() || '').trim().toLowerCase().replace(/\/+$/, '');
          if (vu === cleanTarget) {
            return {
              found: true,
              ownedByRequester: w === reqWin,
              activeInOwner: !!(st && st.activeTabId === tid),
              tabId: tid,
              favicon: tabFavicons.get(tid) || null,
              title: (() => { try { return v.webContents.getTitle(); } catch (e) { return null; } })(),
              url: (() => { try { return v.webContents.getURL(); } catch (e) { return url; } })()
            };
          }
        } catch (e) {}
      }
    }
    return { found: false };
  } catch (e) { return { found: false }; }
});

ipcMain.handle('get-tab-preview', async (event, { tabId }) => {
  try {
    const view = tabViews.get(tabId);
    if (!view || !view.webContents || view.webContents.isDestroyed()) return null;
    const img = await view.webContents.capturePage();
    if (!img || img.isEmpty()) return null;
    try {
      const resized = img.resize({ width: 640, quality: 'good' });
      return resized.toDataURL();
    } catch (e) {
      return img.toDataURL();
    }
  } catch (e) { return null; }
});

// Reads the tone a tab is already known to have. Returns undefined when the
// page has not reported one yet (the load-time extractor will fill it in).
function resolveCachedThemeColor(url) {
  if (!url) return undefined;
  const cached = themeColorCache.get(url);
  if (cached === undefined) return undefined;
  return cached === 'transparent' ? null : cached;
}

function resolveStoredThemeColor(tabId) {
  const view = tabViews.get(tabId);
  // While reader mode is open the window should show the reading surface tone
  // rather than the page's own colour.
  if (view && view._naptureReaderThemeColor) return view._naptureReaderThemeColor;
  if (view && view.webContents && !view.webContents.isDestroyed()) {
    const customColor = getCustomPageBackground(view.webContents.getURL());
    if (customColor) return customColor;
  }
  if (tabThemeColors.has(tabId)) return tabThemeColors.get(tabId);
  if (view && view.webContents && !view.webContents.isDestroyed()) {
    try {
      const cached = resolveCachedThemeColor(view.webContents.getURL());
      if (cached !== undefined) return cached;
    } catch (e) {}
  }
  return undefined;
}

// Re-applies every tab's effective tone after the custom rule list changes, so
// a saved, edited or removed rule shows up immediately in already open pages.
function refreshAllTabBackgrounds() {
  for (const [tabId, view] of tabViews) {
    if (!view || !view.webContents || view.webContents.isDestroyed()) continue;
    let url = '';
    try { url = view.webContents.getURL(); } catch (e) {}
    const cachedAutoColor = resolveCachedThemeColor(url);
    const autoColor = tabThemeColors.has(tabId) ? tabThemeColors.get(tabId) : cachedAutoColor;
    const customColor = getCustomPageBackground(url);
    const effectiveColor = view._naptureReaderThemeColor
      || customColor
      || (autoColor === undefined ? null : autoColor);
    if (typeof view._naptureSetMaskColor === 'function') {
      try { view._naptureSetMaskColor(effectiveColor || 'transparent'); } catch (e) {}
    }
    const ownerWin = getWindowByTabId(tabId);
    if (ownerWin && !ownerWin.isDestroyed()) {
      try { ownerWin.webContents.send('theme-color-updated', { tabId, color: effectiveColor || null }); } catch (e) {}
    }
  }
}

// Applies a tab's stored dynamic-background tone to the window now displaying
// it (native view mask + chrome variables). Used on tab switch and whenever a
// tab is adopted into another window.
function applyStoredThemeColorToWindow(win, tabId) {
  if (!win || win.isDestroyed() || !tabId) return;
  const color = resolveStoredThemeColor(tabId);
  if (color === undefined) {
    // Never extracted while hidden — do it now that this window shows the tab.
    const pendingView = tabViews.get(tabId);
    if (pendingView && typeof pendingView._naptureExtractThemeColor === 'function'
      && pendingView.webContents && !pendingView.webContents.isDestroyed()
      && !pendingView.webContents.isLoading()) {
      try { pendingView._naptureExtractThemeColor(); } catch (e) {}
    }
    return;
  }
  const view = tabViews.get(tabId);
  if (view && typeof view._naptureSetMaskColor === 'function') {
    try { view._naptureSetMaskColor(color || 'transparent'); } catch (e) {}
  }
  try {
    win.webContents.send('theme-color-updated', { tabId, color: color || null });
  } catch (e) {}
}

// Hand a detached tab to its new window: register ownership, move the native
// view across *before* the renderer switches, then send the adopt payload.
// Without re-parenting first, the page kept painting inside the source window
// (and the new window stayed blank) while the renderer round-tripped.
function adoptDetachedTabIntoWindow(newWin, tabId, url, title) {
  if (!newWin || newWin.isDestroyed()) return;
  const newState = getWindowState(newWin);
  if (newState) {
    newState.tabs.add(tabId);
    newState.activeTabId = tabId;
    // Source-window viewport metrics do not apply to the new window.
    newState.lastViewportBounds = null;
  }
  const view = tabViews.get(tabId);
  if (view) {
    try {
      if (typeof view.setVisible === 'function') view.setVisible(true);
      if (newWin.contentView && !newWin.contentView.children.includes(view)) {
        newWin.contentView.addChildView(view, 0);
      }
    } catch (e) {}
    try { resizeActiveView(newWin, true, true); } catch (e) {}
  }
  const themeColor = resolveStoredThemeColor(tabId);
  if (themeColor !== undefined) {
    if (view && typeof view._naptureSetMaskColor === 'function') {
      try { view._naptureSetMaskColor(themeColor || 'transparent'); } catch (e) {}
    }
  }
  const payload = {
    tabId,
    url,
    title,
    favicon: tabFavicons.get(tabId) || null,
    containerId: getTabContainerId(tabId),
    // Carried with the payload so the new window paints with the tab's own tint
    // immediately (rather than the previous tab's / the default).
    themeColor: themeColor === undefined ? null : themeColor
  };
  const send = () => {
    try {
      if (!newWin.isDestroyed()) newWin.webContents.send('adopt-tab', payload);
    } catch (e) {}
  };
  try {
    if (newWin.webContents.isLoading()) newWin.webContents.once('did-finish-load', send);
    else send();
  } catch (e) {
    send();
  }
}

ipcMain.on('detach-tab', (event, { tabId, url, title, x, y, width, height }) => {
  if (!tabId) return;
  const sourceWin = BrowserWindow.fromWebContents(event.sender);

  // A duplicate drag-end must not spawn a second window for the same tab.
  for (const w of browserWindows) {
    if (w === sourceWin || w.isDestroyed()) continue;
    const st = getWindowState(w);
    if (st && st.tabs.has(tabId)) return;
  }

  const state = getWindowState(sourceWin);
  if (state) {
    state.tabs.delete(tabId);
    const mruIndex = state.mruTabs.indexOf(tabId);
    if (mruIndex > -1) state.mruTabs.splice(mruIndex, 1);
    if (state.activeTabId === tabId) {
      state.activeTabId = null;
    }
    const view = tabViews.get(tabId);
    if (view && sourceWin) {
      try { sourceWin.contentView.removeChildView(view); } catch(e) {}
    }
  }

  // Try to use a pre-warmed window for instant detachment
  let newWin = (warmWindowReady) ? claimWarmWindow(x, y, width, height) : null;

  if (newWin) {
    adoptDetachedTabIntoWindow(newWin, tabId, url, title);
  } else {
    // Fallback: cold-create a window
    newWin = createBrowserWindow({ x, y, width, height, isDetached: true });
    if (!newWin || newWin.isDestroyed()) return;
    newWin.show();
    adoptDetachedTabIntoWindow(newWin, tabId, url, title);
  }
});

ipcMain.on('update-suggestions-overlay', (event, { suggestions, bounds, isLight, selectedIndex = -1, palette = null }) => {
  const win = getWindowFromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state) return;
  
  if (!state.suggestionsView) {
    initSuggestionsView(win, state);
  }
  clearOverlayTeardown(state, 'suggestions');
  const suggestionsView = state.suggestionsView;

  if (!suggestions || suggestions.length === 0) {
    hideSuggestionsView(win);
    return;
  }

  const paddingOffset = 16;
  const cardHeight = suggestions.length * 30 + 12;
  const height = cardHeight + (paddingOffset * 2);
  const x = Math.round(bounds.x - paddingOffset);
  const y = Math.round(bounds.y + 4 - paddingOffset);
  const width = Math.round(bounds.width + (paddingOffset * 2));

  const itemsHtml = suggestions.map((sug, idx) => {
    const isSelected = idx === selectedIndex;
    const escaped = sug.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const jsEscaped = escaped.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r');
    const isUrl = /^(https?:\/\/|[a-zA-Z0-9-]+\.[a-zA-Z]{2,})/i.test(sug);
    const iconSvg = isUrl
      ? `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>`
      : `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`;

    return `
      <div class="nb-list-item${isSelected ? ' is-highlighted' : ''}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" data-index="${idx}" onmousedown="event.preventDefault(); selectSug('${jsEscaped}')" onclick="selectSug('${jsEscaped}')">
        <span class="nb-list-item__icon">${iconSvg}</span>
        <span class="nb-list-item__title">${escaped}</span>
      </div>
    `;
  }).join('');

  if (!win.contentView.children.includes(suggestionsView)) {
    win.contentView.addChildView(suggestionsView);
  }
  suggestionsView.setBounds({ x, y, width, height });

  const script = `if (window.updateContent) { window.updateContent(${JSON.stringify(itemsHtml)}, ${isLight ? 'true' : 'false'}, ${JSON.stringify(palette)}); }`;
  suggestionsView.webContents.executeJavaScript(script).catch(() => {});
});

function setupKeyboardShortcuts(targetWebContents) {
  if (!targetWebContents || targetWebContents.isDestroyed()) return;

  targetWebContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;

    const isMac = process.platform === 'darwin';
    const modifier = isMac ? input.meta : input.control;
    const key = (input.key || '').toLowerCase();
    const code = input.code || '';
    const targetWin = getWindowFromWebContents(targetWebContents) || BrowserWindow.getFocusedWindow() || getMainWindow();
    if (!targetWin || targetWin.isDestroyed()) return;

    const sendAction = (action, data) => {
      event.preventDefault();
      targetWin.webContents.send('shortcut-action', action, data);
    };

    // Ctrl+T / Cmd+T -> New Tab
    if (modifier && !input.shift && !input.alt && (key === 't' || code === 'KeyT')) {
      sendAction('new-tab');
      return;
    }

    // Ctrl+H / Cmd+H -> Open Fullscreen History
    if (modifier && !input.shift && !input.alt && (key === 'h' || code === 'KeyH')) {
      sendAction('open-history');
      return;
    }

    // Ctrl+Shift+T / Cmd+Shift+T -> Reopen Closed Tab
    if (modifier && input.shift && !input.alt && (key === 't' || code === 'KeyT')) {
      sendAction('reopen-tab');
      return;
    }

    // Ctrl+W / Cmd+W -> Close Tab
    if (modifier && !input.shift && !input.alt && (key === 'w' || code === 'KeyW')) {
      sendAction('close-tab');
      return;
    }

    // Ctrl+L / Cmd+L / Alt+D -> Focus Address Bar
    if ((modifier && !input.shift && !input.alt && (key === 'l' || code === 'KeyL')) || (input.alt && !modifier && !input.shift && (key === 'd' || code === 'KeyD'))) {
      sendAction('focus-location');
      return;
    }

    // Ctrl+R / Cmd+R / F5 -> Reload
    if ((modifier && !input.shift && !input.alt && (key === 'r' || code === 'KeyR')) || (!modifier && !input.shift && !input.alt && (key === 'f5' || code === 'F5'))) {
      sendAction('reload');
      return;
    }

    // Ctrl+Shift+R / Cmd+Shift+R / Ctrl+F5 -> Force Reload
    if ((modifier && input.shift && (key === 'r' || code === 'KeyR')) || (input.control && (key === 'f5' || code === 'F5'))) {
      sendAction('force-reload');
      return;
    }

    // Ctrl+Tab / Ctrl+PageDown -> Next Tab
    if ((input.control && !input.shift && (key === 'tab' || code === 'Tab')) || (input.control && !input.shift && (key === 'pagedown' || code === 'PageDown'))) {
      sendAction('next-tab');
      return;
    }

    // Ctrl+Shift+Tab / Ctrl+PageUp -> Prev Tab
    if ((input.control && input.shift && (key === 'tab' || code === 'Tab')) || (input.control && (key === 'pageup' || code === 'PageUp'))) {
      sendAction('prev-tab');
      return;
    }

    // Ctrl+1 through Ctrl+8 / Cmd+1..8 -> Switch Tab by Index
    if (modifier && !input.shift && !input.alt && ((key >= '1' && key <= '8') || (code.startsWith('Digit') && code.slice(5) >= '1' && code.slice(5) <= '8'))) {
      const digit = (key >= '1' && key <= '8') ? parseInt(key, 10) : parseInt(code.slice(5), 10);
      sendAction('switch-tab-index', digit - 1);
      return;
    }

    // Ctrl+9 / Cmd+9 -> Switch to Last Tab
    if (modifier && !input.shift && !input.alt && (key === '9' || code === 'Digit9')) {
      sendAction('switch-tab-index', -1);
      return;
    }

    // Alt+Left / Cmd+[ -> Back
    if ((input.alt && !modifier && (key === 'arrowleft' || code === 'ArrowLeft')) || (isMac && modifier && (key === '[' || code === 'BracketLeft'))) {
      sendAction('go-back');
      return;
    }

    // Alt+Right / Cmd+] -> Forward
    if ((input.alt && !modifier && (key === 'arrowright' || code === 'ArrowRight')) || (isMac && modifier && (key === ']' || code === 'BracketRight'))) {
      sendAction('go-forward');
      return;
    }

    // Ctrl++ / Ctrl+= / Cmd+= -> Zoom In
    if (modifier && !input.alt && (key === '=' || key === '+' || code === 'Equal' || code === 'NumpadAdd')) {
      sendAction('zoom-in');
      return;
    }

    // Ctrl+- / Cmd+- -> Zoom Out
    if (modifier && !input.alt && (key === '-' || code === 'Minus' || code === 'NumpadSubtract')) {
      sendAction('zoom-out');
      return;
    }

    // Ctrl+0 / Cmd+0 -> Zoom Reset
    if (modifier && !input.alt && (key === '0' || code === 'Digit0' || code === 'Numpad0')) {
      sendAction('zoom-reset');
      return;
    }
  });
}

function zoomPercentFor(view) {
  try {
    if (view && view.webContents && !view.webContents.isDestroyed()) {
      return Math.round(view.webContents.getZoomFactor() * 100);
    }
  } catch (e) {}
  return 100;
}

// The toolbar badge mirrors the active page's zoom. Shortcuts, the page actions
// menu, ctrl+wheel/pinch and a level restored on navigation all report here.
function notifyZoomChanged(win, view, tabId) {
  if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) return;
  const state = getWindowState(win);
  const activeTabId = tabId || (state && state.activeTabId);
  if (!activeTabId) return;
  try {
    win.webContents.send('zoom-changed', { tabId: activeTabId, percent: zoomPercentFor(view) });
  } catch (e) {}
}

ipcMain.on('zoom-in', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const activeView = getActiveView(win);
  if (activeView && activeView.webContents) {
    const current = activeView.webContents.getZoomFactor();
    activeView.webContents.setZoomFactor(Math.min(current + 0.1, 3.0));
  }
  notifyZoomChanged(win, activeView);
});

ipcMain.on('zoom-out', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const activeView = getActiveView(win);
  if (activeView && activeView.webContents) {
    const current = activeView.webContents.getZoomFactor();
    activeView.webContents.setZoomFactor(Math.max(current - 0.1, 0.5));
  }
  notifyZoomChanged(win, activeView);
});

ipcMain.on('zoom-reset', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const activeView = getActiveView(win);
  if (activeView && activeView.webContents) {
    activeView.webContents.setZoomFactor(1.0);
  }
  notifyZoomChanged(win, activeView);
});

// Wheel stepping over the toolbar badge sends an exact ladder level.
ipcMain.on('zoom-set', (event, percent) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const value = Number(percent);
  if (!Number.isFinite(value) || value <= 0) return;
  const activeView = getActiveView(win);
  if (activeView && activeView.webContents) {
    activeView.webContents.setZoomFactor(Math.min(Math.max(value / 100, 0.5), 3.0));
  }
  notifyZoomChanged(win, activeView);
});

let shortcutsWindow = null;

function getShortcutsHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${t('keyboard_shortcuts_title')}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    ::-webkit-scrollbar { width: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #2E2F3E; border-radius: 4px; }
    body {
      background-color: #0F0F14;
      color: #8F90A6;
      font-family: 'Inter', 'Outfit', -apple-system, sans-serif;
      padding: 24px;
      user-select: none;
      -webkit-font-smoothing: antialiased;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 24px;
      padding-bottom: 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .header h1 {
      font-size: 16px;
      font-weight: 600;
      color: #ECECEC;
      letter-spacing: 0.02em;
    }
    .category {
      margin-bottom: 18px;
      background: #171720;
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 16px;
      padding: 12px 16px;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
    }
    .category-title {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      color: #7f8cff;
      margin-bottom: 14px;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .category-title svg {
      color: #7f8cff;
    }
    .shortcut-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 9px 0;
      border-bottom: 1px solid rgba(255, 255, 255, 0.04);
      font-size: 13px;
    }
    .shortcut-row:last-child {
      border-bottom: none;
    }
    .shortcut-label {
      color: #ECECEC;
      font-weight: 400;
    }
    .keys {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    kbd {
      background: #24283b;
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 6px;
      padding: 4px 8px;
      font-family: 'Outfit', monospace;
      font-size: 11px;
      font-weight: 600;
      color: #7f8cff;
      box-shadow: 0 2px 0 rgba(0, 0, 0, 0.4);
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>${t('shortcuts')}</h1>
  </div>

  <div class="category">
    <div class="category-title">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11"></polygon></svg>
      ${t('shortcuts_category_navigation')}
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('shortcuts_focus_address_bar')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>L</kbd> <span style="margin: 0 4px; color: #565f89;">${t('or')}</span> <kbd>Alt</kbd><span>+</span><kbd>D</kbd></div>
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('reload_page')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>R</kbd> <span style="margin: 0 4px; color: #565f89;">${t('or')}</span> <kbd>F5</kbd></div>
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('shortcuts_hard_reload')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>Shift</kbd><span>+</span><kbd>R</kbd></div>
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('shortcuts_go_back_forward')}</span>
      <div class="keys"><kbd>Alt</kbd><span>+</span><kbd>←</kbd> <span style="margin: 0 4px; color: #565f89;">/</span> <kbd>Alt</kbd><span>+</span><kbd>→</kbd></div>
    </div>
  </div>

  <div class="category">
    <div class="category-title">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="9" y1="3" x2="9" y2="21"></line></svg>
      ${t('shortcuts_category_tabs')}
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('new_tab')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>T</kbd></div>
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('shortcuts_close_active_tab')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>W</kbd></div>
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('shortcuts_reopen_closed_tab')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>Shift</kbd><span>+</span><kbd>T</kbd></div>
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('shortcuts_next_previous_tab')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>Tab</kbd> <span style="margin: 0 4px; color: #565f89;">/</span> <kbd>Ctrl</kbd><span>+</span><kbd>Shift</kbd><span>+</span><kbd>Tab</kbd></div>
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('shortcuts_jump_to_tab')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>1</kbd> ... <kbd>8</kbd></div>
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('shortcuts_jump_to_last_tab')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>9</kbd></div>
    </div>
  </div>

  <div class="category">
    <div class="category-title">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
      ${t('shortcuts_category_view')}
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('shortcuts_zoom_in_out')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>+</kbd> <span style="margin: 0 4px; color: #565f89;">/</span> <kbd>Ctrl</kbd><span>+</span><kbd>-</kbd></div>
    </div>
    <div class="shortcut-row">
      <span class="shortcut-label">${t('reset_zoom')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>0</kbd></div>
    </div>
  </div>
</body>
</html>`;
}

function closeSecondaryWindows(exceptWindow = null) {
  if (shortcutsWindow && shortcutsWindow !== exceptWindow && !shortcutsWindow.isDestroyed()) {
    try { shortcutsWindow.close(); } catch (e) { console.error('Error closing shortcuts window:', e); }
    shortcutsWindow = null;
  }
  if (aboutWindow && aboutWindow !== exceptWindow && !aboutWindow.isDestroyed()) {
    try { aboutWindow.close(); } catch (e) { console.error('Error closing about window:', e); }
    aboutWindow = null;
  }
  if (settingsWindow && settingsWindow !== exceptWindow && !settingsWindow.isDestroyed()) {
    try { settingsWindow.close(); } catch (e) { console.error('Error closing settings window:', e); }
    settingsWindow = null;
  }
}

ipcMain.on('close-secondary-windows', () => {
  closeSecondaryWindows();
});

function openShortcutsWindow() {
  closeSecondaryWindows(shortcutsWindow);
  const focusedWindow = BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  if (focusedWindow && !focusedWindow.isDestroyed()) {
    focusedWindow.webContents.send('close-all-popups');
  }
  if (shortcutsWindow && !shortcutsWindow.isDestroyed()) {
    shortcutsWindow.focus();
    return;
  }

  shortcutsWindow = new BrowserWindow({
    width: 540,
    height: 660,
    title: t('keyboard_shortcuts_title'),
    icon: path.join(__dirname, 'logo.png'),
    resizable: true,
    autoHideMenuBar: true,
    backgroundColor: '#16161e',
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  shortcutsWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(getShortcutsHtml()));

  shortcutsWindow.on('closed', () => {
    shortcutsWindow = null;
  });
}

ipcMain.on('open-shortcuts-window', () => {
  openShortcutsWindow();
});

// Opens a fresh browser window from the sidebar drag gesture. The window is
// marked detached so it starts on its own welcome tab instead of restoring
// (and duplicating) the session tabs in the original window.
ipcMain.on('open-new-window', () => {
  createBrowserWindow({ isDetached: true });
});

let aboutWindow = null;

function getAboutHtml() {
  const platformName = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[process.platform] || process.platform;
  const archName = process.arch === 'ia32' ? 'x86' : process.arch;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${t('about_napture')}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    ::-webkit-scrollbar { width: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #2E2F3E; border-radius: 4px; }
    body {
      background-color: #0F0F14;
      color: #8F90A6;
      font-family: 'Inter', 'Outfit', -apple-system, sans-serif;
      padding: 32px 24px;
      user-select: none;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      -webkit-font-smoothing: antialiased;
    }
    .logo-container {
      width: 72px;
      height: 72px;
      margin-bottom: 16px;
      position: relative;
    }
    .logo-container img {
      width: 100%;
      height: 100%;
      object-fit: contain;
      filter: drop-shadow(0 0 20px rgba(127, 140, 255, 0.4));
    }
    h1 {
      font-size: 22px;
      font-weight: 700;
      color: #ECECEC;
      margin-bottom: 20px;
      letter-spacing: -0.01em;
    }
    .version-badge {
      display: inline-block;
      background: #24283b;
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 20px;
      padding: 4px 14px;
      font-size: 12px;
      font-weight: 600;
      color: #bb9af7;
      margin-bottom: 24px;
    }
    .desc-card {
      background: #171720;
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 16px;
      padding: 12px 16px;
      width: 100%;
      font-size: 13px;
      line-height: 1.5;
      color: #ECECEC;
      margin-bottom: 20px;
    }
    .tech-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      width: 100%;
    }
    .tech-item {
      background: #171720;
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 8px;
      padding: 10px;
      text-align: left;
    }
    .tech-label {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #8F90A6;
      margin-bottom: 2px;
    }
    .tech-val {
      font-size: 12px;
      font-weight: 600;
      color: #ECECEC;
    }
  </style>
</head>
<body>
  <div class="logo-container">
    <img src="logo.png" alt="${t('napture_logo')}">
  </div>
  <h1>${t('napture_browser')}</h1>
  <div class="version-badge">${t('about_version_developer', { version: '1.0.0' })}</div>

  <div class="desc-card">
    ${t('about_browser_description')}
  </div>

  <div class="tech-grid">
    <div class="tech-item">
      <div class="tech-label">${t('about_runtime_engine')}</div>
      <div class="tech-val">Electron ${activeElectronVersion} / Chromium ${activeChromiumVersion}</div>
    </div>
    <div class="tech-item">
      <div class="tech-label">${t('about_architecture')}</div>
      <div class="tech-val">WebContentsView</div>
    </div>
    <div class="tech-item">
      <div class="tech-label">${t('about_platform')}</div>
      <div class="tech-val">${platformName} ${archName}</div>
    </div>
    <div class="tech-item">
      <div class="tech-label">${t('about_custom_protocols')}</div>
      <div class="tech-val">${t('about_protocols_registered')}</div>
    </div>
  </div>
</body>
</html>`;
}

function openAboutWindow() {
  closeSecondaryWindows(aboutWindow);
  const focusedWindow = BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  if (focusedWindow && !focusedWindow.isDestroyed()) {
    focusedWindow.webContents.send('close-all-popups');
  }
  if (aboutWindow && !aboutWindow.isDestroyed()) {
    aboutWindow.focus();
    return;
  }

  aboutWindow = new BrowserWindow({
    width: 440,
    height: 520,
    title: t('about_napture'),
    icon: path.join(__dirname, 'logo.png'),
    resizable: false,
    autoHideMenuBar: true,
    backgroundColor: '#12131a',
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  aboutWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(getAboutHtml()));

  aboutWindow.on('closed', () => {
    aboutWindow = null;
  });
}

ipcMain.on('open-about-window', () => {
  openAboutWindow();
});

let settingsWindow = null;
let adblockCustomFilterReloader = null;

function getSettingsHtml() {
  return buildSettingsPage();
}

function openSettingsWindow(options) {
  closeSecondaryWindows(settingsWindow);
  const focusedWindow = BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  if (focusedWindow && !focusedWindow.isDestroyed()) {
    // Hide in-page panels, but do not let the renderer close secondary windows:
    // that path would close the settings window we are about to open.
    focusedWindow.webContents.send('close-popups-keep-secondary');
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus();
    if (options) {
      settingsWindow.webContents.send('settings-navigate', options);
    }
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    title: t('settings_title'),
    icon: path.join(__dirname, 'logo.png'),
    resizable: true,
    autoHideMenuBar: true,
    backgroundColor: '#0b0c10',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  const settingsHtmlPath = path.join(app.getPath('userData'), 'settings.html');
  fs.writeFileSync(settingsHtmlPath, getSettingsHtml(), 'utf8');

  let targetUrl = `file://${settingsHtmlPath}`;
  if (options && options.section) {
    targetUrl += `#${options.section}`;
  }
  settingsWindow.loadURL(targetUrl);

  settingsWindow.webContents.on('did-finish-load', () => {
    if (options && settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('settings-navigate', options);
    }
  });

  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
}

ipcMain.on('open-settings-window', (event, options) => {
  openSettingsWindow(options);
});

// Opens http(s) links from the settings window (manual update downloads) in the
// user's real browser instead of navigating the settings page away.
ipcMain.handle('open-external', async (event, url) => {
  const target = typeof url === 'string' ? url.trim() : '';
  if (!/^https?:\/\//i.test(target)) {
    throw new Error('Refusing to open a non-http(s) URL');
  }
  await shell.openExternal(target);
  return true;
});

// The chrome renderer asks for the saved language while its preload boots, so
// its first paint is already translated instead of flashing English.
ipcMain.on('get-language', (event) => {
  let language = 'en-US';
  try {
    language = getSetting('language', 'en-US') || 'en-US';
  } catch (e) {
    language = 'en-US';
  }
  event.returnValue = language;
});

// Chrome windows re-render their strings in place, so a language change does
// not need a reload of every open window.
function broadcastLanguageChanged(lang) {
  const payload = { lang, locale: i18n.getLocale(lang) };
  for (const win of browserWindows) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('language-changed', payload);
    }
  }
}

function broadcastSettingChanged(key, value) {
  for (const win of browserWindows) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('setting-changed', { key, value });
    }
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('setting-changed', { key, value });
  }
  if (typeof tabViews !== 'undefined' && tabViews) {
    for (const view of tabViews.values()) {
      if (view && view.webContents && !view.webContents.isDestroyed()) {
        view.webContents.send('setting-changed', { key, value });
      }
    }
  }
}

ipcMain.handle('get-settings', () => {
  const settings = getAllSettings();
  try {
    settings.containers = containerStore.getContainers();
    settings.containerSites = containerStore.readSites();
  } catch (e) {}
  return settings;
});

// Used by the Settings > About Widevine row. The EME probe itself runs in the
// settings renderer, which is a secure file:// context.
ipcMain.handle('get-widevine-status', () => getWidevineStatus());

ipcMain.handle('trigger-toolbar-customize', () => {
  const targetWin = Array.from(browserWindows)[0] || BrowserWindow.getFocusedWindow();
  if (targetWin && !targetWin.isDestroyed()) {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.close();
    }
    targetWin.focus();
    targetWin.webContents.send('start-toolbar-customize');
    return true;
  }
  return false;
});

function ensureLinuxDesktopFile() {
  if (process.platform !== 'linux') return;
  try {
    const os = require('os');
    const appsDir = path.join(os.homedir(), '.local', 'share', 'applications');
    const desktopPath = path.join(appsDir, 'napture.desktop');

    let execCmd = '';
    if (process.env.APPIMAGE) {
      execCmd = `${process.env.APPIMAGE} %U`;
    } else if (app.isPackaged) {
      execCmd = `${process.execPath} %U`;
    } else {
      // In development mode, only register desktop file if local electron binary exists
      const localElectron = path.join(__dirname, 'node_modules', '.bin', 'electron');
      const rootElectron = path.join(__dirname, '..', 'node_modules', '.bin', 'electron');
      const electronBin = fs.existsSync(localElectron) ? localElectron : (fs.existsSync(rootElectron) ? rootElectron : null);
      if (electronBin) {
        execCmd = `${electronBin} ${path.join(__dirname, '..')} %U`;
      } else {
        return; // Avoid writing a broken `node` desktop entry in dev
      }
    }

    fs.mkdirSync(appsDir, { recursive: true });
    const iconPath = path.join(__dirname, 'logo.png');

    // Installed builds ship their icon into the hicolor theme, and a desktop
    // entry must reference an icon *name*: a path inside app.asar is not a
    // readable image for the desktop shell, which left installed apps with the
    // generic Electron icon. Only dev builds use an absolute file path.
    let iconRef = 'napture';
    if (!app.isPackaged && fs.existsSync(iconPath)) {
      iconRef = iconPath;
    } else if (fs.existsSync(iconPath)) {
      try {
        const iconDestDir = path.join(os.homedir(), '.local', 'share', 'icons', 'hicolor', '256x256', 'apps');
        fs.mkdirSync(iconDestDir, { recursive: true });
        fs.copyFileSync(iconPath, path.join(iconDestDir, 'napture.png'));
      } catch (e) {}
    }

    const content = `[Desktop Entry]
Name=Napture
Exec=${execCmd}
Terminal=false
Type=Application
Icon=${iconRef}
StartupWMClass=Napture
Comment=Lightweight, cross-platform Chromium-based web browser
MimeType=x-scheme-handler/http;x-scheme-handler/https;text/html;application/xhtml+xml;
Categories=Network;WebBrowser;
`;
    fs.writeFileSync(desktopPath, content, 'utf8');
    try {
      const { execSync } = require('child_process');
      execSync(`update-desktop-database "${appsDir}" 2>/dev/null || true`);
    } catch (e) {}
  } catch (e) {
    console.error('Failed to create local desktop file for Napture:', e);
  }
}

ipcMain.handle('is-default-browser', async () => {
  try {
    if (app.isDefaultProtocolClient('http')) {
      return true;
    }
    if (process.platform !== 'linux') {
      return false;
    }

    const { execFile } = require('child_process');
    const query = (command, args) => new Promise((resolve) => {
      execFile(command, args, { encoding: 'utf8', timeout: 1500 }, (err, stdout) => {
        resolve(err ? '' : String(stdout || ''));
      });
    });

    const currentBrowser = (await query('xdg-settings', ['get', 'default-web-browser'])).trim().toLowerCase();
    if (currentBrowser.includes('napture')) {
      return true;
    }

    const currentMime = (await query('xdg-mime', ['query', 'default', 'x-scheme-handler/http'])).trim().toLowerCase();
    if (currentMime.includes('napture')) {
      return true;
    }

    const gioMime = (await query('gio', ['mime', 'x-scheme-handler/http'])).toLowerCase();
    return gioMime.includes('napture.desktop');
  } catch (e) {
    return false;
  }
});

ipcMain.handle('make-default-browser', async () => {
  try {
    if (process.platform === 'win32') {
      registerWindowsBrowser();
      if (process.defaultApp) {
        if (process.argv.length >= 2) {
          app.setAsDefaultProtocolClient('http', process.execPath, [path.resolve(process.argv[1])]);
          app.setAsDefaultProtocolClient('https', process.execPath, [path.resolve(process.argv[1])]);
        }
      } else {
        app.setAsDefaultProtocolClient('http');
        app.setAsDefaultProtocolClient('https');
      }
      shell.openExternal('ms-settings:defaultapps');
      return true;
    }

    if (process.platform === 'linux') {
      ensureLinuxDesktopFile();
      const desktopName = 'napture.desktop';
      const os = require('os');
      const homeDir = os.homedir();

      const mimeTargetFiles = [
        path.join(homeDir, '.config', 'mimeapps.list'),
        path.join(homeDir, '.config', 'kde-mimeapps.list'),
        path.join(homeDir, '.config', 'kdedefaults', 'mimeapps.list'),
        path.join(homeDir, '.config', 'kdedefaults', 'kde-mimeapps.list'),
        path.join(homeDir, '.local', 'share', 'applications', 'mimeapps.list')
      ];

      for (const mimePath of mimeTargetFiles) {
        try {
          fs.mkdirSync(path.dirname(mimePath), { recursive: true });
          let content = fs.existsSync(mimePath) ? fs.readFileSync(mimePath, 'utf8') : '';
          const lines = content.split(/\r?\n/);
          const defaultLines = [];
          const addedLines = [];
          let currentSection = '';

          for (const l of lines) {
            const trim = l.trim();
            if (trim.startsWith('[')) {
              currentSection = trim;
            } else if (currentSection === '[Default Applications]') {
              if (!trim.startsWith('x-scheme-handler/http') &&
                  !trim.startsWith('x-scheme-handler/https') &&
                  !trim.startsWith('text/html') &&
                  !trim.startsWith('application/xhtml+xml') &&
                  trim.length > 0) {
                defaultLines.push(trim);
              }
            } else if (currentSection === '[Added Associations]') {
              if (!trim.startsWith('x-scheme-handler/http') &&
                  !trim.startsWith('x-scheme-handler/https') &&
                  !trim.startsWith('text/html') &&
                  !trim.startsWith('application/xhtml+xml') &&
                  trim.length > 0) {
                addedLines.push(trim);
              }
            }
          }

          defaultLines.unshift(
            `x-scheme-handler/http=${desktopName}`,
            `x-scheme-handler/https=${desktopName}`,
            `text/html=${desktopName}`,
            `application/xhtml+xml=${desktopName}`
          );

          addedLines.unshift(
            `x-scheme-handler/http=${desktopName};`,
            `x-scheme-handler/https=${desktopName};`,
            `text/html=${desktopName};`,
            `application/xhtml+xml=${desktopName};`
          );

          const isDesktopSpecific = path.basename(mimePath).includes('kde-');
          const out = isDesktopSpecific
            ? `[Default Applications]\n${defaultLines.join('\n')}\n`
            : `[Default Applications]\n${defaultLines.join('\n')}\n\n[Added Associations]\n${addedLines.join('\n')}\n`;
          fs.writeFileSync(mimePath, out, 'utf8');
        } catch (e) {}
      }

      const { execSync } = require('child_process');
      // KDE Plasma
      try { execSync(`kwriteconfig6 --file kdeglobals --group General --key BrowserApplication ${desktopName} 2>/dev/null || true`); } catch (e) {}
      try { execSync(`kwriteconfig5 --file kdeglobals --group General --key BrowserApplication ${desktopName} 2>/dev/null || true`); } catch (e) {}

      // GIO / GNOME
      try {
        execSync(`gio mime x-scheme-handler/http ${desktopName} 2>/dev/null || true`);
        execSync(`gio mime x-scheme-handler/https ${desktopName} 2>/dev/null || true`);
        execSync(`gio mime text/html ${desktopName} 2>/dev/null || true`);
      } catch (e) {}

      // XDG
      try {
        execSync(`xdg-settings set default-web-browser ${desktopName} 2>/dev/null || true`);
        execSync(`xdg-mime default ${desktopName} x-scheme-handler/http x-scheme-handler/https text/html application/xhtml+xml 2>/dev/null || true`);
      } catch (e) {}

      if (process.defaultApp) {
        if (process.argv.length >= 2) {
          app.setAsDefaultProtocolClient('http', process.execPath, [path.resolve(process.argv[1])]);
          app.setAsDefaultProtocolClient('https', process.execPath, [path.resolve(process.argv[1])]);
        }
      } else {
        app.setAsDefaultProtocolClient('http');
        app.setAsDefaultProtocolClient('https');
      }
      return true;
    }

    // macOS & other platforms
    if (process.defaultApp) {
      if (process.argv.length >= 2) {
        app.setAsDefaultProtocolClient('http', process.execPath, [path.resolve(process.argv[1])]);
        app.setAsDefaultProtocolClient('https', process.execPath, [path.resolve(process.argv[1])]);
      }
    } else {
      app.setAsDefaultProtocolClient('http');
      app.setAsDefaultProtocolClient('https');
    }
    return app.isDefaultProtocolClient('http');
  } catch (e) {
    console.error('Failed to set Napture as default browser:', e);
    return false;
  }
});

ipcMain.handle('save-setting', (event, { key, value }) => {
  if (key === 'customBackgroundRules') {
    value = customBackgroundRules.serializeRules(value);
  }
  const res = setSetting(key, value);
  setSetting('settings_last_modified', Date.now());
  if (key === 'performanceMode') {
    setSetting('batterySaver', value === 'battery_saver');
    applyPerformanceMode(value);
  }
  if (key === 'batterySaver') {
    const derived = value ? 'battery_saver' : 'balanced';
    setSetting('performanceMode', derived);
    applyPerformanceMode(derived);
  }
  if (key === 'customFilters' && typeof adblockCustomFilterReloader === 'function') {
    adblockCustomFilterReloader(value);
  }
  if (key === 'spellCheck') {
    for (const targetSession of getAllBrowserSessions()) {
      try { targetSession.setSpellCheckerEnabled(Boolean(value)); } catch (e) {}
    }
  }
  if (key === 'defaultZoom') {
    const factor = parseInt(value, 10) / 100;
    if (!isNaN(factor) && typeof tabViews !== 'undefined') {
      for (const view of tabViews.values()) {
        if (view && view.webContents && !view.webContents.isDestroyed()) {
          view.webContents.setZoomFactor(factor);
        }
      }
    }
  }
  // Sidebar collapsed/width are per-window. Persist as the default for new
  // windows but do not broadcast to other open windows.
  const PER_WINDOW_SETTINGS = new Set(['sidebarCollapsed', 'sidebarWidth']);
  if (!PER_WINDOW_SETTINGS.has(key)) {
    broadcastSettingChanged(key, value);
  } else if (event && event.sender && !event.sender.isDestroyed()) {
    // Echo back to the sender only so its UI stays in sync without
    // affecting other windows.
    try { event.sender.send('setting-changed', { key, value }); } catch (e) {}
  }
  if (key === 'language') {
    i18n.setActiveLanguage(value);
    broadcastLanguageChanged(value);
  }
  if (key === 'customBackgroundRules') {
    refreshAllTabBackgrounds();
  }
  if (typeof scheduleDebouncedSyncPush === 'function') {
    scheduleDebouncedSyncPush();
  }
  return res;
});

// --- Chrome extensions ---
function readToolbarLayoutSetting() {
  try {
    const parsed = JSON.parse(getSetting('toolbarLayout', '') || 'null');
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch (e) {}
  return JSON.parse(JSON.stringify(DEFAULT_TOOLBAR_LAYOUT));
}

function writeToolbarLayoutSetting(layout) {
  const json = JSON.stringify(layout);
  setSetting('toolbarLayout', json);
  broadcastSettingChanged('toolbarLayout', json);
}

function addExtensionToolbarButton(ext) {
  const layout = readToolbarLayoutSetting();
  const itemId = 'ext:' + ext.id;
  const next = layout.filter((item) => item && item.id !== itemId);
  next.push({ id: itemId, type: 'extension', extensionId: ext.id, name: ext.name, enabled: true });
  writeToolbarLayoutSetting(next);
}

function removeExtensionToolbarButton(extensionId) {
  const layout = readToolbarLayoutSetting();
  const itemId = 'ext:' + extensionId;
  writeToolbarLayoutSetting(layout.filter((item) => item && item.id !== itemId));
}

function broadcastExtensionsChanged() {
  const payload = extensionHost.list();
  for (const win of BrowserWindow.getAllWindows()) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('extensions-changed', payload);
    }
  }
  if (typeof tabViews !== 'undefined' && tabViews) {
    for (const view of tabViews.values()) {
      if (view && view.webContents && !view.webContents.isDestroyed()) {
        view.webContents.send('extensions-changed', payload);
      }
    }
  }
}

let extensionPopupView = null;
let extensionPopupFrame = null;
let extensionPopupId = null;
let extensionPopupContainerId = null;
let extensionPopupParent = null;
let extensionPopupAnchorRect = null;
let extensionPopupZoomFactor = 1;
let extensionPopupAppliedSize = null;
let extensionPopupVisible = false;
let extensionPopupShowTimer = null;

// Dismissed popups are kept alive instead of being destroyed: extensions run
// their login flow inside the popup page, so reloading it would send someone
// who hid the popup to look up a password back to the email step. Each entry
// holds a detached, hidden view that is reattached on the next open.
const suspendedExtensionPopups = new Map();
// A suspended popup still owns a renderer process, so keep only a few around
// and drop the ones nobody comes back to.
const EXTENSION_POPUP_SUSPEND_LIMIT = 4;
const EXTENSION_POPUP_SUSPEND_TTL_MS = 10 * 60 * 1000;

// The container is part of the key: a popup keeps the extension instance of the
// session it was opened in, so a tab in another container must not resume it.
function extensionPopupKey(win, extensionId, containerId) {
  const scope = containerId && containerId !== containerStore.DEFAULT_CONTAINER_ID ? ':' + containerId : '';
  return (win && !win.isDestroyed() ? win.id : -1) + ':' + extensionId + scope;
}

// Chrome sizes extension popups to their content, capped at 800x600.
const EXTENSION_POPUP_MIN_HEIGHT = 80;
const EXTENSION_POPUP_MAX_WIDTH = 800;
const EXTENSION_POPUP_MAX_HEIGHT = 600;
const EXTENSION_POPUP_DEFAULT_WIDTH = 400;
// Popups paint their own background; this shows through for pages that do not.
const EXTENSION_POPUP_BACKGROUND = '#171720';
// Menus use a 10px radius with a 1px outline, so extension popups match them.
const EXTENSION_POPUP_RADIUS = 10;
const EXTENSION_POPUP_BORDER_WIDTH = 1;
// A neutral hairline stays visible over both light and dark extension UI.
const EXTENSION_POPUP_BORDER_COLOR = 'rgba(128, 128, 128, 0.35)';

// Extension popups follow the browser's Default zoom so their UI is scaled like
// the pages next to them (zoom already accounts for the display scale factor).
function getExtensionPopupZoom() {
  try {
    const factor = parseInt(require('./db/history').getSetting('defaultZoom', '100'), 10) / 100;
    if (!isNaN(factor) && factor >= 0.5 && factor <= 3) return factor;
  } catch (e) {}
  return 1;
}

// The popup is an in-window WebContentsView anchored to the toolbar button that
// was clicked, like the Downloads and History menus, so it opens as a menu
// attached to the browser chrome instead of a floating OS window in the middle
// of the screen. Positions are in the window's content-view space.
function positionExtensionPopup(view, parentWin, rect, contentWidth, contentHeight) {
  const frame = extensionPopupFrame;
  if (!view || !frame || !parentWin || parentWin.isDestroyed()) return;
  const border = EXTENSION_POPUP_BORDER_WIDTH;
  const width = contentWidth + border * 2;
  const height = contentHeight + border * 2;
  const bounds = parentWin.getContentBounds();
  const anchor = rect || {};
  let x = typeof anchor.left === 'number' ? Math.round(anchor.left) : 8;
  // Buttons near the right edge would push the popup off-screen; align its
  // right edge to the button so it still reads as attached.
  if (typeof anchor.right === 'number' && x + width > bounds.width - 8) {
    x = Math.round(anchor.right) - width;
  }
  let y = Math.round((anchor.bottom || 0) + 6);
  if (y + height > bounds.height - 8) {
    const above = typeof anchor.top === 'number' ? Math.round(anchor.top) - height - 6 : -1;
    y = above >= 8 ? above : Math.max(8, bounds.height - height - 8);
  }
  const left = Math.min(Math.max(8, x), Math.max(8, bounds.width - width - 8));
  // The frame paints the 1px border; the page view sits inside it with matching
  // rounded corners.
  frame.setBounds({ x: left, y, width, height });
  view.setBounds({ x: border, y: border, width: contentWidth, height: contentHeight });
}

function revealExtensionPopup() {
  const view = extensionPopupView;
  const frame = extensionPopupFrame;
  if (!view || !frame || extensionPopupVisible) return;
  if (extensionPopupShowTimer) {
    clearTimeout(extensionPopupShowTimer);
    extensionPopupShowTimer = null;
  }
  extensionPopupVisible = true;
  if (typeof frame.setVisible === 'function') frame.setVisible(true);
  if (typeof view.setVisible === 'function') view.setVisible(true);
  try { view.webContents.focus(); } catch (e) {}
}

// Turns the size the popup preload reports (unscaled CSS pixels) into the size
// the view should get: the popup's design width, grown only when the content is
// wider, and a height that shrinks so short popups do not leave an empty panel.
function extensionPopupSizeFor(measurement, zoomFactor) {
  const cssWidth = Number(measurement && measurement.width) || 0;
  const cssHeight = Number(measurement && measurement.height) || 0;
  if (!(cssWidth > 0) || !(cssHeight > 0)) return null;
  const zoom = zoomFactor || 1;
  const maxWidth = Math.round(EXTENSION_POPUP_MAX_WIDTH * zoom);
  const maxHeight = Math.round(EXTENSION_POPUP_MAX_HEIGHT * zoom);
  const minHeight = Math.min(Math.round(EXTENSION_POPUP_MIN_HEIGHT * zoom), maxHeight);
  const cssTargetWidth = Math.min(
    Math.max(cssWidth, EXTENSION_POPUP_DEFAULT_WIDTH),
    EXTENSION_POPUP_MAX_WIDTH
  );
  return {
    width: Math.round(cssTargetWidth * zoom),
    height: Math.min(Math.max(Math.round(cssHeight * zoom), minHeight), maxHeight)
  };
}

function fitExtensionPopupToContent(measurement) {
  const view = extensionPopupView;
  const parentWin = extensionPopupParent;
  if (!view || !parentWin || parentWin.isDestroyed()) return;
  const size = extensionPopupSizeFor(measurement, extensionPopupZoomFactor);
  if (!size) return;
  const width = size.width;
  const height = size.height;
  if (extensionPopupAppliedSize &&
      extensionPopupAppliedSize.width === width &&
      extensionPopupAppliedSize.height === height) {
    revealExtensionPopup();
    return;
  }
  extensionPopupAppliedSize = { width, height };
  positionExtensionPopup(view, parentWin, extensionPopupAnchorRect, width, height);
  revealExtensionPopup();
}

// Hides the popup and keeps its page alive, hidden and detached, so the
// extension's own state survives: a password manager stays on its password step
// while the user looks the password up somewhere else. Pass { destroy: true }
// when the popup can never come back (extension removed, window closed).
function hideExtensionPopup(win, options) {
  if (extensionPopupShowTimer) {
    clearTimeout(extensionPopupShowTimer);
    extensionPopupShowTimer = null;
  }
  const view = extensionPopupView;
  const frame = extensionPopupFrame;
  const extensionId = extensionPopupId;
  const containerId = extensionPopupContainerId;
  const zoom = extensionPopupZoomFactor;
  const appliedSize = extensionPopupAppliedSize;
  const wasVisible = extensionPopupVisible;
  const parentWin = win && !win.isDestroyed() ? win : extensionPopupParent;
  extensionPopupView = null;
  extensionPopupFrame = null;
  extensionPopupId = null;
  extensionPopupContainerId = null;
  extensionPopupParent = null;
  extensionPopupAnchorRect = null;
  extensionPopupZoomFactor = 1;
  extensionPopupAppliedSize = null;
  extensionPopupVisible = false;
  try {
    if (frame && parentWin && !parentWin.isDestroyed() && parentWin.contentView &&
        parentWin.contentView.children.includes(frame)) {
      parentWin.contentView.removeChildView(frame);
    }
  } catch (e) {}
  const suspended = !!(view && extensionId && !(options && options.destroy) &&
    suspendExtensionPopup(parentWin, { view, frame, extensionId, containerId, zoom, size: appliedSize }));
  if (view && !suspended) {
    try {
      if (view.webContents && !view.webContents.isDestroyed()) view.webContents.destroy();
    } catch (e) {}
  }
  if (parentWin && !parentWin.isDestroyed()) {
    const state = getWindowState(parentWin);
    if (state) {
      state.extensionPopupView = null;
      state.extensionPopupId = null;
    }
    if (wasVisible) {
      const activeView = getActiveView(parentWin);
      if (activeView && activeView.webContents && !activeView.webContents.isDestroyed()) {
        try { activeView.webContents.focus(); } catch (e) {}
      }
    }
  }
}

// Parks a dismissed popup: the renderer keeps running (and keeps its page
// state) with the view hidden, ready to be reattached by resumeExtensionPopup.
function suspendExtensionPopup(parentWin, popup) {
  if (!parentWin || parentWin.isDestroyed() || !popup || !popup.view || !popup.extensionId) return false;
  const contents = popup.view.webContents;
  if (!contents || contents.isDestroyed()) return false;
  const key = extensionPopupKey(parentWin, popup.extensionId, popup.containerId);
  destroySuspendedExtensionPopup(key);
  const record = {
    view: popup.view,
    frame: popup.frame || null,
    extensionId: popup.extensionId,
    containerId: popup.containerId || null,
    parentWin,
    zoom: popup.zoom || 1,
    size: popup.size || null,
    suspendedAt: Date.now(),
    timer: null
  };
  try {
    if (record.frame && typeof record.frame.setVisible === 'function') record.frame.setVisible(false);
  } catch (e) {}
  try {
    if (typeof record.view.setVisible === 'function') record.view.setVisible(false);
  } catch (e) {}
  suspendedExtensionPopups.set(key, record);
  evictSuspendedExtensionPopups(key);
  record.timer = setTimeout(() => {
    if (suspendedExtensionPopups.get(key) !== record) return;
    destroySuspendedExtensionPopup(key);
  }, EXTENSION_POPUP_SUSPEND_TTL_MS);
  if (record.timer.unref) record.timer.unref();
  return true;
}

function destroySuspendedExtensionPopup(key) {
  const record = suspendedExtensionPopups.get(key);
  if (!record) return;
  suspendedExtensionPopups.delete(key);
  if (record.timer) {
    clearTimeout(record.timer);
    record.timer = null;
  }
  try {
    if (record.frame && record.parentWin && !record.parentWin.isDestroyed() &&
        record.parentWin.contentView && record.parentWin.contentView.children.includes(record.frame)) {
      record.parentWin.contentView.removeChildView(record.frame);
    }
  } catch (e) {}
  try {
    if (record.view && record.view.webContents && !record.view.webContents.isDestroyed()) {
      record.view.webContents.destroy();
    }
  } catch (e) {}
}

function evictSuspendedExtensionPopups(keepKey) {
  if (suspendedExtensionPopups.size <= EXTENSION_POPUP_SUSPEND_LIMIT) return;
  const oldest = Array.from(suspendedExtensionPopups.entries())
    .filter(([key]) => key !== keepKey)
    .sort((a, b) => (a[1].suspendedAt || 0) - (b[1].suspendedAt || 0));
  while (suspendedExtensionPopups.size > EXTENSION_POPUP_SUSPEND_LIMIT && oldest.length) {
    destroySuspendedExtensionPopup(oldest.shift()[0]);
  }
}

function destroySuspendedExtensionPopupsForWindow(win) {
  if (!win) return;
  const keys = [];
  for (const [key, record] of suspendedExtensionPopups) {
    if (!record || record.parentWin === win) keys.push(key);
  }
  for (const key of keys) destroySuspendedExtensionPopup(key);
}

function destroyExtensionPopupsForExtension(extensionId) {
  if (!extensionId) return;
  if (extensionPopupId === extensionId) {
    hideExtensionPopup(extensionPopupParent, { destroy: true });
  }
  const keys = [];
  for (const [key, record] of suspendedExtensionPopups) {
    if (record && record.extensionId === extensionId) keys.push(key);
  }
  for (const key of keys) destroySuspendedExtensionPopup(key);
}

// Reattaches a suspended popup instead of loading the extension page again, so
// the user comes back to the screen and values they left behind.
function resumeExtensionPopup(parentWin, extensionId, rect, containerId) {
  if (!parentWin || parentWin.isDestroyed() || !extensionId) return false;
  const key = extensionPopupKey(parentWin, extensionId, containerId);
  const record = suspendedExtensionPopups.get(key);
  if (!record) return false;
  suspendedExtensionPopups.delete(key);
  if (record.timer) {
    clearTimeout(record.timer);
    record.timer = null;
  }
  const view = record.view;
  const frame = record.frame;
  if (!view || !frame || !view.webContents || view.webContents.isDestroyed()) return false;

  extensionPopupView = view;
  extensionPopupFrame = frame;
  extensionPopupId = extensionId;
  extensionPopupContainerId = record.containerId || containerStore.DEFAULT_CONTAINER_ID;
  extensionPopupParent = parentWin;
  extensionPopupAnchorRect = rect;
  extensionPopupZoomFactor = record.zoom || 1;
  extensionPopupAppliedSize = record.size || null;
  extensionPopupVisible = false;

  // Restore the view so the popup's own IPC still resolves to this window.
  const state = getWindowState(parentWin);
  if (state) {
    state.extensionPopupView = view;
    state.extensionPopupId = extensionId;
  }

  try {
    if (parentWin.contentView && parentWin.contentView.children &&
        !parentWin.contentView.children.includes(frame)) {
      parentWin.contentView.addChildView(frame);
    }
  } catch (e) {}

  const size = record.size || {
    width: Math.round(EXTENSION_POPUP_DEFAULT_WIDTH * extensionPopupZoomFactor),
    height: Math.round(300 * extensionPopupZoomFactor)
  };
  positionExtensionPopup(view, parentWin, rect, size.width, size.height);
  extensionPopupAppliedSize = size;
  revealExtensionPopup();
  // The popup may have moved to another screen while it was hidden (email step
  // to password step); measure again so it does not reopen at a stale height.
  try { view.webContents.send('extensions:popup-measure'); } catch (e) {}
  return true;
}

ipcMain.on('extensions:popup-resize', (event, measurement) => {
  if (extensionPopupView && extensionPopupView.webContents === event.sender) {
    fitExtensionPopupToContent(measurement);
    return;
  }
  // A suspended popup may still move to a different screen while hidden;
  // remember the new size so it reopens at the right height.
  for (const record of suspendedExtensionPopups.values()) {
    if (record.view && record.view.webContents === event.sender) {
      record.size = extensionPopupSizeFor(measurement, record.zoom) || record.size;
      return;
    }
  }
});

ipcMain.on('extensions:popup-zoom', (event) => {
  event.returnValue = extensionPopupView && extensionPopupView.webContents === event.sender
    ? extensionPopupZoomFactor
    : 1;
});

ipcMain.on('hide-extension-popup', (event) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  if (win && !win.isDestroyed()) hideExtensionPopup(win);
});

function openExtensionPopup(event, payload) {
  const extensionId = payload && payload.extensionId;
  const rect = (payload && payload.rect) || {};
  const popupUrl = extensionHost.getPopupUrl(extensionId);
  const parentWin = getWindowFromWebContents(event.sender) || BrowserWindow.fromWebContents(event.sender);
  if (popupUrl) {
    const now = Date.now();
    if (now - (extensionMenuSyncAt.get(extensionId) || 0) > 4000) {
      extensionMenuSyncAt.set(extensionId, now);
      refreshExtensionContextMenus(extensionId).catch(() => {});
    }
  }
  if (!popupUrl || !parentWin || parentWin.isDestroyed()) return;
  const state = getWindowState(parentWin);
  if (!state) return;

  // Chrome serves every tab from one extension instance, but Electron keeps an
  // extension registry per session and a container tab renders in its own. Open
  // the popup in that same session so its tabs/scripting calls act on the tab
  // it was opened from instead of failing to find it.
  let popupContainerId = containerStore.DEFAULT_CONTAINER_ID;
  let popupSession = null;
  try {
    const activeContainerId = getTabContainerId(state.activeTabId);
    if (activeContainerId !== containerStore.DEFAULT_CONTAINER_ID) {
      popupContainerId = activeContainerId;
      popupSession = ensureContainerSessionConfigured(activeContainerId);
    }
  } catch (e) {
    popupContainerId = containerStore.DEFAULT_CONTAINER_ID;
    popupSession = null;
  }

  // Clicking the same toolbar button again closes the popup; a different button
  // replaces it, the way Chrome's extension menu behaves.
  if (extensionPopupView && extensionPopupId === extensionId && extensionPopupParent === parentWin &&
      extensionPopupContainerId === popupContainerId) {
    hideExtensionPopup(parentWin);
    return;
  }
  if (extensionPopupView) hideExtensionPopup(extensionPopupParent || parentWin);

  hideContextMenu(parentWin);
  hideOmnibarPopup(parentWin);
  if (state.isPageColorPickerVisible) hidePageColorPicker(parentWin, state);

  // A dismissed popup keeps its page alive, so reopening the same extension
  // returns to the login step the user left instead of reloading the popup.
  if (resumeExtensionPopup(parentWin, extensionId, rect, popupContainerId)) return;

  const zoom = getExtensionPopupZoom();
  // A plain frame view paints the 1px outline behind the popup; the popup page
  // itself is inset by that width and has matching rounded corners.
  const frame = new View();
  frame.setBackgroundColor(EXTENSION_POPUP_BORDER_COLOR);
  if (typeof frame.setBorderRadius === 'function') frame.setBorderRadius(EXTENSION_POPUP_RADIUS);
  if (typeof frame.setVisible === 'function') frame.setVisible(false);
  frame.setBounds({ x: 0, y: 0, width: 0, height: 0 });

  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'extension-popup-preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      ...(popupSession ? { session: popupSession } : {})
    }
  });
  view.setBackgroundColor(EXTENSION_POPUP_BACKGROUND);
  if (typeof view.setBorderRadius === 'function') {
    view.setBorderRadius(Math.max(0, EXTENSION_POPUP_RADIUS - EXTENSION_POPUP_BORDER_WIDTH));
  }
  // Stay hidden until the page reports its size so the panel never flashes at
  // the wrong size.
  if (typeof view.setVisible === 'function') view.setVisible(false);
  view.setBounds({
    x: EXTENSION_POPUP_BORDER_WIDTH,
    y: EXTENSION_POPUP_BORDER_WIDTH,
    width: 0,
    height: 0
  });
  frame.addChildView(view);

  extensionPopupView = view;
  extensionPopupFrame = frame;
  extensionPopupId = extensionId;
  extensionPopupContainerId = popupContainerId;
  extensionPopupParent = parentWin;
  extensionPopupAnchorRect = rect;
  extensionPopupZoomFactor = zoom;
  extensionPopupAppliedSize = null;
  extensionPopupVisible = false;
  state.extensionPopupView = view;
  state.extensionPopupId = extensionId;

  // Escape closes the popup like an extension menu in Chrome. Listening on the
  // webContents also catches keys pressed inside the popup's iframes.
  view.webContents.on('before-input-event', (event, input) => {
    if (input && input.type === 'keyDown' && input.key === 'Escape') {
      hideExtensionPopup(parentWin);
    }
  });

  // Extensions may close their own popup with window.close(); drop the overlay
  // bookkeeping so the next open starts clean.
  view.webContents.on('destroyed', () => {
    // The page may have been suspended (hidden but kept alive); forget that
    // record too so the next open starts from a clean popup.
    const suspendedKey = extensionPopupKey(parentWin, extensionId, popupContainerId);
    if (suspendedExtensionPopups.has(suspendedKey)) destroySuspendedExtensionPopup(suspendedKey);
    if (extensionPopupView !== view) return;
    const frameToRemove = extensionPopupFrame;
    extensionPopupView = null;
    extensionPopupFrame = null;
    extensionPopupId = null;
    extensionPopupParent = null;
    extensionPopupAnchorRect = null;
    extensionPopupZoomFactor = 1;
    extensionPopupAppliedSize = null;
    extensionPopupVisible = false;
    if (state.extensionPopupView === view) {
      state.extensionPopupView = null;
      state.extensionPopupId = null;
    }
    try {
      if (frameToRemove && parentWin && !parentWin.isDestroyed() && parentWin.contentView &&
          parentWin.contentView.children.includes(frameToRemove)) {
        parentWin.contentView.removeChildView(frameToRemove);
      }
    } catch (e) {}
  });

  // target="_blank" links and window.open() inside an extension popup behave
  // like they do in Chrome: the page opens in a normal Napture tab.
  view.webContents.setWindowOpenHandler((details) => {
    const targetUrl = details && details.url;
    if (targetUrl && targetUrl !== 'about:blank') openExtensionTab({ url: targetUrl }, view.webContents);
    return { action: 'deny' };
  });

  if (parentWin.contentView && parentWin.contentView.children && !parentWin.contentView.children.includes(frame)) {
    parentWin.contentView.addChildView(frame);
  }

  view.webContents.loadURL(popupUrl).then(() => {
    if (extensionPopupView !== view || extensionPopupVisible) return;
    // The page normally reports its size before this; if it does not, fall back
    // to a menu-sized panel rather than staying invisible.
    extensionPopupShowTimer = setTimeout(() => {
      extensionPopupShowTimer = null;
      if (extensionPopupView !== view || extensionPopupVisible) return;
      const width = Math.round(EXTENSION_POPUP_DEFAULT_WIDTH * zoom);
      const height = Math.round(300 * zoom);
      extensionPopupAppliedSize = { width, height };
      positionExtensionPopup(view, parentWin, rect, width, height);
      revealExtensionPopup();
    }, 400);
    if (extensionPopupShowTimer.unref) extensionPopupShowTimer.unref();
  }).catch((err) => {
    console.error('[Extensions] Failed to load popup:', err);
    if (extensionPopupView === view) hideExtensionPopup(parentWin);
  });
}

// Tabs opened by extension popups through chrome.tabs.create.
// These are regular Napture tabs: we ask the window renderer to create one and
// keep a synthetic chrome.tabs entry so the extension can query/focus it.
const extensionTabs = new Map();
let nextExtensionTabId = 100000;

// Electron's own tabs API has no knowledge of the WebContentsViews Napture uses
// for tabs, so extension pages get a Chrome-shaped view of the browser's real
// tabs (plus the synthetic tabs extensions created themselves).
function getTabViewUrl(view) {
  try {
    return view && view.webContents && !view.webContents.isDestroyed() ? view.webContents.getURL() : '';
  } catch (e) {
    return '';
  }
}

function getTabViewTitle(view) {
  try {
    return view && view.webContents && !view.webContents.isDestroyed() ? view.webContents.getTitle() : '';
  } catch (e) {
    return '';
  }
}

function getWindowTabsSnapshot(win) {
  const tabs = [];
  if (!win || win.isDestroyed()) return tabs;
  const state = getWindowState(win);
  if (!state) return tabs;
  let index = 0;
  for (const tabId of state.tabs) {
    const view = tabViews.get(tabId);
    let url = getTabViewUrl(view);
    let title = getTabViewTitle(view);
    let status = 'complete';
    if (view && view.webContents && !view.webContents.isDestroyed()) {
      try { if (view.webContents.isLoading()) status = 'loading'; } catch (e) {}
    } else if (state.sleptTabs && state.sleptTabs.has(tabId)) {
      const info = state.sleepingTabInfo && state.sleepingTabInfo.get(tabId);
      if (info) {
        url = info.url || url;
        title = info.title || title;
      }
      status = 'unloaded';
    }
    const active = state.activeTabId === tabId;
    tabs.push({
      id: tabId,
      windowId: win.id,
      index: index++,
      active,
      highlighted: active,
      selected: active,
      pinned: !!(state.pinnedTabs && state.pinnedTabs.has(tabId)),
      incognito: false,
      url,
      title,
      status,
      audible: false,
      mutedInfo: { muted: false },
      discarded: status === 'unloaded',
      autoDiscardable: true,
      groupId: -1
    });
  }
  return tabs;
}

// chrome.contextMenus registration happens in the extension's worker, which
// cannot reach the main process. Extension pages can, so a hidden page in the
// extension's origin reads the registry the worker stored and hands it over.
// Menus registered from an extension page (popup/options) live in their own
// key, so neither registry overwrites the other; both are merged here.
const EXTENSION_CONTEXT_MENU_KEY = '__napture_context_menus_v1';
const EXTENSION_CONTEXT_MENU_PAGE_KEY = '__napture_context_menus_page_v1';
const extensionContextMenus = new Map();
const extensionMenuSyncAt = new Map();

function withExtensionPage(extensionId, script, timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (!extensionId) return resolve(null);
    let view = null;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (view && view.webContents && !view.webContents.isDestroyed()) view.webContents.close();
      } catch (e) {}
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      view = new WebContentsView({
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
      });
      view.setBounds({ x: 0, y: 0, width: 1, height: 1 });
      view.webContents.loadURL('chrome-extension://' + extensionId + '/manifest.json')
        .then(() => {
          if (settled) return undefined;
          return view.webContents.executeJavaScript(script, true).then(finish, () => finish(null));
        })
        .catch(() => finish(null));
    } catch (e) {
      finish(null);
    }
  });
}

function refreshExtensionContextMenus(extensionId) {
  if (!extensionId) return Promise.resolve(null);
  const workerKey = JSON.stringify(EXTENSION_CONTEXT_MENU_KEY);
  const pageKey = JSON.stringify(EXTENSION_CONTEXT_MENU_PAGE_KEY);
  const script = '(function(){return new Promise(function(resolve){try{' +
    'var local = chrome.storage.local;' +
    'function read(key, done){try{' +
    'local.get(key, function(data){' +
    'var items = data && data[key];' +
    'done(Array.isArray(items) ? items : []);});' +
    '}catch(e){done([]);}}' +
    'read(' + workerKey + ', function(workerItems){' +
    'read(' + pageKey + ', function(pageItems){' +
    'resolve(workerItems.concat(pageItems));});});' +
    '}catch(e){resolve([]);}});})()';
  return withExtensionPage(extensionId, script, 3500).then((items) => {
    if (Array.isArray(items)) extensionContextMenus.set(extensionId, items);
    return Array.isArray(items) ? items : extensionContextMenus.get(extensionId) || null;
  });
}

// An extension page that changes its menus asks for an immediate re-read. The
// page URL carries the extension id, which is all the registry needs.
function extensionIdFromWebContents(senderWebContents) {
  let url = '';
  try {
    if (senderWebContents && !senderWebContents.isDestroyed()) url = senderWebContents.getURL() || '';
  } catch (e) {}
  const match = /^chrome-extension:\/\/([^/?#]+)/.exec(url);
  if (match) return match[1];
  try {
    const frameUrl = senderWebContents && senderWebContents.mainFrame && senderWebContents.mainFrame.url;
    const frameMatch = /^chrome-extension:\/\/([^/?#]+)/.exec(frameUrl || '');
    if (frameMatch) return frameMatch[1];
  } catch (e) {}
  return '';
}

function refreshAllExtensionContextMenus() {
  let list = [];
  try { list = extensionHost.list(); } catch (e) {}
  return Promise.all(list.map((ext) => refreshExtensionContextMenus(ext.id)));
}

// Called from a right-click; throttled so a menu that shows nothing yet only
// costs one hidden page per extension every few seconds.
function requestExtensionContextMenuRefresh() {
  let list = [];
  try { list = extensionHost.list(); } catch (e) {}
  const now = Date.now();
  for (const ext of list) {
    if (now - (extensionMenuSyncAt.get(ext.id) || 0) < 4000) continue;
    extensionMenuSyncAt.set(ext.id, now);
    refreshExtensionContextMenus(ext.id).catch(() => {});
  }
}

function extensionContextMenuInfo(params, targetWebContents) {
  let pageUrl = '';
  try {
    if (targetWebContents && !targetWebContents.isDestroyed()) pageUrl = targetWebContents.getURL() || '';
  } catch (e) {}
  return {
    pageUrl,
    frameUrl: (params && params.frameURL) || pageUrl,
    editable: !!(params && params.isEditable),
    selectionText: params && typeof params.selectionText === 'string' ? params.selectionText : '',
    linkUrl: params && params.linkURL ? params.linkURL : undefined,
    srcUrl: params && params.srcURL ? params.srcURL : undefined,
    mediaType: params && params.mediaType ? params.mediaType : 'none',
    frameId: 0
  };
}

function extensionContextMenuMatches(item, info) {
  const contexts = Array.isArray(item.contexts) && item.contexts.length ? item.contexts : ['page'];
  if (contexts.indexOf('all') === -1) {
    const hit = contexts.some((context) => {
      switch (context) {
        case 'page': return !info.linkUrl && !info.selectionText && !info.editable && info.mediaType === 'none';
        case 'frame': return true;
        case 'selection': return !!info.selectionText;
        case 'link': return !!info.linkUrl;
        case 'editable': return !!info.editable;
        case 'image': return info.mediaType === 'image';
        case 'video': return info.mediaType === 'video';
        case 'audio': return info.mediaType === 'audio';
        default: return false;
      }
    });
    if (!hit) return false;
  }
  if (Array.isArray(item.documentUrlPatterns) && item.documentUrlPatterns.length) {
    if (!item.documentUrlPatterns.some((pattern) => tabUrlMatchesPattern(info.pageUrl, pattern))) return false;
  }
  if (Array.isArray(item.targetUrlPatterns) && item.targetUrlPatterns.length) {
    const target = info.linkUrl || info.srcUrl;
    if (!target || !item.targetUrlPatterns.some((pattern) => tabUrlMatchesPattern(target, pattern))) return false;
  }
  return true;
}

function extensionContextMenuLabel(item, info) {
  let title = typeof item.title === 'string' ? item.title : '';
  if (title.indexOf('%s') !== -1) {
    const selected = info.selectionText.trim();
    title = title.replace(/%s/g, selected.length > 24 ? selected.slice(0, 24) + '...' : selected);
  }
  if ((item.type === 'checkbox' || item.type === 'radio') && item.checked) title = '\u2713 ' + title;
  return title;
}

function sendExtensionContextMenuClick(extensionId, item, info, win) {
  let tab = null;
  try {
    const state = win && !win.isDestroyed() ? getWindowState(win) : null;
    if (state && state.activeTabId) {
      tab = getWindowTabsSnapshot(win).find((entry) => entry.id === state.activeTabId) || null;
    }
  } catch (e) {}
  const payload = {
    type: '__napture_context_menu_clicked',
    info: Object.assign({}, info, {
      menuItemId: item.id,
      parentMenuItemId: item.parentId === null || item.parentId === undefined ? undefined : item.parentId,
      wasChecked: item.type === 'checkbox' || item.type === 'radio' ? item.checked === true : undefined
    }),
    tab
  };
  const script = '(function(){return new Promise(function(resolve){try{' +
    'chrome.runtime.sendMessage(' + JSON.stringify(payload) + ', function(){resolve(true);});' +
    '}catch(e){resolve(false);}});})()';
  withExtensionPage(extensionId, script, 3000);
}

function buildExtensionContextMenuEntries(params, targetWebContents, win) {
  // Workers register menus asynchronously; make sure every installed extension
  // has been asked for its registry at least once (throttled per extension).
  let installed = [];
  try { installed = extensionHost.list(); } catch (e) {}
  if (!extensionContextMenus.size || installed.some((ext) => !extensionContextMenus.has(ext.id))) {
    requestExtensionContextMenuRefresh();
    if (!extensionContextMenus.size) return [];
  }
  const info = extensionContextMenuInfo(params, targetWebContents);
  const entries = [];
  for (const [extensionId, items] of extensionContextMenus) {
    if (!Array.isArray(items) || !items.length) continue;
    const visible = items.filter((item) => item && item.title && item.visible !== false);
    if (!visible.length) continue;
    const childrenOf = (parentId) => visible.filter((item) => {
      const itemParent = item.parentId === null || item.parentId === undefined ? null : String(item.parentId);
      return itemParent === parentId && extensionContextMenuMatches(item, info);
    });
    const build = (parentId) => childrenOf(parentId).map((item) => {
      const entry = { label: extensionContextMenuLabel(item, info), enabled: item.enabled !== false };
      const children = build(String(item.id));
      if (children.length) entry.submenu = children;
      else entry.click = () => sendExtensionContextMenuClick(extensionId, item, info, win);
      return entry;
    });
    const roots = build(null);
    if (!roots.length) continue;
    if (roots.length === 1) {
      entries.push(roots[0]);
    } else {
      const descriptor = extensionHost.getDescriptor(extensionId);
      entries.push({ label: (descriptor && descriptor.name) || extensionId, submenu: roots });
    }
  }
  return entries;
}

function collectExtensionTabs() {
  const tabs = [];
  for (const win of browserWindows) {
    if (!win || win.isDestroyed()) continue;
    for (const tab of getWindowTabsSnapshot(win)) tabs.push(tab);
  }
  for (const tab of extensionTabs.values()) tabs.push({ ...tab });
  return tabs;
}

// Electron exposes no chrome.windows API, but password managers read it while
// they start (1Password needs WINDOW_ID_NONE, LastPass watches onFocusChanged).
// Describe Napture's real windows the way Chrome describes its own.
function collectExtensionWindows(populate) {
  const windows = [];
  let focused = null;
  try { focused = BrowserWindow.getFocusedWindow(); } catch (e) {}
  for (const win of browserWindows) {
    if (!win || win.isDestroyed()) continue;
    let state = 'normal';
    try {
      if (win.isMinimized()) state = 'minimized';
      else if (win.isFullScreen()) state = 'fullscreen';
      else if (win.isMaximized()) state = 'maximized';
    } catch (e) {}
    let bounds = {};
    try { bounds = win.getBounds() || {}; } catch (e) {}
    const descriptor = {
      id: win.id,
      focused: !!focused && !focused.isDestroyed() && focused.id === win.id,
      alwaysOnTop: false,
      incognito: false,
      type: 'normal',
      state,
      left: bounds.x || 0,
      top: bounds.y || 0,
      width: bounds.width || 0,
      height: bounds.height || 0
    };
    if (populate) descriptor.tabs = getWindowTabsSnapshot(win);
    windows.push(descriptor);
  }
  return windows;
}

// Chrome match patterns (e.g. *://*.example.com/*) used by tabs.query({url}).
function tabUrlMatchesPattern(url, pattern) {
  if (!url || !pattern) return false;
  if (pattern === '<all_urls>') return true;
  const match = String(pattern).match(/^(\*|https?|file|ftp):\/\/([^/]*)(\/.*)?$/i);
  if (!match) return String(url).startsWith(String(pattern).replace(/\*/g, ''));
  let parsed;
  try { parsed = new URL(url); } catch (e) { return false; }
  const scheme = match[1].toLowerCase();
  if (scheme === '*') {
    // Chrome's * scheme only covers web schemes, not chrome-extension://.
    if (!/^(https?|wss?):$/.test(parsed.protocol)) return false;
  } else if (parsed.protocol.replace(':', '').toLowerCase() !== scheme) {
    return false;
  }
  const host = match[2].toLowerCase();
  const urlHost = parsed.hostname.toLowerCase();
  if (host !== '*') {
    if (host.startsWith('*.')) {
      const base = host.slice(2);
      if (urlHost !== base && !urlHost.endsWith('.' + base)) return false;
    } else if (urlHost !== host) {
      return false;
    }
  }
  const path = match[3] || '/*';
  const pathSource = path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  try {
    return new RegExp('^' + pathSource + '$').test(parsed.pathname + parsed.search);
  } catch (e) {
    return false;
  }
}

function tabMatchesQuery(tab, query, context) {
  if (!query) return true;
  if (typeof query.active === 'boolean' && tab.active !== query.active) return false;
  if (typeof query.highlighted === 'boolean' && tab.highlighted !== query.highlighted) return false;
  if (typeof query.pinned === 'boolean' && tab.pinned !== query.pinned) return false;
  if (typeof query.discarded === 'boolean' && tab.discarded !== query.discarded) return false;
  if (typeof query.index === 'number' && tab.index !== query.index) return false;
  if (typeof query.windowId === 'number' && tab.windowId !== query.windowId) return false;
  if (typeof query.status === 'string' && tab.status !== query.status) return false;
  if (query.currentWindow === true && tab.windowId !== context.currentWindowId) return false;
  if (query.lastFocusedWindow === true && tab.windowId !== context.lastFocusedWindowId) return false;
  if (typeof query.title === 'string') {
    const titleSource = query.title.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    try {
      if (!new RegExp('^' + titleSource + '$').test(tab.title || '')) return false;
    } catch (e) {
      if (!(tab.title || '').includes(query.title)) return false;
    }
  }
  if (query.url) {
    const patterns = Array.isArray(query.url) ? query.url : [query.url];
    if (!patterns.some((p) => tabUrlMatchesPattern(tab.url, p))) return false;
  }
  if (typeof query.audible === 'boolean' && tab.audible !== query.audible) return false;
  if (typeof query.muted === 'boolean' && (tab.mutedInfo ? tab.mutedInfo.muted : false) !== query.muted) return false;
  return true;
}

function findRealTabLocation(tabId) {
  for (const win of browserWindows) {
    if (!win || win.isDestroyed()) continue;
    const state = getWindowState(win);
    if (state && state.tabs.has(tabId)) return { win, state, view: tabViews.get(tabId) || null };
  }
  return null;
}

// Extensions act while their popup has focus, so the focused window is the popup
// itself (which ignores open-url-in-new-tab). Target the popup's parent app
// window, or the browser window that owns the extension page that asked (a
// full-page extension view runs in a normal Napture tab).
function getExtensionTargetWindow(senderWebContents) {
  if (senderWebContents && !senderWebContents.isDestroyed()) {
    const senderWin = getWindowFromWebContents(senderWebContents);
    if (senderWin && !senderWin.isDestroyed() && browserWindows.has(senderWin)) return senderWin;
  }
  if (extensionPopupParent && !extensionPopupParent.isDestroyed()) return extensionPopupParent;
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && browserWindows.has(focused)) return focused;
  for (const win of browserWindows) {
    if (win && !win.isDestroyed()) return win;
  }
  return null;
}

function openExtensionTab(props, senderWebContents) {
  const url = props && typeof props.url === 'string' && props.url ? props.url : 'about:blank';
  const id = nextExtensionTabId++;
  const win = getExtensionTargetWindow(senderWebContents);
  const tab = {
    id,
    windowId: win && !win.isDestroyed() ? win.id : -1,
    index: 0,
    active: true,
    highlighted: true,
    selected: true,
    pinned: false,
    incognito: false,
    url,
    title: '',
    status: 'complete',
    audible: false,
    mutedInfo: { muted: false },
    discarded: false,
    autoDiscardable: true,
    groupId: -1
  };
  extensionTabs.set(id, tab);

  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    win.webContents.send('open-url-in-new-tab', { url });
  }

  return tab;
}

ipcMain.handle('extensions:tabs-create', (event, props) => openExtensionTab(props, event.sender));

// chrome.windows.create is how extensions open a persistent popout: Bitwarden
// routes its import page through one, so a missing method left the menu item
// looking dead. Napture opens that page in a tab, the same mapping used for
// extension sign-in and settings links; the page outlives the toolbar popup
// closing itself and the extension gets back the window descriptor it asked for.
ipcMain.handle('extensions:windows-create', (event, options) => {
  const request = options && typeof options === 'object' ? options : {};
  const win = getExtensionTargetWindow(event.sender) || BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return null;
  const tab = openExtensionTab(
    { url: typeof request.url === 'string' ? request.url : '' },
    event.sender
  );
  const windowInfo = collectExtensionWindows(false).find((entry) => entry.id === win.id) || null;
  if (!windowInfo) return null;
  windowInfo.tabs = getWindowTabsSnapshot(win).concat(tab ? [tab] : []);
  return windowInfo;
});

ipcMain.on('extensions:context-menus-changed', (event) => {
  const extensionId = extensionIdFromWebContents(event.sender);
  if (!extensionId) return;
  refreshExtensionContextMenus(extensionId).catch(() => {});
});

ipcMain.handle('extensions:tabs-update', (event, { id, props }) => {
  const request = props || {};
  const synthetic = extensionTabs.get(id);
  if (synthetic) {
    const nextUrl = typeof request.url === 'string' ? request.url : '';
    if (nextUrl && nextUrl !== synthetic.url) {
      synthetic.url = nextUrl;
      const win = getExtensionTargetWindow(event.sender);
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        win.webContents.send('open-url-in-new-tab', { url: nextUrl });
      }
    }
    return synthetic;
  }

  const location = findRealTabLocation(id);
  if (!location) return null;
  if (typeof request.url === 'string' && request.url && location.view) {
    try { location.view.webContents.loadURL(request.url); } catch (e) {}
  }
  if (request.active === true) {
    try {
      if (location.win.isMinimized()) location.win.restore();
      location.win.show();
      location.win.focus();
      location.win.webContents.send('activate-tab', { tabId: id });
    } catch (e) {}
  }
  return collectExtensionTabs().find((tab) => tab.id === id) || null;
});

ipcMain.handle('extensions:tabs-get', (event, id) => {
  return collectExtensionTabs().find((tab) => tab.id === id) || null;
});

// Chrome returns undefined from tabs.getCurrent() outside a tab (popup) and the
// calling tab itself when the extension page runs in a normal tab.
ipcMain.handle('extensions:tabs-get-current', (event) => {
  const win = getWindowFromWebContents(event.sender);
  if (!win || win.isDestroyed()) return null;
  const state = getWindowState(win);
  if (!state) return null;
  for (const tabId of state.tabs) {
    const view = tabViews.get(tabId);
    if (view && view.webContents === event.sender) {
      return getWindowTabsSnapshot(win).find((tab) => tab.id === tabId) || null;
    }
  }
  return null;
});

ipcMain.handle('extensions:tabs-reload', (event, id) => {
  const location = findRealTabLocation(id);
  if (!location || !location.view || !location.view.webContents || location.view.webContents.isDestroyed()) return false;
  try { location.view.webContents.reload(); } catch (e) { return false; }
  return true;
});

ipcMain.handle('extensions:tabs-query', (event, query) => {
  const senderWin = getWindowFromWebContents(event.sender);
  const focusedWin = BrowserWindow.getFocusedWindow();
  const context = {
    currentWindowId: senderWin && !senderWin.isDestroyed() ? senderWin.id : -1,
    lastFocusedWindowId: focusedWin && !focusedWin.isDestroyed() ? focusedWin.id : -1
  };
  return collectExtensionTabs().filter((tab) => tabMatchesQuery(tab, query || {}, context));
});

// Service workers cannot reach the tab bridge. Extension popups publish this
// snapshot into the extension's own storage while they are open, which lets the
// worker's chrome.tabs shim answer background queries (Proton Pass asks its
// worker about the active tab when the popup opens).
ipcMain.on('extensions:tabs-snapshot', (event) => {
  const win = getWindowFromWebContents(event.sender);
  event.returnValue = win && !win.isDestroyed()
    ? { windowId: win.id, updatedAt: Date.now(), tabs: getWindowTabsSnapshot(win) }
    : { windowId: null, updatedAt: Date.now(), tabs: [] };
});

ipcMain.handle('extensions:window-update', (event, { id, props }) => {
  const win = BrowserWindow.fromId(id);
  if (!win || win.isDestroyed()) return null;
  if (!props || props.focused !== false) win.focus();
  return { id: win.id, focused: true };
});

ipcMain.handle('extensions:windows-get-all', (event, options) => {
  return collectExtensionWindows(!!(options && options.populate));
});

ipcMain.handle('extensions:windows-get', (event, request) => {
  const id = request && typeof request === 'object' ? request.id : request;
  const options = request && typeof request === 'object' ? request.options : null;
  const windows = collectExtensionWindows(!!(options && options.populate));
  if (id === -2) return windows.find((win) => win.focused) || windows[0] || null;
  return windows.find((win) => win.id === id) || null;
});

ipcMain.handle('extensions:windows-get-last-focused', (event, options) => {
  const windows = collectExtensionWindows(!!(options && options.populate));
  return windows.find((win) => win.focused) || windows[0] || null;
});

ipcMain.handle('extensions:list', () => extensionHost.list());

ipcMain.handle('extensions:install', async (event, input) => {
  const ext = await extensionHost.installFromStore(input);
  addExtensionToolbarButton(ext);
  broadcastExtensionsChanged();
  refreshExtensionContextMenus(ext.id).catch(() => {});
  return ext;
});

ipcMain.handle('extensions:remove', async (event, extensionId) => {
  const list = await extensionHost.remove(extensionId);
  destroyExtensionPopupsForExtension(extensionId);
  removeExtensionToolbarButton(extensionId);
  extensionContextMenus.delete(extensionId);
  extensionMenuSyncAt.delete(extensionId);
  broadcastExtensionsChanged();
  return list;
});

ipcMain.on('extensions:open-popup', (event, payload) => {
  openExtensionPopup(event, payload);
});

ipcMain.handle('save-all-settings', (event, settings) => {
  if (settings && settings.customBackgroundRules !== undefined) {
    settings = { ...settings, customBackgroundRules: customBackgroundRules.serializeRules(settings.customBackgroundRules) };
  }
  const res = saveAllSettings(settings);
  setSetting('settings_last_modified', Date.now());
  if (settings) {
    if (settings.performanceMode !== undefined) {
      applyPerformanceMode(settings.performanceMode);
    } else if (settings.batterySaver !== undefined) {
      applyPerformanceMode(settings.batterySaver ? 'battery_saver' : 'balanced');
    }
    if (settings.spellCheck !== undefined) {
      for (const targetSession of getAllBrowserSessions()) {
        try { targetSession.setSpellCheckerEnabled(Boolean(settings.spellCheck)); } catch (e) {}
      }
    }
  }
  broadcastSettingChanged('ALL', settings);
  if (settings && settings.customBackgroundRules !== undefined) {
    refreshAllTabBackgrounds();
  }
  if (typeof scheduleDebouncedSyncPush === 'function') {
    scheduleDebouncedSyncPush();
  }
  return res;
});

ipcMain.handle('select-download-directory', async () => {
  const res = await dialog.showOpenDialog(settingsWindow || (BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0]), {
    properties: ['openDirectory', 'createDirectory'],
    title: t('select_download_location')
  });
  if (!res.canceled && res.filePaths.length > 0) {
    const pathSelected = res.filePaths[0];
    setSetting('downloadPath', pathSelected);
    const focusedWindow = BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  if (focusedWindow && !focusedWindow.isDestroyed()) {
      getMainWindow().webContents.send('setting-changed', { key: 'downloadPath', value: pathSelected });
    }
    return pathSelected;
  }
  return null;
});

let importerWindow = null;
let isImporting = false;

function getImporterHtml(logoBase64, browserName) {
  const browserTitles = {
    chrome: 'Google Chrome',
    edge: 'Microsoft Edge',
    brave: 'Brave Browser',
    firefox: 'Mozilla Firefox',
    opera: 'Opera Browser',
    vivaldi: 'Vivaldi Browser',
    file: 'Bookmark File',
    all: 'Installed Browsers'
  };
  const titleName = browserTitles[(browserName || 'all').toLowerCase()] || (browserName || 'Browser');

  return `<!DOCTYPE html>
<html lang="en" data-nb-surface="chrome">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Importing from ${titleName}</title>
  <style>
    /* Tokens and components: napture/styles/design-system.css */
    ${getDesignSystemCss()}
    /* The window is transparent so the rounded card is the only visible surface. */
    :root {
      --nb-bg-app: #0F0F14;
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; }
    body {
      padding: 10px;
      background: transparent;
      color: var(--nb-text-primary);
      font-family: var(--nb-font-sans);
      user-select: none;
      overflow: hidden;
      -webkit-font-smoothing: antialiased;
      -webkit-app-region: drag;
    }
    .importer-shell {
      position: relative;
      height: 100%;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      background:
        radial-gradient(130% 110% at 0% -30%, var(--nb-accent-soft) 0%, rgba(127, 140, 255, 0) 60%),
        linear-gradient(180deg, var(--nb-bg-panel-solid) 0%, var(--nb-bg-app) 100%);
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-3xl);
      box-shadow:
        0 10px 28px rgba(0, 0, 0, 0.45),
        inset 0 1px 0 rgba(255, 255, 255, 0.06);
    }
    .importer-header {
      display: flex;
      align-items: center;
      gap: var(--nb-space-5);
      padding: 18px var(--nb-space-8) 16px;
      border-bottom: 1px solid var(--nb-border-subtle);
    }
    .brand-logo {
      width: 30px;
      height: 30px;
      flex: none;
      object-fit: contain;
      filter: drop-shadow(0 3px 8px var(--nb-accent-glow));
    }
    .brand-title {
      font-family: var(--nb-font-display);
      font-size: var(--nb-text-md);
      font-weight: 600;
      line-height: 1.2;
      letter-spacing: -0.01em;
      color: var(--nb-text-primary);
    }
    .importer-body {
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: center;
      padding: 16px var(--nb-space-8);
    }
    .status-title {
      font-family: var(--nb-font-display);
      font-size: var(--nb-text-lg);
      font-weight: 600;
      line-height: 1.25;
      letter-spacing: -0.01em;
      color: var(--nb-text-primary);
    }
    .status-subtitle {
      margin-top: var(--nb-space-2);
      min-height: 30px;
      font-size: 11.5px;
      line-height: 1.45;
      color: var(--nb-text-secondary);
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .progress-track {
      position: relative;
      height: 6px;
      margin-top: 14px;
      border-radius: var(--nb-radius-full);
      background: var(--nb-bg-input);
      box-shadow: inset 0 0 0 1px var(--nb-border-subtle);
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      width: 0;
      border-radius: inherit;
      background: linear-gradient(
        90deg,
        var(--nb-accent-hover) 0%,
        var(--nb-accent) 55%,
        var(--nb-indigo-300) 100%
      );
      box-shadow: 0 0 10px var(--nb-accent-glow);
      transition: width 200ms cubic-bezier(0.2, 0, 0, 1);
    }
    .progress-fill.indeterminate {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      width: 38% !important;
      animation: sweep 1.4s cubic-bezier(0.4, 0, 0.2, 1) infinite;
    }
    .metrics-row {
      display: flex;
      justify-content: space-between;
      gap: var(--nb-space-7);
      margin-top: var(--nb-space-5);
      min-height: 13px;
      font-size: var(--nb-text-2xs);
      font-variant-numeric: tabular-nums;
      letter-spacing: 0.01em;
      color: var(--nb-text-muted);
    }
    .metrics-row span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    @keyframes sweep {
      0% { transform: translateX(-110%); }
      100% { transform: translateX(330%); }
    }
    @media (prefers-reduced-motion: reduce) {
      .progress-fill { transition: none; }
      .progress-fill.indeterminate {
        animation: none;
        left: 0;
        width: 60% !important;
        opacity: 0.7;
      }
    }
  </style>
</head>
<body>
  <div class="importer-shell">
    <header class="importer-header">
      ${logoBase64 ? `<img src="data:image/png;base64,${logoBase64}" class="brand-logo" alt="Napture Logo" onerror="this.style.display='none'">` : ''}
      <span class="brand-title">Napture</span>
    </header>

    <main class="importer-body">
      <div class="status-title" id="status-title">Importing from ${titleName}</div>
      <div class="status-subtitle" id="status-subtitle">Processing browser data...</div>

      <div class="progress-track">
        <div class="progress-fill indeterminate" id="progress-bar"></div>
      </div>

      <div class="metrics-row">
        <span id="speed-val">Reading profiles...</span>
        <span id="time-val">Please wait...</span>
      </div>
    </main>
  </div>

  <script>
    const progressBar = document.getElementById('progress-bar');
    const statusTitle = document.getElementById('status-title');
    const statusSubtitle = document.getElementById('status-subtitle');
    const speedVal = document.getElementById('speed-val');
    const timeVal = document.getElementById('time-val');

    if (window.naptureAPI && window.naptureAPI.onImportProgress) {
      window.naptureAPI.onImportProgress((data) => {
        const { title, subtitle, count, isComplete } = data;
        if (title) statusTitle.textContent = title;
        if (subtitle) statusSubtitle.textContent = subtitle;
        if (count !== undefined) speedVal.textContent = count + ' Bookmarks';
        if (isComplete) {
          progressBar.classList.remove('indeterminate');
          progressBar.style.width = '100%';
          timeVal.textContent = 'Complete';
        }
      });
    }
  </script>
</body>
</html>`;
}

function createImporterWindow(browserName) {
  if (importerWindow && !importerWindow.isDestroyed()) {
    return Promise.resolve(importerWindow);
  }

  let logoBase64 = '';
  try {
    const logoPath = path.join(__dirname, 'logo.png');
    if (fs.existsSync(logoPath)) {
      logoBase64 = fs.readFileSync(logoPath).toString('base64');
    }
  } catch (e) {}

  importerWindow = new BrowserWindow({
    width: 460,
    height: 296,
    show: false,
    frame: false,
    // The card paints its own rounded surface, like the updater window.
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, 'logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  importerWindow.on('closed', () => {
    importerWindow = null;
  });

  const importerHtmlPath = path.join(app.getPath('userData'), 'importer.html');
  fs.writeFileSync(importerHtmlPath, getImporterHtml(logoBase64, browserName), 'utf8');
  importerWindow.loadFile(importerHtmlPath);

  return new Promise((resolve) => {
    const onReady = () => {
      if (importerWindow && !importerWindow.isDestroyed()) {
        importerWindow.show();
      }
      setTimeout(() => resolve(importerWindow), 150);
    };

    if (importerWindow.webContents.isLoading()) {
      importerWindow.once('ready-to-show', onReady);
    } else {
      onReady();
    }
  });
}

ipcMain.handle('import-bookmarks-file', async (event, customFilePath) => {
  const { parseBookmarkFile } = require('./bookmark-parser');
  let filePath = customFilePath;

  if (!filePath) {
    const focusedWindow = BrowserWindow.getFocusedWindow() || (typeof getMainWindow === 'function' ? getMainWindow() : null);
    const res = await dialog.showOpenDialog(focusedWindow || undefined, {
      title: t('import_bookmarks_file'),
      properties: ['openFile'],
      filters: [
        { name: t('filter_bookmark_files'), extensions: ['html', 'htm', 'json'] },
        { name: t('filter_html_files'), extensions: ['html', 'htm'] },
        { name: t('filter_json_files'), extensions: ['json'] },
        { name: t('filter_all_files'), extensions: ['*'] }
      ]
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return { success: false, canceled: true, importedBookmarksCount: 0 };
    }
    filePath = res.filePaths[0];
  }

  if (!fs.existsSync(filePath)) {
    return { success: false, error: t('file_does_not_exist'), importedBookmarksCount: 0 };
  }

  // 1. Open importer window first and wait until completely loaded and painted
  isImporting = true;
  const impWin = await createImporterWindow('file');
  await new Promise(r => setTimeout(r, 100));

  // 2. Close main and settings windows so main process frees memory & webviews
  const activeMainWindows = Array.from(browserWindows);
  activeMainWindows.forEach(win => { if (win && win !== impWin && !win.isDestroyed()) win.close(); });
  if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.close();

  try {
    await new Promise(r => setTimeout(r, 20));
    const content = await fs.promises.readFile(filePath, 'utf8');
    const nodes = parseBookmarkFile(content);
    if (!nodes || nodes.length === 0) {
      if (impWin && !impWin.isDestroyed()) impWin.close();
      isImporting = false;
      createBrowserWindow();
      return { success: false, error: t('no_valid_bookmarks'), importedBookmarksCount: 0 };
    }

    const { addBookmarksBatch, setSetting } = require('./db/history');
    const importedCount = addBookmarksBatch(nodes, 0);
    setSetting('bookmarks_last_modified', Date.now());

    if (impWin && !impWin.isDestroyed()) {
      impWin.webContents.send('import-progress', {
        title: t('import_completed'),
        subtitle: t('import_bookmarks_summary', { count: importedCount }),
        count: importedCount,
        isComplete: true
      });
    }

    await new Promise(r => setTimeout(r, 1400));
    if (impWin && !impWin.isDestroyed()) impWin.close();

    // Re-open fresh main window
    isImporting = false;
    const newMainWin = createBrowserWindow();
    if (newMainWin && newMainWin.webContents) {
      newMainWin.webContents.once('did-finish-load', () => {
        newMainWin.webContents.send('browser-data-imported', {
          browser: 'File',
          importedBookmarks: nodes,
          importedBookmarksCount: importedCount,
          importedHistoryCount: 0
        });
      });
    }

    return {
      success: true,
      browser: 'File',
      importedBookmarks: nodes,
      importedBookmarksCount: importedCount,
      importedHistoryCount: 0,
      importedCount: importedCount
    };
  } catch (e) {
    console.error('Error importing bookmarks file:', e);
    if (impWin && !impWin.isDestroyed()) impWin.close();
    isImporting = false;
    createBrowserWindow();
    return { success: false, error: e.message, importedBookmarksCount: 0 };
  }
});

// Chromium stores readable cookie values as plaintext on Linux unless a keyring is
// in use, and wraps them in "v10"/"v11" AES-CBC blobs (PBKDF2 "peanuts" key).
// Windows DPAPI and macOS Keychain blobs cannot be unwrapped without native APIs,
// so those cookies are reported as skipped instead of being imported empty.
function decryptChromiumCookieValue(encryptedValue, hostKey) {
  try {
    const buffer = Buffer.from(encryptedValue);
    if (!buffer.length) return '';
    const crypto = require('crypto');
    const prefix = buffer.subarray(0, 3).toString('latin1');
    if (prefix === 'v10' || prefix === 'v11') {
      const key = crypto.pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1');
      const decipher = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
      const plain = Buffer.concat([decipher.update(buffer.subarray(3)), decipher.final()]);
      // Chrome 80+ prepends SHA256(host_key) to Linux cookie values.
      const hostHash = crypto.createHash('sha256').update(String(hostKey || '')).digest();
      const body = plain.length > 32 && plain.subarray(0, 32).equals(hostHash) ? plain.subarray(32) : plain;
      return body.toString('utf8');
    }
    if (process.platform === 'linux') return buffer.toString('utf8');
    return '';
  } catch (e) {
    return '';
  }
}

// Depth-bounded search for directories that hold a given browser database file.
function findDirsWithFile(rootDir, fileName, maxDepth = 4) {
  const dirs = [];
  const walk = (dir, depth) => {
    try {
      if (fs.existsSync(path.join(dir, fileName))) {
        dirs.push(dir);
        return;
      }
    } catch (e) {
      return;
    }
    if (depth >= maxDepth) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const entry of entries) {
      if (entry.isDirectory()) walk(path.join(dir, entry.name), depth + 1);
    }
  };
  walk(rootDir, 0);
  return dirs;
}

ipcMain.handle('import-browser-data', async (event, browserName, options) => {
  const os = require('os');
  const Database = require('better-sqlite3');
  const { copySqliteWithWal, removeSqliteCopy } = require('./sqlite-copy');
  const winAppData = process.env.LOCALAPPDATA || '';
  const appData = process.env.APPDATA || '';
  const homeDir = os.homedir();
  const osTemp = os.tmpdir();
  const platform = process.platform;

  // 1. Open dedicated importer window first and wait until completely painted
  isImporting = true;
  const impWin = await createImporterWindow(browserName);
  await new Promise(r => setTimeout(r, 100));

  // 2. Close main and settings windows to free resources and prevent not-responding freeze
  const activeMainWindows = Array.from(browserWindows);
  activeMainWindows.forEach(win => { if (win && win !== impWin && !win.isDestroyed()) win.close(); });
  if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.close();

  let bookmarkPaths = [];
  let historyPaths = [];
  let cookiePaths = [];
  let firefoxCookiePaths = [];
  let isFirefox = false;

  const browserLower = (browserName || 'chrome').toLowerCase();

  // Older callers pass no options: import bookmarks + history and leave cookies out.
  const requestedTypes = options && typeof options === 'object' ? options : {};
  const wantBookmarks = requestedTypes.bookmarks !== false;
  const wantHistory = requestedTypes.history !== false;
  const wantCookies = requestedTypes.cookies === true;

  // Helper to resolve profiles for Chromium-based browsers
  const resolveChromiumPaths = (baseDir) => {
    if (!baseDir || !fs.existsSync(baseDir)) return;
    try {
      const subdirs = fs.readdirSync(baseDir);
      for (const d of subdirs) {
        const fullDir = path.join(baseDir, d);
        try {
          if (fs.statSync(fullDir).isDirectory()) {
            const bmFile = path.join(fullDir, 'Bookmarks');
            const histFile = path.join(fullDir, 'History');
            const cookieFile = path.join(fullDir, 'Cookies');
            const networkCookieFile = path.join(fullDir, 'Network', 'Cookies');
            if (fs.existsSync(bmFile) && !bookmarkPaths.includes(bmFile)) bookmarkPaths.push(bmFile);
            if (fs.existsSync(histFile) && !historyPaths.includes(histFile)) historyPaths.push(histFile);
            if (fs.existsSync(cookieFile) && !cookiePaths.includes(cookieFile)) cookiePaths.push(cookieFile);
            if (fs.existsSync(networkCookieFile) && !cookiePaths.includes(networkCookieFile)) cookiePaths.push(networkCookieFile);
          }
        } catch (e) {}
      }
    } catch (e) {}
  };

  const resolveAllBrowserPaths = () => {
    if (platform === 'win32') {
      resolveChromiumPaths(path.join(winAppData, 'Google', 'Chrome', 'User Data'));
      resolveChromiumPaths(path.join(appData, 'Google', 'Chrome', 'User Data'));
      resolveChromiumPaths(path.join(winAppData, 'Microsoft', 'Edge', 'User Data'));
      resolveChromiumPaths(path.join(winAppData, 'BraveSoftware', 'Brave-Browser', 'User Data'));
      resolveChromiumPaths(path.join(appData, 'Opera Software', 'Opera Stable'));
      resolveChromiumPaths(path.join(appData, 'Opera Software', 'Opera GX Stable'));
      resolveChromiumPaths(path.join(winAppData, 'Vivaldi', 'User Data'));
      resolveChromiumPaths(path.join(winAppData, 'Arc', 'User Data'));
    } else if (platform === 'darwin') {
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Google', 'Chrome'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Microsoft Edge'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'com.operasoftware.Opera'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Vivaldi'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Arc', 'User Data'));
    } else {
      resolveChromiumPaths(path.join(homeDir, '.config', 'google-chrome'));
      resolveChromiumPaths(path.join(homeDir, '.config', 'microsoft-edge'));
      resolveChromiumPaths(path.join(homeDir, '.config', 'BraveSoftware', 'Brave-Browser'));
      resolveChromiumPaths(path.join(homeDir, '.config', 'vivaldi'));
    }
  };

  if (browserLower === 'chrome') {
    if (platform === 'win32') {
      resolveChromiumPaths(path.join(winAppData, 'Google', 'Chrome', 'User Data'));
      resolveChromiumPaths(path.join(appData, 'Google', 'Chrome', 'User Data'));
      resolveChromiumPaths(path.join(winAppData, 'Chromium', 'User Data'));
      resolveChromiumPaths(path.join(winAppData, 'Google', 'Chrome SxS', 'User Data'));
    } else if (platform === 'darwin') {
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Google', 'Chrome'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Chromium'));
    } else {
      resolveChromiumPaths(path.join(homeDir, '.config', 'google-chrome'));
      resolveChromiumPaths(path.join(homeDir, '.config', 'chromium'));
    }
  } else if (browserLower === 'edge') {
    if (platform === 'win32') resolveChromiumPaths(path.join(winAppData, 'Microsoft', 'Edge', 'User Data'));
    else if (platform === 'darwin') resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Microsoft Edge'));
    else resolveChromiumPaths(path.join(homeDir, '.config', 'microsoft-edge'));
  } else if (browserLower === 'brave') {
    if (platform === 'win32') resolveChromiumPaths(path.join(winAppData, 'BraveSoftware', 'Brave-Browser', 'User Data'));
    else if (platform === 'darwin') resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser'));
    else resolveChromiumPaths(path.join(homeDir, '.config', 'BraveSoftware', 'Brave-Browser'));
  } else if (browserLower === 'opera') {
    if (platform === 'win32') {
      resolveChromiumPaths(path.join(appData, 'Opera Software', 'Opera Stable'));
      resolveChromiumPaths(path.join(appData, 'Opera Software', 'Opera GX Stable'));
    } else if (platform === 'darwin') {
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'com.operasoftware.Opera'));
    }
  } else if (browserLower === 'vivaldi') {
    if (platform === 'win32') resolveChromiumPaths(path.join(winAppData, 'Vivaldi', 'User Data'));
    else if (platform === 'darwin') resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Vivaldi'));
    else resolveChromiumPaths(path.join(homeDir, '.config', 'vivaldi'));
  } else if (browserLower === 'arc') {
    if (platform === 'win32') resolveChromiumPaths(path.join(winAppData, 'Arc', 'User Data'));
    else if (platform === 'darwin') resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Arc', 'User Data'));
  } else if (browserLower === 'firefox') {
    isFirefox = true;
  } else {
    resolveAllBrowserPaths();
  }

  await new Promise(r => setTimeout(r, 20));

  let importedBookmarksCount = 0;
  let importedHistoryCount = 0;
  let importedBookmarkNodes = [];

  const { addBookmark, addBookmarksBatch, addHistory } = require('./db/history');
  const { parseBookmarkJson } = require('./bookmark-parser');

  const processChromiumBookmarks = async () => {
    for (const bPath of bookmarkPaths) {
      if (fs.existsSync(bPath)) {
        try {
          const raw = await fs.promises.readFile(bPath, 'utf8');
          const nodes = parseBookmarkJson(raw);
          if (nodes && nodes.length > 0) {
            const count = addBookmarksBatch(nodes, 0);
            importedBookmarksCount += count;
            importedBookmarkNodes.push(...nodes);
          }
        } catch (e) {
          console.error('Failed reading chromium bookmarks:', e);
        }
      }
    }
  };

  if (!isFirefox) {
    if (wantBookmarks) {
      await processChromiumBookmarks();
      if (importedBookmarksCount === 0) {
        resolveAllBrowserPaths();
        await processChromiumBookmarks();
      }
    }

    // 2. Process History for Chromium-based browsers
    for (const hPath of (wantHistory ? historyPaths : [])) {
      if (fs.existsSync(hPath)) {
        const tmpFile = path.join(osTemp, `napture_import_hist_${Date.now()}_${Math.random().toString(36).substr(2, 5)}.db`);
        try {
          copySqliteWithWal(hPath, tmpFile);
          const tempDb = new Database(tmpFile);
          const rows = tempDb.prepare(`
            SELECT url, title, visit_count
            FROM urls
            WHERE url IS NOT NULL
              AND url NOT LIKE 'chrome%'
              AND url NOT LIKE 'edge%'
              AND url NOT LIKE 'about%'
            ORDER BY last_visit_time DESC
            LIMIT 1500
          `).all();
          tempDb.close();

          for (const row of rows) {
            if (row.url) {
              addHistory(row.url, row.title || row.url, '');
              importedHistoryCount++;
            }
          }
        } catch (e) {
          console.error('Failed reading chromium history db:', e);
        } finally {
          removeSqliteCopy(tmpFile);
        }
        if (importedHistoryCount > 0) break;
      }
    }
  } else {
    // Firefox
    const ffSearchRoots = [];
    if (platform === 'win32') {
      if (appData) ffSearchRoots.push(path.join(appData, 'Mozilla', 'Firefox'));
      if (winAppData) ffSearchRoots.push(path.join(winAppData, 'Mozilla', 'Firefox'));
    } else if (platform === 'darwin') {
      ffSearchRoots.push(path.join(homeDir, 'Library', 'Application Support', 'Firefox'));
      ffSearchRoots.push(path.join(homeDir, 'Library', 'Mozilla', 'Firefox'));
      // Sandboxed Firefox builds keep their profile inside the app container.
      for (const containerId of ['org.mozilla.firefox', 'org.mozilla.firefox.esr', 'org.mozilla.firefoxdeveloperedition']) {
        const containerLibrary = path.join(homeDir, 'Library', 'Containers', containerId, 'Data', 'Library');
        ffSearchRoots.push(path.join(containerLibrary, 'Application Support', 'Firefox'));
        ffSearchRoots.push(path.join(containerLibrary, 'Mozilla', 'Firefox'));
      }
    } else {
      // Linux: Modern XDG standard (~/.config) + legacy (~/.mozilla) + Flatpak + Snap
      ffSearchRoots.push(path.join(homeDir, '.config', 'mozilla', 'firefox'));
      ffSearchRoots.push(path.join(homeDir, '.mozilla', 'firefox'));
      ffSearchRoots.push(path.join(homeDir, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'));
      ffSearchRoots.push(path.join(homeDir, '.var', 'app', 'org.mozilla.firefox', '.config', 'mozilla', 'firefox'));
      ffSearchRoots.push(path.join(homeDir, 'snap', 'firefox', 'common', '.mozilla', 'firefox'));
    }

    const candidateProfiles = [];

    for (const rootDir of ffSearchRoots) {
      if (!fs.existsSync(rootDir)) continue;

      // 1. Check profiles.ini in rootDir to prioritize default profile
      const iniFile = path.join(rootDir, 'profiles.ini');
      if (fs.existsSync(iniFile)) {
        try {
          const iniText = await fs.promises.readFile(iniFile, 'utf8');
          const lines = iniText.split(/\r?\n/);
          let currentPath = '';
          let isRel = true;
          let isDefault = false;

          for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed.startsWith('[')) {
              if (currentPath) {
                const fullP = isRel ? path.join(rootDir, currentPath) : currentPath;
                if (isDefault) candidateProfiles.unshift(fullP);
                else if (!candidateProfiles.includes(fullP)) candidateProfiles.push(fullP);
              }
              currentPath = '';
              isRel = true;
              isDefault = false;
            } else if (trimmed.startsWith('Path=')) {
              currentPath = trimmed.substring(5).trim();
            } else if (trimmed.startsWith('IsRelative=')) {
              isRel = trimmed.substring(11).trim() === '1';
            } else if (trimmed.startsWith('Default=1')) {
              isDefault = true;
            }
          }
          if (currentPath) {
            const fullP = isRel ? path.join(rootDir, currentPath) : currentPath;
            if (isDefault) candidateProfiles.unshift(fullP);
            else if (!candidateProfiles.includes(fullP)) candidateProfiles.push(fullP);
          }
        } catch (e) {}
      }

      // Also check subdirectories directly (e.g. Profiles/ or *.default-release)
      try {
        const subs = fs.readdirSync(rootDir);
        for (const sub of subs) {
          const p = path.join(rootDir, sub);
          try {
            if (fs.statSync(p).isDirectory() && !candidateProfiles.includes(p)) {
              candidateProfiles.push(p);
            }
          } catch (e) {}
        }
      } catch (e) {}

      const subProfilesDir = path.join(rootDir, 'Profiles');
      if (fs.existsSync(subProfilesDir)) {
        try {
          const subs = fs.readdirSync(subProfilesDir);
          for (const sub of subs) {
            const p = path.join(subProfilesDir, sub);
            try {
              if (fs.statSync(p).isDirectory() && !candidateProfiles.includes(p)) {
                candidateProfiles.push(p);
              }
            } catch (e) {}
          }
        } catch (e) {}
      }
    }

    // Some installations (notably sandboxed Firefox inside the macOS app
    // container) keep profiles where profiles.ini does not point, so fall back
    // to a bounded walk for places.sqlite before giving up.
    if (!candidateProfiles.some(dir => fs.existsSync(path.join(dir, 'places.sqlite')))) {
      for (const rootDir of ffSearchRoots) {
        if (!fs.existsSync(rootDir)) continue;
        for (const dir of findDirsWithFile(rootDir, 'places.sqlite')) {
          if (!candidateProfiles.includes(dir)) candidateProfiles.push(dir);
        }
      }
    }

    const { parseFirefoxPlacesTree } = require('./bookmark-parser');

    for (const profDir of candidateProfiles) {
      const placesPath = path.join(profDir, 'places.sqlite');
      if (fs.existsSync(placesPath)) {
        const tmpFile = path.join(osTemp, `napture_import_ff_${Date.now()}_${Math.random().toString(36).substr(2, 5)}.db`);
        let tempDb = null;
        try {
          // Firefox keeps uncheckpointed places.sqlite pages in its -wal file,
          // so the copy has to bring that journal along or it reads as empty.
          copySqliteWithWal(placesPath, tmpFile);
          tempDb = new Database(tmpFile);

          const { bookmarkNodes, historyRows } = parseFirefoxPlacesTree(tempDb);

          if (wantHistory && historyRows && historyRows.length > 0) {
            for (const h of historyRows) {
              addHistory(h.url, h.title, '');
              importedHistoryCount++;
            }
          }

          if (wantBookmarks && bookmarkNodes && bookmarkNodes.length > 0) {
            const count = addBookmarksBatch(bookmarkNodes, 0);
            importedBookmarksCount += count;
            importedBookmarkNodes.push(...bookmarkNodes);
          }
        } catch (e) {
          console.error('Failed reading firefox places.sqlite:', e);
        } finally {
          try { if (tempDb) tempDb.close(); } catch (e) {}
          removeSqliteCopy(tmpFile);
        }

        if (importedBookmarksCount > 0 || importedHistoryCount > 0) {
          break;
        }
      }
    }

    if (importedBookmarksCount === 0 && importedHistoryCount === 0) {
      console.warn('[Import] No Firefox bookmarks or history found. Profiles checked:', candidateProfiles.length ? candidateProfiles : ffSearchRoots);
    }

    if (wantCookies) {
      for (const profDir of candidateProfiles) {
        const cPath = path.join(profDir, 'cookies.sqlite');
        if (fs.existsSync(cPath) && !firefoxCookiePaths.includes(cPath)) firefoxCookiePaths.push(cPath);
      }
    }
  }

  // 3. Cookies (Chromium and Firefox stores, best effort - see decryptChromiumCookieValue)
  let importedCookiesCount = 0;
  let skippedCookiesCount = 0;

  if (wantCookies) {
    const chromSameSite = { '-1': 'unspecified', '0': 'no_restriction', '1': 'lax', '2': 'strict' };
    const firefoxSameSite = { 0: 'no_restriction', 1: 'lax', 2: 'strict' };
    const activeSession = session.defaultSession;

    const saveCookie = async (details) => {
      try {
        await activeSession.cookies.set(details);
        importedCookiesCount++;
      } catch (e) {
        skippedCookiesCount++;
      }
    };

    for (const cPath of cookiePaths) {
      const tmpFile = path.join(osTemp, `napture_import_cookies_${Date.now()}_${Math.random().toString(36).substr(2, 5)}.db`);
      try {
        copySqliteWithWal(cPath, tmpFile);
        const tempDb = new Database(tmpFile);
        const rows = tempDb.prepare('SELECT * FROM cookies').all();
        tempDb.close();

        for (const row of rows) {
          const host = row.host_key;
          const name = row.name;
          if (!host || !name) { skippedCookiesCount++; continue; }

          let value = row.value ? String(row.value) : '';
          if (!value && row.encrypted_value) {
            value = decryptChromiumCookieValue(row.encrypted_value, host);
          }
          if (!value) { skippedCookiesCount++; continue; }

          const secure = Boolean(row.is_secure);
          const cookiePath = row.path || '/';
          const details = {
            url: `${secure ? 'https' : 'http'}://${String(host).replace(/^\./, '')}${cookiePath}`,
            name: String(name),
            value: value,
            domain: String(host),
            path: cookiePath,
            secure: secure,
            httpOnly: Boolean(row.is_httponly),
            sameSite: chromSameSite[String(row.samesite)] || 'unspecified'
          };
          const expirySeconds = Number(row.expires_utc) > 0 ? Math.round(Number(row.expires_utc) / 1000000 - 11644473600) : 0;
          if (expirySeconds > Math.floor(Date.now() / 1000)) details.expirationDate = expirySeconds;
          await saveCookie(details);
        }
      } catch (e) {
        console.error('Failed reading chromium cookies db:', e);
      } finally {
        removeSqliteCopy(tmpFile);
      }
    }

    for (const cPath of firefoxCookiePaths) {
      const tmpFile = path.join(osTemp, `napture_import_ff_cookies_${Date.now()}_${Math.random().toString(36).substr(2, 5)}.db`);
      try {
        copySqliteWithWal(cPath, tmpFile);
        const tempDb = new Database(tmpFile);
        const rows = tempDb.prepare('SELECT host, name, value, path, expiry, isSecure, isHttpOnly, sameSite FROM cookies').all();
        tempDb.close();

        for (const row of rows) {
          if (!row.host || !row.name || !row.value) { skippedCookiesCount++; continue; }
          const secure = Boolean(row.isSecure);
          const cookiePath = row.path || '/';
          const details = {
            url: `${secure ? 'https' : 'http'}://${String(row.host).replace(/^\./, '')}${cookiePath}`,
            name: String(row.name),
            value: String(row.value),
            domain: String(row.host),
            path: cookiePath,
            secure: secure,
            httpOnly: Boolean(row.isHttpOnly),
            sameSite: firefoxSameSite[row.sameSite] || 'unspecified'
          };
          const expirySeconds = Number(row.expiry) || 0;
          if (expirySeconds > Math.floor(Date.now() / 1000)) details.expirationDate = expirySeconds;
          await saveCookie(details);
        }
      } catch (e) {
        console.error('Failed reading firefox cookies db:', e);
      } finally {
        removeSqliteCopy(tmpFile);
      }
    }
  }

  const totalCount = importedBookmarksCount + importedHistoryCount + importedCookiesCount;

  // 3. Show completion status on importer window
  if (impWin && !impWin.isDestroyed()) {
    const subtitleParts = [];
    if (importedBookmarksCount > 0) subtitleParts.push(t('import_count_bookmarks', { count: importedBookmarksCount }));
    if (importedHistoryCount > 0) subtitleParts.push(t('import_count_history', { count: importedHistoryCount }));
    if (importedCookiesCount > 0) subtitleParts.push(t('import_count_cookies', { count: importedCookiesCount }));
    const subtitleMsg = totalCount > 0
      ? t('import_summary', { items: subtitleParts.join(', ') })
      : t('import_no_data');
    impWin.webContents.send('import-progress', {
      title: totalCount > 0 ? t('import_completed') : t('import_finished'),
      subtitle: subtitleMsg,
      count: totalCount,
      isComplete: true
    });
  }

  await new Promise(r => setTimeout(r, 1400));

  if (impWin && !impWin.isDestroyed()) {
    impWin.close();
  }

  // 4. Open fresh main window
  isImporting = false;
  const newMainWin = createBrowserWindow();
  if (newMainWin && newMainWin.webContents) {
    newMainWin.webContents.once('did-finish-load', () => {
      newMainWin.webContents.send('browser-data-imported', {
        browser: browserName,
        importedBookmarks: importedBookmarkNodes,
        importedBookmarksCount,
        importedHistoryCount,
        importedCookiesCount,
        skippedCookiesCount
      });
    });
  }

  return {
    success: true,
    browser: browserName,
    importedBookmarks: importedBookmarkNodes,
    importedBookmarksCount,
    importedHistoryCount,
    importedCookiesCount,
    skippedCookiesCount,
    importedCount: totalCount
  };
});

ipcMain.handle('add-bookmark', (event, { title, url, parentId, isFolder }) => {
  return require('./db/history').addBookmark(title, url, parentId, isFolder);
});
ipcMain.handle('remove-bookmark', (event, id) => {
  return require('./db/history').removeBookmark(id);
});
ipcMain.handle('get-bookmarks', () => {
  return require('./db/history').getBookmarks();
});
ipcMain.handle('get-bookmarks-tree', () => {
  const tree = getSetting('bookmarks_tree', null);
  return Array.isArray(tree) ? tree : null;
});
ipcMain.handle('init-empty-bookmarks-tree', () => {
  const historyDb = require('./db/history');
  if (Array.isArray(getSetting('bookmarks_tree', null))) return false;
  const flat = historyDb.getBookmarks();
  if (Array.isArray(flat) && flat.length > 0) return false;
  // Do not mark bookmarks as modified or push: this only records that the
  // profile has no local bookmark tree, avoiding a sync of empty data.
  return historyDb.setSetting('bookmarks_tree', []);
});

function isWelcomeUrl(url) {
  if (!url) return true;
  const clean = url.trim().toLowerCase().replace(/\/+$/, '');
  return (
    clean === '' ||
    clean === 'about:blank' ||
    clean === 'napture:' ||
    clean === 'napture://' ||
    clean === 'napture://welcome' ||
    clean === 'napture://start' ||
    clean === 'napture://newtab' ||
    clean === 'ne:' ||
    clean === 'ne://' ||
    clean === 'ne://welcome' ||
    clean === 'ne://start' ||
    clean === 'ne://newtab' ||
    clean === 'about:welcome' ||
    clean === 'about:start' ||
    clean === 'about:newtab'
  );
}

function saveCurrentSessionFromMain() {
  try {
    const tabsToSave = [];
    for (const win of browserWindows) {
      if (!win || win.isDestroyed()) continue;
      const state = getWindowState(win);
      if (!state || state.isDetached || !state.tabs) continue;

      for (const tabId of state.tabs) {
        const view = tabViews.get(tabId);
        if (!view || !view.webContents || view.webContents.isDestroyed()) {
          // Slept or lazily restored tabs have no live renderer. Preserve them
          // from the bookkeeping map so closing the window never drops them.
          const info = state.sleepingTabInfo && state.sleepingTabInfo.get(tabId);
          if (info && info.url && !isWelcomeUrl(info.url)) {
            tabsToSave.push({
              id: tabId,
              url: info.url,
              title: info.title || 'New Tab',
              // Mark pins so a restart does not restore them as regular tabs.
              isPinned: state.pinnedTabs && state.pinnedTabs.has(tabId) ? 1 : 0,
              containerId: getTabContainerId(tabId)
            });
          }
          continue;
        }
        const rawUrl = view.webContents.getURL();
        if (!rawUrl || isWelcomeUrl(rawUrl)) continue;
        const title = view.webContents.getTitle() || 'New Tab';
        tabsToSave.push({
          id: tabId,
          url: rawUrl,
          title: title,
          // Mark pins so a restart does not restore them as regular tabs.
          isPinned: state.pinnedTabs && state.pinnedTabs.has(tabId) ? 1 : 0,
          containerId: getTabContainerId(tabId)
        });
      }
    }

    if (tabsToSave.length > 0) {
      require('./db/history').saveSession(tabsToSave);
    }
  } catch (e) {
    console.error('Error in saveCurrentSessionFromMain:', e);
  }
}

ipcMain.handle('save-session', (event, tabs) => {
  return require('./db/history').saveSession(tabs);
});
ipcMain.handle('load-session', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const state = getWindowState(win);
  if (state && state.isDetached) {
    return [];
  }
  return require('./db/history').loadSession();
});

// ---- Container tabs ----
// Firefox's context identities are extension metadata plus an isolated cookie
// store. Napture owns both sides natively: these handlers manage the metadata,
// while WebContentsViews are created with a per-container persistent partition.
ipcMain.handle('containers:get-state', () => getContainerState());

ipcMain.handle('containers:create', (event, data) => {
  const created = containerStore.createContainer(data || {});
  // Load the extensions into the new container's session now, so its first tab
  // already has content scripts (a password manager icon on the login field)
  // instead of racing the page load.
  try {
    if (created && created.id) registerExtensionsForSession(containerStore.getSessionForContainer(created.id));
  } catch (e) {}
  broadcastContainersChanged();
  return getContainerState();
});

ipcMain.handle('containers:update', (event, { id, patch } = {}) => {
  containerStore.updateContainer(id, patch || {});
  broadcastContainersChanged();
  return getContainerState();
});

ipcMain.handle('containers:delete', async (event, { id } = {}) => {
  const containerId = containerStore.normalizeContainerId(id);
  closeTabsInContainer(containerId);
  try {
    const targetSession = containerStore.getSessionForContainer(containerId);
    await targetSession.clearStorageData();
    try { await targetSession.clearCache(); } catch (e) {}
  } catch (e) {}
  destroyViewPool(containerId);
  containerStore.deleteContainer(containerId);
  broadcastContainersChanged();
  return getContainerState();
});

ipcMain.handle('containers:set-site', (event, { url, containerId } = {}) => {
  containerStore.setSiteContainer(url, containerId);
  broadcastContainersChanged();
  return getContainerState();
});

ipcMain.handle('containers:clear-data', async (event, { id } = {}) => {
  const containerId = containerStore.normalizeContainerId(id);
  if (containerId === containerStore.DEFAULT_CONTAINER_ID) {
    throw new Error('Use Clear Browsing Data for the default container.');
  }
  if (!containerStore.getContainer(containerId)) throw new Error('Container not found.');
  const targetSession = ensureContainerSessionConfigured(containerId);
  await targetSession.clearStorageData();
  try { await targetSession.clearCache(); } catch (e) {}
  return { ok: true };
});
ipcMain.handle('consume-update-restart', () => {
  try {
    const marker = readUpdateRestart(app.getPath('userData'));
    const restored = consumeUpdateRestart(app.getPath('userData'));
    try {
      // Only a confirmed update (the relaunched version is the version that
      // was being installed) makes the leftover package files safe to delete.
      const runningVersion = String(app.getVersion() || '').replace(/^v/i, '').trim();
      if (restored && marker && marker.targetVersion === runningVersion) {
        cleanupStaleUpdatePartials(app.getPath('temp'));
      }
    } catch (e) {
      // Cleanup must never prevent the post-update tab restore.
    }
    return restored;
  } catch (e) {
    return false;
  }
});

ipcMain.handle('clear-browsing-data', async (event, options = {}) => {
  if (options.history) {
    clearAllHistory();
  }
  if (options.cookies || options.cache) {
    const types = [];
    if (options.cookies) {
      types.push('cookies', 'localStorage', 'sessionStorage');
      if (syncEngine && typeof syncEngine.resetCookiesSyncState === 'function') {
        syncEngine.resetCookiesSyncState();
      }
    }
    if (options.cache) types.push('appcache', 'shadercache', 'cachestorage', 'serviceworkers');
    const { session } = require('electron');
    const targetSessions = [];
    if (session && session.defaultSession) targetSessions.push(session.defaultSession);
    for (const container of containerStore.getContainers()) {
      try { targetSessions.push(containerStore.getSessionForContainer(container.id)); } catch (e) {}
    }
    for (const targetSession of targetSessions) {
      await targetSession.clearStorageData({ storages: types });
      if (options.cookies) {
        try { await targetSession.cookies.flushStore(); } catch (e) {}
      }
      if (options.cache) {
        try {
          await targetSession.clearCache();
          await targetSession.clearHostResolverCache();
        } catch (e) {}
      }
    }
  }
  if (options.downloads) {
    downloadHistory = [];
    saveDownloadHistory();
  }
  return true;
});

// ---- Per-site data (Settings > Site settings) ----
// Each container has its own cookie jar and storage, so the site list, cache
// and permission records are scoped to the selected container. Browsing history
// is shared by the whole browser and is only shown for the default profile.
function resolveSiteContainerId(containerId) {
  const id = containerStore.normalizeContainerId(containerId);
  return id !== containerStore.DEFAULT_CONTAINER_ID && containerStore.getContainer(id)
    ? id
    : containerStore.DEFAULT_CONTAINER_ID;
}

function getSessionForSiteContainer(containerId) {
  try {
    return containerStore.getSessionForContainer(resolveSiteContainerId(containerId));
  } catch (e) {
    return session.defaultSession;
  }
}

async function buildSiteDataPayload(containerId) {
  const resolvedContainerId = resolveSiteContainerId(containerId);
  const targetSession = getSessionForSiteContainer(resolvedContainerId);
  const isDefaultProfile = resolvedContainerId === containerStore.DEFAULT_CONTAINER_ID;
  let cookies = [];
  try { cookies = await targetSession.cookies.get({}); } catch (e) {}
  let historyRows = [];
  if (isDefaultProfile) {
    try { historyRows = require('./db/history').getAllHistory(); } catch (e) {}
  }

  return {
    container: { id: resolvedContainerId, name: containerStore.getContainer(resolvedContainerId).name },
    supported: {
      cookies: true,
      cache: typeof targetSession.clearData === 'function',
      history: isDefaultProfile,
      permissions: true
    },
    sites: siteData.buildSiteSummaries({
      historyRows,
      cookieHosts: siteData.summarizeCookies(cookies),
      permissions: siteData.permissionsForContainer(readSitePermissions(), resolvedContainerId)
    })
  };
}

async function clearSiteStorageData(targetSession, origins, dataTypes) {
  if (!targetSession || !Array.isArray(origins) || origins.length === 0) return;
  if (typeof targetSession.clearData === 'function') {
    await targetSession.clearData({ dataTypes, origins });
    return;
  }
  // Older Electron builds can only filter storage (not cache) by origin.
  if (dataTypes.includes('cache')) return;
  const storages = ['cookies', 'localStorage', 'sessionStorage', 'indexdb', 'websql', 'serviceworkers', 'cachestorage'];
  for (const origin of origins) {
    try { await targetSession.clearStorageData({ origin, storages }); } catch (e) {}
  }
}

// clearData's origin filter follows the cookie's origin, but a cookie set on a
// parent domain (example.com for www.example.com) must be removed explicitly.
async function removeCookiesForHost(targetSession, host) {
  if (!targetSession || !targetSession.cookies) return;
  let cookies = [];
  try { cookies = await targetSession.cookies.get({}); } catch (e) { return; }
  for (const cookie of cookies) {
    if (!cookie || !cookie.name || !siteData.cookieMatchesHost(cookie.domain, host)) continue;
    const cookieHost = String(cookie.domain || '').replace(/^\./, '');
    if (!cookieHost) continue;
    const protocol = cookie.secure ? 'https:' : 'http:';
    const cookiePath = cookie.path && cookie.path.startsWith('/') ? cookie.path : '/';
    try { await targetSession.cookies.remove(`${protocol}//${cookieHost}${cookiePath}`, cookie.name); } catch (e) {}
  }
}

ipcMain.handle('site-data:list', (event, payload = {}) => buildSiteDataPayload(payload && payload.containerId));

ipcMain.handle('site-data:clear', async (event, payload = {}) => {
  const containerId = resolveSiteContainerId(payload && payload.containerId);
  const host = siteData.normalizeHost(payload && payload.host);
  if (!host) throw new Error('Unknown site.');
  const categories = new Set(Array.isArray(payload.categories) ? payload.categories : []);
  const isDefaultProfile = containerId === containerStore.DEFAULT_CONTAINER_ID;
  const targetSession = getSessionForSiteContainer(containerId);

  let siteHistoryRows = [];
  if (isDefaultProfile) {
    let historyRows = [];
    try { historyRows = require('./db/history').getAllHistory(); } catch (e) {}
    siteHistoryRows = historyRows.filter((row) => siteData.hostFromUrl(row && row.url) === host);
  }
  const origins = siteData.originsForHost(host, siteHistoryRows.map((row) => row.url));

  if (categories.has('cookies')) {
    await clearSiteStorageData(targetSession, origins, ['cookies', 'localStorage', 'indexedDB', 'serviceWorkers', 'fileSystems']);
    await removeCookiesForHost(targetSession, host);
    try { await targetSession.cookies.flushStore(); } catch (e) {}
  }

  if (categories.has('cache')) {
    await clearSiteStorageData(targetSession, origins, ['cache']);
  }

  if (categories.has('history') && isDefaultProfile) {
    const ids = siteHistoryRows.map((row) => row.id);
    if (ids.length > 0) deleteHistoryItems(ids);
  }

  if (categories.has('permissions')) {
    const permissionName = String((payload && payload.permission) || '').trim();
    if (permissionName && siteData.PERMISSION_LABELS[permissionName]) {
      const cleaned = siteData.removePermissionForHost(readSitePermissions(), host, permissionName, containerId);
      writeSitePermissions(cleaned.permissions);
    } else {
      const cleaned = siteData.removePermissionsForHost(readSitePermissions(), host, containerId);
      writeSitePermissions(cleaned.permissions);
    }
  }

  broadcastSiteDataChanged();
  return buildSiteDataPayload(containerId);
});

ipcMain.handle('site-data:clear-all', async (event, payload = {}) => {
  const containerId = resolveSiteContainerId(payload && payload.containerId);
  const targetSession = getSessionForSiteContainer(containerId);
  const dataTypes = ['cache', 'cookies', 'fileSystems', 'indexedDB', 'localStorage', 'serviceWorkers'];
  try {
    if (typeof targetSession.clearData === 'function') {
      await targetSession.clearData({ dataTypes });
    } else {
      await targetSession.clearStorageData({
        storages: ['cookies', 'localStorage', 'sessionStorage', 'appcache', 'shadercache', 'cachestorage', 'serviceworkers', 'indexdb', 'websql']
      });
      await targetSession.clearCache();
    }
    try { await targetSession.cookies.flushStore(); } catch (e) {}
  } catch (e) {
    console.error('Error clearing site data:', e);
  }

  if (containerId === containerStore.DEFAULT_CONTAINER_ID) clearAllHistory();

  // Only this container's permission records are forgotten.
  const store = readSitePermissions();
  const next = {};
  for (const [key, record] of Object.entries(store)) {
    if (siteData.parsePermissionStoreKey(key).containerId === containerId) continue;
    next[key] = record;
  }
  writeSitePermissions(next);
  broadcastSiteDataChanged();
  return buildSiteDataPayload(containerId);
});

// Three-dot page menu: clear cache or cookies/site data for the current page's
// site in the tab's own container, without touching other sites.
ipcMain.handle('page-actions-clear-site-data', async (event, payload = {}) => {
  const target = getPageActionTarget(event);
  if (!target) return { ok: false, error: 'Open a website tab first.' };
  const host = siteData.hostFromUrl(target.url);
  if (!host) return { ok: false, error: 'This page has no site data.' };
  const category = payload && payload.category;
  if (category !== 'cookies' && category !== 'cache') {
    return { ok: false, error: 'Unknown site data type.' };
  }
  const targetSession = target.view.webContents.session;
  const origins = siteData.originsForHost(host, [target.url]);
  try {
    if (category === 'cookies') {
      await clearSiteStorageData(targetSession, origins, ['cookies', 'localStorage', 'indexedDB', 'serviceWorkers', 'fileSystems']);
      await removeCookiesForHost(targetSession, host);
      try { await targetSession.cookies.flushStore(); } catch (e) {}
    } else {
      await clearSiteStorageData(targetSession, origins, ['cache']);
    }
    broadcastSiteDataChanged();
    return { ok: true, host };
  } catch (e) {
    return { ok: false, error: (e && e.message) || 'Could not clear site data.' };
  }
});

function getDefaultSettings() {
  return {
    profileName: 'Default User',
    theme: 'dark',
    dynamicBackground: true,
    customBackgroundRules: '[]',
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
    switchToExistingTab: true,
    fontFamily: 'Inter, Outfit, sans-serif',
    fontSize: 'medium',
    searchEngine: 'duckduckgo',
    addressSuggestions: true,
    inlineAutocomplete: true,
    showFullUrl: false,
    safeBrowsing: 'standard',
    blockCookies: 'incognito',
    doNotTrack: false,
    httpsOnly: false,
    adBlock: true,
    customFilters: '',
    startupMode: 'restore_all',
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
    highContrastOutline: false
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
  const focusedWindow = BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  if (focusedWindow && !focusedWindow.isDestroyed()) {
    getMainWindow().webContents.send('setting-changed', { key: 'ALL_RESET', value: defaults });
  }
  return defaults;
});

ipcMain.handle('reset-all-data', async () => {
  const defaults = getDefaultSettings();
  const containerIdsBeforeReset = containerStore.getContainers().map((container) => container.id);
  resetAllData(defaults);

  // Sleep archives can contain page state; reset-all-data must remove them.
  try {
    const archiveDir = getArchivePath();
    for (const name of fs.readdirSync(archiveDir)) {
      if (!name.endsWith('.json')) continue;
      try { fs.unlinkSync(path.join(archiveDir, name)); } catch (e) {}
    }
  } catch (e) {}

  // Clear download history
  downloadHistory = [];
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

  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('reset-all-completed');
    settingsWindow.webContents.send('setting-changed', { key: 'ALL_RESET', value: defaults });
  }

  return defaults;
});

ipcMain.handle('optimize-database', () => {
  return optimizeDatabase();
});

function calculateRemainingTimeStr(receivedBytes, totalBytes, startTime) {
  const elapsedSeconds = (Date.now() - startTime) / 1000;
  if (elapsedSeconds <= 0 || receivedBytes <= 0 || totalBytes <= 0) return t('status_calculating');
  const speed = receivedBytes / elapsedSeconds;
  const remainingBytes = totalBytes - receivedBytes;
  if (remainingBytes <= 0) return t('status_finishing');
  const remainingSeconds = Math.ceil(remainingBytes / speed);
  if (remainingSeconds < 60) return t('remaining_seconds', { seconds: remainingSeconds });
  if (remainingSeconds < 3600) return t('remaining_minutes_seconds', { minutes: Math.floor(remainingSeconds / 60), seconds: remainingSeconds % 60 });
  return t('remaining_hours_minutes', { hours: Math.floor(remainingSeconds / 3600), minutes: Math.floor((remainingSeconds % 3600) / 60) });
}

function loadDownloadHistory() {
  try {
    const data = fs.readFileSync(downloadHistoryPath(), 'utf8');
    downloadHistory = JSON.parse(data);
  } catch (err) {
    downloadHistory = [];
  }
}

function saveDownloadHistory() {
  try {
    fs.writeFileSync(downloadHistoryPath(), JSON.stringify(downloadHistory, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to save download history', err);
  }
}

function broadcastDownloadUpdated() {
  try {
    const electronModule = require('electron');
    const wcModule = (typeof webContents !== 'undefined' && webContents) || (electronModule && electronModule.webContents);
    const allContents = (wcModule && typeof wcModule.getAllWebContents === 'function')
      ? wcModule.getAllWebContents()
      : [];
    for (const wc of allContents) {
      try {
        if (wc && typeof wc.isDestroyed === 'function' && !wc.isDestroyed()) {
          wc.send('download-updated', downloadHistory);
        }
      } catch (e) {}
    }
  } catch (e) {
    console.error('Failed to broadcast download update:', e);
  }
}

ipcMain.handle('get-file-icon', async (event, filePath) => {
  if (!filePath || typeof filePath !== 'string') return null;
  try {
    if (app && typeof app.getFileIcon === 'function') {
      const nativeImg = await app.getFileIcon(filePath, { size: 'normal' });
      if (nativeImg && !nativeImg.isEmpty()) {
        return nativeImg.toDataURL();
      }
    }
  } catch (e) {}
  return null;
});

ipcMain.handle('get-recent-downloads', () => {
  return downloadHistory;
});

ipcMain.handle('pause-download', (event, id) => {
  const item = activeDownloadItems.get(id);
  if (item && !item.isPaused()) {
    try { item.pause(); } catch (e) {}
    const record = downloadHistory.find(i => i.id === id);
    if (record) {
      record.paused = true;
      record.timeStr = t('status_paused');
    }
    broadcastDownloadUpdated();
    return true;
  }
  return false;
});

ipcMain.handle('resume-download', (event, id) => {
  const item = activeDownloadItems.get(id);
  if (item && item.isPaused()) {
    try { item.resume(); } catch (e) {}
    const record = downloadHistory.find(i => i.id === id);
    if (record) {
      record.paused = false;
      record.timeStr = t('status_resuming');
    }
    broadcastDownloadUpdated();
    return true;
  }
  return false;
});

ipcMain.handle('cancel-download', (event, id) => {
  // yt-dlp media downloads are processes, not DownloadItems.
  const mediaTask = activeMediaDownloads.get(id);
  if (mediaTask) {
    mediaTask.cancelled = true;
    try { mediaTask.child.kill(); } catch (e) {}
    const mediaRecord = mediaTask.record;
    if (mediaRecord) {
      mediaRecord.cancelled = true;
      mediaRecord.failed = false;
      mediaRecord.completed = false;
      mediaRecord.paused = false;
      mediaRecord.timeStr = t('status_cancelled');
    }
    saveDownloadHistory();
    broadcastDownloadUpdated();
    return true;
  }

  const item = activeDownloadItems.get(id);
  if (item) {
    try { item.cancel(); } catch (e) {}
    activeDownloadItems.delete(id);
  }
  const record = downloadHistory.find(i => i.id === id);
  if (record) {
    record.cancelled = true;
    record.completed = false;
    record.paused = false;
    record.timeStr = t('status_cancelled');
  }
  saveDownloadHistory();
  broadcastDownloadUpdated();
  return true;
});

ipcMain.handle('clear-downloads-history', () => {
  downloadHistory = downloadHistory.filter(item => !item.completed && !item.cancelled);
  saveDownloadHistory();
  broadcastDownloadUpdated();
  return true;
});

ipcMain.handle('delete-download-item', (event, id) => {
  const mediaTask = activeMediaDownloads.get(id);
  if (mediaTask) {
    mediaTask.cancelled = true;
    try { mediaTask.child.kill(); } catch (e) {}
    activeMediaDownloads.delete(id);
  }
  downloadHistory = downloadHistory.filter(i => i.id !== id);
  saveDownloadHistory();
  broadcastDownloadUpdated();
  return true;
});

ipcMain.handle('open-downloads-folder', () => {
  const configuredDir = getSetting('downloadPath', app.getPath('downloads'));
  const targetDir = fs.existsSync(configuredDir) ? configuredDir : app.getPath('downloads');
  shell.openPath(targetDir);
  return true;
});

// --- Built-in media downloader (yt-dlp backend, issue #36) ---

// Media tools ship inside the app (napture/bin, copied to resources/bin), so a
// packaged Napture downloads without extra setup; PATH is the fallback.
function toolExecutableName(baseName) {
  return process.platform === 'win32' ? `${baseName}.exe` : baseName;
}

function findToolOnPath(exe) {
  const dirs = String(process.env.PATH || process.env.Path || '').split(path.delimiter);
  for (const dir of dirs) {
    if (!dir) continue;
    const candidate = path.join(dir, exe);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch (e) {}
  }
  return '';
}

function findBundledTool(baseName) {
  const exe = toolExecutableName(baseName);
  const candidates = [
    path.join(__dirname, 'bin', exe),
    path.join(__dirname, 'build', 'bin', exe),
    process.resourcesPath ? path.join(process.resourcesPath, 'bin', exe) : ''
  ];
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) return candidate;
    } catch (e) {}
  }
  return '';
}

// `configured` may be a path or a bare command name (then it is looked up on
// PATH). Returns { path, found } so callers can fail before spawning.
function resolveMediaTool(baseName, configured) {
  const exe = toolExecutableName(baseName);
  const explicit = String(configured || '').trim();
  if (explicit) {
    if (explicit.indexOf('/') === -1 && explicit.indexOf('\\') === -1) {
      const onPath = findToolOnPath(explicit);
      return { path: onPath || explicit, found: Boolean(onPath) };
    }
    return { path: explicit, found: fs.existsSync(explicit) };
  }
  const bundled = findBundledTool(baseName);
  if (bundled) return { path: bundled, found: true };
  const onPath = findToolOnPath(exe);
  if (onPath) return { path: onPath, found: true };
  return { path: exe, found: false };
}

function ytDlpBinary() {
  const fallback = process.env.NAPURE_YTDLP || process.env.YTDLP_PATH || '';
  return resolveMediaTool('yt-dlp', getSetting('ytdlpPath', fallback));
}

function ffmpegBinary() {
  return resolveMediaTool('ffmpeg', getSetting('ffmpegPath', ''));
}

function broadcastToOpenWindows(channel, payload) {
  for (const w of browserWindows) {
    try {
      if (w && !w.isDestroyed() && w.webContents && !w.webContents.isDestroyed()) {
        w.webContents.send(channel, payload);
      }
    } catch (e) {}
  }
}

// Turn yt-dlp's noisy stderr into one short, user-facing line.
function cleanDownloaderError(text) {
  const withoutAnsi = String(text || '').replace(/\u001b\[[0-9;]*m/g, '');
  const lines = withoutAnsi.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const last = lines.length ? lines[lines.length - 1] : '';
  return last.replace(/^ERROR:\s*/i, '').slice(0, 240);
}

ipcMain.handle('start-media-download', (event, payload) => {
  const requested = payload && typeof payload === 'object' ? payload : {};
  const url = typeof requested.url === 'string' ? requested.url.trim() : '';
  if (!mediaDownloader.isYouTubeVideoUrl(url)) {
    return { ok: false, error: 'Download Media is only available on YouTube video pages.' };
  }

  // Check the tools up front: failing here shows a single toast instead of
  // leaving a cancelled-looking entry in the downloads list.
  const ytdlp = ytDlpBinary();
  if (!ytdlp.found) {
    return { ok: false, error: 'YouTube downloads need yt-dlp, which Napture could not find. Reinstall Napture or set the NAPURE_YTDLP path.' };
  }
  const ffmpeg = ffmpegBinary();
  if (requested.kind === 'audio' && !ffmpeg.found) {
    return { ok: false, error: 'Saving MP3 needs FFmpeg. Install FFmpeg or drop an ffmpeg binary into Napture\'s bin folder.' };
  }

  const configuredDir = getSetting('downloadPath', app.getPath('downloads'));
  const downloadsDir = fs.existsSync(configuredDir) ? configuredDir : app.getPath('downloads');
  const outputTemplate = path.join(downloadsDir, '%(title).120B [%(id)s].%(ext)s');
  const args = mediaDownloader.buildYtDlpArgs({
    url,
    kind: requested.kind,
    quality: requested.quality,
    outputTemplate,
    // yt-dlp accepts a directory and looks for ffmpeg/ffprobe inside it.
    ffmpegPath: ffmpeg.found ? path.dirname(ffmpeg.path) : ''
  });
  if (!args) return { ok: false, error: t('media_format_unavailable') };

  const id = Date.now().toString() + '_' + Math.random().toString(36).substring(2, 7);
  const record = {
    id,
    name: mediaDownloader.describeDownload(requested.kind, requested.quality),
    path: '',
    sizeStr: t('unknown_size'),
    timeStr: t('status_starting'),
    type: 'media',
    completed: false,
    paused: false,
    // yt-dlp cannot pause mid-transfer, so the UI offers cancel only.
    pausable: false,
    cancelled: false,
    failed: false,
    progress: 0,
    startX: null,
    startY: null,
    url,
    media: { kind: requested.kind, quality: String(requested.quality), url }
  };
  downloadHistory.unshift(record);
  broadcastDownloadUpdated();
  broadcastToOpenWindows('download-started', record);

  let child;
  try {
    child = spawn(ytdlp.path, args, { windowsHide: true });
  } catch (e) {
    record.cancelled = true;
    record.failed = true;
    record.timeStr = t('status_failed');
    record.error = t('ytdlp_start_failed');
    saveDownloadHistory();
    broadcastDownloadUpdated();
    broadcastToOpenWindows('media-download-error', { id, message: t('ytdlp_start_failed') });
    return { ok: false, error: t('ytdlp_missing') };
  }

  const task = { child, record, cancelled: false, finished: false, stderr: '', lastBroadcastAt: 0, outputPath: '' };
  activeMediaDownloads.set(id, task);

  const finalize = (outcome, detail) => {
    if (task.finished) return;
    task.finished = true;
    activeMediaDownloads.delete(id);
    record.paused = false;

    if (outcome === 'completed') {
      record.completed = true;
      record.cancelled = false;
      record.progress = 100;
      record.timeStr = t('status_just_now');
      const filePath = task.outputPath || record.path;
      if (filePath) {
        record.path = filePath;
        try { record.name = path.basename(filePath); } catch (e) {}
        try { record.sizeStr = (fs.statSync(filePath).size / (1024 * 1024)).toFixed(1) + ' MB'; } catch (e) {}
        try {
          if (app && typeof app.getFileIcon === 'function') {
            app.getFileIcon(filePath, { size: 'normal' }).then((icon) => {
              if (icon && !icon.isEmpty()) {
                record.iconUrl = icon.toDataURL();
                broadcastDownloadUpdated();
              }
            }).catch(() => {});
          }
        } catch (e) {}
      }
      broadcastToOpenWindows('media-download-finished', { id, name: record.name, path: record.path });
    } else if (outcome === 'cancelled' || task.cancelled) {
      record.cancelled = true;
      record.completed = false;
      record.timeStr = t('status_cancelled');
    } else {
      // Failures still sit in the cancelled bucket, but the UI labels them
      // "Failed" so a broken tool is never reported as a user cancel.
      record.cancelled = true;
      record.failed = true;
      record.completed = false;
      record.timeStr = t('status_failed');
      const message = detail || t('download_failed');
      record.error = message;
      broadcastToOpenWindows('media-download-error', { id, name: record.name, message });
    }

    saveDownloadHistory();
    broadcastDownloadUpdated();
  };

  const handleLine = (line) => {
    const progress = mediaDownloader.parseProgressLine(line);
    if (progress) {
      record.progress = Math.round(progress.percent);
      if (progress.totalSize) record.sizeStr = progress.totalSize;
      record.timeStr = progress.eta
        ? t('download_progress_eta', { progress: record.progress, eta: progress.eta })
        : `${record.progress}%`;
      const now = Date.now();
      if (now - task.lastBroadcastAt >= 300) {
        task.lastBroadcastAt = now;
        broadcastDownloadUpdated();
      }
      return;
    }
    const outputPath = mediaDownloader.extractOutputPath(line);
    if (outputPath) {
      task.outputPath = outputPath;
      record.path = outputPath;
      try { record.name = path.basename(outputPath); } catch (e) {}
    }
  };

  const consume = (stream, isError) => {
    if (!stream) return;
    stream.setEncoding('utf8');
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (isError) task.stderr = task.stderr + '\n' + line;
        handleLine(line);
        index = buffer.indexOf('\n');
      }
    });
    stream.on('end', () => {
      if (!buffer.trim()) return;
      if (isError) task.stderr = task.stderr + '\n' + buffer;
      handleLine(buffer);
    });
  };
  consume(child.stdout, false);
  consume(child.stderr, true);

  child.on('error', (err) => {
    const missing = err && err.code === 'ENOENT';
    finalize('failed', missing
      ? 'yt-dlp was not found. Install yt-dlp and make sure it is on your PATH.'
      : cleanDownloaderError(err && err.message) || 'Could not start yt-dlp.');
  });

  child.on('close', (code) => {
    if (task.cancelled) {
      finalize('cancelled');
      return;
    }
    if (code === 0) {
      finalize('completed');
      return;
    }
    finalize('failed', cleanDownloaderError(task.stderr) || `yt-dlp stopped with exit code ${code}.`);
  });

  return { ok: true, id, name: record.name };
});

ipcMain.handle('get-history', (event, query) => {
  return searchHistory(query);
});

ipcMain.handle('delete-history-item', (event, id) => {
  return deleteHistoryItem(id);
});

ipcMain.handle('delete-history-items', (event, ids) => {
  return deleteHistoryItems(ids);
});

ipcMain.handle('clear-all-history', () => {
  return clearAllHistory();
});

// --- Napture Zero-Knowledge Sync IPC Handlers ---
async function getCookiesForSync() {
  try {
    const { session } = require('electron');
    if (session && session.defaultSession) {
      const cookies = await session.defaultSession.cookies.get({});
      return cookies.map(c => {
        const domainClean = (c.domain || '').replace(/^\./, '');
        const protocol = c.secure ? 'https://' : 'http://';
        const url = domainClean ? `${protocol}${domainClean}${c.path || '/'}` : 'http://localhost/';
        return {
          url,
          name: c.name,
          value: c.value,
          domain: c.domain,
          hostOnly: Boolean(c.hostOnly),
          path: c.path || '/',
          secure: Boolean(c.secure),
          httpOnly: Boolean(c.httpOnly),
          session: Boolean(c.session),
          expirationDate: c.expirationDate,
          sameSite: (['unspecified', 'no_restriction', 'lax', 'strict'].includes(c.sameSite)) ? c.sameSite : 'unspecified'
        };
      });
    }
  } catch (e) {
    console.error('Failed to get cookies for sync:', e);
  }
  return [];
}

let isImportingCookies = false;
async function applyCookiesFromSync(cookies) {
  if (!Array.isArray(cookies) || cookies.length === 0) return;
  const { session } = require('electron');
  if (!session || !session.defaultSession) return;

  isImportingCookies = true;
  try {
    for (const c of cookies) {
      if (!c || !c.name || (!c.domain && !c.url)) continue;
      const domainClean = (c.domain || '').replace(/^\./, '');
      const isHostOnly = Boolean(c.hostOnly || !c.domain);
      const isPrefixHost = c.name && c.name.startsWith('__Host-');
      const isPrefixSecure = c.name && c.name.startsWith('__Secure-');
      const isSecure = Boolean(c.secure) || isPrefixHost || isPrefixSecure || c.sameSite === 'no_restriction';
      const protocol = isSecure ? 'https://' : 'http://';
      const path = c.path || '/';
      const url = c.url || (domainClean ? `${protocol}${domainClean}${path.startsWith('/') ? path : '/' + path}` : 'http://localhost/');

      const cookieDetails = {
        url: url,
        name: c.name,
        value: c.value,
        path: path,
        secure: isSecure,
        httpOnly: Boolean(c.httpOnly),
        sameSite: (['unspecified', 'no_restriction', 'lax', 'strict'].includes(c.sameSite)) ? c.sameSite : 'unspecified'
      };

      // In Electron cookies.set, domain must NOT start with a dot, and must not be set for hostOnly or __Host- cookies
      if (!isHostOnly && !isPrefixHost && domainClean) {
        cookieDetails.domain = domainClean;
      }

      if (!c.session && typeof c.expirationDate === 'number' && c.expirationDate > (Date.now() / 1000)) {
        cookieDetails.expirationDate = c.expirationDate;
      }

      try {
        await session.defaultSession.cookies.set(cookieDetails);
      } catch (err) {
        try {
          delete cookieDetails.domain;
          await session.defaultSession.cookies.set(cookieDetails);
        } catch (e2) {}
      }
    }
    await session.defaultSession.cookies.flushStore();
  } catch (e) {
    console.error('Error applying synced cookies:', e);
  } finally {
    setTimeout(() => { isImportingCookies = false; }, 1000);
  }
}
syncEngine.setCookiesImporter(applyCookiesFromSync);

let userSyncDebounceTimer = null;
function scheduleDebouncedSyncPush() {
  clearTimeout(userSyncDebounceTimer);
  userSyncDebounceTimer = setTimeout(() => {
    syncEngine.pushData(getCookiesForSync).catch(() => {});
  }, 2000);
}
setHistoryChangeListener(scheduleDebouncedSyncPush);

ipcMain.handle('save-bookmarks-tree', (event, tree) => {
  if (Array.isArray(tree)) {
    const historyDb = require('./db/history');
    const now = Date.now();
    historyDb.setSetting('bookmarks_tree', tree);
    historyDb.setSetting('bookmarks_last_modified', now);
    try {
      historyDb.clearAllBookmarks();
      historyDb.addBookmarksBatch(tree, 0);
    } catch (e) {}
    scheduleDebouncedSyncPush();
  }
  return true;
});

ipcMain.handle('save-pinned-sites', (event, sites) => {
  if (Array.isArray(sites)) {
    const historyDb = require('./db/history');
    const now = Date.now();
    historyDb.setSetting('pinned_sites_sync', sites);
    historyDb.setSetting('pinned_sites_last_modified', now);
    scheduleDebouncedSyncPush();
  }
  return true;
});

// Configure real-time sync broadcast to all active windows
syncEngine.setSyncUpdateNotifier((data) => {
  const { BrowserWindow, session } = require('electron');
  if (data && data.importedSettings) {
    const s = data.importedSettings;
    if (s.spellCheck !== undefined) {
      for (const targetSession of getAllBrowserSessions()) {
        try { targetSession.setSpellCheckerEnabled(Boolean(s.spellCheck)); } catch (e) {}
      }
    }
    if (s.language) {
      for (const targetSession of getAllBrowserSessions()) {
        try { targetSession.setSpellCheckerLanguages([s.language]); } catch (e) {}
      }
    }
    if (s.performanceMode !== undefined) {
      applyPerformanceMode(s.performanceMode);
    } else if (s.batterySaver !== undefined) {
      applyPerformanceMode(s.batterySaver ? 'battery_saver' : 'balanced');
    }
    if (s.defaultZoom) {
      const factor = parseInt(s.defaultZoom, 10) / 100;
      if (!isNaN(factor) && typeof tabViews !== 'undefined') {
        for (const view of tabViews.values()) {
          if (view && view.webContents && !view.webContents.isDestroyed()) {
            view.webContents.setZoomFactor(factor);
          }
        }
      }
    }
    broadcastSettingChanged('ALL', getAllSettings());
  }

  BrowserWindow.getAllWindows().forEach(win => {
    if (!win.isDestroyed()) {
      win.webContents.send('browser-data-imported', data);
    }
  });
});

ipcMain.handle('sync:get-status', async () => {
  return await syncEngine.getSyncStatus();
});

ipcMain.handle('sync:init-group', async (event, name) => {
  return await syncEngine.initSyncGroup(name);
});

ipcMain.handle('sync:generate-code', async () => {
  return await syncEngine.generatePairingCode();
});

ipcMain.handle('sync:join-group', async (event, { code, name }) => {
  return await syncEngine.joinWithPairingCode(code, name);
});

ipcMain.handle('sync:unlink-device', async (event, deviceId) => {
  return await syncEngine.unlinkDevice(deviceId);
});

ipcMain.handle('sync:rename-device', async (event, { deviceId, name }) => {
  return await syncEngine.renameDevice(deviceId, name);
});

ipcMain.handle('sync:leave-group', () => {
  return syncEngine.leaveSyncGroup();
});

ipcMain.handle('sync:sync-now', async () => {
  return await syncEngine.syncData(getCookiesForSync);
});

ipcMain.handle('sync:set-option', (event, options) => {
  return syncEngine.setSyncOptions(options);
});

function resolveDownloadItemPath(itemData) {
  const configuredDir = getSetting('downloadPath', app.getPath('downloads'));
  const fallbackDir = fs.existsSync(configuredDir) ? configuredDir : app.getPath('downloads');
  if (!itemData) return { targetPath: null, fallbackDir };
  let targetPath = typeof itemData === 'string' ? itemData : itemData.path;
  if (!targetPath && itemData && itemData.name) {
    targetPath = path.join(fallbackDir, itemData.name);
  }
  return { targetPath, fallbackDir };
}

function handleOpenFile(itemData) {
  const { targetPath, fallbackDir } = resolveDownloadItemPath(itemData);
  if (targetPath && fs.existsSync(targetPath)) {
    shell.openPath(targetPath);
  } else {
    shell.openPath(fallbackDir);
  }
}

function handleShowInFolder(itemData) {
  const { targetPath, fallbackDir } = resolveDownloadItemPath(itemData);
  if (targetPath && fs.existsSync(targetPath)) {
    shell.showItemInFolder(targetPath);
  } else {
    shell.openPath(fallbackDir);
  }
}

ipcMain.on('open-downloaded-file', (event, itemData) => {
  handleOpenFile(itemData);
});

ipcMain.handle('open-downloaded-file', (event, itemData) => {
  handleOpenFile(itemData);
  return true;
});

ipcMain.on('show-downloaded-file-in-folder', (event, itemData) => {
  handleShowInFolder(itemData);
});

ipcMain.handle('show-downloaded-file-in-folder', (event, itemData) => {
  handleShowInFolder(itemData);
  return true;
});

ipcMain.on('toggle-omnibar-popup', (event, { type, rect, data } = {}) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state) return;

  if (state.isOmnibarPopupVisible && state.activeOmnibarPopupType === type) {
    hideOmnibarPopup(win);
    return;
  }

  const themeColor = resolveStoredThemeColor(state.activeTabId);
  const pagePalette = sitePalette.buildSitePalette(themeColor);
  const isLight = pagePalette ? pagePalette.isLight : !nativeTheme.shouldUseDarkColors;
  showOmnibarPopup(win, type, rect, isLight, pagePalette ? pagePalette.tokens : null, data || null);
});

ipcMain.on('hide-omnibar-popup', (event) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  if (win && !win.isDestroyed()) {
    hideOmnibarPopup(win);
  }
});

ipcMain.on('set-omnibar-popup-height', (event, height) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state || !state.omnibarPopupView || !state.isOmnibarPopupVisible) return;

  const winContentBounds = win.getContentBounds ? win.getContentBounds() : win.getBounds();
  const currentBounds = state.omnibarPopupView.getBounds();
  const maxHeight = Math.max(100, winContentBounds.height - currentBounds.y - 12);
  const clampedHeight = Math.min(Math.max(Math.round(height), 80), maxHeight);

  state.omnibarPopupView.setBounds({
    x: currentBounds.x,
    y: currentBounds.y,
    width: currentBounds.width,
    height: clampedHeight
  });
});

ipcMain.on('omnibar-popup-action', (event, { action, data }) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  if (win && !win.isDestroyed()) {
    hideOmnibarPopup(win);
    if (action === 'open-download') {
      let targetPath = data && data.path;
      if (!targetPath && data && data.name) {
        targetPath = path.join(app.getPath('downloads'), data.name);
      }
      if (targetPath && fs.existsSync(targetPath)) {
        shell.openPath(targetPath);
      } else {
        shell.openPath(app.getPath('downloads'));
      }
    } else if (action === 'open-downloads-folder') {
      shell.openPath(app.getPath('downloads'));
    } else if (action === 'clear-downloads') {
      downloadHistory = [];
      saveDownloadHistory();
      win.webContents.send('download-updated', []);
    } else if (action === 'clear-history') {
      clearAllHistory();
      win.webContents.send('omnibar-popup-action', { action, data });
    } else {
      win.webContents.send('omnibar-popup-action', { action, data });
    }
  }
});

ipcMain.on('page-clicked', (event) => {
  const win = getWindowFromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  dismissPagePopups(win);
});

// Broadcast close-all-popups when user clicks inside any WebContentsView page
app.on('web-contents-created', (event, contents) => {
  if (typeof contents.setMaxListeners === 'function') {
    contents.setMaxListeners(0);
  }

  // Prevent main browser windows from triggering close-all-popups on themselves
  if (BrowserWindow.fromWebContents(contents)) return;

  const isExcludedView = () => {
    for (const win of browserWindows) {
      if (win.isDestroyed()) continue;
      const state = getWindowState(win);
      if (state) {
        if (state.suggestionsView && !state.suggestionsView.webContents.isDestroyed() && state.suggestionsView.webContents === contents) return true;
        if (state.contextMenuView && !state.contextMenuView.webContents.isDestroyed() && state.contextMenuView.webContents === contents) return true;
        if (state.omnibarPopupView && !state.omnibarPopupView.webContents.isDestroyed() && state.omnibarPopupView.webContents === contents) return true;
        if (state.extensionPopupView && !state.extensionPopupView.webContents.isDestroyed() && state.extensionPopupView.webContents === contents) return true;
      }
    }
    return false;
  };

  contents.on('before-input-event', (evt, input) => {
    if (input && input.type === 'keyDown' && input.key === 'Escape') {
      if (isExcludedView()) return;
      const focusedWindow = BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
      if (focusedWindow && !focusedWindow.isDestroyed()) {
        hideContextMenu(focusedWindow);
        hideOmnibarPopup(focusedWindow);
        hideExtensionPopup(focusedWindow);
        focusedWindow.webContents.send('close-all-popups');
      }
    }
  });

  // A press in the page has to close the menus floating above it, wherever the
  // press lands. The page preload only sees the main frame, so a click inside
  // an iframe (an embedded player, a widget, an ad slot) never reached it and
  // left the menu stuck open. before-mouse-event fires for every frame of the
  // WebContents, including cross-origin iframes.
  contents.on('before-mouse-event', (evt, mouse) => {
    if (!mouse || mouse.type !== 'mouseDown') return;
    // A right-click opens or moves the menu instead of closing it.
    if (mouse.button === 'right') return;
    if (isExcludedView()) return;
    const win = getWindowFromWebContents(contents) || BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
    dismissPagePopups(win);
  });
});

function registerWindowsBrowser() {
  if (process.platform !== 'win32') return;

  const { spawn } = require('child_process');
  const appPath = process.execPath;
  const appName = "Napture";
  const appDescription = "Lightweight, cross-platform Chromium-based web browser";
  const iconPath = `${appPath},0`;
  
  const startMenuInternetKey = `HKCU\\Software\\Clients\\StartMenuInternet\\Napture`;
  
  let openCommand = `"${appPath}"`;
  let openCommandWithArg = `"${appPath}" "%1"`;
  if (process.defaultApp && process.argv.length >= 2) {
    const appDir = path.resolve(process.argv[1]);
    openCommand = `"${appPath}" "${appDir}"`;
    openCommandWithArg = `"${appPath}" "${appDir}" "%1"`;
  }

  const commands = [
    ['add', startMenuInternetKey, '/ve', '/t', 'REG_SZ', '/d', appName, '/f'],
    ['add', `${startMenuInternetKey}\\Capabilities`, '/v', 'ApplicationName', '/t', 'REG_SZ', '/d', appName, '/f'],
    ['add', `${startMenuInternetKey}\\Capabilities`, '/v', 'ApplicationDescription', '/t', 'REG_SZ', '/d', appDescription, '/f'],
    ['add', `${startMenuInternetKey}\\Capabilities`, '/v', 'ApplicationIcon', '/t', 'REG_SZ', '/d', iconPath, '/f'],
    
    ['add', `${startMenuInternetKey}\\Capabilities\\FileAssociations`, '/v', '.htm', '/t', 'REG_SZ', '/d', 'NaptureHTML', '/f'],
    ['add', `${startMenuInternetKey}\\Capabilities\\FileAssociations`, '/v', '.html', '/t', 'REG_SZ', '/d', 'NaptureHTML', '/f'],
    ['add', `${startMenuInternetKey}\\Capabilities\\FileAssociations`, '/v', '.shtml', '/t', 'REG_SZ', '/d', 'NaptureHTML', '/f'],
    ['add', `${startMenuInternetKey}\\Capabilities\\FileAssociations`, '/v', '.xht', '/t', 'REG_SZ', '/d', 'NaptureHTML', '/f'],
    ['add', `${startMenuInternetKey}\\Capabilities\\FileAssociations`, '/v', '.xhtml', '/t', 'REG_SZ', '/d', 'NaptureHTML', '/f'],
    
    ['add', `${startMenuInternetKey}\\Capabilities\\URLAssociations`, '/v', 'http', '/t', 'REG_SZ', '/d', 'NaptureHTML', '/f'],
    ['add', `${startMenuInternetKey}\\Capabilities\\URLAssociations`, '/v', 'https', '/t', 'REG_SZ', '/d', 'NaptureHTML', '/f'],
    ['add', `${startMenuInternetKey}\\Capabilities\\URLAssociations`, '/v', 'ftp', '/t', 'REG_SZ', '/d', 'NaptureHTML', '/f'],
    
    ['add', `${startMenuInternetKey}\\DefaultIcon`, '/ve', '/t', 'REG_SZ', '/d', iconPath, '/f'],
    ['add', `${startMenuInternetKey}\\shell\\open\\command`, '/ve', '/t', 'REG_SZ', '/d', openCommand, '/f'],
    
    ['add', 'HKCU\\Software\\Classes\\NaptureHTML', '/ve', '/t', 'REG_SZ', '/d', 'Napture HTML Document', '/f'],
    ['add', 'HKCU\\Software\\Classes\\NaptureHTML\\Application', '/v', 'AppUserModelId', '/t', 'REG_SZ', '/d', 'com.napture.browser', '/f'],
    ['add', 'HKCU\\Software\\Classes\\NaptureHTML\\Application', '/v', 'ApplicationIcon', '/t', 'REG_SZ', '/d', iconPath, '/f'],
    ['add', 'HKCU\\Software\\Classes\\NaptureHTML\\Application', '/v', 'ApplicationName', '/t', 'REG_SZ', '/d', appName, '/f'],
    ['add', 'HKCU\\Software\\Classes\\NaptureHTML\\Application', '/v', 'ApplicationDescription', '/t', 'REG_SZ', '/d', appDescription, '/f'],
    ['add', 'HKCU\\Software\\Classes\\NaptureHTML\\DefaultIcon', '/ve', '/t', 'REG_SZ', '/d', iconPath, '/f'],
    ['add', 'HKCU\\Software\\Classes\\NaptureHTML\\shell\\open\\command', '/ve', '/t', 'REG_SZ', '/d', openCommandWithArg, '/f'],
    
    ['add', 'HKCU\\Software\\RegisteredApplications', '/v', 'Napture', '/t', 'REG_SZ', '/d', 'Software\\Clients\\StartMenuInternet\\Napture\\Capabilities', '/f']
  ];

  let promise = Promise.resolve();
  for (const args of commands) {
    promise = promise.then(() => {
      return new Promise((resolve) => {
        const child = spawn('reg', args);
        child.on('close', () => resolve());
      });
    });
  }
  
  promise.then(() => {
    console.log('Napture web browser registry registration complete.');
  }).catch((err) => {
    console.error('Failed to run registry registration commands:', err);
  });
}

// ---- Memory saver / tab sleeping ----

function getTabSleeperRuntime() {
  return {
    app,
    os,
    path,
    fs,
    browserWindows,
    tabViews,
    getWindowState,
    getWindowByTabId,
    getArchivePath,
    getSetting,
    getMemoryTargetBytes,
    classifyMemoryPressure,
    rankTabsForDiscard,
    defaultMemoryTargetMB: DEFAULT_MEMORY_TARGET_MB,
    flushSessionData,
    getActiveStreamingTabId: (winHint) => {
      try {
        if (winHint && getMediaState(winHint)) return getMediaState(winHint).activeStreamingTabId;
      } catch (e) {}
      return activeStreamingTabId;
    },
    notifyTabSlept: (tabId, info) => {
      const win = getWindowByTabId(tabId);
      if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
        win.webContents.send('tab-slept', {
          tabId,
          url: info && info.url,
          title: info && info.title
        });
      }
    },
    clearMediaForTab: (tabId, winHint) => {
      try {
        const _w = winHint || getWindowByTabId(tabId);
        if (_w) {
          const _m = getMediaState(_w);
          if (_m.cachedMediaInfo && _m.cachedMediaInfo.tabId === tabId) _m.cachedMediaInfo = null;
          if (_m.lastActiveMediaTabId === tabId) _m.lastActiveMediaTabId = null;
          if (_m.activeStreamingTabId === tabId) stopMediaVideoStream(tabId, _w);
        }
      } catch (e) {}
      mediaSessionTabIds.delete(tabId);
      mediaFrameByTabId.delete(tabId);
      if (cachedMediaInfo && cachedMediaInfo.tabId === tabId) cachedMediaInfo = null;
      if (lastActiveMediaTabId === tabId) lastActiveMediaTabId = null;
      if (activeStreamingTabId === tabId) { try { stopMediaVideoStream(tabId); } catch (e) {} }
    }
  };
}

function sleepTabToDisk(win, state, tabId, view) {
  return tabSleeper.sleepTabToDisk(getTabSleeperRuntime(), win, state, tabId, view);
}

let memorySaverInFlight = false;

function runMemorySaver(options = {}) {
  // A pass can take a moment while scroll state is serialized. Never stack
  // passes on top of each other, whether from the timer or OS memory pressure.
  if (memorySaverInFlight) return Promise.resolve([]);
  memorySaverInFlight = true;
  return tabSleeper.runMemorySaver(getTabSleeperRuntime(), options)
    .finally(() => { memorySaverInFlight = false; });
}

// App Lifecycle

app.on('memory-pressure', (event, level) => {
  if (level !== 'critical' && level !== 'moderate') return;

  // Clearing the HTTP cache under pressure is a last resort; sleeping tabs is
  // far cheaper and avoids slowing down the next navigation.
  if (level === 'critical') {
    try {
      const { session } = require('electron');
      if (session.defaultSession) {
        session.defaultSession.clearCache();
        session.defaultSession.clearHostResolverCache();
      }
    } catch (e) {}
  }

  if (app.isReady()) {
    runMemorySaver({ forcedPressure: level === 'critical' ? 'critical' : 'high' });
  }
});

app.whenReady().then(async () => {
  // Start the component install immediately, but do not make the rest of the
  // startup wait for it until the first window is about to open.
  const widevineComponentsReady = startWidevineComponents(components);

  if (process.platform === 'darwin') {
    const template = [
      {
        label: app.name,
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      {
        label: t('menu_edit'),
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'pasteAndMatchStyle' },
          { role: 'delete' },
          { role: 'selectAll' }
        ]
      },
      {
        label: t('menu_view'),
        submenu: [
          { role: 'reload' },
          { role: 'forceReload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { role: 'togglefullscreen' }
        ]
      },
      {
        label: t('menu_window'),
        submenu: [
          { role: 'minimize' },
          { role: 'zoom' },
          { type: 'separator' },
          { role: 'front' },
          { type: 'separator' },
          { role: 'window' }
        ]
      }
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }

  loadDownloadHistory();

  if (process.defaultApp) {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient('http', process.execPath, [path.resolve(process.argv[1])]);
      app.setAsDefaultProtocolClient('https', process.execPath, [path.resolve(process.argv[1])]);
    }
  } else {
    app.setAsDefaultProtocolClient('http');
    app.setAsDefaultProtocolClient('https');
  }

  // Register Windows Registry entries for Default Browser list
  if (process.platform === 'win32') {
    registerWindowsBrowser();
  }

  // Initialize History Database (if not already init)
  initDB();

  // Version migration: the 0.20 release force-disabled the old memory saver
  // because it discarded every idle tab at once. The rebuilt implementation
  // sleeps tabs LRU-style and restores history/scroll, so re-enable it once for
  // profiles that still carry the old migration default. Users who tuned the
  // target themselves keep their choice.
  if (!getSetting('memorySaver_v22_migrated', false)) {
    const storedTarget = Number(getSetting('memoryTarget', DEFAULT_MEMORY_TARGET_MB));
    if (getSetting('memorySaver_v20_migrated', false) && storedTarget === 700) {
      setSetting('memorySaver', true);
      setSetting('memoryTarget', DEFAULT_MEMORY_TARGET_MB);
    }
    setSetting('memorySaver_v22_migrated', true);
  }

  // Apply initial performance mode (frame rates, throttling)
  applyPerformanceMode();

  if (powerMonitor) {
    powerMonitor.on('on-battery', () => {
      applyPerformanceMode();
    });
    powerMonitor.on('on-ac', () => {
      applyPerformanceMode();
    });
  }

  // Napture Memory Saver: sleep least-recently-used background tabs. The pass
  // also performs hard-idle maintenance (tabs untouched for an hour) even when
  // the app is under its target, so long sessions gradually release memory.
  // One pass per minute is plenty; the pass exits cheaply when every tab was
  // recently used, so it does not poll process metrics without a reason.
  const memorySaverTimer = setInterval(() => runMemorySaver(), 60000);
  if (memorySaverTimer.unref) memorySaverTimer.unref();

  // Intercept HTTP request headers to remove Electron identifiers and sanitize Client Hints.
  // Preserves X-Requested-With: XMLHttpRequest required by GitHub merge status / AJAX fragments.
  const chromeVersion = activeChromiumVersion;
  const chromeMajorVersion = chromeVersion.split('.')[0];

  // Every container runs in its own Session. The privacy/header/profile
  // configuration is therefore applied per session instead of once to the
  // default session only.
  function applyRequestHeaders(targetSession) {
    targetSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    if (getSetting('doNotTrack', false)) {
      headers['DNT'] = '1';
    }
    
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === 'x-electron-version') {
        delete headers[key];
      } else if (lower === 'x-requested-with') {
        const val = String(headers[key]).toLowerCase();
        if (val !== 'xmlhttprequest') {
          delete headers[key];
        }
      } else if (lower === 'user-agent') {
        headers[key] = cleanUserAgent;
      } else if (lower.startsWith('sec-ch-')) {
        // Sanitize Chromium Client Hints to replace Electron brand with Google Chrome.
        // Google, Cloudflare, and GitHub require matching Chromium headers and User-Agent without Electron leaks.
        if (typeof headers[key] === 'string') {
          if (lower === 'sec-ch-ua-full-version-list') {
            headers[key] = headers[key]
              .replace(/"Electron";v="[^"]*"/gi, `"Google Chrome";v="${chromeVersion}"`)
              .replace(/Electron/gi, 'Google Chrome');
          } else {
            headers[key] = headers[key]
              .replace(/"Electron";v="[^"]*"/gi, `"Google Chrome";v="${chromeMajorVersion}"`)
              .replace(/Electron/gi, 'Google Chrome');
          }
        }
      }
    }
      callback({ cancel: false, requestHeaders: headers });
    });
  }

  const adTrackerPatterns = [
    'fpjs.io',
    'googlesyndication.com',
    'doubleclick.net',
    'google-analytics.com',
    'adservice.google.com',
    'adnxs.com',
    'adform.net',
    'scorecardresearch.com',
    'connect.facebook.net',
    'taboola.com',
    'outbrain.com',
    'amazon-adsystem.com',
    'pubmatic.com',
    'rubiconproject.com',
    'criteo.com',
    'moatads.com'
  ];

  // Electron has no chrome.declarativeNetRequest, so MV3 ad blockers installed as
  // extensions (uBlock, uBlock Origin Lite, ...) load fine but cannot block anything.
  // Run uBlock/EasyList-compatible filter lists here instead.
  let adBlocker = null;
  let customFiltersEngine = null;
  let adblockerLib = null;
  let electronDetailsToRequest = null;

  // User rules from Settings → Privacy and Security, parsed in uBlock "My filters" syntax.
  function rebuildCustomFiltersEngine(text) {
    if (!adblockerLib) return;
    const trimmed = String(text || '').trim();
    if (!trimmed) {
      customFiltersEngine = null;
      return;
    }
    try {
      customFiltersEngine = adblockerLib.FiltersEngine.parse(trimmed);
    } catch (err) {
      customFiltersEngine = null;
      console.error('Custom filter rules failed to parse:', err && err.message);
    }
  }
  adblockCustomFilterReloader = rebuildCustomFiltersEngine;

  function injectCustomCosmeticFilters(event, url, msg) {
    if (!customFiltersEngine || !event || !event.sender || event.sender.isDestroyed()) return;
    try {
      let hostname = '';
      let domain = '';
      try {
        const parsed = new URL(url);
        hostname = parsed.hostname || '';
        domain = (require('tldts-experimental').parse(url).domain) || hostname.replace(/^www\./, '');
      } catch (e) {}
      const isFirstRun = msg === undefined;
      const { active, styles } = customFiltersEngine.getCosmeticsFilters({
        url,
        hostname,
        domain,
        classes: msg && msg.classes,
        hrefs: msg && msg.hrefs,
        ids: msg && msg.ids,
        getBaseRules: isFirstRun,
        getInjectionRules: false,
        getExtendedRules: false,
        getRulesFromHostname: isFirstRun,
        getRulesFromDOM: !isFirstRun
      });
      if (active !== false && styles) {
        event.sender.insertCSS(styles, { cssOrigin: 'user' });
      }
    } catch (e) {}
  }

  const adblockPreloadSessions = new WeakSet();
  function registerAdblockPreload(targetSession) {
    if (!targetSession || adblockPreloadSessions.has(targetSession)) return;
    try {
      const preloadPath = require.resolve('@ghostery/adblocker-electron-preload');
      targetSession.registerPreloadScript({ type: 'frame', filePath: preloadPath });
      adblockPreloadSessions.add(targetSession);
    } catch (e) {}
  }

  try {
    adblockerLib = require('@ghostery/adblocker-electron');
    electronDetailsToRequest = adblockerLib.fromElectronDetails;
    rebuildCustomFiltersEngine(getSetting('customFilters', ''));
    adblockerLib.ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, {
      path: path.join(app.getPath('userData'), 'adblock-engine.bin'),
      read: fs.promises.readFile,
      write: fs.promises.writeFile
    }).then((blocker) => {
      adBlocker = blocker;
      try {
        // Cosmetic filtering (hiding ad containers) needs the library's preload in
        // each frame plus its two IPC handlers; it does not touch webRequest.
        registerAdblockPreload(session.defaultSession);
        for (const container of containerStore.getContainers()) {
          try { registerAdblockPreload(containerStore.getSessionForContainer(container.id)); } catch (e) {}
        }
        ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', (event, url, msg) => {
          if (!getSetting('adBlock', true)) return { active: false };
          injectCustomCosmeticFilters(event, url, msg);
          return adBlocker.onInjectCosmeticFilters(event, url, msg);
        });
        ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', () => getSetting('adBlock', true));
      } catch (err) {
        console.error('Cosmetic filtering unavailable:', err && err.message);
      }
      console.log('Ad blocker ready (filter lists + cosmetic filtering active)');
    }).catch((err) => {
      console.error('Ad blocker lists failed to load:', err && err.message);
    });
  } catch (err) {
    console.error('Ad blocker unavailable:', err && err.message);
  }

  function handleBeforeRequest(details, callback) {
    const adBlockEnabled = getSetting('adBlock', true);
    let allowlisted = false;

    if (adBlockEnabled && details.resourceType !== 'mainFrame' && customFiltersEngine && electronDetailsToRequest) {
      try {
        const custom = customFiltersEngine.match(electronDetailsToRequest(details));
        if (custom.redirect) return callback({ redirectURL: custom.redirect.dataUrl });
        if (custom.match) return callback({ cancel: true });
        allowlisted = Boolean(custom.exception);
      } catch (e) {}
    }

    if (adBlockEnabled && !allowlisted && adBlocker && details.resourceType !== 'mainFrame') {
      try {
        const { match, redirect } = adBlocker.match(electronDetailsToRequest(details));
        if (redirect) return callback({ redirectURL: redirect.dataUrl });
        if (match) return callback({ cancel: true });
      } catch (e) {}
    }

    if (adBlockEnabled && !allowlisted) {
      const lowerUrl = details.url.toLowerCase();
      for (let i = 0; i < adTrackerPatterns.length; i++) {
        if (lowerUrl.includes(adTrackerPatterns[i])) {
          return callback({ cancel: true });
        }
      }
    }

    // Fast-unwrap search engine redirect URLs (Google, DuckDuckGo) for frame navigations
    if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') {
      const unwrapped = unwrapRedirectUrl(details.url);
      if (unwrapped !== details.url) {
        return callback({ redirectURL: unwrapped });
      }
    }

    if (getSetting('httpsOnly', false) && details.url.startsWith('http://')) {
      try {
        const urlObj = new URL(details.url);
        const h = urlObj.hostname;
        if (h !== 'localhost' && h !== '127.0.0.1' && h !== '[::1]' && h !== '::1' && !h.startsWith('192.168.') && !h.startsWith('10.')) {
          return callback({ redirectURL: details.url.replace(/^http:\/\//i, 'https://') });
        }
      } catch (e) {}
    }
    callback({});
  }

  // Handle standard browser permission requests cleanly without silent failures
  const allowedPermissions = [
    'media', 'display-capture', 'notifications', 'fullscreen', 'pointerLock',
    'clipboard-read', 'clipboard-write', 'clipboard-sanitized-write',
    'storage-access', 'top-level-storage-access', 'idle-detection', 'window-management'
  ];
  // The overlay's own camera/microphone previews must not prompt again.
  function permissionPromptOrigin(permission, details) {
    const requestingUrl = (details && (details.requestingUrl || details.securityOrigin)) || '';
    const origin = siteData.normalizeOrigin(requestingUrl);
    const host = siteData.normalizeHost(requestingUrl) || siteData.hostFromUrl(requestingUrl);
    return { origin, host, requestingUrl };
  }

  function handlePermissionRequest(webContents, permission, callback, details) {
    if (isPermissionPromptWebContents(webContents)) {
      return callback(allowedPermissions.includes(permission) || permission === 'media');
    }
    if (permission === 'storage-access' || permission === 'top-level-storage-access') {
      const blockCookies = getSetting('blockCookies', 'incognito');
      if (blockCookies === 'all') {
        return callback(false);
      }
      return callback(true);
    }

    const prompt = permissionPrompts.describePermissionRequest(permission, details);
    if (!prompt) {
      return callback(allowedPermissions.includes(permission));
    }

    const { origin, host } = permissionPromptOrigin(permission, details);
    // Non-web pages keep the previous silent grant; there is no site to prompt
    // for and no Settings row that could reset a decision.
    if (!origin || !host) return callback(allowedPermissions.includes(permission));

    const permissionContainerId = getContainerIdForSession(webContents && webContents.session);
    const stored = storedPermissionDecision(origin, prompt.names, permissionContainerId);
    if (stored === 'block') return callback(false);
    if (stored === 'allow') {
      for (const name of prompt.names) recordSitePermission(origin, name, permissionContainerId, 'allow');
      return callback(true);
    }
    if (hasEphemeralPermission(webContents, origin, prompt.names)) return callback(true);

    const win = getWindowFromWebContents(webContents);
    if (!win || win.isDestroyed()) return callback(false);
    requestSitePermissionDecision(win, webContents, origin, permissionContainerId, prompt)
      .then((granted) => {
        try { callback(!!granted); } catch (e) {}
      })
      .catch(() => {
        try { callback(false); } catch (e) {}
      });
  }
  function handlePermissionCheck(webContents, permission, requestingOrigin, details) {
    if (isPermissionPromptWebContents(webContents)) return true;
    if (permission === 'storage-access' || permission === 'top-level-storage-access') {
      const blockCookies = getSetting('blockCookies', 'incognito');
      if (blockCookies === 'all') {
        return false;
      }
      return true;
    }
    const prompt = permissionPrompts.describePermissionRequest(permission, details);
    if (prompt) {
      const { origin } = permissionPromptOrigin(permission, details);
      if (!origin) return allowedPermissions.includes(permission);
      const permissionContainerId = getContainerIdForSession(webContents && webContents.session);
      if (storedPermissionDecision(origin, prompt.names, permissionContainerId) === 'block') return false;
      if (hasEphemeralPermission(webContents, origin, prompt.names)) return true;
      // Undecided checks stay true so the request reaches the prompt handler.
      return true;
    }
    return allowedPermissions.includes(permission);
  }

  function handleWillDownload(event, item) {
    const configuredDir = getSetting('downloadPath', app.getPath('downloads'));
    const downloadsDir = fs.existsSync(configuredDir) ? configuredDir : app.getPath('downloads');
    const name = item.getFilename();
    let savePath = path.join(downloadsDir, name);

    // Auto-deduplicate filename if file already exists in Downloads
    let counter = 1;
    const extName = path.extname(name);
    const baseName = path.basename(name, extName);
    while (fs.existsSync(savePath)) {
      savePath = path.join(downloadsDir, `${baseName} (${counter})${extName}`);
      counter++;
    }

    if (getSetting('askSaveLocation', false)) {
      item.setSaveDialogOptions({ defaultPath: savePath });
    } else {
      item.setSavePath(savePath);
    }

    const totalBytes = item.getTotalBytes();
    const sizeStr = totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(1) + ' MB' : t('unknown_size');
    const ext = name.split('.').pop().toLowerCase();
    let type = 'document';
    if (['exe', 'msi', 'bat'].includes(ext)) type = 'exe';
    else if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) type = 'archive';
    else if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) type = 'image';
    else if (['mkv', 'mp4', 'webm', 'avi', 'mp3'].includes(ext)) type = 'media';
    else if (['html', 'js', 'json', 'css'].includes(ext)) type = 'code';

    const activeWin = BrowserWindow.getFocusedWindow() || getMainWindow();
    let startX = null;
    let startY = null;
    if (activeWin) {
      try {
        const point = screen.getCursorScreenPoint();
        const bounds = activeWin.getBounds();
        startX = Math.max(0, point.x - bounds.x);
        startY = Math.max(0, point.y - bounds.y);
      } catch (e) {}
    }

    const downloadId = Date.now().toString() + '_' + Math.random().toString(36).substring(2, 7);
    activeDownloadItems.set(downloadId, item);
    const startTime = Date.now();

    const newItem = {
      id: downloadId,
      name: name,
      path: savePath,
      sizeStr: sizeStr,
      timeStr: t('status_downloading_dots'),
      type: type,
      completed: false,
      paused: false,
      cancelled: false,
      progress: 0,
      startX: startX,
      startY: startY
    };

    downloadHistory.unshift(newItem);
    if (activeWin && getSetting('showDownloadsOverlay', true)) {
      activeWin.webContents.send('download-started', newItem);
    }
    broadcastDownloadUpdated();

    item.on('updated', (evt, state) => {
      if (state === 'interrupted') {
        newItem.paused = item.isPaused();
      }
      if (state === 'progressing') {
        if (item.isPaused()) {
          newItem.paused = true;
          newItem.timeStr = t('status_paused');
        } else {
          newItem.paused = false;
          const received = item.getReceivedBytes();
          if (totalBytes > 0) {
            newItem.progress = Math.round((received / totalBytes) * 100);
          }
          const remainingStr = calculateRemainingTimeStr(received, totalBytes, startTime);
          newItem.timeStr = `${newItem.progress}% • ${remainingStr}`;
        }
        broadcastDownloadUpdated();
      }
    });

    item.once('done', async (evt, state) => {
      activeDownloadItems.delete(downloadId);
      if (state === 'completed') {
        newItem.completed = true;
        newItem.paused = false;
        newItem.timeStr = t('status_just_now');
        try {
          if (app && typeof app.getFileIcon === 'function' && fs.existsSync(newItem.path)) {
            const icon = await app.getFileIcon(newItem.path, { size: 'normal' });
            if (icon && !icon.isEmpty()) {
              newItem.iconUrl = icon.toDataURL();
            }
          }
        } catch (e) {}
      } else if (state === 'cancelled') {
        newItem.cancelled = true;
        newItem.completed = false;
        newItem.paused = false;
        newItem.timeStr = t('status_cancelled');
      } else {
        newItem.cancelled = true;
        newItem.completed = false;
        newItem.paused = false;
        newItem.timeStr = t('status_interrupted');
      }
      saveDownloadHistory();
      broadcastDownloadUpdated();
      });
  }

  function configureSession(targetSession, isDefaultSession = false) {
    // Custom protocols are per-session: the chrome renderer's default session
    // and every container partition each need their own napture:// handler.
    try { setupProtocolHandlers(targetSession); } catch (e) {
      console.error('[Protocols] Failed to register session handlers:', e);
    }
    try { targetSession.setUserAgent(cleanUserAgent); } catch (e) {}
    applyRequestHeaders(targetSession);
    targetSession.webRequest.onBeforeRequest(handleBeforeRequest);
    try {
      targetSession.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
      targetSession.setSpellCheckerEnabled(Boolean(getSetting('spellCheck', true)));
      targetSession.setSpellCheckerLanguages([getSetting('language', 'en-US')]);
    } catch (e) {}
    targetSession.setPermissionRequestHandler(handlePermissionRequest);
    targetSession.setPermissionCheckHandler(handlePermissionCheck);
    targetSession.on('will-download', handleWillDownload);
    if (adBlocker) registerAdblockPreload(targetSession);

    // Cookie sync follows the browser's main profile; container cookie jars are
    // intentionally local to this device, just like Firefox containers.
    if (isDefaultSession && targetSession.cookies) {
      targetSession.cookies.on('changed', () => {
        if (isImportingCookies) return;
        scheduleDebouncedSyncPush();
      });
    }
  }

  configureContainerSession = (targetSession) => configureSession(targetSession, false);
  configureSession(session.defaultSession, true);

  // Load any installed Chrome extensions into the default session before tabs open
  try {
    await extensionHost.init();
    // Container tabs render in their own session, so each one needs the same
    // extensions loaded before any of its tabs open.
    for (const container of containerStore.getContainers()) {
      try {
        const containerSession = containerStore.getSessionForContainer(container.id);
        if (!containerSession) continue;
        extensionSessionSetup.add(containerSession);
        await extensionHost.addSession(containerSession);
      } catch (e) {}
    }
    // Extension right-click menus live in the worker's registry; pull them in
    // now so they are available without opening the extension popup first.
    refreshAllExtensionContextMenus().catch(() => {});
  } catch (e) {
    console.error('Failed to initialize extension host:', e && e.message);
  }

  // The helper resolves even when the CDM cannot be installed, so an offline
  // first launch still opens the browser.
  await widevineComponentsReady;

  createBrowserWindow();

  // Start background sync listener
  syncEngine.startBackgroundSync();

  // The detached-window pool is intentionally not pre-warmed at startup: a
  // hidden window costs two extra renderers. Tab detach uses the cold window
  // path until an on-demand prewarm is added.

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createBrowserWindow();
    }
  });
});

// --- Auto Updater Logic ---
const http = require('http');
const https = require('https');
const AdmZip = require('adm-zip');
const { spawn } = require('child_process');

let latestUpdateInfo = null;
let updaterWindow = null;
let isUpdating = false;
let updateCancelRequested = false;
let updateApplyStarted = false;
let cancelActiveUpdateDownload = null;
let lastMeasuredDownloadSpeedBps = 0;
let lastDownloadSpeedSavedAt = 0;
const {
  GITHUB_RELEASES_URL,
  normalizeChannel,
  buildUpdateCheckResult,
  sanitizeInstallerName
} = require('./updater-core');
const { downloadUpdateToFile: downloadFile } = require('./update-download');
const {
  buildLinuxPackagePlan,
  buildLinuxFallbackPlan,
  formatLinuxInstallFailure,
  pkexecFailedBecauseBlocked,
  getMacBundlePath,
  buildMacInstallScript,
  buildWindowsInstallerScript
} = require('./update-install');
const {
  markUpdateRestart,
  readUpdateRestart,
  consumeUpdateRestart,
  cleanupStaleUpdatePartials
} = require('./update-session');
const { flushBrowserData } = require('./update-flush');

let getUpdaterHtml;
try {
  ({ getUpdaterHtml } = require('./updater-ui'));
} catch (e) {
  console.warn('Failed to load updater-ui module, using built-in fallback:', e);
  getUpdaterHtml = (logoBase64) => `<!DOCTYPE html><html><body style="background:#0F0F14;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;font-family:sans-serif;"><h3>Updating Napture...</h3></body></html>`;
}


function fetchGitHubReleases() {
  return new Promise((resolve, reject) => {
    const req = https.get(GITHUB_RELEASES_URL, {
      headers: {
        'User-Agent': `Napture/${app.getVersion()} (+https://github.com/nebuff/Napture)`,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode === 403 || res.statusCode === 429) {
          return reject(new Error('GitHub API rate limit reached. Try again later.'));
        }
        if (res.statusCode !== 200) {
          return reject(new Error(`GitHub release API returned HTTP ${res.statusCode}`));
        }
        try {
          const parsed = JSON.parse(data);
          if (!Array.isArray(parsed)) {
            return reject(new Error(parsed && parsed.message ? `GitHub: ${parsed.message}` : 'Unexpected response from GitHub'));
          }
          resolve(parsed);
        } catch (e) {
          reject(new Error('Invalid response from GitHub release API'));
        }
      });
    });

    req.on('error', (err) => reject(err));
    req.setTimeout(15000, () => {
      req.destroy(new Error('Timed out contacting GitHub'));
    });
  });
}

// How this copy was installed decides which artifact can actually replace it:
// an AppImage dropped next to an rpm/deb install updates nothing. Cached once
// per run; null means "not packaged / unknown", which keeps the old ordering.
let cachedInstallKind;
function detectInstallKind() {
  if (cachedInstallKind !== undefined) return cachedInstallKind;
  cachedInstallKind = computeInstallKind();
  return cachedInstallKind;
}

function computeInstallKind() {
  if (!app.isPackaged) return null;

  if (process.platform === 'win32') {
    // electron-builder's portable target runs from a temp copy and exposes the
    // real .exe in these vars, so the portable build can be replaced in place.
    return (process.env.PORTABLE_EXECUTABLE_FILE || process.env.PORTABLE_EXECUTABLE_DIR)
      ? 'portable'
      : 'nsis';
  }
  if (process.platform === 'darwin') return 'mac';
  if (process.platform !== 'linux') return null;

  if (process.env.APPIMAGE) return 'appimage';
  // Sandboxed builds are updated by their store; never hand them a package.
  if (process.env.SNAP || process.env.FLATPAK_ID || fs.existsSync('/.flatpak-info')) return 'sandbox';

  // rpm and deb packages are owned by the system package manager.
  const execPath = process.execPath;
  const owners = [
    { kind: 'rpm', cmd: 'rpm', args: ['-qf', execPath] },
    { kind: 'deb', cmd: 'dpkg-query', args: ['-S', execPath] }
  ];
  const { execFileSync } = require('child_process');
  for (const owner of owners) {
    try {
      execFileSync(owner.cmd, owner.args, { stdio: 'ignore', timeout: 3000 });
      return owner.kind;
    } catch (e) {
      // ENOENT (manager not installed) or non-zero (file not owned by it).
    }
  }
  // A plain extracted tarball is what is left (Arch and manual installs).
  return 'tar';
}

ipcMain.handle('check-for-updates', async () => {
  const channel = normalizeChannel(getSetting('updateChannel', 'stable'));
  const currentVersion = app.getVersion();

  try {
    const releases = await fetchGitHubReleases();
    const result = buildUpdateCheckResult({
      releases,
      channel,
      currentVersion,
      platform: process.platform,
      arch: process.arch,
      installKind: detectInstallKind(),
      lastDownloadSpeedBps: getLastDownloadSpeedBps()
    });

    latestUpdateInfo = result.updateAvailable ? { ...result, currentVersion } : null;
    return { ...result, currentVersion };
  } catch (err) {
    return { error: err.message, channel, currentVersion };
  }
});

function openUpdaterWindow() {
  let logoBase64 = '';
  try {
    const logoPath = path.join(__dirname, 'logo.png');
    if (fs.existsSync(logoPath)) {
      logoBase64 = fs.readFileSync(logoPath).toString('base64');
    }
  } catch (e) {
    console.error('Failed to read logo.png for updater:', e);
  }

  const win = new BrowserWindow({
    width: 460,
    height: 296,
    frame: false,
    // The card paints its own rounded surface; an opaque window would show a
    // square slab around it on Linux and Windows.
    transparent: true,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, 'logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  const updaterHtmlPath = path.join(app.getPath('userData'), 'updater.html');
  try {
    const version = latestUpdateInfo && latestUpdateInfo.version;
    fs.writeFileSync(updaterHtmlPath, getUpdaterHtml(logoBase64, version, appLang), 'utf8');
    win.loadFile(updaterHtmlPath);
  } catch (e) {
    console.error('Failed to write/load updater HTML:', e);
  }
  return win;
}

// Remembers the average speed the downloader reports so the next update check
// can estimate its download time from a real transfer instead of a guess.
function rememberDownloadSpeed(speedBps) {
  const value = Number(speedBps);
  if (!Number.isFinite(value) || value <= 0) return;
  lastMeasuredDownloadSpeedBps = value;
  const now = Date.now();
  if (now - lastDownloadSpeedSavedAt < 1500) return;
  lastDownloadSpeedSavedAt = now;
  try {
    setSetting('lastDownloadSpeedBps', Math.round(value));
  } catch (e) {
    // A failed speed preference must never affect the update itself.
  }
}

function flushDownloadSpeed() {
  if (!(lastMeasuredDownloadSpeedBps > 0)) return;
  try {
    setSetting('lastDownloadSpeedBps', Math.round(lastMeasuredDownloadSpeedBps));
  } catch (e) {}
}

function getLastDownloadSpeedBps() {
  if (lastMeasuredDownloadSpeedBps > 0) return lastMeasuredDownloadSpeedBps;
  try {
    const stored = Number(getSetting('lastDownloadSpeedBps', 0));
    if (Number.isFinite(stored) && stored > 0) {
      lastMeasuredDownloadSpeedBps = stored;
      return stored;
    }
  } catch (e) {}
  return 0;
}

function sendUpdaterProgress(payload) {
  if (payload) rememberDownloadSpeed(payload.speedBps);
  if (updaterWindow && !updaterWindow.isDestroyed()) {
    updaterWindow.webContents.send('update-download-progress', payload);
  }
  // The settings About card downloads manual installers in place, so it needs
  // the same progress events as the updater window.
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('update-download-progress', payload);
  }
}

// The installer helpers need Napture to exit, so the updater card is left as the
// only visible window with a clear "reopening" message instead of the whole app
// appearing to vanish at once.
function hideWindowsForUpdate() {
  if (!updaterWindow || updaterWindow.isDestroyed()) return;
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win || win === updaterWindow || win.isDestroyed()) continue;
    try { win.hide(); } catch (e) {}
  }
}

function prepareUpdaterInstallScreen(status) {
  hideWindowsForUpdate();
  sendUpdaterProgress({
    percent: 100,
    receivedBytes: 0,
    totalBytes: 0,
    speedBps: 0,
    remainingSeconds: 0,
    isExtracting: true,
    status
  });
}

function installingUpdateStatus() {
  const version = latestUpdateInfo && latestUpdateInfo.version ? ` ${latestUpdateInfo.version}` : '';
  return `Installing Napture${version}. It will reopen with your tabs.`;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

// Streams an update package into destPath, emitting the same progress events the
// updater window renders for the zip flow. The retry/resume logic lives in
// update-download.js so it can be tested without Electron.
function downloadUpdateToFile(url, destPath, done, fail, options = {}) {
  downloadFile(url, destPath, done, fail, {
    ...options,
    userAgent: `Napture/${app.getVersion()}`,
    onProgress: sendUpdaterProgress
  });
}

// Chromium writes cookies and DOM storage out lazily. Every automatic install
// path below restarts Napture with app.exit() (or a detached helper that kills
// the process), which skips the graceful shutdown that normally flushes them,
// so the profile the new build opened was missing everything written since the
// last periodic write. Flush every session first: containers included.
async function flushBrowserDataForUpdate() {
  try {
    const result = await flushBrowserData(getAllBrowserSessions());
    if (result.failed > 0) {
      console.warn(`[Update] ${result.failed} of ${result.sessions} browser sessions did not flush before the restart${result.timedOut ? ' (timed out)' : ''}.`);
    }
    return result;
  } catch (e) {
    // A failed flush must never block the update from restarting.
    console.error('[Update] Failed to flush browser data before the restart:', e);
    return null;
  }
}

// Saves the open tabs and leaves a one-shot marker so the relaunched app
// restores them even when the startup preference is "new tab page".
function prepareUpdateRestart() {
  saveCurrentSessionFromMain();
  try {
    markUpdateRestart(
      app.getPath('userData'),
      Date.now(),
      latestUpdateInfo && latestUpdateInfo.version
    );
  } catch (e) {
    console.error('Failed to mark the update restart:', e);
  }
}

// AppImages are plain single files the user owns, so the swap needs no root:
// wait for this process to exit, overwrite the file, relaunch it.
function replaceAppImage(newFilePath) {
  const target = process.env.APPIMAGE;
  if (!target || !fs.existsSync(target)) {
    throw new Error('This copy is not running from an AppImage, so it cannot be replaced automatically.');
  }
  try {
    fs.accessSync(target, fs.constants.W_OK);
  } catch (e) {
    throw new Error(`No permission to replace ${target}. The new AppImage was downloaded to ${newFilePath}.`);
  }

  // app.exit() below skips before-quit, so snapshot the tabs here; the profile
  // is flushed in the exit timer, right before the process is replaced.
  prepareUpdateRestart();
  const scriptPath = path.join(app.getPath('temp'), 'napture-appimage-update.sh');
  const script = `#!/bin/bash
TARGET=${shellQuote(target)}
NEW=${shellQuote(newFilePath)}
PID=${process.pid}
while kill -0 "$PID" 2>/dev/null; do sleep 0.3; done
cp -f "$NEW" "$TARGET" && chmod +x "$TARGET"
rm -f "$NEW"
nohup "$TARGET" >/dev/null 2>&1 &
rm -f "$0"
`;
  fs.writeFileSync(scriptPath, script, { mode: 0o755 });
  const child = spawn('/bin/bash', [scriptPath], { detached: true, stdio: 'ignore' });
  child.unref();
  prepareUpdaterInstallScreen(installingUpdateStatus());
  setTimeout(async () => {
    // app.exit() skips the graceful shutdown that writes Chromium's cookies
    // and DOM storage out, so flush the profile right before it goes away.
    await flushBrowserDataForUpdate();
    app.exit(0);
  }, 1800);
}

// The portable build runs from a temp copy; the file the user launches lives in
// PORTABLE_EXECUTABLE_FILE, so it can be swapped for the new one and relaunched.
function replacePortableExecutable(newFilePath) {
  const target = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  prepareUpdateRestart();
  const scriptPath = path.join(app.getPath('temp'), 'napture-portable-update.cmd');
  const script = `@echo off
setlocal
set "NEW=${newFilePath}"
set "TARGET=${target}"
powershell -NoProfile -WindowStyle Hidden -Command "Wait-Process -Id ${process.pid} -ErrorAction SilentlyContinue"
move /y "%NEW%" "%TARGET%" >nul 2>&1
start "" "%TARGET%"
del /f /q "%~f0"
`;
  fs.writeFileSync(scriptPath, script, 'utf8');
  const child = spawn('cmd.exe', ['/c', scriptPath], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  prepareUpdaterInstallScreen(installingUpdateStatus());
  setTimeout(async () => {
    // app.exit() skips the graceful shutdown that writes Chromium's cookies
    // and DOM storage out, so flush the profile right before it goes away.
    await flushBrowserDataForUpdate();
    app.exit(0);
  }, 1800);
}

function runCommand(command, args) {
  return new Promise((resolve) => {
    let output = '';
    let child;
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: -1, output: e.message });
      return;
    }
    child.stdout.on('data', (chunk) => { output += chunk.toString(); });
    child.stderr.on('data', (chunk) => { output += chunk.toString(); });
    child.on('error', (err) => resolve({ code: -1, output: `${output}${err.message}` }));
    child.on('close', (code) => resolve({ code, output }));
  });
}

// When automatic installation still fails (elevation refused, a dependency
// error, ...), the updater popup closes within seconds: far too short to copy a
// long command. Keep the exact sudo command in a modal that can copy it.
async function showManualInstallDialog(err) {
  const manualCommand = err && err.manualCommand;
  if (!manualCommand) return false;

  const options = {
    type: 'error',
    title: t('update_dialog_title'),
    message: t('update_manual_message'),
    detail: t('update_manual_detail', { command: manualCommand }),
    buttons: [t('copy_command'), t('close')],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  };
  const parent = updaterWindow && !updaterWindow.isDestroyed() ? updaterWindow : null;
  const result = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);

  if (result.response === 0) {
    clipboard.writeText(manualCommand);
    return true;
  }
  return false;
}

// deb/rpm upgrades replace files in place; only the relaunch has to wait. The
// desktop's polkit dialog asks for permission once, then Napture restarts on the
// installed version with the session saved just before quitting.
async function installLinuxPackage(installKind, filePath) {
  const planOptions = {
    // Running as root (a container, or Napture started with sudo) needs no
    // elevation and must not open a password dialog.
    isRoot: typeof process.geteuid === 'function' && process.geteuid() === 0,
    pid: process.pid
  };
  let plan = buildLinuxPackagePlan(installKind, filePath, planOptions);
  if (plan.error) {
    const error = new Error(plan.error);
    if (plan.manualCommand) error.manualCommand = plan.manualCommand;
    throw error;
  }

  sendUpdaterProgress({
    percent: 100, receivedBytes: 0, totalBytes: 0, speedBps: 0, remainingSeconds: 0,
    isExtracting: true,
    status: plan.elevation === 'none'
      ? 'Installing update...'
      : 'Approve the system prompt to install Napture.'
  });

  let result = await runCommand(plan.command, plan.args);

  // Chromium marks this process no_new_privs (app.relaunch() does it on Linux
  // too), and the kernel then ignores pkexec's setuid bit: pkexec exits with
  // "pkexec must be setuid root" before any password dialog appears. Ask the
  // system manager instead; it shows the same polkit dialog but runs the
  // installer as root, outside this process tree.
  if (result.code !== 0 && pkexecFailedBecauseBlocked(result.output)) {
    const fallback = buildLinuxFallbackPlan(installKind, filePath, planOptions);
    if (fallback.error) {
      const error = new Error(fallback.error);
      if (fallback.manualCommand) error.manualCommand = fallback.manualCommand;
      throw error;
    }
    plan = fallback;
    result = await runCommand(plan.command, plan.args);
  }

  if (result.code !== 0) {
    const lines = String(result.output || '').split('\n').map((line) => line.trim()).filter(Boolean);
    const detail = lines[lines.length - 1] || '';
    const error = new Error(formatLinuxInstallFailure(detail, plan.manualCommand));
    // The install-update handler turns this into a copyable in-app dialog; the
    // command also stays on the error so a retry surface can show it again.
    error.manualCommand = plan.manualCommand || null;
    throw error;
  }

  await flushBrowserDataForUpdate();
  prepareUpdateRestart();
  const version = latestUpdateInfo && latestUpdateInfo.version ? ` ${latestUpdateInfo.version}` : '';
  prepareUpdaterInstallScreen(`Restarting Napture${version}. Your tabs will reopen.`);
  await new Promise((resolve) => setTimeout(resolve, 1600));
  app.relaunch();
  app.quit();
}

// macOS cannot replace its own running bundle. The detached helper waits for
// the app to exit, mounts the dmg, swaps the .app, and opens it once.
function installMacDmg(filePath) {
  const bundlePath = getMacBundlePath(process.execPath);
  if (!bundlePath) {
    throw new Error('This copy of Napture is not running from an app bundle, so it cannot replace itself.');
  }
  const script = buildMacInstallScript({ dmgPath: filePath, bundlePath, pid: process.pid });
  prepareUpdateRestart();
  const scriptPath = path.join(app.getPath('temp'), 'napture-mac-update.sh');
  fs.writeFileSync(scriptPath, script, { mode: 0o755 });
  const child = spawn('/bin/bash', [scriptPath], { detached: true, stdio: 'ignore' });
  child.unref();
  prepareUpdaterInstallScreen(installingUpdateStatus());
  setTimeout(async () => {
    // app.exit() skips the graceful shutdown that writes Chromium's cookies
    // and DOM storage out, so flush the profile right before it goes away.
    await flushBrowserDataForUpdate();
    app.exit(0);
  }, 1800);
}

// A detached cmd helper waits for Napture to exit, runs the NSIS installer with
// /S --force-run (silent install plus one relaunch) and disappears. The install
// folder comes from this executable's path: left to itself, a silent assisted
// install falls back to its default directory instead of the one the user chose.
// A portable copy runs unpacked from a temp folder, so it must never be passed.
function installWindowsNsis(filePath) {
  prepareUpdateRestart();
  const installDir = detectInstallKind() === 'nsis' ? path.dirname(process.execPath) : '';
  const scriptPath = path.join(app.getPath('temp'), 'napture-nsis-update.cmd');
  fs.writeFileSync(scriptPath, buildWindowsInstallerScript(), 'utf8');
  const child = spawn('cmd.exe', ['/c', scriptPath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      NAPTURE_UPDATE_PID: String(process.pid),
      NAPTURE_UPDATE_INSTALLER: filePath,
      NAPTURE_UPDATE_TARGET: process.execPath,
      NAPTURE_UPDATE_INSTALL_DIR: installDir
    }
  });
  child.unref();
  prepareUpdaterInstallScreen(installingUpdateStatus());
  setTimeout(async () => {
    // app.exit() skips the graceful shutdown that writes Chromium's cookies
    // and DOM storage out, so flush the profile right before it goes away.
    await flushBrowserDataForUpdate();
    app.exit(0);
  }, 1800);
}

ipcMain.handle('install-update', async () => {
  if (!latestUpdateInfo) throw new Error("No update information available. Check for updates first.");
  if (!latestUpdateInfo.download_url) {
    throw new Error(`Version ${latestUpdateInfo.version} has no automatic update package for this platform. Download it from ${latestUpdateInfo.release_url || 'https://github.com/nebuff/Napture/releases'}.`);
  }

  const action = latestUpdateInfo.install_action || 'extract';
  isUpdating = true;
  updateCancelRequested = false;
  updateApplyStarted = false;
  cancelActiveUpdateDownload = null;
  updaterWindow = openUpdaterWindow();
  const thisUpdaterWindow = updaterWindow;

  function cleanupAndCloseUpdater(errMsg = null) {
    if (updaterWindow === thisUpdaterWindow) {
      isUpdating = false;
      updateApplyStarted = false;
      cancelActiveUpdateDownload = null;
    }
    if (thisUpdaterWindow && !thisUpdaterWindow.isDestroyed()) {
      if (errMsg) {
        try {
          thisUpdaterWindow.webContents.send('update-download-error', { error: errMsg });
        } catch (e) {}
        setTimeout(() => {
          if (thisUpdaterWindow && !thisUpdaterWindow.isDestroyed()) {
            thisUpdaterWindow.close();
          }
        }, 3000);
      } else {
        thisUpdaterWindow.close();
      }
    }
    if (browserWindows.size === 0 && !isImporting && !isUpdating) {
      if (process.platform !== 'darwin') {
        app.quit();
      }
    }
  }

  // Cancellation is a clean no-op update: keep the popup up just long enough
  // to confirm, then close it without showing an error. Both the cancel path
  // and the downloader's abort callback can call this, so it stays one-shot.
  let updateCancelAnnounced = false;
  function markUpdateCancelled() {
    if (updateCancelAnnounced) return;
    updateCancelAnnounced = true;
    if (updaterWindow === thisUpdaterWindow) {
      updateCancelRequested = true;
      updateApplyStarted = false;
      isUpdating = false;
      cancelActiveUpdateDownload = null;
    }
    if (!thisUpdaterWindow || thisUpdaterWindow.isDestroyed()) return;
    try {
      thisUpdaterWindow.webContents.send('update-download-cancelled');
    } catch (e) {}
    setTimeout(() => {
      if (thisUpdaterWindow && !thisUpdaterWindow.isDestroyed()) thisUpdaterWindow.close();
    }, 900);
  }

  thisUpdaterWindow.on('closed', () => {
    // A fast retry can open a new popup before this one finishes closing; only
    // the current window may clear shared update state.
    if (updaterWindow === thisUpdaterWindow) {
      updaterWindow = null;
      isUpdating = false;
      updateApplyStarted = false;
      cancelActiveUpdateDownload = null;
    }
    if (browserWindows.size === 0 && !isImporting && !isUpdating) {
      if (process.platform !== 'darwin') {
        app.quit();
      }
    }
  });

  // AppImage / portable / installer updates are applied by the platform itself,
  // so they only need the download, not the zip extraction below.
  if (action !== 'extract') {
    return new Promise((resolve, reject) => {
      const tempDir = app.getPath('temp');
      const fileName = path.basename(latestUpdateInfo.installer_name || `napture-${latestUpdateInfo.version}-update`);
      // Version-scoped file: a partial from one release must never be appended
      // to a different release's package.
      const versionKey = String(latestUpdateInfo.version || 'latest').replace(/[^a-zA-Z0-9._-]/g, '_');
      const filePath = path.join(tempDir, `napture-update-${versionKey}-${fileName}`);
      const controller = new AbortController();

      // Cancel is only offered while bytes are arriving; once the installer is
      // handed off, interrupting it would be unsafe.
      cancelActiveUpdateDownload = () => controller.abort();

      downloadUpdateToFile(latestUpdateInfo.download_url, filePath, () => {
        cancelActiveUpdateDownload = null;
        updateApplyStarted = true;
        flushDownloadSpeed();
        sendUpdaterProgress({ percent: 100, receivedBytes: 0, totalBytes: 0, speedBps: 0, remainingSeconds: 0, isExtracting: true, status: 'Installing update...' });
        try {
          if (action === 'appimage') replaceAppImage(filePath);
          else if (action === 'portable') replacePortableExecutable(filePath);
          else if (action === 'deb' || action === 'rpm') {
            installLinuxPackage(action, filePath).then(resolve).catch(async (err) => {
              // Show the manual sudo command before the popup disappears; a
              // dialog problem must still close the updater instead of hanging it.
              try {
                await showManualInstallDialog(err);
              } finally {
                cleanupAndCloseUpdater(err.message || 'Could not install the update');
                reject(err);
              }
            });
            return;
          }
          else if (action === 'dmg') installMacDmg(filePath);
          else installWindowsNsis(filePath);
          resolve();
        } catch (err) {
          cleanupAndCloseUpdater(err.message || 'Could not apply the update');
          reject(err);
        }
      }, (err) => {
        cancelActiveUpdateDownload = null;
        if (updateCancelRequested || (err && err.name === 'AbortError')) {
          // Keep the partial installer; the next click resumes it.
          markUpdateCancelled();
          resolve({ cancelled: true });
          return;
        }
        cleanupAndCloseUpdater(err.message || 'Network download error');
        reject(err);
      }, { resume: true, signal: controller.signal });
    });
  }

  return new Promise((resolve, reject) => {
    const url = latestUpdateInfo.download_url;
    
    const tempDir = app.getPath('temp');
    const versionKey = String(latestUpdateInfo.version || 'latest').replace(/[^a-zA-Z0-9._-]/g, '_');
    const zipPath = path.join(tempDir, `napture-update-${versionKey}.zip`);
    const extractDir = path.join(tempDir, 'napture-update-files');

    let extractCancelled = false;
    const controller = new AbortController();

    cancelActiveUpdateDownload = () => {
      if (extractCancelled) return;
      extractCancelled = true;
      try { controller.abort(); } catch (e) {}
      markUpdateCancelled();
    };

    // Fetch through the resumable downloader so a cancelled update can keep
    // its partial zip and pick up with a Range request on the next try.
    downloadUpdateToFile(url, zipPath, async () => {
      cancelActiveUpdateDownload = null;
      updateApplyStarted = true;
          try {
            if (updaterWindow && !updaterWindow.isDestroyed()) {
              updaterWindow.webContents.send('update-download-progress', {
                percent: 100,
                receivedBytes: 0,
                totalBytes: 0,
                speedBps: 0,
                remainingSeconds: 0,
                isExtracting: true
              });
            }

            // Extract zip
            if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
            fs.mkdirSync(extractDir, { recursive: true });
            
            const zip = new AdmZip(zipPath);
            zip.extractAllTo(extractDir, true);

            flushDownloadSpeed();
            // The zip flow destroys the browser windows and exits through
            // app.exit(), so write cookies and DOM storage to the profile
            // before the tabs go away, then save the session to restore.
            await flushBrowserDataForUpdate();
            prepareUpdateRestart();

            // Close/destroy all other active browser and settings windows now that extraction is complete and verified
            const allWindows = BrowserWindow.getAllWindows();
            for (const win of allWindows) {
              if (win !== updaterWindow && !win.isDestroyed()) {
                win.destroy();
              }
            }

            const appPath = app.getAppPath(); // Should be resources/app without asar
            const execPath = process.execPath;
            const currentPid = process.pid;
            const isPackagedStr = app.isPackaged ? 'true' : 'false';
            
            if (process.platform === 'win32') {
              const cmdPath = path.join(tempDir, 'updater.cmd');
              const winExtractDir = extractDir.replace(/\//g, '\\');
              const winAppPath = appPath.replace(/\//g, '\\');
              const winExecPath = execPath.replace(/\//g, '\\');

              const cmdScript = `@echo off
setlocal
set "pidToWait=${currentPid}"
set "sourceDir=${winExtractDir}"
set "targetDir=${winAppPath}"
set "execPath=${winExecPath}"
set "isPackaged=${isPackagedStr}"

ping 127.0.0.1 -n 3 >nul 2>&1
taskkill /F /PID %pidToWait% >nul 2>&1

:continue_update
for %%F in ("%execPath%") do set "appName=%%~nxF"
taskkill /F /IM "%appName%" >nul 2>&1
ping 127.0.0.1 -n 2 >nul 2>&1

set "testFile=%targetDir%\\.write_test_%RANDOM%"
echo test > "%testFile%" 2>nul
if errorlevel 1 (
    if "%~1"=="ELEVATED" (
        exit /b
    )
    powershell -NoProfile -Command "Start-Process cmd.exe -ArgumentList '/c', '\"\"\"%~f0\"\"\" ELEVATED' -Verb RunAs -WindowStyle Hidden"
    exit /b
)
del "%testFile%" 2>nul

robocopy "%sourceDir%" "%targetDir%" /E /IS /IT /R:3 /W:1 /NP /NDL /NFL /NJH /NJS >nul 2>&1
if %ERRORLEVEL% GEQ 8 (
    xcopy "%sourceDir%\\*" "%targetDir%\\" /E /Y /H /R /C >nul 2>&1
)

if "%isPackaged%"=="true" (
    start "" "%execPath%"
) else (
    start "" "%execPath%" "%targetDir%"
)

(goto) 2>nul & del /f /q "%~f0"
`;
              fs.writeFileSync(cmdPath, cmdScript, 'utf8');
              const child = spawn('cmd.exe', ['/c', cmdPath], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true
              });
              child.unref();
            } else {
              const shPath = path.join(tempDir, 'updater.sh');
              const appImageEnv = process.env.APPIMAGE || '';
              
              const shScript = `#!/bin/bash
# Napture Updater Script for Linux & macOS
LOG_FILE="/tmp/napture-updater.log"
echo "[\$(date)] Starting Napture update process..." > "\$LOG_FILE"

# Wait for main process to exit
WAIT_COUNT=0
while kill -0 ${currentPid} 2>/dev/null; do
    if [ \$WAIT_COUNT -ge 20 ]; then
        echo "[\$(date)] Terminating main PID ${currentPid}..." >> "\$LOG_FILE"
        kill -9 ${currentPid} 2>/dev/null
        sleep 1
        break
    fi
    WAIT_COUNT=\$((WAIT_COUNT+1))
    sleep 0.5
done

sleep 1

# Handle AppImage update mode
APPIMAGE_TARGET="${appImageEnv}"
if [ -n "\$APPIMAGE_TARGET" ] && [ -f "\$APPIMAGE_TARGET" ]; then
    echo "[\$(date)] AppImage mode detected. Target: \$APPIMAGE_TARGET" >> "\$LOG_FILE"
    NEW_APPIMAGE=\$(find "${extractDir}" -maxdepth 2 -name "*.AppImage" 2>/dev/null | head -n 1)
    if [ -n "\$NEW_APPIMAGE" ] && [ -f "\$NEW_APPIMAGE" ]; then
        echo "[\$(date)] Found new AppImage: \$NEW_APPIMAGE" >> "\$LOG_FILE"
        cp -f "\$NEW_APPIMAGE" "\$APPIMAGE_TARGET" >> "\$LOG_FILE" 2>&1
        chmod +x "\$APPIMAGE_TARGET" >> "\$LOG_FILE" 2>&1
    fi
    nohup "\$APPIMAGE_TARGET" >/dev/null 2>&1 &
    rm -rf "${extractDir}" "${zipPath}" "\$0"
    exit 0
fi

# Directory update mode (RPM, DEB, or local application folder)
TARGET_DIR="${appPath}"
echo "[\$(date)] Target application directory: \$TARGET_DIR" >> "\$LOG_FILE"

if [ -w "\$TARGET_DIR" ]; then
    echo "[\$(date)] Target directory is directly writable." >> "\$LOG_FILE"
    cp -rf "${extractDir}"/* "\$TARGET_DIR/" >> "\$LOG_FILE" 2>&1
else
    echo "[\$(date)] Target directory requires root elevation..." >> "\$LOG_FILE"
    if [ "\$(uname)" == "Darwin" ]; then
        osascript -e "do shell script \\"cp -rf '${extractDir}'/* '\$TARGET_DIR/'\\" with administrator privileges" >> "\$LOG_FILE" 2>&1
    else
        # Linux Polkit / sudo elevation
        if command -v pkexec >/dev/null 2>&1; then
            echo "[\$(date)] Invoking pkexec authentication..." >> "\$LOG_FILE"
            pkexec bash -c "cp -rf '${extractDir}'/* '\$TARGET_DIR/' && chmod -R a+rX '\$TARGET_DIR/'" >> "\$LOG_FILE" 2>&1
        elif command -v kdesu >/dev/null 2>&1; then
            echo "[\$(date)] Invoking kdesu..." >> "\$LOG_FILE"
            kdesu -c "cp -rf '${extractDir}'/* '\$TARGET_DIR/' && chmod -R a+rX '\$TARGET_DIR/'" >> "\$LOG_FILE" 2>&1
        elif command -v gksu >/dev/null 2>&1; then
            echo "[\$(date)] Invoking gksu..." >> "\$LOG_FILE"
            gksu "bash -c \\"cp -rf '${extractDir}'/* '\$TARGET_DIR/' && chmod -R a+rX '\$TARGET_DIR/'\\"" >> "\$LOG_FILE" 2>&1
        elif [ -n "\$SUDO_ASKPASS" ] && command -v sudo >/dev/null 2>&1; then
            echo "[\$(date)] Invoking sudo -A..." >> "\$LOG_FILE"
            sudo -A bash -c "cp -rf '${extractDir}'/* '\$TARGET_DIR/' && chmod -R a+rX '\$TARGET_DIR/'" >> "\$LOG_FILE" 2>&1
        else
            echo "[\$(date)] Invoking sudo..." >> "\$LOG_FILE"
            sudo bash -c "cp -rf '${extractDir}'/* '\$TARGET_DIR/' && chmod -R a+rX '\$TARGET_DIR/'" >> "\$LOG_FILE" 2>&1
        fi
    fi
fi

chmod -R a+rX "\$TARGET_DIR/" 2>/dev/null || true
echo "[\$(date)] Copy finished. Relaunching Napture..." >> "\$LOG_FILE"
sleep 1

# Relaunch application cleanly
if [ "\$(uname)" == "Darwin" ] && [ "${isPackagedStr}" == "true" ]; then
    open -a "${execPath}/../../.."
else
    if [ "${isPackagedStr}" == "true" ]; then
        nohup "${execPath}" >/dev/null 2>&1 &
    else
        nohup "${execPath}" "\$TARGET_DIR" >/dev/null 2>&1 &
    fi
fi

echo "[\$(date)] Relaunch complete. Cleaning up..." >> "\$LOG_FILE"
rm -rf "${extractDir}" "${zipPath}" "\$0"
`;
              fs.writeFileSync(shPath, shScript, { mode: 0o777 });
              const child = spawn(shPath, [], { detached: true, stdio: 'ignore' });
              child.unref();
            }
            
            setTimeout(() => {
              app.exit(0);
              resolve();
            }, 600);
          } catch (e) {
            cleanupAndCloseUpdater("Extraction or script creation failed: " + e.message);
            reject(new Error("Extraction or script creation failed: " + e.message));
          }
    }, (err) => {
      cancelActiveUpdateDownload = null;
      if (updateCancelRequested || (err && err.name === 'AbortError')) {
        // The partial zip stays in temp so the next click resumes it.
        markUpdateCancelled();
        resolve({ cancelled: true });
        return;
      }
      cleanupAndCloseUpdater(err.message || 'Network download error');
      reject(err);
    }, { resume: true, signal: controller.signal });
  });
});

// Only a download can be cancelled. Once the package is extracted or handed to
// the platform installer, stopping halfway would leave the app in a partial
// state, so the request is refused and the popup hides its cancel control.
ipcMain.handle('cancel-update', () => {
  if (updateApplyStarted) return { cancelled: false, reason: 'install-started' };
  if (!cancelActiveUpdateDownload) return { cancelled: false, reason: 'not-downloading' };
  updateCancelRequested = true;
  try {
    cancelActiveUpdateDownload();
  } catch (e) {
    updateCancelRequested = false;
    return { cancelled: false, reason: 'abort-failed' };
  }
  return { cancelled: true };
});

// Manual updates (deb/rpm/dmg/tar) cannot be applied in place. Instead of
// handing the asset URL to the system browser (which silently does nothing on
// machines with no default browser configured), fetch the package itself.
ipcMain.handle('download-update-package', async () => {
  if (!latestUpdateInfo) throw new Error('Check for updates first.');
  // Only a real package is downloaded. When this system has none (snap/flatpak)
  // the UI falls back to opening the release page instead.
  const url = latestUpdateInfo.installer_url;
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error('This release has no downloadable package for your system.');
  }
  if (latestUpdateInfo.install_action && latestUpdateInfo.install_action !== 'manual') {
    throw new Error('This update can be installed automatically.');
  }

  const downloadDir = app.getPath('downloads');
  const fileName = sanitizeInstallerName(latestUpdateInfo.installer_name, url);
  const destPath = path.join(downloadDir, fileName);
  // Write to .part and rename only when complete, so a half-written file is
  // never mistaken for an installer. The .part file survives a failure and the
  // next click resumes from it with a Range request.
  const partPath = `${destPath}.part`;

  await new Promise((resolve, reject) => {
    downloadUpdateToFile(url, partPath, resolve, reject, { resume: true });
  });
  fs.renameSync(partPath, destPath);
  flushDownloadSpeed();

  try { shell.showItemInFolder(destPath); } catch (e) {}
  return { downloaded: true, file_path: destPath, file_name: fileName };
});

    // --- End Auto Updater Logic ---

app.on('child-process-gone', (event, details) => {
  if (details && (details.reason === 'oom' || details.reason === 'memory-eviction')) {
    try { const { session } = require('electron'); session.defaultSession.clearCache(); session.defaultSession.clearHostResolverCache(); } catch(e) {}
    if (app.isReady()) runMemorySaver({ forcedPressure: 'high' });
  }
});

// Chromium only writes cookies every 30 seconds and commits DOM storage on its
// own schedule. Closing the last window destroys every tab's renderer before
// the app quits, so a page that stored its login shortly before the restart
// could lose that write and the next launch came back signed out (issue #115).
// Hold the quit open until every session - containers included - has flushed.
let quitProfileFlushStarted = false;
app.on('will-quit', (event) => {
  if (quitProfileFlushStarted) return;
  quitProfileFlushStarted = true;
  event.preventDefault();
  const quitSessions = getAllBrowserSessions();
  for (const quitSession of quitSessions) {
    try {
      if (quitSession && typeof quitSession.flushStorageData === 'function') quitSession.flushStorageData();
    } catch (e) {}
  }
  flushBrowserData(quitSessions).catch(() => {}).then((result) => {
    if (result && result.failed > 0) {
      console.warn(`[Quit] ${result.failed} of ${result.sessions} browser sessions did not flush${result.timedOut ? ' (timed out)' : ''}.`);
    }
    app.quit();
  });
});

app.on('before-quit', () => {
  saveCurrentSessionFromMain();
  // Do not leave orphaned yt-dlp processes writing into Downloads.
  for (const task of activeMediaDownloads.values()) {
    try { task.child.kill(); } catch (e) {}
  }
  activeMediaDownloads.clear();
  destroyViewPool();
  if (warmWindow && !warmWindow.isDestroyed()) {
    try { warmWindow.destroy(); } catch (e) {}
    warmWindow = null;
    warmWindowReady = false;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !isUpdating && !isImporting) {
    app.quit();
  }
});
