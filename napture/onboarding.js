// First-run onboarding for Napture.
//
// The wizard is its own window, like What's New and the updater: its document is
// written to userData and loaded by a frameless BrowserWindow from
// onboarding-preload.js, while the browser window steps aside. It walks a new
// profile through the three choices that otherwise live in separate Settings
// screens: the panel layout, the privacy/experience defaults, and importing
// data from another browser or a bookmark file. Finishing (or skipping) writes
// the settings and marks the profile as onboarded; the main process only
// re-asks while that flag is still false.
//
// The pure helpers here are exported so the wizard's layout and setting
// translation can be tested without Electron.

const { PANEL_LAYOUT_THEMES, getPanelLayoutTheme } = require('./panel-layout-themes');
const { getSharedThemeCss, getSharedScrollMaskScript } = require('./src/components/shared-ui');
const elements = require('./src/components/elements');
const { getLogoDataUrl } = require('./shared-utils');

// Settings that only appear once a profile has actually been used. A profile
// with none of them is a fresh install and should see the wizard.
const PROFILE_MARKER_KEYS = ['theme', 'searchEngine', 'homeUrl', 'language', 'sidebarWidth'];

const CHOICE_WIDGETS = {
  pinned: { id: 'pinned', type: 'pinned', extra: { display: 'icons' } },
  bookmarks: { id: 'bookmarks', type: 'bookmarks', extra: { display: 'full' } },
  activeWidgets: { id: 'active-widgets', type: 'active' },
  downloads: { id: 'downloads-btn', type: 'system' },
  history: { id: 'history-btn', type: 'system' }
};

const COOKIE_CHOICES = ['incognito', 'all', 'allow'];
const SEARCH_ENGINES = ['google', 'duckduckgo', 'bing', 'brave', 'ecosia'];

// The wizard starts from these: tabs in the left sidebar with the link bar on
// top, and the Balanced privacy preset.
const DEFAULT_LAYOUT_ID = 'napture';
const DEFAULT_EXPERIENCE_PRESET = 'balanced';

const EXPERIENCE_DEFAULTS = {
  adBlock: true,
  httpsOnly: true,
  doNotTrack: true,
  blockCookies: 'incognito',
  searchEngine: 'duckduckgo',
  enableAnimations: true
};

const EXPERIENCE_PRESETS = [
  {
    id: 'balanced',
    name: 'Balanced',
    description: 'Block ads and trackers, upgrade connections to HTTPS, and keep third-party cookies out of normal browsing.',
    values: { adBlock: true, httpsOnly: true, doNotTrack: true, blockCookies: 'incognito' }
  },
  {
    id: 'strict',
    name: 'Strict',
    description: 'Everything in Balanced, plus block all third-party cookies. Some site sign-ins and embeds may need an exception.',
    values: { adBlock: true, httpsOnly: true, doNotTrack: true, blockCookies: 'all' }
  },
  {
    id: 'relaxed',
    name: 'Relaxed',
    description: 'Leave blocking and upgrades off so sites load exactly as their authors wrote them.',
    values: { adBlock: false, httpsOnly: false, doNotTrack: false, blockCookies: 'allow' }
  }
];

// The same targets Settings offers: everything at once, then the three
// browsers Napture can read directly.
const IMPORT_BROWSERS = [
  { id: 'all', name: 'Everything detected' },
  { id: 'chrome', name: 'Google Chrome' },
  { id: 'edge', name: 'Microsoft Edge' },
  { id: 'firefox', name: 'Mozilla Firefox' }
];

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeWidgetChoices(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = {};
  for (const key of Object.keys(CHOICE_WIDGETS)) {
    out[key] = source[key] === undefined ? true : source[key] !== false;
  }
  return out;
}

function widgetForChoice(spec) {
  return Object.assign({ id: spec.id, type: spec.type, enabled: true }, spec.extra || {});
}

function layoutHasWidget(layout, id) {
  return layout.panels.some((panel) => Array.isArray(panel.widgets) && panel.widgets.some((widget) => widget && widget.id === id));
}

function pickHostPanel(panels) {
  return panels.find((panel) => panel && panel.edge === 'left')
    || panels.find((panel) => Array.isArray(panel.widgets) && panel.widgets.some((widget) => widget && widget.id === 'address-container'))
    || panels[0]
    || null;
}

// Applies the wizard's widget checkboxes to a preset layout. Widgets the user
// turned off are removed wherever they appear; ones they turned on are added to
// the natural host panel (sidebar if the layout has one, otherwise the link
// bar). The mandatory brand and address widgets are restored if a future preset
// ever omits them.
function applyWidgetChoices(layout, choices) {
  if (!layout || !Array.isArray(layout.panels)) return layout;
  const copy = cloneJson(layout);
  const enabled = normalizeWidgetChoices(choices);

  for (const panel of copy.panels) {
    if (!panel || typeof panel !== 'object') continue;
    if (!Array.isArray(panel.widgets)) panel.widgets = [];
    panel.widgets = panel.widgets.filter((widget) => {
      if (!widget || !widget.id) return false;
      for (const [key, spec] of Object.entries(CHOICE_WIDGETS)) {
        if (spec.id === widget.id) return enabled[key];
      }
      return true;
    });
  }

  for (const [key, spec] of Object.entries(CHOICE_WIDGETS)) {
    if (!enabled[key] || layoutHasWidget(copy, spec.id)) continue;
    const host = pickHostPanel(copy.panels);
    if (!host) break;
    const widget = widgetForChoice(spec);
    const windowControlsIndex = host.widgets.findIndex((entry) => entry && entry.id === 'window-controls');
    if (host.edge === 'top' && windowControlsIndex >= 0) {
      host.widgets.splice(windowControlsIndex, 0, widget);
    } else {
      host.widgets.push(widget);
    }
  }

  for (const panel of copy.panels) {
    if (!panel || !Array.isArray(panel.widgets)) continue;
    for (const required of [{ id: 'brand-menu-btn', type: 'brand' }, { id: 'address-container', type: 'urlbar' }]) {
      if (layoutHasWidget(copy, required.id)) continue;
      panel.widgets.push(Object.assign({ enabled: true }, required));
    }
  }

  return copy;
}

