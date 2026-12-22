// Napture Sync v1 IPC. The sync engine owns the protocol; this module only
// forwards the channel calls.
module.exports = function registerSyncIpc(deps) {
  const { ipcMain, syncEngine } = deps;

  ipcMain.handle('sync:get-status', async () => {
    return syncEngine.getSyncStatus();
  });

  ipcMain.handle('sync:create-link-code', async (event, name) => {
    return await syncEngine.createLinkCode(name);
  });

  ipcMain.handle('sync:check-link', async () => {
    return await syncEngine.checkLink();
  });

  ipcMain.handle('sync:join-link-code', async (event, { code, name } = {}) => {
    return await syncEngine.joinLinkCode(code, name);
  });

  ipcMain.handle('sync:choose-first-sync', (event, choice) => {
    return syncEngine.chooseFirstSync(choice);
  });

  ipcMain.handle('sync:sync-now', async () => {
    return await syncEngine.syncNow();
  });

  ipcMain.handle('sync:unlink', async () => {
    return await syncEngine.unlink();
  });
};
