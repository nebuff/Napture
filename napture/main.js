// Napture Browser - Main Process & Window Management Engine
// Controls multi-window lifecycle, WebContentsView tabs, IPC message channels, and native menus.

process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

// KWin 6.7 can only blur an XWayland window through the blur-behind property,
// and Chromium does not request the newer Wayland background-effect protocol.
// Electron chooses its ozone platform before this file runs, so relaunch under
// XWayland on KDE Wayland when the blurred material is enabled. The child gets
// NAPTURE_X11_REEXEC=1 and skips this block.
const supervisingRelaunch = (function relaunchForKdeBlur() {
  if (process.platform !== 'linux') return;
  if (process.env.JEST_WORKER_ID || process.env.NODE_ENV === 'test') return;
  if (process.env.NAPTURE_X11_REEXEC === '1' || process.env.NAPTURE_DISABLE_X11_REEXEC === '1') return;
  if (process.env.ELECTRON_RUN_AS_NODE === '1') return;
  if (process.env.ELECTRON_OZONE_PLATFORM_HINT === 'wayland') return;
  if (!process.env.WAYLAND_DISPLAY && String(process.env.XDG_SESSION_TYPE || '').toLowerCase() !== 'wayland') return;
  if (!process.env.DISPLAY) return;
  if (process.argv.some((arg) => arg.startsWith('--ozone-platform='))) return;

  const desktop = [process.env.XDG_CURRENT_DESKTOP, process.env.DESKTOP_SESSION, process.env.GDMSESSION]
    .filter(Boolean)
    .join(' ');
  if (!/(^|[^a-z])(kde|plasma)([^a-z]|$)/i.test(desktop)) return;

  try {
    const { isBlurBackgroundEnabled } = require('./shared-utils');
    const { detectWindowMaterial } = require('./window-material');
    if (!isBlurBackgroundEnabled()) return;
    if (detectWindowMaterial().mode !== 'kwin') return;

    const { spawn } = require('child_process');
    // `npm start` keeps this process attached so the dev console keeps the
    // terminal. Exiting here would return the shell prompt while the detached
    // browser still reads the same stdin, so the console's commands would land
    // in the shell instead. A packaged launch (or a pipe) can hand the screen to
    // the relaunched process and go.
    const interactive = !!(process.defaultApp && process.stdin && process.stdin.isTTY);
    const child = spawn(process.execPath, ['--ozone-platform=x11', ...process.argv.slice(1)], {
      detached: !interactive,
      stdio: 'inherit',
      env: { ...process.env, NAPTURE_X11_REEXEC: '1' }
    });
    if (!interactive) {
      child.unref();
      process.exit(0);
    }
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.on(signal, () => {
        try { child.kill(signal); } catch (e) {}
      });
    }
    child.on('exit', (code) => process.exit(code == null ? 0 : code));
    return true;
  } catch (e) {
    // Fall through to the normal launch; the material falls back to solid.
  }
  return false;
})();

// The interactive relaunch above owns the terminal until the browser exits; this
// process only supervises it and must not start a second app instance.
if (supervisingRelaunch) return;

// `components` only exists in castlabs' Electron for Content Security builds;
// it installs and updates the Widevine CDM that packaged releases use.
const { app, BrowserWindow, BaseWindow, WebContentsView, View, webContents, ipcMain, session, shell, Menu, clipboard, dialog, screen, desktopCapturer, nativeTheme, powerMonitor, components } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const {
  unwrapRedirectUrl,
  isSameSiteDomain,
  isAuthOrSensitiveUrl,
  isBlurBackgroundEnabled,
  stripTrackingParams,
  isPopupWindowRequest,
  popupWindowBounds,
  getAppVersions
} = require('./shared-utils');
const {
  detectWindowMaterial,
  getWindowMaterialOptions,
  getWindowMaterialThemeSource,
  shouldAttemptX11Blur
} = require('./window-material');
const whatsNew = require('./whats-new');
const versioning = require('./versioning');
const { getWhatsNewHtml } = require('./whats-new-ui');
const onboarding = require('./onboarding');
const { buildTourThanksPage } = require('./tour-thanks');
const createTourOverlay = require('./main/tour-overlay');
const createStartupWindow = require('./main/startup-window');
const { createStartupSync, progressToStartupStatus } = require('./main/startup-sync');
const startupWindow = createStartupWindow({
  app,
  BrowserWindow,
  getForceDarkEnabled: () => isForceDarkModeActive()
});
const externalProtocols = require('./external-protocols');
const {
  DEFAULT_MEMORY_TARGET_MB,
  getMemoryTargetBytes,
  classifyMemoryPressure,
  rankTabsForDiscard
} = require('./memory-manager');
const tabSleeper = require('./tab-sleeper');
const { createTabPopupRegistry } = require('./main/tab-popups');
// Windows page scripts opened with window.open, tracked against their tab so a
// closed tab (or a quit) takes them with it (issue #164).
const tabPopups = createTabPopupRegistry();
// Glance windows: the small window that shows a link or a login popup over the
// tab that opened it.
const { createGlanceController, glanceTarget } = require('./main/glance');
const { createMediaWatermark } = require('./main/media-watermark');
const { MENU_GEOMETRY, menuOuterHeight, menuOuterWidth, menuDepth, menuChainWidth } = require('./styles/design-tokens');
const { lockNavigation } = require('./main/navigation-lock');
const sitePalette = require('./site-palette');
const {
  POPUP_PAGE_RADIUS,
  POPUP_FALLBACK_BACKGROUND,
  POPUP_MIN_WIDTH,
  POPUP_MIN_HEIGHT,
  popupToolbarBounds,
  popupPageBounds
} = require('./main/popup-chrome');
const { filePageCsp, cspMeta } = require('./internal-page-csp');
const customBackgroundRules = require('./custom-background-rules');
const siteData = require('./site-data');
const blockAi = require('./block-ai');
const forceDarkMode = require('./force-dark-mode');
const permissionPrompts = require('./permission-prompts');
const faviconContrast = require('./favicon-contrast');
const mediaDownloader = require('./media-download-options');
const { getWidevineStatus, registerWidevineCdm, startWidevineComponents } = require('./widevine');
// The global design system, inlined into standalone overlay documents that are
// loaded from a data URL or a temp path where relative stylesheets cannot
// resolve. shared-ui owns the file lookup and cache.
const { getSharedThemeCss, getAlphaSafeBlurScript } = require('./src/components/shared-ui');

function getDesignSystemCss() {
  return getSharedThemeCss();
}

// Isolate user data and single-instance locks in development to prevent clobbering or killing regular running Napture instances
if (app && !app.isPackaged) {
  try {
    app.setName('napture-dev');
    const devUserData = path.join(app.getPath('appData'), 'napture-dev');
    app.setPath('userData', devUserData);
  } catch (e) {}
  // A fresh dev launch picks up the desktop proxy configuration (for example,
  // a stale KDE kioslaverc entry for a stopped local SOCKS proxy), which makes
  // every page fail with ERR_PROXY_CONNECTION_FAILED. Keep dev direct unless
  // the caller explicitly asks for a proxy.
  const hasExplicitProxy = process.argv.some((arg) =>
    arg === '--no-proxy-server' || arg === '--proxy-auto-detect' ||
    arg.startsWith('--proxy-server') || arg.startsWith('--proxy-pac-url')
  ) || ['http_proxy', 'https_proxy', 'all_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']
    .some((name) => Boolean(process.env[name]));
  if (!hasExplicitProxy) {
    try { app.commandLine.appendSwitch('no-proxy-server'); } catch (e) {}
  }
}

// The blurred material is opt-in through versions.json, but only used when the
// current platform can actually paint it. Anything unrecognised keeps the
// original opaque canvas instead of showing an unblurred transparent window.
const windowMaterialSupport = detectWindowMaterial();
const windowMaterialEnabled = isBlurBackgroundEnabled() && windowMaterialSupport.enabled === true;

function getBrowserWindowMaterialOptions() {
  if (!windowMaterialEnabled) return { backgroundColor: '#171720' };
  try {
    return getWindowMaterialOptions(windowMaterialSupport);
  } catch (e) {
    return { backgroundColor: '#171720' };
  }
}

// A compositor problem (for example xprop missing on KDE/X11) makes the window
// visibly transparent without blur. Revert to the original surface and tell the
// renderer to switch the dynamic tint back to a solid colour.
function revertWindowMaterial(win) {
  if (!win || win.isDestroyed() || win._naptureMaterialReverted) return;
  win._naptureMaterialReverted = true;
  try { win.setBackgroundColor('#171720'); } catch (e) {}
  try { win.webContents.send('window-material-changed', { enabled: false }); } catch (e) {}
}

// A later xprop success can follow an early failure (the native handle is not
// always ready on the first show event), so restore the glass surface and tell
// the renderer to use the translucent tint again.
function enableWindowMaterial(win) {
  if (!win || win.isDestroyed()) return;
  win._naptureMaterialReverted = false;
  try { win.setBackgroundColor('#00000000'); } catch (e) {}
  try { win.webContents.send('window-material-changed', { enabled: true }); } catch (e) {}
}

let db = null;
const { initDB, searchHistory, addHistory, getSetting, getSettingsVersion, setSetting, getAllSettings, saveAllSettings, clearAllHistory, deleteHistoryItem, deleteHistoryItems, resetAllSettings, resetAllData, clearAllBookmarks, optimizeDatabase, setHistoryChangeListener, getBookmarks } = require('./db/history');
const { buildDomainSuggestions, buildSuggestionList, fetchProviderSuggestions, isProviderSuggestionsEnabled } = require('./suggestions');
const containerStore = require('./containers');
containerStore.setSessionModule(session);

// Network handlers read these settings for every request (blocking, HTTPS-only,
// Do Not Track) and for every page load (default zoom). Looking them up in
// SQLite each time put a synchronous main-thread query on the critical path, so
// keep a copy and refresh it when the settings table reports a change.
const requestSettingsCache = {
  version: -1,
  adBlock: true,
  adBlockAllowlist: [],
  httpsOnly: false,
  cookiePopups: 'reject_all',
  doNotTrack: false,
  defaultZoom: '100'
};

function getRequestSettings() {
  const version = getSettingsVersion();
  if (requestSettingsCache.version !== version) {
    requestSettingsCache.adBlock = getSetting('adBlock', true);
    requestSettingsCache.adBlockAllowlist = siteData.normalizeAdBlockAllowlist(getSetting('adBlockAllowlist', []));
    requestSettingsCache.httpsOnly = getSetting('httpsOnly', false);
    requestSettingsCache.cookiePopups = getSetting('cookiePopups', 'reject_all');
    requestSettingsCache.doNotTrack = getSetting('doNotTrack', false);
    requestSettingsCache.defaultZoom = getSetting('defaultZoom', '100');
    requestSettingsCache.version = version;
  }
  return requestSettingsCache;
}

const {
  tabViews,
  tabContainers,
  tabFavicons,
  tabThemeColors
} = require('./main/tab-registry');

let downloadHistory = [];
const activeDownloadItems = new Map();
// Last favicon notification handled for each page view. Chromium can report
// the same icon again; treating that repeat as a change would bounce a synced
// favicon back to the other computer and add spurious history visits.
const lastPageFaviconByContents = new WeakMap();

// ---- Per-site data & permissions (Settings > Site settings) ----
// Permission decisions are stored per origin so Settings can show what each
// site can access and reset those decisions. A stored block is enforced below.
function readSitePermissions() {
  const stored = getSetting('sitePermissions', {});
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}

// Hosts whose ads and trackers pass through the blocker. Stored as a plain
// array of hostnames; an entry also covers its subdomains.
function readAdBlockAllowlist() {
  try {
    return siteData.normalizeAdBlockAllowlist(getSetting('adBlockAllowlist', []));
  } catch (e) {
    return [];
  }
}

function writeAdBlockAllowlist(list) {
  const normalized = siteData.normalizeAdBlockAllowlist(list);
  try {
    if (setSetting('adBlockAllowlist', normalized) === false) return null;
    return normalized;
  } catch (e) {
    console.error('Error saving ad blocker allowlist:', e);
    return null;
  }
}

function isAdBlockAllowlistedUrl(url) {
  const host = siteData.hostFromUrl(url);
  if (!host) return false;
  return siteData.isHostAllowlisted(host, getRequestSettings().adBlockAllowlist);
}

// ---- Built-in Block AI (Settings > Privacy & Security) ----
// Global settings and per-site overrides are applied from the main process by
// inserting the extension's CSS rules and running its Docs menu sweep.
function readBlockAiSites() {
  try {
    return blockAi.normalizeSites(getSetting('blockAiSites', {}));
  } catch (e) {
    return {};
  }
}

function writeBlockAiSites(sites) {
  const normalized = blockAi.normalizeSites(sites);
  try {
    if (setSetting('blockAiSites', normalized) === false) return null;
    return normalized;
  } catch (e) {
    console.error('Error saving Block AI site rules:', e);
    return null;
  }
}

function readBlockAiSettings() {
  const featureValue = getSetting('blockAiFeatures', null);
  const legacyGroup = getSetting('blockAiGroup', 'all');
  return {
    blockAi: getSetting('blockAi', false) === true,
    blockAiFeatures: blockAi.normalizeGlobalFeatures(featureValue != null ? featureValue : legacyGroup),
    blockAiSites: readBlockAiSites()
  };
}

const blockAiContentsState = new WeakMap();

function resetBlockAiContentsState(contents) {
  if (!contents) return;
  let state = blockAiContentsState.get(contents);
  if (!state) {
    state = { url: '', css: '', cssKey: null, menusActive: false, menuUrl: '' };
    blockAiContentsState.set(contents, state);
    return;
  }
  state.url = '';
  state.css = '';
  state.cssKey = null;
  state.menusActive = false;
  state.menuUrl = '';
}

