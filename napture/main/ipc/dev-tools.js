'use strict';

// Developer IPC for Settings > Developer.
//
// main.js registers this module only when the app is unpackaged, so packaged
// production and beta builds have no handlers behind these channels at all.
// Every mutation goes through the same stores the browser itself uses, which
// keeps the seeded state indistinguishable from normal browsing.

const os = require('os');
const devSeed = require('../../dev-seed');

const MB = 1024 * 1024;

function registerDevToolsIpc(deps) {
  const {
    ipcMain,
    app,
    shell,
    fs,
    path,
    getSetting,
    setSetting,
    historyDb,
    containerStore,
    getArchivePath,
    broadcastSettingChanged,
    broadcastContainersChanged,
    browserWindows,
    getWindowState,
    getActiveView,
    getMainWindow,
    runMemorySaver,
    DEFAULT_MEMORY_TARGET_MB = 1500,
    classifyMemoryPressure
  } = deps;

  function appMemoryBytes() {
    let bytes = 0;
    try {
      for (const metric of app.getAppMetrics()) {
        const workingSetKb = Number(metric && metric.memory && metric.memory.workingSetSize);
        if (Number.isFinite(workingSetKb) && workingSetKb > 0) bytes += workingSetKb * 1024;
      }
    } catch (e) {}
    return bytes;
  }

  function memorySummary() {
    const appBytes = appMemoryBytes();
    const configured = Number(getSetting('memoryTarget', DEFAULT_MEMORY_TARGET_MB));
    const targetMB = Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_MEMORY_TARGET_MB;
    const systemBytes = typeof os.totalmem === 'function' ? os.totalmem() : 0;
    const pressure = typeof classifyMemoryPressure === 'function'
      ? classifyMemoryPressure({ appBytes, targetBytes: targetMB * MB, systemBytes })
      : 'normal';
    return { appMB: Math.round(appBytes / MB), targetMB, systemBytes, pressure };
  }

  function tabCounts() {
    let tabs = 0;
    let sleeping = 0;
    for (const win of browserWindows) {
      if (!win || win.isDestroyed()) continue;
      const state = getWindowState(win);
      if (!state) continue;
      tabs += state.tabs ? state.tabs.size : 0;
      sleeping += state.sleptTabs ? state.sleptTabs.size : 0;
    }
    return { tabs, sleeping };
  }

  function sendToChromeWindows(channel, payload) {
    for (const win of browserWindows) {
      if (!win || win.isDestroyed()) continue;
      try { win.webContents.send(channel, payload); } catch (e) {}
    }
  }

  // Container ids are part of the seed fixtures, so the store's display list is
  // written directly instead of going through createContainer's slug maker.
  function ensureSeedContainers() {
    const existing = containerStore.getContainers();
    const byId = new Map(existing.map((container) => [container.id, container]));
    let added = 0;
    for (const container of devSeed.DEV_CONTAINERS) {
      if (byId.has(container.id)) continue;
      byId.set(container.id, { ...container });
      added += 1;
    }
    if (added > 0) setSetting('containers', Array.from(byId.values()));

    const sites = { ...containerStore.readSites() };
    let sitesChanged = false;
    for (const [site, containerId] of Object.entries(devSeed.DEV_CONTAINER_SITES)) {
      if (!byId.has(containerId)) continue;
      if (sites[site] === containerId) continue;
      sites[site] = containerId;
      sitesChanged = true;
    }
    if (sitesChanged) setSetting('containerSites', sites);

    return { added, total: byId.size };
  }

  function saveBookmarkTree(tree) {
    setSetting('bookmarks_tree', tree);
    setSetting('bookmarks_last_modified', Date.now());
    try {
      historyDb.clearAllBookmarks();
      historyDb.addBookmarksBatch(tree, 0);
    } catch (e) {
      console.error('[DevTools] Failed to rebuild flat bookmarks:', e);
    }
  }

  function buildState() {
    const counts = tabCounts();
    const bookmarks = historyDb.getBookmarks() || [];
    let sessions = 0;
    try { sessions = (historyDb.loadSession() || []).length; } catch (e) {}
    return {
      devMode: true,
      packaged: !!app.isPackaged,
      channel: getSetting('updateChannel', 'stable'),
      versions: {
        app: app.getVersion(),
        electron: process.versions.electron || '',
        chromium: process.versions.chrome || '',
        node: process.versions.node || ''
      },
      profilePath: app.getPath('userData'),
      databasePath: path.join(app.getPath('userData'), 'history.db'),
      archivePath: getArchivePath(),
      memory: memorySummary(),
      tabs: counts.tabs,
      sleepingTabs: counts.sleeping,
      containers: containerStore.getContainers().length,
      sessions,
      bookmarks: bookmarks.filter((row) => Number(row.is_folder) !== 1).length,
      bookmarkFolders: bookmarks.filter((row) => Number(row.is_folder) === 1).length
    };
  }

  ipcMain.handle('dev:get-state', () => buildState());

  ipcMain.handle('dev:seed-test-data', (event, options = {}) => {
    const scope = String(options.scope || 'all').toLowerCase();
    const scopes = devSeed.resolveSeedScopes(scope);
    if (scopes.length === 0) throw new Error('Unknown developer seed scope: ' + scope);

    const summary = {
      scope,
      tabs: 0,
      pins: 0,
      bookmarkLinks: 0,
      bookmarkFolders: 0,
      containers: 0,
      history: 0,
      settings: 0,
      replaceTabs: !!options.replaceTabs
    };

    let containersChanged = false;
    if (scopes.some((name) => name === 'containers' || name === 'tabs' || name === 'pins')) {
      const applied = ensureSeedContainers();
      summary.containers = applied.added;
      containersChanged = applied.added > 0;
    }

    if (scopes.includes('bookmarks')) {
      const existingTree = getSetting('bookmarks_tree', []);
      const merged = devSeed.mergeSeedBookmarks(Array.isArray(existingTree) ? existingTree : []);
      saveBookmarkTree(merged);
      const seededTree = devSeed.buildSeedBookmarksTree();
      summary.bookmarkLinks = devSeed.countBookmarkLinks(seededTree);
      summary.bookmarkFolders = devSeed.countBookmarkFolders(seededTree);
    }

    if (scopes.includes('history')) {
      const entries = devSeed.buildSeedHistory(Date.now());
      for (const entry of entries) {
        try {
          historyDb.addHistory(entry.url, entry.title, entry.favicon, entry.timestamp);
        } catch (e) {}
      }
      summary.history = entries.length;
    }

    if (scopes.includes('settings')) {
      for (const [key, value] of Object.entries(devSeed.DEV_TEST_SETTINGS)) {
        setSetting(key, value);
        broadcastSettingChanged(key, value);
        summary.settings += 1;
      }
    }

    if (scopes.includes('tabs') || scopes.includes('pins')) {
      const tabs = scopes.includes('tabs') ? devSeed.buildSeedTabs() : [];
      const pins = scopes.includes('pins') ? devSeed.buildSeedPins() : [];
      sendToChromeWindows('dev-seed-action', {
        action: 'apply',
        tabs,
        pins,
        replaceTabs: !!options.replaceTabs && scopes.includes('tabs'),
        tabPrefix: devSeed.SEED_PREFIX
      });
      summary.tabs = tabs.length;
      summary.pins = pins.length;
    }

    if (containersChanged) broadcastContainersChanged();
    return summary;
  });

  // Removes only what this dev tool generated: seeded bookmark nodes and the
  // seeded tabs the renderer owns. Containers, test settings and history stay
  // put, because seeded history URLs can also be real browsing the tester
  // wants to keep.
  ipcMain.handle('dev:clear-test-data', () => {
    const existingTree = getSetting('bookmarks_tree', []);
    const cleaned = devSeed.stripSeedBookmarks(Array.isArray(existingTree) ? existingTree : []);
    const removedBookmarks = devSeed.countBookmarkLinks(existingTree) - devSeed.countBookmarkLinks(cleaned);
    saveBookmarkTree(cleaned);

    sendToChromeWindows('dev-seed-action', {
      action: 'clear',
      tabPrefix: devSeed.SEED_PREFIX,
      pins: devSeed.buildSeedPins().map((pin) => ({ url: pin.url }))
    });

    return { removedBookmarks };
  });

  ipcMain.handle('dev:run-memory-saver', async () => {
    if (typeof runMemorySaver !== 'function') throw new Error('Memory saver is unavailable.');
    const before = memorySummary();
    const slept = await runMemorySaver({ forcedPressure: 'critical' });
    const after = memorySummary();
    return { sleptTabIds: Array.isArray(slept) ? slept : [], beforeMB: before.appMB, afterMB: after.appMB, pressure: after.pressure };
  });

  ipcMain.handle('dev:reload-chrome', () => {
    let reloaded = 0;
    for (const win of browserWindows) {
      if (!win || win.isDestroyed()) continue;
      try {
        win.webContents.reload();
        reloaded += 1;
      } catch (e) {}
    }
    return { reloaded };
  });

  ipcMain.handle('dev:toggle-devtools', () => {
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (!win || win.isDestroyed()) return { open: false };
    const view = typeof getActiveView === 'function' ? getActiveView(win) : null;
    if (!view || !view.webContents || view.webContents.isDestroyed()) return { open: false };
    const contents = view.webContents;
    if (contents.isDevToolsOpened()) contents.closeDevTools();
    else contents.openDevTools({ mode: 'detach' });
    return { open: contents.isDevToolsOpened() };
  });

  ipcMain.handle('dev:clear-swap-archive', () => {
    let removed = 0;
    try {
      const archiveDir = getArchivePath();
      for (const name of fs.readdirSync(archiveDir)) {
        if (!name.endsWith('.json')) continue;
        try {
          fs.unlinkSync(path.join(archiveDir, name));
          removed += 1;
        } catch (e) {}
      }
    } catch (e) {}
    return { removed };
  });

  ipcMain.handle('dev:open-path', async (event, target) => {
    const userData = app.getPath('userData');
    if (target === 'profile') {
      await shell.openPath(userData);
      return { opened: userData };
    }
    if (target === 'archive') {
      const archiveDir = getArchivePath();
      await shell.openPath(archiveDir);
      return { opened: archiveDir };
    }
    if (target === 'database') {
      shell.showItemInFolder(path.join(userData, 'history.db'));
      return { opened: path.join(userData, 'history.db') };
    }
    throw new Error('Unknown developer path target.');
  });
}

// Same callable export shape as the other main/ipc modules; the named property
// keeps the registration function importable in tests.
module.exports = registerDevToolsIpc;
module.exports.registerDevToolsIpc = registerDevToolsIpc;
