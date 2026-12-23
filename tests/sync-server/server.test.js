'use strict';

const fs = require('fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createSyncServer } = require('../../SyncServer/server');
const { loadConfig } = require('../../SyncServer/lib/config');
const { SyncStore } = require('../../SyncServer/lib/store');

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-sync-server-test-'));
  let clock = options.now || 1000000;
  const baseConfig = loadConfig({ DATA_DIR: dir, CLEANUP_INTERVAL_MS: '0' });
  const config = {
    ...baseConfig,
    pairTtlMs: options.pairTtlMs || 60 * 60 * 1000,
    linkTtlMs: options.linkTtlMs || 10 * 60 * 1000,
    cleanupIntervalMs: 0
  };
  const server = createSyncServer({ config, now: () => clock, logger: { log() {}, error() {} } });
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
const LOOKUP_ID = 'a'.repeat(64);
const VERIFIER_SALT = 'b'.repeat(32);
const VERIFIER = 'c'.repeat(64);

function auth(secret) {
  return { 'X-Sync-Device-Secret': secret };
}

async function createAndClaim(ctx, pairId = 'abcdef0123456789abcdef0123456789') {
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

describe('SyncServer', () => {
  test('answers health checks and validates bad requests', async () => {
    const ctx = await startServer();
    try {
      const health = await request(ctx.port, 'GET', '/api/healthz');
      expect(health.status).toBe(200);
      expect(health.json).toEqual({ ok: true });

      // No API route lives at the bare root.
      const oldHealth = await request(ctx.port, 'GET', '/healthz');
      expect(oldHealth.status).toBe(404);
      const bareCreate = await request(ctx.port, 'POST', '/pair/create', { pairId: 'nope' });
      expect(bareCreate.status).toBe(404);

      const bad = await request(ctx.port, 'POST', '/api/pair/create', { pairId: 'nope' });
      expect(bad.status).toBe(400);

      const missingSecret = await request(ctx.port, 'POST', '/api/pair/create', {
        pairId: 'abcdef0123456789abcdef0123456789',
        lookupId: LOOKUP_ID,
        verifierSalt: VERIFIER_SALT,
        verifier: VERIFIER,
        deviceId: DEVICE_A,
        deviceName: 'Mac Mini'
      });
      expect(missingSecret.status).toBe(400);

      const missing = await request(ctx.port, 'POST', '/api/status', {
        pairId: 'abcdef0123456789abcdef0123456789',
        deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(missing.status).toBe(410);
      expect(missing.json.error).toBe('pair_gone');
    } finally {
      await ctx.close();
    }
  });

  test('serves the static front page at the root without forms or scripts', async () => {
    const ctx = await startServer();
    try {
      const page = await request(ctx.port, 'GET', '/');
      expect(page.status).toBe(200);
      expect(page.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(page.headers['content-security-policy']).toContain("script-src 'none'");
      expect(page.headers['content-security-policy']).toContain("form-action 'none'");
      expect(page.text).toContain('Napture Sync');
      expect(page.text).toContain('Encrypted on your computers');
      expect(page.text).toContain('How to link two computers');
      expect(page.text).toContain('https://napture.xyz');
      expect(page.text).not.toContain('<form');
      expect(page.text).not.toContain('<script');

      const css = await request(ctx.port, 'GET', '/styles.css');
      expect(css.status).toBe(200);
      expect(css.headers['content-type']).toBe('text/css; charset=utf-8');

      const head = await request(ctx.port, 'HEAD', '/');
      expect(head.status).toBe(200);
      expect(head.text).toBe('');
    } finally {
      await ctx.close();
    }
  });

  test('creates a pair, waits for claim, then stores only encrypted piece strings', async () => {
    const ctx = await startServer();
    try {
      const pairId = await createAndClaim(ctx);
      const statusA = await request(ctx.port, 'POST', '/api/status', {
        pairId, deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(statusA.status).toBe(200);
      expect(statusA.json.linked).toBe(true);
      expect(statusA.json.devices.map((d) => d.name)).toEqual(['Mac Mini', 'MacBook']);

      const wrongClaim = await request(ctx.port, 'POST', '/api/pair/claim', {
        lookupId: 'd'.repeat(64), verifier: 'e'.repeat(64), deviceId: 'device-cccccccc', deviceName: 'Other'
      }, auth('secret-c-0123456789abcdef'));
      expect(wrongClaim.status).toBe(404);

      const push = await request(ctx.port, 'POST', '/api/entries', {
        pairId,
        deviceId: DEVICE_A,
        entries: ['opaque-encrypted-1', 'opaque-encrypted-2']
      }, auth(SECRET_A));
      expect(push.status).toBe(200);
      expect(push.json.numbers).toEqual([1, 2]);

      const own = await request(ctx.port, 'POST', '/api/entries/pull', {
        pairId, deviceId: DEVICE_A, since: 0
      }, auth(SECRET_A));
      expect(own.json.entries).toEqual([]);

      const other = await request(ctx.port, 'POST', '/api/entries/pull', {
        pairId, deviceId: DEVICE_B, since: 0
      }, auth(SECRET_B));
      expect(other.json.entries.map((e) => e.number)).toEqual([1, 2]);
      expect(other.json.entries.map((e) => e.data)).toEqual(['opaque-encrypted-1', 'opaque-encrypted-2']);

      // The other computer confirms: both computers now have these pieces, so they are dropped.
      const confirm = await request(ctx.port, 'POST', '/api/confirm', {
        pairId, deviceId: DEVICE_B, upTo: 2
      }, auth(SECRET_B));
      expect(confirm.json.dropped).toBe(2);

      const after = await request(ctx.port, 'POST', '/api/entries/pull', {
        pairId, deviceId: DEVICE_B, since: 0
      }, auth(SECRET_B));
      expect(after.json.entries).toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test('rejects a missing or wrong device secret for a paired device', async () => {
    const ctx = await startServer();
    try {
      const pairId = await createAndClaim(ctx);
      const noSecret = await request(ctx.port, 'POST', '/api/status', {
        pairId, deviceId: DEVICE_A
      });
      expect(noSecret.status).toBe(401);
      expect(noSecret.json.error).toBe('unauthorized');

      const wrongSecret = await request(ctx.port, 'POST', '/api/status', {
        pairId, deviceId: DEVICE_A
      }, auth(SECRET_B));
      expect(wrongSecret.status).toBe(401);
      expect(wrongSecret.json.error).toBe('unauthorized');

      const wrongPush = await request(ctx.port, 'POST', '/api/entries', {
        pairId, deviceId: DEVICE_A, entries: ['piece']
      }, auth('secret-x-0123456789abcdef'));
      expect(wrongPush.status).toBe(401);

      const wrongUnlink = await request(ctx.port, 'POST', '/api/unlink', {
        pairId, deviceId: DEVICE_A
      }, auth(SECRET_B));
      expect(wrongUnlink.status).toBe(401);
      expect(ctx.server.store.data.pairs[pairId]).toBeDefined();
    } finally {
      await ctx.close();
    }
  });

  test('rejects old path based device calls', async () => {
    const ctx = await startServer();
    try {
      const pairId = await createAndClaim(ctx);
      const oldStatus = await request(
        ctx.port,
        'GET',
        `/api/pair/${pairId}/status?deviceId=${DEVICE_A}`,
        undefined,
        auth(SECRET_A)
      );
      expect(oldStatus.status).toBe(404);
      expect(oldStatus.json.error).toBe('not_found');

      const oldPush = await request(
        ctx.port,
        'POST',
        `/api/pair/${pairId}/entries`,
        { deviceId: DEVICE_A, entries: ['piece'] },
        auth(SECRET_A)
      );
      expect(oldPush.status).toBe(404);
      expect(oldPush.json.error).toBe('not_found');

      const oldPull = await request(
        ctx.port,
        'GET',
        `/api/pair/${pairId}/entries?deviceId=${DEVICE_A}&since=0`,
        undefined,
        auth(SECRET_A)
      );
      expect(oldPull.status).toBe(404);
    } finally {
      await ctx.close();
    }
  });

  test('keeps a piece until the other computer confirms, not just the author', async () => {
    const ctx = await startServer();
    try {
      const pairId = await createAndClaim(ctx);
      await request(ctx.port, 'POST', '/api/entries', {
        pairId, deviceId: DEVICE_A, entries: ['piece-from-a']
      }, auth(SECRET_A));
      // Device A confirms its own upTo: the piece is still waiting for B.
      const confirmA = await request(ctx.port, 'POST', '/api/confirm', {
        pairId, deviceId: DEVICE_A, upTo: 1
      }, auth(SECRET_A));
      expect(confirmA.json.dropped).toBe(0);
      const waiting = await request(ctx.port, 'POST', '/api/entries/pull', {
        pairId, deviceId: DEVICE_B, since: 0
      }, auth(SECRET_B));
      expect(waiting.json.entries).toHaveLength(1);

      const confirmB = await request(ctx.port, 'POST', '/api/confirm', {
        pairId, deviceId: DEVICE_B, upTo: 1
      }, auth(SECRET_B));
      expect(confirmB.json.dropped).toBe(1);
    } finally {
      await ctx.close();
    }
  });

  test('expires an idle pair after the TTL, deletes its pieces, and resets the clock on sync', async () => {
    const ctx = await startServer({ pairTtlMs: 1000 });
    try {
      const pairId = await createAndClaim(ctx);
      await request(ctx.port, 'POST', '/api/entries', {
        pairId, deviceId: DEVICE_A, entries: ['piece-1']
      }, auth(SECRET_A));
      // Sync resets the clock.
      ctx.advance(700);
      const pull = await request(ctx.port, 'POST', '/api/entries/pull', {
        pairId, deviceId: DEVICE_B, since: 0
      }, auth(SECRET_B));
      expect(pull.status).toBe(200);
      ctx.advance(700);
      const status = await request(ctx.port, 'POST', '/api/status', {
        pairId, deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(status.status).toBe(200);

      // Now idle past the TTL.
      ctx.advance(1200);
      const removed = ctx.server.cleanup();
      expect(removed).toBe(1);
      const gone = await request(ctx.port, 'POST', '/api/status', {
        pairId, deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(gone.status).toBe(410);
      expect(gone.json.error).toBe('pair_gone');

      const stored = fs.existsSync(ctx.file) ? fs.readFileSync(ctx.file, 'utf8') : '{"pairs":{}}';
      expect(JSON.parse(stored).pairs[pairId]).toBeUndefined();
    } finally {
      await ctx.close();
    }
  });

  test('unlink removes the pair and refuses the other computer', async () => {
    const ctx = await startServer();
    try {
      const pairId = await createAndClaim(ctx);
      const unlink = await request(ctx.port, 'POST', '/api/unlink', {
        pairId, deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(unlink.status).toBe(200);
      const other = await request(ctx.port, 'POST', '/api/entries/pull', {
        pairId, deviceId: DEVICE_B, since: 0
      }, auth(SECRET_B));
      expect(other.status).toBe(410);
      expect(other.json.error).toBe('pair_gone');
    } finally {
      await ctx.close();
    }
  });

  test('pending link codes expire after the link TTL', async () => {
    const ctx = await startServer({ linkTtlMs: 500 });
    try {
      const pairId = '11112222333344445555666677778888';
      const create = await request(ctx.port, 'POST', '/api/pair/create', {
        pairId, lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'Mac Mini'
      }, auth(SECRET_A));
      expect(create.status).toBe(201);
      ctx.advance(600);
      const claim = await request(ctx.port, 'POST', '/api/pair/claim', {
        lookupId: LOOKUP_ID, verifier: VERIFIER, deviceId: DEVICE_B, deviceName: 'MacBook'
      }, auth(SECRET_B));
      expect(claim.status).toBe(404);
      expect(ctx.server.store.data.pairs[pairId]).toBeUndefined();
    } finally {
      await ctx.close();
    }
  });

  test('accepts numbered entries in order and reports the current number on a gap', async () => {
    const ctx = await startServer();
    try {
      const pairId = await createAndClaim(ctx);
      const push = await request(ctx.port, 'POST', '/api/entries', {
        pairId, deviceId: DEVICE_A,
        entries: [
          { number: 1, data: 'piece-1' },
          { number: 2, data: 'piece-2' }
        ]
      }, auth(SECRET_A));
      expect(push.status).toBe(200);
      expect(push.json.numbers).toEqual([1, 2]);

      const gap = await request(ctx.port, 'POST', '/api/entries', {
        pairId, deviceId: DEVICE_A,
        entries: [{ number: 4, data: 'piece-4' }]
      }, auth(SECRET_A));
      expect(gap.status).toBe(409);
      expect(gap.json.error).toBe('number_conflict');
      expect(gap.json.lastEntryNumber).toBe(2);

      const stored = ctx.server.store.data.pairs[pairId];
      expect(stored.pieces.map((piece) => piece.data)).toEqual(['piece-1', 'piece-2']);
    } finally {
      await ctx.close();
    }
  });

  test('SyncStore keeps a salted verifier while pending, requires device secrets, and stores only verifiers', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-sync-store-test-'));
    try {
      const file = path.join(dir, 'sync.json');
      const store = new SyncStore({ file, now: () => 1000, pairTtlMs: 10000 });
      expect(() => store.createPair({
        pairId: 'pair-missing-secret', lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'A'
      })).toThrow(/Device secret/);
      store.createPair({ pairId: 'pair-1', lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'A', deviceSecret: SECRET_A });
      const pending = JSON.parse(fs.readFileSync(file, 'utf8')).pairs['pair-1'];
      expect(pending.lookupId).toBe(LOOKUP_ID);
      expect(pending.verifierSalt).toBe(VERIFIER_SALT);
      expect(pending.verifier).toBe(VERIFIER);
      expect(pending.codeHash).toBeUndefined();
      expect(JSON.stringify(pending)).not.toMatch(/key/i);
      expect(JSON.stringify(pending)).not.toContain(SECRET_A);
      expect(pending.devices[0].secretSalt).toBeTruthy();
      expect(pending.devices[0].secretHash).toBeTruthy();

      // A wrong verifier for the same lookup leaves the link waiting.
      expect(store.claimPair({ lookupId: LOOKUP_ID, verifier: 'f'.repeat(64), deviceId: DEVICE_B, deviceName: 'B', deviceSecret: SECRET_B })).toBeNull();
      store.claimPair({ lookupId: LOOKUP_ID, verifier: VERIFIER, deviceId: DEVICE_B, deviceName: 'B', deviceSecret: SECRET_B });
      store.addEntries('pair-1', DEVICE_A, ['cipher-only']);

      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      const savedText = JSON.stringify(saved);
      const pair = saved.pairs['pair-1'];
      expect(Object.keys(pair)).toEqual(expect.arrayContaining(['pairId', 'devices', 'lastEntryNumber', 'lastUsedAt', 'pieces']));
      expect(pair.lookupId).toBeNull();
      expect(pair.verifierSalt).toBeNull();
      expect(pair.verifier).toBeNull();
      expect(pair.pieces[0].data).toBe('cipher-only');
      expect(savedText).not.toContain(SECRET_A);
      expect(savedText).not.toContain(SECRET_B);
      for (const device of pair.devices) {
        expect(typeof device.secretSalt).toBe('string');
        expect(typeof device.secretHash).toBe('string');
        expect(device.secretHash).not.toBe(SECRET_A);
        expect(device.secretHash).not.toBe(SECRET_B);
      }
      expect(JSON.stringify(pair)).not.toMatch(/key/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('SyncStore drops waiting pairs from the older format on load', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-sync-store-legacy-'));
    try {
      const file = path.join(dir, 'sync.json');
      fs.writeFileSync(file, JSON.stringify({ pairs: {
        old: { pairId: 'old', devices: [{ id: DEVICE_A, name: 'A' }], codeHash: 'a'.repeat(64), createdAt: 1000, lastUsedAt: 1000 }
      } }));
      const store = new SyncStore({ file, now: () => 1000, pairTtlMs: 10000 });
      expect(store.data.pairs.old).toBeUndefined();
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).pairs.old).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('rejects the older pairing fields and wrong verifiers', async () => {
    const ctx = await startServer();
    try {
      const oldBody = await request(ctx.port, 'POST', '/api/pair/create', {
        pairId: 'abcdef0123456789abcdef0123456789', codeHash: 'a'.repeat(64), deviceId: DEVICE_A, deviceName: 'Mac Mini'
      }, auth(SECRET_A));
      expect(oldBody.status).toBe(400);

      const pairId = 'abcdef0123456789abcdef0123456789';
      const create = await request(ctx.port, 'POST', '/api/pair/create', {
        pairId, lookupId: LOOKUP_ID, verifierSalt: VERIFIER_SALT, verifier: VERIFIER, deviceId: DEVICE_A, deviceName: 'Mac Mini'
      }, auth(SECRET_A));
      expect(create.status).toBe(201);
      const wrong = await request(ctx.port, 'POST', '/api/pair/claim', {
        lookupId: LOOKUP_ID, verifier: 'f'.repeat(64), deviceId: DEVICE_B, deviceName: 'MacBook'
      }, auth(SECRET_B));
      expect(wrong.status).toBe(404);
      const waiting = await request(ctx.port, 'POST', '/api/status', {
        pairId, deviceId: DEVICE_A
      }, auth(SECRET_A));
      expect(waiting.status).toBe(200);
      expect(waiting.json.linked).toBe(false);
    } finally {
      await ctx.close();
    }
  });
});
