// Napture Sync v1 IPC. The sync engine owns the protocol; this module only
// forwards the channel calls and forwards first-sync progress to the popup.
module.exports = function registerSyncIpc(deps) {
  const { ipcMain, syncEngine, createSyncProgressWindow, sendSyncProgress, closeSyncProgressWindow } = deps;

  if (syncEngine && typeof syncEngine.setFirstSyncProgressListener === 'function') {
    syncEngine.setFirstSyncProgressListener((data) => {
      if (typeof sendSyncProgress === 'function') sendSyncProgress(data);
    });
  }

  async function ensureProgressWindow() {
    if (typeof createSyncProgressWindow !== 'function') return;
    try {
      await createSyncProgressWindow();
    } catch (e) {}
  }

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

  ipcMain.handle('sync:choose-first-sync', async (event, choice) => {
    await ensureProgressWindow();
    return syncEngine.chooseFirstSync(choice);
  });

  ipcMain.handle('sync:sync-now', async () => {
    const status = syncEngine.getSyncStatus();
    // Wait for the starting-copy choice before showing the progress window.
    if (status && status.linked && !status.firstSyncDone && status.firstSyncChoice) {
      await ensureProgressWindow();
    }
    return await syncEngine.syncNow();
  });

  ipcMain.handle('sync:cancel-first-sync', async () => {
    if (syncEngine && typeof syncEngine.cancelFirstSync === 'function') {
      return syncEngine.cancelFirstSync();
    }
    return { canceled: false };
  });

  ipcMain.handle('sync:close-progress', async () => {
    if (typeof closeSyncProgressWindow === 'function') closeSyncProgressWindow();
    return { ok: true };
  });

  ipcMain.handle('sync:unlink', async () => {
    return await syncEngine.unlink();
  });
};
