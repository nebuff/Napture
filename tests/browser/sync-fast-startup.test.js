'use strict';

const fs = require('fs');
const path = require('path');

const { PULL_PAGE_LIMIT, BACKGROUND_SYNC_INTERVAL_MS } = require('../../napture/db/sync-engine');
const { SyncStore } = require('../../SyncServer/lib/store');
const { makeFakeServer, makeClient, firstSync } = require('./helpers/sync-fixture');

describe('Napture Sync faster startup path', () => {
  let server;
  beforeEach(() => {
    server = makeFakeServer();
  });
  afterEach(() => {
    server.cleanup();
  });

  test('pulls 500 entries per request and applies a full page in one batch', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);

    a.settings.bookmarks_tree = Array.from({ length: 100 }, (_, i) => ({
      id: 'b-' + i,
      type: 'link',
      title: 'Bookmark ' + i,
      url: 'https://bookmark' + i + '.example'
    }));
    a.setHistory(Array.from({ length: 300 }, (_, i) => ({
      url: 'https://fast' + i + '.example',
      title: 'Fast ' + i,
      favicon_url: '',
      visit_count: 1,
      last_visited_timestamp: 1000 + i
    })));
    expect((await a.engine.syncNow()).ok).toBe(true);

    b.counters.setSetting = {};
    b.counters.replaceBookmarks = 0;
    const before = server.requests.length;
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(b.settings.bookmarks_tree).toHaveLength(100);
    expect(b.getHistory()).toHaveLength(300);

    const pulls = server.requests.slice(before)
      .filter((req) => req.method === 'POST' && /\/entries\/pull$/.test(new URL(req.url).pathname));
    expect(pulls).toHaveLength(1);
    expect(pulls[0].body.limit).toBe(PULL_PAGE_LIMIT);
    expect(PULL_PAGE_LIMIT).toBe(500);

    // 400 entries arrived in one page: one bookmark write and one version write
    // for the whole page instead of one per entry.
    expect(b.counters.replaceBookmarks).toBe(1);
    expect((b.counters.setSetting.sync_item_versions || 0)).toBeLessThanOrEqual(1);
    expect((b.counters.setSetting.sync_applied_number || 0)).toBeLessThanOrEqual(1);
    expect((b.counters.setSetting.sync_baseline || 0)).toBeLessThanOrEqual(1);
  });

  test('uses fewer pull requests for more than 500 entries', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);

    a.setHistory(Array.from({ length: 520 }, (_, i) => ({
      url: 'https://many' + i + '.example',
      title: 'Many ' + i,
      favicon_url: '',
      visit_count: 1,
      last_visited_timestamp: 1000 + i
    })));
    expect((await a.engine.syncNow()).ok).toBe(true);

    const before = server.requests.length;
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(b.getHistory()).toHaveLength(520);
    const pulls = server.requests.slice(before)
      .filter((req) => req.method === 'POST' && /\/entries\/pull$/.test(new URL(req.url).pathname));
    expect(pulls).toHaveLength(2);
    expect(pulls.every((req) => req.body.limit === 500)).toBe(true);
  });

  test('normal sync reports progress and cancel stops it cleanly', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);

    const progress = [];
    b.engine.setFirstSyncProgressListener((data) => progress.push({ ...data }));
    const normal = await b.engine.syncNow();
    expect(normal.ok).toBe(true);
    expect(progress.some((p) => p.stage === 'scanning')).toBe(true);
    expect(progress.some((p) => p.stage === 'done' && p.isComplete === true)).toBe(true);

    // A pull that never answers is aborted by cancelNormalSync.
    let pullStarted = null;
    server.setIntercept(async (info) => {
      if (info.method === 'POST' && /\/entries\/pull$/.test(info.pathname)) {
        return new Promise((resolve, reject) => {
          const fail = () => reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
          pullStarted = fail;
          if (info.signal && info.signal.aborted) return fail();
          if (info.signal) info.signal.addEventListener('abort', fail, { once: true });
        });
      }
      return undefined;
    });
    const pending = b.engine.syncNow();
    const deadline = Date.now() + 1000;
    while (!pullStarted && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(pullStarted).toBeTruthy();
    expect(b.engine.cancelNormalSync()).toEqual({ canceled: true });
    const canceled = await pending;
    expect(canceled).toEqual({ ok: false, canceled: true });
    expect(b.engine.getSyncStatus().issue).toBeNull();
    server.setIntercept(null);
  });

  test('background sync default interval is slower than the old 4 second poll', () => {
    expect(BACKGROUND_SYNC_INTERVAL_MS).toBeGreaterThanOrEqual(10000);
  });
});

describe('SyncServer read path does not rewrite the data file', () => {
  test('getEntries and an unchanged confirm keep the file untouched', () => {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'napture-sync-store-fast-'));
    try {
      const file = path.join(dir, 'sync.json');
      const store = new SyncStore({ file, now: () => 1000, pairTtlMs: 60000 });
      store.createPair({
        pairId: 'aa'.repeat(16),
        lookupId: 'a'.repeat(64),
        verifierSalt: 'b'.repeat(32),
        verifier: 'c'.repeat(64),
        deviceId: 'device-aaaaaaaa',
        deviceName: 'A',
        deviceSecret: 'secret-a-0123456789abcdef'
      });
      store.claimPair({
        lookupId: 'a'.repeat(64),
        verifier: 'c'.repeat(64),
        deviceId: 'device-bbbbbbbb',
        deviceName: 'B',
        deviceSecret: 'secret-b-0123456789abcdef'
      });
      store.addEntries('aa'.repeat(16), 'device-aaaaaaaa', ['piece-1']);

      const original = store._save.bind(store);
      let saves = 0;
      store._save = () => {
        saves += 1;
        return original();
      };
      const pull = store.getEntries('aa'.repeat(16), 'device-bbbbbbbb', 0, 500);
      expect(pull.entries).toHaveLength(1);
      expect(saves).toBe(0);
      const confirm = store.confirm('aa'.repeat(16), 'device-aaaaaaaa', 1);
      expect(confirm.dropped).toBe(0);
      expect(saves).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
