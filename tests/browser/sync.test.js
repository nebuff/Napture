'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const syncCrypto = require('../../napture/db/sync-crypto');
const {
  createSyncEngine,
  sanitizeBookmarksTree,
  deduplicateBookmarksTree,
  isProtectedSettingKey
} = require('../../napture/db/sync-engine');
const { SyncStore } = require('../../SyncServer/lib/store');

function makeFakeServer(options = {}) {
  let clock = options.now || 1000000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-sync-test-'));
  const file = path.join(dir, 'sync.json');
  const store = new SyncStore({
    file,
    now: () => clock,
    pairTtlMs: options.pairTtlMs || 60 * 60 * 1000,
    linkTtlMs: options.linkTtlMs || 10 * 60 * 1000
  });
  const requests = [];
  const maxBodyBytes = options.maxBodyBytes || 8 * 1024 * 1024;
  let intercept = null;
  const server = {
    file,
    store,
    requests,
    fault: null,
    advance(ms) { clock += ms; },
    now() { return clock; },
    cleanup() { fs.rmSync(dir, { recursive: true, force: true }); }
  };

  function jsonResponse(status, body) {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body)
    };
  }

  function headerSecret(headers) {
    return headers['X-Sync-Device-Secret'] || headers['x-sync-device-secret'] || '';
  }

  function authenticate(body, headers) {
    const pairId = typeof body.pairId === 'string' ? body.pairId.toLowerCase() : '';
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId : '';
    if (!pairId || !deviceId) return { res: jsonResponse(400, { error: 'bad_request' }) };
    const secret = headerSecret(headers);
    if (!secret) return { res: jsonResponse(401, { error: 'unauthorized' }) };
    const auth = store.authenticateDevice(pairId, deviceId, secret);
    if (auth.gone) return { res: jsonResponse(410, { error: 'pair_gone' }) };
    if (!auth.pair) return { res: jsonResponse(401, { error: 'unauthorized' }) };
    return { pairId, deviceId };
  }

  async function handle(url, init, method, body, headers) {
    const pathname = new URL(String(url)).pathname;
    if (init.body && Buffer.byteLength(String(init.body), 'utf8') > maxBodyBytes) {
      return jsonResponse(413, { error: 'Body too large' });
    }

    if (pathname === '/api/healthz' && method === 'GET') {
      return jsonResponse(200, { ok: true });
    }
    if (pathname === '/api/pair/create' && method === 'POST') {
      const secret = headerSecret(headers);
      if (!secret) return jsonResponse(400, { error: 'bad_request' });
      try {
        store.createPair({ ...body, deviceSecret: secret });
      } catch (e) {
        return jsonResponse(409, { error: 'pair_exists' });
      }
      return jsonResponse(201, { pairId: body.pairId, expiresAt: clock + store.linkTtlMs });
    }
    if (pathname === '/api/pair/claim' && method === 'POST') {
      const secret = headerSecret(headers);
      if (!secret) return jsonResponse(400, { error: 'bad_request' });
      const pair = store.claimPair({ ...body, deviceSecret: secret });
      if (!pair) return jsonResponse(404, { error: 'invalid_code' });
      return jsonResponse(200, {
        pairId: pair.pairId,
        devices: pair.devices.map((device) => ({ id: device.id, name: device.name }))
      });
    }
    if (pathname === '/api/status' && method === 'POST') {
      const auth = authenticate(body, headers);
      if (auth.res) return auth.res;
      const status = store.getPairStatus(auth.pairId, auth.deviceId);
      return status ? jsonResponse(200, status) : jsonResponse(410, { error: 'pair_gone' });
    }
    if (pathname === '/api/entries' && method === 'POST') {
      const auth = authenticate(body, headers);
      if (auth.res) return auth.res;
      if (!Array.isArray(body.entries) || body.entries.length === 0 || body.entries.length > 500) {
        return jsonResponse(400, { error: 'bad_request' });
      }
      const result = store.addEntries(auth.pairId, auth.deviceId, body.entries);
      if (!result) return jsonResponse(410, { error: 'pair_gone' });
      if (result.error) {
        const payload = { error: result.error };
        if (typeof result.lastEntryNumber === 'number') payload.lastEntryNumber = result.lastEntryNumber;
        return jsonResponse(result.error === 'BAD_REQUEST' ? 400 : 409, payload);
      }
      return jsonResponse(200, result);
    }
    if (pathname === '/api/entries/pull' && method === 'POST') {
      const auth = authenticate(body, headers);
      if (auth.res) return auth.res;
      const since = Number.parseInt(body.since || '0', 10);
      const rawLimit = Number.parseInt(body.limit || '0', 10);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 0;
      const result = store.getEntries(auth.pairId, auth.deviceId, Number.isFinite(since) ? since : 0, limit);
      if (!result) return jsonResponse(410, { error: 'pair_gone' });
      if (result.error) return jsonResponse(409, { error: result.error });
      return jsonResponse(200, result);
    }
    if (pathname === '/api/confirm' && method === 'POST') {
      const auth = authenticate(body, headers);
      if (auth.res) return auth.res;
      const result = store.confirm(auth.pairId, auth.deviceId, Number.parseInt(body.upTo, 10));
      if (!result) return jsonResponse(410, { error: 'pair_gone' });
      if (result.error) return jsonResponse(409, { error: result.error });
      return jsonResponse(200, result);
    }
    if (pathname === '/api/unlink' && method === 'POST') {
      const auth = authenticate(body, headers);
      if (auth.res) return auth.res;
      const ok = store.unlink(auth.pairId, auth.deviceId);
      return ok ? jsonResponse(200, { ok: true }) : jsonResponse(410, { error: 'pair_gone' });
    }
    return jsonResponse(404, { error: 'not_found' });
  }

  async function fetchImpl(url, init = {}) {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : {};
    const headers = init.headers || {};
    const pathname = new URL(String(url)).pathname;
    const record = { url: String(url), method, body, headers, bodySize: init.body ? Buffer.byteLength(String(init.body), 'utf8') : 0 };
    requests.push(record);
    if (typeof server.fault === 'function') {
      const faultResult = server.fault({ url: String(url), method, body, headers, pathname });
      if (faultResult) return faultResult;
    }
    const run = () => handle(url, init, method, body, headers);
    if (intercept) {
      const result = await intercept({
        url: String(url),
        method,
        body,
        headers,
        signal: init.signal,
        pathname,
        query: new URL(String(url)).searchParams,
        record
      }, run);
      if (result !== undefined) return result;
    }
    return run();
  }

  server.fetch = fetchImpl;
  server.jsonResponse = jsonResponse;
  server.setIntercept = (fn) => { intercept = fn; };
  return server;
}

