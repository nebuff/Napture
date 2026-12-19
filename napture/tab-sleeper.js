'use strict';

// Tab sleeping / wake-up engine shared by the main process.
// All Electron and browser state is injected through a runtime context so the
// production paths can be exercised in Jest without launching a browser.

const { MIN_TAB_AGE_MS } = require('./memory-manager');
const { getDisplayUrl } = require('./main/error-pages');

const TAB_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function isValidTabId(tabId) {
  return typeof tabId === 'string' && TAB_ID_PATTERN.test(tabId);
}

function getArchiveFilePath(context, tabId) {
  const { path, getArchivePath } = context;
  if (!isValidTabId(tabId)) return null;
  try {
    const archiveRoot = path.resolve(getArchivePath());
    const candidate = path.resolve(archiveRoot, `${tabId}.json`);
    const relative = path.relative(archiveRoot, candidate);
    if (!relative || path.isAbsolute(relative) || relative.startsWith('..') || relative.includes(path.sep)) {
      return null;
    }
    return candidate;
  } catch (e) {
    return null;
  }
}

function captureNavigationHistory(webContents, { maxEntries = 50 } = {}) {
  try {
    const history = webContents.navigationHistory;
    if (!history || typeof history.getAllEntries !== 'function') return null;
    let entries = history.getAllEntries();
    if (!Array.isArray(entries) || entries.length === 0) return null;

    let index = typeof history.getActiveIndex === 'function' ? history.getActiveIndex() : entries.length - 1;
    // Page state snapshots can be large; keep enough history to feel native
    // without writing unbounded archives for very long-lived tabs.
    if (entries.length > maxEntries) {
      const start = Math.max(0, Math.min(index - Math.floor(maxEntries / 2), entries.length - maxEntries));
      entries = entries.slice(start, start + maxEntries);
      index -= start;
    }

    return { entries, index };
  } catch (e) {
    return null;
  }
}

function captureScrollState(webContents, { timeoutMs = 1500 } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (state) => {
      if (settled) return;
      settled = true;
      resolve(state || { scrollX: 0, scrollY: 0 });
    };
    const timer = setTimeout(() => finish({ scrollX: 0, scrollY: 0 }), timeoutMs);
    if (timer.unref) timer.unref();

    try {
      webContents.executeJavaScript('({ scrollX: window.scrollX || 0, scrollY: window.scrollY || 0 })')
        .then((state) => { clearTimeout(timer); finish(state); })
        .catch(() => { clearTimeout(timer); finish({ scrollX: 0, scrollY: 0 }); });
    } catch (e) {
      clearTimeout(timer);
      finish({ scrollX: 0, scrollY: 0 });
    }
  });
}

function getAppMemorySnapshot(app) {
  let appBytes = 0;
  const bytesByPid = new Map();
  let metrics = [];
  try {
    metrics = app && typeof app.getAppMetrics === 'function' ? app.getAppMetrics() : [];
  } catch (e) {
    metrics = [];
  }

  for (const metric of metrics) {
    if (!metric || !metric.memory) continue;
    const workingSetKb = Number(metric.memory.workingSetSize);
    if (!Number.isFinite(workingSetKb) || workingSetKb <= 0) continue;
    const bytes = workingSetKb * 1024;
    appBytes += bytes;
    if (metric.pid) bytesByPid.set(metric.pid, bytes);
  }

  return { appBytes, bytesByPid };
}

function rehydrateArchivedTab(context, view, tabId, url) {
  const { fs } = context;
  const file = getArchiveFilePath(context, tabId);
  const fallbackUrl = getDisplayUrl((url && url !== 'about:blank') ? url : 'napture://welcome');
  let data = null;

  if (file) {
    try {
      if (fs.existsSync(file)) data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      data = null;
      try { fs.unlinkSync(file); } catch (err) {}
    }
  }

  const archivedUrl = data && typeof data.url === 'string' ? data.url : null;
  const targetUrl = (archivedUrl && archivedUrl !== 'about:blank') ? getDisplayUrl(archivedUrl) : fallbackUrl;
  const archivedScrollX = Number(data && data.scrollX);
  const archivedScrollY = Number(data && data.scrollY);
  const scrollX = Number.isFinite(archivedScrollX) ? archivedScrollX : 0;
  const scrollY = Number.isFinite(archivedScrollY) ? archivedScrollY : 0;
  let scrollRestored = false;

  const restoreScroll = () => {
    if (scrollRestored) return;
    scrollRestored = true;
    if ((scrollX || scrollY) && view.webContents && !view.webContents.isDestroyed()) {
      view.webContents.executeJavaScript(`window.scrollTo(${scrollX}, ${scrollY});`).catch(() => {});
    }
    if (file) {
      try { fs.unlinkSync(file); } catch (e) {}
    }
  };

  const navigation = data && data.navigation;
  const canRestoreHistory = navigation &&
    Array.isArray(navigation.entries) &&
    navigation.entries.length > 0 &&
    view.webContents.navigationHistory &&
    typeof view.webContents.navigationHistory.restore === 'function';

  view.webContents.once('did-finish-load', restoreScroll);

  if (canRestoreHistory) {
    try {
      view.webContents.navigationHistory.restore({
        entries: navigation.entries,
        index: Number.isInteger(navigation.index) ? navigation.index : undefined
      }).catch(() => {
        try { view.webContents.loadURL(targetUrl); } catch (e) {}
      });
    } catch (e) {
      view.webContents.loadURL(targetUrl);
    }
  } else {
    view.webContents.loadURL(targetUrl);
  }
}

