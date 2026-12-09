// History query and deletion IPC. The database functions are injected so this
// module stays a thin transport layer.
module.exports = function registerHistoryIpc(deps) {
  const {
    ipcMain,
    searchHistory,
    deleteHistoryItem,
    deleteHistoryItems,
    clearAllHistory
  } = deps;

  ipcMain.handle('get-history', (event, query, limit) => {
    // The History page passes 0 to list every date, while the history panel and
    // omnibar only need the newest handful of rows. Anything else the renderer
    // sends (missing, NaN, negative) falls back to the database default.
    const hasLimit = limit !== undefined && limit !== null;
    const rowLimit = hasLimit ? Math.floor(Number(limit)) : NaN;
    const safeLimit = Number.isFinite(rowLimit) && rowLimit >= 0 ? rowLimit : undefined;
    return searchHistory(query, safeLimit);
  });

  ipcMain.handle('delete-history-item', (event, id) => {
    return deleteHistoryItem(id);
  });

  ipcMain.handle('delete-history-items', (event, ids) => {
    return deleteHistoryItems(ids);
  });

  ipcMain.handle('clear-all-history', () => {
    return clearAllHistory();
  });
};
