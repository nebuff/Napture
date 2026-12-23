'use strict';

// Napture Sync server. Plain Node.js, no npm dependencies.
// Serves the small static front page at / and the sync API under /api.
// The API is a small encrypted locker: one pair row per linked pair and the
// encrypted change pieces waiting to be picked up. It never receives keys or
// plaintext.

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const { loadConfig } = require('./lib/config');
const { SyncStore } = require('./lib/store');

const PUBLIC_DIR = path.join(__dirname, 'public');
const PAIR_ID_PATTERN = /^[a-f0-9]{16,64}$/i;
const LOOKUP_ID_PATTERN = /^[a-f0-9]{64}$/i;
const VERIFIER_PATTERN = /^[a-f0-9]{64}$/i;
const VERIFIER_SALT_PATTERN = /^[a-f0-9]{32,64}$/i;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const DEVICE_SECRET_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;
const DEVICE_SECRET_HEADER = 'x-sync-device-secret';

const STATIC_PAGES = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/privacy': { file: 'privacy.html', type: 'text/html; charset=utf-8' },
  '/privacy.html': { file: 'privacy.html', type: 'text/html; charset=utf-8' },
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8' },
  '/assets/logo.png': { file: 'assets/logo.png', type: 'image/png' }
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', Buffer.byteLength(payload));
  res.end(payload);
}

function serveStaticPage(req, res, page) {
  const filePath = path.join(PUBLIC_DIR, page.file);
  let contents;
  try {
    contents = fs.readFileSync(filePath);
  } catch (e) {
    return sendJson(res, 404, { error: 'not_found' });
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', page.type);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'none'; style-src 'self'; img-src 'self' data: https://api.producthunt.com; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Content-Length', contents.length);
  res.end(req.method === 'HEAD' ? undefined : contents);
}

function readJsonBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        const error = new Error('Body too large');
        error.status = 413;
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null);
      } catch (e) {
        const error = new Error('Invalid JSON');
        error.status = 400;
        reject(error);
      }
    });
    req.on('error', (error) => {
      if (done) return;
      done = true;
      reject(error);
    });
  });
}

function cleanName(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 100) return '';
  return trimmed;
}

function cleanDeviceId(value) {
  if (typeof value !== 'string' || !DEVICE_ID_PATTERN.test(value)) return '';
  return value;
}

function cleanDeviceSecret(value) {
  if (typeof value !== 'string' || !DEVICE_SECRET_PATTERN.test(value)) return '';
  return value;
}

function readDeviceSecret(req) {
  const raw = req.headers[DEVICE_SECRET_HEADER];
  return cleanDeviceSecret(Array.isArray(raw) ? raw[0] : raw);
}

