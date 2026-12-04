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

  ipcMain.handle('get-history', (event, query) => {
    return searchHistory(query);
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
