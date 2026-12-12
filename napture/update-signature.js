'use strict';

// Update signature checking.
//
// Every update file Napture may install is published with a detached Ed25519
// signature next to it: a release asset named `NAME.sig` that holds the
// signature as base64 text. The check below reads the bytes on disk, so a value
// taken from the server can never stand in for the real file.
//
// The public key is pinned here and nowhere else. Replace the value below with
// the maintainer public key before the first signed release. See
// docs/UPDATE_SIGNING.md. The private key never goes in this repository.
const PINNED_UPDATE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAz4Em4YcHcxFXcNWNild4oZ3sK8TTyvx4sfM+HrSynYc=
-----END PUBLIC KEY-----`;

// Shown to the user for every failure. A bad file is deleted before this text
// reaches the updater card, so one sentence covers all cases.
const UPDATE_UNVERIFIED_MESSAGE = 'This update could not be verified, so it was not installed.';

// Detached signature asset that must sit next to each release file.
const SIGNATURE_SUFFIX = '.sig';

// Extra bytes around base64 are tolerated (a trailing newline is normal), but a
// real Ed25519 signature is always 64 bytes.
const ED25519_SIGNATURE_BYTES = 64;

function decodeUriPart(value) {
  try {
    return decodeURIComponent(value);
  } catch (e) {
    return value;
  }
}

// The signature asset sits next to the package in the same release. A
// browser_download_url can carry a query string, and its last path segment can
// differ from the asset name GitHub stored, so the name comes from the release
// asset when the caller knows it. Only the last segment is replaced; the query
// and fragment are dropped.
function signatureUrlFor(downloadUrl, assetName) {
  if (!downloadUrl || typeof downloadUrl !== 'string') return '';
  let parsed;
  try {
    parsed = new URL(downloadUrl);
  } catch (e) {
    return downloadUrl + SIGNATURE_SUFFIX;
  }
  const segments = parsed.pathname.split('/');
  const urlName = segments.pop() || '';
  const knownName = typeof assetName === 'string' ? assetName.trim() : '';
  const baseName = (knownName || urlName).split(/[\\/]/).pop();
  if (!baseName) return '';
  const signatureName = decodeUriPart(baseName) + SIGNATURE_SUFFIX;
  const directory = segments.join('/');
  return `${parsed.origin}${directory}/${encodeURIComponent(signatureName)}`;
}

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  return null;
}

// Turns the published signature text into the raw 64 bytes, or null when it is
// not a usable signature.
function decodeSignature(signature) {
  // Raw bytes are accepted when they are already a signature. Anything else
  // that is bytes is the text of a `.sig` file read from disk, so it goes
  // through the same base64 path as the downloaded asset.
  if (Buffer.isBuffer(signature) || signature instanceof Uint8Array) {
    if (signature.length === ED25519_SIGNATURE_BYTES) return Buffer.from(signature);
    signature = Buffer.from(signature).toString('utf8');
  }
  if (typeof signature !== 'string') return null;
  const compact = signature.replace(/\s+/g, '');
  if (!compact) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) return null;
  let bytes;
  try {
    bytes = Buffer.from(compact, 'base64');
  } catch (e) {
    return null;
  }
  return bytes.length === ED25519_SIGNATURE_BYTES ? bytes : null;
}

function loadPublicKey(publicKeyPem) {
  const pem = typeof publicKeyPem === 'string' ? publicKeyPem.trim() : '';
  if (!pem) return { error: 'no-pinned-key' };
  let key;
  try {
    key = require('crypto').createPublicKey(pem);
  } catch (e) {
    return { error: 'bad-public-key' };
  }
  if (key.asymmetricKeyType !== 'ed25519') return { error: 'bad-public-key' };
  return { key };
}

function isUpdateSigningConfigured(publicKeyPem = PINNED_UPDATE_PUBLIC_KEY_PEM) {
  return loadPublicKey(publicKeyPem).key !== undefined;
}

/**
 * Checks the exact bytes that would be installed against the detached
 * signature and the pinned key.
 *
 * @param {Buffer|Uint8Array|string} data  the downloaded file bytes
 * @param {string|Buffer} signature        the `.sig` asset contents (base64)
 * @param {string} [publicKeyPem]          defaults to the pinned key
 * @returns {{ok: boolean, reason?: string, message?: string}}
 */
function verifyUpdateSignature(data, signature, publicKeyPem = PINNED_UPDATE_PUBLIC_KEY_PEM) {
  const bytes = toBuffer(data);
  if (!bytes) return { ok: false, reason: 'unreadable-file', message: UPDATE_UNVERIFIED_MESSAGE };

  const { key, error } = loadPublicKey(publicKeyPem);
  if (!key) return { ok: false, reason: error, message: UPDATE_UNVERIFIED_MESSAGE };

  const signatureBytes = decodeSignature(signature);
  if (!signatureBytes) {
    // An absent signature and a malformed one both mean "not proven".
    const reason = signature == null || signature === '' ? 'missing-signature' : 'bad-signature';
    return { ok: false, reason, message: UPDATE_UNVERIFIED_MESSAGE };
  }

  let valid = false;
  try {
    valid = require('crypto').verify(null, bytes, key, signatureBytes);
  } catch (e) {
    return { ok: false, reason: 'signature-error', message: UPDATE_UNVERIFIED_MESSAGE };
  }
  if (!valid) return { ok: false, reason: 'signature-mismatch', message: UPDATE_UNVERIFIED_MESSAGE };
  return { ok: true };
}

/**
 * Signs file bytes with the maintainer Ed25519 private key and returns the
 * base64 signature. Used by scripts/sign-update.js; never called by the app.
 */
function signUpdateBytes(data, privateKeyPem) {
  const bytes = toBuffer(data);
  if (!bytes) throw new Error('Nothing to sign.');
  const pem = typeof privateKeyPem === 'string' ? privateKeyPem.trim() : '';
  if (!pem) throw new Error('A private key is required to sign an update.');
  const key = require('crypto').createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error('The update signing key must be Ed25519.');
  }
  return require('crypto').sign(null, bytes, key).toString('base64');
}

module.exports = {
  PINNED_UPDATE_PUBLIC_KEY_PEM,
  UPDATE_UNVERIFIED_MESSAGE,
  SIGNATURE_SUFFIX,
  ED25519_SIGNATURE_BYTES,
  signatureUrlFor,
  decodeSignature,
  isUpdateSigningConfigured,
  verifyUpdateSignature,
  signUpdateBytes
};
