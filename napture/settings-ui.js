// Napture Complete Settings Suite - Flat Design System with Live Runtime Binding
// Napture Browser Settings Panel - Preference tabs, theme switching, and config sync
let fs, path, getSetting, setSetting, getAllSettings, saveAllSettings, getAppVersions, i18n, containerStore;
if (typeof require !== 'undefined') {
  fs = require('fs');
  path = require('path');
  const utils = require('./shared-utils');
  getAppVersions = utils.getAppVersions;
  const hist = require('./db/history');
  getSetting = hist.getSetting;
  setSetting = hist.setSetting;
  getAllSettings = hist.getAllSettings;
  saveAllSettings = hist.saveAllSettings;
  i18n = require('./i18n');
  containerStore = require('./containers');
}

const { PANEL_LAYOUT_THEMES } = require('./panel-layout-themes');
const elements = require('./src/components/elements');
const versioning = require('./versioning');
const blockAi = require('./block-ai');
const { resolveUpdateChannel } = require('./updater-core');
const networkLimiterCore = require('./network-limiter');

// The single global design system (napture/styles/design-system.css). The
// shared-ui module owns the cache; keep the local name for the template sites.
function getDesignSystemCss() {
  try {
    return require('./src/components/shared-ui').getSharedThemeCss();
  } catch (e) {
    return '';
  }
}

// Scroll edge fades for the .nb-scroll regions on this page.
function getScrollMaskScript() {
  try {
    return require('./src/components/shared-ui').getSharedScrollMaskScript();
  } catch (e) {
    return '';
  }
}

// Applies the window's dynamic-background tone to this system page.
function getSystemPageThemeScript() {
  try {
    return require('./src/components/shared-ui').getSystemPageThemeScript();
  } catch (e) {
    return '';
  }
}

// Alpha-safe backdrop blur for menus on transparent material.
function getAlphaSafeBlurScript() {
  try {
    return require('./src/components/shared-ui').getAlphaSafeBlurScript();
  } catch (e) {
    return '';
  }
}

// The release-notes renderer is injected into the settings page script so it
// can format GitHub markdown without adding a runtime dependency.
let _releaseNotesSource = null;
function getReleaseNotesSource() {
  if (_releaseNotesSource !== null) return _releaseNotesSource;
  try {
    _releaseNotesSource = fs.readFileSync(path.join(__dirname, 'release-notes.js'), 'utf8');
  } catch (e) {
    _releaseNotesSource = '';
  }
  return _releaseNotesSource;
}

const DEFAULT_TOOLBAR_LAYOUT = [
  { id: 'home-btn', type: 'system', name: 'Home Button', enabled: true },
  { id: 'sep-1', type: 'separator', name: 'Fixed Separator', enabled: true },
  { id: 'back-btn', type: 'system', name: 'Back Button', enabled: true },
  { id: 'forward-btn', type: 'system', name: 'Forward Button', enabled: true },
  { id: 'reload-btn', type: 'system', name: 'Reload Button', enabled: true },
  { id: 'margin-1', type: 'margin', name: 'Flexible Space', enabled: true },
  { id: 'address-container', type: 'system', name: 'Address Bar & Search', enabled: true }
];

