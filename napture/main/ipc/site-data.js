// Per-site data IPC (Settings > Site settings) and the page menu's clear-site-
// data action. Each container has its own cookie jar and storage, so every
// payload and clear operation is scoped to the selected container.
module.exports = function registerSiteDataIpc(deps) {
  const {
    ipcMain,
    session,
    containerStore,
    siteData,
    historyDb,
    clearAllHistory,
    readSitePermissions,
    writeSitePermissions,
    readAdBlockAllowlist,
    blockAi,
    readBlockAiSettings,
    broadcastSiteDataChanged,
    getPageActionTarget,
    reloadTabsForSite
  } = deps;

  // The per-host rollup is kept current by the history triggers, so listing
  // Site settings is a small table read instead of a scan of every history row.
  function getHistorySites() {
    let rows = [];
    try { rows = historyDb.getHistorySiteSummary(); } catch (e) {}
    const sites = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row || !row.host) continue;
      sites.set(row.host, {
        host: row.host,
        historyCount: row.history_count,
        historyLastVisit: row.last_visited_timestamp
      });
    }
    return sites;
  }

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
    let historySites = null;
    if (isDefaultProfile) {
      try { historySites = getHistorySites(); } catch (e) { historySites = null; }
    }

    const blockAiSettings = typeof readBlockAiSettings === 'function'
      ? readBlockAiSettings()
      : { blockAi: false, blockAiFeatures: [], blockAiSites: {} };
    const summaries = siteData.buildSiteSummaries({
      historySites,
      cookieHosts: siteData.summarizeCookies(cookies),
      permissions: siteData.permissionsForContainer(readSitePermissions(), resolvedContainerId),
      adBlockAllowlist: typeof readAdBlockAllowlist === 'function' ? readAdBlockAllowlist() : [],
      blockAiHosts: Object.keys(blockAiSettings.blockAiSites || {})
    });
    const sites = blockAi && typeof blockAi.getSiteBlockAiState === 'function'
      ? summaries.map((site) => {
          const state = blockAi.getSiteBlockAiState(site.host, blockAiSettings);
          return state ? { ...site, blockAi: state } : site;
        })
      : summaries;

    return {
      container: { id: resolvedContainerId, name: containerStore.getContainer(resolvedContainerId).name },
      supported: {
        cookies: true,
        cache: typeof targetSession.clearData === 'function',
        history: isDefaultProfile,
        permissions: true,
        adBlock: true,
        blockAi: true
      },
      sites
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

    let siteHistoryUrls = [];
    if (isDefaultProfile) {
      try { siteHistoryUrls = historyDb.getHistoryUrlsForHost(host); } catch (e) { siteHistoryUrls = []; }
    }
    const origins = siteData.originsForHost(host, siteHistoryUrls);

    if (categories.has('cookies')) {
      await clearSiteStorageData(targetSession, origins, ['cookies', 'localStorage', 'indexedDB', 'serviceWorkers', 'fileSystems']);
      await removeCookiesForHost(targetSession, host);
      try { await targetSession.cookies.flushStore(); } catch (e) {}
    }

    if (categories.has('cache')) {
      await clearSiteStorageData(targetSession, origins, ['cache']);
    }

    if (categories.has('history') && isDefaultProfile) {
      try { historyDb.deleteHistoryByHost(host); } catch (e) {}
    }

    if (categories.has('permissions')) {
      const permissionName = String((payload && payload.permission) || '').trim();
      const permissionOrigin = siteData.normalizePermissionOrigin(payload && payload.origin);
      if (permissionName && permissionOrigin && siteData.PERMISSION_LABELS[permissionName]) {
        const cleaned = siteData.removePermissionForOrigin(readSitePermissions(), permissionOrigin, permissionName, containerId);
        writeSitePermissions(cleaned.permissions);
      } else if (permissionName && siteData.PERMISSION_LABELS[permissionName]) {
        const cleaned = siteData.removePermissionForHost(readSitePermissions(), host, permissionName, containerId);
        writeSitePermissions(cleaned.permissions);
      } else {
        const cleaned = siteData.removePermissionsForHost(readSitePermissions(), host, containerId);
        writeSitePermissions(cleaned.permissions);
      }
      // Chromium keeps the old answer for the open document, so a reset must
      // reload the site before it can ask again.
      if (typeof reloadTabsForSite === 'function') reloadTabsForSite(host, containerId);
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
};