function removeBlockAiCss(contents, key) {
  if (!contents || !key) return;
  try {
    const pending = contents.removeInsertedCSS(key);
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch (e) {}
}

function applyBlockAiToContents(contents) {
  if (!contents || contents.isDestroyed()) return;
  let url = '';
  try { url = contents.getURL() || ''; } catch (e) { return; }
  let state = blockAiContentsState.get(contents);
  if (!state) {
    state = { url: '', css: '', cssKey: null, menusActive: false, menuUrl: '' };
    blockAiContentsState.set(contents, state);
  }
  let plan;
  try { plan = blockAi.getPagePlan(url, readBlockAiSettings()); } catch (e) { return; }

  if (state.css !== plan.css || state.url !== url) {
    const oldKey = state.cssKey;
    state.cssKey = null;
    state.css = plan.css;
    if (oldKey) removeBlockAiCss(contents, oldKey);
    if (plan.css) {
      const expectedCss = plan.css;
      try {
        const inserted = contents.insertCSS(expectedCss, { cssOrigin: 'user' });
        if (inserted && typeof inserted.then === 'function') {
          inserted.then((key) => {
            if (!key) return;
            if (state.css === expectedCss && !contents.isDestroyed()) state.cssKey = key;
            else removeBlockAiCss(contents, key);
          }).catch(() => {});
        }
      } catch (e) {}
    }
  }

  if (plan.menuSweep) {
    if (!state.menusActive || state.menuUrl !== url) {
      state.menusActive = true;
      state.menuUrl = url;
      try {
        const pending = contents.executeJavaScript(blockAi.buildMenuSweepScript(true));
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch (e) {}
    }
  } else if (state.menusActive) {
    state.menusActive = false;
    state.menuUrl = '';
    try {
      const pending = contents.executeJavaScript(blockAi.buildMenuSweepScript(false));
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (e) {}
  }
  state.url = url;
}

function applyBlockAiToAllTabs() {
  if (typeof tabViews === 'undefined' || !tabViews) return;
  for (const view of tabViews.values()) {
    if (view && view.webContents && !view.webContents.isDestroyed()) {
      applyBlockAiToContents(view.webContents);
    }
  }
}

// ---- Force Dark Mode (Settings > Appearance) ----
// Applied per external tab from the main process: prefers-color-scheme is
// emulated for that tab and a dark stylesheet is inserted only on web pages.
function isForceDarkModeActive() {
  let setting = false;
  try { setting = getSetting('forceDarkMode', false); } catch (e) {}
  let systemDark = false;
  try { systemDark = !!(nativeTheme && nativeTheme.shouldUseDarkColors); } catch (e) {}
  return forceDarkMode.resolveForceDarkEnabled(setting, systemDark);
}

// One rule for every dynamic-background surface: when Force Dark Mode is active,
// light tones get the same filtered dark tone as the page, while dark tones and
// the force-dark-off state stay untouched.
function applyForceDarkToDynamicColor(color) {
  if (typeof color !== 'string' || !color.trim()) return color;
  try {
    return sitePalette.resolveDynamicBackgroundColor(color, isForceDarkModeActive());
  } catch (e) {
    return color;
  }
}

const forceDarkModeController = forceDarkMode.createForceDarkController({
  getEnabled: () => isForceDarkModeActive()
});

function refreshForceDarkBackgroundSurfaces() {
  try { refreshAllTabBackgrounds(); } catch (e) {}
  try { refreshPopupChromeBackgrounds(); } catch (e) {}
  try { notifyAllSystemPageTints(); } catch (e) {}
}

function applyForceDarkModeToAllTabs() {
  if (typeof tabViews !== 'undefined' && tabViews) {
    for (const view of tabViews.values()) {
      if (view && view.webContents && !view.webContents.isDestroyed()) {
        forceDarkModeController.applyToContents(view.webContents);
      }
    }
  }
  refreshForceDarkBackgroundSurfaces();
}

// Keep the dynamic background in step when the OS colour scheme changes while
// Force Dark Mode is following it.
try {
  if (nativeTheme && typeof nativeTheme.on === 'function') {
    nativeTheme.on('updated', () => {
      let setting = false;
      try { setting = getSetting('forceDarkMode', false); } catch (e) {}
      if (setting !== 'system' && setting !== 'auto') return;
      applyForceDarkModeToAllTabs();
    });
  }
} catch (e) {}

// Permission checks run for every permission a page or frame asks for, and the
// stored map can hold hundreds of origins. Parsing the JSON and scanning every
// entry (with a URL parse per entry) on each check is wasted work, so keep a
// host index tied to the settings version and rebuild it only when the store
// actually changes.
let sitePermissionIndex = { version: -1, byOrigin: new Map() };

function getSitePermissionIndex() {
  const version = getSettingsVersion();
  if (sitePermissionIndex.version === version) return sitePermissionIndex;

  const byOrigin = new Map();
  for (const [key, record] of Object.entries(readSitePermissions())) {
    if (!record || typeof record !== 'object') continue;
    const parsed = siteData.parsePermissionStoreKey(key);
    // Old hostname-only keys have no scheme or port, so they are ignored.
    const origin = siteData.normalizePermissionOrigin(parsed.origin);
    if (!origin) continue;
    const bucketKey = parsed.containerId + '|' + origin;
    const bucket = byOrigin.get(bucketKey);
    if (bucket) bucket.push(record);
    else byOrigin.set(bucketKey, [record]);
  }
  sitePermissionIndex = { version, byOrigin };
  return sitePermissionIndex;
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
  const normalizedOrigin = siteData.normalizePermissionOrigin(origin);
  if (!normalizedOrigin || !permissionName) return null;
  const wantedContainer = containerStore.normalizeContainerId(containerId);
  const records = getSitePermissionIndex().byOrigin.get(wantedContainer + '|' + normalizedOrigin);
  if (!records) return null;
  for (const record of records) {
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

// The screen prompt runs in the permission handler; Chromium calls the display
// media handler right after it is granted. The chosen source is parked here for
// that one request and consumed when the stream is created.
const pendingDisplaySelections = new Map(); // webContents.id -> { source, tabId? }

function rememberDisplaySelection(targetContents, selection) {
  if (!targetContents) return;
  pendingDisplaySelections.set(targetContents.id, selection);
  try {
    targetContents.once('destroyed', () => pendingDisplaySelections.delete(targetContents.id));
  } catch (e) {}
}

function takeDisplaySelection(targetContents) {
  if (!targetContents) return null;
  const selection = pendingDisplaySelections.get(targetContents.id) || null;
  pendingDisplaySelections.delete(targetContents.id);
  return selection;
}

// Tabs offered by the screen-share prompt. The requesting tab is left out so a
// site cannot mirror its own video back into itself.
function listShareableTabs(win, requestingContents) {
  const state = getWindowState(win);
  if (!state || !state.tabs) return [];
  const tabs = [];
  for (const tabId of state.tabs) {
    const view = tabViews.get(tabId);
    if (!view || !view.webContents || view.webContents.isDestroyed()) continue;
    if (requestingContents && view.webContents === requestingContents) continue;
    let title = '';
    let url = '';
    try { title = String(view.webContents.getTitle() || '').trim(); } catch (e) {}
    try { url = view.webContents.getURL() || ''; } catch (e) {}
    tabs.push({ id: tabId, title: title || siteData.hostFromUrl(url) || tabId });
  }
  return tabs;
}

// Media downloads run through yt-dlp, not Chromium's DownloadItem, so they need
// their own process map for progress, cancellation and shutdown cleanup.
const activeMediaDownloads = new Map();
const downloadHistoryPath = () => path.join(app.getPath('userData'), 'downloads.json');

const {
  browserWindows,
  windowStates,
  getMainWindow,
  getWindowByTabId,
  getWindowFromWebContents,
  setViewWindowResolver,
  addViewWindowResolver,
  getWindowState,
  getActiveView
} = require('./main/window-registry');

const systemPageTheme = require('./system-page-theme');

// Live view's page: the Kindle's own /live page in a native view over the grimoire page's pane.
const { createGrimoireLive } = require('./main/grimoire-live');
const grimoireLive = createGrimoireLive({
  getActiveView,
  log: (...args) => console.warn('[grimoire]', ...args)
});

let contextMenuActions = new Map();
let currentContextMenuTarget = null;

function escapeHtml(str) {
  if (typeof str !== 'string') return String(str);
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

// A view for one of the browser's own pages (new tab, settings, error pages)
// stays transparent so the chrome behind it shows; a web view is white until
// its first paint so switching tabs never flashes black.
function isInternalBrowserUrl(url) {
  return !url || isWelcomeUrl(url) || url.startsWith('napture://') || url.startsWith('about:');
}

function applyTabBackgroundForUrl(view, url) {
  if (isInternalBrowserUrl(url)) {
    view.setBackgroundColor('#00000000');
  } else {
    view.setBackgroundColor('#ffffff');
  }
}

// Overlay subsystem (context menu, omnibar popup, colour picker, permission
// prompts) and the IPC channels it owns. State stays in main.js; the module
// receives the few window/tab references it needs.
const overlays = require('./main/overlays')({
  WebContentsView,
  ipcMain,
  path,
  MENU_GEOMETRY,
  menuOuterHeight,
  menuOuterWidth,
  menuDepth,
  menuChainWidth,
  browserWindows,
  nativeTheme,
  searchHistory,
  sitePalette,
  siteData,
  permissionPrompts,
  getDesignSystemCss,
  escapeHtml,
  t,
  getAppLang: () => appLang,
  getDownloadHistory: () => downloadHistory,
  getMainWindow,
  getWindowFromWebContents,
  getWindowState,
  getActiveView,
  bringGlanceToFront: (win) => glance.raiseForWindow(win),
  isGlanceContents: (contents) => { try { return glance.isView(contents); } catch (e) { return false; } },
  hideExtensionPopup,
  resolveStoredThemeColor,
  isWelcomeUrl,
  recordSitePermission,
  storedPermissionDecision,
  grantEphemeralPermission,
  hasEphemeralPermission,
  getContextMenuActions: () => contextMenuActions,
  setContextMenuTarget: (target) => { currentContextMenuTarget = target; }
});
const {
  hideSuggestionsView,
  hideContextMenu,
  hideOmnibarPopup,
  dismissPagePopups,
  clearOverlayTeardown,
  initOmnibarPopupOverlay,
  showOmnibarPopup,
  refreshDownloadsPopup,
  positionOmnibarPopup,
  activeWidgetPopupPosition,
  initContextMenuOverlay,
  showCustomContextMenu,
  initPageColorPickerOverlay,
  showPageColorPicker,
  hidePageColorPicker,
  initPermissionPromptOverlay,
  isPermissionPromptWebContents,
  layoutPermissionPrompt,
  requestSitePermissionDecision,
  requestExtensionInstallPrompt,
  cancelActivePermissionPrompt,
  getPageActionTarget
} = overlays;

// In-page find bar overlay and its IPC channels.
const findBar = require('./main/find-bar')({
  WebContentsView,
  ipcMain,
  path,
  lockNavigation,
  getWindowFromWebContents,
  getWindowState,
  getActiveView,
  nativeTheme,
  sitePalette,
  resolveStoredThemeColor,
  getAppLang: () => appLang
});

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

// A pinned site or a bookmarked tab keeps its page. Hyperlinks, popups and
// redirects to another domain go to a glance instead of a new tab or window.
function isPinnedOrBookmarkedTab(tabId) {
  if (tabId == null) return false;
  const contains = (list) => !!list && (typeof list.has === 'function' ? list.has(tabId) : Array.isArray(list) && list.includes(tabId));
  for (const win of browserWindows) {
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) continue;
    const state = getWindowState(win);
    if (!state) continue;
    if (contains(state.pinnedTabs)) return true;
    if (contains(state.bookmarkTabs)) return true;
  }
  return false;
}

function pinnedHomeUrlForTab(tabId) {
  if (tabId == null) return '';
  for (const win of browserWindows) {
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) continue;
    const state = getWindowState(win);
    if (!state || !Array.isArray(state.pinnedTabEntries)) continue;
    for (const entry of state.pinnedTabEntries) {
      if (entry && entry.tabId === tabId && entry.url) return entry.url;
    }
  }
  return '';
}

function sendGlanceLinkModeForView(view, tabId) {
  if (!view || !view.webContents) return;
  if (typeof view.webContents.isDestroyed === 'function' && view.webContents.isDestroyed()) return;
  try { view.webContents.send('glance-link-mode', isPinnedOrBookmarkedTab(tabId)); } catch (e) {}
}

function syncGlanceLinkModesForWindow(win) {
  const state = getWindowState(win);
  if (!state || !state.tabs) return;
  for (const tabId of state.tabs) sendGlanceLinkModeForView(tabViews.get(tabId), tabId);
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

// Three-dot page menu and reader mode IPC.
require('./main/ipc/page-actions')({
  ipcMain,
  getPageActionTarget,
  getWindowFromWebContents,
  getWindowState,
  getWindowByTabId,
  getTabContainerId,
  hideContextMenu,
  hideOmnibarPopup,
  showPageColorPicker,
  hidePageColorPicker,
  customBackgroundRules,
  readCustomBackgroundRules,
  getSetting,
  getCustomPageBackground,
  tabThemeColors,
  resolveCachedThemeColor,
  resolveStoredThemeColor,
  applyForceDarkToDynamicColor,
  tabViews,
  t,
  buildReaderModeScript,
  readReaderModePreferences,
  saveReaderModePreferences,
  sendReaderModeState,
  findTabIdForWebContents
});

// Context menu and clipboard IPC.
require('./main/ipc/context-menu')({
  ipcMain,
  clipboard,
  getWindowFromWebContents,
  getMainWindow,
  getWindowState,
  hidePageColorPicker,
  hideContextMenu,
  showCustomContextMenu,
  t,
  contextMenuActions,
  getCurrentContextMenuTarget: () => currentContextMenuTarget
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

    const targetIsGlance = (() => {
      try { return typeof glance.isView === 'function' && glance.isView(targetWebContents); } catch (e) { return false; }
    })();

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
        ...(targetIsGlance ? [] : [{
          // The same window a shift+click on the link opens: a glance over the
          // current page, without leaving it.
          label: t('open_in_glance'),
          click: () => {
            try {
              openGlanceForLink(params.linkURL, targetWebContents, {
                x: params.x,
                y: params.y,
                width: 0,
                height: 0
              });
            } catch (err) {
              console.error('[ContextMenu] Open in glance error:', err);
            }
          }
        }]),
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
              try {
                const retryTarget = getErrorPageRetryTarget(targetWebContents.getURL());
                if (retryTarget) targetWebContents.loadURL(retryTarget).catch(() => {});
                else targetWebContents.reload();
              } catch (err) {}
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
      let targetBounds = null;
      const state = getWindowState(win);
      if (state && state.activeTabId && state.tabs.has(state.activeTabId)) {
        const activeView = tabViews.get(state.activeTabId);
        if (activeView && activeView.webContents && !activeView.webContents.isDestroyed() && activeView.webContents === targetWebContents) {
          try { targetBounds = activeView.getBounds(); } catch (err) { targetBounds = null; }
        }
      }
      if (!targetBounds && state) {
        const matchesView = (record) => !!(record && record.view && record.view.webContents === targetWebContents);
        const sideRecord = matchesView(state.sidePage)
          ? state.sidePage
          : (state.sidePages && typeof state.sidePages.values === 'function'
            ? Array.from(state.sidePages.values()).find(matchesView)
            : null);
        if (sideRecord) {
          try { targetBounds = sideRecord.view.getBounds(); } catch (err) { targetBounds = sideRecord.bounds || null; }
        }
      }
      if (!targetBounds) {
        try { targetBounds = glance.boundsForContents(targetWebContents); } catch (err) { targetBounds = null; }
      }
      if (targetBounds) {
        posX += targetBounds.x || 0;
        posY += targetBounds.y || 0;
      }
    }

    showCustomContextMenu(template, posX, posY, targetWebContents);
  } catch (err) {
    console.error('[ContextMenu] handleContextMenu error:', err);
  }
};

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
    frame: false,
    show: false,
    backgroundColor: POPUP_FALLBACK_BACKGROUND,
    minWidth: POPUP_MIN_WIDTH,
    minHeight: POPUP_MIN_HEIGHT,
    width: bounds.width,
    height: bounds.height,
    ...(bounds.x == null ? {} : { x: bounds.x }),
    ...(bounds.y == null ? {} : { y: bounds.y }),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      webviewTag: false,
      userAgent: cleanUserAgent,
      preload: path.join(__dirname, 'tab-preload.js'),
      ...(partition ? { partition } : {})
    }
  };
}

// ---- Real popup windows: mini Napture toolbar ----
// A popup that needs a real window handle (sign-in, SSO, payment) keeps its
// own window, but gets a slim Napture toolbar instead of a bare OS frame: back,
// forward, reload, the real site address and the secure site-info button. The
// page sits inset below the toolbar so the window's dynamic background shows
// around it, like the normal browser.
const POPUP_THEME_COLOR_SCRIPT = `
  (function() {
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
        if (a < 0.1) return null;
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
    const darkMeta = document.querySelector('meta[name="theme-color"][media*="dark"]');
    const defaultMeta = document.querySelector('meta[name="theme-color"]:not([media])') || document.querySelector('meta[name="theme-color"]');
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    let explicitMetaColor = null;
    if (prefersDark && darkMeta && darkMeta.content) explicitMetaColor = darkMeta.content;
    else if (defaultMeta && defaultMeta.content) explicitMetaColor = defaultMeta.content;
    if (explicitMetaColor) {
      const parsedMeta = parseColor(explicitMetaColor);
      if (parsedMeta) return { status: 'blended', color: rgbToHex(parsedMeta) };
    }
    let primaryBgStr = null;
    const selectors = ['body', 'html', '#app', '#root', '#main', 'main', '#canvas', '[role="main"]', '.app', 'body > div'];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const bg = window.getComputedStyle(el).backgroundColor;
      if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
        const parsed = parseColor(bg);
        if (parsed && parsed.a >= 0.5) { primaryBgStr = bg; break; }
      }
    }
    if (!primaryBgStr) {
      const loc = window.location.href.toLowerCase();
      if (loc.startsWith('napture://') || loc.startsWith('about:')) return { status: 'blended', color: null };
      return { status: 'blended', color: '#ffffff' };
    }
    const primaryRGB = parseColor(primaryBgStr);
    if (!primaryRGB) return { status: 'blended', color: '#ffffff' };
    return { status: 'blended', color: rgbToHex(primaryRGB) };
  })()
`;
const popupChromeByContents = new Map();

// Let shared window lookups (permissions, context menus, IPC helpers) resolve
// the popup's trusted toolbar and page back to its shell window.
addViewWindowResolver((contents) => {
  const record = popupChromeByContents.get(contents);
  return record && record.win && !record.win.isDestroyed() ? record.win : null;
});

function isPopupChromeRecordAlive(record) {
  return !!(record && !record.closed && record.win && !record.win.isDestroyed());
}

function popupChromeThemeBackground(record) {
  let dynamicBackground = true;
  try { dynamicBackground = getSetting('dynamicBackground', true) !== false; } catch (e) {}
  const color = record && typeof record.themeColor === 'string' ? record.themeColor.trim() : '';
  const effectiveColor = applyForceDarkToDynamicColor(color);
  if (dynamicBackground && /^#[0-9a-f]{3,8}$/i.test(effectiveColor)) return effectiveColor;
  return POPUP_FALLBACK_BACKGROUND;
}

function setPopupChromeViewBackground(view, color) {
  if (!view || typeof view.setBackgroundColor !== 'function') return;
  try { view.setBackgroundColor(color); } catch (e) {}
}

function updatePopupChromeBackground(record) {
  if (!isPopupChromeRecordAlive(record)) return;
  const background = popupChromeThemeBackground(record);
  try { record.win.setBackgroundColor(background); } catch (e) {}
  // WebContentsView defaults to white. On Windows and KDE/X11 the native
  // window and child views are painted on separate surfaces, so a white or
  // transparent view shows through as a flash while the window resizes or
  // moves. Give the page and toolbar the same background as the window.
  setPopupChromeViewBackground(record.pageView, background);
  // The toolbar view only needs transparency while the site-information card
  // overlaps the page. Keep it opaque otherwise so no transparent child view
  // is repainted over the window during a move or resize.
  setPopupChromeViewBackground(record.toolbarView, record.popoverOpen ? '#00000000' : background);
}

function refreshPopupChromeBackgrounds() {
  const seen = new Set();
  for (const record of popupChromeByContents.values()) {
    if (!record || seen.has(record)) continue;
    seen.add(record);
    updatePopupChromeBackground(record);
    sendPopupChromeState(record);
  }
}

function popupChromeState(record) {
  const page = record && record.pageContents;
  let url = record && record.url ? record.url : '';
  let title = '';
  let canGoBack = false;
  let canGoForward = false;
  if (page && !page.isDestroyed()) {
    try { url = page.getURL() || url; } catch (e) {}
    try { title = page.getTitle() || ''; } catch (e) {}
    try {
      const history = page.navigationHistory;
      if (history && typeof history.canGoBack === 'function') {
        canGoBack = !!history.canGoBack();
        canGoForward = typeof history.canGoForward === 'function' ? !!history.canGoForward() : false;
      } else {
        canGoBack = typeof page.canGoBack === 'function' ? !!page.canGoBack() : false;
        canGoForward = typeof page.canGoForward === 'function' ? !!page.canGoForward() : false;
      }
    } catch (e) {}
  }
  let dynamicBackground = true;
  try { dynamicBackground = getSetting('dynamicBackground', true) !== false; } catch (e) {}
  let dark = true;
  try { dark = !!nativeTheme.shouldUseDarkColors; } catch (e) {}
  return {
    url,
    title,
    loading: !!(record && record.loading),
    canGoBack,
    canGoForward,
    theme: {
      color: record && record.themeColor ? record.themeColor : null,
      dynamicBackground,
      forceDarkMode: isForceDarkModeActive(),
      dark
    }
  };
}

function sendPopupChromeState(record) {
  if (!isPopupChromeRecordAlive(record) || !record.toolbarContents || record.toolbarContents.isDestroyed()) return;
  const state = popupChromeState(record);
  record.state = state;
  try { record.toolbarContents.send('popup-chrome:state', state); } catch (e) {}
}

function popupChromeLayoutKey(record, contentBounds) {
  const width = Math.max(1, Math.round(Number(contentBounds && contentBounds.width) || 0));
  const height = Math.max(1, Math.round(Number(contentBounds && contentBounds.height) || 0));
  return `${width}x${height}:${record.popoverOpen ? 'popover' : 'bar'}`;
}

function layoutPopupChromeWindow(record, options = {}) {
  if (!isPopupChromeRecordAlive(record) || !record.toolbarView || !record.pageView) return;
  let contentBounds;
  try { contentBounds = record.win.getContentBounds(); } catch (e) { return; }
  const key = popupChromeLayoutKey(record, contentBounds);
  if (options.skipIfUnchanged && record.lastLayoutKey === key) return;
  record.lastLayoutKey = key;
  try { record.toolbarView.setBounds(popupToolbarBounds(contentBounds, record.popoverOpen)); } catch (e) {}
  try { record.pageView.setBounds(popupPageBounds(contentBounds)); } catch (e) {}
}

// Window motion does not change the local bounds of child views. Only resync
// when the content size changes (for example, a DPI change across monitors).
// Calling setBounds or invalidate on every move event makes Windows and KDE
// repaint the child surfaces faster than the compositor can present them.
function wirePopupChromeMoveSync(record) {
  const win = record && record.win;
  if (!win || win.isDestroyed()) return;
  const sync = () => {
    if (!isPopupChromeRecordAlive(record)) return;
    layoutPopupChromeWindow(record, { skipIfUnchanged: true });
  };
  win.on('move', sync);
  win.on('moved', sync);
  win.on('restore', sync);
}

function extractPopupChromeTheme(record) {
  if (!isPopupChromeRecordAlive(record) || !record.pageContents || record.pageContents.isDestroyed()) return;
  const contents = record.pageContents;
  let targetUrl = '';
  try { targetUrl = contents.getURL(); } catch (e) { return; }
  if (!targetUrl || targetUrl === record.lastThemeUrl) return;
  record.lastThemeUrl = targetUrl;
  contents.executeJavaScript(POPUP_THEME_COLOR_SCRIPT).then((result) => {
    if (!isPopupChromeRecordAlive(record) || contents.isDestroyed()) return;
    try { if (contents.getURL() !== targetUrl) return; } catch (e) { return; }
    record.themeColor = result && typeof result.color === 'string' ? result.color : null;
    updatePopupChromeBackground(record);
    sendPopupChromeState(record);
  }).catch(() => {});
}

function cleanupPopupChromeRecord(record) {
  if (!record || record.closed) return;
  record.closed = true;
  if (record.popupShowTimer) {
    clearTimeout(record.popupShowTimer);
    record.popupShowTimer = null;
  }
  popupChromeByContents.delete(record.pageContents);
  popupChromeByContents.delete(record.toolbarContents);
  try {
    const pageSession = record.pageSession || (record.pageContents && !record.pageContents.isDestroyed() ? record.pageContents.session : null);
    flushSessionData(pageSession);
  } catch (e) {}
  try { if (record.toolbarContents && !record.toolbarContents.isDestroyed()) record.toolbarContents.destroy(); } catch (e) {}
  try { if (record.pageContents && !record.pageContents.isDestroyed()) record.pageContents.destroy(); } catch (e) {}
}

function routePopupChromeWindowOpen(record, details) {
  const win = record && record.win;
  if (!win || win.isDestroyed()) return { action: 'deny' };
  if (externalProtocols.parseExternalProtocol(details.url)) {
    openExternalProtocol(win, details.url);
    return { action: 'deny' };
  }

  const childUrl = unwrapRedirectUrl(details.url);
  let sourceContainerId;
  try { sourceContainerId = getTabContainerId(record.tabId); } catch (e) {}
  const isAuthEndpoint = isAuthOrSensitiveUrl(childUrl) || isAuthOrSensitiveUrl(details.url);

  if (isPopupWindowRequest(details) || isAuthEndpoint) {
    if (glanceTarget(details) === 'window') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: popupWindowOptions(details.features, sourceContainerId),
        createWindow: (options) => createChromePopupWindow(options, details, sourceContainerId, record.tabId)
      };
    }
    const childSource = details && Number.isFinite(Number(details.x)) && Number.isFinite(Number(details.y))
      ? { x: Number(details.x), y: Number(details.y), width: 0, height: 0 }
      : undefined;
    openGlanceForLink(childUrl || details.url, record.pageContents, childSource);
    return { action: 'deny' };
  }

  const targetWin = getWindowByTabId(record.tabId) || getMainWindow();
  if (targetWin && !targetWin.isDestroyed() && targetWin.webContents && !targetWin.webContents.isDestroyed()) {
    targetWin.webContents.send('open-url-in-new-tab', { url: childUrl });
  }
  return { action: 'deny' };
}

function createChromePopupWindow(options, details, containerId, tabId) {
  const defaults = popupWindowOptions(details && details.features, containerId);
  const source = options && typeof options === 'object' ? options : {};
  const width = Math.max(POPUP_MIN_WIDTH, Number(source.width) > 0 ? Number(source.width) : Number(defaults.width));
  const height = Math.max(POPUP_MIN_HEIGHT, Number(source.height) > 0 ? Number(source.height) : Number(defaults.height));
  const x = source.x == null ? defaults.x : source.x;
  const y = source.y == null ? defaults.y : source.y;

  const win = new BaseWindow({
    width,
    height,
    ...(x == null ? {} : { x }),
    ...(y == null ? {} : { y }),
    minWidth: POPUP_MIN_WIDTH,
    minHeight: POPUP_MIN_HEIGHT,
    frame: false,
    show: false,
    backgroundColor: POPUP_FALLBACK_BACKGROUND,
    title: 'Napture'
  });

  let pageView;
  try {
    pageView = source.webContents
      ? new WebContentsView({ webContents: source.webContents })
      : new WebContentsView({ webPreferences: defaults.webPreferences });
  } catch (e) {
    try { win.destroy(); } catch (_) {}
    throw e;
  }
  const pageContents = pageView.webContents;
  setPopupChromeViewBackground(pageView, POPUP_FALLBACK_BACKGROUND);
  try { pageView.setBorderRadius(POPUP_PAGE_RADIUS); } catch (e) {}

  const toolbarView = new WebContentsView({
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      webviewTag: false,
      spellcheck: false,
      preload: path.join(__dirname, 'popup-chrome-preload.js')
    }
  });
  const toolbarContents = toolbarView.webContents;
  setPopupChromeViewBackground(toolbarView, POPUP_FALLBACK_BACKGROUND);
  toolbarContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  toolbarContents.on('will-navigate', (event) => event.preventDefault());

  // Page first, toolbar on top: the toolbar view can extend over the top of the
  // page while the site-information card is open, staying transparent else.
  win.contentView.addChildView(pageView);
  win.contentView.addChildView(toolbarView);

  const record = {
    win,
    pageView,
    toolbarView,
    pageContents,
    toolbarContents,
    containerId,
    tabId,
    url: details && details.url ? details.url : '',
    loading: false,
    popoverOpen: false,
    themeColor: null,
    lastThemeUrl: '',
    state: null,
    closed: false,
    shown: false,
    closing: false,
    popupShowTimer: null,
    lastLayoutKey: null,
    pageSession: null
  };
  try { record.pageSession = pageContents.session; } catch (e) {}
  popupChromeByContents.set(pageContents, record);
  popupChromeByContents.set(toolbarContents, record);
  updatePopupChromeBackground(record);

  // The popup's own audio must stop when the tab that opened it closes (#164).
  try { tabPopups.track(tabId, win); } catch (e) {}

  try { pageContents.setUserAgent(cleanUserAgent); } catch (e) {}
  watchExternalProtocols(pageContents, () => win);
  pageContents.setWindowOpenHandler((details) => routePopupChromeWindowOpen(record, details));

  const sendState = () => sendPopupChromeState(record);
  pageContents.on('did-start-loading', () => {
    record.loading = true;
    sendState();
  });
  pageContents.on('did-stop-loading', () => {
    record.loading = false;
    sendState();
  });
  pageContents.on('did-fail-load', () => {
    record.loading = false;
    sendState();
  });
  pageContents.on('did-start-navigation', (event, url, isInPlace, isMainFrame) => {
    if (isMainFrame === false || isInPlace) return;
    if (typeof url === 'string' && url) record.url = url;
    record.lastThemeUrl = '';
    sendState();
  });
  pageContents.on('did-navigate', (event, url) => {
    if (typeof url === 'string' && url) record.url = url;
    sendState();
  });
  pageContents.on('did-navigate-in-page', (event, url, isMainFrame) => {
    if (isMainFrame === false) return;
    if (typeof url === 'string' && url) record.url = url;
    sendState();
  });
  pageContents.on('page-title-updated', (event, title) => {
    sendState();
    try { if (!win.isDestroyed()) win.setTitle(title || 'Napture'); } catch (e) {}
  });
  pageContents.on('dom-ready', () => {
    injectPageScrollbarCSS(pageContents);
  });
  pageContents.on('did-finish-load', () => {
    record.loading = false;
    try { injectPageScrollbarCSS(pageContents); } catch (e) {}
    sendState();
    extractPopupChromeTheme(record);
  });
  pageContents.on('destroyed', () => {
    if (record.closed || record.closing) return;
    try { if (!win.isDestroyed()) win.close(); } catch (e) {}
  });

  win.on('close', () => { record.closing = true; });
  // Resize the child views synchronously. Delaying this by a frame leaves the
  // page and toolbar at the old bounds while Windows or KDE has already
  // painted the new window frame, which shows the background through them.
  win.on('resize', () => layoutPopupChromeWindow(record));
  wirePopupChromeMoveSync(record);
  win.on('closed', () => cleanupPopupChromeRecord(record));

  layoutPopupChromeWindow(record);
  const showPopup = () => {
    if (record.shown || record.closed || win.isDestroyed()) return;
    record.shown = true;
    if (record.popupShowTimer) {
      clearTimeout(record.popupShowTimer);
      record.popupShowTimer = null;
    }
    layoutPopupChromeWindow(record);
    sendPopupChromeState(record);
    try { win.show(); } catch (e) {}
  };
  try {
    const pendingLoad = toolbarContents.loadFile(path.join(__dirname, 'renderer', 'popup-chrome.html'));
    if (pendingLoad && typeof pendingLoad.then === 'function') pendingLoad.then(showPopup).catch(showPopup);
    else showPopup();
  } catch (e) {
    showPopup();
  }
  record.popupShowTimer = setTimeout(showPopup, 600);

  return pageContents;
}

ipcMain.on('popup-chrome:init', (event) => {
  const record = popupChromeByContents.get(event.sender);
  if (!isPopupChromeRecordAlive(record) || record.toolbarContents !== event.sender) {
    event.returnValue = null;
    return;
  }
  const state = popupChromeState(record);
  record.state = state;
  event.returnValue = state;
});

ipcMain.on('popup-chrome:action', (event, payload) => {
  const record = popupChromeByContents.get(event.sender);
  if (!isPopupChromeRecordAlive(record) || record.toolbarContents !== event.sender) return;
  const action = payload && typeof payload.action === 'string' ? payload.action : '';
  const page = record.pageContents;
  if (!page || page.isDestroyed()) return;
  if (action === 'back') {
    if (page.navigationHistory && typeof page.navigationHistory.goBack === 'function') {
      if (typeof page.navigationHistory.canGoBack === 'function' && !page.navigationHistory.canGoBack()) return;
      page.navigationHistory.goBack();
    } else if (typeof page.goBack === 'function' && (typeof page.canGoBack !== 'function' || page.canGoBack())) {
      page.goBack();
    }
  } else if (action === 'forward') {
    if (page.navigationHistory && typeof page.navigationHistory.goForward === 'function') {
      if (typeof page.navigationHistory.canGoForward === 'function' && !page.navigationHistory.canGoForward()) return;
      page.navigationHistory.goForward();
    } else if (typeof page.goForward === 'function' && (typeof page.canGoForward !== 'function' || page.canGoForward())) {
      page.goForward();
    }
  } else if (action === 'reload') {
    if (typeof page.reload === 'function') page.reload();
  } else if (action === 'minimize') {
    try { record.win.minimize(); } catch (e) {}
  } else if (action === 'close') {
    try { record.win.close(); } catch (e) {}
  }
});