function normalizeExperience(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const out = { ...EXPERIENCE_DEFAULTS };
  for (const key of ['adBlock', 'httpsOnly', 'doNotTrack', 'enableAnimations']) {
    if (source[key] !== undefined) out[key] = source[key] !== false;
  }
  if (COOKIE_CHOICES.includes(source.blockCookies)) out.blockCookies = source.blockCookies;
  if (SEARCH_ENGINES.includes(source.searchEngine)) out.searchEngine = source.searchEngine;
  return out;
}

// Turns the wizard's state into the settings rows to persist. `skip` means the
// user asked to get out of onboarding without changing anything, so only the
// completion flag is written.
function buildOnboardingSettings(choices) {
  const input = choices && typeof choices === 'object' ? choices : {};
  if (input.skip === true) return { onboardingComplete: true };

  const preset = getPanelLayoutTheme(input.layout) || getPanelLayoutTheme(DEFAULT_LAYOUT_ID) || PANEL_LAYOUT_THEMES[0];
  const layout = applyWidgetChoices(preset.layout, input.widgets);
  const experience = normalizeExperience(input.experience);

  return {
    onboardingComplete: true,
    // Off unless the user turned it on: the answer is saved with the rest of
    // setup choices, so a skipped or abandoned setup leaves it off.
    telemetry: input.telemetry === true,
    panelLayout: JSON.stringify(layout),
    adBlock: experience.adBlock,
    httpsOnly: experience.httpsOnly,
    doNotTrack: experience.doNotTrack,
    blockCookies: experience.blockCookies,
    searchEngine: experience.searchEngine,
    enableAnimations: experience.enableAnimations
  };
}

// Marks the profile onboarded on first launch. An existing profile (one that
// already saved any preference) is treated as already onboarded, so updating
// Napture never drops someone into the wizard over their existing setup.
function ensureOnboardingState({ getSetting, setSetting }) {
  const stored = getSetting('onboardingComplete', null);
  if (stored === true || stored === false) return stored;
  const hasProfile = PROFILE_MARKER_KEYS.some((key) => getSetting(key, null) !== null);
  try { setSetting('onboardingComplete', hasProfile); } catch (e) {}
  return hasProfile;
}

function persistOnboardingChoices(choices, setSetting, broadcastSettingChanged, startTelemetry) {
  const settings = buildOnboardingSettings(choices);
  for (const [key, value] of Object.entries(settings)) {
    try { setSetting(key, value); } catch (e) {}
    try { if (typeof broadcastSettingChanged === 'function') broadcastSettingChanged(key, value); } catch (e) {}
  }
  try { setSetting('settings_last_modified', Date.now()); } catch (e) {}
  if (settings.telemetry === true && typeof startTelemetry === 'function') {
    try { startTelemetry(); } catch (e) {}
  }
  return { success: true, settings };
}

// `complete-onboarding` only saves, so choices can be persisted without
// leaving setup. `onboarding:finish` is the way out: the main process swaps
// the window for the browser once the choices are written.
function registerOnboardingIpc({ ipcMain, setSetting, broadcastSettingChanged, finishOnboarding, closeOnboardingWindow, startTelemetry }) {
  ipcMain.handle('complete-onboarding', (event, choices) => (
    persistOnboardingChoices(choices, setSetting, broadcastSettingChanged, startTelemetry)
  ));

  ipcMain.handle('onboarding:finish', (event, choices) => {
    const result = persistOnboardingChoices(choices, setSetting, broadcastSettingChanged, startTelemetry);
    // Let the reply leave before this window is replaced by the browser.
    setImmediate(() => {
      try {
        if (typeof finishOnboarding === 'function') finishOnboarding();
      } catch (e) {
        console.error('Failed to open the browser after setup:', e);
      }
    });
    return result;
  });

  ipcMain.on('onboarding:close', () => {
    try {
      if (typeof closeOnboardingWindow === 'function') closeOnboardingWindow();
    } catch (e) {}
  });
}

// Each widget type maps to the chip the layout thumbnail draws for it. `count`
// groups chips that read as one control, like the window buttons.
const PREVIEW_CHIPS = {
  brand: { chip: 'brand' },
  urlbar: { chip: 'address' },
  tabs: { chip: 'tab' },
  pinned: { chip: 'pin', count: 3 },
  bookmarks: { chip: 'bookmark' },
  active: { chip: 'item' },
  system: { chip: 'button' },
  'window-controls': { chip: 'window', count: 3 },
  spacer: { chip: 'spacer' },
  separator: { chip: 'divider' }
};

function previewChip(chip, count) {
  let out = '';
  for (let i = 0; i < (count || 1); i += 1) {
    out += `<span class="nb-layout-preview__chip nb-layout-preview__chip--${chip}"></span>`;
  }
  return out;
}

// `axis` is the panel's direction: a top panel is a row of chips, the left
// panel is a column of them.
function previewPanelChips(panel, axis) {
  const widgets = Array.isArray(panel && panel.widgets) ? panel.widgets : [];
  return widgets.map((widget) => {
    const spec = PREVIEW_CHIPS[widget && widget.type] || PREVIEW_CHIPS.system;
    const chips = previewChip(spec.chip, spec.count);
    if (axis === 'col' && spec.count) {
      return `<span class="nb-layout-preview__group">${chips}</span>`;
    }
    return chips;
  }).join('');
}

