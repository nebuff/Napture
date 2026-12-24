'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createSyncEngine } = require('../../../napture/db/sync-engine');
const { SyncStore } = require('../../../SyncServer/lib/store');

function makeFakeServer(options = {}) {
  let clock = options.now || 1000000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-sync-edge-test-'));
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
    const record = {
      url: String(url),
      method,
      body,
      headers,
      bodySize: init.body ? Buffer.byteLength(String(init.body), 'utf8') : 0
    };
    requests.push(record);
    const run = () => handle(url, init, method, body, headers);
    if (intercept) {
      const result = await intercept({
        url: String(url),
        method,
        body,
        headers,
        signal: init.signal,
        pathname: new URL(String(url)).pathname,
        query: new URL(String(url)).searchParams,
        record
      }, run);
      if (result !== undefined) return result;
    }
    return run();
  }

  return {
    file,
    store,
    requests,
    fetch: fetchImpl,
    jsonResponse,
    setIntercept(fn) { intercept = fn; },
    advance(ms) { clock += ms; },
    now() { return clock; },
    cleanup() { fs.rmSync(dir, { recursive: true, force: true }); }
  };
}

function makeClient(server, name, options = {}) {
  const settings = {};
  let history = [];
  let extensions = [];
  let timestamp = 1000000;
  const counters = { setSetting: {}, replaceBookmarks: 0, replacePinned: 0, replaceHistory: 0, upsertHistoryEntries: 0 };
  const deps = {
    getSetting: (key, fallback) => (Object.prototype.hasOwnProperty.call(settings, key) && settings[key] !== undefined ? settings[key] : fallback),
    setSetting: (key, value) => {
      counters.setSetting[key] = (counters.setSetting[key] || 0) + 1;
      settings[key] = value === undefined ? null : JSON.parse(JSON.stringify(value));
      return true;
    },
    getAllSettings: () => JSON.parse(JSON.stringify(settings)),
    listHistory: () => history.map((row) => ({ ...row })),
    replaceHistory: (rows) => { counters.replaceHistory += 1; history = rows.map((row) => ({ ...row })); },
    replaceBookmarks: (tree) => { counters.replaceBookmarks += 1; settings.bookmarks_tree = JSON.parse(JSON.stringify(tree)); },
    replacePinned: (pins) => { counters.replacePinned += 1; settings.pinned_sites_sync = JSON.parse(JSON.stringify(pins)); },
    listExtensions: () => extensions.map((ext) => ({ ...ext })),
    applyExtensionsList: (list) => { extensions = list.map((ext) => ({ ...ext })); },
    fetch: server.fetch,
    now: () => server.now(),
    notify: () => {},
    ...(options.deps || {})
  };
  const engine = createSyncEngine(deps);
  return {
    engine,
    settings,
    deps,
    counters,
    name,
    getHistory: () => history,
    setHistory: (rows) => { history = rows; },
    getExtensions: () => extensions,
    setExtensions: (list) => { extensions = list; },
    setDeviceName: (deviceName) => { settings.sync_device_name = deviceName; }
  };
}

async function linkPair(a, b) {
  const created = await a.engine.createLinkCode('Computer A');
  const joined = await b.engine.joinLinkCode(created.code, 'Computer B');
  const checked = await a.engine.checkLink();
  return { code: created.code, joined, checked };
}

async function firstSync(a, b) {
  await linkPair(a, b);
  a.engine.chooseFirstSync('this');
  await a.engine.syncNow();
  b.engine.chooseFirstSync('other');
  await b.engine.syncNow();
}

module.exports = { makeFakeServer, makeClient, linkPair, firstSync };