function validateToolbarLayout(layout, defaultLayout = null) {
  const fallback = defaultLayout || DEFAULT_TOOLBAR_LAYOUT;
  if (!Array.isArray(layout) || layout.length === 0) {
    return JSON.parse(JSON.stringify(fallback));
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
    let { id, type, name, url, width, enabled, children, extensionId } = item;

    if (!id || typeof id !== 'string') continue;
    id = id.trim();
    if (!id) continue;

    type = typeof type === 'string' ? type.toLowerCase().trim() : 'system';
    if (!validTypes.has(type)) {
      type = 'system';
    }

    if (type === 'spacer') type = 'margin';

    // Invariant: Deduplicate unique system items
    if (type === 'system' || knownSystemIds.has(id)) {
      if (seenIds.has(id)) {
        continue;
      }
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

    if (type === 'link' && url) {
      cleanItem.url = String(url).trim();
    }

    if (type === 'folder') {
      cleanItem.children = Array.isArray(children) ? children.filter(c => c && c.id) : [];
    }

    if (type === 'extension' && extensionId) {
      cleanItem.extensionId = String(extensionId);
    }

    if (width && typeof width === 'number' && width > 0) {
      cleanItem.width = width;
    }

    sanitized.push(cleanItem);
  }

  // Invariant: Enforce at least 1 address bar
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

function escapeHtmlText(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildPanelLayoutPresetOptions() {
  return PANEL_LAYOUT_THEMES.map((preset) => (
    '<option value="' + escapeHtmlText(preset.id) + '">' + escapeHtmlText(preset.name) + '</option>'
  )).join('');
}

// User-saved layouts live next to the built-in presets in the panelLayout
// setting family. Each entry keeps its own copy of the complete layout so
// applying it later cannot be affected by later edits.
function sanitizeCustomPanelLayouts(value) {
  let list = value;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch (e) { list = null; }
  }
  if (!Array.isArray(list)) return [];
  const usedIds = new Set();
  const sanitized = [];
  list.forEach((entry) => {
    if (!entry || typeof entry !== 'object') return;
    const name = typeof entry.name === 'string' ? entry.name.trim().slice(0, 60) : '';
    if (!name) return;
    const layout = entry.layout;
    if (!layout || typeof layout !== 'object' || !Array.isArray(layout.panels) || !layout.panels.length) return;
    let id = typeof entry.id === 'string' ? entry.id.trim().replace(/[^a-zA-Z0-9_-]/g, '-') : '';
    if (!id) id = 'layout-' + (sanitized.length + 1);
    while (usedIds.has(id)) id = id + '-copy';
    usedIds.add(id);
    sanitized.push({ id: id, name: name, layout: layout });
  });
  return sanitized;
}

// The layout the browser is using right now. The renderer persists every
// edit, so the stored setting is the live layout; a fresh profile that never
// opened the editor falls back to the closest built-in preset.
function currentPanelLayout(settings) {
  let stored = settings && settings.panelLayout;
  if (typeof stored === 'string') {
    try { stored = JSON.parse(stored); } catch (e) { stored = null; }
  }
  if (stored && typeof stored === 'object' && Array.isArray(stored.panels) && stored.panels.length) return stored;
  const fallback = PANEL_LAYOUT_THEMES.find((preset) => preset.id === 'chrome') || PANEL_LAYOUT_THEMES[0];
  return fallback ? fallback.layout : null;
}

function getDefaultSettings() {
  return {
    // 1. Appearance & Features
    dynamicBackground: true,
    customBackgroundRules: '[]',
    forceDarkMode: false,
    defaultZoom: '100',
    folderHoverOpen: false,
    openFolderInMenu: false,
    switchToExistingTab: true,

    // 2. Toolbar Settings
    showHomeBtn: true,
    homeUrl: 'napture://welcome',
    addressSuggestions: true,
    inlineAutocomplete: true,
    showFullUrl: false,
    toolbarLayout: JSON.stringify(DEFAULT_TOOLBAR_LAYOUT),
    customPanelLayouts: '[]',
    safeBrowsing: 'standard',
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

    // 3. Search Engine
    searchEngine: 'duckduckgo',

    // 4. Startup
    startupMode: 'restore_all',
    customStartupUrl: '',

    // 5. Downloads
    downloadPath: '',
    askSaveLocation: false,
    showDownloadsOverlay: true,

    // 6. Privacy & Security
    dnsProvider: 'system',
    customDnsPrimary: '',
    customDnsSecondary: '',
    secureDns: 'cloudflare',
    secureDnsEnabled: false,
    customDohUrl: '',
    dnsOverHttpsMode: 'secure',
    networkLimiterEnabled: false,
    networkLimiterCap: '1mb',
    clearOnExit: false,
    blockPopups: true,
    blockLocationAccess: true,
    blockMicCamera: true,

    // 7. Languages
    language: 'en-US',

    // 8. System & Performance
    memorySaver: true,
    memoryTarget: 1500,
    batterySaver: false,
    performanceMode: 'balanced',
    hardwareAcceleration: true,

    // 9. Quick Site Snippets
    snippets: JSON.stringify([]),

    // 10. Software Updates
    updateChannel: 'stable',
    autoDownloadUpdates: true
  };
}

const { cspMeta, napturePageCsp } = require('./internal-page-csp');

function buildSettingsPage(options = {}) {
  const devMode = options && options.devMode === true;
  const stored = getAllSettings();
  const defaults = getDefaultSettings();
  const settings = { ...defaults, ...stored };
  const currentNetworkCap = networkLimiterCore.normalizeCap(settings.networkLimiterCap);
  const storedHasBlockAiFeatures = Object.prototype.hasOwnProperty.call(stored, 'blockAiFeatures');
  const activeBlockAiFeatures = new Set(blockAi.normalizeGlobalFeatures(
    storedHasBlockAiFeatures
      ? stored.blockAiFeatures
      : (stored.blockAiGroup != null ? stored.blockAiGroup : defaults.blockAiFeatures)
  ));
  const lang = settings.language || 'en-US';
  const t = (k) => (i18n ? i18n.t(k, lang) : k);
  const blockAiFeatureGroups = blockAi.getFeatureGroups().map((group) => ({
    label: t(group.key === 'shared' ? 'block_ai_all_sites' : 'block_ai_' + group.key),
    options: group.features.map((key) => ({
      key,
      label: blockAi.FEATURES[key],
      checked: activeBlockAiFeatures.has(key)
    }))
  }));
  const savedPanelLayouts = sanitizeCustomPanelLayouts(settings.customPanelLayouts);
  const livePanelLayout = currentPanelLayout(settings);
  const { naptureVersion, newebChromiumVersion, electronVersion, chromiumVersion } = getAppVersions();
  // A saved channel choice is kept. With no saved choice, the installed build
  // sets the default channel.
  settings.updateChannel = resolveUpdateChannel({
    version: naptureVersion,
    savedChannel: stored.updateChannel
  });
  const releaseInfo = versioning.getVersionInfo(naptureVersion);
  const plainVersion = naptureVersion.replace(/^v/, '');
  const aboutIcon = releaseInfo.iconDataUrl
    ? `<img class="about-release-icon" src="${releaseInfo.iconDataUrl}" alt="">`
    : '';
  const aboutProduct = versioning.escapeHtmlText(
    releaseInfo.hasName ? releaseInfo.displayName : t('napture_browser_product')
  );

  const versions = {
    electron: electronVersion,
    chrome: chromiumVersion,
    node: process.versions.node || '22.x',
    v8: process.versions.v8 || '13.x'
  };

  // The sidebar is data, not markup: the elements library owns the row
  // structure, icons and active state. Only the section targets live here.
  const navEntries = [
    { group: t('nav_group_general') },
    { target: 'appearance', label: t('nav_appearance'), icon: 'appearance', active: true },
    { target: 'toolbar', label: t('nav_toolbar'), icon: 'toolbar' },
    { target: 'search', label: t('nav_search'), icon: 'search' },
    { target: 'startup', label: t('nav_startup'), icon: 'power' },
    { target: 'languages', label: t('nav_languages'), icon: 'globe' },
    { target: 'sync', label: t('nav_sync'), icon: 'sync', badge: 'Beta' },
    { group: t('nav_group_privacy') },
    { target: 'privacy', label: t('nav_privacy'), icon: 'privacy' },
    { target: 'dns', label: t('nav_dns'), icon: 'network' },
    { target: 'sites', label: 'Site settings', icon: 'globe' },
    { target: 'containers', label: t('nav_containers'), icon: 'containers' },
    { group: t('nav_group_tools') },
    { target: 'extensions', label: t('nav_extensions'), icon: 'extensions' },
    { target: 'snippets', label: t('nav_snippets'), icon: 'snippets' },
    { target: 'grimoire', label: t('nav_grimoire'), icon: 'grimoire' },
    { target: 'import', label: t('import'), icon: 'import' },
    { target: 'downloads', label: t('nav_downloads'), icon: 'folder' },
    { target: 'default-browser', label: t('nav_default_browser'), icon: 'browser' },
    { group: t('nav_group_system') },
    { target: 'system', label: t('nav_system'), icon: 'system' }
  ];
  if (devMode) {
    navEntries.push({ target: 'dev', label: 'Developer', icon: 'dev', className: 'nb-nav__item--dev' });
  }
  navEntries.push(
    { target: 'reset', label: t('nav_reset'), icon: 'reset' },
    { target: 'about', label: t('nav_about'), icon: 'about' }
  );

  const settingsSidebar = elements.sidebar({
    title: t('settings_title'),
    icon: 'settings',
    ariaLabel: t('settings_title'),
    items: navEntries.map((entry) => entry.group
      ? { group: entry.group }
      : {
          label: entry.label,
          icon: entry.icon,
          active: entry.active === true,
          badge: entry.badge || null,
          className: entry.className || '',
          attrs: { 'data-target': entry.target }
        })
  });

  const PAGE_DATA_JSON = JSON.stringify({
    devMode: devMode,
    containers_no_sites: t('containers_no_sites'),
    containers_no_containers: t('containers_no_containers'),
    extension_remove_btn: t('extension_remove_btn'),
    cancel: t('cancel'),
    save: t('save'),
    clear_data_btn: t('clear_data_btn'),
    delete: t('delete'),
    edit: t('edit'),
    containers_new_btn: t('containers_new_btn'),
    containerColors: (containerStore && containerStore.CONTAINER_COLORS) || ['#4f7cff'],
    extension_install_btn: t('extension_install_btn'),
    extension_installed_toast: t('extension_installed_toast'),
    extension_installing: t('extension_installing'),
    extension_removed_toast: t('extension_removed_toast'),
    extension_removing: t('extension_removing'),
    extension_remove_confirm: t('extension_remove_confirm'),
    extension_none_installed: t('extension_none_installed'),
    toolbarLayout: settings.toolbarLayout || '',
    url_label: t('url_label'),
    description_label: t('description_label'),
    snippet_label: t('snippet_label'),
    snippets: settings.snippets || '',
    adblock_custom_saved: t('adblock_custom_saved'),
    dns_invalid_server: t('dns_invalid_server'),
    dns_invalid_doh_url: t('dns_invalid_doh_url'),
    grimoire_forget_on_kindle: t('grimoire_forget_on_kindle'),
    grimoire_unlink_confirm: t('grimoire_unlink_confirm'),
    grimoire_status_linked: t('grimoire_status_linked'),
    grimoire_status_none: t('grimoire_status_none'),
    livePanelLayout: livePanelLayout,
    savedPanelLayouts: savedPanelLayouts,
    panelLayoutThemes: PANEL_LAYOUT_THEMES.map((preset) => ({
          id: preset.id,
          name: preset.name,
          layout: preset.layout
        })),
    releaseNotesSource: getReleaseNotesSource()
  }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en" data-nb-surface="page">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${cspMeta(napturePageCsp())}
  <title>Settings</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    /* Tokens, reset and component library: napture/styles/design-system.css */
    ${getDesignSystemCss()}

    * { box-sizing: border-box; margin: 0; padding: 0; }
    
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: var(--bg-app); }
    ::-webkit-scrollbar-thumb { background: #2E2F3E; border-radius: 4px; }
    ::-webkit-scrollbar-thumb:hover { background: var(--accent); }

    body {
      background-color: var(--bg-app);
      color: var(--text-primary);
      font-family: var(--font-main);
      font-size: 13px;
      line-height: 1.5;
      display: flex;
      height: 100vh;
      overflow: hidden;
      user-select: none;
      -webkit-font-smoothing: antialiased;
    }

    /* The sidebar shell, rows and badges come from the design system:
       napture/src/components/elements.js renders them. Only the developer
       category keeps a page colour. */
    .nb-nav__item--dev { color: #4ade80; }
    .nb-nav__item--dev:hover { background-color: rgba(74, 222, 128, 0.1); color: #86efac; }
    .nb-nav__item--dev.is-active {
      background-color: rgba(74, 222, 128, 0.14);
      border-color: rgba(74, 222, 128, 0.45);
      color: #4ade80;
    }
    .dev-section-header { display: flex; align-items: center; gap: 10px; }
    .dev-section-header .section-title { color: #4ade80; }
    .dev-card-group { border-color: rgba(74, 222, 128, 0.22); }
    .dev-actions-row { display: block; }
    .dev-actions { display: flex; flex-wrap: wrap; gap: 8px; width: 100%; }
    .btn.dev-btn {
      border: 1px solid rgba(74, 222, 128, 0.35);
      background: rgba(74, 222, 128, 0.08);
      color: #86efac;
      font-size: 12px;
      padding: 7px 12px;
      border-radius: 8px;
    }
    .btn.dev-btn:hover { background: rgba(74, 222, 128, 0.16); border-color: rgba(74, 222, 128, 0.6); }
    .btn.dev-btn:disabled { opacity: 0.55; cursor: default; }
    .btn.dev-btn-primary { background: #16a34a; border-color: #22c55e; color: #f0fdf4; }
    .btn.dev-btn-primary:hover { background: #15803d; }
    .btn.dev-btn-danger { border-color: rgba(248, 113, 113, 0.4); background: rgba(248, 113, 113, 0.08); color: #fca5a5; }
    .btn.dev-btn-danger:hover { background: rgba(248, 113, 113, 0.16); }
    .dev-inline-toggle {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 12px;
      color: var(--text-secondary);
      white-space: nowrap;
    }
    .dev-metrics {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 1px;
      background: var(--border-color);
      border-top: 1px solid var(--border-color);
    }
    .dev-metric { display: flex; flex-direction: column; gap: 3px; padding: 11px 16px; background: var(--bg-card); }
    .dev-metric span { font-size: 11px; color: var(--text-secondary); }
    .dev-metric strong { font-size: 12px; font-weight: 600; color: var(--text-primary); word-break: break-all; }
    .dev-metric-wide { grid-column: 1 / -1; }

    /* Main Content Area */
    .main-area {
      flex-grow: 1;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    /* Sticky Search Bar Header */
    .top-bar {
      height: 61px;
      background-color: var(--bg-app);
      border-bottom: 1px solid var(--border-color);
      display: flex;
      align-items: center;
      padding: 0 36px;
      flex-shrink: 0;
    }

    .search-field {
      width: 100%;
      max-width: 460px;
    }

    .site-search-field {
      width: 240px;
    }

    .content-viewport {
      flex-grow: 1;
      overflow-y: auto;
      padding: 32px 40px;
    }

    .settings-container {
      max-width: 760px;
      margin: 0 auto;
      padding-bottom: 60px;
    }

    @keyframes sectionFadeIn {
      from {
        opacity: 0;
        transform: translateY(5px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    .section {
      display: none;
      margin-bottom: 32px;
    }

    .section.active {
      display: block;
      animation: sectionFadeIn 0.22s cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }

    .section.search-active {
      display: block;
    }

    .section-header {
      margin-bottom: 16px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--border-color);
    }

    .section-title {
      font-size: 18px;
      font-weight: 600;
      color: var(--text-primary);
      letter-spacing: -0.3px;
    }

    /* Flat Card Group */
    .card-group {
      background-color: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: 12px;
      overflow: hidden;
      margin-bottom: 20px;
      transition: border-color 0.2s ease, box-shadow 0.2s ease;
    }

    .adblock-filters-summary {
      cursor: pointer;
      list-style: none;
    }

    .adblock-filters-summary::-webkit-details-marker {
      display: none;
    }

    .adblock-filters-chevron {
      flex-shrink: 0;
      color: var(--text-muted);
      transition: transform 0.2s ease;
    }

    .adblock-filters-details[open] .adblock-filters-chevron {
      transform: rotate(180deg);
    }

    .adblock-filters-body {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 0 20px 16px;
    }

    .block-ai-options {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .block-ai-group {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .block-ai-group-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--text-muted);
    }

    .block-ai-group-options {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 16px;
    }

    .block-ai-option {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: var(--text-secondary);
      cursor: pointer;
    }

    .block-ai-option input {
      accent-color: var(--accent);
    }

    .adblock-filters-textarea {
      width: 100%;
      height: 140px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      line-height: 1.5;
      background: var(--bg-input);
      color: var(--text-primary);
      border: 1px solid var(--border-color);
      border-radius: 8px;
      padding: 10px;
      resize: vertical;
      box-sizing: border-box;
      outline: none;
    }

    .adblock-filters-actions {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 10px;
    }

    .adblock-filters-status {
      font-size: 11px;
      color: var(--text-muted);
    }

    .card-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 16px 20px;
      border-bottom: 1px solid var(--border-color);
      gap: 20px;
      transition: background-color 0.18s ease;
    }

    .card-row:hover {
      background-color: rgba(255, 255, 255, 0.015);
    }

    .card-row:last-child {
      border-bottom: none;
    }

    .card-row[hidden] {
      display: none;
    }

    .network-limiter-speed {
      flex-shrink: 0;
      color: var(--nb-text-secondary);
      font-family: var(--nb-font-mono);
      font-size: var(--nb-text-xs);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .row-info {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .row-label {
      font-size: 13px;
      font-weight: 500;
      color: var(--text-primary);
    }

    .row-desc {
      font-size: 12px;
      color: var(--text-secondary);
    }

    /* Napture Sync */
    #sync-code-value {
      flex-shrink: 0;
      padding: 8px 14px;
      border-radius: 8px;
      border: 1px solid var(--border-color);
      background-color: var(--bg-input);
      color: var(--text-primary);
      font-family: var(--nb-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      font-size: 16px;
      font-weight: 700;
      letter-spacing: 1px;
      white-space: nowrap;
      user-select: all;
      cursor: text;
    }

    #sync-code-input {
      width: 300px;
      text-align: center;
      text-transform: uppercase;
      letter-spacing: 1px;
      font-family: var(--nb-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    }

    .sync-code-row {
      flex-wrap: wrap;
    }

    .sync-first-row {
      flex-direction: column;
      align-items: stretch;
      gap: 14px;
    }

    .sync-first-row .row-info {
      flex: none;
    }

    .sync-choice-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }

    .sync-choice-actions .btn {
      flex: 1 1 200px;
      justify-content: center;
    }

    #sync-message {
      min-height: 18px;
      margin-top: 8px;
      font-size: 12px;
      color: var(--text-secondary);
    }

    /* Panel layout presets and saved layouts */
    .panel-layout-preset-row select {
      min-width: 220px;
      max-width: 340px;
    }

    .custom-layout-save-controls {
      flex-wrap: wrap;
      justify-content: flex-end;
    }

    .custom-layout-save-controls input[type="text"] {
      width: 200px;
    }

    .custom-layout-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }

    .custom-layout-name {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    @media (max-width: 540px) {
      .panel-layout-preset-row {
        align-items: flex-start;
        flex-direction: column;
      }

      .panel-layout-preset-row select {
        width: 100%;
        max-width: none;
      }
    }

    /* Widevine troubleshooting disclosure */
    .widevine-help {
      border-top: 1px solid var(--border-color);
    }

    .widevine-help-summary {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 20px;
      cursor: pointer;
      list-style: none;
      font-size: 12px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .widevine-help-summary::-webkit-details-marker {
      display: none;
    }

    .widevine-help-summary:hover {
      color: var(--accent);
    }

    .widevine-help-chevron {
      flex-shrink: 0;
      color: var(--text-muted);
      transition: transform 0.2s ease;
    }

    .widevine-help[open] .widevine-help-chevron {
      transform: rotate(180deg);
    }

    .widevine-help-body {
      padding: 0 20px 16px;
      font-size: 12px;
      line-height: 1.65;
      color: var(--text-secondary);
      overflow-wrap: anywhere;
    }

    .widevine-help-body p {
      margin: 0 0 8px;
    }

    .widevine-help-body ol {
      margin: 0 0 8px;
      padding-left: 20px;
    }

    .widevine-help-body li {
      margin-bottom: 5px;
    }

    .widevine-help-body strong {
      color: var(--text-primary);
      font-weight: 600;
    }

    .widevine-help-body code {
      padding: 1px 5px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.06);
      color: var(--text-primary);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
    }

    /* Container management */
    .container-settings-item .row-label {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .container-settings-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      flex-shrink: 0;
    }

    .container-settings-empty {
      padding: 16px 20px;
      color: var(--text-muted);
      font-size: 12px;
    }

    #containers-settings-list .card-row:last-child,
    #container-sites-settings-list .card-row:last-child {
      border-bottom: none;
    }

    .container-settings-form {
      flex-direction: column;
      align-items: stretch;
      gap: 14px;
    }

    .container-settings-form-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .container-settings-form-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
    }

    .container-settings-field {
      display: flex;
      flex: 1;
      min-width: 180px;
      flex-direction: column;
      gap: 6px;
      font-size: 11px;
      color: var(--text-secondary);
    }

    .container-settings-field input,
    .container-settings-field select {
      width: 100%;
    }

    .container-settings-swatches {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .container-settings-swatch {
      width: 24px;
      height: 24px;
      padding: 0;
      border: 2px solid transparent;
      border-radius: 50%;
      cursor: pointer;
      box-shadow: inset 0 0 0 1px var(--border-color);
    }

    .container-settings-swatch.active {
      border-color: var(--text-primary);
    }

    .container-settings-form-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }

    .container-settings-error {
      color: var(--danger);
      font-size: 11px;
    }

    .container-site-add-controls {
      flex: 1;
      justify-content: flex-end;
      flex-wrap: wrap;
    }

    .container-site-add-controls input {
      flex: 1;
      min-width: 180px;
    }

    .container-site-add-controls select {
      max-width: 180px;
    }

    /* Site data & permissions */
    .site-settings-row {
      cursor: pointer;
      /* Large histories can produce hundreds of host rows. Let Chromium skip
         layout/paint for rows outside the viewport instead of laying out the
         whole list on first render. 41.5px content + 32px padding + 1px border
         matches the measured 74.5px row height. */
      content-visibility: auto;
      contain-intrinsic-size: auto 41.5px;
    }

    .site-settings-row-selected {
      background-color: rgba(127, 140, 255, 0.08);
    }

    .site-settings-detail-dropdown {
      background-color: rgba(0, 0, 0, 0.18);
      border-bottom: 1px solid var(--border-color);
    }

    .site-settings-detail-dropdown .card-row {
      padding-left: 32px;
    }

    .site-settings-toggle {
      background: transparent;
      border: none;
      padding: 4px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--text-secondary);
      cursor: pointer;
      flex-shrink: 0;
    }

    .site-settings-toggle:hover {
      background: transparent;
      color: var(--text-primary);
    }

    .site-settings-chevron {
      display: block;
      transition: transform 0.2s ease;
    }

    .site-settings-row-selected .site-settings-chevron,
    .site-settings-toggle[aria-expanded="true"] .site-settings-chevron {
      transform: rotate(180deg);
    }

    .site-settings-toggle[disabled] {
      opacity: 0.4;
      cursor: default;
    }

    .site-permissions-row-toggle {
      cursor: pointer;
    }

    .site-permissions-row-toggle[data-disabled="true"] {
      cursor: default;
    }

    .site-permissions-dropdown {
      background-color: rgba(0, 0, 0, 0.10);
    }

    .site-settings-detail-dropdown .site-permissions-dropdown .card-row {
      padding-left: 48px;
    }

    .site-blocker-section {
      background-color: rgba(0, 0, 0, 0.10);
    }

    .site-blocker-section .card-row {
      padding-left: 32px;
    }

    .site-block-ai-row {
      align-items: flex-start;
    }

    .site-block-ai-controls {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
      max-width: 420px;
    }

    .site-block-ai-options {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 6px 12px;
    }

    .site-block-ai-option {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: var(--text-secondary);
      white-space: nowrap;
      cursor: pointer;
    }

    .site-block-ai-option input {
      accent-color: var(--accent);
    }

    #site-settings-list .card-row:last-child {
      border-bottom: none;
    }

    #site-settings-detail .card-row:last-child {
      border-bottom: none;
    }

    /* Form Controls */
    .control-group {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    select, input[type="text"] {
      background-color: var(--bg-input);
      border: 1px solid var(--border-color);
      border-radius: 8px;
      color: var(--text-primary);
      padding: 7px 12px;
      font-family: inherit;
      font-size: 12px;
      outline: none;
      transition: border-color 0.2s ease, box-shadow 0.2s ease;
    }

    select {
      cursor: pointer;
      padding-right: 28px;
    }

    select:focus, input[type="text"]:focus {
      border-color: var(--border-focus);
      box-shadow: 0 0 0 2px rgba(127, 140, 255, 0.15);
    }

    /* Buttons and switches are design-system components; page CSS only keeps
       layout for the rows that host them. */

    /* Flat Radio Option Grid */
    .radio-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 12px;
      width: 100%;
      padding: 16px 20px;
    }

    .radio-grid.three-col {
      grid-template-columns: repeat(3, 1fr);
    }

    @media (max-width: 768px) {
      .radio-grid.three-col {
        grid-template-columns: 1fr;
      }
    }

    .radio-card {
      background-color: var(--bg-input);
      border: 1px solid var(--border-color);
      border-radius: 10px;
      padding: 14px;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 4px;
      transition: border-color 0.18s ease, background-color 0.18s ease, box-shadow 0.18s ease;
    }

    .radio-card:hover {
      border-color: rgba(127, 140, 255, 0.4);
      background-color: rgba(255, 255, 255, 0.04);
    }

    .radio-card:active {
      background-color: rgba(255, 255, 255, 0.06);
    }

    .radio-card.active {
      border-color: var(--accent);
      background-color: #20212a;
    }

    .radio-title {
      font-weight: 600;
      font-size: 13px;
      color: var(--text-primary);
    }

    .radio-sub {
      font-size: 11px;
      color: var(--text-secondary);
    }

    /* Flat Metrics Table */
    .metrics-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 4px;
    }

    .metrics-table th, .metrics-table td {
      padding: 12px 20px;
      text-align: left;
      border-bottom: 1px solid var(--border-color);
      font-size: 13px;
    }

    .metrics-table tr:last-child td {
      border-bottom: none;
    }

    .metrics-table td:last-child {
      text-align: right;
      font-family: monospace;
      color: #8c98ff;
    }

    /* Flat Toast Notification */
    @keyframes toastSlideIn {
      from {
        opacity: 0;
        transform: translateY(8px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    #toast-bar {
      position: fixed;
      bottom: 24px;
      right: 24px;
      background-color: var(--bg-card);
      border: 1px solid var(--border-focus);
      border-radius: 10px;
      color: var(--text-primary);
      padding: 12px 20px;
      font-weight: 500;
      font-size: 13px;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
      animation: toastSlideIn 0.22s cubic-bezier(0.16, 1, 0.3, 1) forwards;
      transition: opacity 0.2s ease, transform 0.2s ease;
    }

    /* Empty State */
    .empty-state {
      display: none;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 60px 20px;
      text-align: center;
      color: var(--text-muted);
    }

    .empty-icon {
      width: 48px;
      height: 48px;
      margin-bottom: 16px;
      color: var(--text-muted);
      opacity: 0.6;
    }

    .empty-title {
      font-size: 16px;
      font-weight: 600;
      color: var(--text-secondary);
      margin-bottom: 6px;
    }

    /* Modal Dialog */
    .modal-overlay {
      position: fixed;
      top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(10, 11, 14, 0.85);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 2000;
      backdrop-filter: blur(4px);
    }

    @keyframes modalFadeIn {
      from {
        opacity: 0;
        transform: scale(0.96) translateY(4px);
      }
      to {
        opacity: 1;
        transform: scale(1) translateY(0);
      }
    }

    .modal-box {
      background-color: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: 16px;
      width: 100%;
      max-width: 460px;
      padding: 24px;
      animation: modalFadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }

    .modal-title {
      font-size: 16px;
      font-weight: 600;
      margin-bottom: 12px;
    }

    .modal-desc {
      font-size: 13px;
      color: var(--text-secondary);
      margin-bottom: 20px;
    }

    .checkbox-row {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 12px;
      cursor: pointer;
    }

    .checkbox-row input[type="checkbox"] {
      width: 16px;
      height: 16px;
      accent-color: var(--accent);
      cursor: pointer;
    }

    .modal-actions {
      display: flex;
      justify-content: flex-end;
      gap: 12px;
      margin-top: 24px;
    }

    .delete-napture-list {
      margin: 0 0 14px 0;
      padding-left: 20px;
      font-size: 13px;
      color: var(--text-secondary);
      line-height: 1.7;
    }

    .delete-napture-warning {
      font-size: 13px;
      font-weight: 600;
      color: var(--danger, #ff4d4f);
      margin-bottom: 14px;
    }

    .delete-napture-confirm-label {
      display: block;
      font-size: 12px;
      color: var(--text-secondary);
      margin-bottom: 6px;
    }

    .delete-napture-input {
      width: 100%;
      box-sizing: border-box;
      padding: 9px 12px;
      border-radius: 8px;
      border: 1px solid var(--border-color);
      background: var(--bg-input);
      color: var(--text-primary);
      font-size: 13px;
      outline: none;
    }

    .delete-napture-input:focus {
      border-color: var(--danger, #ff4d4f);
    }

    #btn-confirm-delete-napture:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    /* Toolbar Customizer Visual Builder Suite */
    .toolbar-customizer-modal-box {
      max-width: 860px !important;
      width: 92vw !important;
      max-height: 90vh !important;
      display: flex !important;
      flex-direction: column !important;
      overflow: hidden !important;
      padding: 24px 28px !important;
    }

    .toolbar-builder-container {
      display: flex;
      flex-direction: column;
      gap: 14px;
      overflow-y: auto;
      flex: 1;
      padding-right: 4px;
      max-height: calc(90vh - 200px);
    }

    .builder-section {
      background: rgba(255, 255, 255, 0.02);
      border: 1px solid var(--border-color);
      border-radius: var(--nb-radius-chrome);
      padding: 12px 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .builder-section-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }

    .builder-section-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .builder-section-subtitle {
      font-size: 11px;
      color: var(--text-secondary);
    }

    /* Live Preview Bar */
    .toolbar-live-preview-bar {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 8px 12px;
      background: rgba(14, 15, 20, 0.95);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: var(--nb-radius-chrome);
      min-height: 42px;
      width: 100%;
      box-sizing: border-box;
      overflow-x: auto;
    }

    .preview-brand {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 8px;
      background: rgba(255, 255, 255, 0.04);
      border-radius: var(--nb-radius-chrome);
      border: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 11px;
      font-weight: 600;
      color: var(--text-primary);
      flex-shrink: 0;
    }

    .preview-item {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 28px;
      border-radius: var(--nb-radius-chrome);
      font-size: 11px;
      background: rgba(255, 255, 255, 0.06);
      color: var(--text-primary);
      border: 1px solid rgba(255, 255, 255, 0.08);
      white-space: nowrap;
      user-select: none;
      flex-shrink: 0;
      padding: 0 8px;
      gap: 5px;
    }

    .preview-item.preview-btn {
      width: 28px;
      padding: 0;
      color: var(--text-secondary);
    }

    .preview-item.preview-address {
      flex: 1 1 180px;
      min-width: 130px;
      max-width: 440px;
      height: 28px;
      border-radius: var(--nb-radius-chrome);
      background: rgba(0, 0, 0, 0.4);
      border: 1px solid rgba(127, 140, 255, 0.3);
      color: var(--text-muted);
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 0 10px;
      font-size: 11px;
      justify-content: flex-start;
    }

    .preview-item.preview-spacer {
      flex: 1 1 0px;
      min-width: 24px;
      height: 24px;
      border: 1px dashed rgba(255, 255, 255, 0.2);
      background: rgba(255, 255, 255, 0.02);
      border-radius: var(--nb-radius-chrome);
      color: var(--text-muted);
      font-size: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0 4px;
    }

    .preview-item.preview-separator {
      flex: 0 0 10px;
      width: 10px;
      height: 20px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: transparent;
      border: none;
      padding: 0;
    }

    .preview-item.preview-separator::after {
      content: '';
      width: 1px;
      height: 16px;
      background: rgba(255, 255, 255, 0.25);
    }

    /* Active Toolbar Slots */
    .active-slots-container {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      min-height: 52px;
      padding: 10px;
      background: rgba(0, 0, 0, 0.25);
      border: 1px dashed rgba(255, 255, 255, 0.12);
      border-radius: var(--nb-radius-chrome);
      align-items: center;
      transition: background 0.2s ease, border-color 0.2s ease;
    }

    .active-slots-container.drag-over-tray {
      background: rgba(239, 68, 68, 0.08);
      border-color: rgba(239, 68, 68, 0.4);
    }

    .toolbar-slot-card {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 10px;
      background: var(--bg-hover);
      border: 1px solid var(--border-color);
      border-radius: var(--nb-radius-chrome);
      font-size: 12px;
      color: var(--text-primary);
      cursor: grab;
      user-select: none;
      transition: transform 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
      position: relative;
    }

    .toolbar-slot-card:hover {
      border-color: var(--accent);
      background: rgba(255, 255, 255, 0.08);
    }

    .toolbar-slot-card.is-address {
      border-color: rgba(127, 140, 255, 0.4);
      background: rgba(127, 140, 255, 0.08);
    }

    .toolbar-slot-card.dragging {
      opacity: 0.35;
      cursor: grabbing;
    }

    .toolbar-slot-card.drop-before::before {
      content: '';
      position: absolute;
      left: -6px;
      top: 0;
      bottom: 0;
      width: 3px;
      background: var(--accent);
      border-radius: 3px;
      box-shadow: 0 0 8px var(--accent);
      z-index: 10;
      pointer-events: none;
    }

    .toolbar-slot-card.drop-after::after {
      content: '';
      position: absolute;
      right: -6px;
      top: 0;
      bottom: 0;
      width: 3px;
      background: var(--accent);
      border-radius: 3px;
      box-shadow: 0 0 8px var(--accent);
      z-index: 10;
      pointer-events: none;
    }

    .slot-drag-handle {
      color: var(--text-muted);
      cursor: grab;
      display: flex;
      align-items: center;
    }

    .slot-icon {
      color: var(--accent);
      display: flex;
      align-items: center;
    }

    .slot-name {
      font-weight: 500;
      font-size: 12px;
      white-space: nowrap;
    }

    .slot-type-badge {
      font-size: 9px;
      color: var(--text-muted);
      padding: 1px 5px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.06);
      text-transform: uppercase;
    }

    .slot-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      margin-left: 4px;
    }

    .slot-btn {
      background: transparent;
      border: none;
      color: var(--text-secondary);
      cursor: pointer;
      padding: 2px 5px;
      border-radius: 4px;
      font-size: 11px;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s ease;
    }

    .slot-btn:disabled {
      opacity: 0.3;
      cursor: not-allowed;
    }

    .slot-btn:not(:disabled):hover {
      background: rgba(255, 255, 255, 0.1);
      color: var(--text-primary);
    }

    .slot-btn.remove-btn:hover {
      background: rgba(239, 68, 68, 0.2);
      color: #f87171;
    }

    /* Available Items Tray */
    .tray-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
      gap: 8px;
    }

    .tray-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 12px;
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid var(--border-color);
      border-radius: var(--nb-radius-chrome);
      cursor: grab;
      transition: all 0.15s ease;
      user-select: none;
    }

    .tray-card:hover {
      background: rgba(255, 255, 255, 0.06);
      border-color: rgba(255, 255, 255, 0.18);
      transform: translateY(-1px);
    }

    .tray-card.in-use {
      opacity: 0.45;
      cursor: not-allowed;
      background: rgba(0, 0, 0, 0.15);
      border-color: rgba(255, 255, 255, 0.04);
    }

    .tray-card.in-use:hover {
      transform: none;
    }

    .tray-card-left {
      display: flex;
      align-items: center;
      gap: 8px;
      overflow: hidden;
    }

    .tray-card-icon {
      color: var(--accent);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .tray-card-info {
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .tray-card-title {
      font-size: 12px;
      font-weight: 500;
      color: var(--text-primary);
      white-space: nowrap;
      text-overflow: ellipsis;
      overflow: hidden;
    }

    .tray-card-desc {
      font-size: 10px;
      color: var(--text-muted);
    }

    .tray-add-btn {
      font-size: 11px;
      padding: 3px 8px;
      border-radius: 6px;
      background: rgba(127, 140, 255, 0.15);
      color: var(--accent);
      border: 1px solid rgba(127, 140, 255, 0.3);
      cursor: pointer;
      white-space: nowrap;
      transition: all 0.15s ease;
      flex-shrink: 0;
    }

    .tray-add-btn:hover {
      background: var(--accent);
      color: #fff;
    }

    .tray-status-badge {
      font-size: 10px;
      color: var(--text-muted);
      padding: 2px 6px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.05);
      white-space: nowrap;
      flex-shrink: 0;
    }

    /* Context menu in settings */
    .customizer-context-menu {
      position: fixed;
      background: var(--nb-popup-glass, var(--nb-popup-bg));
      border: 1px solid var(--nb-popup-border);
      border-radius: var(--nb-radius-lg);
      box-shadow: var(--nb-popup-shadow);
      backdrop-filter: blur(20px) saturate(150%);
      -webkit-backdrop-filter: blur(20px) saturate(150%);
      padding: var(--nb-space-3);
      z-index: 3000;
      min-width: 190px;
      display: flex;
      flex-direction: column;
      gap: var(--nb-space-1);
      animation: nb-pop-in var(--nb-duration-fast) var(--nb-ease-out);
    }

    html.nb-alpha-blur .customizer-context-menu {
      backdrop-filter: url(#nb-alpha-safe-blur) saturate(150%);
      -webkit-backdrop-filter: url(#nb-alpha-safe-blur) saturate(150%);
    }

    .customizer-context-menu.hidden {
      display: none !important;
    }

    .customizer-context-item {
      display: flex;
      align-items: center;
      gap: var(--nb-space-5);
      height: var(--nb-control-sm);
      padding: 0 var(--nb-space-5);
      border-radius: var(--nb-radius-sm);
      border: none;
      background: transparent;
      color: var(--nb-popup-text);
      font-family: inherit;
      font-size: var(--nb-text-base);
      font-weight: var(--nb-weight-medium);
      cursor: pointer;
      text-align: left;
      width: 100%;
    }

    .customizer-context-item:hover {
      background: var(--nb-popup-hover);
      color: var(--nb-popup-text);
    }

    .customizer-context-item.danger,
    .customizer-context-item.danger:hover {
      color: var(--nb-danger);
    }

    /* Software Update Clean Layout */
    .about-release-icon {
      width: 24px;
      height: 24px;
      object-fit: contain;
      flex-shrink: 0;
    }

    .update-version-badge {
      font-size: 10px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 20px;
      background: rgba(127, 140, 255, 0.15);
      color: var(--accent);
      border: 1px solid rgba(127, 140, 255, 0.25);
    }

    .alpha-badge {
      font-size: 10px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 4px;
      background: rgba(255, 170, 0, 0.18);
      color: #ffaa00;
      border: 1px solid rgba(255, 170, 0, 0.35);
      margin-left: 6px;
      display: inline-block;
      vertical-align: middle;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    .beta-badge {
      font-size: 10px;
      font-weight: 600;
      padding: 1px 8px;
      border-radius: 20px;
      background: rgba(127, 140, 255, 0.15);
      color: var(--accent);
      border: 1px solid rgba(127, 140, 255, 0.25);
      margin-left: 6px;
      display: inline-block;
      vertical-align: middle;
      letter-spacing: 0.3px;
    }

    .update-icon {
      width: 14px;
      height: 14px;
      display: inline-block;
      vertical-align: middle;
      transition: transform 0.3s ease;
    }

    .btn.checking .update-icon {
      animation: spin 1s linear infinite;
    }

    @keyframes spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    .update-release-notes {
      padding: 16px 20px;
      border-top: 1px solid var(--border-color);
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.6;
      background: rgba(255, 255, 255, 0.02);
      max-height: 260px;
      overflow-y: auto;
    }
    .update-release-notes h3,
    .update-release-notes h4,
    .update-release-notes h5,
    .update-release-notes h6 {
      margin: 10px 0 6px;
      color: var(--text-primary);
      font-weight: 600;
      line-height: 1.35;
    }
    .update-release-notes h3 { font-size: 14px; }
    .update-release-notes h4 { font-size: 13px; }
    .update-release-notes h5,
    .update-release-notes h6 { font-size: 12px; }
    .update-release-notes p { margin: 6px 0; }
    .update-release-notes ul,
    .update-release-notes ol { margin: 6px 0; padding-left: 20px; }
    .update-release-notes li { margin: 3px 0; }
    .update-release-notes a {
      color: var(--accent);
      text-decoration: none;
    }
    .update-release-notes a:hover { text-decoration: underline; }
    .update-release-notes img,
    .update-release-notes .release-notes-image {
      display: block;
      max-width: 100%;
      height: auto;
      margin: 8px 0;
      border: 1px solid var(--border-color);
      border-radius: 6px;
    }
    .update-release-notes code {
      padding: 1px 4px;
      border-radius: 3px;
      background: rgba(255, 255, 255, 0.07);
      font-family: monospace;
      font-size: 0.92em;
    }
    .update-release-notes pre {
      margin: 8px 0;
      padding: 10px 12px;
      border: 1px solid var(--border-color);
      border-radius: 6px;
      background: rgba(0, 0, 0, 0.2);
      white-space: pre-wrap;
      word-break: break-word;
    }
    .update-release-notes pre code {
      padding: 0;
      background: transparent;
    }
    .update-release-notes blockquote {
      margin: 8px 0;
      padding-left: 10px;
      border-left: 2px solid var(--border-color);
    }
    .update-release-notes hr {
      margin: 10px 0;
      border: 0;
      border-top: 1px solid var(--border-color);
    }
    .update-release-notes strong { color: var(--text-primary); }

    /* Charts embedded in the What's new notes (chart fenced blocks) */
    .update-release-notes .release-chart {
      margin: 10px 0;
      padding: 10px 12px 6px;
      border: 1px solid var(--border-color);
      border-radius: 8px;
      background: rgba(0, 0, 0, 0.18);
    }
    .update-release-notes .release-chart-title {
      margin-bottom: 8px;
      font-size: 12px;
      font-weight: 600;
      color: var(--text-primary);
    }
    .update-release-notes .release-chart-svg {
      display: block;
      width: 100%;
      height: auto;
      overflow: visible;
    }
    .update-release-notes .release-chart-bar { fill: #7f8cff; }
    .update-release-notes .release-chart-line {
      fill: none;
      stroke: #7f8cff;
      stroke-width: 2;
      stroke-linejoin: round;
      stroke-linecap: round;
    }
    .update-release-notes .release-chart-point { fill: #7f8cff; }
    .update-release-notes .release-chart-grid { stroke: rgba(255, 255, 255, 0.09); stroke-width: 1; }
    .update-release-notes .release-chart-axis { stroke: var(--border-color); stroke-width: 1; }
    .update-release-notes .release-chart-value,
    .update-release-notes .release-chart-label {
      fill: var(--text-muted);
      font-family: inherit;
      font-size: 10px;
    }
    .update-release-notes .release-chart-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    .update-release-notes .release-chart-table th,
    .update-release-notes .release-chart-table td {
      padding: 4px 6px;
      border-bottom: 1px solid var(--border-color);
      text-align: left;
    }
    .update-release-notes .release-chart-table td:last-child {
      text-align: right;
      color: var(--text-primary);
    }
    .update-release-notes .release-chart-note {
      margin: 6px 0 0;
      font-size: 10.5px;
      color: var(--text-muted);
    }

    .update-status-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12.5px;
      font-weight: 500;
    }
    .update-status-badge.success { color: #34d399; }
    .update-status-badge.info { color: #818cf8; }
    .update-status-badge.error { color: #f87171; }

    .import-type-options {
      display: flex;
      align-items: center;
      gap: 16px;
      flex-wrap: wrap;
    }
    .import-type-option {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 12.5px;
      color: var(--text-secondary);
      cursor: pointer;
      user-select: none;
    }
    .import-type-option input[type="checkbox"] {
      width: 15px;
      height: 15px;
      margin: 0;
      accent-color: #7f8cff;
      cursor: pointer;
    }

    /* Quick Site Snippets Styles */
    .snippet-prefix-wrapper {
      display: flex;
      align-items: center;
      background-color: var(--bg-input);
      border: 1px solid var(--border-color);
      border-radius: 8px;
      overflow: hidden;
      transition: border-color 0.2s ease, box-shadow 0.2s ease;
    }
    .snippet-prefix-wrapper:focus-within {
      border-color: var(--border-focus);
      box-shadow: 0 0 0 2px rgba(127, 140, 255, 0.15);
    }
    .snippet-prefix-wrapper input[type="text"] {
      border: none !important;
      box-shadow: none !important;
      background: transparent !important;
      border-radius: 0 !important;
      flex: 1;
    }

    .extension-row-icon {
      width: 28px;
      height: 28px;
      border-radius: 7px;
      background: var(--bg-hover);
      display: flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 auto;
      margin-right: 12px;
      color: var(--text-secondary);
    }
    .extension-row-icon img {
      width: 18px;
      height: 18px;
      object-fit: contain;
    }
    .slot-icon img,
    .tray-card-icon img,
    .preview-item img {
      width: 14px;
      height: 14px;
      object-fit: contain;
      border-radius: 3px;
      display: block;
    }
  </style>
</head>
<body>

  <!-- Left Sidebar -->
  ${settingsSidebar}

  <!-- Main Area -->
  <main class="main-area">
    <div class="top-bar">
      ${elements.searchField({ id: 'search-filter', placeholder: t('search_settings_placeholder'), className: 'search-field' })}
    </div>

    <div class="content-viewport nb-scroll" id="viewport">
      <div class="settings-container">

        <!-- SECTION 1: Appearance -->
        <div class="section active" id="sec-appearance">
          <div class="section-header"><h2 class="section-title">${t('sec_appearance')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('dynamic_bg_label')}</div>
                <div class="row-desc">${t('dynamic_bg_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-dynamicBackground', checked: settings.dynamicBackground })}
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('zoom_label')}</div>
                <div class="row-desc">${t('zoom_desc')}</div>
              </div>
              <select id="setting-defaultZoom">
                <option value="90" ${settings.defaultZoom === '90' ? 'selected' : ''}>90%</option>
                <option value="100" ${settings.defaultZoom === '100' ? 'selected' : ''}>100%</option>
                <option value="110" ${settings.defaultZoom === '110' ? 'selected' : ''}>110%</option>
                <option value="125" ${settings.defaultZoom === '125' ? 'selected' : ''}>125%</option>
                <option value="150" ${settings.defaultZoom === '150' ? 'selected' : ''}>150%</option>
              </select>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('switch_to_existing_tab_label')}</div>
                <div class="row-desc">${t('switch_to_existing_tab_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-switchToExistingTab', checked: settings.switchToExistingTab !== false })}
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('force_dark_mode_label')} <span class="beta-badge">Beta</span></div>
                <div class="row-desc">${t('force_dark_mode_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-forceDarkMode', checked: settings.forceDarkMode === true })}
            </div>
          </div>
        </div>

        <!-- SECTION: Quick Site Snippets -->
        <div class="section" id="sec-snippets">
          <div class="section-header" style="display: flex; align-items: center; justify-content: space-between;">
            <h2 class="section-title">${t('sec_snippets')}</h2>
            <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-add-snippet">${t('add_snippet_btn')}</button>
          </div>
          <div style="font-size: 12px; color: var(--text-secondary); margin-bottom: 16px;">
            ${t('snippets_desc')}
          </div>
          <div class="card-group" id="snippets-list-container">
            <!-- Dynamically populated snippet rows -->
          </div>
        </div>

        <!-- SECTION 2: Toolbar -->
        <div class="section" id="sec-toolbar">
          <div class="section-header"><h2 class="section-title">${t('sec_toolbar')}</h2></div>
          <div class="card-group">
            <div class="card-row panel-layout-preset-row">
              <div class="row-info">
                <label class="row-label" for="panel-layout-preset">Panel layout</label>
                <div class="row-desc">Start from a basic layout. Applying one replaces your current panel layout.</div>
              </div>
              <select id="panel-layout-preset" aria-label="Panel layout">
                <option value="">Choose a layout…</option>
                ${buildPanelLayoutPresetOptions()}
              </select>
            </div>
          </div>
          <div class="card-group">
            <div class="card-row custom-layout-save-row">
              <div class="row-info">
                <label class="row-label" for="custom-layout-name">Save current layout</label>
                <div class="row-desc">Store the panel layout as it is now, then apply it again from your saved layouts.</div>
              </div>
              <div class="control-group custom-layout-save-controls">
                <input type="text" id="custom-layout-name" placeholder="Layout name" maxlength="60" autocomplete="off">
                <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-save-custom-layout">Save layout</button>
              </div>
            </div>
            <div id="custom-layouts-list"></div>
          </div>
          <div class="card-group">
            <div class="card-row" id="home-url-row">
              <div class="row-info">
                <div class="row-label">${t('home_url_label')}</div>
                <div class="row-desc">${t('home_url_desc')}</div>
              </div>
              <input type="text" id="setting-homeUrl" value="${settings.homeUrl}" style="width: 220px;">
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('suggestions_label')}</div>
                <div class="row-desc">${t('suggestions_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-addressSuggestions', checked: settings.addressSuggestions })}
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('inline_autocomplete_label')}</div>
                <div class="row-desc">${t('inline_autocomplete_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-inlineAutocomplete', checked: settings.inlineAutocomplete })}
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('customize_toolbar_label') || 'Customize Toolbar'}</div>
                <div class="row-desc">${t('customize_toolbar_desc') || 'Customize toolbar button visibility, order, custom link items, spacers, and configuration code'}</div>
              </div>
              <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-customize-toolbar">${t('customize_toolbar_btn') || 'Customize Toolbar'}</button>
            </div>
          </div>
        </div>

        <!-- SECTION: Chrome Extensions -->
        <div class="section" id="sec-extensions">
          <div class="section-header"><h2 class="section-title">${t('sec_extensions')}</h2></div>
          <div style="font-size: 12px; color: var(--text-secondary); margin-bottom: 16px;">
            ${t('extensions_desc')}
          </div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('extension_install_label')}</div>
                <div class="row-desc">${t('extension_install_desc')}</div>
              </div>
              <div style="display: flex; gap: 8px; align-items: center;">
                <input type="text" id="extension-store-input" placeholder="https://chromewebstore.google.com/detail/..." style="width: 320px;">
                <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-install-extension">${t('extension_install_btn')}</button>
              </div>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('extension_toolbar_label')}</div>
                <div class="row-desc">${t('extension_toolbar_desc')}</div>
              </div>
            </div>
          </div>
          <div class="section-header" style="margin-top: 22px;"><h2 class="section-title">${t('extension_installed_title')}</h2></div>
          <div class="card-group" id="extensions-list-container"></div>
        </div>

        <!-- SECTION 3: Import Data -->
        <div class="section" id="sec-import">
          <div class="section-header"><h2 class="section-title">${t('sec_bookmarks')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('import_what_label')}</div>
                <div class="row-desc">${t('import_what_desc')}</div>
              </div>
              <div class="import-type-options">
                <label class="import-type-option"><input type="checkbox" id="import-type-bookmarks" checked> ${t('data_bookmarks')}</label>
                <label class="import-type-option"><input type="checkbox" id="import-type-history" checked> ${t('data_history')}</label>
                <label class="import-type-option"><input type="checkbox" id="import-type-cookies" checked> ${t('data_cookies')}</label>
              </div>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('import_bookmarks_btn')}</div>
                <div class="row-desc">${t('import_file_desc')}</div>
              </div>
              <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-import-file">${t('choose_file')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('auto_import_label')}</div>
                <div class="row-desc">${t('auto_import_desc')}</div>
              </div>
              <button class="btn nb-btn btn-primary btn-import-target nb-btn--primary" data-browser="all">${t('auto_import_all')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('browser_chrome')}</div>
                <div class="row-desc">${t('browser_chrome_desc')}</div>
              </div>
              <button class="btn nb-btn btn-primary btn-import-target nb-btn--primary" data-browser="chrome">${t('import_from_chrome')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('browser_edge')}</div>
                <div class="row-desc">${t('browser_edge_desc')}</div>
              </div>
              <button class="btn nb-btn btn-primary btn-import-target nb-btn--primary" data-browser="edge">${t('import_from_edge')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('browser_firefox')}</div>
                <div class="row-desc">${t('browser_firefox_desc')}</div>
              </div>
              <button class="btn nb-btn btn-primary btn-import-target nb-btn--primary" data-browser="firefox">${t('import_from_firefox')}</button>
            </div>
          </div>
        </div>

        <!-- SECTION 4: Search Engine -->
        <div class="section" id="sec-search">
          <div class="section-header"><h2 class="section-title">${t('sec_search')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('search_engine_label')}</div>
                <div class="row-desc">${t('search_engine_desc')}</div>
              </div>
              <select id="setting-searchEngine">
                <option value="google" ${settings.searchEngine === 'google' ? 'selected' : ''}>${t('search_engine_google')}</option>
                <option value="duckduckgo" ${settings.searchEngine === 'duckduckgo' ? 'selected' : ''}>${t('search_engine_duckduckgo')}</option>
                <option value="bing" ${settings.searchEngine === 'bing' ? 'selected' : ''}>${t('search_engine_bing')}</option>
                <option value="brave" ${settings.searchEngine === 'brave' ? 'selected' : ''}>${t('search_engine_brave')}</option>
                <option value="ecosia" ${settings.searchEngine === 'ecosia' ? 'selected' : ''}>${t('search_engine_ecosia')}</option>
              </select>
            </div>
          </div>
        </div>

        <!-- SECTION: Startup -->
        <div class="section" id="sec-startup">
          <div class="section-header"><h2 class="section-title">${t('sec_startup')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('startup_behavior_label')}</div>
                <div class="row-desc">${t('startup_behavior_desc')}</div>
              </div>
              <select id="setting-startupMode">
                <option value="restore_all" ${settings.startupMode === 'restore_all' || !settings.startupMode ? 'selected' : ''}>${t('startup_restore')}</option>
                <option value="open_home" ${settings.startupMode === 'open_home' ? 'selected' : ''}>${t('startup_home')}</option>
                <option value="restore_none" ${settings.startupMode === 'restore_none' ? 'selected' : ''}>${t('startup_welcome')}</option>
              </select>
            </div>
          </div>
        </div>

        <!-- SECTION 5: Privacy & Security -->
        <div class="section" id="sec-privacy">
          <div class="section-header"><h2 class="section-title">${t('sec_privacy')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('clear_browsing_data')}</div>
                <div class="row-desc">${t('clear_browsing_desc')}</div>
              </div>
              <button class="btn nb-btn btn-danger nb-btn--danger" id="btn-open-clear">${t('clear_data_btn')}</button>
            </div>
          </div>
          <div class="card-group">
            <div class="radio-grid" id="safeBrowsing-selection">
              <div class="radio-card ${settings.safeBrowsing === 'enhanced' ? 'active' : ''}" data-val="enhanced">
                <div class="radio-title">${t('sb_strict_title')}</div>
                <div class="radio-sub">${t('sb_strict_desc')}</div>
              </div>
              <div class="radio-card ${settings.safeBrowsing === 'standard' ? 'active' : ''}" data-val="standard">
                <div class="radio-title">${t('sb_standard_title')}</div>
                <div class="radio-sub">${t('sb_standard_desc')}</div>
              </div>
              <div class="radio-card ${settings.safeBrowsing === 'off' ? 'active' : ''}" data-val="off">
                <div class="radio-title">${t('sb_disabled_title')}</div>
                <div class="radio-sub">${t('sb_disabled_desc')}</div>
              </div>
            </div>
          </div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('third_party_cookies_label')}</div>
                <div class="row-desc">${t('third_party_cookies_desc')}</div>
              </div>
              <select id="setting-blockCookies">
                <option value="incognito" ${settings.blockCookies === 'incognito' ? 'selected' : ''}>${t('cookies_incognito')}</option>
                <option value="all" ${settings.blockCookies === 'all' ? 'selected' : ''}>${t('cookies_block_all')}</option>
                <option value="allow" ${settings.blockCookies === 'allow' ? 'selected' : ''}>${t('cookies_allow_all')}</option>
              </select>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('cookie_popups_label')}</div>
                <div class="row-desc">${t('cookie_popups_desc')}</div>
              </div>
              <select id="setting-cookiePopups">
                <option value="off" ${settings.cookiePopups === 'off' ? 'selected' : ''}>${t('cookie_popups_off')}</option>
                <option value="reject_all" ${settings.cookiePopups === 'reject_all' ? 'selected' : ''}>${t('cookie_popups_reject_all')}</option>
                <option value="allow_all" ${settings.cookiePopups === 'allow_all' ? 'selected' : ''}>${t('cookie_popups_allow_all')}</option>
              </select>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('adblock_label')}</div>
                <div class="row-desc">${t('adblock_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-adBlock', checked: settings.adBlock })}
            </div>
            <details class="adblock-filters-details">
              <summary class="card-row adblock-filters-summary">
                <div class="row-info">
                  <div class="row-label">${t('adblock_custom_label')}</div>
                  <div class="row-desc">${t('adblock_custom_desc')}</div>
                </div>
                <svg class="adblock-filters-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
              </summary>
              <div class="adblock-filters-body">
                <textarea id="setting-customFilters" spellcheck="false" placeholder="${t('adblock_custom_placeholder')}" class="adblock-filters-textarea">${escapeHtmlText(settings.customFilters || '')}</textarea>
                <div class="adblock-filters-actions">
                  <span id="custom-filters-status" class="adblock-filters-status"></span>
                  <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-save-custom-filters">${t('adblock_custom_save')}</button>
                </div>
              </div>
            </details>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('block_ai_label')}</div>
                <div class="row-desc">${t('block_ai_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-blockAi', checked: settings.blockAi === true })}
            </div>
            <details class="adblock-filters-details block-ai-details">
              <summary class="card-row adblock-filters-summary">
                <div class="row-info">
                  <div class="row-label">${t('block_ai_what_label')}</div>
                  <div class="row-desc">${t('block_ai_what_desc')}</div>
                </div>
                <svg class="adblock-filters-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
              </summary>
              <div class="adblock-filters-body block-ai-body">
                <div class="block-ai-options" id="setting-blockAiFeatures">
                  ${blockAiFeatureGroups.map((group) => `
                  <div class="block-ai-group">
                    <div class="block-ai-group-label">${escapeHtmlText(group.label)}</div>
                    <div class="block-ai-group-options">
                      ${group.options.map((option) => `<label class="block-ai-option"><input type="checkbox" value="${escapeHtmlText(option.key)}"${option.checked ? ' checked' : ''}><span>${escapeHtmlText(option.label)}</span></label>`).join('')}
                    </div>
                  </div>`).join('')}
                </div>
              </div>
            </details>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('dnt_label')}</div>
                <div class="row-desc">${t('dnt_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-doNotTrack', checked: settings.doNotTrack })}
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('user_agent_napture_label')}</div>
                <div class="row-desc">${t('user_agent_napture_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-sendNaptureUserAgent', checked: settings.sendNaptureUserAgent !== false })}
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('https_only_label')}</div>
                <div class="row-desc">${t('https_only_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-httpsOnly', checked: settings.httpsOnly })}
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('netwatch_settings_label')}</div>
                <div class="row-desc">${t('netwatch_settings_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-netwatch', checked: settings.netwatch !== false })}
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('netwatch_blocklist_label')}</div>
                <div class="row-desc">${t('netwatch_blocklist_desc')}</div>
              </div>
              <button class="btn nb-btn" id="btn-open-netwatch-blocklist">${t('netwatch_blocklist_btn')}</button>
            </div>
          </div>
        </div>

        <!-- SECTION: DNS & Network -->
        <div class="section" id="sec-dns">
          <div class="section-header"><h2 class="section-title">${t('sec_dns')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('dns_provider_label')}</div>
                <div class="row-desc">${t('dns_provider_desc')}</div>
              </div>
              <select id="setting-dnsProvider">
                <option value="system" ${settings.dnsProvider === 'system' || !settings.dnsProvider ? 'selected' : ''}>${t('dns_system')}</option>
                <option value="cloudflare" ${settings.dnsProvider === 'cloudflare' ? 'selected' : ''}>${t('dns_cloudflare')}</option>
                <option value="google" ${settings.dnsProvider === 'google' ? 'selected' : ''}>${t('dns_google')}</option>
                <option value="quad9" ${settings.dnsProvider === 'quad9' ? 'selected' : ''}>${t('dns_quad9')}</option>
                <option value="opendns" ${settings.dnsProvider === 'opendns' ? 'selected' : ''}>${t('dns_opendns')}</option>
                <option value="custom" ${settings.dnsProvider === 'custom' ? 'selected' : ''}>${t('dns_custom')}</option>
              </select>
            </div>
            <div class="card-row" data-dns-custom ${settings.dnsProvider === 'custom' ? '' : 'hidden'}>
              <div class="row-info">
                <div class="row-label">${t('dns_custom_primary_label')}</div>
                <div class="row-desc">${t('dns_custom_primary_desc')}</div>
              </div>
              <input type="text" id="setting-customDnsPrimary" value="${escapeHtmlText(settings.customDnsPrimary || '')}" placeholder="${t('dns_custom_placeholder')}" style="width: 220px;" autocomplete="off" spellcheck="false">
            </div>
            <div class="card-row" data-dns-custom ${settings.dnsProvider === 'custom' ? '' : 'hidden'}>
              <div class="row-info">
                <div class="row-label">${t('dns_custom_secondary_label')}</div>
                <div class="row-desc">${t('dns_custom_secondary_desc')}</div>
              </div>
              <input type="text" id="setting-customDnsSecondary" value="${escapeHtmlText(settings.customDnsSecondary || '')}" placeholder="${t('dns_custom_placeholder')}" style="width: 220px;" autocomplete="off" spellcheck="false">
            </div>
          </div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('dns_doh_label')}</div>
                <div class="row-desc">${t('dns_doh_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-secureDnsEnabled', checked: settings.secureDnsEnabled === true })}
            </div>
            <div class="card-row" data-doh-row ${settings.secureDnsEnabled === true ? '' : 'hidden'}>
              <div class="row-info">
                <div class="row-label">${t('dns_doh_provider_label')}</div>
                <div class="row-desc">${t('dns_doh_provider_desc')}</div>
              </div>
              <select id="setting-secureDns">
                <option value="cloudflare" ${(settings.secureDns || 'cloudflare') === 'cloudflare' ? 'selected' : ''}>${t('dns_cloudflare')}</option>
                <option value="google" ${settings.secureDns === 'google' ? 'selected' : ''}>${t('dns_google')}</option>
                <option value="quad9" ${settings.secureDns === 'quad9' ? 'selected' : ''}>${t('dns_doh_quad9')}</option>
                <option value="adguard" ${settings.secureDns === 'adguard' ? 'selected' : ''}>${t('dns_doh_adguard')}</option>
                <option value="custom" ${settings.secureDns === 'custom' ? 'selected' : ''}>${t('dns_doh_custom')}</option>
                <option value="os" ${settings.secureDns === 'os' ? 'selected' : ''}>${t('dns_doh_os')}</option>
              </select>
            </div>
            <div class="card-row" data-doh-custom ${(settings.secureDnsEnabled === true && settings.secureDns === 'custom') ? '' : 'hidden'}>
              <div class="row-info">
                <div class="row-label">${t('dns_custom_doh_label')}</div>
                <div class="row-desc">${t('dns_custom_doh_desc')}</div>
              </div>
              <input type="text" id="setting-customDohUrl" value="${escapeHtmlText(settings.customDohUrl || '')}" placeholder="${t('dns_custom_doh_placeholder')}" style="width: 220px;" autocomplete="off" spellcheck="false">
            </div>
            <div class="card-row" data-doh-row ${settings.secureDnsEnabled === true ? '' : 'hidden'}>
              <div class="row-info">
                <div class="row-label">${t('dns_doh_mode_label')}</div>
                <div class="row-desc">${t('dns_doh_mode_desc')}</div>
              </div>
              <select id="setting-dnsOverHttpsMode">
                <option value="secure" ${(settings.dnsOverHttpsMode || 'secure') !== 'automatic' ? 'selected' : ''}>${t('dns_doh_mode_secure')}</option>
                <option value="automatic" ${settings.dnsOverHttpsMode === 'automatic' ? 'selected' : ''}>${t('dns_doh_mode_automatic')}</option>
              </select>
            </div>
          </div>
          <div class="card-group" id="network-limiter-card">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('network_limiter_label')}</div>
                <div class="row-desc">${t('network_limiter_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-networkLimiterEnabled', checked: settings.networkLimiterEnabled === true })}
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('network_limiter_cap_label')}</div>
                <div class="row-desc">${t('network_limiter_cap_desc')}</div>
              </div>
              <select id="setting-networkLimiterCap" aria-label="${escapeHtmlText(t('network_limiter_cap_label'))}">
                ${networkLimiterCore.SPEED_CAPS.map((cap) => `<option value="${cap.id}" ${currentNetworkCap === cap.id ? 'selected' : ''}>${escapeHtmlText(t(cap.labelKey))}</option>`).join('\n                ')}
              </select>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('network_limiter_download')}</div>
              </div>
              <div class="network-limiter-speed" id="network-limiter-download-speed">0.0 KB/s</div>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('network_limiter_upload')}</div>
              </div>
              <div class="network-limiter-speed" id="network-limiter-upload-speed">0.0 KB/s</div>
            </div>
          </div>
          <div style="font-size: 12px; color: var(--text-secondary); margin-top: -8px;">
            ${t('dns_restart_note')}
          </div>
        </div>

        <!-- SECTION 6: Containers -->
        <div class="section" id="sec-containers">
          <div class="section-header"><h2 class="section-title">${t('sec_containers')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('containers_manage_label')}</div>
              </div>
              <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-new-container">${t('containers_new_btn')}</button>
            </div>
            <div id="containers-settings-list"></div>
            <div id="container-settings-form"></div>
          </div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('containers_sites_label')}</div>
                <div class="row-desc">${t('containers_sites_desc')}</div>
              </div>
            </div>
            <div id="container-sites-settings-list"></div>
            <div class="card-row container-site-assign-row">
              <div class="row-info">
                <label class="row-label" for="container-settings-site-input">${t('containers_site_open_label')}</label>
                <div class="row-desc">${t('containers_site_open_desc')}</div>
              </div>
              <div class="control-group container-site-add-controls">
                <input type="text" id="container-settings-site-input" placeholder="${t('containers_site_placeholder')}" autocomplete="off">
                <select id="container-settings-site-container" aria-label="${t('container_for_site')}"></select>
                <button class="btn nb-btn" id="btn-assign-container-site">${t('containers_site_assign_btn')}</button>
              </div>
            </div>
          </div>
        </div>

        <!-- SECTION: Napture Sync -->
        <div class="section" id="sec-sync">
          <div class="section-header"><h2 class="section-title">${t('nav_sync')} <span class="beta-badge">Beta</span></h2></div>
          <div id="sync-unlinked-notice" class="card-group" hidden>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label" id="sync-unlinked-title">This computer was unlinked</div>
                <div class="row-desc" id="sync-unlinked-desc">Sync stopped. Your local data is still on this computer. Link again to start a new pair.</div>
              </div>
            </div>
          </div>
          <div id="sync-issue-notice" class="card-group" hidden>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label" id="sync-issue-label"></div>
                <div class="row-desc" id="sync-issue-desc"></div>
              </div>
            </div>
          </div>
          <div id="sync-unlinked-view">
            <div class="card-group">
              <div class="card-row">
                <div class="row-info">
                  <div class="row-label">Link a computer</div>
                  <div class="row-desc">Show a link code here, then type it on the other computer. The key stays on the two computers and is never sent to the server.</div>
                </div>
                <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-sync-show-code">Show code</button>
              </div>
              <div class="card-row sync-code-row" id="sync-code-row" hidden>
                <div class="row-info">
                  <div class="row-label">Link code</div>
                  <div class="row-desc">Type this 25-character code on the other computer. It expires in 10 minutes. Click the code to select it.</div>
                </div>
                <div id="sync-code-value" title="Click to select the code"></div>
              </div>
            </div>
            <div class="card-group">
              <div class="card-row">
                <div class="row-info">
                  <label class="row-label" for="sync-code-input">Enter a code</label>
                  <div class="row-desc">Type the code shown on the other computer. Letters become capitals, dashes are added, and O is read as 0.</div>
                </div>
                <div class="control-group">
                  <input type="text" id="sync-code-input" maxlength="29" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false">
                  <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-sync-enter-code">Link</button>
                </div>
              </div>
            </div>
          </div>
          <div id="sync-linked-view" hidden>
            <div class="card-group">
              <div class="card-row">
                <div class="row-info">
                  <div class="row-label" id="sync-status-label">Linked</div>
                  <div class="row-desc" id="sync-status-desc">Not synced yet</div>
                </div>
                <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-sync-now">Sync now</button>
              </div>
            </div>
            <div class="card-group" id="sync-first-choice-group" hidden>
              <div class="card-row sync-first-row">
                <div class="row-info">
                  <div class="row-label">Choose the starting copy</div>
                  <div class="row-desc">This happens once. Pick the computer that has the data you want to keep. Its data becomes the starting copy, and the other computer's local data is replaced with it.</div>
                </div>
                <div class="sync-choice-actions">
                  <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-sync-first-this">Use this computer</button>
                  <button class="btn nb-btn" id="btn-sync-first-other">Use the other computer</button>
                </div>
              </div>
            </div>
            <div class="card-group">
              <div class="card-row">
                <div class="row-info">
                  <div class="row-desc">Extensions are not added or removed on the other computer.</div>
                </div>
              </div>
            </div>
            <div class="card-group">
              <div class="card-row">
                <div class="row-info">
                  <div class="row-label">Unlink</div>
                  <div class="row-desc">Remove the link on both computers. The other computer is refused on its next sync. Local data stays on both computers.</div>
                </div>
                <button class="btn nb-btn btn-danger nb-btn--danger" id="btn-sync-unlink">Unlink</button>
              </div>
            </div>
          </div>
          <div id="sync-message"></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">Privacy Policy</div>
                <div class="row-desc">Read what Napture Sync sends to the server and how long it keeps it.</div>
              </div>
              <button class="btn nb-btn" id="btn-sync-privacy-policy">Privacy Policy</button>
            </div>
          </div>
        </div>

        <!-- SECTION: Site data & permissions -->
        <div class="section" id="sec-grimoire">
          <div class="section-header"><h2 class="section-title">${t('sec_grimoire')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('grimoire_label')}</div>
                <div class="row-desc" id="grimoire-settings-status">${t('grimoire_status_none')}</div>
              </div>
              <button class="btn nb-btn btn-primary nb-btn--primary" id="grimoire-open-shelf">${t('grimoire_open_shelf')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('grimoire_unlink')}</div>
                <div class="row-desc">${t('grimoire_unlink_desc')}</div>
              </div>
              <button class="btn nb-btn" id="grimoire-unlink" hidden>${t('grimoire_unlink')}</button>
            </div>
          </div>
        </div>

        <div class="section" id="sec-sites">
          <div class="section-header"><h2 class="section-title">Site settings</h2></div>
          <div style="font-size: 12px; color: var(--text-secondary); margin-bottom: 16px;">
            View and clear the data each website has stored in Napture. Clearing cookies or site data may sign you out of a site or reset its preferences. Each container has its own cookies, storage and permissions; site history is shared across containers.
          </div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <label class="row-label" for="site-container-select">Container</label>
                <div class="row-desc">Pick the container whose site data you want to review. Each container keeps its own isolated data.</div>
              </div>
              <select id="site-container-select" aria-label="Container"></select>
            </div>
          </div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <label class="row-label" for="site-search-input">Find a site</label>
                <div class="row-desc">Search websites with saved data or visit history.</div>
              </div>
              ${elements.searchField({ id: 'site-search-input', placeholder: 'Search sites', className: 'site-search-field' })}
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">Clear all site data</div>
                <div class="row-desc">Remove cookies, storage, cached files, visit history and saved permissions for every site in the selected container.</div>
              </div>
              <button class="btn nb-btn btn-danger nb-btn--danger" id="btn-clear-all-site-data">Clear all site data</button>
            </div>
          </div>
          <div class="card-group" id="site-settings-list"></div>
          <div class="empty-state" id="site-settings-empty">
            <svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="2" y1="12" x2="22" y2="12"></line>
              <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
            </svg>
            <div class="empty-title">No sites with saved data</div>
            <div>Websites appear here after they store cookies, request a permission, or show up in your history.</div>
          </div>
        </div>

        <!-- SECTION 7: Downloads -->
        <div class="section" id="sec-downloads">
          <div class="section-header"><h2 class="section-title">${t('sec_downloads')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('download_location_label')}</div>
                <div class="row-desc" id="display-download-path">${settings.downloadPath || t('default_download_dir')}</div>
              </div>
              <button class="btn nb-btn" id="btn-change-download">${t('change_folder')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('ask_download_label')}</div>
                <div class="row-desc">${t('ask_download_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-askSaveLocation', checked: settings.askSaveLocation })}
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('downloads_overlay_label')}</div>
                <div class="row-desc">${t('downloads_overlay_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-showDownloadsOverlay', checked: settings.showDownloadsOverlay !== false })}
            </div>
          </div>
        </div>

        <!-- SECTION 8: Languages -->
        <div class="section" id="sec-languages">
          <div class="section-header"><h2 class="section-title">${t('sec_languages')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('interface_lang_label')}</div>
                <div class="row-desc">${t('interface_lang_desc')}</div>
              </div>
              <select id="setting-language">
                <option value="en-US" ${settings.language === 'en-US' ? 'selected' : ''}>English (United States)</option>
                <option value="en-CA" ${settings.language === 'en-CA' ? 'selected' : ''}>English (Canadian)</option>
                <option value="cute" ${settings.language === 'cute' ? 'selected' : ''}>Cute Engwish</option>
              </select>
            </div>
          </div>
        </div>

        <!-- SECTION 9: System & Performance -->
        <div class="section" id="sec-system">
          <div class="section-header"><h2 class="section-title">${t('sec_system')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('perf_profile_label')}</div>
                <div class="row-desc">${t('perf_profile_desc')}</div>
              </div>
            </div>
            <div class="radio-grid three-col" id="performanceMode-selection">
              <div class="radio-card ${(settings.performanceMode === 'battery_saver' || (settings.performanceMode !== 'balanced' && settings.performanceMode !== 'performance' && settings.batterySaver)) ? 'active' : ''}" data-val="battery_saver">
                <div class="radio-title">${t('perf_battery_title')} <span class="alpha-badge">Alpha</span></div>
                <div class="radio-sub">${t('perf_battery_sub')}</div>
              </div>
              <div class="radio-card ${(settings.performanceMode === 'balanced' || (!settings.performanceMode && !settings.batterySaver)) ? 'active' : ''}" data-val="balanced">
                <div class="radio-title">${t('perf_balanced_title')}</div>
                <div class="radio-sub">${t('perf_balanced_sub')}</div>
              </div>
              <div class="radio-card ${settings.performanceMode === 'performance' ? 'active' : ''}" data-val="performance">
                <div class="radio-title">${t('perf_perf_title')}</div>
                <div class="radio-sub">${t('perf_perf_sub')}</div>
              </div>
            </div>
          </div>

          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('hw_accel_label')}</div>
                <div class="row-desc">${t('hw_accel_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-hardwareAcceleration', checked: settings.hardwareAcceleration })}
            </div>
          </div>
        </div>

        <!-- SECTION 10b: Default Browser -->
        <div class="section" id="sec-default-browser">
          <div class="section-header"><h2 class="section-title">${t('sec_default_browser')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('default_browser_label')}</div>
                <div class="row-desc" id="default-browser-status">${t('default_browser_desc')}</div>
              </div>
              <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-make-default" style="display: none;">${t('make_default_btn')}</button>
              <div id="badge-default-browser" class="update-status-badge success" style="display: none; padding: 6px 12px; border-radius: 4px; background: rgba(52, 211, 153, 0.1); font-weight: 600; font-size: 13px;">${t('default_browser_badge')}</div>
            </div>
          </div>
        </div>

        ${devMode ? `
        <!-- SECTION: Developer (unpackaged builds only) -->
        <div class="section" id="sec-dev">
          <div class="section-header dev-section-header">
            <h2 class="section-title">Developer</h2>
          </div>

          <div class="card-group dev-card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">Test profile</div>
                <div class="row-desc" id="dev-seed-note">Seed tabs, containers, nested bookmark folders, pinned sites, history and test settings.</div>
              </div>
              <label class="dev-inline-toggle"><input type="checkbox" id="dev-replace-tabs"> Replace open tabs</label>
            </div>
            <div class="card-row dev-actions-row">
              <div class="dev-actions">
                <button class="btn nb-btn dev-btn dev-btn-primary" data-dev-seed="all">Seed everything</button>
                <button class="btn nb-btn dev-btn" data-dev-seed="tabs">Tabs</button>
                <button class="btn nb-btn dev-btn" data-dev-seed="pins">Pinned sites</button>
                <button class="btn nb-btn dev-btn" data-dev-seed="bookmarks">Bookmarks &amp; folders</button>
                <button class="btn nb-btn dev-btn" data-dev-seed="containers">Containers</button>
                <button class="btn nb-btn dev-btn" data-dev-seed="history">History</button>
                <button class="btn nb-btn dev-btn" data-dev-seed="settings">Test settings</button>
                <button class="btn nb-btn dev-btn dev-btn-danger" id="btn-dev-clear-seed">Clear seeded data</button>
              </div>
            </div>
          </div>

          <div class="card-group dev-card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">Runtime</div>
                <div class="row-desc">Live numbers from the main process. Refreshed after every action.</div>
              </div>
              <button class="btn nb-btn dev-btn" id="btn-dev-refresh">Refresh</button>
            </div>
            <div class="dev-metrics">
              <div class="dev-metric"><span>Version</span><strong id="dev-metric-version">—</strong></div>
              <div class="dev-metric"><span>Channel</span><strong id="dev-metric-channel">—</strong></div>
              <div class="dev-metric"><span>Electron / Chromium</span><strong id="dev-metric-runtime">—</strong></div>
              <div class="dev-metric"><span>Memory / target</span><strong id="dev-metric-memory">—</strong></div>
              <div class="dev-metric"><span>Pressure</span><strong id="dev-metric-pressure">—</strong></div>
              <div class="dev-metric"><span>Tabs (live / sleeping)</span><strong id="dev-metric-tabs">—</strong></div>
              <div class="dev-metric"><span>Containers</span><strong id="dev-metric-containers">—</strong></div>
              <div class="dev-metric"><span>Saved session tabs</span><strong id="dev-metric-session">—</strong></div>
              <div class="dev-metric dev-metric-wide"><span>Profile</span><strong id="dev-metric-profile">—</strong></div>
            </div>
          </div>

          <div class="card-group dev-card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">Dev actions</div>
                <div class="row-desc">These touch real browser state for the running development profile.</div>
              </div>
            </div>
            <div class="card-row dev-actions-row">
              <div class="dev-actions">
                <button class="btn nb-btn dev-btn" id="btn-dev-memory-pass">Force memory saver pass</button>
                <button class="btn nb-btn dev-btn" id="btn-dev-devtools">Toggle page DevTools</button>
                <button class="btn nb-btn dev-btn" id="btn-dev-reload-chrome">Reload browser chrome</button>
                <button class="btn nb-btn dev-btn" id="btn-dev-clear-archive">Clear swap archives</button>
                <button class="btn nb-btn dev-btn" id="btn-dev-open-profile">Open profile folder</button>
                <button class="btn nb-btn dev-btn" id="btn-dev-open-archive">Open swap archive folder</button>
              </div>
            </div>
          </div>
        </div>` : ''}

        <!-- SECTION 11: Reset -->
        <div class="section" id="sec-reset">
          <div class="section-header"><h2 class="section-title">${t('sec_reset')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('restore_defaults_label')}</div>
                <div class="row-desc">${t('restore_defaults_desc')}</div>
              </div>
              <button class="btn nb-btn btn-danger nb-btn--danger" id="btn-reset-defaults">${t('restore_defaults_btn')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label" style="color: var(--danger, #ff4d4f); font-weight: 600;">${t('reset_all_label')}</div>
                <div class="row-desc">${t('reset_all_desc')}</div>
              </div>
              <button class="btn nb-btn btn-danger nb-btn--danger" id="btn-reset-all" style="background: #e53935; border-color: #d32f2f;">${t('reset_all_btn')}</button>
            </div>
          </div>
          <div class="card-group" id="delete-napture-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label" style="color: var(--danger, #ff4d4f); font-weight: 600;">${t('delete_napture_label')}</div>
                <div class="row-desc">${t('delete_napture_desc')}</div>
              </div>
              <button class="btn nb-btn btn-danger nb-btn--danger" id="btn-delete-napture" style="background: #e53935; border-color: #d32f2f;">${t('delete_napture_btn')}</button>
            </div>
          </div>
        </div>

        <!-- SECTION 12: About Napture -->
        <div class="section" id="sec-about">
          <div class="section-header"><h2 class="section-title">${t('sec_about')}</h2></div>

          <!-- Software Update Card Group -->
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label" style="display: flex; align-items: center; gap: 10px;">
                  ${aboutIcon}
                  ${aboutProduct}
                  <span class="update-version-badge">v${plainVersion}</span>
                </div>
                <div class="row-desc" id="update-card-status">${t('about_desc')}</div>
              </div>
              <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-check-update">
                <svg class="update-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="width: 14px; height: 14px; display: inline-block; vertical-align: middle; margin-right: 6px;">
                  <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"></path>
                </svg>
                <span id="btn-check-update-text">${t('check_updates_btn')}</span>
              </button>
            </div>
            <div class="update-release-notes" id="update-card-notes" style="display: none;"></div>
            <div class="update-progress-container" id="update-card-progress" style="display: none; margin-top: 12px; width: 100%;">
              <div style="display: flex; justify-content: space-between; font-size: 11px; margin-bottom: 6px; color: var(--text-secondary);">
                <span id="update-progress-status">${t('update_preparing')}</span>
                <span id="update-progress-percent">0%</span>
              </div>
              <div style="width: 100%; height: 6px; background: rgba(255, 255, 255, 0.05); border-radius: 3px; overflow: hidden; border: 1px solid rgba(255, 255, 255, 0.08);">
                <div id="update-progress-bar-inner" style="width: 0%; height: 100%; background: var(--accent); transition: width 0.2s ease;"></div>
              </div>
            </div>
            <div class="card-row" style="border-top: 1px solid var(--border-color);">
              <div class="row-info">
                <div class="row-label">${t('update_channel')}</div>
                <div class="row-desc" id="update-channel-desc">${t('update_channel_desc')}</div>
              </div>
              <select id="setting-updateChannel">
                <option value="stable" ${settings.updateChannel === 'beta' ? '' : 'selected'}>${t('update_channel_stable')}</option>
                <option value="beta" ${settings.updateChannel === 'beta' ? 'selected' : ''}>${t('update_channel_beta')}</option>
              </select>
            </div>
            <div class="card-row" style="border-top: 1px solid var(--border-color);">
              <div class="row-info">
                <div class="row-label">${t('auto_download_updates')}</div>
                <div class="row-desc">${t('auto_download_updates_desc')}</div>
              </div>
              ${elements.switchControl({ id: 'setting-autoDownloadUpdates', checked: settings.autoDownloadUpdates !== false })}
            </div>
          </div>

          <!-- Widevine DRM Status -->
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('widevine_label')}</div>
                <div class="row-desc" id="widevine-status-desc">${t('widevine_checking')}</div>
              </div>
              <div id="badge-widevine-status" class="update-status-badge" style="display: none; padding: 6px 12px; border-radius: 4px; font-weight: 600; font-size: 13px;"></div>
            </div>
            <details class="widevine-help" id="widevine-help" style="display: none;">
              <summary class="widevine-help-summary">
                <span id="widevine-help-title">${t('widevine_help_toggle')}</span>
                <svg class="widevine-help-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
              </summary>
              <div class="widevine-help-body" id="widevine-help-body"></div>
            </details>
          </div>

          <!-- Technical Metrics Table -->
          <div class="card-group">
            <table class="metrics-table">
              <tr><td>${t('metric_napture_version')}</td><td>v${naptureVersion.replace(/^v/, '')}</td></tr>
              <tr><td>${t('metric_neweb_engine')}</td><td>${newebChromiumVersion}</td></tr>
              <tr><td>${t('metric_embedded_chromium')}</td><td>v${versions.chrome}</td></tr>
              <tr><td>${t('metric_electron')}</td><td>v${versions.electron}</td></tr>
              <tr><td>${t('metric_node')}</td><td>v${versions.node}</td></tr>
              <tr><td>${t('metric_v8')}</td><td>v${versions.v8}</td></tr>
              <tr><td>${t('metric_sqlite')}</td><td>better-sqlite3 (v13.0.1)</td></tr>
            </table>
          </div>
        </div>

      </div>
    </div>
  </main>

  <!-- Clear Browsing Data Modal -->
  <div class="modal-overlay" id="modal-clear">
    <div class="modal-box">
      <h3 class="modal-title">${t('clear_browsing_data')}</h3>
      <p class="modal-desc">${t('settings_clear_desc')}</p>
      <label class="checkbox-row"><input type="checkbox" id="chk-history" checked><span>${t('settings_clear_history_option')}</span></label>
      <label class="checkbox-row"><input type="checkbox" id="chk-cookies" checked><span>${t('settings_clear_cookies_option')}</span></label>
      <label class="checkbox-row"><input type="checkbox" id="chk-cache" checked><span>${t('settings_clear_cache_option')}</span></label>
      <label class="checkbox-row"><input type="checkbox" id="chk-downloads"><span>${t('settings_clear_downloads_option')}</span></label>
      <div class="modal-actions">
        <button class="btn nb-btn" id="btn-close-modal">${t('cancel')}</button>
        <button class="btn nb-btn btn-danger nb-btn--danger" id="btn-confirm-clear">${t('clear_data_btn')}</button>
      </div>
    </div>
  </div>

  <!-- Delete Napture confirmation Modal -->
  <div class="modal-overlay" id="modal-delete-napture" role="dialog" aria-modal="true" aria-labelledby="delete-napture-title">
    <div class="modal-box">
      <h3 class="modal-title" id="delete-napture-title">${t('delete_napture_modal_title')}</h3>
      <p class="modal-desc">${t('delete_napture_modal_desc')}</p>
      <ul class="delete-napture-list">
        <li>${t('delete_napture_item_settings')}</li>
        <li>${t('delete_napture_item_history')}</li>
        <li>${t('delete_napture_item_bookmarks')}</li>
        <li>${t('delete_napture_item_cookies')}</li>
        <li>${t('delete_napture_item_logins')}</li>
        <li>${t('delete_napture_item_extensions')}</li>
        <li>${t('delete_napture_item_downloads')}</li>
        <li>${t('delete_napture_item_cache')}</li>
        <li>${t('delete_napture_item_app')}</li>
      </ul>
      <p class="delete-napture-warning">${t('delete_napture_warning')}</p>
      <label class="delete-napture-confirm-label" for="delete-napture-input">${t('delete_napture_confirm_prompt')}</label>
      <input type="text" id="delete-napture-input" class="delete-napture-input" autocomplete="off" spellcheck="false" placeholder="${t('delete_napture_confirm_placeholder')}">
      <div class="modal-actions">
        <button class="btn nb-btn" id="btn-cancel-delete-napture">${t('cancel')}</button>
        <button class="btn nb-btn btn-danger nb-btn--danger" id="btn-confirm-delete-napture" disabled data-deleting-text="${t('delete_napture_deleting')}">${t('delete_napture_confirm_btn')}</button>
      </div>
    </div>
  </div>

  <!-- Site data confirmation Modal -->
  <div class="modal-overlay" id="modal-site-confirm">
    <div class="modal-box">
      <h3 class="modal-title" id="site-confirm-title">Clear site data</h3>
      <p class="modal-desc" id="site-confirm-desc"></p>
      <div class="modal-actions">
        <button class="btn nb-btn" id="btn-cancel-site-confirm">Cancel</button>
        <button class="btn nb-btn btn-danger nb-btn--danger" id="btn-confirm-site-action">Confirm</button>
      </div>
    </div>
  </div>

  <!-- Customize Toolbar Modal -->
  <div class="modal-overlay" id="modal-toolbar-customizer">
    <div class="modal-box toolbar-customizer-modal-box">
      <div class="modal-header-custom">
        <h3 class="modal-title" style="margin-bottom: 4px;">${t('customize_toolbar_label') || 'Customize Toolbar'}</h3>
        <p class="modal-desc" style="margin-bottom: 0;">${t('toolbar_customizer_intro')}</p>
      </div>

      <div style="display: flex; gap: 8px; margin: 12px 0 14px 0; border-bottom: 1px solid var(--border-color); padding-bottom: 8px;">
        <button class="btn nb-btn btn-secondary toolbar-tab-btn nb-btn--secondary" id="tab-toolbar-visual" style="font-size: 12px; padding: 6px 14px; background: var(--bg-hover);">Visual Layout</button>
        <button class="btn nb-btn btn-secondary toolbar-tab-btn nb-btn--secondary" id="tab-toolbar-code" style="font-size: 12px; padding: 6px 14px;">Code / JSON Editor</button>
      </div>

      <!-- Visual View -->
      <div id="toolbar-visual-view" class="toolbar-builder-container">
        <!-- Live Preview Pane -->
        <div class="builder-section">
          <div class="builder-section-header">
            <div class="builder-section-title">
              <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>
              <span>Live Toolbar Preview</span>
            </div>
            <span class="builder-section-subtitle">Real-time preview of the top bar</span>
          </div>
          <div id="toolbar-live-preview" class="toolbar-live-preview-bar">
            <!-- Dynamic Preview Elements -->
          </div>
        </div>

        <!-- Active Toolbar Slots -->
        <div class="builder-section">
          <div class="builder-section-header">
            <div class="builder-section-title">
              <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg>
              <span>Active Toolbar</span>
              <span id="active-toolbar-count-badge" class="badge" style="font-size: 10px; margin-left: 4px; padding: 1px 6px;">7 items</span>
            </div>
            <span class="builder-section-subtitle">Drag to reorder slots &bull; Click &times; to remove</span>
          </div>
          <div id="toolbar-items-list" class="active-slots-container">
            <!-- Dynamic Reorderable Active Slot Chips -->
          </div>
        </div>

        <!-- Available Items / Tray -->
        <div class="builder-section">
          <div class="builder-section-header">
            <div class="builder-section-title">
              <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="16"></line><line x1="8" y1="12" x2="16" y2="12"></line></svg>
              <span>Available Items / Tray</span>
            </div>
            <span class="builder-section-subtitle">Click "+ Add" or drag items into the active toolbar</span>
          </div>
          <div id="toolbar-available-tray" class="tray-grid">
            <!-- Dynamic Available Tray Cards -->
          </div>
        </div>
      </div>

      <!-- Code View -->
      <div id="toolbar-code-view" style="display: none; flex: 1; flex-direction: column; gap: 8px;">
        <p style="font-size: 11px; color: var(--text-muted);">Edit raw toolbar layout JSON code directly (layout invariants will be enforced):</p>
        <textarea id="toolbar-code-editor" style="width: 100%; height: 320px; font-family: monospace; font-size: 12px; background: var(--bg-input); color: #7aa2f7; border: 1px solid var(--border-color); border-radius: 8px; padding: 10px; resize: vertical; box-sizing: border-box; outline: none;"></textarea>
      </div>

      <!-- Custom Slot Context Menu -->
      <div id="customizer-context-menu" class="customizer-context-menu hidden"></div>

      <div class="modal-actions" style="margin-top: 16px; justify-content: space-between; border-top: 1px solid var(--border-color); padding-top: 14px;">
        <button class="btn nb-btn btn-secondary nb-btn--secondary" id="btn-reset-toolbar-defaults">Reset Defaults</button>
        <div style="display: flex; gap: 10px;">
          <button class="btn nb-btn" id="btn-close-toolbar-modal">Cancel</button>
          <button class="btn nb-btn btn-primary nb-btn--primary" id="btn-save-toolbar-modal">Save & Apply</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Toast Notification container -->
  <div id="toast-bar" style="display: none;"></div>

  <script type="application/json" id="page-data">${PAGE_DATA_JSON}</script>
  <script src="napture://pages/release-notes.js"></script>
  <script src="napture://pages/settings-page.js"></script>
<script src="napture://pages/shared-ui.js"></script>
</body>
</html>`;
}

module.exports = {
  buildSettingsPage,
  getDefaultSettings,
  validateToolbarLayout,
  sanitizeCustomPanelLayouts,
  currentPanelLayout,
  DEFAULT_TOOLBAR_LAYOUT
};