function makeClient(server, name) {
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
    fetch: server.fetch,
    now: () => server.now(),
    notify: () => {}
  };
  const engine = createSyncEngine(deps);
  return {
    engine,
    settings,
    deps,
    name,
    getHistory: () => history,
    setHistory: (rows) => { history = rows; },
    getExtensions: () => extensions,
    setExtensions: (list) => { extensions = list; },
    setDeviceName: (deviceName) => settings.sync_device_name = deviceName
  };
}

async function linkPair(a, b, server) {
  const created = await a.engine.createLinkCode('Computer A');
  const joined = await b.engine.joinLinkCode(created.code, 'Computer B');
  const checked = await a.engine.checkLink();
  return { code: created.code, joined, checked };
}

async function firstSync(a, b, server) {
  await linkPair(a, b, server);
  a.engine.chooseFirstSync('this');
  await a.engine.syncNow();
  b.engine.chooseFirstSync('other');
  await b.engine.syncNow();
}

describe('Napture Sync link code format', () => {
  test('generates a long grouped code with a valid check character', () => {
    const code = syncCrypto.generateLinkCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(?:-[0-9A-HJKMNP-TV-Z]{5}){4}$/);
    expect(syncCrypto.normalizeLinkCode(code)).toBe(code);
    expect(syncCrypto.isValidLinkCode(code)).toBe(true);
    const clean = code.replace(/-/g, '');
    expect(clean).toHaveLength(syncCrypto.CODE_LENGTH);
    for (const ch of clean) expect(syncCrypto.CODE_ALPHABET).toContain(ch);
    expect(syncCrypto.computeCheckChar(clean.slice(0, -1))).toBe(clean.slice(-1));
  });

  test('rejects bad check characters, wrong lengths and unknown symbols', () => {
    const code = syncCrypto.generateLinkCode();
    const clean = code.replace(/-/g, '');
    const last = clean.slice(-1);
    const next = syncCrypto.CODE_ALPHABET[(syncCrypto.CODE_ALPHABET.indexOf(last) + 1) % syncCrypto.CODE_ALPHABET.length];
    expect(syncCrypto.normalizeLinkCode(syncCrypto.formatLinkCode(clean.slice(0, -1) + next))).toBe('');
    expect(syncCrypto.normalizeLinkCode(code.slice(0, -1))).toBe('');
    expect(syncCrypto.normalizeLinkCode(syncCrypto.formatLinkCode(clean.slice(0, -1) + 'U'))).toBe('');
    expect(syncCrypto.normalizeLinkCode(syncCrypto.formatLinkCode('A'.repeat(syncCrypto.CODE_LENGTH)))).toBe('');
    expect(syncCrypto.normalizeLinkCode('')).toBe('');
    expect(syncCrypto.normalizeLinkCode('ABCD-EFGH')).toBe('');
  });

  test('reads look-alike characters as their alphabet values', () => {
    const data = syncCrypto.CODE_ALPHABET.slice(0, syncCrypto.CODE_DATA_LENGTH);
    const check = syncCrypto.computeCheckChar(data);
    const canonical = syncCrypto.formatLinkCode(data + check);
    const lookalike = data.replace(/0/g, 'O').replace(/1/g, 'l').toLowerCase() + check.toLowerCase();
    expect(syncCrypto.normalizeLinkCode(lookalike)).toBe(canonical);
    expect(syncCrypto.normalizeLinkCode(canonical.replace(/-/g, ' '))).toBe(canonical);
  });

  test('previous short codes are recognized for the migration message', () => {
    expect(syncCrypto.looksLikePreviousLinkCode('ABCD-EFGH')).toBe(true);
    expect(syncCrypto.looksLikePreviousLinkCode(syncCrypto.generateLinkCode())).toBe(false);
  });
});

describe('Napture Sync client encryption', () => {
  test('derives the same key on both computers from code and pair id, without sending it', () => {
    const code = syncCrypto.generateLinkCode();
    expect(syncCrypto.normalizeLinkCode(code)).toBe(code);
    const keyA = syncCrypto.deriveKey(code, 'pair-123');
    const keyB = syncCrypto.deriveKey(code.toLowerCase().replace(/-/g, ' '), 'pair-123');
    const otherPair = syncCrypto.deriveKey(code, 'pair-456');
    expect(keyA).toBe(keyB);
    expect(keyA).not.toBe(otherPair);
    expect(keyA).toMatch(/^[a-f0-9]{64}$/);
    const pairing = syncCrypto.derivePairingValues(code);
    expect(pairing.lookupId).toMatch(/^[a-f0-9]{64}$/);
    expect(pairing.salt).toMatch(/^[a-f0-9]{32}$/);
    expect(pairing.verifier).toMatch(/^[a-f0-9]{64}$/);
    expect(pairing.lookupId).not.toBe(keyA);
    expect(pairing.verifier).not.toBe(keyA);
  });

  test('a different valid code gives different pairing values and key', () => {
    const code = syncCrypto.generateLinkCode();
    let other = syncCrypto.generateLinkCode();
    while (other === code) other = syncCrypto.generateLinkCode();
    const a = syncCrypto.derivePairingValues(code);
    const b = syncCrypto.derivePairingValues(other);
    expect(a.lookupId).not.toBe(b.lookupId);
    expect(a.verifier).not.toBe(b.verifier);
    expect(syncCrypto.deriveKey(code, 'pair-1')).not.toBe(syncCrypto.deriveKey(other, 'pair-1'));
  });

  test('encrypts entries so plaintext and the key are not visible in the wire string', () => {
    const code = syncCrypto.generateLinkCode();
    const key = syncCrypto.deriveKey(code, 'pair-abc');
    const entry = {
      kind: 'bookmarks',
      itemId: 'b-1',
      value: { id: 'b-1', type: 'link', title: 'Secret Title', url: 'https://private.example' }
    };
    const binding = { pairId: 'pair-abc', itemId: 'b-1', number: 7 };
    const encrypted = syncCrypto.encryptEntry(entry, key, binding);
    expect(typeof encrypted).toBe('string');
    expect(encrypted).not.toContain('Secret Title');
    expect(encrypted).not.toContain('private.example');
    expect(encrypted).not.toContain(key);
    expect(syncCrypto.decryptEntry(encrypted, key, binding)).toEqual(entry);
    expect(syncCrypto.decryptEntry(encrypted, syncCrypto.deriveKey(code, 'other-pair'), binding)).toBeNull();
  });

  test('returns null for tampered ciphertext', () => {
    const key = syncCrypto.deriveKey(syncCrypto.generateLinkCode(), 'pair-abc');
    const binding = { pairId: 'pair-abc', itemId: 'b-1', number: 2 };
    const encrypted = syncCrypto.encryptEntry({ hello: 'world' }, key, binding);
    const parsed = JSON.parse(encrypted);
    parsed.ciphertext = 'AAAA' + parsed.ciphertext.slice(4);
    expect(syncCrypto.decryptEntry(JSON.stringify(parsed), key, binding)).toBeNull();
  });
});

