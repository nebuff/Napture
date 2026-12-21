// First-run onboarding for Napture.
//
// The wizard is its own window, like What's New and the updater: its document is
// written to userData and loaded by a frameless BrowserWindow from
// onboarding-preload.js, while the browser window steps aside. It opens on a
// "Meet Napture" hero, then walks the profile through the choices that
// otherwise live in separate Settings screens: the panel layout and widgets,
// the search engine, the privacy/experience defaults, and importing data from
// another browser or a bookmark file. There is no skip path in the window;
// finishing writes every choice and marks the profile as onboarded, and the
// main process only re-asks while that flag is still false.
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

// Setup shows each engine as a described card instead of a bare dropdown: the
// wording is the only place a new user learns what happens to a query. Privacy-
// leaning engines come first, and DuckDuckGo stays selected because that is what
// EXPERIENCE_DEFAULTS writes.
const SEARCH_ENGINE_CHOICES = [
  {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    description: 'Privacy-focused. Relies on Bing for results. Promises not to track or profile you.'
  },
  {
    id: 'brave',
    name: 'Brave Search',
    description: 'Privacy-focused. Uses its own index instead of Google or Bing. May show promotions related to Brave services.'
  },
  {
    id: 'ecosia',
    name: 'Ecosia',
    description: 'Uses Bing results and funds tree planting. Sends tracking data to Microsoft.'
  },
  {
    id: 'google',
    name: 'Google',
    description: 'The most widely used engine. Results and suggestions come from Google, with tracking used for advertising.'
  },
  {
    id: 'bing',
    name: 'Microsoft Bing',
    description: "Microsoft's engine. Results come from Bing, with tracking used for advertising."
  }
];
const SEARCH_ENGINES = SEARCH_ENGINE_CHOICES.map((engine) => engine.id);

