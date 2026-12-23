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

  async function handle(url, init, method, body) {
    const pathname = new URL(String(url)).pathname;
    const query = new URL(String(url)).searchParams;
    if (init.body && Buffer.byteLength(String(init.body), 'utf8') > maxBodyBytes) {
      return jsonResponse(413, { error: 'Body too large' });
    }

    if (pathname === '/api/healthz' && method === 'GET') {
      return jsonResponse(200, { ok: true });
    }
    if (pathname === '/api/pair/create' && method === 'POST') {
      try {
        store.createPair(body);
      } catch (e) {
        return jsonResponse(409, { error: 'pair_exists' });
      }
      return jsonResponse(201, { pairId: body.pairId, expiresAt: clock + store.linkTtlMs });
    }
    if (pathname === '/api/pair/claim' && method === 'POST') {
      const pair = store.claimPair(body);
      if (!pair) return jsonResponse(404, { error: 'invalid_code' });
      return jsonResponse(200, { pairId: pair.pairId, devices: pair.devices });
    }
    const match = pathname.match(/^\/api\/pair\/([^/]+)(?:\/(status|entries|confirm|unlink))?$/);
    if (match) {
      const pairId = decodeURIComponent(match[1]);
      const action = match[2] || '';
      if (action === 'status' && method === 'GET') {
        const status = store.getPairStatus(pairId, query.get('deviceId'));
        return status ? jsonResponse(200, status) : jsonResponse(404, { error: 'unlinked' });
      }
      if (action === 'entries' && method === 'POST') {
        if (!Array.isArray(body.entries) || body.entries.length === 0 || body.entries.length > 500) {
          return jsonResponse(400, { error: 'bad_request' });
        }
        const result = store.addEntries(pairId, body.deviceId, body.entries);
        if (!result) return jsonResponse(404, { error: 'unlinked' });
        if (result.error) {
          const payload = { error: result.error };
          if (typeof result.lastEntryNumber === 'number') payload.lastEntryNumber = result.lastEntryNumber;
          return jsonResponse(result.error === 'BAD_REQUEST' ? 400 : 409, payload);
        }
        return jsonResponse(200, result);
      }
      if (action === 'entries' && method === 'GET') {
        const since = Number.parseInt(query.get('since') || '0', 10);
        const limit = Number.parseInt(query.get('limit') || '0', 10);
        const result = store.getEntries(pairId, query.get('deviceId'), since, limit);
        if (!result) return jsonResponse(404, { error: 'unlinked' });
        if (result.error) return jsonResponse(409, { error: result.error });
        return jsonResponse(200, result);
      }
      if (action === 'confirm' && method === 'POST') {
        const result = store.confirm(pairId, body.deviceId, Number.parseInt(body.upTo, 10));
        if (!result) return jsonResponse(404, { error: 'unlinked' });
        if (result.error) return jsonResponse(409, { error: result.error });
        return jsonResponse(200, result);
      }
      if (action === 'unlink' && method === 'POST') {
        const ok = store.unlink(pairId, body.deviceId);
        return ok ? jsonResponse(200, { ok: true }) : jsonResponse(404, { error: 'unlinked' });
      }
    }
    return jsonResponse(404, { error: 'not_found' });
  }

  async function fetchImpl(url, init = {}) {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : {};
    const record = {
      url: String(url),
      method,
      body,
      headers: init.headers || {},
      bodySize: init.body ? Buffer.byteLength(String(init.body), 'utf8') : 0
    };
    requests.push(record);
    const run = () => handle(url, init, method, body);
    if (intercept) {
      const result = await intercept({
        url: String(url),
        method,
        body,
        headers: init.headers || {},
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
    notify: () => {},
    ...(options.deps || {})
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
