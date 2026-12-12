// Download IPC: list history, pause/resume/cancel, clear entries, reveal files
// and open the downloads folder. Download state stays owned by the main process
// and is reached through the getter/setter pair.
const { openDownloadedFileSafely } = require('../../download-safety');

module.exports = function registerDownloadIpc(deps) {
  const {
    ipcMain,
    app,
    fs,
    path,
    shell,
    dialog,
    BrowserWindow,
    t,
    getSetting,
    saveDownloadHistory,
    broadcastDownloadUpdated,
    activeDownloadItems,
    activeMediaDownloads,
    getDownloadHistory,
    setDownloadHistory
  } = deps;

  ipcMain.handle('get-file-icon', async (event, filePath) => {
    if (!filePath || typeof filePath !== 'string') return null;
    try {
      if (app && typeof app.getFileIcon === 'function') {
        const nativeImg = await app.getFileIcon(filePath, { size: 'normal' });
        if (nativeImg && !nativeImg.isEmpty()) {
          return nativeImg.toDataURL();
        }
      }
    } catch (e) {}
    return null;
  });

  ipcMain.handle('get-recent-downloads', () => {
    return getDownloadHistory();
  });

  ipcMain.handle('pause-download', (event, id) => {
    const item = activeDownloadItems.get(id);
    if (item && !item.isPaused()) {
      try { item.pause(); } catch (e) {}
      const record = getDownloadHistory().find(i => i.id === id);
      if (record) {
        record.paused = true;
        record.timeStr = t('status_paused');
      }
      broadcastDownloadUpdated();
      return true;
    }
    return false;
  });

  ipcMain.handle('resume-download', (event, id) => {
    const item = activeDownloadItems.get(id);
    if (item && item.isPaused()) {
      try { item.resume(); } catch (e) {}
      const record = getDownloadHistory().find(i => i.id === id);
      if (record) {
        record.paused = false;
        record.timeStr = t('status_resuming');
      }
      broadcastDownloadUpdated();
      return true;
    }
    return false;
  });

  ipcMain.handle('cancel-download', (event, id) => {
    // yt-dlp media downloads are processes, not DownloadItems.
    const mediaTask = activeMediaDownloads.get(id);
    if (mediaTask) {
      mediaTask.cancelled = true;
      try { mediaTask.child.kill(); } catch (e) {}
      const mediaRecord = mediaTask.record;
      if (mediaRecord) {
        mediaRecord.cancelled = true;
        mediaRecord.failed = false;
        mediaRecord.completed = false;
        mediaRecord.paused = false;
        mediaRecord.timeStr = t('status_cancelled');
      }
      saveDownloadHistory();
      broadcastDownloadUpdated();
      return true;
    }

    const item = activeDownloadItems.get(id);
    if (item) {
      try { item.cancel(); } catch (e) {}
      activeDownloadItems.delete(id);
    }
    const record = getDownloadHistory().find(i => i.id === id);
    if (record) {
      record.cancelled = true;
      record.completed = false;
      record.paused = false;
      record.timeStr = t('status_cancelled');
    }
    saveDownloadHistory();
    broadcastDownloadUpdated();
    return true;
  });

  ipcMain.handle('clear-downloads-history', () => {
    setDownloadHistory(getDownloadHistory().filter(item => !item.completed && !item.cancelled));
    saveDownloadHistory();
    broadcastDownloadUpdated();
    return true;
  });

  ipcMain.handle('delete-download-item', (event, id) => {
    const mediaTask = activeMediaDownloads.get(id);
    if (mediaTask) {
      mediaTask.cancelled = true;
      try { mediaTask.child.kill(); } catch (e) {}
      activeMediaDownloads.delete(id);
    }
    setDownloadHistory(getDownloadHistory().filter(i => i.id !== id));
    saveDownloadHistory();
    broadcastDownloadUpdated();
    return true;
  });

  ipcMain.handle('open-downloads-folder', () => {
    const configuredDir = getSetting('downloadPath', app.getPath('downloads'));
    const targetDir = fs.existsSync(configuredDir) ? configuredDir : app.getPath('downloads');
    shell.openPath(targetDir);
    return true;
  });

  function resolveDownloadItemPath(itemData) {
    const configuredDir = getSetting('downloadPath', app.getPath('downloads'));
    const fallbackDir = fs.existsSync(configuredDir) ? configuredDir : app.getPath('downloads');
    if (!itemData) return { targetPath: null, fallbackDir };
    let targetPath = typeof itemData === 'string' ? itemData : itemData.path;
    if (!targetPath && itemData && itemData.name) {
      targetPath = path.join(fallbackDir, itemData.name);
    }
    return { targetPath, fallbackDir };
  }

  async function handleOpenFile(itemData, event) {
    const { targetPath, fallbackDir } = resolveDownloadItemPath(itemData);
    if (targetPath && fs.existsSync(targetPath)) {
      const parent = event && event.sender && BrowserWindow
        ? BrowserWindow.fromWebContents(event.sender)
        : null;
      await openDownloadedFileSafely({
        filePath: targetPath,
        fileName: (itemData && typeof itemData === 'object' && itemData.name) || path.basename(targetPath),
        mimeType: itemData && typeof itemData === 'object' ? itemData.mimeType : null,
        shell,
        dialog,
        parent
      });
    } else {
      shell.openPath(fallbackDir);
    }
  }

  function handleShowInFolder(itemData) {
    const { targetPath, fallbackDir } = resolveDownloadItemPath(itemData);
    if (targetPath && fs.existsSync(targetPath)) {
      shell.showItemInFolder(targetPath);
    } else {
      shell.openPath(fallbackDir);
    }
  }

  ipcMain.on('open-downloaded-file', (event, itemData) => {
    handleOpenFile(itemData, event);
  });

  ipcMain.handle('open-downloaded-file', (event, itemData) => {
    return handleOpenFile(itemData, event).then(() => true);
  });

  ipcMain.on('show-downloaded-file-in-folder', (event, itemData) => {
    handleShowInFolder(itemData);
  });

  ipcMain.handle('show-downloaded-file-in-folder', (event, itemData) => {
    handleShowInFolder(itemData);
    return true;
  });
};
