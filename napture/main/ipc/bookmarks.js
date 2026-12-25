// Bookmark tree, session restore and pinned-site persistence IPC. The database
// module is injected so this file only owns the IPC contract.
module.exports = function registerBookmarkIpc(deps) {
  const {
    ipcMain,
    BrowserWindow,
    getWindowState,
    getSetting,
    db,
    scheduleDebouncedSyncPush
  } = deps;

  // Older/API bookmark writes only touched the flat table while the UI reads
  // the authoritative bookmarks_tree setting. Rebuild a tree for those rows so
  // a bookmark added through add-bookmark is never silently invisible.
  function treeFromFlatBookmarks(rows) {
    const nodes = new Map();
    rows.forEach((row) => {
      if (!row) return;
      const isFolder = Number(row.is_folder) === 1;
      nodes.set(row.id, {
        id: 'db-' + row.id,
        type: isFolder ? 'folder' : 'link',
        title: row.title || (isFolder ? 'Bookmarks Folder' : row.url || 'Bookmark'),
        url: isFolder ? '' : (row.url || ''),
        dateAdded: row.date_added || Date.now(),
        ...(isFolder ? { children: [] } : {})
      });
    });

    const roots = [];
    rows.forEach((row) => {
      const node = row && nodes.get(row.id);
      if (!node) return;
      const parent = row.parent_id ? nodes.get(row.parent_id) : null;
      if (parent && Array.isArray(parent.children)) parent.children.push(node);
      else roots.push(node);
    });
    return roots;
  }

  ipcMain.handle('add-bookmark', (event, { title, url, parentId, isFolder }) => {
    return db.addBookmark(title, url, parentId, isFolder);
  });

  ipcMain.handle('remove-bookmark', (event, id) => {
    return db.removeBookmark(id);
  });

  ipcMain.handle('get-bookmarks', () => {
    return db.getBookmarks();
  });

  ipcMain.handle('get-bookmarks-tree', () => {
    const tree = getSetting('bookmarks_tree', null);
    if (Array.isArray(tree) && tree.length > 0) return tree;
    const flat = db.getBookmarks();
    if (Array.isArray(flat) && flat.length > 0) return treeFromFlatBookmarks(flat);
    return Array.isArray(tree) ? tree : null;
  });

  ipcMain.handle('init-empty-bookmarks-tree', () => {
    if (Array.isArray(getSetting('bookmarks_tree', null))) return false;
    const flat = db.getBookmarks();
    if (Array.isArray(flat) && flat.length > 0) return false;
    // Do not mark bookmarks as modified or push: this only records that the
    // profile has no local bookmark tree, avoiding a sync of empty data.
    return db.setSetting('bookmarks_tree', []);
  });

  ipcMain.handle('save-session', (event, tabs) => {
    return db.saveSession(tabs);
  });

  ipcMain.handle('load-session', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const state = getWindowState(win);
    if (state && state.isDetached) {
      return [];
    }
    return db.loadSession();
  });

  ipcMain.handle('save-bookmarks-tree', (event, tree, options = {}) => {
    if (Array.isArray(tree)) {
      const fromSync = Boolean(options && options.fromSync === true);
      db.setSetting('bookmarks_tree', tree);
      if (!fromSync) {
        const now = Date.now();
        db.setSetting('bookmarks_last_modified', now);
      }
      try {
        db.clearAllBookmarks();
        db.addBookmarksBatch(tree, 0);
      } catch (e) {}
      // Saving preserved runtime fields after a sync apply is not a local
      // bookmark change and must not mark bookmarks dirty or push them back.
      if (!fromSync) scheduleDebouncedSyncPush();
    }
    return true;
  });

  ipcMain.handle('save-pinned-sites', (event, sites, options = {}) => {
    if (Array.isArray(sites)) {
      const fromSync = Boolean(options && options.fromSync === true);
      db.setSetting('pinned_sites_sync', sites);
      if (!fromSync) {
        const now = Date.now();
        db.setSetting('pinned_sites_last_modified', now);
      }
      if (!fromSync) scheduleDebouncedSyncPush();
    }
    return true;
  });
};
