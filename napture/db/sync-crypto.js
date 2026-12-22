'use strict';

// Napture Sync v1 client cryptography.
// The link code is typed into both computers. The key is derived from the code
// and the pair id, and stays on the computers. The server only receives a hash
// of the code and encrypted entry strings.

const crypto = require('crypto');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const KEY_ITERATIONS = 120000;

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
  CODE_LENGTH,
  generateLinkCode,
  normalizeLinkCode,
  hashLinkCode,
  deriveKey,
  encryptEntry,
  decryptEntry,
  encryptPayload,
  decryptPayload
};
