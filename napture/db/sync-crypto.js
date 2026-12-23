'use strict';

// Napture Sync v1 client cryptography.
// The link code is typed into both computers. The key is derived from the code
// and the pair id, and stays on the computers. The server only receives a hash
// of the code and encrypted entry strings.

const crypto = require('crypto');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const KEY_ITERATIONS = 120000;
const ENTRY_VERSION = 2;

function generateLinkCode() {
  let raw = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    raw += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return raw.slice(0, 4) + '-' + raw.slice(4);
}

function normalizeLinkCode(code) {
  const clean = String(code == null ? '' : code)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (clean.length !== CODE_LENGTH) return '';
  return clean.slice(0, 4) + '-' + clean.slice(4);
}

function hashLinkCode(code) {
  const normalized = normalizeLinkCode(code);
  if (!normalized) throw new Error('Invalid link code');
  return crypto.createHash('sha256')
    .update('napture-sync-link-v1:' + normalized)
    .digest('hex');
}

function deriveKey(code, pairId) {
  const normalized = normalizeLinkCode(code);
  if (!normalized || !pairId) throw new Error('Invalid link code or pair id');
  return crypto.pbkdf2Sync(
    normalized,
    'napture-sync-key-v1:' + String(pairId),
    KEY_ITERATIONS,
    32,
    'sha256'
  ).toString('hex');
}

function normalizeBinding(binding) {
  if (!binding || typeof binding !== 'object') return null;
  const pairId = typeof binding.pairId === 'string' ? binding.pairId : '';
  const itemId = typeof binding.itemId === 'string' ? binding.itemId : '';
  const number = binding.number;
  if (!pairId || !itemId || !Number.isInteger(number) || number < 0) return null;
  return { pairId, itemId, number };
}

// The pair id, item id and entry number are part of the authenticated data.
// The same fields are also kept in the envelope so the reader can compare them
// with where the entry came from before it tries to open it.
function entryAad(bound) {
  return JSON.stringify(['napture-sync-entry-v2', bound.pairId, bound.itemId, bound.number]);
}

function encryptEntry(data, keyHex, binding) {
  const bound = normalizeBinding(binding);
  if (!bound) throw new Error('Missing entry binding');
  const key = Buffer.from(String(keyHex || ''), 'hex');
  if (key.length !== 32) throw new Error('Invalid key');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(entryAad(bound), 'utf8'));
  const json = JSON.stringify(data);
  let ciphertext = cipher.update(json, 'utf8', 'base64');
  ciphertext += cipher.final('base64');
  const tag = cipher.getAuthTag().toString('base64');
  return JSON.stringify({
    v: ENTRY_VERSION,
    pairId: bound.pairId,
    itemId: bound.itemId,
    number: bound.number,
    iv: iv.toString('base64'),
    ciphertext,
    tag
  });
}

function decryptEntryDetailed(encrypted, keyHex, expected) {
  try {
    const parsed = typeof encrypted === 'string' ? JSON.parse(encrypted) : encrypted;
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, reason: 'unreadable entry' };
    }
    if (parsed.v !== ENTRY_VERSION) {
      return { ok: false, reason: 'missing bound data' };
    }
    const bound = normalizeBinding(parsed);
    if (!bound) {
      return { ok: false, reason: 'missing bound data' };
    }
    if (expected && typeof expected === 'object') {
      if (typeof expected.pairId === 'string' && expected.pairId !== bound.pairId) {
        return { ok: false, reason: 'pair id does not match' };
      }
      if (typeof expected.number === 'number' && expected.number !== bound.number) {
        return { ok: false, reason: 'entry number does not match' };
      }
      if (typeof expected.itemId === 'string' && expected.itemId !== bound.itemId) {
        return { ok: false, reason: 'item id does not match' };
      }
    }
    const key = Buffer.from(String(keyHex || ''), 'hex');
    if (key.length !== 32) return { ok: false, reason: 'unreadable entry' };
    const iv = Buffer.from(parsed.iv || '', 'base64');
    const tag = Buffer.from(parsed.tag || '', 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(entryAad(bound), 'utf8'));
    decipher.setAuthTag(tag);
    let json = decipher.update(String(parsed.ciphertext || ''), 'base64', 'utf8');
    json += decipher.final('utf8');
    const payload = JSON.parse(json);
    if (!payload || typeof payload !== 'object') {
      return { ok: false, reason: 'unreadable entry' };
    }
    if (typeof payload.itemId === 'string' && payload.itemId !== bound.itemId) {
      return { ok: false, reason: 'item id does not match' };
    }
    return { ok: true, payload, binding: bound };
  } catch (e) {
    return { ok: false, reason: 'unreadable entry' };
  }
}

function decryptEntry(encrypted, keyHex, expected) {
  const result = decryptEntryDetailed(encrypted, keyHex, expected);
  return result.ok ? result.payload : null;
}

// Older callers expect an object with the AES-GCM fields. Kept so existing
// code and tests that use these helpers keep working.
function encryptPayload(data, keyHex) {
  const key = Buffer.from(String(keyHex || ''), 'hex');
  if (key.length !== 32) throw new Error('Invalid key');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  let ciphertext = cipher.update(JSON.stringify(data), 'utf8', 'base64');
  ciphertext += cipher.final('base64');
  return {
    iv: iv.toString('base64'),
    ciphertext,
    tag: cipher.getAuthTag().toString('base64')
  };
}

function decryptPayload(encryptedObj, keyHex) {
  try {
    const key = Buffer.from(String(keyHex || ''), 'hex');
    if (key.length !== 32) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(encryptedObj.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(encryptedObj.tag, 'base64'));
    let json = decipher.update(encryptedObj.ciphertext, 'base64', 'utf8');
    json += decipher.final('utf8');
    return JSON.parse(json);
  } catch (e) {
    return null;
  }
}

module.exports = {
  CODE_ALPHABET,
  CODE_LENGTH,
  generateLinkCode,
  normalizeLinkCode,
  hashLinkCode,
  deriveKey,
  encryptEntry,
  decryptEntry,
  decryptEntryDetailed,
  encryptPayload,
  decryptPayload
};
