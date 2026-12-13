// Settings > Developer: the seed fixtures, the unpackaged-only IPC handlers and
// the build-time gating of the Settings category.

jest.mock('electron', () => ({
  app: { getPath: jest.fn(() => require('os').tmpdir()) }
}));

jest.mock('../../napture/db/history', () => ({
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
  getAllSettings: jest.fn(() => ({})),
  saveAllSettings: jest.fn()
}));

const path = require('path');
const devSeed = require('../../napture/dev-seed');
const { registerDevToolsIpc } = require('../../napture/main/ipc/dev-tools');

function makeHarness() {
  const handlers = new Map();
  const settings = {};
  const sent = [];
  const historyCalls = { addHistory: [], bookmarksBatch: [], clearedBookmarks: 0 };
  const deps = {
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    app: {
      isPackaged: false,
      getVersion: () => '0.25.2-beta',
      getPath: () => '/tmp/napture-dev',
      getAppMetrics: () => [{ memory: { workingSetSize: 2048 } }, { memory: { workingSetSize: 1024 } }]
    },
    shell: { openPath: jest.fn(async () => ''), showItemInFolder: jest.fn() },
    fs: { readdirSync: () => ['1.json', 'notes.txt'], unlinkSync: jest.fn() },
    path,
    getSetting: (key, fallback) => (key in settings ? settings[key] : fallback),
    setSetting: (key, value) => { settings[key] = value; return true; },
    historyDb: {
      clearAllBookmarks: () => { historyCalls.clearedBookmarks += 1; },
      addBookmarksBatch: (tree) => { historyCalls.bookmarksBatch.push(tree); },
      getBookmarks: () => [],
      loadSession: () => [],
      addHistory: (...args) => historyCalls.addHistory.push(args),
      getAllHistory: () => [],
      deleteHistoryItems: jest.fn()
    },
    containerStore: {
      getContainers: () => (Array.isArray(settings.containers) ? settings.containers : []),
      readSites: () => (settings.containerSites && typeof settings.containerSites === 'object' ? settings.containerSites : {}),
      DEFAULT_CONTAINER_ID: 'none'
    },
    getArchivePath: () => '/tmp/napture-dev/SwapArchive',
    broadcastSettingChanged: jest.fn(),
    broadcastContainersChanged: jest.fn(),
    browserWindows: new Set([{
      isDestroyed: () => false,
      webContents: { send: (channel, payload) => sent.push({ channel, payload }) }
    }]),
    getWindowState: () => ({ tabs: new Set(['a', 'b']), sleptTabs: new Set(['b']) }),
    getActiveView: () => null,
    getMainWindow: () => null,
    tabViews: new Map(),
    runMemorySaver: async () => ['a'],
    DEFAULT_MEMORY_TARGET_MB: 1500,
    classifyMemoryPressure: () => 'high'
  };
  registerDevToolsIpc(deps);
  return { deps, handlers, settings, sent, historyCalls };
}

describe('developer seed fixtures', () => {
  test('tabs are unique and live in declared containers', () => {
    const tabs = devSeed.buildSeedTabs();
    const containerIds = new Set(devSeed.DEV_CONTAINERS.map((container) => container.id));
    expect(new Set(tabs.map((tab) => tab.tabId)).size).toBe(tabs.length);
    expect(new Set(tabs.map((tab) => tab.url)).size).toBe(tabs.length);
    for (const tab of tabs) {
      expect(tab.tabId.startsWith(devSeed.SEED_PREFIX)).toBe(true);
      expect(containerIds.has(tab.containerId)).toBe(true);
    }
  });

  test('pins point at seeded tabs', () => {
    const tabUrls = new Set(devSeed.buildSeedTabs().map((tab) => tab.url));
    const pins = devSeed.buildSeedPins();
    expect(pins.length).toBeGreaterThan(0);
    for (const pin of pins) expect(tabUrls.has(pin.url)).toBe(true);
  });

  test('bookmark fixture has nested folders, an empty folder and prefixed ids', () => {
    const tree = devSeed.buildSeedBookmarksTree(1700000000000);
    expect(devSeed.countBookmarkFolders(tree)).toBe(16);
    expect(devSeed.countBookmarkLinks(tree)).toBe(20);
    const ids = [];
    const walk = (nodes) => nodes.forEach((node) => {
      ids.push(node.id);
      expect(node.id.startsWith(devSeed.SEED_PREFIX)).toBe(true);
      if (node.type === 'folder') walk(node.children);
    });
    walk(tree);
    expect(new Set(ids).size).toBe(ids.length);
    expect(JSON.stringify(tree)).toContain('"Empty fixture"');
  });

  test('merging is idempotent and clearing keeps user bookmarks', () => {
    const userTree = [{
      id: 'user-folder',
      type: 'folder',
      title: 'Mine',
      children: [{ id: 'user-link', type: 'link', title: 'Keep me', url: 'https://example.com/' }]
    }];
    const once = devSeed.mergeSeedBookmarks(userTree, 1700000000000);
    const twice = devSeed.mergeSeedBookmarks(once, 1700000000000);
    expect(devSeed.countBookmarkFolders(once)).toBe(devSeed.countBookmarkFolders(twice));
    expect(devSeed.countBookmarkLinks(once)).toBe(devSeed.countBookmarkLinks(twice));

    const cleaned = devSeed.stripSeedBookmarks(once);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].children[0].id).toBe('user-link');
  });

  test('unknown scopes resolve to nothing', () => {
    expect(devSeed.resolveSeedScopes('bogus')).toEqual([]);
    expect(devSeed.resolveSeedScopes('all')).toEqual(devSeed.SEED_SCOPES);
  });
});

