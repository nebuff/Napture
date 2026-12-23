'use strict';

const fs = require('fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createSyncServer } = require('../../SyncServer/server');
const { loadConfig } = require('../../SyncServer/lib/config');
const { SyncStore } = require('../../SyncServer/lib/store');
const { createSyncEngine } = require('../../napture/db/sync-engine');

function request(port, method, requestPath, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = { ...extraHeaders };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    const req = http.request({ host: '127.0.0.1', port, method, path: requestPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (e) {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function startServer(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-sync-limits-test-'));
  let clock = options.now || 1000000;
  const baseConfig = loadConfig({ DATA_DIR: dir, CLEANUP_INTERVAL_MS: '0' });
  const config = {
    ...baseConfig,
    pairTtlMs: options.pairTtlMs || 60 * 60 * 1000,
    linkTtlMs: options.linkTtlMs || 10 * 60 * 1000,
    cleanupIntervalMs: 0,
    ...(options.config || {})
  };
  const logger = { log() {}, error() {} };
  const server = createSyncServer({ config, now: () => clock, logger });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    server,
    port,
    dir,
    file: path.join(dir, 'sync.json'),
    advance(ms) { clock += ms; },
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

const DEVICE_A = 'device-aaaaaaaa';
const DEVICE_B = 'device-bbbbbbbb';
const SECRET_A = 'secret-a-0123456789abcdef';
const SECRET_B = 'secret-b-0123456789abcdef';
const VERIFIER_SALT = 'b'.repeat(32);
const VERIFIER = 'c'.repeat(64);

function auth(secret) {
  return { 'X-Sync-Device-Secret': secret };
}

function pairIdFor(index) {
  return String(index).padStart(32, '0');
}

async function createPair(ctx, index = 1) {
  const pairId = pairIdFor(index);
  const lookupId = index.toString(16).padStart(64, 'a');
  const create = await request(ctx.port, 'POST', '/api/pair/create', {
    pairId, lookupId, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'Mac Mini'
  }, auth(SECRET_A));
  return { pairId, lookupId, create };
}

async function claimPair(ctx, lookupId, deviceId = DEVICE_B, secret = SECRET_B) {
  return request(ctx.port, 'POST', '/api/pair/claim', {
    lookupId, verifier: VERIFIER, deviceId, deviceName: 'MacBook'
  }, auth(secret));
}

async function createAndClaim(ctx, index = 1) {
  const { pairId, lookupId, create } = await createPair(ctx, index);
  expect(create.status).toBe(201);
  const claim = await claimPair(ctx, lookupId);
  expect(claim.status).toBe(200);
  return pairId;
}

function push(ctx, pairId, entries, deviceId = DEVICE_A, secret = SECRET_A) {
  return request(ctx.port, 'POST', '/api/entries', { pairId, deviceId, entries }, auth(secret));
}

function pull(ctx, pairId, extra = {}, deviceId = DEVICE_B, secret = SECRET_B) {
  return request(ctx.port, 'POST', '/api/entries/pull', { pairId, deviceId, since: 0, ...extra }, auth(secret));
}

function confirm(ctx, pairId, upTo, deviceId = DEVICE_B, secret = SECRET_B) {
  return request(ctx.port, 'POST', '/api/confirm', { pairId, deviceId, upTo }, auth(secret));
}

function unlink(ctx, pairId, deviceId = DEVICE_A, secret = SECRET_A) {
  return request(ctx.port, 'POST', '/api/unlink', { pairId, deviceId }, auth(secret));
}

function httpFetch(port) {
  return (url, init = {}) => new Promise((resolve, reject) => {
    const target = new URL(String(url));
    const payload = init.body ? Buffer.from(String(init.body)) : null;
    const headers = { ...(init.headers || {}) };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    const req = http.request({
      host: '127.0.0.1',
      port,
      method: init.method || 'GET',
      path: target.pathname + target.search,
      headers,
      signal: init.signal
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          text: async () => text,
          json: async () => JSON.parse(text)
        });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function makeClient(port, name) {
  const settings = {};
  let history = [];
  let extensions = [];
  let timestamp = 1000000;
  const deps = {
    getSetting: (key, fallback) => (Object.prototype.hasOwnProperty.call(settings, key) && settings[key] !== undefined ? settings[key] : fallback),
    setSetting: (key, value) => { settings[key] = value === undefined ? null : JSON.parse(JSON.stringify(value)); return true; },
    getAllSettings: () => JSON.parse(JSON.stringify(settings)),
    listHistory: () => history.map((row) => ({ ...row })),
    replaceHistory: (rows) => { history = rows.map((row) => ({ ...row })); },
    replaceBookmarks: (tree) => { settings.bookmarks_tree = JSON.parse(JSON.stringify(tree)); },
    replacePinned: (pins) => { settings.pinned_sites_sync = JSON.parse(JSON.stringify(pins)); },
    listExtensions: () => extensions.map((ext) => ({ ...ext })),
    applyExtensionsList: (list) => { extensions = list.map((ext) => ({ ...ext })); },
    fetch: httpFetch(port),
    now: () => timestamp++,
    notify: () => {}
  };
  const engine = createSyncEngine(deps);
  engine.setServerUrlOverride(`http://127.0.0.1:${port}/api`);
  return {
    engine,
    settings,
    name,
    getHistory: () => history,
    setHistory: (rows) => { history = rows; }
  };
}

describe('SyncServer limits and quotas', () => {
  test('loads limit settings from environment variables', () => {
    const config = loadConfig({
      MAX_BODY_BYTES: '2048',
      MAX_ENTRY_BYTES: '1024',
      MAX_PIECES_PER_REQUEST: '25',
      MAX_PAGE_SIZE: '40',
      MAX_PAIRS: '12',
      MAX_PAIR_PIECES: '300',
      MAX_PAIR_BYTES: '4096',
      MAX_TOTAL_BYTES: '8192',
      RATE_LIMIT_WINDOW_MS: '5000',
      RATE_LIMIT_CREATE_PER_IP: '3',
      RATE_LIMIT_JOIN_PER_IP: '4',
      RATE_LIMIT_PUSH_PER_PAIR: '5',
      RATE_LIMIT_PUSH_PER_IP: '6',
      RATE_LIMIT_PULL_PER_PAIR: '7',
      RATE_LIMIT_PULL_PER_IP: '8',
      RATE_LIMIT_CONFIRM_PER_PAIR: '9',
      RATE_LIMIT_CONFIRM_PER_IP: '10',
      RATE_LIMIT_UNLINK_PER_PAIR: '11',
      RATE_LIMIT_UNLINK_PER_IP: '12'
    });
    expect(config).toMatchObject({
      maxBodyBytes: 2048,
      maxEntryBytes: 1024,
      maxPiecesPerRequest: 25,
      maxPageSize: 40,
      maxPairs: 12,
      maxPairPieces: 300,
      maxPairBytes: 4096,
      maxTotalBytes: 8192,
      rateLimitWindowMs: 5000,
      rateLimitCreatePerIp: 3,
      rateLimitJoinPerIp: 4,
      rateLimitPushPerPair: 5,
      rateLimitPushPerIp: 6,
      rateLimitPullPerPair: 7,
      rateLimitPullPerIp: 8,
      rateLimitConfirmPerPair: 9,
      rateLimitConfirmPerIp: 10,
      rateLimitUnlinkPerPair: 11,
      rateLimitUnlinkPerIp: 12
    });
  });

  test('limits pair creation per IP and resets after the window', async () => {
    const ctx = await startServer({
      config: { rateLimitCreatePerIp: 2, rateLimitWindowMs: 1000 }
    });
    try {
      expect((await createPair(ctx, 1)).create.status).toBe(201);
      expect((await createPair(ctx, 2)).create.status).toBe(201);
      const limited = await createPair(ctx, 3);
      expect(limited.create.status).toBe(429);
      expect(limited.create.json).toEqual({ error: 'rate_limited' });

      ctx.advance(1000);
      expect((await createPair(ctx, 4)).create.status).toBe(201);
    } finally {
      await ctx.close();
    }
  });

  test('limits join attempts per IP and resets after the window', async () => {
    const ctx = await startServer({
      config: { rateLimitJoinPerIp: 2, rateLimitWindowMs: 1000 }
    });
    try {
      const { lookupId, create } = await createPair(ctx, 1);
      expect(create.status).toBe(201);
      expect((await claimPair(ctx, 'd'.repeat(64))).status).toBe(404);
      expect((await claimPair(ctx, 'e'.repeat(64))).status).toBe(404);
      const limited = await claimPair(ctx, lookupId);
      expect(limited.status).toBe(429);
      expect(limited.json).toEqual({ error: 'rate_limited' });

      ctx.advance(1000);
      expect((await claimPair(ctx, lookupId)).status).toBe(200);
    } finally {
      await ctx.close();
    }
  });

  test('limits push by pair and by IP', async () => {
    const ctx = await startServer({
      config: {
        rateLimitPushPerPair: 2,
        rateLimitPushPerIp: 4,
        rateLimitWindowMs: 1000
      }
    });
    try {
      const pairOne = await createAndClaim(ctx, 1);
      const pairTwo = await createAndClaim(ctx, 2);

      expect((await push(ctx, pairOne, ['a'])).status).toBe(200);
      expect((await push(ctx, pairOne, ['b'])).status).toBe(200);
      const pairLimited = await push(ctx, pairOne, ['c']);
      expect(pairLimited.status).toBe(429);
      expect(pairLimited.json).toEqual({ error: 'rate_limited' });

      expect((await push(ctx, pairTwo, ['a'])).status).toBe(200);
      const ipLimited = await push(ctx, pairTwo, ['b']);
      expect(ipLimited.status).toBe(429);
      expect(ipLimited.json).toEqual({ error: 'rate_limited' });

      ctx.advance(1000);
      expect((await push(ctx, pairTwo, ['b'])).status).toBe(200);
    } finally {
      await ctx.close();
    }
  });

  test('limits pull, confirm and unlink by pair and by IP', async () => {
    const ctx = await startServer({
      config: {
        rateLimitPullPerPair: 1,
        rateLimitPullPerIp: 3,
        rateLimitConfirmPerPair: 1,
        rateLimitConfirmPerIp: 3,
        rateLimitUnlinkPerPair: 1,
        rateLimitUnlinkPerIp: 3,
        rateLimitWindowMs: 1000
      }
    });
    try {
      const pairOne = await createAndClaim(ctx, 1);
      const pairTwo = await createAndClaim(ctx, 2);
      await push(ctx, pairOne, ['a']);
      await push(ctx, pairTwo, ['a']);

      expect((await pull(ctx, pairOne)).status).toBe(200);
      expect((await pull(ctx, pairOne)).status).toBe(429);
      expect((await pull(ctx, pairTwo)).status).toBe(200);
      expect((await pull(ctx, pairTwo)).status).toBe(429);

      expect((await confirm(ctx, pairOne, 1)).status).toBe(200);
      expect((await confirm(ctx, pairOne, 1)).status).toBe(429);
      expect((await confirm(ctx, pairTwo, 1)).status).toBe(200);
      expect((await confirm(ctx, pairTwo, 1)).status).toBe(429);

      expect((await unlink(ctx, pairOne)).status).toBe(200);
      expect((await unlink(ctx, pairOne)).status).toBe(429);
      expect((await unlink(ctx, pairTwo)).status).toBe(200);
      expect((await unlink(ctx, pairTwo)).status).toBe(429);

      // A fresh window allows the actions again.
      const pairThree = await createAndClaim(ctx, 3);
      ctx.advance(1000);
      expect((await pull(ctx, pairThree)).status).toBe(200);
      expect((await confirm(ctx, pairThree, 0)).status).toBe(200);
      expect((await unlink(ctx, pairThree)).status).toBe(200);
    } finally {
      await ctx.close();
    }
  });

  test('limits request body size, entry size and pieces per request', async () => {
    const ctx = await startServer({
      config: { maxBodyBytes: 1024, maxEntryBytes: 100, maxPiecesPerRequest: 3 }
    });
    try {
      const pairId = await createAndClaim(ctx, 1);

      const tooBig = await push(ctx, pairId, ['x'.repeat(2000)]);
      expect(tooBig.status).toBe(413);

      const bigEntry = await push(ctx, pairId, ['x'.repeat(101)]);
      expect(bigEntry.status).toBe(413);
      expect(bigEntry.json).toEqual({ error: 'entry_too_large' });

      const okEntry = await push(ctx, pairId, ['x'.repeat(100)]);
      expect(okEntry.status).toBe(200);

      const tooMany = await push(ctx, pairId, ['a', 'b', 'c', 'd']);
      expect(tooMany.status).toBe(400);
      expect(tooMany.json).toEqual({ error: 'too_many_entries' });

      const allowed = await push(ctx, pairId, ['a', 'b', 'c']);
      expect(allowed.status).toBe(200);
    } finally {
      await ctx.close();
    }
  });

  test('caps the pull page size and keeps the limit parameter', async () => {
    const ctx = await startServer({
      config: { maxPageSize: 3 }
    });
    try {
      const pairId = await createAndClaim(ctx, 1);
      const entries = Array.from({ length: 10 }, (_, i) => `piece-${i}`);
      const pushed = await push(ctx, pairId, entries);
      expect(pushed.status).toBe(200);

      const requested = await pull(ctx, pairId, { limit: 100 });
      expect(requested.status).toBe(200);
      expect(requested.json.entries).toHaveLength(3);
      expect(requested.json.hasMore).toBe(true);

      const noLimit = await pull(ctx, pairId);
      expect(noLimit.status).toBe(200);
      expect(noLimit.json.entries).toHaveLength(3);
      expect(noLimit.json.hasMore).toBe(true);

      const last = requested.json.entries[2].number;
      const next = await pull(ctx, pairId, { since: last, limit: 4 });
      expect(next.json.entries.map((e) => e.number)).toEqual([4, 5, 6]);
      expect(next.json.hasMore).toBe(true);
    } finally {
      await ctx.close();
    }
  });

  test('limits the number of pairs and frees the slot after expiry', async () => {
    const ctx = await startServer({
      pairTtlMs: 1000,
      linkTtlMs: 1000,
      config: { maxPairs: 2 }
    });
    try {
      const first = await createPair(ctx, 1);
      expect(first.create.status).toBe(201);
      const second = await createPair(ctx, 2);
      expect(second.create.status).toBe(201);
      const third = await createPair(ctx, 3);
      expect(third.create.status).toBe(409);
      expect(third.create.json).toEqual({ error: 'pair_limit' });
      expect(Object.keys(ctx.server.store.data.pairs)).toHaveLength(2);

      ctx.advance(1001);
      expect(ctx.server.cleanup()).toBe(2);
      expect(ctx.server.store.getUsage().pairs).toBe(0);
      const afterExpiry = await createPair(ctx, 4);
      expect(afterExpiry.create.status).toBe(201);
    } finally {
      await ctx.close();
    }
  });

  test('limits pieces and bytes per pair without changing the stored pair', async () => {
    const ctx = await startServer({
      config: { maxPairPieces: 3, maxPairBytes: 50 }
    });
    try {
      const pairId = await createAndClaim(ctx, 1);
      expect((await push(ctx, pairId, ['a'.repeat(20), 'b'.repeat(20)])).status).toBe(200);

      const tooManyPieces = await push(ctx, pairId, ['c', 'd']);
      expect(tooManyPieces.status).toBe(409);
      expect(tooManyPieces.json).toEqual({ error: 'pair_quota_exceeded', reason: 'pieces' });
      expect(ctx.server.store.data.pairs[pairId].pieces).toHaveLength(2);
      expect(ctx.server.store.data.pairs[pairId].lastEntryNumber).toBe(2);

      const tooManyBytes = await push(ctx, pairId, ['c'.repeat(21)]);
      expect(tooManyBytes.status).toBe(409);
      expect(tooManyBytes.json).toEqual({ error: 'pair_quota_exceeded', reason: 'bytes' });
      expect(ctx.server.store.data.pairs[pairId].pieces).toHaveLength(2);
      expect(ctx.server.store.data.pairs[pairId].lastEntryNumber).toBe(2);

      const fits = await push(ctx, pairId, ['c'.repeat(10)]);
      expect(fits.status).toBe(200);
      expect(fits.json.numbers).toEqual([3]);
      expect(ctx.server.store.data.pairs[pairId].pieces).toHaveLength(3);
    } finally {
      await ctx.close();
    }
  });

  test('limits total bytes on disk and rejects new pairs when full', async () => {
    const ctx = await startServer({
      config: { maxTotalBytes: 60, maxPairBytes: 100, maxPairPieces: 100 }
    });
    try {
      const pairOne = await createAndClaim(ctx, 1);
      const pairTwo = await createAndClaim(ctx, 2);
      expect((await push(ctx, pairOne, ['a'.repeat(40)])).status).toBe(200);
      const rejected = await push(ctx, pairTwo, ['b'.repeat(30)]);
      expect(rejected.status).toBe(409);
      expect(rejected.json).toEqual({ error: 'storage_full' });
      expect(ctx.server.store.data.pairs[pairTwo].pieces).toHaveLength(0);

      expect((await push(ctx, pairTwo, ['b'.repeat(20)])).status).toBe(200);
      expect(ctx.server.store.getUsage().bytes).toBe(60);

      const third = await createPair(ctx, 3);
      expect(third.create.status).toBe(409);
      expect(third.create.json).toEqual({ error: 'storage_full' });
      expect(ctx.server.store.data.pairs[pairIdFor(3)]).toBeUndefined();
    } finally {
      await ctx.close();
    }
  });

  test('quota counts follow confirm and expired pair cleanup', async () => {
    const ctx = await startServer({
      pairTtlMs: 1000,
      config: { maxPairPieces: 2, maxPairBytes: 100, maxTotalBytes: 40, maxPairs: 1 }
    });
    try {
      const pairId = await createAndClaim(ctx, 1);
      expect((await push(ctx, pairId, ['a'.repeat(40)])).status).toBe(200);
      expect(ctx.server.store.getUsage()).toEqual({ pairs: 1, pieces: 1, bytes: 40 });

      const full = await push(ctx, pairId, ['b']);
      expect(full.status).toBe(409);
      expect(full.json).toEqual({ error: 'storage_full' });

      const confirmed = await confirm(ctx, pairId, 1);
      expect(confirmed.status).toBe(200);
      expect(confirmed.json.dropped).toBe(1);
      expect(ctx.server.store.getUsage()).toEqual({ pairs: 1, pieces: 0, bytes: 0 });

      expect((await push(ctx, pairId, ['b'.repeat(40)])).status).toBe(200);
      expect(ctx.server.store.getUsage()).toEqual({ pairs: 1, pieces: 1, bytes: 40 });

      ctx.advance(1001);
      expect(ctx.server.cleanup()).toBe(1);
      expect(ctx.server.store.getUsage()).toEqual({ pairs: 0, pieces: 0, bytes: 0 });

      const nextPair = await createAndClaim(ctx, 2);
      expect((await push(ctx, nextPair, ['c'.repeat(40)])).status).toBe(200);
    } finally {
      await ctx.close();
    }
  });

  test('a normal big first sync still completes with the default limits', async () => {
    const ctx = await startServer();
    try {
      const a = makeClient(ctx.port, 'A');
      const b = makeClient(ctx.port, 'B');
      const historyRows = Array.from({ length: 1205 }, (_, index) => ({
        url: `https://site${index}.example/page`,
        title: `Site ${index}`,
        favicon_url: '',
        visit_count: 1,
        last_visited_timestamp: 1000 + index
      }));
      a.setHistory(historyRows);
      a.settings.theme = 'dark';
      a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'Docs', url: 'https://docs.example' }];

      const created = await a.engine.createLinkCode('Computer A');
      const joined = await b.engine.joinLinkCode(created.code, 'Computer B');
      expect(joined.linked).toBe(true);
      expect((await a.engine.checkLink()).linked).toBe(true);

      a.engine.chooseFirstSync('this');
      const resA = await a.engine.syncNow();
      expect(resA.ok).toBe(true);
      expect(resA.total).toBeGreaterThanOrEqual(1205);

      b.engine.chooseFirstSync('other');
      const resB = await b.engine.syncNow();
      expect(resB.ok).toBe(true);
      expect(b.getHistory()).toHaveLength(1205);
      expect(new Set(b.getHistory().map((row) => row.url)).size).toBe(1205);
      expect(b.settings.theme).toBe('dark');
      expect(b.settings.bookmarks_tree[0].title).toBe('Docs');
      expect(ctx.server.store.getUsage().pieces).toBe(0);
    } finally {
      await ctx.close();
    }
  }, 20000);
});