ipcMain.on('popup-chrome:popover', (event, payload) => {
  const record = popupChromeByContents.get(event.sender);
  if (!isPopupChromeRecordAlive(record) || record.toolbarContents !== event.sender) return;
  record.popoverOpen = !!(payload && payload.open);
  updatePopupChromeBackground(record);
  layoutPopupChromeWindow(record);
});

// Themed scrollbar for web pages, shared by tab views and glance pages.
const NAPTURE_SCROLLBAR_CSS = `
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
`;

function injectPageScrollbarCSS(webContents) {
  if (!webContents || webContents.isDestroyed()) return;
  let currentUrl = '';
  try { currentUrl = webContents.getURL(); } catch (e) { return; }
  if (webContents._naptureScrollbarCssUrl === currentUrl) return;
  webContents._naptureScrollbarCssUrl = currentUrl;
  try {
    const pending = webContents.insertCSS(NAPTURE_SCROLLBAR_CSS, { cssOrigin: 'user' });
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch (e) {}
}

// Gives a glance page the same page-level helpers a tab page gets: the themed
// scrollbar and the browser's custom right-click menu.
function wireGlancePageContents(contents) {
  if (!contents) return;
  const injectScrollbarCSS = () => injectPageScrollbarCSS(contents);
  contents.on('did-start-navigation', (event, url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) contents._naptureScrollbarCssUrl = null;
  });
  contents.on('dom-ready', injectScrollbarCSS);
  contents.on('did-frame-finish-load', (event) => {
    if (event && event.isMainFrame === false) return;
    injectScrollbarCSS();
  });
  contents.on('did-finish-load', injectScrollbarCSS);
  contents.on('context-menu', (event, params) => handleContextMenu(event, params, contents));
}

// ---- Glance overlay ----
// A page's window.open() - most often a "Sign in with Google" flow - and a
// shift+click on a link show that page in a glance: an in-window overlay over
// the current tab, shaped like Zen's glance. It replaces the separate glance
// window Napture used before.
//
// A sign-in endpoint and a window request that asks for real window chrome keep
// their own OS window; see glanceTarget() below.
const glance = createGlanceController({
  WebContentsView,
  path,
  nativeTheme,
  getWindowByTabId,
  getWindowFromWebContents,
  getWindowState,
  getActiveView,
  getMainWindow,
  getChromeSurface: (win) => {
    try {
      const state = getWindowState(win);
      return state && typeof state.chromeSurface === 'string' ? state.chromeSurface : '';
    } catch (e) {
      return '';
    }
  },
  getTabView: (tabId) => tabViews.get(tabId) || null,
  findTabIdForWebContents,
  isPinnedOrBookmarkedContents: (contents) => isPinnedOrBookmarkedTab(findTabIdForWebContents(contents)),
  isForcedGlanceContents: (contents, url) => {
    const tabId = findTabIdForWebContents(contents);
    if (!isPinnedOrBookmarkedTab(tabId)) return false;
    let openerUrl = '';
    try { openerUrl = contents && typeof contents.getURL === 'function' ? (contents.getURL() || '') : ''; } catch (e) {}
    if (!openerUrl) openerUrl = pinnedHomeUrlForTab(tabId);
    if (!openerUrl || !url) return true;
    const unwrapped = unwrapRedirectUrl(typeof url === 'string' ? url : String(url || ''));
    const target = typeof unwrapped === 'string' ? unwrapped : url;
    return !isSameSiteDomain(target, openerUrl);
  },
  openInNewTab: (url, info) => {
    const host = info && info.host && !info.host.isDestroyed() ? info.host : null;
    const win = host || getWindowFromWebContents(info && info.openerContents) || getMainWindow();
    if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) return false;
    let containerId;
    try { if (info && info.tabId) containerId = getTabContainerId(info.tabId); } catch (e) {}
    win.webContents.send('open-url-in-new-tab', containerId ? { url, containerId } : { url });
    return true;
  },
  flushSession: flushSessionData,
  // A right-click menu opened on the glance page belongs to that view; close
  // it when the glance closes or starts its closing arc.
  onClose: (record) => {
    try {
      if (record && record.host) hideContextMenu(record.host);
    } catch (e) {}
  },
  // Resolved when a glance opens: the user agent is built further down.
  getUserAgent: () => cleanUserAgent,
  // The page in a glance is untrusted web content. It gets the same preload and
  // sandbox flags a tab page gets; these handlers take back the rights a glance
  // must not have. It cannot open a window, load a non-web document, attach a
  // webview, or navigate the tab that opened it.
  secureGlanceContents: (contents) => {
    wireGlancePageContents(contents);
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const blockNonWeb = (event, url) => {
      if (!/^https?:/i.test(String(url || ''))) event.preventDefault();
    };
    contents.on('will-navigate', blockNonWeb);
    contents.on('will-redirect', blockNonWeb);
    contents.on('will-attach-webview', (event) => event.preventDefault());
  }
});

// Let shared window lookups resolve the glance page and overlay views to the
// window that hosts them.
setViewWindowResolver((contents) => glance.hostForContents(contents));

// Small click-through video preview shown when the Active Widgets area is in
// compact icon form and cannot draw the multimedia video inline. The preview
// is drawn inside the active tab's page by tab-preload.js, so it never blocks
// clicks or wheel input.
const mediaWatermark = createMediaWatermark({
  screen,
  getWindowState,
  getActiveView
});

// Opens a link in a glance over the tab it came from. The source rect is the
// clicked link in viewport coordinates and is where the panel grows from.
function openGlanceForLink(url, openerContents, source) {
  const unwrapped = unwrapRedirectUrl(typeof url === 'string' ? url : String(url || ''));
  const target = typeof unwrapped === 'string' ? unwrapped : url;
  if (!/^https?:/i.test(String(target || ''))) return null;
  return glance.open({ url: target, openerContents, source });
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

// The chrome renderer reports the colour it paints its panels with. Store it on
// the window and update any open glance so its backdrop matches the panels.
function normalizeChromeSurface(value) {
  if (typeof value !== 'string') return '';
  const color = value.trim();
  if (!color || color.length > 80) return '';
  if (/^#[0-9a-f]{3,8}$/i.test(color)) return color;
  if (/^(?:rgba?|hsla?)\([\d.,\s%deg-]+\)$/i.test(color)) return color;
  if (/^[a-z]{3,24}$/i.test(color)) return color;
  return '';
}

ipcMain.on('chrome-surface-updated', (event, payload) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state) return;
  const color = normalizeChromeSurface(payload && payload.color);
  if (!color) return;
  state.chromeSurface = color;
  try { glance.updateSurfaceForWindow(win, color); } catch (e) {}
});

// Glance IPC: open from a page, plus the message relay its opener needs.
require('./main/ipc/glance')({ ipcMain, glance });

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

