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
    deleteHistoryItems,
    clearAllHistory,
    readSitePermissions,
    writeSitePermissions,
    broadcastSiteDataChanged,
    getPageActionTarget
  } = deps;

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
    let historyRows = [];
    if (isDefaultProfile) {
      try { historyRows = historyDb.getAllHistory(); } catch (e) {}
    }

    return {
      container: { id: resolvedContainerId, name: containerStore.getContainer(resolvedContainerId).name },
      supported: {
        cookies: true,
        cache: typeof targetSession.clearData === 'function',
        history: isDefaultProfile,
        permissions: true
      },
      sites: siteData.buildSiteSummaries({
        historyRows,
        cookieHosts: siteData.summarizeCookies(cookies),
        permissions: siteData.permissionsForContainer(readSitePermissions(), resolvedContainerId)
      })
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

    let siteHistoryRows = [];
    if (isDefaultProfile) {
      let historyRows = [];
      try { historyRows = historyDb.getAllHistory(); } catch (e) {}
      siteHistoryRows = historyRows.filter((row) => siteData.hostFromUrl(row && row.url) === host);
    }
    const origins = siteData.originsForHost(host, siteHistoryRows.map((row) => row.url));

    if (categories.has('cookies')) {
      await clearSiteStorageData(targetSession, origins, ['cookies', 'localStorage', 'indexedDB', 'serviceWorkers', 'fileSystems']);
      await removeCookiesForHost(targetSession, host);
      try { await targetSession.cookies.flushStore(); } catch (e) {}
    }

    if (categories.has('cache')) {
      await clearSiteStorageData(targetSession, origins, ['cache']);
    }

    if (categories.has('history') && isDefaultProfile) {
      const ids = siteHistoryRows.map((row) => row.id);
      if (ids.length > 0) deleteHistoryItems(ids);
    }

    if (categories.has('permissions')) {
      const permissionName = String((payload && payload.permission) || '').trim();
      if (permissionName && siteData.PERMISSION_LABELS[permissionName]) {
        const cleaned = siteData.removePermissionForHost(readSitePermissions(), host, permissionName, containerId);
        writeSitePermissions(cleaned.permissions);
      } else {
        const cleaned = siteData.removePermissionsForHost(readSitePermissions(), host, containerId);
        writeSitePermissions(cleaned.permissions);
      }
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
