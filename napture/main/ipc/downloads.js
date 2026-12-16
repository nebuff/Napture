// Download IPC: list history, pause/resume/cancel, clear entries, reveal files
// and open the downloads folder. Download state stays owned by the main process
// and is reached through the getter/setter pair.
const { openDownloadedFileSafely, fileNameFromPath, mimeTypeFromFileName } = require('../../download-safety');

module.exports = function registerDownloadIpc(deps) {
  const {
    ipcMain,
    app,
    fs,
    path,
    shell,
    dialog,
    BrowserWindow,
    getWindowFromWebContents,
    getWindowState,
    hideOmnibarPopup,
    t,
    getSetting,
    saveDownloadHistory,
    broadcastDownloadUpdated,
    activeDownloadItems,
    activeMediaDownloads,
    getDownloadHistory,
    setDownloadHistory
  } = deps;

  function getDownloadRoots() {
    const roots = [];
    const configuredDir = getSetting('downloadPath', '');
    if (configuredDir && typeof configuredDir === 'string') roots.push(configuredDir);
    try {
      roots.push(app.getPath('downloads'));
    } catch (e) {}
    return Array.from(new Set(roots.map((dir) => path.resolve(dir))));
  }

  // A separator-safe check: /downloads-other must not pass for /downloads.
  function isInsideDownloadFolder(candidate) {
    return getDownloadRoots().some((root) => candidate === root || candidate.startsWith(root + path.sep));
  }

  function isFileOnDisk(filePath) {
    try {
      return fs.statSync(filePath).isFile();
    } catch (e) {
      return false;
    }
  }

  function findRecordedDownload(id) {
    if (!id || typeof id !== 'string') return null;
    const record = getDownloadHistory().find((entry) => entry && entry.id === id);
    if (record && typeof record.path === 'string' && record.path) return record;
    const item = activeDownloadItems.get(id);
    if (item) {
      let recordedPath = null;
      try {
        recordedPath = typeof item.getSavePath === 'function' ? item.getSavePath() : null;
      } catch (e) {}
      if (recordedPath) {
        let recordedName = path.basename(recordedPath);
        try {
          if (typeof item.getFilename === 'function') recordedName = item.getFilename() || recordedName;
        } catch (e) {}
        return { id, path: recordedPath, name: recordedName };
      }
    }
    return null;
  }

  // The page names a download by id, or by the file it shows. An id is looked up
  // in the records the main process owns, and the recorded path wins. Any path
  // the page sends must be absolute, inside a download folder, and a real file.
  function resolveDownloadTarget(itemData) {
    const sent = typeof itemData === 'string'
      ? itemData
      : itemData && typeof itemData === 'object'
        ? itemData
        : null;

    const record = findRecordedDownload(sent && typeof sent === 'object' ? sent.id : sent);
    if (record) {
      const recorded = path.resolve(record.path);
      if (!isFileOnDisk(recorded)) {
        return { ok: false, error: 'The downloaded file is no longer on disk.' };
      }
      const recordedName = fileNameFromPath(recorded);
      return {
        ok: true,
        filePath: recorded,
        fileName: recordedName,
        mimeType: mimeTypeFromFileName(recordedName)
      };
    }

    const claimed = typeof sent === 'string' ? sent : sent && sent.path;
    if (!claimed || typeof claimed !== 'string') {
      return { ok: false, error: 'No download was named.' };
    }
    if (!path.isAbsolute(claimed)) {
      return { ok: false, error: 'The download path must be absolute.' };
    }
    const resolved = path.resolve(claimed);
    if (!isInsideDownloadFolder(resolved)) {
      return { ok: false, error: 'The download path is outside the download folder.' };
    }
    if (!isFileOnDisk(resolved)) {
      return { ok: false, error: 'The downloaded file is not on disk.' };
    }
    const resolvedName = fileNameFromPath(resolved);
    return {
      ok: true,
      filePath: resolved,
      fileName: resolvedName,
      mimeType: mimeTypeFromFileName(resolvedName)
    };
  }

  function reportRefused(event, error) {
    try {
      console.error('Download action refused:', error);
    } catch (e) {}
    if (event && event.sender && typeof event.sender.send === 'function') {
      try {
        event.sender.send('download-action-error', { error });
      } catch (e) {}
    }
    return { ok: false, error };
  }

  // A save dialog can put a file outside the download folders. That path is
  // still ours because the main process recorded it.
  function isRecordedPath(resolved) {
    return getDownloadHistory().some((entry) => (
      entry && typeof entry.path === 'string' && entry.path && path.resolve(entry.path) === resolved
    ));
  }

  // Native icons are kept for drags: startDrag must run synchronously in the
  // dragstart handler, so the icon cannot be fetched at that moment.
  const dragIconCache = new Map();

  ipcMain.handle('get-file-icon', async (event, filePath) => {
    if (!filePath || typeof filePath !== 'string' || !path.isAbsolute(filePath)) return null;
    const resolvedIcon = path.resolve(filePath);
    if (!isInsideDownloadFolder(resolvedIcon) && !isRecordedPath(resolvedIcon)) return null;
    try {
      if (app && typeof app.getFileIcon === 'function') {
        const nativeImg = await app.getFileIcon(filePath, { size: 'normal' });
        if (nativeImg && !nativeImg.isEmpty()) {
          dragIconCache.set(resolvedIcon, nativeImg);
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

  async function handleOpenFile(itemData, event) {
    const target = resolveDownloadTarget(itemData);
    if (!target.ok) return reportRefused(event, target.error);
    const parent = event && event.sender && BrowserWindow
      ? BrowserWindow.fromWebContents(event.sender)
      : null;
    await openDownloadedFileSafely({
      filePath: target.filePath,
      fileName: target.fileName,
      mimeType: target.mimeType,
      shell,
      dialog,
      parent
    });
    return { ok: true };
  }

  function handleShowInFolder(itemData, event) {
    const target = resolveDownloadTarget(itemData);
    if (!target.ok) return reportRefused(event, target.error);
    shell.showItemInFolder(target.filePath);
    return { ok: true };
  }

  ipcMain.on('open-downloaded-file', (event, itemData) => {
    handleOpenFile(itemData, event).catch((err) => {
      reportRefused(event, err && err.message ? err.message : 'The download could not be opened.');
    });
  });

  ipcMain.handle('open-downloaded-file', (event, itemData) => {
    return handleOpenFile(itemData, event);
  });

  ipcMain.on('show-downloaded-file-in-folder', (event, itemData) => {
    handleShowInFolder(itemData, event);
  });

  // Dragging a file out of Napture hands it to the OS: the desktop, a file
  // manager, or a page that accepts file drops. The native drag must start in
  // the main process, so the page only asks for it here.
  ipcMain.on('start-drag-download', (event, itemData) => {
    const target = resolveDownloadTarget(itemData);
    if (!target.ok) return reportRefused(event, target.error);
    if (!event.sender || typeof event.sender.startDrag !== 'function') return;

    // startDrag must run while the dragstart event is still being handled, so
    // nothing may be awaited here. The file's icon is cached by get-file-icon;
    // the app logo is the fallback when the OS has no icon for the type.
    const icon = dragIconCache.get(target.filePath) || path.join(__dirname, '..', '..', 'logo.png');

    // Is this drag started from the downloads menu? Then the menu belongs to
    // the drag and closes when the drag loop returns.
    let menuWindow = null;
    try {
      const win = getWindowFromWebContents(event.sender);
      const state = win ? getWindowState(win) : null;
      if (state && state.omnibarPopupView && state.omnibarPopupView.webContents === event.sender) {
        menuWindow = win;
      }
    } catch (e) {}

    try {
      // The call returns when the user drops the file or cancels the drag.
      event.sender.startDrag({ file: target.filePath, icon });
    } catch (e) {
      reportRefused(event, 'The file could not be dragged out.');
    }

    if (menuWindow) hideOmnibarPopup(menuWindow);
  });

  ipcMain.handle('show-downloaded-file-in-folder', (event, itemData) => {
    return handleShowInFolder(itemData, event);
  });
};
