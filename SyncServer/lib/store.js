'use strict';

// Small JSON-file store for the Napture Sync locker.
// It keeps only pair rows and encrypted change pieces. It never sees keys or
// plaintext, so every piece is treated as an opaque string.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SECRET_KEY_BYTES = 32;
const SECRET_SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const PAIR_SCHEME = 2;

function pieceBytes(data) {
  return Buffer.byteLength(String(data), 'utf8');
}

function sameHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  if (left.length === 0 || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

class SyncStore {
  constructor(options = {}) {
    this.file = options.file || path.join(options.dataDir || '.', 'sync.json');
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.pairTtlMs = options.pairTtlMs || 240 * 24 * 60 * 60 * 1000;
    this.linkTtlMs = options.linkTtlMs || 10 * 60 * 1000;
    this.maxPairs = options.maxPairs || 1000;
    this.maxPairPieces = options.maxPairPieces || 50000;
    this.maxPairBytes = options.maxPairBytes || 64 * 1024 * 1024;
    this.maxTotalBytes = options.maxTotalBytes || 512 * 1024 * 1024;
    this.maxPageSize = options.maxPageSize || 500;
    this._needsRewrite = false;
    this._lastCleanupAt = 0;
    this.data = this._load();
    if (this._needsRewrite) {
      this._needsRewrite = false;
      this._save();
    }
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.pairs && typeof parsed.pairs === 'object') {
        const pairs = {};
        for (const [pairId, pair] of Object.entries(parsed.pairs)) {
          if (!pair || typeof pair !== 'object' || Array.isArray(pair)) {
            this._needsRewrite = true;
            continue;
          }
          // Links waiting from the older format cannot be claimed with the
          // current pairing material. Drop them so the code can be shown again.
          const pending = Array.isArray(pair.devices) && pair.devices.length < 2;
          if (pending && pair.codeHash && !pair.lookupId) {
            this._needsRewrite = true;
            continue;
          }
          pairs[pairId] = pair;
        }
        return { ...parsed, pairs: this._normalizePairs(pairs) };
      }
    } catch (e) {
      if (e && e.code !== 'ENOENT') {
        console.error('[sync-server] Could not read data file:', e.message);
      }
    }
    return { pairs: {} };
  }

  _normalizePairs(rawPairs) {
    const pairs = {};
    for (const [pairId, pair] of Object.entries(rawPairs)) {
      if (!pair || typeof pair !== 'object' || Array.isArray(pair)) continue;
      if (!Array.isArray(pair.devices)) continue;
      const devices = pair.devices
        .filter((device) => device && typeof device === 'object' && typeof device.id === 'string' && device.id)
        .map((device) => {
          const out = { id: device.id, name: typeof device.name === 'string' ? device.name : 'Computer' };
          if (typeof device.secretSalt === 'string' && typeof device.secretHash === 'string') {
            out.secretSalt = device.secretSalt;
            out.secretHash = device.secretHash;
          }
          return out;
        });
      if (devices.length === 0) continue;
      const pieces = Array.isArray(pair.pieces)
        ? pair.pieces
          .filter((piece) => piece && typeof piece === 'object' && typeof piece.number === 'number' && Number.isFinite(piece.number) && typeof piece.deviceId === 'string' && typeof piece.data === 'string')
          .map((piece) => ({
            ...piece,
            seenBy: Array.isArray(piece.seenBy)
              ? piece.seenBy.filter((id) => typeof id === 'string')
              : [piece.deviceId]
          }))
        : [];
      const createdAt = Number.isFinite(Number(pair.createdAt)) ? Number(pair.createdAt) : 0;
      const lastUsedAt = Number.isFinite(Number(pair.lastUsedAt)) ? Number(pair.lastUsedAt) : createdAt;
      const lastEntryNumber = Number.isFinite(Number(pair.lastEntryNumber))
        ? Math.max(0, Math.floor(Number(pair.lastEntryNumber)))
        : 0;
      pairs[pairId] = {
        ...pair,
        pairId: typeof pair.pairId === 'string' ? pair.pairId : pairId,
        devices,
        codeHash: typeof pair.codeHash === 'string' ? pair.codeHash : null,
        createdAt,
        lastUsedAt,
        lastEntryNumber,
        pieces
      };
    }
    return pairs;
  }

  _save() {
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = this.file + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
    fs.writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  // Read-only calls only move lastUsedAt in memory. The next real change
  // writes it to disk with the rest of the data, so a pull never rewrites the
  // whole data file.
  _touchPair(pair) {
    pair.lastUsedAt = this.now();
  }

  _hashDeviceSecret(secret, salt) {
    return crypto.scryptSync(String(secret), salt, SECRET_KEY_BYTES, SECRET_SCRYPT).toString('hex');
  }

  _buildDevice(input) {
    if (typeof input.deviceSecret !== 'string' || !input.deviceSecret) {
      const error = new Error('Device secret is required');
      error.code = 'MISSING_DEVICE_SECRET';
      throw error;
    }
    const secretSalt = crypto.randomBytes(16).toString('hex');
    return {
      id: input.deviceId,
      name: input.deviceName,
      secretSalt,
      secretHash: this._hashDeviceSecret(input.deviceSecret, secretSalt)
    };
  }

  verifyDeviceSecret(device, secret) {
    if (!device || typeof secret !== 'string' || !secret) return false;
    if (typeof device.secretSalt !== 'string' || typeof device.secretHash !== 'string') return false;
    let expected;
    try {
      expected = Buffer.from(device.secretHash, 'hex');
    } catch (e) {
      return false;
    }
    if (expected.length !== SECRET_KEY_BYTES) return false;
    let actual;
    try {
      actual = crypto.scryptSync(secret, device.secretSalt, SECRET_KEY_BYTES, SECRET_SCRYPT);
    } catch (e) {
      return false;
    }
    return crypto.timingSafeEqual(expected, actual);
  }

  authenticateDevice(pairId, deviceId, secret) {
    const pair = this.getPair(pairId);
    if (!pair) return { gone: true };
    const device = Array.isArray(pair.devices)
      ? pair.devices.find((entry) => entry && entry.id === deviceId)
      : null;
    if (!device) return { unauthorized: true };
    if (!this.verifyDeviceSecret(device, secret)) return { unauthorized: true };
    return { pair, device };
  }

  _pairUsage(pair) {
    let bytes = 0;
    const pieces = Array.isArray(pair && pair.pieces) ? pair.pieces : [];
    for (const piece of pieces) bytes += pieceBytes(piece.data);
    return { pieces: pieces.length, bytes };
  }

  getUsage() {
    let pairs = 0;
    let pieces = 0;
    let bytes = 0;
    for (const pair of Object.values(this.data.pairs)) {
      pairs += 1;
      const usage = this._pairUsage(pair);
      pieces += usage.pieces;
      bytes += usage.bytes;
    }
    return { pairs, pieces, bytes };
  }

  cleanup() {
    return this.cleanupExpired();
  }

  cleanupExpired() {
    const now = this.now();
    this._lastCleanupAt = now;
    let removed = 0;
    for (const [pairId, pair] of Object.entries(this.data.pairs)) {
      const pending = Array.isArray(pair.devices) && pair.devices.length < 2;
      const deadline = pending
        ? (pair.createdAt || 0) + this.linkTtlMs
        : (pair.lastUsedAt || pair.createdAt || 0) + this.pairTtlMs;
      if (now > deadline) {
        delete this.data.pairs[pairId];
        removed += 1;
      }
    }
    if (removed > 0) this._save();
    return removed;
  }

  _expirePair(pairId) {
    const pair = this.data.pairs[pairId];
    if (!pair) return null;
    const now = this.now();
    const pending = Array.isArray(pair.devices) && pair.devices.length < 2;
    const deadline = pending
      ? (pair.createdAt || 0) + this.linkTtlMs
      : (pair.lastUsedAt || pair.createdAt || 0) + this.pairTtlMs;
    if (now > deadline) {
      delete this.data.pairs[pairId];
      this._save();
      return null;
    }
    return pair;
  }

  createPair(input) {
    this.cleanupExpired();
    const pairId = input.pairId;
    if (this.data.pairs[pairId]) {
      const error = new Error('Pair already exists');
      error.code = 'PAIR_EXISTS';
      throw error;
    }
    if (Object.keys(this.data.pairs).length >= this.maxPairs) {
      const error = new Error('Pair limit reached');
      error.code = 'PAIR_LIMIT';
      throw error;
    }
    const usage = this.getUsage();
    if (usage.bytes >= this.maxTotalBytes) {
      const error = new Error('Storage is full');
      error.code = 'STORAGE_FULL';
      throw error;
    }
    const now = this.now();
    const pair = {
      pairId,
      scheme: PAIR_SCHEME,
      devices: [this._buildDevice(input)],
      lookupId: input.lookupId,
      verifierSalt: input.verifierSalt,
      verifier: input.verifier,
      createdAt: now,
      lastUsedAt: now,
      lastEntryNumber: 0,
      pieces: []
    };
    this.data.pairs[pairId] = pair;
    this._save();
    return pair;
  }

  claimPair(input) {
    this.cleanupExpired();
    const now = this.now();
    for (const pair of Object.values(this.data.pairs)) {
      if (!pair || !Array.isArray(pair.devices) || pair.devices.length !== 1) continue;
      if (!pair.lookupId || !pair.verifier) continue;
      if (pair.lookupId !== input.lookupId) continue;
      if (!sameHex(pair.verifier, input.verifier)) continue;
      if (now > (pair.createdAt || 0) + this.linkTtlMs) continue;
      if (pair.devices[0].id === input.deviceId) continue;
      pair.devices.push(this._buildDevice(input));
      pair.lookupId = null;
      pair.verifierSalt = null;
      pair.verifier = null;
      pair.linkedAt = now;
      pair.lastUsedAt = now;
      this._save();
      return pair;
    }
    return null;
  }

  getPair(pairId) {
    // Expiry only needs to sweep the whole store once a second; the requested
    // pair is still checked on every call.
    const now = this.now();
    if (now - this._lastCleanupAt >= 1000) this.cleanupExpired();
    return this._expirePair(pairId);
  }

  getPairForDevice(pairId, deviceId) {
    const pair = this.getPair(pairId);
    if (!pair) return null;
    if (!Array.isArray(pair.devices) || !pair.devices.some((device) => device.id === deviceId)) return null;
    return pair;
  }

  addEntries(pairId, deviceId, entries) {
    const pair = this.getPairForDevice(pairId, deviceId);
    if (!pair) return null;
    if (pair.devices.length < 2) return { error: 'NOT_LINKED' };
    const current = pair.lastEntryNumber || 0;
    const numbered = entries.filter((entry) => entry && typeof entry === 'object');
    if (numbered.length > 0 && numbered.length !== entries.length) {
      return { error: 'BAD_REQUEST' };
    }
    if (numbered.length === entries.length) {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (typeof entry.data !== 'string' || !entry.data || !Number.isInteger(entry.number) || entry.number <= 0) {
          return { error: 'BAD_REQUEST' };
        }
        if (entry.number !== current + i + 1) {
          return { error: 'number_conflict', lastEntryNumber: current };
        }
      }
    }
    const usage = this._pairUsage(pair);
    let addedBytes = 0;
    for (const entry of entries) {
      addedBytes += pieceBytes(typeof entry === 'string' ? entry : entry.data);
    }
    if (usage.pieces + entries.length > this.maxPairPieces) {
      return { error: 'pair_quota_exceeded', reason: 'pieces' };
    }
    if (usage.bytes + addedBytes > this.maxPairBytes) {
      return { error: 'pair_quota_exceeded', reason: 'bytes' };
    }
    const total = this.getUsage();
    if (total.bytes + addedBytes > this.maxTotalBytes) {
      return { error: 'storage_full' };
    }
    const now = this.now();
    const numbers = [];
    if (numbered.length === entries.length) {
      for (const entry of entries) {
        pair.lastEntryNumber = entry.number;
        pair.pieces.push({
          number: entry.number,
          deviceId,
          data: entry.data,
          seenBy: [deviceId]
        });
        numbers.push(entry.number);
      }
    } else {
      for (const data of entries) {
        pair.lastEntryNumber = (pair.lastEntryNumber || 0) + 1;
        pair.pieces.push({
          number: pair.lastEntryNumber,
          deviceId,
          data,
          seenBy: [deviceId]
        });
        numbers.push(pair.lastEntryNumber);
      }
    }
    pair.lastUsedAt = now;
    this._save();
    return { numbers, lastEntryNumber: pair.lastEntryNumber };
  }

  getEntries(pairId, deviceId, since, limit = 0) {
    const pair = this.getPairForDevice(pairId, deviceId);
    if (!pair) return null;
    if (pair.devices.length < 2) return { error: 'NOT_LINKED' };
    this._touchPair(pair);
    const from = Number.isFinite(since) && since > 0 ? since : 0;
    const max = Number.isFinite(limit) && limit > 0
      ? Math.min(Math.floor(limit), this.maxPageSize)
      : this.maxPageSize;
    // Pieces are stored in entry number order, so a single ordered scan is
    // enough; sorting the whole list on every poll is wasted work.
    const selected = [];
    let hasMore = false;
    const pieces = Array.isArray(pair.pieces) ? pair.pieces : [];
    for (const piece of pieces) {
      if (piece.number <= from || piece.deviceId === deviceId) continue;
      if (selected.length >= max) {
        hasMore = true;
        break;
      }
      selected.push(piece);
    }
    const entries = selected.map((piece) => ({ number: piece.number, deviceId: piece.deviceId, data: piece.data }));
    return {
      entries,
      hasMore,
      lastEntryNumber: pair.lastEntryNumber || 0,
      lastUsedAt: pair.lastUsedAt
    };
  }

  confirm(pairId, deviceId, upTo) {
    const pair = this.getPairForDevice(pairId, deviceId);
    if (!pair) return null;
    if (pair.devices.length < 2) return { error: 'NOT_LINKED' };
    const limit = Number.isFinite(upTo) ? upTo : 0;
    let dropped = 0;
    let changed = false;
    const kept = [];
    for (const piece of pair.pieces || []) {
      if (piece.number <= limit && piece.deviceId !== deviceId) {
        if (!Array.isArray(piece.seenBy)) piece.seenBy = [piece.deviceId];
        if (!piece.seenBy.includes(deviceId)) {
          piece.seenBy.push(deviceId);
          changed = true;
        }
      }
      if (piece.deviceId !== deviceId && Array.isArray(piece.seenBy) && piece.seenBy.length >= 2) {
        dropped += 1;
        changed = true;
        continue;
      }
      kept.push(piece);
    }
    if (changed) {
      pair.pieces = kept;
      pair.lastUsedAt = this.now();
      this._save();
    } else {
      this._touchPair(pair);
    }
    return {
      ok: true,
      dropped,
      lastEntryNumber: pair.lastEntryNumber || 0,
      lastUsedAt: pair.lastUsedAt
    };
  }

  unlink(pairId, deviceId) {
    const pair = this.getPairForDevice(pairId, deviceId);
    if (!pair) return false;
    delete this.data.pairs[pairId];
    this._save();
    return true;
  }

  getPairStatus(pairId, deviceId) {
    const pair = this.getPairForDevice(pairId, deviceId);
    if (!pair) return null;
    return {
      pairId: pair.pairId,
      devices: pair.devices.map((device) => ({ id: device.id, name: device.name })),
      linked: pair.devices.length === 2,
      lastEntryNumber: pair.lastEntryNumber || 0,
      lastUsedAt: pair.lastUsedAt,
      createdAt: pair.createdAt
    };
  }
}

module.exports = { SyncStore };