function sleepTabToDisk(context, win, state, tabId, view) {
  const {
    fs,
    path,
    getArchivePath,
    tabViews,
    getWindowByTabId,
    getWindowState,
    getActiveStreamingTabId,
    clearMediaForTab,
    notifyTabSlept,
    flushSessionData
  } = context;

  if (!view || !view.webContents || view.webContents.isDestroyed() || view._isArchiving) return Promise.resolve();
  const archiveFile = getArchiveFilePath(context, tabId);
  if (!archiveFile) return Promise.resolve();
  // Defensive guard for direct callers: never archive a tab that was used
  // moments ago, even if a stale candidate list asks for it.
  if (Number(view._lastActiveAt || 0) > 0 && Date.now() - Number(view._lastActiveAt) < MIN_TAB_AGE_MS) {
    return Promise.resolve();
  }
  const startedAt = Date.now();
  view._isArchiving = true;

  const wc = view.webContents;
  // Destroying the renderer commits its DOM storage and cookies lazily; keep
  // the session so it can be flushed after the view is gone. A tab that signed
  // in just before it was slept would otherwise lose that write (issue #115).
  let sessionToFlush = null;
  try { sessionToFlush = wc.session; } catch (e) {}
  const navigation = captureNavigationHistory(wc);
  let url = '';
  let title = '';
  try {
    url = getDisplayUrl(wc.getURL());
    title = wc.getTitle();
  } catch (e) {}

  return captureScrollState(wc).then(async (scrollState) => {
    // The tab may have been closed, activated, or moved while serializing.
    if (tabViews.get(tabId) !== view) return;
    const currentWin = getWindowByTabId(tabId);
    const currentState = currentWin ? getWindowState(currentWin) : null;
    if (!currentWin || !currentState || !currentState.tabs.has(tabId) || currentState.activeTabId === tabId) {
      view._isArchiving = false;
      return;
    }

    // Real input while we were serializing means this tab is in use.
    if (Number(view._lastActiveAt || 0) > startedAt) {
      view._isArchiving = false;
      return;
    }

    let stillAudible = false;
    try {
      stillAudible = typeof wc.isCurrentlyAudible === 'function' && wc.isCurrentlyAudible();
    } catch (e) {}
    if (stillAudible) {
      view._isArchiving = false;
      return;
    }

    if (!currentState.sleptTabs) currentState.sleptTabs = new Set();
    if (!currentState.sleepingTabInfo) currentState.sleepingTabInfo = new Map();

    const payload = {
      url: url || 'napture://welcome',
      title: title || 'New Tab',
      scrollX: Number(scrollState && scrollState.scrollX) || 0,
      scrollY: Number(scrollState && scrollState.scrollY) || 0,
      navigation,
      savedAt: Date.now()
    };

    let serialized;
    try {
      serialized = JSON.stringify(payload);
    } catch (e) {
      view._isArchiving = false;
      return;
    }

    try {
      // History archives can be large; writing them asynchronously keeps the
      // main process responsive while tabs are being put to sleep.
      if (fs.promises && typeof fs.promises.writeFile === 'function') {
        await fs.promises.writeFile(archiveFile, serialized, 'utf8');
      } else {
        fs.writeFileSync(archiveFile, serialized, 'utf8');
      }
    } catch (e) {
      view._isArchiving = false;
      return;
    }

    // The window/tab state can change while the archive is being written.
    const latestWin = getWindowByTabId(tabId);
    const latestState = latestWin ? getWindowState(latestWin) : null;
    let startedPlayingAudio = false;
    try {
      startedPlayingAudio = typeof wc.isCurrentlyAudible === 'function' && wc.isCurrentlyAudible();
    } catch (e) {}
    if (tabViews.get(tabId) !== view ||
        !latestWin || !latestState || !latestState.tabs.has(tabId) ||
        latestState.activeTabId === tabId ||
        Number(view._lastActiveAt || 0) > startedAt ||
        startedPlayingAudio) {
      view._isArchiving = false;
      try { fs.unlinkSync(archiveFile); } catch (e) {}
      return;
    }

    if (!latestState.sleptTabs) latestState.sleptTabs = new Set();
    if (!latestState.sleepingTabInfo) latestState.sleepingTabInfo = new Map();
    if (latestWin.contentView && latestWin.contentView.children.includes(view)) {
      try { latestWin.contentView.removeChildView(view); } catch (e) {}
    }
    latestState.sleptTabs.add(tabId);
    latestState.sleepingTabInfo.set(tabId, { url: payload.url, title: payload.title });

    // Let the chrome renderer show its sleep indicator before the renderer
    // process for this tab is torn down.
    if (typeof notifyTabSlept === 'function') {
      try { notifyTabSlept(tabId, { url: payload.url, title: payload.title }); } catch (e) {}
    }

    if (typeof clearMediaForTab === 'function') {
      clearMediaForTab(tabId);
    }

    try { wc.destroy(); } catch (e) {}
    tabViews.delete(tabId);
    if (typeof flushSessionData === 'function') {
      try { flushSessionData(sessionToFlush); } catch (e) {}
    }
  }).catch(() => {
    view._isArchiving = false;
  });
}