// Inline brand marks from Simple Icons keep the engine chooser self-contained:
// the page is written to userData and must render before any network request,
// so it cannot fetch favicons. These keep the engine's own colour in both
// themes on purpose; they are identity marks, not Napture surface colours.
const SEARCH_ENGINE_ICONS = {
  duckduckgo: {
    color: '#DE5833',
    path: 'M12 0C5.37 0 0 5.37 0 12s5.37 12 12 12 12-5.37 12-12S18.63 0 12 0zm0 .984C18.083.984 23.016 5.916 23.016 12S18.084 23.016 12 23.016.984 18.084.984 12C.984 5.917 5.916.984 12 .984zm0 .938C6.434 1.922 1.922 6.434 1.922 12c0 4.437 2.867 8.205 6.85 9.55-.237-.82-.776-2.753-1.6-6.052-1.184-4.741-2.064-8.606 2.379-9.813.047-.011.064-.064.03-.093-.514-.467-1.382-.548-2.233-.38a.06.06 0 0 1-.07-.058c0-.011 0-.023.011-.035.205-.286.572-.507.822-.64a1.843 1.843 0 0 0-.607-.335c-.059-.022-.059-.12-.006-.144.006-.006.012-.012.024-.012 1.749-.233 3.586.292 4.49 1.448.011.011.023.017.035.023 2.968.635 3.509 4.837 3.328 5.998a9.607 9.607 0 0 0 2.346-.576c.746-.286 1.008-.222 1.101-.053.1.193-.018.513-.28.81-.496.567-1.393 1.01-2.974 1.137-.546.044-1.029.024-1.445.006-.789-.035-1.339-.059-1.633.39-.192.298-.041.998 1.487 1.22 1.09.157 2.078.047 2.798-.034.643-.07 1.073-.118 1.172.069.21.402-.996 1.207-3.066 1.224-.158 0-.315-.006-.467-.011-1.283-.065-2.227-.414-2.816-.735a.094.094 0 0 1-.035-.017c-.105-.059-.31.045-.188.267.07.134.444.478 1.004.776-.058.466.087 1.184.338 2l.088-.016c.041-.009.087-.019.134-.025.507-.082.775.012.926.175.717-.536 1.913-1.294 2.03-1.154.583.694.66 2.332.53 2.99-.004.012-.017.024-.04.035-.274.117-1.783-.296-1.783-.511-.059-1.075-.26-1.173-.493-1.225h-.156c.006.006.012.018.018.03l.052.12c.093.257.24 1.063.13 1.26-.112.199-.835.297-1.284.303-.443.006-.543-.158-.637-.408-.07-.204-.103-.675-.103-.95a.857.857 0 0 1 .012-.216c-.134.058-.333.193-.397.281-.017.262-.017.682.123 1.149.07.221-1.518 1.164-1.74.99-.227-.181-.634-1.952-.459-2.67-.187.017-.338.075-.42.191-.367.508.093 2.933.582 3.248.257.169 1.54-.553 2.176-1.095.105.145.305.158.553.158.326-.012.782-.06 1.103-.158.192.45.423.972.613 1.388 4.47-1.032 7.803-5.037 7.803-9.82 0-5.566-4.512-10.078-10.078-10.078zm1.791 5.646c-.42 0-.678.146-.795.332-.023.047.047.094.094.07.14-.075.357-.161.701-.156.328.006.516.09.67.159l.023.01c.041.017.088-.03.059-.065-.134-.18-.332-.35-.752-.35zm-5.078.198a1.24 1.24 0 0 0-.522.082c-.454.169-.67.526-.67.76 0 .051.112.057.141.011.081-.123.21-.31.617-.478.408-.17.73-.146.951-.094.047.012.083-.041.041-.07a.989.989 0 0 0-.558-.211zm5.434 1.423a.651.651 0 0 0-.655.647.652.652 0 0 0 1.307 0 .646.646 0 0 0-.652-.647zm.283.262h.008a.17.17 0 0 1 .17.17c0 .093-.077.17-.17.17a.17.17 0 0 1-.17-.17c0-.09.072-.165.162-.17zm-5.358.076a.752.752 0 0 0-.758.758c0 .42.338.758.758.758s.758-.337.758-.758a.756.756 0 0 0-.758-.758zm.328.303h.01c.112 0 .2.089.2.2 0 .11-.088.197-.2.197a.195.195 0 0 1-.197-.198c0-.107.082-.194.187-.199z'
  },
  brave: {
    color: '#FB542B',
    path: 'M15.68 0l2.096 2.38s1.84-.512 2.709.358c.868.87 1.584 1.638 1.584 1.638l-.562 1.381.715 2.047s-2.104 7.98-2.35 8.955c-.486 1.919-.818 2.66-2.198 3.633-1.38.972-3.884 2.66-4.293 2.916-.409.256-.92.692-1.38.692-.46 0-.97-.436-1.38-.692a185.796 185.796 0 01-4.293-2.916c-1.38-.973-1.712-1.714-2.197-3.633-.247-.975-2.351-8.955-2.351-8.955l.715-2.047-.562-1.381s.716-.768 1.585-1.638c.868-.87 2.708-.358 2.708-.358L8.321 0h7.36zm-3.679 14.936c-.14 0-1.038.317-1.758.69-.72.373-1.242.637-1.409.742-.167.104-.065.301.087.409.152.107 2.194 1.69 2.393 1.866.198.175.489.464.687.464.198 0 .49-.29.688-.464.198-.175 2.24-1.759 2.392-1.866.152-.108.254-.305.087-.41-.167-.104-.689-.368-1.41-.741-.72-.373-1.617-.69-1.757-.69zm0-11.278s-.409.001-1.022.206-1.278.46-1.584.46c-.307 0-2.581-.434-2.581-.434S4.119 7.152 4.119 7.849c0 .697.339.881.68 1.243l2.02 2.149c.192.203.59.511.356 1.066-.235.555-.58 1.26-.196 1.977.384.716 1.042 1.194 1.464 1.115.421-.08 1.412-.598 1.776-.834.364-.237 1.518-1.19 1.518-1.554 0-.365-1.193-1.02-1.413-1.168-.22-.15-1.226-.725-1.247-.95-.02-.227-.012-.293.284-.851.297-.559.831-1.304.742-1.8-.089-.495-.95-.753-1.565-.986-.615-.232-1.799-.671-1.947-.74-.148-.068-.11-.133.339-.175.448-.043 1.719-.212 2.292-.052.573.16 1.552.403 1.632.532.079.13.149.134.067.579-.081.445-.5 2.581-.541 2.96-.04.38-.12.63.288.724.409.094 1.097.256 1.333.256s.924-.162 1.333-.256c.408-.093.329-.344.288-.723-.04-.38-.46-2.516-.541-2.961-.082-.445-.012-.45.067-.579.08-.129 1.059-.372 1.632-.532.573-.16 1.845.009 2.292.052.449.042.487.107.339.175-.148.069-1.332.508-1.947.74-.615.233-1.476.49-1.565.986-.09.496.445 1.241.742 1.8.297.558.304.624.284.85-.02.226-1.026.802-1.247.95-.22.15-1.413.804-1.413 1.169 0 .364 1.154 1.317 1.518 1.554.364.236 1.355.755 1.776.834.422.079 1.08-.4 1.464-1.115.384-.716.039-1.422-.195-1.977-.235-.555.163-.863.355-1.066l2.02-2.149c.341-.362.68-.546.68-1.243 0-.697-2.695-3.96-2.695-3.96s-2.274.436-2.58.436c-.307 0-.972-.256-1.585-.461-.613-.205-1.022-.206-1.022-.206z'
  },
  ecosia: {
    color: '#008009',
    path: 'M15.198 6.818H8.786v10.48h6.412v-3.342h-3.98v-1.262H13.8V11.42h-2.584v-1.261h3.981zM11.972.06A12.003 12.003 0 0 0 0 12.064a12.003 12.003 0 0 0 10.083 11.848c.068-1.277.196-2.723.434-3.652v-.014c0-.005 0-.007-.01-.012 0-.005-.01-.007-.012-.009 0-.002-.01-.002-.014-.002h-.356c-2.307 0-5.943-.333-6.916-3.45-1.458-4.642 2.025-6.314 3.484-4.97 0 .004.012.008.019.008.01 0 .014 0 .02-.005.01-.005.013-.009.015-.016v-.021c-.322-.945-2.148-6.867 2.64-8.496 4.08-1.369 8.07 1.491 7.461 5.265v.017c0 .007.01.012.012.014 0 .002.012.005.016.005 0 0 .012-.002.016-.005.298-.246 1.603-1.186 2.919-.148 1.247.982.844 3.73-1.627 5.003-.01.002-.014.007-.02.014v.023c0 .01.01.014.015.02.01.004.016.004.023.001 1.596-.239 4.316 1.193 2.11 4.375-1.447 2.1-4.71 2.365-6.168 2.365h-1.071s-.01 0-.012.002c0 .002-.01.005-.012.007 0 .002 0 .005-.01.009v.012c-.021.751.331 2.304.693 3.688A12.003 12.003 0 0 0 24 12.063 12.003 12.003 0 0 0 11.997.06a12.003 12.003 0 0 0-.03 0z'
  },
  google: {
    color: '#4285F4',
    path: 'M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z'
  },
  bing: {
    color: '#0078D4',
    path: 'M20.176 15.406a6.48 6.48 0 0 1-1.736 4.414c1.338-1.47.803-3.869-1.003-4.635-.862-.305-2.488-.85-3.367-1.158a1.83 1.83 0 0 1-.932-.818c-.381-.975-1.163-2.968-1.548-3.948-.095-.285-.31-.625-.265-.938.046-.598.724-1.003 1.276-.754l3.682 1.888c.621.292 1.305.692 1.796 1.172a6.5 6.5 0 0 1 2.097 4.777m-1.44 1.888c-.264-1.194-1.135-1.744-2.216-2.028-1.527.902-4.853 2.878-6.952 4.13-1.103.68-2.13 1.35-2.919 1.242a2.866 2.866 0 0 1-2.77-2.325c-.012-.048-.008-.03-.001.01a6.4 6.4 0 0 0 .947 2.653 6.5 6.5 0 0 0 5.486 3.022c1.908.062 3.536-1.153 5.099-2.096.292-.188.804-.496 1.332-.831l1.423-1.51c.553-.577.764-1.426.571-2.267m-12.04 2.97c.422 0 .822-.1 1.173-.29.355-.215.964-.579 1.7-1.018L9.57 4.502c0-.99-.497-1.864-1.257-2.382-.08-.059-2.91-1.901-2.99-1.956-.605-.432-1.523.045-1.5.797v14.887l.417 2.36a2.49 2.49 0 0 0 2.455 2.056z'
  }
};