describe('Napture Sync engine and conflicts', () => {
  let server;
  beforeEach(() => {
    server = makeFakeServer();
  });
  afterEach(() => {
    server.cleanup();
  });

  test('links two computers with a link code and shows the other device name', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    const { code } = await linkPair(a, b, server);
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(?:-[0-9A-HJKMNP-TV-Z]{5}){4}$/);
    const statusA = a.engine.getSyncStatus();
    const statusB = b.engine.getSyncStatus();
    expect(statusA.linked).toBe(true);
    expect(statusA.peerName).toBe('Computer B');
    expect(statusB.peerName).toBe('Computer A');
    expect(statusA.needsFirstSyncChoice).toBe(true);
    expect(statusB.needsFirstSyncChoice).toBe(true);
    // The client default base URL ends in /api and every request goes under /api.
    expect(statusA.serverUrl).toBe('https://sync.napture.xyz/api');
    expect(server.requests[0].url).toBe('https://sync.napture.xyz/api/pair/create');
    for (const req of server.requests) {
      expect(new URL(req.url).pathname.startsWith('/api/')).toBe(true);
    }
  });

  test('first sync copies the chosen computer data to the other and protects local settings', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    a.settings.searchEngine = 'duckduckgo';
    a.settings.bookmarks_tree = [
      { id: 'f-1', type: 'folder', title: 'Work', children: [
        { id: 'b-1', type: 'link', title: 'Docs', url: 'https://docs.example' }
      ] }
    ];
    a.settings.pinned_sites_sync = [{ title: 'News', url: 'https://news.example' }];
    a.setHistory([{ url: 'https://news.example', title: 'News', favicon_url: '', visit_count: 2, last_visited_timestamp: 500 }]);
    a.setExtensions([{ id: 'ext-one', name: 'One', version: '1.0' }]);

    // Local-only values on B must survive the snapshot.
    b.settings.sitePermissions = { 'https://bank.example': { camera: false } };
    b.settings.sync_server_url = 'http://127.0.0.1:9999/api';
    b.settings.extensionPrefs = { 'ext-one': { pinned: true } };
    b.settings.downloadPath = '/local/downloads';

    await firstSync(a, b, server);

    expect(b.settings.theme).toBe('dark');
    expect(b.settings.searchEngine).toBe('duckduckgo');
    expect(b.settings.bookmarks_tree).toHaveLength(1);
    expect(b.settings.bookmarks_tree[0].title).toBe('Work');
    expect(b.settings.bookmarks_tree[0].children[0].url).toBe('https://docs.example');
    expect(b.settings.pinned_sites_sync[0].url).toBe('https://news.example');
    expect(b.getHistory()[0].url).toBe('https://news.example');
    expect(b.getExtensions()).toEqual([]);
    expect(a.getExtensions()).toEqual([{ id: 'ext-one', name: 'One', version: '1.0' }]);
    expect(b.engine.getSyncStatus().firstSyncDone).toBe(true);

    expect(b.settings.sitePermissions).toEqual({ 'https://bank.example': { camera: false } });
    expect(b.settings.sync_server_url).toBe('http://127.0.0.1:9999/api');
    expect(b.settings.extensionPrefs).toEqual({ 'ext-one': { pinned: true } });
    expect(b.settings.downloadPath).toBe('/local/downloads');
  });

  test('sends only encrypted pieces and never sends the key or plaintext to the server', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'Secret Title', url: 'https://private.example' }];
    const { code } = await linkPair(a, b, server);
    const key = a.settings.sync_key;
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    a.engine.chooseFirstSync('this');
    await a.engine.syncNow();

    const wire = JSON.stringify(server.requests);
    expect(wire).not.toContain(key);
    expect(wire).not.toContain('Secret Title');
    expect(wire).not.toContain('private.example');
    expect(wire).not.toContain(code);

    const stored = fs.readFileSync(server.file, 'utf8');
    expect(stored).not.toContain(key);
    expect(stored).not.toContain(code);
    expect(stored).not.toContain('Secret Title');
    expect(stored).not.toContain('private.example');
  });

  test('server stores only lookup, salt and verifier while a link waits', async () => {
    const a = makeClient(server, 'A');
    const created = await a.engine.createLinkCode('Computer A');
    const key = a.settings.sync_pending_link.key;
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    const pendingPair = Object.values(server.store.data.pairs)[0];
    const pendingText = JSON.stringify(pendingPair);
    expect(pendingPair.lookupId).toMatch(/^[a-f0-9]{64}$/);
    expect(pendingPair.verifierSalt).toMatch(/^[a-f0-9]{32}$/);
    expect(pendingPair.verifier).toMatch(/^[a-f0-9]{64}$/);
    expect(pendingPair.codeHash).toBeUndefined();
    expect(pendingText).not.toContain(created.code);
    expect(pendingText).not.toContain(key);

    const createRequest = server.requests.find((req) => req.url.endsWith('/pair/create'));
    expect(createRequest.body).not.toHaveProperty('code');
    expect(createRequest.body).not.toHaveProperty('key');
    expect(JSON.stringify(createRequest.body)).not.toContain(created.code);
    expect(JSON.stringify(createRequest.body)).not.toContain(key);

    const b = makeClient(server, 'B');
    let wrongCode = syncCrypto.generateLinkCode();
    while (wrongCode === created.code) wrongCode = syncCrypto.generateLinkCode();
    await expect(b.engine.joinLinkCode(wrongCode, 'Computer B')).rejects.toThrow(/Invalid or expired link code/);
    expect(b.engine.getSyncStatus().linked).toBe(false);
    expect(JSON.stringify(server.requests)).not.toContain(wrongCode);

    const joined = await b.engine.joinLinkCode(created.code, 'Computer B');
    expect(joined.linked).toBe(true);
    const claimedPair = server.store.data.pairs[joined.pairId];
    expect(claimedPair.lookupId).toBeNull();
    expect(claimedPair.verifierSalt).toBeNull();
    expect(claimedPair.verifier).toBeNull();
    expect(JSON.stringify(claimedPair)).not.toContain(created.code);
    expect(JSON.stringify(claimedPair)).not.toContain(key);
  });

  test('links made with the previous format unlink with a clear message', async () => {
    const a = makeClient(server, 'A');
    a.settings.sync_pair_id = 'abcdef0123456789abcdef0123456789';
    a.settings.sync_key = 'a'.repeat(64);
    a.settings.sync_peer_name = 'Old computer';
    a.settings.sync_first_sync_done = true;
    a.settings.theme = 'dark';
    const status = a.engine.getSyncStatus();
    expect(status.linked).toBe(false);
    expect(status.unlinked).toBe(true);
    expect(status.unlinkedReason).toBe('old_link');
    expect(status.unlinkedMessage).toMatch(/older version/);
    expect(a.settings.sync_pair_id).toBeFalsy();
    expect(a.settings.sync_key).toBeFalsy();
    expect(a.settings.theme).toBe('dark');

    const c = makeClient(server, 'C');
    c.settings.sync_pair_id = 'abcdef0123456789abcdef0123456789';
    c.settings.sync_key = 'a'.repeat(64);
    const res = await c.engine.syncNow();
    expect(res.unlinked).toBe(true);
    expect(res.reason).toBe('old_link');
    expect(c.engine.getSyncStatus().unlinkedReason).toBe('old_link');

    const b = makeClient(server, 'B');
    await expect(b.engine.joinLinkCode('ABCD-EFGH', 'Computer B')).rejects.toThrow(/older version/);
  });

  test('syncs local changes, deletes, history and pinned items', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    a.settings.bookmarks_tree = [
      { id: 'b-1', type: 'link', title: 'One', url: 'https://one.example' },
      { id: 'b-2', type: 'link', title: 'Two', url: 'https://two.example' }
    ];
    await firstSync(a, b, server);

    // A renames One, deletes Two, adds a pin and a history row.
    a.settings.bookmarks_tree = [
      { id: 'b-1', type: 'link', title: 'One renamed', url: 'https://one.example' }
    ];
    a.settings.pinned_sites_sync = [{ title: 'Pin', url: 'https://pin.example' }];
    a.setHistory([{ url: 'https://pin.example', title: 'Pin', favicon_url: '', visit_count: 1, last_visited_timestamp: 900 }]);
    const resA = await a.engine.syncNow();
    expect(resA.ok).toBe(true);
    await b.engine.syncNow();

    expect(b.settings.bookmarks_tree.map((n) => n.id)).toEqual(['b-1']);
    expect(b.settings.bookmarks_tree[0].title).toBe('One renamed');
    expect(b.settings.pinned_sites_sync.map((p) => p.url)).toEqual(['https://pin.example']);
    expect(b.getHistory().map((h) => h.url)).toEqual(['https://pin.example']);

    // B deletes the pin; A gets the deletion.
    b.settings.pinned_sites_sync = [];
    await b.engine.syncNow();
    await a.engine.syncNow();
    expect(a.settings.pinned_sites_sync).toEqual([]);
  });

  test('syncs bookmark placement: folder moves, sibling order, and nested folders', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.bookmarks_tree = [
      { id: 'f-work', type: 'folder', title: 'Work', children: [
        { id: 'b-docs', type: 'link', title: 'Docs', url: 'https://docs.example' }
      ]},
      { id: 'f-home', type: 'folder', title: 'Home', children: [] },
      { id: 'b-two', type: 'link', title: 'Two', url: 'https://two.example' },
      { id: 'b-three', type: 'link', title: 'Three', url: 'https://three.example' }
    ];
    await firstSync(a, b, server);

    // Move a root bookmark into a folder.
    a.settings.bookmarks_tree = [
      { id: 'f-work', type: 'folder', title: 'Work', children: [
        { id: 'b-docs', type: 'link', title: 'Docs', url: 'https://docs.example' },
        { id: 'b-two', type: 'link', title: 'Two', url: 'https://two.example' }
      ]},
      { id: 'f-home', type: 'folder', title: 'Home', children: [] },
      { id: 'b-three', type: 'link', title: 'Three', url: 'https://three.example' }
    ];
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect(b.settings.bookmarks_tree.map((n) => n.id)).toEqual(['f-work', 'f-home', 'b-three']);
    expect(b.settings.bookmarks_tree[0].children.map((n) => n.id)).toEqual(['b-docs', 'b-two']);

    // Reorder root items and folder children, and move a folder into a folder.
    a.settings.bookmarks_tree = [
      { id: 'b-three', type: 'link', title: 'Three', url: 'https://three.example' },
      { id: 'f-work', type: 'folder', title: 'Work', children: [
        { id: 'f-home', type: 'folder', title: 'Home', children: [] },
        { id: 'b-two', type: 'link', title: 'Two', url: 'https://two.example' },
        { id: 'b-docs', type: 'link', title: 'Docs', url: 'https://docs.example' }
      ]}
    ];
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect(b.settings.bookmarks_tree.map((n) => n.id)).toEqual(['b-three', 'f-work']);
    expect(b.settings.bookmarks_tree[1].children.map((n) => n.id)).toEqual(['f-home', 'b-two', 'b-docs']);
    expect(b.settings.bookmarks_tree[1].children[0].children).toEqual([]);
    // The receiving computer must not treat the applied placement as a local change.
    expect(b.engine.captureLocalChanges()).toEqual([]);
  });

  test('higher entry number wins when both computers edit the same item offline', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'Start', url: 'https://same.example' }];
    await firstSync(a, b, server);

    // Both edit the same bookmark while offline.
    a.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'From A', url: 'https://same.example' }];
    a.engine.captureLocalChanges();
    b.settings.bookmarks_tree = [{ id: 'b-1', type: 'link', title: 'From B', url: 'https://same.example' }];
    b.engine.captureLocalChanges();

    // A pushes first (entry 2), B pushes second (entry 3).
    await a.engine.syncNow();
    await b.engine.syncNow();
    // B sees A's entry 2 but it is older, so B keeps its own title.
    expect(b.settings.bookmarks_tree[0].title).toBe('From B');

    // A pulls B's higher entry 3 and takes it.
    await a.engine.syncNow();
    expect(a.settings.bookmarks_tree[0].title).toBe('From B');
    expect(b.settings.bookmarks_tree[0].title).toBe('From B');
  });

  test('edits to different items offline both apply', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    a.settings.homeUrl = 'https://start.example';
    await firstSync(a, b, server);

    a.settings.theme = 'light';
    b.settings.homeUrl = 'https://other.example';
    await a.engine.syncNow();
    await b.engine.syncNow();
    await a.engine.syncNow();

    expect(a.settings.theme).toBe('light');
    expect(b.settings.theme).toBe('light');
    expect(a.settings.homeUrl).toBe('https://other.example');
    expect(b.settings.homeUrl).toBe('https://other.example');
  });

  test('remote entries keep local-only data safe while syncing Settings preferences', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    b.settings.sitePermissions = { 'https://bank.example': { camera: false } };
    b.settings.sync_server_url = 'https://my-own-server.example/api';
    b.settings.extensionPrefs = { 'ext-one': { pinned: true } };
    b.settings.downloadPath = '/local/downloads';
    await firstSync(a, b, server);

    for (const key of ['sitePermissions', 'sync_server_url', 'extensionPrefs', 'downloadPath', 'bookmarks_last_modified']) {
      const result = await b.engine.applyEntry({ kind: 'settings', itemId: key, value: 'CHANGED' }, 999, { fromRemote: true });
      expect(result.applied).toBe(false);
    }
    // Preferences chosen in Settings now sync, including privacy and containers.
    for (const [key, value] of [
      ['dnsProvider', 'custom'],
      ['blockAi', true],
      ['doNotTrack', true],
      ['containers', [{ id: 'work', name: 'Work', color: '#f18e32', icon: 'briefcase' }]]
    ]) {
      const result = await b.engine.applyEntry({ kind: 'settings', itemId: key, value }, 1000, { fromRemote: true });
      expect(result.applied).toBe(true);
    }
    expect(b.settings.dnsProvider).toBe('custom');
    expect(b.settings.blockAi).toBe(true);
    expect(b.settings.doNotTrack).toBe(true);
    expect(b.settings.containers).toEqual([{ id: 'work', name: 'Work', color: '#f18e32', icon: 'briefcase' }]);

    // Local-only data still survives a snapshot from the other computer.
    await b.engine.applySnapshot({
      settings: {
        sitePermissions: {},
        sync_server_url: 'https://evil.example',
        extensionPrefs: {},
        downloadPath: '/evil',
        dnsProvider: 'system',
        containers: [{ id: 'bad id!', name: 'Bad' }]
      },
      bookmarks: [],
      pinned: [],
      history: [],
      extensions: []
    }, 2000);

    expect(b.settings.sitePermissions).toEqual({ 'https://bank.example': { camera: false } });
    expect(b.settings.sync_server_url).toBe('https://my-own-server.example/api');
    expect(b.settings.extensionPrefs).toEqual({ 'ext-one': { pinned: true } });
    expect(b.settings.downloadPath).toBe('/local/downloads');
    expect(b.settings.dnsProvider).toBe('system');
    expect(b.settings.containers).toEqual([]);
    expect(isProtectedSettingKey('sync_server_url')).toBe(true);
    expect(isProtectedSettingKey('sitePermissions')).toBe(true);
    expect(isProtectedSettingKey('extensionPrefs')).toBe(true);
    expect(isProtectedSettingKey('downloadPath')).toBe(true);
  });

  test('unlink on one computer makes the other show this computer was unlinked and keeps local data', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b, server);
    // A local edit on B that never reached the server must stay after unlink.
    b.settings.bookmarks_tree = [{ id: 'b-local', type: 'link', title: 'Local', url: 'https://local.example' }];
    b.engine.captureLocalChanges();
    expect(b.settings.sync_outbox.length).toBeGreaterThan(0);

    await a.engine.unlink();
    expect(a.engine.getSyncStatus().linked).toBe(false);
    expect(a.engine.getSyncStatus().unlinked).toBe(true);
    expect(a.settings.theme).toBe('dark');

    const res = await b.engine.syncNow();
    expect(res.unlinked).toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(false);
    expect(b.engine.getSyncStatus().unlinked).toBe(true);
    expect(b.settings.sync_outbox).toEqual([]);
    expect(b.settings.bookmarks_tree[0].url).toBe('https://local.example');
    expect(b.settings.theme).toBe('dark');
  });

  test('an unused link expires after the TTL and keeps local data', async () => {
    server = makeFakeServer({ pairTtlMs: 1000 });
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b, server);

    // Sync before the deadline resets the clock.
    server.advance(600);
    await b.engine.syncNow();
    server.advance(600);
    await b.engine.syncNow();
    expect(b.engine.getSyncStatus().linked).toBe(true);

    // Let it idle past the deadline.
    server.advance(1500);
    const res = await b.engine.syncNow();
    expect(res.unlinked).toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(false);
    expect(b.engine.getSyncStatus().unlinked).toBe(true);
    expect(b.settings.theme).toBe('dark');
    expect(Object.keys(server.store.data.pairs)).toHaveLength(0);
  });
});

