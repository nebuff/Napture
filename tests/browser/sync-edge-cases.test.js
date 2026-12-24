'use strict';

const syncCrypto = require('../../napture/db/sync-crypto');
const { makeFakeServer, makeClient, linkPair, firstSync } = require('./helpers/sync-fixture');

describe('Napture Sync edge cases', () => {
  let server;
  beforeEach(() => {
    server = makeFakeServer();
  });
  afterEach(() => {
    server.cleanup();
  });

  test('accepts a link code exactly at its expiry and rejects it just after', async () => {
    server.cleanup();
    server = makeFakeServer({ linkTtlMs: 1000 });
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    const c = makeClient(server, 'C');

    const first = await a.engine.createLinkCode('Computer A');
    server.advance(1000);
    const joined = await b.engine.joinLinkCode(first.code, 'Computer B');
    expect(joined.linked).toBe(true);

    const second = await a.engine.createLinkCode('Computer A');
    server.advance(1001);
    await expect(c.engine.joinLinkCode(second.code, 'Computer C')).rejects.toThrow('Invalid or expired link code');
    expect(c.engine.getSyncStatus().linked).toBe(false);
  });

  test('an unused link code expires and clears the pending link without changing local data', async () => {
    server.cleanup();
    server = makeFakeServer({ linkTtlMs: 1000 });
    const a = makeClient(server, 'A');
    a.settings.theme = 'dark';
    await a.engine.createLinkCode('Computer A');
    expect(a.engine.getSyncStatus().pendingLink).toBe(true);

    server.advance(1000);
    const atEdge = await a.engine.checkLink();
    expect(atEdge.pending).toBe(true);

    server.advance(1);
    const requestsBefore = server.requests.length;
    const expired = await a.engine.checkLink();
    expect(expired).toEqual({ linked: false, pending: false, expired: true });
    expect(server.requests.length).toBe(requestsBefore);

    const status = a.engine.getSyncStatus();
    expect(status.linked).toBe(false);
    expect(status.pendingLink).toBe(false);
    expect(a.settings.theme).toBe('dark');
    expect(a.settings.sync_pair_id).toBeUndefined();
    expect(a.settings.sync_key).toBeUndefined();
  });

  test('keeps a linked pair at the idle deadline and expires it one millisecond after', async () => {
    server.cleanup();
    server = makeFakeServer({ pairTtlMs: 1000, linkTtlMs: 1000 });
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);

    server.advance(1000);
    const atEdge = await b.engine.syncNow();
    expect(atEdge.ok).toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(true);

    server.advance(1001);
    const gone = await b.engine.syncNow();
    expect(gone.unlinked).toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(false);
    expect(b.settings.theme).toBe('dark');
  });

  test('handles unlink from one computer while the other is mid sync', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);

    a.settings.theme = 'light';
    await a.engine.captureLocalChanges();
    b.settings.homeUrl = 'https://b-local.example';
    server.setIntercept(async (info) => {
      if (info.method === 'POST' && /\/entries$/.test(info.pathname)) {
        server.store.unlink(a.settings.sync_pair_id, b.settings.sync_device_id);
      }
      return undefined;
    });
    const res = await b.engine.syncNow();
    expect(res.unlinked).toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(false);
    expect(b.settings.homeUrl).toBe('https://b-local.example');
  });

  test('rejects a third computer and rejects an old link code after unlink', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    const c = makeClient(server, 'C');
    const { code } = await linkPair(a, b);

    await expect(c.engine.joinLinkCode(code, 'Computer C')).rejects.toThrow('Invalid or expired link code');
    expect(c.engine.getSyncStatus().linked).toBe(false);

    const first = await a.engine.unlink();
    expect(first.ok).toBe(true);
    const second = await a.engine.unlink();
    expect(second.ok).toBe(true);
    expect(a.engine.getSyncStatus().unlinked).toBe(true);

    await expect(c.engine.joinLinkCode(code, 'Computer C')).rejects.toThrow('Invalid or expired link code');
    const lateUnlink = await b.engine.unlink();
    expect(lateUnlink.ok).toBe(true);
    expect(b.engine.getSyncStatus().unlinked).toBe(true);
  });

  test('converges after repeated edits to the same item on both computers', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'v0', url: 'https://same.example' }];
    await firstSync(a, b);

    for (let round = 1; round <= 4; round++) {
      a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: `A${round}`, url: 'https://same.example' }];
      b.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: `B${round}`, url: 'https://same.example' }];
      await a.engine.syncNow();
      await b.engine.syncNow();
      await a.engine.syncNow();
      expect(a.settings.bookmarks_tree[0].title).toBe(`B${round}`);
      expect(b.settings.bookmarks_tree[0].title).toBe(`B${round}`);
    }
  });

  test('applies the higher entry number when a delete races an edit', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'Start', url: 'https://same.example' }];
    await firstSync(a, b);

    a.settings.bookmarks_tree = [];
    b.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'Edited', url: 'https://same.example' }];
    await a.engine.syncNow();
    await b.engine.syncNow();
    await a.engine.syncNow();
    expect(b.settings.bookmarks_tree.map((n) => n.title)).toEqual(['Edited']);
    expect(a.settings.bookmarks_tree.map((n) => n.title)).toEqual(['Edited']);

    a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'Edited again', url: 'https://same.example' }];
    b.settings.bookmarks_tree = [];
    await a.engine.syncNow();
    await b.engine.syncNow();
    await a.engine.syncNow();
    expect(b.settings.bookmarks_tree).toEqual([]);
    expect(a.settings.bookmarks_tree).toEqual([]);
  });

  test('cancels a first sync during scanning before any data is sent', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'One', url: 'https://one.example' }];
    a.setHistory([{ url: 'https://one.example', title: 'One', favicon_url: '', visit_count: 1, last_visited_timestamp: 10 }]);
    await linkPair(a, b);

    let canceled = false;
    const progress = [];
    a.engine.chooseFirstSync('this');
    a.engine.setFirstSyncProgressListener((data) => {
      progress.push({ ...data });
      if (!canceled && data.stage === 'scanning') {
        canceled = true;
        a.engine.cancelFirstSync();
      }
    });
    const res = await a.engine.syncNow();
    expect(res.canceled).toBe(true);
    expect(progress.some((p) => p.stage === 'canceled')).toBe(true);
    expect(a.engine.getSyncStatus().firstSyncChoice).toBeNull();
    expect(a.engine.getSyncStatus().firstSyncDone).toBe(false);
    const uploads = server.requests.filter((r) => r.method === 'POST' && /\/entries$/.test(new URL(r.url).pathname));
    expect(uploads).toHaveLength(0);
    expect(a.getHistory()).toHaveLength(1);
  });

  test('cancels a first sync while an upload request is in flight and retries', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.setHistory(Array.from({ length: 250 }, (_, i) => ({
      url: `https://abort${i}.example`, title: `Abort ${i}`, favicon_url: '', visit_count: 1, last_visited_timestamp: 1000 + i
    })));
    await linkPair(a, b);
    a.engine.chooseFirstSync('this');

    let uploadAttempts = 0;
    server.setIntercept(async (info) => {
      if (info.method === 'POST' && /\/entries$/.test(info.pathname)) {
        uploadAttempts += 1;
        if (uploadAttempts === 2) {
          const pending = new Promise((resolve, reject) => {
            const fail = () => reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
            if (info.signal && info.signal.aborted) return fail();
            if (info.signal) info.signal.addEventListener('abort', fail, { once: true });
            else setTimeout(fail, 20);
          });
          a.engine.cancelFirstSync();
          return pending;
        }
      }
      return undefined;
    });
    const canceled = await a.engine.syncNow();
    expect(canceled.canceled).toBe(true);
    expect(a.engine.getSyncStatus().firstSyncDone).toBe(false);
    expect(a.getHistory()).toHaveLength(250);

    server.setIntercept(null);
    a.engine.chooseFirstSync('this');
    const retryA = await a.engine.syncNow();
    expect(retryA.ok).toBe(true);
    b.engine.chooseFirstSync('other');
    const retryB = await b.engine.syncNow();
    expect(retryB.ok).toBe(true);
    expect(b.getHistory()).toHaveLength(250);
    expect(new Set(b.getHistory().map((row) => row.url)).size).toBe(250);
  });

  test('cancels a first sync in the middle of a download and retries cleanly', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    a.setHistory(Array.from({ length: 260 }, (_, i) => ({
      url: `https://dl${i}.example`, title: `Download ${i}`, favicon_url: '', visit_count: 1, last_visited_timestamp: 1000 + i
    })));
    await linkPair(a, b);
    a.engine.chooseFirstSync('this');
    expect((await a.engine.syncNow()).ok).toBe(true);

    b.settings.theme = 'light';
    b.setHistory([{ url: 'https://b-local.example', title: 'Local', favicon_url: '', visit_count: 1, last_visited_timestamp: 5 }]);
    let canceled = false;
    b.engine.setFirstSyncProgressListener((data) => {
      if (!canceled && data.stage === 'download' && data.done >= 50) {
        canceled = true;
        b.engine.cancelFirstSync();
      }
    });
    b.engine.chooseFirstSync('other');
    const res = await b.engine.syncNow();
    expect(res.canceled).toBe(true);
    expect(b.settings.theme).toBe('light');
    expect(b.getHistory().map((row) => row.url)).toEqual(['https://b-local.example']);
    expect(b.engine.getSyncStatus().firstSyncDone).toBe(false);

    b.engine.setFirstSyncProgressListener(() => {});
    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
    expect(b.settings.theme).toBe('dark');
    expect(b.getHistory()).toHaveLength(260);
  });

  test('cancels a first sync before applying a downloaded starting copy', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    a.setHistory(Array.from({ length: 30 }, (_, i) => ({
      url: `https://apply${i}.example`, title: `Apply ${i}`, favicon_url: '', visit_count: 1, last_visited_timestamp: 1000 + i
    })));
    await linkPair(a, b);
    a.engine.chooseFirstSync('this');
    await a.engine.syncNow();

    b.settings.theme = 'light';
    b.setHistory([{ url: 'https://b-local.example', title: 'Local', favicon_url: '', visit_count: 1, last_visited_timestamp: 5 }]);
    let canceled = false;
    b.engine.setFirstSyncProgressListener((data) => {
      if (!canceled && data.stage === 'apply') {
        canceled = true;
        b.engine.cancelFirstSync();
      }
    });
    b.engine.chooseFirstSync('other');
    const res = await b.engine.syncNow();
    expect(res.canceled).toBe(true);
    expect(b.settings.theme).toBe('light');
    expect(b.getHistory().map((row) => row.url)).toEqual(['https://b-local.example']);
    expect(b.engine.getSyncStatus().firstSyncDone).toBe(false);
  });

  test('completes a first sync when cancel arrives during the final confirm', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await linkPair(a, b);
    a.engine.chooseFirstSync('this');
    await a.engine.syncNow();

    server.setIntercept(async (info) => {
      if (info.method === 'POST' && /\/confirm$/.test(info.pathname)) {
        b.engine.cancelFirstSync();
      }
      return undefined;
    });
    b.engine.chooseFirstSync('other');
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(b.settings.theme).toBe('dark');
    expect(b.engine.getSyncStatus().firstSyncDone).toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(true);
  });

  test('retries a first sync after a network drop in the middle of upload', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.setHistory(Array.from({ length: 250 }, (_, i) => ({
      url: `https://drop${i}.example`, title: `Drop ${i}`, favicon_url: '', visit_count: 1, last_visited_timestamp: 1000 + i
    })));
    await linkPair(a, b);
    a.engine.chooseFirstSync('this');

    let uploads = 0;
    server.setIntercept(async (info) => {
      if (info.method === 'POST' && /\/entries$/.test(info.pathname)) {
        uploads += 1;
        if (uploads === 2) throw new TypeError('fetch failed');
      }
      return undefined;
    });
    const failed = await a.engine.syncNow();
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('fetch failed');

    server.setIntercept(null);
    const retry = await a.engine.syncNow();
    expect(retry.ok).toBe(true);
    b.engine.chooseFirstSync('other');
    const resB = await b.engine.syncNow();
    expect(resB.ok).toBe(true);
    expect(b.getHistory()).toHaveLength(250);
    expect(new Set(b.getHistory().map((row) => row.url)).size).toBe(250);
  });

  test('handles a lost upload acknowledgement without duplicating items', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'Start', url: 'https://same.example' }];
    await firstSync(a, b);

    a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'Changed', url: 'https://same.example' }];
    let lost = false;
    server.setIntercept(async (info, run) => {
      if (!lost && info.method === 'POST' && /\/entries$/.test(info.pathname)) {
        lost = true;
        await run();
        throw new Error('socket hang up');
      }
      return undefined;
    });
    const failed = await a.engine.syncNow();
    expect(failed.ok).toBe(false);
    expect((a.settings.sync_outbox || []).length).toBeGreaterThan(0);

    server.setIntercept(null);
    const retry = await a.engine.syncNow();
    expect(retry.ok).toBe(true);
    expect(a.settings.sync_outbox).toEqual([]);
    await b.engine.syncNow();
    expect(b.settings.bookmarks_tree).toHaveLength(1);
    expect(b.settings.bookmarks_tree[0].title).toBe('Changed');
  });

  test('keeps pending changes when a sync request fails and retries after a server error', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    await firstSync(a, b);

    a.settings.theme = 'dark';
    a.setHistory([{ url: 'https://retry.example', title: 'Retry', favicon_url: '', visit_count: 1, last_visited_timestamp: 10 }]);
    let failures = 1;
    server.setIntercept(async (info) => {
      if (failures > 0 && info.method === 'POST' && /\/entries$/.test(info.pathname)) {
        failures -= 1;
        return server.jsonResponse(503, { error: 'server_busy' });
      }
      return undefined;
    });
    const failed = await a.engine.syncNow();
    expect(failed.ok).toBe(false);
    expect((a.settings.sync_outbox || []).length).toBeGreaterThan(0);

    const retry = await a.engine.syncNow();
    expect(retry.ok).toBe(true);
    expect(a.settings.sync_outbox).toEqual([]);
    await b.engine.syncNow();
    expect(b.settings.theme).toBe('dark');
    expect(b.getHistory().map((row) => row.url)).toEqual(['https://retry.example']);
  });

  test('queues edits while offline and syncs them when the connection returns', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);

    let offline = true;
    server.setIntercept(async () => {
      if (offline) throw new TypeError('fetch failed');
      return undefined;
    });
    let online = false;
    a.engine.setOnlineProvider(() => online);

    a.settings.theme = 'light';
    a.setHistory([{ url: 'https://offline.example', title: 'Offline', favicon_url: '', visit_count: 1, last_visited_timestamp: 10 }]);
    const failed = await a.engine.syncNow();
    expect(failed.ok).toBe(false);
    expect(failed.network).toBe(true);
    expect(a.engine.getSyncStatus().issue).toEqual({ type: 'temporary', network: true });
    expect(a.settings.sync_outbox.length).toBeGreaterThan(0);

    const requestsWhileOffline = server.requests.length;
    a.engine.startBackgroundSync(10);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(server.requests.length).toBe(requestsWhileOffline);

    offline = false;
    online = true;
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      if (a.engine.getSyncStatus().issue === null && (a.settings.sync_outbox || []).length === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    a.engine.stopBackgroundSync();
    server.setIntercept(null);

    expect(a.engine.getSyncStatus().issue).toBeNull();
    expect(a.settings.sync_outbox).toEqual([]);
    await b.engine.syncNow();
    expect(b.settings.theme).toBe('light');
    expect(b.getHistory().map((row) => row.url)).toContain('https://offline.example');
  });

  test('resumes a pull after a failure between pages', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    await firstSync(a, b);

    a.setHistory(Array.from({ length: 520 }, (_, i) => ({
      url: `https://page${i}.example`, title: `Page ${i}`, favicon_url: '', visit_count: 1, last_visited_timestamp: 1000 + i
    })));
    await a.engine.syncNow();

    let getPages = 0;
    server.setIntercept(async (info) => {
      if (info.method === 'POST' && /\/entries\/pull$/.test(info.pathname)) {
        getPages += 1;
        if (getPages === 2) return server.jsonResponse(500, { error: 'server_error' });
      }
      return undefined;
    });
    const failed = await b.engine.syncNow();
    expect(failed.ok).toBe(false);
    expect(b.settings.sync_confirm_pending).toBe(true);
    expect(b.getHistory().map((row) => row.url)).toContain('https://page0.example');

    server.setIntercept(null);
    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
    expect(b.getHistory()).toHaveLength(520);
    expect(new Set(b.getHistory().map((row) => row.url)).size).toBe(520);
    expect(b.settings.sync_confirm_pending).toBe(false);
  }, 20000);

  test('skips a piece that fails to decrypt and applies the rest', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'Start', url: 'https://same.example' }];
    await firstSync(a, b);

    a.settings.theme = 'dark';
    a.setHistory([{ url: 'https://corrupt.example', title: 'Corrupt', favicon_url: '', visit_count: 1, last_visited_timestamp: 20 }]);
    await a.engine.syncNow();

    const pairId = a.settings.sync_pair_id;
    const pieces = server.store.data.pairs[pairId].pieces.filter((piece) => piece.deviceId === a.settings.sync_device_id);
    expect(pieces.length).toBeGreaterThanOrEqual(2);
    pieces[0].data = pieces[0].data.slice(0, Math.floor(pieces[0].data.length / 2));

    const res = await b.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(true);
    expect(b.getHistory().map((row) => row.url)).toContain('https://corrupt.example');
    expect((await b.engine.syncNow()).ok).toBe(true);
  });

  test('treats malformed entries from the server response as a temporary failure', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    await firstSync(a, b);
    a.settings.theme = 'dark';
    await a.engine.syncNow();

    let firstGet = true;
    server.setIntercept(async (info) => {
      if (firstGet && info.method === 'POST' && /\/entries\/pull$/.test(info.pathname)) {
        firstGet = false;
        return server.jsonResponse(200, {
          entries: [null, { number: 'x', data: {} }, { number: 999, data: 'not-json' }],
          hasMore: false,
          lastEntryNumber: 5
        });
      }
      return undefined;
    });
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unexpected response|try again/i);
    expect(b.engine.getSyncStatus().linked).toBe(true);
    expect(b.settings.theme).toBeUndefined();

    server.setIntercept(null);
    const next = await b.engine.syncNow();
    expect(next.ok).toBe(true);
    expect(b.settings.theme).toBe('dark');
  });

  test('normalizes typed link codes and rejects wrong or look-alike codes', async () => {
    const sample = syncCrypto.generateLinkCode();
    expect(syncCrypto.normalizeLinkCode(sample.toLowerCase().replace(/-/g, ' '))).toBe(sample);
    expect(syncCrypto.normalizeLinkCode('ABCD-EFGH')).toBe('');

    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    await expect(b.engine.joinLinkCode('short', 'B')).rejects.toThrow('Enter a valid link code');
    await expect(b.engine.joinLinkCode('ABCD-EFGH', 'B')).rejects.toThrow(/older version/);
    const wrongCode = syncCrypto.formatLinkCode('0'.repeat(syncCrypto.CODE_LENGTH));
    await expect(b.engine.joinLinkCode(wrongCode, 'B')).rejects.toThrow('Invalid or expired link code');
    expect(b.engine.getSyncStatus().linked).toBe(false);

    const created = await a.engine.createLinkCode('Computer A');
    const lookAlike = created.code.replace(/[A-Z2-9]/, '0');
    expect(lookAlike).not.toBe(created.code);
    await expect(b.engine.joinLinkCode(lookAlike, 'B')).rejects.toThrow('Enter a valid link code');

    const cleaned = created.code.toLowerCase().replace(/-/g, ' ');
    const joined = await b.engine.joinLinkCode(cleaned, 'Computer B');
    expect(joined.linked).toBe(true);
  });

  test('completes first sync with an empty profile and keeps later syncs idle', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    await linkPair(a, b);
    a.engine.chooseFirstSync('this');
    const resA = await a.engine.syncNow();
    expect(resA.ok).toBe(true);
    expect(resA.total).toBe(0);

    b.settings.theme = 'light';
    b.setHistory([{ url: 'https://local.example', title: 'Local', favicon_url: '', visit_count: 1, last_visited_timestamp: 5 }]);
    b.engine.chooseFirstSync('other');
    const resB = await b.engine.syncNow();
    expect(resB.ok).toBe(true);
    expect(b.engine.getSyncStatus().firstSyncDone).toBe(true);
    expect(b.getHistory()).toEqual([]);
    expect(b.settings.theme).toBeNull();

    const resB2 = await b.engine.syncNow();
    expect(resB2.ok).toBe(true);
    expect(resB2.push.pushed).toBe(0);
    expect(resB2.pull.pulled).toBe(0);
  });

  test('syncs with no changes after first sync without uploading or confirming', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);

    const before = server.requests.length;
    const res = await a.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(res.push.pushed).toBe(0);
    expect(res.pull.pulled).toBe(0);
    const during = server.requests.slice(before);
    expect(during.length).toBeGreaterThan(0);
    const pullRequests = during.filter((req) => req.method === 'POST' && /\/entries\/pull$/.test(new URL(req.url).pathname));
    expect(pullRequests.length).toBeGreaterThan(0);
    expect(during.some((req) => /\/entries$/.test(new URL(req.url).pathname))).toBe(false);
    expect(during.some((req) => /\/confirm$/.test(new URL(req.url).pathname))).toBe(false);
  });

  test('reports not linked on a fresh install', async () => {
    const a = makeClient(server, 'A');
    expect(a.engine.isLinked()).toBe(false);
    const res = await a.engine.syncNow();
    expect(res).toEqual({ ok: false, linked: false, reason: 'not_linked' });
    expect(a.settings.theme).toBeUndefined();
  });

  test('never sends or applies protected and internal settings from the other computer', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    a.settings.sitePermissions = { 'https://secret-bank.example': { camera: false } };
    a.settings.bookmarks_last_modified = 123;
    b.settings.sitePermissions = { 'https://bank.example': { camera: false } };
    await firstSync(a, b);

    const wire = JSON.stringify(server.requests);
    expect(wire).not.toContain('secret-bank.example');
    expect(wire).not.toContain('sitePermissions');
    expect(b.settings.sitePermissions).toEqual({ 'https://bank.example': { camera: false } });

    const pairId = a.settings.sync_pair_id;
    const key = a.settings.sync_key;
    const deviceA = a.settings.sync_device_id;
    const start = server.store.data.pairs[pairId].lastEntryNumber || 0;
    const entries = [
      { kind: 'settings', itemId: 'sitePermissions', value: { 'https://x.example': { camera: true } } },
      { kind: 'settings', itemId: 'sync_server_url', value: 'https://other.example/api' },
      { kind: 'settings', itemId: 'extensionPrefs', value: { 'ext-one': { pinned: true } } },
      { kind: 'settings', itemId: 'bookmarks_last_modified', value: 1 },
      { kind: 'settings', itemId: '__proto__', value: { polluted: true } },
      { kind: 'settings', itemId: 'theme', value: 'light' }
    ].map((entry, index) => syncCrypto.encryptEntry(entry, key, {
      pairId,
      itemId: entry.itemId,
      number: start + index + 1
    }));
    server.store.addEntries(pairId, deviceA, entries);

    const res = await b.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(b.settings.sitePermissions).toEqual({ 'https://bank.example': { camera: false } });
    expect(b.settings.sync_server_url).toBeUndefined();
    expect(b.settings.extensionPrefs).toBeUndefined();
    expect(b.settings.bookmarks_last_modified).toBeUndefined();
    expect(({}).polluted).toBeUndefined();
    expect(b.settings.theme).toBe('light');
  });

  test('splits a first sync into batches that stay under the request size limit', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    const bigFavicon = 'data:image/png;base64,' + 'A'.repeat(100000);
    a.settings.bookmarks_tree = Array.from({ length: 80 }, (_, i) => ({
      id: `b-${i}`, type: 'link', title: `Big ${i}`, url: `https://big${i}.example`, favicon: bigFavicon
    }));
    await linkPair(a, b);
    a.engine.chooseFirstSync('this');
    const resA = await a.engine.syncNow();
    expect(resA.ok).toBe(true);

    const uploads = server.requests.filter((r) => r.method === 'POST' && /\/entries$/.test(new URL(r.url).pathname));
    expect(uploads.length).toBeGreaterThan(1);
    for (const req of uploads) {
      expect(req.body.entries.length).toBeLessThanOrEqual(100);
      expect(req.bodySize).toBeLessThan(8 * 1024 * 1024);
    }

    b.engine.chooseFirstSync('other');
    const resB = await b.engine.syncNow();
    expect(resB.ok).toBe(true);
    expect(b.settings.bookmarks_tree).toHaveLength(80);
    expect(b.settings.bookmarks_tree[0].favicon).toBe(bigFavicon);
  });

  test('sends more than 500 local changes in one sync', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    await firstSync(a, b);

    a.setHistory(Array.from({ length: 520 }, (_, i) => ({
      url: `https://bulk${i}.example`, title: `Bulk ${i}`, favicon_url: '', visit_count: 1, last_visited_timestamp: 1000 + i
    })));
    const res = await a.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(a.settings.sync_outbox).toEqual([]);

    const uploads = server.requests.filter((r) =>
      r.method === 'POST' && /\/entries$/.test(new URL(r.url).pathname) && r.body.deviceId === a.settings.sync_device_id
    );
    expect(uploads.length).toBeGreaterThanOrEqual(6);
    for (const req of uploads) expect(req.body.entries.length).toBeLessThanOrEqual(100);

    await b.engine.syncNow();
    expect(b.getHistory()).toHaveLength(520);
    expect(new Set(b.getHistory().map((row) => row.url)).size).toBe(520);
  });

  test('drops pieces from the server after the first sync copy is received', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    a.setHistory([{ url: 'https://drop-piece.example', title: 'Drop', favicon_url: '', visit_count: 1, last_visited_timestamp: 10 }]);
    await linkPair(a, b);
    a.engine.chooseFirstSync('this');
    expect((await a.engine.syncNow()).ok).toBe(true);
    const pairId = a.settings.sync_pair_id;
    expect(server.store.data.pairs[pairId].pieces.length).toBeGreaterThan(0);

    b.engine.chooseFirstSync('other');
    expect((await b.engine.syncNow()).ok).toBe(true);
    expect(server.store.data.pairs[pairId].pieces).toEqual([]);
  });

  test('does not resend a setting that was cleared by sync', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b);

    b.settings.theme = null;
    expect((await b.engine.syncNow()).ok).toBe(true);
    const nextB = await b.engine.syncNow();
    expect(nextB.push.pushed).toBe(0);
    expect(nextB.pull.pulled).toBe(0);

    await a.engine.syncNow();
    expect(a.settings.theme).toBeNull();
    const nextA = await a.engine.syncNow();
    expect(nextA.push.pushed).toBe(0);
  });

  test('syncs one large setting and retries when the server is full', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    await firstSync(a, b);

    const bigValue = 'x'.repeat(1024 * 1024);
    a.settings.panelLayout = bigValue;
    let full = true;
    server.setIntercept(async (info) => {
      if (full && info.method === 'POST' && /\/entries$/.test(info.pathname)) {
        return server.jsonResponse(507, { error: 'storage_full' });
      }
      return undefined;
    });
    const rejected = await a.engine.syncNow();
    expect(rejected.ok).toBe(false);
    expect((a.settings.sync_outbox || []).length).toBe(1);

    full = false;
    server.setIntercept(null);
    const res = await a.engine.syncNow();
    expect(res.ok).toBe(true);
    await b.engine.syncNow();
    expect(b.settings.panelLayout).toBe(bigValue);
  });

  test('syncs an allow-listed setting and never syncs an unknown new key', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    a.settings.newSensitiveSetting = 'from-a';
    b.settings.newSensitiveSetting = 'local-b';
    await firstSync(a, b);

    expect(b.settings.theme).toBe('dark');
    expect(b.settings.newSensitiveSetting).toBe('local-b');

    const applied = await b.engine.applyEntry({ kind: 'settings', itemId: 'newSensitiveSetting', value: 'remote' }, 999, { fromRemote: true });
    expect(applied.applied).toBe(false);
    expect(b.settings.newSensitiveSetting).toBe('local-b');

    await b.engine.applySnapshot({ settings: { newSensitiveSetting: 'from-snapshot' }, bookmarks: [], pinned: [], history: [], extensions: [] }, 0);
    expect(b.settings.newSensitiveSetting).toBe('local-b');

    a.settings.newSensitiveSetting = 'from-a-again';
    const pending = a.engine.captureLocalChanges();
    expect(pending.some((entry) => entry.kind === 'settings' && entry.itemId === 'newSensitiveSetting')).toBe(false);

    a.settings.theme = 'light';
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect(b.settings.theme).toBe('light');
  });

  test('rejects prototype keys through sync', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    await firstSync(a, b);

    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const result = await b.engine.applyEntry({ kind: 'settings', itemId: key, value: { polluted: true } }, 900, { fromRemote: true });
      expect(result.applied).toBe(false);
      expect(b.engine.isProtectedSettingKey(key)).toBe(true);
      expect(b.engine.isSyncableSettingKey(key)).toBe(false);
    }
    expect(({}).polluted).toBeUndefined();
  });

  test('does not add or remove extensions on the other computer', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.setExtensions([{ id: 'ext-a', name: 'A', version: '1.0' }, { id: 'ext-b', name: 'B', version: '1.0' }]);
    b.setExtensions([{ id: 'ext-b', name: 'B', version: '1.0' }]);
    await firstSync(a, b);

    expect(b.getExtensions()).toEqual([{ id: 'ext-b', name: 'B', version: '1.0' }]);
    expect(a.getExtensions().map((ext) => ext.id)).toEqual(['ext-a', 'ext-b']);

    const result = await b.engine.applyEntry({ kind: 'extensions', itemId: 'ext-a', value: { id: 'ext-a', name: 'A', version: '1.0' } }, 999, { fromRemote: true });
    expect(result.applied).toBe(false);
    expect(b.getExtensions()).toEqual([{ id: 'ext-b', name: 'B', version: '1.0' }]);

    await b.engine.syncNow();
    const next = await b.engine.syncNow();
    expect(next.push.pushed).toBe(0);
    expect(a.getExtensions().map((ext) => ext.id)).toEqual(['ext-a', 'ext-b']);
  });
});
