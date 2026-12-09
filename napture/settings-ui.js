// Napture Complete Settings Suite - Flat Design System with Live Runtime Binding
// Napture Browser Settings Panel - Preference tabs, theme switching, and config sync
let fs, path, getSetting, setSetting, getAllSettings, saveAllSettings, getAppVersions, isNeProtocolSupported, i18n, containerStore;
if (typeof require !== 'undefined') {
  fs = require('fs');
  path = require('path');
  const utils = require('./shared-utils');
  getAppVersions = utils.getAppVersions;
  isNeProtocolSupported = utils.isNeProtocolSupported;
  const hist = require('./db/history');
  getSetting = hist.getSetting;
  setSetting = hist.setSetting;
  getAllSettings = hist.getAllSettings;
  saveAllSettings = hist.saveAllSettings;
  i18n = require('./i18n');
  containerStore = require('./containers');
}

const { PANEL_LAYOUT_THEMES } = require('./panel-layout-themes');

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
  const fallback = PANEL_LAYOUT_THEMES.find((preset) => preset.id === 'napture') || PANEL_LAYOUT_THEMES[0];
  return fallback ? fallback.layout : null;
}

function getDefaultSettings() {
  const isNeEnabled = typeof isNeProtocolSupported === 'function' ? isNeProtocolSupported() : true;
  return {
    // 1. Appearance & Features
    dynamicBackground: true,
    customBackgroundRules: '[]',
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
    doNotTrack: false,
    httpsOnly: false,
    adBlock: true,
    customFilters: '',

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

    // 9. Protocols & Decentralized Web
    neProtocolEnabled: isNeEnabled,
    neResolvers: JSON.stringify([
      { host: '147.185.221.231', port: 65246, name: 'Lucnas' },
      { host: '147.185.221.231', port: 21811, name: 'Sanas' }
    ]),

    // 10. Quick Site Snippets
    snippets: JSON.stringify([]),

    // 11. Software Updates
    updateChannel: 'stable'
  };
}