describe('Napture Sync batched first sync and cancel', () => {
  let server;
  beforeEach(() => {
    server = makeFakeServer();
  });
  afterEach(() => {
    server.cleanup();
  });

  test('first sync sends bounded batches and reports progress for a large profile', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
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

    const progressA = [];
    a.engine.setFirstSyncProgressListener((data) => progressA.push({ ...data }));
    await linkPair(a, b, server);
    a.engine.chooseFirstSync('this');
    const resA = await a.engine.syncNow();
    expect(resA.ok).toBe(true);
    expect(resA.total).toBeGreaterThanOrEqual(1205);

    const uploadRequests = server.requests.filter((req) => req.method === 'POST' && /\/entries$/.test(new URL(req.url).pathname));
    expect(uploadRequests.length).toBeGreaterThan(2);
    for (const req of uploadRequests) {
      expect(req.body.entries.length).toBeLessThanOrEqual(100);
    }
    expect(progressA.filter((p) => p.stage === 'upload').length).toBeGreaterThan(2);
    expect(progressA.some((p) => p.stage === 'upload' && typeof p.total === 'number')).toBe(true);
    expect(progressA.some((p) => p.stage === 'done' && p.isComplete === true && p.summary)).toBe(true);

    const progressB = [];
    b.engine.setFirstSyncProgressListener((data) => progressB.push({ ...data }));
    b.engine.chooseFirstSync('other');
    const resB = await b.engine.syncNow();
    expect(resB.ok).toBe(true);
    expect(b.getHistory()).toHaveLength(1205);
    expect(new Set(b.getHistory().map((row) => row.url)).size).toBe(1205);
    expect(b.settings.theme).toBe('dark');
    expect(b.settings.bookmarks_tree[0].title).toBe('Docs');

    const downloadRequests = server.requests.filter((req) => req.method === 'POST' && new URL(req.url).pathname === '/api/entries/pull');
    expect(downloadRequests.some((req) => req.body.limit === 100)).toBe(true);
    expect(downloadRequests.length).toBeGreaterThan(1);
    expect(progressB.some((p) => p.stage === 'download' && typeof p.done === 'number')).toBe(true);
    expect(progressB.some((p) => p.stage === 'done' && p.isComplete === true && /history/.test(p.summary || ''))).toBe(true);
  });

  test('canceling a first sync stops cleanly and leaves local data unchanged', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    const aRows = Array.from({ length: 350 }, (_, index) => ({
      url: `https://cancel${index}.example`,
      title: `Cancel ${index}`,
      favicon_url: '',
      visit_count: 1,
      last_visited_timestamp: 2000 + index
    }));
    a.setHistory(aRows);
    a.settings.bookmarks_tree = [{ id: 'a-bookmark', type: 'link', title: 'A Bookmark', url: 'https://a.example' }];
    await linkPair(a, b, server);

    let canceled = false;
    const progress = [];
    a.engine.setFirstSyncProgressListener((data) => {
      progress.push({ ...data });
      if (!canceled && data.stage === 'upload' && data.done >= 100) {
        canceled = true;
        a.engine.cancelFirstSync();
      }
    });
    a.engine.chooseFirstSync('this');
    const result = await a.engine.syncNow();
    expect(result.canceled).toBe(true);
    expect(canceled).toBe(true);
    expect(progress.some((p) => p.stage === 'canceled' && p.isComplete === true && p.canceled === true)).toBe(true);
    expect(a.engine.getSyncStatus().firstSyncDone).toBe(false);
    expect(a.engine.getSyncStatus().firstSyncChoice).toBeNull();
    expect(a.getHistory()).toHaveLength(350);
    expect(a.settings.bookmarks_tree[0].id).toBe('a-bookmark');

    // The other computer must not take a partial starting copy.
    b.settings.bookmarks_tree = [{ id: 'b-local', type: 'link', title: 'B Local', url: 'https://b-local.example' }];
    b.setHistory([{ url: 'https://b-local.example', title: 'B Local', favicon_url: '', visit_count: 1, last_visited_timestamp: 10 }]);
    b.engine.chooseFirstSync('other');
    const waiting = await b.engine.syncNow();
    expect(waiting.waitingForOther).toBe(true);
    expect(b.settings.bookmarks_tree[0].id).toBe('b-local');
    expect(b.getHistory().map((row) => row.url)).toEqual(['https://b-local.example']);

    // A retry after the cancel finishes the full copy.
    a.engine.chooseFirstSync('this');
    const retryA = await a.engine.syncNow();
    expect(retryA.ok).toBe(true);
    b.engine.chooseFirstSync('other');
    const retryB = await b.engine.syncNow();
    expect(retryB.ok).toBe(true);
    expect(b.getHistory()).toHaveLength(350);
    expect(b.settings.bookmarks_tree[0].id).toBe('a-bookmark');
  });
});

