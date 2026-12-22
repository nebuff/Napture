// Built-in "Block AI" rules, ported from the "Hide Gemini in Google Workspace"
// extension (v1.4.0). The extension used one CSS file and one menu sweep per
// Google site; Napture applies the same CSS selectors and DOM menu sweep from
// the main process and keeps the feature toggles in Settings.
const { normalizeHost } = require('./site-data');

const FEATURES = {
  panel: 'Gemini side panel',
  askbutton: '"Ask Gemini" button',
  bottombar: 'Docs bottom bar',
  refine: '"Refine" in selection popup',
  menus: 'Menu entries',
  listen: '"Listen to this tab"',
  sidetools: 'Slides side-rail AI buttons',
  drivechip: '"Ask Gemini" chip',
  drivemenu: 'Right-click menu entry',
  compose: '"Help me write"',
  overview: 'AI Overview',
  aimode: '"AI Mode" button and tab'
};

const FEATURE_ORDER = Object.keys(FEATURES);

// CSS rules ported from the extension's workspace.css, drive.css, gmail.css
// and search.css. Each rule is active only while its feature key is enabled.
const FAMILY_RULES = {
  workspace: [
    {
      feature: 'panel',
      selectors: ['.appsElementsSidekickRoot', '.docsSidekickSideSheetRoot']
    },
    {
      feature: 'askbutton',
      selectors: ['.appsElementsSidekickEntryPointRoot']
    },
    {
      feature: 'bottombar',
      selectors: ['.kixWizBarkickWrapper', '.kixWizBarkickContainer', '.magicBarViewContainer']
    },
    {
      feature: 'refine',
      selectors: [
        '.inlineFabBubbleContainerRefineButtonContainer',
        '.inlineFabBubbleContainerShortcutBadgeDivider',
        '.inlineFabBubbleContainer [class*="ShortcutBadge"]'
      ]
    },
    {
      feature: 'listen',
      selectors: ['#textToSpeechToolbarButton']
    },
    {
      feature: 'menus',
      selectors: [
        '.goog-menuitem:has([class*="-spark-"])',
        '[role="button"][aria-label^="Create a slide" i]',
        '[role="button"][data-tooltip^="Create a slide" i]'
      ]
    },
    {
      feature: 'sidetools',
      selectors: [
        '[aria-label^="Generate an image" i]',
        '[data-tooltip^="Generate an image" i]',
        '[aria-label^="Turn into video" i]',
        '[data-tooltip^="Turn into video" i]'
      ]
    }
  ],
  drive: [
    {
      feature: 'drivechip',
      selectors: [
        '#askGemini',
        '[role="main"] button[aria-label="Ask Gemini"]',
        '[role="main"] [role="button"][aria-label="Ask Gemini"]',
        '[role="main"] [data-tooltip="Ask Gemini"]'
      ]
    },
    {
      feature: 'askbutton',
      selectors: [
        'div[jscontroller="EdTKdf"]:has(button[aria-label="Ask Gemini"])',
        'div:has(> div[jscontroller="EdTKdf"] button[aria-label="Ask Gemini"])',
        '.appsElementsSidekickEntryPointRoot'
      ]
    },
    {
      feature: 'panel',
      selectors: ['.appsElementsSidekickRoot', '.docsSidekickSideSheetRoot']
    },
    {
      feature: 'drivemenu',
      selectors: [
        '[role="menuitem"][aria-label*="Gemini" i]',
        '[role="menuitem"][data-tooltip*="Gemini" i]'
      ]
    }
  ],
  gmail: [
    {
      feature: 'panel',
      selectors: ['.appsElementsSidekickRoot', '.docsSidekickSideSheetRoot']
    },
    {
      feature: 'askbutton',
      selectors: [
        '.appsElementsSidekickEntryPointRoot',
        'div[jscontroller="EdTKdf"]:has(button[aria-label="Ask Gemini"])',
        'div:has(> div[jscontroller="EdTKdf"] button[aria-label="Ask Gemini"])'
      ]
    },
    {
      feature: 'compose',
      selectors: [
        '[command="sdt"]',
        'div[role="button"][aria-label^="Help me write" i]',
        'div[role="button"][data-tooltip^="Help me write" i]'
      ]
    }
  ],
  search: [
    {
      feature: 'overview',
      selectors: ['[jsname="ZLxsqf"]', '.MjjYud:has(> [jsname="ZLxsqf"])']
    },
    {
      feature: 'panel',
      selectors: ['.appsElementsSidekickRoot', '.docsSidekickSideSheetRoot']
    },
    {
      feature: 'askbutton',
      selectors: ['.appsElementsSidekickEntryPointRoot']
    },
    {
      feature: 'aimode',
      selectors: [
        'button[jsname="B6rgad"][jscontroller="jNZDL"]',
        '[role="button"][aria-label="AI Mode" i]',
        'button[aria-label="AI Mode" i]',
        'a[aria-label="AI Mode" i]'
      ]
    }
  ]
};

