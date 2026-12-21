// Main-process side of Napture NetWatch.
//
// Keeps the local catalog (bundled list + user blocklist file), answers the
// preload's checks, and supplies the webRequest and navigation guards. The
// warning page is a napture:// page, so it works offline like the error page.

'use strict';

const path = require('path');
const netwatch = require('../netwatch');

const USER_BLOCKLIST_FILE = 'netwatch-blocklist.txt';
const GRANT_TTL_MS = 2 * 60 * 1000;
const BLOCKED_LOAD_TTL_MS = 15 * 1000;
// How long Continue anyway keeps NetWatch quiet for the same domain.
const DOMAIN_ALLOW_TTL_MS = 5 * 60 * 1000;
const USER_BLOCKLIST_HEADER = [
  '# Napture NetWatch local blocklist',
  '# Add one domain per line. A domain here also blocks its subdomains.',
  '# Lines that start with # are comments. Changes apply on the next page.',
  ''
].join('\n');

function createNetWatch(deps = {}) {
  const { ipcMain, app, shell, fs, getSetting } = deps;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;

  let knownDomains = null;
  let catalogCache = null;
  let userStamp = null;
  let userDomains = [];

  // webContents id -> { url, at }: a one-time navigation grant from the warning page.
  const grants = new Map();
  // webContents id -> Set of normalised URLs the user chose to continue to.
  const allowedPages = new Map();
  // host -> expiresAt (ms): domains the user chose to continue to. NetWatch
  // stays quiet for the host and its subdomains until the time runs out.
  const temporarilyAllowedDomains = new Map();
  // webContents id -> normalised URL we already redirected for a content warning.
  const shownContentWarnings = new Map();
  // webContents id -> { url, decision, at, handled }: a main-frame request we
  // cancelled so the load-failure path can show the warning page instead.
  const blockedLoads = new Map();

  function isEnabled() {
    try {
      return getSetting('netwatch', true) !== false;
    } catch (e) {
      return true;
    }
  }

  function getUserBlocklistPath() {
    try {
      return path.join(app.getPath('userData'), USER_BLOCKLIST_FILE);
    } catch (e) {
      return '';
    }
  }

  function ensureUserBlocklistFile() {
    const file = getUserBlocklistPath();
    if (!file) return '';
    try {
      if (!fs.existsSync(file)) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, USER_BLOCKLIST_HEADER, 'utf8');
      }
    } catch (e) {}
    return file;
  }

  function readUserDomains() {
    const file = ensureUserBlocklistFile();
    if (!file) return [];
    let stat;
    try {
      stat = fs.statSync(file);
    } catch (e) {
      return [];
    }
    const stamp = `${file}:${stat.mtimeMs}:${stat.size}`;
    if (catalogCache && userStamp === stamp) return userDomains;
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (e) {
      text = '';
    }
    userDomains = netwatch.parseDomainList(text);
    userStamp = stamp;
    return userDomains;
  }

  function getCatalog() {
    if (!knownDomains) knownDomains = netwatch.loadKnownDomains();
    const domains = readUserDomains();
    if (catalogCache && catalogCache.list === domains) return catalogCache.catalog;
    const catalog = netwatch.createCatalog({ knownDomains, userDomains: domains });
    catalogCache = { list: domains, catalog };
    return catalog;
  }

  function prune() {
    const current = now();
    for (const [id, grant] of grants) {
      if (current - grant.at > GRANT_TTL_MS) grants.delete(id);
    }
    for (const [id, entry] of blockedLoads) {
      if (current - entry.at > BLOCKED_LOAD_TTL_MS) blockedLoads.delete(id);
    }
    for (const [domain, expiresAt] of temporarilyAllowedDomains) {
      if (expiresAt <= current) temporarilyAllowedDomains.delete(domain);
    }
  }

  function addAllowedPage(contentsId, urlKey) {
    if (contentsId === null || contentsId === undefined || !urlKey) return;
    let set = allowedPages.get(contentsId);
    if (!set) {
      set = new Set();
      allowedPages.set(contentsId, set);
    }
    if (set.size >= 32) set.delete(set.values().next().value);
    set.add(urlKey);
  }

  function isAllowedPage(contentsId, urlKey) {
    const set = allowedPages.get(contentsId);
    return !!(set && urlKey && set.has(urlKey));
  }

  function hostMatchesAllowedDomain(host, domain) {
    return host === domain || host.endsWith('.' + domain);
  }

  function isDomainTemporarilyAllowed(rawUrl) {
    const host = netwatch.hostFromUrl(rawUrl);
    if (!host) return false;
    const current = now();
    let allowed = false;
    for (const [domain, expiresAt] of temporarilyAllowedDomains) {
      if (expiresAt <= current) {
        temporarilyAllowedDomains.delete(domain);
        continue;
      }
      if (hostMatchesAllowedDomain(host, domain)) allowed = true;
    }
    return allowed;
  }

  function allowDomainTemporarily(rawUrl) {
    const host = netwatch.hostFromUrl(rawUrl);
    if (!host) return false;
    temporarilyAllowedDomains.set(host, now() + DOMAIN_ALLOW_TTL_MS);
    return true;
  }

  function peekGrant(contentsId, urlKey) {
    prune();
    if (contentsId === null || contentsId === undefined) return false;
    const grant = grants.get(contentsId);
    return !!(grant && urlKey && grant.url === urlKey);
  }

  function consumeGrant(contentsId, urlKey) {
    if (!peekGrant(contentsId, urlKey)) return false;
    grants.delete(contentsId);
    return true;
  }

  function clearContentsState(contentsId) {
    grants.delete(contentsId);
    allowedPages.delete(contentsId);
    shownContentWarnings.delete(contentsId);
    blockedLoads.delete(contentsId);
  }

  // A failed navigation that NetWatch cancelled. The first failure for the URL
  // shows the warning page; a repeat event for the same load is ignored.
  function consumeBlockedLoad(contentsId, rawUrl) {
    prune();
    if (contentsId === null || contentsId === undefined) return null;
    const entry = blockedLoads.get(contentsId);
    if (!entry) return null;
    const urlKey = netwatch.normalizeWebUrl(rawUrl);
    if (!urlKey || entry.url !== urlKey) return null;
    const first = !entry.handled;
    entry.handled = true;
    return { decision: entry.decision, first };
  }

  // Network-level guard. Sub-frames to a bad domain and main-frame navigations
  // to one are cancelled before any request leaves the machine. A cancelled
  // main frame fails with no page, and the load-failure handler in main.js asks
  // consumeBlockedLoad() for the decision and loads the offline warning page.
  // This does not rely on redirecting a request to a custom scheme.
  function handleRequest(details) {
    if (!details || !isEnabled()) return null;
    const type = details.resourceType;
    if (type !== 'mainFrame' && type !== 'subFrame') return null;
    const url = details.url || '';
    if (!netwatch.isWebUrl(url)) return null;
    const contentsId = details.webContentsId != null
      ? details.webContentsId
      : (details.webContents && details.webContents.id);
    const urlKey = netwatch.normalizeWebUrl(url);

    if (isDomainTemporarilyAllowed(url)) return null;
    if (type === 'mainFrame' && consumeGrant(contentsId, urlKey)) return null;

    const decision = netwatch.checkUrl(url, getCatalog());
    if (!decision.suspicious) return null;
    if (type === 'mainFrame' && contentsId !== null && contentsId !== undefined && urlKey) {
      blockedLoads.set(contentsId, { url: urlKey, decision, at: now(), handled: false });
    }
    return { cancel: true };
  }

  function showWarning(contents, targetUrl, decision) {
    if (!contents || (typeof contents.isDestroyed === 'function' && contents.isDestroyed())) return;
    try {
      contents.loadURL(netwatch.buildNetWatchPageUrl(targetUrl, decision)).catch(() => {});
    } catch (e) {}
  }

  // Script navigations and server redirects that skip the address bar still
  // get the warning page before the bad document can replace the current page.
  function watchContents(contents) {
    if (!contents || typeof contents.on !== 'function') return;
    if (contents.__naptureNetWatch) return;
    contents.__naptureNetWatch = true;

    const guard = (event, url, isInPlace, isMainFrame) => {
      if (isMainFrame === false) return;
      if (!isEnabled()) return;
      if (!netwatch.isWebUrl(url)) return;
      const urlKey = netwatch.normalizeWebUrl(url);
      if (isDomainTemporarilyAllowed(url)) return;
      if (peekGrant(contents.id, urlKey)) return;
      const decision = netwatch.checkUrl(url, getCatalog());
      if (!decision.suspicious) return;
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      showWarning(contents, url, decision);
    };

    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    contents.on('did-navigate', () => { blockedLoads.delete(contents.id); });
    contents.on('destroyed', () => clearContentsState(contents.id));
  }

  function registerIpc() {
    if (!ipcMain) return;

    // Synchronous so a link click can be stopped before the page navigates.
    ipcMain.on('netwatch:check-url-sync', (event, url) => {
      let result = { suspicious: false };
      try {
        if (isEnabled()) {
          result = isDomainTemporarilyAllowed(url)
            ? { suspicious: false }
            : netwatch.checkUrl(url, getCatalog());
        }
      } catch (e) {
        result = { suspicious: false };
      }
      event.returnValue = result;
    });

    // A link click the preload stopped. The main process re-checks the URL and
    // only then replaces the page with the warning screen.
    ipcMain.on('netwatch:show-warning', (event, payload) => {
      if (!isEnabled()) return;
      const url = payload && payload.url;
      if (!netwatch.isWebUrl(url)) return;
      if (isDomainTemporarilyAllowed(url)) return;
      const contents = event && event.sender;
      if (!contents || (typeof contents.isDestroyed === 'function' && contents.isDestroyed())) return;
      const decision = netwatch.checkUrl(url, getCatalog());
      if (!decision.suspicious) return;
      showWarning(contents, url, decision);
    });

    // The preload saw a password form that claims a brand on another domain.
    ipcMain.on('netwatch:report-page', (event, payload) => {
      if (!isEnabled()) return;
      const contents = event && event.sender;
      if (!contents || (typeof contents.isDestroyed === 'function' && contents.isDestroyed())) return;
      try {
        const frame = event.senderFrame;
        if (frame && frame.top && frame.top !== frame) return;
      } catch (e) {}
      let url = '';
      try {
        url = contents.getURL ? (contents.getURL() || '') : '';
      } catch (e) {
        url = '';
      }
      if (!netwatch.isWebUrl(url)) return;
      const urlKey = netwatch.normalizeWebUrl(url);
      if (isAllowedPage(contents.id, urlKey)) return;
      if (isDomainTemporarilyAllowed(url)) return;
      if (shownContentWarnings.get(contents.id) === urlKey) return;

      const decision = netwatch.evaluatePage({
        url,
        title: payload && payload.title,
        text: payload && payload.text,
        hasPassword: !!(payload && payload.hasPassword),
        hasBadIframe: !!(payload && payload.hasBadIframe)
      }, getCatalog());
      if (!decision.suspicious || decision.trigger !== 'content') return;
      shownContentWarnings.set(contents.id, urlKey);
      showWarning(contents, url, decision);
    });

    // "Continue anyway" on the warning page. The target must match the warning
    // that this tab is showing, and only one navigation is granted.
    ipcMain.handle('netwatch:continue', (event, targetUrl) => {
      const contents = event && event.sender;
      if (!contents || (typeof contents.isDestroyed === 'function' && contents.isDestroyed())) return false;
      let current = '';
      try {
        current = contents.getURL ? (contents.getURL() || '') : '';
      } catch (e) {
        current = '';
      }
      const warning = netwatch.parseNetWatchPageUrl(current);
      if (!warning) return false;
      const targetKey = netwatch.normalizeWebUrl(targetUrl);
      const warningKey = netwatch.normalizeWebUrl(warning.targetUrl);
      if (!targetKey || !warningKey || targetKey !== warningKey) return false;
      prune();
      // Keep NetWatch quiet for this domain and its subdomains for a while, so
      // links, reloads and later pages on the same site do not warn again.
      allowDomainTemporarily(targetKey);
      grants.set(contents.id, { url: targetKey, at: now() });
      addAllowedPage(contents.id, targetKey);
      shownContentWarnings.delete(contents.id);
      blockedLoads.delete(contents.id);
      // Load the target from the main process. The page never assigns a URL
      // to window.location, and the one-time grant lets this single request pass.
      if (typeof contents.loadURL === 'function') {
        try { contents.loadURL(targetKey).catch(() => {}); } catch (e) {}
      }
      return true;
    });

    ipcMain.handle('netwatch:open-blocklist', () => {
      const file = ensureUserBlocklistFile();
      if (file && shell && typeof shell.showItemInFolder === 'function') {
        try { shell.showItemInFolder(file); } catch (e) {}
      }
      return file;
    });
  }

  ensureUserBlocklistFile();
  registerIpc();

  return {
    isEnabled,
    getCatalog,
    getUserBlocklistPath,
    ensureUserBlocklistFile,
    handleRequest,
    consumeBlockedLoad,
    watchContents,
    clearContentsState,
    // Exposed for tests.
    _grants: grants,
    _allowedPages: allowedPages,
    _temporarilyAllowedDomains: temporarilyAllowedDomains
  };
}

module.exports = {
  createNetWatch,
  USER_BLOCKLIST_FILE,
  USER_BLOCKLIST_HEADER,
  GRANT_TTL_MS,
  BLOCKED_LOAD_TTL_MS,
  DOMAIN_ALLOW_TTL_MS
};