function buildSettingsPage(options = {}) {
  const devMode = options && options.devMode === true;
  const stored = getAllSettings();
  const defaults = getDefaultSettings();
  const settings = { ...defaults, ...stored };
  const lang = settings.language || 'en-US';
  const t = (k) => (i18n ? i18n.t(k, lang) : k);
  const savedPanelLayouts = sanitizeCustomPanelLayouts(settings.customPanelLayouts);
  const livePanelLayout = currentPanelLayout(settings);
  const { naptureVersion, newebChromiumVersion, electronVersion, chromiumVersion } = getAppVersions();
  const neSupported = typeof isNeProtocolSupported === 'function' ? isNeProtocolSupported() : true;

  const versions = {
    electron: electronVersion,
    chrome: chromiumVersion,
    node: process.versions.node || '22.x',
    v8: process.versions.v8 || '13.x'
  };

  return `<!DOCTYPE html>
<html lang="en" data-nb-surface="page">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self' ne: file:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: http: https: napture: ne: file:; connect-src 'self' napture: http: https: ws: wss:;">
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
      background-color: #0F0F14;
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

    /* Sidebar Navigation */
    .sidebar {
      width: 240px;
      background-color: var(--bg-sidebar);
      border-right: 1px solid var(--border-color);
      display: flex;
      flex-direction: column;
      flex-shrink: 0;
      z-index: 10;
    }

    .sidebar-header {
      padding: 20px 24px;
      border-bottom: 1px solid var(--border-color);
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .sidebar-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--text-primary);
      letter-spacing: -0.2px;
    }

    .nav-list {
      list-style: none;
      padding: 12px 8px;
      overflow-y: auto;
      flex-grow: 1;
    }

    .nav-item {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 14px;
      margin-bottom: 4px;
      color: var(--text-secondary);
      cursor: pointer;
      font-weight: 500;
      border-radius: 8px;
      border: 1px solid transparent;
      transition: background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease;
    }

    .nav-item:hover {
      background-color: var(--bg-hover);
      color: var(--text-primary);
    }

    .nav-item.active {
      background-color: var(--bg-active);
      color: #ffffff;
      border: 1px solid var(--border-color);
      border-radius: 8px;
      font-weight: 600;
      transform: none;
    }

    /* Developer category: green so it is instantly recognizable as not a
       normal preference. Rendered only by unpackaged builds. */
    .nav-item-dev { color: #4ade80; }
    .nav-item-dev:hover { background-color: rgba(74, 222, 128, 0.1); color: #86efac; }
    .nav-item-dev.active {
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

    .nav-item * {
      pointer-events: none;
    }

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

    .search-input-wrapper {
      position: relative;
      width: 100%;
      max-width: 420px;
    }

    input[type="text"].search-input, .search-input {
      width: 100%;
      background-color: var(--bg-input);
      border: 1px solid var(--border-color);
      border-radius: 10px;
      color: var(--text-primary);
      padding: 8px 12px 8px 36px !important;
      font-family: inherit;
      font-size: 13px;
      outline: none;
      transition: border-color 0.2s ease, box-shadow 0.2s ease;
    }

    .search-input:focus {
      border-color: var(--border-focus);
      box-shadow: 0 0 0 2px rgba(127, 140, 255, 0.15);
    }

    .search-icon {
      position: absolute;
      left: 12px;
      top: 50%;
      transform: translateY(-50%);
      color: var(--text-secondary);
      width: 15px;
      height: 15px;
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

    .btn {
      background-color: #242633;
      color: var(--text-primary);
      border: 1px solid var(--border-color);
      border-radius: 8px;
      padding: 7px 16px;
      font-family: inherit;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease, transform 0.12s ease, box-shadow 0.18s ease;
    }

    .btn:hover {
      background-color: #2c2f3e;
      border-color: #3f4258;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.12);
    }

    .btn:active {
      transform: scale(0.97);
    }

    .btn-primary {
      background-color: var(--accent);
      border-color: var(--accent);
      color: #ffffff;
    }

    .btn-primary:hover {
      background-color: var(--accent-hover);
      border-color: var(--accent-hover);
      box-shadow: 0 2px 8px rgba(127, 140, 255, 0.22);
    }

    .btn-primary:active {
      transform: scale(0.97);
    }

    .btn-danger {
      background-color: var(--danger);
      border-color: var(--danger);
      color: #ffffff;
    }

    .btn-danger:hover {
      background-color: var(--danger-hover);
      border-color: var(--danger-hover);
    }

    .btn-danger:active {
      transform: scale(0.97);
    }

    /* Flat Toggle Switch */
    .switch {
      position: relative;
      display: inline-block;
      width: 36px;
      height: 20px;
      flex-shrink: 0;
    }

    .switch input { opacity: 0; width: 0; height: 0; }

    .slider {
      position: absolute;
      cursor: pointer;
      top: 0; left: 0; right: 0; bottom: 0;
      background-color: #282a36;
      border: 1px solid var(--border-color);
      border-radius: 20px;
      transition: background-color 0.22s ease, border-color 0.22s ease;
    }

    .slider:before {
      position: absolute;
      content: "";
      height: 14px;
      width: 14px;
      left: 2px;
      bottom: 2px;
      background-color: #767a8c;
      border-radius: 50%;
      transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), background-color 0.2s ease;
    }

    input:checked + .slider {
      background-color: var(--accent);
      border-color: var(--accent);
    }

    input:checked + .slider:before {
      transform: translateX(16px);
      background-color: #ffffff;
    }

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
      background: var(--nb-popup-bg);
      border: 1px solid var(--nb-popup-border);
      border-radius: var(--nb-radius-lg);
      box-shadow: var(--nb-popup-shadow);
      padding: var(--nb-space-3);
      z-index: 3000;
      min-width: 190px;
      display: flex;
      flex-direction: column;
      gap: var(--nb-space-1);
      animation: nb-pop-in var(--nb-duration-fast) var(--nb-ease-out);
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

    .btn-success {
      background-color: #10b981;
      border-color: #10b981;
      color: #ffffff;
    }

    .btn-success:hover {
      background-color: #059669;
      border-color: #059669;
    }

    .btn-update-icon {
      width: 14px;
      height: 14px;
      display: inline-block;
      vertical-align: middle;
      transition: transform 0.3s ease;
    }

    .btn.checking .btn-update-icon {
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

    /* Protocols & Resolver Cluster Styles */
    .resolver-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 18px;
      border-bottom: 1px solid var(--border-color);
      transition: background-color 0.15s ease;
    }
    .resolver-item:last-child {
      border-bottom: none;
    }
    .resolver-item:hover {
      background-color: var(--bg-hover);
    }
    .resolver-meta {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .resolver-priority {
      font-size: 12px;
      font-weight: 600;
      color: var(--text-muted);
      width: 16px;
      text-align: center;
      flex-shrink: 0;
    }
    .resolver-info {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .resolver-name {
      font-size: 13px;
      font-weight: 500;
      color: var(--text-primary);
    }
    .resolver-endpoint {
      font-size: 12px;
      color: var(--text-muted);
      font-family: var(--font-mono, monospace);
    }
    .resolver-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .resolver-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 500;
    }
    .resolver-badge.online {
      background: rgba(52, 211, 153, 0.12);
      color: #34d399;
    }
    .resolver-badge.offline {
      background: rgba(248, 113, 113, 0.12);
      color: #f87171;
    }
    .resolver-badge.testing {
      background: rgba(127, 140, 255, 0.12);
      color: var(--accent);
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
  <aside class="sidebar">
    <div class="sidebar-header">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="3"></circle>
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
      </svg>
      <span class="sidebar-title">${t('settings_title')}</span>
    </div>
    <ul class="nav-list nb-scroll">
      <li class="nav-item active" data-target="appearance">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="13.5" cy="6.5" r=".5" fill="currentColor"></circle>
          <circle cx="17.5" cy="10.5" r=".5" fill="currentColor"></circle>
          <circle cx="8.5" cy="7.5" r=".5" fill="currentColor"></circle>
          <circle cx="6.5" cy="12.5" r=".5" fill="currentColor"></circle>
          <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.92 0 1.7-.72 1.7-1.61 0-.43-.17-.83-.44-1.13-.27-.3-.44-.7-.44-1.13 0-.89.72-1.61 1.61-1.61h1.9c3.09 0 5.67-2.58 5.67-5.67 0-4.97-4.43-8.85-10-8.85z"></path>
        </svg>
        <span>${t('nav_appearance')}</span>
      </li>
      <li class="nav-item" data-target="toolbar">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
          <line x1="3" y1="9" x2="21" y2="9"></line>
          <line x1="9" y1="21" x2="9" y2="9"></line>
        </svg>
        <span>${t('nav_toolbar')}</span>
      </li>
      <li class="nav-item" data-target="extensions">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v4h1.5a2.5 2.5 0 0 1 0 5H2v4a2 2 0 0 0 2 2h4v-1.5a2.5 2.5 0 0 1 5 0V22h4a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5z"></path>
        </svg>
        <span>${t('nav_extensions')}</span>
      </li>
      <li class="nav-item" data-target="snippets">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M16 18l6-6-6-6"></path>
          <path d="M8 6l-6 6 6 6"></path>
        </svg>
        <span>${t('nav_snippets')}</span>
      </li>
      <li class="nav-item" data-target="import">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
          <polyline points="7 10 12 15 17 10"></polyline>
          <line x1="12" y1="15" x2="12" y2="3"></line>
        </svg>
        <span>${t('import')}</span>
      </li>
      <li class="nav-item" data-target="search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
        <span>${t('nav_search')}</span>
      </li>
      <li class="nav-item" data-target="privacy">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
        </svg>
        <span>${t('nav_privacy')}</span>
      </li>
      <li class="nav-item" data-target="containers">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="3" width="7" height="7" rx="1"></rect>
          <rect x="14" y="3" width="7" height="7" rx="1"></rect>
          <rect x="3" y="14" width="7" height="7" rx="1"></rect>
          <rect x="14" y="14" width="7" height="7" rx="1"></rect>
        </svg>
        <span>${t('nav_containers')}</span>
      </li>
      <li class="nav-item" data-target="grimoire">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
          <path d="M10 7h6M10 11h6"></path>
        </svg>
        <span>${t('nav_grimoire')}</span>
      </li>

      <li class="nav-item" data-target="sites">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="2" y1="12" x2="22" y2="12"></line>
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
        </svg>
        <span>Site settings</span>
      </li>

      <li class="nav-item" data-target="downloads">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
        </svg>
        <span>${t('nav_downloads')}</span>
      </li>
      <li class="nav-item" data-target="languages">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="2" y1="12" x2="22" y2="12"></line>
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
        </svg>
        <span>${t('nav_languages')}</span>
      </li>
      <li class="nav-item" data-target="system">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="4" y="4" width="16" height="16" rx="2" ry="2"></rect>
          <rect x="9" y="9" width="6" height="6"></rect>
          <line x1="9" y1="1" x2="9" y2="4"></line>
          <line x1="15" y1="1" x2="15" y2="4"></line>
          <line x1="9" y1="20" x2="9" y2="23"></line>
          <line x1="15" y1="20" x2="15" y2="23"></line>
          <line x1="20" y1="9" x2="23" y2="9"></line>
          <line x1="20" y1="15" x2="23" y2="15"></line>
          <line x1="1" y1="9" x2="4" y2="9"></line>
          <line x1="1" y1="15" x2="4" y2="15"></line>
        </svg>
        <span>${t('nav_system')}</span>
      </li>
      ${neSupported ? `
      <li class="nav-item" data-target="protocols">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect>
          <rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect>
          <line x1="6" y1="6" x2="6.01" y2="6"></line>
          <line x1="6" y1="18" x2="6.01" y2="18"></line>
        </svg>
        <span>${t('nav_protocols')}</span>
      </li>` : ''}
      <li class="nav-item" data-target="default-browser">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="4" width="18" height="16" rx="2" ry="2"></rect>
          <line x1="3" y1="10" x2="21" y2="10"></line>
          <line x1="9" y1="20" x2="15" y2="20"></line>
        </svg>
        <span>${t('nav_default_browser')}</span>
      </li>
      ${devMode ? `
      <li class="nav-item nav-item-dev" data-target="dev">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="4 17 10 11 4 5"></polyline>
          <line x1="12" y1="19" x2="20" y2="19"></line>
        </svg>
        <span>Developer</span>
      </li>` : ''}
      <li class="nav-item" data-target="reset">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="1 4 1 10 7 10"></polyline>
          <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path>
        </svg>
        <span>${t('nav_reset')}</span>
      </li>
      <li class="nav-item" data-target="about">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="16" x2="12" y2="12"></line>
          <line x1="12" y1="8" x2="12.01" y2="8"></line>
        </svg>
        <span>${t('nav_about')}</span>
      </li>
    </ul>
  </aside>

  <!-- Main Area -->
  <main class="main-area">
    <div class="top-bar">
      <div class="search-input-wrapper">
        <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
        <input type="text" class="search-input" id="search-filter" placeholder="${t('search_settings_placeholder')}">
      </div>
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
              <label class="switch"><input type="checkbox" id="setting-dynamicBackground" ${settings.dynamicBackground ? 'checked' : ''}><span class="slider"></span></label>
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
              <label class="switch"><input type="checkbox" id="setting-switchToExistingTab" ${settings.switchToExistingTab !== false ? 'checked' : ''}><span class="slider"></span></label>
            </div>
          </div>
        </div>

        <!-- SECTION: Quick Site Snippets -->
        <div class="section" id="sec-snippets">
          <div class="section-header" style="display: flex; align-items: center; justify-content: space-between;">
            <h2 class="section-title">${t('sec_snippets')}</h2>
            <button class="btn btn-primary" id="btn-add-snippet">${t('add_snippet_btn')}</button>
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
                <button class="btn btn-primary" id="btn-save-custom-layout">Save layout</button>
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
              <label class="switch"><input type="checkbox" id="setting-addressSuggestions" ${settings.addressSuggestions ? 'checked' : ''}><span class="slider"></span></label>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('inline_autocomplete_label')}</div>
                <div class="row-desc">${t('inline_autocomplete_desc')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="setting-inlineAutocomplete" ${settings.inlineAutocomplete ? 'checked' : ''}><span class="slider"></span></label>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('customize_toolbar_label') || 'Customize Toolbar'}</div>
                <div class="row-desc">${t('customize_toolbar_desc') || 'Customize toolbar button visibility, order, custom link items, spacers, and configuration code'}</div>
              </div>
              <button class="btn btn-primary" id="btn-customize-toolbar">${t('customize_toolbar_btn') || 'Customize Toolbar'}</button>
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
                <button class="btn btn-primary" id="btn-install-extension">${t('extension_install_btn')}</button>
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
              <button class="btn btn-primary" id="btn-import-file">${t('choose_file')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('auto_import_label')}</div>
                <div class="row-desc">${t('auto_import_desc')}</div>
              </div>
              <button class="btn btn-primary btn-import-target" data-browser="all">${t('auto_import_all')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('browser_chrome')}</div>
                <div class="row-desc">${t('browser_chrome_desc')}</div>
              </div>
              <button class="btn btn-primary btn-import-target" data-browser="chrome">${t('import_from_chrome')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('browser_edge')}</div>
                <div class="row-desc">${t('browser_edge_desc')}</div>
              </div>
              <button class="btn btn-primary btn-import-target" data-browser="edge">${t('import_from_edge')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('browser_firefox')}</div>
                <div class="row-desc">${t('browser_firefox_desc')}</div>
              </div>
              <button class="btn btn-primary btn-import-target" data-browser="firefox">${t('import_from_firefox')}</button>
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

        <!-- SECTION 5: Privacy & Security -->
        <div class="section" id="sec-privacy">
          <div class="section-header"><h2 class="section-title">${t('sec_privacy')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('clear_browsing_data')}</div>
                <div class="row-desc">${t('clear_browsing_desc')}</div>
              </div>
              <button class="btn btn-danger" id="btn-open-clear">${t('clear_data_btn')}</button>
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
                <div class="row-label">${t('adblock_label')}</div>
                <div class="row-desc">${t('adblock_desc')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="setting-adBlock" ${settings.adBlock ? 'checked' : ''}><span class="slider"></span></label>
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
                  <button class="btn btn-primary" id="btn-save-custom-filters">${t('adblock_custom_save')}</button>
                </div>
              </div>
            </details>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('dnt_label')}</div>
                <div class="row-desc">${t('dnt_desc')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="setting-doNotTrack" ${settings.doNotTrack ? 'checked' : ''}><span class="slider"></span></label>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('https_only_label')}</div>
                <div class="row-desc">${t('https_only_desc')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="setting-httpsOnly" ${settings.httpsOnly ? 'checked' : ''}><span class="slider"></span></label>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('secure_dns_label')}</div>
                <div class="row-desc">${t('secure_dns_desc')}</div>
              </div>
              <select id="setting-secureDns">
                <option value="cloudflare" ${settings.secureDns === 'cloudflare' ? 'selected' : ''}>${t('dns_cloudflare')}</option>
                <option value="google" ${settings.secureDns === 'google' ? 'selected' : ''}>${t('dns_google')}</option>
                <option value="os" ${settings.secureDns === 'os' ? 'selected' : ''}>${t('dns_os')}</option>
              </select>
            </div>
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
              <button class="btn btn-primary" id="btn-new-container">${t('containers_new_btn')}</button>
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
                <button class="btn" id="btn-assign-container-site">${t('containers_site_assign_btn')}</button>
              </div>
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
              <button class="btn btn-primary" id="grimoire-open-shelf">${t('grimoire_open_shelf')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('grimoire_unlink')}</div>
                <div class="row-desc">${t('grimoire_unlink_desc')}</div>
              </div>
              <button class="btn" id="grimoire-unlink" hidden>${t('grimoire_unlink')}</button>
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
              <input type="text" id="site-search-input" placeholder="Search sites" autocomplete="off" style="width: 240px;">
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">Clear all site data</div>
                <div class="row-desc">Remove cookies, storage, cached files, visit history and saved permissions for every site in the selected container.</div>
              </div>
              <button class="btn btn-danger" id="btn-clear-all-site-data">Clear all site data</button>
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
              <button class="btn" id="btn-change-download">${t('change_folder')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('ask_download_label')}</div>
                <div class="row-desc">${t('ask_download_desc')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="setting-askSaveLocation" ${settings.askSaveLocation ? 'checked' : ''}><span class="slider"></span></label>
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
                <div class="row-label">${t('memory_saver_label')} <span class="alpha-badge">${t('alpha_badge')}</span></div>
                <div class="row-desc">${t('memory_saver_desc')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="setting-memorySaver" ${settings.memorySaver ? 'checked' : ''}><span class="slider"></span></label>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('target_memory_label')}</div>
                <div class="row-desc">${t('target_memory_desc')}</div>
              </div>
              <div style="display: flex; align-items: center; gap: 12px; flex: 1;">
                <input type="range" id="setting-memoryTarget" min="500" max="5000" step="100" value="${settings.memoryTarget || 1500}" ${!settings.memorySaver ? 'disabled' : ''} style="flex: 1;">
                <span id="memoryTargetDisplay" style="min-width: 60px; text-align: right; font-size: 0.9rem; color: var(--text-secondary);">${settings.memoryTarget || 1500} MB</span>
              </div>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('hw_accel_label')}</div>
                <div class="row-desc">${t('hw_accel_desc')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="setting-hardwareAcceleration" ${settings.hardwareAcceleration ? 'checked' : ''}><span class="slider"></span></label>
            </div>
          </div>
        </div>

        ${neSupported ? `
        <!-- SECTION: Protocols & Neweb (ne://) -->
        <div class="section" id="sec-protocols">
          <div class="section-header"><h2 class="section-title">${t('sec_protocols')}</h2></div>

          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('ne_protocol_label')}</div>
                <div class="row-desc">${t('ne_protocol_desc')}</div>
              </div>
              <label class="switch"><input type="checkbox" id="setting-neProtocolEnabled" ${settings.neProtocolEnabled !== false ? 'checked' : ''}><span class="slider"></span></label>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('dns_nodes_label')}</div>
                <div class="row-desc">${t('dns_nodes_desc')}</div>
              </div>
              <div style="display: flex; gap: 8px;">
                <button class="btn" id="btn-flush-ne-dns">${t('flush_dns_cache')}</button>
                <button class="btn" id="btn-test-resolvers">${t('test_all')}</button>
              </div>
            </div>
          </div>

          <div class="card-group">
            <div class="card-row" style="border-bottom: 1px solid var(--border-color);">
              <div class="row-info">
                <div class="row-label">${t('neweb_dns_resolvers')}</div>
                <div class="row-desc">${t('neweb_dns_resolvers_desc')}</div>
              </div>
              <button class="btn" id="btn-reset-resolvers">${t('reset_factory_nodes')}</button>
            </div>

            <div id="resolvers-list-container" style="display: flex; flex-direction: column;">
              <!-- Dynamically populated rows -->
            </div>

            <div class="card-row" style="border-top: 1px solid var(--border-color); background: rgba(255, 255, 255, 0.015); gap: 10px; flex-wrap: wrap;">
              <div class="row-info" style="min-width: 140px; flex: 1;">
                <div class="row-label" style="font-size: 12px; margin-bottom: 2px;">${t('add_node')}</div>
                <div class="row-desc" style="font-size: 11px;">${t('dns_add_nodes_desc')}</div>
              </div>
              <div style="display: flex; gap: 8px; flex: 2; min-width: 280px; align-items: center; justify-content: flex-end; flex-wrap: wrap;">
                <input type="text" id="new-resolver-name" placeholder="${t('resolver_name_placeholder')}" style="flex: 1; min-width: 100px; padding: 6px 10px; font-size: 12px;">
                <input type="text" id="new-resolver-host" placeholder="${t('resolver_host_placeholder')}" style="flex: 1.2; min-width: 110px; padding: 6px 10px; font-size: 12px;">
                <input type="number" id="new-resolver-port" placeholder="${t('resolver_port_placeholder')}" value="53" style="width: 64px; padding: 6px 8px; font-size: 12px;">
                <button class="btn btn-primary" id="btn-add-resolver" style="padding: 6px 14px;">${t('add_node')}</button>
              </div>
              <div id="add-resolver-error" style="width: 100%; color: var(--danger); font-size: 11.5px; margin-top: 2px; display: none;"></div>
            </div>
          </div>
        </div>` : ''}

        <!-- SECTION 10b: Default Browser -->
        <div class="section" id="sec-default-browser">
          <div class="section-header"><h2 class="section-title">${t('sec_default_browser')}</h2></div>
          <div class="card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">${t('default_browser_label')}</div>
                <div class="row-desc" id="default-browser-status">${t('default_browser_desc')}</div>
              </div>
              <button class="btn btn-primary" id="btn-make-default" style="display: none;">${t('make_default_btn')}</button>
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
                <button class="btn dev-btn dev-btn-primary" data-dev-seed="all">Seed everything</button>
                <button class="btn dev-btn" data-dev-seed="tabs">Tabs</button>
                <button class="btn dev-btn" data-dev-seed="pins">Pinned sites</button>
                <button class="btn dev-btn" data-dev-seed="bookmarks">Bookmarks &amp; folders</button>
                <button class="btn dev-btn" data-dev-seed="containers">Containers</button>
                <button class="btn dev-btn" data-dev-seed="history">History</button>
                <button class="btn dev-btn" data-dev-seed="settings">Test settings</button>
                <button class="btn dev-btn dev-btn-danger" id="btn-dev-clear-seed">Clear seeded data</button>
              </div>
            </div>
          </div>

          <div class="card-group dev-card-group">
            <div class="card-row">
              <div class="row-info">
                <div class="row-label">Runtime</div>
                <div class="row-desc">Live numbers from the main process. Refreshed after every action.</div>
              </div>
              <button class="btn dev-btn" id="btn-dev-refresh">Refresh</button>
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
                <button class="btn dev-btn" id="btn-dev-memory-pass">Force memory saver pass</button>
                <button class="btn dev-btn" id="btn-dev-devtools">Toggle page DevTools</button>
                <button class="btn dev-btn" id="btn-dev-reload-chrome">Reload browser chrome</button>
                <button class="btn dev-btn" id="btn-dev-clear-archive">Clear swap archives</button>
                <button class="btn dev-btn" id="btn-dev-open-profile">Open profile folder</button>
                <button class="btn dev-btn" id="btn-dev-open-archive">Open swap archive folder</button>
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
              <button class="btn btn-danger" id="btn-reset-defaults">${t('restore_defaults_btn')}</button>
            </div>
            <div class="card-row">
              <div class="row-info">
                <div class="row-label" style="color: var(--danger, #ff4d4f); font-weight: 600;">${t('reset_all_label')}</div>
                <div class="row-desc">${t('reset_all_desc')}</div>
              </div>
              <button class="btn btn-danger" id="btn-reset-all" style="background: #e53935; border-color: #d32f2f;">${t('reset_all_btn')}</button>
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
                  ${t('napture_browser_product')}
                  <span class="update-version-badge">v${naptureVersion.replace(/^v/, '')}</span>
                </div>
                <div class="row-desc" id="update-card-status">${t('about_desc')}</div>
              </div>
              <button class="btn btn-primary" id="btn-check-update">
                <svg class="btn-update-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="width: 14px; height: 14px; display: inline-block; vertical-align: middle; margin-right: 6px;">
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
        <button class="btn" id="btn-close-modal">${t('cancel')}</button>
        <button class="btn btn-danger" id="btn-confirm-clear">${t('clear_data_btn')}</button>
      </div>
    </div>
  </div>

  <!-- Site data confirmation Modal -->
  <div class="modal-overlay" id="modal-site-confirm">
    <div class="modal-box">
      <h3 class="modal-title" id="site-confirm-title">Clear site data</h3>
      <p class="modal-desc" id="site-confirm-desc"></p>
      <div class="modal-actions">
        <button class="btn" id="btn-cancel-site-confirm">Cancel</button>
        <button class="btn btn-danger" id="btn-confirm-site-action">Confirm</button>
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
        <button class="btn btn-secondary toolbar-tab-btn" id="tab-toolbar-visual" style="font-size: 12px; padding: 6px 14px; background: var(--bg-hover);">Visual Layout</button>
        <button class="btn btn-secondary toolbar-tab-btn" id="tab-toolbar-code" style="font-size: 12px; padding: 6px 14px;">Code / JSON Editor</button>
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
        <button class="btn btn-secondary" id="btn-reset-toolbar-defaults">Reset Defaults</button>
        <div style="display: flex; gap: 10px;">
          <button class="btn" id="btn-close-toolbar-modal">Cancel</button>
          <button class="btn btn-primary" id="btn-save-toolbar-modal">Save & Apply</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Toast Notification container -->
  <div id="toast-bar" style="display: none;"></div>

  <script>
${getReleaseNotesSource()}
    const LAYOUT_PRESETS = ${JSON.stringify(PANEL_LAYOUT_THEMES.map((preset) => ({
      id: preset.id,
      name: preset.name,
      layout: preset.layout
    })))};
    const SAVED_PANEL_LAYOUTS = ${JSON.stringify(savedPanelLayouts).replace(/</g, '\\u003c')};
    const CURRENT_PANEL_LAYOUT = ${JSON.stringify(livePanelLayout).replace(/</g, '\\u003c')};
    const navItems = document.querySelectorAll('.nav-item');
    const sections = document.querySelectorAll('.section');
    const searchInput = document.getElementById('search-filter');

    function escapeHtml(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    }

    // ipcRenderer.invoke wraps a handler's message in transport text; showing
    // that prefix makes a clear install error look like a crash. The install
    // failures also carry a sudo command on its own line, which should read as
    // copyable code rather than run-on prose.
    function formatUpdateError(err) {
      const message = String((err && err.message) || err || 'Unknown error')
        .replace(/^Error invoking remote method '[^']*':\\s*(?:Error:\\s*)?/, '');
      return escapeHtml(message)
        .replace(/^(sudo .*)$/gm, '<code>$1</code>')
        .replace(/\\n/g, '<br>');
    }

    const toast = document.getElementById('toast-bar');

    // Grimoire link: Settings > Grimoire shows the paired Kindle and opens the
    // shelf, which owns discovery and pairing by comparing a number.
    (function initGrimoireSettings() {
      const statusEl = document.getElementById('grimoire-settings-status');
      const unlinkBtn = document.getElementById('grimoire-unlink');
      const openBtn = document.getElementById('grimoire-open-shelf');
      if (!statusEl || !openBtn || !window.naptureAPI || !window.naptureAPI.grimoireStatus) return;

      let linked = null;
      const noneLabel = ${JSON.stringify(t('grimoire_status_none'))};
      const linkedLabel = ${JSON.stringify(t('grimoire_status_linked'))};
      const confirmLabel = ${JSON.stringify(t('grimoire_unlink_confirm'))};
      const forgetLabel = ${JSON.stringify(t('grimoire_forget_on_kindle'))};

      function renderGrimoireSettings() {
        if (!linked) {
          statusEl.textContent = noneLabel;
          if (unlinkBtn) unlinkBtn.hidden = true;
          return;
        }
        statusEl.textContent = linkedLabel.replace('{name}', linked.name);
        if (unlinkBtn) unlinkBtn.hidden = false;
      }

      window.naptureAPI.grimoireStatus().then((status) => {
        linked = (status && status.links && status.links[0]) || null;
        renderGrimoireSettings();
      }, () => renderGrimoireSettings());

      openBtn.addEventListener('click', () => window.naptureAPI.openGrimoireShelf());
      if (unlinkBtn) {
        unlinkBtn.addEventListener('click', () => {
          if (!linked) return;
          if (!window.confirm(confirmLabel.replace('{name}', linked.name))) return;
          window.naptureAPI.grimoireUnlink(linked.id).then((res) => {
            linked = null;
            renderGrimoireSettings();
            // The pairing is gone here either way; a Kindle that was not reached forgets it there by hand.
            if (res && res.ok && res.reached === false) statusEl.textContent = forgetLabel;
          }, () => {});
        });
      }
    })();
    function showToast(msg) {
      if (!toast) return;
      toast.textContent = msg;
      toast.style.display = 'block';
      setTimeout(() => { toast.style.display = 'none'; }, 2200);
    }

    async function checkDefaultBrowserStatus() {
      if (window.naptureAPI && window.naptureAPI.isDefaultBrowser) {
        const isDefault = await window.naptureAPI.isDefaultBrowser();
        const statusEl = document.getElementById('default-browser-status');
        const btnEl = document.getElementById('btn-make-default');
        const badgeEl = document.getElementById('badge-default-browser');

        if (statusEl && btnEl && badgeEl) {
          if (isDefault) {
            statusEl.textContent = 'Napture is currently your default web browser.';
            btnEl.style.display = 'none';
            badgeEl.style.display = 'inline-flex';
          } else {
            statusEl.textContent = 'Napture is not set as your default web browser.';
            btnEl.style.display = 'inline-block';
            badgeEl.style.display = 'none';
          }
        }
      }
    }

    function widevinePlatformFromStatus(status) {
      if (status && typeof status.platform === 'string' && status.platform) return status.platform;
      const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
      if (/Windows/i.test(ua)) return 'win32';
      if (/Mac OS X|Macintosh/i.test(ua)) return 'darwin';
      if (/Linux/i.test(ua)) return 'linux';
      return 'unknown';
    }

    function widevineHelpHtml(platform, disabled) {
      if (disabled) {
        if (platform === 'win32') {
          return '<p>Widevine is turned off by the <code>NAPTURE_DISABLE_WIDEVINE</code> environment variable.</p>' +
            '<ol>' +
            '<li>Open Start > Settings > System > About > Advanced system settings > Environment Variables.</li>' +
            '<li>Remove <code>NAPTURE_DISABLE_WIDEVINE</code> from your user or system variables.</li>' +
            '<li>Restart Napture and open Settings > About again.</li>' +
            '</ol>';
        }
        if (platform === 'darwin') {
          return '<p>Widevine is turned off by the <code>NAPTURE_DISABLE_WIDEVINE</code> environment variable.</p>' +
            '<ol>' +
            '<li>Remove <code>NAPTURE_DISABLE_WIDEVINE</code> from the shell profile or launch environment that starts Napture (for example <code>~/.zshrc</code>).</li>' +
            '<li>Restart Napture and open Settings > About again.</li>' +
            '</ol>';
        }
        if (platform === 'linux') {
          return '<p>Widevine is turned off by the <code>NAPTURE_DISABLE_WIDEVINE</code> environment variable.</p>' +
            '<ol>' +
            '<li>Remove <code>NAPTURE_DISABLE_WIDEVINE</code> from your shell profile or launch environment (for example <code>~/.bashrc</code> or <code>~/.profile</code>).</li>' +
            '<li>Restart Napture and open Settings > About again.</li>' +
            '</ol>';
        }
        return '<p>Widevine is turned off by the <code>NAPTURE_DISABLE_WIDEVINE</code> environment variable.</p>' +
          '<ol>' +
          '<li>Remove <code>NAPTURE_DISABLE_WIDEVINE</code> from the environment that launches Napture.</li>' +
          '<li>Restart Napture and open Settings > About again.</li>' +
          '</ol>';
      }

      if (platform === 'win32') {
        return '<p><strong>Packaged Napture builds install Widevine automatically.</strong> Connect to the internet and restart Napture so it can download the CDM.</p>' +
          '<ol>' +
          '<li>If Windows Defender Firewall or your antivirus asks, allow Napture to use the network, and do not block <code>widevinecdm.dll</code>.</li>' +
          '<li>Open Settings > About again to recheck the status.</li>' +
          '</ol>' +
          '<p><strong>Running from source?</strong> Install Google Chrome or Microsoft Edge, or set <code>NAPTURE_WIDEVINE_CDM_PATH</code> to the folder containing <code>manifest.json</code>, then restart Napture.</p>' +
          '<p>Protected playback also depends on the service allowing web playback in your account and region.</p>';
      }
      if (platform === 'darwin') {
        return '<p><strong>Packaged Napture builds install Widevine automatically.</strong> Connect to the internet and restart Napture so it can download the CDM.</p>' +
          '<ol>' +
          '<li>Use an official signed Napture build. If macOS blocked the app, allow it in System Settings > Privacy & Security, then reopen it. Releases include the library-validation entitlement Widevine needs.</li>' +
          '<li>Open Settings > About again to recheck the status.</li>' +
          '</ol>' +
          '<p><strong>Running from source?</strong> Install Google Chrome, Microsoft Edge or Brave, or set <code>NAPTURE_WIDEVINE_CDM_PATH</code> to the folder containing <code>manifest.json</code>, then restart Napture.</p>' +
          '<p>Protected playback also depends on the service allowing web playback in your account and region.</p>';
      }
      if (platform === 'linux') {
        return '<p><strong>Packaged Napture builds install Widevine automatically.</strong> Connect to the internet and restart Napture so it can download the CDM.</p>' +
          '<ol>' +
          '<li>Make sure a firewall, VPN or proxy is not blocking Napture from reaching the Google component update service.</li>' +
          '<li>Open Settings > About again to recheck the status.</li>' +
          '</ol>' +
          '<p><strong>Running from source?</strong> Install Google Chrome or Chromium, or set <code>NAPTURE_WIDEVINE_CDM_PATH</code> to the folder containing <code>manifest.json</code>, then restart Napture.</p>' +
          '<p>Protected playback also depends on the service allowing web playback in your account and region.</p>';
      }
      return '<p><strong>Packaged Napture builds install Widevine automatically.</strong> Connect to the internet and restart Napture.</p>' +
        '<ol>' +
        '<li>Allow Napture through your firewall, VPN or proxy so it can reach the Google component update service.</li>' +
        '<li>Open Settings > About again to recheck the status.</li>' +
        '</ol>' +
        '<p><strong>Running from source?</strong> Install Google Chrome, Chromium, Microsoft Edge or Brave, or set <code>NAPTURE_WIDEVINE_CDM_PATH</code> to the folder containing <code>manifest.json</code>.</p>';
    }

    function setWidevineHelp(visible, platform, disabled) {
      const help = document.getElementById('widevine-help');
      const title = document.getElementById('widevine-help-title');
      const body = document.getElementById('widevine-help-body');
      if (!help || !body) return;
      if (!visible) {
        help.style.display = 'none';
        help.open = false;
        return;
      }
      const labels = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
      if (title) title.textContent = labels[platform] ? 'How to fix this on ' + labels[platform] : 'How to fix this';
      body.innerHTML = widevineHelpHtml(platform, !!disabled);
      help.style.display = 'block';
    }

    function setWidevineBadge(state, label) {
      const badge = document.getElementById('badge-widevine-status');
      if (!badge) return;
      const styles = {
        available: ['success', 'rgba(52, 211, 153, 0.1)'],
        unavailable: ['error', 'rgba(248, 113, 113, 0.1)'],
        checking: ['info', 'rgba(129, 140, 248, 0.1)']
      };
      const [className, background] = styles[state] || styles.checking;
      badge.textContent = label;
      badge.className = 'update-status-badge ' + className;
      badge.style.display = 'inline-flex';
      badge.style.background = background;
    }

    async function refreshWidevineStatus() {
      const desc = document.getElementById('widevine-status-desc');
      if (!desc) return;
      desc.textContent = 'Checking installed CDM and protected playback support...';
      setWidevineHelp(false);

      if (!window.naptureAPI || typeof window.naptureAPI.getDrmStatus !== 'function') {
        desc.textContent = 'Widevine status is unavailable. Protected playback may not work.';
        setWidevineBadge('unavailable', 'Unavailable');
        setWidevineHelp(true, widevinePlatformFromStatus(null), false);
        return;
      }

      try {
        const status = await window.naptureAPI.getDrmStatus();
        const platform = widevinePlatformFromStatus(status);
        if (!status) {
          desc.textContent = 'Widevine status is unavailable. Protected playback may not work.';
          setWidevineBadge('unavailable', 'Unavailable');
          setWidevineHelp(true, platform, false);
          return;
        }
        if (status.disabled) {
          desc.textContent = 'Widevine is disabled with NAPTURE_DISABLE_WIDEVINE. Protected playback is unavailable.';
          setWidevineBadge('unavailable', 'Disabled');
          setWidevineHelp(true, platform, true);
          return;
        }
        if (status.pending) {
          desc.textContent = 'Installing the Widevine CDM... Protected playback will be available when it finishes.';
          setWidevineBadge('checking', 'Installing');
          setWidevineHelp(false);
          return;
        }

        const eme = status.eme || {};
        const versionText = status.version ? 'CDM ' + status.version : 'CDM not installed';
        if (eme.supported) {
          desc.textContent = versionText + ' · Protected playback (EME) is available.';
          setWidevineBadge('available', 'Available');
          setWidevineHelp(false);
          return;
        }

        const reason = eme.error ? ' (' + eme.error + ')' : '';
        const statusReason = !status.version && status.error ? ' (' + status.error + ')' : '';
        desc.textContent = versionText + statusReason + ' · Protected playback (EME) is unavailable' + reason + '.';
        setWidevineBadge('unavailable', 'Unavailable');
        setWidevineHelp(true, platform, false);
      } catch (err) {
        desc.textContent = 'Could not check Widevine status. Protected playback may be unavailable.';
        setWidevineBadge('unavailable', 'Unavailable');
        setWidevineHelp(true, widevinePlatformFromStatus(null), false);
      }
    }

    // Check status on load and on window focus
    checkDefaultBrowserStatus();
    window.addEventListener('focus', checkDefaultBrowserStatus);
    refreshWidevineStatus();

    // Check URL hash on load (e.g. napture://settings#about)
    function checkHashTarget() {
      const hashTarget = (window.location.hash || '').replace('#', '');
      if (hashTarget) {
        const itemToActivate = document.querySelector('.nav-item[data-target="' + hashTarget + '"]');
        if (itemToActivate) {
          navItems.forEach(el => el.classList.remove('active'));
          sections.forEach(sec => sec.classList.remove('active'));
          itemToActivate.classList.add('active');
          const secEl = document.getElementById('sec-' + hashTarget);
          if (secEl) secEl.classList.add('active');
          if (hashTarget === 'about') refreshWidevineStatus();
        }
      }
    }
    checkHashTarget();
    window.addEventListener('hashchange', checkHashTarget);

    // Sidebar navigation switching
    navItems.forEach(item => {
      item.addEventListener('click', () => {
        if (searchInput && searchInput.value.trim() !== '') {
          searchInput.value = '';
          filterSettings('');
        }
        navItems.forEach(el => el.classList.remove('active'));
        sections.forEach(sec => sec.classList.remove('active'));
        item.classList.add('active');
        const target = item.getAttribute('data-target');
        if (target) {
          try { window.location.hash = target; } catch (e) {}
        }
        const secEl = document.getElementById('sec-' + target);
        if (secEl) secEl.classList.add('active');
        if (target === 'about') refreshWidevineStatus();
        document.getElementById('viewport').scrollTop = 0;
      });
    });

    // Event delegation backup — catches clicks on any child element inside a nav-item
    const navListEl = document.querySelector('.nav-list');
    if (navListEl) {
      navListEl.addEventListener('click', (e) => {
        const item = e.target.closest('.nav-item');
        if (!item) return;
        if (searchInput && searchInput.value.trim() !== '') {
          searchInput.value = '';
          filterSettings('');
        }
        navItems.forEach(el => el.classList.remove('active'));
        sections.forEach(sec => sec.classList.remove('active'));
        item.classList.add('active');
        const target = item.getAttribute('data-target');
        if (target) {
          try { window.location.hash = target; } catch (e) {}
        }
        const secEl = document.getElementById('sec-' + target);
        if (secEl) secEl.classList.add('active');
        if (target === 'about') refreshWidevineStatus();
        document.getElementById('viewport').scrollTop = 0;
      });
    }

    // Real-time live filtering
    function filterSettings(query) {
      const q = query.toLowerCase().trim();
      const allFilterableRows = document.querySelectorAll('.card-row, .radio-card, .metrics-table tr');
      
      let emptyEl = document.getElementById('search-empty-state');
      if (!emptyEl) {
        emptyEl = document.createElement('div');
        emptyEl.id = 'search-empty-state';
        emptyEl.className = 'empty-state';
        emptyEl.innerHTML = '<svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg><div class="empty-title">No matching settings found</div><div>Try searching for a different keyword or setting name.</div>';
        document.querySelector('.settings-container').appendChild(emptyEl);
      }

      if (!q) {
        sections.forEach(sec => {
          sec.classList.remove('search-active');
          const id = sec.getAttribute('id');
          const activeItem = document.querySelector('.nav-item.active');
          const actTarget = activeItem ? activeItem.getAttribute('data-target') : '';
          sec.classList.toggle('active', id === ('sec-' + actTarget));
        });
        allFilterableRows.forEach(r => r.style.display = '');
        emptyEl.style.display = 'none';
        return;
      }

      let totalVisible = 0;

      sections.forEach(sec => {
        const secRows = sec.querySelectorAll('.card-row, .radio-card, .metrics-table tr');
        let secMatchCount = 0;

        secRows.forEach(r => {
          const text = r.textContent.toLowerCase();
          const matches = text.includes(q);
          r.style.display = matches ? '' : 'none';
          if (matches) secMatchCount++;
        });

        if (secMatchCount > 0) {
          sec.classList.add('search-active');
          sec.classList.remove('active');
          totalVisible += secMatchCount;
        } else {
          sec.classList.remove('search-active');
          sec.classList.remove('active');
        }
      });

      emptyEl.style.display = totalVisible === 0 ? 'flex' : 'none';
    }

    //  Bolt: Debounce the settings search input by 150ms. The filterSettings function
    // queries and toggles .style.display on numerous DOM nodes. Debouncing prevents
    // forced synchronous layouts and visual stuttering while typing.
    let searchDebounce = null;
    searchInput.addEventListener('input', (e) => {
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => {
        filterSettings(e.target.value);
      }, 150);
    });

    // Save setting to SQLite database and apply live locally
    function persistSetting(key, val) {
      if (window.naptureAPI && window.naptureAPI.saveSetting) {
        return window.naptureAPI.saveSetting(key, val);
      }
      return Promise.resolve();
    }

    // Attach event listeners for inputs & toggles (both 'change' and 'input' for instant execution)
    const settingMap = {
      'setting-dynamicBackground': 'dynamicBackground',
      'setting-homeUrl': 'homeUrl',
      'setting-defaultZoom': 'defaultZoom',
      'setting-switchToExistingTab': 'switchToExistingTab',
      'setting-searchEngine': 'searchEngine',
      'setting-addressSuggestions': 'addressSuggestions',
      'setting-inlineAutocomplete': 'inlineAutocomplete',
      'setting-blockCookies': 'blockCookies',
      'setting-doNotTrack': 'doNotTrack',
      'setting-httpsOnly': 'httpsOnly',
      'setting-adBlock': 'adBlock',
      'setting-secureDns': 'secureDns',
      'setting-askSaveLocation': 'askSaveLocation',
      'setting-language': 'language',
      'setting-memorySaver': 'memorySaver',
      'setting-memoryTarget': 'memoryTarget',
      'setting-hardwareAcceleration': 'hardwareAcceleration',
      'setting-updateChannel': 'updateChannel'
    };

    Object.keys(settingMap).forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const key = settingMap[id];
      const handleUpdate = () => {
        const value = el.type === 'checkbox' ? el.checked : el.value;
        if (key === 'memorySaver') {
          const memTarget = document.getElementById('setting-memoryTarget');
          if (memTarget) memTarget.disabled = !value;
        }
        if (key === 'memoryTarget') {
          const display = document.getElementById('memoryTargetDisplay');
          if (display) display.textContent = value + ' MB';
        }
        if (key === 'updateChannel') {
          // Channel changes invalidate any update already found, so reset the card.
          const checkBtn = document.getElementById('btn-check-update');
          const checkBtnText = document.getElementById('btn-check-update-text');
          const statusEl = document.getElementById('update-card-status');
          if (checkBtn) {
            delete checkBtn.dataset.action;
            checkBtn.classList.remove('btn-success');
            checkBtn.classList.add('btn-primary');
          }
          if (checkBtnText) checkBtnText.textContent = 'Check for Updates';
          if (statusEl) statusEl.textContent = 'Update channel set to ' + (value === 'beta' ? 'Beta' : 'Stable') + '.';
        }
        if (key === 'language') {
          Promise.resolve(persistSetting(key, value)).then(() => {
            try { window.location.hash = 'languages'; } catch (e) {}
            setTimeout(() => { window.location.reload(); }, 50);
          }).catch(() => {
            try { window.location.hash = 'languages'; } catch (e) {}
            setTimeout(() => { window.location.reload(); }, 50);
          });
        } else {
          persistSetting(key, value);
        }
      };

      el.addEventListener('change', handleUpdate);
      if (el.tagName === 'INPUT' && (el.type === 'text' || el.type === 'range')) {
        el.addEventListener('input', handleUpdate);
      }
    });

    // --- Custom ad-block filter rules ---
    const customFiltersInput = document.getElementById('setting-customFilters');
    const saveCustomFiltersBtn = document.getElementById('btn-save-custom-filters');
    if (customFiltersInput && saveCustomFiltersBtn) {
      saveCustomFiltersBtn.addEventListener('click', () => {
        const status = document.getElementById('custom-filters-status');
        Promise.resolve(persistSetting('customFilters', customFiltersInput.value)).then(() => {
          if (!status) return;
          status.textContent = ${JSON.stringify(t('adblock_custom_saved'))};
          setTimeout(() => { status.textContent = ''; }, 2500);
        });
      });
    }

    // --- Snippets UI Management ---
    let currentSnippets = [];
    (function loadSnippets() {
      const rawSnippets = ${JSON.stringify(settings.snippets || '')};
      let value = rawSnippets;
      if (typeof value === 'string') {
        if (!value.trim()) return;
        try { value = JSON.parse(value); } catch (e) { return; }
      }
      if (!Array.isArray(value)) return;
      currentSnippets = value
        .filter(function (item) { return item && typeof item === 'object'; })
        .map(function (item) {
          const rawKey = item.snippet != null ? item.snippet : (item.key != null ? item.key : item.shortcut);
          const rawUrl = item.url != null ? item.url : (item.target != null ? item.target : (item.href != null ? item.href : item.link));
          const rawDesc = item.description != null ? item.description : item.label;
          return {
            snippet: String(rawKey == null ? '' : rawKey).trim().replace(/^\\.+/, ''),
            description: rawDesc == null ? '' : String(rawDesc),
            url: rawUrl == null ? '' : String(rawUrl)
          };
        });
    })();

    function normalizeSnippetKey(value) {
      return String(value == null ? '' : value).trim().replace(/^\\.+/, '').replace(/\\s+/g, '');
    }

    function normalizeSnippetUrl(value) {
      let url = String(value == null ? '' : value).trim();
      if (!url || url === 'https://' || url === 'http://') return '';
      if (url.indexOf('://') === -1) url = 'https://' + url;
      return url;
    }

    // Only complete snippets are persisted. A row that is still being typed, or a
    // duplicate key, must never be written to the settings database.
    function getSavableSnippets() {
      const seen = new Set();
      const list = [];
      currentSnippets.forEach(function (item) {
        const key = normalizeSnippetKey(item.snippet);
        const url = normalizeSnippetUrl(item.url);
        if (!key || !url) return;
        const lower = key.toLowerCase();
        if (seen.has(lower)) return;
        seen.add(lower);
        list.push({
          snippet: key,
          description: String(item.description == null ? '' : item.description).trim(),
          url: url
        });
      });
      return list;
    }

    function saveSnippets() {
      persistSetting('snippets', JSON.stringify(getSavableSnippets()));
    }

    // Snippet keys are stored without the leading dot, but the dot is part of
    // how a snippet is written, so it lives inside the key field itself.
    function stripSnippetDots(value) {
      let key = String(value == null ? '' : value).trim();
      while (key.charAt(0) === '.') key = key.slice(1);
      return key;
    }

    function snippetFieldValue(key) {
      return key ? '.' + key : '.';
    }

    function renderSnippetsList() {
      const container = document.getElementById('snippets-list-container');
      if (!container) return;

      if (!currentSnippets || currentSnippets.length === 0) {
        container.innerHTML = '<div style="color: var(--text-muted); font-size: 12px; padding: 20px; text-align: center;">No snippets set! Add one above, then type its .key in the address bar.</div>';
        return;
      }

      let html = '';
      currentSnippets.forEach((item, idx) => {
        const snip = escapeHtml(snippetFieldValue(stripSnippetDots(item.snippet)));
        const desc = escapeHtml(item.description || '');
        const url = escapeHtml(item.url || 'https://');

        html += '<div class="card-row snippet-item-row" data-index="' + idx + '" style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 14px 20px;">' +
          '<div style="flex: 1; min-width: 130px;">' +
            '<div style="font-size: 10px; color: var(--text-muted); margin-bottom: 2px;">' + ${JSON.stringify(t('snippet_label'))} + '</div>' +
            '<div class="snippet-prefix-wrapper">' +
              '<input type="text" class="snippet-key-input" data-index="' + idx + '" value="' + snip + '" placeholder=".mail">' +
            '</div>' +
          '</div>' +
          '<div style="flex: 1.5; min-width: 160px;">' +
            '<div style="font-size: 10px; color: var(--text-muted); margin-bottom: 2px;">' + ${JSON.stringify(t('description_label'))} + '</div>' +
            '<input type="text" class="snippet-desc-input" data-index="' + idx + '" value="' + desc + '" placeholder="Takes you to gmail" style="width: 100%;">' +
          '</div>' +
          '<div style="flex: 2; min-width: 200px;">' +
            '<div style="font-size: 10px; color: var(--text-muted); margin-bottom: 2px;">' + ${JSON.stringify(t('url_label'))} + '</div>' +
            '<input type="text" class="snippet-url-input" data-index="' + idx + '" value="' + url + '" placeholder="https://gmail.com" style="width: 100%;">' +
          '</div>' +
          '<div style="display: flex; align-items: flex-end; margin-top: 14px;">' +
            '<button class="btn btn-danger btn-remove-snippet" data-index="' + idx + '" title="Delete Snippet" style="padding: 6px 12px; font-size: 14px;">&times;</button>' +
          '</div>' +
        '</div>';
      });

      container.innerHTML = html;

      // Event listeners for inputs
      container.querySelectorAll('.snippet-key-input').forEach(inp => {
        inp.addEventListener('input', () => {
          const idx = parseInt(inp.dataset.index, 10);
          let raw = inp.value;
          if (raw.length > 1 && raw.charAt(0) === '.' && raw.charAt(1) === '.') {
            inp.value = snippetFieldValue(stripSnippetDots(raw));
          }
          if (currentSnippets[idx]) {
            currentSnippets[idx].snippet = stripSnippetDots(inp.value);
            saveSnippets();
          }
        });
        inp.addEventListener('change', () => {
          const idx = parseInt(inp.dataset.index, 10);
          if (!currentSnippets[idx]) return;
          const key = normalizeSnippetKey(inp.value);
          inp.value = snippetFieldValue(key);
          currentSnippets[idx].snippet = key;
          if (!key) {
            showToast('Snippet key cannot be empty');
            return;
          }
          const duplicate = currentSnippets.some((s, i) => i !== idx && normalizeSnippetKey(s.snippet).toLowerCase() === key.toLowerCase());
          if (duplicate) {
            showToast('Another snippet already uses .' + key);
          }
          saveSnippets();
        });
      });

      container.querySelectorAll('.snippet-desc-input').forEach(inp => {
        inp.addEventListener('input', () => {
          const idx = parseInt(inp.dataset.index, 10);
          if (currentSnippets[idx]) {
            currentSnippets[idx].description = inp.value;
            saveSnippets();
          }
        });
        inp.addEventListener('change', () => {
          const idx = parseInt(inp.dataset.index, 10);
          if (currentSnippets[idx]) {
            currentSnippets[idx].description = inp.value.trim();
            saveSnippets();
          }
        });
      });

      container.querySelectorAll('.snippet-url-input').forEach(inp => {
        inp.addEventListener('input', () => {
          const idx = parseInt(inp.dataset.index, 10);
          if (currentSnippets[idx]) {
            currentSnippets[idx].url = inp.value;
            saveSnippets();
          }
        });
        inp.addEventListener('change', () => {
          const idx = parseInt(inp.dataset.index, 10);
          if (!currentSnippets[idx]) return;
          const url = normalizeSnippetUrl(inp.value);
          if (!url) {
            showToast('Enter a destination URL for this snippet');
            return;
          }
          currentSnippets[idx].url = url;
          inp.value = url;
          saveSnippets();
        });
      });

      container.querySelectorAll('.btn-remove-snippet').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = parseInt(btn.dataset.index, 10);
          if (!isNaN(idx) && idx >= 0 && idx < currentSnippets.length) {
            currentSnippets.splice(idx, 1);
            saveSnippets();
            renderSnippetsList();
          }
        });
      });
    }

    renderSnippetsList();

    const btnAddSnippet = document.getElementById('btn-add-snippet');
    if (btnAddSnippet) {
      btnAddSnippet.addEventListener('click', () => {
        currentSnippets.push({ snippet: '', description: '', url: 'https://' });
        saveSnippets();
        renderSnippetsList();
        const rows = document.querySelectorAll('.snippet-key-input');
        if (rows.length > 0) {
          const lastInput = rows[rows.length - 1];
          lastInput.focus();
          lastInput.setSelectionRange(lastInput.value.length, lastInput.value.length);
        }
      });
    }

    // Radio Grid Selection
    function bindRadioGrid(gridId, settingKey, onSelect) {
      const grid = document.getElementById(gridId);
      if (!grid) return;
      const cards = grid.querySelectorAll('.radio-card');
      cards.forEach(c => {
        c.addEventListener('click', () => {
          cards.forEach(o => o.classList.remove('active'));
          c.classList.add('active');
          const val = c.getAttribute('data-val');
          persistSetting(settingKey, val);
          if (typeof onSelect === 'function') onSelect(val);
        });
      });
    }

    bindRadioGrid('safeBrowsing-selection', 'safeBrowsing');
    bindRadioGrid('performanceMode-selection', 'performanceMode');

    // Import from File (HTML / JSON)
    const btnImportFile = document.getElementById('btn-import-file');
    if (btnImportFile) {
      btnImportFile.addEventListener('click', () => {
        if (window.naptureAPI && window.naptureAPI.importBookmarksFile) {
          const origText = btnImportFile.textContent;
          btnImportFile.textContent = 'Importing...';
          btnImportFile.disabled = true;
          window.naptureAPI.importBookmarksFile().then(res => {
            btnImportFile.disabled = false;
            if (res && res.success) {
              const count = res.importedBookmarksCount || 0;
              btnImportFile.textContent = 'Imported (' + count + ' Bookmarks)';
              showToast('Successfully imported ' + count + ' bookmarks from file!');
              setTimeout(() => { btnImportFile.textContent = origText; }, 4000);
            } else if (res && res.canceled) {
              btnImportFile.textContent = origText;
            } else {
              btnImportFile.textContent = origText;
              showToast('Failed to import bookmarks file: ' + (res.error || 'Unknown error'));
            }
          }).catch(err => {
            btnImportFile.disabled = false;
            btnImportFile.textContent = origText;
            showToast('Error importing bookmark file');
          });
        }
      });
    }

    function getImportTypes() {
      const isChecked = (id, fallback) => {
        const el = document.getElementById(id);
        return el ? el.checked : fallback;
      };
      return {
        bookmarks: isChecked('import-type-bookmarks', true),
        history: isChecked('import-type-history', true),
        cookies: isChecked('import-type-cookies', true)
      };
    }

    // Individual Import Target Buttons
    document.querySelectorAll('.btn-import-target').forEach(btn => {
      btn.addEventListener('click', () => {
        const browser = btn.getAttribute('data-browser') || 'chrome';
        const origText = btn.textContent;
        const types = getImportTypes();
        if (!types.bookmarks && !types.history && !types.cookies) {
          showToast('Select at least one thing to import (bookmarks, history or cookies).');
          return;
        }
        btn.textContent = 'Importing...';
        btn.disabled = true;
        if (window.naptureAPI && window.naptureAPI.importBrowserData) {
          window.naptureAPI.importBrowserData(browser, types).then(res => {
            if (!res) {
              btn.disabled = false;
              btn.textContent = origText;
              showToast('Import failed for ' + browser.toUpperCase() + '.');
              return;
            }
            const bmCount = res.importedBookmarksCount || 0;
            const histCount = res.importedHistoryCount || 0;
            const cookieCount = res.importedCookiesCount || 0;
            const parts = [];
            if (bmCount > 0) parts.push(bmCount + ' Bookmarks');
            if (histCount > 0) parts.push(histCount + ' History');
            if (cookieCount > 0) parts.push(cookieCount + ' Cookies');
            if (parts.length > 0) {
              btn.textContent = 'Imported (' + parts.join(', ') + ')';
              showToast('Imported ' + parts.join(', ') + ' from ' + browser.toUpperCase() + '.');
            } else {
              btn.textContent = 'No Data Found';
              showToast('No matching ' + (types.cookies ? 'bookmarks, history or cookies' : (types.history ? 'bookmarks or history' : 'bookmarks')) + ' found in ' + browser.toUpperCase() + ' profile.');
              setTimeout(() => { btn.textContent = origText; }, 3000);
            }

            // Merge imported bookmarks tree into renderer customBookmarks & localStorage
            if (res.importedBookmarks && Array.isArray(res.importedBookmarks) && res.importedBookmarks.length > 0) {
              try {
                const existingSaved = localStorage.getItem('napture-bookmarks');
                let currentList = existingSaved ? JSON.parse(existingSaved) : [];
                const existingUrls = new Set();
                const collect = (list) => {
                  list.forEach(item => {
                    if (item.url) existingUrls.add(item.url.trim().toLowerCase());
                    if (item.children) collect(item.children);
                  });
                };
                collect(currentList);

                const filterNew = (nodes) => {
                  return nodes.filter(n => {
                    if (n.type === 'link') {
                      const u = (n.url || '').trim().toLowerCase();
                      if (existingUrls.has(u)) return false;
                      existingUrls.add(u);
                      return true;
                    } else if (n.type === 'folder' && n.children) {
                      n.children = filterNew(n.children);
                      return n.children.length > 0;
                    }
                    return true;
                  });
                };

                const fresh = filterNew(res.importedBookmarks);
                if (fresh.length > 0) {
                  currentList.push(...fresh);
                  localStorage.setItem('napture-bookmarks', JSON.stringify(currentList));
                  if (window.naptureAPI && window.naptureAPI.saveBookmarksTree) {
                    window.naptureAPI.saveBookmarksTree(currentList);
                  }
                  if (typeof loadBookmarks === 'function') {
                    loadBookmarks();
                  } else if (window.parent && typeof window.parent.loadBookmarks === 'function') {
                    window.parent.loadBookmarks();
                  }
                }
              } catch (e) {
                console.error('Error merging imported bookmarks:', e);
              }
            }

            setTimeout(() => { btn.textContent = origText; btn.disabled = false; }, 4000);
          });
        }
      });
    });

    const btnChangeDL = document.getElementById('btn-change-download');
    if (btnChangeDL) {
      btnChangeDL.addEventListener('click', () => {
        if (window.naptureAPI && window.naptureAPI.selectDownloadDirectory) {
          window.naptureAPI.selectDownloadDirectory().then(newPath => {
            if (newPath) {
              const dlDisplay = document.getElementById('display-download-path');
              if (dlDisplay) dlDisplay.textContent = newPath;
              showToast('Download destination updated.');
            }
          });
        }
      });
    }

    const btnReset = document.getElementById('btn-reset-defaults');
    if (btnReset) {
      btnReset.addEventListener('click', () => {
        if (confirm('Are you sure you want to reset all preferences to factory default values?')) {
          if (window.naptureAPI && window.naptureAPI.resetAllSettings) {
            window.naptureAPI.resetAllSettings().then(() => {
              showToast('All preferences restored to factory default.');
              setTimeout(() => { location.reload(); }, 800);
            });
          }
        }
      });
    }

    const btnResetAll = document.getElementById('btn-reset-all');
    if (btnResetAll) {
      btnResetAll.addEventListener('click', () => {
        if (confirm('Are you sure you want to reset EVERYTHING? This will permanently delete all your bookmarks, history, open & pinned tabs, download logs, and restore all preferences to factory defaults. This action cannot be undone.')) {
          if (window.naptureAPI && window.naptureAPI.resetAllData) {
            btnResetAll.disabled = true;
            btnResetAll.textContent = 'Resetting...';
            window.naptureAPI.resetAllData().then(() => {
              showToast('All browser data reset to factory defaults.');
              setTimeout(() => { location.reload(); }, 1000);
            }).catch(() => {
              btnResetAll.disabled = false;
              btnResetAll.textContent = 'Reset All';
              showToast('Failed to reset all data.');
            });
          }
        }
      });
    }

    const btnMakeDefault = document.getElementById('btn-make-default');
    if (btnMakeDefault) {
      btnMakeDefault.addEventListener('click', async () => {
        if (window.naptureAPI && window.naptureAPI.makeDefaultBrowser) {
          btnMakeDefault.disabled = true;
          btnMakeDefault.textContent = 'Setting Default...';
          const success = await window.naptureAPI.makeDefaultBrowser();
          if (success) {
            if (navigator.userAgent.includes('Windows')) {
              showToast('Opening Windows Default Apps Settings. Please set Napture.');
            } else {
              showToast('Napture has been configured as your default web browser!');
            }
          } else {
            showToast('Failed to initiate default browser setup.');
          }
          btnMakeDefault.disabled = false;
          btnMakeDefault.textContent = 'Make Default';
          setTimeout(checkDefaultBrowserStatus, 1000);
        }
      });
    }

    // Update Check logic
    const btnCheckUpdate = document.getElementById('btn-check-update');
    const btnCheckUpdateText = document.getElementById('btn-check-update-text');
    const updateCardStatus = document.getElementById('update-card-status');
    const updateCardNotes = document.getElementById('update-card-notes');

    function renderUpdateNotes(notes) {
      if (typeof renderReleaseNotesMarkdown === 'function') {
        return renderReleaseNotesMarkdown(notes);
      }
      return '<p>' + escapeHtml(notes || 'Performance improvements and bug fixes.') + '</p>';
    }

    if (updateCardNotes && typeof updateCardNotes.addEventListener === 'function') {
      updateCardNotes.addEventListener('click', (event) => {
        const target = event.target;
        const link = target && target.closest ? target.closest('a[data-external-url]') : null;
        if (!link) return;
        event.preventDefault();
        const url = link.getAttribute('data-external-url') || '';
        const isHttp = url.indexOf('http://') === 0 || url.indexOf('https://') === 0;
        if (isHttp && window.naptureAPI && window.naptureAPI.openExternal) {
          window.naptureAPI.openExternal(url);
        }
      });
    }

    // Before downloading, show the package size and a rough time based on the
    // last transfer Napture measured. A first run falls back to 5 MB/s; the
    // updater window still shows the live ETA during the download.
    const DEFAULT_UPDATE_SPEED_BPS = 5 * 1024 * 1024;
    function formatUpdateSize(bytes) {
      const value = Number(bytes);
      if (!Number.isFinite(value) || value <= 0) return '';
      if (value >= 1024 * 1024 * 1024) return (value / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
      if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB';
      if (value >= 1024) return Math.round(value / 1024) + ' KB';
      return Math.round(value) + ' B';
    }
    function formatUpdateSpeed(bytesPerSecond) {
      const value = Number(bytesPerSecond);
      if (!Number.isFinite(value) || value <= 0) return '';
      if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB/s';
      if (value >= 1024) return Math.round(value / 1024) + ' KB/s';
      return Math.round(value) + ' B/s';
    }
    function formatUpdateEta(bytes, bytesPerSecond) {
      const value = Number(bytes);
      const speed = Number(bytesPerSecond);
      if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(speed) || speed <= 0) return '';
      const seconds = Math.max(1, Math.round(value / speed));
      if (seconds < 60) return 'about ' + seconds + 's';
      const minutes = Math.floor(seconds / 60);
      const rest = seconds % 60;
      return 'about ' + minutes + 'm' + (rest ? ' ' + rest + 's' : '');
    }
    function formatUpdateDownloadMeta(bytes, lastSpeedBps) {
      const size = formatUpdateSize(bytes);
      if (!size) return '';
      const speed = Number(lastSpeedBps) > 0 ? Number(lastSpeedBps) : DEFAULT_UPDATE_SPEED_BPS;
      const eta = formatUpdateEta(bytes, speed);
      const speedText = formatUpdateSpeed(speed);
      return size + (eta && speedText ? ' · ' + eta + ' at ' + speedText : '');
    }

    if (btnCheckUpdate) {
      btnCheckUpdate.addEventListener('click', () => {
        // A manual update opens the published installer; nothing can be installed
        // in place on these platforms.
        if (btnCheckUpdate.dataset.action === 'download') {
          const downloadUrl = btnCheckUpdate.dataset.downloadUrl;
          const downloadName = btnCheckUpdate.dataset.downloadName || 'installer';
          const progressWrap = document.getElementById('update-card-progress');
          const progressBar = document.getElementById('update-progress-bar-inner');
          const progressPercent = document.getElementById('update-progress-percent');
          const progressStatus = document.getElementById('update-progress-status');

          // Download inside Napture. Handing the URL to the system browser
          // fails silently when the machine has no default browser configured.
          if (btnCheckUpdate.dataset.downloadPackage === '1' && window.naptureAPI && window.naptureAPI.downloadUpdatePackage) {
            btnCheckUpdate.disabled = true;
            if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Downloading...';
            if (progressWrap) progressWrap.style.display = 'block';
            if (progressBar) progressBar.style.width = '0%';
            if (progressPercent) progressPercent.textContent = '0%';
            if (progressStatus) progressStatus.textContent = 'Downloading ' + downloadName + '...';
            if (updateCardStatus) {
              updateCardStatus.innerHTML = '<span class="update-status-badge info">Downloading ' + downloadName + '...</span>';
            }

            let unsubscribe = null;
            if (window.naptureAPI.onUpdateDownloadProgress) {
              unsubscribe = window.naptureAPI.onUpdateDownloadProgress((data) => {
                const percent = data && Number.isFinite(data.percent) ? data.percent : 0;
                if (progressBar) progressBar.style.width = percent + '%';
                if (progressPercent) progressPercent.textContent = percent + '%';
                const resumedFrom = data && Number(data.resumedFromBytes) > 0 ? Number(data.resumedFromBytes) : 0;
                if (progressStatus && resumedFrom > 0) {
                  progressStatus.textContent = 'Resuming from ' + formatUpdateSize(resumedFrom) + ' already downloaded...';
                }
              });
            }
            const stopProgress = () => {
              if (typeof unsubscribe === 'function') unsubscribe();
              unsubscribe = null;
            };

            window.naptureAPI.downloadUpdatePackage().then((res) => {
              stopProgress();
              btnCheckUpdate.disabled = false;
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Download Again';
              if (progressBar) progressBar.style.width = '100%';
              if (progressPercent) progressPercent.textContent = '100%';
              if (progressStatus) progressStatus.textContent = 'Download complete';
              if (updateCardStatus) {
                updateCardStatus.innerHTML = '<span class="update-status-badge success">Downloaded ' + ((res && res.file_name) || downloadName) + '. Open it from your Downloads folder to upgrade.</span>';
              }
            }).catch((err) => {
              stopProgress();
              if (progressWrap) progressWrap.style.display = 'none';
              btnCheckUpdate.disabled = false;
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Retry Download';
              if (updateCardStatus) {
                updateCardStatus.innerHTML = '<span class="update-status-badge error">Download failed: ' + ((err && err.message) || 'unknown error') + '</span>';
              }
            });
            return;
          }

          // Fallback for builds whose preload predates downloadUpdatePackage.
          if (downloadUrl && window.naptureAPI && window.naptureAPI.openExternal) {
            window.naptureAPI.openExternal(downloadUrl);
          }
          return;
        }

        // If an update is already ready, download, install and restart in one go.
        if (btnCheckUpdate.dataset.action === 'install') {
          const progressWrap = document.getElementById('update-card-progress');
          const progressBar = document.getElementById('update-progress-bar-inner');
          const progressPercent = document.getElementById('update-progress-percent');
          const progressStatus = document.getElementById('update-progress-status');

          btnCheckUpdate.disabled = true;
          if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Installing...';
          if (updateCardStatus) updateCardStatus.innerHTML = '<span class="update-status-badge info">Downloading the update package...</span>';
          if (progressWrap) progressWrap.style.display = 'block';
          if (progressBar) progressBar.style.width = '0%';
          if (progressPercent) progressPercent.textContent = '0%';
          if (progressStatus) progressStatus.textContent = 'Downloading update package...';

          let unsubscribe = null;
          const stopProgress = () => {
            if (typeof unsubscribe === 'function') unsubscribe();
            unsubscribe = null;
          };
          if (window.naptureAPI.onUpdateDownloadProgress) {
            unsubscribe = window.naptureAPI.onUpdateDownloadProgress((data) => {
              if (!data) return;
              const percent = Number.isFinite(data.percent) ? data.percent : 0;
              if (progressBar) progressBar.style.width = percent + '%';
              if (progressPercent) progressPercent.textContent = percent + '%';
              const resumedFrom = Number(data.resumedFromBytes) > 0 ? Number(data.resumedFromBytes) : 0;
              if (resumedFrom > 0) {
                if (progressStatus) progressStatus.textContent = 'Resuming from ' + formatUpdateSize(resumedFrom) + ' already downloaded...';
              } else if (progressStatus && data.status) {
                progressStatus.textContent = data.status;
              }
            });
          }

          if (window.naptureAPI && window.naptureAPI.installUpdate) {
            window.naptureAPI.installUpdate().then((result) => {
              // The dev console's simulated installer ends without a restart.
              if (result && result.simulated) {
                stopProgress();
                if (progressWrap) progressWrap.style.display = 'none';
                if (updateCardStatus) {
                  updateCardStatus.innerHTML = '<span class="update-status-badge success">Simulated update finished. Nothing was changed.</span>';
                }
                btnCheckUpdate.disabled = false;
                if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Install and Update';
                return;
              }
              if (!result || !result.cancelled) return;
              stopProgress();
              if (progressWrap) progressWrap.style.display = 'none';
              if (updateCardStatus) {
                updateCardStatus.innerHTML = '<span class="update-status-badge info">Update cancelled. Nothing was changed. The download will resume next time.</span>';
              }
              btnCheckUpdate.disabled = false;
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Install and Update';
            }).catch(err => {
              stopProgress();
              if (progressWrap) progressWrap.style.display = 'none';
              if (updateCardStatus) updateCardStatus.innerHTML = '<span class="update-status-badge error">Update failed: ' + formatUpdateError(err) + '</span>';
              btnCheckUpdate.disabled = false;
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Retry Install';
            });
          } else {
            stopProgress();
          }
          return;
        }

        btnCheckUpdate.classList.add('checking');
        btnCheckUpdate.disabled = true;
        if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Checking...';
        if (updateCardStatus) updateCardStatus.textContent = 'Contacting update server...';
        if (updateCardNotes) updateCardNotes.style.display = 'none';
        const checkProgress = document.getElementById('update-card-progress');
        if (checkProgress) checkProgress.style.display = 'none';

        if (window.naptureAPI && window.naptureAPI.checkForUpdates) {
          window.naptureAPI.checkForUpdates().then((res) => {
            btnCheckUpdate.classList.remove('checking');
            btnCheckUpdate.disabled = false;
            
            if (res.updateAvailable && res.manual) {
              const manualUrl = res.installer_url || res.release_url;
              if (manualUrl) {
                btnCheckUpdate.dataset.action = 'download';
                btnCheckUpdate.dataset.downloadUrl = manualUrl;
                btnCheckUpdate.dataset.downloadName = res.installer_name || '';
                btnCheckUpdate.dataset.downloadPackage = res.installer_url ? '1' : '0';
              } else {
                delete btnCheckUpdate.dataset.action;
                delete btnCheckUpdate.dataset.downloadUrl;
                delete btnCheckUpdate.dataset.downloadName;
                delete btnCheckUpdate.dataset.downloadPackage;
              }
              btnCheckUpdate.classList.remove('btn-success');
              btnCheckUpdate.classList.add('btn-primary');
              if (btnCheckUpdateText) {
                btnCheckUpdateText.textContent = res.installer_url ? 'Download' : 'Open Releases';
              }
              if (updateCardStatus) {
                const meta = formatUpdateDownloadMeta(res.installer_size || res.download_size, res.last_download_speed_bps);
                updateCardStatus.innerHTML = res.installer_url
                  ? '<span class="update-status-badge info">Version ' + res.version + ' is available' + (meta ? ' (' + meta + ')' : '') + '. Download the ' + res.installer_name + ' installer and run it to upgrade.</span>'
                  : '<span class="update-status-badge info">Version ' + res.version + ' is available, but this release has no package for your system. Check the release page for other platforms.</span>';
              }
            } else if (res.updateAvailable) {
              btnCheckUpdate.dataset.action = 'install';
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Install and Update';
              btnCheckUpdate.classList.remove('btn-primary');
              btnCheckUpdate.classList.add('btn-success');
              if (updateCardStatus) {
                const meta = formatUpdateDownloadMeta(res.download_size || res.installer_size, res.last_download_speed_bps);
                updateCardStatus.innerHTML = '<span class="update-status-badge success">Version ' + res.version + ' is ready' + (meta ? ' (' + meta + ')' : '') + '. Napture will restart and reopen your tabs.</span>';
              }
              if (updateCardNotes) {
                updateCardNotes.style.display = 'block';
                updateCardNotes.innerHTML = '<strong>Release Notes:</strong>' + renderUpdateNotes(res.release_notes);
              }
            } else if (res.error) {
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Check Again';
              if (updateCardStatus) updateCardStatus.innerHTML = '<span class="update-status-badge error">Unable to check: ' + res.error + '</span>';
            } else {
              delete btnCheckUpdate.dataset.action;
              btnCheckUpdate.classList.remove('btn-success');
              btnCheckUpdate.classList.add('btn-primary');
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Check for Updates';
              if (updateCardStatus) updateCardStatus.innerHTML = '<span class="update-status-badge success">Napture is up to date</span>';
            }
          }).catch(err => {
            btnCheckUpdate.classList.remove('checking');
            btnCheckUpdate.disabled = false;
            if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Check Again';
            if (updateCardStatus) updateCardStatus.innerHTML = '<span class="update-status-badge error">Failed to check for updates</span>';
          });
        } else {
          btnCheckUpdate.classList.remove('checking');
          btnCheckUpdate.disabled = false;
          if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Check for Updates';
          if (updateCardStatus) updateCardStatus.textContent = 'Updater API not available in this environment.';
        }
      });
    }

    // Modal dialog handling
    const modalClear = document.getElementById('modal-clear');
    const btnOpenClear = document.getElementById('btn-open-clear');
    const btnCloseModal = document.getElementById('btn-close-modal');
    const btnConfirmClear = document.getElementById('btn-confirm-clear');

    if (btnOpenClear && modalClear) {
      btnOpenClear.addEventListener('click', () => { modalClear.style.display = 'flex'; });
    }
    if (btnCloseModal && modalClear) {
      btnCloseModal.addEventListener('click', () => { modalClear.style.display = 'none'; });
    }
    if (btnConfirmClear && modalClear) {
      btnConfirmClear.addEventListener('click', () => {
        const options = {
          history: document.getElementById('chk-history').checked,
          cookies: document.getElementById('chk-cookies').checked,
          cache: document.getElementById('chk-cache').checked,
          downloads: document.getElementById('chk-downloads').checked
        };
        btnConfirmClear.textContent = 'Clearing...';
        btnConfirmClear.disabled = true;
        if (window.naptureAPI && window.naptureAPI.clearBrowsingData) {
          window.naptureAPI.clearBrowsingData(options).then(() => {
            modalClear.style.display = 'none';
            btnConfirmClear.textContent = 'Clear Data';
            btnConfirmClear.disabled = false;
            showToast('Selected browsing records cleared.');
          });
        }
      });
    }

    // --- Panel layout presets ---
    const layoutPresetSelect = document.getElementById('panel-layout-preset');
    if (layoutPresetSelect) {
      layoutPresetSelect.addEventListener('change', async () => {
        const preset = LAYOUT_PRESETS.find((candidate) => candidate.id === layoutPresetSelect.value);
        if (!preset) return;
        layoutPresetSelect.disabled = true;
        try {
          await persistSetting('panelLayout', JSON.stringify(preset.layout));
          showToast(preset.name + ' layout applied');
        } catch (error) {
          showToast('Could not apply the panel layout');
        } finally {
          layoutPresetSelect.disabled = false;
          layoutPresetSelect.value = '';
        }
      });
    }

    // --- Saved panel layouts ---
    let savedPanelLayouts = SAVED_PANEL_LAYOUTS.slice();
    const savedLayoutsList = document.getElementById('custom-layouts-list');
    const saveLayoutBtn = document.getElementById('btn-save-custom-layout');
    const layoutNameInput = document.getElementById('custom-layout-name');

    function renderSavedLayouts() {
      if (!savedLayoutsList) return;
      if (!savedPanelLayouts.length) {
        savedLayoutsList.innerHTML = '<div class="card-row"><div class="row-info"><div class="row-desc">No saved layouts yet. Arrange the panels in the browser, then save the layout here.</div></div></div>';
        return;
      }
      savedLayoutsList.innerHTML = savedPanelLayouts.map((entry) => (
        '<div class="card-row" data-saved-layout-id="' + escapeHtml(entry.id) + '">' +
          '<div class="row-info"><div class="row-label custom-layout-name">' + escapeHtml(entry.name) + '</div></div>' +
          '<div class="custom-layout-actions">' +
            '<button type="button" class="btn" data-apply-saved-layout="' + escapeHtml(entry.id) + '">Apply</button>' +
            '<button type="button" class="btn btn-danger" data-delete-saved-layout="' + escapeHtml(entry.id) + '">Delete</button>' +
          '</div>' +
        '</div>'
      )).join('');
    }

    // The panel editor persists every change, so reading the setting at save
    // time captures the layout as the user last left it, even if Settings was
    // already open while they arranged it.
    async function readLivePanelLayout() {
      try {
        if (window.naptureAPI && window.naptureAPI.getSettings) {
          const all = await window.naptureAPI.getSettings();
          let parsed = all && all.panelLayout;
          if (typeof parsed === 'string') parsed = JSON.parse(parsed);
          if (parsed && typeof parsed === 'object' && Array.isArray(parsed.panels) && parsed.panels.length) return parsed;
        }
      } catch (error) {}
      return CURRENT_PANEL_LAYOUT;
    }

    function persistSavedLayouts() {
      return persistSetting('customPanelLayouts', JSON.stringify(savedPanelLayouts));
    }

    async function saveCurrentLayout() {
      const name = (layoutNameInput && layoutNameInput.value.trim()) || ('Layout ' + (savedPanelLayouts.length + 1));
      const layout = await readLivePanelLayout();
      if (!layout || !Array.isArray(layout.panels)) {
        showToast('No panel layout to save yet');
        return;
      }
      const copy = JSON.parse(JSON.stringify(layout));
      const existing = savedPanelLayouts.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        savedPanelLayouts = savedPanelLayouts.map((entry) => (
          entry.id === existing.id ? { id: entry.id, name: name, layout: copy } : entry
        ));
      } else {
        savedPanelLayouts = savedPanelLayouts.concat([{ id: 'layout-' + Date.now().toString(36), name: name, layout: copy }]);
      }
      if (saveLayoutBtn) saveLayoutBtn.disabled = true;
      try {
        await persistSavedLayouts();
        if (layoutNameInput) layoutNameInput.value = '';
        renderSavedLayouts();
        showToast(existing ? 'Saved layout updated' : 'Layout saved');
      } catch (error) {
        showToast('Could not save the layout');
      } finally {
        if (saveLayoutBtn) saveLayoutBtn.disabled = false;
      }
    }

    async function applySavedLayout(id) {
      const entry = savedPanelLayouts.find((candidate) => candidate.id === id);
      if (!entry) return;
      try {
        await persistSetting('panelLayout', JSON.stringify(entry.layout));
        showToast(entry.name + ' layout applied');
      } catch (error) {
        showToast('Could not apply the saved layout');
      }
    }

    async function deleteSavedLayout(id) {
      const entry = savedPanelLayouts.find((candidate) => candidate.id === id);
      if (!entry) return;
      savedPanelLayouts = savedPanelLayouts.filter((candidate) => candidate.id !== id);
      try {
        await persistSavedLayouts();
        renderSavedLayouts();
        showToast('Deleted ' + entry.name);
      } catch (error) {
        showToast('Could not delete the saved layout');
      }
    }

    if (saveLayoutBtn) saveLayoutBtn.addEventListener('click', saveCurrentLayout);
    if (layoutNameInput) {
      layoutNameInput.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        saveCurrentLayout();
      });
    }
    if (savedLayoutsList) {
      savedLayoutsList.addEventListener('click', (event) => {
        const applyBtn = event.target.closest('[data-apply-saved-layout]');
        if (applyBtn) { applySavedLayout(applyBtn.dataset.applySavedLayout); return; }
        const deleteBtn = event.target.closest('[data-delete-saved-layout]');
        if (deleteBtn) deleteSavedLayout(deleteBtn.dataset.deleteSavedLayout);
      });
    }
    renderSavedLayouts();

    // --- Toolbar Customizer Visual Builder Controller ---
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
        if (!validTypes.has(type)) type = 'system';
        if (type === 'spacer') type = 'margin';

        if (type === 'system' || knownSystemIds.has(id)) {
          if (seenIds.has(id)) continue;
          seenIds.add(id);
        } else {
          if (seenIds.has(id)) {
            id = type + '-' + Date.now() + '-' + Math.random().toString(36).substr(2, 5);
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

        if (type === 'link' && url) cleanItem.url = String(url).trim();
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
          sanitized.splice(Math.min(sanitized.length, 5), 0, addressItem);
        } else {
          sanitized.push(addressItem);
        }
      }

      return sanitized;
    }

    const AVAILABLE_TRAY_ITEMS = [
      { id: 'back-btn', type: 'system', name: 'Back', desc: 'Navigate backward', category: 'Navigation', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><polyline points="15 18 9 12 15 6"></polyline></svg>' },
      { id: 'forward-btn', type: 'system', name: 'Forward', desc: 'Navigate forward', category: 'Navigation', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><polyline points="9 18 15 12 9 6"></polyline></svg>' },
      { id: 'reload-btn', type: 'system', name: 'Reload', desc: 'Refresh active page', category: 'Navigation', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"></path></svg>' },
      { id: 'home-btn', type: 'system', name: 'Home', desc: 'Open home page', category: 'Navigation', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>' },
      { id: 'downloads-btn', type: 'system', name: 'Downloads', desc: 'Recent downloads popup', category: 'Tools', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>' },
      { id: 'history-btn', type: 'system', name: 'History', desc: 'Browsing history popup', category: 'Tools', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>' },
      { id: 'newtab-btn', type: 'system', name: 'New Tab', desc: 'Open new browsing tab', category: 'Tools', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>' },
      { id: 'address-container', type: 'system', name: 'Address Bar & Search', desc: 'URL and search bar', category: 'Address', isAddressBar: true, icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>' },
      { id: 'template-margin', type: 'margin', name: 'Flexible Space', desc: 'Expanding spacer block', category: 'Layout', isMultiple: true, icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline><polyline points="12 19 5 12 12 5"></polyline></svg>' },
      { id: 'template-separator', type: 'separator', name: 'Fixed Separator', desc: 'Divider line gap', category: 'Layout', isMultiple: true, icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><line x1="12" y1="4" x2="12" y2="20"></line></svg>' },
      { id: 'template-link', type: 'link', name: 'Custom Link', desc: 'Web shortcut button', category: 'Custom', isMultiple: true, isCustomLink: true, icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>' }
    ];

    let extensionDescriptors = [];

    function extensionIconHtml(ext) {
      if (ext && ext.iconDataUrl) {
        return '<img src="' + String(ext.iconDataUrl).replace(/"/g, '&quot;') + '" alt="">';
      }
      return '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><path d="M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v4h1.5a2.5 2.5 0 0 1 0 5H2v4a2 2 0 0 0 2 2h4v-1.5a2.5 2.5 0 0 1 5 0V22h4a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5z"></path></svg>';
    }

    function getAvailableTrayItems() {
      const extensionItems = extensionDescriptors.filter(ext => ext.hasAction).map(ext => ({
        id: 'ext:' + ext.id,
        type: 'extension',
        extensionId: ext.id,
        name: ext.name,
        desc: 'Extension action button',
        isMultiple: false,
        icon: extensionIconHtml(ext)
      }));
      return AVAILABLE_TRAY_ITEMS.concat(extensionItems);
    }

    let currentToolbarLayout = [];
    try {
      const raw = ${JSON.stringify(settings.toolbarLayout || '')};
      const parsed = raw ? JSON.parse(raw) : DEFAULT_TOOLBAR_LAYOUT;
      currentToolbarLayout = validateToolbarLayout(parsed);
    } catch (e) {
      currentToolbarLayout = JSON.parse(JSON.stringify(DEFAULT_TOOLBAR_LAYOUT));
    }

    let workingToolbarLayout = JSON.parse(JSON.stringify(currentToolbarLayout));
    let draggedSlotIdx = null;
    let draggedTrayItem = null;

    const btnOpenToolbarCustomizer = document.getElementById('btn-customize-toolbar');
    const modalToolbarCustomizer = document.getElementById('modal-toolbar-customizer');
    const btnCloseToolbarModal = document.getElementById('btn-close-toolbar-modal');
    const btnSaveToolbarModal = document.getElementById('btn-save-toolbar-modal');
    const btnResetToolbarDefaults = document.getElementById('btn-reset-toolbar-defaults');
    const tabToolbarVisual = document.getElementById('tab-toolbar-visual');
    const tabToolbarCode = document.getElementById('tab-toolbar-code');
    const toolbarVisualView = document.getElementById('toolbar-visual-view');
    const toolbarCodeView = document.getElementById('toolbar-code-view');
    const toolbarCodeEditor = document.getElementById('toolbar-code-editor');
    const toolbarItemsList = document.getElementById('toolbar-items-list');
    const toolbarAvailableTray = document.getElementById('toolbar-available-tray');
    const toolbarLivePreview = document.getElementById('toolbar-live-preview');
    const activeToolbarCountBadge = document.getElementById('active-toolbar-count-badge');
    const customizerContextMenu = document.getElementById('customizer-context-menu');

    function getItemIconSvg(item) {
      if (item.type === 'extension') {
        const ext = extensionDescriptors.find(e => e.id === item.extensionId);
        return extensionIconHtml(ext);
      }
      if (item.type === 'link') {
        return '<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>';
      }
      if (item.type === 'folder') {
        return '<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>';
      }
      if (item.type === 'margin' || item.type === 'spacer') {
        return '<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline><polyline points="12 19 5 12 12 5"></polyline></svg>';
      }
      if (item.type === 'separator') {
        return '<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><line x1="12" y1="4" x2="12" y2="20"></line></svg>';
      }
      const trayDef = AVAILABLE_TRAY_ITEMS.find(t => t.id === item.id);
      if (trayDef) return trayDef.icon;
      return '<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="8"></circle></svg>';
    }

    function hideCustomizerContextMenu() {
      if (customizerContextMenu) customizerContextMenu.classList.add('hidden');
    }

    document.addEventListener('click', (e) => {
      if (!e.target.closest('#customizer-context-menu')) {
        hideCustomizerContextMenu();
      }
    });

    function showSlotContextMenu(e, item, idx) {
      if (!customizerContextMenu) return;
      e.preventDefault();
      e.stopPropagation();

      customizerContextMenu.innerHTML = '';

      if (idx > 0) {
        const moveLeftBtn = document.createElement('button');
        moveLeftBtn.className = 'customizer-context-item';
        moveLeftBtn.innerHTML = '<span>&larr; Move Left</span>';
        moveLeftBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          const temp = workingToolbarLayout[idx - 1];
          workingToolbarLayout[idx - 1] = workingToolbarLayout[idx];
          workingToolbarLayout[idx] = temp;
          renderToolbarCustomizer();
        });
        customizerContextMenu.appendChild(moveLeftBtn);
      }

      if (idx < workingToolbarLayout.length - 1) {
        const moveRightBtn = document.createElement('button');
        moveRightBtn.className = 'customizer-context-item';
        moveRightBtn.innerHTML = '<span>&rarr; Move Right</span>';
        moveRightBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          const temp = workingToolbarLayout[idx + 1];
          workingToolbarLayout[idx + 1] = workingToolbarLayout[idx];
          workingToolbarLayout[idx] = temp;
          renderToolbarCustomizer();
        });
        customizerContextMenu.appendChild(moveRightBtn);
      }

      if (item.type === 'link') {
        const editBtn = document.createElement('button');
        editBtn.className = 'customizer-context-item';
        editBtn.innerHTML = '<span>&#9998; Edit Link...</span>';
        editBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          const newName = prompt('Enter link title:', item.name || '');
          if (newName === null) return;
          const newUrl = prompt('Enter link URL:', item.url || 'https://');
          if (newUrl === null) return;
          item.name = newName.trim() || 'Link';
          item.url = newUrl.trim() || 'https://';
          renderToolbarCustomizer();
        });
        customizerContextMenu.appendChild(editBtn);
      }

      if (item.type === 'folder') {
        const renameBtn = document.createElement('button');
        renameBtn.className = 'customizer-context-item';
        renameBtn.innerHTML = '<span>&#9998; Rename Folder...</span>';
        renameBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          const newName = prompt('Enter folder name:', item.name || 'Folder');
          if (newName && newName.trim()) {
            item.name = newName.trim();
            renderToolbarCustomizer();
          }
        });
        customizerContextMenu.appendChild(renameBtn);
      }

      if (item.type === 'margin' || item.type === 'separator' || item.type === 'link') {
        const dupBtn = document.createElement('button');
        dupBtn.className = 'customizer-context-item';
        dupBtn.innerHTML = '<span>&#43; Duplicate</span>';
        dupBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          const copy = JSON.parse(JSON.stringify(item));
          copy.id = item.type + '-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4);
          workingToolbarLayout.splice(idx + 1, 0, copy);
          renderToolbarCustomizer();
        });
        customizerContextMenu.appendChild(dupBtn);
      }

      if (item.id !== 'address-container') {
        const removeBtn = document.createElement('button');
        removeBtn.className = 'customizer-context-item danger';
        removeBtn.innerHTML = '<span>&times; Remove from Toolbar</span>';
        removeBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          workingToolbarLayout.splice(idx, 1);
          renderToolbarCustomizer();
        });
        customizerContextMenu.appendChild(removeBtn);
      }

      const resetBtn = document.createElement('button');
      resetBtn.className = 'customizer-context-item';
      resetBtn.innerHTML = '<span>Reset to Defaults</span>';
      resetBtn.addEventListener('click', () => {
        hideCustomizerContextMenu();
        workingToolbarLayout = JSON.parse(JSON.stringify(DEFAULT_TOOLBAR_LAYOUT));
        renderToolbarCustomizer();
        showToast('Reset to default toolbar items');
      });
      customizerContextMenu.appendChild(resetBtn);

      const modalRect = modalToolbarCustomizer.getBoundingClientRect();
      customizerContextMenu.classList.remove('hidden');
      customizerContextMenu.style.left = '0px';
      customizerContextMenu.style.top = '0px';
      const menuWidth = customizerContextMenu.offsetWidth || 190;
      const menuHeight = customizerContextMenu.offsetHeight || 160;
      const x = Math.max(modalRect.left + 8, Math.min(e.clientX, modalRect.right - menuWidth - 8));
      const y = Math.max(modalRect.top + 8, Math.min(e.clientY, modalRect.bottom - menuHeight - 8));
      customizerContextMenu.style.left = x + 'px';
      customizerContextMenu.style.top = y + 'px';
    }

    function clearSlotDropIndicators() {
      if (!toolbarItemsList) return;
      toolbarItemsList.querySelectorAll('.toolbar-slot-card').forEach(c => {
        c.classList.remove('drop-before', 'drop-after');
      });
    }

    function renderToolbarLivePreview() {
      if (!toolbarLivePreview) return;
      toolbarLivePreview.innerHTML = '';

      const brand = document.createElement('div');
      brand.className = 'preview-brand';
      brand.innerHTML = '<span style="color:var(--accent);">N</span><span>Napture</span>';
      toolbarLivePreview.appendChild(brand);

      workingToolbarLayout.forEach(item => {
        if (item.enabled === false) return;
        const el = document.createElement('div');
        el.className = 'preview-item';

        if (item.id === 'address-container') {
          el.classList.add('preview-address');
          el.innerHTML = '<svg viewBox="0 0 24 24" width="11" height="11" stroke="currentColor" stroke-width="2.5" fill="none"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Search or type URL...</span>';
        } else if (item.type === 'margin' || item.type === 'spacer') {
          el.classList.add('preview-spacer');
          el.textContent = 'Flexible Space';
        } else if (item.type === 'separator') {
          el.classList.add('preview-separator');
        } else if (item.type === 'link') {
          el.innerHTML = '<svg viewBox="0 0 24 24" width="11" height="11" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg><span>' + escapeHtml(item.name || 'Link') + '</span>';
        } else if (item.type === 'folder') {
          el.innerHTML = '<svg viewBox="0 0 24 24" width="11" height="11" stroke="currentColor" stroke-width="2" fill="none"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg><span>' + escapeHtml(item.name || 'Folder') + '</span>';
        } else {
          el.classList.add('preview-btn');
          el.innerHTML = getItemIconSvg(item);
          el.title = item.name || item.id;
        }

        toolbarLivePreview.appendChild(el);
      });
    }

    function renderActiveToolbarSlots() {
      if (!toolbarItemsList) return;
      toolbarItemsList.innerHTML = '';

      if (activeToolbarCountBadge) {
        activeToolbarCountBadge.textContent = workingToolbarLayout.length + (workingToolbarLayout.length === 1 ? ' item' : ' items');
      }

      workingToolbarLayout.forEach((item, idx) => {
        const card = document.createElement('div');
        card.className = 'toolbar-slot-card';
        if (item.id === 'address-container') card.classList.add('is-address');
        card.setAttribute('draggable', 'true');
        card.dataset.index = idx;
        card.dataset.id = item.id;

        // Grip handle
        const grip = document.createElement('div');
        grip.className = 'slot-drag-handle';
        grip.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none"><circle cx="9" cy="5" r="1"></circle><circle cx="9" cy="12" r="1"></circle><circle cx="9" cy="19" r="1"></circle><circle cx="15" cy="5" r="1"></circle><circle cx="15" cy="12" r="1"></circle><circle cx="15" cy="19" r="1"></circle></svg>';
        card.appendChild(grip);

        // Icon
        const iconWrap = document.createElement('div');
        iconWrap.className = 'slot-icon';
        iconWrap.innerHTML = getItemIconSvg(item);
        card.appendChild(iconWrap);

        // Name
        const nameEl = document.createElement('span');
        nameEl.className = 'slot-name';
        nameEl.textContent = item.name || item.id;
        if (item.url) nameEl.title = item.url;
        card.appendChild(nameEl);

        // Type badge
        const badge = document.createElement('span');
        badge.className = 'slot-type-badge';
        badge.textContent = item.type || 'system';
        card.appendChild(badge);

        // Actions wrapper
        const actions = document.createElement('div');
        actions.className = 'slot-actions';

        // Move Left button
        const leftBtn = document.createElement('button');
        leftBtn.className = 'slot-btn';
        leftBtn.innerHTML = '&larr;';
        leftBtn.title = 'Move Left';
        leftBtn.disabled = idx === 0;
        leftBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (idx > 0) {
            const temp = workingToolbarLayout[idx - 1];
            workingToolbarLayout[idx - 1] = workingToolbarLayout[idx];
            workingToolbarLayout[idx] = temp;
            renderToolbarCustomizer();
          }
        });
        actions.appendChild(leftBtn);

        // Move Right button
        const rightBtn = document.createElement('button');
        rightBtn.className = 'slot-btn';
        rightBtn.innerHTML = '&rarr;';
        rightBtn.title = 'Move Right';
        rightBtn.disabled = idx === workingToolbarLayout.length - 1;
        rightBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (idx < workingToolbarLayout.length - 1) {
            const temp = workingToolbarLayout[idx + 1];
            workingToolbarLayout[idx + 1] = workingToolbarLayout[idx];
            workingToolbarLayout[idx] = temp;
            renderToolbarCustomizer();
          }
        });
        actions.appendChild(rightBtn);

        // Edit link button
        if (item.type === 'link') {
          const editBtn = document.createElement('button');
          editBtn.className = 'slot-btn';
          editBtn.innerHTML = '&#9998;';
          editBtn.title = 'Edit Link Title and URL';
          editBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const newName = prompt('Enter link title:', item.name || '');
            if (newName === null) return;
            const newUrl = prompt('Enter link URL:', item.url || 'https://');
            if (newUrl === null) return;
            item.name = newName.trim() || 'Link';
            item.url = newUrl.trim() || 'https://';
            renderToolbarCustomizer();
          });
          actions.appendChild(editBtn);
        }

        // Rename folder button
        if (item.type === 'folder') {
          const editFolderBtn = document.createElement('button');
          editFolderBtn.className = 'slot-btn';
          editFolderBtn.innerHTML = '&#9998;';
          editFolderBtn.title = 'Rename Folder';
          editFolderBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const newName = prompt('Enter folder name:', item.name || 'Folder');
            if (newName && newName.trim()) {
              item.name = newName.trim();
              renderToolbarCustomizer();
            }
          });
          actions.appendChild(editFolderBtn);
        }

        // Remove button (address container cannot be removed)
        if (item.id !== 'address-container') {
          const removeBtn = document.createElement('button');
          removeBtn.className = 'slot-btn remove-btn';
          removeBtn.innerHTML = '&times;';
          removeBtn.title = 'Remove from Toolbar';
          removeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            workingToolbarLayout.splice(idx, 1);
            renderToolbarCustomizer();
          });
          actions.appendChild(removeBtn);
        }

        card.appendChild(actions);

        // Drag & Drop events on slot card
        card.addEventListener('dragstart', (e) => {
          draggedSlotIdx = idx;
          draggedTrayItem = null;
          card.classList.add('dragging');
          e.dataTransfer.setData('text/plain', String(idx));
          e.dataTransfer.effectAllowed = 'move';
        });

        card.addEventListener('dragend', () => {
          card.classList.remove('dragging');
          clearSlotDropIndicators();
          draggedSlotIdx = null;
        });

        card.addEventListener('dragover', (e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const rect = card.getBoundingClientRect();
          const isLeft = (e.clientX - rect.left) < (rect.width / 2);
          const needsBefore = isLeft && !card.classList.contains('drop-before');
          const needsAfter = !isLeft && !card.classList.contains('drop-after');
          if (needsBefore || needsAfter) {
            clearSlotDropIndicators();
            if (isLeft) card.classList.add('drop-before');
            else card.classList.add('drop-after');
          }
        });

        card.addEventListener('dragleave', () => {
          card.classList.remove('drop-before', 'drop-after');
        });

        card.addEventListener('drop', (e) => {
          e.preventDefault();
          e.stopPropagation();
          clearSlotDropIndicators();

          const rect = card.getBoundingClientRect();
          const isLeft = (e.clientX - rect.left) < (rect.width / 2);

          if (draggedSlotIdx !== null) {
            if (draggedSlotIdx === idx) return;
            const movedItem = workingToolbarLayout.splice(draggedSlotIdx, 1)[0];
            let insertIdx = idx;
            if (draggedSlotIdx < idx) {
              insertIdx = isLeft ? idx - 1 : idx;
            } else {
              insertIdx = isLeft ? idx : idx + 1;
            }
            workingToolbarLayout.splice(Math.max(0, insertIdx), 0, movedItem);
          } else if (draggedTrayItem !== null) {
            let newItem = null;
            if (draggedTrayItem.isCustomLink) {
              const title = prompt('Enter custom link title (e.g. GitHub):');
              if (!title) return;
              let url = prompt('Enter website URL:', 'https://');
              if (!url) return;
              const lUrl = url.toLowerCase();
              if (!lUrl.startsWith('http://') && !lUrl.startsWith('https://') && !lUrl.startsWith('napture://') && !lUrl.startsWith('file://')) {
                url = 'https://' + url;
              }
              newItem = { id: 'link-' + Date.now(), type: 'link', name: title.trim(), url: url.trim(), enabled: true };
            } else if (draggedTrayItem.type === 'margin') {
              newItem = { id: 'margin-' + Date.now(), type: 'margin', name: 'Flexible Space', enabled: true };
            } else if (draggedTrayItem.type === 'separator') {
              newItem = { id: 'sep-' + Date.now(), type: 'separator', name: 'Fixed Separator', enabled: true };
            } else if (draggedTrayItem.type === 'extension') {
              newItem = { id: draggedTrayItem.id, type: 'extension', extensionId: draggedTrayItem.extensionId, name: draggedTrayItem.name, enabled: true };
            } else {
              newItem = { id: draggedTrayItem.id, type: 'system', name: draggedTrayItem.name, enabled: true };
            }

            if (newItem) {
              const insertIdx = isLeft ? idx : idx + 1;
              workingToolbarLayout.splice(insertIdx, 0, newItem);
            }
          }

          renderToolbarCustomizer();
        });

        // Context Menu
        card.addEventListener('contextmenu', (e) => {
          showSlotContextMenu(e, item, idx);
        });

        toolbarItemsList.appendChild(card);
      });
    }

    function renderAvailableTray() {
      if (!toolbarAvailableTray) return;
      toolbarAvailableTray.innerHTML = '';

      getAvailableTrayItems().forEach(trayItem => {
        const card = document.createElement('div');
        card.className = 'tray-card';

        // Check if single-instance item is already in toolbar
        const isSingleInstance = !trayItem.isMultiple;
        const isAlreadyInUse = isSingleInstance && workingToolbarLayout.some(i => i.id === trayItem.id);

        if (isAlreadyInUse) {
          card.classList.add('in-use');
        } else {
          card.setAttribute('draggable', 'true');
          card.addEventListener('dragstart', (e) => {
            draggedTrayItem = trayItem;
            draggedSlotIdx = null;
            card.classList.add('dragging');
            e.dataTransfer.setData('text/plain', trayItem.id);
            e.dataTransfer.effectAllowed = 'copy';
          });
          card.addEventListener('dragend', () => {
            card.classList.remove('dragging');
            draggedTrayItem = null;
          });
        }

        const left = document.createElement('div');
        left.className = 'tray-card-left';

        const icon = document.createElement('div');
        icon.className = 'tray-card-icon';
        icon.innerHTML = trayItem.icon;
        left.appendChild(icon);

        const info = document.createElement('div');
        info.className = 'tray-card-info';

        const title = document.createElement('div');
        title.className = 'tray-card-title';
        title.textContent = trayItem.name;
        info.appendChild(title);

        const desc = document.createElement('div');
        desc.className = 'tray-card-desc';
        desc.textContent = trayItem.desc;
        info.appendChild(desc);

        left.appendChild(info);
        card.appendChild(left);

        if (isAlreadyInUse) {
          const badge = document.createElement('div');
          badge.className = 'tray-status-badge';
          badge.textContent = 'In Toolbar';
          card.appendChild(badge);
        } else {
          const addBtn = document.createElement('button');
          addBtn.className = 'tray-add-btn';
          addBtn.innerHTML = '+ Add';
          addBtn.title = 'Add to Toolbar';
          addBtn.addEventListener('click', () => {
            if (trayItem.isCustomLink) {
              const title = prompt('Enter custom link title (e.g. GitHub):');
              if (!title) return;
              let url = prompt('Enter website URL:', 'https://');
              if (!url) return;
              const lUrl = url.toLowerCase();
              if (!lUrl.startsWith('http://') && !lUrl.startsWith('https://') && !lUrl.startsWith('napture://') && !lUrl.startsWith('file://')) {
                url = 'https://' + url;
              }
              workingToolbarLayout.push({ id: 'link-' + Date.now(), type: 'link', name: title.trim(), url: url.trim(), enabled: true });
            } else if (trayItem.type === 'margin') {
              workingToolbarLayout.push({ id: 'margin-' + Date.now(), type: 'margin', name: 'Flexible Space', enabled: true });
            } else if (trayItem.type === 'separator') {
              workingToolbarLayout.push({ id: 'sep-' + Date.now(), type: 'separator', name: 'Fixed Separator', enabled: true });
            } else if (trayItem.type === 'extension') {
              workingToolbarLayout.push({ id: trayItem.id, type: 'extension', extensionId: trayItem.extensionId, name: trayItem.name, enabled: true });
            } else {
              workingToolbarLayout.push({ id: trayItem.id, type: 'system', name: trayItem.name, enabled: true });
            }
            renderToolbarCustomizer();
          });
          card.appendChild(addBtn);
        }

        toolbarAvailableTray.appendChild(card);
      });
    }

    // Container drag listeners for dropping at the end or removing items
    if (toolbarItemsList) {
      toolbarItemsList.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      });

      toolbarItemsList.addEventListener('drop', (e) => {
        if (e.target === toolbarItemsList && draggedTrayItem) {
          e.preventDefault();
          if (draggedTrayItem.isCustomLink) {
            const title = prompt('Enter custom link title (e.g. GitHub):');
            if (!title) return;
            let url = prompt('Enter website URL:', 'https://');
            if (!url) return;
            const lUrl = url.toLowerCase();
            if (!lUrl.startsWith('http://') && !lUrl.startsWith('https://') && !lUrl.startsWith('napture://') && !lUrl.startsWith('file://')) {
              url = 'https://' + url;
            }
            workingToolbarLayout.push({ id: 'link-' + Date.now(), type: 'link', name: title.trim(), url: url.trim(), enabled: true });
          } else if (draggedTrayItem.type === 'margin') {
            workingToolbarLayout.push({ id: 'margin-' + Date.now(), type: 'margin', name: 'Flexible Space', enabled: true });
          } else if (draggedTrayItem.type === 'separator') {
            workingToolbarLayout.push({ id: 'sep-' + Date.now(), type: 'separator', name: 'Fixed Separator', enabled: true });
          } else {
            workingToolbarLayout.push({ id: draggedTrayItem.id, type: 'system', name: draggedTrayItem.name, enabled: true });
          }
          renderToolbarCustomizer();
        }
      });
    }

    // Tray container drag listener for drag-to-remove
    if (toolbarAvailableTray) {
      toolbarAvailableTray.addEventListener('dragover', (e) => {
        if (draggedSlotIdx !== null) {
          const item = workingToolbarLayout[draggedSlotIdx];
          if (item && item.id !== 'address-container') {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }
        }
      });

      toolbarAvailableTray.addEventListener('drop', (e) => {
        if (draggedSlotIdx !== null) {
          const item = workingToolbarLayout[draggedSlotIdx];
          if (item && item.id !== 'address-container') {
            e.preventDefault();
            e.stopPropagation();
            workingToolbarLayout.splice(draggedSlotIdx, 1);
            draggedSlotIdx = null;
            renderToolbarCustomizer();
            showToast('Removed item from toolbar');
          }
        }
      });
    }

    function syncToolbarCodeEditor() {
      if (toolbarCodeEditor) {
        toolbarCodeEditor.value = JSON.stringify(workingToolbarLayout, null, 2);
      }
    }

    function syncToolbarFromCodeEditor() {
      if (!toolbarCodeEditor) return true;
      try {
        const parsed = JSON.parse(toolbarCodeEditor.value);
        if (Array.isArray(parsed)) {
          workingToolbarLayout = validateToolbarLayout(parsed);
          return true;
        } else {
          showToast('Invalid JSON: Must be an array of toolbar items');
          return false;
        }
      } catch (err) {
        showToast('Invalid JSON syntax: ' + err.message);
        return false;
      }
    }

    function renderToolbarCustomizer() {
      workingToolbarLayout = validateToolbarLayout(workingToolbarLayout);
      renderActiveToolbarSlots();
      renderAvailableTray();
      renderToolbarLivePreview();
      syncToolbarCodeEditor();
    }

    if (tabToolbarVisual && tabToolbarCode && toolbarVisualView && toolbarCodeView) {
      tabToolbarVisual.addEventListener('click', () => {
        if (syncToolbarFromCodeEditor()) {
          renderToolbarCustomizer();
          toolbarVisualView.style.display = 'flex';
          toolbarCodeView.style.display = 'none';
          tabToolbarVisual.style.background = 'var(--bg-hover)';
          tabToolbarCode.style.background = '';
        }
      });

      tabToolbarCode.addEventListener('click', () => {
        syncToolbarCodeEditor();
        toolbarVisualView.style.display = 'none';
        toolbarCodeView.style.display = 'flex';
        tabToolbarCode.style.background = 'var(--bg-hover)';
        tabToolbarVisual.style.background = '';
      });
    }

    if (btnResetToolbarDefaults) {
      btnResetToolbarDefaults.addEventListener('click', () => {
        workingToolbarLayout = JSON.parse(JSON.stringify(DEFAULT_TOOLBAR_LAYOUT));
        renderToolbarCustomizer();
        showToast('Reset to default toolbar items');
      });
    }

    function openCustomizerModal() {
      if (!modalToolbarCustomizer) return;
      workingToolbarLayout = JSON.parse(JSON.stringify(currentToolbarLayout));
      renderToolbarCustomizer();
      if (toolbarVisualView) toolbarVisualView.style.display = 'flex';
      if (toolbarCodeView) toolbarCodeView.style.display = 'none';
      if (tabToolbarVisual) tabToolbarVisual.style.background = 'var(--bg-hover)';
      if (tabToolbarCode) tabToolbarCode.style.background = '';
      modalToolbarCustomizer.style.display = 'flex';
    }

    if (btnOpenToolbarCustomizer) {
      btnOpenToolbarCustomizer.addEventListener('click', () => {
        if (window.naptureAPI && window.naptureAPI.triggerToolbarCustomize) {
          window.naptureAPI.triggerToolbarCustomize();
        } else {
          openCustomizerModal();
        }
      });
    }

    if (btnCloseToolbarModal && modalToolbarCustomizer) {
      btnCloseToolbarModal.addEventListener('click', () => {
        hideCustomizerContextMenu();
        modalToolbarCustomizer.style.display = 'none';
      });
    }

    if (btnSaveToolbarModal && modalToolbarCustomizer) {
      btnSaveToolbarModal.addEventListener('click', async () => {
        hideCustomizerContextMenu();
        if (toolbarCodeView && toolbarCodeView.style.display === 'flex') {
          if (!syncToolbarFromCodeEditor()) return;
        }

        currentToolbarLayout = validateToolbarLayout(workingToolbarLayout);
        const jsonStr = JSON.stringify(currentToolbarLayout);

        await persistSetting('toolbarLayout', jsonStr);
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('napture-toolbar-layout', jsonStr);
        }
        modalToolbarCustomizer.style.display = 'none';
        showToast('Toolbar layout updated');
      });
    }

    // Live-apply settings that arrive from an import
    if (window.naptureAPI && window.naptureAPI.onBrowserDataImported) {
      window.naptureAPI.onBrowserDataImported((data) => {
        if (!data || !data.importedSettings) return;
        for (const [key, val] of Object.entries(data.importedSettings)) {
          const el = document.getElementById('setting-' + key);
          if (el) {
            if (el.type === 'checkbox') {
              el.checked = Boolean(val);
            } else {
              el.value = String(val);
            }
          }
        }
      });
    }

    if (window.naptureAPI && window.naptureAPI.onSettingChanged) {
      window.naptureAPI.onSettingChanged((data) => {
        if (!data) return;
        const key = data.key;
        const val = data.value;

        if (key === 'ALL' && typeof val === 'object' && val !== null) {
          for (const [k, v] of Object.entries(val)) {
            applyLiveSettingUpdate(k, v);
          }
          return;
        }

        applyLiveSettingUpdate(key, val);
      });
    }

    function applyLiveSettingUpdate(key, val) {
      const el = document.getElementById('setting-' + key);
      if (el) {
        if (el.type === 'checkbox') {
          el.checked = Boolean(val);
        } else {
          el.value = String(val);
        }
      }

      // Update Radio Grids (performanceMode, safeBrowsing, startupMode)
      const grid = document.getElementById(key + '-selection');
      if (grid) {
        const cards = grid.querySelectorAll('.radio-card');
        cards.forEach(card => {
          const cardVal = card.getAttribute('data-val');
          if (cardVal === String(val)) {
            card.classList.add('active');
          } else {
            card.classList.remove('active');
          }
        });
      }

      if (key === 'batterySaver') {
        const perfGrid = document.getElementById('performanceMode-selection');
        if (perfGrid) {
          const cards = perfGrid.querySelectorAll('.radio-card');
          if (val) {
            cards.forEach(card => {
              if (card.getAttribute('data-val') === 'battery_saver') card.classList.add('active');
              else card.classList.remove('active');
            });
          } else {
            const activeCard = perfGrid.querySelector('.radio-card.active');
            if (activeCard && activeCard.getAttribute('data-val') === 'battery_saver') {
              cards.forEach(card => {
                if (card.getAttribute('data-val') === 'balanced') card.classList.add('active');
                else card.classList.remove('active');
              });
            }
          }
        }
      }
    }

    ${neSupported ? `
    // Protocols & Resolver Cluster UI Management
    const DEFAULT_NE_RESOLVERS = [
      { host: '147.185.221.231', port: 65246, name: 'Lucnas' },
      { host: '147.185.221.231', port: 21811, name: 'Sanas' }
    ];

    let currentResolvers = [];

    async function loadProtocolsUI() {
      const container = document.getElementById('resolvers-list-container');
      if (!container) return;

      try {
        if (window.naptureAPI && window.naptureAPI.getSettings) {
          const allSettings = await window.naptureAPI.getSettings();
          if (allSettings && allSettings.neResolvers) {
            currentResolvers = JSON.parse(allSettings.neResolvers);
          } else {
            currentResolvers = DEFAULT_NE_RESOLVERS;
          }
        } else {
          currentResolvers = DEFAULT_NE_RESOLVERS;
        }
      } catch (e) {
        currentResolvers = DEFAULT_NE_RESOLVERS;
      }

      renderResolversList();
    }

    function renderResolversList() {
      const container = document.getElementById('resolvers-list-container');
      if (!container) return;

      if (!currentResolvers || currentResolvers.length === 0) {
        container.innerHTML = '<div style="color: var(--text-muted); font-size: 0.82rem; padding: 14px 18px;">No DNS resolvers configured. Add one below or click Restore Defaults.</div>';
        return;
      }

      let html = '';
      for (let idx = 0; idx < currentResolvers.length; idx++) {
        const r = currentResolvers[idx];
        const prio = idx + 1;
        const name = escapeHtml(r.name || 'Resolver Node');
        const endpoint = escapeHtml(r.host) + ':' + r.port;
        const delBtn = currentResolvers.length > 1 ? '<button class="btn btn-delete-resolver" data-index="' + idx + '" style="font-size: 11.5px; padding: 4px 8px; color: var(--text-muted);">Delete</button>' : '';

        html += '<div class="resolver-item" data-index="' + idx + '">' +
          '<div class="resolver-meta">' +
            '<div class="resolver-priority">' + prio + '</div>' +
            '<div class="resolver-info">' +
              '<div class="resolver-name">' + name + '</div>' +
              '<div class="resolver-endpoint">' + endpoint + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="resolver-actions">' +
            '<span class="resolver-badge" id="resolver-status-' + idx + '" style="display: none;"></span>' +
            '<button class="btn btn-test-single-resolver" data-index="' + idx + '" style="font-size: 11.5px; padding: 4px 8px;">Test</button>' +
            delBtn +
          '</div>' +
        '</div>';
      }

      container.innerHTML = html;

      container.querySelectorAll('.btn-delete-resolver').forEach(btn => {
        btn.addEventListener('click', async () => {
          const idx = parseInt(btn.dataset.index, 10);
          if (!isNaN(idx) && idx >= 0 && idx < currentResolvers.length) {
            currentResolvers.splice(idx, 1);
            if (window.naptureAPI && window.naptureAPI.saveSetting) {
              await window.naptureAPI.saveSetting('neResolvers', JSON.stringify(currentResolvers));
            }
            renderResolversList();
          }
        });
      });

      container.querySelectorAll('.btn-test-single-resolver').forEach(btn => {
        btn.addEventListener('click', async () => {
          const idx = parseInt(btn.dataset.index, 10);
          const node = currentResolvers[idx];
          if (!node) return;
          const badge = document.getElementById('resolver-status-' + idx);
          if (badge) {
            badge.style.display = 'inline-flex';
            badge.className = 'resolver-badge testing';
            badge.textContent = 'Pinging...';
          }
          btn.disabled = true;
          if (window.naptureAPI && window.naptureAPI.testNeResolver) {
            const res = await window.naptureAPI.testNeResolver(node.host, node.port);
            if (badge) {
              if (res.ok) {
                badge.className = 'resolver-badge online';
                badge.textContent = res.latencyMs + 'ms';
              } else {
                badge.className = 'resolver-badge offline';
                badge.textContent = 'Offline';
              }
            }
          }
          btn.disabled = false;
        });
      });
    }

    document.getElementById('btn-add-resolver')?.addEventListener('click', async () => {
      const nameInput = document.getElementById('new-resolver-name');
      const hostInput = document.getElementById('new-resolver-host');
      const portInput = document.getElementById('new-resolver-port');
      const errBox = document.getElementById('add-resolver-error');

      const name = nameInput ? nameInput.value.trim() : '';
      const host = hostInput ? hostInput.value.trim() : '';
      const port = parseInt(portInput ? portInput.value : '53', 10);

      if (!host) {
        if (errBox) { errBox.textContent = 'Please specify an IP address or hostname.'; errBox.style.display = 'block'; }
        return;
      }
      if (isNaN(port) || port < 1 || port > 65535) {
        if (errBox) { errBox.textContent = 'Port must be between 1 and 65535.'; errBox.style.display = 'block'; }
        return;
      }
      if (errBox) errBox.style.display = 'none';

      currentResolvers.push({
        host,
        port,
        name: name || ('Node (' + host + ')')
      });

      if (window.naptureAPI && window.naptureAPI.saveSetting) {
        await window.naptureAPI.saveSetting('neResolvers', JSON.stringify(currentResolvers));
      }

      if (nameInput) nameInput.value = '';
      if (hostInput) hostInput.value = '';
      if (portInput) portInput.value = '53';

      renderResolversList();
    });

    document.getElementById('btn-reset-resolvers')?.addEventListener('click', async () => {
      currentResolvers = [...DEFAULT_NE_RESOLVERS];
      if (window.naptureAPI && window.naptureAPI.saveSetting) {
        await window.naptureAPI.saveSetting('neResolvers', JSON.stringify(currentResolvers));
      }
      renderResolversList();
    });

    document.getElementById('btn-flush-ne-dns')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-flush-ne-dns');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Flushing...';
      }
      if (window.naptureAPI && window.naptureAPI.flushNeDnsCache) {
        await window.naptureAPI.flushNeDnsCache();
      }
      if (btn) {
        btn.textContent = 'Cache Cleared!';
        setTimeout(() => {
          btn.textContent = 'Flush DNS Cache';
          btn.disabled = false;
        }, 1500);
      }
    });

    document.getElementById('btn-test-resolvers')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-test-resolvers');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Testing...';
      }
      await Promise.all(currentResolvers.map(async (node, i) => {
        const badge = document.getElementById('resolver-status-' + i);
        if (badge) {
          badge.style.display = 'inline-flex';
          badge.className = 'resolver-badge testing';
          badge.textContent = 'Pinging...';
        }
        if (window.naptureAPI && window.naptureAPI.testNeResolver) {
          const res = await window.naptureAPI.testNeResolver(node.host, node.port);
          if (badge) {
            if (res.ok) {
              badge.className = 'resolver-badge online';
              badge.textContent = res.latencyMs + 'ms';
            } else {
              badge.className = 'resolver-badge offline';
              badge.textContent = 'Offline';
            }
          }
        }
      }));
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Test All Resolvers';
      }
    });
    ` : ''}

    // Automatically load Protocols UI immediately on settings page initialization
    ${neSupported ? `
    loadProtocolsUI();

    document.querySelector('.nav-item[data-target="protocols"]')?.addEventListener('click', () => {
      loadProtocolsUI();
    });

    if (window.location.hash === '#protocols') {
      loadProtocolsUI();
    }
    ` : ''}

    // --- Chrome Extension install / management ---
    const extensionsListContainer = document.getElementById('extensions-list-container');
    const extensionStoreInput = document.getElementById('extension-store-input');
    const installExtensionBtn = document.getElementById('btn-install-extension');

    function renderExtensionsList() {
      if (!extensionsListContainer) return;
      extensionsListContainer.innerHTML = '';

      if (!extensionDescriptors.length) {
        const empty = document.createElement('div');
        empty.className = 'card-row';
        const info = document.createElement('div');
        info.className = 'row-info';
        const desc = document.createElement('div');
        desc.className = 'row-desc';
        desc.textContent = ${JSON.stringify(t('extension_none_installed'))};
        info.appendChild(desc);
        empty.appendChild(info);
        extensionsListContainer.appendChild(empty);
        return;
      }

      extensionDescriptors.forEach(ext => {
        const row = document.createElement('div');
        row.className = 'card-row';

        const icon = document.createElement('div');
        icon.className = 'extension-row-icon';
        if (ext.iconDataUrl) {
          const img = document.createElement('img');
          img.src = ext.iconDataUrl;
          img.alt = '';
          icon.appendChild(img);
        } else {
          icon.innerHTML = extensionIconHtml(null);
        }
        row.appendChild(icon);

        const info = document.createElement('div');
        info.className = 'row-info';
        info.style.flex = '1';
        const label = document.createElement('div');
        label.className = 'row-label';
        label.textContent = ext.name;
        const desc = document.createElement('div');
        desc.className = 'row-desc';
        desc.textContent = 'v' + ext.version + ' \u2022 ' + ext.id + (ext.description ? ' \u2014 ' + ext.description : '');
        info.appendChild(label);
        info.appendChild(desc);
        row.appendChild(info);

        const removeBtn = document.createElement('button');
        removeBtn.className = 'btn btn-secondary';
        removeBtn.textContent = ${JSON.stringify(t('extension_remove_btn'))};
        removeBtn.addEventListener('click', async () => {
          if (!confirm(${JSON.stringify(t('extension_remove_confirm'))} + ' ' + ext.name + '?')) return;
          removeBtn.disabled = true;
          removeBtn.textContent = ${JSON.stringify(t('extension_removing'))};
          try {
            const list = await window.naptureAPI.extensionsRemove(ext.id);
            extensionDescriptors = Array.isArray(list) ? list : [];
            renderExtensionsList();
            showToast(${JSON.stringify(t('extension_removed_toast'))});
          } catch (err) {
            removeBtn.disabled = false;
            removeBtn.textContent = ${JSON.stringify(t('extension_remove_btn'))};
            showToast('Remove failed: ' + (err && err.message ? err.message : err));
          }
        });
        row.appendChild(removeBtn);

        extensionsListContainer.appendChild(row);
      });
    }

    async function loadExtensions() {
      if (!window.naptureAPI || !window.naptureAPI.extensionsList) return;
      try {
        const list = await window.naptureAPI.extensionsList();
        extensionDescriptors = Array.isArray(list) ? list : [];
      } catch (e) {
        extensionDescriptors = [];
      }
      renderExtensionsList();
    }

    if (installExtensionBtn) {
      installExtensionBtn.addEventListener('click', async () => {
        const value = extensionStoreInput ? extensionStoreInput.value.trim() : '';
        if (!value) {
          if (extensionStoreInput) extensionStoreInput.focus();
          return;
        }
        installExtensionBtn.disabled = true;
        installExtensionBtn.textContent = ${JSON.stringify(t('extension_installing'))};
        try {
          const ext = await window.naptureAPI.extensionsInstall(value);
          if (extensionStoreInput) extensionStoreInput.value = '';
          showToast((ext && ext.name ? ext.name : 'Extension') + ' ' + ${JSON.stringify(t('extension_installed_toast'))});
          await loadExtensions();
        } catch (err) {
          const message = err && err.message ? err.message : String(err);
          showToast('Install failed: ' + message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
        } finally {
          installExtensionBtn.disabled = false;
          installExtensionBtn.textContent = ${JSON.stringify(t('extension_install_btn'))};
        }
      });
    }

    if (window.naptureAPI && window.naptureAPI.onExtensionsChanged) {
      window.naptureAPI.onExtensionsChanged((list) => {
        extensionDescriptors = Array.isArray(list) ? list : [];
        renderExtensionsList();
      });
    }

    const CONTAINER_COLORS = ${JSON.stringify((containerStore && containerStore.CONTAINER_COLORS) || ['#4f7cff'])};
    const CONTAINER_LABELS = {
      newContainer: ${JSON.stringify(t('containers_new_btn'))},
      edit: ${JSON.stringify(t('edit'))},
      delete: ${JSON.stringify(t('delete'))},
      clear: ${JSON.stringify(t('clear_data_btn'))},
      save: ${JSON.stringify(t('save'))},
      cancel: ${JSON.stringify(t('cancel'))},
      remove: ${JSON.stringify(t('extension_remove_btn'))},
      noContainers: ${JSON.stringify(t('containers_no_containers'))},
      noSites: ${JSON.stringify(t('containers_no_sites'))},
      saved: 'Container saved',
      deleted: 'Container deleted',
      cleared: 'Container data cleared',
      siteSaved: 'Site assignment saved'
    };
    let containerSettingsState = { containers: [], sites: {} };
    let containerFormState = null;

    function renderContainerSettingsList() {
      const list = document.getElementById('containers-settings-list');
      if (!list) return;
      list.innerHTML = '';
      if (containerSettingsState.containers.length === 0) {
        list.innerHTML = '<div class="container-settings-empty">' + escapeHtml(CONTAINER_LABELS.noContainers) + '</div>';
        return;
      }
      containerSettingsState.containers.forEach(function (container) {
        const row = document.createElement('div');
        row.className = 'card-row container-settings-item';
        row.setAttribute('data-container-id', container.id);
        row.innerHTML = '<div class="row-info">' +
          '<div class="row-label"><span class="container-settings-dot" style="background:' + escapeHtml(container.color) + '"></span>' + escapeHtml(container.name) + '</div>' +
          '</div>' +
          '<div class="control-group">' +
          '<button type="button" class="btn" data-action="edit">' + escapeHtml(CONTAINER_LABELS.edit) + '</button>' +
          '<button type="button" class="btn" data-action="clear">' + escapeHtml(CONTAINER_LABELS.clear) + '</button>' +
          '<button type="button" class="btn btn-danger" data-action="delete">' + escapeHtml(CONTAINER_LABELS.delete) + '</button>' +
          '</div>';
        list.appendChild(row);
      });
    }

    function renderContainerSettingsSites() {
      const list = document.getElementById('container-sites-settings-list');
      if (!list) return;
      list.innerHTML = '';
      const assigned = Object.keys(containerSettingsState.sites)
        .filter(function (site) {
          const containerId = containerSettingsState.sites[site];
          return containerSettingsState.containers.some(function (container) { return container.id === containerId; });
        })
        .sort(function (a, b) { return a.localeCompare(b); });
      if (assigned.length === 0) {
        list.innerHTML = '<div class="container-settings-empty">' + escapeHtml(CONTAINER_LABELS.noSites) + '</div>';
        return;
      }
      assigned.forEach(function (site) {
        const containerId = containerSettingsState.sites[site];
        const container = containerSettingsState.containers.find(function (item) { return item.id === containerId; });
        if (!container) return;
        const row = document.createElement('div');
        row.className = 'card-row container-settings-item';
        row.setAttribute('data-site', site);
        row.innerHTML = '<div class="row-info">' +
          '<div class="row-label"><span class="container-settings-dot" style="background:' + escapeHtml(container.color) + '"></span>' + escapeHtml(site) + '</div>' +
          '<div class="row-desc">Opens in ' + escapeHtml(container.name) + '</div>' +
          '</div>' +
          '<button type="button" class="btn" data-remove-site>Remove</button>';
        list.appendChild(row);
      });
    }

    function renderContainerSettingsSiteSelect() {
      const select = document.getElementById('container-settings-site-container');
      if (!select) return;
      const previous = select.value;
      const containers = containerSettingsState.containers;
      select.innerHTML = '';
      containers.forEach(function (container) {
        const option = document.createElement('option');
        option.value = container.id;
        option.textContent = container.name;
        select.appendChild(option);
      });

      const assignButton = document.getElementById('btn-assign-container-site');
      const hasContainers = containers.length > 0;
      select.disabled = !hasContainers;
      if (assignButton) assignButton.disabled = !hasContainers;
      if (!hasContainers) return;

      const previousStillExists = previous && containers.some(function (container) { return container.id === previous; });
      select.value = previousStillExists ? previous : containers[0].id;
    }

    function renderContainerSettingsForm() {
      const mount = document.getElementById('container-settings-form');
      if (!mount) return;
      if (!containerFormState) {
        mount.innerHTML = '';
        return;
      }
      const state = containerFormState;
      const isNew = state.editingId === '__new__';
      const swatches = CONTAINER_COLORS.map(function (color, index) {
        return '<button type="button" class="container-settings-swatch' + (state.color === color ? ' active' : '') + '" data-color="' + escapeHtml(color) + '" style="background:' + escapeHtml(color) + '" aria-label="Color ' + (index + 1) + '" title="Color ' + (index + 1) + '"></button>';
      }).join('');
      mount.innerHTML = '<div class="card-row container-settings-form">' +
        '<div class="container-settings-form-title">' + (isNew ? escapeHtml(CONTAINER_LABELS.newContainer) : escapeHtml(CONTAINER_LABELS.edit) + ' ' + escapeHtml(state.name)) + '</div>' +
        '<div class="container-settings-form-grid">' +
        '<label class="container-settings-field"><span>Name</span><input type="text" id="container-settings-name" maxlength="32" value="' + escapeHtml(state.name) + '"></label>' +
        '</div>' +
        '<div class="container-settings-field"><span>Color</span><div class="container-settings-swatches" id="container-settings-swatches">' + swatches + '</div></div>' +
        (state.error ? '<div class="container-settings-error">' + escapeHtml(state.error) + '</div>' : '') +
        '<div class="container-settings-form-actions">' +
        (!isNew ? '<button type="button" class="btn btn-secondary" data-form-action="clear">' + escapeHtml(CONTAINER_LABELS.clear) + '</button>' : '') +
        '<button type="button" class="btn" data-form-action="cancel">' + escapeHtml(CONTAINER_LABELS.cancel) + '</button>' +
        '<button type="button" class="btn btn-primary" data-form-action="save">' + escapeHtml(CONTAINER_LABELS.save) + '</button>' +
        '</div></div>';

      const nameInput = document.getElementById('container-settings-name');
      if (nameInput) nameInput.addEventListener('input', function () { state.name = nameInput.value; });
      mount.querySelectorAll('.container-settings-swatch').forEach(function (button) {
        button.addEventListener('click', function () {
          state.color = button.getAttribute('data-color');
          mount.querySelectorAll('.container-settings-swatch').forEach(function (item) { item.classList.toggle('active', item === button); });
        });
      });
      mount.querySelectorAll('[data-form-action]').forEach(function (button) {
        button.addEventListener('click', function () {
          const action = button.getAttribute('data-form-action');
          if (action === 'cancel') {
            containerFormState = null;
            renderContainerSettingsForm();
            return;
          }
          if (action === 'clear' && !isNew) {
            if (!confirm('Clear all cookies, storage and cache for this container?')) return;
            if (window.naptureAPI && window.naptureAPI.clearContainerData) {
              window.naptureAPI.clearContainerData(state.editingId)
                .then(function () { showToast(CONTAINER_LABELS.cleared); })
                .catch(function (err) { state.error = String(err && err.message ? err.message : err); renderContainerSettingsForm(); });
            }
            return;
          }
          if (action !== 'save') return;
          const name = nameInput ? nameInput.value.trim() : String(state.name || '').trim();
          if (!name) {
            state.error = 'Enter a container name.';
            renderContainerSettingsForm();
            return;
          }
          const method = isNew ? 'createContainer' : 'updateContainer';
          if (!window.naptureAPI || typeof window.naptureAPI[method] !== 'function') {
            state.error = 'Container management is not available in this window. Open Settings from the main menu and try again.';
            renderContainerSettingsForm();
            return;
          }
          const request = isNew
            ? window.naptureAPI.createContainer({ name: name, color: state.color })
            : window.naptureAPI.updateContainer(state.editingId, { name: name, color: state.color });
          request.then(function (next) {
            containerFormState = null;
            applyContainerSettingsState(next);
            renderContainerSettingsForm();
            showToast(CONTAINER_LABELS.saved);
          }).catch(function (err) {
            state.error = String(err && err.message ? err.message : err);
            renderContainerSettingsForm();
          });
        });
      });
    }

    function applyContainerSettingsState(state) {
      if (!state) return;
      containerSettingsState = {
        containers: Array.isArray(state.containers) ? state.containers : [],
        sites: state.sites && typeof state.sites === 'object' ? state.sites : {}
      };
      renderContainerSettingsList();
      renderContainerSettingsSites();
      renderContainerSettingsSiteSelect();
    }

    function initContainerSettings() {
      const newButton = document.getElementById('btn-new-container');
      if (newButton) {
        newButton.addEventListener('click', function () {
          containerFormState = {
            editingId: '__new__',
            name: '',
            color: CONTAINER_COLORS[containerSettingsState.containers.length % CONTAINER_COLORS.length] || CONTAINER_COLORS[0],
            error: ''
          };
          renderContainerSettingsForm();
        });
      }

      const list = document.getElementById('containers-settings-list');
      if (list) {
        list.addEventListener('click', function (event) {
          const button = event.target.closest('button[data-action]');
          const row = button && button.closest('[data-container-id]');
          if (!button || !row) return;
          const container = containerSettingsState.containers.find(function (item) { return item.id === row.getAttribute('data-container-id'); });
          if (!container) return;
          const action = button.getAttribute('data-action');
          if (action === 'edit') {
            containerFormState = { editingId: container.id, name: container.name, color: container.color, error: '' };
            renderContainerSettingsForm();
          } else if (action === 'clear') {
            if (!confirm('Clear all cookies, storage and cache for ' + container.name + '?')) return;
            if (window.naptureAPI && window.naptureAPI.clearContainerData) {
              window.naptureAPI.clearContainerData(container.id)
                .then(function () { showToast(CONTAINER_LABELS.cleared); })
                .catch(function (err) { showToast(String(err && err.message ? err.message : err)); });
            }
          } else if (action === 'delete') {
            if (!confirm('Delete the ' + container.name + ' container? Its open tabs and local website data will be removed.')) return;
            if (window.naptureAPI && window.naptureAPI.deleteContainer) {
              window.naptureAPI.deleteContainer(container.id).then(function (next) {
                if (containerFormState && containerFormState.editingId === container.id) containerFormState = null;
                applyContainerSettingsState(next);
                renderContainerSettingsForm();
                showToast(CONTAINER_LABELS.deleted);
              }).catch(function (err) { showToast(String(err && err.message ? err.message : err)); });
            }
          }
        });
      }

      const sitesList = document.getElementById('container-sites-settings-list');
      if (sitesList) {
        sitesList.addEventListener('click', function (event) {
          const button = event.target.closest('button[data-remove-site]');
          const row = button && button.closest('[data-site]');
          if (!button || !row) return;
          if (!window.naptureAPI || !window.naptureAPI.setContainerSite) return;
          window.naptureAPI.setContainerSite(row.getAttribute('data-site'), 'none').then(function (next) {
            applyContainerSettingsState(next);
            showToast(CONTAINER_LABELS.siteSaved);
          }).catch(function (err) { showToast(String(err && err.message ? err.message : err)); });
        });
      }

      const assignButton = document.getElementById('btn-assign-container-site');
      const siteInput = document.getElementById('container-settings-site-input');
      const siteSelect = document.getElementById('container-settings-site-container');
      function assignContainerSite() {
        if (!siteInput || !siteSelect || !window.naptureAPI || !window.naptureAPI.setContainerSite) return;
        const site = siteInput.value.trim();
        if (!site) {
          showToast('Enter a site first.');
          siteInput.focus();
          return;
        }
        if (!siteSelect.value) {
          showToast('Create a container first.');
          return;
        }
        window.naptureAPI.setContainerSite(site, siteSelect.value).then(function (next) {
          siteInput.value = '';
          applyContainerSettingsState(next);
          showToast(CONTAINER_LABELS.siteSaved);
        }).catch(function (err) { showToast(String(err && err.message ? err.message : err)); });
      }
      if (assignButton) assignButton.addEventListener('click', assignContainerSite);
      if (siteInput) siteInput.addEventListener('keydown', function (event) { if (event.key === 'Enter') assignContainerSite(); });

      renderContainerSettingsList();
      renderContainerSettingsSites();
      renderContainerSettingsSiteSelect();

      if (window.naptureAPI && window.naptureAPI.getContainers) {
        window.naptureAPI.getContainers().then(applyContainerSettingsState).catch(function () {});
      }
      if (window.naptureAPI && window.naptureAPI.onContainersChanged) {
        window.naptureAPI.onContainersChanged(applyContainerSettingsState);
      }
    }

    // --- Site data and permission controls ---
    let siteSettingsState = { sites: [], supported: {}, selectedHost: '', permissionsOpenHost: '', query: '', containerId: 'none', containers: [] };
    let sitePendingAction = null;
    let siteSettingsRefreshTimer = null;

    function siteMetaText(site) {
      const parts = [];
      if (site.cookieCount > 0) parts.push(site.cookieCount + (site.cookieCount === 1 ? ' cookie' : ' cookies'));
      if (site.historyCount > 0) parts.push(site.historyCount + (site.historyCount === 1 ? ' history entry' : ' history entries'));
      if (site.permissions && site.permissions.length > 0) {
        parts.push(site.permissions.length + (site.permissions.length === 1 ? ' permission' : ' permissions'));
      }
      if (site.lastUsed) {
        try { parts.push('Last used ' + new Date(site.lastUsed).toLocaleDateString()); } catch (e) {}
      }
      return parts.length > 0 ? parts.join(' · ') : 'No saved data';
    }

    function getSelectedSite() {
      return siteSettingsState.sites.find(function (site) { return site.host === siteSettingsState.selectedHost; }) || null;
    }

    function siteContainerLabel(containerId) {
      const container = siteSettingsState.containers.find(function (item) { return item.id === containerId; });
      return container ? container.name : 'Default profile';
    }

    function renderSiteContainerSelect() {
      const select = document.getElementById('site-container-select');
      if (!select) return;
      const options = [{ id: 'none', name: 'Default profile' }].concat(siteSettingsState.containers || []);
      select.innerHTML = options.map(function (container) {
        return '<option value="' + escapeHtml(container.id) + '">' + escapeHtml(container.name) + '</option>';
      }).join('');
      select.value = siteSettingsState.containerId;
    }

    function applyContainerChoices(state) {
      siteSettingsState.containers = state && Array.isArray(state.containers) ? state.containers : [];
      const stillExists = siteSettingsState.containers.some(function (item) { return item.id === siteSettingsState.containerId; });
      if (siteSettingsState.containerId !== 'none' && !stillExists) siteSettingsState.containerId = 'none';
      renderSiteContainerSelect();
    }

    function renderSiteSettingsList() {
      const list = document.getElementById('site-settings-list');
      const empty = document.getElementById('site-settings-empty');
      if (!list) return;

      const query = siteSettingsState.query.trim().toLowerCase();
      const visible = siteSettingsState.sites.filter(function (site) {
        return !query || site.host.indexOf(query) !== -1;
      });

      list.innerHTML = visible.map(function (site) {
        const selected = site.host === siteSettingsState.selectedHost;
        return '<div class="card-row site-settings-row' + (selected ? ' site-settings-row-selected' : '') + '" data-site-host="' + escapeHtml(site.host) + '">' +
          '<div class="row-info">' +
            '<div class="row-label">' + escapeHtml(site.host) + '</div>' +
            '<div class="row-desc">' + escapeHtml(siteMetaText(site)) + '</div>' +
          '</div>' +
          '<button class="site-settings-toggle" data-site-open="' + escapeHtml(site.host) + '" aria-expanded="' + (selected ? 'true' : 'false') + '" aria-label="Site data controls">' +
            '<svg class="site-settings-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>' +
          '</button>' +
        '</div>' +
        (selected ? siteDetailHtml(site) : '');
      }).join('');

      if (empty) {
        const emptyTitle = empty.querySelector ? empty.querySelector('.empty-title') : null;
        if (siteSettingsState.sites.length === 0) {
          empty.style.display = 'flex';
          if (emptyTitle) emptyTitle.textContent = 'No sites with saved data';
        } else if (visible.length === 0) {
          empty.style.display = 'flex';
          if (emptyTitle) emptyTitle.textContent = 'No sites match your search';
        } else {
          empty.style.display = 'none';
        }
      }
    }

    function sitePermissionsHtml(site) {
      const permissions = site.permissions || [];
      const open = permissions.length > 0 && siteSettingsState.permissionsOpenHost === site.host;
      const allowed = permissions.filter(function (permission) { return permission.decision !== 'block'; }).length;
      const blocked = permissions.length - allowed;
      const summary = permissions.length === 0
        ? 'No permissions have been requested by this site.'
        : allowed + ' allowed' + (blocked > 0 ? ' · ' + blocked + ' blocked' : '');

      let dropdown = '';
      if (open) {
        const rows = permissions.map(function (permission) {
          const isBlocked = permission.decision === 'block';
          const label = String(permission.label || '').toLowerCase();
          const desc = isBlocked
            ? 'Blocked · this site cannot use ' + label + '. Remove the block to let it ask again.'
            : 'Allowed · this site can use ' + label + ' without asking.';
          return '<div class="card-row site-permission-row">' +
            '<div class="row-info">' +
              '<div class="row-label">' + escapeHtml(permission.label) + '</div>' +
              '<div class="row-desc">' + escapeHtml(desc) + '</div>' +
            '</div>' +
            '<button class="btn" data-site-action="permission" data-site-host="' + escapeHtml(site.host) + '" data-permission-name="' + escapeHtml(permission.name) + '" data-permission-label="' + escapeHtml(permission.label) + '">' +
              (isBlocked ? 'Remove block' : 'Revoke') +
            '</button>' +
          '</div>';
        }).join('');
        dropdown = '<div class="site-permissions-dropdown">' + rows +
          '<div class="card-row">' +
            '<div class="row-info">' +
              '<div class="row-label">Reset all permissions</div>' +
              '<div class="row-desc">Forget every permission decision recorded for this site.</div>' +
            '</div>' +
            '<button class="btn" data-site-action="permissions" data-site-host="' + escapeHtml(site.host) + '">Reset all</button>' +
          '</div>' +
        '</div>';
      }

      return '<div class="card-row site-permissions-row-toggle" data-site-permissions-toggle="' + escapeHtml(site.host) + '"' + (permissions.length === 0 ? ' data-disabled="true"' : '') + '>' +
          '<div class="row-info">' +
            '<div class="row-label">Permissions</div>' +
            '<div class="row-desc">' + escapeHtml(summary) + '</div>' +
          '</div>' +
          '<button class="site-settings-toggle" data-site-permissions-toggle="' + escapeHtml(site.host) + '" aria-expanded="' + (open ? 'true' : 'false') + '" aria-label="Show permissions"' + (permissions.length === 0 ? ' disabled' : '') + '>' +
            '<svg class="site-settings-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>' +
          '</button>' +
        '</div>' +
        dropdown;
    }

    function siteDetailHtml(site) {

      const supportsCache = siteSettingsState.supported && siteSettingsState.supported.cache;
      const supportsHistory = siteSettingsState.supported && siteSettingsState.supported.history;
      const historyText = site.historyCount > 0
        ? site.historyCount + (site.historyCount === 1 ? ' entry' : ' entries') + " in your history for this site. Only this site's entries are removed."
        : 'This site has no history entries.';

      return '<div class="site-settings-detail-dropdown" id="site-settings-detail">' +
        '<div class="card-row">' +
          '<div class="row-info">' +
            '<div class="row-label">' + escapeHtml(site.host) + '</div>' +
            '<div class="row-desc">Site data and permissions stored by Napture for this website in ' + escapeHtml(siteContainerLabel(siteSettingsState.containerId)) + '.</div>' +
          '</div>' +
        '</div>' +
        '<div class="card-row">' +
          '<div class="row-info">' +
            '<div class="row-label">Cookies & site data</div>' +
            '<div class="row-desc">' + escapeHtml(String(site.cookieCount)) + " cookies plus local storage, IndexedDB, service workers and other site storage. Clearing this may sign you out or reset the site's preferences." + '</div>' +
          '</div>' +
          '<button class="btn btn-danger" data-site-action="cookies" data-site-host="' + escapeHtml(site.host) + '">Clear cookies & data</button>' +
        '</div>' +
        (supportsCache ? '<div class="card-row">' +
          '<div class="row-info">' +
            '<div class="row-label">Cached files</div>' +
            '<div class="row-desc">Cached images, scripts and other files from this site. The next visit downloads them again. Other sites keep their cache.</div>' +
          '</div>' +
          '<button class="btn" data-site-action="cache" data-site-host="' + escapeHtml(site.host) + '">Clear cache</button>' +
        '</div>' : '') +
        (supportsHistory ? '<div class="card-row">' +
          '<div class="row-info">' +
            '<div class="row-label">Visit history</div>' +
            '<div class="row-desc">' + escapeHtml(historyText) + '</div>' +
          '</div>' +
          '<button class="btn" data-site-action="history" data-site-host="' + escapeHtml(site.host) + '"' + (site.historyCount > 0 ? '' : ' disabled') + '>Clear history</button>' +
        '</div>' : '') +
        sitePermissionsHtml(site) +
      '</div>';
    }

    function openSiteConfirm(title, desc, confirmLabel) {
      const modal = document.getElementById('modal-site-confirm');
      if (!modal) return;
      document.getElementById('site-confirm-title').textContent = title;
      document.getElementById('site-confirm-desc').textContent = desc;
      const confirmButton = document.getElementById('btn-confirm-site-action');
      confirmButton.textContent = confirmLabel || 'Confirm';
      confirmButton.disabled = false;
      modal.style.display = 'flex';
    }

    function closeSiteConfirm() {
      const modal = document.getElementById('modal-site-confirm');
      if (modal) modal.style.display = 'none';
      sitePendingAction = null;
    }

    function applySiteDataPayload(payload) {
      if (!payload || typeof payload !== 'object') return;
      siteSettingsState.sites = Array.isArray(payload.sites) ? payload.sites : [];
      siteSettingsState.supported = payload.supported || {};
      if (siteSettingsState.selectedHost && !getSelectedSite()) {
        siteSettingsState.selectedHost = '';
        siteSettingsState.permissionsOpenHost = '';
      }
      renderSiteSettingsList();
    }

    function refreshSiteSettings() {
      if (!window.naptureAPI || !window.naptureAPI.getSiteData) {
        const empty = document.getElementById('site-settings-empty');
        if (empty) {
          empty.style.display = 'flex';
          const title = empty.querySelector && empty.querySelector('.empty-title');
          if (title) title.textContent = 'Site data is unavailable';
        }
        return Promise.resolve();
      }
      return window.naptureAPI.getSiteData(siteSettingsState.containerId).then(applySiteDataPayload).catch(function () {
        showToast('Could not load site data. Restart Napture and try again.');
      });
    }

    function siteSettingsSectionVisible() {
      const section = document.getElementById('sec-sites');
      return !!(section && section.classList.contains('active'));
    }

    // The site list is built from the whole history table, so loading it just
    // because a settings tab was restored would scan every history row during
    // startup. Fetch it when the section is actually shown instead.
    function refreshSiteSettingsIfVisible() {
      if (siteSettingsSectionVisible()) refreshSiteSettings();
    }

    function clearSiteCategory(host, category) {
      if (!window.naptureAPI || !window.naptureAPI.clearSiteData) return Promise.resolve();
      const labels = {
        cookies: 'Cookies and site data cleared.',
        cache: 'Cached files cleared.',
        history: 'Site history cleared.',
        permissions: 'Site permissions reset.'
      };
      return window.naptureAPI.clearSiteData({ host: host, containerId: siteSettingsState.containerId, categories: [category] }).then(function (payload) {
        applySiteDataPayload(payload);
        showToast(labels[category] || 'Site data cleared.');
      }).catch(function (err) {
        showToast(String(err && err.message ? err.message : err));
      });
    }

    function revokeSitePermission(host, permissionName, permissionLabel) {
      if (!window.naptureAPI || !window.naptureAPI.clearSiteData) return Promise.resolve();
      return window.naptureAPI.clearSiteData({
        host: host,
        containerId: siteSettingsState.containerId,
        categories: ['permissions'],
        permission: permissionName
      }).then(function (payload) {
        applySiteDataPayload(payload);
        showToast((permissionLabel || 'Permission') + ' revoked for ' + host + '.');
      }).catch(function (err) {
        showToast(String(err && err.message ? err.message : err));
      });
    }

    function confirmAndClearSite(host, category) {
      const site = siteSettingsState.sites.find(function (item) { return item.host === host; });
      if (!site) return;
      let title = 'Clear site data';
      let desc = '';
      let label = 'Clear';
      if (category === 'cookies') {
        title = 'Clear cookies and site data for ' + host + '?';
        desc = "This removes cookies, local storage, IndexedDB and service workers for this site. You may be signed out or lose saved preferences. Other sites are not affected.";
        label = 'Clear cookies & data';
      } else if (category === 'cache') {
        title = 'Clear cached files for ' + host + '?';
        desc = 'Cached files for this site will be downloaded again on the next visit. Other sites keep their cache.';
        label = 'Clear cache';
      } else if (category === 'history') {
        title = 'Clear history for ' + host + '?';
        desc = 'This removes ' + site.historyCount + ' history ' + (site.historyCount === 1 ? 'entry' : 'entries') + ' for this site. History for other sites stays intact.';
        label = 'Clear history';
      } else if (category === 'permissions') {
        title = 'Reset permissions for ' + host + '?';
        desc = 'Camera, microphone, location, notification and clipboard decisions recorded for this site will be forgotten.';
        label = 'Reset permissions';
      }
      sitePendingAction = function () { return clearSiteCategory(host, category); };
      openSiteConfirm(title, desc, label);
    }

    function initSiteSettings() {
      const list = document.getElementById('site-settings-list');
      if (list) {
        list.addEventListener('click', function (event) {
          const permissionToggle = event.target.closest('[data-site-permissions-toggle]');
          if (permissionToggle) {
            if (permissionToggle.disabled) return;
            if (permissionToggle.getAttribute('data-disabled') === 'true') return;
            const toggleHost = siteSettingsState.selectedHost;
            siteSettingsState.permissionsOpenHost = siteSettingsState.permissionsOpenHost === toggleHost ? '' : toggleHost;
            renderSiteSettingsList();
            return;
          }
          const actionButton = event.target.closest('button[data-site-action]');
          if (actionButton) {
            if (actionButton.disabled) return;
            const permissionName = actionButton.getAttribute('data-permission-name');
            if (permissionName) {
              revokeSitePermission(
                actionButton.getAttribute('data-site-host'),
                permissionName,
                actionButton.getAttribute('data-permission-label')
              );
              return;
            }
            confirmAndClearSite(actionButton.getAttribute('data-site-host'), actionButton.getAttribute('data-site-action'));
            return;
          }
          const row = event.target.closest('[data-site-host]');
          if (!row) return;
          const host = row.getAttribute('data-site-host');
          // The chevron opens the row's dropdown and collapses it again.
          const nextHost = siteSettingsState.selectedHost === host ? '' : host;
          if (nextHost !== siteSettingsState.permissionsOpenHost) siteSettingsState.permissionsOpenHost = '';
          siteSettingsState.selectedHost = nextHost;
          renderSiteSettingsList();
          const detail = document.getElementById('site-settings-detail');
          if (detail && detail.scrollIntoView) detail.scrollIntoView({ block: 'nearest' });
        });
      }

      const search = document.getElementById('site-search-input');
      if (search) {
        search.addEventListener('input', function () {
          siteSettingsState.query = search.value;
          renderSiteSettingsList();
        });
      }

      const containerSelect = document.getElementById('site-container-select');
      if (containerSelect) {
        containerSelect.addEventListener('change', function () {
          siteSettingsState.containerId = containerSelect.value || 'none';
          siteSettingsState.selectedHost = '';
          refreshSiteSettings();
        });
      }

      const clearAllButton = document.getElementById('btn-clear-all-site-data');
      if (clearAllButton) {
        clearAllButton.addEventListener('click', function () {
          const containerLabel = siteContainerLabel(siteSettingsState.containerId);
          const isDefaultProfile = siteSettingsState.containerId === 'none';
          sitePendingAction = function () {
            if (!window.naptureAPI || !window.naptureAPI.clearAllSiteData) return Promise.resolve();
            return window.naptureAPI.clearAllSiteData(siteSettingsState.containerId).then(function (payload) {
              siteSettingsState.selectedHost = '';
              applySiteDataPayload(payload);
              showToast('All site data cleared for ' + containerLabel + '.');
            }).catch(function (err) {
              showToast(String(err && err.message ? err.message : err));
            });
          };
          openSiteConfirm(
            'Clear data for all sites in ' + containerLabel + '?',
            isDefaultProfile
              ? 'This removes cookies, site storage, cached files, visit history and saved permissions for every website in the default profile. You may be signed out of sites.'
              : 'This removes cookies, site storage and cached files for every website in this container. Other containers and the default profile keep their data. You may be signed out of sites.',
            'Clear all site data'
          );
        });
      }

      const confirmButton = document.getElementById('btn-confirm-site-action');
      if (confirmButton) {
        confirmButton.addEventListener('click', function () {
          const action = sitePendingAction;
          sitePendingAction = null;
          if (!action) return;
          confirmButton.disabled = true;
          confirmButton.textContent = 'Clearing...';
          Promise.resolve(action()).then(function () {
            closeSiteConfirm();
          }, function () {
            closeSiteConfirm();
          });
        });
      }

      const cancelButton = document.getElementById('btn-cancel-site-confirm');
      if (cancelButton) cancelButton.addEventListener('click', closeSiteConfirm);
      const siteModal = document.getElementById('modal-site-confirm');
      if (siteModal) {
        siteModal.addEventListener('click', function (event) {
          if (event.target === siteModal) closeSiteConfirm();
        });
      }

      function loadSiteContainers() {
        if (window.naptureAPI && window.naptureAPI.getContainers) {
          window.naptureAPI.getContainers().then(applyContainerChoices).catch(function () {});
        }
      }

      renderSiteContainerSelect();
      loadSiteContainers();
      if (window.naptureAPI && window.naptureAPI.onContainersChanged) {
        window.naptureAPI.onContainersChanged(function (state) {
          applyContainerChoices(state);
          refreshSiteSettingsIfVisible();
        });
      }

      // A permission answered in a page tab (or cleared from another settings
      // surface) refreshes this list, so the Permissions dropdown never shows
      // stale grants.
      if (window.naptureAPI && window.naptureAPI.onSiteDataChanged) {
        window.naptureAPI.onSiteDataChanged(function () {
          if (siteSettingsRefreshTimer) clearTimeout(siteSettingsRefreshTimer);
          siteSettingsRefreshTimer = setTimeout(function () {
            siteSettingsRefreshTimer = null;
            refreshSiteSettingsIfVisible();
          }, 150);
        });
      }

      renderSiteSettingsList();
      // A restored napture://settings#sites tab reaches this point with the
      // section already active; every other section waits for its nav click.
      refreshSiteSettingsIfVisible();

      const navTarget = document.querySelector('.nav-item[data-target="sites"]');
      if (navTarget) {
        navTarget.addEventListener('click', function () {
          loadSiteContainers();
          refreshSiteSettings();
        });
      }
    }

    initContainerSettings();

    initSiteSettings();

    loadExtensions();

    if (window.location.hash && window.location.hash.includes('customize=true')) {
      const tbItem = document.querySelector('.nav-item[data-target="toolbar"]');
      if (tbItem) tbItem.click();
      openCustomizerModal();
    }

    ${devMode ? `
    // Settings > Developer. Emitted only while building an unpackaged profile,
    // so a packaged production or beta build contains neither the markup nor
    // this script (and main never registers the IPC it calls).
    if (window.naptureAPI && window.naptureAPI.devGetState) {
      const devMetric = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
      };
      const devErrorText = (err) => String((err && err.message) || err || 'Action failed.');

      async function refreshDevState() {
        try {
          const state = await window.naptureAPI.devGetState();
          const versions = state.versions || {};
          devMetric('dev-metric-version', 'v' + versions.app + (state.packaged ? ' (packaged)' : ' (dev)'));
          devMetric('dev-metric-channel', state.channel || 'stable');
          devMetric('dev-metric-runtime', 'Electron ' + versions.electron + ' / Chromium ' + versions.chromium);
          const memory = state.memory || {};
          devMetric('dev-metric-memory', (memory.appMB || 0) + ' MB / ' + (memory.targetMB || 0) + ' MB');
          devMetric('dev-metric-pressure', String(memory.pressure || 'normal').toUpperCase());
          devMetric('dev-metric-tabs', state.tabs + ' / ' + state.sleepingTabs);
          devMetric('dev-metric-containers', String(state.containers));
          devMetric('dev-metric-session', String(state.sessions));
          devMetric('dev-metric-profile', state.profilePath || '');
        } catch (err) {
          devMetric('dev-metric-version', 'Unavailable');
        }
      }

      async function runDevAction(button, action, successText) {
        if (button) button.disabled = true;
        try {
          const result = await action();
          if (successText) {
            showToast(typeof successText === 'function' ? successText(result) : successText);
          }
          await refreshDevState();
          return result;
        } catch (err) {
          showToast(devErrorText(err));
        } finally {
          if (button) button.disabled = false;
        }
      }

      document.querySelectorAll('[data-dev-seed]').forEach((button) => {
        button.addEventListener('click', () => {
          const scope = button.getAttribute('data-dev-seed');
          const replaceToggle = document.getElementById('dev-replace-tabs');
          const replaceTabs = !!(replaceToggle && replaceToggle.checked);
          runDevAction(button, () => window.naptureAPI.devSeedTestData({ scope, replaceTabs }), (result) => {
            return 'Seeded ' + result.tabs + ' tabs, ' + result.pins + ' pinned sites, ' +
              result.bookmarkLinks + ' bookmark links in ' + result.bookmarkFolders + ' folders, ' +
                            result.containers + ' containers, ' + result.history + ' history rows, ' +
                  result.settings + ' settings.';
              }).then(() => setTimeout(refreshDevState, 900));
            });
      });

      const devClearSeedBtn = document.getElementById('btn-dev-clear-seed');
      if (devClearSeedBtn) {
        devClearSeedBtn.addEventListener('click', () => {
          if (!window.confirm('Remove the tabs and bookmarks created by the dev seeder?')) return;
          runDevAction(devClearSeedBtn, () => window.naptureAPI.devClearTestData(), (result) => {
            return 'Removed ' + result.removedBookmarks + ' seeded bookmark links and closed the seeded tabs. History and settings were left alone.';
          }).then(() => setTimeout(refreshDevState, 900));
        });
      }

      const devRefreshBtn = document.getElementById('btn-dev-refresh');
      if (devRefreshBtn) devRefreshBtn.addEventListener('click', () => runDevAction(devRefreshBtn, refreshDevState, ''));

      const devMemoryBtn = document.getElementById('btn-dev-memory-pass');
      if (devMemoryBtn) {
        devMemoryBtn.addEventListener('click', () => runDevAction(devMemoryBtn, () => window.naptureAPI.devRunMemorySaver(), (result) => {
          return 'Memory saver slept ' + result.sleptTabIds.length + ' tab(s): ' + result.beforeMB + ' MB to ' + result.afterMB + ' MB (' + result.pressure + ').';
        }));
      }

      const devToolsBtn = document.getElementById('btn-dev-devtools');
      if (devToolsBtn) {
        devToolsBtn.addEventListener('click', () => runDevAction(devToolsBtn, () => window.naptureAPI.devToggleDevTools(), (result) => {
          return result.open ? 'Page DevTools opened.' : 'Page DevTools closed.';
        }));
      }

      const devReloadBtn = document.getElementById('btn-dev-reload-chrome');
      if (devReloadBtn) {
        devReloadBtn.addEventListener('click', () => runDevAction(devReloadBtn, () => window.naptureAPI.devReloadChrome(), (result) => {
          return 'Reloaded ' + result.reloaded + ' browser window(s).';
        }));
      }

      const devArchiveBtn = document.getElementById('btn-dev-clear-archive');
      if (devArchiveBtn) {
        devArchiveBtn.addEventListener('click', () => runDevAction(devArchiveBtn, () => window.naptureAPI.devClearSwapArchive(), (result) => {
          return 'Removed ' + result.removed + ' swap archive file(s).';
        }));
      }

      const devOpenProfileBtn = document.getElementById('btn-dev-open-profile');
      if (devOpenProfileBtn) devOpenProfileBtn.addEventListener('click', () => runDevAction(devOpenProfileBtn, () => window.naptureAPI.devOpenPath('profile'), ''));

      const devOpenArchiveBtn = document.getElementById('btn-dev-open-archive');
      if (devOpenArchiveBtn) devOpenArchiveBtn.addEventListener('click', () => runDevAction(devOpenArchiveBtn, () => window.naptureAPI.devOpenPath('archive'), ''));

      const devNavItem = document.querySelector('.nav-item-dev');
      if (devNavItem) devNavItem.addEventListener('click', refreshDevState);
      refreshDevState();
    }
` : ''}

    if (window.naptureAPI && window.naptureAPI.onSettingsNavigate) {
      window.naptureAPI.onSettingsNavigate((options) => {
        if (!options) return;
        if (options.section) {
          const navTarget = document.querySelector('.nav-item[data-target="' + options.section + '"]');
          if (navTarget) navTarget.click();
        }
        if (options.openCustomize && options.section === 'toolbar') {
          openCustomizerModal();
        }
      });
    }
  </script>
${getScrollMaskScript()}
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