function createSyncServer(options = {}) {
  const config = options.config || loadConfig(options.env || process.env);
  const now = options.now || (() => Date.now());
  const logger = options.logger || console;
  const store = options.store || new SyncStore({
    file: options.file || path.join(config.dataDir, 'sync.json'),
    now,
    pairTtlMs: config.pairTtlMs,
    linkTtlMs: config.linkTtlMs,
    maxPairs: config.maxPairs,
    maxPairPieces: config.maxPairPieces,
    maxPairBytes: config.maxPairBytes,
    maxTotalBytes: config.maxTotalBytes,
    maxPageSize: config.maxPageSize
  });
  const maxBodyBytes = config.maxBodyBytes;
  const maxEntryBytes = config.maxEntryBytes;
  const maxPiecesPerRequest = config.maxPiecesPerRequest;
  const maxPageSize = config.maxPageSize;

  // Small in-memory counters: one bucket per key, reset after each window.
  const rateBuckets = new Map();
  let lastRateSweep = now();
  function rateLimit(key, limit) {
    const t = now();
    if (t - lastRateSweep >= config.rateLimitWindowMs || rateBuckets.size > 10000) {
      for (const [bucketKey, bucket] of rateBuckets) {
        if (t - bucket.start >= config.rateLimitWindowMs) rateBuckets.delete(bucketKey);
      }
      lastRateSweep = t;
    }
    let bucket = rateBuckets.get(key);
    if (!bucket || t - bucket.start >= config.rateLimitWindowMs) {
      bucket = { start: t, count: 0 };
      rateBuckets.set(key, bucket);
    }
    bucket.count += 1;
    return bucket.count <= limit;
  }

  function clientIp(req) {
    const cf = req.headers['cf-connecting-ip'];
    if (typeof cf === 'string' && cf.trim()) return cf.trim().slice(0, 128);
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim().slice(0, 128);
    return (req.socket && req.socket.remoteAddress) || 'unknown';
  }

  function allowedPairAction(action, req, body, pairLimit, ipLimit) {
    const ip = clientIp(req);
    if (!rateLimit(`${action}:ip:${ip}`, ipLimit)) return false;
    const pairId = body && typeof body.pairId === 'string' && PAIR_ID_PATTERN.test(body.pairId)
      ? body.pairId.toLowerCase()
      : '';
    if (pairId && !rateLimit(`${action}:pair:${pairId}`, pairLimit)) return false;
    return true;
  }

  function authenticateRequest(req, body) {
    const pairId = typeof body.pairId === 'string' && PAIR_ID_PATTERN.test(body.pairId) ? body.pairId.toLowerCase() : '';
    const deviceId = cleanDeviceId(body.deviceId);
    if (!pairId || !deviceId) return { error: 'bad_request', status: 400 };
    const secret = readDeviceSecret(req);
    if (!secret) return { error: 'unauthorized', status: 401 };
    const auth = store.authenticateDevice(pairId, deviceId, secret);
    if (auth.gone) return { error: 'pair_gone', status: 410 };
    if (!auth.pair) return { error: 'unauthorized', status: 401 };
    return { pairId, deviceId, pair: auth.pair };
  }

  let cleanupTimer = null;
  if (config.cleanupIntervalMs > 0) {
    cleanupTimer = setInterval(() => {
      try {
        const removed = store.cleanupExpired();
        if (removed > 0) logger.log(`[sync-server] Removed ${removed} expired pair(s).`);
      } catch (e) {
        logger.error('[sync-server] Cleanup failed:', e.message);
      }
    }, config.cleanupIntervalMs);
    if (cleanupTimer.unref) cleanupTimer.unref();
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;

      // Static front page. No API route lives at the bare root.
      const page = STATIC_PAGES[pathname];
      if (page && (req.method === 'GET' || req.method === 'HEAD')) {
        return serveStaticPage(req, res, page);
      }

      if (pathname === '/api/healthz' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/pair/create' && req.method === 'POST') {
        if (!rateLimit(`create:ip:${clientIp(req)}`, config.rateLimitCreatePerIp)) {
          return sendJson(res, 429, { error: 'rate_limited' });
        }
        const body = await readJsonBody(req, maxBodyBytes);
        if (!body) return sendJson(res, 400, { error: 'bad_request' });
        const pairId = typeof body.pairId === 'string' && PAIR_ID_PATTERN.test(body.pairId) ? body.pairId.toLowerCase() : '';
        const lookupId = typeof body.lookupId === 'string' && LOOKUP_ID_PATTERN.test(body.lookupId) ? body.lookupId.toLowerCase() : '';
        const verifier = typeof body.verifier === 'string' && VERIFIER_PATTERN.test(body.verifier) ? body.verifier.toLowerCase() : '';
        const verifierSalt = typeof body.verifierSalt === 'string' && VERIFIER_SALT_PATTERN.test(body.verifierSalt) ? body.verifierSalt.toLowerCase() : '';
        const deviceId = cleanDeviceId(body.deviceId);
        const deviceName = cleanName(body.deviceName);
        const deviceSecret = readDeviceSecret(req);
        if (!pairId || !lookupId || !verifier || !verifierSalt || !deviceId || !deviceName || !deviceSecret) {
          return sendJson(res, 400, { error: 'bad_request' });
        }
        try {
          store.createPair({ pairId, lookupId, verifierSalt, verifier, deviceId, deviceName, deviceSecret });
        } catch (e) {
          if (e && e.code === 'PAIR_EXISTS') return sendJson(res, 409, { error: 'pair_exists' });
          if (e && e.code === 'PAIR_LIMIT') return sendJson(res, 409, { error: 'pair_limit' });
          if (e && e.code === 'STORAGE_FULL') return sendJson(res, 409, { error: 'storage_full' });
          throw e;
        }
        return sendJson(res, 201, { pairId, expiresAt: now() + config.linkTtlMs });
      }

      if (pathname === '/api/pair/claim' && req.method === 'POST') {
        if (!rateLimit(`claim:ip:${clientIp(req)}`, config.rateLimitJoinPerIp)) {
          return sendJson(res, 429, { error: 'rate_limited' });
        }
        const body = await readJsonBody(req, maxBodyBytes);
        if (!body) return sendJson(res, 400, { error: 'bad_request' });
        const lookupId = typeof body.lookupId === 'string' && LOOKUP_ID_PATTERN.test(body.lookupId) ? body.lookupId.toLowerCase() : '';
        const verifier = typeof body.verifier === 'string' && VERIFIER_PATTERN.test(body.verifier) ? body.verifier.toLowerCase() : '';
        const deviceId = cleanDeviceId(body.deviceId);
        const deviceName = cleanName(body.deviceName);
        const deviceSecret = readDeviceSecret(req);
        if (!lookupId || !verifier || !deviceId || !deviceName || !deviceSecret) return sendJson(res, 400, { error: 'bad_request' });
        const pair = store.claimPair({ lookupId, verifier, deviceId, deviceName, deviceSecret });
        if (!pair) return sendJson(res, 404, { error: 'invalid_code' });
        return sendJson(res, 200, {
          pairId: pair.pairId,
          devices: pair.devices.map((device) => ({ id: device.id, name: device.name }))
        });
      }

      if (pathname === '/api/status' && req.method === 'POST') {
        const body = await readJsonBody(req, maxBodyBytes);
        if (!body) return sendJson(res, 400, { error: 'bad_request' });
        const auth = authenticateRequest(req, body);
        if (auth.error) return sendJson(res, auth.status, { error: auth.error });
        const status = store.getPairStatus(auth.pairId, auth.deviceId);
        if (!status) return sendJson(res, 410, { error: 'pair_gone' });
        return sendJson(res, 200, status);
      }

      if (pathname === '/api/entries' && req.method === 'POST') {
        const body = await readJsonBody(req, maxBodyBytes);
        if (!body) return sendJson(res, 400, { error: 'bad_request' });
        if (!allowedPairAction('entries', req, body, config.rateLimitPushPerPair, config.rateLimitPushPerIp)) {
          return sendJson(res, 429, { error: 'rate_limited' });
        }
        const auth = authenticateRequest(req, body);
        if (auth.error) return sendJson(res, auth.status, { error: auth.error });
        const entries = body.entries;
        if (!Array.isArray(entries) || entries.length === 0) {
          return sendJson(res, 400, { error: 'bad_request' });
        }
        if (entries.length > maxPiecesPerRequest) {
          return sendJson(res, 400, { error: 'too_many_entries' });
        }
        const dataList = [];
        for (const entry of entries) {
          let data;
          if (typeof entry === 'string' && entry) {
            data = entry;
          } else if (entry && typeof entry === 'object' && typeof entry.data === 'string' && entry.data) {
            data = entry.data;
          } else {
            return sendJson(res, 400, { error: 'bad_request' });
          }
          if (Buffer.byteLength(data, 'utf8') > maxEntryBytes) {
            return sendJson(res, 413, { error: 'entry_too_large' });
          }
          dataList.push(typeof entry === 'string' ? entry : { number: entry.number, data: entry.data });
        }
        const result = store.addEntries(auth.pairId, auth.deviceId, dataList);
        if (!result) return sendJson(res, 410, { error: 'pair_gone' });
        if (result.error === 'pair_quota_exceeded') {
          return sendJson(res, 409, { error: result.error, reason: result.reason });
        }
        if (result.error) {
          const status = result.error === 'BAD_REQUEST' ? 400 : 409;
          const responseBody = { error: result.error };
          if (typeof result.lastEntryNumber === 'number') responseBody.lastEntryNumber = result.lastEntryNumber;
          return sendJson(res, status, responseBody);
        }
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/entries/pull' && req.method === 'POST') {
        const body = await readJsonBody(req, maxBodyBytes);
        if (!body) return sendJson(res, 400, { error: 'bad_request' });
        if (!allowedPairAction('pull', req, body, config.rateLimitPullPerPair, config.rateLimitPullPerIp)) {
          return sendJson(res, 429, { error: 'rate_limited' });
        }
        const auth = authenticateRequest(req, body);
        if (auth.error) return sendJson(res, auth.status, { error: auth.error });
        const since = Number.parseInt(body.since, 10);
        const rawLimit = Number.parseInt(body.limit, 10);
        const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, maxPageSize) : maxPageSize;
        const result = store.getEntries(auth.pairId, auth.deviceId, Number.isFinite(since) ? since : 0, limit);
        if (!result) return sendJson(res, 410, { error: 'pair_gone' });
        if (result.error) return sendJson(res, 409, { error: result.error });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/confirm' && req.method === 'POST') {
        const body = await readJsonBody(req, maxBodyBytes);
        if (!body) return sendJson(res, 400, { error: 'bad_request' });
        if (!allowedPairAction('confirm', req, body, config.rateLimitConfirmPerPair, config.rateLimitConfirmPerIp)) {
          return sendJson(res, 429, { error: 'rate_limited' });
        }
        const auth = authenticateRequest(req, body);
        if (auth.error) return sendJson(res, auth.status, { error: auth.error });
        const upTo = Number.parseInt(body.upTo, 10);
        const result = store.confirm(auth.pairId, auth.deviceId, Number.isFinite(upTo) ? upTo : 0);
        if (!result) return sendJson(res, 410, { error: 'pair_gone' });
        if (result.error) return sendJson(res, 409, { error: result.error });
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/unlink' && req.method === 'POST') {
        const body = await readJsonBody(req, maxBodyBytes);
        if (!body) return sendJson(res, 400, { error: 'bad_request' });
        if (!allowedPairAction('unlink', req, body, config.rateLimitUnlinkPerPair, config.rateLimitUnlinkPerIp)) {
          return sendJson(res, 429, { error: 'rate_limited' });
        }
        const auth = authenticateRequest(req, body);
        if (auth.error) return sendJson(res, auth.status, { error: auth.error });
        const ok = store.unlink(auth.pairId, auth.deviceId);
        if (!ok) return sendJson(res, 410, { error: 'pair_gone' });
        return sendJson(res, 200, { ok: true });
      }

      return sendJson(res, 404, { error: 'not_found' });
    } catch (e) {
      if (e && e.status) return sendJson(res, e.status, { error: e.message });
      logger.error('[sync-server] Request failed:', e && e.message);
      return sendJson(res, 500, { error: 'server_error' });
    }
  });

  server.on('close', () => {
    if (cleanupTimer) clearInterval(cleanupTimer);
  });

  server.store = store;
  server.cleanup = () => store.cleanupExpired();
  return server;
}

if (require.main === module) {
  const config = loadConfig(process.env);
  const server = createSyncServer({ config });
  server.listen(config.port, config.host, () => {
    console.log(`[sync-server] Listening on http://${config.host}:${config.port}`);
  });
}

module.exports = { createSyncServer, sendJson, readJsonBody, STATIC_PAGES };
