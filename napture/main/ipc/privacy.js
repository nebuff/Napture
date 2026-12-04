// Certificate trust overrides and browsing-data clearing IPC. The origins set
// is shared with the app-level `certificate-error` listener in main.js, and the
// download history is replaced through a setter because main.js reassigns it.
module.exports = function registerPrivacyIpc(deps) {
  const {
    ipcMain,
    allowedCertificateOrigins,
    clearAllHistory,
    containerStore,
    saveDownloadHistory,
    setDownloadHistory,
    syncEngine
  } = deps;

  ipcMain.handle('allow-certificate-error', (event, targetUrl) => {
    if (!targetUrl) return false;
    try {
      const parsed = new URL(targetUrl);
      allowedCertificateOrigins.add(parsed.origin);
      allowedCertificateOrigins.add(parsed.hostname);
      allowedCertificateOrigins.add(targetUrl);
      return true;
    } catch (e) {
      allowedCertificateOrigins.add(targetUrl);
      return true;
    }
  });

  ipcMain.handle('clear-browsing-data', async (event, options = {}) => {
    if (options.history) {
      clearAllHistory();
    }
    if (options.cookies || options.cache) {
      const types = [];
      if (options.cookies) {
        types.push('cookies', 'localStorage', 'sessionStorage');
        if (syncEngine && typeof syncEngine.resetCookiesSyncState === 'function') {
          syncEngine.resetCookiesSyncState();
        }
      }
      if (options.cache) types.push('appcache', 'shadercache', 'cachestorage', 'serviceworkers');
      const { session } = require('electron');
      const targetSessions = [];
      if (session && session.defaultSession) targetSessions.push(session.defaultSession);
      for (const container of containerStore.getContainers()) {
        try { targetSessions.push(containerStore.getSessionForContainer(container.id)); } catch (e) {}
      }
      for (const targetSession of targetSessions) {
        await targetSession.clearStorageData({ storages: types });
        if (options.cookies) {
          try { await targetSession.cookies.flushStore(); } catch (e) {}
        }
        if (options.cache) {
          try {
            await targetSession.clearCache();
            await targetSession.clearHostResolverCache();
          } catch (e) {}
        }
      }
    }
    if (options.downloads) {
      setDownloadHistory([]);
      saveDownloadHistory();
    }
    return true;
  });
};