const WORKSPACE_PREFIXES = ['/document/', '/spreadsheets/', '/presentation/'];
const SEARCH_HOSTS = new Set([
  'www.google.com',
  'www.google.ca',
  'www.google.co.uk',
  'www.google.com.au'
]);

// Global feature toggles: an ordered list of feature keys. Old saved profile
// names ('all', 'workspace', 'drive', 'gmail', 'search') and JSON strings are
// accepted so existing profiles keep working. An empty array blocks nothing.
function normalizeGlobalFeatures(value) {
  if (value == null) return FEATURE_ORDER.slice();
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return FEATURE_ORDER.slice();
    if (trimmed.charAt(0) === '[') {
      try { return normalizeGlobalFeatures(JSON.parse(trimmed)); } catch (e) { return FEATURE_ORDER.slice(); }
    }
    const group = trimmed.toLowerCase();
    if (group === 'all') return FEATURE_ORDER.slice();
    if (['workspace', 'drive', 'gmail', 'search'].includes(group)) return familyFeatures(group);
    return FEATURE_ORDER.slice();
  }
  if (!Array.isArray(value)) return FEATURE_ORDER.slice();
  const wanted = new Set(value.map((feature) => String(feature)));
  return FEATURE_ORDER.filter((feature) => wanted.has(feature));
}

function familyForHost(host) {
  const normalized = normalizeHost(host);
  if (!normalized) return '';
  if (normalized === 'docs.google.com') return 'workspace';
  if (normalized === 'drive.google.com') return 'drive';
  if (normalized === 'mail.google.com') return 'gmail';
  if (SEARCH_HOSTS.has(normalized)) return 'search';
  return '';
}

function familyFeatures(family) {
  const rules = FAMILY_RULES[family];
  if (!rules) return [];
  const allowed = new Set(rules.map((rule) => rule.feature));
  return FEATURE_ORDER.filter((feature) => allowed.has(feature));
}

function featuresForHost(host) {
  return familyFeatures(familyForHost(host));
}

// Groups the toggles shown in Settings: features shared by every Google site,
// then the features that only exist on one service.
function getFeatureGroups() {
  const families = ['workspace', 'drive', 'gmail', 'search'];
  const familySets = families.map((family) => familyFeatures(family));
  const shared = FEATURE_ORDER.filter((feature) => familySets.every((list) => list.includes(feature)));
  const groups = [{ key: 'shared', features: shared }];
  families.forEach((family, index) => {
    const own = familySets[index].filter((feature) => !shared.includes(feature));
    if (own.length) groups.push({ key: family, features: own });
  });
  return groups;
}

function normalizeSiteFeatures(host, features) {
  const allowed = featuresForHost(host);
  if (!allowed.length) return null;
  const wanted = new Set(Array.isArray(features) ? features.map((feature) => String(feature)) : []);
  return allowed.filter((feature) => wanted.has(feature));
}

function normalizeSites(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [rawHost, rawFeatures] of Object.entries(value)) {
    if (!Array.isArray(rawFeatures)) continue;
    const host = normalizeHost(rawHost);
    const features = normalizeSiteFeatures(host, rawFeatures);
    if (!features) continue;
    out[host] = features;
  }
  return out;
}