// Development launches always start a fresh process. Otherwise `npm start`
// with an older dev window still open only focuses that window, which keeps
// running the previous main/renderer code. Packaged builds keep the lock.
const gotTheLock = app.isPackaged ? app.requestSingleInstanceLock() : true;
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (event, commandLine, workingDirectory) => {
    updater.setIsUpdating(false);
    let win = getMainWindow();
    if (!win || win.isDestroyed()) {
      // Setup owns the screen at first run; a second launch just brings it back.
      if (isOnboardingOpen()) {
        onboardingWindow.show();
        onboardingWindow.focus();
        return;
      }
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
      const targetUrl = commandLine.find(arg => arg !== '.' && !arg.startsWith('-') && (arg.startsWith('http://') || arg.startsWith('https://') || arg.startsWith('napture://') || arg.endsWith('.html') || arg.endsWith('.htm')));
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
const startupSync = createStartupSync({ engine: syncEngine, startupWindow });
ipcMain.handle('startup:cancel-sync', () => startupSync.cancel());
const { isFlatpak, shellForFlatpak } = require('./flatpak');

// Detect the Flatpak sandbox once; the updater, file dialogs and Chromium
// switches all follow the same value.
const runningInFlatpak = isFlatpak(process.env, fs.existsSync);

// Enforce hardware acceleration toggle before app ready
try {
  if (getSetting('hardwareAcceleration', true) === false) {
    app.disableHardwareAcceleration();
  }
} catch (e) {}

// Configure high-performance web compatibility and GPU rendering flags
// Fixes rendering of YouTube sidebars, Shadow DOM web components, and Discord canvas/WebGL profile decorations
if (process.platform === 'linux') {
  // Chromium's PipeWire camera backend reaches the camera through the
  // xdg-desktop-portal Camera portal, which Flatpak uses instead of /dev/video.
  const linuxFeatures = runningInFlatpak ? 'WebGL,WebAssembly,WebRtcPipeWireCamera' : 'WebGL,WebAssembly';
  app.commandLine.appendSwitch('enable-features', linuxFeatures);
} else {
  app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization,WebGL,WebAssembly,VaapiVideoDecoder');
}
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
// Web NFC ships compiled in but hidden behind a Blink runtime feature on
// desktop, so `NDEFReader` stays undefined and a site's scan()/write() would
// never reach the permission handler. Exposing the API is what lets the
// per-site NFC decision (allow / ask every time / block) actually be asked.
// Web Bluetooth needs the same treatment with `enable-features=WebBluetooth`;
// it stays off until Napture can offer a device picker, because Electron
// cancels the chooser when the app has no `select-bluetooth-device` handler.
app.commandLine.appendSwitch('enable-blink-features', 'WebNFC');

// Apply configured language before app is ready
initDB();
// Apply DNS preferences before Chromium starts its network service. DoH mode
// and templates become command-line switches; main-process lookups use the
// selected plain DNS servers.
try {
  const dnsSettings = require('./dns-settings');
  dnsSettings.applyDnsSettings({
    app,
    settings: {
      dnsProvider: getSetting('dnsProvider', 'system'),
      customDnsPrimary: getSetting('customDnsPrimary', ''),
      customDnsSecondary: getSetting('customDnsSecondary', ''),
      secureDnsEnabled: getSetting('secureDnsEnabled', false),
      secureDns: getSetting('secureDns', 'cloudflare'),
      customDohUrl: getSetting('customDohUrl', ''),
      dnsOverHttpsMode: getSetting('dnsOverHttpsMode', 'secure')
    }
  });
} catch (e) {}
// A profile with no saved preferences is a fresh install, so the first window
// opens the setup wizard; existing profiles are marked onboarded and start
// normally. Runs before any window is created.
try { onboarding.ensureOnboardingState({ getSetting, setSetting }); } catch (e) {}
// A brand-new profile starts on the "Tab strip with toolbar and bookmarks"
// layout, the same preset the setup wizard offers first. Finishing setup
// replaces this with the layout the user picked there.
try {
  if (getSetting('onboardingComplete', true) === false && getSetting('panelLayout', null) === null) {
    const { getPanelLayoutTheme } = require('./panel-layout-themes');
    const defaultPreset = getPanelLayoutTheme('chrome');
    if (defaultPreset && defaultPreset.layout) setSetting('panelLayout', JSON.stringify(defaultPreset.layout));
  }
} catch (e) {}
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
  // KWin 6.7 can only blur an XWayland window through the blur-behind
  // property; Chromium does not request the newer Wayland background-effect
  // protocol. Use XWayland for KDE only when the material is enabled, and keep
  // native Wayland everywhere else.
  const isWayland = !!process.env.WAYLAND_DISPLAY;
  const explicitOzone = process.argv.find((arg) => arg.startsWith('--ozone-platform='));
  const explicitOzonePlatform = explicitOzone ? explicitOzone.split('=')[1] : null;
  const forceWayland = explicitOzonePlatform === 'wayland'
    || process.env.ELECTRON_OZONE_PLATFORM_HINT === 'wayland';
  const useX11ForKdeBlur = isWayland
    && windowMaterialEnabled
    && windowMaterialSupport.mode === 'kwin'
    && !forceWayland;
  if (isWayland && !useX11ForKdeBlur) {
    app.commandLine.appendSwitch('ozone-platform', 'wayland');
    app.commandLine.appendSwitch('enable-features', runningInFlatpak
      ? 'WaylandWindowDecorations,WebRtcPipeWireCamera'
      : 'WaylandWindowDecorations');
    process.env.NAPTURE_OZONE_PLATFORM = 'wayland';
  } else {
    app.commandLine.appendSwitch('ozone-platform', 'x11');
    process.env.NAPTURE_OZONE_PLATFORM = 'x11';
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
app.commandLine.appendSwitch('disable-breakpad');
app.commandLine.appendSwitch('disable-crash-reporter');

// Use a standard Chrome User-Agent instead of Firefox to prevent Cloudflare/WAF bot detection.
// Cloudflare blocks requests with a 406 Not Acceptable and fails captchas if the User-Agent claims to be Firefox but the underlying engine behaves like Chromium.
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
const { buildUserAgent } = require('./user-agent');
const activeChromiumVersion = process.versions.chrome || getDeclaredVersion('chromiumVersion') || '134.0.6998.35';
const activeElectronVersion = process.versions.electron || getDeclaredVersion('electronVersion') || 'Unknown';
const activeNaptureVersion = getAppVersions().naptureVersion || app.getVersion();
const standardUserAgent = buildUserAgent({
  chromiumVersion: activeChromiumVersion,
  includeNapture: false
});
const naptureUserAgent = buildUserAgent({
  chromiumVersion: activeChromiumVersion,
  version: activeNaptureVersion,
  includeNapture: true
});
let cleanUserAgent = getSetting('sendNaptureUserAgent', true) !== false ? naptureUserAgent : standardUserAgent;
app.userAgentFallback = cleanUserAgent;
syncEngine.setUserAgentProvider(() => naptureUserAgent);
try {
  const electronNet = require('electron').net;
  if (electronNet && typeof electronNet.isOnline === 'function') {
    syncEngine.setOnlineProvider(() => electronNet.isOnline());
  }
} catch (e) {}

// Switches every session and open page between the standard Chromium agent and
// the one with the Napture token, so the Settings switch applies without a
// restart.
function applyUserAgentSetting(sendNapture) {
  cleanUserAgent = sendNapture !== false ? naptureUserAgent : standardUserAgent;
  try { app.userAgentFallback = cleanUserAgent; } catch (e) {}
  try {
    for (const targetSession of getAllBrowserSessions()) {
      try { targetSession.setUserAgent(cleanUserAgent); } catch (e) {}
    }
  } catch (e) {}
  try {
    for (const target of webContents.getAllWebContents()) {
      if (!target || target.isDestroyed()) continue;
      let current = '';
      try { current = target.getUserAgent(); } catch (e) {}
      // A side page showing the mobile version keeps its mobile agent.
      if (/Mobile/i.test(current)) continue;
      try { target.setUserAgent(cleanUserAgent); } catch (e) {}
    }
  } catch (e) {}
}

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

const { createCertificateExceptions } = require('./main/certificate-exceptions');
const {
  buildErrorPageUrl,
  parseErrorPageUrl,
  getDisplayUrl,
  getWebContentsDisplayUrl,
  getErrorPageRetryTarget,
  securityStateForUrl
} = require('./main/error-pages');
const certificateExceptions = createCertificateExceptions();

// Napture NetWatch: offline phishing and scam warnings plus a local user
// blocklist. Registers its IPC handlers and supplies session/contents guards.
const netwatchLogic = require('./netwatch');
const { createNetWatch } = require('./main/netwatch');
const netWatch = createNetWatch({ ipcMain, app, shell, fs, path, getSetting });

// Optional Network limiter: caps download and upload speed across every browser
// session with Chromium's network emulation and measures local traffic speed.
const { createNetworkLimiter } = require('./main/network-limiter');
const networkLimiter = createNetworkLimiter({
  ipcMain,
  getSetting,
  getAllBrowserSessions
});

// A certificate error is denied unless the user pressed "Continue anyway" for
// this tab. That grant covers exactly one navigation and is used up here.
app.on('certificate-error', (event, webContents, url, error, certificate, callback) => {
  event.preventDefault();
  const webContentsId = webContents && typeof webContents.id === 'number' ? webContents.id : null;
  if (webContentsId !== null && certificateExceptions.allowOnce(webContentsId, url)) {
    callback(true);
    return;
  }
  callback(false);
});

// Certificate overrides and browsing-data clearing IPC.
require('./main/ipc/privacy')({
  ipcMain,
  certificateExceptions,
  clearAllHistory,
  containerStore,
  saveDownloadHistory,
  setDownloadHistory: (value) => { downloadHistory = value; },
  syncEngine
});

function injectRoundingElements(webContents) {
  // WebContentsView now natively clips corners via setBorderRadius(12)
}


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
  try {
    const glanceTabId = glance.tabIdForContents(contents);
    if (glanceTabId) return getTabContainerId(glanceTabId);
  } catch (e) {}
  return containerStore.DEFAULT_CONTAINER_ID;
}

// A permission decision is cached by Chromium for the live document, so after
// the user changes one (or resets it) the site only sees the new answer once it
// reloads. Reloading the matching tabs is what makes "Allow" take effect.
function reloadTabsForSite(host, containerId) {
  const normalizedHost = siteData.normalizeHost(host);
  if (!normalizedHost) return 0;
  // A null container means every container (used by the global ad blocker
  // allowlist); a container id limits the reload to that profile.
  const container = containerId == null ? null : containerStore.normalizeContainerId(containerId);
  let reloaded = 0;
  for (const [tabId, view] of tabViews) {
    if (!view || !view.webContents || view.webContents.isDestroyed()) continue;
    if (container !== null && containerStore.normalizeContainerId(getTabContainerId(tabId)) !== container) continue;
    let url = '';
    try { url = view.webContents.getURL(); } catch (e) { continue; }
    if (siteData.hostFromUrl(url) !== normalizedHost) continue;
    try {
      view.webContents.reload();
      reloaded += 1;
    } catch (e) {}
  }
  return reloaded;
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

// A tab that is going away has to stop making noise before its renderer is
// torn down. webContents.destroy() asks Chromium to end the renderer, which is
// not instant: a page that is playing audio (a YouTube player, a WebAudio
// engine) can still be heard while the teardown is pending, and on some systems
// that audio output outlived the tab until the whole Napture process stopped
// (issue #164). Muting is synchronous, so the sound is cut right away, and the
// page is asked to pause its own media so nothing starts again in the meantime.
function stopTabPlayback(webContents) {
  if (!webContents || (typeof webContents.isDestroyed === 'function' && webContents.isDestroyed())) return;
  try { webContents.setAudioMuted(true); } catch (e) {}
  try {
    webContents.executeJavaScript(`
      (function() {
        try {
          document.querySelectorAll('video, audio').forEach(function(el) {
            try { el.pause(); } catch (e) {}
          });
        } catch (e) {}
      })()
    `).catch(() => {});
  } catch (e) {}
}

// Remove every side page a window owns when it closes. Side pages share tab
// view setup and media bookkeeping, so their records must leave those maps too.
function cleanupSidePagesForWindow(win, state) {
  if (!state) return;
  const records = new Set();
  if (state.sidePages && typeof state.sidePages.values === 'function') {
    for (const record of state.sidePages.values()) records.add(record);
    state.sidePages.clear();
  }
  if (state.sidePage) records.add(state.sidePage);
  state.sidePage = null;
  for (const record of records) {
    if (!record) continue;
    const view = record.view;
    if (record.tabId) {
      try { stopMediaVideoStream(record.tabId); } catch (e) {}
      try { mediaSessionTabIds.delete(record.tabId); } catch (e) {}
      try { mediaFrameByTabId.delete(record.tabId); } catch (e) {}
      try {
        if (cachedMediaInfo && cachedMediaInfo.tabId === record.tabId) cachedMediaInfo = null;
        if (lastActiveMediaTabId === record.tabId) lastActiveMediaTabId = null;
      } catch (e) {}
      try { tabViews.delete(record.tabId); } catch (e) {}
      try { tabFavicons.delete(record.tabId); } catch (e) {}
      try { tabThemeColors.delete(record.tabId); } catch (e) {}
      try { tabContainers.delete(record.tabId); } catch (e) {}
    }
    if (view) {
      try {
        if (win && !win.isDestroyed() && win.contentView && win.contentView.children.includes(view)) {
          win.contentView.removeChildView(view);
        }
      } catch (e) {}
      try {
        if (view.webContents && !view.webContents.isDestroyed()) {
          stopTabPlayback(view.webContents);
          view.webContents.destroy();
        }
      } catch (e) {}
    }
  }
  if (records.size) {
    try { syncMediaStateToWindows(); } catch (e) {}
    try { broadcastMediaState({ tabId: null, state: 'stopped', mediaInfo: null }); } catch (e) {}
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
      tabPopups.closeForTab(tabId);
      glance.closeForTab(tabId, { keepFocus: true });
      const view = tabViews.get(tabId);
      if (view) {
        try {
          if (win.contentView && win.contentView.children.includes(view)) win.contentView.removeChildView(view);
          stopTabPlayback(view.webContents);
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
      const archiveFile = tabSleeper.getArchiveFilePath({ path, getArchivePath }, tabId);
      if (archiveFile) {
        try { fs.unlinkSync(archiveFile); } catch (e) {}
      }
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
      preload: path.join(__dirname, 'suggestions-preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  lockNavigation(state.suggestionsView.webContents);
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
      padding: 0;
      width: 100vw;
      height: 100vh;
    }
    /* Placed by the main process from the address bar's rect, so the card's
       edges line up with the bar and it follows the bar anywhere in the chrome. */
    #card {
      position: absolute;
      left: 16px;
      top: 16px;
    }
  </style>
</head>
<body>
  <div id="card" class="nb-menu nb-menu--list" role="listbox"></div>
  ${getAlphaSafeBlurScript()}
  <script>
    const POPUP_TOKENS = ${JSON.stringify(sitePalette.POPUP_TOKENS)};

    function selectSug(sug) {
      if (window.naptureAPI && window.naptureAPI.selectSuggestion) {
        window.naptureAPI.selectSuggestion(sug);
      }
    }
    // The design system owns the menu and row skin; the palette carries the page tone.
    window.updateContent = function(html, isLight, palette, layout) {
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
      if (card) {
        card.innerHTML = html;
        if (layout) {
          card.style.left = Math.round(layout.left) + 'px';
          card.style.top = Math.round(layout.top) + 'px';
          card.style.width = Math.round(layout.width) + 'px';
        }
      }
    };
  </script>
</body>
</html>`;

  // Stay detached until there are rows to show. Attaching a view that is still
  // loading is what pulled focus off the address bar mid-word: the update
  // handler attaches an already loaded view and hands native focus back in the
  // same task, so the bar never visibly unhighlights while typing.
  state.suggestionsView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  state.suggestionsView.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(popupHtml));
  state.isSuggestionsViewLoaded = true;

  // A view that finishes loading while it is on screen can grab native focus.
  // The dropdown only displays rows, so give the caret back to the address bar.
  state.suggestionsView.webContents.on('did-finish-load', () => {
    if (!win || win.isDestroyed() || !win.isFocused()) return;
    const bounds = state.suggestionsView.getBounds();
    if (!bounds || !bounds.width || !bounds.height) return;
    const linkbarOverlay = state.activeOmnibarPopupType === 'linkbar' &&
      state.omnibarPopupView && state.omnibarPopupView.webContents &&
      !state.omnibarPopupView.webContents.isDestroyed();
    if (linkbarOverlay) {
      try { state.omnibarPopupView.webContents.focus(); } catch (e) {}
      return;
    }
    try { win.webContents.focus(); } catch (e) {}
  });
}

// ---- Warm Window Pool for instant tab detachment ----
// Pre-creates a hidden BrowserWindow with index.html fully loaded so
// dragging a tab out doesn't have to wait for cold window creation.
let warmWindow = null;
let warmWindowReady = false;

function applyLinuxWindowBlur(win) {
  if (!windowMaterialEnabled || process.platform !== 'linux' || !win || win.isDestroyed()) return;
  // Blur My Shell owns the blur for GNOME; there is no window property to set.
  if (windowMaterialSupport.mode === 'gnome-blur-shell') return;

  // KWin 6.7 has no blur window rule and Chromium does not request the new
  // Wayland background-effect protocol. KDE therefore runs under XWayland and
  // asks KWin for blur through the X11 property. If that cannot be set, revert
  // to the original opaque surface instead of leaving a transparent window.
  if (!shouldAttemptX11Blur(windowMaterialSupport)) {
    revertWindowMaterial(win);
    return;
  }

  try {
    const handle = win.getNativeWindowHandle();
    if (!handle || handle.length < 4) {
      revertWindowMaterial(win);
      return;
    }
    const xid = handle.readUInt32LE(0);
    if (!xid) {
      revertWindowMaterial(win);
      return;
    }
    const { execFile } = require('child_process');
    execFile('xprop', [
      '-id', `0x${xid.toString(16)}`,
      '-f', '_KDE_NET_WM_BLUR_BEHIND_REGION', '32c',
      '-set', '_KDE_NET_WM_BLUR_BEHIND_REGION', '0'
    ], { timeout: 2000 }, (error) => {
      if (error) revertWindowMaterial(win);
      else enableWindowMaterial(win);
    });
  } catch (e) {
    revertWindowMaterial(win);
  }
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

  const materialOptions = getBrowserWindowMaterialOptions();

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
      sandbox: true,
      additionalArguments: [windowMaterialEnabled ? '--napture-window-material=1' : '--napture-window-material=0']
    },
    frame: false,
    autoHideMenuBar: true,
    ...materialOptions
  });

  const state = {
    isDetached: true,
    mruTabs: [],
    activeTabId: null,
    lastViewportBounds: null,
    viewportInsets: null,
    isHtmlFullscreen: false,
    tabs: new Set(),
    pinnedTabs: new Set(),
    // Tab ids that belong to a bookmark. Links and redirects in these tabs
    // open in a glance like pinned tabs.
    bookmarkTabs: new Set(),
    // Live pin ids with their URLs, shared with other windows so a pin opened
    // there gets the cross-window "Focus here" screen (issue #127).
    pinnedTabEntries: [],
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
    if (windowMaterialEnabled) applyLinuxWindowBlur(win);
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

  // Promote to a real browser window
  browserWindows.add(win);
  win.setBounds({
    x,
    y,
    width: width ? Math.max(640, width) : 1200,
    height: height ? Math.max(450, height) : 800
  });
  win.setBackgroundColor(windowMaterialEnabled ? '#00000000' : '#171720');
  win.setOpacity(1);
  win.show();
  if (windowMaterialEnabled) applyLinuxWindowBlur(win);

  // Wire up standard window events
  win.on('resize', () => scheduleViewResize(win));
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
    glance.closeForWindow(win);
    try { mediaWatermark.destroyForWindow(win); } catch (e) {}
    destroySuspendedExtensionPopupsForWindow(win);
    browserWindows.delete(win);
    const state = getWindowState(win);
    if (state) {
      try { findBar.destroyForWindow(win); } catch (e) {}
      // The renderers destroyed below hold the tab's DOM storage and pending
      // cookies. Flush those sessions once every tab is gone so signing in and
      // closing the window never loses the login on the next start (issue #115).
      const sessionsToFlush = new Set();
      for (const tabId of state.tabs) {
        tabPopups.closeForTab(tabId);
        glance.closeForTab(tabId, { keepFocus: true });
        const view = tabViews.get(tabId);
        if (view) {
          try { sessionsToFlush.add(view.webContents.session); } catch (e) {}
          stopTabPlayback(view.webContents);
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
      cleanupSidePagesForWindow(win, state);
      if (state.contextMenuWin && !state.contextMenuWin.isDestroyed()) {
        state.contextMenuWin.destroy();
        state.contextMenuWin = null;
      }
      for (const tabSession of sessionsToFlush) {
        try { flushSessionData(tabSession); } catch (e) {}
      }
    }
    if (browserWindows.size === 0 && !updater.isUpdating() && !isImporting && !isOnboardingOpen()) {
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
  const materialOptions = getBrowserWindowMaterialOptions();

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
      sandbox: true,
      additionalArguments: [windowMaterialEnabled ? '--napture-window-material=1' : '--napture-window-material=0']
    },
    frame: false,
    autoHideMenuBar: true,
    show: false,
    ...materialOptions
  });

  const state = {
    isDetached: !!options.isDetached,
    mruTabs: [],
    activeTabId: null,
    lastViewportBounds: null,
    viewportInsets: null,
    isHtmlFullscreen: false,
    tabs: new Set(),
    pinnedTabs: new Set(),
    // Tab ids that belong to a bookmark. Links and redirects in these tabs
    // open in a glance like pinned tabs.
    bookmarkTabs: new Set(),
    // Live pin ids with their URLs, shared with other windows so a pin opened
    // there gets the cross-window "Focus here" screen (issue #127).
    pinnedTabEntries: [],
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
  win.webContents.on('render-process-gone', (e, d) => {
    console.error('[Renderer Process Gone]', d);
  });
  win.webContents.on('unresponsive', () => console.error('[Renderer Unresponsive]'));

  win.on('show', () => {
    if (windowMaterialEnabled) applyLinuxWindowBlur(win);
  });

  win.once('ready-to-show', () => {
    win.setBackgroundColor(windowMaterialEnabled ? '#00000000' : '#171720');
    win.show();
    if (windowMaterialEnabled) applyLinuxWindowBlur(win);
    startupWindow.close();

    // Only the first normal window checks for an unseen What's New page for the
    // running version; detached windows must not open it a second time.
    if (!options.isDetached) scheduleWhatsNewPrompt(win);

    // Handle cold start URLs from process.argv or macOS open-url
    let openedWithUrl = false;
    if (pendingOpenUrl) {
      win.webContents.send('open-url-in-new-tab', { url: pendingOpenUrl });
      pendingOpenUrl = null;
      openedWithUrl = true;
    } else {
      const targetUrl = process.argv.find(arg => arg !== '.' && !arg.startsWith('-') && (arg.startsWith('http://') || arg.startsWith('https://') || arg.startsWith('napture://') || arg.endsWith('.html') || arg.endsWith('.htm')));
      if (targetUrl) {
        let url = targetUrl;
        if ((url.endsWith('.html') || url.endsWith('.htm')) && !url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('file://')) {
          url = 'file://' + path.resolve(process.cwd(), url);
        }
        win.webContents.send('open-url-in-new-tab', { url: url });
        openedWithUrl = true;
      }
    }

    // A profile that just left setup gets the tour over its first window. The
    // short delay lets the welcome tab and the chrome layout paint first, so the
    // first step can measure the real address bar.
    if (!options.isDetached) {
      setTimeout(() => {
        if (win.isDestroyed()) return;
        try {
          tourOverlay.maybeStartTour(win, { openedWithUrl });
        } catch (e) {
          console.error('Failed to start the tour:', e);
        }
      }, 900);
    }
  });

  win.on('resize', () => scheduleViewResize(win));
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
        try { findBar.destroyForWindow(win); } catch (e) {}
        stopSidebarResizeTracking(state);
        // Commit the tabs' pending cookies and DOM storage after their
        // renderers are gone, so a login the page just stored survives the
        // restart that follows closing the window (issue #115).
        const closedTabSessions = new Set();
        for (const tabId of state.tabs) {
          tabPopups.closeForTab(tabId);
          glance.closeForTab(tabId, { keepFocus: true });
          const view = tabViews.get(tabId);
          if (view) {
            try { closedTabSessions.add(view.webContents.session); } catch (e) {}
            stopTabPlayback(view.webContents);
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
        cleanupSidePagesForWindow(win, state);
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
      if (browserWindows.size === 0 && !updater.isUpdating() && !isImporting && !isOnboardingOpen()) {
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

// Dragging a window edge emits many resize events per frame, and each resync
// re-lays out a native WebContentsView plus asks the page to repaint. Coalesce
// the burst into one layout per frame; the last event still wins because the
// timeout reads the window's live bounds when it runs.
const pendingViewResizes = new WeakSet();

function scheduleViewResize(win) {
  if (!win || win.isDestroyed() || pendingViewResizes.has(win)) return;
  pendingViewResizes.add(win);
  setTimeout(() => {
    pendingViewResizes.delete(win);
    if (!win || win.isDestroyed()) return;
    try { resizeActiveView(win, true); } catch (e) {}
    try { win.webContents.send('trigger-resize'); } catch (e) {}
  }, 16);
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
    try { findBar.layout(win); } catch (e) {}
    try { glance.layoutForWindow(win); } catch (e) {}
    try { mediaWatermark.layout(win); } catch (e) {}
    try { grimoireLive.sync(win); } catch (e) {}
    return;
  }

  // The toolbar customizer lives in the renderer beneath the native
  // WebContentsView. Park the view so it is visible instead of being covered.
  if (state.isToolbarCustomizing) {
    try { findBar.close(win, { focusPage: false }); } catch (e) {}
    activeView.setBounds({ x: -10000, y: -10000, width: Math.max(1, winW), height: Math.max(1, winH) });
    try { glance.layoutForWindow(win); } catch (e) {}
    try { mediaWatermark.layout(win); } catch (e) {}
    try { grimoireLive.sync(win); } catch (e) {}
    return;
  }

  // Ensure uniform 12px rounded corner cutout on the native WebContentsView
  if (typeof activeView.setBorderRadius === 'function') {
    try { activeView.setBorderRadius(12); } catch (e) {}
  }

  // Compute bounds matching #viewport-placeholder. Callers that pass
  // useLiveBounds (window resize, tab switch) rebuild the layout from the
  // chrome insets last measured by the renderer; otherwise the renderer's
  // exact last bounds win. The old fixed 52px header fallback ignored custom
  // top panels, so switching tabs moved the page under the link bar.
  let x, y, w, h;

  if (!useLiveBounds && state.lastViewportBounds && state.lastViewportBounds.width > 0 && state.lastViewportBounds.height > 0) {
    x = Math.max(0, Math.round(state.lastViewportBounds.x));
    y = Math.max(0, Math.round(state.lastViewportBounds.y));
    w = Math.max(0, Math.min(Math.round(state.lastViewportBounds.width), winW - x));
    h = Math.max(0, Math.min(Math.round(state.lastViewportBounds.height), winH - y));
  } else if (state.viewportInsets) {
    const insets = state.viewportInsets;
    x = Math.max(0, Math.min(Math.round(insets.left), winW));
    y = Math.max(0, Math.min(Math.round(insets.top), winH));
    w = Math.max(0, winW - x - Math.max(0, Math.round(insets.right)));
    h = Math.max(0, winH - y - Math.max(0, Math.round(insets.bottom)));
  } else {
    // First launch before the renderer has measured the chrome: legacy layout.
    x = Number.isFinite(state.sidebarWidth) ? state.sidebarWidth : 240;
    y = 52;
    w = Math.max(0, winW - x - 12);
    h = Math.max(0, winH - 48 - 4 - 12);
  }

  if (forceNudge && w > 1) {
    try { activeView.setBounds({ x, y, width: w - 1, height: h }); } catch (e) {}
  }
  activeView.setBounds({ x, y, width: w, height: h });
  try { findBar.layout(win); } catch (e) {}
  // The glance overlay and its page view sit over the tab area, so they follow
  // the tab view when the window or chrome layout changes.
  try { glance.layoutForWindow(win); } catch (e) {}
  try { mediaWatermark.layout(win); } catch (e) {}
  // The grimoire page's Live view pane sits on this view: it moved with it (or the tab showing is
  // another one, and its page goes out of sight).
  try { grimoireLive.sync(win); } catch (e) {}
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
    safeDialogs: true,
    // Stated rather than inherited: a page may not mix insecure subresources
    // into an HTTPS document, request experimental web platform features, or
    // embed a <webview> that would get its own unmanaged process.
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    webviewTag: false,
    nodeIntegrationInSubFrames: false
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
  sendGlanceLinkModeForView(view, tabId);
  if (webContents._naptureSetup) return;
  webContents._naptureSetup = true;
  forceDarkModeController.wireTab(webContents);
  forceDarkModeController.applyToContents(webContents);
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

  // While the panel/toolbar editor is open the parked page view can keep
  // native keyboard focus (notably on Wayland). Keys then never reach the
  // chrome fields that hold DOM focus, so relay them to the chrome web
  // contents while editing.
  webContents.on('before-input-event', (event, input) => {
    if (!input || input.type !== 'keyDown' || event.defaultPrevented) return;
    if (input.control || input.meta || input.alt) return;
    if (!input.key || input.key === 'Unidentified' || input.key === 'Process') return;
    const targetWin = getTargetWin();
    if (!targetWin || targetWin.isDestroyed()) return;
    const targetState = getWindowState(targetWin);
    if (!targetState || !targetState.isToolbarCustomizing) return;
    if (!targetWin.webContents || targetWin.webContents.isDestroyed() || targetWin.webContents.isFocused()) return;
    event.preventDefault();
    forwardEditingInputToChrome(targetWin, input);
  });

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
    const isInternalPage = !url || isWelcomeUrl(url) || url.startsWith('napture://') || url.startsWith('about:');
    // Internal pages (especially a new tab opened inside a container) paint their
    // own transparent surface. A late tone from the previous page must never
    // become the WebContentsView background, or the whole new tab turns that
    // page's colour.
    const resolvedColor = !isInternalPage && colorHex && colorHex !== 'transparent'
      ? applyForceDarkToDynamicColor(colorHex)
      : colorHex;
    const targetColor = isInternalPage ? 'transparent' : (resolvedColor || 'transparent');

    // A WebContentsView background color is also the page's base canvas color
    // (Electron forwards it to WebContents::SetBackgroundColor). Web pages must
    // keep the browser's default white canvas: painting the dynamic-background
    // tone there hides any content that relies on the default background, such
    // as dark text on a page whose CSS leaves html/body transparent. Only
    // internal pages stay transparent so the chrome behind them shows.
    applyTabBackgroundForUrl(view, url);

    // Remember the tone this window is showing so its system pages can paint
    // it, and update any that are already open.
    if (!isInternalPage) {
      const ownerWin = getWindowByTabId(tabId);
      const ownerState = ownerWin ? getWindowState(ownerWin) : null;
      if (ownerWin && ownerState && ownerState.activeTabId === tabId) {
        ownerWin._naptureLastPageTint = resolvedColor && resolvedColor !== 'transparent' ? resolvedColor : null;
        notifySystemPageTint(ownerWin);
      }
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
    if (!validatedURL || validatedURL.startsWith('napture://error') || validatedURL.startsWith('about:blank')) return;

    // NetWatch cancelled this navigation (a domain on a NetWatch list).
    // Show its warning page instead of the network error page.
    const netwatchBlock = netWatch.consumeBlockedLoad(webContents.id, validatedURL);
    if (netwatchBlock) {
      if (netwatchBlock.first) {
        const warningUrl = netwatchLogic.buildNetWatchPageUrl(validatedURL, netwatchBlock.decision);
        setImmediate(() => {
          if (!webContents.isDestroyed()) webContents.loadURL(warningUrl).catch(() => {});
        });
      }
      return;
    }

    // Some platforms report a URL that belongs to another application as a
    // failed load; hand it to the OS instead of showing an error page.
    const externalProtocol = externalProtocols.parseExternalProtocol(validatedURL);
    if (externalProtocol) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      openExternalProtocol(getTargetWin() || getMainWindow(), externalProtocol.url);
      return;
    }

    // Only a main-frame certificate failure can be continued. Recording it
    // here, not in the certificate-error listener, keeps subresource failures
    // from ever becoming an exception.
    const description = String(errorDescription || '');
    const certificateFailure = (errorCode <= -200 && errorCode > -300) || description.includes('CERT_') || description.includes('SSL_');
    if (certificateFailure) {
      certificateExceptions.recordFailure(webContents.id, validatedURL);
    }

    const errorUrl = buildErrorPageUrl(validatedURL, errorCode, errorDescription || '');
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
          webContents.loadURL(buildErrorPageUrl(getDisplayUrl(webContents.getURL() || ''), -1, t('page_kept_crashing'))).catch(() => {});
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
      resetBlockAiContentsState(webContents);
      view._naptureStorePromptDismissedId = '';
      const activeWin = getTargetWin();
      const lowerUrl = (url || '').toLowerCase();
      const isInternal = lowerUrl.startsWith('napture://') || lowerUrl.startsWith('about:');

      if (isInternal) {
        setWebContentsMaskColor('transparent');
        tabThemeColors.set(tabId, null);
        // A themed system page inherits the last website tone; a new tab or a
        // utility page resets it so a later system page starts neutral.
        const ownerWin = getWindowByTabId(tabId);
        const ownerState = ownerWin ? getWindowState(ownerWin) : null;
        if (ownerWin && ownerState && ownerState.activeTabId === tabId
          && !systemPageTheme.isSystemPageUrl(url)) {
          ownerWin._naptureLastPageTint = null;
          notifySystemPageTint(ownerWin);
        }
        // A themed system page keeps the tone; clearing it here would strip the
        // chrome before the new URL reaches the renderer. New tabs and utility
        // pages still reset immediately.
        if (activeWin && !activeWin.isDestroyed()
          && !systemPageTheme.isSystemPageUrl(url)) {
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
      const zoomSetting = getRequestSettings().defaultZoom;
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
    webContents.insertCSS(NAPTURE_SCROLLBAR_CSS, { cssOrigin: 'user' }).catch(() => {});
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
          if (loc.startsWith('napture://') || loc.startsWith('about:')) {
            return { status: 'blended', color: null };
          }
          return { status: 'blended', color: '#ffffff' };
        }

        const primaryRGB = parseColor(primaryBgStr);
        if (!primaryRGB) {
          const loc = window.location.href.toLowerCase();
          if (loc.startsWith('napture://') || loc.startsWith('about:')) {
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
      if (url.startsWith('napture://') || url.startsWith('about:')) {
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
    applyBlockAiToContents(webContents);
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
    applyBlockAiToContents(webContents);
  });
  webContents.on('did-navigate-in-page', () => {
    applyBlockAiToContents(webContents);
  });
  webContents.on('did-finish-load', () => {
    // The main frame is done; clear any stale spinner even if the stop event
    // never arrives (long-lived subresource requests keep it pending).
    clearLoadingWatchdog();
    sendTabLoadingState(false);
    injectRoundingCSS();
    injectRoundingElements(webContents);
    applyBlockAiToContents(webContents);
    extractThemeColor();
    // Whether this page has an extractable article decides if the three-dot
    // menu offers Reader Mode. The probe injects the extractor and scans the
    // DOM, so let the page finish its own load work first instead of competing
    // with it; a navigation that lands in the meantime cancels the probe.
    const readerProbeUrl = webContents.getURL();
    setTimeout(() => {
      if (webContents.isDestroyed() || webContents.getURL() !== readerProbeUrl) return;
      refreshReaderModeState(tabId, webContents);
    }, 500);

    // Add history tracking. The internal error screen is not a visit: keep
    // napture://error out of history and leave the failed URL to the UI.
    const url = webContents.getURL();
    if (!parseErrorPageUrl(url) && !netwatchLogic.parseNetWatchPageUrl(url)) {
      const title = webContents.getTitle();
      addHistory(url, title, null);
    }

    // A Chrome Web Store detail page offers to install its extension.
    maybePromptStoreExtensionInstall(webContents, tabId, url);
  });

  const sendNavUpdate = () => {
    const win = getWindowByTabId(tabId);
    if (win && !win.isDestroyed() && webContents && !webContents.isDestroyed()) {
      const rawUrl = webContents.getURL();
      win.webContents.send('tab-navigated', {
        tabId,
        url: getDisplayUrl(rawUrl),
        title: webContents.getTitle(),
        securityState: securityStateForUrl(rawUrl),
        canGoBack: webContents.navigationHistory ? webContents.navigationHistory.canGoBack() : false,
        canGoForward: webContents.navigationHistory ? webContents.navigationHistory.canGoForward() : false,
        zoomPercent: zoomPercentFor(view)
      });
    }
  };

  webContents.on('did-navigate', sendNavUpdate);
  webContents.on('did-navigate-in-page', sendNavUpdate);

  // The Chrome Web Store switches between extension pages without a full
  // reload, so offer the install prompt for the new detail page too.
  webContents.on('did-navigate-in-page', (event, url, isMainFrame) => {
    if (isMainFrame === false) return;
    setTimeout(() => {
      if (webContents.isDestroyed()) return;
      maybePromptStoreExtensionInstall(webContents, tabId, webContents.getURL());
    }, 300);
  });

  webContents.on('page-title-updated', (event, title) => {
    const targetWin = getTargetWin();
    if (targetWin && !targetWin.isDestroyed()) {
      targetWin.webContents.send('tab-title-updated', { tabId, title });
    }
    const url = webContents.getURL();
    if (!parseErrorPageUrl(url) && !netwatchLogic.parseNetWatchPageUrl(url)) addHistory(url, title, null);
  });

  webContents.on('page-favicon-updated', (event, favicons) => {
    const targetWin = getTargetWin();
    const favicon = favicons && favicons.length > 0 ? favicons[0] : '';
    if (!favicon) return;
    const pageUrl = webContents.getURL();
    const lastIcon = lastPageFaviconByContents.get(webContents);
    // A repeated icon for the same page is not a new change. Ignore it so a
    // stale page cannot overwrite a newer synced favicon in history/bookmarks.
    if (lastIcon && lastIcon.favicon === favicon && lastIcon.url === pageUrl) return;
    lastPageFaviconByContents.set(webContents, { favicon, url: pageUrl });
    tabFavicons.set(tabId, favicon);
    if (targetWin && !targetWin.isDestroyed()) {
      targetWin.webContents.send('tab-favicon-updated', { tabId, favicon });
      if (!parseErrorPageUrl(pageUrl) && !netwatchLogic.parseNetWatchPageUrl(pageUrl)) {
        const title = webContents.getTitle();
        addHistory(pageUrl, title, favicon);
      }
    }
  });

  // Custom NewebX Context Menu handler
  webContents.on('context-menu', (e, params) => handleContextMenu(e, params, webContents));

  // A link to another application (a desktop-client login callback included)
  // is handed to the OS instead of failing as an unknown URL scheme.
  watchExternalProtocols(webContents, () => getTargetWin() || win);

  // A pinned or bookmarked tab keeps its page: a link, script navigation or
  // redirect to another domain opens in a glance over the tab instead. A
  // navigation inside the same domain stays in the tab.
  webContents.on('will-navigate', (event, navUrl, isInPlace, isMainFrame) => {
    if (isMainFrame === false) return;
    const currentTabId = findTabIdForWebContents(webContents) || tabId;
    if (!isPinnedOrBookmarkedTab(currentTabId)) return;
    const target = unwrapRedirectUrl(navUrl);
    if (!/^https?:/i.test(String(target || ''))) return;
    let currentUrl = '';
    try { currentUrl = typeof webContents.getURL === 'function' ? (webContents.getURL() || '') : ''; } catch (e) {}
    if (!/^https?:/i.test(currentUrl)) return;
    try {
      const from = new URL(currentUrl);
      const to = new URL(target);
      // A same-document link only scrolls the page.
      if (from.origin === to.origin && from.pathname === to.pathname && from.search === to.search) return;
    } catch (e) {}
    if (isSameSiteDomain(target, currentUrl)) return;
    if (openGlanceForLink(target, webContents)) event.preventDefault();
  });

  // A server redirect from a pinned or bookmarked tab to another domain also
  // opens in a glance. The first load of the tab keeps its normal redirects.
  webContents.on('will-redirect', (event, navUrl, isInPlace, isMainFrame) => {
    if (isMainFrame === false) return;
    const currentTabId = findTabIdForWebContents(webContents) || tabId;
    if (!isPinnedOrBookmarkedTab(currentTabId)) return;
    const target = unwrapRedirectUrl(navUrl);
    if (!/^https?:/i.test(String(target || ''))) return;
    let currentUrl = '';
    try { currentUrl = typeof webContents.getURL === 'function' ? (webContents.getURL() || '') : ''; } catch (e) {}
    if (!/^https?:/i.test(currentUrl)) return;
    if (isSameSiteDomain(target, currentUrl)) return;
    if (openGlanceForLink(target, webContents)) event.preventDefault();
  });

  // Capture link clicks configured with target="_blank" and open them in a tab.
  // A window the page keeps a handle to opens in a glance over this tab, except
  // for a page that needs real window chrome (a payment window), which keeps a
  // window of its own. A pinned or bookmarked tab sends links, popups and
  // redirects to another domain into a glance instead of a new tab or window.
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
    const popupSource = details && Number.isFinite(Number(details.x)) && Number.isFinite(Number(details.y))
      ? { x: Number(details.x), y: Number(details.y), width: 0, height: 0 }
      : undefined;

    const currentTabId = findTabIdForWebContents(webContents) || tabId;
    if (isPinnedOrBookmarkedTab(currentTabId)) {
      let openerUrl = '';
      try { openerUrl = typeof webContents.getURL === 'function' ? (webContents.getURL() || '') : ''; } catch (e) {}
      if (!openerUrl) openerUrl = pinnedHomeUrlForTab(currentTabId);
      if (!openerUrl || !isSameSiteDomain(targetUrl || details.url, openerUrl)) {
        if (openGlanceForLink(targetUrl || details.url, webContents, popupSource)) {
          return { action: 'deny' };
        }
      }
    }

    // A popup a page keeps a handle to opens in a glance over this tab. A
    // sign-in endpoint or a request that asks for real window chrome keeps its
    // own window instead, because a glance is a view and cannot give it the
    // real window handle or window.opener the flow reads.
    if (isPopupWindowRequest(details) || isAuthEndpoint) {
      if (glanceTarget(details) === 'window') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: popupWindowOptions(details.features, sourceContainerId),
          createWindow: (options) => createChromePopupWindow(options, details, sourceContainerId, tabId)
        };
      }
      // The page's own window.open() already received a stand-in handle from the
      // tab preload; this path catches an open from a frame that has no preload.
      openGlanceForLink(targetUrl || details.url, webContents, popupSource);
      return { action: 'deny' };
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

  // The fallback path: a window the page asked for with window features of its
  // own (payment, checkout). A glance cannot give it those, so it stays a real
  // window, and it keeps the same rules every other window follows.
  webContents.on('did-create-window', (childWindow) => {
    if (!childWindow || childWindow.isDestroyed()) return;

    // The popup's own audio must stop when this tab closes (issue #164).
    tabPopups.track(tabId, childWindow);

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
        if (glanceTarget(details) === 'window') {
          return {
            action: 'allow',
            overrideBrowserWindowOptions: popupWindowOptions(details.features, sourceContainerId),
            createWindow: (options) => createChromePopupWindow(options, details, sourceContainerId, tabId)
          };
        }
        const childSource = details && Number.isFinite(Number(details.x)) && Number.isFinite(Number(details.y))
          ? { x: Number(details.x), y: Number(details.y), width: 0, height: 0 }
          : undefined;
        openGlanceForLink(childUrl || details.url, childWindow.webContents, childSource);
        return { action: 'deny' };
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
  // Electron already enters and leaves window fullscreen for HTML fullscreen,
  // so do not call win.setFullScreen here. A second setFullScreen caller races
  // Electron's own exit and can leave the page stuck in fullscreen.
  webContents.on('enter-html-full-screen', () => {
    const targetWin = getTargetWin();
    const targetState = targetWin ? getWindowState(targetWin) : null;
    if (targetWin) { try { glance.closeForWindow(targetWin, { keepFocus: true }); } catch (e) {} }
    if (targetState) targetState.isHtmlFullscreen = true;
    // Hide the rounded corner masks so fullscreen is truly edge-to-edge
    webContents.executeJavaScript(`
      (function() {
        const el = document.getElementById('napture-viewport-rounding');
        if (el) el.style.display = 'none';
      })()
    `).catch(() => {});
    if (targetWin && !targetWin.isDestroyed()) {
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
  sendGlanceLinkModeForView(view, tabId);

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

  // Mounting does not change the bounds computed above, so a second immediate
  // resize here only repeated the native setBounds calls and invalidate.
  try { webContents.focus(); } catch (e) {}
  return true;
}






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
    if (st.sidePage && st.sidePage.tabId === tabId && st.sidePage.visible !== false) return true;
  }
  return false;
}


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

  // This recovery drives the page's own player (YouTube's wakeUpControls and
  // setInternalSize, the video transform and a synthetic window resize).
  // switch-tab asks for it on every presentation, including the first one, so
  // a page that is still loading used to be nudged while it was parsing: the
  // player then initialised against a half-built layout and painted nothing but
  // black until the page was reloaded by hand (issue #160). Only a document
  // that is already up has a player worth returning to the page.
  try {
    if (typeof view.webContents.isLoading === 'function' && view.webContents.isLoading()) return;
  } catch (e) {}
  if (view._isWarmingUp) return;

  try {
    setViewBackgroundThrottled(view, false);
    if (typeof view.webContents.invalidate === 'function') {
      view.webContents.invalidate();
    }
    executeMediaScript(view.webContents, targetTabId, `
      (function() {
        try {
          // The page may have started navigating again since the caller checked:
          // a document that is still parsing builds its player from scratch and
          // must not be nudged mid-load.
          if (document.readyState !== 'complete') return true;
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
            // A player without a layout box has no internal size to re-fit; an
            // early call would lock it to 0 and leave a black player.
            if (typeof ytp.setInternalSize === 'function' && ytp.clientWidth > 0 && ytp.clientHeight > 0) {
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
    // Nothing on screen to update while minimized or hidden: skip the page
    // script, the JPEG encode and the IPC round trip entirely.
    if (!win || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return;
    const currentState = getWindowState(win);
    const curMs = getMediaState(win);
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
          try {
            mediaWatermark.sendFrame(win, tabId, { frame: res.frame, width: res.width, height: res.height });
          } catch (e) {}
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
            const resizedFrame = resized.toDataURL();
            win.webContents.send('media-video-frame', {
              tabId,
              frame: resizedFrame,
              width: sourceW,
              height: sourceH
            });
            try {
              mediaWatermark.sendFrame(win, tabId, { frame: resizedFrame, width: sourceW, height: sourceH });
            } catch (e) {}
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




// Frameless window control IPC.
require('./main/ipc/window-controls')({
  ipcMain,
  BrowserWindow,
  screen,
  getWindowState,
  getActiveView,
  resizeActiveView,
  layoutPermissionPrompt,
  initSuggestionsView
});

// The page is a native view layered above the chrome, so it swallows pointer
// events once the cursor crosses the sidebar edge. Mirror them back to the
// chrome renderer through `before-mouse-event`, using screen-relative deltas
// so the width can never jump because a view was repositioned mid-frame.
const SIDEBAR_WIDTH_MIN = 140;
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










// Cross-window tab ownership: lets a window show a premium placeholder
// when the user tries to open a pinned/bookmark tab focused elsewhere.



// Reads the tone a tab is already known to have. Returns undefined when the
// page has not reported one yet (the load-time extractor will fill it in).
function resolveCachedThemeColor(url) {
  if (!url) return undefined;
  const cached = themeColorCache.get(url);
  if (cached === undefined) return undefined;
  return cached === 'transparent' ? null : cached;
}

// The tone a system page in this window should paint: the tone the window last
// showed for a website. System pages have no page tone of their own, so without
// this they would drop the dynamic background the moment one opened. The MRU
// scan is only a startup fallback for windows that have not reported a tone yet.
function resolveSystemPageTint(win) {
  if (!win || win.isDestroyed()) return null;
  if (win._naptureLastPageTint !== undefined) return win._naptureLastPageTint;
  const state = getWindowState(win);
  if (!state) return null;
  const order = [];
  const seen = new Set();
  const add = (tabId) => {
    if (tabId && state.tabs.has(tabId) && !seen.has(tabId)) {
      seen.add(tabId);
      order.push(tabId);
    }
  };
  add(state.activeTabId);
  (state.mruTabs || []).forEach(add);
  state.tabs.forEach(add);

  const entries = order.map((tabId) => {
    const view = tabViews.get(tabId);
    let url = '';
    try {
      url = view && view.webContents && !view.webContents.isDestroyed()
        ? (view.webContents.getURL() || '')
        : '';
    } catch (e) {}
    return { url, internal: isInternalBrowserUrl(url), tone: resolveStoredThemeColor(tabId) };
  });
  return systemPageTheme.pickWindowTint(entries);
}

// Push the window's current system-page tint to every system page it owns (the
// Settings window included) so a page that is already open follows the chrome
// live instead of keeping a tone it read at load time.
function notifySystemPageTint(win) {
  if (!win || win.isDestroyed()) return;
  let dynamicEnabled = true;
  try { dynamicEnabled = getSetting('dynamicBackground', true) !== false; } catch (e) {}
  const payload = {
    ...systemPageTheme.buildTintPayload(resolveSystemPageTint(win), dynamicEnabled, isForceDarkModeActive()),
    material: windowMaterialEnabled
  };
  // Wrapped because the declaration below this helper is still in its temporal
  // dead zone if a tab is created very early during startup.
  try {
    if (settingsWindow && !settingsWindow.isDestroyed()
      && settingsWindow._naptureTintSourceWindow === win
      && settingsWindow.webContents && !settingsWindow.webContents.isDestroyed()) {
      settingsWindow.webContents.send('system-page-theme-changed', payload);
    }
  } catch (e) {}
  const state = getWindowState(win);
  if (!state) return;
  for (const tabId of state.tabs) {
    const view = tabViews.get(tabId);
    if (!view || !view.webContents || view.webContents.isDestroyed()) continue;
    let url = '';
    try { url = view.webContents.getURL() || ''; } catch (e) {}
    if (systemPageTheme.isSystemPageUrl(url)) {
      try { view.webContents.send('system-page-theme-changed', payload); } catch (e) {}
    }
  }
}

function notifyAllSystemPageTints() {
  try {
    if (typeof browserWindows !== 'undefined' && browserWindows) {
      for (const win of browserWindows) notifySystemPageTint(win);
    }
  } catch (e) {}
  try {
    if (settingsWindow && !settingsWindow.isDestroyed() && settingsWindow._naptureTintSourceWindow) {
      notifySystemPageTint(settingsWindow._naptureTintSourceWindow);
    }
  } catch (e) {}
}

function resolveStoredThemeColor(tabId) {
  const view = tabViews.get(tabId);
  // While reader mode is open the window should show the reading surface tone
  // rather than the page's own colour.
  if (view && view._naptureReaderThemeColor) return applyForceDarkToDynamicColor(view._naptureReaderThemeColor);
  if (view && view.webContents && !view.webContents.isDestroyed()) {
    const customColor = getCustomPageBackground(view.webContents.getURL());
    if (customColor) return applyForceDarkToDynamicColor(customColor);
  }
  if (tabThemeColors.has(tabId)) return applyForceDarkToDynamicColor(tabThemeColors.get(tabId));
  if (view && view.webContents && !view.webContents.isDestroyed()) {
    try {
      const cached = resolveCachedThemeColor(view.webContents.getURL());
      if (cached !== undefined) return applyForceDarkToDynamicColor(cached);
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
  const view = tabViews.get(tabId);
  let activeUrl = '';
  try {
    activeUrl = view && view.webContents && !view.webContents.isDestroyed()
      ? (view.webContents.getURL() || '') : '';
  } catch (e) {}
  // Activating a new tab or a utility page drops the window tint; the themed
  // system pages (Settings, History, Downloads, Grimoire) keep it. A website
  // whose tone has not been extracted yet also starts neutral.
  if (activeUrl && !systemPageTheme.isSystemPageUrl(activeUrl)
    && (isInternalBrowserUrl(activeUrl) || color === undefined)) {
    win._naptureLastPageTint = null;
    notifySystemPageTint(win);
  }
  if (color === undefined) {
    // Never extracted while hidden — do it now that this window shows the tab.
    const pendingView = view;
    if (pendingView && typeof pendingView._naptureExtractThemeColor === 'function'
      && pendingView.webContents && !pendingView.webContents.isDestroyed()
      && !pendingView.webContents.isLoading()) {
      try { pendingView._naptureExtractThemeColor(); } catch (e) {}
    }
    notifySystemPageTint(win);
    return;
  }
  if (view && typeof view._naptureSetMaskColor === 'function') {
    try { view._naptureSetMaskColor(color || 'transparent'); } catch (e) {}
  }
  try {
    win.webContents.send('theme-color-updated', { tabId, color: color || null });
  } catch (e) {}
  notifySystemPageTint(win);
}

// System pages have no page tone of their own. They inherit the most recent
// website tone in their window (or in the window that opened Settings), so the
// dynamic background survives while a utility page is in front.
ipcMain.handle('system-page-theme', (event) => {
  let dynamicEnabled = true;
  try { dynamicEnabled = getSetting('dynamicBackground', true) !== false; } catch (e) {}
  const contents = event && event.sender;
  let url = '';
  try { url = contents && contents.getURL ? (contents.getURL() || '') : ''; } catch (e) {}
  // Only the app's own pages ask; a website tab gets the neutral answer.
  if (!url.startsWith('napture://') && !url.startsWith('file://')) {
    return { ...systemPageTheme.buildTintPayload(null, dynamicEnabled), material: windowMaterialEnabled };
  }
  const tabId = findTabIdForWebContents(contents);
  let win = tabId ? getWindowByTabId(tabId) : BrowserWindow.fromWebContents(contents);
  const source = win && win._naptureTintSourceWindow;
  if (source && !source.isDestroyed()) win = source;
  return {
    ...systemPageTheme.buildTintPayload(resolveSystemPageTint(win), dynamicEnabled, isForceDarkModeActive()),
    material: windowMaterialEnabled
  };
});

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



// Replays a keystroke pressed in the page view into the chrome web contents so
// the focused editor field receives it even when native focus stayed on the
// parked page view.
function forwardEditingInputToChrome(win, input) {
  if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) return;
  const modifiers = [];
  if (input.shift) modifiers.push('shift');
  if (input.control) modifiers.push('control');
  if (input.alt) modifiers.push('alt');
  if (input.meta) modifiers.push('meta');
  try {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: input.key, modifiers });
    if (input.key.length === 1) {
      win.webContents.sendInputEvent({ type: 'char', keyCode: input.key, modifiers });
    }
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: input.key, modifiers });
  } catch (e) {}
}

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

    // Ctrl+F / Cmd+F -> Find in Page
    if (modifier && !input.shift && !input.alt && (key === 'f' || code === 'KeyF')) {
      event.preventDefault();
      findBar.open(targetWin);
      return;
    }

    // Ctrl+G / Cmd+G -> Next / Previous Match in the find bar
    if (modifier && !input.alt && (key === 'g' || code === 'KeyG') && findBar.isOpen(targetWin)) {
      event.preventDefault();
      findBar.findNext(targetWin, !input.shift);
      return;
    }

    // F3 / Shift+F3 -> Next / Previous Match, or open the find bar
    if (!modifier && !input.alt && (key === 'f3' || code === 'F3')) {
      event.preventDefault();
      if (findBar.isOpen(targetWin)) findBar.findNext(targetWin, !input.shift);
      else findBar.open(targetWin);
      return;
    }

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




// Wheel stepping over the toolbar badge sends an exact ladder level.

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
      background-color: #12131a;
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
      <span class="shortcut-label">${t('shortcuts_find_in_page')}</span>
      <div class="keys"><kbd>Ctrl</kbd><span>+</span><kbd>F</kbd></div>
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
  if (whatsNewWindow && whatsNewWindow !== exceptWindow && !whatsNewWindow.isDestroyed()) {
    try { whatsNewWindow.close(); } catch (e) { console.error('Error closing What\'s New window:', e); }
    whatsNewWindow = null;
  }
}

// Secondary windows, external links and language IPC.
require('./main/ipc/windows')({
  ipcMain,
  shell,
  getSetting,
  closeSecondaryWindows,
  openShortcutsWindow,
  openAboutWindow,
  openSettingsWindow,
  createBrowserWindow
});

// What's New card state, reopening the window, and its close/link bridge.
require('./main/ipc/whats-new')({
  ipcMain,
  BrowserWindow,
  shell,
  getSetting,
  setSetting,
  getWhatsNewCardState,
  openWhatsNewWindow,
  acknowledgeWhatsNewWindow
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
    backgroundColor: '#12131a',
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


let aboutWindow = null;

function getAboutHtml() {
  const platformName = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[process.platform] || process.platform;
  const archName = process.arch === 'ia32' ? 'x86' : process.arch;
  const { naptureVersion } = getAppVersions();
  const releaseInfo = versioning.getVersionInfo(naptureVersion);
  const aboutLogo = versioning.escapeHtmlText(releaseInfo.iconDataUrl || 'logo.png');
  const aboutHeading = versioning.escapeHtmlText(releaseInfo.hasName ? releaseInfo.displayName : t('napture_browser'));
  const aboutVersion = releaseInfo.hasName ? naptureVersion.replace(/^v/, '') : '1.0.0';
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
      background-color: #12131a;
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
      background: rgba(18, 19, 26, 0.6);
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
      background: rgba(18, 19, 26, 0.6);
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
    <img src="${aboutLogo}" alt="${t('napture_logo')}">
  </div>
  <h1>${aboutHeading}</h1>
  <div class="version-badge">${t('about_version_developer', { version: aboutVersion })}</div>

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


let settingsWindow = null;
let adblockCustomFilterReloader = null;

function getSettingsHtml() {
  // The Developer category exists only in unpackaged builds. Packaged
  // production and beta builds get a page with no dev nav entry or section.
  return buildSettingsPage({ devMode: !app.isPackaged, flatpak: runningInFlatpak });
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
    if (focusedWindow && !focusedWindow.isDestroyed() && getWindowState(focusedWindow)) {
      settingsWindow._naptureTintSourceWindow = focusedWindow;
    }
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
    backgroundColor: '#12131a',
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  lockNavigation(settingsWindow.webContents);

  if (focusedWindow && !focusedWindow.isDestroyed() && getWindowState(focusedWindow)) {
    settingsWindow._naptureTintSourceWindow = focusedWindow;
  }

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

let whatsNewWindow = null;
let whatsNewOwner = null;
let whatsNewPromptScheduled = false;
let whatsNewAcknowledged = false;
let appIsQuitting = false;
// Set while Settings > Delete Napture is closing windows and removing data.
// The normal window-all-closed/quit path must not run during that removal.
let deleteNaptureInProgress = false;

function getWhatsNewVersion() {
  try {
    const { naptureVersion } = getAppVersions();
    return whatsNew.normalizeVersion(naptureVersion || app.getVersion());
  } catch (e) {
    return whatsNew.normalizeVersion(app.getVersion());
  }
}

function getWhatsNewCardState() {
  const version = getWhatsNewVersion();
  const content = whatsNew.getWhatsNew(version);
  return whatsNew.resolveWhatsNewState(
    version,
    content,
    getSetting('whatsNewSeenVersion', ''),
    getSetting('whatsNewWidgetDismissedVersion', '')
  );
}

function markWhatsNewSeen(version) {
  const normalized = whatsNew.normalizeVersion(version || getWhatsNewVersion());
  try {
    if (normalized) setSetting('whatsNewSeenVersion', normalized);
  } catch (e) {}
  return normalized;
}

function notifyWhatsNewCard(win, show, version, options = {}) {
  if (!win || win.isDestroyed()) return;
  try {
    win.webContents.send('whats-new-card', {
      show: !!show,
      version: whatsNew.normalizeVersion(version || getWhatsNewVersion()),
      preview: !!(options && options.preview)
    });
  } catch (e) {}
}

function acknowledgeWhatsNewWindow(win) {
  if (!win || win.isDestroyed() || win !== whatsNewWindow) return false;
  whatsNewAcknowledged = true;
  return true;
}

function closeWhatsNewWindow() {
  if (!whatsNewWindow || whatsNewWindow.isDestroyed()) return false;
  try {
    whatsNewWindow.close();
  } catch (e) {
    return false;
  }
  return true;
}

function getWhatsNewPreviewInfo() {
  const version = getWhatsNewVersion();
  const content = whatsNew.getWhatsNew(version);
  return {
    version,
    available: content.available,
    reason: content.reason,
    markdownPath: path.join(content.root, content.directory || version, whatsNew.MARKDOWN_FILE)
  };
}

function openWhatsNewWindow(options = {}) {
  const version = whatsNew.normalizeVersion(options.version || getWhatsNewVersion());
  const content = whatsNew.getWhatsNew(version);
  if (!content.available) return false;
  // The dev console preview reads the same local NEW.md, but must not change
  // the user's seen/dismissed state or spawn the follow-up card.
  const preview = !!options.preview;
  whatsNewAcknowledged = false;

  const parent = options.parent && !options.parent.isDestroyed()
    ? options.parent
    : getMainWindow();

  if (whatsNewWindow && !whatsNewWindow.isDestroyed()) {
    whatsNewWindow.focus();
    return true;
  }

  // Compact reading width, matching the release-page layout. Clamp it to the
  // parent window when the browser itself is smaller than the preferred size.
  const bounds = parent && !parent.isDestroyed() ? parent.getBounds() : null;
  const width = bounds
    ? Math.max(420, Math.min(500, bounds.width - 80))
    : 500;
  const height = bounds
    ? Math.max(520, Math.min(760, bounds.height - 40))
    : 760;
  const x = bounds ? Math.round(bounds.x + (bounds.width - width) / 2) : undefined;
  const y = bounds ? Math.round(bounds.y + (bounds.height - height) / 2) : undefined;

  whatsNewOwner = parent && !parent.isDestroyed() ? parent : null;
  const htmlPath = path.join(app.getPath('userData'), 'whats-new.html');
  try {
    fs.writeFileSync(htmlPath, getWhatsNewHtml(content, { lang: getSetting('language', 'en-US') }), 'utf8');
    // The page is loaded from userData, so its script goes next to the HTML.
    fs.writeFileSync(
      path.join(app.getPath('userData'), 'whats-new-page.js'),
      fs.readFileSync(path.join(__dirname, 'pages', 'whats-new-page.js'), 'utf8'),
      'utf8'
    );
  } catch (e) {
    console.error('Failed to write What\'s New page:', e);
    whatsNewOwner = null;
    return false;
  }

  whatsNewWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    modal: false,
    frame: false,
    show: false,
    resizable: true,
    minimizable: true,
    maximizable: true,
    autoHideMenuBar: true,
    title: t('whats_new_title'),
    icon: path.join(__dirname, 'logo.png'),
    backgroundColor: '#0b0c10',
    webPreferences: {
      preload: path.join(__dirname, 'whats-new-preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  whatsNewWindow.setMenuBarVisibility(false);
  whatsNewWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  whatsNewWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!/^https?:\/\//i.test(targetUrl)) return;
    event.preventDefault();
    shell.openExternal(targetUrl).catch(() => {});
  });
  whatsNewWindow.once('ready-to-show', () => {
    if (whatsNewWindow && !whatsNewWindow.isDestroyed()) {
      whatsNewWindow.show();
      whatsNewWindow.focus();
    }
  });
  whatsNewWindow.on('closed', () => {
    whatsNewWindow = null;
    const owner = whatsNewOwner;
    const acknowledged = whatsNewAcknowledged;
    whatsNewOwner = null;
    whatsNewAcknowledged = false;
    // Quitting with the page still open is not a dismissal: leave the version
    // unseen so the next launch shows it again.
    if (appIsQuitting) return;
    if (preview) {
      // A preview does not mark the version seen or dismissals as permanent.
      // X still demonstrates the follow-up card; "Got it" removes it.
      notifyWhatsNewCard(owner, !acknowledged, version, { preview: true });
      return;
    }
    // Dismissing the full screen page is what marks the version as seen; until
    // then a relaunch can show it again. "Got it" is an explicit
    // acknowledgment, so it also removes the reminder card; X/Escape leaves the
    // card behind instead.
    const normalized = markWhatsNewSeen(version);
    if (acknowledged) {
      try {
        setSetting('whatsNewWidgetDismissedVersion', normalized);
      } catch (e) {}
      notifyWhatsNewCard(owner, false, normalized);
      return;
    }
    const dismissed = whatsNew.normalizeVersion(getSetting('whatsNewWidgetDismissedVersion', ''));
    if (content.available && normalized !== dismissed) {
      notifyWhatsNewCard(owner, true, normalized);
    }
  });

  whatsNewWindow.loadFile(htmlPath);
  return true;
}

function scheduleWhatsNewPrompt(win) {
  if (whatsNewPromptScheduled) return;
  whatsNewPromptScheduled = true;
  setTimeout(() => {
    if (!win || win.isDestroyed()) return;
    const version = getWhatsNewVersion();
    const content = whatsNew.getWhatsNew(version);
    if (!content.available) return;
    if (devConsoleState.whatsNew) {
      openWhatsNewWindow({ parent: win, version, preview: true });
      return;
    }
    const state = whatsNew.resolveWhatsNewState(
      version,
      content,
      getSetting('whatsNewSeenVersion', ''),
      getSetting('whatsNewWidgetDismissedVersion', '')
    );
    if (state.autoShow) {
      openWhatsNewWindow({ parent: win, version });
    } else if (state.showCard) {
      notifyWhatsNewCard(win, true, version);
    }
  }, 900);
}

// ---- First-run setup window ----
// Setup runs in its own window, painted from the design system like the What's
// New and updater windows. While it is up the browser window is closed: a new
// profile has nothing to browse yet, and setup should be the only thing on
// screen. Finishing, skipping or closing it opens a fresh browser window.
let onboardingWindow = null;

function isOnboardingOpen() {
  return !!(onboardingWindow && !onboardingWindow.isDestroyed());
}

function closeOnboardingWindow() {
  if (!isOnboardingOpen()) return false;
  try {
    onboardingWindow.close();
  } catch (e) {
    return false;
  }
  return true;
}

// Called once the wizard has saved its choices: swap the window for the browser.
function finishOnboarding() {
  // Open the browser first. Closing the last browser window quits the app, so
  // there must never be a moment with no window at all.
  createBrowserWindow();
  closeOnboardingWindow();
}

function openOnboardingWindow() {
  if (isOnboardingOpen()) {
    try {
      onboardingWindow.show();
      onboardingWindow.focus();
    } catch (e) {}
    return true;
  }

  const htmlPath = path.join(app.getPath('userData'), 'onboarding.html');
  try {
    fs.writeFileSync(htmlPath, onboarding.buildOnboardingPage(), 'utf8');
    // The page is loaded from userData, so its scripts go next to the HTML.
    for (const name of ['onboarding-page.js', 'onboarding-shared.js']) {
      const source = name === 'onboarding-shared.js' ? 'shared-ui.js' : name;
      fs.writeFileSync(
        path.join(app.getPath('userData'), name),
        fs.readFileSync(path.join(__dirname, 'pages', source), 'utf8'),
        'utf8'
      );
    }
  } catch (e) {
    console.error('Failed to write the setup page:', e);
    return false;
  }

  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1040, Math.max(760, workArea.width - 120));
  const height = Math.min(780, Math.max(560, workArea.height - 100));

  onboardingWindow = new BrowserWindow({
    width,
    height,
    minWidth: 760,
    minHeight: 560,
    show: false,
    frame: false,
    resizable: true,
    minimizable: true,
    maximizable: true,
    autoHideMenuBar: true,
    title: 'Set up Napture',
    icon: path.join(__dirname, 'logo.png'),
    backgroundColor: '#0b0c10',
    webPreferences: {
      preload: path.join(__dirname, 'onboarding-preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  onboardingWindow.setMenuBarVisibility(false);
  onboardingWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  onboardingWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  onboardingWindow.once('ready-to-show', () => {
    if (isOnboardingOpen()) {
      onboardingWindow.show();
      onboardingWindow.focus();
      try { startupWindow.close(); } catch (e) {}
    }
  });
  onboardingWindow.on('closed', () => {
    onboardingWindow = null;
    if (appIsQuitting) return;
    if (browserWindows.size > 0) return;
    if (isImporting || updater.isUpdating()) return;
    // Closed with the window button instead of the wizard's own controls: treat
    // it as skipping setup so the next launch does not ask again.
    try {
      if (getSetting('onboardingComplete', true) === false) setSetting('onboardingComplete', true);
    } catch (e) {}
    createBrowserWindow();
  });

  // Setup replaces the browser: the Napture window closes while the wizard is
  // open and a new one opens when setup leaves.
  for (const win of Array.from(browserWindows)) {
    if (win && !win.isDestroyed()) {
      try { win.close(); } catch (e) {}
    }
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    try { settingsWindow.close(); } catch (e) {}
  }

  onboardingWindow.loadFile(htmlPath);
  return true;
}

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

const pendingExtensionInstalls = new Set();

function showBrowserToast(win, message) {
  if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed() || !message) return;
  try { win.webContents.send('show-toast', String(message)); } catch (e) {}
}

function storeExtensionPromptInfo(webContents, url) {
  const parsed = extensionHost.parseStorePageUrl(url);
  if (!parsed) return null;
  let title = '';
  try { title = webContents && !webContents.isDestroyed() ? String(webContents.getTitle() || '').trim() : ''; } catch (e) {}
  const cleanedTitle = title.replace(/\s*[-–—|]\s*Chrome Web Store.*$/i, '').trim();
  const name = parsed.name || (cleanedTitle && cleanedTitle.toLowerCase() !== 'chrome web store' ? cleanedTitle : '') || parsed.id;
  return { id: parsed.id, name };
}

async function installExtensionFromStorePage(win, info) {
  if (!info || !info.id || pendingExtensionInstalls.has(info.id)) return;
  if (extensionHost.getDescriptor(info.id)) {
    addExtensionToolbarButton(extensionHost.getDescriptor(info.id));
    broadcastExtensionsChanged();
    return;
  }
  pendingExtensionInstalls.add(info.id);
  try {
    const ext = await extensionHost.installFromStore(info.id);
    addExtensionToolbarButton(ext);
    broadcastExtensionsChanged();
    refreshExtensionContextMenus(ext.id).catch(() => {});
    showBrowserToast(win, (ext && ext.name ? ext.name : (info.name || 'Extension')) + ' ' + t('extension_installed_toast'));
  } catch (err) {
    console.error('[Extensions] Install from store page failed:', err && err.message);
    const reason = String((err && err.message) || err || 'Unknown error')
      .replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    showBrowserToast(win, t('extension_install_failed', { reason }));
  } finally {
    pendingExtensionInstalls.delete(info.id);
  }
}

// Visiting a Chrome Web Store detail page offers to install that extension,
// using the same card as site permission prompts. A dismissed prompt stays
// dismissed for that page until the tab navigates again.
function maybePromptStoreExtensionInstall(webContents, tabId, url) {
  if (!webContents || webContents.isDestroyed()) return;
  const info = storeExtensionPromptInfo(webContents, url);
  if (!info) return;
  const view = tabViews.get(tabId);
  if (!view || view.webContents !== webContents) return;
  if (extensionHost.getDescriptor(info.id) || pendingExtensionInstalls.has(info.id)) return;
  const win = getWindowByTabId(tabId);
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state || state.activeTabId !== tabId) return;
  if (view._naptureStorePromptDismissedId === info.id) return;
  requestExtensionInstallPrompt(win, webContents, info)
    .then((answer) => {
      if (answer === 'install') return installExtensionFromStorePage(win, info);
      if ((answer === 'cancel' || answer === 'dismiss') && view.webContents === webContents) {
        view._naptureStorePromptDismissedId = info.id;
      }
      return undefined;
    })
    .catch(() => {});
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
// Popups paint their own background; this blank white shows through for pages
// that do not.
const EXTENSION_POPUP_BACKGROUND = '#ffffff';
// Menus use a 10px radius with a 1px outline, so extension popups match them.
const EXTENSION_POPUP_RADIUS = 10;
const EXTENSION_POPUP_BORDER_WIDTH = 1;
// A neutral hairline stays visible over both light and dark extension UI.
const EXTENSION_POPUP_BORDER_COLOR = 'rgba(128, 128, 128, 0.35)';

// Extension popups follow the browser's Default zoom so their UI is scaled like
// the pages next to them (zoom already accounts for the display scale factor).
function getExtensionPopupZoom() {
  try {
    const factor = parseInt(getRequestSettings().defaultZoom, 10) / 100;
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
    glance.raiseForWindow(parentWin);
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
  try { glance.raiseForWindow(parentWin); } catch (e) {}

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
    if (!view || !view.webContents || view.webContents.isDestroyed()) return '';
    return getWebContentsDisplayUrl(view.webContents);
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
        url = getDisplayUrl(info.url) || url;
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
function extensionIdFromWebContents(senderWebContents, senderFrame) {
  const urls = [];
  try { if (senderFrame && senderFrame.url) urls.push(senderFrame.url); } catch (e) {}
  try {
    if (senderWebContents && !senderWebContents.isDestroyed()) urls.push(senderWebContents.getURL() || '');
  } catch (e) {}
  try {
    const frameUrl = senderWebContents && senderWebContents.mainFrame && senderWebContents.mainFrame.url;
    if (frameUrl) urls.push(frameUrl);
  } catch (e) {}
  for (const url of urls) {
    const match = /^chrome-extension:\/\/([^/?#]+)/.exec(url);
    if (match) return match[1];
  }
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
  const match = String(pattern).match(/^(\*|https?|file|ftp|chrome-extension):\/\/([^/]*)(\/.*)?$/i);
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

// Extension popup, tabs/windows bridge and store IPC.
require('./main/ipc/extensions')({
  ipcMain,
  BrowserWindow,
  settingsFile: path.join(app.getPath('userData'), 'settings.html'),
  browserWindows,
  getWindowFromWebContents,
  getWindowState,
  tabViews,
  extensionHost,
  openExtensionTab,
  openExtensionPopup,
  getExtensionTargetWindow,
  collectExtensionTabs,
  collectExtensionWindows,
  getWindowTabsSnapshot,
  extensionIdFromWebContents,
  refreshExtensionContextMenus,
  extensionTabs,
  findRealTabLocation,
  tabMatchesQuery,
  addExtensionToolbarButton,
  removeExtensionToolbarButton,
  broadcastExtensionsChanged,
  destroyExtensionPopupsForExtension,
  extensionContextMenus,
  extensionMenuSyncAt,
  fitExtensionPopupToContent,
  extensionPopupSizeFor,
  hideExtensionPopup,
  suspendedExtensionPopups,
  getExtensionPopupView: () => extensionPopupView,
  getExtensionPopupZoomFactor: () => extensionPopupZoomFactor
});

// Side page for Custom Links opened in sidebar mode.
const sidePageIpc = require('./main/ipc/side-page')({
  ipcMain,
  BrowserWindow,
  getWindowFromWebContents,
  getWindowState,
  getPooledView,
  replenishViewPool,
  rememberTabContainer,
  setupTabView,
  desktopUserAgent: cleanUserAgent,
  getDesktopUserAgent: () => cleanUserAgent,
  setViewBackgroundThrottled,
  stopTabPlayback,
  stopMediaVideoStream,
  broadcastMediaState,
  syncMediaStateToWindows,
  tabViews,
  tabFavicons,
  tabThemeColors,
  tabContainers,
  mediaSessionTabIds,
  mediaFrameByTabId,
  getCachedMediaInfo: () => cachedMediaInfo,
  setCachedMediaInfo: (value) => { cachedMediaInfo = value; },
  getLastActiveMediaTabId: () => lastActiveMediaTabId,
  setLastActiveMediaTabId: (value) => { lastActiveMediaTabId = value; },
  closeGlanceForTab: (tabId, options) => glance.closeForTab(tabId, options || {}),
  layoutGlanceForWindow: (win) => { try { glance.layoutForWindow(win); } catch (e) {} }
});



// Preference read/write, default browser and Widevine IPC.
require('./main/ipc/preferences')({
  ipcMain,
  app,
  BrowserWindow,
  shell,
  dialog,
  fs,
  path,
  getAllSettings,
  containerStore,
  getWidevineStatus,
  browserWindows,
  tabViews,
  customBackgroundRules,
  setSetting,
  saveAllSettings,
  applyPerformanceMode,
  getAllBrowserSessions,
  broadcastSettingChanged,
  broadcastLanguageChanged,
  refreshAllTabBackgrounds,
  scheduleDebouncedSyncPush,
  i18n,
  t,
  getMainWindow,
  ensureLinuxDesktopFile,
  registerWindowsBrowser,
  getSettingsWindow: () => settingsWindow,
  getAdblockCustomFilterReloader: () => adblockCustomFilterReloader,
  onAutoDownloadSettingChanged: () => {
    try { updater.applyAutoDownloadSetting(); } catch (e) {}
  },
  onUserAgentSettingChanged: applyUserAgentSetting,
  onBlockAiSettingsChanged: applyBlockAiToAllTabs,
  onNetworkLimiterSettingsChanged: () => networkLimiter.apply(),
  onForceDarkModeSettingChanged: applyForceDarkModeToAllTabs
});

// The first-run tour draws over the window it explains. It is created once for
// the whole app and attaches itself to the window that starts it.
let tourThanksWindow = null;

function closeTourSiteTab(win) {
  try {
    if (win && !win.isDestroyed()) win.webContents.send('tour-close-site');
  } catch (e) {}
}

// The tour's final Done closes the napture.xyz demo tab, then shows the same
// small rounded window the updater and importer use. The page owns the
// confetti and the Done button; this function only creates and centers it.
function openTourThanksWindow() {
  if (tourThanksWindow && !tourThanksWindow.isDestroyed()) {
    try {
      tourThanksWindow.show();
      tourThanksWindow.focus();
    } catch (e) {}
    return tourThanksWindow;
  }

  let logoBase64 = '';
  try {
    const logoPath = path.join(__dirname, 'logo.png');
    if (fs.existsSync(logoPath)) logoBase64 = fs.readFileSync(logoPath).toString('base64');
  } catch (e) {}

  const win = new BrowserWindow({
    width: 460,
    height: 296,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    title: 'Thanks for installing Napture',
    icon: path.join(__dirname, 'logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'tour-thanks-preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  lockNavigation(win.webContents);
  tourThanksWindow = win;
  win.on('closed', () => {
    if (tourThanksWindow === win) tourThanksWindow = null;
  });

  try {
    const htmlPath = path.join(app.getPath('userData'), 'tour-thanks.html');
    fs.writeFileSync(htmlPath, buildTourThanksPage(logoBase64), 'utf8');
    fs.writeFileSync(
      path.join(app.getPath('userData'), 'tour-thanks-page.js'),
      fs.readFileSync(path.join(__dirname, 'pages', 'tour-thanks-page.js'), 'utf8'),
      'utf8'
    );
    win.loadFile(htmlPath);
  } catch (e) {
    console.error('Failed to write/load the tour thank-you page:', e);
  }

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    win.show();
    win.focus();
  });
  return win;
}

const tourOverlay = createTourOverlay({
  app,
  WebContentsView,
  ipcMain,
  getSetting,
  setSetting,
  getActiveView,
  getMainWindow,
  hideContextMenu,
  hideOmnibarPopup,
  finishTour: (win) => {
    closeTourSiteTab(win);
    // Let the site tab leave before the thank-you card appears over it.
    setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      openTourThanksWindow();
    }, 220);
  }
});

// First-run setup window: every choice is sent in one call so the profile is
// either fully configured or left untouched, and the window then hands the
// screen back to the browser.
onboarding.registerOnboardingIpc({
  ipcMain,
  setSetting,
  broadcastSettingChanged,
  finishOnboarding,
  closeOnboardingWindow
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
  ${cspMeta(filePageCsp())}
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
      ${logoBase64 ? `<img src="data:image/png;base64,${logoBase64}" class="brand-logo" alt="Napture Logo">` : ''}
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

  <script src="./importer-page.js"></script>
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
      preload: path.join(__dirname, 'importer-preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  lockNavigation(importerWindow.webContents);

  importerWindow.on('closed', () => {
    importerWindow = null;
  });

  const importerHtmlPath = path.join(app.getPath('userData'), 'importer.html');
  fs.writeFileSync(importerHtmlPath, getImporterHtml(logoBase64, browserName), 'utf8');
  // The page loads its code from a sibling file, so the policy can stay strict.
  fs.writeFileSync(
    path.join(app.getPath('userData'), 'importer-page.js'),
    fs.readFileSync(path.join(__dirname, 'pages', 'importer-page.js'), 'utf8'),
    'utf8'
  );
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

let syncProgressWindow = null;

function getSyncProgressHtml(logoBase64) {
  return `<!DOCTYPE html>
<html lang="en" data-nb-surface="chrome">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${cspMeta(filePageCsp())}
  <title>Napture Sync</title>
  <style>
    /* Tokens and components: napture/styles/design-system.css */
    ${getDesignSystemCss()}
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
    .sync-actions {
      display: flex;
      justify-content: flex-end;
      gap: var(--nb-space-4);
      margin-top: var(--nb-space-6);
      -webkit-app-region: no-drag;
    }
    .sync-btn {
      -webkit-app-region: no-drag;
      min-width: 84px;
      padding: 7px 14px;
      border-radius: var(--nb-radius-full);
      border: 1px solid var(--nb-border);
      background: var(--nb-bg-input);
      color: var(--nb-text-primary);
      font-family: var(--nb-font-sans);
      font-size: var(--nb-text-xs);
      font-weight: 600;
      cursor: pointer;
    }
    .sync-btn:hover { border-color: var(--nb-accent); }
    .sync-btn:disabled { opacity: 0.6; cursor: default; }
    .sync-btn-primary {
      border-color: transparent;
      background: linear-gradient(90deg, var(--nb-accent-hover) 0%, var(--nb-accent) 100%);
      color: #fff;
      box-shadow: 0 0 12px var(--nb-accent-glow);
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
      ${logoBase64 ? `<img src="data:image/png;base64,${logoBase64}" class="brand-logo" alt="Napture Logo">` : ''}
      <span class="brand-title">Napture Sync</span>
    </header>

    <main class="importer-body">
      <div class="status-title" id="status-title">First sync</div>
      <div class="status-subtitle" id="status-subtitle">Starting the first sync…</div>

      <div class="progress-track">
        <div class="progress-fill indeterminate" id="progress-bar"></div>
      </div>

      <div class="metrics-row">
        <span id="stage-val">Preparing…</span>
        <span id="time-val">Please wait…</span>
      </div>

      <div class="sync-actions">
        <button class="sync-btn sync-btn-primary" id="sync-close" hidden>Close</button>
        <button class="sync-btn" id="sync-cancel">Cancel</button>
      </div>
    </main>
  </div>

  <script src="./sync-progress-page.js"></script>
</body>
</html>`;
}

function createSyncProgressWindow() {
  if (syncProgressWindow && !syncProgressWindow.isDestroyed()) {
    try { syncProgressWindow.show(); syncProgressWindow.focus(); } catch (e) {}
    return Promise.resolve(syncProgressWindow);
  }

  let logoBase64 = '';
  try {
    const logoPath = path.join(__dirname, 'logo.png');
    if (fs.existsSync(logoPath)) {
      logoBase64 = fs.readFileSync(logoPath).toString('base64');
    }
  } catch (e) {}

  syncProgressWindow = new BrowserWindow({
    width: 460,
    height: 318,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, 'logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'sync-progress-preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  lockNavigation(syncProgressWindow.webContents);

  syncProgressWindow.on('closed', () => {
    syncProgressWindow = null;
  });

  const syncHtmlPath = path.join(app.getPath('userData'), 'sync-progress.html');
  fs.writeFileSync(syncHtmlPath, getSyncProgressHtml(logoBase64), 'utf8');
  fs.writeFileSync(
    path.join(app.getPath('userData'), 'sync-progress-page.js'),
    fs.readFileSync(path.join(__dirname, 'pages', 'sync-progress-page.js'), 'utf8'),
    'utf8'
  );
  syncProgressWindow.loadFile(syncHtmlPath);

  return new Promise((resolve) => {
    const onReady = () => {
      if (syncProgressWindow && !syncProgressWindow.isDestroyed()) {
        syncProgressWindow.show();
      }
      setTimeout(() => resolve(syncProgressWindow), 150);
    };

    if (syncProgressWindow.webContents.isLoading()) {
      syncProgressWindow.once('ready-to-show', onReady);
    } else {
      onReady();
    }
  });
}

function sendSyncProgress(data) {
  if (syncProgressWindow && !syncProgressWindow.isDestroyed()) {
    try { syncProgressWindow.webContents.send('sync-progress', data); } catch (e) {}
  }
  if (startupSync && typeof startupSync.isRunning === 'function' && startupSync.isRunning()) {
    try { startupWindow.setStatus(progressToStartupStatus(data)); } catch (e) {}
  }
}

function closeSyncProgressWindow() {
  if (syncProgressWindow && !syncProgressWindow.isDestroyed()) {
    syncProgressWindow.close();
  }
  syncProgressWindow = null;
}

// Bookmark file and browser data import IPC.
require('./main/ipc/import')({
  ipcMain,
  BrowserWindow,
  browserWindows,
  createBrowserWindow,
  createImporterWindow,
  decryptChromiumCookieValue,
  dialog,
  findDirsWithFile,
  fs,
  getMainWindow,
  path,
  session,
  t,
  getSettingsWindow: () => settingsWindow,
  setIsImporting: (value) => { isImporting = value; }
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
// A download name becomes one plain file name: no folder part, no leading dot
// or separator, and no separator left anywhere. The extension stays.
function safeDownloadFileName(rawName) {
  const segments = String(rawName || '').split(/[\\/]+/);
  let name = segments[segments.length - 1] || '';
  name = name.replace(/^[.\s]+/, '');
  name = name.replace(/[\\/]+/g, '_');
  name = name.trim();
  return name || 'download';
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


// Bookmark, session and pinned-site IPC.
require('./main/ipc/bookmarks')({
  ipcMain,
  BrowserWindow,
  getWindowState,
  getSetting,
  db: require('./db/history'),
  scheduleDebouncedSyncPush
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
          const infoUrl = info && getDisplayUrl(info.url);
          if (infoUrl && !isWelcomeUrl(infoUrl)) {
            tabsToSave.push({
              id: tabId,
              url: infoUrl,
              title: info.title || 'New Tab',
              // Mark pins so a restart does not restore them as regular tabs.
              isPinned: state.pinnedTabs && state.pinnedTabs.has(tabId) ? 1 : 0,
              containerId: getTabContainerId(tabId)
            });
          }
          continue;
        }
        const sessionUrl = getWebContentsDisplayUrl(view.webContents);
        if (!sessionUrl || isWelcomeUrl(sessionUrl)) continue;
        const title = view.webContents.getTitle() || 'New Tab';
        tabsToSave.push({
          id: tabId,
          url: sessionUrl,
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

// ---- Container tabs ----
// Firefox's context identities are extension metadata plus an isolated cookie
// store. Napture owns both sides natively: these handlers manage the metadata,
// while WebContentsViews are created with a per-container persistent partition.
// Container tab IPC.
require('./main/ipc/containers')({
  ipcMain,
  containerStore,
  getContainerState,
  registerExtensionsForSession,
  broadcastContainersChanged,
  closeTabsInContainer,
  destroyViewPool,
  ensureContainerSessionConfigured
});


// ---- Per-site data (Settings > Site settings) ----
// Each container has its own cookie jar and storage, so the site list, cache
// and permission records are scoped to the selected container. Browsing history
// is shared by the whole browser and is only shown for the default profile.
require('./main/ipc/site-data')({
  ipcMain,
  session,
  containerStore,
  siteData,
  historyDb: require('./db/history'),
  clearAllHistory,
  readSitePermissions,
  writeSitePermissions,
  readAdBlockAllowlist,
  blockAi,
  readBlockAiSettings,
  broadcastSiteDataChanged,
  getPageActionTarget,
  reloadTabsForSite
});
// Built-in Block AI per-site overrides (Settings > Site settings).
require('./main/ipc/block-ai')({
  ipcMain,
  siteData,
  blockAi,
  readBlockAiSites,
  writeBlockAiSites,
  readBlockAiSettings,
  reloadTabsForSite,
  applyBlockAiToAllTabs,
  broadcastSiteDataChanged,
  getPageActionTarget
});
// Link-bar permission badges and the three-dot Permissions submenu.
require('./main/ipc/permissions')({
  ipcMain,
  siteData,
  readSitePermissions,
  writeSitePermissions,
  recordSitePermission,
  getSitePermissionDecision,
  getPageActionTarget,
  getContainerForWebContents,
  broadcastSiteDataChanged,
  reloadTabsForSite
});
// Settings reset and database maintenance IPC.
require('./main/ipc/settings')({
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
  setDownloadHistory: (history) => { downloadHistory = history; },
  syncEngine,
  getAllBrowserSessions,
  tabContainers,
  destroyViewPool,
  browserWindows,
  getWindowState,
  tabViews,
  getSettingsWindow: () => settingsWindow,
  onBlockAiSettingsChanged: applyBlockAiToAllTabs,
  onUserAgentSettingChanged: applyUserAgentSetting,
  onNetworkLimiterSettingsChanged: () => networkLimiter.apply(),
  onForceDarkModeSettingChanged: applyForceDarkModeToAllTabs
});

// Delete Napture: removes all Napture data and uninstalls the app. Only the
// Settings window can call it and it needs the typed DELETE confirmation.
require('./main/ipc/delete-napture')({
  ipcMain,
  app,
  BrowserWindow,
  dialog,
  fs,
  path,
  os: require('os'),
  process,
  childProcess: require('child_process'),
  browserWindows,
  getSettingsWindow: () => settingsWindow,
  getAllBrowserSessions,
  setDeleting: (value) => { deleteNaptureInProgress = !!value; }
});

// Development tooling for Settings > Developer. Registered only when the app is
// unpackaged: packaged production and beta builds have no IPC surface for it,
// so the buttons cannot run even if a stale settings page calls the channels.
if (!app.isPackaged) {
  try {
    require('./main/ipc/dev-tools')({
      ipcMain,
      app,
      shell,
      fs,
      path,
      getSetting,
      setSetting,
      historyDb: require('./db/history'),
      containerStore,
      getArchivePath,
      broadcastSettingChanged,
      broadcastContainersChanged,
      browserWindows,
      getWindowState,
      getActiveView,
      getMainWindow,
      runMemorySaver,
      DEFAULT_MEMORY_TARGET_MB,
      classifyMemoryPressure
    });
  } catch (err) {
    console.warn('[DevTools] Failed to register developer IPC:', err);
  }
}

// Byte counts for download rows: 512 B, 12 KB, 5.4 MB, 1.2 GB.
function formatDownloadAmount(bytes) {
  const value = Number(bytes);
  if (!isFinite(value) || value <= 0) return '';
  if (value >= 1024 * 1024 * 1024) return (value / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
  if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB';
  if (value >= 1024) return Math.round(value / 1024) + ' KB';
  return Math.round(value) + ' B';
}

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
  const now = Date.now();
  const elapsed = now - (broadcastDownloadUpdated.lastAt || 0);
  // Chromium reports download progress many times a second and each update
  // carries the whole history (including file icons). Coalesce bursts to five
  // a second, and always deliver one trailing publish with the final state.
  if (elapsed < 200) {
    if (!broadcastDownloadUpdated.timer) {
      broadcastDownloadUpdated.timer = setTimeout(() => {
        broadcastDownloadUpdated.timer = null;
        broadcastDownloadUpdated();
      }, 200 - elapsed);
      if (broadcastDownloadUpdated.timer.unref) broadcastDownloadUpdated.timer.unref();
    }
    return;
  }
  broadcastDownloadUpdated.lastAt = now;

  try {
    const electronModule = require('electron');
    const wcModule = (typeof webContents !== 'undefined' && webContents) || (electronModule && electronModule.webContents);
    const allContents = (wcModule && typeof wcModule.getAllWebContents === 'function')
      ? wcModule.getAllWebContents()
      : [];
    for (const wc of allContents) {
      try {
        if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) continue;
        // Only the browser chrome and Napture's own pages consume this; sending
        // the history to every website renderer serialized it for nothing.
        const url = wc.getURL ? wc.getURL() : '';
        if (url && /^https?:/i.test(url)) continue;
        wc.send('download-updated', downloadHistory);
      } catch (e) {}
    }
    // The downloads menu is a separate view that does not share this channel,
    // so an open one has to be repainted with the new progress itself.
    for (const win of browserWindows) {
      try {
        if (win && !win.isDestroyed()) refreshDownloadsPopup(win);
      } catch (e) {}
    }
  } catch (e) {
    console.error('Failed to broadcast download update:', e);
  }
}

// Download IPC (history, pause/resume/cancel, file reveal).
require('./main/ipc/downloads')({
  ipcMain,
  app,
  fs,
  path,
  shell: shellForFlatpak(shell, runningInFlatpak),
  dialog,
  BrowserWindow,
  getWindowFromWebContents,
  getWindowState,
  hideOmnibarPopup,
  t,
  getSetting,
  saveDownloadHistory,
  broadcastDownloadUpdated,
  activeDownloadItems,
  activeMediaDownloads,
  getDownloadHistory: () => downloadHistory,
  setDownloadHistory: (next) => { downloadHistory = next; }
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


// History IPC.
require('./main/ipc/history')({
  ipcMain,
  searchHistory,
  deleteHistoryItem,
  deleteHistoryItems,
  clearAllHistory
});

// --- Napture Sync v1 wiring ---
let userSyncDebounceTimer = null;
function scheduleDebouncedSyncPush() {
  clearTimeout(userSyncDebounceTimer);
  userSyncDebounceTimer = setTimeout(() => {
    // Startup sync is already running; do not queue a second full pass for
    // changes that the startup sync itself just applied.
    if (startupSync && typeof startupSync.isRunning === 'function' && startupSync.isRunning()) {
      scheduleDebouncedSyncPush();
      return;
    }
    syncEngine.syncNow().catch(() => {});
  }, 400);
}
setHistoryChangeListener(scheduleDebouncedSyncPush);

// The installed extensions list is sent as information only. Each computer
// keeps its own extensions.
syncEngine.setExtensionsAdapter({
  get: () => extensionHost.list().map((ext) => ({ id: ext.id, name: ext.name, version: ext.version }))
});

// Full cookies and sign-in tokens are synced inside each container's own
// session, so a site can stay signed in as a different account per container.
function getSyncSessionForContainer(containerId) {
  const id = containerStore.normalizeContainerId(containerId);
  try {
    if (id === containerStore.DEFAULT_CONTAINER_ID) return session.defaultSession;
    if (!containerStore.getContainer(id)) return null;
    return ensureContainerSessionConfigured(id);
  } catch (e) {
    return null;
  }
}

function buildSyncCookieUrl(cookie) {
  const host = String((cookie && cookie.domain) || '').replace(/^\./, '');
  const cookiePath = cookie && typeof cookie.path === 'string' && cookie.path.startsWith('/') ? cookie.path : '/';
  return `${cookie && cookie.secure ? 'https' : 'http'}://${host}${cookiePath}`;
}

syncEngine.setCookiesAdapter({
  list: async () => {
    const out = [];
    const sessions = [{ containerId: containerStore.DEFAULT_CONTAINER_ID, targetSession: session.defaultSession }];
    for (const container of containerStore.getContainers()) {
      try {
        sessions.push({ containerId: container.id, targetSession: ensureContainerSessionConfigured(container.id) });
      } catch (e) {}
    }
    for (const { containerId, targetSession } of sessions) {
      if (!targetSession || !targetSession.cookies || typeof targetSession.cookies.get !== 'function') continue;
      try {
        const cookies = await targetSession.cookies.get({});
        for (const cookie of cookies || []) out.push({ ...cookie, containerId });
      } catch (e) {}
    }
    return out;
  },
  set: async (cookie) => {
    const targetSession = getSyncSessionForContainer(cookie && cookie.containerId);
    if (!targetSession || !targetSession.cookies || typeof targetSession.cookies.set !== 'function') return;
    const details = {
      url: buildSyncCookieUrl(cookie),
      name: cookie.name,
      value: cookie.value,
      path: cookie.path || '/',
      secure: cookie.secure === true,
      httpOnly: cookie.httpOnly === true
    };
    if (cookie.domain) details.domain = cookie.domain;
    if (typeof cookie.expirationDate === 'number' && cookie.expirationDate > 0) details.expirationDate = cookie.expirationDate;
    if (['unspecified', 'no_restriction', 'lax', 'strict'].includes(cookie.sameSite)) details.sameSite = cookie.sameSite;
    await targetSession.cookies.set(details);
  },
  remove: async (cookie) => {
    const targetSession = getSyncSessionForContainer(cookie && cookie.containerId);
    if (!targetSession || !targetSession.cookies || typeof targetSession.cookies.remove !== 'function') return;
    await targetSession.cookies.remove(buildSyncCookieUrl(cookie), cookie.name);
  }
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
    if (Object.prototype.hasOwnProperty.call(s, 'containers') || Object.prototype.hasOwnProperty.call(s, 'containerSites')) {
      try { broadcastContainersChanged(); } catch (e) {}
    }
    if (s.blockAi !== undefined || s.blockAiFeatures !== undefined || s.blockAiSites !== undefined) {
      try { applyBlockAiToAllTabs(); } catch (e) {}
    }
    if (s.sendNaptureUserAgent !== undefined) {
      try { applyUserAgentSetting(s.sendNaptureUserAgent); } catch (e) {}
    }
    if (s.networkLimiterEnabled !== undefined || s.networkLimiterCap !== undefined) {
      try { networkLimiter.apply(); } catch (e) {}
    }
    if (s.forceDarkMode !== undefined) {
      try { applyForceDarkModeToAllTabs(); } catch (e) {}
    }
    if (s.customFilters !== undefined) {
      try {
        if (typeof adblockCustomFilterReloader === 'function') {
          adblockCustomFilterReloader(getSetting('customFilters', ''));
        }
      } catch (e) {}
    }
    if (s.customBackgroundRules !== undefined || s.dynamicBackground !== undefined) {
      try { refreshAllTabBackgrounds(); } catch (e) {}
    }
    if (s.autoDownloadUpdates !== undefined) {
      try { updater.applyAutoDownloadSetting(); } catch (e) {}
    }
    if (s.language) {
      try {
        i18n.setActiveLanguage(s.language);
        broadcastLanguageChanged(s.language);
      } catch (e) {}
    }
    broadcastSettingChanged('ALL', getAllSettings());
  }

  BrowserWindow.getAllWindows().forEach(win => {
    if (!win.isDestroyed()) {
      win.webContents.send('browser-data-imported', data);
    }
  });
});

// Napture Sync v1 IPC.
require('./main/ipc/sync')({
  ipcMain,
  syncEngine,
  createSyncProgressWindow,
  sendSyncProgress,
  closeSyncProgressWindow
});

// Grimoire link: a paired Kindle running Grimoire, its notebooks, and napture://grimoire.
const { GrimoireLink } = require('./grimoire-link');
const grimoireLink = new GrimoireLink({
  settings: { get: getSetting, set: setSetting },
  // Each pairing record (it holds the link's long-term key) is stored only sealed with the OS's key
  // store; without one, Napture does not pair.
  safeStorage: require('electron').safeStorage,
  cacheDir: path.join(app.getPath('userData'), 'grimoire-cache'),
  // The Kindle says its Library changed: every page that has the shelf open reads it again now,
  // instead of waiting for its own poll. The answer comes sealed in the Kindle's session.
  onLibraryChange: (linkId) => {
    BrowserWindow.getAllWindows().forEach((win) => {
      if (win.isDestroyed()) return;
      try { win.webContents.send('grimoire:changed', { linkId }); } catch (e) {}
    });
  },
  log: (...args) => console.warn('[grimoire]', ...args)
});
require('./main/ipc/grimoire')({
  ipcMain,
  link: grimoireLink,
  live: grimoireLive,
  getMainWindow,
  dialog,
  // The settings window's page (openSettingsWindow writes it there): its Grimoire section uses the link.
  settingsFile: path.join(app.getPath('userData'), 'settings.html')
});
if (app.isReady()) grimoireLink.start();
else app.whenReady().then(() => grimoireLink.start());

// Omnibar popup and page-click IPC.
require('./main/ipc/omnibar-popup')({
  ipcMain,
  app,
  fs,
  path,
  shell: shellForFlatpak(shell, runningInFlatpak),
  dialog,
  nativeTheme,
  BrowserWindow,
  browserWindows,
  getWindowFromWebContents,
  getWindowState,
  showOmnibarPopup,
  positionOmnibarPopup,
  activeWidgetPopupPosition,
  hideOmnibarPopup,
  dismissPagePopups,
  resolveStoredThemeColor,
  sitePalette,
  setDownloadHistory: (history) => { downloadHistory = history; },
  saveDownloadHistory,
  clearAllHistory,
  getSetting,
  getDownloadHistory: () => downloadHistory,
  activeDownloadItems
});

// Broadcast close-all-popups when user clicks inside any WebContentsView page
app.on('web-contents-created', (event, contents) => {
  if (typeof contents.setMaxListeners === 'function') {
    contents.setMaxListeners(0);
  }

  // NetWatch guards every browsing surface, popup windows included.
  try { netWatch.watchContents(contents); } catch (e) {}

  // Prevent main browser windows from triggering close-all-popups on themselves
  if (BrowserWindow.fromWebContents(contents)) return;

  const isExcludedView = () => {
    try { if (glance.isView(contents)) return true; } catch (e) {}
    for (const win of browserWindows) {
      if (win.isDestroyed()) continue;
      const state = getWindowState(win);
      if (state) {
        if (state.suggestionsView && !state.suggestionsView.webContents.isDestroyed() && state.suggestionsView.webContents === contents) return true;
        if (state.contextMenuView && !state.contextMenuView.webContents.isDestroyed() && state.contextMenuView.webContents === contents) return true;
        if (state.omnibarPopupView && !state.omnibarPopupView.webContents.isDestroyed() && state.omnibarPopupView.webContents === contents) return true;
        if (state.findBarView && !state.findBarView.webContents.isDestroyed() && state.findBarView.webContents === contents) return true;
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
        try { findBar.close(focusedWindow); } catch (e) {}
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
    if (!mouse) return;
    // While an auto-hide panel is open, pointer movement over the native page
    // view has to reach the chrome renderer so the panel can slide away.
    if (mouse.type === 'mouseMove') {
      if (isExcludedView()) return;
      const moveWin = getWindowFromWebContents(contents);
      if (!moveWin || moveWin.isDestroyed()) return;
      const moveState = getWindowState(moveWin);
      if (!moveState || !moveState.autoHideOpen) return;
      const now = Date.now();
      if (moveState.autoHideOverPageSentAt && now - moveState.autoHideOverPageSentAt < 100) return;
      moveState.autoHideOverPageSentAt = now;
      try { moveWin.webContents.send('auto-hide-pointer-over-page'); } catch (e) {}
      return;
    }
    if (mouse.type !== 'mouseDown') return;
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
          url: getDisplayUrl(info && info.url),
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
  // macOS vibrancy follows the app appearance. Keep it dark while the window
  // material is active so Light Mode shows the same blurred background that
  // Dark Mode does.
  if (windowMaterialEnabled) {
    try { nativeTheme.themeSource = getWindowMaterialThemeSource(windowMaterialSupport); } catch (e) {}
  }
  // Show the splash first so the browser window and its panels do not appear
  // one by one while the session is still loading.
  try { startupWindow.open(); } catch (e) {}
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

  // The update channel follows the installed build on first run and after an
  // update switches between stable and beta.
  try { updater.syncUpdateChannel(); } catch (e) {}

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
    const mobileAgent = sidePageIpc && typeof sidePageIpc.getUserAgentForRequest === 'function'
      ? sidePageIpc.getUserAgentForRequest(details)
      : '';
    const headers = { ...details.requestHeaders };
    if (getRequestSettings().doNotTrack) {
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
        headers[key] = mobileAgent || cleanUserAgent;
      } else if (lower.startsWith('sec-ch-')) {
        if (mobileAgent && lower === 'sec-ch-ua-mobile') {
          headers[key] = '?1';
        } else if (mobileAgent && lower === 'sec-ch-ua-platform') {
          headers[key] = '"Android"';
        } else if (typeof headers[key] === 'string') {
          // Sanitize Chromium Client Hints to replace Electron brand with Google Chrome.
          // Google, Cloudflare, and GitHub require matching Chromium headers and User-Agent without Electron leaks.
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
    if (mobileAgent) {
      const hasHeader = (name) => Object.keys(headers).some((key) => key.toLowerCase() === name);
      if (!hasHeader('user-agent')) headers['User-Agent'] = mobileAgent;
      if (!hasHeader('sec-ch-ua-mobile')) headers['sec-ch-ua-mobile'] = '?1';
      if (!hasHeader('sec-ch-ua-platform')) headers['sec-ch-ua-platform'] = '"Android"';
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
    'moatads.com',
    // YouTube serves its video ads from its own host, so the third-party list
    // above never matched them (issue #161). Block the endpoints the player
    // calls for a pre-roll or a mid-roll; the ad breaks themselves are stripped
    // from the player response by the YouTube script in tab-preload.js.
    'youtube.com/pagead/',
    'youtube.com/api/stats/ads',
    'youtube.com/get_midroll_info'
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

  // Registered before the filter lists finish loading so the per-site
  // allowlist stays usable even when the lists failed to download.
  require('./main/ipc/adblocker')({
    ipcMain,
    getSetting,
    injectCustomCosmeticFilters,
    getAdBlocker: () => adBlocker,
    siteData,
    getPageActionTarget,
    readAdBlockAllowlist,
    writeAdBlockAllowlist,
    reloadTabsForSite,
    broadcastSiteDataChanged
  });

  function injectCustomCosmeticFilters(event, url, msg) {
    if (!customFiltersEngine || !event || !event.sender || event.sender.isDestroyed()) return;
    if (url && isAdBlockAllowlistedUrl(url)) return;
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

  const cookieConsentPreloadSessions = new WeakSet();
  function registerCookieConsentPreload(targetSession) {
    if (!targetSession || cookieConsentPreloadSessions.has(targetSession)) return;
    try {
      const preloadPath = path.join(__dirname, 'cookie-consent-preload.js');
      targetSession.registerPreloadScript({ type: 'frame', filePath: preloadPath });
      cookieConsentPreloadSessions.add(targetSession);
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

  // The tab preload asks once per YouTube frame whether blocking is on. The
  // answer comes from the cached settings, so the check never queries SQLite on
  // the preload's synchronous IPC path.
  function isFrameAdBlockAllowlisted(event) {
    let url = '';
    try {
      if (event && event.senderFrame) {
        const top = event.senderFrame.top;
        url = (top && top.url) || event.senderFrame.url || '';
      }
    } catch (e) {}
    if (!url && event && event.sender) {
      try { url = event.sender.getURL() || ''; } catch (e) {}
    }
    return !!url && isAdBlockAllowlistedUrl(url);
  }

  ipcMain.on('napture:ad-block-enabled', (event) => {
    if (isFrameAdBlockAllowlisted(event)) {
      event.returnValue = false;
      return;
    }
    event.returnValue = Boolean(getRequestSettings().adBlock);
  });

  // The cookie consent preload asks once per frame which action to take. The
  // answer comes from the cached settings, so this stays off SQLite's path.
  ipcMain.on('napture:cookie-popups-mode', (event) => {
    event.returnValue = getRequestSettings().cookiePopups || 'reject_all';
  });

  // The website in the tab owns the request, including requests made by its
  // frames, so an allowlisted site lets its ads and trackers through.
  function requestSiteHost(details) {
    if (!details) return '';
    try {
      const topUrl = details.frame && details.frame.top && details.frame.top.url;
      const topHost = siteData.hostFromUrl(topUrl);
      if (topHost) return topHost;
    } catch (e) {}
    for (const source of [details.initiatorOrigin, details.referrer]) {
      const host = siteData.hostFromUrl(source) || siteData.hostFromOrigin(source);
      if (host) return host;
    }
    try {
      const wc = details.webContents || (details.webContentsId != null && webContents ? webContents.fromId(details.webContentsId) : null);
      if (wc && !wc.isDestroyed()) return siteData.hostFromUrl(wc.getURL());
    } catch (e) {}
    return '';
  }

  function handleBeforeRequest(details, callback) {
    // NetWatch checks only top-level navigation and embedded frames, so normal
    // subresources keep their fast path.
    if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') {
      try {
        const netwatchResult = netWatch.handleRequest(details);
        if (netwatchResult) return callback(netwatchResult);
      } catch (e) {}
    }

    const requestSettings = getRequestSettings();
    const adBlockEnabled = requestSettings.adBlock;
    let allowlisted = false;
    let siteAllowlisted = false;

    if (adBlockEnabled) {
      const siteHost = requestSiteHost(details);
      siteAllowlisted = !!siteHost && siteData.isHostAllowlisted(siteHost, requestSettings.adBlockAllowlist);
    }

    if (adBlockEnabled && !siteAllowlisted && details.resourceType !== 'mainFrame' && customFiltersEngine && electronDetailsToRequest) {
      try {
        const custom = customFiltersEngine.match(electronDetailsToRequest(details));
        if (custom.redirect) return callback({ redirectURL: custom.redirect.dataUrl });
        if (custom.match) return callback({ cancel: true });
        allowlisted = Boolean(custom.exception);
      } catch (e) {}
    }

    if (adBlockEnabled && !siteAllowlisted && !allowlisted && adBlocker && details.resourceType !== 'mainFrame') {
      try {
        const { match, redirect } = adBlocker.match(electronDetailsToRequest(details));
        if (redirect) return callback({ redirectURL: redirect.dataUrl });
        if (match) return callback({ cancel: true });
      } catch (e) {}
    }

    if (adBlockEnabled && !siteAllowlisted && !allowlisted) {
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

    if (requestSettings.httpsOnly && details.url.startsWith('http://')) {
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

  // Handle standard browser permission requests through an explicit prompt.
  // Napture's own prompt overlay is the only exception: its camera/microphone
  // previews are loaded from a file URL and must not prompt again.
  function permissionPromptOrigin(permission, details, requestingOrigin = '') {
    const requestingUrl = (details && (details.requestingUrl || details.securityOrigin)) || requestingOrigin || '';
    const isHttpUrl = typeof requestingUrl === 'string' && /^https?:\/\//i.test(requestingUrl.trim());
    const origin = isHttpUrl ? siteData.normalizeOrigin(requestingUrl) : '';
    const host = origin ? siteData.hostFromOrigin(origin) : '';
    return { origin, host, requestingUrl };
  }

  // Read the installed extension's manifest permissions for its pages.
  // Returns null when the extension is not installed or its manifest cannot be
  // read, so the caller denies the request.
  function extensionPageDeclaredPermissions(extensionId) {
    if (!/^[a-p]{32}$/i.test(String(extensionId || ''))) return null;
    try {
      if (typeof extensionHost === 'undefined' || !extensionHost) return null;
      let descriptor = null;
      if (typeof extensionHost.getDescriptor === 'function') descriptor = extensionHost.getDescriptor(extensionId);
      if (typeof extensionHost.getPermissions === 'function') {
        const info = extensionHost.getPermissions(extensionId);
        if (!info) return null;
        return {
          id: extensionId,
          name: (descriptor && descriptor.name) || extensionId,
          permissions: Array.isArray(info.permissions) ? info.permissions.filter((name) => typeof name === 'string') : []
        };
      }
      if (!descriptor) return null;
      return { id: extensionId, name: descriptor.name || extensionId, permissions: [] };
    } catch (e) {
      return null;
    }
  }

  function extensionPageOrigin(extensionId) {
    return 'chrome-extension://' + String(extensionId || '').toLowerCase();
  }

  // Map an Electron permission request to the manifest declaration that covers
  // it. Sensitive permissions return 'prompt' so they go through the normal
  // consent flow; 'allow' is only for non-sensitive permissions with no prompt.
  function extensionPagePermissionDecision(declared, permission, details) {
    const permissions = declared && Array.isArray(declared.permissions) ? declared.permissions : [];
    const has = (name) => permissions.indexOf(name) !== -1;
    if (permission === 'media') {
      const types = Array.isArray(details && details.mediaTypes) ? details.mediaTypes : [];
      const wantsVideo = types.length === 0 || types.indexOf('video') !== -1;
      const wantsAudio = types.length === 0 || types.indexOf('audio') !== -1;
      const videoOk = !wantsVideo || has('videoCapture') || has('camera');
      const audioOk = !wantsAudio || has('audioCapture') || has('microphone');
      if (types.length === 0 && !videoOk && !audioOk) return 'deny';
      return videoOk && audioOk ? 'prompt' : 'deny';
    }
    if (permission === 'display-capture') return has('desktopCapture') || has('tabCapture') ? 'prompt' : 'deny';
    if (permission === 'clipboard-read') return has('clipboardRead') || has('clipboard') ? 'prompt' : 'deny';
    if (permission === 'clipboard-write' || permission === 'clipboard-sanitized-write') {
      return has('clipboardWrite') || has('clipboard') ? 'prompt' : 'deny';
    }
    if (permission === 'notifications') return has('notifications') ? 'prompt' : 'deny';
    if (permission === 'geolocation') return has('geolocation') ? 'prompt' : 'deny';
    if (permission === 'bluetooth') return has('bluetooth') ? 'prompt' : 'deny';
    if (permission === 'mediaKeySystem') return has('mediaKeySystem') || has('protectedContent') ? 'prompt' : 'deny';
    if (permission === 'nfc') return has('nfc') ? 'prompt' : 'deny';
    if (permission === 'fullscreen') return has('fullscreen') ? 'allow' : 'deny';
    if (permission === 'pointerLock') return has('pointerLock') ? 'allow' : 'deny';
    if (permission === 'idle-detection') return has('idle') || has('idle-detection') ? 'allow' : 'deny';
    if (permission === 'window-management') return has('window-management') || has('windowManagement') ? 'allow' : 'deny';
    return 'deny';
  }

  function extensionPagePermissionPrompt(permission, details) {
    const prompt = permissionPrompts.describePermissionRequest(permission, details);
    if (prompt) return prompt;
    if (permission === 'clipboard-write' || permission === 'clipboard-sanitized-write') {
      return { kind: 'clipboard', names: ['clipboard'], choices: ['block', 'allow'] };
    }
    return null;
  }

  // Napture's own pages (the browser chrome, History, Downloads) are trusted
  // UI, not web content. Their copy buttons can write to the clipboard without
  // a site prompt. A local file:// page in a tab is still untrusted content.
  function isNaptureOwnPage(targetWebContents, requestingUrl) {
    try {
      const url = String(requestingUrl || '').trim();
      if (/^napture:\/\//i.test(url)) return true;
      if (!targetWebContents) return false;
      if (typeof targetWebContents.getURL === 'function') {
        const currentUrl = String(targetWebContents.getURL() || '');
        if (/^napture:\/\//i.test(currentUrl)) return true;
      }
      for (const win of browserWindows) {
        if (!win) continue;
        if (typeof win.isDestroyed === 'function' && win.isDestroyed()) continue;
        if (win.webContents === targetWebContents) return true;
      }
    } catch (e) {}
    return false;
  }

  function handlePermissionRequest(webContents, permission, callback, details) {
    if (isPermissionPromptWebContents(webContents)) {
      return callback(permission === 'media');
    }

    // Extension pages run on chrome-extension:// and have no web origin.
    // Only permissions declared in the installed manifest are allowed, and
    // sensitive ones still go through the user prompt.
    let extensionPageUrl = '';
    try {
      if (details && typeof details.requestingUrl === 'string') extensionPageUrl = details.requestingUrl;
      if (!extensionPageUrl && details && typeof details.securityOrigin === 'string') extensionPageUrl = details.securityOrigin;
      if (!extensionPageUrl && webContents && typeof webContents.getURL === 'function') extensionPageUrl = webContents.getURL() || '';
    } catch (e) {}
    const extensionPageMatch = /^chrome-extension:\/\/([a-p]{32})(?:[/?#]|$)/i.exec(String(extensionPageUrl || '').trim());
    if (extensionPageMatch) {
      const declared = extensionPageDeclaredPermissions(extensionPageMatch[1]);
      if (!declared) return callback(false);
      if (permission === 'storage-access' || permission === 'top-level-storage-access') {
        return callback(getSetting('blockCookies', 'incognito') !== 'all');
      }
      const decision = extensionPagePermissionDecision(declared, permission, details);
      if (decision === 'deny') return callback(false);
      if (decision === 'allow') return callback(true);

      const prompt = extensionPagePermissionPrompt(permission, details);
      if (!prompt) return callback(false);
      const extensionOrigin = extensionPageOrigin(declared.id);
      const permissionContainerId = getContainerIdForSession(webContents && webContents.session);
      const stored = storedPermissionDecision(extensionOrigin, prompt.names, permissionContainerId);
      if (stored === 'block') return callback(false);
      if (stored === 'allow') return callback(true);
      if (hasEphemeralPermission(webContents, extensionOrigin, prompt.names)) return callback(true);

      const win = getWindowFromWebContents(webContents);
      if (!win || win.isDestroyed()) return callback(false);
      const promptOptions = { host: declared.name || declared.id };
      if (prompt.kind === 'screen') {
        promptOptions.tabs = listShareableTabs(win, webContents);
        requestSitePermissionDecision(win, webContents, extensionOrigin, permissionContainerId, prompt, promptOptions)
          .then((selection) => {
            if (!selection || !selection.source) {
              try { callback(false); } catch (e) {}
              return;
            }
            rememberDisplaySelection(webContents, selection);
            try { callback(true); } catch (e) {}
          })
          .catch(() => {
            try { callback(false); } catch (e) {}
          });
        return;
      }
      requestSitePermissionDecision(win, webContents, extensionOrigin, permissionContainerId, prompt, promptOptions)
        .then((granted) => {
          try { callback(!!granted); } catch (e) {}
        })
        .catch(() => {
          try { callback(false); } catch (e) {}
        });
      return;
    }

    const isClipboardWrite = permission === 'clipboard-write' || permission === 'clipboard-sanitized-write';
    let requestingUrl = '';
    try {
      if (details && typeof details.requestingUrl === 'string') requestingUrl = details.requestingUrl;
      if (!requestingUrl && details && typeof details.securityOrigin === 'string') requestingUrl = details.securityOrigin;
    } catch (e) {}
    if (isClipboardWrite && isNaptureOwnPage(webContents, requestingUrl)) return callback(true);

    const { origin, host } = permissionPromptOrigin(permission, details);
    if (!origin || !host) return callback(false);

    // Copy buttons on web pages ask for clipboard-write (writeText asks for
    // clipboard-sanitized-write). Chromium already checks user activation, so
    // allow the write without a prompt unless the user blocked clipboard
    // access for this site.
    if (isClipboardWrite) {
      const permissionContainerId = getContainerIdForSession(webContents && webContents.session);
      return callback(storedPermissionDecision(origin, ['clipboard'], permissionContainerId) !== 'block');
    }

    if (permission === 'storage-access' || permission === 'top-level-storage-access') {
      const blockCookies = getSetting('blockCookies', 'incognito');
      return callback(blockCookies !== 'all');
    }

    // Fullscreen (including video fullscreen on sites like YouTube) is
    // requested by Chromium with the user gesture already checked. It has no
    // site prompt and must stay allowed for web origins.
    if (permission === 'fullscreen') return callback(true);

    const prompt = permissionPrompts.describePermissionRequest(permission, details);
    if (!prompt) return callback(false);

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

    if (prompt.kind === 'screen') {
      const tabs = listShareableTabs(win, webContents);
      requestSitePermissionDecision(win, webContents, origin, permissionContainerId, prompt, { tabs })
        .then((selection) => {
          if (!selection || !selection.source) {
            try { callback(false); } catch (e) {}
            return;
          }
          rememberDisplaySelection(webContents, selection);
          try { callback(true); } catch (e) {}
        })
        .catch(() => {
          try { callback(false); } catch (e) {}
        });
      return;
    }

    requestSitePermissionDecision(win, webContents, origin, permissionContainerId, prompt)
      .then((granted) => {
        try { callback(!!granted); } catch (e) {}
      })
      .catch(() => {
        try { callback(false); } catch (e) {}
      });
  }

  // Turns the source picked in the permission prompt into a display stream.
  // Wayland uses the desktop portal picker here; elsewhere the first screen is
  // captured. A Napture tab is captured through its own frame.
  function handleDisplayMediaRequest(request, callback) {
    const reply = (streams) => {
      try { callback(streams); } catch (e) {}
    };
    const frame = request && request.frame;
    const requestingContents = frame ? webContents.fromFrame(frame) : null;
    const selection = takeDisplaySelection(requestingContents);
    if (!selection) return reply(null);

    if (selection.source === 'tab') {
      const win = getWindowFromWebContents(requestingContents);
      const state = getWindowState(win);
      const view = tabViews.get(selection.tabId);
      if (!state || !state.tabs.has(selection.tabId) || !view || !view.webContents || view.webContents.isDestroyed()) {
        return reply(null);
      }
      return reply({ video: view.webContents.mainFrame });
    }

    if (selection.source === 'screen') {
      desktopCapturer.getSources({ types: ['screen'] })
        .then((sources) => {
          const source = Array.isArray(sources) ? sources[0] : null;
          reply(source ? { video: source } : null);
        })
        .catch(() => reply(null));
      return;
    }

    reply(null);
  }
  function handlePermissionCheck(webContents, permission, requestingOrigin, details) {
    if (isPermissionPromptWebContents(webContents)) return permission === 'media';

    // Extension pages (chrome-extension://) only get permissions their
    // installed manifest declares; sensitive ones still need a stored grant or
    // the normal prompt flow.
    let extensionPageUrl = '';
    try {
      if (details && typeof details.requestingUrl === 'string') extensionPageUrl = details.requestingUrl;
      if (!extensionPageUrl && details && typeof details.securityOrigin === 'string') extensionPageUrl = details.securityOrigin;
      if (!extensionPageUrl && typeof requestingOrigin === 'string') extensionPageUrl = requestingOrigin;
      if (!extensionPageUrl && webContents && typeof webContents.getURL === 'function') extensionPageUrl = webContents.getURL() || '';
    } catch (e) {}
    const extensionPageMatch = /^chrome-extension:\/\/([a-p]{32})(?:[/?#]|$)/i.exec(String(extensionPageUrl || '').trim());
    if (extensionPageMatch) {
      const declared = extensionPageDeclaredPermissions(extensionPageMatch[1]);
      if (!declared) return false;
      if (permission === 'storage-access' || permission === 'top-level-storage-access') {
        return getSetting('blockCookies', 'incognito') !== 'all';
      }
      const decision = extensionPagePermissionDecision(declared, permission, details);
      if (decision === 'deny') return false;
      if (decision === 'allow') return true;

      const prompt = extensionPagePermissionPrompt(permission, details);
      if (!prompt) return false;
      const extensionOrigin = extensionPageOrigin(declared.id);
      const permissionContainerId = getContainerIdForSession(webContents && webContents.session);
      const stored = storedPermissionDecision(extensionOrigin, prompt.names, permissionContainerId);
      if (stored === 'block') return false;
      if (stored === 'allow') return true;
      if (hasEphemeralPermission(webContents, extensionOrigin, prompt.names)) return true;
      return false;
    }

    const isClipboardWrite = permission === 'clipboard-write' || permission === 'clipboard-sanitized-write';
    let requestingUrl = '';
    try {
      if (details && typeof details.requestingUrl === 'string') requestingUrl = details.requestingUrl;
      if (!requestingUrl && details && typeof details.securityOrigin === 'string') requestingUrl = details.securityOrigin;
      if (!requestingUrl && typeof requestingOrigin === 'string') requestingUrl = requestingOrigin;
    } catch (e) {}
    if (isClipboardWrite && isNaptureOwnPage(webContents, requestingUrl)) return true;

    const { origin, host } = permissionPromptOrigin(permission, details, requestingOrigin);
    if (!origin || !host) return false;

    if (isClipboardWrite) {
      const permissionContainerId = getContainerIdForSession(webContents && webContents.session);
      return storedPermissionDecision(origin, ['clipboard'], permissionContainerId) !== 'block';
    }

    if (permission === 'storage-access' || permission === 'top-level-storage-access') {
      const blockCookies = getSetting('blockCookies', 'incognito');
      return blockCookies !== 'all';
    }

    // Fullscreen is allowed for web origins without a stored decision.
    if (permission === 'fullscreen') return true;

    const prompt = permissionPrompts.describePermissionRequest(permission, details);
    if (!prompt) return false;

    const permissionContainerId = getContainerIdForSession(webContents && webContents.session);
    const stored = storedPermissionDecision(origin, prompt.names, permissionContainerId);
    if (stored === 'block') return false;
    if (stored === 'allow') return true;
    if (hasEphemeralPermission(webContents, origin, prompt.names)) return true;
    // Still undecided: return false so Electron runs the request handler prompt.
    return false;
  }

  function handleWillDownload(event, item) {
    const configuredDir = getSetting('downloadPath', app.getPath('downloads'));
    const downloadsDir = fs.existsSync(configuredDir) ? configuredDir : app.getPath('downloads');
    const name = safeDownloadFileName(item.getFilename());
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
    const sizeStr = totalBytes > 0 ? formatDownloadAmount(totalBytes) : t('unknown_size');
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
          // Keep the transferred and total amounts current: they are what the
          // downloads menu shows next to the percentage.
          const knownTotal = item.getTotalBytes();
          if (knownTotal > 0) newItem.sizeStr = formatDownloadAmount(knownTotal);
          newItem.receivedStr = formatDownloadAmount(received);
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
    targetSession.setDisplayMediaRequestHandler(handleDisplayMediaRequest);
    targetSession.on('will-download', handleWillDownload);
    if (adBlocker) registerAdblockPreload(targetSession);
    registerCookieConsentPreload(targetSession);
    networkLimiter.attachSession(targetSession);

  }

  configureContainerSession = (targetSession) => configureSession(targetSession, false);
  configureSession(session.defaultSession, true);

  // Load any installed Chrome extensions into the default session before tabs open
  try { startupWindow.setStatus({ subtitle: t('startup_loading_extensions'), status: t('startup_status_loading'), progress: { indeterminate: true, canCancel: false, percent: null } }); } catch (e) {}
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
    // Installed folders never change on their own, so fetch newer store builds
    // before tabs open. This brings fixes such as Proton Pass's background-tab
    // passkey handling into Napture without a manual reinstall.
    try {
      const updatedExtensions = await extensionHost.updateAll();
      if (updatedExtensions && updatedExtensions.length > 0) {
        broadcastExtensionsChanged();
      }
    } catch (e) {
      console.warn('[Extensions] Update check failed:', e && e.message);
    }
    // Extension right-click menus live in the worker's registry; pull them in
    // now so they are available without opening the extension popup first.
    refreshAllExtensionContextMenus().catch(() => {});
  } catch (e) {
    console.error('Failed to initialize extension host:', e && e.message);
  }

  try { startupWindow.setStatus({ subtitle: t('startup_preparing_interface'), status: t('startup_status_ready'), progress: { indeterminate: true, canCancel: false, percent: null } }); } catch (e) {}

  // The helper resolves even when the CDM cannot be installed, so an offline
  // first launch still opens the browser.
  await widevineComponentsReady;

  // A linked computer updates its synced data while the startup loading screen
  // is still up, so the browser never opens with an older copy. A failure,
  // cancel, or timeout opens the app anyway and sync keeps trying later.
  try {
    await startupSync.run();
  } catch (e) {}
  try {
    startupWindow.setStatus({
      subtitle: t('startup_preparing_interface'),
      status: t('startup_status_ready'),
      progress: { indeterminate: true, canCancel: false, percent: null }
    });
  } catch (e) {}

  // A fresh profile walks through setup in its own window; a profile that has
  // already been configured opens the browser directly.
  let setupPending = false;
  try { setupPending = getSetting('onboardingComplete', true) === false; } catch (e) {}
  if (!setupPending || !openOnboardingWindow()) createBrowserWindow();

  // Start background sync listener.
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

// Development-only overrides driven by the terminal console that `npm start`
// attaches to. The updater reads the fake version from this shared object.
const devConsoleState = { fakeUpdateVersion: null, layoutBounds: false, whatsNew: false, widgets: new Set() };

// Auto updater: update check, download, install and restart bookkeeping.
const updater = require('./main/updater')({
  app,
  BrowserWindow,
  ipcMain,
  shell,
  dialog,
  fs,
  path,
  clipboard,
  t,
  getSetting,
  setSetting,
  browserWindows,
  getAllBrowserSessions,
  saveCurrentSessionFromMain,
  getSettingsWindow: () => settingsWindow,
  getIsImporting: () => isImporting,
  getAppLang: () => appLang,
  getDevUpdateOverride: () => devConsoleState.fakeUpdateVersion,
  broadcastToAllRenderers
});

// Terminal dev console. Only unpackaged runs get it, and startDevConsole skips
// piped stdin so CI launches are unaffected.
if (!app.isPackaged) {
  try {
    require('./main/dev-console')({
      app,
      browserWindows,
      getMainWindow,
      getFocusedWindow: () => BrowserWindow.getFocusedWindow(),
      getActiveView,
      getWindowState,
      broadcastMediaState,
      tabViews,
      devState: devConsoleState,
      requestSitePermissionDecision,
      cancelActivePermissionPrompt,
      simulateUpdateInstall: () => updater.simulateDevInstall(),
      clearDevUpdate: () => updater.clearDevUpdate(),
      getWhatsNewPreviewInfo,
      openWhatsNewWindow,
      closeWhatsNewWindow,
      openOnboardingWindow,
      closeOnboardingWindow,
      openTutorial: () => tourOverlay.start(getMainWindow()),
      getSetting,
      setSetting,
      syncEngine
    });
  } catch (err) {
    console.warn('[DevConsole] Failed to start:', err);
  }
}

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
  if (deleteNaptureInProgress) return;
  if (quitProfileFlushStarted) return;
  quitProfileFlushStarted = true;
  event.preventDefault();
  const quitSessions = getAllBrowserSessions();
  for (const quitSession of quitSessions) {
    try {
      if (quitSession && typeof quitSession.flushStorageData === 'function') quitSession.flushStorageData();
    } catch (e) {}
  }
  updater.flushBrowserData(quitSessions).catch(() => {}).then((result) => {
    if (result && result.failed > 0) {
      console.warn(`[Quit] ${result.failed} of ${result.sessions} browser sessions did not flush${result.timedOut ? ' (timed out)' : ''}.`);
    }
    app.quit();
  });
});

app.on('before-quit', (event) => {
  // Destroying every window during Delete Napture fires window-closed handlers
  // that call app.quit(). Cancel those quits; the delete handler exits itself
  // with app.exit(0) after it has removed the data and the app.
  if (deleteNaptureInProgress) {
    event.preventDefault();
    return;
  }
  appIsQuitting = true;
  saveCurrentSessionFromMain();
  grimoireLink.stop();
  // Do not leave orphaned yt-dlp processes writing into Downloads.
  for (const task of activeMediaDownloads.values()) {
    try { task.child.kill(); } catch (e) {}
  }
  activeMediaDownloads.clear();
  // Quitting flushes the profile asynchronously, so the process outlives the
  // windows for a moment. Nothing may still be audible in that window, and a
  // popup a page opened must not be left playing (issue #164).
  for (const quitView of tabViews.values()) {
    try { stopTabPlayback(quitView && quitView.webContents); } catch (e) {}
  }
  tabPopups.closeAll();
  glance.closeAll();
  destroyViewPool();
  if (warmWindow && !warmWindow.isDestroyed()) {
    try { warmWindow.destroy(); } catch (e) {}
    warmWindow = null;
    warmWindowReady = false;
  }
});

app.on('window-all-closed', () => {
  if (deleteNaptureInProgress) return;
  if (process.platform !== 'darwin' && !updater.isUpdating() && !isImporting && !startupWindow.isOpen()) {
    app.quit();
  }
});


// Tab lifecycle and navigation IPC. Registered last so every helper above is
// initialized before the factory reads its dependencies.
require('./main/ipc/tabs')({
  ipcMain,
  BrowserWindow,
  adoptDetachedTabIntoWindow,
  applyStoredThemeColorToWindow,
  applyTabBackgroundForUrl,
  broadcastMediaState,
  browserWindows,
  buildDomainSuggestions,
  buildSuggestionList,
  claimWarmWindow,
  clampSidebarWidth,
  clearOverlayTeardown,
  // A tab that closes takes every window it opened with it: a real popup
  // window, and the glance it is showing.
  closeTabPopupWindows: (tabId) => {
    tabPopups.closeForTab(tabId);
    glance.closeForTab(tabId, { keepFocus: true });
  },
  closeGlance: (win, options) => glance.closeForWindow(win, options || {}),
  raiseGlance: (win) => glance.raiseForWindow(win),
  createBrowserWindow,
  fetchProviderSuggestions,
  fs,
  getActiveView,
  getArchivePath,
  getBookmarks,
  getMainWindow,
  getMediaState,
  getPooledView,
  getSetting,
  getTabContainerId,
  getWindowFromWebContents,
  getWindowState,
  hideContextMenu,
  hideExtensionPopup,
  hideOmnibarPopup,
  hidePageColorPicker,
  hideFindBar: (w, options) => findBar.close(w, options),
  hideSuggestionsView,
  initSuggestionsView,
  injectRoundingElements,
  isProviderSuggestionsEnabled,
  mediaFrameByTabId,
  mediaSessionTabIds,
  notifyZoomChanged,
  path,
  presentTabView,
  rehydrateArchivedTab,
  rememberTabContainer,
  replenishViewPool,
  resizeActiveView,
  restoreTabVideoDisplay,
  searchHistory,
  setViewBackgroundThrottled,
  setupTabView,
  maybePromptStoreExtensionInstall,
  stopMediaVideoStream,
  stopSidebarResizeTracking,
  stopTabPlayback,
  syncGlanceLinkModesForWindow,
  syncMediaStateToWindows,
  tabContainers,
  tabFavicons,
  tabThemeColors,
  tabViews,
  zoomPercentFor,
  getCachedMediaInfo: () => cachedMediaInfo,
  setCachedMediaInfo: (value) => { cachedMediaInfo = value; },
  getLastActiveMediaTabId: () => lastActiveMediaTabId,
  setLastActiveMediaTabId: (value) => { lastActiveMediaTabId = value; },
  getActiveStreamingTabId: () => activeStreamingTabId,
  isWarmWindowReady: () => warmWindowReady
});


// Media playback, now-playing and media download IPC.
require('./main/ipc/media')({
  ipcMain,
  BrowserWindow,
  mediaWatermark,
  FAVICON_IMAGE_CACHE_LIMIT,
  PAGE_MEDIA_HELPERS,
  activeMediaDownloads,
  app,
  broadcastDownloadUpdated,
  broadcastMediaState,
  broadcastToOpenWindows,
  browserWindows,
  cleanDownloaderError,
  executeMediaScript,
  faviconImageCache,
  ffmpegBinary,
  fs,
  getMediaState,
  getMediaView,
  getSetting,
  isAnyBrowserWindowFocused,
  isPlayingTabVisibleAnywhere,
  loadFaviconImageDataUrl,
  mediaDownloader,
  path,
  saveDownloadHistory,
  startMediaVideoStream,
  stopMediaVideoStream,
  syncMediaStateToWindows,
  t,
  tabViews,
  updateCachedMediaInfo,
  ytDlpBinary,
  getCachedMediaInfo: () => cachedMediaInfo,
  setCachedMediaInfo: (value) => { cachedMediaInfo = value; },
  getDownloadHistory: () => downloadHistory
});
