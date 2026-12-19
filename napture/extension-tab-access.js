'use strict';

// What one installed extension may see and change through the chrome.tabs
// bridge. Kept pure so the main process and the tests share the same rules.
//
// Chrome shows tab.url and tab.title only to an extension that holds the "tabs"
// permission or a host permission that matches the tab. Changing a tab's
// address needs a host permission for the page it is on and for the page it
// would open, and the new address must be a scheme Napture loads in a tab.

const WEB_SCHEMES = new Set(['http:', 'https:']);
const NAVIGATION_SCHEMES = new Set(['http:', 'https:', 'chrome-extension:']);

const NOT_ALLOWED_MESSAGE = 'This extension is not allowed to change this tab.';
const UNSUPPORTED_URL_MESSAGE = 'Napture does not open that kind of address in a tab.';

function stringList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((entry) => typeof entry === 'string' && entry.length > 0);
}

function isPatternEntry(entry) {
  return entry === '<all_urls>' || entry.includes('://');
}

/**
 * Builds the access record the tab handlers ask about.
 *
 * @param {{permissions?: string[], hostPermissions?: string[]}} info
 *   The manifest lists an installed extension declared. Host patterns in
 *   `permissions` count too: older manifests keep them there.
 */
function createTabAccess(info) {
  const source = info && typeof info === 'object' ? info : {};
  const permissions = stringList(source.permissions);
  const hostPermissions = stringList(source.hostPermissions);
  const patterns = [];
  for (const entry of permissions.concat(hostPermissions)) {
    if (!isPatternEntry(entry)) continue;
    if (!patterns.includes(entry)) patterns.push(entry);
  }
  return {
    // The extension's own chrome-extension:// pages always belong to it, even
    // though match patterns cannot name the chrome-extension scheme.
    extensionId: typeof source.id === 'string' ? source.id : '',
    // Reading every tab needs the "tabs" permission. A host permission is not
    // enough for tabs outside its patterns.
    canSeeAllTabs: permissions.includes('tabs'),
    // Only host patterns allow a change; "tabs" shows addresses, it does not
    // let an extension send a tab somewhere else.
    patterns
  };
}

// True when the address is a page that belongs to this extension itself, such
// as its settings, popup or sign-out page.
function isOwnExtensionUrl(access, rawUrl) {
  if (!access || !access.extensionId) return false;
  try {
    const parsed = new URL(String(rawUrl || ''));
    return parsed.protocol === 'chrome-extension:' && parsed.hostname === access.extensionId;
  } catch (e) {
    return false;
  }
}

// Chrome match patterns: <scheme>://<host><path>, where the scheme may be `*`
// (http and https only) and the host may start with `*.`. `<all_urls>` covers
// the web schemes.
function matchesPattern(pattern, rawUrl) {
  if (typeof pattern !== 'string' || !pattern) return false;
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  if (pattern === '<all_urls>') {
    try { return WEB_SCHEMES.has(new URL(rawUrl).protocol); } catch (e) { return false; }
  }

  const parts = /^(\*|https?|wss?|file|ftp|chrome-extension):\/\/([^/]*)(\/.*)?$/i.exec(pattern);
  if (!parts) return false;

  let parsed;
  try { parsed = new URL(rawUrl); } catch (e) { return false; }

  const scheme = parts[1].toLowerCase();
  if (scheme === '*') {
    if (!WEB_SCHEMES.has(parsed.protocol)) return false;
  } else if (parsed.protocol.replace(':', '').toLowerCase() !== scheme) {
    return false;
  }

  const host = parts[2].toLowerCase();
  const urlHost = parsed.hostname.toLowerCase();
  if (!urlHost) return false;
  if (host !== '*') {
    if (host.startsWith('*.')) {
      const base = host.slice(2);
      if (urlHost !== base && !urlHost.endsWith('.' + base)) return false;
    } else if (urlHost !== host) {
      return false;
    }
  }

  const path = parts[3] || '/*';
  const pathSource = path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  try {
    return new RegExp('^' + pathSource + '$').test(parsed.pathname + parsed.search);
  } catch (e) {
    return false;
  }
}

/** True when this extension may read the url and title of that address. */
function canSeeTabUrl(access, url) {
  if (!access) return false;
  if (access.canSeeAllTabs) return true;
  return canChangeTabUrl(access, url);
}

/** True when a host permission covers that address, or it is the extension's own page. */
function canChangeTabUrl(access, url) {
  if (!access) return false;
  if (isOwnExtensionUrl(access, url)) return true;
  const patterns = Array.isArray(access.patterns) ? access.patterns : [];
  return patterns.some((pattern) => matchesPattern(pattern, url));
}

/**
 * The tab as the caller may see it. Without access the address and title are
 * empty strings, which is what Chrome returns in the same case.
 */
function tabForAccess(access, tab) {
  if (!tab || typeof tab !== 'object') return tab;
  if (canSeeTabUrl(access, tab.url)) return tab;
  return Object.assign({}, tab, { url: '', title: '' });
}

function tabsForAccess(access, tabs) {
  return (Array.isArray(tabs) ? tabs : []).map((tab) => tabForAccess(access, tab));
}

/** Windows carry their tabs when populated; each tab follows the same rule. */
function windowsForAccess(access, windows) {
  return (Array.isArray(windows) ? windows : []).map((win) => {
    if (!win || !Array.isArray(win.tabs)) return win;
    return Object.assign({}, win, { tabs: tabsForAccess(access, win.tabs) });
  });
}

/**
 * Decides one address change.
 *
 * @returns {{ok: boolean, error: string|null}}
 */
function checkTabNavigation(access, fromUrl, toUrl) {
  let parsed;
  try { parsed = new URL(String(toUrl || '')); } catch (e) { parsed = null; }
  if (!parsed || !NAVIGATION_SCHEMES.has(parsed.protocol)) {
    return { ok: false, error: UNSUPPORTED_URL_MESSAGE };
  }
  if (!access) return { ok: false, error: NOT_ALLOWED_MESSAGE };
  if (!canChangeTabUrl(access, fromUrl) || !canChangeTabUrl(access, toUrl)) {
    return { ok: false, error: NOT_ALLOWED_MESSAGE };
  }
  return { ok: true, error: null };
}

module.exports = {
  NAVIGATION_SCHEMES,
  NOT_ALLOWED_MESSAGE,
  UNSUPPORTED_URL_MESSAGE,
  createTabAccess,
  isOwnExtensionUrl,
  matchesPattern,
  canSeeTabUrl,
  canChangeTabUrl,
  tabForAccess,
  tabsForAccess,
  windowsForAccess,
  checkTabNavigation
};
