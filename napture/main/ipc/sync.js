// Napture Zero-Knowledge Sync IPC. The sync engine owns the protocol; this
// module only forwards the channel calls.
module.exports = function registerSyncIpc(deps) {
  const { ipcMain, syncEngine, getCookiesForSync } = deps;

  ipcMain.handle('sync:get-status', async () => {
    return await syncEngine.getSyncStatus();
  });

  ipcMain.handle('sync:init-group', async (event, name) => {
    return await syncEngine.initSyncGroup(name);
  });

  ipcMain.handle('sync:generate-code', async () => {
    return await syncEngine.generatePairingCode();
  });

  ipcMain.handle('sync:join-group', async (event, { code, name }) => {
    return await syncEngine.joinWithPairingCode(code, name);
  });

  ipcMain.handle('sync:unlink-device', async (event, deviceId) => {
    return await syncEngine.unlinkDevice(deviceId);
  });

  ipcMain.handle('sync:rename-device', async (event, { deviceId, name }) => {
    return await syncEngine.renameDevice(deviceId, name);
  });

  ipcMain.handle('sync:leave-group', () => {
    return syncEngine.leaveSyncGroup();
  });

  ipcMain.handle('sync:sync-now', async () => {
    return await syncEngine.syncData(getCookiesForSync);
  });

  ipcMain.handle('sync:set-option', (event, options) => {
    return syncEngine.setSyncOptions(options);
  });
};