function searchEngineIcon(id) {
  const spec = SEARCH_ENGINE_ICONS[id];
  if (!spec) return '';
  return `<svg class="ob-choice__logo" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="${spec.color}" d="${spec.path}"></path></svg>`;
}

// The wizard starts from these: the tab strip with the toolbar and bookmarks
// below it, and the Balanced privacy preset.
const DEFAULT_LAYOUT_ID = 'chrome';
const DEFAULT_EXPERIENCE_PRESET = 'balanced';

const EXPERIENCE_DEFAULTS = {
  adBlock: true,
  blockAi: false,
  httpsOnly: true,
  doNotTrack: true,
  blockCookies: 'incognito',
  searchEngine: 'duckduckgo'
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
  for (const key of ['adBlock', 'blockAi', 'httpsOnly', 'doNotTrack']) {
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
    panelLayout: JSON.stringify(layout),
    adBlock: experience.adBlock,
    blockAi: experience.blockAi,
    httpsOnly: experience.httpsOnly,
    doNotTrack: experience.doNotTrack,
    blockCookies: experience.blockCookies,
    searchEngine: experience.searchEngine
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

function persistOnboardingChoices(choices, setSetting, broadcastSettingChanged) {
  const settings = buildOnboardingSettings(choices);
  for (const [key, value] of Object.entries(settings)) {
    try { setSetting(key, value); } catch (e) {}
    try { if (typeof broadcastSettingChanged === 'function') broadcastSettingChanged(key, value); } catch (e) {}
  }
  try { setSetting('settings_last_modified', Date.now()); } catch (e) {}
  // Setup is the only place that queues the tour. Skipping still counts as a
  // first run, and a profile that already existed never gets this flag.
  try { setSetting('tourPending', true); } catch (e) {}
  return { success: true, settings };
}

// `complete-onboarding` only saves, so choices can be persisted without
// leaving setup. `onboarding:finish` is the way out: the main process swaps
// the window for the browser once the choices are written.
function registerOnboardingIpc({ ipcMain, setSetting, broadcastSettingChanged, finishOnboarding, closeOnboardingWindow }) {
  ipcMain.handle('complete-onboarding', (event, choices) => (
    persistOnboardingChoices(choices, setSetting, broadcastSettingChanged)
  ));

  ipcMain.handle('onboarding:finish', (event, choices) => {
    const result = persistOnboardingChoices(choices, setSetting, broadcastSettingChanged);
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
const { cspMeta, filePageCsp } = require('./internal-page-csp');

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
    searchEngines: SEARCH_ENGINE_CHOICES,
    browsers: IMPORT_BROWSERS
  };

  // Cards are rows, not a grid: the centered screen heading sits above one
  // described choice per line, and the selected row carries a filled check.
  const checkMark = '<span class="ob-choice__mark" aria-hidden="true">'
    + elements.icon('check', { size: 11, strokeWidth: 3 })
    + '</span>';

  const presetCards = PANEL_LAYOUT_THEMES.map((preset) => {
    const selected = preset.id === DEFAULT_LAYOUT_ID;
    return `
        <button type="button" class="nb-card nb-card--interactive ob-choice${selected ? ' is-selected' : ''}" data-layout="${escapeHtml(preset.id)}" aria-pressed="${selected ? 'true' : 'false'}">
          <span class="ob-choice__preview">${buildLayoutPreview(preset.layout)}</span>
          <span class="ob-choice__body">
            <span class="nb-card__title">${escapeHtml(preset.name)}</span>
            <span class="nb-card__desc">${escapeHtml(preset.description)}</span>
          </span>
          ${checkMark}
        </button>`;
  }).join('');

  const engineCards = data.searchEngines.map((engine) => {
    const selected = engine.id === EXPERIENCE_DEFAULTS.searchEngine;
    return `
        <button type="button" class="nb-card nb-card--interactive ob-choice${selected ? ' is-selected' : ''}" data-engine="${escapeHtml(engine.id)}" aria-pressed="${selected ? 'true' : 'false'}">
          <span class="ob-choice__avatar" aria-hidden="true">${searchEngineIcon(engine.id)}</span>
          <span class="ob-choice__body">
            <span class="nb-card__title">${escapeHtml(engine.name)}</span>
            <span class="nb-card__desc">${escapeHtml(engine.description)}</span>
          </span>
          ${checkMark}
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

  // The document is loaded from userData, so the logo travels with it as a data
  // URL instead of through the napture:// protocol. The hero uses the same
  // image at full size.
  const logo = getLogoDataUrl();
  const logoMarkup = logo ? `<img class="ob-logo" src="${logo}" alt="">` : '';
  const heroLogo = logo ? `<img class="ob-welcome-logo" src="${logo}" alt="">` : '';

  // Single encoding: the page script expects PAGE_DATA.payload to be an object.
  // Stringifying the payload first made it a string, so the summary (and the
  // experience description) read undefined fields and never rendered.
  const ONBOARDING_PAGE_DATA_JSON = JSON.stringify({
    payload: data,
    defaultLayoutId: DEFAULT_LAYOUT_ID,
    defaultExperiencePreset: DEFAULT_EXPERIENCE_PRESET
  }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en" data-nb-surface="chrome">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${cspMeta(filePageCsp())}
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
    /* Centered, single-column wizard: one screen at a time, no step rail. The
       main area scrolls and the window owns the footer actions. */
    .ob-main {
      flex: 1;
      min-height: 0;
      padding: 0 var(--nb-space-9);
    }
    .ob-wizard {
      width: 100%;
      max-width: 640px;
      min-height: 100%;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      padding: var(--nb-space-8) 0 var(--nb-space-10);
    }
    .ob-screen { display: flex; flex-direction: column; }
    .ob-screen[hidden] { display: none !important; }

    /* Welcome: the logo, the name and one way in. No presets are accepted here,
       so there is no second "use defaults" path past setup. */
    .ob-welcome {
      margin: auto 0;
      align-items: center;
      text-align: center;
      padding: var(--nb-space-8) 0;
    }
    .ob-welcome-logo {
      width: 96px;
      height: 96px;
      object-fit: contain;
      margin-bottom: var(--nb-space-8);
      filter: drop-shadow(0 10px 34px var(--nb-accent-glow));
    }
    .ob-welcome-title {
      margin: 0 0 var(--nb-space-6);
      font-family: var(--nb-font-display);
      font-size: var(--nb-text-3xl);
      font-weight: var(--nb-weight-bold);
      line-height: var(--nb-leading-tight);
      letter-spacing: var(--nb-tracking-tight);
      color: var(--nb-text-primary);
    }
    .ob-welcome-lede {
      max-width: 46ch;
      margin: 0 0 var(--nb-space-9);
      color: var(--nb-text-secondary);
      font-size: var(--nb-text-md);
      line-height: var(--nb-leading-relaxed);
    }

    /* Every setup screen: icon and title on one centered line, subtitle below. */
    .ob-screen-head {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      margin-bottom: var(--nb-space-9);
    }
    .ob-title-row {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: var(--nb-space-5);
    }
    .ob-head-icon { display: flex; flex: none; color: var(--nb-accent); }
    .ob-title {
      margin: 0;
      font-family: var(--nb-font-display);
      font-size: var(--nb-text-2xl);
      font-weight: var(--nb-weight-bold);
      line-height: var(--nb-leading-tight);
      letter-spacing: var(--nb-tracking-tight);
      color: var(--nb-text-primary);
    }
    .ob-lede {
      max-width: 54ch;
      margin: var(--nb-space-5) 0 0;
      color: var(--nb-text-muted);
      font-size: var(--nb-text-sm);
      line-height: var(--nb-leading-relaxed);
    }

    /* A described choice row: preview or monogram, name and explanation, check. */
    .ob-choice-list { display: flex; flex-direction: column; gap: var(--nb-space-3); }
    .ob-choice {
      flex-direction: row;
      align-items: center;
      gap: var(--nb-space-6);
      padding: var(--nb-space-5) var(--nb-space-6);
      text-align: left;
      font: inherit;
      color: inherit;
    }
    .ob-choice__preview { flex: none; width: 132px; }
    .ob-choice__preview .nb-layout-preview { height: 64px; }
    .ob-choice__avatar {
      display: flex;
      align-items: center;
      justify-content: center;
      width: var(--nb-space-11);
      height: var(--nb-space-11);
      flex: none;
      border: 1px solid var(--nb-border-subtle);
      border-radius: var(--nb-radius-md);
      background: var(--nb-white);
    }
    .ob-choice__logo { width: var(--nb-control-xs); height: var(--nb-control-xs); }
    .ob-choice__body {
      display: flex;
      flex-direction: column;
      gap: var(--nb-space-2);
      flex: 1;
      min-width: 0;
    }
    .ob-choice__body .nb-card__desc { line-height: var(--nb-leading-normal); }
    .ob-choice__mark {
      display: flex;
      align-items: center;
      justify-content: center;
      width: var(--nb-space-8);
      height: var(--nb-space-8);
      flex: none;
      border: 1px solid var(--nb-border-strong);
      border-radius: var(--nb-radius-full);
      color: transparent;
      transition: var(--nb-transition-colors);
    }
    .ob-choice.is-selected .ob-choice__mark {
      border-color: var(--nb-accent);
      background: var(--nb-accent);
      color: var(--nb-text-on-accent);
    }

    /* Setup is a one-shot flow, so nothing animates under the pointer: hover
       still changes fill and outline, but rows, buttons and segments never
       lift, squash or ease. */
    .ob-shell .nb-btn,
    .ob-shell .nb-btn:hover,
    .ob-shell .nb-btn:active,
    .ob-shell .nb-card--interactive,
    .ob-shell .nb-card--interactive:hover,
    .ob-shell .nb-card--interactive:active,
    .ob-shell .nb-segmented__item,
    .ob-shell .nb-segmented__item:hover,
    .ob-shell .nb-segmented__item:active {
      transition: none;
      transform: none;
    }
    .ob-shell .nb-card--interactive.is-selected,
    .ob-shell .nb-segmented__item.is-active { animation: none; }

    .ob-section { margin-top: var(--nb-space-9); }
    .ob-section:first-child { margin-top: 0; }
    .ob-section .nb-section__header { text-align: center; }
    .ob-section .nb-section__desc { max-width: 54ch; margin: 0 auto; }
    .ob-setting { cursor: pointer; }

    .ob-preset-row { display: flex; justify-content: center; }
    .ob-preset-desc { max-width: 54ch; margin: var(--nb-space-4) auto 0; text-align: center; }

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

    /* Progress dots sit above the actions like the page dots of a carousel. */
    .ob-dots {
      flex: none;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: var(--nb-space-3);
      padding: var(--nb-space-6) var(--nb-space-9) 0;
    }
    .ob-dot {
      width: var(--nb-space-3);
      height: var(--nb-space-3);
      border-radius: var(--nb-radius-full);
      background: var(--nb-border-strong);
      transition: var(--nb-transition-colors), width var(--nb-duration-base) var(--nb-ease-standard);
    }
    .ob-dot.is-active {
      width: var(--nb-space-8);
      background: var(--nb-accent);
    }

    .ob-footer {
      flex: none;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: var(--nb-space-4);
      padding: var(--nb-space-6) var(--nb-space-9) var(--nb-space-8);
    }
    .ob-footer-actions { display: flex; align-items: center; gap: var(--nb-space-4); }
    .ob-status { position: absolute; left: var(--nb-space-9); max-width: 30%; }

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

    @media (max-width: 760px) {
      .ob-wizard { padding: var(--nb-space-6) 0 var(--nb-space-8); }
      .ob-choice__preview { display: none; }
      .ob-status { position: static; max-width: none; }
      .ob-footer { flex-direction: column; }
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

    <div class="ob-main nb-scroll">
      <div class="ob-wizard">
        <section class="ob-screen ob-welcome" data-screen="0">
          ${heroLogo}
          <h1 class="ob-welcome-title">Meet Napture</h1>
          <p class="ob-welcome-lede">A fast, private browser that fits the way you work. Set up your layout, search engine and privacy once.</p>
          ${elements.button({ label: "Let's set it up", variant: 'primary', size: 'lg', className: 'nb-btn--rounded', id: 'start' })}
        </section>

        <section class="ob-screen" data-screen="1" hidden>
          <header class="ob-screen-head">
            <div class="ob-title-row">
              <span class="ob-head-icon">${elements.icon('toolbar', { size: 22 })}</span>
              <h1 class="ob-title">Set up your panels</h1>
            </div>
            <p class="ob-lede">Choose the starting layout. It decides where tabs, the address bar and your tools live; you can drag widgets around and save your own layout later.</p>
          </header>
          <div class="ob-choice-list" id="layout-grid">${presetCards}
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
          <header class="ob-screen-head">
            <div class="ob-title-row">
              <span class="ob-head-icon">${elements.icon('search', { size: 22 })}</span>
              <h1 class="ob-title">Choose a search engine</h1>
            </div>
            <p class="ob-lede">Used when you type a query in the address bar. You can change your choice later in Settings.</p>
          </header>
          <div class="ob-choice-list" id="engine-grid">${engineCards}
          </div>
        </section>

        <section class="ob-screen" data-screen="3" hidden>
          <header class="ob-screen-head">
            <div class="ob-title-row">
              <span class="ob-head-icon">${elements.icon('privacy', { size: 22 })}</span>
              <h1 class="ob-title">How should Napture behave?</h1>
            </div>
            <p class="ob-lede">Start from a preset, then fine-tune. These become your defaults for every normal tab.</p>
          </header>
          <div class="ob-preset-row">${experienceSegment}</div>
          <p class="nb-list-item__desc ob-preset-desc" id="experience-desc"></p>

          <section class="nb-section ob-section">
            <header class="nb-section__header">
              <h2 class="nb-section__title">Privacy</h2>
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
                  <span class="nb-list-item__title">Block AI</span>
                  <span class="nb-list-item__desc">Hides Gemini and other AI features on Google Docs, Sheets, Slides, Drive, Gmail and Google Search.</span>
                </span>
                ${elements.switchControl({ wrapper: 'span', checked: false, attrs: { 'data-setting': 'blockAi' } })}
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
        </section>

        <section class="ob-screen" data-screen="4" hidden>
          <header class="ob-screen-head">
            <div class="ob-title-row">
              <span class="ob-head-icon">${elements.icon('import', { size: 22 })}</span>
              <h1 class="ob-title">Bring your data with you</h1>
            </div>
            <p class="ob-lede">Import bookmarks and history from a browser on this computer, or from an exported bookmarks file. Everything stays on this computer, and you can import from more than one browser.</p>
          </header>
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

        <section class="ob-screen" data-screen="5" hidden>
          <header class="ob-screen-head">
            <div class="ob-title-row">
              <span class="ob-head-icon">${elements.icon('check', { size: 22 })}</span>
              <h1 class="ob-title">You're all set</h1>
            </div>
            <p class="ob-lede">Here's what Napture will start with. You can revisit any of this from Settings at any time.</p>
          </header>
          <div class="nb-card nb-card--list ob-summary" id="summary"></div>
        </section>
      </div>
    </div>

    <div class="ob-dots" id="dots" hidden aria-hidden="true">
      <span class="ob-dot"></span>
      <span class="ob-dot"></span>
      <span class="ob-dot"></span>
      <span class="ob-dot"></span>
      <span class="ob-dot"></span>
    </div>

    <footer class="ob-footer" id="footer" hidden>
      <p class="nb-u-sr-only" id="step-count" aria-live="polite"></p>
      <span class="nb-u-muted nb-u-text-xs ob-status" id="status" role="status"></span>
      <div class="ob-footer-actions">
        ${elements.button({ label: 'Back', variant: 'secondary', className: 'nb-btn--rounded', id: 'back', attrs: { hidden: true } })}
        ${elements.button({ label: 'Next', variant: 'primary', className: 'nb-btn--rounded', id: 'next' })}
      </div>
    </footer>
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

<script type="application/json" id="page-data">${ONBOARDING_PAGE_DATA_JSON}</script>
<script src="onboarding-page.js"></script>
<script src="onboarding-shared.js"></script>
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
  persistOnboardingChoices,
  registerOnboardingIpc,
  buildOnboardingPage
};