// Draws a preset from its own panels rather than from a generic sketch: one
// strip per top panel, the left panel as a column, and a page area, so the
// three layouts read differently at a glance.
function buildLayoutPreview(layout) {
  const panels = Array.isArray(layout && layout.panels) ? layout.panels : [];
  const strips = panels
    .filter((panel) => panel && panel.edge === 'top')
    .map((panel) => `<span class="nb-layout-preview__strip">${previewPanelChips(panel, 'row')}</span>`)
    .join('');
  const side = panels.find((panel) => panel && panel.edge === 'left');
  const column = side
    ? `<span class="nb-layout-preview__col">${previewPanelChips(side, 'col')}</span>`
    : '';
  const page = '<span class="nb-layout-preview__page">'
    + '<span class="nb-layout-preview__line"></span>'
    + '<span class="nb-layout-preview__line"></span>'
    + '<span class="nb-layout-preview__line"></span>'
    + '</span>';
  return `<span class="nb-layout-preview" aria-hidden="true">${strips}<span class="nb-layout-preview__main">${column}${page}</span></span>`;
}

// Builds the wizard window from the same tokens and .nb-* components as
// Settings, History and Downloads. The design system is inlined once; the
// <style> below only composes layout (grid tracks, widths, the draggable
// titlebar) and never introduces a colour, radius, shadow or duration of its
// own.
function buildOnboardingPage() {
  const presets = PANEL_LAYOUT_THEMES.map((preset) => ({
    id: preset.id,
    name: preset.name,
    description: preset.description
  }));

  const widgetChoices = [
    { key: 'pinned', name: 'Pinned sites', description: 'Keep frequently used sites one click away.' },
    { key: 'bookmarks', name: 'Bookmarks', description: 'Show your bookmark tree in the panel.' },
    { key: 'activeWidgets', name: 'Active widgets', description: 'Media, downloads and browser notices in one spot.' },
    { key: 'downloads', name: 'Downloads button', description: 'Open recent downloads from the panel.' },
    { key: 'history', name: 'History button', description: 'Open browsing history from the panel.' }
  ];

  const data = {
    presets,
    widgetChoices,
    experiencePresets: EXPERIENCE_PRESETS,
    experienceDefaults: EXPERIENCE_DEFAULTS,
    searchEngines: [
      { id: 'duckduckgo', name: 'DuckDuckGo' },
      { id: 'google', name: 'Google' },
      { id: 'bing', name: 'Microsoft Bing' },
      { id: 'brave', name: 'Brave Search' },
      { id: 'ecosia', name: 'Ecosia' }
    ],
    browsers: IMPORT_BROWSERS
  };

  const presetCards = PANEL_LAYOUT_THEMES.map((preset) => {
    const selected = preset.id === DEFAULT_LAYOUT_ID;
    return `
        <button type="button" class="nb-card nb-card--interactive ob-option${selected ? ' is-selected' : ''}" data-layout="${escapeHtml(preset.id)}" aria-pressed="${selected ? 'true' : 'false'}">
          ${buildLayoutPreview(preset.layout)}
          <span class="nb-card__title">${escapeHtml(preset.name)}</span>
          <span class="nb-card__desc">${escapeHtml(preset.description)}</span>
        </button>`;
  }).join('');

  const widgetRows = widgetChoices.map((choice) => `
            <label class="nb-list-item ob-setting">
              <span class="nb-list-item__body">
                <span class="nb-list-item__title">${escapeHtml(choice.name)}</span>
                <span class="nb-list-item__desc">${escapeHtml(choice.description)}</span>
              </span>
              ${elements.switchControl({ wrapper: 'span', checked: true, attrs: { 'data-widget': choice.key } })}
            </label>`).join('');

  const experienceSegment = elements.segmented({
    id: 'experience-grid',
    ariaLabel: 'Privacy preset',
    items: EXPERIENCE_PRESETS.map((preset) => ({
      label: preset.name,
      active: preset.id === DEFAULT_EXPERIENCE_PRESET,
      attrs: { 'data-experience': preset.id }
    }))
  });

  const browserButtons = IMPORT_BROWSERS.map((browser) => `
            <button type="button" class="nb-list-item" data-browser="${escapeHtml(browser.id)}">
              <span class="nb-list-item__body"><span class="nb-list-item__title">${escapeHtml(browser.name)}</span></span>
              <span class="nb-list-item__trailing">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
              </span>
            </button>`).join('');

  const searchOptions = data.searchEngines
    .map((engine) => `<option value="${escapeHtml(engine.id)}">${escapeHtml(engine.name)}</option>`)
    .join('');

  // The document is loaded from userData, so the logo travels with it as a data
  // URL instead of through the napture:// protocol.
  const logo = getLogoDataUrl();
  const logoMarkup = logo ? `<img class="ob-logo" src="${logo}" alt="">` : '';

  const stepIcons = [
    '<circle cx="12" cy="12" r="9"></circle><path d="M12 8v4l2.5 2.5"></path>',
    '<rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line>',
    '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>',
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line>',
    '<path d="M20 6L9 17l-5-5"></path>'
  ];
  const stepNames = ['Welcome', 'Panels & widgets', 'Experience', 'Import', 'Finish'];
  const stepItems = stepNames.map((name, index) => elements.navItem({
    tag: 'button',
    label: name,
    icon: stepIcons[index],
    active: index === 0,
    attrs: { 'data-step-label': index }
  })).join('');

  const payload = JSON.stringify(data).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en" data-nb-surface="chrome">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; img-src data:; font-src https://fonts.gstatic.com data:;">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
  <title>Set up Napture</title>
  <style>
    /* Tokens, reset and component library: napture/styles/design-system.css */
    ${getSharedThemeCss()}

    /* A standalone window, not a tab page: the chrome surface is opaque, so the
       shell paints its own background instead of showing the window behind it. */
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    /* The window owns the whole document, so paint a shell like the What's New
       and updater windows instead of a page inside the browser chrome. */
    html { height: 100%; }
    body {
      margin: 0;
      height: 100%;
      overflow: hidden;
      background: var(--nb-bg-app);
      color: var(--nb-text-primary);
      font-family: var(--nb-font-sans);
      font-size: var(--nb-text-base);
      line-height: var(--nb-leading-normal);
      -webkit-font-smoothing: antialiased;
    }

    ::-webkit-scrollbar { width: 10px; height: 10px; }
    ::-webkit-scrollbar-thumb {
      background: var(--nb-bg-hover);
      border: 3px solid transparent;
      border-radius: 999px;
      background-clip: padding-box;
    }

    .ob-shell {
      height: 100%;
      display: flex;
      flex-direction: column;
      background:
        radial-gradient(120% 90% at 0% -20%, var(--nb-accent-soft) 0%, rgba(127, 140, 255, 0) 55%),
        linear-gradient(180deg, var(--nb-bg-panel-solid) 0%, var(--nb-bg-app) 100%);
    }

    /* Window chrome, matching What's New and the updater: a draggable titlebar
       the page paints, with controls outside the drag region. */
    .ob-titlebar {
      flex: none;
      display: flex;
      align-items: center;
      gap: var(--nb-space-5);
      padding: 14px 18px;
      border-bottom: 1px solid var(--nb-border-subtle);
      -webkit-app-region: drag;
    }
    .ob-titlebar-brand {
      display: flex;
      align-items: center;
      gap: var(--nb-space-4);
      min-width: 0;
    }
    .ob-logo {
      width: 24px;
      height: 24px;
      object-fit: contain;
      filter: drop-shadow(0 2px 6px var(--nb-accent-glow));
    }
    .ob-titlebar-name {
      font-family: var(--nb-font-display);
      font-size: var(--nb-text-sm);
      font-weight: var(--nb-weight-semibold);
      letter-spacing: -0.01em;
      color: var(--nb-text-primary);
    }
    .ob-titlebar-spacer { flex: 1; }
    .ob-main { flex: 1; min-height: 0; display: flex; }

    /* Flush step rail, like the Settings sidebar. It is part of the window, not
       a floating card. */
    .ob-rail {
      flex: none;
      width: 212px;
      display: flex;
      flex-direction: column;
      gap: var(--nb-space-4);
      padding: var(--nb-space-5) var(--nb-space-3) var(--nb-space-6);
      border-right: 1px solid var(--nb-border-subtle);
      background: color-mix(in srgb, var(--nb-bg-panel-solid) 55%, transparent);
      overflow-y: auto;
    }
    .ob-rail .nb-nav { padding: 0; overflow: visible; }
    .ob-rail .nb-nav__item { color: var(--nb-text-secondary); }
    .ob-rail .nb-nav__item.is-done { color: var(--nb-text-muted); }
    /* The nav rows are buttons here; the component only styles <li>-like hosts,
       so drop the UA button plate and let the hover/active rules show through. */
    button.nb-nav__item {
      background: transparent;
      font: inherit;
      font-size: var(--nb-text-base);
      text-align: left;
      width: 100%;
    }

    .ob-content { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .ob-body { flex: 1; min-height: 0; overflow-y: auto; padding: 26px 30px 34px; }
    .ob-screens { max-width: 760px; }

    .ob-kicker {
      margin: 0 0 6px;
      font-size: var(--nb-text-2xs);
      font-weight: var(--nb-weight-bold);
      letter-spacing: var(--nb-tracking-wide);
      text-transform: uppercase;
      color: var(--nb-accent);
    }
    .ob-title {
      margin: 0 0 6px;
      font-family: var(--nb-font-display);
      font-size: var(--nb-text-2xl);
      font-weight: var(--nb-weight-bold);
      line-height: var(--nb-leading-tight);
      letter-spacing: var(--nb-tracking-tight);
      color: var(--nb-text-primary);
    }
    .ob-lede {
      max-width: 62ch;
      margin: 0 0 24px;
      color: var(--nb-text-secondary);
      font-size: var(--nb-text-sm);
      line-height: var(--nb-leading-relaxed);
    }
    .ob-screen[hidden] { display: none !important; }

    .ob-features .nb-list-item { cursor: default; }

    .ob-section { margin-top: var(--nb-space-8); }
    .ob-section:first-child { margin-top: 0; }

    .ob-options {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: var(--nb-space-4);
    }
    .ob-option {
      padding: var(--nb-space-5);
      gap: var(--nb-space-3);
      text-align: left;
      font: inherit;
      color: inherit;
    }
    .ob-setting { cursor: pointer; }
    .ob-preset-desc { margin: var(--nb-space-4) 0 0; max-width: 62ch; }
    .ob-field-row { cursor: default; }
    .ob-field-row .nb-select { width: auto; min-width: 200px; max-width: 55%; flex-shrink: 0; }

    .ob-browser-actions { margin-top: var(--nb-space-4); }

    .ob-summary .nb-list-item { cursor: default; }
    /* The summary value takes the trailing side and wraps when it is long. */
    .ob-summary .nb-list-item__trailing {
      max-width: 55%;
      text-align: right;
      line-height: var(--nb-leading-normal);
    }

    .ob-footer {
      flex: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--nb-space-4);
      padding: 14px 20px;
      border-top: 1px solid var(--nb-border-subtle);
    }
    .ob-footer-actions { display: flex; align-items: center; gap: var(--nb-space-3); min-width: 0; }
    .ob-status { min-height: 16px; }

    /* The import modal reports progress and results, so it must be readable the
       moment it opens. No fade-in (a short import finished before it became
       visible) and no backdrop blur (the scrim could catch the dialog itself,
       leaving a blurred window with no popup). */
    .ob-overlay {
      animation: none;
      backdrop-filter: none;
      -webkit-backdrop-filter: none;
    }
    .ob-overlay .nb-modal__dialog { position: relative; z-index: 1; }
    .ob-overlay .nb-modal__body { padding: var(--nb-space-6) 0 0; }
    .ob-overlay .nb-spinner { margin-bottom: var(--nb-space-6); }
    .ob-overlay .nb-modal__footer { justify-content: center; margin-top: var(--nb-space-7); }
    .ob-overlay .btn { min-width: 88px; }

    @media (max-width: 900px) {
      .ob-main { flex-direction: column; }
      .ob-rail {
        width: auto;
        flex-direction: row;
        align-items: center;
        gap: var(--nb-space-2);
        padding: var(--nb-space-3) var(--nb-space-4);
        border-right: 0;
        border-bottom: 1px solid var(--nb-border-subtle);
        overflow-x: auto;
      }
      .ob-rail .nb-nav { flex-direction: row; min-width: 0; }
      .ob-rail .nb-nav__item { white-space: nowrap; }
      .ob-body { padding: var(--nb-space-6); }
      .ob-options { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <div class="ob-shell">
    <header class="ob-titlebar">
      <div class="ob-titlebar-brand">
        ${logoMarkup}
        <span class="ob-titlebar-name">Napture</span>
      </div>
      <div class="ob-titlebar-spacer"></div>
      ${elements.iconButton({ icon: 'x', label: 'Close setup', title: 'Close setup', id: 'close' })}
    </header>

    <div class="ob-main">
      <aside class="ob-rail">
        <nav class="nb-nav" id="steps" aria-label="Setup steps">${stepItems}
        </nav>
      </aside>

      <section class="ob-content">
        <div class="ob-body nb-scroll">
          <p class="ob-kicker" id="step-count">Step 1 of 5</p>
          <div class="ob-screens">
            <section class="ob-screen" data-screen="0">
                <h1 class="ob-title">Welcome to Napture</h1>
                <p class="ob-lede">Let's shape the browser around the way you work. This takes about a minute, and nothing is final &mdash; everything lives in Settings afterwards.</p>
                <div class="nb-card nb-card--list ob-features">
                  <div class="nb-list-item">
                    <span class="nb-list-item__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line></svg></span>
                    <span class="nb-list-item__body">
                      <span class="nb-list-item__title">Panels and widgets, your way</span>
                      <span class="nb-list-item__meta">Pick a layout, then keep only the widgets that earn their space.</span>
                    </span>
                  </div>
                  <div class="nb-list-item">
                    <span class="nb-list-item__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg></span>
                    <span class="nb-list-item__body">
                      <span class="nb-list-item__title">Bring your data along</span>
                      <span class="nb-list-item__meta">Import bookmarks and history from another browser, or from a bookmarks file.</span>
                    </span>
                  </div>
                  <div class="nb-list-item">
                    <span class="nb-list-item__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg></span>
                    <span class="nb-list-item__body">
                      <span class="nb-list-item__title">Privacy on your terms</span>
                      <span class="nb-list-item__meta">Ad and tracker blocking, HTTPS upgrades and cookie rules, chosen once.</span>
                    </span>
                  </div>
                </div>
                <section class="nb-section ob-section">
                  <header class="nb-section__header">
                    <h2 class="nb-section__title">Help improve Napture</h2>
                    <p class="nb-section__desc">Optional, and off unless you turn it on.</p>
                  </header>
                  <div class="nb-card nb-card--list">
                    <label class="nb-list-item ob-setting">
                      <span class="nb-list-item__body">
                        <span class="nb-list-item__title">Send crash reports and basic usage data</span>
                        <span class="nb-list-item__desc">Sends the Napture version, channel, commit, platform, architecture and crash stack traces. No page contents.</span>
                      </span>
                      ${elements.switchControl({ wrapper: 'span', checked: false, attrs: { 'data-telemetry': '' } })}
                    </label>
                  </div>
                </section>
              </section>

              <section class="ob-screen" data-screen="1" hidden>
                <h1 class="ob-title">Set up your panels</h1>
                <p class="ob-lede">Choose the starting layout. It decides where tabs, the address bar and your tools live; you can drag widgets around and save your own layout later.</p>
                <div class="ob-options" id="layout-grid">${presetCards}
                </div>
                <section class="nb-section ob-section">
                  <header class="nb-section__header">
                    <h2 class="nb-section__title">Widgets to include</h2>
                    <p class="nb-section__desc">Everything can be added or removed from the panel editor later.</p>
                  </header>
                  <div class="nb-card nb-card--list" id="widget-list">${widgetRows}
                  </div>
                </section>
              </section>

              <section class="ob-screen" data-screen="2" hidden>
                <h1 class="ob-title">How should Napture behave?</h1>
                <p class="ob-lede">Start from a preset, then fine-tune. These become your defaults for every normal tab.</p>
                ${experienceSegment}
                <p class="nb-list-item__desc ob-preset-desc" id="experience-desc"></p>

                <section class="nb-section ob-section">
                  <header class="nb-section__header">
                    <h2 class="nb-section__title">Privacy</h2>
                    <p class="nb-section__desc">Blocking and connection defaults for every site.</p>
                  </header>
                  <div class="nb-card nb-card--list">
                    <label class="nb-list-item ob-setting">
                      <span class="nb-list-item__body">
                        <span class="nb-list-item__title">Ad &amp; tracker blocker</span>
                        <span class="nb-list-item__desc">Blocks ads and common trackers with filter lists, including YouTube video ads.</span>
                      </span>
                      ${elements.switchControl({ wrapper: 'span', checked: true, attrs: { 'data-setting': 'adBlock' } })}
                    </label>
                    <label class="nb-list-item ob-setting">
                      <span class="nb-list-item__body">
                        <span class="nb-list-item__title">HTTPS-only mode</span>
                        <span class="nb-list-item__desc">Upgrades insecure http:// addresses to https:// whenever a site supports it.</span>
                      </span>
                      ${elements.switchControl({ wrapper: 'span', checked: true, attrs: { 'data-setting': 'httpsOnly' } })}
                    </label>
                    <label class="nb-list-item ob-setting">
                      <span class="nb-list-item__body">
                        <span class="nb-list-item__title">Send Do Not Track</span>
                        <span class="nb-list-item__desc">Asks sites not to track you. Honoured by some sites, ignored by others.</span>
                      </span>
                      ${elements.switchControl({ wrapper: 'span', checked: true, attrs: { 'data-setting': 'doNotTrack' } })}
                    </label>
                    <div class="nb-list-item ob-field-row">
                      <span class="nb-list-item__body">
                        <span class="nb-list-item__title">Third-party cookies</span>
                        <span class="nb-list-item__desc">Storage used by embedded content and cross-site sign-in.</span>
                      </span>
                      <select class="nb-select" id="block-cookies" aria-label="Third-party cookies">
                        <option value="incognito">Block in private windows only</option>
                        <option value="all">Block all third-party cookies</option>
                        <option value="allow">Allow all cookies</option>
                      </select>
                    </div>
                  </div>
                </section>

                <section class="nb-section ob-section">
                  <header class="nb-section__header">
                    <h2 class="nb-section__title">Everyday experience</h2>
                  </header>
                  <div class="nb-card nb-card--list">
                    <div class="nb-list-item ob-field-row">
                      <span class="nb-list-item__body">
                        <span class="nb-list-item__title">Search engine</span>
                        <span class="nb-list-item__desc">Used when you type a query in the address bar.</span>
                      </span>
                      <select class="nb-select" id="search-engine" aria-label="Search engine">${searchOptions}
                      </select>
                    </div>
                    <label class="nb-list-item ob-setting">
                      <span class="nb-list-item__body">
                        <span class="nb-list-item__title">Interface animations</span>
                        <span class="nb-list-item__desc">Smooth transitions for tabs, panels and menus.</span>
                      </span>
                      ${elements.switchControl({ wrapper: 'span', checked: true, attrs: { 'data-setting': 'enableAnimations' } })}
                    </label>
                  </div>
                </section>
              </section>

              <section class="ob-screen" data-screen="3" hidden>
                <h1 class="ob-title">Bring your data with you</h1>
                <p class="ob-lede">Import bookmarks and history from a browser on this computer, or from an exported bookmarks file. Everything stays on this computer, and you can import from more than one browser.</p>
                <div class="nb-card nb-card--list" id="browser-grid">${browserButtons}
                </div>
                <div class="nb-card nb-card--list nb-u-mt-4">
                  <label class="nb-list-item ob-setting">
                    <span class="nb-list-item__body">
                      <span class="nb-list-item__title">Bookmarks</span>
                      <span class="nb-list-item__desc">Folders and links, keeping their structure.</span>
                    </span>
                    <span class="nb-switch"><input type="checkbox" data-import="bookmarks" checked><span class="nb-switch__track"></span></span>
                  </label>
                  <label class="nb-list-item ob-setting">
                    <span class="nb-list-item__body">
                      <span class="nb-list-item__title">Browsing history</span>
                      <span class="nb-list-item__desc">Recent pages, so the address bar already knows your habits.</span>
                    </span>
                    <span class="nb-switch"><input type="checkbox" data-import="history" checked><span class="nb-switch__track"></span></span>
                  </label>
                  <label class="nb-list-item ob-setting">
                    <span class="nb-list-item__body">
                      <span class="nb-list-item__title">Cookies and sign-ins</span>
                      <span class="nb-list-item__desc">Best effort; some sites still ask you to sign in again.</span>
                    </span>
                    <span class="nb-switch"><input type="checkbox" data-import="cookies"><span class="nb-switch__track"></span></span>
                  </label>
                </div>
                <button type="button" class="nb-btn nb-btn--block ob-browser-actions" id="import-file">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                  Choose a bookmarks file&hellip;
                </button>
              </section>

              <section class="ob-screen" data-screen="4" hidden>
                <h1 class="ob-title">You're all set</h1>
                <p class="ob-lede">Here's what Napture will start with. You can revisit any of this from Settings at any time.</p>
                <div class="nb-card nb-card--list ob-summary" id="summary"></div>
              </section>
          </div>
        </div>

        <footer class="ob-footer">
          <div class="ob-footer-actions">
            ${elements.button({ label: 'Skip setup', variant: 'ghost', size: 'sm', id: 'skip' })}
            <span class="nb-u-muted nb-u-text-xs ob-status" id="status" role="status"></span>
          </div>
          <div class="ob-footer-actions">
            ${elements.button({ label: 'Back', variant: 'ghost', id: 'back', attrs: { hidden: true } })}
            ${elements.button({ label: "Let's set it up", variant: 'primary', id: 'next' })}
          </div>
        </footer>
      </section>
    </div>
  </div>

  <div class="nb-modal is-hidden ob-overlay" id="overlay" role="dialog" aria-modal="true" aria-labelledby="overlay-title">
    <div class="nb-modal__dialog nb-modal__dialog--sm">
      <div class="nb-modal__body nb-u-text-center">
        <span class="nb-spinner" id="overlay-spinner"></span>
        <div class="nb-modal__title" id="overlay-title">Setting things up</div>
        <p class="nb-modal__desc" id="overlay-desc">Saving your choices&hellip;</p>
      </div>
      <footer class="nb-modal__footer">
        ${elements.button({ label: 'Done', variant: 'primary', id: 'overlay-ok', attrs: { hidden: true } })}
      </footer>
    </div>
  </div>

<script>
(function () {
  var DATA = ${payload};
  var STEP_COUNT = 5;
  var state = {
    step: 0,
    layout: '${DEFAULT_LAYOUT_ID}',
    widgets: { pinned: true, bookmarks: true, activeWidgets: true, downloads: true, history: true },
    experience: Object.assign({ preset: '${DEFAULT_EXPERIENCE_PRESET}' }, DATA.experienceDefaults),
    importTypes: { bookmarks: true, history: true, cookies: false },
    // The telemetry question starts off; only an explicit answer turns it on.
    telemetry: false,
    importTarget: null,
    busy: false
  };

  var screens = Array.prototype.slice.call(document.querySelectorAll('[data-screen]'));
  var stepItems = Array.prototype.slice.call(document.querySelectorAll('[data-step-label]'));
  var stepCount = document.getElementById('step-count');
  var skipButton = document.getElementById('skip');
  var backButton = document.getElementById('back');
  var nextButton = document.getElementById('next');
  var status = document.getElementById('status');
  var experienceDesc = document.getElementById('experience-desc');
  var overlay = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayDesc = document.getElementById('overlay-desc');
  var overlaySpinner = document.getElementById('overlay-spinner');
  var overlayOk = document.getElementById('overlay-ok');
  var labels = ["Let's set it up", 'Continue', 'Continue', 'Continue to finish', 'Start browsing'];
  // The standalone window bridge; the wizard never loads as a tab.
  var api = window.naptureOnboarding || null;

  function escapeText(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function setStatus(message, isError) {
    status.textContent = message || '';
    status.className = isError ? 'nb-error nb-u-text-xs ob-status' : 'nb-u-muted nb-u-text-xs ob-status';
  }

  // A spinning modal means work in progress (no button); otherwise it shows a
  // result and waits for the user to dismiss it.
  function showOverlay(title, desc, spinning) {
    overlayTitle.textContent = title;
    overlayDesc.textContent = desc;
    overlaySpinner.style.display = spinning === false ? 'none' : 'block';
    overlayOk.hidden = spinning !== false;
    overlay.classList.remove('is-hidden');
  }

  function hideOverlay() {
    overlay.classList.add('is-hidden');
  }

  function overlayVisible() {
    return !overlay.classList.contains('is-hidden');
  }

  function widgetEnabledCount() {
    return Object.keys(state.widgets).filter(function (key) { return state.widgets[key]; }).length;
  }

  function currentExperiencePreset() {
    return DATA.experiencePresets.filter(function (entry) { return entry.id === state.experience.preset; })[0];
  }

  function privacySummary() {
    var parts = [];
    parts.push(state.experience.adBlock ? 'Ads and trackers blocked' : 'Ad blocking off');
    parts.push(state.experience.httpsOnly ? 'HTTPS-only' : 'HTTPS upgrades off');
    parts.push(state.experience.doNotTrack ? 'Do Not Track on' : 'Do Not Track off');
    var cookieLabels = { incognito: 'Third-party cookies in private only', all: 'All third-party cookies blocked', allow: 'All cookies allowed' };
    parts.push(cookieLabels[state.experience.blockCookies] || cookieLabels.incognito);
    return parts.join(' \\u00b7 ');
  }

  function renderSummary() {
    var preset = DATA.presets.filter(function (entry) { return entry.id === state.layout; })[0] || DATA.presets[0];
    var engine = DATA.searchEngines.filter(function (entry) { return entry.id === state.experience.searchEngine; })[0];
    var importLabel = 'Start fresh \\u2014 no import';
    if (state.importTarget) {
      if (state.importTarget === 'file') importLabel = 'Bookmarks from a file';
      else {
        var browser = DATA.browsers.filter(function (entry) { return entry.id === state.importTarget; })[0];
        importLabel = browser ? browser.name : state.importTarget;
      }
    }
    var rows = [
      ['Panel layout', preset.name],
      ['Widgets', widgetEnabledCount() + ' of ' + DATA.widgetChoices.length + ' included'],
      ['Privacy', privacySummary()],
      ['Search engine', engine ? engine.name : state.experience.searchEngine],
      ['Import', importLabel]
    ];
    document.getElementById('summary').innerHTML = rows.map(function (row) {
      return '<div class="nb-list-item"><span class="nb-list-item__body"><span class="nb-list-item__title">' + escapeText(row[0]) + '</span></span><span class="nb-list-item__trailing nb-u-text-xs">' + escapeText(row[1]) + '</span></div>';
    }).join('');
  }

  function renderExperienceDesc() {
    var preset = currentExperiencePreset();
    experienceDesc.textContent = preset ? preset.description : '';
  }

  function render() {
    screens.forEach(function (screen, index) {
      if (index === state.step) screen.removeAttribute('hidden');
      else screen.setAttribute('hidden', '');
    });
    stepItems.forEach(function (item, index) {
      item.classList.toggle('is-active', index === state.step);
      item.classList.toggle('is-done', index < state.step);
      if (index === state.step) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    });
    stepCount.textContent = 'Step ' + (state.step + 1) + ' of ' + STEP_COUNT;
    backButton.hidden = state.step === 0;
    nextButton.textContent = labels[state.step];
    nextButton.disabled = state.busy;
    skipButton.hidden = state.step === 4;
    if (state.step === 4) renderSummary();
  }

  function selectLayout(id) {
    state.layout = id;
    Array.prototype.forEach.call(document.querySelectorAll('[data-layout]'), function (card) {
      var active = card.getAttribute('data-layout') === id;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function applyExperiencePreset(id) {
    var preset = DATA.experiencePresets.filter(function (entry) { return entry.id === id; })[0];
    if (!preset) return;
    state.experience.preset = id;
    Object.keys(preset.values).forEach(function (key) { state.experience[key] = preset.values[key]; });
    syncExperienceInputs();
    renderExperienceDesc();
    Array.prototype.forEach.call(document.querySelectorAll('[data-experience]'), function (button) {
      var active = button.getAttribute('data-experience') === id;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function syncExperienceInputs() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-setting]'), function (input) {
      var key = input.getAttribute('data-setting');
      input.checked = state.experience[key] !== false;
    });
    document.getElementById('block-cookies').value = state.experience.blockCookies;
    document.getElementById('search-engine').value = state.experience.searchEngine;
  }

  function choicesPayload(skip) {
    return skip ? { skip: true } : {
      layout: state.layout,
      widgets: state.widgets,
      experience: state.experience,
      telemetry: state.telemetry === true
    };
  }

  // Saves the choices, then lets the main process close this window and open the
  // browser. Finishing and skipping are the only ways out of setup.
  function leave(skip) {
    if (!api || typeof api.finish !== 'function') {
      return Promise.reject(new Error('Napture setup bridge is unavailable'));
    }
    return api.finish(choicesPayload(skip));
  }

  function finish() {
    if (state.busy) return;
    state.busy = true;
    setStatus('');
    showOverlay('Finishing up', 'Saving your layout and preferences\\u2026', true);
    leave(false).then(function () {
      hideOverlay();
    }).catch(function (error) {
      state.busy = false;
      hideOverlay();
      setStatus((error && error.message) || 'Could not save your choices.', true);
      render();
    });
  }

  function skip() {
    if (state.busy) return;
    state.busy = true;
    setStatus('');
    showOverlay('Skipping setup', 'Opening Napture\u2026', true);
    leave(true).then(function () {
      hideOverlay();
    }).catch(function (error) {
      state.busy = false;
      setStatus((error && error.message) || 'Could not skip setup.', true);
    });
  }

  // The importer window that Settings uses shows progress and results here too,
  // so the wizard only waits for it and then goes back to its own window.
  function startImport(target) {
    if (state.busy) return;
    if (!api) {
      showOverlay('Import unavailable', 'This window cannot reach the importer.', false);
      return;
    }
    state.busy = true;
    state.importTarget = target;
    var pending = target === 'file'
      ? api.importBookmarksFile()
      : api.importBrowserData(target, state.importTypes);
    pending.then(function (result) {
      state.busy = false;
      if (result && result.canceled) state.importTarget = null;
    }).catch(function (error) {
      state.busy = false;
      state.importTarget = null;
      showOverlay('Import failed', (error && error.message) || 'The import could not start.', false);
    });
  }

  document.getElementById('layout-grid').addEventListener('click', function (event) {
    var card = event.target.closest('[data-layout]');
    if (card) selectLayout(card.getAttribute('data-layout'));
  });

  document.getElementById('widget-list').addEventListener('change', function (event) {
    var input = event.target.closest('[data-widget]');
    if (input) state.widgets[input.getAttribute('data-widget')] = input.checked;
  });

  document.getElementById('experience-grid').addEventListener('click', function (event) {
    var button = event.target.closest('[data-experience]');
    if (button) applyExperiencePreset(button.getAttribute('data-experience'));
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-setting]'), function (input) {
    input.addEventListener('change', function () {
      state.experience[input.getAttribute('data-setting')] = input.checked;
      Array.prototype.forEach.call(document.querySelectorAll('[data-experience]'), function (button) {
        button.classList.remove('is-active');
        button.setAttribute('aria-pressed', 'false');
      });
    });
  });

  document.getElementById('block-cookies').addEventListener('change', function (event) {
    state.experience.blockCookies = event.target.value;
  });

  document.getElementById('search-engine').addEventListener('change', function (event) {
    state.experience.searchEngine = event.target.value;
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-import]'), function (input) {
    input.addEventListener('change', function () {
      state.importTypes[input.getAttribute('data-import')] = input.checked;
    });
  });

  document.getElementById('browser-grid').addEventListener('click', function (event) {
    var button = event.target.closest('[data-browser]');
    if (button) startImport(button.getAttribute('data-browser'));
  });

  document.getElementById('import-file').addEventListener('click', function () {
    startImport('file');
  });

  backButton.addEventListener('click', function () {
    if (state.step > 0 && !state.busy) {
      state.step -= 1;
      setStatus('');
      render();
    }
  });

  nextButton.addEventListener('click', function () {
    if (state.busy) return;
    if (state.step < 4) {
      state.step += 1;
      setStatus('');
      render();
      return;
    }
    finish();
  });

  skipButton.addEventListener('click', skip);

  var telemetrySwitch = document.querySelector('[data-telemetry]');
  if (telemetrySwitch) {
    telemetrySwitch.addEventListener('change', function () {
      state.telemetry = telemetrySwitch.checked;
    });
  }

  overlayOk.addEventListener('click', hideOverlay);

  var closeButton = document.getElementById('close');
  if (closeButton) closeButton.addEventListener('click', skip);
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    if (overlayVisible()) {
      // A finished import waits for dismissal; a running one does not.
      if (!overlayOk.hidden) hideOverlay();
      return;
    }
    skip();
  });

  renderExperienceDesc();
  syncExperienceInputs();
  render();
})();
</script>
${getSharedScrollMaskScript()}
</body>
</html>`;
}


module.exports = {
  CHOICE_WIDGETS,
  EXPERIENCE_DEFAULTS,
  EXPERIENCE_PRESETS,
  IMPORT_BROWSERS,
  SEARCH_ENGINES,
  COOKIE_CHOICES,
  applyWidgetChoices,
  buildLayoutPreview,
  normalizeExperience,
  buildOnboardingSettings,
  ensureOnboardingState,
  registerOnboardingIpc,
  buildOnboardingPage
};