describe('Napture Sync progress popup IPC', () => {
  test('opens the popup and sends progress state messages to it', async () => {
    const handlers = {};
    const ipcMain = { handle: (channel, fn) => { handlers[channel] = fn; } };
    let listener = null;
    const sent = [];
    let created = 0;
    let closed = 0;
    const syncEngine = {
      setFirstSyncProgressListener: (fn) => { listener = fn; },
      getSyncStatus: () => ({ linked: true, firstSyncDone: false }),
      chooseFirstSync: (choice) => ({ linked: true, firstSyncChoice: choice, needsFirstSyncChoice: false }),
      syncNow: async () => {
        listener({ stage: 'scanning', stageLabel: 'Preparing', title: 'Preparing your data', activity: 'Reading…', done: 0, total: null, isComplete: false });
        listener({ stage: 'upload', stageLabel: 'Sending', title: 'Sending your starting copy', activity: 'Sending history (100 of 200)…', done: 100, total: 200, isComplete: false });
        listener({ stage: 'done', stageLabel: 'Done', title: 'First sync complete', activity: 'Sent 200 items from this computer.', summary: 'Sent 200 items from this computer.', done: 200, total: 200, isComplete: true, canceled: false });
        return { ok: true };
      },
      cancelFirstSync: () => ({ canceled: true }),
      unlink: async () => ({ ok: true })
    };
    require('../../napture/main/ipc/sync')({
      ipcMain,
      syncEngine,
      createSyncProgressWindow: async () => { created += 1; },
      sendSyncProgress: (data) => sent.push(data),
      closeSyncProgressWindow: () => { closed += 1; }
    });

    await handlers['sync:choose-first-sync']({}, 'this');
    expect(created).toBeGreaterThanOrEqual(1);
    await handlers['sync:sync-now']({});
    expect(sent.map((data) => data.stage)).toEqual(['scanning', 'upload', 'done']);
    expect(sent[1]).toMatchObject({ done: 100, total: 200, isComplete: false });
    expect(sent[2]).toMatchObject({ stage: 'done', isComplete: true });
    expect(sent[2].summary).toContain('200');

    const cancel = await handlers['sync:cancel-first-sync']({});
    expect(cancel.canceled).toBe(true);
    await handlers['sync:close-progress']({});
    expect(closed).toBe(1);
  });
});

