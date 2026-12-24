'use strict';

const syncCrypto = require('../../napture/db/sync-crypto');
const { MAX_ENTRY_NUMBER } = require('../../napture/db/sync-engine');
const { makeFakeServer, makeClient, linkPair, firstSync } = require('./helpers/sync-fixture');

function piecesFrom(client, server) {
  const pairId = client.settings.sync_pair_id;
  const deviceId = client.settings.sync_device_id;
  return server.store.data.pairs[pairId].pieces
    .filter((piece) => piece.deviceId === deviceId)
    .sort((a, b) => a.number - b.number)
    .map((piece) => ({ number: piece.number, deviceId: piece.deviceId, data: piece.data }));
}

describe('Napture Sync response validation', () => {
  let server;
  beforeEach(() => {
    server = makeFakeServer();
  });
  afterEach(() => {
    server.cleanup();
  });

  test('rejects non numeric and out of range entry numbers and retries', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);
    a.settings.theme = 'light';
    await a.engine.syncNow();

    const since = b.settings.sync_applied_number;
    const data = syncCrypto.encryptEntry(
      { kind: 'settings', itemId: 'theme', value: 'light' },
      a.settings.sync_key,
      { pairId: a.settings.sync_pair_id, itemId: 'theme', number: since + 1 }
    );
    const badPages = [
      { entries: [{ number: '2', data }], hasMore: false, lastEntryNumber: since + 2 },
      { entries: [{ number: 2.5, data }], hasMore: false, lastEntryNumber: since + 2 },
      { entries: [{ number: null, data }], hasMore: false, lastEntryNumber: since + 2 },
      { entries: [{ number: 0, data }], hasMore: false, lastEntryNumber: since + 2 },
      { entries: [{ number: -3, data }], hasMore: false, lastEntryNumber: since + 2 },
      { entries: [{ number: since, data }], hasMore: false, lastEntryNumber: since + 2 },
      { entries: [{ number: MAX_ENTRY_NUMBER + 1, data }], hasMore: false, lastEntryNumber: MAX_ENTRY_NUMBER + 5 }
    ];
    let index = 0;
    server.setIntercept(async (info) => {
      if (info.method === 'POST' && /\/entries\/pull$/.test(info.pathname) && index < badPages.length) {
        return server.jsonResponse(200, badPages[index++]);
      }
      return undefined;
    });
    for (let i = 0; i < badPages.length; i++) {
      const res = await b.engine.syncNow();
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/unexpected response|try again/i);
      expect(b.settings.theme).toBe('dark');
      expect(b.settings.sync_applied_number).toBe(since);
    }

    server.setIntercept(null);
    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
    expect(b.settings.theme).toBe('light');
  });

  test('rejects a jump forward beyond the reported total', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);
    a.settings.theme = 'light';
    await a.engine.syncNow();

    const since = b.settings.sync_applied_number;
    const data = syncCrypto.encryptEntry(
      { kind: 'settings', itemId: 'theme', value: 'light' },
      a.settings.sync_key,
      { pairId: a.settings.sync_pair_id, itemId: 'theme', number: since + 1 }
    );
    let firstGet = true;
    server.setIntercept(async (info) => {
      if (firstGet && info.method === 'POST' && /\/entries\/pull$/.test(info.pathname)) {
        firstGet = false;
        return server.jsonResponse(200, {
          entries: [{ number: since + 50, data }],
          hasMore: false,
          lastEntryNumber: since + 2
        });
      }
      return undefined;
    });
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unexpected response|try again/i);
    expect(b.settings.theme).toBe('dark');

    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
    expect(b.settings.theme).toBe('light');
  });

  test('rejects a page with more entries than requested and applies none of it', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);
    a.setHistory(Array.from({ length: 501 }, (_, i) => ({
      url: `https://limit${i}.example`,
      title: `Limit ${i}`,
      favicon_url: '',
      visit_count: 1,
      last_visited_timestamp: 1000 + i
    })));
    await a.engine.syncNow();

    const since = b.settings.sync_applied_number;
    const pieces = piecesFrom(a, server).filter((piece) => piece.number > since);
    expect(pieces.length).toBe(501);
    let firstGet = true;
    server.setIntercept(async (info) => {
      if (firstGet && info.method === 'POST' && /\/entries\/pull$/.test(info.pathname)) {
        firstGet = false;
        return server.jsonResponse(200, {
          entries: pieces,
          hasMore: false,
          lastEntryNumber: pieces[pieces.length - 1].number
        });
      }
      return undefined;
    });
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(b.getHistory()).toEqual([]);
    expect(b.settings.sync_applied_number).toBe(since);

    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
    const urls = b.getHistory().map((row) => row.url);
    expect(urls).toHaveLength(501);
    expect(urls).toContain('https://limit0.example');
    expect(urls).toContain('https://limit500.example');
  });

  test('rejects an unbounded total and keeps local state', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);
    a.settings.theme = 'light';
    await a.engine.syncNow();

    let firstGet = true;
    server.setIntercept(async (info) => {
      if (firstGet && info.method === 'POST' && /\/entries\/pull$/.test(info.pathname)) {
        firstGet = false;
        return server.jsonResponse(200, {
          entries: [],
          hasMore: true,
          lastEntryNumber: Number.MAX_SAFE_INTEGER
        });
      }
      return undefined;
    });
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unexpected response|try again/i);
    expect(b.settings.theme).toBe('dark');

    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
    expect(b.settings.theme).toBe('light');
  });

  test('handles a total that changes between pages without looping', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);
    a.setHistory(Array.from({ length: 520 }, (_, i) => ({
      url: `https://total${i}.example`,
      title: `Total ${i}`,
      favicon_url: '',
      visit_count: 1,
      last_visited_timestamp: 1000 + i
    })));
    await a.engine.syncNow();

    const since = b.settings.sync_applied_number;
    const pieces = piecesFrom(a, server).filter((piece) => piece.number > since);
    expect(pieces.length).toBe(520);
    let getCount = 0;
    server.setIntercept(async (info) => {
      if (info.method === 'POST' && /\/entries\/pull$/.test(info.pathname)) {
        getCount += 1;
        if (getCount === 1) {
          return server.jsonResponse(200, {
            entries: pieces.slice(0, 500),
            hasMore: true,
            lastEntryNumber: 500000
          });
        }
        if (getCount === 2) {
          return server.jsonResponse(200, {
            entries: pieces.slice(500),
            hasMore: false,
            lastEntryNumber: pieces[pieces.length - 1].number
          });
        }
        throw new Error('pull made more requests than expected');
      }
      return undefined;
    });
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(getCount).toBe(2);
    const urls = b.getHistory().map((row) => row.url);
    expect(urls).toHaveLength(520);
    expect(urls).toContain('https://total0.example');
    expect(urls).toContain('https://total519.example');
  }, 20000);

  test('stops a first sync receive when the staged entry limit is hit', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B', { deps: { firstSyncMaxStagedEntries: 5 } });
    a.settings.theme = 'dark';
    a.settings.bookmarks_tree = Array.from({ length: 20 }, (_, i) => ({
      id: 'b-' + i, type: 'link', title: 'Link ' + i, url: 'https://link' + i + '.example'
    }));
    await linkPair(a, b);
    a.engine.chooseFirstSync('this');
    expect((await a.engine.syncNow()).ok).toBe(true);

    b.settings.theme = 'light';
    b.setHistory([{ url: 'https://local.example', title: 'Local', favicon_url: '', visit_count: 1, last_visited_timestamp: 5 }]);
    const progress = [];
    b.engine.setFirstSyncProgressListener((data) => progress.push({ ...data }));
    b.engine.chooseFirstSync('other');
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(res.tooMuchData).toBe(true);
    expect(res.error).toMatch(/too much data/i);
    expect(progress.some((p) => p.isComplete && /too much data/i.test((p.title || '') + ' ' + (p.summary || '')))).toBe(true);
    expect(b.settings.theme).toBe('light');
    expect(b.getHistory().map((row) => row.url)).toEqual(['https://local.example']);
    expect(b.engine.getSyncStatus().firstSyncDone).toBe(false);
    expect(b.engine.getFirstSyncStaged()).toEqual({ entries: 0, bytes: 0 });
  });

  test('stops a first sync receive when the staged byte limit is hit', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B', { deps: { firstSyncMaxStagedBytes: 4000 } });
    a.settings.theme = 'dark';
    a.settings.panelLayout = 'x'.repeat(20000);
    await linkPair(a, b);
    a.engine.chooseFirstSync('this');
    expect((await a.engine.syncNow()).ok).toBe(true);

    b.settings.theme = 'light';
    b.engine.chooseFirstSync('other');
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(res.tooMuchData).toBe(true);
    expect(b.settings.theme).toBe('light');
    expect(b.settings.panelLayout).toBeUndefined();
    expect(b.engine.getSyncStatus().firstSyncDone).toBe(false);
    expect(b.engine.getFirstSyncStaged()).toEqual({ entries: 0, bytes: 0 });
  });

  test('frees staged data after the first sync apply', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    a.settings.bookmarks_tree = Array.from({ length: 40 }, (_, i) => ({
      id: 'b-' + i, type: 'link', title: 'Link ' + i, url: 'https://link' + i + '.example'
    }));
    a.setHistory(Array.from({ length: 40 }, (_, i) => ({
      url: 'https://history' + i + '.example',
      title: 'History ' + i,
      favicon_url: '',
      visit_count: 1,
      last_visited_timestamp: 1000 + i
    })));
    await linkPair(a, b);
    a.engine.chooseFirstSync('this');
    expect((await a.engine.syncNow()).ok).toBe(true);

    const progress = [];
    b.engine.setFirstSyncProgressListener((data) => progress.push({ ...data }));
    b.engine.chooseFirstSync('other');
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(progress.some((p) => typeof p.stagedEntries === 'number' && p.stagedEntries > 0)).toBe(true);
    const done = progress.filter((p) => p.isComplete).pop();
    expect(done.stagedEntries).toBe(0);
    expect(done.stagedBytes).toBe(0);
    expect(b.engine.getFirstSyncStaged()).toEqual({ entries: 0, bytes: 0 });
    expect(b.settings.bookmarks_tree).toHaveLength(40);
    expect(b.getHistory()).toHaveLength(40);
  });

  test('treats a short response as a temporary failure and keeps pending changes', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    await firstSync(a, b);

    let firstGet = true;
    server.setIntercept(async (info) => {
      if (firstGet && info.method === 'POST' && /\/entries\/pull$/.test(info.pathname)) {
        firstGet = false;
        return server.jsonResponse(200, { entries: [] });
      }
      return undefined;
    });
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unexpected response|try again/i);
    expect(b.engine.getSyncStatus().linked).toBe(true);

    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
  });

  test('validates the confirm response and retries it later', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    await firstSync(a, b);
    a.settings.theme = 'light';
    await a.engine.syncNow();

    let badConfirm = true;
    server.setIntercept(async (info) => {
      if (badConfirm && info.method === 'POST' && /\/confirm$/.test(info.pathname)) {
        badConfirm = false;
        return server.jsonResponse(200, { ok: true, lastEntryNumber: 'bad' });
      }
      return undefined;
    });
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unexpected response|try again/i);
    expect(b.settings.theme).toBe('light');
    expect(b.settings.sync_confirm_pending).toBe(true);

    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
    expect(b.settings.sync_confirm_pending).toBe(false);
    expect(b.settings.theme).toBe('light');
  });
});
