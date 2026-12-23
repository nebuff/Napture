'use strict';

const fs = require('fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createSyncServer } = require('../../SyncServer/server');
const { loadConfig } = require('../../SyncServer/lib/config');
const { SyncStore } = require('../../SyncServer/lib/store');

function request(port, method, requestPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const allHeaders = { ...headers };
    if (payload) {
      allHeaders['Content-Type'] = 'application/json';
      allHeaders['Content-Length'] = payload.length;
    }
    const req = http.request({ host: '127.0.0.1', port, method, path: requestPath, headers: allHeaders }, (res) => {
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-sync-server-edge-test-'));
  let clock = options.now || 1000000;
  if (typeof options.prepare === 'function') options.prepare(dir);
  const baseConfig = loadConfig({ DATA_DIR: dir, CLEANUP_INTERVAL_MS: '0' });
  const config = {
    ...baseConfig,
    pairTtlMs: options.pairTtlMs || 60 * 60 * 1000,
    linkTtlMs: options.linkTtlMs || 10 * 60 * 1000,
    cleanupIntervalMs: 0,
    maxBodyBytes: options.maxBodyBytes || baseConfig.maxBodyBytes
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
const DEVICE_C = 'device-cccccccc';
const SECRET_A = 'secret-a-0123456789abcdef';
const SECRET_B = 'secret-b-0123456789abcdef';
const SECRET_C = 'secret-c-0123456789abcdef';
const LOOKUP_ID = 'a'.repeat(64);
const VERIFIER_SALT = 'b'.repeat(32);
const VERIFIER = 'c'.repeat(64);
const PAIR_ID = 'abcdef0123456789abcdef0123456789';

function auth(secret) {
  return { 'X-Sync-Device-Secret': secret };
}

async function createAndClaim(ctx, pairId = PAIR_ID) {
  const create = await request(ctx.port, 'POST', '/api/pair/create', {
    pairId, lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'Mac Mini'
  }, auth(SECRET_A));
  expect(create.status).toBe(201);
  const claim = await request(ctx.port, 'POST', '/api/pair/claim', {
    lookupId: LOOKUP_ID, verifier: VERIFIER, deviceId: DEVICE_B, deviceName: 'MacBook'
  }, auth(SECRET_B));
  expect(claim.status).toBe(200);
  expect(claim.json.pairId).toBe(pairId);
  return pairId;
}

describe('SyncServer edge cases', () => {
  test('keeps a pair and a pending code at the exact deadline and expires them just after', async () => {
    const ctx = await startServer({ pairTtlMs: 1000, linkTtlMs: 500 });
    try {
      const create = await request(ctx.port, 'POST', '/api/pair/create', {
        pairId: PAIR_ID, lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'Mac Mini'
      }, auth(SECRET_A));
      expect(create.status).toBe(201);
      ctx.advance(500);
      const atEdge = await request(ctx.port, 'POST', '/api/pair/claim', {
        lookupId: LOOKUP_ID, verifier: VERIFIER, deviceId: DEVICE_B, deviceName: 'MacBook'
      }, auth(SECRET_B));
      expect(atEdge.status).toBe(200);

      ctx.advance(1000);
      const linkedEdge = await request(ctx.port, 'POST', '/api/status', {
        pairId: PAIR_ID, deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(linkedEdge.status).toBe(200);
      expect(linkedEdge.json.linked).toBe(true);

      ctx.advance(1);
      const gone = await request(ctx.port, 'POST', '/api/status', {
        pairId: PAIR_ID, deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(gone.status).toBe(410);
      expect(gone.json.error).toBe('pair_gone');
    } finally {
      await ctx.close();
    }
  });

  test('status checks do not extend the idle deadline', async () => {
    const ctx = await startServer({ pairTtlMs: 1000 });
    try {
      await createAndClaim(ctx);
      ctx.advance(600);
      expect((await request(ctx.port, 'POST', '/api/status', {
        pairId: PAIR_ID, deviceId: DEVICE_A
      }, auth(SECRET_A))).status).toBe(200);
      ctx.advance(500);
      expect((await request(ctx.port, 'POST', '/api/status', {
        pairId: PAIR_ID, deviceId: DEVICE_A
      }, auth(SECRET_A))).status).toBe(410);
    } finally {
      await ctx.close();
    }
  });

  test('keeps stored data across a store restart and expires idle pairs on the next cleanup', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-sync-store-restart-'));
    const file = path.join(dir, 'sync.json');
    let clock = 1000000;
    try {
      const first = new SyncStore({ file, now: () => clock, pairTtlMs: 1000, linkTtlMs: 1000 });
      first.createPair({ pairId: PAIR_ID, lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'A', deviceSecret: SECRET_A });
      first.claimPair({ lookupId: LOOKUP_ID, verifier: VERIFIER, deviceId: DEVICE_B, deviceName: 'B', deviceSecret: SECRET_B });
      first.addEntries(PAIR_ID, DEVICE_A, ['piece-1']);

      const second = new SyncStore({ file, now: () => clock, pairTtlMs: 1000, linkTtlMs: 1000 });
      expect(second.authenticateDevice(PAIR_ID, DEVICE_A, SECRET_A).pair).toBeTruthy();
      expect(second.authenticateDevice(PAIR_ID, DEVICE_A, SECRET_B).unauthorized).toBe(true);
      expect(second.getEntries(PAIR_ID, DEVICE_B, 0, 0).entries.map((e) => e.data)).toEqual(['piece-1']);

      clock += 1001;
      const third = new SyncStore({ file, now: () => clock, pairTtlMs: 1000, linkTtlMs: 1000 });
      expect(Object.keys(third.data.pairs)).toContain(PAIR_ID);
      expect(third.cleanupExpired()).toBe(1);
      expect(third.getPairForDevice(PAIR_ID, DEVICE_A)).toBeNull();
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(saved.pairs[PAIR_ID]).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('starts with an empty store when the data file is truncated', async () => {
    const ctx = await startServer({
      prepare: (dir) => fs.writeFileSync(path.join(dir, 'sync.json'), '{"pairs": {')
    });
    try {
      const health = await request(ctx.port, 'GET', '/api/healthz');
      expect(health.status).toBe(200);
      const status = await request(ctx.port, 'POST', '/api/status', {
        pairId: PAIR_ID, deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(status.status).toBe(410);
      const create = await request(ctx.port, 'POST', '/api/pair/create', {
        pairId: PAIR_ID, lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'Mac Mini'
      }, auth(SECRET_A));
      expect(create.status).toBe(201);
    } finally {
      await ctx.close();
    }
  });

  test('normalizes malformed stored pair and piece rows without failing requests', async () => {
    const linkedId = '22223333444455556666777788889999';
    const ctx = await startServer({
      prepare: (dir) => {
        const file = path.join(dir, 'sync.json');
        const store = new SyncStore({ file, now: () => 0, pairTtlMs: 1000000, linkTtlMs: 1000000 });
        store.createPair({ pairId: linkedId, lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'A', deviceSecret: SECRET_A });
        store.claimPair({ lookupId: LOOKUP_ID, verifier: VERIFIER, deviceId: DEVICE_B, deviceName: 'B', deviceSecret: SECRET_B });
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        data.pairs['11112222333344445555666677778888'] = { devices: 'bad', pieces: [] };
        data.pairs['33334444555566667777888899990000'] = { devices: [{}], pieces: 'bad' };
        data.pairs[linkedId].lastEntryNumber = 2;
        data.pairs[linkedId].pieces = [
          null,
          { number: 'x', deviceId: DEVICE_A, data: 'bad' },
          { number: 1, deviceId: DEVICE_A, data: 'good' },
          { number: 2, deviceId: DEVICE_A, data: 123 }
        ];
        fs.writeFileSync(file, JSON.stringify(data));
      }
    });
    try {
      const badPair = await request(ctx.port, 'POST', '/api/status', {
        pairId: '11112222333344445555666677778888', deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(badPair.status).toBe(410);
      const status = await request(ctx.port, 'POST', '/api/status', {
        pairId: linkedId, deviceId: DEVICE_B
      }, auth(SECRET_B));
      expect(status.status).toBe(200);
      const pull = await request(ctx.port, 'POST', '/api/entries/pull', {
        pairId: linkedId, deviceId: DEVICE_B, since: 0
      }, auth(SECRET_B));
      expect(pull.status).toBe(200);
      expect(pull.json.entries.map((e) => e.data)).toEqual(['good']);
    } finally {
      await ctx.close();
    }
  });

  test('bounds page size and entry batch size', async () => {
    const ctx = await startServer();
    try {
      await createAndClaim(ctx);
      const tooMany = Array.from({ length: 501 }, (_, i) => `piece-${i}`);
      const rejected = await request(ctx.port, 'POST', '/api/entries', {
        pairId: PAIR_ID, deviceId: DEVICE_A, entries: tooMany
      }, auth(SECRET_A));
      expect(rejected.status).toBe(400);
      const empty = await request(ctx.port, 'POST', '/api/entries', {
        pairId: PAIR_ID, deviceId: DEVICE_A, entries: []
      }, auth(SECRET_A));
      expect(empty.status).toBe(400);
      const notStrings = await request(ctx.port, 'POST', '/api/entries', {
        pairId: PAIR_ID, deviceId: DEVICE_A, entries: [123]
      }, auth(SECRET_A));
      expect(notStrings.status).toBe(400);

      for (let batch = 0; batch < 2; batch++) {
        const entries = Array.from({ length: 300 }, (_, i) => `piece-${batch * 300 + i}`);
        const push = await request(ctx.port, 'POST', '/api/entries', {
          pairId: PAIR_ID, deviceId: DEVICE_A, entries
        }, auth(SECRET_A));
        expect(push.status).toBe(200);
      }
      const page = await request(ctx.port, 'POST', '/api/entries/pull', {
        pairId: PAIR_ID, deviceId: DEVICE_B, since: 0, limit: 10000
      }, auth(SECRET_B));
      expect(page.status).toBe(200);
      expect(page.json.entries).toHaveLength(500);
      expect(page.json.hasMore).toBe(true);
      expect(page.json.lastEntryNumber).toBe(600);
      const last = page.json.entries[page.json.entries.length - 1].number;
      const rest = await request(ctx.port, 'POST', '/api/entries/pull', {
        pairId: PAIR_ID, deviceId: DEVICE_B, since: last, limit: 500
      }, auth(SECRET_B));
      expect(rest.json.entries).toHaveLength(100);
      expect(rest.json.hasMore).toBe(false);
      expect(rest.json.entries[rest.json.entries.length - 1].number).toBe(600);
    } finally {
      await ctx.close();
    }
  });

  test('rejects a request body over the configured limit', async () => {
    const ctx = await startServer({ maxBodyBytes: 1024 });
    try {
      const create = await request(ctx.port, 'POST', '/api/pair/create', {
        pairId: PAIR_ID, lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'Mac Mini'
      }, auth(SECRET_A));
      expect(create.status).toBe(201);
      const claim = await request(ctx.port, 'POST', '/api/pair/claim', {
        lookupId: LOOKUP_ID, verifier: VERIFIER, deviceId: DEVICE_B, deviceName: 'MacBook'
      }, auth(SECRET_B));
      expect(claim.status).toBe(200);
      const tooBig = await request(ctx.port, 'POST', '/api/entries', {
        pairId: PAIR_ID, deviceId: DEVICE_A, entries: ['x'.repeat(4000)]
      }, auth(SECRET_A));
      expect(tooBig.status).toBe(413);
    } finally {
      await ctx.close();
    }
  });

  test('returns plain errors for malformed bodies, paths and methods', async () => {
    const ctx = await startServer();
    try {
      await createAndClaim(ctx);
      const raw = await new Promise((resolve, reject) => {
        const req = http.request({
          host: '127.0.0.1', port: ctx.port, method: 'POST', path: '/api/entries',
          headers: { 'Content-Type': 'application/json', 'Content-Length': 7 }
        }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('error', reject);
        req.write('{not js');
        req.end();
      });
      expect(raw.status).toBe(400);

      const arrayBody = await request(ctx.port, 'POST', '/api/entries', [], auth(SECRET_A));
      expect(arrayBody.status).toBe(400);

      const badPairId = await request(ctx.port, 'POST', '/api/status', {
        pairId: 'not-a-pair', deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(badPairId.status).toBe(400);

      const badDevice = await request(ctx.port, 'POST', '/api/status', {
        pairId: PAIR_ID, deviceId: 'x'
      }, auth(SECRET_A));
      expect(badDevice.status).toBe(400);

      const missingDevice = await request(ctx.port, 'POST', '/api/entries/pull', {
        pairId: PAIR_ID, since: 0
      }, auth(SECRET_A));
      expect(missingDevice.status).toBe(400);

      const badMethod = await request(ctx.port, 'GET', '/api/status');
      expect(badMethod.status).toBe(404);
      expect(badMethod.json.error).toBe('not_found');

      const oldPath = await request(ctx.port, 'GET', `/api/pair/${PAIR_ID}/status?deviceId=${DEVICE_A}`);
      expect(oldPath.status).toBe(404);
      expect(oldPath.json.error).toBe('not_found');
    } finally {
      await ctx.close();
    }
  });

  test('rejects a third computer and a repeated claim by the same computer', async () => {
    const ctx = await startServer();
    try {
      const create = await request(ctx.port, 'POST', '/api/pair/create', {
        pairId: PAIR_ID, lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'Mac Mini'
      }, auth(SECRET_A));
      expect(create.status).toBe(201);
      const ownClaim = await request(ctx.port, 'POST', '/api/pair/claim', {
        lookupId: LOOKUP_ID, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'Mac Mini'
      }, auth(SECRET_A));
      expect(ownClaim.status).toBe(404);
      const claim = await request(ctx.port, 'POST', '/api/pair/claim', {
        lookupId: LOOKUP_ID, verifier: VERIFIER, deviceId: DEVICE_B, deviceName: 'MacBook'
      }, auth(SECRET_B));
      expect(claim.status).toBe(200);
      const third = await request(ctx.port, 'POST', '/api/pair/claim', {
        lookupId: LOOKUP_ID, verifier: VERIFIER, deviceId: DEVICE_C, deviceName: 'Third'
      }, auth(SECRET_C));
      expect(third.status).toBe(404);
      expect(third.json.error).toBe('invalid_code');
      const status = await request(ctx.port, 'POST', '/api/status', {
        pairId: PAIR_ID, deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(status.json.devices).toHaveLength(2);
      const duplicateCreate = await request(ctx.port, 'POST', '/api/pair/create', {
        pairId: PAIR_ID, lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'Mac Mini'
      }, auth(SECRET_A));
      expect(duplicateCreate.status).toBe(409);
    } finally {
      await ctx.close();
    }
  });

  test('drops pieces only up to the confirmed number and handles repeated unlink', async () => {
    const ctx = await startServer();
    try {
      await createAndClaim(ctx);
      const push = await request(ctx.port, 'POST', '/api/entries', {
        pairId: PAIR_ID, deviceId: DEVICE_A, entries: ['one', 'two', 'three']
      }, auth(SECRET_A));
      expect(push.json.numbers).toEqual([1, 2, 3]);
      const confirmFirst = await request(ctx.port, 'POST', '/api/confirm', {
        pairId: PAIR_ID, deviceId: DEVICE_B, upTo: 1
      }, auth(SECRET_B));
      expect(confirmFirst.json.dropped).toBe(1);
      const negative = await request(ctx.port, 'POST', '/api/confirm', {
        pairId: PAIR_ID, deviceId: DEVICE_B, upTo: -5
      }, auth(SECRET_B));
      expect(negative.json.dropped).toBe(0);
      const remaining = await request(ctx.port, 'POST', '/api/entries/pull', {
        pairId: PAIR_ID, deviceId: DEVICE_B, since: 0
      }, auth(SECRET_B));
      expect(remaining.json.entries.map((e) => e.number)).toEqual([2, 3]);
      const confirmRest = await request(ctx.port, 'POST', '/api/confirm', {
        pairId: PAIR_ID, deviceId: DEVICE_B, upTo: 999
      }, auth(SECRET_B));
      expect(confirmRest.json.dropped).toBe(2);

      const firstUnlink = await request(ctx.port, 'POST', '/api/unlink', {
        pairId: PAIR_ID, deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(firstUnlink.status).toBe(200);
      const secondUnlink = await request(ctx.port, 'POST', '/api/unlink', {
        pairId: PAIR_ID, deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(secondUnlink.status).toBe(410);
      expect(secondUnlink.json.error).toBe('pair_gone');
    } finally {
      await ctx.close();
    }
  });
});