function matchSite(url) {
  let parsed;
  try {
    parsed = new URL(String(url || ''));
  } catch (e) {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  const family = familyForHost(host);
  if (!family) return null;
  if (family === 'workspace') {
    const path = parsed.pathname || '';
    if (!WORKSPACE_PREFIXES.some((prefix) => path.startsWith(prefix))) return null;
  }
  return { family, host };
}

function resolveActiveFeatures(family, host, settings = {}) {
  const rules = FAMILY_RULES[family];
  if (!rules) return [];
  const sites = settings.blockAiSites && typeof settings.blockAiSites === 'object' && !Array.isArray(settings.blockAiSites)
    ? settings.blockAiSites
    : {};
  const familyKeys = rules.map((rule) => rule.feature);
  if (Object.prototype.hasOwnProperty.call(sites, host)) {
    const override = new Set(Array.isArray(sites[host]) ? sites[host] : []);
    return familyKeys.filter((feature) => override.has(feature));
  }
  if (settings.blockAi !== true) return [];
  const globalValue = settings.blockAiFeatures != null ? settings.blockAiFeatures : settings.blockAiGroup;
  const globalFeatures = new Set(normalizeGlobalFeatures(globalValue));
  return familyKeys.filter((feature) => globalFeatures.has(feature));
}

function buildCssForMatch(match, features) {
  if (!match || !features.length) return '';
  const active = new Set(features);
  const blocks = [];
  for (const rule of FAMILY_RULES[match.family] || []) {
    if (!active.has(rule.feature)) continue;
    blocks.push(rule.selectors.join(',\n') + ' { display: none !important; }');
  }
  return blocks.join('\n');
}

function buildCss(url, settings = {}) {
  const match = matchSite(url);
  if (!match) return '';
  return buildCssForMatch(match, resolveActiveFeatures(match.family, match.host, settings));
}

function getPagePlan(url, settings = {}) {
  const match = matchSite(url);
  if (!match) {
    return { family: '', host: '', features: [], css: '', menuSweep: false };
  }
  const features = resolveActiveFeatures(match.family, match.host, settings);
  return {
    family: match.family,
    host: match.host,
    features,
    css: buildCssForMatch(match, features),
    menuSweep: match.family === 'workspace' && features.includes('menus')
  };
}

function getSiteBlockAiState(host, settings = {}) {
  const normalizedHost = normalizeHost(host);
  const family = familyForHost(normalizedHost);
  if (!family) return null;
  const sites = normalizeSites(settings.blockAiSites);
  const hasOverride = Object.prototype.hasOwnProperty.call(sites, normalizedHost);
  let blocked;
  if (hasOverride) blocked = new Set(sites[normalizedHost]);
  else if (settings.blockAi === true) {
    const globalValue = settings.blockAiFeatures != null ? settings.blockAiFeatures : settings.blockAiGroup;
    const globalFeatures = new Set(normalizeGlobalFeatures(globalValue));
    blocked = new Set(familyFeatures(family).filter((feature) => globalFeatures.has(feature)));
  } else {
    blocked = new Set();
  }
  return {
    enabled: settings.blockAi === true,
    override: hasOverride,
    features: familyFeatures(family).map((key) => ({
      key,
      label: FEATURES[key],
      checked: blocked.has(key)
    }))
  };
}

// The content.js menu sweep from the extension. It runs in the page after
// dom-ready and keeps watching for menu items that Docs, Sheets or Slides add
// later. apply(false) removes the inline hiding styles without a reload.
function buildMenuSweepScript(active = true) {
  const initial = active ? 'true' : 'false';
  return `(function () {
  if (window.__naptureBlockAiMenus) { window.__naptureBlockAiMenus.apply(${initial}); return; }
  var HIDE_MENU_TEXT = [
    /^Gemini\\b/i,
    /^Help me write/i,
    /\\bwith Gemini\\b/i,
    /^Help me visualize/i,
    /^Create a slide/i,
    /^Beautify as image/i
  ];
  var active = false;
  var timer = null;
  var root = document.documentElement || document;
  function hide(el) {
    el.dataset.naptureBlockAiHidden = '1';
    el.style.setProperty('display', 'none', 'important');
  }
  function restore() {
    var nodes = document.querySelectorAll('[data-napture-block-ai-hidden]');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].style.removeProperty('display');
      delete nodes[i].dataset.naptureBlockAiHidden;
    }
  }
  function sweep() {
    if (!active) return;
    var bar = document.getElementById('docs-menubar');
    if (bar) {
      var barItems = bar.querySelectorAll('.menu-button, [role="menuitem"]');
      for (var i = 0; i < barItems.length; i++) {
        var barItem = barItems[i];
        var barLabel = (barItem.getAttribute('aria-label') || barItem.textContent || '').trim();
        if (barLabel === 'Gemini' && !barItem.dataset.naptureBlockAiHidden) hide(barItem);
      }
    }
    var items = document.querySelectorAll('.goog-menuitem, [role="menuitem"]');
    for (var j = 0; j < items.length; j++) {
      var el = items[j];
      if (bar && bar.contains(el) && el.closest('.menu-button')) continue;
      if (el.closest('.appsElementsSidekickRoot, .appsElementsSidekickBarkickPromptBoxContainer')) continue;
      var span = el.querySelector('.goog-menuitem-content span');
      var label = (span ? span.textContent : el.textContent || '').trim();
      var match = false;
      for (var k = 0; k < HIDE_MENU_TEXT.length; k++) {
        if (HIDE_MENU_TEXT[k].test(label)) { match = true; break; }
      }
      if (match && !el.dataset.naptureBlockAiHidden) hide(el);
    }
  }
  function apply(next) {
    active = !!next;
    if (!active) { restore(); return; }
    sweep();
  }
  var observer = new MutationObserver(function () {
    if (!active) return;
    clearTimeout(timer);
    timer = setTimeout(sweep, 50);
  });
  try { observer.observe(root, { childList: true, subtree: true }); } catch (e) {}
  document.addEventListener('DOMContentLoaded', function () { if (active) sweep(); });
  window.__naptureBlockAiMenus = { apply: apply, sweep: sweep };
  apply(${initial});
})();`;
}

module.exports = {
  FEATURES,
  FEATURE_ORDER,
  FAMILY_RULES,
  SEARCH_HOSTS,
  normalizeGlobalFeatures,
  familyForHost,
  featuresForHost,
  getFeatureGroups,
  normalizeSiteFeatures,
  normalizeSites,
  matchSite,
  resolveActiveFeatures,
  buildCss,
  getPagePlan,
  getSiteBlockAiState,
  buildMenuSweepScript
};