describe('Napture Sync request identity', () => {
  let server;
  beforeEach(() => {
    server = makeFakeServer();
  });
  afterEach(() => {
    server.cleanup();
  });

  test('sends the Napture user agent on every sync API request', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b, server);

    // A normal sync covers pull and confirm, then health and unlink cover the rest.
    a.settings.theme = 'light';
    await a.engine.syncNow();
    await b.engine.syncNow();
    const health = await a.engine.checkHealth();
    expect(health.ok).toBe(true);
    await b.engine.unlink();

    expect(server.requests.length).toBeGreaterThan(5);
    const paths = server.requests.map((req) => new URL(req.url).pathname);
    expect(paths).toContain('/api/pair/create');
    expect(paths).toContain('/api/pair/claim');
    expect(paths).toContain('/api/status');
    expect(paths).toContain('/api/entries');
    expect(paths).toContain('/api/entries/pull');
    expect(paths).toContain('/api/confirm');
    expect(paths).toContain('/api/unlink');
    expect(paths).toContain('/api/healthz');

    const pairId = a.settings.sync_pair_id;
    const deviceId = a.settings.sync_device_id;
    for (const req of server.requests) {
      const userAgent = req.headers['User-Agent'] || req.headers['user-agent'] || '';
      expect(userAgent).toMatch(/^Mozilla\/5\.0 .*AppleWebKit\/537\.36 .*Chrome\/[\d.]+ Safari\/537\.36 Napture\/[^ ]+ \(.+\)$/);
      expect(userAgent).not.toMatch(/^(node|undici|electron)/i);
      expect(userAgent.toLowerCase()).not.toContain('undici');
      const pathname = new URL(req.url).pathname;
      expect(pathname).not.toContain(pairId);
      expect(pathname).not.toContain(deviceId);
      expect(req.url.includes('deviceId=')).toBe(false);
    }

    const deviceRequests = server.requests.filter((req) => !['/api/pair/create', '/api/pair/claim', '/api/healthz'].includes(new URL(req.url).pathname));
    expect(deviceRequests.length).toBeGreaterThan(0);
    for (const req of deviceRequests) {
      expect(typeof req.headers['X-Sync-Device-Secret']).toBe('string');
      expect(req.headers['X-Sync-Device-Secret'].length).toBeGreaterThanOrEqual(16);
    }
  });

  test('a missing device secret asks to link again and keeps local data', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b, server);
    b.settings.theme = 'light';
    delete b.settings.sync_device_secret;

    const status = b.engine.getSyncStatus();
    expect(status.linked).toBe(true);
    expect(status.relinkRequired).toBe(true);

    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(res.relinkRequired).toBe(true);
    expect(res.unlinked).not.toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(true);
    expect(b.engine.getSyncStatus().issue).toEqual({ type: 'relink' });
    expect(b.settings.theme).toBe('light');
  });

  test('a wrong device secret is rejected and keeps pending changes', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b, server);
    const goodSecret = b.settings.sync_device_secret;
    b.settings.theme = 'light';
    b.settings.sync_device_secret = 'wrong-secret-0123456789abcdef';

    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(res.unlinked).not.toBe(true);
    expect(res.relinkRequired).toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(true);
    expect(b.settings.sync_outbox.length).toBeGreaterThan(0);

    b.settings.sync_device_secret = goodSecret;
    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
    await a.engine.syncNow();
    expect(a.settings.theme).toBe('light');
  });

  test('a wrong path 404 keeps sync state and pending changes, then a retry succeeds', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b, server);
    b.settings.theme = 'light';
    b.engine.captureLocalChanges();
    expect(b.settings.sync_outbox.length).toBeGreaterThan(0);

    b.engine.setServerUrl('https://sync.napture.xyz/old');
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(res.unlinked).not.toBe(true);
    expect(res.retryable).toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(true);
    expect(b.engine.getSyncStatus().unlinked).toBe(false);
    expect(b.engine.getSyncStatus().issue).toEqual({ type: 'temporary' });
    expect(b.settings.sync_outbox.length).toBeGreaterThan(0);
    expect(b.settings.theme).toBe('light');

    b.engine.setServerUrl('https://sync.napture.xyz/api');
    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
    expect(b.engine.getSyncStatus().issue).toBeNull();
    await a.engine.syncNow();
    expect(a.settings.theme).toBe('light');
  });

  test('a transient 500 keeps pending changes and a retry succeeds', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b, server);
    b.settings.theme = 'light';
    b.engine.captureLocalChanges();
    const pendingBefore = b.settings.sync_outbox.length;
    expect(pendingBefore).toBeGreaterThan(0);

    let failed = 0;
    server.fault = ({ pathname }) => {
      if (pathname === '/api/entries' && failed === 0) {
        failed += 1;
        return {
          ok: false,
          status: 500,
          json: async () => ({ error: 'server_error' }),
          text: async () => JSON.stringify({ error: 'server_error' })
        };
      }
      return null;
    };
    const res = await b.engine.syncNow();
    expect(failed).toBe(1);
    expect(res.ok).toBe(false);
    expect(res.unlinked).not.toBe(true);
    expect(res.retryable).toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(true);
    expect(b.settings.sync_outbox.length).toBe(pendingBefore);
    expect(b.settings.theme).toBe('light');

    server.fault = null;
    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
    expect(b.settings.sync_outbox).toEqual([]);
    await a.engine.syncNow();
    expect(a.settings.theme).toBe('light');
  });

  test('a malformed server response keeps sync state and pending changes', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b, server);
    b.settings.theme = 'light';
    b.engine.captureLocalChanges();

    server.fault = ({ pathname }) => {
      if (pathname === '/api/entries') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ unexpected: true }),
          text: async () => JSON.stringify({ unexpected: true })
        };
      }
      return null;
    };
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(false);
    expect(res.unlinked).not.toBe(true);
    expect(res.retryable).toBe(true);
    expect(b.engine.getSyncStatus().linked).toBe(true);
    expect(b.settings.sync_outbox.length).toBeGreaterThan(0);

    server.fault = null;
    const retry = await b.engine.syncNow();
    expect(retry.ok).toBe(true);
  });
});

