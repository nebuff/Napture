// Napture Renderer Controller
// Napture Browser Renderer - Main UI controller, tabs, webviews, and events

// Shared DOM helpers (napture/renderer/dom-utils.js). Classic scripts share a
// single global scope, so the browser reads what dom-utils.js published, while
// CommonJS hosts (jsdom tests, tooling) resolve the module directly.
const rendererDomUtils = (typeof require === 'function')
  ? require('./dom-utils')
  : window.NaptureDomUtils;

// Grouped panel/widget layout engine (napture/renderer/panel-layout.js).
const rendererPanelLayout = (typeof require === 'function')
  ? require('./panel-layout')
  : window.NapturePanelLayout;

// Escapes every character that can terminate an HTML attribute as well as text,
// so the result is safe in both contexts.
function escapeHtml(str) {
  return rendererDomUtils.escapeHtml(str);
}

// Polyfill/Mock for non-Electron environment (e.g., standard browser testing or static visual verification)
if (typeof window !== 'undefined' && !window.naptureAPI) {
  window.naptureAPI = {
    createTab: () => {},
    switchTab: () => {},
    closeTab: () => {},
    navigate: () => {},
    goBack: () => {},
    goForward: () => {},
    reload: () => {},
    windowMinimize: () => {},
    windowMaximize: () => {},
    windowClose: () => {},
    resizeViewContents: () => {},
    onTabLoadingState: () => () => {},
    onTabNavigated: () => () => {},
    onTabTitleUpdated: () => () => {},
    onReaderModeState: () => () => {},
    toggleReaderMode: () => Promise.resolve({}),
    onTabSlept: () => () => {},
    onTabFaviconUpdated: () => () => {},
    onOpenUrlInNewTab: () => () => {},
    onTriggerResize: () => () => {},
    onWindowMaximizeState: () => () => {},
    onThemeColorUpdated: () => () => {},
    setDraggingState: () => {},
    warmupTab: (data) => {},
    syncPinnedTabs: () => {},
    adoptTabToWindow: () => {},
    openNewWindow: () => {},
    zoomIn: () => {},
    zoomOut: () => {},
    zoomReset: () => {},
    zoomTo: () => {},
    readClipboardText: () => Promise.resolve(''),
    onZoomChanged: () => () => {},
    onPasteAndGo: () => () => {},
    getTabOwner: () => Promise.resolve({ found: false }),
    getTabOwnerByUrl: () => Promise.resolve({ found: false }),
    getTabPreview: () => Promise.resolve(null),
    onTabRemoteFocus: () => () => {}
  };
}

// ----------------------------------------------------
// Localization (napture/i18n.js is loaded before this file)
// ----------------------------------------------------
let uiI18n = null;
try {
  if (typeof window !== 'undefined' && window.NaptureI18n) {
    uiI18n = window.NaptureI18n;
  } else if (typeof require === 'function') {
    // jsdom tests and other CommonJS hosts have no script tag to read from.
    uiI18n = require('../i18n');
  }
} catch (e) {
  uiI18n = null;
}

let uiLang = 'en-US';
try {
  if (window.naptureAPI && typeof window.naptureAPI.getLanguage === 'function') {
    uiLang = window.naptureAPI.getLanguage() || 'en-US';
  }
} catch (e) {
  uiLang = 'en-US';
}

if (uiI18n && typeof uiI18n.setActiveLanguage === 'function') {
  uiI18n.setActiveLanguage(uiLang);
}

// Chromium refuses to interpolate relative paths into a file: page for scripts
// that were not listed in the document, so the locale arrives either from the
// script tag (Electron) or the preload bridge (when available).
function t(key, params) {
  if (uiI18n && typeof uiI18n.t === 'function') return uiI18n.t(key, uiLang, params);
  if (window.naptureAPI && typeof window.naptureAPI.translate === 'function') {
    return window.naptureAPI.translate(key, params, uiLang);
  }
  return key;
}

// Fills the static markup in index.html: data-i18n for text, plus the title,
// aria-label, placeholder and alt variants for the attributes we render.
function applyTranslations(root) {
  const scope = root && root.querySelectorAll ? root : document;
  if (!scope || typeof scope.querySelectorAll !== 'function') return;
  scope.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.getAttribute('data-i18n'));
  });
  scope.querySelectorAll('[data-i18n-title]').forEach((el) => {
    el.setAttribute('title', t(el.getAttribute('data-i18n-title')));
  });
  scope.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria-label')));
  });
  scope.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
  });
  scope.querySelectorAll('[data-i18n-alt]').forEach((el) => {
    el.setAttribute('alt', t(el.getAttribute('data-i18n-alt')));
  });
  document.documentElement.setAttribute('lang', uiLang);
}

if (window.naptureAPI && typeof window.naptureAPI.onLanguageChanged === 'function') {
  window.naptureAPI.onLanguageChanged((data) => {
    uiLang = (data && data.lang) || 'en-US';
    if (uiI18n && typeof uiI18n.setActiveLanguage === 'function') {
      uiI18n.setActiveLanguage(uiLang);
    }
    applyTranslations(document);
    if (typeof refreshTabTooltips === 'function') refreshTabTooltips();
    if (typeof updateContainerBadge === 'function') updateContainerBadge();
    if (typeof renderSidebarBottom === 'function') renderSidebarBottom();
    if (typeof updateDefaultBrowserCard === 'function') updateDefaultBrowserCard();
  });
}

// Browser State
let tabs = [];
let activeTabId = null;
// The last website tone the chrome showed. It is the fallback for system pages
// only when the window material is unavailable.
let lastPageThemeColor = null;
// Internal pages use the material canvas; website tabs keep the page's own
// opaque dynamic tone.
let chromeUsesMaterial = true;
// True only when the main process verified that the OS/compositor can paint a
// blurred material behind this window. Without it, tints stay fully opaque.
let windowMaterialEnabled = !!(window.naptureAPI && (
  typeof window.naptureAPI.isWindowMaterialEnabled === 'function'
    ? window.naptureAPI.isWindowMaterialEnabled()
    : window.naptureAPI.windowMaterialEnabled === true
));

Object.defineProperty(window, 'tabs', {
  get() { return tabs; },
  set(val) { tabs = val; },
  configurable: true,
  enumerable: true
});

Object.defineProperty(window, 'activeTabId', {
  get() { return activeTabId; },
  set(val) { activeTabId = val; },
  configurable: true,
  enumerable: true
});

let pinnedSites = [];
let draggedTab = null;
let dragCounter = 0;
let draggedPinnedSite = null;
let tabsDragCounter = 0;
// Empty-sidebar drag gesture: pressing empty space in any left/right sidebar
// arms a drag that opens a new window when released outside that sidebar. The
// flags are shared with the tab/bookmark drop handlers so those never treat
// this gesture as a tab drag.
let sidebarWindowDragArmed = false;
let sidebarWindowDragActive = false;
let sidebarWindowDragCanceled = false;
let sidebarWindowDragHost = null;
let sidebarWindowDragPanel = null;
let draggedTopBarIdx = null;
let draggedSidebarIdx = null;
let draggedPaletteItem = null;

const DEFAULT_TOOLBAR_LAYOUT_ITEMS = [
  { id: 'home-btn', type: 'system', name: 'Home Button', enabled: true },
  { id: 'sep-1', type: 'separator', name: 'Fixed Separator', enabled: true },
  { id: 'back-btn', type: 'system', name: 'Back Button', enabled: true },
  { id: 'forward-btn', type: 'system', name: 'Forward Button', enabled: true },
  { id: 'reload-btn', type: 'system', name: 'Reload Button', enabled: true },
  { id: 'margin-1', type: 'margin', name: 'Flexible Space', enabled: true },
  { id: 'address-container', type: 'system', name: 'Address Bar & Search', enabled: true }
];

const DEFAULT_SIDEBAR_BOTTOM_LAYOUT = [
  { id: 'downloads-btn', type: 'system', name: 'Recent Downloads', enabled: true },
  { id: 'history-btn', type: 'system', name: 'Browsing History', enabled: true },
  { id: 'newtab-btn', type: 'system', name: 'New Tab', enabled: true }
];

let currentSettings = {
  searchEngine: 'duckduckgo',
  addressSuggestions: true,
  inlineAutocomplete: true,
  showFullUrl: false,
  showHomeBtn: true,
  homeUrl: 'napture://welcome',
  dynamicBackground: true,
  forceDarkMode: false,
  folderHoverOpen: false,
  openFolderInMenu: false,
  switchToExistingTab: true,
  sidebarWidth: 240,
  sidebarCollapsed: false,
  toolbarLayout: JSON.stringify(DEFAULT_TOOLBAR_LAYOUT_ITEMS)
};

if (typeof window !== 'undefined') {
  window.currentSettings = currentSettings;
}

if (typeof window !== 'undefined' && window.naptureAPI && window.naptureAPI.getSettings) {
  window.naptureAPI.getSettings().then((s) => {
    if (s) {
      currentSettings = { ...currentSettings, ...s };
      window.currentSettings = currentSettings;
      applySettingsToUI();
      if (typeof loadToolbarState === 'function') loadToolbarState();
      if (typeof renderToolbarCustomizable === 'function') renderToolbarCustomizable();
    }
  });
  if (window.naptureAPI.onSettingChanged) {
    window.naptureAPI.onSettingChanged((data) => {
      if (data && data.key) {
        if (data.key === 'ALL' || data.key === 'ALL_RESET') {
          currentSettings = { ...currentSettings, ...data.value };
        } else {
          currentSettings[data.key] = data.value;
        }
        window.currentSettings = currentSettings;
        applySettingsToUI();
        if (currentSettings.inlineAutocomplete === false) {
          clearInlineCompletion();
        }
        if (data.key === 'toolbarLayout' || data.key === 'ALL' || data.key === 'ALL_RESET') {
          if (!isToolbarCustomizing) {
            if (typeof loadToolbarState === 'function') loadToolbarState();
            if (typeof renderToolbarCustomizable === 'function') renderToolbarCustomizable();
          }
        }
        if (data.key === 'sidebarBottomLayout' || data.key === 'ALL' || data.key === 'ALL_RESET') {
          if (!isToolbarCustomizing) {
            if (typeof loadSidebarBottomState === 'function') loadSidebarBottomState();
            if (typeof renderSidebarBottom === 'function') renderSidebarBottom();
          }
        }
        if (data.key === 'panelLayout' || data.key === 'ALL' || data.key === 'ALL_RESET') {
          if (typeof syncPanelLayoutFromSettings === 'function') syncPanelLayoutFromSettings();
        }
        if (data.key === 'ALL_RESET' && panelLayoutReady && rendererPanelLayout && rendererPanelLayout.reset) {
          // The reset defaults already include the chrome panel layout, which
          // syncPanelLayoutFromSettings applied above. Only fall back to the
          // legacy default when no layout came with the reset.
          if (!currentSettings.panelLayout) rendererPanelLayout.reset();
        }
      }
    });
  }
}

// ----------------------------------------------------
// Multi-account containers
// ----------------------------------------------------
const DEFAULT_CONTAINER_ID = 'none';
let containerList = [];
let containerSites = {};
let containerPicker = null;
let containerPickerOverlayActive = false;
let newContainerFlyoutOpen = false;
let containerPickerState = { anchor: null, url: 'napture://welcome', switchTo: true, closeTabId: null, mode: 'new', siteUrl: '' };

function normalizeContainerId(value) {
  const id = String(value == null ? '' : value).trim();
  return id && id !== DEFAULT_CONTAINER_ID && /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : DEFAULT_CONTAINER_ID;
}

function getContainer(containerId) {
  const id = normalizeContainerId(containerId);
  if (id === DEFAULT_CONTAINER_ID) return null;
  return containerList.find((container) => container.id === id) || null;
}

function getSiteKey(url) {
  try {
    const parsed = new URL(String(url));
    if (!/^https?:$/.test(parsed.protocol)) return '';
    const host = String(parsed.hostname || '').toLowerCase().replace(/^www\./, '');
    if (!host || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) return host;
    const labels = host.split('.');
    if (labels.length <= 2) return host;
    const commonSecondLevel = new Set(['co', 'com', 'net', 'org', 'gov', 'ac', 'edu']);
    return commonSecondLevel.has(labels[labels.length - 2]) ? labels.slice(-3).join('.') : labels.slice(-2).join('.');
  } catch (e) {
    return '';
  }
}

function getAssignedContainerId(url) {
  const site = getSiteKey(url);
  if (!site) return DEFAULT_CONTAINER_ID;
  const assigned = normalizeContainerId(containerSites[site]);
  return assigned !== DEFAULT_CONTAINER_ID && getContainer(assigned) ? assigned : DEFAULT_CONTAINER_ID;
}

function getContainerForTab(tab) {
  if (!tab) return null;
  return getContainer(tab.containerId);
}

// Bookmarks and pinned tabs remember the container they were saved in. Entries
// from before that association existed fall back to a site assignment and then
// to the default container — never to whichever tab happens to be active.
function resolveStoredContainerId(storedContainerId, url) {
  if (storedContainerId != null && String(storedContainerId).trim() !== '') {
    return normalizeContainerId(storedContainerId);
  }
  return getAssignedContainerId(url);
}

function applyContainerState(state) {
  if (!state) return;
  containerList = Array.isArray(state.containers) ? state.containers : [];
  containerSites = state.sites && typeof state.sites === 'object' ? state.sites : {};
  currentSettings.containers = containerList;
  currentSettings.containerSites = containerSites;
  window.currentSettings = currentSettings;
  renderTabs();
  updateContainerBadge();
  // Container metadata can arrive after the first pinned/bookmark render, so
  // repaint their container indicators now that the colours are known.
  if (typeof renderPinnedSites === 'function') renderPinnedSites();
  if (typeof renderCustomBookmarks === 'function') renderCustomBookmarks();
  if (containerPicker && !containerPicker.classList.contains('hidden')) {
    renderContainerPicker();
  }
}

// ----------------------------------------------------
// Sidebar width (drag handle + collapsed rail)
// ----------------------------------------------------
const SIDEBAR_WIDTH_MIN = 140;
const SIDEBAR_WIDTH_MAX = 520;
const SIDEBAR_WIDTH_DEFAULT = 240;
const SIDEBAR_WIDTH_STEP = 10;
const SIDEBAR_COLLAPSED_WIDTH = 52;
let currentSidebarWidth = SIDEBAR_WIDTH_DEFAULT;
let sidebarCollapsed = false;

function getSidebarWidthMax() {
  // Leave room for the address bar and window controls on narrow windows.
  return Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, window.innerWidth - 360));
}

function normalizeSidebarWidth(value) {
  const width = Number(value);
  if (!Number.isFinite(width)) return SIDEBAR_WIDTH_DEFAULT;
  return Math.round(Math.min(getSidebarWidthMax(), Math.max(SIDEBAR_WIDTH_MIN, width)));
}

function updateSidebarResizerState() {
  const resizer = document.getElementById('sidebar-resizer');
  if (!resizer) return;
  const visibleWidth = sidebarCollapsed ? SIDEBAR_COLLAPSED_WIDTH : currentSidebarWidth;
  resizer.setAttribute('aria-valuenow', String(visibleWidth));
  resizer.setAttribute('aria-valuemin', String(sidebarCollapsed ? SIDEBAR_COLLAPSED_WIDTH : SIDEBAR_WIDTH_MIN));
  resizer.setAttribute('aria-valuemax', String(getSidebarWidthMax()));
  resizer.title = sidebarCollapsed
    ? 'Click to expand the sidebar'
    : 'Drag to resize sidebar (double-click to reset)';
}

// Override the legacy alias used by the chrome layout and the canonical design
// token so every sidebar surface stays in sync.
function applySidebarWidthVariables() {
  const width = sidebarCollapsed ? SIDEBAR_COLLAPSED_WIDTH : currentSidebarWidth;
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--sidebar-width', width + 'px');
  rootStyle.setProperty('--nb-sidebar-width', width + 'px');
  updateSidebarResizerState();
  if (typeof scheduleMediaVideoFit === 'function') scheduleMediaVideoFit();
}

// Updates the in-memory expanded width. The collapsed rail is a separate state
// so expanding always restores the width the user last chose.
function applySidebarWidth(value) {
  const width = normalizeSidebarWidth(value);
  currentSidebarWidth = width;
  if (!sidebarCollapsed) applySidebarWidthVariables();
  else updateSidebarResizerState();
  return width;
}

function setSidebarCollapsed(collapsed, options = {}) {
  const next = Boolean(collapsed);
  const changed = next !== sidebarCollapsed;
  sidebarCollapsed = next;
  if (typeof document !== 'undefined' && document.body) {
    document.body.classList.toggle('sidebar-collapsed', next);
  }
  const sidebar = document.getElementById('sidebar');
  if (sidebar) sidebar.classList.toggle('is-collapsed', next);
  if (next) {
    const mainMenu = document.getElementById('napture-main-menu');
    if (mainMenu) hidePanel(mainMenu);
    if (naptureMenuOpen) {
      naptureMenuOpen = false;
      if (window.naptureAPI && window.naptureAPI.contextMenuAction) {
        window.naptureAPI.contextMenuAction(-1);
      }
    }
  }
  applySidebarWidthVariables();
  refreshTabTooltips();
  if (options.persist !== false) persistSidebarCollapsed(next);
  if (changed) {
    sendViewResize();
    setTimeout(sendViewResize, 20);
  }
  return next;
}

function persistSidebarWidth(width) {
  currentSettings.sidebarWidth = width;
  if (window.naptureAPI && window.naptureAPI.saveSetting) {
    window.naptureAPI.saveSetting('sidebarWidth', width);
  }
}

function persistSidebarCollapsed(collapsed) {
  const next = Boolean(collapsed);
  if (currentSettings.sidebarCollapsed === next) return;
  currentSettings.sidebarCollapsed = next;
  if (window.naptureAPI && window.naptureAPI.saveSetting) {
    window.naptureAPI.saveSetting('sidebarCollapsed', next);
  }
}

function applySettingsToUI() {
  if (typeof document === 'undefined' || !document.documentElement) return;

  // Toolbar visibility is owned by panel-layout.js now; applying the legacy
  // toolbarLayout.enabled flags here would hide a widget the user moved into a
  // panel after any unrelated settings change.

  const requestedSidebarWidth = currentSettings.sidebarWidth !== undefined
    ? currentSettings.sidebarWidth
    : currentSidebarWidth;
  const appliedSidebarWidth = applySidebarWidth(requestedSidebarWidth);
  // Keep the stored preference in sync if the window is too narrow for it.
  if (currentSettings.sidebarWidth !== undefined && Number(currentSettings.sidebarWidth) !== appliedSidebarWidth) {
    currentSettings.sidebarWidth = appliedSidebarWidth;
    persistSidebarWidth(appliedSidebarWidth);
  }
  setSidebarCollapsed(Boolean(currentSettings.sidebarCollapsed), { persist: false });

  if (typeof syncPanelLayoutFromSettings === 'function') syncPanelLayoutFromSettings();

  if (typeof tabs !== 'undefined' && typeof activeTabId !== 'undefined') {
    const activeTab = tabs.find(t => t.id === activeTabId);
    if (activeTab) {
      if (typeof updateAddressBarDisplay === 'function') {
        updateAddressBarDisplay(activeTab.url, activeTab.title);
      }
      if (typeof applyThemeColor === 'function') {
        applyTintForTab(activeTab);
      }
    } else if (typeof applyThemeColor === 'function') {
      lastPageThemeColor = null;
      chromeUsesMaterial = true;
      applyThemeColor(null);
    }
  }
}

// DOM Elements
const tabsContainer = document.getElementById('tabs-container');
const newTabBtn = document.getElementById('new-tab-btn');
const backBtn = document.getElementById('back-btn');
const forwardBtn = document.getElementById('forward-btn');
const reloadBtn = document.getElementById('reload-btn');
const homeBtn = document.getElementById('home-btn');
const addressInput = document.getElementById('address-input');
const addressDisplay = document.getElementById('address-display');
const zoomControl = document.getElementById('zoom-control');
const zoomIndicator = document.getElementById('zoom-indicator');
// Current page zoom and the pending frame for the badge fit check. Declared
// here because other chrome updates can request a fit check before the zoom
// helpers further down the file are reached.
let activeZoomPercent = 100;
let zoomBadgeFitFrame = 0;
const loadingIndicator = document.getElementById('loading-indicator');
const addressLoadingBar = document.getElementById('address-loading-bar');
const securityBadge = document.getElementById('security-badge');
const shortcutsGrid = document.getElementById('shortcuts-grid');
const pageActionsBtn = document.getElementById('page-actions-btn');
const permissionBadgesEl = document.getElementById('permission-badges');

// ---- Horizontal tab strip scrolling ----
// With many tabs open the top strip keeps every tab at its normal width and
// scrolls sideways instead of squeezing favicons and close buttons. The wheel
// is the primary way to reach the off-screen tabs.
function isHorizontalTabStrip() {
  if (!tabsContainer || typeof tabsContainer.closest !== 'function') return false;
  return Boolean(tabsContainer.closest('.chrome-panel--horizontal'));
}

function scrollActiveTabIntoView() {
  if (!tabsContainer || !activeTabId) return;
  const tabEl = tabsContainer.querySelector(`.tab[data-tab-id="${activeTabId}"]`);
  if (!tabEl) return;

  if (isHorizontalTabStrip()) {
    if (tabsContainer.scrollWidth <= tabsContainer.clientWidth + 1) {
      if (tabsContainer.scrollLeft) tabsContainer.scrollLeft = 0;
      return;
    }
    const stripRect = tabsContainer.getBoundingClientRect();
    const tabRect = tabEl.getBoundingClientRect();
    if (tabRect.left < stripRect.left) {
      tabsContainer.scrollLeft -= (stripRect.left - tabRect.left) + 8;
    } else if (tabRect.right > stripRect.right) {
      tabsContainer.scrollLeft += (tabRect.right - stripRect.right) + 8;
    }
    return;
  }

  // Vertical strips scroll their own tab list, and the sidebar scrolls as a
  // whole when the pinned and bookmark widgets above the tabs take the room.
  // Only a strip that overflows can scroll; calling scrollIntoView on one that
  // fits forces layout work on every switch.
  const scroller = typeof tabsContainer.closest === 'function' ? tabsContainer.closest('.sidebar-top') : null;
  const overflows =
    tabsContainer.scrollHeight > tabsContainer.clientHeight + 1 ||
    tabsContainer.scrollWidth > tabsContainer.clientWidth + 1 ||
    !scroller ||
    scroller.scrollHeight > scroller.clientHeight + 1 ||
    scroller.scrollWidth > scroller.clientWidth + 1;
  if (overflows) {
    try { tabEl.scrollIntoView({ block: 'nearest' }); } catch (e) {}
  }
}

function handleTabStripWheel(event) {
  if (!tabsContainer || !isHorizontalTabStrip()) return;
  if (tabsContainer.scrollWidth <= tabsContainer.clientWidth + 1) return;
  let delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  if (!delta) return;
  if (event.deltaMode === 1) delta *= 16;
  else if (event.deltaMode === 2) delta *= tabsContainer.clientWidth;
  // Own the gesture even at the ends of the strip so it cannot fall through
  // to page scrolling or a horizontal back/forward swipe.
  event.preventDefault();
  tabsContainer.scrollLeft += delta;
}

if (tabsContainer && typeof tabsContainer.addEventListener === 'function') {
  tabsContainer.addEventListener('wheel', handleTabStripWheel, { passive: false });
}

// ---- Link-bar permission badges ----
// The main process owns the permission decisions. This mirror renders only the
// blocked ones, so a site that lost a permission is always visible in the link
// bar and one click away from being fixed.
const PERMISSION_ICONS = {
  camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2"></rect><polygon points="16 10 22 7 22 17 16 14"></polygon></svg>',
  microphone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line></svg>',
  location: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>',
  notifications: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.7 21a2 2 0 0 1-3.4 0"></path></svg>',
  clipboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path><rect x="8" y="2" width="8" height="4" rx="1"></rect></svg>',
  bluetooth: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 7 10 10-5 4V3l5 4L7 17"></path></svg>',
  'encrypted-media': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="m10 9 5 3-5 3z"></path></svg>',
  nfc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8.5a8 8 0 0 0 0 7"></path><path d="M9.5 6a12 12 0 0 0 0 12"></path><path d="M13 3.5a16 16 0 0 1 0 17"></path><path d="M16.5 2v2"></path></svg>'
};
let sitePermissionsState = { key: '', list: [], token: 0 };
let adblockSiteState = { key: '', allowlisted: false, token: 0 };
let blockAiSiteState = { key: '', supported: false, blocking: false, token: 0 };
let permissionBadgeSignature = '';

function updatePageLoadingState(isLoading) {
  const headerBar = document.getElementById('header-bar');
  const addressContainer = document.getElementById('address-container');
  const addrBar = addressLoadingBar || document.getElementById('address-loading-bar');

  if (isLoading) {
    if (loadingIndicator) loadingIndicator.classList.remove('hidden');
    if (headerBar) headerBar.classList.add('is-loading');
    if (addressContainer) addressContainer.classList.add('is-loading');
    if (addrBar) addrBar.classList.add('active');
  } else {
    if (loadingIndicator) loadingIndicator.classList.add('hidden');
    if (headerBar) headerBar.classList.remove('is-loading');
    if (addressContainer) addressContainer.classList.remove('is-loading');
    if (addrBar) addrBar.classList.remove('active');
  }
  scheduleZoomBadgeFit();
}

// Custom Window Controls
const winMinimize = document.getElementById('win-minimize');
const winMaximize = document.getElementById('win-maximize');
const winClose = document.getElementById('win-close');
const maximizeIcon = document.getElementById('maximize-icon');
const restoreIcon = document.getElementById('restore-icon');

let sessionSaveTimeout = null;

// Unique ID Generator
function generateId() {
  return 'tab-' + Math.random().toString(36).substr(2, 9) + '-' + Date.now();
}

// ----------------------------------------------------
// Viewport Resizing Logic (Calculates exact absolute positions)
// ----------------------------------------------------
let _viewResizeRaf = null;
let _lastSentBounds = null;
// Auto-hide panels animate the native page view frame by frame. While the
// animation drives the bounds, ordinary placeholder resizes (including the
// jump when the dock enters or leaves the flex layout) must not override it.
let _viewBoundsLocked = false;
const AUTO_HIDE_LAYOUT_PEEK = 4;
let autoHideLayoutMotionEls = new Set();

function measureViewportBounds() {
  const placeholder = document.getElementById('viewport-placeholder');
  if (!placeholder || typeof placeholder.getBoundingClientRect !== 'function') return null;
  const rect = placeholder.getBoundingClientRect();
  const x = Math.round(rect.left);
  const y = Math.round(rect.top);
  const right = Math.round(rect.left + rect.width);
  const bottom = Math.round(rect.top + rect.height);
  const bounds = { x: x, y: y, width: right - x, height: bottom - y };
  if (bounds.width <= 0 || bounds.height <= 0) return null;
  return bounds;
}

function applyViewBounds(raw) {
  if (!raw || !window.naptureAPI || !window.naptureAPI.resizeViewContents) return;
  const x = Math.round(Number(raw.x));
  const y = Math.round(Number(raw.y));
  const right = Math.round(Number(raw.x) + Number(raw.width));
  const bottom = Math.round(Number(raw.y) + Number(raw.height));
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(right) || !Number.isFinite(bottom)) return;
  const bounds = { x: x, y: y, width: right - x, height: bottom - y };
  if (bounds.width <= 0 || bounds.height <= 0) return;
  // Avoid redundant IPC calls if bounds have not changed. The side page still
  // needs the current frame so it follows the page back to rest when a panel
  // animation releases the bounds lock.
  const changed = !(_lastSentBounds &&
      _lastSentBounds.x === bounds.x &&
      _lastSentBounds.y === bounds.y &&
      _lastSentBounds.width === bounds.width &&
      _lastSentBounds.height === bounds.height);
  if (changed) {
    _lastSentBounds = bounds;
    window.naptureAPI.resizeViewContents(bounds);
  }
  if (activeSidePage) {
    if (_viewBoundsLocked) syncSidePageBounds(bounds);
    else scheduleSidePageBounds();
  }
  if (_viewBoundsLocked) syncAutoHideNormalPanelMotion(bounds);
  else resetAutoHideNormalPanelMotion();
}

function sendViewResize() {
  if (_viewBoundsLocked) return;
  const bounds = measureViewportBounds();
  if (!bounds) return;
  applyViewBounds(bounds);
}

function autoHideNormalPanelElements() {
  if (typeof document === 'undefined' || !document.querySelectorAll) return [];
  return Array.from(document.querySelectorAll(
    '#panel-dock-top > .chrome-panel:not(.panel-auto-hide), ' +
    '#panel-dock-bottom > .chrome-panel:not(.panel-auto-hide), ' +
    '#panel-dock-left > .chrome-panel:not(.panel-auto-hide), ' +
    '#panel-dock-right > .chrome-panel:not(.panel-auto-hide)'
  ));
}

function autoHidePanelDockEdge(el) {
  const parent = el && el.parentElement;
  if (!parent) return null;
  const match = /^panel-dock-(left|right|top|bottom)$/.exec(parent.id || '');
  return match ? match[1] : null;
}

function autoHidePanelSpan(el, edge) {
  if (!el) return 0;
  if (edge === 'left' || edge === 'right') {
    if (el.offsetWidth) return Number(el.offsetWidth) || 0;
    try {
      const rect = el.getBoundingClientRect && el.getBoundingClientRect();
      return rect ? Number(rect.width) || 0 : 0;
    } catch (e) { return 0; }
  }
  if (el.offsetHeight) return Number(el.offsetHeight) || 0;
  try {
    const rect = el.getBoundingClientRect && el.getBoundingClientRect();
    return rect ? Number(rect.height) || 0 : 0;
  } catch (e) { return 0; }
}

function clearAutoHideNormalPanelMotion(el) {
  if (!el || !el.style) return;
  el.style.removeProperty('transform');
  if (el.classList && el.classList.contains('panel-auto-hide-layout-size')) {
    el.style.removeProperty('height');
    el.classList.remove('panel-auto-hide-layout-size');
  }
  if (el.classList && el.classList.contains('panel-auto-hide-layout-width')) {
    el.style.removeProperty('width');
    el.style.removeProperty('max-width');
    el.classList.remove('panel-auto-hide-layout-width');
  }
  if (el.classList) el.classList.remove('panel-auto-hide-layout-motion');
}

function autoHideDockHasNormalPanel(edge) {
  const dock = document.getElementById('panel-dock-' + edge);
  if (!dock) return false;
  return Array.from(dock.children).some((child) => (
    child.classList && child.classList.contains('chrome-panel') &&
    !child.classList.contains('panel-auto-hide') &&
    child.style && child.style.display !== 'none'
  ));
}

function resetAutoHideNormalPanelMotion() {
  autoHideLayoutMotionEls.forEach((el) => clearAutoHideNormalPanelMotion(el));
  autoHideLayoutMotionEls = new Set();
  if (document.body && document.body.classList) {
    document.body.classList.remove('is-auto-hide-layout-moving');
  }
}

function autoHideSidebarCutoffSpan(edge) {
  const app = typeof document !== 'undefined' ? document.getElementById('app') : null;
  if (!app || !app.style) return 0;
  const active = Number.parseFloat(app.style.getPropertyValue('--sidebar-cutoff-' + edge)) || 0;
  const rest = Number.parseFloat(app.style.getPropertyValue('--sidebar-cutoff-' + edge + '-rest')) || 0;
  return Math.max(0, active - rest);
}

// Normal panels take the final flex layout as soon as an auto-hide panel
// enters the flow. Move them with the same page frame so a non-auto-hide
// vertical panel shifts and resizes with a horizontal panel, and so a normal
// panel on the same edge follows its sliding neighbor.
function syncAutoHideNormalPanelMotion(pageBounds) {
  const panels = autoHideNormalPanelElements();
  if (!panels.length) {
    resetAutoHideNormalPanelMotion();
    return;
  }
  const base = measureViewportBounds();
  let leftDelta = 0;
  let rightDelta = 0;
  let topDelta = 0;
  let bottomDelta = 0;
  if (base && pageBounds) {
    const baseRight = base.x + base.width;
    const baseBottom = base.y + base.height;
    const pageRight = pageBounds.x + pageBounds.width;
    const pageBottom = pageBounds.y + pageBounds.height;
    leftDelta = pageBounds.x - base.x;
    rightDelta = pageRight - baseRight;
    topDelta = pageBounds.y - base.y;
    bottomDelta = pageBottom - baseBottom;
  }
  const hasNormalLeftRail = autoHideDockHasNormalPanel('left');
  const hasNormalRightRail = autoHideDockHasNormalPanel('right');
  const topCutoffSpan = autoHideSidebarCutoffSpan('top');
  const bottomCutoffSpan = autoHideSidebarCutoffSpan('bottom');
  const edgeState = {};
  ['left', 'right', 'top', 'bottom'].forEach((edge) => {
    const dock = document.getElementById('panel-dock-' + edge);
    let size = 0;
    if (dock) {
      Array.from(dock.children).forEach((child) => {
        if (!child.classList || !child.classList.contains('chrome-panel') ||
            !child.classList.contains('panel-auto-hide') ||
            !child.classList.contains('panel-auto-hide-inflow')) return;
        size += autoHidePanelSpan(child, edge);
      });
    }
    const delta = edge === 'left' ? -leftDelta
      : edge === 'right' ? rightDelta
      : edge === 'top' ? -topDelta : bottomDelta;
    const denom = size - AUTO_HIDE_LAYOUT_PEEK;
    const q = Math.abs(denom) > 0.5 && Math.abs(delta) > 0.0001 ? delta / denom : 0;
    edgeState[edge] = { size: size, q: q };
  });
  const nextStyled = new Set();
  panels.forEach((el) => {
    const edge = autoHidePanelDockEdge(el);
    if (!edge) {
      clearAutoHideNormalPanelMotion(el);
      return;
    }
    if (el.style && el.style.display === 'none') {
      clearAutoHideNormalPanelMotion(el);
      return;
    }
    const dock = el.parentElement;
    let autoBefore = 0;
    let autoAfter = 0;
    let passed = false;
    Array.from(dock.children).forEach((child) => {
      if (child === el) { passed = true; return; }
      if (!child.classList || !child.classList.contains('chrome-panel') ||
          !child.classList.contains('panel-auto-hide') ||
          !child.classList.contains('panel-auto-hide-inflow')) return;
      const span = autoHidePanelSpan(child, edge);
      if (passed) autoAfter += span;
      else autoBefore += span;
    });
    const state = edgeState[edge];
    let dx = 0;
    let dy = 0;
    let heightExtra = 0;
    let widthExtra = 0;
    if (edge === 'left') {
      dx = state.q * (AUTO_HIDE_LAYOUT_PEEK - autoBefore);
      dy += topDelta;
      heightExtra += bottomDelta - topDelta;
    } else if (edge === 'right') {
      dx = state.q * (autoAfter - AUTO_HIDE_LAYOUT_PEEK);
      dy += topDelta;
      heightExtra += bottomDelta - topDelta;
    } else if (edge === 'top') {
      dy = state.q * (AUTO_HIDE_LAYOUT_PEEK - autoBefore);
    } else {
      dy = state.q * (autoAfter - AUTO_HIDE_LAYOUT_PEEK);
    }
    if (edge === 'left' || edge === 'right') {
      // The hidden cut-off bar already keeps the rail raised by the peek
      // strip. Take out the full travel of the sliding auto-hide rows so a
      // vertical panel stays full height instead of changing size with the bar.
      const topCutShift = (edgeState.top ? edgeState.top.q : 0) * topCutoffSpan;
      const bottomCutShift = (edgeState.bottom ? edgeState.bottom.q : 0) * bottomCutoffSpan;
      dy += topCutShift;
      heightExtra -= topCutShift + bottomCutShift;
    }
    // A cut-off horizontal bar expands around an auto-hide vertical rail. Give
    // it the same hidden-side width and shift as the page frame.
    if ((edge === 'top' || edge === 'bottom') && el.dataset && el.dataset.sidebarCutoff === 'true') {
      if (Math.abs(leftDelta) > 0.001) {
        if (hasNormalLeftRail) {
          dx += leftDelta;
          widthExtra += -leftDelta;
        } else {
          dx += leftDelta - AUTO_HIDE_LAYOUT_PEEK;
          widthExtra += -leftDelta + AUTO_HIDE_LAYOUT_PEEK;
        }
      }
      if (Math.abs(rightDelta) > 0.001) {
        widthExtra += hasNormalRightRail ? rightDelta : rightDelta + AUTO_HIDE_LAYOUT_PEEK;
      }
    }
    const hasTransform = Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001;
    const moving = hasTransform || Math.abs(heightExtra) > 0.001 || Math.abs(widthExtra) > 0.001;
    if (!moving) {
      clearAutoHideNormalPanelMotion(el);
      return;
    }
    if (hasTransform) el.style.transform = 'translate(' + dx + 'px, ' + dy + 'px)';
    else el.style.removeProperty('transform');
    if (Math.abs(heightExtra) > 0.001) {
      el.style.height = 'calc(100% ' + (heightExtra > 0 ? '+' : '-') + ' ' + Math.abs(heightExtra) + 'px)';
      el.classList.add('panel-auto-hide-layout-size');
    } else if (el.classList.contains('panel-auto-hide-layout-size')) {
      el.style.removeProperty('height');
      el.classList.remove('panel-auto-hide-layout-size');
    }
    if (Math.abs(widthExtra) > 0.001) {
      const expression = 'calc(100% - var(--sidebar-cutoff-left-width, 0px) - var(--sidebar-cutoff-right-width, 0px) ' +
        (widthExtra > 0 ? '+' : '-') + ' ' + Math.abs(widthExtra) + 'px)';
      el.style.setProperty('width', expression, 'important');
      el.style.setProperty('max-width', expression, 'important');
      el.classList.add('panel-auto-hide-layout-width');
    } else if (el.classList.contains('panel-auto-hide-layout-width')) {
      el.style.removeProperty('width');
      el.style.removeProperty('max-width');
      el.classList.remove('panel-auto-hide-layout-width');
    }
    el.classList.add('panel-auto-hide-layout-motion');
    nextStyled.add(el);
  });
  autoHideLayoutMotionEls.forEach((el) => {
    if (!nextStyled.has(el)) clearAutoHideNormalPanelMotion(el);
  });
  autoHideLayoutMotionEls = nextStyled;
  if (document.body && document.body.classList) {
    document.body.classList.toggle('is-auto-hide-layout-moving', autoHideLayoutMotionEls.size > 0);
  }
}

// Observe resizing of the placeholder with rAF-debounced throttling to prevent IPC flooding and CPU spikes
const resizeObserver = new ResizeObserver(() => {
  if (_viewResizeRaf) cancelAnimationFrame(_viewResizeRaf);
  _viewResizeRaf = requestAnimationFrame(() => {
    _viewResizeRaf = null;
    sendViewResize();
  });
});
const viewportPlaceholder = document.getElementById('viewport-placeholder');
if (viewportPlaceholder) {
  resizeObserver.observe(viewportPlaceholder);
}

// ----------------------------------------------------
// Side page for Custom Links opened in sidebar mode
// ----------------------------------------------------
let activeSidePage = null;
let sidePageBounds = null;
let sidePageBeforeEdit = null;
let sidePageMotion = { dx: 0, dy: 0, extra: 0 };
const SIDE_PAGE_WIDTH_DEFAULT = 360;
const SIDE_PAGE_WIDTH_MIN = 240;
const SIDE_PAGE_WIDTH_STEP = 16;
let sidePageWidth = SIDE_PAGE_WIDTH_DEFAULT;

function getSidePageWidthMax() {
  const viewport = (typeof window !== 'undefined' && Number.isFinite(window.innerWidth))
    ? window.innerWidth
    : 1200;
  return Math.max(SIDE_PAGE_WIDTH_MIN + 120, Math.min(760, viewport - 360));
}

function normalizeSidePageWidth(value) {
  const width = Number(value);
  if (!Number.isFinite(width)) return SIDE_PAGE_WIDTH_DEFAULT;
  return Math.round(Math.min(getSidePageWidthMax(), Math.max(SIDE_PAGE_WIDTH_MIN, width)));
}

function applySidePageWidth(page) {
  const target = page || document.getElementById('side-page');
  if (!target) return sidePageWidth;
  sidePageWidth = normalizeSidePageWidth(sidePageWidth);
  target.style.width = sidePageWidth + 'px';
  const resizer = target.querySelector('#side-page-resizer');
  if (resizer) {
    resizer.setAttribute('aria-valuemin', String(SIDE_PAGE_WIDTH_MIN));
    resizer.setAttribute('aria-valuemax', String(getSidePageWidthMax()));
    resizer.setAttribute('aria-valuenow', String(sidePageWidth));
  }
  return sidePageWidth;
}

function persistSidePageWidth(width) {
  const next = normalizeSidePageWidth(width);
  sidePageWidth = next;
  if (typeof currentSettings !== 'undefined' && currentSettings) {
    currentSettings.sidePageWidth = next;
  }
  if (window.naptureAPI && window.naptureAPI.saveSetting) {
    window.naptureAPI.saveSetting('sidePageWidth', next);
  }
  return next;
}

function readSidePageWidthSetting() {
  const stored = typeof currentSettings !== 'undefined' && currentSettings
    ? currentSettings.sidePageWidth
    : undefined;
  if (stored === undefined || stored === null) {
    sidePageWidth = SIDE_PAGE_WIDTH_DEFAULT;
    return;
  }
  sidePageWidth = normalizeSidePageWidth(stored);
}

function bindSidePageResizer(page, resizer) {
  let pointerId = null;
  let startX = 0;
  let startWidth = SIDE_PAGE_WIDTH_DEFAULT;
  const isRightSide = () => page.classList.contains('side-page--right');

  function updateWidth(value, persist) {
    sidePageWidth = normalizeSidePageWidth(value);
    applySidePageWidth(page);
    if (persist) persistSidePageWidth(sidePageWidth);
    if (activeSidePage) {
      sendViewResize();
      scheduleSidePageBounds();
    }
  }

  function finishResize(event) {
    if (pointerId === null) return;
    if (event && typeof event.pointerId === 'number' && event.pointerId !== pointerId) return;
    try { resizer.releasePointerCapture(pointerId); } catch (e) {}
    pointerId = null;
    document.body.classList.remove('is-resizing-side-page');
    resizer.classList.remove('is-active');
    resizer.blur();
    window.removeEventListener('pointermove', handleMove);
    window.removeEventListener('pointerup', finishResize);
    window.removeEventListener('pointercancel', finishResize);
    updateWidth(sidePageWidth, true);
  }

  function handleMove(event) {
    if (pointerId === null || event.pointerId !== pointerId) return;
    if (typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
      finishResize(event);
      return;
    }
    const delta = isRightSide() ? (startX - event.clientX) : (event.clientX - startX);
    updateWidth(startWidth + delta, false);
  }

  resizer.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    pointerId = event.pointerId;
    startX = event.clientX;
    startWidth = Math.round(page.getBoundingClientRect().width) || sidePageWidth;
    document.body.classList.add('is-resizing-side-page');
    resizer.classList.add('is-active');
    try { resizer.setPointerCapture(pointerId); } catch (e) {}
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', finishResize);
    window.addEventListener('pointercancel', finishResize);
  });

  resizer.addEventListener('dblclick', (event) => {
    event.preventDefault();
    event.stopPropagation();
    updateWidth(SIDE_PAGE_WIDTH_DEFAULT, true);
  });

  resizer.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const growing = isRightSide() ? event.key === 'ArrowLeft' : event.key === 'ArrowRight';
    updateWidth(sidePageWidth + (growing ? SIDE_PAGE_WIDTH_STEP : -SIDE_PAGE_WIDTH_STEP), true);
  });

  resizer.addEventListener('blur', () => {
    resizer.classList.remove('is-active');
  });
}

function ensureSidePageElement() {
  let page = document.getElementById('side-page');
  if (page) return page;
  page = document.createElement('aside');
  page.id = 'side-page';
  page.className = 'side-page hidden';
  page.setAttribute('aria-label', 'Side page');
  page.innerHTML = '<div class="side-page-header">' +
      '<div class="side-page-toolbar" role="toolbar" aria-label="Side page toolbar">' +
        '<button type="button" class="side-page-toolbar-btn" id="side-page-back" title="Go Back" aria-label="Go Back" data-i18n-title="go_back" data-i18n-aria-label="go_back" disabled>' +
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>' +
        '</button>' +
        '<button type="button" class="side-page-toolbar-btn" id="side-page-forward" title="Go Forward" aria-label="Go Forward" data-i18n-title="go_forward" data-i18n-aria-label="go_forward" disabled>' +
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>' +
        '</button>' +
        '<button type="button" class="side-page-toolbar-btn" id="side-page-reload" title="Reload Page" aria-label="Reload Page" data-i18n-title="reload_page" data-i18n-aria-label="reload_page">' +
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"></path></svg>' +
        '</button>' +
      '</div>' +
    '</div>' +
    '<div class="side-page-body" id="side-page-body"></div>' +
    '<div class="side-page-resizer" id="side-page-resizer" role="separator" aria-orientation="vertical" aria-label="Resize sidebar" title="Drag to resize sidebar (double-click to reset)" tabindex="0"></div>';
  const mainContainer = document.getElementById('main-container');
  if (mainContainer) mainContainer.appendChild(page);
  else document.body.appendChild(page);
  if (typeof applyTranslations === 'function') applyTranslations(page);
  const backBtn = page.querySelector('#side-page-back');
  if (backBtn) backBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (window.naptureAPI && typeof window.naptureAPI.sidePageBack === 'function') window.naptureAPI.sidePageBack();
  });
  const forwardBtn = page.querySelector('#side-page-forward');
  if (forwardBtn) forwardBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (window.naptureAPI && typeof window.naptureAPI.sidePageForward === 'function') window.naptureAPI.sidePageForward();
  });
  const reloadBtn = page.querySelector('#side-page-reload');
  if (reloadBtn) reloadBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (window.naptureAPI && typeof window.naptureAPI.sidePageReload === 'function') window.naptureAPI.sidePageReload();
  });
  const resizer = page.querySelector('#side-page-resizer');
  if (resizer) bindSidePageResizer(page, resizer);
  readSidePageWidthSetting();
  applySidePageWidth(page);
  return page;
}

function isSideLinkOpen(widgetId) {
  return !!(activeSidePage && widgetId && activeSidePage.widgetId === widgetId);
}

function syncSideLinkButtons() {
  if (typeof rendererPanelLayout !== 'undefined' && rendererPanelLayout &&
      typeof rendererPanelLayout.syncSideLinks === 'function') {
    rendererPanelLayout.syncSideLinks();
  }
}

function resetSidePageMotion(page) {
  sidePageMotion = { dx: 0, dy: 0, extra: 0 };
  const el = page || document.getElementById('side-page');
  if (el && el.style) {
    el.style.removeProperty('transform');
    el.style.removeProperty('height');
  }
  if (document.body && document.body.classList) {
    document.body.classList.remove('is-side-page-auto-hide-moving');
  }
}

// The side page sits in the final flex layout at once when an auto-hide panel
// enters the flow. Recover its layout rect from the transformed element so the
// same page-bounds frame can place both the native view and its DOM frame.
function measureSidePageNaturalBounds(body) {
  if (!body || typeof body.getBoundingClientRect !== 'function') return null;
  const rect = body.getBoundingClientRect();
  const motion = sidePageMotion;
  const left = rect.left - motion.dx;
  const top = rect.top - motion.dy;
  const right = rect.right - motion.dx;
  const bottom = rect.bottom - motion.dy - motion.extra;
  if (![left, top, right, bottom].every(Number.isFinite)) return null;
  if (right - left <= 0 || bottom - top <= 0) return null;
  return { left: left, top: top, right: right, bottom: bottom };
}

// A left/right panel moves the side page only when the page is docked on that
// same side. Top and bottom panels move every side page. The deltas come from
// the animated page frame against the final placeholder layout.
function sidePageMotionFor(pageBounds) {
  const base = measureViewportBounds();
  if (!base || !pageBounds) return { dx: 0, dy: 0, extra: 0 };
  const baseRight = base.x + base.width;
  const baseBottom = base.y + base.height;
  const pageRight = pageBounds.x + pageBounds.width;
  const pageBottom = pageBounds.y + pageBounds.height;
  const leftDelta = pageBounds.x - base.x;
  const rightDelta = pageRight - baseRight;
  const topDelta = pageBounds.y - base.y;
  const bottomDelta = pageBottom - baseBottom;
  const side = activeSidePage && activeSidePage.side === 'left' ? 'left' : 'right';
  return {
    dx: side === 'left' ? leftDelta : rightDelta,
    dy: topDelta,
    extra: bottomDelta - topDelta
  };
}

function applySidePageMotion(motion) {
  const dx = motion && Number.isFinite(Number(motion.dx)) ? Number(motion.dx) : 0;
  const dy = motion && Number.isFinite(Number(motion.dy)) ? Number(motion.dy) : 0;
  const extra = motion && Number.isFinite(Number(motion.extra)) ? Number(motion.extra) : 0;
  const moving = Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001 || Math.abs(extra) > 0.001;
  sidePageMotion = moving ? { dx: dx, dy: dy, extra: extra } : { dx: 0, dy: 0, extra: 0 };
  const page = document.getElementById('side-page');
  if (page && page.style) {
    if (moving) {
      page.style.transform = 'translate(' + dx + 'px, ' + dy + 'px)';
      if (Math.abs(extra) > 0.001) {
        page.style.height = 'calc(100% ' + (extra > 0 ? '+' : '-') + ' ' + Math.abs(extra) + 'px)';
      } else {
        page.style.removeProperty('height');
      }
    } else {
      page.style.removeProperty('transform');
      page.style.removeProperty('height');
    }
  }
  if (document.body && document.body.classList) {
    document.body.classList.toggle('is-side-page-auto-hide-moving', moving);
  }
  return sidePageMotion;
}

function currentSidePagePageBounds() {
  if (_viewBoundsLocked && _lastSentBounds) return _lastSentBounds;
  return null;
}

function syncSidePageBounds(pageBounds) {
  if (!activeSidePage) return null;
  const page = document.getElementById('side-page');
  const body = page && page.querySelector('.side-page-body');
  if (!body) return null;
  const effectivePageBounds = pageBounds === undefined
    ? currentSidePagePageBounds()
    : pageBounds;
  const natural = measureSidePageNaturalBounds(body);
  if (!natural) return null;
  const motion = sidePageMotionFor(effectivePageBounds);
  applySidePageMotion(motion);
  const left = Math.round(natural.left + motion.dx);
  const top = Math.round(natural.top + motion.dy);
  const right = Math.round(natural.right + motion.dx);
  const bottom = Math.round(natural.bottom + motion.dy + motion.extra);
  const bounds = {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top
  };
  if (bounds.width <= 0 || bounds.height <= 0) return null;
  if (sidePageBounds &&
      sidePageBounds.x === bounds.x && sidePageBounds.y === bounds.y &&
      sidePageBounds.width === bounds.width && sidePageBounds.height === bounds.height) {
    return bounds;
  }
  sidePageBounds = bounds;
  if (window.naptureAPI && window.naptureAPI.setSidePageBounds) {
    window.naptureAPI.setSidePageBounds(bounds);
  }
  return bounds;
}

function scheduleSidePageBounds() {
  if (!activeSidePage) return;
  const run = () => {
    if (activeSidePage) syncSidePageBounds();
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else run();
  setTimeout(run, 40);
  setTimeout(run, 120);
}

function updateSidePageNavState(state) {
  if (!state) return;
  const page = document.getElementById('side-page');
  if (!page) return;
  const backBtn = page.querySelector('#side-page-back');
  if (backBtn) backBtn.disabled = !state.canGoBack;
  const forwardBtn = page.querySelector('#side-page-forward');
  if (forwardBtn) forwardBtn.disabled = !state.canGoForward;
  const toolbar = page.querySelector('.side-page-toolbar');
  if (toolbar && state.title) toolbar.title = state.title;
}

function openSidePage(options) {
  if (!options || !options.url) return;
  const side = options.side === 'left' ? 'left' : 'right';
  readSidePageWidthSetting();
  const page = ensureSidePageElement();
  page.classList.remove('hidden');
  page.classList.toggle('side-page--left', side === 'left');
  page.classList.toggle('side-page--right', side !== 'left');
  page.dataset.side = side;
  applySidePageWidth(page);
  updateSidePageNavState({ canGoBack: false, canGoForward: false });
  const body = page.querySelector('.side-page-body');
  if (body) body.dataset.url = options.url;
  activeSidePage = {
    widgetId: options.widgetId || null,
    url: options.url,
    side: side,
    title: options.title || '',
    requestMobileSite: options.requestMobileSite !== false
  };
  sidePageBounds = null;
  resetSidePageMotion(page);
  let initialBounds = null;
  const natural = measureSidePageNaturalBounds(body);
  if (natural) {
    const lockBounds = currentSidePagePageBounds();
    const motion = sidePageMotionFor(lockBounds);
    const left = Math.round(natural.left + motion.dx);
    const top = Math.round(natural.top + motion.dy);
    const right = Math.round(natural.right + motion.dx);
    const bottom = Math.round(natural.bottom + motion.dy + motion.extra);
    if (right - left > 0 && bottom - top > 0) {
      initialBounds = {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top
      };
    }
  }
  if (window.naptureAPI && window.naptureAPI.openSidePage) {
    window.naptureAPI.openSidePage({
      url: options.url,
      side: side,
      widgetId: activeSidePage.widgetId,
      title: activeSidePage.title,
      requestMobileSite: activeSidePage.requestMobileSite,
      bounds: initialBounds
    });
  }
  syncSideLinkButtons();
  if (currentSidePagePageBounds()) syncSidePageBounds();
  sendViewResize();
  scheduleSidePageBounds();
}

function closeSidePage(options) {
  const hadPage = !!activeSidePage;
  activeSidePage = null;
  sidePageBounds = null;
  const page = document.getElementById('side-page');
  resetSidePageMotion(page);
  if (page) page.classList.add('hidden');
  if ((!options || options.notifyMain !== false) && window.naptureAPI && window.naptureAPI.closeSidePage) {
    window.naptureAPI.closeSidePage();
  }
  if (hadPage) {
    syncSideLinkButtons();
    sendViewResize();
  }
}

// Hide the live side page while the layout editor is open, then show the same
// page again when the editor closes. The native view is only parked, so the
// page keeps its state and does not reload.
function suspendSidePageForEditMode() {
  if (!activeSidePage) return;
  sidePageBeforeEdit = activeSidePage;
  closeSidePage();
}

function resumeSidePageAfterEditMode() {
  const page = sidePageBeforeEdit;
  sidePageBeforeEdit = null;
  if (!page) return;
  openSidePage(page);
}

function toggleSideLink(item) {
  if (!item || !item.url) return;
  if (activeSidePage && activeSidePage.widgetId === item.id) {
    closeSidePage();
    return;
  }
  openSidePage({
    widgetId: item.id,
    url: item.url,
    side: item.sidebarSide === 'left' ? 'left' : 'right',
    title: item.name || item.url,
    requestMobileSite: item.requestMobileSite !== false
  });
}

if (window.naptureAPI && typeof window.naptureAPI.onSidePageClosed === 'function') {
  window.naptureAPI.onSidePageClosed(() => {
    if (activeSidePage) closeSidePage();
  });
}

if (window.naptureAPI && typeof window.naptureAPI.onSidePageState === 'function') {
  window.naptureAPI.onSidePageState((state) => {
    if (!activeSidePage || !state) return;
    if (activeSidePage.widgetId && state.widgetId && state.widgetId !== activeSidePage.widgetId) return;
    updateSidePageNavState(state);
  });
}

window.addEventListener('resize', () => {
  if (!activeSidePage) return;
  const page = document.getElementById('side-page');
  const clamped = normalizeSidePageWidth(sidePageWidth);
  if (clamped !== sidePageWidth) {
    sidePageWidth = clamped;
    applySidePageWidth(page);
  }
  scheduleSidePageBounds();
});

// ----------------------------------------------------
// Mouse-following Drag Ghost Preview Controller
// ----------------------------------------------------
const emptyDragImage = new Image();
emptyDragImage.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const dragGhostEl = document.getElementById('drag-ghost');
const dragGhostFavicon = dragGhostEl ? dragGhostEl.querySelector('.drag-ghost-favicon') : null;
const dragGhostTitle = dragGhostEl ? dragGhostEl.querySelector('.drag-ghost-title') : null;

function createDragGhost(data) {
  if (!dragGhostEl) return;

  if (dragGhostFavicon) {
    dragGhostFavicon.innerHTML = '';
    const faviconUrl = getSafeFaviconUrl(data.favicon);
    if (faviconUrl) {
      const img = document.createElement('img');
      img.src = faviconUrl;
      img.onerror = () => {
        applyFaviconContrast(dragGhostFavicon, null);
        dragGhostFavicon.innerHTML = getDefaultFaviconIcon(data.url || '');
      };
      dragGhostFavicon.appendChild(img);
      applyFaviconContrast(dragGhostFavicon, faviconUrl);
    } else {
      dragGhostFavicon.innerHTML = getDefaultFaviconIcon(data.url || '');
    }
  }

  if (dragGhostTitle) {
    dragGhostTitle.textContent = data.title || 'New Tab';
  }

  dragGhostEl.classList.remove('hidden');
}

function updateDragGhostPosition(e) {
  if (!dragGhostEl || dragGhostEl.classList.contains('hidden')) return;
  const x = e.clientX || 0;
  const y = e.clientY || 0;
  if (x > 0 || y > 0) {
    const isHoveringPinned = shortcutsGrid && shortcutsGrid.classList.contains('drag-over');
    if (isHoveringPinned) {
      dragGhostEl.classList.add('is-hovering-pinned');
    } else {
      dragGhostEl.classList.remove('is-hovering-pinned');
    }

    dragGhostEl.style.transform = `translate3d(${x + 12}px, ${y + 12}px, 0)`;
  }
}

function removeDragGhost() {
  if (!dragGhostEl) return;
  dragGhostEl.classList.remove('is-hovering-pinned');
  dragGhostEl.classList.add('hidden');
  dragGhostEl.style.transform = 'translate3d(-9999px, -9999px, 0)';
}

let dropTargetInfo = null;
let activeDragState = { tab: null, pinned: null, targetInfo: null };

function clearDropIndicators() {
  if (!tabsContainer) return;
  const tabEls = tabsContainer.querySelectorAll('.tab');
  tabEls.forEach(t => t.classList.remove('drop-target-top', 'drop-target-bottom', 'drop-target-left', 'drop-target-right', 'shift-down', 'shift-up'));
  dropTargetInfo = null;
}

function renderTabsAnimated() {
  if (!tabsContainer) {
    renderTabs();
    return;
  }

  const horizontalTabs = !!(tabsContainer.closest && tabsContainer.closest('.chrome-panel--horizontal'));
  const firstPositions = new Map();
  const existingTabEls = tabsContainer.querySelectorAll('.tab');
  existingTabEls.forEach(el => {
    const id = el.dataset.tabId;
    if (id) {
      const rect = el.getBoundingClientRect();
      firstPositions.set(id, horizontalTabs ? rect.left : rect.top);
    }
  });

  renderTabs();

  const newTabEls = tabsContainer.querySelectorAll('.tab');

  // Bolt: Batch DOM reads to prevent layout thrashing
  const moves = [];
  newTabEls.forEach(el => {
    const id = el.dataset.tabId;
    const firstPos = firstPositions.get(id);
    if (firstPos !== undefined) {
      const rect = el.getBoundingClientRect();
      const lastPos = horizontalTabs ? rect.left : rect.top;
      const delta = firstPos - lastPos;
      if (Math.abs(delta) > 1) {
        moves.push({ el, delta });
      }
    }
  });

  // Bolt: Batch DOM writes. The axis follows the panel the tabs widget lives in.
  moves.forEach(({ el, delta }) => {
    el.style.transition = 'none';
    el.style.transform = horizontalTabs ? `translateX(${delta}px)` : `translateY(${delta}px)`;

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        el.style.transition = 'transform 0.32s cubic-bezier(0.34, 1.4, 0.64, 1)';
        el.style.transform = horizontalTabs ? 'translateX(0)' : 'translateY(0)';
      });
    });
  });
}

function saveCurrentSessionNow() {
  if (!window.naptureAPI || !window.naptureAPI.saveSession) return;
  clearTimeout(sessionSaveTimeout);

  const pinnedTabIds = new Set(pinnedSites.map(p => p.tabId));
  const pinnedUrls = new Set(pinnedSites.map(p => (p.url || '').trim().toLowerCase().replace(/\/+$/, '')));

  const bookmarkTabIds = window.getBookmarkTabIds ? new Set(window.getBookmarkTabIds()) : new Set();
  const bUrls = [];
  if (window.customBookmarks) {
    function collectUrl(list) {
      for (const item of list) {
        if (item.type === 'folder' && item.children) collectUrl(item.children);
        else if (item.type === 'link' && item.url) bUrls.push((item.url || '').trim().toLowerCase().replace(/\/+$/, ''));
      }
    }
    collectUrl(window.customBookmarks);
  }
  const bookmarkUrls = new Set(bUrls);

  // Only save regular non-pinned, non-bookmark tabs with actual urls (strip welcome pages, pinned tabs, and bookmark tabs)
  const validTabs = tabs
    .map(t => {
      const cleanUrl = (t.url || '').trim().toLowerCase().replace(/\/+$/, '');
      const isPinned = pinnedTabIds.has(t.id) || pinnedUrls.has(cleanUrl);
      const isBookmark = bookmarkTabIds.has(t.id) || bookmarkUrls.has(cleanUrl);
      return { ...t, isPinned, isBookmark };
    })
    .filter(t => !isWelcomeUrl(t.url) && !t.isPinned && !t.isBookmark);

  window.naptureAPI.saveSession(validTabs);
}

function scheduleSessionSave() {
  if (!window.naptureAPI || !window.naptureAPI.saveSession) return;
  clearTimeout(sessionSaveTimeout);
  sessionSaveTimeout = setTimeout(saveCurrentSessionNow, 400);
}

window.addEventListener('beforeunload', () => {
  saveCurrentSessionNow();
});

window.addEventListener('pagehide', () => {
  saveCurrentSessionNow();
});

// Quick Menu & Main Panel Handlers
const quickMenuBtn = document.getElementById('quick-menu-btn');
const quickMenuPanel = document.getElementById('quick-menu-panel');
const quickMenuCloseBtn = document.getElementById('quick-menu-close-btn');
const quickMenuSettings = document.getElementById('quick-menu-settings');
const quickMenuAbout = document.getElementById('quick-menu-about');

if (quickMenuBtn && quickMenuPanel) {
  quickMenuBtn.addEventListener('click', (e) => {
    if (isToolbarCustomizing) return;
    e.stopPropagation();
    const willOpen = quickMenuPanel.classList.contains('hidden') || quickMenuPanel.classList.contains('closing');
    closeAllPopups(quickMenuPanel);
    if (willOpen) {
      showPanel(quickMenuPanel);
    } else {
      hidePanel(quickMenuPanel);
    }
  });

  if (quickMenuSettings) {
    quickMenuSettings.addEventListener('click', () => {
      closeAllPopups();
      openInternalPage('napture://settings/', 'Settings');
    });
  }

  if (quickMenuAbout) {
    quickMenuAbout.addEventListener('click', () => {
      closeAllPopups();
      openInternalPage('napture://about/', 'About Napture');
    });
  }

  document.addEventListener('click', (e) => {
    const isInside = e.composedPath
      ? e.composedPath().some(el => el === quickMenuPanel || el === quickMenuBtn)
      : (quickMenuPanel.contains(e.target) || quickMenuBtn.contains(e.target));
    if (!isInside) {
      hidePanel(quickMenuPanel);
    }
  });
}

function endDrag() {
  draggedTab = null;
  draggedPinnedSite = null;
  draggedTopBarIdx = null;
  draggedPaletteItem = null;
  activeDragState = { tab: null, pinned: null, targetInfo: null };
  dragCounter = 0;
  tabsDragCounter = 0;

  document.body.classList.remove('dragging-tab');
  document.body.classList.remove('dragging-pinned-site');
  document.body.classList.remove('dragging-bookmark');

  if (shortcutsGrid) shortcutsGrid.classList.remove('drag-over');
  if (tabsContainer) tabsContainer.classList.remove('drag-over');
  const bookmarksEl = document.getElementById('bookmarks-container');
  if (bookmarksEl) bookmarksEl.classList.remove('drag-over');

  clearDropIndicators();
  removeDragGhost();
  if (window.naptureAPI && window.naptureAPI.setDraggingState) {
    window.naptureAPI.setDraggingState(false);
  }
}

// Global mouse and drag position trackers to guarantee smooth cursor following & state cleanup
// Drag-end fires for the tab element, the document and the window; only the
// first one should tear the tab out, otherwise a second window is created for
// a tab that is already gone.
const pendingDetachTabIds = new Set();

function scheduleDetachCheck(tabData, x, y) {
  if (!tabData) return;
  if (pendingDetachTabIds.has(tabData.tabId)) return;
  pendingDetachTabIds.add(tabData.tabId);
  
  // Instantly hide the tab so it feels like it detached immediately
  const tabEl = document.querySelector(`.tab-container[data-id="${tabData.tabId}"]`) || document.querySelector(`.tab[data-id="${tabData.tabId}"]`);
  if (tabEl) tabEl.style.display = 'none';

  // Immediately clear drag state and indicators from the source window
  endDrag();

  setTimeout(() => {
    // If the tab was adopted by another window, onTabAdoptedByAnotherWindow 
    // will have already removed it from our local tabs array!
    const idx = tabs.findIndex(t => t.id === tabData.tabId);
    if (idx === -1) {
      pendingDetachTabIds.delete(tabData.tabId);
      if (tabEl) tabEl.style.display = '';
      return; // Tab no longer belongs to us
    }
    // Without the bridge there is no way to hand the tab off; keep it here
    // instead of leaving a permanently hidden row behind.
    if (!window.naptureAPI || typeof window.naptureAPI.detachTab !== 'function') {
      pendingDetachTabIds.delete(tabData.tabId);
      if (tabEl) tabEl.style.display = '';
      return;
    }

    window.naptureAPI.detachTab({
      tabId: tabData.tabId,
      url: tabData.url,
      title: tabData.title,
      containerId: tabData.containerId,
      x, y,
      width: 1200, height: 800
    });

    tabs.splice(idx, 1);
    pendingDetachTabIds.delete(tabData.tabId);
    if (activeTabId === tabData.tabId) {
      if (tabs.length > 0) switchTab(tabs[0].id);
      else activeTabId = null;
    }
    renderTabsAnimated();

    const pinnedTabIds = new Set(pinnedSites.map(p => p.tabId));
    const regularTabs = tabs.filter(t => !pinnedTabIds.has(t.id));
    if (regularTabs.length === 0) {
      window.naptureAPI.windowClose();
    }
  }, 0); // reduced from 120ms to 0ms for instant execution
}

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (draggedTopBarIdx !== null && e.dataTransfer) {
    e.dataTransfer.dropEffect = 'move';
  }
  updateDragGhostPosition(e);
});

window.addEventListener('drop', (e) => {
  e.preventDefault();
  if (draggedTopBarIdx !== null && !e.target.closest('.header-center')) {
    const removed = activeToolbarLayout[draggedTopBarIdx];
    if (removed && removed.id !== 'address-container') {
      activeToolbarLayout.splice(draggedTopBarIdx, 1);
      draggedTopBarIdx = null;
      saveToolbarState();
      renderToolbarCustomizable();
      if (typeof renderCustomizerWorkspace === 'function') renderCustomizerWorkspace();
    }
  }
  endDrag();
});

document.addEventListener('mousemove', updateDragGhostPosition);
document.addEventListener('dragend', (e) => {
  if (draggedTab && e.dataTransfer && e.dataTransfer.dropEffect === 'none') {
    scheduleDetachCheck(draggedTab, e.screenX, e.screenY);
  }
  endDrag();
});
window.addEventListener('mouseup', () => { endDrag(); });

// ----------------------------------------------------
// Pinned Sites Storage & Rendering (Drag-and-Drop)
// ----------------------------------------------------
window.addEventListener('storage', (e) => {
  if (e.key === 'pinned-sites') {
    loadPinnedSites({ skipLocalStorageWrite: true });
    renderPinnedSites();
    renderTabsAnimated();
  }
});

if (window.naptureAPI && window.naptureAPI.onTabAdoptedByAnotherWindow) {
  window.naptureAPI.onTabAdoptedByAnotherWindow((tabId) => {
    const idx = tabs.findIndex(t => t.id === tabId);
    if (idx !== -1) {
      tabs.splice(idx, 1);
      if (activeTabId === tabId) {
        if (tabs.length > 0) switchTab(tabs[0].id);
        else activeTabId = null;
      }
      renderTabsAnimated();
    }
    const pinnedTabIds = new Set(pinnedSites.map(p => p.tabId));
    const regularTabs = tabs.filter(t => !pinnedTabIds.has(t.id));
    if (regularTabs.length === 0) {
      window.naptureAPI.windowClose();
    }
  });
}

if (window.naptureAPI && window.naptureAPI.onAdoptTab) {
  window.naptureAPI.onAdoptTab((data) => {
    const pinnedTabIds = new Set(pinnedSites.map(p => p.tabId));
    const regularTabs = tabs.filter(t => !pinnedTabIds.has(t.id));
    if (regularTabs.length === 1 && isWelcomeUrl(regularTabs[0].url)) {
      if (window.naptureAPI.closeTab) window.naptureAPI.closeTab(regularTabs[0].id);
      const idx = tabs.findIndex(t => t.id === regularTabs[0].id);
      if (idx !== -1) tabs.splice(idx, 1);
    }
    tabs.push({ id: data.tabId, url: data.url, title: data.title, favicon: data.favicon || null, isLoading: false, themeColor: data.themeColor || null, containerId: normalizeContainerId(data.containerId) });
    renderTabsAnimated();
    switchTab(data.tabId);
  });
}

function loadPinnedSites(options = {}) {
  const saved = localStorage.getItem('pinned-sites');
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      // Deduplicate parsed pinned sites by clean URL
      const uniqueParsed = [];
      const seen = new Set();
      for (const p of parsed) {
        if (!p || !p.url) continue;
        const clean = (p.url || '').trim().toLowerCase().replace(/\/+$/, '');
        if (!seen.has(clean)) {
          seen.add(clean);
          uniqueParsed.push(p);
        }
      }

      const oldPinned = [...pinnedSites];
      
      pinnedSites = uniqueParsed.map(newP => {
        const cleanNew = (newP.url || '').trim().toLowerCase().replace(/\/+$/, '');
        const existing = oldPinned.find(oldP => {
          const cleanOld = (oldP.url || '').trim().toLowerCase().replace(/\/+$/, '');
          return cleanOld === cleanNew;
        });
        return {
          ...newP,
          containerId: resolveStoredContainerId(
            newP.containerId != null ? newP.containerId : (existing && existing.containerId),
            newP.url
          ),
          tabId: existing ? existing.tabId : null
        };
      });
      
      oldPinned.forEach(oldP => {
        const cleanOld = (oldP.url || '').trim().toLowerCase().replace(/\/+$/, '');
        const stillExists = pinnedSites.find(p => {
          const cleanNew = (p.url || '').trim().toLowerCase().replace(/\/+$/, '');
          return cleanNew === cleanOld;
        });
        
        if (!stillExists && oldP.tabId && activeTabId !== oldP.tabId) {
          const idx = tabs.findIndex(t => t.id === oldP.tabId);
          if (idx !== -1) {
            tabs.splice(idx, 1);
            if (window.naptureAPI && window.naptureAPI.closeTab) {
              window.naptureAPI.closeTab(oldP.tabId);
            }
            renderTabsAnimated();
          }
        }
      });
      // Save deduplicated version back to localStorage without triggering a network sync loop
      if (!options.skipLocalStorageWrite) {
        const toSave = pinnedSites.map(({ title, url, favicon, containerId }) => ({ title, url, favicon, containerId }));
        const newSavedStr = JSON.stringify(toSave);
        if (newSavedStr !== saved) {
          localStorage.setItem('pinned-sites', newSavedStr);
        }
      }
    } catch (e) {
      console.error('Error loading pinned sites:', e);
    }
  }
}

function savePinnedSites() {
  // Strip in-memory tabIds before persisting — tabIds don't survive restarts
  // Deduplicate before saving
  const unique = [];
  const seen = new Set();
  for (const p of pinnedSites) {
    if (!p || !p.url) continue;
    const clean = (p.url || '').trim().toLowerCase().replace(/\/+$/, '');
    if (!seen.has(clean)) {
      seen.add(clean);
      unique.push(p);
    }
  }
  pinnedSites = unique;

  const toSave = pinnedSites.map(({ title, url, favicon, containerId }) => ({ title, url, favicon, containerId }));
  const newSavedStr = JSON.stringify(toSave);
  if (newSavedStr !== localStorage.getItem('pinned-sites')) {
    localStorage.setItem('pinned-sites', newSavedStr);
  }
  if (window.naptureAPI && window.naptureAPI.syncPinnedTabs) {
    // Publish the URL alongside the id: another window showing the same pin is
    // the same pinned tab, so it can reuse this id and open it as a "Focus
    // here" placeholder instead of loading a second copy of the page.
    window.naptureAPI.syncPinnedTabs(
      pinnedSites
        .filter(p => p && p.tabId != null && p.url)
        .map(p => ({ tabId: p.tabId, url: p.url, containerId: p.containerId || 'none' }))
    );
  }
  if (window.naptureAPI && window.naptureAPI.savePinnedSites) {
    window.naptureAPI.savePinnedSites(toSave);
  }
}

// Main shares every window's live pin ids by URL. Adopting the id a pin is
// already open with elsewhere is what makes the cross-window "Focus here"
// screen appear for pinned tabs (issue #127), the same way bookmarked tabs
// share their tab id. Pins this window is already displaying keep their id.
function applySharedPinnedTabs(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return false;
  const sharedByUrl = new Map();
  for (const entry of entries) {
    if (!entry || entry.tabId == null || !entry.url) continue;
    if (tabs.some(tab => tab && tab.id === entry.tabId)) continue;
    sharedByUrl.set(normalizePinnedUrl(entry.url), entry.tabId);
  }
  if (sharedByUrl.size === 0) return false;

  let changed = false;
  for (const pinnedSite of pinnedSites) {
    if (!pinnedSite || !pinnedSite.url) continue;
    if (pinnedSite.tabId != null && tabs.some(tab => tab && tab.id === pinnedSite.tabId)) continue;
    const sharedId = sharedByUrl.get(normalizePinnedUrl(pinnedSite.url));
    if (sharedId == null || pinnedSite.tabId === sharedId) continue;
    pinnedSite.tabId = sharedId;
    changed = true;
  }
  if (changed) {
    renderPinnedSites();
    renderTabsAnimated();
  }
  return changed;
}

if (window.naptureAPI && typeof window.naptureAPI.onPinnedTabsShared === 'function') {
  try {
    window.naptureAPI.onPinnedTabsShared((entries) => { applySharedPinnedTabs(entries); });
  } catch (e) {}
}

// existingTabId: the id of an already-open tab to adopt as the pinned tab.
// If not provided, a silent sleeping tab is created for this site. Pinned tabs
// must not load while hidden: password-manager extensions such as Proton Pass
// only start their passkey bridge when the tab is visible.
// containerId: the container the pin belongs to, so it reopens there later.
function addPinnedSite(title, url, favicon, existingTabId, containerId = null) {
  if (existingTabId && pinnedSites.some(p => p.tabId === existingTabId)) return;
  const sourceTab = existingTabId ? tabs.find(tab => tab.id === existingTabId) : null;
  const pinContainerId = resolveStoredContainerId(
    containerId != null ? containerId : (sourceTab && sourceTab.containerId),
    url
  );
  const tabId = existingTabId || createTab(url, false, null, false, true, pinContainerId);
  pinnedSites.push({ title, url, favicon, tabId, containerId: pinContainerId });
  savePinnedSites();
  renderPinnedSites();
  renderTabs();
}

function unpinPinnedSite(target) {
  const targetTabId = (typeof target === 'object' && target !== null) ? target.tabId : target;
  const targetUrl = (typeof target === 'object' && target !== null) ? target.url : target;

  pinnedSites = pinnedSites.filter(p => {
    if (targetTabId && p.tabId === targetTabId) return false;
    if (targetUrl && (p.url === targetUrl || p.url.replace(/\/+$/, '') === targetUrl.replace(/\/+$/, ''))) return false;
    return true;
  });

  savePinnedSites();
  renderPinnedSites();
  renderTabs();
}

function removePinnedSite(target, event) {
  if (event) event.stopPropagation();
  unpinPinnedSite(target);
}

// Moves a pinned shortcut into the regular tab list. A pin that was never
// loaded has no tab to move, so it is recreated as a sleeping tab — the site
// stays visible without being fetched instead of vanishing with the shortcut.
function movePinnedSiteToTabs(pinnedSite, targetInfo = null) {
  if (!pinnedSite || !pinnedSite.url) return null;

  const openTab = pinnedSite.tabId ? tabs.find(tab => tab.id === pinnedSite.tabId) : null;
  if (openTab) {
    unpinPinnedSite(pinnedSite);
    return openTab.id;
  }

  const newTabId = createTab(pinnedSite.url, false, null, true, true, resolveStoredContainerId(pinnedSite.containerId, pinnedSite.url));
  const newTab = tabs.find(tab => tab.id === newTabId);
  if (newTab) {
    newTab.title = pinnedSite.title || newTab.title;
    newTab.favicon = pinnedSite.favicon || null;
  }
  unpinPinnedSite(pinnedSite);

  if (newTab && targetInfo) {
    let toIndex = -1;
    if (targetInfo.targetTabId) {
      toIndex = tabs.findIndex(tab => tab.id === targetInfo.targetTabId);
      if (toIndex !== -1 && targetInfo.position === 'after') toIndex += 1;
    }
    const fromIndex = tabs.indexOf(newTab);
    if (fromIndex !== -1) {
      tabs.splice(fromIndex, 1);
      if (toIndex !== -1) tabs.splice(toIndex, 0, newTab);
      else tabs.push(newTab);
    }
  }

  renderTabsAnimated();
  return newTabId;
}

if (typeof window !== 'undefined') {
  window.movePinnedSiteToTabs = movePinnedSiteToTabs;
}

function getEmojiOrFallbackForUrl(url, title) {
  return title ? title.charAt(0).toUpperCase() : '';
}

let wasDroppedInPinnedGrid = false;

function normalizePinnedUrl(url) {
  return String(url || '').trim().toLowerCase().replace(/\/+$/, '');
}

// A favicon event belongs to a pinned site only when it comes from the page
// the pin points at. A pin can have no live tabId (after a restart or a sync),
// and a pinned tab can drift to another URL, so match the page URL first.
function pinnedMatchesTab(pinnedSite, tabId, pageUrl) {
  if (!pinnedSite) return false;
  const hasPageUrl = typeof pageUrl === 'string' && pageUrl.trim() !== '';
  if (hasPageUrl) {
    if (pinnedSite.url && normalizePinnedUrl(pinnedSite.url) === normalizePinnedUrl(pageUrl)) return true;
    return !pinnedSite.url && tabId != null && pinnedSite.tabId === tabId;
  }
  return tabId != null && pinnedSite.tabId === tabId;
}

// What counts as a changed page, copied from Zen's pinned tabs: ignore the
// #fragment, compare the canonical URL (host case, default ports and dot
// segments normalise; path, query and scheme changes count as a new page).
function normalizeDriftUrl(url) {
  const raw = String(url || '').split('#')[0].trim();
  if (!raw) return '';
  try {
    return new URL(raw).href.replace(/\/+$/, '');
  } catch (e) {
    return raw.toLowerCase().replace(/\/+$/, '');
  }
}

function getPinnedSiteLiveTab(pinnedSite) {
  if (!pinnedSite || pinnedSite.tabId == null) return null;
  return tabs.find(tab => tab.id === pinnedSite.tabId) || null;
}

// A pin has drifted once its tab navigates away from the pinned page. It then
// offers the same return control a bookmarked tab shows.
function isPinnedSiteDrifted(pinnedSite) {
  const liveTab = getPinnedSiteLiveTab(pinnedSite);
  if (!liveTab || !liveTab.url) return false;
  return normalizeDriftUrl(liveTab.url) !== normalizeDriftUrl(pinnedSite.url);
}

function returnPinnedSiteToPinnedPage(pinnedSite) {
  if (!pinnedSite || !pinnedSite.url) return;
  const liveTab = getPinnedSiteLiveTab(pinnedSite);
  if (!liveTab) {
    openPinnedSite(pinnedSite);
    return;
  }
  if (liveTab.id !== activeTabId) switchTab(liveTab.id);
  setTimeout(() => {
    if (window.naptureAPI && window.naptureAPI.navigate) {
      window.naptureAPI.navigate(pinnedSite.url);
    }
  }, 50);
}

// Opens the tab that belongs to a pinned shortcut. Pinned sites persist only
// their URL, so after a restart tabId is empty; adopt an already-open tab for
// the same URL instead of opening a duplicate. Rendering the strip after the
// association exists is what keeps the tab out of the regular tab list.
function openPinnedSite(pinnedSite) {
  if (!pinnedSite || !pinnedSite.url) return;

  // The pin keeps its own container: a nearby tab in another container is not
  // a substitute for it, and the reopened tab never inherits the active one.
  const pinContainerId = resolveStoredContainerId(pinnedSite.containerId, pinnedSite.url);
  pinnedSite.containerId = pinContainerId;

  if (pinnedSite.tabId && tabs.some(t => t.id === pinnedSite.tabId)) {
    switchTab(pinnedSite.tabId);
    return;
  }

  const pinnedTabIds = new Set(pinnedSites.map(site => site.tabId).filter(id => id != null));
  const bookmarkTabIds = window.getBookmarkTabIds ? new Set(window.getBookmarkTabIds()) : new Set();
  const cleanTarget = normalizePinnedUrl(pinnedSite.url);
  const existingTab = tabs.find(tab => {
    if (!tab || !tab.url || isWelcomeUrl(tab.url)) return false;
    if (pinnedTabIds.has(tab.id) || bookmarkTabIds.has(tab.id)) return false;
    if (normalizeContainerId(tab.containerId) !== pinContainerId) return false;
    return normalizePinnedUrl(tab.url) === cleanTarget;
  });

  if (existingTab) {
    pinnedSite.tabId = existingTab.id;
    savePinnedSites();
    switchTab(pinnedSite.tabId);
    // The adopted tab now belongs to the pin, so drop its regular row.
    if (!updateActiveTabHighlight()) {
      renderTabs();
      scrollActiveTabIntoView();
    }
  } else if (pinnedSite.tabId) {
    // The pin is already open in another window. Reuse that tab id so main
    // answers with the remote tab and the "Focus here" screen appears
    // (issue #127) instead of loading a second copy of the pinned page. A
    // stale id (its window closed) just opens as a normal tab.
    createTab(pinnedSite.url, true, pinnedSite.tabId, false, false, pinContainerId);
  } else {
    // forceNew bypasses the bookmark/switch-to-existing lookups: those can
    // hand back a tab id owned by another window, which made the shortcut
    // look like it had failed to open. Claim the id before creating the tab:
    // switchTab() renders the strip during createTab, and a pin without its
    // tab id would leave a regular row behind for the page it is about to
    // own (issue #129).
    pinnedSite.tabId = generateId();
    createTab(pinnedSite.url, true, pinnedSite.tabId, true, false, pinContainerId);
    savePinnedSites();
  }

  // The pin's tab is now active; repaint the highlight instead of rebuilding
  // the grid (and flashing every shortcut favicon) under the click (#129).
  if (!updatePinnedActiveHighlight()) renderPinnedSites();
}

// Switching tabs only changes which pinned shortcut is highlighted. Rebuilding
// the whole grid re-created every shortcut's favicon and made the pinned area
// visibly redraw on each switch (issue #129). Update just the active flags
// while the DOM still matches the model, and fall back to a full render when
// it does not.
function updatePinnedActiveHighlight() {
  if (!shortcutsGrid) return false;
  const btnEls = shortcutsGrid.querySelectorAll('.shortcut-btn');
  if (btnEls.length !== pinnedSites.length) return false;
  for (let i = 0; i < btnEls.length; i += 1) {
    const btn = btnEls[i];
    const pinnedSite = pinnedSites[i];
    if (!btn || !pinnedSite || btn.dataset.index !== String(i)) return false;
    btn.classList.toggle('active', !!(pinnedSite.tabId && pinnedSite.tabId === activeTabId));
  }
  return true;
}

// Paint one pinned shortcut's favicon or fallback. Keeping the state on the
// element means a favicon update for one pin does not re-create every other
// pin's icon (the fallback for a site without a favicon made those flash).
function renderPinnedSiteIcon(iconSpan, p) {
  if (!iconSpan || !p) return;
  const favUrl = getSafeFaviconUrl(p.favicon) || getSafeFaviconUrl(getFaviconForUrl(p.url));
  const iconState = favUrl ? `favicon:${favUrl}` : `fallback:${p.url || ''}|${p.title || ''}`;
  if (iconSpan.dataset && iconSpan.dataset.pinIconState === iconState) return;
  if (iconSpan.dataset) iconSpan.dataset.pinIconState = iconState;
  applyFaviconContrast(iconSpan, null);
  iconSpan.textContent = '';
  if (favUrl) {
    const img = document.createElement('img');
    img.src = favUrl;
    img.style.width = '16px';
    img.style.height = '16px';
    img.style.objectFit = 'contain';
    img.onerror = () => {
      applyFaviconContrast(iconSpan, null);
      iconSpan.textContent = getEmojiOrFallbackForUrl(p.url, p.title);
    };
    iconSpan.appendChild(img);
    applyFaviconContrast(iconSpan, favUrl);
  } else {
    iconSpan.textContent = getEmojiOrFallbackForUrl(p.url, p.title);
  }
}

function updatePinnedSiteFavicon(tabId, pageUrl) {
  if (!shortcutsGrid) {
    renderPinnedSites();
    return;
  }
  let needsFullRender = false;
  pinnedSites.forEach((p, index) => {
    if (!pinnedMatchesTab(p, tabId, pageUrl)) return;
    const btn = shortcutsGrid.querySelector(`.shortcut-btn[data-index="${index}"]`);
    const iconSpan = btn ? btn.querySelector('.shortcut-icon') : null;
    if (!iconSpan) {
      needsFullRender = true;
      return;
    }
    renderPinnedSiteIcon(iconSpan, p);
  });
  if (needsFullRender) renderPinnedSites();
}

function renderPinnedSites() {
  const pinnedContainer = document.getElementById('pinned-shortcuts') || document.querySelector('.pinned-shortcuts');
  const isDraggingTab = document.body.classList.contains('dragging-tab') || document.body.classList.contains('dragging-bookmark');

  if (pinnedContainer) {
    const pinnedIsEmpty = pinnedSites.length === 0;
    pinnedContainer.classList.toggle('is-empty', pinnedIsEmpty);
    const pinnedWidget = pinnedContainer.closest ? pinnedContainer.closest('.panel-widget--pinned') : null;
    if (pinnedWidget) pinnedWidget.classList.toggle('is-empty', pinnedIsEmpty);

    if (isDraggingTab) {
      pinnedContainer.classList.add('is-dragging');
    } else {
      pinnedContainer.classList.remove('is-dragging');
    }
  }

  shortcutsGrid.innerHTML = '';
  const fragment = document.createDocumentFragment();
  pinnedSites.forEach((p, index) => {
    const btn = document.createElement('button');
    btn.className = 'shortcut-btn';
    btn.dataset.index = index;
    // Highlight if this pinned site's tab is currently active
    if (p.tabId && p.tabId === activeTabId) {
      btn.classList.add('active');
    }
    btn.title = p.title;
    btn.draggable = true;

    btn.addEventListener('dragstart', (e) => {
      if (isToolbarCustomizing) {
        e.preventDefault();
        return;
      }
      btn.classList.add('dragging');
      document.body.classList.add('dragging-pinned-site');
      window.naptureAPI.setDraggingState(true);
      if (e.dataTransfer) {
        e.dataTransfer.setDragImage(emptyDragImage, 0, 0);
      }

      const pinnedData = {
        source: 'pinned',
        title: p.title,
        url: p.url,
        favicon: p.favicon,
        tabId: p.tabId,
        containerId: resolveStoredContainerId(p.containerId, p.url),
        index: index
      };
      draggedPinnedSite = pinnedData;
      wasDroppedInPinnedGrid = false;
      createDragGhost(pinnedData);
      updateDragGhostPosition(e);

      e.dataTransfer.effectAllowed = 'all';
      e.dataTransfer.setData('text/plain', JSON.stringify(pinnedData));
      e.dataTransfer.setData('application/json', JSON.stringify(pinnedData));
    });

    btn.addEventListener('dragend', () => {
      btn.classList.remove('dragging');
      if (draggedPinnedSite && !wasDroppedInPinnedGrid) {
        const siteToUnpin = draggedPinnedSite;
        endDrag();
        unpinPinnedSite(siteToUnpin);
      } else {
        endDrag();
        renderPinnedSites();
      }
    });

    btn.addEventListener('click', () => {
      if (isToolbarCustomizing) return;
      openPinnedSite(p);
    });

    btn.addEventListener('auxclick', (e) => {
      if (isToolbarCustomizing) return;
      if (e.button === 1) {
        e.preventDefault();
        if (p.url && typeof createTab === 'function') {
          createTab(p.url, false, null, false, false, resolveStoredContainerId(p.containerId, p.url));
        }
      }
    });

    btn.addEventListener('mousedown', (e) => {
      if (e.button === 1) {
        e.preventDefault();
      }
    });

    const iconSpan = document.createElement('span');
    iconSpan.className = 'shortcut-icon';
    renderPinnedSiteIcon(iconSpan, p);

    btn.appendChild(iconSpan);

    // Kept in the DOM for every pinned site; the "rows" display mode reveals
    // it, while the default icon grid hides it in CSS.
    const labelSpan = document.createElement('span');
    labelSpan.className = 'shortcut-label';
    labelSpan.textContent = p.title || p.url || '';
    btn.appendChild(labelSpan);

    // Small dot in the left corner identifies a pinned tab's container.
    const pinContainer = getContainer(p.containerId);
    if (pinContainer) {
      btn.classList.add('has-container');
      btn.style.setProperty('--container-color', pinContainer.color);
      const containerDot = document.createElement('span');
      containerDot.className = 'shortcut-container-dot';
      containerDot.setAttribute('aria-hidden', 'true');
      btn.appendChild(containerDot);
    }

    // Mirrors the bookmarked tab's minus: it only appears while the tab sits
    // somewhere other than its pinned page.
    if (isPinnedSiteDrifted(p)) {
      const returnBtn = document.createElement('div');
      returnBtn.className = 'shortcut-return-btn';
      returnBtn.innerHTML = '&minus;';
      returnBtn.title = t('return_to_pinned_page');
      returnBtn.setAttribute('role', 'button');
      returnBtn.setAttribute('aria-label', t('return_to_pinned_page'));
      returnBtn.draggable = false;
      returnBtn.addEventListener('mousedown', (e) => e.stopPropagation());
      returnBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (isToolbarCustomizing) return;
        returnPinnedSiteToPinnedPage(p);
      });
      btn.appendChild(returnBtn);
    }

    fragment.appendChild(btn);
  });
  shortcutsGrid.appendChild(fragment);
}

// Drag-and-Drop event registrations for Pinned Area & Sidebar Top
const pinnedContainer = document.getElementById('pinned-shortcuts') || document.querySelector('.pinned-shortcuts');
const shortcutsGridEl = document.getElementById('shortcuts-grid');
const sidebarTopEl = document.querySelector('.sidebar-top');

function handlePinnedDrop(e) {
  if (sidebarWindowDragActive) return;
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }

  let currentTab = draggedTab || (activeDragState && activeDragState.tab);
  let currentPinned = draggedPinnedSite || (activeDragState && activeDragState.pinned);

  if (!currentTab && !currentPinned && e && e.dataTransfer) {
    try {
      const raw = e.dataTransfer.getData('text/plain');
      if (raw) {
        const parsed = JSON.parse(raw);
        // Bookmarks and restarted pins have no tabId, so identify the source
        // explicitly instead of requiring a live tab id.
        if (parsed.source === 'bookmark') currentTab = parsed;
        else if (parsed.source === 'pinned') currentPinned = parsed;
        else if (parsed.tabId && parsed.url) currentTab = parsed;
        else if (parsed.index !== undefined) currentPinned = parsed;
      }
    } catch (err) {}
  }

  if (currentPinned) {
    wasDroppedInPinnedGrid = true;
    const targetBtn = e.target ? e.target.closest('.shortcut-btn') : null;
    if (targetBtn && targetBtn.dataset.index !== undefined) {
      const toIndex = parseInt(targetBtn.dataset.index, 10);
      const fromIndex = currentPinned.index;
      if (fromIndex !== undefined && fromIndex !== toIndex && toIndex >= 0 && toIndex < pinnedSites.length) {
        const [moved] = pinnedSites.splice(fromIndex, 1);
        pinnedSites.splice(toIndex, 0, moved);
        savePinnedSites();
      }
    }
    renderPinnedSites();
    endDrag();
    return;
  }

  if (currentTab && currentTab.url) {
    const isBookmarkDrag = currentTab.source === 'bookmark';
    addPinnedSite(currentTab.title, currentTab.url, currentTab.favicon, currentTab.tabId, currentTab.containerId);
    // Matches the "Move to → Pinned" menu action: the bookmark entry is
    // consumed by the move, while its open tab (if any) becomes the pin's tab.
    if (isBookmarkDrag && currentTab.type !== 'folder' && currentTab.id && typeof window.removeBookmarkById === 'function') {
      window.removeBookmarkById(currentTab.id, false);
    }
  }

  renderPinnedSites();
  renderTabsAnimated();
  endDrag();
}

[pinnedContainer, shortcutsGridEl].forEach(el => {
  if (!el) return;
  el.addEventListener('dragenter', (e) => {
    if (sidebarWindowDragActive) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounter++;
    if (shortcutsGrid) shortcutsGrid.classList.add('drag-over');
  });

  el.addEventListener('dragover', (e) => {
    if (sidebarWindowDragActive) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (shortcutsGrid) shortcutsGrid.classList.add('drag-over');
    clearDropIndicators();
    updateDragGhostPosition(e);
  });

  el.addEventListener('dragleave', (e) => {
    if (sidebarWindowDragActive) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounter--;
    if (dragCounter <= 0) {
      dragCounter = 0;
      if (shortcutsGrid) shortcutsGrid.classList.remove('drag-over');
    }
  });

  el.addEventListener('drop', handlePinnedDrop);
});

if (sidebarTopEl) {
  sidebarTopEl.addEventListener('dragover', (e) => {
    if (draggedTab && pinnedContainer) {
      const containerRect = pinnedContainer.getBoundingClientRect();
      if (e.clientY <= containerRect.bottom + 6) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (shortcutsGrid) shortcutsGrid.classList.add('drag-over');
        clearDropIndicators();
        updateDragGhostPosition(e);
      } else {
        if (shortcutsGrid) shortcutsGrid.classList.remove('drag-over');
      }
    }
  });

  sidebarTopEl.addEventListener('drop', (e) => {
    if (draggedTab && pinnedContainer) {
      const containerRect = pinnedContainer.getBoundingClientRect();
      if (e.clientY <= containerRect.bottom + 6) {
        handlePinnedDrop(e);
      }
    }
  });
}

if (tabsContainer) {
  tabsContainer.addEventListener('dragenter', (e) => {
    if (sidebarWindowDragActive) return;
    e.preventDefault();
    tabsDragCounter++;
    tabsContainer.classList.add('drag-over');
  });

  tabsContainer.addEventListener('dragover', (e) => {
  if (sidebarWindowDragActive) return;
  e.preventDefault();

  const pinnedRect = pinnedContainer ? pinnedContainer.getBoundingClientRect() : null;
  const overPinned = !!pinnedRect &&
    e.clientX >= pinnedRect.left && e.clientX <= pinnedRect.right &&
    e.clientY >= pinnedRect.top && e.clientY <= pinnedRect.bottom;
  if (overPinned) {
    if (draggedTab) {
      e.dataTransfer.dropEffect = 'move';
      if (shortcutsGrid) shortcutsGrid.classList.add('drag-over');
      clearDropIndicators();
      updateDragGhostPosition(e);
      return;
    }
  }

  if (shortcutsGrid) shortcutsGrid.classList.remove('drag-over');

  e.dataTransfer.dropEffect = 'move';
  tabsContainer.classList.add('drag-over');
  updateDragGhostPosition(e);

  const horizontalTabs = !!(tabsContainer.closest && tabsContainer.closest('.chrome-panel--horizontal'));
  const sRect = tabsContainer.getBoundingClientRect();
  if (horizontalTabs) {
    if (e.clientX < sRect.left + 36) tabsContainer.scrollLeft -= 10;
    else if (e.clientX > sRect.right - 36) tabsContainer.scrollLeft += 10;
  } else if (e.clientY < sRect.top + 36) {
    tabsContainer.scrollTop -= 10;
  } else if (e.clientY > sRect.bottom - 36) {
    tabsContainer.scrollTop += 10;
  }

  const targetTab = e.target.closest('.tab');
  if (!targetTab) {
    const allTabs = Array.from(tabsContainer.querySelectorAll('.tab:not(.dragging)'));
    allTabs.forEach(t => t.classList.remove('drop-target-top', 'drop-target-bottom', 'drop-target-left', 'drop-target-right', 'shift-down', 'shift-up'));

    if (allTabs.length > 0) {
      const firstTab = allTabs[0];
      const lastTab = allTabs[allTabs.length - 1];
      const firstTabRect = firstTab.getBoundingClientRect();
      const atStart = horizontalTabs
        ? e.clientX <= firstTabRect.left + 12
        : e.clientY <= firstTabRect.top + 12;

      if (atStart) {
        firstTab.classList.add(horizontalTabs ? 'drop-target-left' : 'drop-target-top');
        allTabs.forEach(t => t.classList.add('shift-down'));
        activeDragState.targetInfo = { targetTabId: firstTab.dataset.tabId, position: 'before' };
        dropTargetInfo = activeDragState.targetInfo;
      } else {
        lastTab.classList.add(horizontalTabs ? 'drop-target-right' : 'drop-target-bottom');
        activeDragState.targetInfo = { targetTabId: lastTab.dataset.tabId, position: 'after' };
        dropTargetInfo = activeDragState.targetInfo;
      }
    } else {
      activeDragState.targetInfo = { targetTabId: null, position: 'end' };
      dropTargetInfo = activeDragState.targetInfo;
    }
  }
});

  tabsContainer.addEventListener('dragleave', (e) => {
    if (sidebarWindowDragActive) return;
    e.preventDefault();
    tabsDragCounter--;
    if (tabsDragCounter <= 0) {
      tabsDragCounter = 0;
      tabsContainer.classList.remove('drag-over');
      clearDropIndicators();
    }
  });
}

function executeTabReorder(e) {
  if (sidebarWindowDragActive) return;
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }

  let currentPinned = draggedPinnedSite || (activeDragState && activeDragState.pinned);
  let currentTab = draggedTab || (activeDragState && activeDragState.tab);
  const targetInfo = dropTargetInfo || (activeDragState && activeDragState.targetInfo);

  if (!currentTab && !currentPinned && e && e.dataTransfer) {
    try {
      const raw = e.dataTransfer.getData('text/plain') || e.dataTransfer.getData('application/json');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.source === 'bookmark') {
          currentTab = parsed;
        } else if (parsed.source === 'pinned') {
          currentPinned = parsed;
        } else if (parsed.tabId) currentTab = parsed;
        else if (parsed.index !== undefined) currentPinned = parsed;
      }
    } catch (err) {}
  }

  if (currentTab && (currentTab.tabId || currentTab.url || currentTab.source === 'bookmark')) {
    const isBookmark = currentTab.source === 'bookmark';
    let tabIdToUse = currentTab.tabId;
    let shouldCreateTab = false;

    if (isBookmark) {
      if (currentTab.id && typeof window.removeBookmarkById === 'function') {
        window.removeBookmarkById(currentTab.id, false);
      }
      if (!tabIdToUse) {
        tabIdToUse = 'tab-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
        shouldCreateTab = true;
      }
    }

    const fromIndex = tabIdToUse ? tabs.findIndex(t => t.id === tabIdToUse) : -1;
    if (fromIndex !== -1) {
      const [movedTab] = tabs.splice(fromIndex, 1);

      let toIndex = -1;
      if (targetInfo && targetInfo.targetTabId) {
        toIndex = tabs.findIndex(t => t.id === targetInfo.targetTabId);
        if (toIndex !== -1 && targetInfo.position === 'after') {
          toIndex += 1;
        }
      }

      if (toIndex !== -1) {
        tabs.splice(toIndex, 0, movedTab);
      } else {
        tabs.push(movedTab);
      }

      renderTabsAnimated();
      if (isBookmark) {
        switchTab(tabIdToUse);
      }
    } else {
      // Adopt tab from another window or create new tab
      if (!shouldCreateTab && tabIdToUse) {
        if (window.naptureAPI && window.naptureAPI.adoptTabToWindow) {
          window.naptureAPI.adoptTabToWindow({ tabId: tabIdToUse });
        }
      }

      let toIndex = -1;
      if (targetInfo && targetInfo.targetTabId) {
        toIndex = tabs.findIndex(t => t.id === targetInfo.targetTabId);
        if (toIndex !== -1 && targetInfo.position === 'after') {
          toIndex += 1;
        }
      }

      const movedTab = {
        id: tabIdToUse,
        url: currentTab.url || 'napture://welcome',
        title: currentTab.title || 'New Tab',
        favicon: currentTab.favicon || null,
        isLoading: false,
        themeColor: null
      };

      if (toIndex !== -1) {
        tabs.splice(toIndex, 0, movedTab);
      } else {
        tabs.push(movedTab);
      }

      if (shouldCreateTab && window.naptureAPI && window.naptureAPI.createTab) {
        window.naptureAPI.createTab(tabIdToUse, movedTab.url);
      }

      renderTabsAnimated();
      switchTab(tabIdToUse);
    }
  } else if (currentPinned) {
    const pinnedTabId = currentPinned.tabId;

    // An unloaded pin has no tab to move. Recreate it as a sleeping tab so the
    // move keeps the site visible in its unloaded form.
    if (!pinnedTabId) {
      movePinnedSiteToTabs(currentPinned, targetInfo);
      clearDropIndicators();
      endDrag();
      renderPinnedSites();
      return;
    }
    
    // Determine if we need to adopt from another window FIRST before unpinning
    // to prevent the old window from closing it in response to the storage event
    let isAdopting = false;
    if (pinnedTabId) {
      const fromIndex = tabs.findIndex(t => t.id === pinnedTabId);
      if (fromIndex === -1) {
        isAdopting = true;
        if (window.naptureAPI && window.naptureAPI.adoptTabToWindow) {
          window.naptureAPI.adoptTabToWindow({ tabId: pinnedTabId });
        }
      }
    }

    unpinPinnedSite(currentPinned);

    if (pinnedTabId) {
      const fromIndex = tabs.findIndex(t => t.id === pinnedTabId);
      if (!isAdopting && fromIndex !== -1) {
        const [movedTab] = tabs.splice(fromIndex, 1);
        let toIndex = -1;
        if (targetInfo && targetInfo.targetTabId) {
          toIndex = tabs.findIndex(t => t.id === targetInfo.targetTabId);
          if (toIndex !== -1 && targetInfo.position === 'after') {
            toIndex += 1;
          }
        }
        if (toIndex !== -1) {
          tabs.splice(toIndex, 0, movedTab);
        } else {
          tabs.push(movedTab);
        }
        renderTabsAnimated();
      } else if (isAdopting) {
        let toIndex = -1;
        if (targetInfo && targetInfo.targetTabId) {
          toIndex = tabs.findIndex(t => t.id === targetInfo.targetTabId);
          if (toIndex !== -1 && targetInfo.position === 'after') {
            toIndex += 1;
          }
        }

        const movedTab = {
          id: pinnedTabId,
          url: currentPinned.url,
          title: currentPinned.title,
          favicon: currentPinned.favicon,
          isLoading: false,
          themeColor: null
        };

        if (toIndex !== -1) {
          tabs.splice(toIndex, 0, movedTab);
        } else {
          tabs.push(movedTab);
        }

        renderTabsAnimated();
        switchTab(movedTab.id);
      }
    }
  }

  clearDropIndicators();
  endDrag();
  renderPinnedSites();
}

if (tabsContainer) tabsContainer.addEventListener('drop', executeTabReorder);

const tabsSectionEl = document.querySelector('.tabs-section');
if (tabsSectionEl && tabsSectionEl !== tabsContainer) {
  tabsSectionEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (tabsContainer) tabsContainer.classList.add('drag-over');
    updateDragGhostPosition(e);
  });
  tabsSectionEl.addEventListener('dragleave', (e) => {
    if (!tabsSectionEl.contains(e.relatedTarget)) {
      if (tabsContainer) tabsContainer.classList.remove('drag-over');
    }
  });
  tabsSectionEl.addEventListener('drop', executeTabReorder);
}

// ----------------------------------------------------
// Dynamic Color Themes (Adaptive Framing)
// ----------------------------------------------------
// Resolve a CSS colour without touching the DOM. Page theme colours arrive as
// #rrggbb (or rgb()/rgba()) on nearly every navigation, and the old probe
// appended an element and forced a synchronous style + layout pass on each tab
// switch and theme report. Anything else (named colours) still takes that path.
function parseToRGB(colorStr) {
  if (!colorStr) return null;
  const text = String(colorStr).trim();

  const hex = text.match(/^#([0-9a-f]{3,8})$/i);
  if (hex) {
    const digits = hex[1];
    const channel = (pair) => parseInt(pair.length === 1 ? pair + pair : pair, 16);
    if (digits.length === 3 || digits.length === 4) {
      return { r: channel(digits[0]), g: channel(digits[1]), b: channel(digits[2]) };
    }
    if (digits.length === 6 || digits.length === 8) {
      return {
        r: channel(digits.slice(0, 2)),
        g: channel(digits.slice(2, 4)),
        b: channel(digits.slice(4, 6))
      };
    }
  }

  const rgbMatch = text.match(/^rgba?\(\s*([\d.]+)(%?)\s*[\s,]\s*([\d.]+)(%?)\s*[\s,]\s*([\d.]+)(%?)/i);
  if (rgbMatch) {
    const channel = (value, isPercent) => Math.max(0, Math.min(255,
      isPercent ? Math.round((parseFloat(value) / 100) * 255) : Math.round(parseFloat(value))));
    return {
      r: channel(rgbMatch[1], rgbMatch[2] === '%'),
      g: channel(rgbMatch[3], rgbMatch[4] === '%'),
      b: channel(rgbMatch[5], rgbMatch[6] === '%')
    };
  }

  const container = document.documentElement || document.body;
  if (!container) return null;
  const temp = document.createElement('div');
  temp.style.color = colorStr;
  container.appendChild(temp);
  const style = window.getComputedStyle(temp).color;
  container.removeChild(temp);

  const match = style.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (match) {
    return { r: parseInt(match[1]), g: parseInt(match[2]), b: parseInt(match[3]) };
  }
  return null;
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h, s, l = (max + min) / 2;

  if (max === min) {
    h = s = 0;
  } else {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100)
  };
}

let lastAppliedThemeKey = null;

function isForceDarkModeActive() {
  const setting = currentSettings ? currentSettings.forceDarkMode : false;
  let systemDark = false;
  try {
    systemDark = !!(typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch (e) {}
  if (window.NaptureSitePalette && typeof window.NaptureSitePalette.resolveForceDarkEnabled === 'function') {
    return window.NaptureSitePalette.resolveForceDarkEnabled(setting, systemDark);
  }
  return setting === true;
}

function resolveDynamicBackgroundColor(colorStr) {
  if (typeof colorStr !== 'string' || !colorStr.trim()) return colorStr;
  if (!isForceDarkModeActive()) return colorStr;
  try {
    if (window.NaptureSitePalette && typeof window.NaptureSitePalette.resolveDynamicBackgroundColor === 'function') {
      return window.NaptureSitePalette.resolveDynamicBackgroundColor(colorStr, true);
    }
  } catch (e) {}
  return colorStr;
}

// Tells the main process which colour the chrome panels are painted with, so
// overlays like Glance can use the same dynamic background around the page.
function reportChromeSurface() {
  try {
    if (!window.naptureAPI || typeof window.naptureAPI.setChromeSurface !== 'function') return;
    const color = document.documentElement.style.getPropertyValue('--bg-darkest').trim();
    if (color) window.naptureAPI.setChromeSurface(color);
  } catch (e) {}
}
function applyThemeColor(colorStr) {
  const root = document.documentElement;

  // Switching tabs re-applies the activated tab's own tone. When it is already
  // the tone on screen, re-declaring every theme token and disabling all
  // transitions (`switching-tabs`) re-ran a document-wide style pass, which
  // made the chrome flash on every switch (issue #129).
  const useMaterial = windowMaterialEnabled && chromeUsesMaterial;
  const forceDarkActive = isForceDarkModeActive();
  const effectiveColorStr = resolveDynamicBackgroundColor(colorStr);
  const themeKey = `${colorStr || ''}|${currentSettings.dynamicBackground ? 'dynamic' : 'static'}|${useMaterial ? 'material' : 'solid'}|${forceDarkActive ? 'force-dark' : 'normal'}`;
  if (lastAppliedThemeKey === themeKey) return;
  lastAppliedThemeKey = themeKey;

  // The material gets the subtle glass sheen; a website keeps the exact page
  // tone with no gradient overlay of its own.
  document.body.classList.toggle('is-material-background', useMaterial);

  // Temporarily disable transition during switch for instant background matching
  document.body.classList.add('switching-tabs');
  clearTimeout(window._themeTransitionTimeout);
  window._themeTransitionTimeout = setTimeout(() => {
    document.body.classList.remove('switching-tabs');
  }, 50);

  if (!effectiveColorStr || !currentSettings.dynamicBackground) {
    document.body.classList.remove('has-custom-theme');
    document.body.classList.remove('has-light-theme');
    document.body.classList.add('has-floating-gradient');
    // Popups fall back to the design system's neutral surface.
    if (window.NaptureSitePalette) {
      window.NaptureSitePalette.clearSitePalette(root);
      window.NaptureSitePalette.clearSitePalette(document.body);
    }
    // The material keeps the neutral glass tint; without it the original
    // opaque canvas is restored.
    root.style.setProperty('--bg-darkest', useMaterial ? 'rgba(18, 19, 26, 0.76)' : '#171720');
    root.style.setProperty('--sidebar-panel-bg', useMaterial ? 'rgba(23, 23, 32, 0.80)' : '#171720');
    root.style.setProperty('--bg-dark', useMaterial ? 'rgba(18, 19, 26, 0.70)' : '#171720');
    root.style.setProperty('--bg-active', useMaterial ? 'rgba(32, 33, 42, 0.65)' : '#20212a');
    root.style.setProperty('--bg-hover', useMaterial ? 'rgba(42, 43, 54, 0.65)' : '#2a2b36');
    root.style.setProperty('--accent', '#7f8cff');
    root.style.setProperty('--text-primary', '#ffffff');
    root.style.setProperty('--text-secondary', '#a9b1d6');
    root.style.setProperty('--text-muted', '#565f89');
    root.style.setProperty('--border-overlay', 'rgba(255, 255, 255, 0.08)');
    reportChromeSurface();
    return;
  }

  const rgb = parseToRGB(effectiveColorStr);
  if (!rgb) return;

  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
  const h = hsl.h;
  const s = hsl.s;
  const l = hsl.l;

  // Calculate perceived luminance (0 to 255) for accurate high contrast dynamic popup colors
  const luminance = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b);
  const isLight = l >= 55 || luminance > 140;

  // Website tabs keep the exact page tone. Only internal pages may use the
  // translucent glass tint over the verified window material.
  const chromeTint = useMaterial
    ? `hsla(${h}, ${isLight ? Math.max(0, s - 4) : s}%, ${isLight ? Math.min(96, l) : l}%, ${isLight ? 0.84 : 0.66})`
    : effectiveColorStr;

  // Menus, flyouts and tooltips use the old popup aliases, so tinting the
  // popup tokens here keeps every popup in step with the page tone.
  if (window.NaptureSitePalette) {
    let palette = window.NaptureSitePalette.buildSitePalette(colorStr);
    if (palette && effectiveColorStr !== colorStr) {
      palette = window.NaptureSitePalette.buildSitePalette(effectiveColorStr);
    }
    if (palette) {
      // The light-theme block declares tokens on <body>, so body carries the
      // inline palette too; otherwise those declarations would win.
      window.NaptureSitePalette.applySitePalette(root, palette);
      window.NaptureSitePalette.applySitePalette(document.body, palette);
    }
  }

  document.body.classList.add('has-custom-theme');
  document.body.classList.remove('has-floating-gradient');

  if (isLight) {
    // Light Theme adaptation
    document.body.classList.add('has-light-theme');
    root.style.setProperty('--bg-darkest', chromeTint);
    root.style.setProperty('--sidebar-panel-bg', chromeTint);
    root.style.setProperty('--bg-dark', `hsl(${h}, ${Math.max(0, s - 8)}%, ${Math.max(0, l - 5)}%)`);
    root.style.setProperty('--bg-active', `hsl(${h}, ${Math.max(0, s - 4)}%, ${Math.max(0, l - 12)}%)`);
    root.style.setProperty('--bg-hover', `hsl(${h}, ${Math.max(0, s - 6)}%, ${Math.max(0, l - 8)}%)`);
    root.style.setProperty('--accent', `hsl(${h}, ${Math.max(60, s)}%, 35%)`);
    root.style.setProperty('--text-primary', `hsl(${h}, ${Math.min(30, s)}%, 12%)`);
    root.style.setProperty('--text-secondary', `hsl(${h}, ${Math.min(25, s)}%, 32%)`);
    root.style.setProperty('--text-muted', `hsl(${h}, ${Math.min(20, s)}%, 52%)`);
    root.style.setProperty('--border-overlay', `rgba(0, 0, 0, 0.08)`);
  } else {
    // Dark Theme adaptation
    document.body.classList.remove('has-light-theme');
    root.style.setProperty('--bg-darkest', chromeTint);
    root.style.setProperty('--sidebar-panel-bg', chromeTint);
    root.style.setProperty('--bg-dark', `hsl(${h}, ${Math.max(0, s - 5)}%, ${Math.max(0, l - 4)}%)`);
    root.style.setProperty('--bg-active', `hsl(${h}, ${s}%, ${Math.min(100, l + 8)}%)`);
    root.style.setProperty('--bg-hover', `hsl(${h}, ${s}%, ${Math.min(100, l + 12)}%)`);
    root.style.setProperty('--accent', `hsl(${h}, ${Math.max(60, s)}%, 75%)`);
    root.style.setProperty('--text-primary', `#ffffff`);
    root.style.setProperty('--text-secondary', `hsl(${h}, ${Math.min(20, s)}%, 75%)`);
    root.style.setProperty('--text-muted', `hsl(${h}, ${Math.min(15, s)}%, 48%)`);
    root.style.setProperty('--border-overlay', `rgba(255, 255, 255, 0.08)`);
  }
  reportChromeSurface();
}

// ----------------------------------------------------
// Favicon contrast on light page tints
// ----------------------------------------------------
// The chrome is tinted with the page's own tone, so a light favicon can
// disappear on a light tint. Favicons are measured once (via the main process,
// because a cross-origin image would taint the canvas) and light ones get a
// class whose dark plate is only painted while body.has-light-theme is set.
const faviconContrastController = (typeof window !== 'undefined' && window.NaptureFaviconContrast)
  ? window.NaptureFaviconContrast.createFaviconContrastController({
    loadImage: (url) => {
      if (!url) return Promise.resolve(null);
      if (!window.naptureAPI || typeof window.naptureAPI.loadFaviconImage !== 'function') {
        return Promise.resolve(null);
      }
      return window.naptureAPI.loadFaviconImage(url);
    }
  })
  : null;

// `url` of null clears a stale plate, e.g. when a favicon falls back to the
// default glyph.
function applyFaviconContrast(container, url) {
  if (faviconContrastController) faviconContrastController.apply(container, url);
}

if (typeof window !== 'undefined') {
  window.applyFaviconContrast = applyFaviconContrast;
}

// Tab/report titles are stored as stable English sentinels because the app
// compares them; only the rendered text is translated.
const TAB_TITLE_KEYS = {
  'New Tab': 'new_tab',
  'Settings': 'settings',
  'About Napture': 'about_napture',
  'History': 'history',
  'Shortcuts': 'shortcuts',
  'Problem Loading Page': 'problem_loading_page',
  'Loading...': 'loading'
};

function displayTabTitle(title) {
  return TAB_TITLE_KEYS[title] ? t(TAB_TITLE_KEYS[title]) : title;
}

function getInitialTabTitle(url) {
  url = unwrapErrorPageUrl(url);
  if (!url || isWelcomeUrl(url)) return 'New Tab';
  try {
    if (url.startsWith('napture://')) {
      const u = new URL(url);
      const host = (u.hostname || '').toLowerCase();
      if (host === 'settings') return 'Settings';
      if (host === 'about') return 'About Napture';
      if (host === 'history') return 'History';
      if (host === 'keyboard' || host === 'shortcuts') return 'Shortcuts';
      if (host === 'error') return 'Problem Loading Page';
      return host || 'Napture';
    }
    const full = url.startsWith('http://') || url.startsWith('https://') || url.startsWith('file://') ? url : `https://${url}`;
    const parsed = new URL(full);
    return parsed.hostname || 'Loading...';
  } catch (e) {
    return 'Loading...';
  }
}

// ----------------------------------------------------
// Tab & Window Navigation Operations
// ----------------------------------------------------
// switchTo: if false, the tab is created in the background without switching focus.
// Returns the new tabId.
function createTab(url = 'napture://welcome', switchTo = true, customTabId = null, forceNew = false, deferLoad = false, containerId = null) {
  url = unwrapErrorPageUrl(url);
  // Explicit container wins. Otherwise a site assignment selects its store;
  // with no assignment, keep browsing in the tab's current container.
  let targetContainerId;
  if (containerId != null) {
    targetContainerId = normalizeContainerId(containerId);
  } else {
    const assignedContainerId = getAssignedContainerId(url);
    if (assignedContainerId !== DEFAULT_CONTAINER_ID) {
      targetContainerId = assignedContainerId;
    } else {
      const activeTab = tabs.find((tab) => tab.id === activeTabId);
      targetContainerId = normalizeContainerId(activeTab && activeTab.containerId);
    }
  }
  if (targetContainerId !== DEFAULT_CONTAINER_ID && !getContainer(targetContainerId)) {
    targetContainerId = DEFAULT_CONTAINER_ID;
  }

  // If switch to existing tab/bookmark is enabled, check if the non-welcome URL is already open or bookmarked
  if (!customTabId && !forceNew && url && !isWelcomeUrl(url) && (!currentSettings || currentSettings.switchToExistingTab !== false)) {
    const cleanTarget = String(url).trim().toLowerCase().replace(/\/+$/, '');
    if (cleanTarget) {
      // 1. Check open tabs
      const existingTab = tabs.find(t => t && t.url && !isWelcomeUrl(t.url) && normalizeContainerId(t.containerId) === targetContainerId && String(t.url).trim().toLowerCase().replace(/\/+$/, '') === cleanTarget);
      if (existingTab) {
        switchTab(existingTab.id);
        if (typeof window.updateActiveBookmark === 'function') {
          window.updateActiveBookmark();
        }
        return existingTab.id;
      }

      // 2. Check bookmarks
      const bList = (typeof window !== 'undefined' && Array.isArray(window.customBookmarks)) ? window.customBookmarks : (typeof customBookmarks !== 'undefined' && Array.isArray(customBookmarks) ? customBookmarks : []);
      const lookupBm = typeof findBookmarkByUrl === 'function' ? findBookmarkByUrl : (typeof window !== 'undefined' && window.findBookmarkByUrl ? window.findBookmarkByUrl : null);
      const foundBm = lookupBm ? lookupBm(bList, url) : null;
      if (foundBm && foundBm.item) {
        const bm = foundBm.item;
        // The bookmark's stored container wins over the active tab's.
        const bmContainerId = resolveStoredContainerId(bm.containerId, bm.url || url);
        bm.containerId = bmContainerId;
        if (bm.tabId && tabs.some(t => t.id === bm.tabId && normalizeContainerId(t.containerId) === bmContainerId)) {
          switchTab(bm.tabId);
          if (typeof window.updateActiveBookmark === 'function') {
            window.updateActiveBookmark();
          }
          return bm.tabId;
        } else {
          // Open bookmark with its pre-assigned tab ID
          const newId = bm.tabId || ('tab-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9));
          bm.tabId = newId;
          const saveBm = typeof saveBookmarks === 'function' ? saveBookmarks : (typeof window !== 'undefined' && window.saveBookmarks ? window.saveBookmarks : null);
          if (saveBm) saveBm();
          const createdTabId = createTab(bm.url || url, true, newId, false, false, bmContainerId);
          if (typeof window.updateActiveBookmark === 'function') {
            window.updateActiveBookmark();
          }
          return createdTabId;
        }
      }
    }
  }

  const tabId = customTabId || generateId();
  const isWelcome = isWelcomeUrl(url);
  const newTab = {
    id: tabId,
    title: getInitialTabTitle(url),
    url: url,
    isLoading: !isWelcome && !deferLoad,
    isSleeping: deferLoad,
    favicon: null,
    canGoBack: false,
    canGoForward: false,
    themeColor: null,
    securityState: '',
    containerId: targetContainerId,
    openerTabId: activeTabId || null,
    readerModeAvailable: false,
    readerModeActive: false
  };

  tabs.push(newTab);
  const createOptions = {};
  if (deferLoad) {
    createOptions.defer = true;
    createOptions.title = newTab.title;
  }
  // Main presents the view before the first navigation when the tab is shown
  // right away, so streaming pages initialize while visible (issue #60).
  if (switchTo && !deferLoad) createOptions.activate = true;
  if (targetContainerId !== DEFAULT_CONTAINER_ID) createOptions.containerId = targetContainerId;
  if (Object.keys(createOptions).length > 0) {
    window.naptureAPI.createTab(tabId, url, createOptions);
  } else {
    window.naptureAPI.createTab(tabId, url);
  }

  if (switchTo) {
    switchTab(tabId);
  } else if (!deferLoad) {
    // Deferred restore is batched: rendering every restored tab one at a time
    // is wasted layout work before the first switch paints the strip.
    renderTabs();
    if (typeof window.updateActiveBookmark === 'function') {
      window.updateActiveBookmark();
    }
  }

  return tabId;
}

function openInternalPage(url, title) {
  if (!url) return;

  const getNormalizedUrl = (u) => {
    if (!u) return '';
    let norm = u.trim().toLowerCase();
    if (!norm.endsWith('/')) norm += '/';
    return norm;
  };

  const targetNorm = getNormalizedUrl(url);

  // Check if a tab with this internal page is already open
  const existingTab = tabs.find(t => t.url && getNormalizedUrl(t.url) === targetNorm);

  if (existingTab) {
    switchTab(existingTab.id);
    return;
  }

  let pageTitle = title;
  if (!pageTitle) {
    if (url.includes('settings')) pageTitle = 'Settings';
    else if (url.includes('about')) pageTitle = 'About Napture';
    else if (url.includes('keyboard') || url.includes('shortcuts')) pageTitle = 'Keyboard Shortcuts';
    else if (url.includes('history')) pageTitle = 'History';
    else if (url.includes('downloads')) pageTitle = 'Downloads';
    else pageTitle = 'Napture Page';
  }

  const activeTab = tabs.find(t => t.id === activeTabId);
  if (activeTab && isWelcomeUrl(activeTab.url)) {
    activeTab.url = url;
    activeTab.title = pageTitle;
    activeTab.securityState = '';
    window.naptureAPI.navigate(url);
    updateHeaderVisibility(url);
    updateSecurityIcon(url, '');
    renderTabs();
  } else {
    createTab(url, true);
  }
}

function isExplicitWelcomeUrl(url) {
  if (!url) return false;
  const clean = url.trim().toLowerCase().replace(/\/+$/, '');
  return (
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

function isWelcomeUrl(url) {
  if (!url) return true;
  const clean = url.trim().toLowerCase().replace(/\/+$/, '');
  return (
    clean === '' ||
    clean === 'about:blank' ||
    isExplicitWelcomeUrl(url)
  );
}

function updateHeaderVisibility(url) {
  const headerBar = document.getElementById('header-bar');
  const isWelcome = isWelcomeUrl(url);
  if (headerBar) {
    if (isWelcome) {
      headerBar.classList.add('is-welcome-tab');
    } else {
      headerBar.classList.remove('is-welcome-tab');
    }
  }
  if (isWelcome) {
    document.body.classList.add('is-welcome-tab');
  } else {
    document.body.classList.remove('is-welcome-tab');
  }
  // System pages share the chrome canvas; the web-view card frame would draw a
  // hairline and drop shadow around them (userChrome.css keys off this class).
  document.body.classList.toggle('is-system-page-tab', !isWelcome && isSystemPageUrl(url));
  updatePageActionsButton(url);
  refreshSitePermissions();
  refreshAdblockSiteState();
  refreshBlockAiSiteState();
}

// The three-dot page menu only makes sense for a real page, not the new-tab
// screen or Napture's own internal pages.
function updatePageActionsButton(url) {
  const btn = pageActionsBtn || document.getElementById('page-actions-btn');
  if (!btn) return;
  const canUse = !!url && !isWelcomeUrl(url) && !isInternalUrl(url);
  btn.classList.toggle('hidden', !canUse);
  scheduleZoomBadgeFit();
}

function getActivePageRule() {
  const api = window.NaptureCustomBackgroundRules;
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  if (!api || !activeTab) return null;
  let rules = [];
  try {
    rules = api.parseRules(currentSettings.customBackgroundRules || '[]');
  } catch (e) {
    rules = [];
  }
  return api.findRuleForUrl(rules, activeTab.url);
}

function buildPageActionsMenuItems() {
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  if (!activeTab) return [];
  const choices = typeof window.getContainerChoices === 'function'
    ? window.getContainerChoices()
    : [{ id: DEFAULT_CONTAINER_ID, name: t('no_container'), color: null }];

  if (!window.NapturePageActions) return [];
  const activeHost = typeof window.NapturePageActions.hostFromUrl === 'function'
    ? window.NapturePageActions.hostFromUrl(activeTab.url)
    : '';
  return window.NapturePageActions.buildPageActionsMenu({
    url: activeTab.url,
    title: activeTab.title,
    dynamicBackground: currentSettings.dynamicBackground !== false,
    savedRule: getActivePageRule(),
    containers: choices,
    currentContainerId: normalizeContainerId(activeTab.containerId),
    readerModeAvailable: !!activeTab.readerModeAvailable,
    readerModeActive: !!activeTab.readerModeActive,
    permissions: sitePermissionsState.list,
    adBlockAllowlisted: !!activeHost && adblockSiteState.key === activeHost && adblockSiteState.allowlisted,
    blockAiSupported: !!activeHost && blockAiSiteState.key === activeHost && blockAiSiteState.supported,
    blockAiBlocking: !!activeHost && blockAiSiteState.key === activeHost && blockAiSiteState.blocking
  });
}

function activePermissionContext() {
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const url = activeTab ? activeTab.url : '';
  const host = window.NapturePageActions && typeof window.NapturePageActions.hostFromUrl === 'function'
    ? window.NapturePageActions.hostFromUrl(url)
    : '';
  let origin = '';
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') origin = parsed.origin.toLowerCase();
  } catch (e) {}
  return { host, origin, containerId: normalizeContainerId(activeTab && activeTab.containerId) };
}

function renderPermissionBadges() {
  if (!permissionBadgesEl) return;
  const blocked = (sitePermissionsState.list || []).filter((permission) => (
    permission && permission.decision === 'block'
  ));
  const signature = blocked.map((permission) => permission.name).join(',');
  if (signature === permissionBadgeSignature) return;
  permissionBadgeSignature = signature;
  permissionBadgesEl.textContent = '';
      permissionBadgesEl.classList.toggle('hidden', blocked.length === 0);
    scheduleZoomBadgeFit();

  blocked.forEach((permission, index) => {
    const label = String(permission.label || permission.name);
    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'permission-badge is-entering';
    badge.dataset.permission = permission.name;
    const title = t('permission_blocked_badge', { permission: label });
    badge.title = title;
    badge.setAttribute('aria-label', title);

    const labelEl = document.createElement('span');
    labelEl.className = 'permission-badge-label';
    labelEl.textContent = label;

    const stateEl = document.createElement('span');
    stateEl.className = 'permission-badge-state';
    stateEl.textContent = t('permission_blocked');

    const iconEl = document.createElement('span');
    iconEl.className = 'permission-badge-icon';
    iconEl.innerHTML = PERMISSION_ICONS[permission.name] || PERMISSION_ICONS.notifications;
    const slashEl = document.createElement('span');
    slashEl.className = 'permission-badge-slash';
    iconEl.appendChild(slashEl);

    badge.append(labelEl, stateEl, iconEl);
    badge.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openPermissionMenu(badge);
    });
    permissionBadgesEl.appendChild(badge);

    // Show the permission name next to the icon, then slide the text into the
    // icon while the slash draws across it. The compact badge stays. Reduced
    // motion collapses straight away instead of holding the label.
    const reduceMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => {
      if (!badge.isConnected) return;
      badge.classList.remove('is-entering');
      badge.classList.add('is-collapsed');
      scheduleZoomBadgeFit();
    }, reduceMotion ? 0 : 850 + index * 90);
  });
  scheduleZoomBadgeFit();
}

function refreshSitePermissions(force) {
  const context = activePermissionContext();
  if (!context.host) {
    sitePermissionsState = { key: '', list: [], token: sitePermissionsState.token };
    renderPermissionBadges();
    return Promise.resolve([]);
  }
  const key = (context.origin || context.host) + '|' + context.containerId;
  if (!force && key === sitePermissionsState.key) return Promise.resolve(sitePermissionsState.list);

  const api = window.naptureAPI || {};
  if (typeof api.getSitePermissions !== 'function') return Promise.resolve(sitePermissionsState.list);

  const token = ++sitePermissionsState.token;
  let request;
  try {
    request = api.getSitePermissions();
  } catch (e) {
    return Promise.resolve(sitePermissionsState.list);
  }
  return Promise.resolve(request)
    .then((result) => {
      if (token !== sitePermissionsState.token) return sitePermissionsState.list;
      if (!result || !Array.isArray(result.permissions)) return sitePermissionsState.list;
      // The main process answers for its own active tab; if that is still the
      // previous site, keep the cache empty instead of pinning its decisions
      // under this URL.
      if (result.host && context.host && result.host !== context.host) return sitePermissionsState.list;
      if (result.origin && context.origin && result.origin !== context.origin) return sitePermissionsState.list;
      sitePermissionsState = { key, list: result.permissions, token };
      renderPermissionBadges();
      return result.permissions;
    })
    .catch(() => sitePermissionsState.list);
}

function refreshAdblockSiteState(force) {
  const context = activePermissionContext();
  if (!context.host) {
    adblockSiteState = { key: '', allowlisted: false, token: adblockSiteState.token };
    return Promise.resolve(false);
  }
  const key = context.host;
  if (!force && key === adblockSiteState.key) return Promise.resolve(adblockSiteState.allowlisted);

  const api = window.naptureAPI || {};
  if (typeof api.getAdblockSiteState !== 'function') return Promise.resolve(adblockSiteState.allowlisted);

  const token = ++adblockSiteState.token;
  let request;
  try {
    request = api.getAdblockSiteState();
  } catch (e) {
    return Promise.resolve(adblockSiteState.allowlisted);
  }
  return Promise.resolve(request)
    .then((result) => {
      if (token !== adblockSiteState.token) return adblockSiteState.allowlisted;
      if (!result || result.ok === false || !result.host) return adblockSiteState.allowlisted;
      if (context.host && result.host !== context.host) return adblockSiteState.allowlisted;
      adblockSiteState = { key, allowlisted: !!result.allowlisted, token };
      return adblockSiteState.allowlisted;
    })
    .catch(() => adblockSiteState.allowlisted);
}

// The badge and the three-dot Permissions entry open the same hover menu, so
// "Allow" or "Block" is never more than one click from the link bar.
function refreshBlockAiSiteState(force) {
  const context = activePermissionContext();
  if (!context.host) {
    blockAiSiteState = { key: '', supported: false, blocking: false, token: blockAiSiteState.token };
    return Promise.resolve(false);
  }
  const key = context.host;
  if (!force && key === blockAiSiteState.key) return Promise.resolve(blockAiSiteState.blocking);

  const api = window.naptureAPI || {};
  if (typeof api.getBlockAiSiteState !== 'function') return Promise.resolve(blockAiSiteState.blocking);

  const token = ++blockAiSiteState.token;
  let request;
  try {
    request = api.getBlockAiSiteState();
  } catch (e) {
    return Promise.resolve(blockAiSiteState.blocking);
  }
  return Promise.resolve(request)
    .then((result) => {
      if (token !== blockAiSiteState.token) return blockAiSiteState.blocking;
      if (!result || result.ok === false || !result.host) return blockAiSiteState.blocking;
      if (context.host && result.host !== context.host) return blockAiSiteState.blocking;
      blockAiSiteState = {
        key,
        supported: !!result.supported,
        blocking: !!result.blocking,
        token
      };
      return blockAiSiteState.blocking;
    })
    .catch(() => blockAiSiteState.blocking);
}

function openPermissionMenu(anchor, anchorRect) {
  const items = window.NapturePageActions && typeof window.NapturePageActions.buildPermissionMenu === 'function'
    ? window.NapturePageActions.buildPermissionMenu(sitePermissionsState.list)
    : [];
  if ((!anchor && !anchorRect) || !items.length) return;
  if (typeof closeAllPopups === 'function') closeAllPopups(anchor || 'linkbar-permission-menu', { keepOmnibarPopup: linkbarOverlayOpen });
  if (window.naptureAPI && typeof window.naptureAPI.showTabContextMenu === 'function') {
    const rect = anchorRect || anchor.getBoundingClientRect();
    window.naptureAPI.showTabContextMenu(items, {
      x: Math.max(8, Math.round(rect.left)),
      y: Math.round(rect.bottom + 6)
    });
  }
}

// The lock badge owns the connection state plus the permission and per-site
// data rows, so the three-dot menu can stay about the page itself.
// Both menus dispatch the same page-actions-* actions.
function buildSecurityMenuItems() {
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  if (!window.NapturePageActions || typeof window.NapturePageActions.buildSecurityMenu !== 'function') return [];
  return window.NapturePageActions.buildSecurityMenu({
    url: activeTab ? activeTab.url : '',
    permissions: sitePermissionsState.list
  });
}

function openSecurityMenu(anchorRect) {
  if (isToolbarCustomizing) return;
  const rect = anchorRect || (securityBadge && securityBadge.getBoundingClientRect());
  if (!rect) return;
  const showMenu = () => {
    const items = buildSecurityMenuItems();
    if (!items.length) return;
    if (typeof closeAllPopups === 'function') closeAllPopups(securityBadge || 'linkbar-security-menu', { keepOmnibarPopup: linkbarOverlayOpen });
    if (window.naptureAPI && typeof window.naptureAPI.showTabContextMenu === 'function') {
      window.naptureAPI.showTabContextMenu(items, {
        x: Math.max(8, Math.round(rect.left)),
        y: Math.round(rect.bottom + 6)
      });
    }
  };
  // The Permissions rows come from the cached per-site list. Re-ask before
  // building the menu so a site whose first refresh landed before the window
  // had an active tab still gets its Permissions submenu.
  refreshSitePermissions(true).then(showMenu, showMenu);
}

if (securityBadge) {
  securityBadge.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openSecurityMenu();
  });
}

function updateSitePermission(name, decision) {
  const api = window.naptureAPI || {};
  if (!name || typeof api.setSitePermission !== 'function') return Promise.resolve(null);
  return Promise.resolve(api.setSitePermission({ name, decision }))
    .then((result) => {
      if (!result || result.ok === false) {
        showToast((result && result.error) || t('permission_update_failed'));
        return null;
      }
      if (Array.isArray(result.permissions)) {
        sitePermissionsState = { key: sitePermissionsState.key, list: result.permissions, token: sitePermissionsState.token };
        renderPermissionBadges();
      }
      refreshSitePermissions(true);
      showToast(t('permission_updated'));
      return result;
    })
    .catch(() => {
      showToast(t('permission_update_failed'));
      return null;
    });
}

function openPageActionsMenu(anchorRect) {
  if (isToolbarCustomizing) return;
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  if (!activeTab || isWelcomeUrl(activeTab.url) || isInternalUrl(activeTab.url)) return;
  // The cached list is kept current on every navigation and by the
  // site-data-changed broadcast, so the menu opens without a round trip.
  const items = buildPageActionsMenuItems();
  if (!items.length) return;
  const rect = anchorRect || (pageActionsBtn && pageActionsBtn.getBoundingClientRect());
  if (!rect) return;

  if (typeof closeAllPopups === 'function') closeAllPopups(pageActionsBtn || 'linkbar-page-actions-menu', { keepOmnibarPopup: linkbarOverlayOpen });
  if (window.naptureAPI && typeof window.naptureAPI.showTabContextMenu === 'function') {
    window.naptureAPI.showTabContextMenu(items, {
      x: Math.max(8, Math.round(rect.right - 215)),
      y: Math.round(rect.bottom + 6)
    });
  }
}

function setCustomBackgroundRules(rules) {
  const api = window.NaptureCustomBackgroundRules;
  if (!api) return;
  const value = api.serializeRules(rules);
  currentSettings.customBackgroundRules = value;
  if (window.naptureAPI && window.naptureAPI.saveSetting) {
    window.naptureAPI.saveSetting('customBackgroundRules', value);
  }
}

function readCustomBackgroundRules() {
  const api = window.NaptureCustomBackgroundRules;
  if (!api) return [];
  try {
    return api.parseRules(currentSettings.customBackgroundRules || '[]');
  } catch (e) {
    return [];
  }
}

function handlePageAction(action, payload) {
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  switch (action) {
    case 'page-actions-toggle-dynamic': {
      const next = currentSettings.dynamicBackground === false;
      currentSettings.dynamicBackground = next;
      if (window.naptureAPI && window.naptureAPI.saveSetting) {
        window.naptureAPI.saveSetting('dynamicBackground', next);
      }
      applySettingsToUI();
      break;
    }
    case 'page-actions-pick-color':
      if (window.naptureAPI && typeof window.naptureAPI.startPageColorPick === 'function') {
        window.naptureAPI.startPageColorPick()
          .then((result) => {
            if (result && result.error) console.warn('Page color picker:', result.error);
          })
          .catch((err) => {
            console.error('Failed to open the page color picker:', err);
          });
      }
      break;
    case 'page-actions-clear-color': {
      const api = window.NaptureCustomBackgroundRules;
      if (!api) break;
      let ruleId = payload && payload.ruleId ? String(payload.ruleId) : '';
      if (!ruleId && activeTab) {
        const rules = readCustomBackgroundRules();
        const rule = api.findRuleForUrl(rules, activeTab.url);
        ruleId = rule ? rule.id : '';
      }
      if (!ruleId) break;
      setCustomBackgroundRules(api.removeRule(readCustomBackgroundRules(), ruleId));
      break;
    }
    case 'page-actions-set-permission':
      updateSitePermission(payload && payload.name, payload && payload.decision);
      break;
    case 'page-actions-toggle-adblock-allowlist': {
      if (!window.naptureAPI || typeof window.naptureAPI.setSiteAdblockAllowlist !== 'function') break;
      const host = payload && payload.host
        ? String(payload.host)
        : (activeTab && window.NapturePageActions && typeof window.NapturePageActions.hostFromUrl === 'function'
          ? window.NapturePageActions.hostFromUrl(activeTab.url)
          : '');
      if (!host) break;
      const next = !(adblockSiteState.key === host && adblockSiteState.allowlisted);
      window.naptureAPI.setSiteAdblockAllowlist({ host, allowlisted: next }).then((result) => {
        if (!result || result.ok === false) {
          showToast((result && result.error) || t('adblock_allowlist_failed'));
          return;
        }
        adblockSiteState = { key: host, allowlisted: next, token: adblockSiteState.token };
        refreshAdblockSiteState(true);
        showToast(next
          ? t('adblock_allowlist_added', { host })
          : t('adblock_allowlist_removed', { host }));
      }).catch(() => {
        showToast(t('adblock_allowlist_failed'));
      });
      break;
    }
    case 'page-actions-toggle-block-ai': {
      if (!window.naptureAPI || typeof window.naptureAPI.setBlockAiSiteRules !== 'function') break;
      const host = payload && payload.host
        ? String(payload.host)
        : (activeTab && window.NapturePageActions && typeof window.NapturePageActions.hostFromUrl === 'function'
          ? window.NapturePageActions.hostFromUrl(activeTab.url)
          : '');
      if (!host) break;
      if (!(blockAiSiteState.key === host && blockAiSiteState.supported)) break;
      const next = !(blockAiSiteState.key === host && blockAiSiteState.blocking);
      window.naptureAPI.setBlockAiSiteRules({ host, enabled: next }).then((result) => {
        if (!result || result.ok === false) {
          showToast((result && result.error) || t('block_ai_update_failed'));
          return;
        }
        blockAiSiteState = { key: host, supported: true, blocking: next, token: blockAiSiteState.token };
        refreshBlockAiSiteState(true);
        showToast(next
          ? t('block_ai_site_enabled', { host })
          : t('block_ai_site_disabled', { host }));
      }).catch(() => {
        showToast(t('block_ai_update_failed'));
      });
      break;
    }
    case 'page-actions-inspect':
      if (window.naptureAPI && window.naptureAPI.inspectActiveTab) window.naptureAPI.inspectActiveTab();
      break;
    case 'page-actions-move-container': {
      if (!activeTab) break;
      const containerId = normalizeContainerId(payload && payload.containerId);
      if (containerId === normalizeContainerId(activeTab.containerId)) break;
      createTab(activeTab.url, true, null, true, false, containerId);
      closeTab(activeTab.id);
      break;
    }
    case 'page-actions-manage-containers':
      openContainerSettings();
      break;
    case 'page-actions-clear-site-cache':
    case 'page-actions-clear-site-cookies': {
      if (!activeTab || !window.naptureAPI || typeof window.naptureAPI.clearPageSiteData !== 'function') break;
      const host = window.NapturePageActions && window.NapturePageActions.hostFromUrl(activeTab.url);
      if (!host) break;
      const isCache = action === 'page-actions-clear-site-cache';
      const what = isCache ? 'cached files' : 'cookies and site data';
      const warning = isCache
        ? 'Other sites keep their cached files.'
        : 'You may be signed out or lose saved preferences. Other sites are not affected.';
      if (typeof window.confirm === 'function' && !window.confirm('Clear ' + what + ' for ' + host + '? ' + warning)) break;
      window.naptureAPI.clearPageSiteData({ category: isCache ? 'cache' : 'cookies' }).then((result) => {
        if (result && result.error) {
          showToast(result.error);
          return;
        }
        showToast(isCache ? 'Cached files cleared for ' + host + '.' : 'Cookies and site data cleared for ' + host + '.');
      }).catch(() => {
        showToast('Could not clear site data. Try again.');
      });
      break;
    }
    case 'page-actions-mute':
      if (activeTab && window.naptureAPI && window.naptureAPI.toggleMuteTab) {
        window.naptureAPI.toggleMuteTab(activeTab.id);
      }
      break;
    case 'page-actions-copy-url':
      if (activeTab && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(activeTab.url).catch(() => {});
      }
      break;
    case 'page-actions-reload':
      if (window.naptureAPI && window.naptureAPI.reload) window.naptureAPI.reload();
      break;
    case 'page-actions-zoom-in':
      if (window.naptureAPI && window.naptureAPI.zoomIn) window.naptureAPI.zoomIn();
      break;
    case 'page-actions-zoom-out':
      if (window.naptureAPI && window.naptureAPI.zoomOut) window.naptureAPI.zoomOut();
      break;
    case 'page-actions-zoom-reset':
      if (window.naptureAPI && window.naptureAPI.zoomReset) window.naptureAPI.zoomReset();
      break;
    case 'page-actions-download-media': {
      // The yt-dlp backend validates the URL again; only a YouTube page has
      // the submenu at all, so this is just the active tab's link.
      if (!activeTab || !window.naptureAPI || typeof window.naptureAPI.startMediaDownload !== 'function') break;
      const request = { url: activeTab.url, kind: payload && payload.kind, quality: payload && payload.quality };
      window.naptureAPI.startMediaDownload(request).then((result) => {
        if (result && result.error) showToast(result.error);
      }).catch(() => {
        showToast(t('media_download_start_failed'));
      });
      break;
    }
    case 'page-actions-view-source':
      if (window.naptureAPI && window.naptureAPI.viewPageSource) window.naptureAPI.viewPageSource();
      break;
    case 'page-actions-save-as':
      if (window.naptureAPI && window.naptureAPI.savePageAs) window.naptureAPI.savePageAs();
      break;
    case 'page-actions-toggle-reader': {
      if (!window.naptureAPI || typeof window.naptureAPI.toggleReaderMode !== 'function') break;
      window.naptureAPI.toggleReaderMode().then((result) => {
        if (!result || result.ok === false) {
          if (result && result.available === false && activeTab) activeTab.readerModeAvailable = false;
          if (result && result.error === 'unavailable') showToast(t('reader_mode_failed'));
          else showToast(t('reader_mode_unavailable'));
          return;
        }
        if (activeTab) {
          activeTab.readerModeAvailable = result.available !== false;
          activeTab.readerModeActive = !!result.active;
        }
      }).catch(() => {
        showToast(t('reader_mode_failed'));
      });
      break;
    }
  }
}

if (pageActionsBtn) {
  pageActionsBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openPageActionsMenu();
  });
}

// A prompt answered (or a Settings reset) changes decisions elsewhere; mirror
// the new state in the badge row immediately.
if (window.naptureAPI && typeof window.naptureAPI.onSiteDataChanged === 'function') {
  window.naptureAPI.onSiteDataChanged(() => {
    refreshSitePermissions(true);
    refreshAdblockSiteState(true);
    refreshBlockAiSiteState(true);
  });
}

function switchTab(tabId) {
  if (isToolbarCustomizing) return;
  if (containerPicker && !containerPicker.classList.contains('hidden')) closeContainerPicker();
  activeTabId = tabId;
  _lastSentBounds = null;

  const activeTab = tabs.find(t => t.id === activeTabId);
  if (activeTab) {
    // Activation hydrates a slept tab in the main process; clear the indicator
    // immediately so the click feels responsive.
    activeTab.isSleeping = false;
    updateTabSleepState(activeTab);
  }
  if (!updateActiveTabHighlight()) {
    renderTabs();
    scrollActiveTabIntoView();
  }

  if (activeTab) {
    updateAddressBarDisplay(activeTab.url, activeTab.title);
    if (document.activeElement !== addressInput) {
      hideAddressInput();
    }
    updateSecurityIcon(activeTab.url, activeTab.securityState);
    updateNavButtons(activeTab.canGoBack, activeTab.canGoForward);
    updateHeaderVisibility(activeTab.url);
    if (isWelcomeUrl(activeTab.url)) {
      activeTab.themeColor = null;
    }
    applyTintForTab(activeTab);
    
    updatePageLoadingState(Boolean(activeTab.isLoading));
  } else {
    updateHeaderVisibility('');
  }

  updateContainerBadge();
  window.naptureAPI.switchTab({ tabId, url: activeTab ? activeTab.url : '' });
  // Guarantee resizing on tab switch by forcing sending fresh bounds
  _lastSentBounds = null;
  sendViewResize();
  setTimeout(sendViewResize, 20);
  // Only stop the preview when switching INTO the tab that is playing the
  // video. Switching between other tabs keeps the background stream and its
  // floating watermark alive, so it does not blink off and back on.
  if (tabId === lastMediaSourceTabId || tabId === activeVideoStreamTabId) {
    if (typeof stopVideoStream === 'function') stopVideoStream();
    const mCard = document.getElementById('media-card');
    const mVid = document.getElementById('media-video-container');
    const mExp = document.getElementById('media-expand-video-btn');
    if (mCard) mCard.classList.remove('has-video');
    if (mVid) mVid.classList.add('hidden');
    if (mExp) mExp.classList.add('hidden');
  }

  refreshMediaInfo();
  setTimeout(refreshMediaInfo, 100);
  setTimeout(refreshMediaInfo, 250);
  // Update pinned icon highlight to reflect the new active tab. A full
  // rebuild re-created every shortcut's favicon and flashed the pinned area on
  // each switch, so only repaint the flags (issue #129).
  if (!updatePinnedActiveHighlight()) renderPinnedSites();
  if (typeof window.updateActiveBookmark === 'function') {
    window.updateActiveBookmark();
  }
}

function updateContainerBadge() {
  const badge = document.getElementById('container-badge');
  if (!badge) return;
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const container = getContainerForTab(activeTab);
  if (!container) {
    badge.classList.add('nb-u-hidden');
    badge.removeAttribute('style');
    scheduleZoomBadgeFit();
    return;
  }
  badge.classList.remove('nb-u-hidden');
  badge.style.setProperty('--container-color', container.color);
  badge.title = t('container_badge_tip', { name: container.name });
  badge.setAttribute('aria-label', t('container_badge_label', { name: container.name }));
  const dot = document.getElementById('container-badge-dot');
  const label = document.getElementById('container-badge-label');
  if (dot) dot.style.background = container.color;
  if (label) label.textContent = container.name;
  scheduleZoomBadgeFit();
}

function closeContainerPicker() {
  const picker = containerPicker || document.getElementById('container-picker');
  if (!picker) return;
  picker.classList.add('hidden');
  picker.innerHTML = '';
}

function getChromeSidebarWidth() {
  const sidebar = document.getElementById('sidebar');
  if (sidebar) {
    const rect = sidebar.getBoundingClientRect();
    if (rect.width > 0) return rect.width;
  }
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--sidebar-width');
  const width = parseFloat(raw);
  return Number.isFinite(width) && width > 0 ? width : 240;
}

function positionContainerPicker(anchor) {
  const picker = containerPicker || document.getElementById('container-picker');
  if (!picker) return;
  const margin = 8;
  let left = 100;
  let top = 100;
  if (anchor && typeof anchor.getBoundingClientRect === 'function') {
    const rect = anchor.getBoundingClientRect();
    left = rect.left;
    top = rect.bottom + 6;
    if (top + picker.offsetHeight > window.innerHeight - margin) top = rect.top - picker.offsetHeight - 6;
  } else if (anchor && typeof anchor.x === 'number') {
    left = anchor.x;
    top = anchor.y;
  }
  // Keep the menu inside the sidebar. The native page view starts to the right
  // of it, so drawing the chooser there would put it under the page.
  const sidebarWidth = getChromeSidebarWidth();
  const pickerWidth = picker.offsetWidth || Math.max(180, sidebarWidth - 24);
  const maxLeft = Math.max(margin, sidebarWidth - pickerWidth - margin);
  picker.style.left = `${Math.max(margin, Math.min(left, maxLeft))}px`;
  picker.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - picker.offsetHeight - margin))}px`;
}

function renderContainerPicker() {
  const picker = containerPicker || document.getElementById('container-picker');
  if (!picker) return;
  picker.innerHTML = '';

  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const currentContainerId = normalizeContainerId(activeTab && activeTab.containerId);
  const addContainerChoice = (id, name, color) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'menu-item';
    item.setAttribute('role', 'menuitem');

    const swatch = document.createElement('span');
    swatch.className = 'container-swatch' + (id === DEFAULT_CONTAINER_ID ? ' is-none' : '');
    if (id !== DEFAULT_CONTAINER_ID) swatch.style.background = color;

    const label = document.createElement('span');
    label.textContent = name;

    item.append(swatch, label);
    let hint = '';
    if (containerPickerState.mode === 'assign') {
      hint = getAssignedContainerId(containerPickerState.siteUrl || '') === id ? t('assigned') : '';
    } else if (id === currentContainerId) {
      hint = t('current');
    }
    if (hint) {
      const meta = document.createElement('span');
      meta.className = 'container-picker-hint';
      meta.textContent = hint;
      item.appendChild(meta);
    }
    item.addEventListener('click', () => chooseContainerFromPicker(id));
    picker.appendChild(item);
  };

  addContainerChoice(DEFAULT_CONTAINER_ID, t('no_container'), null);
  containerList.forEach((container) => addContainerChoice(container.id, container.name, container.color));

  const divider = document.createElement('div');
  divider.className = 'menu-divider';
  picker.appendChild(divider);

  const manage = document.createElement('button');
  manage.type = 'button';
  manage.className = 'menu-item';
  manage.setAttribute('role', 'menuitem');
  const manageLabel = document.createElement('span');
  manageLabel.textContent = t('manage_containers');
  manage.appendChild(manageLabel);
  manage.addEventListener('click', () => {
    closeContainerPicker();
    openContainerSettings();
  });
  picker.appendChild(manage);
}

function openContainerSettings() {
  // Settings is an internal page in Napture, not a separate application
  // window. Open it as a normal tab and deep-link to the containers section.
  if (typeof createTab === 'function') {
    // Settings is global, so open it outside the active container.
    createTab('napture://settings/#containers', true, null, false, false, DEFAULT_CONTAINER_ID);
    return;
  }
  if (window.naptureAPI && typeof window.naptureAPI.openSettingsWindow === 'function') {
    window.naptureAPI.openSettingsWindow({ section: 'containers' });
  }
}

function openContainerPicker(options = {}) {
  containerPicker = containerPicker || document.getElementById('container-picker');
  if (!containerPicker) return;
  if (newContainerFlyoutOpen) closeNewContainerTabFlyout();
  newContainerFlyoutOpen = false;
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  containerPickerState = {
    anchor: options.anchor || null,
    url: options.url || 'napture://welcome',
    switchTo: options.switchTo !== false,
    closeTabId: options.closeTabId || null,
    mode: options.mode || 'new',
    siteUrl: options.siteUrl || (activeTab ? activeTab.url : '')
  };

  const anchor = options.anchor || options.point || null;
  const rect = anchor && typeof anchor.getBoundingClientRect === 'function'
    ? anchor.getBoundingClientRect()
    : null;
  const useOverlay = !!(rect && window.naptureAPI && typeof window.naptureAPI.toggleOmnibarPopup === 'function');
  // closeAllPopups also dismisses the native overlay. Skip it when the picker is
  // already in overlay mode so clicking the badge again toggles the menu shut.
  if (!containerPickerOverlayActive && typeof closeAllPopups === 'function') closeAllPopups();

  if (useOverlay) {
    // The native page view covers the chrome renderer below the toolbar, so a
    // DOM menu opened next to the badge would be hidden. Render this picker in
    // the popup overlay, which sits above the page and can anchor to the badge.
    containerPickerOverlayActive = true;
    containerPicker.classList.add('hidden');
    window.naptureAPI.toggleOmnibarPopup({
      type: 'containers',
      rect: {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right
      },
      data: {
        mode: containerPickerState.mode,
        currentId: normalizeContainerId(activeTab && activeTab.containerId),
        assignedId: containerPickerState.mode === 'assign'
          ? getAssignedContainerId(containerPickerState.siteUrl || '')
          : null,
        containers: containerList.map((container) => ({
          id: container.id,
          name: container.name,
          color: container.color
        }))
      }
    });
    return;
  }

  if (containerPickerOverlayActive) {
    containerPickerOverlayActive = false;
    if (typeof closeAllPopups === 'function') closeAllPopups();
  }
  containerPicker.classList.remove('hidden');
  renderContainerPicker();
  positionContainerPicker(anchor);
}

function applyContainerChoice(containerId, state) {
  const id = normalizeContainerId(containerId);

  if (state.mode === 'assign') {
    if (!window.naptureAPI || !window.naptureAPI.setContainerSite) return;
    window.naptureAPI.setContainerSite(state.siteUrl, id)
      .then((next) => applyContainerState(next))
      .catch((err) => console.error('Failed to assign site container:', err));
    return;
  }

  if (state.mode === 'reopen' && state.closeTabId) {
    createTab(state.url, true, null, true, false, id);
    closeTab(state.closeTabId);
    return;
  }

  createTab(state.url || 'napture://welcome', state.switchTo, null, true, false, id);
}

function chooseContainerFromPicker(containerId) {
  const state = { ...containerPickerState };
  closeContainerPicker();
  applyContainerChoice(containerId, state);
}


if (typeof window !== 'undefined') {
  // bookmarks.js owns the tab context menu and runs before this controller.
  // Expose the picker explicitly so its container actions always find it.
  window.openContainerPicker = openContainerPicker;
  // Nested "Reopen in Container" menu rows read the live container list.
  window.getContainerChoices = () => [
    { id: DEFAULT_CONTAINER_ID, name: 'No Container', color: null, icon: 'circle' },
    ...containerList.map((container) => ({
      id: container.id,
      name: container.name,
      color: container.color,
      icon: container.icon
    }))
  ];
  window.openContainerSettings = openContainerSettings;
}

containerPicker = document.getElementById('container-picker');
const containerBadgeEl = document.getElementById('container-badge');
if (containerBadgeEl) {
  containerBadgeEl.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const activeTab = tabs.find((tab) => tab.id === activeTabId);
    if (!activeTab || !getContainerForTab(activeTab)) return;
    openContainerPicker({ mode: 'reopen', url: activeTab.url, closeTabId: activeTab.id, anchor: containerBadgeEl });
  });
}
document.addEventListener('pointerdown', (e) => {
  if (containerPickerOverlayActive) {
    const anchor = containerPickerState.anchor;
    if (anchor && anchor.contains && anchor.contains(e.target)) return;
    containerPickerOverlayActive = false;
    newContainerFlyoutOpen = false;
    if (window.naptureAPI && window.naptureAPI.hideOmnibarPopup) window.naptureAPI.hideOmnibarPopup();
    return;
  }
  if (!containerPicker || containerPicker.classList.contains('hidden')) return;
  if (containerPicker.contains(e.target) || (containerPickerState.anchor && containerPickerState.anchor.contains && containerPickerState.anchor.contains(e.target))) return;
  closeContainerPicker();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (containerPicker && !containerPicker.classList.contains('hidden')) closeContainerPicker();
});

let closedTabsHistory = [];

function closeTab(tabId, event) {
  if (isToolbarCustomizing) return;
  if (event) event.stopPropagation();

  const targetTab = tabs.find(t => t.id === tabId);
  if (targetTab && !isWelcomeUrl(targetTab.url)) {
    const closedEntry = { url: targetTab.url, title: targetTab.title };
    const closedContainerId = normalizeContainerId(targetTab.containerId);
    if (closedContainerId !== DEFAULT_CONTAINER_ID) closedEntry.containerId = closedContainerId;
    closedTabsHistory.push(closedEntry);
    if (closedTabsHistory.length > 20) closedTabsHistory.shift();
  }

  const index = tabs.findIndex(t => t.id === tabId);
  if (index === -1) return;

  if (lastMediaSourceTabId === tabId) {
    lastMediaSourceTabId = null;
    isMediaActive = false;
    if (typeof stopVideoStream === 'function') stopVideoStream();
    const mCard = document.getElementById('media-card');
    const mVid = document.getElementById('media-video-container');
    const mExp = document.getElementById('media-expand-video-btn');
    if (mCard) {
      mCard.classList.add('hidden');
      mCard.classList.remove('has-video');
    }
    if (mVid) mVid.classList.add('hidden');
    if (mExp) mExp.classList.add('hidden');
    if (typeof updateActivityCardsVisibility === 'function') updateActivityCardsVisibility();
  }

  window.naptureAPI.closeTab(tabId);
  tabs = tabs.filter(t => t.id !== tabId);

  let pinnedChanged = false;
  pinnedSites.forEach(p => {
    if (p.tabId === tabId) {
      p.tabId = null;
      pinnedChanged = true;
    }
  });
  if (pinnedChanged) {
    savePinnedSites();
    renderPinnedSites();
  }

  if (activeTabId === tabId) {
    if (tabs.length > 0) {
      if (targetTab && targetTab.openerTabId && tabs.some(t => t.id === targetTab.openerTabId)) {
        switchTab(targetTab.openerTabId);
      } else {
        const nextActiveIndex = Math.min(index, tabs.length - 1);
        switchTab(tabs[nextActiveIndex].id);
      }
    } else {
      createTab('napture://welcome');
    }
  } else {
    renderTabs();
  }
  if (typeof window.updateActiveBookmark === 'function') {
    window.updateActiveBookmark();
  }
}

// Switching tabs does not change the strip's contents, only which tab is
// active. Update just that class instead of rebuilding every tab element and
// reattaching all drag/drop listeners on every switch. Fall back to a full
// render when the DOM and model disagree (creation, close, pinned changes).
function updateActiveTabHighlight() {
  if (!tabsContainer) return false;
  const pinnedTabIds = new Set(pinnedSites.map(p => p.tabId));
  const bookmarkTabIds = window.getBookmarkTabIds ? new Set(window.getBookmarkTabIds()) : new Set();
  const regularTabs = tabs.filter(tab => !pinnedTabIds.has(tab.id) && !bookmarkTabIds.has(tab.id) && !isWelcomeUrl(tab.url));
  const tabEls = tabsContainer.querySelectorAll('.tab');
  if (tabEls.length !== regularTabs.length) return false;

  let activeSeen = false;
  let activeEl = null;
  tabEls.forEach(el => {
    const isActive = el.dataset.tabId === activeTabId;
    el.classList.toggle('active', isActive);
    el.setAttribute('aria-selected', isActive ? 'true' : 'false');
    if (isActive) {
      activeSeen = true;
      activeEl = el;
    }
  });

  // An active pinned, bookmarked or new-tab page has no row in this strip by
  // design. That is not a DOM/model mismatch: rebuilding every tab row (and
  // re-creating each favicon) on those switches flashed the whole strip
  // (issue #129).
  if (!activeSeen) {
    const activeTab = tabs.find(tab => tab.id === activeTabId);
    const activeOutsideStrip = !!activeTab &&
      (pinnedTabIds.has(activeTab.id) || bookmarkTabIds.has(activeTab.id) || isWelcomeUrl(activeTab.url));
    if (!activeOutsideStrip) return false;
  }
  if (activeEl) scrollActiveTabIntoView();
  return true;
}

function getTabAriaLabel(tab) {
  const label = (tab && tab.title) || 'Tab';
  const container = getContainerForTab(tab);
  const containerLabel = container ? ` (${container.name} Container)` : '';
  return `${label}${containerLabel}${tab && tab.isSleeping ? ' (sleeping)' : ''}`;
}

// The collapsed rail only shows a tab's favicon, so the native tooltip carries
// its name. Expanded tabs keep the existing container/sleep hints.
function getTabTooltip(tab) {
  if (!tab) return '';
  if (sidebarCollapsed) return tab.title || tab.url || t('tab');
  const container = getContainerForTab(tab);
  if (container) {
    return tab.isSleeping
      ? t('container_sleeping_tip', { name: container.name })
      : t('container_badge_label', { name: container.name });
  }
  return tab.isSleeping ? t('sleeping_tab_tip') : '';
}

function refreshTabTooltips() {
  if (!tabsContainer) return;
  tabs.forEach((tab) => {
    const tabEl = tabsContainer.querySelector(`.tab[data-tab-id="${tab.id}"]`);
    if (tabEl) tabEl.title = getTabTooltip(tab);
  });
}

const SLEEP_TAB_ICON = '<svg class="tab-sleep-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';

function renderTabIcon(tab, iconEl) {
  if (!iconEl) return;

  const faviconUrl = getSafeFaviconUrl(tab.favicon);
  const iconState = tab.isSleeping
    ? 'sleeping'
    : (tab.isLoading ? 'loading' : (faviconUrl ? `favicon:${faviconUrl}` : 'default'));
  // Switching tabs re-renders the icon of the tab it activates. Rebuilding an
  // icon that already shows exactly this state throws away its <img>, which
  // made the favicon flash on every switch (issue #129): only touch the DOM
  // when the state really changed.
  if (iconEl.dataset && iconEl.dataset.tabIconState === iconState) return;
  if (iconEl.dataset) iconEl.dataset.tabIconState = iconState;

  applyFaviconContrast(iconEl, null);

  if (tab.isSleeping) {
    iconEl.innerHTML = SLEEP_TAB_ICON;
    return;
  }

  if (tab.isLoading) {
    iconEl.innerHTML = '<div class="loading-spinner" style="width: 12px; height: 12px; border-width: 1.5px;"></div>';
  } else if (faviconUrl) {
    const img = document.createElement('img');
    img.src = faviconUrl;
    img.onerror = () => {
      applyFaviconContrast(iconEl, null);
      iconEl.innerHTML = getDefaultFaviconIcon(tab.url);
    };
    iconEl.innerHTML = '';
    iconEl.appendChild(img);
    applyFaviconContrast(iconEl, faviconUrl);
  } else {
    iconEl.innerHTML = getDefaultFaviconIcon(tab.url);
  }
}

function updateTabSleepState(tab) {
  if (!tabsContainer || !tab) return false;
  const tabEl = tabsContainer.querySelector(`.tab[data-tab-id="${tab.id}"]`);
  if (!tabEl) return false;

  tabEl.classList.toggle('is-sleeping', !!tab.isSleeping);
  tabEl.title = getTabTooltip(tab);
  tabEl.setAttribute('aria-label', getTabAriaLabel(tab));

  const titleEl = tabEl.querySelector('.tab-title');
  if (titleEl && tab.title) titleEl.textContent = tab.title;

  renderTabIcon(tab, tabEl.querySelector('.tab-favicon'));
  return true;
}

// Pinned, bookmarked and new-tab pages have no row in the regular strip.
function isTabInStrip(tab) {
  if (!tab || isWelcomeUrl(tab.url)) return false;
  if (pinnedSites.some(p => p.tabId === tab.id)) return false;
  const bookmarkTabIds = window.getBookmarkTabIds ? window.getBookmarkTabIds() : [];
  return !bookmarkTabIds.includes(tab.id);
}

// Update the icon of a tab row that already exists, or render the strip when
// the tab belongs in it but has no row yet. Tabs that live in the pinned or
// bookmarked area never force a strip rebuild; rebuilding re-created every
// icon and made the fallback icon of favicon-less tabs flash.
function refreshTabIconRow(tab) {
  if (!tab) return false;
  const tabEl = tabsContainer ? tabsContainer.querySelector(`.tab[data-tab-id="${tab.id}"]`) : null;
  if (tabEl) {
    renderTabIcon(tab, tabEl.querySelector('.tab-favicon'));
    return true;
  }
  if (isTabInStrip(tab)) {
    renderTabs();
    return true;
  }
  return false;
}

// Apply the tab state to an existing row without replacing its icon node. A
// tab without a favicon keeps the same fallback node across renders, so it
// never flashes while tabs switch or another favicon loads.
function updateTabRow(tabEl, tab) {
  if (!tabEl || !tab) return;
  tabEl.classList.toggle('active', tab.id === activeTabId);
  tabEl.classList.toggle('is-sleeping', !!tab.isSleeping);

  const tabContainer = getContainerForTab(tab);
  tabEl.classList.toggle('has-container', !!tabContainer);
  if (tabContainer) {
    tabEl.style.setProperty('--container-color', tabContainer.color);
    if (!tabEl._stripeEl) {
      const stripeEl = document.createElement('div');
      stripeEl.className = 'tab-container-stripe';
      stripeEl.setAttribute('aria-hidden', 'true');
      tabEl.insertBefore(stripeEl, tabEl.firstChild);
      tabEl._stripeEl = stripeEl;
    }
  } else {
    tabEl.style.removeProperty('--container-color');
    if (tabEl._stripeEl) {
      tabEl._stripeEl.remove();
      tabEl._stripeEl = null;
    }
  }

  tabEl.title = getTabTooltip(tab);
  tabEl.setAttribute('aria-label', getTabAriaLabel(tab));
  const titleEl = tabEl._titleEl || tabEl.querySelector('.tab-title');
  if (titleEl) titleEl.textContent = displayTabTitle(tab.title);
  renderTabIcon(tab, tabEl._iconEl || tabEl.querySelector('.tab-favicon'));
}

function renderTabs() {
  // Pinned tabs live in the pinned area only — never show them in the tabs list
  const pinnedTabIds = new Set(pinnedSites.map(p => p.tabId));
  const bookmarkTabIds = window.getBookmarkTabIds ? new Set(window.getBookmarkTabIds()) : new Set();

  const regularTabs = tabs.filter(tab => !pinnedTabIds.has(tab.id) && !bookmarkTabIds.has(tab.id) && !isWelcomeUrl(tab.url));
  const tabsSection = tabsContainer.closest ? tabsContainer.closest('.tabs-section') : null;
  if (tabsSection) {
    const tabsIsEmpty = regularTabs.length === 0;
    tabsSection.classList.toggle('is-empty', tabsIsEmpty);
    const tabsWidget = tabsSection.closest ? tabsSection.closest('.panel-widget--tabs') : null;
    if (tabsWidget) tabsWidget.classList.toggle('is-empty', tabsIsEmpty);
  }

  // Rebuilding must not throw away where the user scrolled the strip; closing
  // a background tab or adding one should leave the visible tabs in place.
  const previousScrollLeft = tabsContainer.scrollLeft || 0;
  const currentTabEls = Array.from(tabsContainer.children).filter(el => el.classList && el.classList.contains('tab'));
  const sameRows = regularTabs.length === currentTabEls.length && regularTabs.every((tab, index) => {
    const el = currentTabEls[index];
    return el && el._tabRef === tab && el.dataset.tabId === tab.id;
  });

  // Switching tabs and favicon updates often re-run this render even though
  // the rows did not change. Refresh the existing rows in place so their icon
  // nodes survive, including the fallback icon of a tab without a favicon.
  if (sameRows) {
    regularTabs.forEach((tab, index) => updateTabRow(currentTabEls[index], tab));
    if (previousScrollLeft) tabsContainer.scrollLeft = previousScrollLeft;
    scheduleSessionSave();
    return;
  }

  const existingEls = new Map();
  currentTabEls.forEach(el => {
    const id = el.dataset.tabId;
    if (id) existingEls.set(id, el);
  });
  const reusedEls = new Set();
  const fragment = document.createDocumentFragment();

  // With no regular tabs the strip simply stays empty: the old "+" card
  // advertised a double-click shortcut that no longer exists.
  if (regularTabs.length > 0) {
    regularTabs.forEach(tab => {
      const existing = existingEls.get(tab.id);
      if (existing && existing._tabRef === tab) {
        reusedEls.add(existing);
        updateTabRow(existing, tab);
        fragment.appendChild(existing);
        return;
      }

      const tabEl = document.createElement('div');
      tabEl.className = 'tab';
      tabEl._tabRef = tab;
      tabEl.dataset.tabId = tab.id;
      tabEl.draggable = true;
      tabEl.setAttribute('role', 'tab');

      // Draggable event listeners
      tabEl.addEventListener('dragstart', (e) => {
        if (isToolbarCustomizing) {
          e.preventDefault();
          return;
        }
        window.naptureAPI.setDraggingState(true);
        if (e.dataTransfer) {
          e.dataTransfer.setDragImage(emptyDragImage, 0, 0);
        }
        const tabData = {
          tabId: tab.id,
          title: tab.title,
          url: tab.url,
          favicon: tab.favicon,
          containerId: normalizeContainerId(tab.containerId)
        };
        draggedTab = tabData;
        activeDragState.tab = tabData;
        activeDragState.pinned = null;
        activeDragState.targetInfo = null;

        createDragGhost(tabData);
        updateDragGhostPosition(e);

        e.dataTransfer.effectAllowed = 'all';
        e.dataTransfer.setData('text/plain', JSON.stringify(tabData));

        setTimeout(() => {
          tabEl.classList.add('dragging');
          document.body.classList.add('dragging-tab');
          renderPinnedSites();
        }, 0);
      });

      tabEl.addEventListener('dragend', (e) => {
        tabEl.classList.remove('dragging');
        document.body.classList.remove('dragging-tab');

        const isOutOfBounds = e.clientX < 0 || e.clientY < 0 || e.clientX > window.innerWidth || e.clientY > window.innerHeight;
        const isDropNone = e.dataTransfer && e.dataTransfer.dropEffect === 'none';

        if (draggedTab && (isDropNone || isOutOfBounds)) {
          scheduleDetachCheck(draggedTab, e.screenX, e.screenY);
        }

        draggedTab = null;
        dragCounter = 0;
        clearDropIndicators();
        removeDragGhost();
        window.naptureAPI.setDraggingState(false);
        renderPinnedSites();
      });

      tabEl.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();

        e.dataTransfer.dropEffect = 'move';

        updateDragGhostPosition(e);

        const rect = tabEl.getBoundingClientRect();
        const horizontalTabs = !!(tabsContainer.closest && tabsContainer.closest('.chrome-panel--horizontal'));
        const isBefore = horizontalTabs
          ? e.clientX < rect.left + (rect.width / 2)
          : e.clientY < rect.top + (rect.height / 2);

        const allTabs = Array.from(tabsContainer.querySelectorAll('.tab:not(.dragging)'));
        const hoverIndex = allTabs.indexOf(tabEl);

        allTabs.forEach((t, idx) => {
          t.classList.remove('drop-target-top', 'drop-target-bottom', 'drop-target-left', 'drop-target-right', 'shift-down', 'shift-up');
          if (isBefore) {
            if (idx >= hoverIndex) t.classList.add('shift-down');
            else t.classList.add('shift-up');
          } else {
            if (idx > hoverIndex) t.classList.add('shift-down');
            else t.classList.add('shift-up');
          }
        });

        const pos = isBefore ? 'before' : 'after';
        if (isBefore) {
          tabEl.classList.add(horizontalTabs ? 'drop-target-left' : 'drop-target-top');
        } else {
          tabEl.classList.add(horizontalTabs ? 'drop-target-right' : 'drop-target-bottom');
        }

        dropTargetInfo = { targetTabId: tab.id, position: pos };
        activeDragState.targetInfo = { targetTabId: tab.id, position: pos };
      });

      tabEl.addEventListener('drop', executeTabReorder);
      tabEl.addEventListener('click', () => {
        if (isToolbarCustomizing) return;
        switchTab(tab.id);
      });
      tabEl.addEventListener('auxclick', (e) => {
        if (isToolbarCustomizing) return;
        if (e.button === 1) {
          e.preventDefault();
          closeTab(tab.id, e);
        }
      });
      tabEl.addEventListener('mousedown', (e) => {
        if (e.button === 1) {
          e.preventDefault();
        }
      });
      tabEl.addEventListener('mouseenter', () => {
        if (document.body.classList.contains('dragging-tab') ||
            document.body.classList.contains('dragging-bookmark') ||
            document.body.classList.contains('dragging-pinned-site') ||
            draggedTab || draggedPinnedSite) {
          return;
        }
        if (window.naptureAPI && window.naptureAPI.warmupTab) {
          // Debounce warmup: wait 300ms before firing to avoid process-spam on rapid hover
          tabEl._warmupTimer = setTimeout(() => {
            if (document.body.classList.contains('dragging-tab') ||
                document.body.classList.contains('dragging-bookmark') ||
                document.body.classList.contains('dragging-pinned-site') ||
                draggedTab || draggedPinnedSite) {
              return;
            }
            window.naptureAPI.warmupTab({ tabId: tab.id, url: tab.url });
          }, 300);
        }
      });
      tabEl.addEventListener('mouseleave', () => {
        if (tabEl._warmupTimer) {
          clearTimeout(tabEl._warmupTimer);
          tabEl._warmupTimer = null;
        }
      });

      // Favicon, loading spinner, or sleep indicator
      const iconEl = document.createElement('div');
      iconEl.className = 'tab-favicon';
      tabEl._iconEl = iconEl;

      const titleEl = document.createElement('div');
      titleEl.className = 'tab-title';
      tabEl._titleEl = titleEl;

      const closeEl = document.createElement('div');
      closeEl.className = 'tab-close';
      closeEl.innerHTML = '&times;';
      closeEl.setAttribute('role', 'button');
      closeEl.setAttribute('aria-label', t('close_tab'));
      closeEl.addEventListener('click', (e) => {
        if (isToolbarCustomizing) return;
        closeTab(tab.id, e);
      });

      tabEl.appendChild(iconEl);
      tabEl.appendChild(titleEl);
      tabEl.appendChild(closeEl);
      updateTabRow(tabEl, tab);

      fragment.appendChild(tabEl);
    });
  }

  // Drop rows for tabs that are gone or were rebuilt; reused rows already moved
  // into the fragment above.
  currentTabEls.forEach(el => {
    if (!reusedEls.has(el) && el.parentNode === tabsContainer) {
      tabsContainer.removeChild(el);
    }
  });
  tabsContainer.appendChild(fragment);
  if (previousScrollLeft) tabsContainer.scrollLeft = previousScrollLeft;

  scheduleSessionSave();
}

function getDefaultFaviconIcon(url) {
  if (!url || url.startsWith('napture://') || isWelcomeUrl(url)) {
    return `<img src="logo.png" style="width: 14px; height: 14px; object-fit: contain; flex-shrink: 0;" alt="${t('napture_logo')}">`;
  }
  return `<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="10"></circle>
    <line x1="2" y1="12" x2="22" y2="12"></line>
    <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
  </svg>`;
}

// Full-page system surfaces use the material canvas. This helper only drives
// the chrome's floating-card treatment for them.
function isSystemPageUrl(url) {
  if (!url) return false;
  try {
    const host = (new URL(url).hostname || '').toLowerCase();
    return ['settings', 'history', 'downloads', 'grimoire', 'about'].includes(host);
  } catch (e) {
    return false;
  }
}

// Paint the chrome for whatever the active tab is. A website keeps the exact
// tone of its own page; internal pages use the material canvas. If the material
// is unavailable, system pages fall back to the last website tone.
function applyTintForTab(tab) {
  if (!tab) {
    lastPageThemeColor = null;
    chromeUsesMaterial = true;
    applyThemeColor(null);
    return;
  }
  if (isWelcomeUrl(tab.url)) {
    lastPageThemeColor = null;
    chromeUsesMaterial = true;
    applyThemeColor(null);
    return;
  }
  if (isInternalUrl(tab.url)) {
    chromeUsesMaterial = true;
    applyThemeColor(windowMaterialEnabled ? null : lastPageThemeColor);
    return;
  }
  chromeUsesMaterial = false;
  lastPageThemeColor = tab.themeColor || null;
  applyThemeColor(tab.themeColor);
}

function isInternalUrl(url) {
  if (!url) return false;
  if (url.startsWith('napture://')) return true;
  return false;
}

// Force Dark Mode can follow the OS colour scheme. Re-apply the active tab's
// tone when that scheme changes so the chrome and the page stay in step.
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  try {
    const colorSchemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const onColorSchemeChange = () => {
      const setting = currentSettings ? currentSettings.forceDarkMode : false;
      if (setting !== 'system' && setting !== 'auto') return;
      lastAppliedThemeKey = null;
      const activeTab = typeof tabs !== 'undefined' ? tabs.find((tab) => tab.id === activeTabId) : null;
      if (activeTab) applyTintForTab(activeTab);
      else applyThemeColor(null);
    };
    if (typeof colorSchemeQuery.addEventListener === 'function') colorSchemeQuery.addEventListener('change', onColorSchemeChange);
    else if (typeof colorSchemeQuery.addListener === 'function') colorSchemeQuery.addListener(onColorSchemeChange);
  } catch (e) {}
}

// An error page keeps the failed URL as the tab address, but old session data
// or a stray event can still carry the internal error URL. Unwrap it before it
// reaches the address bar or the security badge.
function unwrapErrorPageUrl(url) {
  if (!url || typeof url !== 'string') return url;
  if (!url.startsWith('napture://error') && !url.startsWith('napture://netwatch')) return url;
  try {
    const parsed = new URL(url);
    const host = (parsed.hostname || parsed.host || '').toLowerCase();
    if (parsed.protocol === 'napture:' && (host === 'error' || host === 'netwatch')) {
      return parsed.searchParams.get('url') || url;
    }
  } catch (e) {}
  return url;
}

function getErrorSecurityState(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('napture://error')) return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'napture:' || (parsed.hostname || parsed.host || '').toLowerCase() !== 'error') return '';
    const code = parsed.searchParams.get('code') || '';
    const desc = parsed.searchParams.get('desc') || '';
    const numeric = Number(code);
    const isCertificate = (Number.isFinite(numeric) && numeric <= -200 && numeric > -300)
      || desc.includes('CERT_') || desc.includes('SSL_');
    return isCertificate ? 'certificate-error' : 'connection-error';
  } catch (e) {
    return '';
  }
}

function updateSecurityIcon(url, securityState) {
  let label;
  const state = securityState || getErrorSecurityState(url);
  if (state === 'certificate-error') {
    securityBadge.style.color = '#f59e0b';
    label = t('security_not_secure_certificate');
  } else if (state === 'connection-error') {
    securityBadge.style.color = '#f59e0b';
    label = t('error_site_unreachable');
  } else if (url.startsWith('https://')) {
    securityBadge.style.color = '#10b981';
    label = t('security_secure_https');
  } else if (url.startsWith('napture://')) {
    securityBadge.style.color = '#7f8cff';
    label = t('security_system_page');
  } else if (url.startsWith('file://')) {
    securityBadge.style.color = '#3b82f6';
    label = t('security_local_file');
  } else {
    securityBadge.style.color = '#f59e0b';
    label = t('security_not_secure_http');
  }
  securityBadge.title = label;
  securityBadge.setAttribute('aria-label', label);
}

function updateNavButtons(canGoBack, canGoForward) {
  backBtn.disabled = !canGoBack;
  forwardBtn.disabled = !canGoForward;
}

function getSnippetList() {
  const core = (typeof window !== 'undefined' && window.NaptureSnippets) ? window.NaptureSnippets : null;
  if (!core) return [];
  return core.parseList(currentSettings ? currentSettings.snippets : null);
}

function resolveSnippetInput(input) {
  const core = (typeof window !== 'undefined' && window.NaptureSnippets) ? window.NaptureSnippets : null;
  if (!core) return null;
  return core.resolve(input, getSnippetList());
}

function getSnippetSuggestions(query) {
  const core = (typeof window !== 'undefined' && window.NaptureSnippets) ? window.NaptureSnippets : null;
  if (!core) return [];
  return core.suggestions(query, getSnippetList());
}

function navigateToQuery(query) {
  const value = String(query || '').trim();
  if (!value) return;
  if (addressInput) addressInput.value = value;
  handleAddressSubmit();
}

function handleAddressSubmit() {
  let url = addressInput.value.trim();
  if (!url) return;

  // Quick Site Snippets: rewrite ".mail" (or ".mail - description") to its URL and
  // keep going through the normal navigation flow so the tab, address bar, loading
  // state and security badge all update exactly as they do for a typed URL.
  const snippetTarget = resolveSnippetInput(url);
  if (snippetTarget) {
    url = snippetTarget;
  }

  const protocolPattern = /^[a-zA-Z0-9+-.]+:\/\//;
  const naptureShortPattern = /^(about|settings|keyboard|shortcuts|welcome|start|newtab|history)$/i;
  const domainPattern = /^([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?::\d+)?(?:[/?#].*)?$/i;
  const localhostPattern = /^localhost(?::\d+)?(?:[/?#].*)?$/i;
  const ipPattern = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?::\d+)?(?:[/?#].*)?$/;

  if (protocolPattern.test(url)) {
    // Valid standard protocol
  } else if (naptureShortPattern.test(url)) {
    url = 'napture://' + url;
  } else if (domainPattern.test(url) || localhostPattern.test(url) || ipPattern.test(url)) {
    url = 'https://' + url;
  } else {
    const engineUrls = {
      google: 'https://google.com/search?q=',
      duckduckgo: 'https://duckduckgo.com/?q=',
      bing: 'https://www.bing.com/search?q=',
      brave: 'https://search.brave.com/search?q=',
      ecosia: 'https://www.ecosia.org/search?q='
    };
    const searchBase = engineUrls[currentSettings.searchEngine] || engineUrls.duckduckgo;
    url = `${searchBase}${encodeURIComponent(url)}`;
  }

  const activeTab = tabs.find(t => t.id === activeTabId);
  if (activeTab) {
    if (url === 'napture://settings' || url === 'napture://settings/') {
      openInternalPage('napture://settings/', 'Settings');
      hideAddressInput();
      return;
    }
    if (url === 'napture://keyboard' || url === 'napture://keyboard/' || url === 'napture://shortcuts' || url === 'napture://shortcuts/') {
      openInternalPage('napture://keyboard/', 'Keyboard Shortcuts');
      hideAddressInput();
      return;
    }
    if (url === 'napture://about' || url === 'napture://about/') {
      openInternalPage('napture://about/', 'About Napture');
      hideAddressInput();
      return;
    }
    if (url === 'napture://history' || url === 'napture://history/') {
      openInternalPage('napture://history', 'History');
      hideAddressInput();
      return;
    }
    if (isInternalUrl(url) && !isWelcomeUrl(url) && !isWelcomeUrl(activeTab.url)) {
      openInternalPage(url);
      hideAddressInput();
      return;
    }

    if (isWelcomeUrl(activeTab.url) && !isWelcomeUrl(url) && (!currentSettings || currentSettings.switchToExistingTab !== false)) {
      const cleanTarget = String(url).trim().toLowerCase().replace(/\/+$/, '');
      if (cleanTarget) {
        // 1. Check open tabs
        const existingTab = tabs.find(t => t.id !== activeTab.id && t.url && !isWelcomeUrl(t.url) && normalizeContainerId(t.containerId) === normalizeContainerId(activeTab.containerId) && String(t.url).trim().toLowerCase().replace(/\/+$/, '') === cleanTarget);
        if (existingTab) {
          switchTab(existingTab.id);
          closeTab(activeTab.id);
          hideAddressInput();
          return;
        }

        // 2. Check bookmarks
        const bList = (typeof window !== 'undefined' && Array.isArray(window.customBookmarks)) ? window.customBookmarks : (typeof customBookmarks !== 'undefined' && Array.isArray(customBookmarks) ? customBookmarks : []);
        const lookupBm = typeof findBookmarkByUrl === 'function' ? findBookmarkByUrl : (typeof window !== 'undefined' && window.findBookmarkByUrl ? window.findBookmarkByUrl : null);
        const foundBm = lookupBm ? lookupBm(bList, url) : null;
        if (foundBm && foundBm.item) {
          const bm = foundBm.item;
          if (bm.tabId && tabs.some(t => t.id === bm.tabId && t.id !== activeTab.id)) {
            switchTab(bm.tabId);
            closeTab(activeTab.id);
            hideAddressInput();
            return;
          } else {
            bm.tabId = activeTab.id;
            const saveBm = typeof saveBookmarks === 'function' ? saveBookmarks : (typeof window !== 'undefined' && window.saveBookmarks ? window.saveBookmarks : null);
            if (saveBm) saveBm();
            if (typeof window.updateActiveBookmark === 'function') {
              window.updateActiveBookmark();
            }
          }
        }
      }
    }

    // "Always Open in This Container": a URL typed into a tab from another
    // container reopens in the assigned isolated store, then closes the old tab.
    const assignedContainerId = getAssignedContainerId(url);
    if (assignedContainerId !== DEFAULT_CONTAINER_ID && normalizeContainerId(activeTab.containerId) !== assignedContainerId) {
      createTab(url, true, null, true, false, assignedContainerId);
      closeTab(activeTab.id);
      hideAddressInput();
      return;
    }

    activeTab.url = url;
    activeTab.isLoading = !isWelcomeUrl(url);
    activeTab.securityState = '';
    updatePageLoadingState(activeTab.isLoading);
    if (!isWelcomeUrl(url)) {
      activeTab.title = getInitialTabTitle(url);
    }
    renderTabs();
    window.naptureAPI.navigate(url);
    updateHeaderVisibility(url);
    updateSecurityIcon(url, '');
    updateAddressBarDisplay(url, activeTab.title);
  }
  hideAddressInput();
}

function formatUrlDisplay(url, title) {
  url = unwrapErrorPageUrl(url);
  if (!url || isExplicitWelcomeUrl(url)) {
    return {
      domain: 'napture://',
      name: 'welcome'
    };
  }
  if (url === 'about:blank') {
    return { domain: '', name: 'about:blank' };
  }
  if (currentSettings && currentSettings.showFullUrl) {
    return { domain: url, name: '' };
  }

  try {
    if (url.startsWith('napture://')) {
      const page = url.replace('napture://', '');
      return { domain: 'napture://', name: page || 'welcome' };
    }
    if (url.startsWith('file://')) {
      const parts = url.split('/');
      const filename = parts.pop() || 'file';
      return { domain: 'file://', name: decodeURIComponent(filename) };
    }

    const urlObj = new URL(url.startsWith('http://') || url.startsWith('https://') ? url : `https://${url}`);
    const domain = `${urlObj.hostname}/`;

    let pageName = '';
    const pathSegments = urlObj.pathname.split('/').filter(Boolean);

    if (pathSegments.length > 0) {
      pageName = decodeURIComponent(pathSegments[pathSegments.length - 1]);
    } else if (urlObj.searchParams.get('q')) {
      pageName = urlObj.searchParams.get('q');
    } else if (title && title !== 'New Tab' && title !== urlObj.hostname && title !== 'napture://welcome') {
      pageName = title;
    } else {
      pageName = urlObj.hostname;
    }

    return { domain, name: pageName };
  } catch (e) {
    return { domain: '', name: url };
  }
}

function updateAddressBarDisplay(url, title) {
  const displayUrl = unwrapErrorPageUrl(url);
  const fullUrl = isExplicitWelcomeUrl(displayUrl) ? 'napture://welcome' : (displayUrl || '');
  if (addressInput && document.activeElement !== addressInput) {
    addressInput.value = fullUrl;
  }

  if (addressDisplay) {
    const formatted = formatUrlDisplay(fullUrl, title);
    const domainEscaped = escapeHtml(formatted.domain);
    const nameEscaped = escapeHtml(formatted.name);
    const markup = `<span class="url-domain">${domainEscaped}</span><span class="url-name">${nameEscaped}</span>`;
    // Switching tabs re-sends the same URL; re-parsing the address markup
    // re-created its spans and flashed the address bar (issue #129).
    if (addressDisplay.innerHTML !== markup) addressDisplay.innerHTML = markup;
  }
}

let isSelectingAddress = false;
// Only a freshly opened bar selects the whole address. A focus that follows a
// transient blur (the native suggestion overlay taking focus) must keep the
// caret where the user left it.
let selectAllOnOpen = false;
// The native context menu is an overlay view that takes focus when a row is
// clicked. Keep the address bar open in the meantime so its cut/copy/paste
// actions still have the focused, editable target they operate on.
let isAddressContextMenuOpen = false;

// Stepped levels used by the wheel hotspot, matching the common browser zoom
// ladder so one notch is always a readable step instead of a raw 10% nudge.
const ZOOM_STEP_LEVELS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];

function zoomStepIndex(percent) {
  const value = Number(percent);
  const target = Number.isFinite(value) && value > 0 ? value : 100;
  let best = 0;
  let bestDelta = Infinity;
  ZOOM_STEP_LEVELS.forEach((level, index) => {
    const delta = Math.abs(level - target);
    if (delta < bestDelta) {
      best = index;
      bestDelta = delta;
    }
  });
  return best;
}

// The right content edge of the link bar. A chip that ends past this line is
// pushed off the bar and must be hidden.
function getLinkbarGeometry() {
  const anchor = zoomControl || pageActionsBtn;
  if (!anchor) return null;
  const bar = typeof anchor.closest === 'function' ? anchor.closest('#address-container') : null;
  if (!bar) return null;
  const barRect = bar.getBoundingClientRect();
  if (!barRect || !(barRect.width > 0)) return null;
  const style = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(bar) : null;
  const borderRight = style ? parseFloat(style.borderRightWidth) || 0 : 0;
  const paddingRight = style ? parseFloat(style.paddingRight) || 0 : 0;
  return { rightLimit: barRect.right - borderRight - paddingRight };
}

function hideZoomBadge() {
  if (zoomIndicator) zoomIndicator.classList.add('hidden');
  if (zoomControl) zoomControl.classList.remove('has-zoom');
}

// The toolbar badge shows the active page's zoom whenever it is not 100%, so a
// site left zoomed stays visible (and one click resets it). If the link bar is
// too narrow to hold the badge it is hidden instead of spilling past the bar's
// edge; the hotspot in the badge's slot still handles wheel zoom.
function applyZoomBadgeVisibility(geometry) {
  if (!zoomControl || !zoomIndicator) return;
  if (activeZoomPercent === 100) {
    zoomIndicator.classList.add('hidden');
    zoomIndicator.textContent = '';
    zoomControl.classList.remove('has-zoom');
    return;
  }
  zoomIndicator.textContent = activeZoomPercent + '%';
  zoomIndicator.classList.remove('hidden');
  zoomControl.classList.add('has-zoom');
  const geo = geometry !== undefined ? geometry : getLinkbarGeometry();
  if (!geo) return;
  const badgeRect = zoomIndicator.getBoundingClientRect();
  if (!badgeRect || !(badgeRect.width > 0)) return;
  if (badgeRect.right > geo.rightLimit + 0.5) {
    hideZoomBadge();
  }
}

// Fit the trailing link-bar chips into the bar. The three-dot page menu has
// the first claim on the room, then the zoom badge, then the zoom hotspot.
// 1. Lay the bar out without the zoom control and hide the menu if the bar is
//    too narrow to hold it.
// 2. Put the zoom control back in its slot. The hotspot sits where the badge
//    would display; the badge shows only if the visible menu still fits.
// 3. Hide the whole zoom control (hotspot included) when the bar is too
//    compact for it.
// The class flips happen inside one frame, so nothing paints in between.
function applyLinkbarFit() {
  const geometry = getLinkbarGeometry();
  const btn = pageActionsBtn || document.getElementById('page-actions-btn');
  if (!geometry) {
    applyZoomBadgeVisibility(null);
    if (btn && btn.classList.contains('hidden')) btn.classList.remove('is-clipped');
    return;
  }
  hideZoomBadge();
  if (zoomControl) zoomControl.classList.add('is-clipped');
  let pageActionsVisible = false;
  if (btn) {
    if (btn.classList.contains('hidden')) {
      btn.classList.remove('is-clipped');
    } else {
      // Show the button to measure it, then hide it again if it ends past the
      // bar's content edge.
      btn.classList.remove('is-clipped');
      const btnRect = btn.getBoundingClientRect();
      if (btnRect && btnRect.width > 0 && btnRect.right > geometry.rightLimit + 0.5) {
        btn.classList.add('is-clipped');
      }
      pageActionsVisible = !btn.classList.contains('is-clipped');
    }
  }
  if (!zoomControl) return;
  if (btn && btn.classList.contains('is-clipped')) {
    // The bar cannot hold the page menu, so it is too compact for the zoom
    // hotspot too. Leave the whole zoom control hidden.
    return;
  }
  zoomControl.classList.remove('is-clipped');
  applyZoomBadgeVisibility(geometry);
  if (pageActionsVisible && btn && zoomControl.classList.contains('has-zoom')) {
    const btnRect = btn.getBoundingClientRect();
    if (btnRect && btnRect.width > 0 && btnRect.right > geometry.rightLimit + 0.5) {
      // The badge would squeeze the menu off the bar. Drop the badge and keep
      // the hotspot in the badge's slot.
      hideZoomBadge();
    }
  }
  if (pageActionsVisible && btn) {
    // Re-check the menu without the badge. If even the hotspot pushes it off,
    // hide the hotspot so the menu keeps its room.
    const btnRect = btn.getBoundingClientRect();
    if (btnRect && btnRect.width > 0 && btnRect.right > geometry.rightLimit + 0.5) {
      zoomControl.classList.add('is-clipped');
      return;
    }
  }
  const controlRect = zoomControl.getBoundingClientRect();
  if (controlRect && controlRect.width > 0 && controlRect.right > geometry.rightLimit + 0.5) {
    zoomControl.classList.add('is-clipped');
  }
}

function scheduleZoomBadgeFit() {
  if (!zoomControl && !pageActionsBtn) return;
  if (typeof requestAnimationFrame !== 'function') {
    applyLinkbarFit();
    return;
  }
  if (zoomBadgeFitFrame) return;
  zoomBadgeFitFrame = requestAnimationFrame(() => {
    zoomBadgeFitFrame = 0;
    applyLinkbarFit();
  });
}

function updateZoomIndicator(percent) {
  const value = Number(percent);
  const rounded = Number.isFinite(value) && value > 0 ? Math.round(value) : 100;
  activeZoomPercent = rounded;
  applyLinkbarFit();
}

// The bar changes width with the window, a panel or a widget resize, and its
// fixed chips (container badge, permissions, loading, page actions) change the
// room left for the trailing controls. Re-check the fit whenever one of those
// boxes changes size. The flexible display and input are left out because the
// badge itself changes their width, which would loop the check. The zoom
// control and the page actions button are left out because the fit check
// hides and shows them itself.
if (typeof ResizeObserver === 'function' && (zoomControl || pageActionsBtn)) {
  const fitAnchor = zoomControl || pageActionsBtn;
  const fitBar = typeof fitAnchor.closest === 'function' ? fitAnchor.closest('#address-container') : null;
  if (fitBar) {
    const linkbarFitObserver = new ResizeObserver(() => scheduleZoomBadgeFit());
    linkbarFitObserver.observe(fitBar);
    Array.from(fitBar.children).forEach((child) => {
      if (child === zoomControl || child === pageActionsBtn) return;
      if (child.id === 'address-display' || child.id === 'address-input' || child.id === 'address-loading-bar') return;
      linkbarFitObserver.observe(child);
    });
  }
}

// "Paste and Go": paste straight into the address bar and load it, the way
// Firefox's address-bar menu and its middle-click paste do.
function handlePasteAndGo(text) {
  const value = String(text || '').trim();
  if (!value || !addressInput) return;
  // A menu click leaves the address bar focused; ignore a click on any other
  // chrome field so its stock paste still applies there.
  if (document.activeElement !== addressInput && addressInput.classList.contains('hidden')) return;
  isAddressContextMenuOpen = false;
  hideAddressSuggestions();
  navigateToQuery(value);
}

function showAddressInput() {
  if (isToolbarCustomizing) return;
  if (!addressInput || !addressDisplay) return;
  addressDisplay.classList.add('hidden');
  addressInput.classList.remove('hidden');
  // Editing is a state of its own: the bar keeps the focused look for the
  // moment the native dropdown can hold native focus, so typing never makes it
  // flash unhighlighted and highlighted again.
  if (addressContainer) addressContainer.classList.add('is-editing');
  // Build and load the dropdown renderer when the bar opens, not on the first
  // keystroke, so showing suggestions no longer creates a view mid-word.
  if (window.naptureAPI && typeof window.naptureAPI.onAddressBarFocused === 'function') {
    window.naptureAPI.onAddressBarFocused();
  }
  selectAllOnOpen = true;
  isSelectingAddress = true;
  addressInput.focus();
  addressInput.select();
}

// The suggestion dropdown is its own native view, so showing or resizing it can
// blur the chrome for a frame. Re-assert the editor that is being typed into —
// restoring the caret instead of selecting the whole address — so the bar keeps
// its focus ring and highlight while the list is open.
function refocusAddressInput() {
  if (!addressInput || addressInput.classList.contains('hidden')) return;
  if (document.activeElement === addressInput) return;
  addressInput.focus();
  try {
    addressInput.setSelectionRange(savedSelStart, savedSelEnd);
  } catch (e) {}
}

function hideAddressInput(force = false) {
  if (!addressInput || !addressDisplay) return;
  if (!force && isAddressSuggestionsActive && document.activeElement === addressInput) return;
  if (addressContainer) addressContainer.classList.remove('is-editing');
  selectAllOnOpen = false;
  if (addressInput.setSelectionRange) {
    try { addressInput.setSelectionRange(0, 0); } catch (e) {}
  }
  if (window.getSelection) {
    try { window.getSelection().removeAllRanges(); } catch (e) {}
  }
  addressInput.classList.add('hidden');
  addressDisplay.classList.remove('hidden');
  const activeTab = tabs.find(t => t.id === activeTabId);
  if (activeTab) {
    updateAddressBarDisplay(activeTab.url, activeTab.title);
  }
}

// ----------------------------------------------------
// UI Events & Subscriptions Setup
// ----------------------------------------------------
if (newTabBtn) {
  newTabBtn.addEventListener('click', () => {
    if (isToolbarCustomizing) return;
    createTab('napture://welcome');
  });
  newTabBtn.addEventListener('contextmenu', (e) => {
    if (isToolbarCustomizing) return;
    e.preventDefault();
    e.stopPropagation();
    openContainerPicker({ mode: 'new', url: 'napture://welcome', switchTo: true, anchor: newTabBtn });
  });
}

// Address bar autocomplete: domains are filled into the bar inline, with the
// part the user has not typed selected, and the dropdown lists every local
// domain plus the optional search-engine suggestions. Quick Site Snippets use
// the same dropdown because they are commands rather than domain completions.
const addressSuggestions = document.getElementById('address-suggestions');
const addressContainer = document.getElementById('address-container');
let addressSugIndex = -1;
let currentAddressSuggestions = [];
let addressDebounce = null;
let addressSuggestionRequest = 0;
let isAddressSuggestionsActive = false;
let inlinePrefix = '';
// Caret and selection kept while the bar is open, so a transient blur (the
// native suggestion dropdown taking focus) can hand the user's place back.
let savedSelStart = 0;
let savedSelEnd = 0;

function hideAddressSuggestions() {
  // Invalidate any in-flight lookup so a slow response cannot reopen the list.
  addressSuggestionRequest++;
  const wasActive = isAddressSuggestionsActive;
  isAddressSuggestionsActive = false;
  inlinePrefix = '';
  if (addressSuggestions) {
    addressSuggestions.innerHTML = '';
    addressSuggestions.classList.add('hidden');
  }
  addressSugIndex = -1;
  currentAddressSuggestions = [];
  if (wasActive && window.naptureAPI && window.naptureAPI.updateSuggestionsOverlay) {
    window.naptureAPI.updateSuggestionsOverlay({ suggestions: [], bounds: { x: 0, y: 0, width: 0 } });
  }
}

function clearInlineCompletion() {
  addressSuggestionRequest++;
  clearTimeout(addressDebounce);
  addressDebounce = null;
  inlinePrefix = '';
}

function canInlineComplete(value) {
  if (!value) return false;
  if (value.includes('/') || value.includes(' ') || value.includes('://')) return false;
  return !/^(about|settings|keyboard|shortcuts|welcome|start|newtab|history)$/i.test(value);
}

// The suffix stays selected so the next keystroke replaces it and Enter accepts
// it, matching the inline completion shown in the browser's own address bar.
function applyInlineCompletion(typed, suggestion) {
  if (!addressInput || typeof suggestion !== 'string') return;
  const domain = suggestion.trim();
  if (!domain || domain.length <= typed.length) return;
  if (!domain.includes('.') || /[\s/]/.test(domain) || domain.includes('://')) return;
  if (domain.slice(0, typed.length).toLowerCase() !== typed.toLowerCase()) return;
  inlinePrefix = typed;
  addressInput.value = typed + domain.slice(typed.length);
  try {
    addressInput.setSelectionRange(typed.length, addressInput.value.length);
  } catch (e) {}
  // Keep the highlighted suffix as the place to return to after a blur: the
  // next keystroke must replace the completion, not the text the user typed.
  savedSelStart = typed.length;
  savedSelEnd = addressInput.value.length;
}

function revertInlineCompletion() {
  if (!addressInput) return;
  const prefix = inlinePrefix;
  clearInlineCompletion();
  if (prefix) {
    addressInput.value = prefix;
    try { addressInput.setSelectionRange(prefix.length, prefix.length); } catch (e) {}
    savedSelStart = prefix.length;
    savedSelEnd = prefix.length;
  }
}

// Tab/ArrowRight keep the completed value and drop the selection, so a later
// Escape no longer treats it as a pending suggestion.
function acceptInlineCompletion() {
  if (!addressInput || !inlinePrefix) return;
  inlinePrefix = '';
  try {
    const end = addressInput.value.length;
    addressInput.setSelectionRange(end, end);
    savedSelStart = end;
    savedSelEnd = end;
  } catch (e) {}
}

function renderAddressSuggestions() {
  if (!addressSuggestions) return;
  if (currentAddressSuggestions.length === 0) {
    hideAddressSuggestions();
    return;
  }
  isAddressSuggestionsActive = true;
  if (window.naptureAPI && window.naptureAPI.updateSuggestionsOverlay && addressContainer) {
    const rect = addressContainer.getBoundingClientRect();
    const isLight = document.body.classList.contains('has-light-theme');
    let popupPalette = null;
    try {
      if (currentSettings.dynamicBackground && window.NaptureSitePalette) {
        const activeSuggestionTab = typeof tabs !== 'undefined' ? tabs.find(t => t.id === activeTabId) : null;
        let palette = activeSuggestionTab ? window.NaptureSitePalette.buildSitePalette(activeSuggestionTab.themeColor) : null;
        if (palette && activeSuggestionTab && isForceDarkModeActive()
          && typeof window.NaptureSitePalette.resolveDynamicBackgroundColor === 'function') {
          const forcedColor = window.NaptureSitePalette.resolveDynamicBackgroundColor(activeSuggestionTab.themeColor, true);
          if (forcedColor !== activeSuggestionTab.themeColor) {
            palette = window.NaptureSitePalette.buildSitePalette(forcedColor);
          }
        }
        popupPalette = palette ? palette.tokens : null;
      }
    } catch (e) {}
    window.naptureAPI.updateSuggestionsOverlay({
      suggestions: currentAddressSuggestions,
      // Full rect: the dropdown is a native view, and the main process needs
      // the bar's top edge as well to flip the card above it near the bottom.
      bounds: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      isLight: isLight,
      selectedIndex: addressSugIndex,
      palette: popupPalette
    });
    // The overlay can take focus as soon as it appears; take it straight back
    // so the text box never looks dehighlighted mid-word.
    requestAnimationFrame(refocusAddressInput);
  }
}

const welcomeSearch = document.getElementById('welcome-search');
if (welcomeSearch) {
  welcomeSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = welcomeSearch.value.trim();
      if (q) {
        navigateToQuery(q);
        welcomeSearch.value = '';
      }
    }
  });
}

if (addressDisplay) {
  addressDisplay.addEventListener('click', (e) => {
    if (isToolbarCustomizing) return;
    e.stopPropagation();
    showAddressInput();
  });
}

// The link bar in a collapsed vertical panel shows only a search icon in the
// chrome DOM. The expanded bar must sit above the page WebContentsView, so
// hovering the icon opens it in the native omnibar overlay instead of trying
// to expand inside the clipped chrome renderer.
let lastCollapsedLinkbarOpenAt = 0;
let linkbarOverlayOpen = false;

function isCollapsedLinkbarWidget(widget) {
  if (!widget || !widget.closest) return false;
  if (widget.closest('#sidebar') && document.body.classList.contains('sidebar-collapsed')) return true;
  return !!widget.closest('.chrome-panel--vertical.panel-collapsed');
}

// The overlay view sits above the page, so it cannot reuse the chrome DOM
// directly. Send a snapshot of the real link-bar markup (same ids, classes,
// lock/site-settings button, badges, zoom and page actions), then rebuild the
// dropdown in the existing native suggestions view.
function buildLinkbarPopupHtml(side) {
  const activeTab = (typeof tabs !== 'undefined' && Array.isArray(tabs))
    ? tabs.find((tab) => tab.id === activeTabId)
    : null;
  const url = (activeTab && activeTab.url) || (addressInput && addressInput.value) || '';
  const translated = typeof t === 'function' ? t('search_or_type_url') : '';
  const placeholder = escapeHtml(translated && translated !== 'search_or_type_url' ? translated : 'Search or type URL...');
  const lockSvg = '<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>';
  const securityHtml = securityBadge
    ? securityBadge.outerHTML
    : '<button type="button" class="address-icon" id="security-badge" aria-haspopup="menu" title="Site information" aria-label="Site information">' + lockSvg + '</button>';
  const containerBadgeHtml = containerBadgeEl ? containerBadgeEl.outerHTML : '';
  let displayHtml = addressDisplay ? addressDisplay.innerHTML : '';
  if (!displayHtml) {
    const formatted = formatUrlDisplay(url, activeTab && activeTab.title);
    displayHtml = '<span class="url-domain">' + escapeHtml(formatted.domain) + '</span>' +
      '<span class="url-name">' + escapeHtml(formatted.name) + '</span>';
  }
  const permissionHtml = permissionBadgesEl ? permissionBadgesEl.outerHTML : '';
  const zoomHtml = zoomControl ? zoomControl.outerHTML : '';
  const loadingHtml = loadingIndicator
    ? loadingIndicator.outerHTML
    : '<div id="loading-indicator" class="loading-spinner hidden"></div>';
  const pageActionsHtml = pageActionsBtn ? pageActionsBtn.outerHTML : '';
  return '<div id="address-container" data-side="' + (side === 'right' ? 'right' : 'left') + '">' +
    securityHtml +
    containerBadgeHtml +
    '<div id="address-display" class="address-display">' + displayHtml + '</div>' +
    '<input type="text" id="address-input" class="hidden" placeholder="' + placeholder + '" autocomplete="off" value="' + escapeHtml(String(url)) + '">' +
    permissionHtml +
    zoomHtml +
    loadingHtml +
    pageActionsHtml +
  '</div>';
}

function openCollapsedLinkbarPopup(widget) {
  if (isToolbarCustomizing || document.body.classList.contains('panel-edit-mode')) return;
  if (!window.naptureAPI || typeof window.naptureAPI.toggleOmnibarPopup !== 'function') return;
  const now = Date.now();
  if (now - lastCollapsedLinkbarOpenAt < 200) return;
  const container = widget.querySelector('#address-container') || widget;
  const rect = container.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return;
  const panel = widget.closest('.chrome-panel');
  const side = panel && panel.dataset.edge === 'right' ? 'right' : 'left';
  lastCollapsedLinkbarOpenAt = now;
  linkbarOverlayOpen = true;
  window.naptureAPI.toggleOmnibarPopup({
    type: 'linkbar',
    rect: { top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
    data: { html: buildLinkbarPopupHtml(side), side }
  });
}

document.addEventListener('mouseover', (event) => {
  if (isToolbarCustomizing || document.body.classList.contains('panel-edit-mode')) return;
  const target = event.target;
  const widget = target && target.closest ? target.closest('.panel-widget--urlbar') : null;
  if (!widget || !isCollapsedLinkbarWidget(widget)) return;
  openCollapsedLinkbarPopup(widget);
});

if (zoomIndicator) {
  zoomIndicator.addEventListener('click', (e) => {
    e.stopPropagation();
    if (window.naptureAPI && window.naptureAPI.zoomReset) window.naptureAPI.zoomReset();
  });
}

if (zoomControl) {
  // A wheel notch over the small zoom hotspot steps the page zoom. The handler
  // sits on the hotspot itself, so scrolling anywhere else in the chrome stays
  // untouched, and it works while the badge is hidden at 100%.
  zoomControl.addEventListener('wheel', (e) => {
    if (isToolbarCustomizing || !e.deltaY) return;
    e.preventDefault();
    e.stopPropagation();
    const index = zoomStepIndex(activeZoomPercent);
    const nextIndex = Math.max(0, Math.min(ZOOM_STEP_LEVELS.length - 1, index + (e.deltaY < 0 ? 1 : -1)));
    const next = ZOOM_STEP_LEVELS[nextIndex];
    if (next === activeZoomPercent) return;
    if (window.naptureAPI && window.naptureAPI.zoomTo) window.naptureAPI.zoomTo(next);
    // Update optimistically; the main process confirms with zoom-changed.
    updateZoomIndicator(next);
  }, { passive: false });
}

if (addressContainer) {
  // Clicking the bar itself (including the search icon it shows in a
  // collapsed vertical panel) opens the address input just like the display.
  addressContainer.addEventListener('click', (e) => {
    if (isToolbarCustomizing) return;
    const urlbarWidget = addressContainer.closest ? addressContainer.closest('.panel-widget--urlbar') : null;
    if (urlbarWidget && isCollapsedLinkbarWidget(urlbarWidget)) return;
    if (e.target && e.target.closest && e.target.closest('button, #address-input, #address-suggestions')) return;
    if (addressInput && !addressInput.classList.contains('hidden')) return;
    e.stopPropagation();
    showAddressInput();
  });

  // Middle-click paste: load the clipboard straight from the address bar
  // instead of making the user paste, then press Enter.
  addressContainer.addEventListener('auxclick', (e) => {
    if (e.button !== 1 || isToolbarCustomizing) return;
    if (e.target && e.target.closest && e.target.closest('button')) return;
    if (!window.naptureAPI || typeof window.naptureAPI.readClipboardText !== 'function') return;
    e.preventDefault();
    window.naptureAPI.readClipboardText().then((text) => {
      const value = String(text || '').trim();
      if (!value) return;
      hideAddressSuggestions();
      navigateToQuery(value);
    }).catch(() => {});
  });
}

if (addressInput && addressSuggestions) {
  addressInput.addEventListener('input', (event) => {
    clearTimeout(addressDebounce);
    const inputType = event && typeof event.inputType === 'string' ? event.inputType : '';
    const typed = addressInput.value;
    const val = typed.trim();

    // Quick Site Snippets keep the command list; they are not domains.
    if (val.charAt(0) === '.') {
      const snippetMatches = getSnippetSuggestions(val);
      if (snippetMatches.length > 0) {
        addressSuggestionRequest++;
        inlinePrefix = '';
        currentAddressSuggestions = snippetMatches;
        addressSugIndex = -1;
        renderAddressSuggestions();
        return;
      }
    }

    // A newer keystroke invalidates any in-flight lookup, but the visible list
    // keeps its rows until the fresh results arrive. Hiding and re-showing the
    // native overlay on every key press made it take focus back from the bar in
    // the middle of a word. The pending inline prefix is dropped here so Escape
    // cannot revert to text the user has already typed past.
    addressSuggestionRequest++;
    inlinePrefix = '';

    // Domain completion follows inlineAutocomplete; the visible list follows
    // the Search Engine Suggestions setting. Either one alone is enough to ask
    // for suggestions, and Quick Site Snippets above never reach this point.
    const inlineEnabled = !currentSettings || currentSettings.inlineAutocomplete !== false;
    const listEnabled = !!(currentSettings && currentSettings.addressSuggestions);
    if (!inlineEnabled && !listEnabled) {
      return;
    }

    // Paths, schemes and internal pages are left exactly as typed. Spaces are
    // allowed because search queries and engine suggestions contain them.
    if (!val || val.includes('://') || val.includes('/') || /^[a-z][a-z0-9+.-]*:/i.test(val) ||
        /^(about|settings|keyboard|shortcuts|welcome|start|newtab|history)$/i.test(val) ||
        inputType.startsWith('delete') || (event && event.isComposing)) {
      return;
    }
    const canCompleteInline = inlineEnabled && canInlineComplete(val);

    closeAllPopups('address-suggestions');

    const requestId = addressSuggestionRequest;
    addressDebounce = setTimeout(() => {
      if (!window.naptureAPI || !window.naptureAPI.getSuggestions) return;
      window.naptureAPI.getSuggestions(val)
        .then(data => {
          // A newer keystroke, a hidden list, or an edited value always wins.
          if (requestId !== addressSuggestionRequest) return;
          if (!addressInput || document.activeElement !== addressInput) return;
          if (addressInput.value !== typed) return;
          const list = data && Array.isArray(data[1])
            ? data[1].filter(item => typeof item === 'string' && item.trim())
            : [];
          currentAddressSuggestions = list;
          addressSugIndex = -1;
          if (list.length > 0) {
            renderAddressSuggestions();
          } else {
            hideAddressSuggestions();
          }
          // Only a bare domain can be appended inline, and local domains are
          // always ranked first, so the first entry is the completion to use.
          if (canCompleteInline) applyInlineCompletion(typed, list[0]);
        })
        .catch(() => {});
    }, 60);
  });

  addressInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && inlinePrefix) {
      e.preventDefault();
      revertInlineCompletion();
      return;
    }
    if (inlinePrefix && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'Tab' || e.key === 'ArrowRight')) {
      e.preventDefault();
      acceptInlineCompletion();
      return;
    }
    if (isAddressSuggestionsActive) {
      if (e.key === 'ArrowDown') {
        if (currentAddressSuggestions.length > 0) {
          e.preventDefault();
          addressSugIndex = (addressSugIndex + 1) % currentAddressSuggestions.length;
          addressInput.value = currentAddressSuggestions[addressSugIndex];
          renderAddressSuggestions();
          return;
        }
      } else if (e.key === 'ArrowUp') {
        if (currentAddressSuggestions.length > 0) {
          e.preventDefault();
          addressSugIndex = (addressSugIndex - 1 + currentAddressSuggestions.length) % currentAddressSuggestions.length;
          addressInput.value = currentAddressSuggestions[addressSugIndex];
          renderAddressSuggestions();
          return;
        }
      } else if (e.key === 'Escape') {
        hideAddressSuggestions();
        return;
      }
    }

  });

  function saveInputSelection() {
    if (addressInput && document.activeElement === addressInput) {
      try {
        savedSelStart = addressInput.selectionStart;
        savedSelEnd = addressInput.selectionEnd;
      } catch (e) {}
    }
  }

  addressInput.addEventListener('keydown', saveInputSelection);
  addressInput.addEventListener('keyup', saveInputSelection);
  addressInput.addEventListener('input', saveInputSelection);
  addressInput.addEventListener('click', saveInputSelection);

  addressInput.addEventListener('focus', () => {
    // Selecting the whole address is only right when the bar is being opened.
    // Doing it on every focus meant each transient blur (the suggestion
    // overlay taking focus) wiped the text the user was typing.
    const selectAll = selectAllOnOpen;
    selectAllOnOpen = false;
    if (selectAll) {
      isSelectingAddress = true;
      clearInlineCompletion();
    }
    requestAnimationFrame(() => {
      if (!addressInput || document.activeElement !== addressInput) return;
      if (selectAll) {
        try { addressInput.select(); } catch (e) {}
      }
      saveInputSelection();
    });
  });

  addressInput.addEventListener('mouseup', (e) => {
    if (isSelectingAddress) {
      e.preventDefault();
      isSelectingAddress = false;
    }
    saveInputSelection();
  });

  addressInput.addEventListener('blur', () => {
    if (isAddressContextMenuOpen) return;
    requestAnimationFrame(() => {
      if (!addressInput || document.activeElement === addressInput) return;
      // An outside click already closed the bar: leave it closed instead of
      // pulling focus back into a hidden field.
      if (addressInput.classList.contains('hidden')) return;
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement) {
        // A real control (tab, menu row, other field) took focus on purpose.
        isSelectingAddress = false;
        setTimeout(() => {
          if (document.activeElement === addressInput) return;
          if (isAddressSuggestionsActive) return;
          clearInlineCompletion();
          hideAddressInput();
        }, 100);
        return;
      }
      // The suggestion/menu overlay is a separate native view; while it holds
      // focus the bar must neither collapse nor select its whole address, or
      // the next keystroke would replace everything the user typed.
      refocusAddressInput();
    });
  });

  window.addEventListener('blur', () => {
    isSelectingAddress = false;
    if (isAddressContextMenuOpen) return;
    if (!isAddressSuggestionsActive) {
      clearInlineCompletion();
      hideAddressInput();
    }
  });

  if (window.naptureAPI && window.naptureAPI.onContextMenuClosed) {
    window.naptureAPI.onContextMenuClosed(() => {
      isAddressContextMenuOpen = false;
    });
  }

  document.addEventListener('click', (e) => {
    if (addressContainer && !addressContainer.contains(e.target)) {
      isAddressContextMenuOpen = false;
      hideAddressSuggestions();
      clearInlineCompletion();
      hideAddressInput(true);
    }
  });
}

if (addressInput) {
  addressInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      hideAddressSuggestions();
      handleAddressSubmit();
      addressInput.blur();
    }
  });
}

if (backBtn) backBtn.addEventListener('click', () => {
  if (isToolbarCustomizing) return;
  window.naptureAPI && window.naptureAPI.goBack && window.naptureAPI.goBack();
});
if (forwardBtn) forwardBtn.addEventListener('click', () => {
  if (isToolbarCustomizing) return;
  window.naptureAPI && window.naptureAPI.goForward && window.naptureAPI.goForward();
});
if (reloadBtn) reloadBtn.addEventListener('click', () => {
  if (isToolbarCustomizing) return;
  window.naptureAPI && window.naptureAPI.reload && window.naptureAPI.reload();
});
if (homeBtn) {
  homeBtn.addEventListener('click', () => {
    if (isToolbarCustomizing) return;
    const targetUrl = (currentSettings && currentSettings.homeUrl) || 'napture://welcome';
    const activeTab = tabs.find(t => t.id === activeTabId);
    if (activeTab) {
      activeTab.url = targetUrl;
      activeTab.securityState = '';
      if (isWelcomeUrl(targetUrl)) {
        activeTab.favicon = null;
        activeTab.title = 'New Tab';
      }
      if (window.naptureAPI && window.naptureAPI.navigate) window.naptureAPI.navigate(targetUrl);
      updateHeaderVisibility(targetUrl);
      updateSecurityIcon(targetUrl, '');
      updateAddressBarDisplay(targetUrl, activeTab.title);
      renderTabs();
    }
  });
}

// Custom Frameless Window control click listeners
if (winMinimize) {
  winMinimize.addEventListener('click', () => {
    if (isToolbarCustomizing) return;
    if (window.naptureAPI && window.naptureAPI.windowMinimize) window.naptureAPI.windowMinimize();
  });
}

if (winMaximize) {
  winMaximize.addEventListener('click', () => {
    if (isToolbarCustomizing) return;
    if (window.naptureAPI && window.naptureAPI.windowMaximize) window.naptureAPI.windowMaximize();
  });
}

if (winClose) {
  winClose.addEventListener('click', () => {
    if (isToolbarCustomizing) return;
    if (window.naptureAPI && window.naptureAPI.windowClose) window.naptureAPI.windowClose();
  });
}

// Subscribe to Main Process IPC updates

const tabLoadingWatchdogs = new Map();

window.naptureAPI.onTabLoadingState(({ tabId, isLoading }) => {
  const tab = tabs.find(t => t.id === tabId);
  // The active tab drives the reload spinner. Update it even when the tab object
  // is not in this window's list yet, so a stop can never be dropped and leave
  // the icon spinning forever.
  if (!tab && tabId === activeTabId) {
    updatePageLoadingState(Boolean(isLoading));
  }
  if (tab) {
    tab.isLoading = isLoading;
    // A new document replaces the old one, so any reader view (and the
    // article it was built from) is gone until the page reports back.
    if (isLoading) {
      tab.readerModeAvailable = false;
      tab.readerModeActive = false;
    }

    if (tabLoadingWatchdogs.has(tabId)) {
      clearTimeout(tabLoadingWatchdogs.get(tabId));
      tabLoadingWatchdogs.delete(tabId);
    }

    if (isLoading) {
      // Safety watchdog: auto-clear loading state after 10s if backend is delayed
      tabLoadingWatchdogs.set(tabId, setTimeout(() => {
        tab.isLoading = false;
        tabLoadingWatchdogs.delete(tabId);
        refreshTabIconRow(tab);
        if (tabId === activeTabId) {
          updatePageLoadingState(false);
        }
      }, 10000));
    }

    // Bolt: Surgical DOM update to avoid full re-render
    refreshTabIconRow(tab);

    if (tabId === activeTabId) {
      updatePageLoadingState(isLoading);
      if (isLoading && !isWelcomeUrl(tab.url)) {
        updateHeaderVisibility(tab.url);
      }
    }
  }
});

window.naptureAPI.onTabNavigated(({ tabId, url, title, canGoBack, canGoForward, zoomPercent, securityState }) => {
  const tab = tabs.find(t => t.id === tabId);
  const pinnedSite = tab ? (pinnedSites.find(p => p.tabId === tabId) || null) : null;
  // Drift is what shows the "return to pinned page" control. Capture it
  // before the URL update so an unchanged navigation can skip the rebuild.
  const wasPinnedSiteDrifted = pinnedSite ? isPinnedSiteDrifted(pinnedSite) : false;
  const incomingUrl = unwrapErrorPageUrl(url);
  if (tab) {
    if (incomingUrl && incomingUrl !== 'about:blank' && !isExplicitWelcomeUrl(incomingUrl)) {
      tab.url = incomingUrl;
    } else if (incomingUrl && isExplicitWelcomeUrl(incomingUrl)) {
      tab.url = incomingUrl;
    } else if (!tab.url) {
      tab.url = 'napture://welcome';
    }

    if (isWelcomeUrl(tab.url)) {
      tab.favicon = null;
      tab.themeColor = null;
    }
    // Only update title if provided and not reverting to 'New Tab' when we already have a real title
    if (title && (title !== 'New Tab' || !tab.title || tab.title === 'New Tab')) {
      tab.title = title;
    }
    if (canGoBack !== undefined) tab.canGoBack = canGoBack;
    if (canGoForward !== undefined) tab.canGoForward = canGoForward;
    tab.securityState = securityState || getErrorSecurityState(url) || '';

    // Bolt: Surgical DOM update to avoid full re-render
    const tabEl = tabsContainer ? tabsContainer.querySelector(`.tab[data-tab-id="${tabId}"]`) : null;
    if (tabEl && !isWelcomeUrl(tab.url)) {
      const titleEl = tabEl.querySelector('.tab-title');
      if (titleEl && tab.title) titleEl.textContent = tab.title;
      tabEl.title = getTabTooltip(tab);
      tabEl.setAttribute('aria-label', getTabAriaLabel(tab));
    } else if (tabEl || isTabInStrip(tab)) {
      // A row exists but the tab became the new-tab page (remove it), or the
      // tab belongs in the strip and has no row yet. Switching to a pinned,
      // bookmarked or new-tab page must not rebuild the other rows.
      renderTabs();
    }

    if (tabId === activeTabId) {
      if (document.activeElement !== addressInput) {
        updateAddressBarDisplay(tab.url, tab.title);
      }
      updateSecurityIcon(tab.url, tab.securityState);
      updateNavButtons(tab.canGoBack, tab.canGoForward);
      if (typeof zoomPercent === 'number') updateZoomIndicator(zoomPercent);
      updateHeaderVisibility(tab.url);
      applyTintForTab(tab);
    }

    // A pinned tab that navigated away gains the return control; one back on
    // its pinned page loses it. Main re-sends tab-navigated on every switch,
    // so rebuilding unconditionally re-created every pinned favicon and made
    // the pinned area flash (issue #129): only rebuild on a real change.
    if (pinnedSite && isPinnedSiteDrifted(pinnedSite) !== wasPinnedSiteDrifted) {
      renderPinnedSites();
    }
    if (typeof window.updateBookmarkDriftButtons === 'function') {
      window.updateBookmarkDriftButtons();
    }

    scheduleSessionSave();
  }
});

if (window.naptureAPI && typeof window.naptureAPI.onZoomChanged === 'function') {
  window.naptureAPI.onZoomChanged(({ tabId, percent }) => {
    if (tabId && tabId !== activeTabId) return;
    updateZoomIndicator(percent);
  });
}

if (window.naptureAPI && typeof window.naptureAPI.onPasteAndGo === 'function') {
  window.naptureAPI.onPasteAndGo((text) => {
    handlePasteAndGo(text);
  });
}

// Reader Mode availability for a page, decided by the main process after each
// load (issue #107). The menu is rebuilt on open, so the entry reflects this.
if (typeof window.naptureAPI.onReaderModeState === 'function') {
  window.naptureAPI.onReaderModeState((data) => {
    if (!data || !data.tabId) return;
    const tab = tabs.find(t => t.id === data.tabId);
    if (!tab) return;
    tab.readerModeAvailable = !!data.available;
    tab.readerModeActive = !!data.active;
  });
}

window.naptureAPI.onTabTitleUpdated(({ tabId, title }) => {
  const tab = tabs.find(t => t.id === tabId);
  if (!tab) return;

  const nextTitle = (title && (title !== 'New Tab' || !tab.title || tab.title === 'New Tab'))
    ? title
    : tab.title;

  // Surgical DOM update to avoid a full re-render. Sites that rewrite their
  // title on a timer would otherwise touch the tab row and rewrite the whole
  // session on every tick, even when the text did not change.
  const tabEl = tabsContainer ? tabsContainer.querySelector(`.tab[data-tab-id="${tabId}"]`) : null;
  if (tabEl && nextTitle === tab.title) return;

  tab.title = nextTitle;

  if (tabEl) {
    const titleEl = tabEl.querySelector('.tab-title');
    if (titleEl && tab.title) titleEl.textContent = tab.title;
    tabEl.title = getTabTooltip(tab);
    tabEl.setAttribute('aria-label', getTabAriaLabel(tab));
  } else if (isTabInStrip(tab)) {
    renderTabs();
  }

  if (tabId === activeTabId && document.activeElement !== addressInput) {
    updateAddressBarDisplay(tab.url, tab.title);
  }

  scheduleSessionSave();
});

window.naptureAPI.onTabSlept(({ tabId, url, title }) => {
  const tab = tabs.find(t => t.id === tabId);
  // A race can deliver the notification after the user has already activated
  // the tab; never show a sleeping indicator on the active tab.
  if (!tab || tabId === activeTabId) return;

  tab.isSleeping = true;
  const sleepUrl = unwrapErrorPageUrl(url);
  if (sleepUrl && sleepUrl !== 'about:blank') tab.url = sleepUrl;
  if (title) tab.title = title;

  if (!updateTabSleepState(tab) && isTabInStrip(tab)) {
    renderTabs();
  }
  scheduleSessionSave();
});

window.naptureAPI.onTabFaviconUpdated(({ tabId, favicon }) => {
  const tab = tabs.find(t => t.id === tabId);
  const tabChanged = !tab || tab.favicon !== favicon;
  if (tab && tabChanged) {
    tab.favicon = favicon;

    // Bolt: Surgical DOM update to avoid full re-render
    refreshTabIconRow(tab);
  }

  // A repeated favicon for the same tab carries no new change. Ignore it so a
  // page that still reports its old icon cannot revert a newer synced favicon
  // (and bounce it back to the other computer).
  if (tab && !tabChanged) return;

  const pageUrl = tab && typeof tab.url === 'string' ? tab.url : '';
  const nextFavicon = favicon || null;

  // Update every pin that points at this page, even when its saved tabId is
  // empty or belongs to another tab. Only persist a real change.
  let pinnedChanged = false;
  pinnedSites.forEach(p => {
    if (!pinnedMatchesTab(p, tabId, pageUrl)) return;
    if ((p.favicon || null) === nextFavicon) return;
    p.favicon = nextFavicon;
    pinnedChanged = true;
  });
  if (pinnedChanged) {
    savePinnedSites();
    updatePinnedSiteFavicon(tabId, pageUrl);
  }

  if (window.customBookmarks && typeof window.updateBookmarkFavicon === 'function') {
    window.updateBookmarkFavicon(tabId, favicon, pageUrl);
  }
});

window.naptureAPI.onOpenUrlInNewTab(({ url, containerId }) => {
  createTab(url, true, null, false, false, containerId);
});

// The tour demonstrates napture.xyz in a real tab. When the tour is finished,
// close that demo tab and leave the user on their previous page (or welcome if
// it was the only tab).
if (window.naptureAPI && typeof window.naptureAPI.onTourCloseSite === 'function') {
  window.naptureAPI.onTourCloseSite(() => {
    const siteTabs = tabs.filter((tab) => {
      try {
        const parsed = new URL(tab.url);
        return parsed.protocol === 'https:'
          && (parsed.hostname === 'napture.xyz' || parsed.hostname === 'www.napture.xyz');
      } catch (e) {
        return false;
      }
    });
    siteTabs.forEach((tab) => closeTab(tab.id));
  });
}

// A container was deleted while its tabs were open. Remove those tabs from the
// strip without echoing another close IPC back to the main process.
if (window.naptureAPI && typeof window.naptureAPI.onRemoveTab === 'function') {
  window.naptureAPI.onRemoveTab((tabId) => {
    const index = tabs.findIndex((tab) => tab.id === tabId);
    if (index === -1) return;
    const wasActive = activeTabId === tabId;
    tabs.splice(index, 1);
    if (wasActive) {
      if (tabs.length > 0) {
        switchTab(tabs[Math.min(index, tabs.length - 1)].id);
      } else {
        createTab('napture://welcome');
      }
    } else {
      renderTabs();
    }
  });
}

// The native view resize and the window resize both land in the same frame;
// measuring the toolbar twice per frame doubles the layout work during a drag.
let toolbarVisibilityFrame = null;
function scheduleToolbarVisibilityCheck() {
  if (toolbarVisibilityFrame !== null) return;
  toolbarVisibilityFrame = requestAnimationFrame(() => {
    toolbarVisibilityFrame = null;
    if (typeof ensureToolbarVisibility === 'function') ensureToolbarVisibility();
  });
}

window.naptureAPI.onTriggerResize(() => {
  sendViewResize();
  scheduleToolbarVisibilityCheck();
});

window.addEventListener('resize', () => {
  scheduleToolbarVisibilityCheck();
  // The dropdown is a native view positioned from the bar's rect, so a layout
  // change that moves the bar has to be re-measured while it is open.
  if (isAddressSuggestionsActive) requestAnimationFrame(renderAddressSuggestions);
});

window.naptureAPI.onWindowMaximizeState((isMaximized) => {
  if (isMaximized) {
    maximizeIcon.classList.add('hidden');
    restoreIcon.classList.remove('hidden');
  } else {
    maximizeIcon.classList.remove('hidden');
    restoreIcon.classList.add('hidden');
  }
});

if (window.naptureAPI && typeof window.naptureAPI.onPageColorPicked === 'function') {
  window.naptureAPI.onPageColorPicked((data) => {
    if (!data || !data.url || !data.color) return;
    const api = window.NaptureCustomBackgroundRules;
    if (!api) return;
    const domain = api.normalizeDomain(data.url);
    const color = api.normalizeColor(data.color);
    if (!domain || !color) return;

    const rules = readCustomBackgroundRules();
    setCustomBackgroundRules(api.upsertRule(rules, {
      domain,
      color,
      includeSubdomains: !!data.includeSubdomains
    }));

    // A freshly picked color is meant to be seen, so re-enable the master toggle
    // when it was switched off from this same menu.
    if (currentSettings.dynamicBackground === false) {
      currentSettings.dynamicBackground = true;
      if (window.naptureAPI && window.naptureAPI.saveSetting) {
        window.naptureAPI.saveSetting('dynamicBackground', true);
      }
      applySettingsToUI();
    }
  });
}

window.naptureAPI.onThemeColorUpdated(({ tabId, color }) => {
  const tab = tabs.find(t => t.id === tabId);
  if (!tab) return;
  // Internal pages paint the material canvas. A late tone from a page that was
  // open in the same container must not tint the new-tab or system screen.
  if (isWelcomeUrl(tab.url) || isInternalUrl(tab.url)) {
    tab.themeColor = null;
    if (tabId === activeTabId) applyTintForTab(tab);
    return;
  }
  tab.themeColor = color;
  if (tabId === activeTabId) {
    applyTintForTab(tab);
  }
});

// A compositor failure detected by the main process turns the material off at
// runtime; re-render the current tone as a solid colour so the window never
// stays transparent without a blur behind it.
if (window.naptureAPI && typeof window.naptureAPI.onWindowMaterialChanged === 'function') {
  window.naptureAPI.onWindowMaterialChanged((data) => {
    const enabled = !!(data && data.enabled);
    if (enabled === windowMaterialEnabled) return;
    windowMaterialEnabled = enabled;
    lastAppliedThemeKey = null;
    applyTintForTab(tabs.find((tab) => tab.id === activeTabId));
  });
}

if (window.naptureAPI && window.naptureAPI.onSuggestionSelected) {
  window.naptureAPI.onSuggestionSelected((sug) => {
    if (addressInput) {
      addressInput.value = sug;
      hideAddressSuggestions();
      if (linkbarOverlayOpen) {
        linkbarOverlayOpen = false;
        if (window.naptureAPI.updateSuggestionsOverlay) {
          window.naptureAPI.updateSuggestionsOverlay({ suggestions: [], bounds: { x: 0, y: 0, width: 0 } });
        }
        if (window.naptureAPI.hideOmnibarPopup) window.naptureAPI.hideOmnibarPopup();
      }
      handleAddressSubmit();
    }
  });
}

function handleShortcutAction(action, data) {
  if (isToolbarCustomizing) {
    const blockedActions = [
      'new-tab', 'open-history', 'close-tab', 'reopen-tab',
      'focus-location', 'reload', 'force-reload', 'next-tab',
      'prev-tab', 'switch-tab-index', 'go-back', 'go-forward'
    ];
    if (blockedActions.includes(action)) return;
  }
  switch (action) {
    case 'new-tab':
      createTab('napture://welcome');
      break;
    case 'open-history':
      openInternalPage('napture://history', 'History');
      break;
    case 'close-tab':
      if (activeTabId) closeTab(activeTabId);
      break;
    case 'reopen-tab':
      if (closedTabsHistory.length > 0) {
        const last = closedTabsHistory.pop();
        createTab(last.url, true, null, false, false, last.containerId);
      }
      break;
    case 'focus-location':
      if (addressInput) {
        addressInput.focus();
        addressInput.select();
      }
      break;
    case 'reload':
      if (activeTabId && window.naptureAPI && window.naptureAPI.reload) window.naptureAPI.reload();
      break;
    case 'force-reload':
      if (activeTabId && window.naptureAPI && window.naptureAPI.reload) window.naptureAPI.reload();
      break;
    case 'next-tab': {
      if (tabs.length > 1) {
        const currentIndex = tabs.findIndex(t => t.id === activeTabId);
        const nextIndex = (currentIndex + 1) % tabs.length;
        switchTab(tabs[nextIndex].id);
      }
      break;
    }
    case 'prev-tab': {
      if (tabs.length > 1) {
        const currentIndex = tabs.findIndex(t => t.id === activeTabId);
        const prevIndex = (currentIndex - 1 + tabs.length) % tabs.length;
        switchTab(tabs[prevIndex].id);
      }
      break;
    }
    case 'switch-tab-index': {
      if (tabs.length === 0) break;
      if (data === -1) {
        switchTab(tabs[tabs.length - 1].id);
      } else if (data >= 0 && data < tabs.length) {
        switchTab(tabs[data].id);
      }
      break;
    }
    case 'go-back':
      if (window.naptureAPI && window.naptureAPI.goBack) window.naptureAPI.goBack();
      break;
    case 'go-forward':
      if (window.naptureAPI && window.naptureAPI.goForward) window.naptureAPI.goForward();
      break;
    case 'zoom-in':
      if (window.naptureAPI && window.naptureAPI.zoomIn) window.naptureAPI.zoomIn();
      break;
    case 'zoom-out':
      if (window.naptureAPI && window.naptureAPI.zoomOut) window.naptureAPI.zoomOut();
      break;
    case 'zoom-reset':
      if (window.naptureAPI && window.naptureAPI.zoomReset) window.naptureAPI.zoomReset();
      break;
  }
}

if (window.naptureAPI && window.naptureAPI.onShortcutAction) {
  window.naptureAPI.onShortcutAction((action, data) => {
    handleShortcutAction(action, data);
  });
}

// Main Napture Dropdown Menu Handlers
const brandMenuBtn = document.getElementById('brand-menu-btn');
const naptureMainMenu = document.getElementById('napture-main-menu');
const menuItemNewTab = document.getElementById('menu-item-new-tab');
const menuItemNewContainerTab = document.getElementById('menu-item-new-container-tab');
const menuItemHistory = document.getElementById('menu-item-history');
const menuItemDownloads = document.getElementById('menu-item-downloads');
const menuItemEditLayout = document.getElementById('menu-item-edit-layout');
const menuItemAbout = document.getElementById('menu-item-about');
const menuItemSettings = document.getElementById('menu-item-settings');
const menuItemShortcuts = document.getElementById('menu-item-shortcuts');
let naptureMenuOpen = false;

function getNaptureMenuIcon(id) {
  const item = document.getElementById(id);
  const icon = item && item.querySelector('svg');
  return icon ? icon.outerHTML : '';
}

function buildNaptureMenuItems() {
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const currentContainerId = normalizeContainerId(activeTab && activeTab.containerId);
  const choices = typeof window.getContainerChoices === 'function'
    ? window.getContainerChoices()
    : [{ id: DEFAULT_CONTAINER_ID, name: t('no_container'), color: null }];

  const containerSubmenu = (Array.isArray(choices) ? choices : []).map((container) => {
    const id = normalizeContainerId(container.id);
    const color = String(container.color || 'transparent').replace(/"/g, '&quot;');
    return {
      label: container.name || (id === DEFAULT_CONTAINER_ID ? t('no_container') : id),
      icon: id === DEFAULT_CONTAINER_ID
        ? '<span class="container-swatch is-none"></span>'
        : `<span class="container-swatch" style="background:${color}"></span>`,
      accelerator: id === currentContainerId ? t('current') : '',
      action: 'napture-menu-container-new-tab',
      payload: { containerId: id }
    };
  });
  containerSubmenu.push({ type: 'separator' });
  containerSubmenu.push({ label: t('manage_containers'), action: 'napture-menu-manage-containers' });

  return [
    { label: t('new_tab'), icon: getNaptureMenuIcon('menu-item-new-tab'), action: 'napture-menu-new-tab' },
    { label: t('new_container_tab'), icon: getNaptureMenuIcon('menu-item-new-container-tab'), submenu: containerSubmenu },
    { label: t('history'), icon: getNaptureMenuIcon('menu-item-history'), action: 'napture-menu-history' },
    { label: t('nav_downloads'), icon: getNaptureMenuIcon('menu-item-downloads'), action: 'napture-menu-downloads' },
    { label: t('edit_layout'), icon: getNaptureMenuIcon('menu-item-edit-layout'), action: 'napture-menu-edit-layout' },
    { type: 'separator' },
    { label: t('settings'), icon: getNaptureMenuIcon('menu-item-settings'), action: 'napture-menu-settings' },
    { label: t('shortcuts'), icon: getNaptureMenuIcon('menu-item-shortcuts'), action: 'napture-menu-shortcuts' },
    { type: 'separator' },
    { label: t('about_napture'), icon: getNaptureMenuIcon('menu-item-about'), action: 'napture-menu-about' }
  ];
}


function closeNewContainerTabFlyout() {
  if (!newContainerFlyoutOpen) return;
  newContainerFlyoutOpen = false;
  containerPickerOverlayActive = false;
  if (window.naptureAPI && window.naptureAPI.hideOmnibarPopup) {
    window.naptureAPI.hideOmnibarPopup();
  }
}

function openNewContainerTabFlyout() {
  if (!menuItemNewContainerTab) return;

  const rect = menuItemNewContainerTab.getBoundingClientRect();
  const canUseOverlay = !!(window.naptureAPI && typeof window.naptureAPI.toggleOmnibarPopup === 'function');
  if (!canUseOverlay || !rect) {
    // Plain-browser fallback: the DOM picker is still available without the
    // native overlay, even though the page view can cover it.
    openContainerPicker({
      mode: 'new',
      url: 'napture://welcome',
      switchTo: true,
      anchor: menuItemNewContainerTab
    });
    return;
  }

  // Hovering the row repeatedly, or moving back onto it, must not toggle the
  // flyout shut. Another row or a menu dismissal closes it explicitly.
  if (newContainerFlyoutOpen) return;

  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  containerPickerState = {
    anchor: menuItemNewContainerTab,
    url: 'napture://welcome',
    switchTo: true,
    closeTabId: null,
    mode: 'new',
    siteUrl: ''
  };
  containerPickerOverlayActive = true;
  if (containerPicker) containerPicker.classList.add('hidden');
  // Keep the Napture menu open; the overlay is the container submenu and sits
  // beside it, above the native page view.
  window.naptureAPI.toggleOmnibarPopup({
    type: 'containers',
    rect: {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right
    },
    data: {
      mode: 'new',
      currentId: normalizeContainerId(activeTab && activeTab.containerId),
      assignedId: null,
      containers: containerList.map((container) => ({
        id: container.id,
        name: container.name,
        color: container.color
      }))
    }
  });
  newContainerFlyoutOpen = true;
}

function resetNaptureMainMenuPosition() {
  if (!naptureMainMenu) return;
  naptureMainMenu.classList.remove('is-context-menu');
  naptureMainMenu.style.left = '';
  naptureMainMenu.style.top = '';
  naptureMainMenu.style.maxHeight = '';
}

// The brand mark can be docked in any panel. In a top or bottom bar the menu
// should hang off the bar itself: below a top bar, above a bottom bar. Other
// panels keep the usual pointer/native placement.
function brandMenuPanelPlacement() {
  if (!brandMenuBtn || typeof brandMenuBtn.getBoundingClientRect !== 'function') return null;
  if (typeof brandMenuBtn.closest !== 'function') return null;
  const panelEl = brandMenuBtn.closest('.chrome-panel');
  if (!panelEl || typeof panelEl.getBoundingClientRect !== 'function') return null;
  const edge = panelEl.dataset ? panelEl.dataset.edge : '';
  if (edge !== 'top' && edge !== 'bottom') return null;
  const brandRect = brandMenuBtn.getBoundingClientRect();
  const panelRect = panelEl.getBoundingClientRect();
  // An unmeasured panel (hidden, or a test DOM) cannot anchor anything; fall
  // back to the pointer so the menu still opens where it was clicked.
  if (!(panelRect.width > 0 && panelRect.height > 0)) return null;
  return {
    x: Math.round(brandRect.left),
    placement: edge === 'bottom' ? 'above' : 'below',
    anchor: {
      top: panelRect.top,
      bottom: panelRect.bottom,
      left: panelRect.left,
      right: panelRect.right
    }
  };
}

function openNaptureMainMenu(options = {}) {
  if (!naptureMainMenu) return;

  if (window.naptureAPI && typeof window.naptureAPI.showTabContextMenu === 'function') {
    if (options.toggle && naptureMenuOpen) {
      naptureMenuOpen = false;
      if (window.naptureAPI.contextMenuAction) window.naptureAPI.contextMenuAction(-1);
      return;
    }

    naptureMenuOpen = false;
    hidePanel(naptureMainMenu);
    closeAllPopups(naptureMainMenu);
    let x = Number.isFinite(options.x) ? options.x : null;
    let y = Number.isFinite(options.y) ? options.y : null;
    if (x === null || y === null) {
      const anchor = (brandMenuBtn && brandMenuBtn.getBoundingClientRect)
        ? brandMenuBtn.getBoundingClientRect()
        : { left: 8, bottom: 44 };
      x = x === null ? anchor.left : x;
      y = y === null ? anchor.bottom : y;
    }
    const coords = { x, y };
    if ((options.placement === 'above' || options.placement === 'below') && options.anchor) {
      coords.placement = options.placement;
      coords.anchor = options.anchor;
    }
    window.naptureAPI.showTabContextMenu(buildNaptureMenuItems(), coords);
    naptureMenuOpen = true;
    return;
  }

  closeAllPopups(naptureMainMenu);
  resetNaptureMainMenuPosition();
  showPanel(naptureMainMenu);

  // The dropdown is sized from the expanded sidebar width. In the collapsed
  // rail, open it as a floating menu beside the mark so it stays readable
  // instead of being squeezed into the 52px rail.
  let x = Number.isFinite(options.x) ? options.x : null;
  let y = Number.isFinite(options.y) ? options.y : null;
  const placement = (options.placement === 'above' || options.placement === 'below') && options.anchor
    ? options.placement
    : null;
  const menuAnchor = placement ? options.anchor : null;
  if (sidebarCollapsed && (x === null || y === null) && brandMenuBtn && brandMenuBtn.getBoundingClientRect) {
    const rect = brandMenuBtn.getBoundingClientRect();
    x = x === null ? rect.left : x;
    y = y === null ? rect.bottom : y;
  }

  if (x !== null && y !== null) {
    naptureMainMenu.classList.add('is-context-menu');
    const sidebarWidth = Math.max(getChromeSidebarWidth(), currentSidebarWidth);
    const menuWidth = naptureMainMenu.offsetWidth || 216;
    const menuHeight = naptureMainMenu.offsetHeight || 320;
    const maxLeft = Math.max(8, sidebarWidth - menuWidth - 8);
    const left = Math.max(8, Math.min(x, maxLeft));
    let top;
    if (placement === 'above' && menuAnchor) {
      top = Math.round(menuAnchor.top - menuHeight - 8);
    } else if (placement === 'below' && menuAnchor) {
      top = Math.round(menuAnchor.bottom + 8);
    } else {
      top = Math.max(8, Math.min(y, window.innerHeight - menuHeight - 8));
    }
    top = Math.max(8, Math.min(top, window.innerHeight - menuHeight - 8));
    naptureMainMenu.style.left = `${left}px`;
    naptureMainMenu.style.top = `${top}px`;
    naptureMainMenu.style.maxHeight = `${Math.max(120, window.innerHeight - top - 8)}px`;
  }
}

function executeMenuAction(actionName) {
  if (naptureMainMenu) {
    hidePanel(naptureMainMenu);
  }
  switch (actionName) {
    case 'new-tab':
      createTab('napture://welcome');
      break;
    case 'new-container-tab':
      openContainerPicker({ mode: 'new', url: 'napture://welcome', switchTo: true, anchor: brandMenuBtn });
      break;
    case 'history':
      openInternalPage('napture://history', 'History');
      break;
    case 'downloads':
      openInternalPage('napture://downloads', 'Downloads');
      break;
    case 'edit-layout':
      startToolbarCustomizing();
      break;
    case 'about':
      openInternalPage('napture://about/', 'About Napture');
      break;
    case 'settings':
      openInternalPage('napture://settings/', 'Settings');
      break;
    case 'shortcuts':
      openInternalPage('napture://keyboard/', 'Keyboard Shortcuts');
      break;
  }
}

if (brandMenuBtn && naptureMainMenu) {
  brandMenuBtn.addEventListener('click', (e) => {
    if (isToolbarCustomizing) return;
    e.preventDefault();
    e.stopPropagation();
    // The menu is an overlay, so it opens from the collapsed rail too; opening
    // it must not expand the sidebar the user deliberately collapsed.

    const placementInfo = brandMenuPanelPlacement();
    const placedY = placementInfo
      ? (placementInfo.placement === 'above' ? placementInfo.anchor.top : placementInfo.anchor.bottom)
      : null;

    if (window.naptureAPI && typeof window.naptureAPI.showTabContextMenu === 'function') {
      const rect = brandMenuBtn.getBoundingClientRect();
      const keyboardOpen = e.detail === 0;
      const x = placementInfo
        ? placementInfo.x
        : (!keyboardOpen && Number.isFinite(e.clientX) ? e.clientX : rect.left);
      const y = placementInfo
        ? placedY
        : (!keyboardOpen && Number.isFinite(e.clientY) ? e.clientY : rect.bottom);
      openNaptureMainMenu({
        x, y, toggle: true,
        placement: placementInfo ? placementInfo.placement : undefined,
        anchor: placementInfo ? placementInfo.anchor : undefined
      });
      return;
    }

    const willOpen = naptureMainMenu.classList.contains('hidden') || naptureMainMenu.classList.contains('closing');
    if (willOpen) {
      if (placementInfo) {
        openNaptureMainMenu({
          x: placementInfo.x,
          y: placedY,
          placement: placementInfo.placement,
          anchor: placementInfo.anchor
        });
      } else {
        openNaptureMainMenu();
      }
    } else {
      resetNaptureMainMenuPosition();
      hidePanel(naptureMainMenu);
    }
  });

  brandMenuBtn.addEventListener('contextmenu', (e) => {
    if (isToolbarCustomizing) return;
    e.preventDefault();
    e.stopPropagation();
    openNaptureMainMenu({ x: e.clientX, y: e.clientY });
  });

  menuItemNewContainerTab.addEventListener('pointerenter', () => {
    openNewContainerTabFlyout();
  });

  naptureMainMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = e.target.closest ? e.target.closest('.menu-item') : null;
    if (!btn) {
      closeNewContainerTabFlyout();
      return;
    }
    e.preventDefault();
    const id = btn.id;
    if (id === 'menu-item-new-container-tab') {
      openNewContainerTabFlyout();
      return;
    }
    if (id === 'menu-item-new-tab') executeMenuAction('new-tab');
    else if (id === 'menu-item-history') executeMenuAction('history');
    else if (id === 'menu-item-downloads') executeMenuAction('downloads');
    else if (id === 'menu-item-about') executeMenuAction('about');
    else if (id === 'menu-item-settings') executeMenuAction('settings');
    else if (id === 'menu-item-shortcuts') executeMenuAction('shortcuts');
  });

  // The container flyout behaves like a contextual submenu: moving to another
  // row dismisses it, while moving into the native overlay keeps it open.
  naptureMainMenu.addEventListener('pointerover', (e) => {
    if (!newContainerFlyoutOpen) return;
    const btn = e.target.closest ? e.target.closest('.menu-item') : null;
    if (!btn || btn.id === 'menu-item-new-container-tab') return;
    closeNewContainerTabFlyout();
  });

  // The empty sidebar uses the Napture menu as its context menu. Rows with
  // their own menus (tabs, bookmarks, pinned sites, controls) keep those.
  const sidebarContextEl = document.getElementById('sidebar');
  if (sidebarContextEl) {
    sidebarContextEl.addEventListener('contextmenu', (e) => {
      if (isToolbarCustomizing) return;
      if (!e.target || typeof e.target.closest !== 'function') return;
      if (e.target.closest('#address-container, .tab, .bookmark-item, .shortcut-btn, .sidebar-resizer, button, input, textarea, select, .history-panel, .downloads-panel, .activity-card')) return;
      e.preventDefault();
      e.stopPropagation();
      openNaptureMainMenu({ x: e.clientX, y: e.clientY });
    }, true);
  }

  if (window.naptureAPI && window.naptureAPI.onContextMenuClosed) {
    window.naptureAPI.onContextMenuClosed(() => {
      naptureMenuOpen = false;
    });
  }

  document.addEventListener('pointerdown', (e) => {
    if (!naptureMenuOpen) return;
    // A right-click is about to show its own context menu; leave this one in
    // place so the new menu can replace it without a close/open race.
    if (e.button === 2) return;
    if (brandMenuBtn && brandMenuBtn.contains(e.target)) return;
    naptureMenuOpen = false;
    if (window.naptureAPI && window.naptureAPI.contextMenuAction) {
      window.naptureAPI.contextMenuAction(-1);
    }
  }, true);

  document.addEventListener('click', (e) => {
    if (!naptureMainMenu.classList.contains('hidden')) {
      const isInside = e.composedPath
        ? e.composedPath().some(el => el === naptureMainMenu || el === brandMenuBtn)
        : (naptureMainMenu.contains(e.target) || brandMenuBtn.contains(e.target));
      if (!isInside) {
        hidePanel(naptureMainMenu);
      }
    }
  });
}

function bindMenuItem(el, actionName) {
  if (!el) return;
  el.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    executeMenuAction(actionName);
  });
}

bindMenuItem(menuItemNewTab, 'new-tab');
bindMenuItem(menuItemHistory, 'history');
bindMenuItem(menuItemDownloads, 'downloads');
bindMenuItem(menuItemEditLayout, 'edit-layout');
bindMenuItem(menuItemAbout, 'about');
bindMenuItem(menuItemSettings, 'settings');
bindMenuItem(menuItemShortcuts, 'shortcuts');

// Recent Downloads Panel Handlers
function getDownloadIconSvg(type) {
  if (type === 'archive') {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#e0af68" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"></path><path d="M1 3h22v5H1z"></path><path d="M10 12h4"></path></svg>`;
  }
  if (type === 'exe') {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#7aa2f7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2" ry="2"></rect><rect x="9" y="9" width="6" height="6"></rect></svg>`;
  }
  if (type === 'image') {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#bb9af7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`;
  }
  if (type === 'media') {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f7768e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect></svg>`;
  }
  if (type === 'code') {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#7dcfff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>`;
  }
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#a9b1d6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`;
}

async function updateDownloadsUI() {
  if (!window.naptureAPI || !window.naptureAPI.getRecentDownloads) return;
  const history = await window.naptureAPI.getRecentDownloads();
  renderDownloadsList(history);
}

document.addEventListener('pointerdown', (e) => {
  window.lastClickX = e.clientX;
  window.lastClickY = e.clientY;
}, true);

// The active-download icon is the download glyph itself filling from the
// bottom, so the button keeps its shape while it doubles as a progress bar.
let downloadIconFillCount = 0;

function buildDownloadProgressIcon(progress, paused) {
  const fillId = `download-icon-fill-${++downloadIconFillCount}`;
  const glyph = `
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
    <polyline points="7 10 12 15 17 10"></polyline>
    <line x1="12" y1="15" x2="12" y2="3"></line>`;
  const percent = Math.min(100, Math.max(0, Number(progress) || 0));
  const fillHeight = (24 * percent) / 100;
  return `
    <svg class="download-icon-progress${paused ? ' is-paused' : ''}" viewBox="0 0 24 24" width="17" height="17" fill="none" aria-hidden="true">
      <defs>
        <clipPath id="${fillId}">
          <rect class="download-icon-progress__clip" x="0" y="${24 - fillHeight}" width="24" height="${fillHeight}"></rect>
        </clipPath>
      </defs>
      <g class="download-icon-progress__track" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${glyph}</g>
      <g class="download-icon-progress__fill" clip-path="url(#${fillId})" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${glyph}</g>
    </svg>
  `;
}

function updateDownloadIconState(items) {
  const activeDownloads = (items || []).filter(i => !i.completed && !i.cancelled);
  const targetBtns = [
    document.getElementById('downloads-btn'),
    document.getElementById('toolbar-downloads-btn')
  ].filter(Boolean);

  const activeItem = activeDownloads.length > 0 ? activeDownloads[0] : null;

  targetBtns.forEach(btn => {
    if (!activeItem) {
      // Rebuild the idle icon only when an active download was showing; the
      // idle markup otherwise stays exactly as it was rendered.
      if (btn.dataset.downloadState === 'idle') return;
      btn.dataset.downloadState = 'idle';
      btn.innerHTML = `
        <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
          <polyline points="7 10 12 15 17 10"></polyline>
          <line x1="12" y1="15" x2="12" y2="3"></line>
        </svg>
      `;
      btn.title = t('nav_downloads');
      btn.setAttribute('aria-label', t('nav_downloads'));
      return;
    }

    const progress = Math.min(100, Math.max(0, Number(activeItem.progress) || 0));

    // Progress arrives a few times a second. Keep the icon nodes and move the
    // clip rect in place instead of re-parsing markup on every tick.
    let icon = btn.dataset.downloadState === 'active'
      ? btn.querySelector('.download-icon-progress')
      : null;
    if (!icon) {
      btn.dataset.downloadState = 'active';
      btn.innerHTML = buildDownloadProgressIcon(progress, activeItem.paused);
      icon = btn.querySelector('.download-icon-progress');
    }
    if (icon) {
      icon.classList.toggle('is-paused', !!activeItem.paused);
      const clip = icon.querySelector('.download-icon-progress__clip');
      if (clip) {
        const fillHeight = (24 * progress) / 100;
        clip.setAttribute('y', String(24 - fillHeight));
        clip.setAttribute('height', String(fillHeight));
      }
    }

    const title = `${t('downloading_item', { name: activeItem.name || '' })} — ${progress}%`;
    btn.title = title;
    btn.setAttribute('aria-label', title);
  });
}

function renderDownloadsList(items) {
  updateDownloadIconState(items);

  const listEl = document.getElementById('downloads-list');
  if (!listEl) return;
  // Progress broadcasts land a few times a second. Rebuilding the sidebar list
  // while its panel is closed is pure layout work; the panel paints the current
  // list from the same items when it opens.
  const downloadsPanel = document.getElementById('downloads-panel');
  if (!downloadsPanel || downloadsPanel.classList.contains('hidden')) return;
  listEl.innerHTML = '';

  if (!items || items.length === 0) {
    listEl.innerHTML = `<div style="padding: 24px; text-align: center; color: #565f89; font-size: 12px;">${escapeHtml(t('no_recent_downloads'))}</div>`;
    return;
  }

  const fragment = document.createDocumentFragment();

  items.forEach(item => {
    const el = document.createElement('div');
    el.className = 'download-item';
    if (!item.completed && !item.cancelled) {
      el.classList.add('is-downloading');
    }

    let progressHtml = '';
    if (!item.completed && !item.cancelled && item.progress !== undefined) {
      progressHtml = `
        <div class="download-progress-bar">
          <div class="download-progress-fill" style="width: ${item.progress}%"></div>
        </div>
      `;
    }

    const safeName = escapeHtml(item.name || '');

    let actionsHtml = '';
    if (!item.completed && !item.cancelled) {
      // yt-dlp media downloads cannot be paused, so they only offer cancel.
      const canPause = item.pausable !== false;
      const pauseIcon = item.paused
        ? '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>'
        : '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>';

      actionsHtml = `
        <div class="download-actions">
          ${canPause ? `
          <button class="download-btn-action download-btn-pause" title="${item.paused ? t('resume') : t('pause')}" aria-label="${item.paused ? t('resume') : t('pause')}">
            ${pauseIcon}
          </button>` : ''}
          <button class="download-btn-action download-btn-cancel" title="${t('cancel')}" aria-label="${t('cancel')}">
            <svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>
      `;
    }

    el.innerHTML = `
      <div class="download-file-icon">
        ${getDownloadIconSvg(item.type)}
      </div>
      <div class="download-file-info">
        <div class="download-file-name" title="${safeName}">${safeName}</div>
        <div class="download-file-meta">${item.sizeStr} • ${item.timeStr}</div>
        ${progressHtml}
      </div>
      ${actionsHtml}
    `;

    if (!item.completed && !item.cancelled) {
      const btnPause = el.querySelector('.download-btn-pause');
      const btnCancel = el.querySelector('.download-btn-cancel');

      if (btnPause) {
        btnPause.addEventListener('click', (e) => {
          e.stopPropagation();
          if (window.naptureAPI) {
            if (item.paused && window.naptureAPI.resumeDownload) {
              window.naptureAPI.resumeDownload(item.id);
            } else if (!item.paused && window.naptureAPI.pauseDownload) {
              window.naptureAPI.pauseDownload(item.id);
            }
          }
        });
      }

      if (btnCancel) {
        btnCancel.addEventListener('click', (e) => {
          e.stopPropagation();
          if (window.naptureAPI && window.naptureAPI.cancelDownload) {
            window.naptureAPI.cancelDownload(item.id);
          }
        });
      }
    }

    el.addEventListener('click', () => {
      const downloadsPanel = document.getElementById('downloads-panel');
      if (downloadsPanel) hidePanel(downloadsPanel);
      if (window.naptureAPI && window.naptureAPI.openDownloadedFile) {
        window.naptureAPI.openDownloadedFile(item);
      }
    });

    fragment.appendChild(el);
  });
  listEl.appendChild(fragment);
}

const downloadsBtn = document.getElementById('downloads-btn');
const downloadsPanel = document.getElementById('downloads-panel');
const downloadsCloseBtn = document.getElementById('downloads-close-btn');

if (downloadsBtn) {
  downloadsBtn.addEventListener('click', (e) => {
    if (isToolbarCustomizing) return;
    e.stopPropagation();
    toggleOmnibarDownloadsPopup(downloadsBtn);
  });
}

if (window.naptureAPI && window.naptureAPI.onDownloadUpdated) {
  window.naptureAPI.onDownloadUpdated((items) => {
    renderDownloadsList(items);
  });
}

function triggerDownloadFlyAnimation(data) {
  const targetBtn = document.getElementById('downloads-btn') || document.getElementById('toolbar-downloads-btn');
  if (!targetBtn) return;

  const btnRect = targetBtn.getBoundingClientRect();
  const targetX = btnRect.left + (btnRect.width / 2);
  const targetY = btnRect.top + (btnRect.height / 2);

  let startX = (data && data.startX != null && data.startX > 0) ? data.startX : window.lastClickX;
  let startY = (data && data.startY != null && data.startY > 0) ? data.startY : window.lastClickY;

  if (startX == null || startY == null || isNaN(startX) || isNaN(startY)) {
    startX = window.innerWidth / 2;
    startY = window.innerHeight / 2;
  }

  const particle = document.createElement('div');
  particle.className = 'download-fly-badge';
  particle.innerHTML = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#7f8cff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
  `;
  const nameSpan = document.createElement('span');
  nameSpan.textContent = (data && data.name) ? data.name : t('status_downloading_dots');
  particle.appendChild(nameSpan);

  particle.style.left = `${startX}px`;
  particle.style.top = `${startY}px`;
  particle.style.transform = `translate(-50%, -50%) scale(0.3)`;
  particle.style.opacity = '0';

  document.body.appendChild(particle);

  requestAnimationFrame(() => {
    particle.style.opacity = '1';
    particle.style.transform = `translate(-50%, -50%) scale(1.05)`;

    setTimeout(() => {
      particle.style.transform = `translate(${targetX - startX}px, ${targetY - startY}px) scale(0.1)`;
      particle.style.opacity = '0.1';

      setTimeout(() => {
        particle.remove();
        targetBtn.classList.remove('pulse-pop');
        void targetBtn.offsetWidth; // Force CSS reflow
        targetBtn.classList.add('pulse-pop');
      }, 550);
    }, 250);
  });
}

if (window.naptureAPI && window.naptureAPI.onDownloadStarted) {
  window.naptureAPI.onDownloadStarted((data) => {
    triggerDownloadFlyAnimation(data);
  });
}

// Transient status line for actions that have no panel of their own, such as
// media downloads starting, finishing or failing.
let toastHideTimer = null;
function showToast(message) {
  if (!message) return;
  let toast = document.getElementById('nb-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'nb-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  toast.textContent = String(message);
  toast.classList.add('visible');
  if (toastHideTimer) clearTimeout(toastHideTimer);
  toastHideTimer = setTimeout(() => {
    toast.classList.remove('visible');
    toastHideTimer = null;
  }, 4000);
}

if (window.naptureAPI && typeof window.naptureAPI.onShowToast === 'function') {
  window.naptureAPI.onShowToast((message) => showToast(message));
}

if (window.naptureAPI && window.naptureAPI.onMediaDownloadError) {
  window.naptureAPI.onMediaDownloadError((data) => {
    const message = data && data.message ? data.message : t('media_download_failed');
    showToast(t('download_failed_with_reason', { reason: message }));
  });
}

if (window.naptureAPI && window.naptureAPI.onMediaDownloadFinished) {
  window.naptureAPI.onMediaDownloadFinished((data) => {
    const name = data && data.name ? data.name : t('media_file');
    showToast(t('saved_file', { name }));
  });
}

function hidePanel(panel) {
  if (!panel || panel.classList.contains('hidden')) return;
  panel.classList.add('hidden');
  panel.classList.remove('closing');
  panel.style.display = '';
  panel.style.opacity = '';
  panel.style.pointerEvents = '';
  panel.style.maxHeight = '';
  if (panel.id === 'napture-main-menu') {
    closeNewContainerTabFlyout();
  }
  if (typeof updateActivityCardsVisibility === 'function') {
    updateActivityCardsVisibility();
  }
}

function showPanel(panel) {
  if (!panel) return;
  panel.classList.remove('closing');
  panel.classList.remove('hidden');
  if (typeof updateActivityCardsVisibility === 'function') {
    updateActivityCardsVisibility();
  }
}

function closeAllPopups(exceptPanel = null, options = {}) {
  const naptureMainMenu = document.getElementById('napture-main-menu');
  const downloadsPanel = document.getElementById('downloads-panel');
  const quickMenuPanel = document.getElementById('quick-menu-panel');
  const historyPanel = document.getElementById('history-panel');
  const contextMenu = document.getElementById('tab-context-menu');
  const searchDropdown = document.getElementById('search-dropdown');

  if (naptureMainMenu && naptureMainMenu !== exceptPanel) hidePanel(naptureMainMenu);
  if (downloadsPanel && downloadsPanel !== exceptPanel) hidePanel(downloadsPanel);
  if (quickMenuPanel && quickMenuPanel !== exceptPanel) hidePanel(quickMenuPanel);
  if (historyPanel && historyPanel !== exceptPanel) hidePanel(historyPanel);
  if (contextMenu && contextMenu !== exceptPanel) contextMenu.classList.add('hidden');
  if (searchDropdown && searchDropdown !== exceptPanel) searchDropdown.classList.add('hidden');

  const omnibarDownloadsPopup = document.getElementById('omnibar-downloads-popup');
  const omnibarHistoryPopup = document.getElementById('omnibar-history-popup');
  if (omnibarDownloadsPopup && omnibarDownloadsPopup !== exceptPanel) omnibarDownloadsPopup.classList.add('hidden');
  if (omnibarHistoryPopup && omnibarHistoryPopup !== exceptPanel) omnibarHistoryPopup.classList.add('hidden');

  if (!options.keepOmnibarPopup && window.naptureAPI && window.naptureAPI.hideOmnibarPopup) {
    window.naptureAPI.hideOmnibarPopup();
  }
  if (window.naptureAPI && window.naptureAPI.hideExtensionPopup) {
    window.naptureAPI.hideExtensionPopup();
  }
  if (naptureMenuOpen) {
    naptureMenuOpen = false;
    if (window.naptureAPI && window.naptureAPI.contextMenuAction) {
      window.naptureAPI.contextMenuAction(-1);
    }
  }
  containerPickerOverlayActive = false;
  newContainerFlyoutOpen = false;

  if (exceptPanel !== 'address-suggestions' && typeof hideAddressSuggestions === 'function') {
    hideAddressSuggestions();
  }

  if (typeof updateActivityCardsVisibility === 'function') {
    updateActivityCardsVisibility();
  }

  if (!exceptPanel && window.naptureAPI && window.naptureAPI.closeSecondaryWindows) {
    window.naptureAPI.closeSecondaryWindows();
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (window.naptureAPI && window.naptureAPI.hideFindBar) window.naptureAPI.hideFindBar();
    closeAllPopups();
    return;
  }

  const isMac = (navigator.platform || '').toUpperCase().indexOf('MAC') >= 0;
  const modifier = isMac ? e.metaKey : e.ctrlKey;
  const key = (e.key || '').toLowerCase();
  const code = e.code || '';
  const isInputFocused = document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA');

  // Ctrl+T -> New Tab
  if (modifier && !e.shiftKey && !e.altKey && (key === 't' || code === 'KeyT')) {
    e.preventDefault();
    handleShortcutAction('new-tab');
    return;
  }

  // Ctrl+H -> History
  if (modifier && !e.shiftKey && !e.altKey && (key === 'h' || code === 'KeyH')) {
    e.preventDefault();
    handleShortcutAction('open-history');
    return;
  }

  // Ctrl+Shift+T -> Reopen Tab
  if (modifier && e.shiftKey && !e.altKey && (key === 't' || code === 'KeyT')) {
    e.preventDefault();
    handleShortcutAction('reopen-tab');
    return;
  }

  // Ctrl+W -> Close Tab
  if (modifier && !e.shiftKey && !e.altKey && (key === 'w' || code === 'KeyW')) {
    e.preventDefault();
    handleShortcutAction('close-tab');
    return;
  }

  // Ctrl+L / Alt+D -> Focus Address
  if ((modifier && !e.shiftKey && !e.altKey && (key === 'l' || code === 'KeyL')) || (e.altKey && !modifier && !e.shiftKey && (key === 'd' || code === 'KeyD'))) {
    e.preventDefault();
    handleShortcutAction('focus-location');
    return;
  }

  // Ctrl+R / F5 -> Reload
  if ((modifier && !e.shiftKey && !e.altKey && (key === 'r' || code === 'KeyR')) || (!modifier && !e.shiftKey && !e.altKey && (key === 'f5' || code === 'F5'))) {
    e.preventDefault();
    handleShortcutAction('reload');
    return;
  }

  // Ctrl+Shift+R / Ctrl+F5 -> Force Reload
  if ((modifier && e.shiftKey && (key === 'r' || code === 'KeyR')) || (modifier && (key === 'f5' || code === 'F5'))) {
    e.preventDefault();
    handleShortcutAction('force-reload');
    return;
  }

  // Ctrl+Tab / Ctrl+PageDown -> Next Tab
  if ((e.ctrlKey && !e.shiftKey && (key === 'tab' || code === 'Tab')) || (e.ctrlKey && !e.shiftKey && (key === 'pagedown' || code === 'PageDown'))) {
    e.preventDefault();
    handleShortcutAction('next-tab');
    return;
  }

  // Ctrl+Shift+Tab / Ctrl+PageUp -> Prev Tab
  if ((e.ctrlKey && e.shiftKey && (key === 'tab' || code === 'Tab')) || (e.ctrlKey && (key === 'pageup' || code === 'PageUp'))) {
    e.preventDefault();
    handleShortcutAction('prev-tab');
    return;
  }

  // Ctrl+1..8 -> Switch Tab Index
  if (modifier && !e.shiftKey && !e.altKey && ((key >= '1' && key <= '8') || (code.startsWith('Digit') && code.slice(5) >= '1' && code.slice(5) <= '8'))) {
    e.preventDefault();
    const digit = (key >= '1' && key <= '8') ? parseInt(key, 10) : parseInt(code.slice(5), 10);
    handleShortcutAction('switch-tab-index', digit - 1);
    return;
  }

  // Ctrl+9 -> Switch to Last Tab
  if (modifier && !e.shiftKey && !e.altKey && (key === '9' || code === 'Digit9')) {
    e.preventDefault();
    handleShortcutAction('switch-tab-index', -1);
    return;
  }

  // Alt+Left -> Back
  if ((e.altKey && !modifier && (key === 'arrowleft' || code === 'ArrowLeft')) || (isMac && modifier && (key === '[' || code === 'BracketLeft'))) {
    if (!isInputFocused) {
      e.preventDefault();
      handleShortcutAction('go-back');
      return;
    }
  }

  // Alt+Right -> Forward
  if ((e.altKey && !modifier && (key === 'arrowright' || code === 'ArrowRight')) || (isMac && modifier && (key === ']' || code === 'BracketRight'))) {
    if (!isInputFocused) {
      e.preventDefault();
      handleShortcutAction('go-forward');
      return;
    }
  }
});

// Dismiss open popups when clicking anywhere outside of them (capture phase to avoid stopPropagation blockers)
document.addEventListener('mousedown', (e) => {
  const historyPanel = document.getElementById('history-panel');
  const historyBtn = document.getElementById('history-btn');
  const downloadsPanel = document.getElementById('downloads-panel');
  const downloadsBtn = document.getElementById('downloads-btn');
  const quickMenuPanel = document.getElementById('quick-menu-panel');
  const quickMenuBtn = document.getElementById('quick-menu-btn');
  const naptureMainMenu = document.getElementById('napture-main-menu');
  const brandMenuBtn = document.getElementById('brand-menu-btn');
  const contextMenu = document.getElementById('tab-context-menu');

  // If clicking on the trigger buttons themselves, let their click listener handle toggling
  if (historyBtn && (historyBtn === e.target || historyBtn.contains(e.target))) return;
  if (downloadsBtn && (downloadsBtn === e.target || downloadsBtn.contains(e.target))) return;
  if (quickMenuBtn && (quickMenuBtn === e.target || quickMenuBtn.contains(e.target))) return;
  if (brandMenuBtn && (brandMenuBtn === e.target || brandMenuBtn.contains(e.target))) return;

  if (historyPanel && !historyPanel.classList.contains('hidden')) {
    if (!historyPanel.contains(e.target)) hidePanel(historyPanel);
  }

  if (downloadsPanel && !downloadsPanel.classList.contains('hidden')) {
    if (!downloadsPanel.contains(e.target)) hidePanel(downloadsPanel);
  }

  if (quickMenuPanel && !quickMenuPanel.classList.contains('hidden')) {
    if (!quickMenuPanel.contains(e.target)) hidePanel(quickMenuPanel);
  }

  if (naptureMainMenu && !naptureMainMenu.classList.contains('hidden')) {
    if (!naptureMainMenu.contains(e.target)) hidePanel(naptureMainMenu);
  }

  if (e.button === 0 && contextMenu && !contextMenu.classList.contains('hidden')) {
    if (!contextMenu.contains(e.target)) {
      contextMenu.classList.add('hidden');
      if (window.naptureAPI && window.naptureAPI.contextMenuAction) {
        window.naptureAPI.contextMenuAction(-1);
      }
    }
  }
}, { capture: true, passive: true });

if (window.naptureAPI && window.naptureAPI.onCloseAllPopups) {
  window.naptureAPI.onCloseAllPopups(() => {
    closeAllPopups();
    // A press in the page (or Escape there) also ends address editing, even
    // while the native suggestion list is open and the bar still holds focus.
    clearInlineCompletion();
    hideAddressInput(true);
  });
}

// Used when the app itself opens a secondary window (Settings): hide in-page
// panels without closing that window through closeAllPopups().
if (window.naptureAPI && window.naptureAPI.onClosePopupsKeepSecondary) {
  window.naptureAPI.onClosePopupsKeepSecondary(() => {
    closeAllPopups('keep-secondary-windows');
  });
}

// HTML Fullscreen: hide browser chrome when a page goes fullscreen (e.g. YouTube video)
if (window.naptureAPI && window.naptureAPI.onHtmlFullscreenState) {
  window.naptureAPI.onHtmlFullscreenState((isFullscreen) => {
    const header = document.getElementById('header-bar');
    const sidebar = document.getElementById('sidebar');
    const app = document.getElementById('app');

    if (isFullscreen) {
      if (header) header.style.display = 'none';
      if (sidebar) sidebar.style.display = 'none';
      if (app) app.classList.add('html-fullscreen');
    } else {
      if (header) header.style.display = '';
      if (sidebar) sidebar.style.display = '';
      if (app) app.classList.remove('html-fullscreen');
      // Recalculate viewport bounds after restoring UI
      setTimeout(sendViewResize, 50);
    }
  });
}

const viewportContainer = document.getElementById('viewport-container');
if (viewportContainer) {
  viewportContainer.addEventListener('click', () => {
    closeAllPopups();
  });
}

const headerBarEl = document.getElementById('header-bar');
if (headerBarEl) {
  headerBarEl.addEventListener('dblclick', (e) => {
    if (isToolbarCustomizing) return;
    // Only the topmost top-edge panel owns the titlebar. While another panel
    // holds that role this bar is a normal panel and must not maximize.
    const titlebarPanel = document.querySelector('.chrome-panel.panel-window-drag');
    if (titlebarPanel && titlebarPanel !== headerBarEl) return;
    if (e.target && e.target.closest && e.target.closest('button, input, select, textarea, .panel-widget, .panel-resizer, .napture-dropdown-menu, .brand-menu-btn, .nav-btn, .win-btn, #address-container')) {
      return;
    }
    if (window.naptureAPI && window.naptureAPI.windowMaximize) {
      window.naptureAPI.windowMaximize();
    }
  });
}

// App Startup
loadPinnedSites();

// Pins already open in another window: mirror their tab ids before the user
// can click them, so the first click shows "Focus here" (issue #127).
if (window.naptureAPI && typeof window.naptureAPI.getSharedPinnedTabs === 'function') {
  const sharedPins = window.naptureAPI.getSharedPinnedTabs();
  if (sharedPins && typeof sharedPins.then === 'function') {
    sharedPins.then(applySharedPinnedTabs).catch(() => {});
  }
}

(async () => {
  // Yield once before startup so every later `let` declaration in this file is
  // initialized. The preload bridge's getSettings() await normally provides
  // this; the plain-browser fallback has no bridge, so restore/createTab would
  // otherwise run while isToolbarCustomizing is still in the temporal dead zone.
  await Promise.resolve();

  if (window.naptureAPI && window.naptureAPI.getSettings) {
    const s = await window.naptureAPI.getSettings();
    if (s) {
      currentSettings = { ...currentSettings, ...s };
      // Keep the test/documentation hook on the live object; this second load
      // replaces the object the first one published.
      window.currentSettings = currentSettings;
      applySettingsToUI();
      if (typeof loadToolbarState === 'function') loadToolbarState();
      if (typeof renderToolbarCustomizable === 'function') renderToolbarCustomizable();
    }
  }

  if (window.naptureAPI && window.naptureAPI.getContainers) {
    try {
      const state = await window.naptureAPI.getContainers();
      applyContainerState(state);
    } catch (e) {
      console.error('Failed to load containers:', e);
    }
    if (window.naptureAPI.onContainersChanged) {
      window.naptureAPI.onContainersChanged((state) => applyContainerState(state));
    }
  }

  // Wait until the first frame has been painted before loading bookmarks.
  // The normal path reads the tree from SQLite asynchronously; only a legacy
  // localStorage migration can still block, so keep that off first paint while
  // making bookmark tab IDs available before session restore.
  await new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function') {
      resolve();
      return;
    }
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });
  if (typeof loadBookmarks === 'function') {
    await loadBookmarks();
  }

  // The first launch after an update restores the tabs that were open when
  // Napture restarted. The marker is consumed once, so later launches follow
  // the startup preference and tabs are never restored twice.
  let restoreAfterUpdate = false;
  if (window.naptureAPI && window.naptureAPI.consumeUpdateRestart) {
    try {
      restoreAfterUpdate = await window.naptureAPI.consumeUpdateRestart();
    } catch (e) {
      restoreAfterUpdate = false;
    }
  }

  const mode = currentSettings.startupMode || 'restore_all';
  const shouldRestorePinned = (mode === 'restore_all' || mode === 'restore_pinned' || mode === 'restore_pinned_bookmarks');
  const shouldRestoreSession = (mode !== 'restore_none') || restoreAfterUpdate;
  const shouldRestoreStartupSession = shouldRestoreSession && mode !== 'open_home';

  if (shouldRestorePinned) {
  }
  renderPinnedSites();

  let restoredTabs = 0;
  if (window.naptureAPI && window.naptureAPI.loadSession && shouldRestoreStartupSession) {
    const sessionTabs = await window.naptureAPI.loadSession();
    if (sessionTabs && sessionTabs.length > 0) {
      const pinnedUrls = new Set(pinnedSites.map(p => (p.url || '').trim().toLowerCase().replace(/\/+$/, '')));
      
      const bUrls = [];
      if (window.customBookmarks) {
        function collectUrl(list) {
          for (const item of list) {
            if (item.type === 'folder' && item.children) collectUrl(item.children);
            else if (item.type === 'link' && item.url) bUrls.push((item.url || '').trim().toLowerCase().replace(/\/+$/, ''));
          }
        }
        collectUrl(window.customBookmarks);
      }
      const bookmarkUrls = new Set(bUrls);
      const bookmarkTabIds = window.getBookmarkTabIds ? new Set(window.getBookmarkTabIds()) : new Set();

      let firstRestoredTabId = null;
      for (const t of sessionTabs) {
        if (t.isPinned) continue;
        if (t.id && bookmarkTabIds.has(t.id)) continue;
        const cleanUrl = (t.url || '').trim().toLowerCase().replace(/\/+$/, '');
        if (!cleanUrl || isWelcomeUrl(cleanUrl)) continue;
        if (pinnedUrls.has(cleanUrl) || bookmarkUrls.has(cleanUrl)) continue; // Don't restore tabs already present in pinned/bookmarks area

        // Restore background tabs lazily: the main process registers them but
        // only the first tab gets a live renderer process. The rest hydrate on
        // first activation, keeping startup memory flat regardless of tab count.
        // Reusing the stored id also lets a slept tab find its scroll/history
        // archive after a restart.
        const restoredId = t.id != null ? String(t.id) : null;
        const createdId = createTab(t.url, false, restoredId, false, true, t.containerId);
        if (!firstRestoredTabId) firstRestoredTabId = createdId;
        restoredTabs++;
      }

      if (firstRestoredTabId) {
        switchTab(firstRestoredTabId);
      }
    }
  }

  const pinnedTabIds = new Set(pinnedSites.map(p => p.tabId));
  const bookmarkTabIds = window.getBookmarkTabIds ? new Set(window.getBookmarkTabIds()) : new Set();
  const regularTabsCount = tabs.filter(t => !pinnedTabIds.has(t.id) && !bookmarkTabIds.has(t.id)).length;
  if (restoredTabs === 0 && regularTabsCount === 0) {
    const startupHome = mode === 'open_home' && currentSettings.homeUrl
      ? String(currentSettings.homeUrl).trim()
      : '';
    createTab(startupHome || 'napture://welcome');
  }
})();

// Brand intro animation: the "Napture" wordmark morphs into logo.png
setTimeout(() => {
  const brandBadge = document.getElementById('brand-badge');
  if (brandBadge) {
    brandBadge.classList.add('collapsed');
  }
}, 1800);

// Perform initial view size calculation once window is loaded
window.addEventListener('load', () => {
  setTimeout(sendViewResize, 100);
  setTimeout(() => {
    if (typeof ensureToolbarVisibility === 'function') ensureToolbarVisibility();
  }, 120);
});

// History Panel Handlers
async function updateHistoryUI(query = '') {
  if (!window.naptureAPI || !window.naptureAPI.getHistory) return;
  const history = await window.naptureAPI.getHistory(query);
  renderHistoryList(history);
}

function renderHistoryList(items) {
  const listEl = document.getElementById('history-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  if (!items || items.length === 0) {
    listEl.innerHTML = '<div style="padding: 24px; text-align: center; color: #565f89; font-size: 12px;">No history entries</div>';
    return;
  }

  const grouped = {
    today: [],
    yesterday: [],
    older: []
  };

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 86400000;

  items.forEach(item => {
    if (item.last_visited_timestamp >= todayStart) {
      grouped.today.push(item);
    } else if (item.last_visited_timestamp >= yesterdayStart) {
      grouped.yesterday.push(item);
    } else {
      grouped.older.push(item);
    }
  });

  const fragment = document.createDocumentFragment();

  const appendGroup = (title, groupItems) => {
    if (groupItems.length === 0) return;

    const titleEl = document.createElement('div');
    titleEl.className = 'history-group-title';
    titleEl.textContent = title;
    fragment.appendChild(titleEl);

    groupItems.forEach(item => {
      const itemEl = document.createElement('div');
      itemEl.className = 'history-item';

      const safeTitle = document.createElement('span');
      safeTitle.className = 'history-item-title';
      safeTitle.textContent = item.title || item.url;

      const safeUrl = document.createElement('span');
      safeUrl.className = 'history-item-url';
      safeUrl.textContent = item.url;

      const safeFavicon = item.favicon_url ? escapeHtml(item.favicon_url) : null;

      itemEl.innerHTML = `
        <div class="history-item-favicon">
          ${safeFavicon ? `<img src="${safeFavicon}" alt="icon" onerror="this.style.display='none'">` : `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#a9b1d6" stroke-width="2"><circle cx="12" cy="12" r="10"></circle></svg>`}
        </div>
        <div class="history-item-info">
        </div>
      `;

      itemEl.querySelector('.history-item-info').appendChild(safeTitle);
      itemEl.querySelector('.history-item-info').appendChild(safeUrl);

      itemEl.addEventListener('click', () => {
        if (window.naptureAPI && window.naptureAPI.navigate) {
          const addressInput = document.getElementById('address-input');
          if (addressInput) addressInput.value = item.url;
          window.naptureAPI.navigate(item.url);
          document.getElementById('history-panel').classList.add('hidden');
        }
      });
      fragment.appendChild(itemEl);
    });
  };

  appendGroup(t('history_today'), grouped.today);
  appendGroup(t('history_yesterday'), grouped.yesterday);
  appendGroup(t('history_older'), grouped.older);

  listEl.appendChild(fragment);
}

const historyBtn = document.getElementById('history-btn');
const historyPanel = document.getElementById('history-panel');
const historyCloseBtn = document.getElementById('history-close-btn');
const historySearchInput = document.getElementById('history-search-input');

const btnFullHistory = document.getElementById('btn-full-history');
if (btnFullHistory) {
  btnFullHistory.addEventListener('click', (e) => {
    e.stopPropagation();
    hidePanel(historyPanel);
    openInternalPage('napture://history', 'History');
  });
}

if (historyBtn) {
  historyBtn.addEventListener('click', (e) => {
    if (isToolbarCustomizing) return;
    e.stopPropagation();
    if (window.naptureAPI && window.naptureAPI.toggleOmnibarPopup) {
      toggleOmnibarHistoryPopup(historyBtn);
    } else if (historyPanel) {
      const willOpen = historyPanel.classList.contains('hidden') || historyPanel.classList.contains('closing');
      closeAllPopups(historyPanel);
      if (willOpen) {
        showPanel(historyPanel);
        if (historySearchInput) historySearchInput.value = '';
        updateHistoryUI();
        if (historySearchInput) historySearchInput.focus();
      } else {
        hidePanel(historyPanel);
      }
    }
  });

  if (historySearchInput) {
    //  Bolt: Added a 150ms debounce to the history panel search to prevent excessive IPC
    // calls to SQLite on every keystroke. Prevents main thread layout thrashing.
    let historySearchDebounce = null;
    historySearchInput.addEventListener('input', (e) => {
      clearTimeout(historySearchDebounce);
      historySearchDebounce = setTimeout(() => {
        updateHistoryUI(e.target.value);
      }, 150);
    });

    historySearchInput.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    historySearchInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        if (historySearchInput.value) {
          historySearchInput.value = '';
          updateHistoryUI();
        } else {
          hidePanel(historyPanel);
        }
      }
    });
  }
}

// Track active overlay panel height for precise tab truncation
const sidebarEl = document.getElementById('sidebar');
if (sidebarEl) {
  let _panelResizeRaf = null;
  const overlayPanels = [
    document.getElementById('downloads-panel'),
    document.getElementById('history-panel'),
    document.getElementById('quick-menu-panel')
  ].filter(Boolean);

  const panelObserver = new ResizeObserver(() => {
    if (_panelResizeRaf) cancelAnimationFrame(_panelResizeRaf);
    _panelResizeRaf = requestAnimationFrame(() => {
      _panelResizeRaf = null;
      let maxHeight = 0;
      overlayPanels.forEach(panel => {
        if (!panel.classList.contains('hidden')) {
          const height = panel.getBoundingClientRect().height;
          if (height > maxHeight) maxHeight = height;
        }
      });
      sidebarEl.style.setProperty('--overlay-panel-height', maxHeight + 'px');
      if (typeof updateActivityCardsVisibility === 'function') {
        updateActivityCardsVisibility();
      }
    });
  });
  overlayPanels.forEach(p => panelObserver.observe(p));

  // Keep the sidebar from crowding the header when the window shrinks.
  window.addEventListener('resize', () => {
    const previousWidth = currentSidebarWidth;
    const width = applySidebarWidth(currentSidebarWidth);
    if (width !== previousWidth) {
      currentSettings.sidebarWidth = width;
      persistSidebarWidth(width);
    }
  });

  // Sidebar resize handle (expanded) and rail edge (collapsed)
  const sidebarResizerEl = document.getElementById('sidebar-resizer');

  if (sidebarResizerEl) {
    let sidebarResizePointerId = null;
    let sidebarResizeStartClientX = 0;
    let sidebarResizeStartWidth = SIDEBAR_WIDTH_DEFAULT;
    let sidebarResizeEndedAt = 0;

    // The page is a native view above the renderer; the main process mirrors
    // its mouse stream while the pointer is over the page. Send the drag origin
    // so both streams compute the same width from the same start point.
    const setSidebarResizeActive = (isResizing) => {
      if (window.naptureAPI && window.naptureAPI.setSidebarResizing) {
        window.naptureAPI.setSidebarResizing(isResizing, isResizing ? {
          width: sidebarResizeStartWidth,
          clientX: sidebarResizeStartClientX
        } : null);
      }
    };

    const endSidebarResize = (e) => {
      if (sidebarResizePointerId === null) return;
      if (e && typeof e.pointerId === 'number' && e.pointerId !== sidebarResizePointerId) return;
      const width = normalizeSidebarWidth(currentSidebarWidth);
      try { sidebarResizerEl.releasePointerCapture(sidebarResizePointerId); } catch (err) {}
      sidebarResizePointerId = null;
      document.body.classList.remove('is-resizing-sidebar');
      // Do not leave a keyboard focus line behind after a pointer drag.
      sidebarResizerEl.blur();
      // The pointer is still on the handle where the drag ended; suppress the
      // hover line until it moves off the handle again.
      sidebarResizeEndedAt = Date.now();
      document.body.classList.add('sidebar-resize-settled');
      window.removeEventListener('pointermove', handleSidebarResizeMove);
      window.removeEventListener('pointerup', endSidebarResize);
      window.removeEventListener('mouseup', endSidebarResize);
      window.removeEventListener('pointercancel', endSidebarResize);
      window.removeEventListener('pointerdown', endSidebarResize, true);
      window.removeEventListener('blur', endSidebarResize);
      setSidebarResizeActive(false);
      if (!sidebarCollapsed) applySidebarWidth(width);
      persistSidebarWidth(width);
      persistSidebarCollapsed(sidebarCollapsed);
      sendViewResize();
      setTimeout(sendViewResize, 20);
    };

    // Values can arrive from pointer events (over the chrome) or from the main
    // process mirror (over a page view). Both are the raw, unclamped width.
    const applySidebarResizeValue = (value) => {
      if (sidebarResizePointerId === null) return;
      const desired = Number(value);
      if (!Number.isFinite(desired)) return;
      if (desired < SIDEBAR_WIDTH_MIN) {
        // Past the minimum: snap to the icon rail instead of squeezing text.
        setSidebarCollapsed(true);
        endSidebarResize();
        return;
      }
      applySidebarWidth(desired);
    };

    const handleSidebarResizeMove = (e) => {
      if (sidebarResizePointerId === null || e.pointerId !== sidebarResizePointerId) return;
      // The release can happen outside the window; the next move without the
      // primary button ends the drag instead of resizing on hover.
      if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
        endSidebarResize(e);
        return;
      }
      const sidebarOnRight = sidebarEl.dataset.edge === 'right';
      const delta = sidebarOnRight
        ? (sidebarResizeStartClientX - e.clientX)
        : (e.clientX - sidebarResizeStartClientX);
      applySidebarResizeValue(sidebarResizeStartWidth + delta);
    };

    const clearSettledResize = () => {
      document.body.classList.remove('sidebar-resize-settled');
    };
    document.addEventListener('pointermove', (e) => {
      if (!document.body.classList.contains('sidebar-resize-settled')) return;
      if (e.target === sidebarResizerEl || sidebarResizerEl.contains(e.target)) return;
      clearSettledResize();
    }, true);
    sidebarResizerEl.addEventListener('pointerenter', () => {
      if (!document.body.classList.contains('sidebar-resize-settled')) return;
      // Ignore the pointer entry caused by releasing over the handle itself.
      if (Date.now() - sidebarResizeEndedAt < 300) return;
      clearSettledResize();
    });

    if (window.naptureAPI && window.naptureAPI.onSidebarResizeMove) {
      window.naptureAPI.onSidebarResizeMove((width) => {
        applySidebarResizeValue(width);
      });
    }
    if (window.naptureAPI && window.naptureAPI.onSidebarResizeEnd) {
      window.naptureAPI.onSidebarResizeEnd(() => {
        if (sidebarResizePointerId === null) return;
        endSidebarResize();
      });
    }

    sidebarResizerEl.addEventListener('blur', () => {
      sidebarResizerEl.classList.remove('is-keyboard-resizing');
    });

    sidebarResizerEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      sidebarResizerEl.classList.remove('is-keyboard-resizing');
      clearSettledResize();
      if (sidebarCollapsed) {
        // Grabbing the collapsed edge expands it; a drag then starts from the
        // restored width on the next grab.
        setSidebarCollapsed(false);
        sidebarResizerEl.focus();
        return;
      }
      const sidebarRect = sidebarEl.getBoundingClientRect();
      sidebarResizePointerId = e.pointerId;
      sidebarResizeStartClientX = e.clientX;
      sidebarResizeStartWidth = Math.round(sidebarRect.width) || currentSidebarWidth;
      document.body.classList.add('is-resizing-sidebar');
      setSidebarResizeActive(true);
      try { sidebarResizerEl.setPointerCapture(e.pointerId); } catch (err) {}
      window.addEventListener('pointermove', handleSidebarResizeMove);
      window.addEventListener('pointerup', endSidebarResize);
      window.addEventListener('mouseup', endSidebarResize);
      window.addEventListener('pointercancel', endSidebarResize);
      window.addEventListener('pointerdown', endSidebarResize, true);
      window.addEventListener('blur', endSidebarResize);
      sidebarResizerEl.focus();
    });

    sidebarResizerEl.addEventListener('dblclick', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (sidebarCollapsed) {
        setSidebarCollapsed(false);
        return;
      }
      applySidebarWidth(SIDEBAR_WIDTH_DEFAULT);
      persistSidebarWidth(SIDEBAR_WIDTH_DEFAULT);
      sendViewResize();
    });

    sidebarResizerEl.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      sidebarResizerEl.classList.add('is-keyboard-resizing');
      e.preventDefault();
      const growing = sidebarEl.dataset.edge === 'right' ? e.key === 'ArrowLeft' : e.key === 'ArrowRight';
      if (sidebarCollapsed) {
        if (growing) setSidebarCollapsed(false);
        return;
      }
      const desired = currentSidebarWidth + (growing ? SIDEBAR_WIDTH_STEP : -SIDEBAR_WIDTH_STEP);
      if (!growing && desired < SIDEBAR_WIDTH_MIN) {
        setSidebarCollapsed(true);
        return;
      }
      const next = applySidebarWidth(desired);
      persistSidebarWidth(next);
      sendViewResize();
    });
  }

  // Double click on empty space in any panel opens a new tab; Shift replaces
  // the active tab with the new-tab page in place. Tabs, bookmarks, widget
  // controls and panels acting as the window titlebar keep their own
  // double-click behaviour.
  const PANEL_DBLCLICK_PANEL_SELECTOR = '.chrome-panel, #sidebar, #header-bar';
  const PANEL_DBLCLICK_BLOCKER = '.tab, .bookmark-item, .bookmark-folder, .shortcut-btn, .sidebar-resizer, .panel-resizer, .panel-widget-remove, .panel-widget-width-resizer, button, a, input, textarea, select, [contenteditable="true"], .history-panel, .downloads-panel, .quick-menu-panel, .activity-card, .napture-dropdown-menu, #napture-main-menu, #address-suggestions, #brand-menu-btn';

  document.addEventListener('dblclick', (e) => {
    if (isToolbarCustomizing) return;
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest(PANEL_DBLCLICK_BLOCKER)) return;
    const panel = target.closest(PANEL_DBLCLICK_PANEL_SELECTOR);
    if (!panel) return;
    // The titlebar drags the window; it is never a client area.
    if (panel.classList.contains('panel-window-drag')) return;

    if (e.shiftKey) {
      const activeTab = tabs.find(t => t.id === activeTabId);
      const pinnedTabIds = new Set(pinnedSites.map(p => p.tabId));
      const bookmarkTabIds = window.getBookmarkTabIds ? new Set(window.getBookmarkTabIds()) : new Set();
      const canReplace = activeTab && !pinnedTabIds.has(activeTab.id) && !bookmarkTabIds.has(activeTab.id);
      if (canReplace) {
        const welcomeUrl = 'napture://welcome';
        activeTab.url = welcomeUrl;
        activeTab.title = 'New Tab';
        activeTab.favicon = null;
        activeTab.themeColor = null;
        activeTab.isLoading = false;
        window.naptureAPI.navigate(welcomeUrl);
        updatePageLoadingState(false);
        updateHeaderVisibility(welcomeUrl);
        updateSecurityIcon(welcomeUrl);
        updateAddressBarDisplay(welcomeUrl, activeTab.title);
        applyTintForTab(activeTab);
        renderTabs();
        return;
      }
    }

    createTab('napture://welcome', true);
  });

  // Drag from empty space in any panel and release outside that panel to open
  // a new window on the new tab screen. This mirrors dragging a tab out of the
  // window, except the new window starts with a welcome tab. The topmost
  // top-edge panel is the window titlebar, so it always drags the whole window
  // and never starts this gesture.
  const SIDEBAR_WINDOW_DRAG_PANEL_SELECTOR = '.chrome-panel, #sidebar, #header-bar';
  const SIDEBAR_WINDOW_DRAG_BLOCKER = '.tab, .bookmark-item, .bookmark-folder, .shortcut-btn, .sidebar-resizer, .panel-resizer, .panel-widget-remove, .panel-widget-width-resizer, #address-container, .napture-dropdown-menu, #napture-main-menu, button, a, input, textarea, select, [draggable="true"], [contenteditable="true"], .history-panel, .downloads-panel, .quick-menu-panel, .activity-card';

  const getSidebarDragPanel = (target) => {
    if (!target || typeof target.closest !== 'function') return null;
    const panel = target.closest(SIDEBAR_WINDOW_DRAG_PANEL_SELECTOR);
    if (!panel) return null;
    // The titlebar drags the whole window instead of opening a new one.
    if (panel.classList.contains('panel-window-drag')) return null;
    return panel;
  };

  const getSidebarDragHost = (panel) => {
    if (!panel) return null;
    if (panel.id === 'sidebar') return sidebarTopEl;
    return panel.querySelector(':scope > .panel-widgets');
  };

  const isSidebarWindowDragOrigin = (panel, host, target) => {
    if (!panel || !host || !target || !host.contains(target)) return false;
    if (target === host) return true;
    if (typeof target.closest !== 'function') return false;
    if (target.closest(SIDEBAR_WINDOW_DRAG_BLOCKER)) return false;
    return target.closest(SIDEBAR_WINDOW_DRAG_PANEL_SELECTOR) === panel;
  };

  const resetSidebarWindowDrag = () => {
    sidebarWindowDragArmed = false;
    sidebarWindowDragActive = false;
    sidebarWindowDragCanceled = false;
    if (sidebarWindowDragHost) sidebarWindowDragHost.draggable = false;
    sidebarWindowDragHost = null;
    sidebarWindowDragPanel = null;
    document.body.classList.remove('is-dragging-sidebar-window');
    removeDragGhost();
  };

  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (isToolbarCustomizing) {
      if (sidebarWindowDragArmed) resetSidebarWindowDrag();
      return;
    }

    const panel = getSidebarDragPanel(e.target);
    const host = getSidebarDragHost(panel);
    if (!panel || !host) {
      if (sidebarWindowDragArmed && !sidebarWindowDragActive) resetSidebarWindowDrag();
      return;
    }

    if (!isSidebarWindowDragOrigin(panel, host, e.target)) {
      // Tabs, pins, bookmarks and controls keep their own drag behaviour.
      host.draggable = false;
      if (sidebarWindowDragArmed && sidebarWindowDragHost === host) resetSidebarWindowDrag();
      return;
    }

    if (sidebarWindowDragArmed && sidebarWindowDragHost !== host) resetSidebarWindowDrag();
    sidebarWindowDragArmed = true;
    sidebarWindowDragCanceled = false;
    sidebarWindowDragPanel = panel;
    sidebarWindowDragHost = host;
    // Set only for this press: making the whole sidebar permanently draggable
    // would interfere with text selection and child drags.
    host.draggable = true;
  }, true);

  document.addEventListener('dragstart', (e) => {
    if (!sidebarWindowDragArmed || !sidebarWindowDragHost || e.target !== sidebarWindowDragHost) return;
    sidebarWindowDragArmed = false;
    sidebarWindowDragActive = true;
    document.body.classList.add('is-dragging-sidebar-window');
    if (e.dataTransfer) {
      e.dataTransfer.setDragImage(emptyDragImage, 0, 0);
      e.dataTransfer.effectAllowed = 'move';
      // Private type: dropping this on page content stays inert.
      e.dataTransfer.setData('application/x-napture-new-window', '1');
    }
    createDragGhost({ title: 'New Window' });
    updateDragGhostPosition(e);
  }, true);

  document.addEventListener('dragend', (e) => {
    if (!sidebarWindowDragActive) {
      if (sidebarWindowDragArmed) resetSidebarWindowDrag();
      return;
    }
    if (sidebarWindowDragHost && e.target !== sidebarWindowDragHost) return;

    const panel = sidebarWindowDragPanel;
    const canceled = sidebarWindowDragCanceled;
    resetSidebarWindowDrag();
    if (canceled || !panel) return;

    // dragend reports the release point even when the pointer was over the
    // native page view or outside the window, so the sidebar bounds decide
    // whether the gesture completed outside it.
    const x = Number.isFinite(e.clientX) ? e.clientX : 0;
    const y = Number.isFinite(e.clientY) ? e.clientY : 0;
    const rect = panel.getBoundingClientRect();
    const releasedOutside = x < rect.left || x > rect.right || y < rect.top || y > rect.bottom;
    if (releasedOutside && window.naptureAPI && typeof window.naptureAPI.openNewWindow === 'function') {
      window.naptureAPI.openNewWindow();
    }
  }, true);

  // A press that never became a drag (or a drag canceled before dragstart)
  // must leave the sidebar non-draggable again.
  document.addEventListener('mouseup', () => {
    if (sidebarWindowDragActive) return; // dragend owns the active drag
    if (sidebarWindowDragArmed) resetSidebarWindowDrag();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (sidebarWindowDragActive) sidebarWindowDragCanceled = true;
    else if (sidebarWindowDragArmed) resetSidebarWindowDrag();
  });
}

// Scroll edge fades are the design system's .nb-scroll component. The shared
// runtime (napture/scroll-mask.js, loaded before this script) tags every
// .nb-scroll region with can-scroll-* classes as it scrolls.

// --- Activity Cards Controller ---
const activityCardsContainer = document.getElementById('activity-cards-container');
const defaultBrowserCard = document.getElementById('default-browser-card');
const updateCard = document.getElementById('update-card');
const whatsNewCard = document.getElementById('whats-new-card');
const mediaCard = document.getElementById('media-card');
const updateRestartBtn = document.getElementById('update-restart-btn');
let latestUpdateCheck = null;
const makeDefaultBtn = document.getElementById('make-default-btn');

// Close buttons
const defaultBrowserCloseBtn = document.getElementById('default-browser-close-btn');
const updateCloseBtn = document.getElementById('update-close-btn');
const whatsNewCloseBtn = document.getElementById('whats-new-close-btn');
const whatsNewOpenBtn = document.getElementById('whats-new-open-btn');
const mediaCloseBtn = document.getElementById('media-close-btn');
const mediaBtnPrev = document.getElementById('media-btn-prev');
const mediaBtnPlay = document.getElementById('media-btn-play');
const mediaBtnNext = document.getElementById('media-btn-next');
const mediaBtnVolume = document.getElementById('media-btn-volume');
const mediaArtworkImg = document.getElementById('media-artwork-img');
const mediaDefaultIcon = document.getElementById('media-default-icon');
const mediaVideoContainer = document.getElementById('media-video-container');
const mediaVideoPlayer = document.getElementById('media-video-player');
const mediaVideoMinimizeBtn = document.getElementById('media-video-minimize-btn');
const mediaVideoReturnBtn = document.getElementById('media-video-return-btn');
const mediaExpandVideoBtn = document.getElementById('media-expand-video-btn');
const mediaVolumeWrapper = document.getElementById('media-volume-wrapper');
const mediaVolumePopup = document.getElementById('media-volume-popup');
const mediaVolumeTrack = document.getElementById('media-volume-track');
const mediaVolumeFill = document.getElementById('media-volume-fill');
const mediaVolumeThumb = document.getElementById('media-volume-thumb');

let isDefaultBrowserCardActive = false;
let isUpdateAvailable = false;
let isMediaActive = false;
let lastMediaSourceTabId = null;
let currentMediaVolume = 1;
let isMediaMuted = false;
let volumePopupHideTimeout = null;

let isMediaVideoMinimized = false;
let isMediaWatermarkActive = false;
let mediaWatermarkShownTabId = null;
let mediaWatermarkRefreshTimer = null;
// Focus-follow: only the focused Napture window shows the video popup.
// Unfocused windows keep shared audio controls but hide the preview, unless
// the whole app is in the background in which case playback must continue
// (issue #25).
let isWindowFocused = (typeof document !== 'undefined' && typeof document.hasFocus === 'function') ? document.hasFocus() : true;
let isAppFocused = true;
let currentMediaHasVideo = false;
let mediaPeerConnection = null;
let activeVideoStreamTabId = null;
let currentMediaVideoAspect = 0;
let mediaVideoFitFrame = null;

// Cap the whole media card at half the sidebar so the controls and tabs still
// fit. The video gets whatever remains after the fixed controls and padding;
// below that cap it keeps its own aspect ratio (no letterbox bars).
function getMediaVideoHeightLimit() {
  const sidebar = document.getElementById('sidebar');
  const sidebarHeight = sidebar ? sidebar.clientHeight : 0;
  const widgetLimit = Math.max(1, Math.round((sidebarHeight || window.innerHeight) / 2));
  if (!mediaCard || !mediaVideoContainer) return widgetLimit;

  const cardStyle = getComputedStyle(mediaCard);
  const cardPadding = (parseFloat(cardStyle.paddingTop) || 0) + (parseFloat(cardStyle.paddingBottom) || 0);
  const bottomRow = document.getElementById('media-bottom-row');
  const bottomRowHeight = bottomRow ? bottomRow.offsetHeight : 0;
  const videoStyle = getComputedStyle(mediaVideoContainer);
  const videoMargin = parseFloat(videoStyle.marginBottom) || 0;
  return Math.max(1, Math.round(widgetLimit - cardPadding - bottomRowHeight - videoMargin));
}

function applyMediaVideoFit() {
  if (!mediaVideoContainer) return;
  if (mediaVideoContainer.classList.contains('hidden')) return;
  const width = mediaVideoContainer.clientWidth;
  if (!width) return;

  let aspect = currentMediaVideoAspect;
  if (!(aspect > 0) && mediaVideoPlayer && mediaVideoPlayer.naturalWidth && mediaVideoPlayer.naturalHeight) {
    aspect = mediaVideoPlayer.naturalWidth / mediaVideoPlayer.naturalHeight;
    currentMediaVideoAspect = aspect;
  }
  if (!(aspect > 0)) aspect = 16 / 9;

  const maxHeight = getMediaVideoHeightLimit();
  mediaVideoContainer.style.aspectRatio = `${aspect}`;
  mediaVideoContainer.style.maxHeight = `${maxHeight}px`;
  // At the cap the media can no longer grow, so object-fit: contain is
  // allowed to letterbox the remainder instead.
  mediaVideoContainer.classList.toggle('is-height-capped', width / aspect > maxHeight + 0.5);
}

function scheduleMediaVideoFit() {
  if (mediaVideoFitFrame) cancelAnimationFrame(mediaVideoFitFrame);
  mediaVideoFitFrame = requestAnimationFrame(() => {
    mediaVideoFitFrame = null;
    applyMediaVideoFit();
  });
}

function setMediaVideoSize(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (w > 0 && h > 0) {
    currentMediaVideoAspect = w / h;
  }
  scheduleMediaVideoFit();
}

if (mediaVideoPlayer) {
  mediaVideoPlayer.addEventListener('load', scheduleMediaVideoFit);
}

if (typeof ResizeObserver !== 'undefined' && mediaCard) {
  let lastMediaCardWidth = 0;
  const mediaCardObserver = new ResizeObserver((entries) => {
    const entry = entries && entries[0];
    const width = entry && entry.contentRect ? entry.contentRect.width : mediaCard.clientWidth;
    if (Math.abs(width - lastMediaCardWidth) < 1) return;
    lastMediaCardWidth = width;
    scheduleMediaVideoFit();
  });
  mediaCardObserver.observe(mediaCard);
}

function showVolumePopup() {
  if (!mediaVolumePopup) return;
  mediaVolumePopup.classList.add('visible');
  if (volumePopupHideTimeout) {
    clearTimeout(volumePopupHideTimeout);
  }
  volumePopupHideTimeout = setTimeout(() => {
    if (mediaVolumeWrapper && !mediaVolumeWrapper.matches(':hover')) {
      mediaVolumePopup.classList.remove('visible');
    }
  }, 1500);
}

function updateVolumeVisualizer(vol, muted) {
  if (typeof vol === 'number' && !isNaN(vol)) {
    currentMediaVolume = Math.max(0, Math.min(1, vol));
  }
  if (typeof muted === 'boolean') {
    isMediaMuted = muted;
  } else if (currentMediaVolume === 0) {
    isMediaMuted = true;
  }

  const pct = Math.round(currentMediaVolume * 100);
  if (mediaVolumeFill) {
    mediaVolumeFill.style.height = isMediaMuted ? '0%' : `${pct}%`;
  }
  if (mediaVolumeThumb) {
    mediaVolumeThumb.style.bottom = isMediaMuted ? '0%' : `${pct}%`;
  }
  if (mediaVolumePopup) {
    mediaVolumePopup.classList.toggle('is-muted', isMediaMuted);
  }

  // Update Volume Icon
  if (mediaBtnVolume) {
    const volumeState = isMediaMuted || currentMediaVolume === 0
      ? 'mute'
      : (currentMediaVolume < 0.35 ? 'low' : (currentMediaVolume < 0.7 ? 'medium' : 'high'));
    const volumeKey = `${volumeState}:${pct}`;
    // Re-writing the icon markup re-created its SVG nodes on every refresh;
    // switching tabs re-ran this often enough to visibly redraw the widget.
    const volSvg = mediaBtnVolume.dataset.volumeState === volumeKey
      ? null
      : mediaBtnVolume.querySelector('svg');
    mediaBtnVolume.dataset.volumeState = volumeKey;
    if (volSvg) {
      if (isMediaMuted || currentMediaVolume === 0) {
        volSvg.innerHTML = '<path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73 4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>';
        mediaBtnVolume.title = t('volume_unmute_tip');
        mediaBtnVolume.setAttribute('aria-label', t('volume_unmute'));
      } else if (currentMediaVolume < 0.35) {
        volSvg.innerHTML = '<path d="M7 9v6h4l5 5V4l-5 5H7z"/>';
        mediaBtnVolume.title = t('volume_level_tip', { percent: pct });
        mediaBtnVolume.setAttribute('aria-label', t('volume_level', { percent: pct }));
      } else if (currentMediaVolume < 0.7) {
        volSvg.innerHTML = '<path d="M5 9v6h4l5 5V4L9 9H5zm11.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/>';
        mediaBtnVolume.title = t('volume_level_tip', { percent: pct });
        mediaBtnVolume.setAttribute('aria-label', t('volume_level', { percent: pct }));
      } else {
        volSvg.innerHTML = '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>';
        mediaBtnVolume.title = t('volume_level_tip', { percent: pct });
        mediaBtnVolume.setAttribute('aria-label', t('volume_level', { percent: pct }));
      }
    }
  }
}

function updateActivityCardsVisibility() {
  const container = document.getElementById('activity-cards-container');
  if (!container) return;
  const historyPanel = document.getElementById('history-panel');
  const downloadsPanel = document.getElementById('downloads-panel');
  const previousHidden = container.classList.contains('hidden');

  const isAnyPanelOpen = (historyPanel && !historyPanel.classList.contains('hidden')) ||
                         (downloadsPanel && !downloadsPanel.classList.contains('hidden'));

  let nextHidden;
  if (isAnyPanelOpen) {
    nextHidden = true;
  } else {
    const hasVisibleCards = Array.from(container.querySelectorAll('.activity-card'))
      .some(card => !card.classList.contains('hidden') && !card.classList.contains('dismissed'));
    nextHidden = !hasVisibleCards;
  }

  container.classList.toggle('hidden', nextHidden);
  if (previousHidden !== nextHidden) scheduleMediaWatermarkRefresh();
}

// Widget Close Logic
if (defaultBrowserCloseBtn) {
  defaultBrowserCloseBtn.addEventListener('click', () => {
    isDefaultBrowserCardActive = false;
    defaultBrowserCard.classList.add('hidden');
    defaultBrowserCard.classList.add('dismissed');
    updateActivityCardsVisibility();
  });
}

if (updateCloseBtn) {
  updateCloseBtn.addEventListener('click', () => {
    isUpdateAvailable = false;
    updateCard.classList.add('hidden');
    updateCard.classList.add('dismissed');
    updateActivityCardsVisibility();
  });
}

// The What's New card is a follow-up to the full screen page: dismissing that
// page leaves this card until the user dismisses it too. Main owns the stored
// per-version state, so a reload or restart restores the same card.
let whatsNewCardPreview = false;

function applyWhatsNewCardState(show, options) {
  if (!whatsNewCard) return;
  whatsNewCardPreview = !!show && !!(options && options.preview);
  if (show) {
    whatsNewCard.classList.remove('hidden');
    whatsNewCard.classList.remove('dismissed');
  } else {
    whatsNewCard.classList.add('hidden');
    whatsNewCard.classList.add('dismissed');
  }
  updateActivityCardsVisibility();
}

if (whatsNewCloseBtn) {
  whatsNewCloseBtn.addEventListener('click', () => {
    const preview = whatsNewCardPreview;
    applyWhatsNewCardState(false);
    if (preview) return;
    try {
      if (window.naptureAPI && window.naptureAPI.dismissWhatsNewCard) {
        Promise.resolve(window.naptureAPI.dismissWhatsNewCard()).catch(() => {});
      }
    } catch (e) {}
  });
}

if (whatsNewOpenBtn) {
  whatsNewOpenBtn.addEventListener('click', () => {
    try {
      if (window.naptureAPI && window.naptureAPI.openWhatsNew) {
        Promise.resolve(window.naptureAPI.openWhatsNew({ preview: whatsNewCardPreview })).catch(() => {});
      }
    } catch (e) {}
  });
}

if (window.naptureAPI && window.naptureAPI.onWhatsNewCard) {
  window.naptureAPI.onWhatsNewCard((data) => {
    applyWhatsNewCardState(!!(data && data.show), { preview: !!(data && data.preview) });
  });
}

async function initWhatsNewCard() {
  if (!whatsNewCard || !window.naptureAPI || typeof window.naptureAPI.getWhatsNewCardState !== 'function') return;
  try {
    const state = await window.naptureAPI.getWhatsNewCardState();
    if (state && state.show) applyWhatsNewCardState(true);
  } catch (e) {}
}

setTimeout(initWhatsNewCard, 400);

if (mediaCloseBtn) {
  mediaCloseBtn.addEventListener('click', () => {
    isMediaActive = false;
    stopVideoStream();
    mediaCard.classList.add('hidden');
    mediaCard.classList.add('dismissed');
    mediaCard.classList.remove('has-video');
    if (mediaVideoContainer) mediaVideoContainer.classList.add('hidden');
    if (mediaExpandVideoBtn) mediaExpandVideoBtn.classList.add('hidden');
    updateActivityCardsVisibility();
  });
}

// Video Multimedia Stream Handlers
function startVideoStream(tabId) {
  if (!window.naptureAPI || !window.naptureAPI.startMediaVideoStream) return;
  if (!tabId) return;
  if (activeTabId && activeTabId === tabId) return;
  // Shared widget: tabId may live in another window — allow remote streams
  // so the preview shows actual frames instead of a black box.
  lastMediaSourceTabId = tabId;
  if (activeVideoStreamTabId === tabId) return;

  activeVideoStreamTabId = tabId;
  window.naptureAPI.startMediaVideoStream(tabId);
}

function stopVideoStream() {
  if (typeof hideMediaWatermark === 'function') hideMediaWatermark();
  // Only tell main to stop a preview stream that is actually running. Main runs
  // page-side recovery for every stop request, and refreshMediaInfo calls this
  // on each update, so a bare request flashed the player UI of a video that was
  // playing in another window (issue #58).
  if (activeVideoStreamTabId && window.naptureAPI && window.naptureAPI.stopMediaVideoStream) {
    window.naptureAPI.stopMediaVideoStream(activeVideoStreamTabId);
  }
  activeVideoStreamTabId = null;
  if (mediaVideoPlayer) {
    mediaVideoPlayer.src = '';
  }
}

function returnVideoToPage() {
  const targetTabId = lastMediaSourceTabId;
  if (targetTabId && Array.isArray(tabs) && tabs.some(t => t.id === targetTabId)) {
    stopVideoStream();
    if (mediaCard) {
      mediaCard.classList.remove('has-video');
    }
    if (mediaVideoContainer) {
      mediaVideoContainer.classList.add('hidden');
    }
    if (typeof switchTab === 'function') {
      switchTab(targetTabId);
    }
  }
}

if (window.naptureAPI && window.naptureAPI.onMediaVideoFrame) {
  window.naptureAPI.onMediaVideoFrame((data) => {
    if (data && activeVideoStreamTabId && data.tabId === activeVideoStreamTabId && data.frame) {
      if (mediaVideoPlayer && !isMediaWatermarkActive) {
        mediaVideoPlayer.src = data.frame;
      }
      setMediaVideoSize(data.width, data.height);
    }
  });
}

function sendMediaWatermarkRequest(payload) {
  try {
    if (window.naptureAPI && typeof window.naptureAPI.setMediaWatermark === 'function') {
      window.naptureAPI.setMediaWatermark(payload);
    }
  } catch (e) {}
}

// True when the active widgets area is expanded and actually on screen, so the
// media card can draw its own inline video. In compact icon form (horizontal
// bar, collapsed rail, narrow panel) or when the widget is unplaced/hidden the
// video moves to the click-through bottom-right watermark preview instead.
function widgetCanDisplayInlineVideo() {
  if (typeof document === 'undefined' || !document.getElementById) return true;
  const container = document.getElementById('activity-cards-container');
  if (!container) return false;
  if (container.classList.contains('is-active-widget-unplaced')) return false;
  if (container.classList.contains('hidden')) return false;
  const content = typeof container.closest === 'function' ? container.closest('.active-widgets-content') : null;
  if (!content) return false;
  if (content.classList.contains('is-compact')) return false;
  const panel = typeof content.closest === 'function' ? content.closest('.chrome-panel') : null;
  if (panel) {
    if (panel.classList.contains('panel-collapsed')) return false;
    if (panel.dataset && panel.dataset.panelRemoved === 'true') return false;
    if (panel.style && panel.style.display === 'none') return false;
    if (panel.classList.contains('panel-auto-hide') && !panel.classList.contains('panel-auto-hide-shown')) return false;
  }
  return true;
}

function showMediaWatermark(tabId) {
  if (!tabId) return;
  isMediaWatermarkActive = true;
  if (mediaVideoPlayer) mediaVideoPlayer.src = '';
  if (mediaWatermarkShownTabId === tabId) return;
  mediaWatermarkShownTabId = tabId;
  sendMediaWatermarkRequest({ visible: true, tabId, aspect: currentMediaVideoAspect });
}

function hideMediaWatermark() {
  const shouldHide = isMediaWatermarkActive || !!mediaWatermarkShownTabId;
  isMediaWatermarkActive = false;
  mediaWatermarkShownTabId = null;
  if (!shouldHide) return;
  sendMediaWatermarkRequest({ visible: false });
}

function scheduleMediaWatermarkRefresh() {
  if (mediaWatermarkRefreshTimer) clearTimeout(mediaWatermarkRefreshTimer);
  mediaWatermarkRefreshTimer = setTimeout(() => {
    mediaWatermarkRefreshTimer = null;
    if (typeof refreshMediaInfo === 'function') refreshMediaInfo();
  }, 60);
}

if (mediaVideoReturnBtn) {
  mediaVideoReturnBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    returnVideoToPage();
  });
}

if (mediaVideoContainer) {
  mediaVideoContainer.addEventListener('click', (e) => {
    if (e.target.closest('#media-video-minimize-btn') || e.target.closest('#media-video-return-btn')) return;
    returnVideoToPage();
  });
}

if (mediaArtworkImg) {
  mediaArtworkImg.addEventListener('click', (e) => {
    e.stopPropagation();
    returnVideoToPage();
  });
}

if (mediaVideoMinimizeBtn) {
  mediaVideoMinimizeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    isMediaVideoMinimized = true;
    refreshMediaInfo();
  });
}

if (mediaExpandVideoBtn) {
  mediaExpandVideoBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    isMediaVideoMinimized = false;
    refreshMediaInfo();
  });
}

// 1. Default Browser Check
async function checkDefaultBrowser() {
  if (window.naptureAPI && window.naptureAPI.isDefaultBrowser && defaultBrowserCard) {
    try {
      const isDefault = await window.naptureAPI.isDefaultBrowser();
      if (!isDefault && !defaultBrowserCard.classList.contains('dismissed')) {
        isDefaultBrowserCardActive = true;
        defaultBrowserCard.classList.remove('hidden');
      } else {
        isDefaultBrowserCardActive = false;
        defaultBrowserCard.classList.add('hidden');
      }
      updateActivityCardsVisibility();
    } catch(e) {}
  }
}

if (makeDefaultBtn) {
  makeDefaultBtn.addEventListener('click', () => {
    if (window.naptureAPI && window.naptureAPI.makeDefaultBrowser) {
      window.naptureAPI.makeDefaultBrowser().then(() => {
        isDefaultBrowserCardActive = false;
        defaultBrowserCard.classList.add('hidden');
        updateActivityCardsVisibility();
      });
    }
  });
}

setTimeout(checkDefaultBrowser, 2000); // Check shortly after startup

// 2. Version Update Integration
// The updater downloads an automatic update in the background after checking.
// This keeps the sidebar card in step: disabled while bytes arrive, then a
// one-click "Restart and Update" prompt once the verified package is ready.
function applyUpdateBackgroundState(state) {
  if (!latestUpdateCheck || !latestUpdateCheck.updateAvailable) return;
  if (!state || typeof state !== 'object') return;
  if (latestUpdateCheck.manual) return;
  if (state.version && latestUpdateCheck.version && state.version !== latestUpdateCheck.version) return;
  latestUpdateCheck.background_download = state;
  const phase = state.state || 'idle';
  const titleEl = document.getElementById('update-card-title');
  const downloading = phase === 'downloading' || phase === 'preparing';
  if (downloading) {
    if (updateRestartBtn) {
      updateRestartBtn.disabled = true;
      updateRestartBtn.textContent = t('update_downloading_background');
    }
    if (titleEl) titleEl.textContent = t('new_version_available');
  } else if (phase === 'ready') {
    if (updateRestartBtn) {
      updateRestartBtn.disabled = false;
      updateRestartBtn.textContent = t('restart_and_update');
    }
    if (titleEl) titleEl.textContent = t('update_ready_title');
    isUpdateAvailable = true;
    if (updateCard) {
      updateCard.classList.remove('hidden');
      updateCard.classList.remove('dismissed');
    }
  } else if (phase === 'error') {
    if (updateRestartBtn) {
      updateRestartBtn.disabled = false;
      updateRestartBtn.textContent = t('update_retry_download');
    }
    if (titleEl) titleEl.textContent = t('new_version_available');
  } else if (phase === 'cancelled' || phase === 'idle') {
    if (updateRestartBtn) {
      updateRestartBtn.disabled = false;
      updateRestartBtn.textContent = t('install_and_update');
    }
    if (titleEl) titleEl.textContent = t('new_version_available');
  }
  updateActivityCardsVisibility();
}

if (updateRestartBtn) {
  updateRestartBtn.addEventListener('click', () => {
    // rpm/deb installs and platforms without an in-place bundle can only be
    // upgraded by downloading the published package, so don't fail silently.
    if (latestUpdateCheck && latestUpdateCheck.manual) {
      const url = latestUpdateCheck.installer_url || latestUpdateCheck.release_url;
      if (latestUpdateCheck.installer_url && window.naptureAPI && window.naptureAPI.downloadUpdatePackage) {
        updateRestartBtn.disabled = true;
        updateRestartBtn.textContent = t('status_downloading_dots');
        window.naptureAPI.downloadUpdatePackage().then(() => {
          updateRestartBtn.disabled = false;
          updateRestartBtn.textContent = t('update_downloaded');
        }).catch(() => {
          updateRestartBtn.disabled = false;
          updateRestartBtn.textContent = t('update_retry_download');
        });
      } else if (url && window.naptureAPI && window.naptureAPI.openExternal) {
        window.naptureAPI.openExternal(url);
      }
      return;
    }
    if (window.naptureAPI && window.naptureAPI.installUpdate) {
      updateRestartBtn.disabled = true;
      updateRestartBtn.textContent = t('update_installing');
      window.naptureAPI.installUpdate().then((result) => {
        // The dev console's simulated installer finishes without a restart.
        if (result && result.simulated) {
          updateRestartBtn.disabled = false;
          updateRestartBtn.textContent = t('install_and_update');
          return;
        }
        if (result && result.cancelled) {
          updateRestartBtn.disabled = false;
          updateRestartBtn.textContent = t('install_and_update');
        }
      }).catch(err => {
        console.error(err);
        updateRestartBtn.disabled = false;
        updateRestartBtn.textContent = t('update_retry_install');
      });
    }
  });
}

function runUpdateCheck() {
  if (window.naptureAPI && window.naptureAPI.checkForUpdates) {
    window.naptureAPI.checkForUpdates().then(res => {
      latestUpdateCheck = res || null;
      if (res && res.updateAvailable) {
        isUpdateAvailable = true;
        if (updateRestartBtn) {
          updateRestartBtn.disabled = false;
          updateRestartBtn.textContent = res.manual ? 'Download Update' : 'Install and Update';
        }
        if (res.manual) {
          const titleEl = document.getElementById('update-card-title');
          if (titleEl) titleEl.textContent = t('new_version_available');
        } else if (res.background_download && res.background_download.state) {
          applyUpdateBackgroundState(res.background_download);
        }
        if (updateCard) updateCard.classList.remove('hidden');
      } else {
        isUpdateAvailable = false;
        if (updateCard) updateCard.classList.add('hidden');
      }
      updateActivityCardsVisibility();
    }).catch(() => {
      isUpdateAvailable = false;
      if (updateCard) updateCard.classList.add('hidden');
      updateActivityCardsVisibility();
    });
  }
}

function checkUpdates() {
  const api = window.naptureAPI;
  if (!api || !api.checkForUpdates) return;
  // Flatpak builds are updated by Flatpak, so the sidebar update card stays
  // hidden and no update request is sent.
  if (typeof api.isFlatpak === 'function') {
    let flatpakResult = null;
    try {
      flatpakResult = api.isFlatpak();
    } catch (e) {}
    if (flatpakResult && typeof flatpakResult.then === 'function') {
      flatpakResult.then((flatpak) => {
        if (flatpak) {
          isUpdateAvailable = false;
          if (updateCard) updateCard.classList.add('hidden');
          updateActivityCardsVisibility();
          return;
        }
        runUpdateCheck();
      }).catch(() => runUpdateCheck());
      return;
    }
  }
  runUpdateCheck();
}

if (window.naptureAPI && window.naptureAPI.onUpdateDownloadState) {
  window.naptureAPI.onUpdateDownloadState((state) => {
    if (!state || !latestUpdateCheck || !latestUpdateCheck.updateAvailable) return;
    applyUpdateBackgroundState(state);
  });
}

// Check for updates on startup and every 30 minutes
checkUpdates();
setInterval(checkUpdates, 30 * 60 * 1000);

// Development console overrides: force a sidebar card into view without waiting
// for the real signal. The cards keep their own dismissed bookkeeping.
function applyDevWidgetState(widget, visible) {
  const card = widget === 'update'
    ? updateCard
    : (widget === 'defaultBrowser' ? defaultBrowserCard : null);
  if (!card) return;
  card.classList.toggle('hidden', !visible);
  card.classList.toggle('dismissed', !visible);
  if (widget === 'update') isUpdateAvailable = !!visible;
  if (widget === 'defaultBrowser') isDefaultBrowserCardActive = !!visible;
  updateActivityCardsVisibility();
}

if (window.naptureAPI && window.naptureAPI.onDevConsoleEvent) {
  window.naptureAPI.onDevConsoleEvent((data) => {
    if (!data || typeof data !== 'object') return;
    if (data.type === 'check-updates') { checkUpdates(); return; }
    if (data.type === 'widget') applyDevWidgetState(data.widget, !!data.visible);
  });
}

// Settings > Developer seeds the tab strip and pinned sites through the same
// tab APIs the user drives. Main sends this event only from unpackaged builds.
if (window.naptureAPI && window.naptureAPI.onDevSeedAction) {
  window.naptureAPI.onDevSeedAction(async (payload) => {
    if (!payload || typeof payload !== 'object') return;
    try {
      const prefix = payload.tabPrefix || 'dev-seed-';
      const sameUrl = (a, b) => String(a || '').trim().replace(/\/+$/, '') === String(b || '').trim().replace(/\/+$/, '');

      if (payload.action === 'clear') {
        for (const tab of tabs.slice()) {
          if (tab && typeof tab.id === 'string' && tab.id.indexOf(prefix) === 0) closeTab(tab.id);
        }
        for (const pin of payload.pins || []) {
          if (pin && typeof unpinPinnedSite === 'function') unpinPinnedSite(pin);
        }
        if (typeof renderPinnedSites === 'function') renderPinnedSites();
        if (typeof loadBookmarks === 'function') await loadBookmarks();
        if (typeof renderCustomBookmarks === 'function') renderCustomBookmarks();
        renderTabs();
        return;
      }

      if (payload.replaceTabs) {
        const pinnedTabIds = new Set(pinnedSites.map((pin) => pin.tabId));
        for (const tab of tabs.slice()) {
          if (!tab || pinnedTabIds.has(tab.id) || isWelcomeUrl(tab.url)) continue;
          closeTab(tab.id);
        }
      }

      const createdTabIds = [];
      for (const seed of payload.tabs || []) {
        if (!seed || !seed.url) continue;
        const existing = tabs.find((tab) => tab && tab.url && sameUrl(tab.url, seed.url) &&
          normalizeContainerId(tab.containerId) === normalizeContainerId(seed.containerId));
        const tabId = existing
          ? existing.id
          : createTab(seed.url, false, seed.tabId || null, true, true, seed.containerId || null);
        createdTabIds.push(tabId);
      }

      // Pins adopt the matching seeded tab, so pinning does not start another
      // load for every shortcut.
      for (const pin of payload.pins || []) {
        if (!pin || !pin.url) continue;
        if (pinnedSites.some((site) => sameUrl(site.url, pin.url))) continue;
        const openTab = tabs.find((tab) => tab && tab.url && sameUrl(tab.url, pin.url));
        addPinnedSite(pin.title || pin.url, pin.url, pin.favicon || null, openTab ? openTab.id : null, pin.containerId || null);
      }

      if (typeof loadBookmarks === 'function') await loadBookmarks();
      if (typeof renderCustomBookmarks === 'function') renderCustomBookmarks();
      renderTabs();
      if (createdTabIds.length > 0) switchTab(createdTabIds[0]);
    } catch (err) {
      console.error('Failed to apply the developer seed:', err);
    }
  });
}

// 3. Multimedia Controls & Artwork
// Rapid refreshes (focus moves, media events) can overlap; only the newest
// request may apply its result, otherwise an older async check can re-show the
// preview in a window that has already lost focus.
let mediaInfoRequestSeq = 0;
function refreshMediaInfo(infoOverride) {
  const requestSeq = ++mediaInfoRequestSeq;
  const handleInfo = async (info) => {
    if (requestSeq !== mediaInfoRequestSeq) return;
    // Shared widget: info.tabId may live in another window (e.g. YouTube on
    // monitor 2). Do NOT discard remote tabs — main only sends info for tabs
    // that still exist somewhere.

    if (info && (info.playing || info.artwork || info.hasVideo)) {
      // If the media source tab has changed, reset the dismissed and minimized states
      if (info.tabId && lastMediaSourceTabId !== info.tabId) {
        if (mediaCard) mediaCard.classList.remove('dismissed');
        lastMediaSourceTabId = info.tabId;
        isMediaVideoMinimized = false;
      }

      if (mediaCard && mediaCard.classList.contains('dismissed')) {
        isMediaActive = false;
        stopVideoStream();
      } else {
        isMediaActive = true;
        if (mediaCard) mediaCard.classList.remove('hidden');
      }

      currentMediaHasVideo = !!(info.hasVideo);
      // The container may still be hidden from the previous idle state; sync it
      // before deciding whether the widget can draw the video inline.
      updateActivityCardsVisibility();

      // Check if currently viewing the tab where media is playing.
      // Remote tabs (owned by another window, shown as an overlay placeholder)
      // do NOT count — the video is not actually visible here, so the popup
      // should still follow focus to this window.
      const isLocalMediaTab = !(Array.isArray(tabs) && tabs.length > 0) || tabs.some(t => t.id === info.tabId);
      const isCurrentlyOnPlayingTab = !!(activeTabId && info.tabId && activeTabId === info.tabId && isLocalMediaTab);

      // Show video only when NO window is displaying the playing tab, on the
      // focused window, on a different local tab, not user-minimized.
      // If any window has the playing tab open (e.g. Window A is watching it
      // while you click over to Window B), the popup stays hidden everywhere
      // because the video is already visible.
      const preliminaryShow = currentMediaHasVideo && !isCurrentlyOnPlayingTab && !isMediaVideoMinimized && isMediaActive && canShowMediaPreview();
      let playingTabVisibleAnywhere = false;
      if (preliminaryShow && info.tabId) {
        try {
          if (window.naptureAPI && window.naptureAPI.isMediaTabVisible) {
            playingTabVisibleAnywhere = !!(await window.naptureAPI.isMediaTabVisible(info.tabId));
          }
        } catch (e) { playingTabVisibleAnywhere = false; }
      }
      // A newer refresh started while this one awaited main; drop the result.
      if (requestSeq !== mediaInfoRequestSeq) return;
      const shouldShowVideo = preliminaryShow && !playingTabVisibleAnywhere;
      const canDisplayInlineVideo = shouldShowVideo && widgetCanDisplayInlineVideo();
      const shouldShowWatermark = shouldShowVideo && !canDisplayInlineVideo;

      if (canDisplayInlineVideo) {
        hideMediaWatermark();
        if (mediaCard) mediaCard.classList.add('has-video');
        if (mediaVideoContainer) mediaVideoContainer.classList.remove('hidden');
        if (mediaExpandVideoBtn) mediaExpandVideoBtn.classList.add('hidden');
        scheduleMediaVideoFit();
        startVideoStream(info.tabId);
      } else if (shouldShowWatermark) {
        if (mediaCard) mediaCard.classList.remove('has-video');
        if (mediaVideoContainer) mediaVideoContainer.classList.add('hidden');
        if (mediaExpandVideoBtn) mediaExpandVideoBtn.classList.add('hidden');
        showMediaWatermark(info.tabId);
        startVideoStream(info.tabId);
      } else {
        hideMediaWatermark();
        if (mediaCard) mediaCard.classList.remove('has-video');
        if (mediaVideoContainer) mediaVideoContainer.classList.add('hidden');
        stopVideoStream();

        // On a different tab with video available but user-minimized: show up arrow on thumbnail hover
        // (focused window only, and only when no window is displaying the playing tab).
        const canExpandVideo = currentMediaHasVideo && !isCurrentlyOnPlayingTab && isMediaVideoMinimized && isMediaActive && canShowMediaPreview() && !playingTabVisibleAnywhere;
        if (mediaExpandVideoBtn) {
          if (canExpandVideo) {
            mediaExpandVideoBtn.classList.remove('hidden');
          } else {
            mediaExpandVideoBtn.classList.add('hidden');
          }
        }
      }

      // Update Play/Pause Icon: When playing -> show Pause button (||). When paused -> show Play button (>).
      if (mediaBtnPlay) {
        const isPlaying = !!info.playing;
        const playState = isPlaying ? 'playing' : 'paused';
        // Re-writing the icon markup re-created its SVG nodes on every
        // refresh, so the widget visibly redrew on each tab switch (#129).
        const playSvg = mediaBtnPlay.dataset.playState === playState
          ? null
          : mediaBtnPlay.querySelector('svg');
        mediaBtnPlay.dataset.playState = playState;
        if (playSvg) {
          playSvg.innerHTML = isPlaying
            ? '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>'
            : '<path d="M8 5v14l11-7z"/>';
        }
        mediaBtnPlay.title = isPlaying ? t('pause') : t('play');
        mediaBtnPlay.setAttribute('aria-label', isPlaying ? t('pause') : t('play'));
      }

      // Update Volume & Mute State
      const vol = typeof info.volume === 'number' ? info.volume : currentMediaVolume;
      const muted = (typeof info.muted === 'boolean') ? info.muted : isMediaMuted;
      updateVolumeVisualizer(vol, muted);

      // Update Thumbnail / Artwork
      if (info.artwork && mediaArtworkImg) {
        // Re-assigning an unchanged src re-requested the artwork and flashed
        // the widget; only update the image when the track's art changed.
        if (mediaArtworkImg.getAttribute('src') !== info.artwork) {
          mediaArtworkImg.src = info.artwork;
        }
        mediaArtworkImg.classList.remove('hidden');
        if (mediaDefaultIcon) mediaDefaultIcon.style.display = 'none';
      } else {
        if (mediaArtworkImg) mediaArtworkImg.classList.add('hidden');
        if (mediaDefaultIcon) mediaDefaultIcon.style.display = 'block';
      }
    } else {
      isMediaActive = false;
      stopVideoStream();
      if (mediaCard) {
        mediaCard.classList.add('hidden');
        mediaCard.classList.remove('has-video');
      }
      if (mediaVideoContainer) mediaVideoContainer.classList.add('hidden');
      if (mediaExpandVideoBtn) mediaExpandVideoBtn.classList.add('hidden');
      if (mediaArtworkImg) mediaArtworkImg.classList.add('hidden');
      if (mediaDefaultIcon) mediaDefaultIcon.style.display = 'block';
    }
    updateActivityCardsVisibility();
  };

  if (infoOverride) {
    handleInfo(infoOverride);
    return;
  }

  if (!window.naptureAPI || !window.naptureAPI.getActiveMediaInfo) return;

  window.naptureAPI.getActiveMediaInfo().then(info => {
    handleInfo(info);
  }).catch(() => {
    isMediaActive = false;
    stopVideoStream();
    if (mediaCard) {
      mediaCard.classList.add('hidden');
      mediaCard.classList.remove('has-video');
    }
    if (mediaVideoContainer) mediaVideoContainer.classList.add('hidden');
    if (mediaExpandVideoBtn) mediaExpandVideoBtn.classList.add('hidden');
    updateActivityCardsVisibility();
  });
}

// The video preview belongs to the focused Napture window, but a background
// window keeps it while the whole app is out of focus: clicking another
// application does not hide the window from the screen, so playback has to
// continue there (issue #25).
function canShowMediaPreview() {
  return isWindowFocused || !isAppFocused;
}

// Focus-follow for the video popup: only the focused Napture window shows the
// preview. NOTE: DOM window focus/blur flickers when clicking between the
// sidebar and the page view inside the SAME BrowserWindow, so we use OS-level
// focus from main (os-window-focus-changed) instead. Blurred windows keep
// shared audio controls; only a focus switch to another Napture window hides
// the video, while losing focus to another application leaves it playing.
function handleOsWindowFocusChanged(focused, appFocused) {
  const nextFocused = !!focused;
  const nextAppFocused = typeof appFocused === 'boolean' ? appFocused : nextFocused;
  if (nextFocused === isWindowFocused && nextAppFocused === isAppFocused) return;

  const couldShowPreview = canShowMediaPreview();
  isWindowFocused = nextFocused;
  isAppFocused = nextAppFocused;

  if (couldShowPreview && !canShowMediaPreview()) {
    // Another Napture window took focus and now owns the shared preview.
    if (mediaCard) mediaCard.classList.remove('has-video');
    if (mediaVideoContainer) mediaVideoContainer.classList.add('hidden');
    if (mediaExpandVideoBtn) mediaExpandVideoBtn.classList.add('hidden');
    stopVideoStream();
  }
  refreshMediaInfo();
}
if (window.naptureAPI && window.naptureAPI.onOsWindowFocusChanged) {
  window.naptureAPI.onOsWindowFocusChanged((data) => {
    if (data && typeof data === 'object') {
      handleOsWindowFocusChanged(!!data.focused, typeof data.appFocused === 'boolean' ? data.appFocused : undefined);
    } else {
      handleOsWindowFocusChanged(typeof data === 'boolean' ? data : true);
    }
  });
  if (window.naptureAPI.getOsWindowFocused) {
    try {
      const maybeFocused = window.naptureAPI.getOsWindowFocused();
      if (maybeFocused && typeof maybeFocused.then === 'function') {
        maybeFocused.then((state) => {
          if (state && typeof state === 'object') {
            handleOsWindowFocusChanged(!!state.focused, typeof state.appFocused === 'boolean' ? state.appFocused : undefined);
          } else {
            handleOsWindowFocusChanged(typeof state === 'boolean' ? state : true);
          }
        }).catch(() => {});
      }
    } catch (e) {}
  }
}

// Media Control Event Listeners
if (mediaBtnPlay) {
  mediaBtnPlay.addEventListener('click', () => {
    if (window.naptureAPI && window.naptureAPI.controlMedia) {
      window.naptureAPI.controlMedia('play-pause');
      // Invert icon optimistically for instant responsiveness
      const playSvg = mediaBtnPlay.querySelector('svg');
      if (playSvg) {
        const isCurrentlyPause = playSvg.innerHTML.includes('M6 19h4V5H6v14zm8-14v14h4V5h-4z');
        const willBePlaying = !isCurrentlyPause;
        playSvg.innerHTML = willBePlaying
          ? '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>'
          : '<path d="M8 5v14l11-7z"/>';
        mediaBtnPlay.title = willBePlaying ? t('pause') : t('play');
        mediaBtnPlay.setAttribute('aria-label', willBePlaying ? t('pause') : t('play'));
      }
      setTimeout(refreshMediaInfo, 120);
    }
  });
}

if (mediaBtnNext) {
  mediaBtnNext.addEventListener('click', () => {
    if (window.naptureAPI && window.naptureAPI.controlMedia) {
      window.naptureAPI.controlMedia('next');
      setTimeout(refreshMediaInfo, 200);
    }
  });
}

if (mediaBtnPrev) {
  mediaBtnPrev.addEventListener('click', () => {
    if (window.naptureAPI && window.naptureAPI.controlMedia) {
      window.naptureAPI.controlMedia('previous');
      setTimeout(refreshMediaInfo, 200);
    }
  });
}

function handleVolumeWheel(e) {
  e.preventDefault();
  e.stopPropagation();
  if (window.naptureAPI && window.naptureAPI.controlMedia) {
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    if (isMediaMuted && delta > 0) {
      isMediaMuted = false;
    }
    currentMediaVolume = Math.max(0, Math.min(1, Math.round((currentMediaVolume + delta) * 100) / 100));
    if (currentMediaVolume === 0) {
      isMediaMuted = true;
    }
    updateVolumeVisualizer(currentMediaVolume, isMediaMuted);
    showVolumePopup();
    window.naptureAPI.controlMedia('volume', delta);
    setTimeout(refreshMediaInfo, 100);
  }
}

if (mediaBtnVolume) {
  // Click to toggle mute
  mediaBtnVolume.addEventListener('click', (e) => {
    e.stopPropagation();
    if (window.naptureAPI && window.naptureAPI.controlMedia) {
      window.naptureAPI.controlMedia('toggle-mute');
      isMediaMuted = !isMediaMuted;
      updateVolumeVisualizer(currentMediaVolume, isMediaMuted);
      showVolumePopup();
      setTimeout(refreshMediaInfo, 100);
    }
  });

  // Scroll wheel to adjust volume up / down
  mediaBtnVolume.addEventListener('wheel', handleVolumeWheel, { passive: false });
}

if (mediaVolumeWrapper) {
  mediaVolumeWrapper.addEventListener('wheel', handleVolumeWheel, { passive: false });
  mediaVolumeWrapper.addEventListener('mouseenter', () => {
    showVolumePopup();
  });
  mediaVolumeWrapper.addEventListener('mouseleave', () => {
    if (volumePopupHideTimeout) clearTimeout(volumePopupHideTimeout);
    volumePopupHideTimeout = setTimeout(() => {
      if (mediaVolumePopup) mediaVolumePopup.classList.remove('visible');
    }, 400);
  });
}

if (mediaVolumePopup) {
  const handlePopupClickOrDrag = (e) => {
    const target = mediaVolumeTrack || mediaVolumePopup;
    const rect = target.getBoundingClientRect();
    const clickY = e.clientY;
    const clampedY = Math.max(rect.top, Math.min(rect.bottom, clickY));
    const ratio = (rect.bottom - clampedY) / rect.height;
    const newVol = Math.max(0, Math.min(1, Math.round(ratio * 100) / 100));
    currentMediaVolume = newVol;
    isMediaMuted = (newVol === 0);
    updateVolumeVisualizer(currentMediaVolume, isMediaMuted);
    showVolumePopup();
    if (window.naptureAPI && window.naptureAPI.controlMedia) {
      window.naptureAPI.controlMedia('set-volume', newVol);
    }
  };

  let isDraggingPopup = false;
  mediaVolumePopup.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    isDraggingPopup = true;
    handlePopupClickOrDrag(e);
    const onMouseMove = (moveEvent) => {
      if (isDraggingPopup) handlePopupClickOrDrag(moveEvent);
    };
    const onMouseUp = () => {
      isDraggingPopup = false;
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  });
}

// Listen for media state changes from main process
if (window.naptureAPI && window.naptureAPI.onMediaStateChanged) {
  window.naptureAPI.onMediaStateChanged((data) => {
    if (data && data.mediaInfo) {
      refreshMediaInfo(data.mediaInfo);
    } else {
      refreshMediaInfo();
    }
  });
}

if (window.naptureAPI && window.naptureAPI.onMediaVolumeUpdated) {
  window.naptureAPI.onMediaVolumeUpdated((data) => {
    if (data) {
      if (typeof data.volume === 'number') currentMediaVolume = data.volume;
      if (typeof data.muted === 'boolean') isMediaMuted = data.muted;
      updateVolumeVisualizer(currentMediaVolume, isMediaMuted);
    }
    refreshMediaInfo();
  });
}

// Listen for incoming sync updates for pinned sites
if (window.naptureAPI && window.naptureAPI.onBrowserDataImported) {
  window.naptureAPI.onBrowserDataImported((data) => {
    if (data && data.importedPinnedSites && Array.isArray(data.importedPinnedSites)) {
      try {
        const unique = [];
        const seen = new Set();
        for (const p of data.importedPinnedSites) {
          if (!p || !p.url) continue;
          const clean = (p.url || '').trim().toLowerCase().replace(/\/+$/, '');
          if (!seen.has(clean)) {
            seen.add(clean);
            unique.push({
              title: p.title || t('pinned_site'),
              url: p.url,
              favicon: p.favicon || '',
              containerId: resolveStoredContainerId(p.containerId, p.url)
            });
          }
        }

        const newSavedStr = JSON.stringify(unique);
        if (newSavedStr !== localStorage.getItem('pinned-sites')) {
          localStorage.setItem('pinned-sites', newSavedStr);
        }
        if (typeof loadPinnedSites === 'function') loadPinnedSites();
        if (typeof renderPinnedSites === 'function') renderPinnedSites();
        if (typeof renderTabsAnimated === 'function') renderTabsAnimated();
      } catch (e) {
        console.error('Error applying synced pinned sites:', e);
      }
    }

    if (data && data.deviceJoined) {
      const syncCard = document.getElementById('sync-card');
      const syncMsg = document.getElementById('sync-card-message');
      if (syncCard && syncMsg) {
        syncMsg.textContent = t('sync_device_joined', { device: data.deviceJoined.deviceName || t('a_device') });
        syncCard.classList.remove('hidden');
        if (typeof updateActivityCardsVisibility === 'function') updateActivityCardsVisibility();
        
        // Auto-hide after 5 seconds
        setTimeout(() => {
          syncCard.classList.add('hidden');
          if (typeof updateActivityCardsVisibility === 'function') updateActivityCardsVisibility();
        }, 5000);
      }
    }

    if (data && data.deviceUnlinked) {
      const syncCard = document.getElementById('sync-card');
      const syncMsg = document.getElementById('sync-card-message');
      if (syncCard && syncMsg) {
        syncMsg.textContent = t('sync_device_left');
        syncCard.classList.remove('hidden');
        if (typeof updateActivityCardsVisibility === 'function') updateActivityCardsVisibility();
        
        // Auto-hide after 5 seconds
        setTimeout(() => {
          syncCard.classList.add('hidden');
          if (typeof updateActivityCardsVisibility === 'function') updateActivityCardsVisibility();
        }, 5000);
      }
    }
  });

  // Setup sync card close button
  const syncCloseBtn = document.getElementById('sync-close-btn');
  if (syncCloseBtn) {
    syncCloseBtn.addEventListener('click', () => {
      document.getElementById('sync-card').classList.add('hidden');
      if (typeof updateActivityCardsVisibility === 'function') updateActivityCardsVisibility();
    });
  }
}

// Initial check for active media status
setTimeout(refreshMediaInfo, 1000);

if (window.naptureAPI && window.naptureAPI.onResetAllCompleted) {
  window.naptureAPI.onResetAllCompleted(() => {
    try {
      localStorage.removeItem('pinned-sites');
      localStorage.removeItem('napture-bookmarks');
      pinnedSites = [];
      tabs = [];
      activeTabId = null;
      if (typeof window.customBookmarks !== 'undefined') {
        window.customBookmarks = [];
      }
      if (typeof renderPinnedSites === 'function') renderPinnedSites();
      if (typeof renderCustomBookmarks === 'function') renderCustomBookmarks();
      if (typeof createTab === 'function') {
        createTab('napture://welcome', true);
      }
    } catch (e) {
      console.error('Error handling reset-all-completed in renderer.js:', e);
    }
  });
}

if (window.naptureAPI && window.naptureAPI.onClosePopups) {
  window.naptureAPI.onClosePopups(() => {
    closeAllPopups();
    const contextMenu = document.getElementById('tab-context-menu');
    if (contextMenu) contextMenu.classList.add('hidden');
    if (typeof updateActivityCardsVisibility === 'function') {
      updateActivityCardsVisibility();
    }
  });
}

// chrome.tabs.update({ active: true }) from an extension asks the browser to
// switch tabs; the renderer owns the tab strip, so the main process forwards it.
if (window.naptureAPI && window.naptureAPI.onActivateTab) {
  window.naptureAPI.onActivateTab((payload) => {
    const tabId = payload && payload.tabId;
    if (!tabId || typeof switchTab !== 'function') return;
    if (Array.isArray(tabs) && tabs.some((tab) => tab.id === tabId)) switchTab(tabId);
  });
}

// ==========================================================================
// ==========================================================================
// Highly Customizable Toolbar Engine: Visual Customizer Sync, Clean Spacers, & Invariants
// ==========================================================================

// ==========================================================================
// Highly Customizable Toolbar Engine: Workspace Customizer, Invariants & Drag-and-Drop
// ==========================================================================

let extensionDescriptors = [];

const EXTENSION_FALLBACK_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><path d="M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v4h1.5a2.5 2.5 0 0 1 0 5H2v4a2 2 0 0 0 2 2h4v-1.5a2.5 2.5 0 0 1 5 0V22h4a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5z"></path></svg>';

function getExtensionDescriptor(extensionId) {
  if (!extensionId) return null;
  return extensionDescriptors.find((ext) => ext.id === extensionId) || null;
}

function extensionIconMarkup(ext, size) {
  const dim = size || 16;
  if (ext && ext.iconDataUrl) {
    const src = String(ext.iconDataUrl).replace(/"/g, '&quot;');
    return '<img src="' + src + '" width="' + dim + '" height="' + dim + '" class="toolbar-extension-icon" alt="">';
  }
  return EXTENSION_FALLBACK_ICON;
}

function getExtensionPaletteItems() {
  return extensionDescriptors.filter((ext) => ext.hasAction).map((ext) => ({
    id: 'ext:' + ext.id,
    type: 'extension',
    extensionId: ext.id,
    name: ext.name,
    desc: t('toolbar_desc_extension'),
    isMultiple: false,
    icon: extensionIconMarkup(ext, 16)
  }));
}

function refreshExtensionsWidget() {
  if (typeof rendererPanelLayout !== 'undefined' && rendererPanelLayout &&
      typeof rendererPanelLayout.render === 'function' && panelLayoutReady) {
    rendererPanelLayout.render();
  }
}

async function loadExtensionDescriptors() {
  if (!window.naptureAPI || !window.naptureAPI.extensionsList) return;
  try {
    const list = await window.naptureAPI.extensionsList();
    extensionDescriptors = Array.isArray(list) ? list : [];
  } catch (e) {
    extensionDescriptors = [];
  }
  if (typeof renderToolbarCustomizable === 'function') renderToolbarCustomizable();
  if (typeof isToolbarCustomizing !== 'undefined' && isToolbarCustomizing && typeof renderCustomizerWorkspace === 'function') {
    renderCustomizerWorkspace();
  }
  refreshExtensionsWidget();
}

if (typeof window !== 'undefined' && window.naptureAPI && window.naptureAPI.onExtensionsChanged) {
  window.naptureAPI.onExtensionsChanged((list) => {
    extensionDescriptors = Array.isArray(list) ? list : [];
    if (typeof renderToolbarCustomizable === 'function') renderToolbarCustomizable();
    if (typeof isToolbarCustomizing !== 'undefined' && isToolbarCustomizing && typeof renderCustomizerWorkspace === 'function') {
      renderCustomizerWorkspace();
    }
    refreshExtensionsWidget();
  });
}

const CUSTOMIZER_PALETTE_CATALOG = [
  { id: 'back-btn', type: 'system', name: t('back'), desc: t('toolbar_desc_back'), icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2.5" fill="none"><polyline points="15 18 9 12 15 6"></polyline></svg>' },
  { id: 'forward-btn', type: 'system', name: t('forward'), desc: t('toolbar_desc_forward'), icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2.5" fill="none"><polyline points="9 18 15 12 9 6"></polyline></svg>' },
  { id: 'reload-btn', type: 'system', name: t('reload'), desc: t('toolbar_desc_reload'), icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2.5" fill="none"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"></path></svg>' },
  { id: 'home-btn', type: 'system', name: t('toolbar_home'), desc: t('toolbar_desc_home'), icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2.5" fill="none"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>' },
  { id: 'downloads-btn', type: 'system', name: t('nav_downloads'), desc: t('toolbar_desc_downloads'), icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2.5" fill="none"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>' },
  { id: 'history-btn', type: 'system', name: t('history'), desc: t('toolbar_desc_history'), icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2.5" fill="none"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>' },
  { id: 'newtab-btn', type: 'system', name: t('new_tab'), desc: t('toolbar_desc_new_tab'), icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2.5" fill="none"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>' },
  { id: 'template-margin', type: 'margin', name: t('flexible_space'), desc: t('toolbar_desc_flexible_space'), isMultiple: true, icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline><polyline points="12 19 5 12 12 5"></polyline></svg>' },
  { id: 'template-separator', type: 'separator', name: t('fixed_separator'), desc: t('toolbar_desc_separator'), isMultiple: true, icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><line x1="12" y1="4" x2="12" y2="20"></line></svg>' },
  { id: 'template-link', type: 'link', name: t('custom_link'), desc: t('toolbar_desc_custom_link'), isMultiple: true, isCustomLink: true, icon: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>' }
];

let activeToolbarLayout = [];
let activeSidebarBottomLayout = [];
let isToolbarCustomizing = false;
let pendingCustomLinkZone = 'topbar';

const systemToolbarElements = {
  'back-btn': null,
  'forward-btn': null,
  'reload-btn': null,
  'home-btn': null,
  'address-container': null
};

function isMultipleAllowed(item) {
  if (!item) return false;
  const type = (item.type || '').toLowerCase();
  const id = item.id || '';
  if (type === 'margin' || type === 'spacer' || type === 'separator' || type === 'link') return true;
  if (id.startsWith('margin-') || id.startsWith('sep-') || id.startsWith('link-') || id.startsWith('template-')) return true;
  return false;
}

// Favicons come from page-controlled data, so never assign one to an element
// without validating it. Markup metacharacters are stripped (a favicon URL never
// needs them) and only http(s) URLs or base64 inline images are kept.
function getSafeFaviconUrl(value) {
  if (typeof value !== 'string') return '';
  const raw = value.replace(/[<>"']/g, '').trim();
  if (!raw) return '';
  // Inline images must be base64, which cannot carry markup or quotes.
  if (/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(raw)) return raw;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch (e) {}
  return '';
}

function getFaviconForUrl(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    let cleanUrl = url.trim();
    if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://') && !cleanUrl.startsWith('napture://') && !cleanUrl.startsWith('file://')) {
      cleanUrl = 'https://' + cleanUrl;
    }
    const parsed = new URL(cleanUrl);
    if (!parsed.hostname || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') return null;
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(parsed.hostname)}&sz=32`;
  } catch (e) {
    return null;
  }
}

function sanitizeToolbarLayout(layout) {
  if (!Array.isArray(layout) || layout.length === 0) {
    return JSON.parse(JSON.stringify(DEFAULT_TOOLBAR_LAYOUT_ITEMS));
  }

  const validTypes = new Set(['system', 'link', 'folder', 'margin', 'spacer', 'separator', 'extension']);
  const knownSystemIds = new Set([
    'brand-menu-btn', 'back-btn', 'forward-btn', 'reload-btn', 'home-btn',
    'address-container', 'downloads-btn', 'history-btn', 'bookmarks-btn', 'newtab-btn'
  ]);

  const seenIds = new Set();
  const sanitized = [];
  let hasAddressBar = false;

  for (const item of layout) {
    if (!item || typeof item !== 'object') continue;
    let { id, type, name, url, favicon, width, enabled, children, extensionId } = item;

    if (!id || typeof id !== 'string') continue;
    id = id.trim();
    if (!id) continue;

    type = typeof type === 'string' ? type.toLowerCase().trim() : 'system';
    if (!validTypes.has(type)) type = 'system';
    if (type === 'spacer') type = 'margin';

    // Deduplicate system items
    if (type === 'system' || knownSystemIds.has(id)) {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    } else {
      if (seenIds.has(id)) {
        id = `${type}-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
      }
      seenIds.add(id);
    }

    if (id === 'address-container') {
      hasAddressBar = true;
      name = name || 'Address Bar & Search';
    }

    name = typeof name === 'string' && name.trim() ? name.trim() : id;

    const cleanItem = {
      id,
      type,
      name,
      enabled: enabled !== false
    };

    if (type === 'link') {
      if (url) cleanItem.url = String(url).trim();
      cleanItem.favicon = favicon || getFaviconForUrl(cleanItem.url);
    }
    if (type === 'folder') cleanItem.children = Array.isArray(children) ? children.filter(c => c && c.id) : [];
    if (type === 'extension' && extensionId) cleanItem.extensionId = String(extensionId);
    if (width && typeof width === 'number' && width > 0) cleanItem.width = width;

    sanitized.push(cleanItem);
  }

  if (!hasAddressBar) {
    const addressItem = {
      id: 'address-container',
      type: 'system',
      name: 'Address Bar & Search',
      enabled: true
    };
    if (sanitized.length > 0) {
      sanitized.splice(Math.min(sanitized.length, 4), 0, addressItem);
    } else {
      sanitized.push(addressItem);
    }
  }

  return sanitized;
}

function sanitizeSidebarBottomLayout(layout) {
  if (!Array.isArray(layout) || layout.length === 0) {
    return JSON.parse(JSON.stringify(DEFAULT_SIDEBAR_BOTTOM_LAYOUT));
  }

  const validTypes = new Set(['system', 'link', 'folder', 'margin', 'spacer', 'separator']);
  const seenIds = new Set();
  const sanitized = [];

  for (const item of layout) {
    if (sanitized.length >= 3) break; // Enforce strict limit of 3 buttons
    if (!item || typeof item !== 'object') continue;
    let { id, type, name, url, favicon, enabled } = item;

    if (!id || typeof id !== 'string') continue;
    id = id.trim();
    if (!id || id === 'address-container') continue; // Address bar not allowed in sidebar bottom

    type = typeof type === 'string' ? type.toLowerCase().trim() : 'system';
    if (!validTypes.has(type)) type = 'system';
    if (type === 'spacer') type = 'margin';

    if (!isMultipleAllowed({ id, type })) {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    } else {
      if (seenIds.has(id)) {
        id = `${type}-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
      }
      seenIds.add(id);
    }

    sanitized.push({
      id,
      type,
      name: typeof name === 'string' && name.trim() ? name.trim() : id,
      url: url ? String(url).trim() : undefined,
      favicon: favicon || (url ? getFaviconForUrl(url) : undefined),
      enabled: enabled !== false
    });
  }

  return sanitized.slice(0, 3);
}

function enforceSingleInstanceInvariants() {
  const seenUniqueIds = new Set();

  activeToolbarLayout.forEach(item => {
    if (item && !isMultipleAllowed(item)) {
      seenUniqueIds.add(item.id);
    }
  });

  activeSidebarBottomLayout = activeSidebarBottomLayout.filter(item => {
    if (!item) return false;
    if (isMultipleAllowed(item)) return true;
    return !seenUniqueIds.has(item.id);
  });
}

function initSystemToolbarElements() {
  if (!systemToolbarElements['back-btn']) systemToolbarElements['back-btn'] = document.getElementById('back-btn');
  if (!systemToolbarElements['forward-btn']) systemToolbarElements['forward-btn'] = document.getElementById('forward-btn');
  if (!systemToolbarElements['reload-btn']) systemToolbarElements['reload-btn'] = document.getElementById('reload-btn');
  if (!systemToolbarElements['home-btn']) systemToolbarElements['home-btn'] = document.getElementById('home-btn');
  if (!systemToolbarElements['address-container']) systemToolbarElements['address-container'] = document.getElementById('address-container');
}

function loadToolbarState() {
  try {
    let saved = null;
    if (currentSettings && currentSettings.toolbarLayout) {
      saved = typeof currentSettings.toolbarLayout === 'string' ? JSON.parse(currentSettings.toolbarLayout) : currentSettings.toolbarLayout;
    } else if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem('napture-toolbar-layout');
      if (raw) saved = JSON.parse(raw);
    }
    activeToolbarLayout = sanitizeToolbarLayout(saved);
  } catch (e) {
    activeToolbarLayout = JSON.parse(JSON.stringify(DEFAULT_TOOLBAR_LAYOUT_ITEMS));
  }
}

function saveToolbarState() {
  activeToolbarLayout = sanitizeToolbarLayout(activeToolbarLayout);
  enforceSingleInstanceInvariants();
  const jsonStr = JSON.stringify(activeToolbarLayout);
  if (currentSettings) {
    currentSettings.toolbarLayout = jsonStr;
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('napture-toolbar-layout', jsonStr);
  }
  if (window.naptureAPI && window.naptureAPI.saveSetting) {
    window.naptureAPI.saveSetting('toolbarLayout', jsonStr);
  }
}

function loadSidebarBottomState() {
  try {
    let saved = null;
    if (currentSettings && currentSettings.sidebarBottomLayout) {
      saved = typeof currentSettings.sidebarBottomLayout === 'string' ? JSON.parse(currentSettings.sidebarBottomLayout) : currentSettings.sidebarBottomLayout;
    } else if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem('napture-sidebar-bottom-layout');
      if (raw) saved = JSON.parse(raw);
    }
    activeSidebarBottomLayout = sanitizeSidebarBottomLayout(saved);
  } catch (e) {
    activeSidebarBottomLayout = JSON.parse(JSON.stringify(DEFAULT_SIDEBAR_BOTTOM_LAYOUT));
  }
  enforceSingleInstanceInvariants();
}

function saveSidebarBottomState() {
  enforceSingleInstanceInvariants();
  activeSidebarBottomLayout = sanitizeSidebarBottomLayout(activeSidebarBottomLayout);
  const jsonStr = JSON.stringify(activeSidebarBottomLayout);
  if (currentSettings) {
    currentSettings.sidebarBottomLayout = jsonStr;
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('napture-sidebar-bottom-layout', jsonStr);
  }
  if (window.naptureAPI && window.naptureAPI.saveSetting) {
    window.naptureAPI.saveSetting('sidebarBottomLayout', jsonStr);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    saveToolbarState();
    saveSidebarBottomState();
  });
}

let pendingCustomLinkInsertIdx = -1;
let editingCustomLinkId = null;

function openCustomizerLinkDialog(targetIdx = -1, targetZone = 'topbar') {
  editingCustomLinkId = null;
  pendingCustomLinkInsertIdx = targetIdx;
  pendingCustomLinkZone = targetZone;
  const overlay = document.getElementById('customizer-dialog-overlay');
  const titleInput = document.getElementById('customizer-link-title');
  const urlInput = document.getElementById('customizer-link-url');
  const modalTitleSpan = overlay ? overlay.querySelector('.customizer-dialog-title span') : null;
  const saveBtn = document.getElementById('btn-customizer-save-link');

  if (titleInput) titleInput.value = '';
  if (urlInput) urlInput.value = '';
  if (modalTitleSpan) modalTitleSpan.textContent = t('add_custom_link');
  if (saveBtn) saveBtn.textContent = t('add_link');

  if (overlay) {
    overlay.classList.remove('hidden');
    if (urlInput) urlInput.focus();
  }
}

function openCustomizerEditLinkDialog(item) {
  if (!item) return;
  editingCustomLinkId = item.id;
  pendingCustomLinkInsertIdx = -1;
  const overlay = document.getElementById('customizer-dialog-overlay');
  const titleInput = document.getElementById('customizer-link-title');
  const urlInput = document.getElementById('customizer-link-url');
  const modalTitleSpan = overlay ? overlay.querySelector('.customizer-dialog-title span') : null;
  const saveBtn = document.getElementById('btn-customizer-save-link');

  if (titleInput) titleInput.value = item.name || '';
  if (urlInput) urlInput.value = item.url || '';
  if (modalTitleSpan) modalTitleSpan.textContent = t('edit_custom_site');
  if (saveBtn) saveBtn.textContent = t('save_changes');

  if (overlay) {
    overlay.classList.remove('hidden');
    if (urlInput) urlInput.focus();
  }
}

function closeCustomizerLinkDialog() {
  const overlay = document.getElementById('customizer-dialog-overlay');
  const modalTitleSpan = overlay ? overlay.querySelector('.customizer-dialog-title span') : null;
  const saveBtn = document.getElementById('btn-customizer-save-link');

  if (overlay) overlay.classList.add('hidden');
  pendingCustomLinkInsertIdx = -1;
  editingCustomLinkId = null;

  if (modalTitleSpan) modalTitleSpan.textContent = t('add_custom_link');
  if (saveBtn) saveBtn.textContent = t('add_link');
}

function insertPaletteItem(catalogItem, targetIdx = -1, targetZone = 'topbar') {
  if (catalogItem.isCustomLink) {
    openCustomizerLinkDialog(targetIdx, targetZone);
    return;
  }

  // Sidebar bottom can only hold 3 buttons maximum
  if (targetZone === 'sidebar' && activeSidebarBottomLayout.length >= 3) {
    return;
  }

  // Enforce single-instance: only 1 of each button except Flexible Space, Custom link, Fixed separator
  if (!isMultipleAllowed(catalogItem)) {
    activeToolbarLayout = activeToolbarLayout.filter(i => i.id !== catalogItem.id);
    activeSidebarBottomLayout = activeSidebarBottomLayout.filter(i => i.id !== catalogItem.id);
  }

  let newItem = null;
  if (catalogItem.type === 'margin') {
    newItem = { id: 'margin-' + Date.now(), type: 'margin', name: t('flexible_space'), enabled: true };
  } else if (catalogItem.type === 'separator') {
    newItem = { id: 'sep-' + Date.now(), type: 'separator', name: t('fixed_separator'), enabled: true };
  } else if (catalogItem.type === 'extension') {
    newItem = { id: catalogItem.id, type: 'extension', extensionId: catalogItem.extensionId, name: catalogItem.name, enabled: true };
  } else {
    newItem = { id: catalogItem.id, type: 'system', name: catalogItem.name, enabled: true };
  }

  if (newItem) {
    if (targetZone === 'sidebar') {
      if (activeSidebarBottomLayout.length < 3) {
        if (targetIdx < 0 || targetIdx > activeSidebarBottomLayout.length) {
          activeSidebarBottomLayout.push(newItem);
        } else {
          activeSidebarBottomLayout.splice(targetIdx, 0, newItem);
        }
      }
    } else {
      if (targetIdx < 0 || targetIdx > activeToolbarLayout.length) {
        activeToolbarLayout.push(newItem);
      } else {
        activeToolbarLayout.splice(targetIdx, 0, newItem);
      }
    }
    saveToolbarState();
    saveSidebarBottomState();
    renderToolbarCustomizable();
    renderSidebarBottom();
    renderCustomizerWorkspace();
  }
}

function handleToolbarInsert(targetIdx) {
  let modified = false;

  if (draggedTopBarIdx !== null) {
    const movedItem = activeToolbarLayout.splice(draggedTopBarIdx, 1)[0];
    if (movedItem) {
      let insertIdx = targetIdx;
      if (draggedTopBarIdx < targetIdx) {
        insertIdx = Math.max(0, targetIdx - 1);
      }
      activeToolbarLayout.splice(Math.min(activeToolbarLayout.length, Math.max(0, insertIdx)), 0, movedItem);
      modified = true;
    }
    draggedTopBarIdx = null;
  } else if (draggedSidebarIdx !== null) {
    const movedItem = activeSidebarBottomLayout.splice(draggedSidebarIdx, 1)[0];
    if (movedItem) {
      activeToolbarLayout.splice(Math.min(activeToolbarLayout.length, Math.max(0, targetIdx)), 0, movedItem);
      modified = true;
    }
    draggedSidebarIdx = null;
  } else if (draggedPaletteItem !== null) {
    const pItem = draggedPaletteItem;
    draggedPaletteItem = null;
    insertPaletteItem(pItem, targetIdx, 'topbar');
    return;
  }

  if (modified) {
    saveToolbarState();
    saveSidebarBottomState();
    renderToolbarCustomizable();
    renderSidebarBottom();
    renderCustomizerWorkspace();
  }
}

function handleSidebarBottomInsert(targetIdx) {
  let modified = false;

  if (draggedSidebarIdx !== null) {
    const movedItem = activeSidebarBottomLayout.splice(draggedSidebarIdx, 1)[0];
    if (movedItem) {
      let insertIdx = targetIdx;
      if (draggedSidebarIdx < targetIdx) {
        insertIdx = Math.max(0, targetIdx - 1);
      }
      activeSidebarBottomLayout.splice(Math.min(activeSidebarBottomLayout.length, Math.max(0, insertIdx)), 0, movedItem);
      modified = true;
    }
    draggedSidebarIdx = null;
  } else if (draggedTopBarIdx !== null) {
    if (activeSidebarBottomLayout.length < 3) {
      const movedItem = activeToolbarLayout.splice(draggedTopBarIdx, 1)[0];
      if (movedItem && movedItem.id !== 'address-container') {
        activeSidebarBottomLayout.splice(Math.min(activeSidebarBottomLayout.length, Math.max(0, targetIdx)), 0, movedItem);
        modified = true;
      }
    }
    draggedTopBarIdx = null;
  } else if (draggedPaletteItem !== null) {
    const pItem = draggedPaletteItem;
    draggedPaletteItem = null;
    if (activeSidebarBottomLayout.length < 3) {
      insertPaletteItem(pItem, targetIdx, 'sidebar');
      return;
    }
  }

  if (modified) {
    saveToolbarState();
    saveSidebarBottomState();
    renderToolbarCustomizable();
    renderSidebarBottom();
    renderCustomizerWorkspace();
  }
}

function ensureToolbarVisibility() {
  if (panelLayoutReady && rendererPanelLayout && rendererPanelLayout.syncSizes) {
    rendererPanelLayout.syncSizes();
  }
}

// The header and sidebar are rendered by panel-layout.js now; these names are
// kept because settings changes, language changes and extension updates call
// them from all over the controller.
function renderToolbarCustomizable() {
  if (panelLayoutReady && rendererPanelLayout && rendererPanelLayout.render) {
    rendererPanelLayout.render();
  }
  // Keep the address field shrinkable in every panel and orientation.
  const sysEl = document.getElementById('address-container');
  if (sysEl) {
    const wrapper = sysEl.closest('.panel-widget');
    if (wrapper) wrapper.classList.add('toolbar-address-wrapper');
    sysEl.style.flex = '1 1 auto';
    sysEl.style.flexShrink = '1';
    sysEl.style.minWidth = '0';
  }
  ensureToolbarVisibility();
}

function startToolbarCustomizing() {
  if (isToolbarCustomizing) return;
  isToolbarCustomizing = true;
  document.body.classList.add('toolbar-customizing');
  if (window.naptureAPI && window.naptureAPI.setToolbarCustomizing) {
    window.naptureAPI.setToolbarCustomizing(true);
  }

  const workspace = document.getElementById('toolbar-customizer-workspace');
  if (workspace) workspace.classList.remove('hidden');

  suspendSidePageForEditMode();
  closeAllPopups();
  if (typeof hideAddressInput === 'function') hideAddressInput(true);
  if (typeof hideAddressSuggestions === 'function') hideAddressSuggestions();

  if (panelLayoutReady && rendererPanelLayout && rendererPanelLayout.enterEditMode) {
    rendererPanelLayout.enterEditMode();
  } else {
    renderToolbarCustomizable();
  }
}

function stopToolbarCustomizing(saveChanges = true) {
  if (!isToolbarCustomizing) return;
  isToolbarCustomizing = false;
  document.body.classList.remove('toolbar-customizing');
  if (window.naptureAPI && window.naptureAPI.setToolbarCustomizing) {
    window.naptureAPI.setToolbarCustomizing(false);
  }

  const workspace = document.getElementById('toolbar-customizer-workspace');
  if (workspace) workspace.classList.add('hidden');

  closeCustomizerLinkDialog();

  if (saveChanges) persistPanelLayoutSnapshot();

  if (panelLayoutReady && rendererPanelLayout && rendererPanelLayout.exitEditMode) {
    rendererPanelLayout.exitEditMode();
  } else {
    renderToolbarCustomizable();
  }

  resumeSidePageAfterEditMode();
  sendViewResize();
  setTimeout(sendViewResize, 30);
  setTimeout(sendViewResize, 140);
}

function renderCustomizerWorkspace() {
  if (panelLayoutReady && rendererPanelLayout && rendererPanelLayout.renderEditor) {
    rendererPanelLayout.renderEditor();
  }
}

// The sidebar action row is a set of ordinary widgets now. Re-render the panel
// chrome so things like the new-tab button stay available to legacy callers.
function renderSidebarBottom() {
  if (panelLayoutReady && rendererPanelLayout && rendererPanelLayout.render) {
    rendererPanelLayout.render();
    return;
  }
  renderLegacySidebarBottom();
}

// Safety net for windows where panel-layout.js failed to load (older cached
// HTML, a broken update): keep the old three-button sidebar row functional so
// Downloads, History and New Tab never disappear.
function renderLegacySidebarBottom() {
  const bottom = document.getElementById('sidebar-bottom');
  if (!bottom) return;
  bottom.innerHTML = '';
  const items = Array.isArray(activeSidebarBottomLayout) ? activeSidebarBottomLayout : [];
  items.forEach((item) => {
    if (!item || item.enabled === false || !item.id) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-btn sidebar-action-btn';
    btn.id = item.id === 'newtab-btn' ? 'new-tab-btn' : item.id;
    btn.title = item.name || item.id;
    btn.setAttribute('aria-label', item.name || item.id);
    if (item.id === 'downloads-btn') {
      btn.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>';
      btn.addEventListener('click', () => toggleOmnibarDownloadsPopup(btn));
    } else if (item.id === 'history-btn') {
      btn.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>';
      btn.addEventListener('click', () => toggleOmnibarHistoryPopup(btn));
    } else if (item.id === 'newtab-btn') {
      btn.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>';
      btn.addEventListener('click', () => createTab('napture://welcome', true));
    }
    bottom.appendChild(btn);
  });
}

// ---------------------------------------------------------------------------
// Panel chrome context menus and IPC entry points
// ---------------------------------------------------------------------------
function getPanelWidgetMenuLabel(widgetId) {
  if (panelLayoutReady && rendererPanelLayout && rendererPanelLayout.getWidgetInfo) {
    const info = rendererPanelLayout.getWidgetInfo(widgetId);
    if (info) return info.name || (info.item && (info.item.name || info.item.id)) || widgetId;
  }
  return widgetId;
}

function removePanelWidget(widgetId) {
  if (!widgetId) return;
  if (panelLayoutReady && rendererPanelLayout && rendererPanelLayout.removeWidgetById) {
    rendererPanelLayout.removeWidgetById(widgetId);
    return;
  }
}

function resetPanelLayout() {
  if (panelLayoutReady && rendererPanelLayout && rendererPanelLayout.reset) {
    rendererPanelLayout.reset();
  }
}

function showPanelContextMenu(menuItems, point, sourceEvent) {
  sourceEvent.preventDefault();
  sourceEvent.stopPropagation();
  if (window.naptureAPI && window.naptureAPI.showTabContextMenu) {
    window.naptureAPI.showTabContextMenu(menuItems, point);
    return;
  }
  const contextMenu = document.getElementById('tab-context-menu');
  if (!contextMenu) return;
  contextMenu.innerHTML = '';
  menuItems.forEach((item) => {
    if (item.type === 'separator') {
      const div = document.createElement('div');
      div.className = 'menu-divider';
      contextMenu.appendChild(div);
      return;
    }
    const btn = document.createElement('button');
    btn.className = 'menu-item';
    const span = document.createElement('span');
    span.textContent = item.label;
    btn.appendChild(span);
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      runPanelMenuAction(item.action, item.payload);
      contextMenu.classList.add('hidden');
    });
    contextMenu.appendChild(btn);
  });
  contextMenu.classList.remove('hidden');
  let x = point.x;
  let y = point.y;
  const rect = contextMenu.getBoundingClientRect();
  if (x + rect.width > window.innerWidth - 10) x = Math.max(10, window.innerWidth - rect.width - 10);
  if (y + rect.height > window.innerHeight - 10) y = Math.max(10, window.innerHeight - rect.height - 10);
  contextMenu.style.left = `${x}px`;
  contextMenu.style.top = `${y}px`;
}

function runPanelMenuAction(action, payload) {
  if (action === 'customize-toolbar') {
    if (isToolbarCustomizing) stopToolbarCustomizing(true);
    else startToolbarCustomizing();
    return;
  }
  if (action === 'remove-item') {
    removePanelWidget(payload && (payload.widgetId || payload.itemId));
    return;
  }
  if (action === 'reset-toolbar') {
    resetPanelLayout();
  }
}

// Blank panel space is any part of the panel that is not an interactive
// control or an actual tab/bookmark row. Empty tabs and bookmark sections are
// visually blank, so they use the Napture menu like the rest of the panel.
function isPanelBlankSpaceTarget(target) {
  if (!target || !target.closest) return false;
  if (target.closest('button, input, textarea, select, a, .tab, .shortcut-btn, .bookmark-item, .bookmark-folder, .panel-resizer, .sidebar-resizer, .napture-dropdown-menu, #napture-main-menu, #address-suggestions')) return false;
  const widget = target.closest('.panel-widget');
  if (!widget) return true;
  if (widget.classList.contains('panel-widget--spacer')) return true;
  if (target.closest('.tabs-section, #tabs-container, .bookmarks-section')) return true;
  return false;
}

// Right-clicking browser chrome opens the panel layout menu. The address bar
// keeps the native edit menu so cut/copy/paste still work.
if (typeof document !== 'undefined') {
  document.addEventListener('contextmenu', (event) => {
    const target = event.target;
    if (!target || !target.closest) return;
    if (target.closest('#address-container')) {
      if (isToolbarCustomizing) return;
      isAddressContextMenuOpen = true;
      if (addressInput && addressInput.classList.contains('hidden') && typeof showAddressInput === 'function') {
        showAddressInput();
      }
      return;
    }
  }, true);
}

// Extra panels have no legacy context-menu owner. Their blank space uses the
// same Napture menu; widgets and controls keep their native behavior.
if (typeof document !== 'undefined') {
  document.addEventListener('contextmenu', (event) => {
    if (isToolbarCustomizing) return;
    const target = event.target;
    if (!target || !target.closest) return;
    const panel = target.closest('.chrome-panel.panel-extra');
    if (!panel) return;
    if (!isPanelBlankSpaceTarget(target)) return;
    event.preventDefault();
    event.stopPropagation();
    openNaptureMainMenu({ x: event.clientX, y: event.clientY });
  });
}

if (headerBarEl) {
  headerBarEl.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented) return;
    // The address bar keeps Electron's native cut/copy/paste menu.
    if (event.target.closest && event.target.closest('#address-container')) return;
    if (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA') return;
    // Tabs, pins and bookmarks keep their own item menus even when the widget
    // is docked in the top or bottom bar; the brand opens the Napture menu.
    if (event.target.closest && event.target.closest('.tab, .shortcut-btn, .bookmark-item, #brand-menu-btn, #napture-main-menu, .napture-dropdown-menu')) return;
    const widgetEl = event.target.closest ? event.target.closest('.panel-widget') : null;
    const widgetId = widgetEl ? widgetEl.dataset.widgetId : null;
    if (isPanelBlankSpaceTarget(event.target)) {
      // Empty panel space, including spacer widgets and the unused part of
      // tabs/bookmark widgets, opens the Napture menu. Real widget controls
      // keep their remove/edit menu below.
      if (isToolbarCustomizing) return;
      event.preventDefault();
      event.stopPropagation();
      openNaptureMainMenu({ x: event.clientX, y: event.clientY });
      return;
    }
    if (!widgetId) return;
    const menuItems = [];
    if (widgetId) {
      const required = panelLayoutReady && rendererPanelLayout && rendererPanelLayout.isRequiredWidget
        ? rendererPanelLayout.isRequiredWidget(widgetId)
        : false;
      if (!required) {
        menuItems.push({
          label: 'Remove “' + getPanelWidgetMenuLabel(widgetId) + '”',
          action: 'remove-item',
          payload: { widgetId: widgetId }
        });
      }
    }
    menuItems.push({
      label: isToolbarCustomizing ? 'Exit Panel Editing' : 'Edit Panel Layout…',
      action: 'customize-toolbar'
    });
    menuItems.push({ type: 'separator' });
    menuItems.push({ label: 'Reset Panel Layout', action: 'reset-toolbar' });
    showPanelContextMenu(menuItems, { x: event.clientX, y: event.clientY }, event);
  });
}

// Actions dispatched by the native context-menu overlay.
if (window.naptureAPI && window.naptureAPI.onTabContextMenuAction) {
  window.naptureAPI.onTabContextMenuAction((action, payload) => {
    if (action === 'linkbar-container-pick' && payload && payload.containerId) {
      applyContainerChoice(payload.containerId, {
        mode: 'reopen',
        url: payload.url,
        switchTo: true,
        closeTabId: payload.closeTabId || null,
        siteUrl: ''
      });
      return;
    }
    if (action === 'linkbar-container-manage') {
      openContainerSettings();
      return;
    }
    if (typeof action === 'string' && action.indexOf('page-actions-') === 0) {
      handlePageAction(action, payload);
      return;
    }
    if (typeof action === 'string' && action.indexOf('napture-menu-') === 0) {
      naptureMenuOpen = false;
      if (action === 'napture-menu-container-new-tab') {
        applyContainerChoice(payload && payload.containerId, {
          mode: 'new',
          url: 'napture://welcome',
          switchTo: true,
          closeTabId: null,
          siteUrl: ''
        });
      } else if (action === 'napture-menu-manage-containers') {
        openContainerSettings();
      } else {
        executeMenuAction(action.slice('napture-menu-'.length));
      }
      return;
    }
    runPanelMenuAction(action, payload);
  });
}

// Settings → Customize Toolbar asks the main process to focus this window and
// start the panel editor.
if (window.naptureAPI && window.naptureAPI.onStartToolbarCustomize) {
  window.naptureAPI.onStartToolbarCustomize(() => {
    startToolbarCustomizing();
  });
}

// Folder widgets in older layouts still open their native dropdown menus.
if (window.naptureAPI && window.naptureAPI.onToolbarFolderItemClicked) {
  window.naptureAPI.onToolbarFolderItemClicked((child) => {
    if (!child || isToolbarCustomizing) return;
    // Bookmark folders render their own menu; open the chosen bookmark with
    // bookmarks.js so its saved tab/container is reused.
    if (child.bookmarkId && typeof window.openBookmarkFolderMenuItem === 'function') {
      window.openBookmarkFolderMenuItem(child);
      return;
    }
    if (child.url) {
      if (typeof createTab === 'function') createTab(child.url, true);
      else if (window.naptureAPI && window.naptureAPI.navigate) window.naptureAPI.navigate(child.url);
    } else if (child.id === 'back-btn') {
      if (window.naptureAPI && window.naptureAPI.goBack) window.naptureAPI.goBack();
    } else if (child.id === 'forward-btn') {
      if (window.naptureAPI && window.naptureAPI.goForward) window.naptureAPI.goForward();
    } else if (child.id === 'reload-btn') {
      if (window.naptureAPI && window.naptureAPI.reload) window.naptureAPI.reload();
    } else if (child.id === 'home-btn') {
      const homeUrl = (currentSettings && currentSettings.homeUrl) || 'napture://welcome';
      if (window.naptureAPI && window.naptureAPI.navigate) window.naptureAPI.navigate(homeUrl);
    }
  });
}

// Firefox-Style Omnibar Popups
function toggleOmnibarDownloadsPopup(btn) {
  let targetBtn = btn;
  if (!targetBtn || (targetBtn.getBoundingClientRect && targetBtn.getBoundingClientRect().width === 0)) {
    targetBtn = document.getElementById('toolbar-downloads-btn') || document.getElementById('downloads-btn') || btn;
  }
  if (window.naptureAPI && window.naptureAPI.toggleOmnibarPopup && targetBtn) {
    const rect = targetBtn.getBoundingClientRect();
    window.naptureAPI.toggleOmnibarPopup({
      type: 'downloads',
      rect: {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height
      }
    });
    return;
  }
  const popup = document.getElementById('omnibar-downloads-popup');
  if (!popup) return;
  const isHidden = popup.classList.contains('hidden');
  closeAllPopups(popup);
  if (isHidden) {
    const activeBtn = targetBtn || btn;
    if (activeBtn) {
      const rect = activeBtn.getBoundingClientRect();
      popup.style.top = `${Math.round(rect.bottom + 6)}px`;
      const rightOffset = Math.max(8, window.innerWidth - rect.right);
      popup.style.right = `${Math.round(rightOffset)}px`;
      popup.style.left = 'auto';
    }
    popup.classList.remove('hidden');
    updateOmnibarDownloadsUI();
  } else {
    popup.classList.add('hidden');
  }
}

async function updateOmnibarDownloadsUI() {
  if (!window.naptureAPI || !window.naptureAPI.getRecentDownloads) return;
  const history = await window.naptureAPI.getRecentDownloads();
  renderOmnibarDownloadsList(history);
}

function renderOmnibarDownloadsList(items) {
  const listEl = document.getElementById('omnibar-downloads-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  if (!items || items.length === 0) {
    listEl.innerHTML = `<div style="padding: 24px; text-align: center; color: #9ca3af; font-size: 12.5px;">${escapeHtml(t('no_recent_downloads'))}</div>`;
    return;
  }

  const fragment = document.createDocumentFragment();
  items.forEach(item => {
    const el = document.createElement('div');
    el.className = 'omnibar-download-item';

    const safeName = escapeHtml(item.name || t('download'));

    let metaText = '';
    let metaClass = 'omnibar-download-meta';
    if (!item.completed && !item.cancelled) {
      metaText = item.timeStr || (item.progress !== undefined ? `${item.progress}%` : t('status_downloading_dots'));
    } else if (item.cancelled) {
      metaText = t('file_moved_or_missing');
      metaClass += ' missing';
    } else {
      metaText = item.sizeStr ? t('download_completed_size', { size: item.sizeStr }) : t('download_completed');
    }

    let progressHtml = '';
    if (!item.completed && !item.cancelled && item.progress !== undefined) {
      progressHtml = `
        <div class="download-progress-bar" style="margin-top: 4px;">
          <div class="download-progress-fill" style="width: ${item.progress}%"></div>
        </div>
      `;
    }

    el.innerHTML = `
      <div class="omnibar-download-icon-badge" title="${safeName}">
        <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
          <line x1="12" y1="18" x2="12" y2="12"></line>
          <polyline points="9 15 12 18 15 15"></polyline>
        </svg>
      </div>
      <div class="omnibar-download-info">
        <div class="omnibar-download-name" title="${safeName}">${safeName}</div>
        <div class="${metaClass}">${escapeHtml(metaText)}</div>
        ${progressHtml}
      </div>
      <button class="omnibar-download-action-btn" title="${t('show_in_folder')}" aria-label="${t('show_in_folder')}">
        <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
        </svg>
      </button>
    `;

    const folderBtn = el.querySelector('.omnibar-download-action-btn');
    if (folderBtn) {
      folderBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.naptureAPI && window.naptureAPI.showDownloadedFileInFolder) {
          window.naptureAPI.showDownloadedFileInFolder(item);
        } else if (window.naptureAPI && window.naptureAPI.openDownloadedFile) {
          window.naptureAPI.openDownloadedFile(item);
        }
      });
    }

    el.addEventListener('click', () => {
      const popup = document.getElementById('omnibar-downloads-popup');
      if (popup) popup.classList.add('hidden');
      if (window.naptureAPI && window.naptureAPI.openDownloadedFile) {
        window.naptureAPI.openDownloadedFile(item);
      }
    });

    fragment.appendChild(el);
  });

  listEl.appendChild(fragment);
}

function toggleOmnibarHistoryPopup(btn) {
  let targetBtn = btn;
  if (!targetBtn || (targetBtn.getBoundingClientRect && targetBtn.getBoundingClientRect().width === 0)) {
    targetBtn = document.getElementById('toolbar-history-btn') || document.getElementById('history-btn') || btn;
  }
  if (window.naptureAPI && window.naptureAPI.toggleOmnibarPopup && targetBtn) {
    const rect = targetBtn.getBoundingClientRect();
    window.naptureAPI.toggleOmnibarPopup({
      type: 'history',
      rect: {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height
      }
    });
    return;
  }
  const popup = document.getElementById('omnibar-history-popup');
  if (!popup) return;
  const isHidden = popup.classList.contains('hidden');
  closeAllPopups(popup);
  if (isHidden) {
    const activeBtn = targetBtn || btn;
    if (activeBtn) {
      const rect = activeBtn.getBoundingClientRect();
      popup.style.top = `${Math.round(rect.bottom + 6)}px`;
      const rightOffset = Math.max(8, window.innerWidth - rect.right);
      popup.style.right = `${Math.round(rightOffset)}px`;
      popup.style.left = 'auto';
    }
    popup.classList.remove('hidden');
    const searchInput = document.getElementById('omnibar-history-search-input');
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    updateOmnibarHistoryUI();
  } else {
    popup.classList.add('hidden');
  }
}

let allOmnibarHistory = [];

async function updateOmnibarHistoryUI() {
  if (!window.naptureAPI || !window.naptureAPI.getHistory) return;
  allOmnibarHistory = await window.naptureAPI.getHistory();
  renderOmnibarHistoryList(allOmnibarHistory);
}

function renderOmnibarHistoryList(items) {
  const listEl = document.getElementById('omnibar-history-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const recents = (items || []).slice(0, 15);
  if (recents.length === 0) {
    listEl.innerHTML = `<div style="padding: 24px; text-align: center; color: #9ca3af; font-size: 12.5px;">${escapeHtml(t('no_browsing_history'))}</div>`;
    return;
  }

  const fragment = document.createDocumentFragment();
  recents.forEach(item => {
    const el = document.createElement('div');
    el.className = 'omnibar-history-item';

    const safeTitle = escapeHtml(item.title || item.url || t('untitled'));
    const safeUrl = escapeHtml(item.url || '');
    const favUrl = item.favicon || getFaviconForUrl(item.url);

    let favHtml = '<svg class="omnibar-history-favicon" viewBox="0 0 24 24" width="16" height="16" stroke="#9ca3af" stroke-width="2" fill="none"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>';
    if (favUrl) {
      favHtml = `<img src="${escapeHtml(favUrl)}" class="omnibar-history-favicon" width="16" height="16" alt="" onerror="this.outerHTML='${escapeHtml(favHtml)}'">`;
    }

    let timeDisplay = '';
    if (item.timestamp) {
      try {
        const d = new Date(item.timestamp);
        timeDisplay = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      } catch (e) {}
    }

    el.innerHTML = `
      ${favHtml}
      <div class="omnibar-history-title" title="${safeTitle} (${safeUrl})">${safeTitle}</div>
      ${timeDisplay ? `<span class="omnibar-history-time">${escapeHtml(timeDisplay)}</span>` : ''}
    `;

    el.addEventListener('click', () => {
      const popup = document.getElementById('omnibar-history-popup');
      if (popup) popup.classList.add('hidden');
      if (typeof createTab === 'function') {
        createTab(item.url, true);
      } else if (window.naptureAPI && window.naptureAPI.navigate) {
        window.naptureAPI.navigate(item.url);
      }
    });

    fragment.appendChild(el);
  });

  listEl.appendChild(fragment);
}

// Wire omnibar search & footer buttons
const omnibarHistorySearch = document.getElementById('omnibar-history-search-input');
if (omnibarHistorySearch) {
  omnibarHistorySearch.addEventListener('input', (e) => {
    const q = (e.target.value || '').toLowerCase().trim();
    if (!q) {
      renderOmnibarHistoryList(allOmnibarHistory);
      return;
    }
    const filtered = (allOmnibarHistory || []).filter(h => {
      return (h.title && h.title.toLowerCase().includes(q)) || (h.url && h.url.toLowerCase().includes(q));
    });
    renderOmnibarHistoryList(filtered);
  });
}

const omnibarDownloadsShowAll = document.getElementById('omnibar-downloads-show-all');
if (omnibarDownloadsShowAll) {
  omnibarDownloadsShowAll.addEventListener('click', (e) => {
    e.stopPropagation();
    const popup = document.getElementById('omnibar-downloads-popup');
    if (popup) popup.classList.add('hidden');
    if (typeof openInternalPage === 'function') {
      openInternalPage('napture://downloads', 'Downloads');
    } else if (typeof createTab === 'function') {
      createTab('napture://downloads', true);
    }
  });
}

const omnibarHistoryShowAll = document.getElementById('omnibar-history-show-all');
if (omnibarHistoryShowAll) {
  omnibarHistoryShowAll.addEventListener('click', (e) => {
    e.stopPropagation();
    const popup = document.getElementById('omnibar-history-popup');
    if (popup) popup.classList.add('hidden');
    if (typeof openInternalPage === 'function') {
      openInternalPage('napture://history', 'History');
    } else if (typeof createTab === 'function') {
      createTab('napture://history', true);
    }
  });
}

// Global click outside listener to dismiss omnibar popups
document.addEventListener('click', (e) => {
  // A card control clicked in the Active Widgets overlay is forwarded as a
  // click on the control inside the chrome. That synthetic click must not
  // dismiss the very overlay the user is still hovering.
  const forwardedActiveWidgetClick = !!window.__naptureActiveWidgetClick;
  if (!forwardedActiveWidgetClick && window.naptureAPI && window.naptureAPI.hideOmnibarPopup) {
    if (!e.target.closest('#toolbar-downloads-btn') && !e.target.closest('#downloads-btn') && !e.target.closest('#toolbar-history-btn') && !e.target.closest('#history-btn')) {
      window.naptureAPI.hideOmnibarPopup();
    }
  }

  // The extension popup is an in-window overlay, so it cannot see clicks in the
  // chrome or page to dismiss itself; close it on any click outside its button.
  if (window.naptureAPI && window.naptureAPI.hideExtensionPopup) {
    if (!e.target.closest('.toolbar-extension-btn')) {
      window.naptureAPI.hideExtensionPopup();
    }
  }

  const omnibarDownloadsPopup = document.getElementById('omnibar-downloads-popup');
  const omnibarHistoryPopup = document.getElementById('omnibar-history-popup');

  if (omnibarDownloadsPopup && !omnibarDownloadsPopup.classList.contains('hidden')) {
    if (!e.target.closest('#omnibar-downloads-popup') && !e.target.closest('#toolbar-downloads-btn') && !e.target.closest('#downloads-btn')) {
      omnibarDownloadsPopup.classList.add('hidden');
    }
  }

  if (omnibarHistoryPopup && !omnibarHistoryPopup.classList.contains('hidden')) {
    if (!e.target.closest('#omnibar-history-popup') && !e.target.closest('#toolbar-history-btn') && !e.target.closest('#history-btn')) {
      omnibarHistoryPopup.classList.add('hidden');
    }
  }
});

// Handle actions dispatched from the native omnibar overlay popup
if (window.naptureAPI && window.naptureAPI.onOmnibarPopupAction) {
  window.naptureAPI.onOmnibarPopupAction(({ action, data }) => {
    if (action === 'linkbar-submit' && data && typeof data.value === 'string') {
      const value = data.value.trim();
      if (!value) return;
      linkbarOverlayOpen = false;
      navigateToQuery(value);
      return;
    }
    if (action === 'linkbar-close') {
      linkbarOverlayOpen = false;
      lastCollapsedLinkbarOpenAt = Date.now();
      return;
    }
    if (action === 'linkbar-security-menu') {
      // The link bar stays open while its own menu is in use.
      openSecurityMenu(data && data.anchor);
      return;
    }
    if (action === 'linkbar-page-actions-menu') {
      openPageActionsMenu(data && data.anchor);
      return;
    }
    if (action === 'linkbar-permission-menu') {
      openPermissionMenu(null, data && data.anchor);
      return;
    }
    if (action === 'linkbar-container-menu') {
      const activeTab = tabs.find((tab) => tab.id === activeTabId);
      if (!activeTab || !getContainerForTab(activeTab)) return;
      const anchorRect = data && data.anchor;
      if (anchorRect && window.naptureAPI && typeof window.naptureAPI.showTabContextMenu === 'function') {
        // Show the containers in the native menu view so the link bar stays
        // open; the overlay picker would replace the bar in the same view.
        const safeColor = (value) => {
          const raw = String(value || '').trim();
          return /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i.test(raw)
            ? raw
            : 'var(--accent, #7f8cff)';
        };
        const containerIcon = (color) => '<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + safeColor(color) + '"></span>';
        const payload = (containerId) => ({ containerId, url: activeTab.url, closeTabId: activeTab.id });
        const items = [
          {
            label: t('no_container'),
            action: 'linkbar-container-pick',
            payload: payload(DEFAULT_CONTAINER_ID),
            icon: containerIcon(null)
          },
          ...containerList.map((container) => ({
            label: container.name,
            action: 'linkbar-container-pick',
            payload: payload(String(container.id)),
            icon: containerIcon(container.color)
          })),
          { type: 'separator' },
          {
            label: t('manage_containers'),
            action: 'linkbar-container-manage'
          }
        ];
        window.naptureAPI.showTabContextMenu(items, {
          x: Math.max(8, Math.round(anchorRect.left)),
          y: Math.round(anchorRect.bottom + 6)
        });
        return;
      }
      const anchor = anchorRect
        ? { getBoundingClientRect: () => ({ left: anchorRect.left, right: anchorRect.right, top: anchorRect.top, bottom: anchorRect.bottom, width: anchorRect.width, height: anchorRect.height }) }
        : containerBadgeEl;
      openContainerPicker({ mode: 'reopen', url: activeTab.url, closeTabId: activeTab.id, anchor });
      return;
    }
    if (action === 'linkbar-zoom-reset') {
      if (window.naptureAPI && window.naptureAPI.zoomReset) window.naptureAPI.zoomReset();
      return;
    }
    if (action === 'container-pick' && data && data.containerId) {
      const state = { ...containerPickerState };
      containerPickerOverlayActive = false;
      newContainerFlyoutOpen = false;
      containerPickerState = { anchor: null, url: 'napture://welcome', switchTo: true, closeTabId: null, mode: 'new', siteUrl: '' };
      hidePanel(naptureMainMenu);
      applyContainerChoice(data.containerId, state);
    } else if (action === 'container-manage') {
      containerPickerOverlayActive = false;
      newContainerFlyoutOpen = false;
      containerPickerState = { anchor: null, url: 'napture://welcome', switchTo: true, closeTabId: null, mode: 'new', siteUrl: '' };
      hidePanel(naptureMainMenu);
      openContainerSettings();
    } else if (action === 'open-url' && data && data.url) {
      if (data.url.startsWith('napture://') && typeof openInternalPage === 'function') {
        const pageName = data.url.replace('napture://', '');
        const title = pageName.charAt(0).toUpperCase() + pageName.slice(1);
        openInternalPage(data.url, title);
      } else if (typeof createTab === 'function') {
        createTab(data.url, true);
      } else if (window.naptureAPI.navigate) {
        window.naptureAPI.navigate(data.url);
      }
    } else if (action === 'open-file' && data) {
      if (window.naptureAPI.openDownloadedFile) {
        window.naptureAPI.openDownloadedFile(data);
      }
    } else if (action === 'show-in-folder' && data) {
      if (window.naptureAPI.showDownloadedFileInFolder) {
        window.naptureAPI.showDownloadedFileInFolder(data);
      } else if (window.naptureAPI.openDownloadedFile) {
        window.naptureAPI.openDownloadedFile(data);
      }
    } else if (action === 'open-downloads-folder') {
      // The downloads IPC owns the configured download folder and its fallback.
      if (window.naptureAPI.openDownloadsFolder) window.naptureAPI.openDownloadsFolder();
    } else if (action === 'pause-download' && data) {
      if (window.naptureAPI.pauseDownload) window.naptureAPI.pauseDownload(data.id);
    } else if (action === 'resume-download' && data) {
      if (window.naptureAPI.resumeDownload) window.naptureAPI.resumeDownload(data.id);
    } else if (action === 'cancel-download' && data) {
      if (window.naptureAPI.cancelDownload) window.naptureAPI.cancelDownload(data.id);
    }
  });
}

// ---------------------------------------------------------------------------
// Panel & widget chrome wiring
// ---------------------------------------------------------------------------
let panelLayoutReady = false;

function initializePanelLayout() {
  if (!rendererPanelLayout || typeof rendererPanelLayout.init !== 'function') return;
  panelLayoutReady = true;
  rendererPanelLayout.init({
    t: t,
    escapeHtml: escapeHtml,
    getSettings: () => currentSettings,
    saveSetting: (key, value) => {
      if (window.naptureAPI && window.naptureAPI.saveSetting) {
        return window.naptureAPI.saveSetting(key, value);
      }
      return null;
    },
    setShowFullUrl: (value) => {
      currentSettings.showFullUrl = !!value;
      window.currentSettings = currentSettings;
      const tab = Array.isArray(tabs) ? tabs.find((candidate) => candidate.id === activeTabId) : null;
      if (tab && typeof updateAddressBarDisplay === 'function') {
        updateAddressBarDisplay(tab.url, tab.title);
      }
    },
    createTab: (url, switchTo) => createTab(url, switchTo),
    navigate: (url) => {
      if (window.naptureAPI && window.naptureAPI.navigate) window.naptureAPI.navigate(url);
    },
    toggleDownloads: (btn) => toggleOmnibarDownloadsPopup(btn),
    toggleHistory: (btn) => toggleOmnibarHistoryPopup(btn),
    stopEditing: (saveChanges) => stopToolbarCustomizing(saveChanges),
    syncViewSize: () => sendViewResize(),
    measureViewBounds: () => measureViewportBounds(),
    setViewBounds: (bounds) => {
      _viewBoundsLocked = true;
      applyViewBounds(bounds);
    },
    releaseViewBounds: () => {
      _viewBoundsLocked = false;
      resetAutoHideNormalPanelMotion();
      if (activeSidePage) syncSidePageBounds(null);
      sendViewResize();
    },
    getExtensionPaletteItems: () => getExtensionPaletteItems(),
    getExtensionDescriptor: (id) => getExtensionDescriptor(id),
    extensionIconMarkup: (descriptor, size) => extensionIconMarkup(descriptor, size),
    openExtensionPopup: (extensionId, rect) => {
      if (window.naptureAPI && window.naptureAPI.openExtensionPopup) {
        window.naptureAPI.openExtensionPopup({
          extensionId: extensionId,
          rect: {
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom)
          }
        });
      }
    },
    getFaviconForUrl: (url) => getFaviconForUrl(url),
    isSideLinkOpen: (widgetId) => isSideLinkOpen(widgetId),
    toggleSideLink: (item) => toggleSideLink(item),
    getSidebarWidth: () => currentSidebarWidth,
    setSidebarWidth: (width) => {
      const applied = applySidebarWidth(width);
      persistSidebarWidth(applied);
      return applied;
    },
    isSidebarCollapsed: () => sidebarCollapsed,
    setSidebarCollapsed: (collapsed) => {
      setSidebarCollapsed(collapsed);
      return sidebarCollapsed;
    },
    isLegacyToolbarDefault: () => {
      try {
        const saved = currentSettings && currentSettings.toolbarLayout;
        const savedBottom = currentSettings && currentSettings.sidebarBottomLayout;
        const parsed = saved ? (typeof saved === 'string' ? JSON.parse(saved) : saved) : DEFAULT_TOOLBAR_LAYOUT_ITEMS;
        const parsedBottom = savedBottom
          ? (typeof savedBottom === 'string' ? JSON.parse(savedBottom) : savedBottom)
          : DEFAULT_SIDEBAR_BOTTOM_LAYOUT;
        const ids = (parsed) => (Array.isArray(parsed) ? parsed : []).map((item) => item && item.id).join('|');
        const idsBottom = (parsed) => (Array.isArray(parsed) ? parsed : []).map((item) => item && item.id).join('|');
        return ids(parsed) === ids(DEFAULT_TOOLBAR_LAYOUT_ITEMS) &&
          idsBottom(parsedBottom) === idsBottom(DEFAULT_SIDEBAR_BOTTOM_LAYOUT);
      } catch (e) {
        return true;
      }
    },
    toast: (message) => showToast(message),
    onActiveWidgetLayoutChange: () => scheduleMediaWatermarkRefresh()
  });
}

function panelLayoutSyncAllowed() {
  return panelLayoutReady && rendererPanelLayout && typeof rendererPanelLayout.syncFromSettings === 'function';
}

function syncPanelLayoutFromSettings() {
  if (!panelLayoutSyncAllowed() || isToolbarCustomizing) return;
  rendererPanelLayout.syncFromSettings();
}

function persistPanelLayoutSnapshot() {
  if (!panelLayoutReady || !rendererPanelLayout || typeof rendererPanelLayout.getSerializedLayout !== 'function') return;
  const json = rendererPanelLayout.getSerializedLayout();
  if (!json) return;
  currentSettings.panelLayout = json;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem('napture-panel-layout', json);
  } catch (e) {}
  if (window.naptureAPI && window.naptureAPI.saveSetting) {
    try {
      const pending = window.naptureAPI.saveSetting('panelLayout', json);
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (e) {}
  }
}

function refreshPanelChromeSizes() {
  if (panelLayoutReady && rendererPanelLayout && rendererPanelLayout.syncSizes) {
    rendererPanelLayout.syncSizes();
  }
}

// Initialize the panel/widget chrome on load
loadToolbarState();
loadSidebarBottomState();
initializePanelLayout();
loadExtensionDescriptors();

// Expose the address-bar/security helpers when the controller is loaded as a
// module (jsdom tests, static tooling). Browsers have no `module`, so this is
// skipped in the real renderer.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    formatUrlDisplay,
    updateAddressBarDisplay,
    updateSecurityIcon,
    isInternalUrl,
    handleAddressSubmit,
    createTab,
    switchTab,
    renderTabs,
    closeTab,
    applyFaviconContrast,
    escapeHtml,
    getSafeFaviconUrl,
    updateNavButtons,
    closedTabsHistory,
    applyContainerState,
    openContainerPicker,
    updateContainerBadge,
    startToolbarCustomizing,
    stopToolbarCustomizing,
    openPinnedSite,
    applySharedPinnedTabs,
    addPinnedSite,
    unpinPinnedSite,
    movePinnedSiteToTabs,
    renderPinnedSites,
    returnPinnedSiteToPinnedPage
  };
}

// ==========================================================================
// Cross-window focused tab overlay ("This tab is focused on another window")
// Built from Napture's design system (.nb-card, .nb-empty, .nb-btn) over a
// blurred live preview, with a "Focus here" action to adopt the tab.
// ==========================================================================
(function initRemoteTabOverlay() {
  if (typeof document === 'undefined') return;
  if (window.__remoteOverlayInit) return;
  window.__remoteOverlayInit = true;

  // Napture's own design system does the styling: the card is a `.nb-card`
  // glass panel and its body is the standard `.nb-empty` feedback block, with
  // `.nb-btn` actions. Only placement/sizing lives here so this overlay stays
  // on-brand instead of inventing a one-off look.
  const css = `
  #remote-tab-overlay {
    position: absolute; inset: 0; z-index: 50;
    display: flex; align-items: center; justify-content: center;
    overflow: hidden; border-radius: var(--nb-radius-xl);
    background: var(--nb-bg-scrim);
    opacity: 0; pointer-events: none;
    transition: opacity var(--nb-duration-moderate) var(--nb-ease-standard);
  }
  #remote-tab-overlay.visible { opacity: 1; pointer-events: auto; }
  #remote-tab-overlay .remote-bg {
    position: absolute; inset: -24px;
    background-size: cover; background-position: center;
    filter: blur(24px) brightness(0.45);
    transform: scale(1.06);
  }
  #remote-tab-overlay .remote-scrim {
    position: absolute; inset: 0;
    background: var(--nb-bg-scrim);
  }
  #remote-tab-overlay .remote-card {
    position: relative;
    width: min(360px, calc(100% - var(--nb-space-12)));
    margin: 0;
  }
  #remote-tab-overlay .remote-body {
    padding: var(--nb-space-9) var(--nb-space-8);
    gap: var(--nb-space-2);
  }
  #remote-tab-overlay .remote-icon {
    width: 44px; height: 44px;
    margin-bottom: var(--nb-space-2);
  }
  #remote-tab-overlay .remote-icon svg { width: 20px; height: 20px; }
  #remote-tab-overlay .remote-icon img { width: 24px; height: 24px; object-fit: contain; }
  #remote-tab-overlay .remote-url {
    max-width: 100%;
    color: var(--nb-text-muted);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  #remote-tab-overlay .remote-desc { margin: 0 0 var(--nb-space-6); }
  #remote-tab-overlay .remote-actions {
    display: flex; gap: var(--nb-space-4); justify-content: center; flex-wrap: wrap;
  }
  `;
  try {
    const st = document.createElement('style');
    st.id = 'remote-tab-overlay-style';
    st.textContent = css;
    document.head.appendChild(st);
  } catch (e) {}

  let overlayEl = document.getElementById('remote-tab-overlay');
  if (!overlayEl) {
    overlayEl = document.createElement('div');
    overlayEl.id = 'remote-tab-overlay';
    overlayEl.innerHTML = `
      <div class="remote-bg"></div>
      <div class="remote-scrim"></div>
      <div class="remote-card nb-card nb-card--glass">
        <div class="remote-body nb-empty">
          <div class="remote-icon nb-empty__icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="16" rx="2.5"></rect>
              <path d="M3 9h18"></path>
              <path d="M8 4v5"></path>
            </svg>
          </div>
          <div class="remote-title nb-empty__title">${t('remote_tab_open_elsewhere')}</div>
          <div class="remote-url nb-u-text-sm"></div>
          <p class="remote-desc nb-empty__desc">${t('remote_tab_desc')}</p>
          <div class="remote-actions">
            <button class="remote-focus-btn nb-btn nb-btn--primary nb-btn--sm">${t('remote_tab_focus')}</button>
            <button class="remote-dismiss-btn nb-btn nb-btn--sm">${t('remote_tab_stay')}</button>
          </div>
        </div>
      </div>`;
    try {
      // Mount inside the placeholder so the overlay has the same bounds and
      // rounded corners as the native page view. Mounting it on the padded
      // #viewport-container made it spill over the right and bottom gutter.
      const host = document.getElementById('viewport-placeholder') || document.getElementById('viewport-container');
      if (host) {
        if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
        host.appendChild(overlayEl);
      } else {
        document.body.appendChild(overlayEl);
      }
    } catch (e) {}
  }
  const bgEl = overlayEl.querySelector('.remote-bg');
  const urlEl = overlayEl.querySelector('.remote-url');
  const iconEl = overlayEl.querySelector('.remote-icon');
  const defaultIconMarkup = iconEl ? iconEl.innerHTML : '';
  const focusBtn = overlayEl.querySelector('.remote-focus-btn');
  const dismissBtn = overlayEl.querySelector('.remote-dismiss-btn');

  let currentRemoteTabId = null;
  let currentRemoteSourceId = null;
  let remoteCheckSeq = 0;

  function getActiveTabId() {
    try {
      return (typeof window !== 'undefined' && window.activeTabId)
        || (typeof activeTabId !== 'undefined' ? activeTabId : null);
    } catch (e) { return null; }
  }

  function getTabById(id) {
    try {
      const list = (typeof window !== 'undefined' && Array.isArray(window.tabs)) ? window.tabs : (typeof tabs !== 'undefined' ? tabs : []);
      return list.find(x => x && x.id === id) || null;
    } catch (e) { return null; }
  }

  async function showRemoteOverlay(tabId, info, seq) {
    if (seq !== undefined && seq !== remoteCheckSeq) return;
    currentRemoteTabId = tabId;
    currentRemoteSourceId = (info && info.sourceTabId) || tabId;
    const tab = getTabById(tabId);
    const title = (info && info.title) || (tab && tab.title) || t('bookmarked_tab');
    const url = (info && info.url) || (tab && tab.url) || '';
    try {
      overlayEl.querySelector('.remote-title').textContent = title ? (title.length > 60 ? title.slice(0, 57) + '...' : title) : t('remote_tab_open_elsewhere');
    } catch (e) {}
    if (urlEl) {
      try {
        let disp = url;
        try { const u = new URL(url.startsWith('http') ? url : 'https://' + url); disp = u.hostname + u.pathname; } catch (e) {}
        urlEl.textContent = disp || '';
      } catch (e) {}
    }
    // Show the page's own favicon in the icon tile; fall back to the generic
    // window glyph when the owner has not reported one (yet).
    if (iconEl) {
      const favicon = getSafeFaviconUrl((info && info.favicon) || (tab && tab.favicon) || '');
      if (favicon) {
        iconEl.textContent = '';
        const img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        img.addEventListener('error', () => {
          try { iconEl.innerHTML = defaultIconMarkup; } catch (e) {}
        }, { once: true });
        img.src = favicon;
        iconEl.appendChild(img);
      } else {
        iconEl.innerHTML = defaultIconMarkup;
      }
    }
    if (bgEl) {
      bgEl.style.backgroundImage = '';
      try {
        if (window.naptureAPI && window.naptureAPI.getTabPreview) {
          const sourceId = currentRemoteSourceId;
          const preview = await window.naptureAPI.getTabPreview(sourceId);
          if (seq !== undefined && seq !== remoteCheckSeq) return;
          if (preview && currentRemoteTabId === tabId && currentRemoteSourceId === sourceId) {
            bgEl.style.backgroundImage = `url("${preview}")`;
          }
        }
      } catch (e) {}
    }
    if (seq !== undefined && seq !== remoteCheckSeq) return;
    overlayEl.classList.add('visible');
  }

  function hideRemoteOverlay() {
    // Invalidate any in-flight remote check so it cannot re-show the overlay
    // after the user moved to a local tab or dismissed it.
    remoteCheckSeq++;
    currentRemoteTabId = null;
    currentRemoteSourceId = null;
    overlayEl.classList.remove('visible');
  }

  async function checkAndShowRemote(tabId) {
    const seq = ++remoteCheckSeq;
    const isCurrent = () => seq === remoteCheckSeq && (!tabId || getActiveTabId() === tabId);
    if (!tabId) { hideRemoteOverlay(); return; }
    const tab = getTabById(tabId);
    // Explicit remote placeholder always shows overlay
    if (tab && tab.isRemote) {
      let info = { title: tab.title, url: tab.url, sourceTabId: tab.remoteSourceId || tabId };
      try {
        if (window.naptureAPI && window.naptureAPI.getTabOwner) {
          const owner = await window.naptureAPI.getTabOwner(tab.remoteSourceId || tabId);
          if (!isCurrent()) return;
          if (owner && owner.found) { info.title = owner.title || info.title; info.url = owner.url || info.url; info.favicon = owner.favicon || info.favicon; }
          else if (window.naptureAPI.getTabOwnerByUrl && tab.url) {
            const byUrl = await window.naptureAPI.getTabOwnerByUrl(tab.url);
            if (!isCurrent()) return;
            if (byUrl && byUrl.found) { info.sourceTabId = byUrl.tabId; currentRemoteSourceId = byUrl.tabId; info.title = byUrl.title || info.title; info.favicon = byUrl.favicon || info.favicon; }
            else { hideRemoteOverlay(); return; }
          } else { hideRemoteOverlay(); return; }
        }
      } catch (e) {}
      if (!isCurrent()) return;
      await showRemoteOverlay(tabId, info, seq);
      return;
    }
    try {
      if (!window.naptureAPI) { hideRemoteOverlay(); return; }
      // 1) same tab id owned elsewhere (shared bookmark id)
      if (window.naptureAPI.getTabOwner) {
        const owner = await window.naptureAPI.getTabOwner(tabId);
        if (!isCurrent()) return;
        if (owner && owner.found && !owner.ownedByRequester) {
          const t = getTabById(tabId);
          if (t) { t.isRemote = true; t.remoteSourceId = tabId; }
          await showRemoteOverlay(tabId, { title: owner.title, url: owner.url, favicon: owner.favicon, sourceTabId: tabId }, seq);
          return;
        }
      }
      // 2) same URL active elsewhere (shared pinned URL with different ids)
      if (tab && tab.url && window.naptureAPI.getTabOwnerByUrl) {
        const clean = String(tab.url).trim().toLowerCase();
        const isWelcome = !clean || clean === 'about:blank' || clean.includes('napture://welcome');
        if (!isWelcome) {
          const byUrl = await window.naptureAPI.getTabOwnerByUrl(tab.url);
          if (!isCurrent()) return;
          if (byUrl && byUrl.found && !byUrl.ownedByRequester && byUrl.tabId !== tabId) {
            // Duplicate URL: keep current tab id but remember remote source for Focus here
            await showRemoteOverlay(tabId, { title: byUrl.title, url: byUrl.url, favicon: byUrl.favicon, sourceTabId: byUrl.tabId }, seq);
            return;
          }
        }
      }
    } catch (e) {}
    if (seq !== remoteCheckSeq) return;
    // The checked tab is local (for example a new tab): never leave another
    // tab's overlay covering it.
    hideRemoteOverlay();
  }

  async function focusRemoteHere() {
    const localId = currentRemoteTabId;
    if (!localId) return;
    const tab = getTabById(localId);
    const sourceId = currentRemoteSourceId || (tab && tab.remoteSourceId) || localId;
    try {
      if (focusBtn) { focusBtn.disabled = true; focusBtn.textContent = t('remote_tab_focusing'); }
      if (window.naptureAPI && window.naptureAPI.adoptTabToWindow) {
        // If duplicate-URL case (different ids), close the duplicate first
        if (sourceId !== localId) {
          try {
            const dupIdx = (window.tabs || []).findIndex(x => x && x.id === localId);
            if (dupIdx !== -1) {
              const dup = window.tabs[dupIdx];
              // remove duplicate locally without destroying remote view
              window.tabs.splice(dupIdx, 1);
              try { if (window.naptureAPI && window.naptureAPI.closeTab) window.naptureAPI.closeTab(localId); } catch (e) {}
              if (typeof renderTabsAnimated === 'function') renderTabsAnimated();
              else if (typeof renderTabs === 'function') renderTabs();
            }
          } catch (e) {}
          window.naptureAPI.adoptTabToWindow({ tabId: sourceId });
          // adopt remote tab object locally
          try {
            const exists = (window.tabs || []).some(x => x && x.id === sourceId);
            if (!exists) {
              (window.tabs || []).push({ id: sourceId, url: (tab && tab.url) || '', title: (tab && tab.title) || t('tab'), favicon: (tab && tab.favicon) || null, isLoading: false, themeColor: (tab && tab.themeColor) || null });
            }
          } catch (e) {}
          if (typeof switchTab === 'function') switchTab(sourceId);
          else if (window.tabs) window.activeTabId = sourceId;
        } else {
          window.naptureAPI.adoptTabToWindow({ tabId: sourceId });
          if (tab) { delete tab.isRemote; delete tab.remoteSourceId; }
          if (typeof switchTab === 'function') switchTab(sourceId);
        }
      }
    } catch (e) {} finally {
      try { hideRemoteOverlay(); } catch (e) {}
      if (focusBtn) { focusBtn.disabled = false; focusBtn.textContent = t('remote_tab_focus'); }
      setTimeout(() => { try { checkAndShowRemote(getActiveTabId()); } catch (e) {} }, 300);
    }
  }

  if (focusBtn) focusBtn.addEventListener('click', (e) => { e.stopPropagation(); focusRemoteHere(); });
  if (dismissBtn) dismissBtn.addEventListener('click', (e) => { e.stopPropagation(); hideRemoteOverlay(); });

  // Wrap switchTab to auto-show/hide overlay
  try {
    if (typeof switchTab === 'function' && !switchTab.__remoteWrapped) {
      const origSwitch = switchTab;
      const wrapped = function(tabId, ...rest) {
        const r = origSwitch.call(this, tabId, ...rest);
        // A local tab switch must clear the previous remote overlay right away
        // (creating a new tab does this through switchTab). Remote placeholders
        // keep it until the async ownership check resolves.
        try {
          const nextTab = getTabById(tabId);
          if (!nextTab || !nextTab.isRemote) hideRemoteOverlay();
        } catch (e) {}
        setTimeout(() => { checkAndShowRemote(tabId); }, 60);
        setTimeout(() => { checkAndShowRemote(tabId); }, 400);
        return r;
      };
      wrapped.__remoteWrapped = true;
      switchTab = wrapped;
      try { window.switchTab = wrapped; } catch (e) {}
    }
  } catch (e) {}

  if (window.naptureAPI && window.naptureAPI.onTabRemoteFocus) {
    try {
      window.naptureAPI.onTabRemoteFocus((tabId) => {
        const id = (typeof tabId === 'string') ? tabId : (tabId && tabId.tabId ? tabId.tabId : null);
        const active = (typeof window !== 'undefined' && window.activeTabId) || (typeof activeTabId !== 'undefined' ? activeTabId : null);
        checkAndShowRemote(id || active);
      });
    } catch (e) {}
  }
  if (window.naptureAPI && window.naptureAPI.onTabAdoptedByAnotherWindow) {
    try {
      window.naptureAPI.onTabAdoptedByAnotherWindow(() => { setTimeout(() => { hideRemoteOverlay(); }, 100); });
    } catch (e) {}
  }

  window.__showRemoteTabOverlay = showRemoteOverlay;
  window.__hideRemoteTabOverlay = hideRemoteOverlay;
  window.__checkRemoteTab = checkAndShowRemote;
})();

