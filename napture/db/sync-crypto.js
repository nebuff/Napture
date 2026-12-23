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

function encryptEntry(data, keyHex) {
  const key = Buffer.from(String(keyHex || ''), 'hex');
  if (key.length !== 32) throw new Error('Invalid key');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const json = JSON.stringify(data);
  let ciphertext = cipher.update(json, 'utf8', 'base64');
  ciphertext += cipher.final('base64');
  const tag = cipher.getAuthTag().toString('base64');
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), ciphertext, tag });
}

function decryptEntry(encrypted, keyHex) {
  try {
    const parsed = typeof encrypted === 'string' ? JSON.parse(encrypted) : encrypted;
    if (!parsed || typeof parsed !== 'object') return null;
    const key = Buffer.from(String(keyHex || ''), 'hex');
    if (key.length !== 32) return null;
    const iv = Buffer.from(parsed.iv || '', 'base64');
    const tag = Buffer.from(parsed.tag || '', 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    let json = decipher.update(String(parsed.ciphertext || ''), 'base64', 'utf8');
    json += decipher.final('utf8');
    return JSON.parse(json);
  } catch (e) {
    return null;
  }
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
  encryptPayload,
  decryptPayload
};
