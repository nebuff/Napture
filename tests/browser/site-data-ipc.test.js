const siteData = require('../../napture/site-data');
const registerSiteDataIpc = require('../../napture/main/ipc/site-data');

function createHarness({ summary = [], urlsByHost = {} } = {}) {
  const handlers = new Map();
  const state = {
    summaryReads: 0,
    historyScans: 0,
    urlLookups: [],
    deletedHosts: [],
    clearedPayloads: []
  };
  const targetSession = {
    cookies: { get: () => Promise.resolve([]) },
    clearData: (payload) => {
      state.clearedPayloads.push(payload);
      return Promise.resolve();
    }
  };
  const containerStore = {
    DEFAULT_CONTAINER_ID: 'none',
    normalizeContainerId: (id) => (id === 'work' ? 'work' : 'none'),
    getContainer: (id) => ({ id, name: id === 'work' ? 'Work' : 'Default' }),
    getSessionForContainer: () => targetSession
  };
  const historyDb = {
    getHistorySiteSummary: () => {
      state.summaryReads += 1;
      return summary;
    },
    getHistoryUrlsForHost: (host) => {
      state.urlLookups.push(host);
      return urlsByHost[host] || [];
    },
    deleteHistoryByHost: (host) => {
      state.deletedHosts.push(host);
      return true;
    },
    // Site settings must never fall back to aggregating every history row.
    getAllHistory: () => {
      state.historyScans += 1;
      throw new Error('site settings scanned the history table');
    }
  };

  registerSiteDataIpc({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    session: { defaultSession: targetSession },
    containerStore,
    siteData,
    historyDb,
    clearAllHistory: () => true,
    readSitePermissions: () => ({}),
    writeSitePermissions: () => {},
    broadcastSiteDataChanged: () => {},
    getPageActionTarget: () => null
  });

  return {
    state,
    list: handlers.get('site-data:list'),
    clear: handlers.get('site-data:clear')
  };
}

const summaryRows = [
  { host: 'example.com', history_count: 2, last_visited_timestamp: 2000 },
  { host: 'old.test', history_count: 1, last_visited_timestamp: 500 }
];

describe('Site settings materialized history summary', () => {
  it('lists sites from the summary without reading history rows', async () => {
    const harness = createHarness({ summary: summaryRows });

    const first = await harness.list(null, { containerId: 'none' });
    expect(first.sites.map((site) => site.host)).toEqual(['example.com', 'old.test']);
    expect(first.sites[0]).toMatchObject({ historyCount: 2, historyLastVisit: 2000 });
    expect(first.sites[1]).toMatchObject({ historyCount: 1, historyLastVisit: 500 });

    // Reopening the section or switching containers still never scans history.
    await harness.list(null, { containerId: 'none' });
    expect(harness.state.summaryReads).toBe(2);
    expect(harness.state.historyScans).toBe(0);
  });

  it('does not read the shared history summary for a container profile', async () => {
    const harness = createHarness({ summary: summaryRows });
    const payload = await harness.list(null, { containerId: 'work' });

    expect(payload.supported.history).toBe(false);
    expect(harness.state.summaryReads).toBe(0);
    expect(harness.state.historyScans).toBe(0);
  });

  it('deletes a host from the history table and targets its recorded origins', async () => {
    const harness = createHarness({
      summary: summaryRows,
      urlsByHost: { 'example.com': ['http://example.com:3000/page'] }
    });

    await harness.clear(null, {
      containerId: 'none',
      host: 'example.com',
      categories: ['history', 'cookies']
    });

    expect(harness.state.deletedHosts).toEqual(['example.com']);
    expect(harness.state.urlLookups).toEqual(['example.com']);
    expect(harness.state.historyScans).toBe(0);
    expect(harness.state.clearedPayloads[0].origins).toContain('http://example.com:3000');
  });
});