describe('Napture Sync entry binding', () => {
  let server;
  beforeEach(() => {
    server = makeFakeServer();
  });
  afterEach(() => {
    server.cleanup();
  });

  function plantPiece(pairId, deviceId, number, data) {
    const pair = server.store.data.pairs[pairId];
    pair.pieces.push({ number, deviceId, data, seenBy: [deviceId] });
    pair.lastEntryNumber = Math.max(pair.lastEntryNumber || 0, number);
    server.store._save();
  }

  async function readyPair() {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await firstSync(a, b, server);
    const pairId = a.settings.sync_pair_id;
    const pair = server.store.data.pairs[pairId];
    return {
      a,
      b,
      pairId,
      key: a.settings.sync_key,
      deviceA: a.settings.sync_device_id,
      lastNumber: pair.lastEntryNumber || 0
    };
  }

  test('applies a normal bound entry and reports no skipped entries', async () => {
    const { a, b, pairId, key, deviceA, lastNumber } = await readyPair();
    const number = lastNumber + 1;
    const data = syncCrypto.encryptEntry(
      { kind: 'settings', itemId: 'theme', value: 'light' },
      key,
      { pairId, itemId: 'theme', number }
    );
    plantPiece(pairId, deviceA, number, data);
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(res.pull.pulled).toBe(1);
    expect(res.pull.skipped).toBe(0);
    expect(b.settings.theme).toBe('light');
    expect(a.settings.theme).toBe('dark');
  });

  test('skips an entry whose bound item id does not match its payload', async () => {
    const { b, pairId, key, deviceA, lastNumber } = await readyPair();
    const number = lastNumber + 1;
    const data = syncCrypto.encryptEntry(
      { kind: 'settings', itemId: 'theme', value: 'moved' },
      key,
      { pairId, itemId: 'homeUrl', number }
    );
    plantPiece(pairId, deviceA, number, data);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await b.engine.syncNow();
      expect(res.ok).toBe(true);
      expect(res.pull.pulled).toBe(0);
      expect(res.pull.skipped).toBe(1);
      expect(b.settings.theme).toBe('dark');
      expect(b.settings.homeUrl).toBeUndefined();
      expect(warn.mock.calls.some((call) => String(call[0]).includes('Skipped entry'))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  test('skips an entry moved to another item in its envelope', async () => {
    const { b, pairId, key, deviceA, lastNumber } = await readyPair();
    const number = lastNumber + 1;
    const encrypted = syncCrypto.encryptEntry(
      { kind: 'settings', itemId: 'theme', value: 'moved' },
      key,
      { pairId, itemId: 'theme', number }
    );
    const envelope = JSON.parse(encrypted);
    envelope.itemId = 'homeUrl';
    plantPiece(pairId, deviceA, number, JSON.stringify(envelope));
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(res.pull.skipped).toBe(1);
    expect(b.settings.theme).toBe('dark');
    expect(b.settings.homeUrl).toBeUndefined();
  });

  test('skips an entry with a changed entry number', async () => {
    const { b, pairId, key, deviceA, lastNumber } = await readyPair();
    const number = lastNumber + 1;
    const data = syncCrypto.encryptEntry(
      { kind: 'settings', itemId: 'theme', value: 'renumbered' },
      key,
      { pairId, itemId: 'theme', number }
    );
    plantPiece(pairId, deviceA, number + 1, data);
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(res.pull.skipped).toBe(1);
    expect(b.settings.theme).toBe('dark');
  });

  test('skips an entry with a changed pair id', async () => {
    const { b, pairId, key, deviceA, lastNumber } = await readyPair();
    const number = lastNumber + 1;
    const data = syncCrypto.encryptEntry(
      { kind: 'settings', itemId: 'theme', value: 'other-pair' },
      key,
      { pairId: 'ffffffffffffffffffffffffffffffff', itemId: 'theme', number }
    );
    plantPiece(pairId, deviceA, number, data);
    const res = await b.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(res.pull.skipped).toBe(1);
    expect(b.settings.theme).toBe('dark');
  });

  test('ignores a replayed entry and an entry older than the newest applied one', async () => {
    const { b, lastNumber } = await readyPair();
    const number = lastNumber + 1;
    const first = await b.engine.applyEntry(
      { kind: 'settings', itemId: 'theme', value: 'dark' },
      number,
      { fromRemote: true }
    );
    expect(first.applied).toBe(true);
    const replay = await b.engine.applyEntry(
      { kind: 'settings', itemId: 'theme', value: 'replayed' },
      number,
      { fromRemote: true }
    );
    expect(replay).toMatchObject({ applied: false, reason: 'duplicate' });
    const older = await b.engine.applyEntry(
      { kind: 'settings', itemId: 'theme', value: 'older' },
      number - 1,
      { fromRemote: true }
    );
    expect(older).toMatchObject({ applied: false, reason: 'conflict_lost' });
    expect(b.settings.theme).toBe('dark');
  });

  test('skips an entry with missing bound data and keeps local data', async () => {
    const { b, pairId, key, deviceA, lastNumber } = await readyPair();
    const number = lastNumber + 1;
    const valid = syncCrypto.encryptEntry(
      { kind: 'settings', itemId: 'theme', value: 'old' },
      key,
      { pairId, itemId: 'theme', number }
    );
    const parsed = JSON.parse(valid);
    const oldEntry = JSON.stringify({ v: 1, iv: parsed.iv, ciphertext: parsed.ciphertext, tag: parsed.tag });
    plantPiece(pairId, deviceA, number, oldEntry);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await b.engine.syncNow();
      expect(res.ok).toBe(true);
      expect(res.pull.pulled).toBe(0);
      expect(res.pull.skipped).toBe(1);
      expect(b.settings.theme).toBe('dark');
      expect(warn.mock.calls.some((call) => String(call[0]).includes('missing bound data'))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  test('notes skipped entries in the first sync summary', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.theme = 'dark';
    await linkPair(a, b, server);
    a.engine.chooseFirstSync('this');
    await a.engine.syncNow();
    const pairId = a.settings.sync_pair_id;
    const key = a.settings.sync_key;
    const deviceA = a.settings.sync_device_id;
    const last = server.store.data.pairs[pairId].lastEntryNumber || 0;
    plantPiece(pairId, deviceA, last + 1, JSON.stringify({ v: 1, iv: '', ciphertext: '', tag: '' }));
    const progress = [];
    b.engine.setFirstSyncProgressListener((data) => progress.push({ ...data }));
    b.engine.chooseFirstSync('other');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await b.engine.syncNow();
      expect(res.ok).toBe(true);
      expect(b.settings.theme).toBe('dark');
      const done = progress.find((item) => item.stage === 'done');
      expect(done.summary).toContain('Skipped 1 unreadable entries.');
    } finally {
      warn.mockRestore();
    }
  });
});

describe('Napture Sync bookmark helpers', () => {
  test('sanitizes runtime fields from bookmark trees', () => {
    const dirty = [{
      id: 'f-1', type: 'folder', title: 'Work', isOpen: true, _pendingRename: true,
      children: [{ id: 'b-1', type: 'link', title: 'Docs', url: 'https://docs.example', tabId: 'tab-1', _pendingRename: true }]
    }];
    const clean = sanitizeBookmarksTree(dirty);
    expect(clean).toEqual([{
      id: 'f-1', type: 'folder', title: 'Work',
      children: [{ id: 'b-1', type: 'link', title: 'Docs', url: 'https://docs.example', favicon: null }]
    }]);
  });

  test('deduplicates links by clean URL while keeping distinct folders', () => {
    const input = [
      { id: 'f-1', type: 'folder', title: 'Work', children: [] },
      { id: 'f-2', type: 'folder', title: 'Work', children: [] },
      { id: 'b-1', type: 'link', title: 'Google', url: 'https://google.com/' },
      { id: 'b-2', type: 'link', title: 'Duplicate', url: 'https://google.com' }
    ];
    const out = deduplicateBookmarksTree(input);
    expect(out).toHaveLength(3);
    expect(out[2].url).toBe('https://google.com/');
  });
});
