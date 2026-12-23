'use strict';

// Napture Sync v2 client cryptography.
// The link code is typed into the other computer. The encryption key is
// derived from the code and the pair id, and stays on the computers. The server
// only receives one-way lookup and verifier values while a link waits, plus
// encrypted entry strings.

const crypto = require('crypto');

// Crockford-style alphabet: no I, L, O or U. O is read as 0 and I/L as 1.
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_DATA_LENGTH = 24;
const CODE_LENGTH = CODE_DATA_LENGTH + 1;
const CODE_GROUP_LENGTH = 5;
const LINK_VERSION = 2;
const ENTRY_VERSION = 2;
const KEY_ITERATIONS = 210000;
const VERIFIER_ITERATIONS = 210000;
const CHECK_WEIGHTS = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23];

function formatLinkCode(value) {
  const clean = String(value == null ? '' : value);
  const groups = [];
  for (let i = 0; i < clean.length; i += CODE_GROUP_LENGTH) {
    groups.push(clean.slice(i, i + CODE_GROUP_LENGTH));
  }
  return groups.join('-');
}

function canonicalizeLinkCode(value) {
  return String(value == null ? '' : value)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

function computeCheckChar(data) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const index = CODE_ALPHABET.indexOf(data[i]);
    if (index < 0) return '';
    sum = (sum + index * CHECK_WEIGHTS[i % CHECK_WEIGHTS.length]) % CODE_ALPHABET.length;
  }
  return CODE_ALPHABET[sum];
}

function generateLinkCode() {
  let data = '';
  for (let i = 0; i < CODE_DATA_LENGTH; i++) {
    data += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return formatLinkCode(data + computeCheckChar(data));
}

function normalizeLinkCode(code) {
  const clean = canonicalizeLinkCode(code);
  if (clean.length !== CODE_LENGTH) return '';
  for (let i = 0; i < clean.length; i++) {
    if (!CODE_ALPHABET.includes(clean[i])) return '';
  }
  const data = clean.slice(0, CODE_DATA_LENGTH);
  const check = computeCheckChar(data);
  if (!check || check !== clean[CODE_DATA_LENGTH]) return '';
  return formatLinkCode(clean);
}

function isValidLinkCode(code) {
  return !!normalizeLinkCode(code);
}

function looksLikePreviousLinkCode(code) {
  const clean = String(code == null ? '' : code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return clean.length === 8 && /^[A-Z2-9]+$/.test(clean);
}

function requireNormalizedCode(code) {
  const normalized = normalizeLinkCode(code);
  if (!normalized) throw new Error('Invalid link code');
  return normalized;
}

function deriveLookupId(code) {
  const normalized = requireNormalizedCode(code);
  return crypto.createHmac('sha256', normalized)
    .update('napture-sync-lookup-v2')
    .digest('hex');
}

function deriveVerifierSalt(lookupId) {
  return crypto.createHash('sha256')
    .update('napture-sync-verifier-salt-v2:' + String(lookupId || ''))
    .digest('hex')
    .slice(0, 32);
}

function deriveVerifier(code, salt) {
  const normalized = requireNormalizedCode(code);
  const useSalt = salt || deriveVerifierSalt(deriveLookupId(normalized));
  return crypto.pbkdf2Sync(
    normalized,
    useSalt,
    VERIFIER_ITERATIONS,
    32,
    'sha256'
  ).toString('hex');
}

function derivePairingValues(code) {
  const normalized = requireNormalizedCode(code);
  const lookupId = deriveLookupId(normalized);
  const salt = deriveVerifierSalt(lookupId);
  const verifier = deriveVerifier(normalized, salt);
  return { lookupId, salt, verifier };
}

function deriveKey(code, pairId) {
  const normalized = normalizeLinkCode(code);
  if (!normalized || !pairId) throw new Error('Invalid link code or pair id');
  return crypto.pbkdf2Sync(
    normalized,
    'napture-sync-key-v2:' + String(pairId),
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
  CODE_DATA_LENGTH,
  CODE_LENGTH,
  LINK_VERSION,
  KEY_ITERATIONS,
  VERIFIER_ITERATIONS,
  formatLinkCode,
  computeCheckChar,
  generateLinkCode,
  normalizeLinkCode,
  isValidLinkCode,
  looksLikePreviousLinkCode,
  deriveLookupId,
  deriveVerifierSalt,
  deriveVerifier,
  derivePairingValues,
  deriveKey,
  encryptEntry,
  decryptEntry,
  decryptEntryDetailed,
  encryptPayload,
  decryptPayload
};