async function runMemorySaver(context, { forcedPressure = null } = {}) {
  const {
    app,
    os,
    browserWindows,
    tabViews,
    getWindowState,
    getWindowByTabId,
    getSetting,
    getMemoryTargetBytes,
    classifyMemoryPressure,
    rankTabsForDiscard,
    defaultMemoryTargetMB,
    getActiveStreamingTabId,
    logger = console
  } = context;

  try {
    const enabled = getSetting('memorySaver', true) !== false;
    if (!enabled && !forcedPressure) return [];

    const now = Date.now();
    const streamingTabId = typeof getActiveStreamingTabId === 'function' ? getActiveStreamingTabId() : null;
    const candidates = [];

    // Cheap pass first: collect only background, unpinned tabs that have not
    // been used inside the shortest possible grace period. This avoids native
    // process probes and app.getAppMetrics() when nothing can be slept.
    for (const win of browserWindows) {
      if (!win || win.isDestroyed()) continue;
      const state = getWindowState(win);
      if (!state) continue;

      for (const tabId of state.tabs) {
        if (state.activeTabId === tabId) continue;
        if (state.pinnedTabs && state.pinnedTabs.has(tabId)) continue;

        const view = tabViews.get(tabId);
        if (!view || !view.webContents || view.webContents.isDestroyed()) continue;

        const lastActiveAt = Number(view._lastActiveAt || 0);
        const createdAt = Number(view._createdAt || 0);
        const lastUsedAt = lastActiveAt || createdAt;
        if (lastUsedAt <= 0 || now - lastUsedAt < MIN_TAB_AGE_MS) continue;

        candidates.push({ tabId, view, lastActiveAt, createdAt });
      }
    }

    if (candidates.length === 0) return [];

    const { appBytes, bytesByPid } = getAppMemorySnapshot(app);
    const targetBytes = getMemoryTargetBytes(getSetting('memoryTarget', defaultMemoryTargetMB));
    const systemBytes = typeof os.totalmem === 'function' ? os.totalmem() : 0;
    const pressure = forcedPressure || classifyMemoryPressure({ appBytes, targetBytes, systemBytes });
    const tabs = [];

    for (const candidate of candidates) {
      const { tabId, view } = candidate;
      let pid = 0;
      try { pid = view.webContents.getOSProcessId(); } catch (e) {}

      tabs.push({
        tabId,
        lastActiveAt: candidate.lastActiveAt,
        createdAt: candidate.createdAt,
        memoryBytes: bytesByPid.get(pid) || 0,
        // Active and pinned tabs are filtered out above; the flags stay for
        // rankTabsForDiscard's contract.
        isActive: false,
        isPinned: false,
        isAudible: typeof view.webContents.isCurrentlyAudible === 'function' && view.webContents.isCurrentlyAudible(),
        isLoading: typeof view.webContents.isLoading === 'function' && view.webContents.isLoading(),
        isStreaming: streamingTabId === tabId,
        isArchiving: !!view._isArchiving
      });
    }

    const ids = rankTabsForDiscard(tabs, {
      now,
      pressure,
      bytesToFree: Math.max(0, appBytes - targetBytes),
      maxDiscards: pressure === 'critical' ? 3 : pressure === 'high' ? 2 : 1
    });

    const tasks = [];
    for (const tabId of ids) {
      const win = getWindowByTabId(tabId);
      const state = win ? getWindowState(win) : null;
      const view = tabViews.get(tabId);
      if (!state || !view) continue;
      tasks.push(sleepTabToDisk(context, win, state, tabId, view));
    }

    await Promise.all(tasks);
    return ids;
  } catch (e) {
    if (logger && typeof logger.error === 'function') {
      logger.error('[MemorySaver] Failed to reclaim memory:', e);
    }
    return [];
  }
}

module.exports = {
  TAB_ID_PATTERN,
  isValidTabId,
  getArchiveFilePath,
  captureNavigationHistory,
  captureScrollState,
  getAppMemorySnapshot,
  rehydrateArchivedTab,
  sleepTabToDisk,
  runMemorySaver
};