describe('developer dev IPC', () => {
  test('registers only dev channels behind the unpackaged guard', () => {
    const { handlers } = makeHarness();
    expect([...handlers.keys()].sort()).toEqual([
      'dev:clear-swap-archive',
      'dev:clear-test-data',
      'dev:get-state',
      'dev:open-path',
      'dev:reload-chrome',
      'dev:seed-test-data',
      'dev:toggle-devtools',
      'dev:run-memory-saver'
    ].sort());
  });

  test('seeds bookmarks, containers, history and settings while tabs stay renderer-side', async () => {
    const { handlers, settings, sent, historyCalls } = makeHarness();
    const summary = await handlers.get('dev:seed-test-data')({}, { scope: 'all' });

    expect(summary.tabs).toBe(23);
    expect(summary.pins).toBe(6);
    expect(summary.bookmarkLinks).toBe(20);
    expect(summary.bookmarkFolders).toBe(16);
    expect(summary.containers).toBe(8);
    expect(summary.history).toBe(24);
    expect(summary.settings).toBe(Object.keys(devSeed.DEV_TEST_SETTINGS).length);

    expect(settings.containers).toHaveLength(8);
    expect(settings.containerSites['github.com']).toBe('dev');
    expect(settings.bookmarks_tree.nodes).toBeUndefined();
    expect(Array.isArray(settings.bookmarks_tree)).toBe(true);
    expect(historyCalls.clearedBookmarks).toBe(1);
    expect(historyCalls.addHistory).toHaveLength(24);
    expect(historyCalls.bookmarksBatch[0]).toBe(settings.bookmarks_tree);

    const apply = sent.find((entry) => entry.channel === 'dev-seed-action');
    expect(apply.payload.action).toBe('apply');
    expect(apply.payload.tabs).toHaveLength(23);
    expect(apply.payload.pins).toHaveLength(6);
  });

  test('scoped seeding only touches the requested store', async () => {
    const { handlers, settings } = makeHarness();
    const summary = await handlers.get('dev:seed-test-data')({}, { scope: 'settings' });
    expect(summary.settings).toBeGreaterThan(0);
    expect(settings.bookmarks_tree).toBeUndefined();
    expect(settings.memoryTarget).toBe(900);
  });

  test('state reports memory, tabs and paths', async () => {
    const { handlers } = makeHarness();
    await handlers.get('dev:seed-test-data')({}, { scope: 'containers' });
    const state = await handlers.get('dev:get-state')();
    expect(state.memory.appMB).toBe(3);
    expect(state.memory.targetMB).toBe(1500);
    expect(state.memory.pressure).toBe('high');
    expect(state.tabs).toBe(2);
    expect(state.sleepingTabs).toBe(1);
    expect(state.containers).toBe(8);
    expect(state.profilePath).toBe('/tmp/napture-dev');
    expect(state.devMode).toBe(true);
  });

  test('clear removes the seeded bookmark tree without touching user nodes or history', async () => {
    const { handlers, settings, deps, sent } = makeHarness();
    settings.bookmarks_tree = [{
      id: 'user-folder',
      type: 'folder',
      title: 'Mine',
      children: [{ id: 'user-link', type: 'link', title: 'Keep', url: 'https://example.com/' }]
    }];
    await handlers.get('dev:seed-test-data')({}, { scope: 'bookmarks' });
    const result = await handlers.get('dev:clear-test-data')();
    expect(result.removedBookmarks).toBe(20);
    expect(settings.bookmarks_tree).toHaveLength(1);
    expect(settings.bookmarks_tree[0].id).toBe('user-folder');
    expect(deps.historyDb.deleteHistoryItems).not.toHaveBeenCalled();
    const clearEvent = sent.find((entry) => entry.channel === 'dev-seed-action' && entry.payload.action === 'clear');
    expect(clearEvent.payload.pins).toHaveLength(6);
  });
});

describe('settings Developer category gating', () => {
  function build(options) {
    jest.resetModules();
    return require('../../napture/settings-ui').buildSettingsPage(options);
  }

  test('is absent from packaged production and beta builds', () => {
    const html = build();
    expect(html).not.toContain('id="sec-dev"');
    expect(html).not.toContain('data-target="dev"');
    expect(html).not.toContain('btn-dev-clear-seed');
    expect(html).not.toContain('devGetState');
  });

  test('renders a green developer category with seed controls for unpackaged builds', () => {
    const html = build({ devMode: true });
    expect(html).toContain('data-target="dev"');
    expect(html).toContain('id="sec-dev"');
    expect(html).not.toContain('nav-dev-chip');
    expect(html).not.toContain('UNPACKAGED BUILD ONLY');
    expect(html).not.toContain('dev-banner');
    expect(html).not.toContain('Development tools are active');
    expect(html).toContain('.nb-nav__item--dev { color: #4ade80; }');
    expect(html).toContain('data-dev-seed="all"');
    expect(html).toContain('data-dev-seed="tabs"');
    expect(html).toContain('data-dev-seed="pins"');
    expect(html).toContain('data-dev-seed="bookmarks"');
    expect(html).toContain('btn-dev-memory-pass');
    expect(html).toContain('napture://pages/settings-page.js');
    expect(html).toContain('data-dev-seed="settings"');
  });
});
