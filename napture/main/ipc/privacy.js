// Certificate trust overrides and browsing-data clearing IPC. Exceptions are
// owned by napture/main/certificate-exceptions.js and shared with the app-level
// `certificate-error` listener in main.js. The download history is replaced
// through a setter because main.js reassigns it.
module.exports = function registerPrivacyIpc(deps) {
  const {
    ipcMain,
    certificateExceptions,
    clearAllHistory,
    containerStore,
    saveDownloadHistory,
    setDownloadHistory,
    syncEngine
  } = deps;

  // "Continue anyway" only grants one navigation, and only for the hostname of
  // the request that actually failed in this tab. Anything that is not a plain
  // http or https URL is refused.
  ipcMain.handle('allow-certificate-error', (event, targetUrl) => {
    const senderId = event && event.sender && typeof event.sender.id === 'number' ? event.sender.id : null;
    if (senderId === null) return false;
    return certificateExceptions.grantForSender(senderId, targetUrl);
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
