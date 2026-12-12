// CRX3 signature verification.
// The Chrome Web Store serves a CRX3 package: a protobuf header that carries the
// signing key, its proofs and the signed header data, followed by the zip.
// Chromium hashes the extension ID from the proof key and verifies a SHA-256
// signature over "CRX3 SignedData\0", the signed header length, the signed
// header and the zip bytes. Without that check a modified package still has a
// valid-looking key, so the caller must verify before extracting anything.

const crypto = require('crypto');

const CRX_MAGIC = 'Cr24';
const CRX3_VERSION = 3;
const SIGNATURE_CONTEXT = Buffer.concat([Buffer.from('CRX3 SignedData', 'binary'), Buffer.from([0])]);
const MAX_HEADER_BYTES = 8 * 1024 * 1024;

const EXTENSION_UNVERIFIED_MESSAGE = 'This extension failed its signature check, so it was not installed.';

function readVarint(buffer, offset) {
  let result = 0;
  let shift = 0;
  while (offset < buffer.length && shift < 64) {
    const byte = buffer[offset++];
    result += (byte & 0x7f) * Math.pow(2, shift);
    if (!(byte & 0x80)) return { value: result, offset };
    shift += 7;
  }
  return null;
}

// Minimal protobuf reader: returns { fieldNumber: [bytes or varint values] }.
function parseProtoFields(buffer) {
  const fields = {};
  let offset = 0;
  while (offset < buffer.length) {
    const tag = readVarint(buffer, offset);
    if (!tag) break;
    offset = tag.offset;
    const wireType = tag.value & 0x07;
    const fieldNumber = tag.value >>> 3;
    if (wireType === 2) {
      const length = readVarint(buffer, offset);
      if (!length) break;
      offset = length.offset;
      if (offset + length.value > buffer.length) break;
      const value = buffer.slice(offset, offset + length.value);
      offset += length.value;
      (fields[fieldNumber] = fields[fieldNumber] || []).push(value);
    } else if (wireType === 0) {
      const value = readVarint(buffer, offset);
      if (!value) break;
      offset = value.offset;
      (fields[fieldNumber] = fields[fieldNumber] || []).push(value.value);
    } else {
      break;
    }
  }
  return fields;
}

// Chromium turns the first 16 bytes of SHA-256(public key) into the 32-character
// store ID, one 'a'..'p' letter per nibble.
function extensionIdFromBytes(bytes) {
  let id = '';
  for (let i = 0; i < 16 && i < bytes.length; i++) {
    id += String.fromCharCode(97 + (bytes[i] >> 4)) + String.fromCharCode(97 + (bytes[i] & 0x0f));
  }
  return id;
}

function extensionIdFromPublicKey(publicKey) {
  return extensionIdFromBytes(crypto.createHash('sha256').update(publicKey).digest());
}

function readCrx3Parts(crxBuffer) {
  if (!Buffer.isBuffer(crxBuffer) || crxBuffer.length < 12) return null;
  if (crxBuffer.slice(0, 4).toString('ascii') !== CRX_MAGIC) return null;
  if (crxBuffer.readUInt32LE(4) !== CRX3_VERSION) return null;
  const headerLength = crxBuffer.readUInt32LE(8);
  if (headerLength < 1 || headerLength > MAX_HEADER_BYTES) return null;
  if (12 + headerLength >= crxBuffer.length) return null;
  return {
    header: crxBuffer.slice(12, 12 + headerLength),
    zip: crxBuffer.slice(12 + headerLength)
  };
}

// CRX3 carries two proof lists: field 2 is RSA, field 3 is ECDSA. Each proof
// holds the public key (field 1) and its signature (field 2).
function readProofs(fields) {
  const proofs = [];
  for (const [fieldNumber, type] of [[2, 'rsa'], [3, 'ecdsa']]) {
    for (const raw of fields[fieldNumber] || []) {
      const proof = parseProtoFields(raw);
      const publicKey = proof[1] && proof[1][0];
      const signature = proof[2] && proof[2][0];
      if (!publicKey || !signature) continue;
      proofs.push({ type, publicKey, signature });
    }
  }
  return proofs;
}

function signedDataFor(parts, signedHeaderData) {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(signedHeaderData.length, 0);
  return Buffer.concat([SIGNATURE_CONTEXT, length, signedHeaderData, parts.zip]);
}

function verifyProof(proof, data) {
  try {
    const key = crypto.createPublicKey({ key: proof.publicKey, format: 'der', type: 'spki' });
    return crypto.verify('sha256', data, key, proof.signature) === true;
  } catch (e) {
    return false;
  }
}

// Verifies a CRX3 package. `expectedId` is the store ID the user asked for; the
// signed header and the proof key must both hash to it. Fails closed for CRX2,
// a missing proof, a proof key that does not match the header, or a bad
// signature.
function verifyCrx3Signature(crxBuffer, expectedId) {
  const parts = readCrx3Parts(crxBuffer);
  if (!parts) {
    return { ok: false, reason: 'not-crx3', publicKey: null, crxId: null };
  }

  const fields = parseProtoFields(parts.header);
  const signedHeaderData = fields[10000] && fields[10000][0];
  if (!signedHeaderData) {
    return { ok: false, reason: 'missing-signed-header', publicKey: null, crxId: null };
  }

  const signedFields = parseProtoFields(signedHeaderData);
  const crxIdBytes = signedFields[1] && signedFields[1][0];
  const crxId = crxIdBytes ? extensionIdFromBytes(crxIdBytes) : null;

  if (expectedId && crxId && crxId !== expectedId) {
    return { ok: false, reason: 'id-mismatch', publicKey: null, crxId };
  }

  const proofs = readProofs(fields);
  if (!proofs.length) {
    return { ok: false, reason: 'missing-proof', publicKey: null, crxId };
  }

  // A store package can list an older publisher key next to the current one.
  // Only a key that hashes to the ID we install is allowed to sign it.
  const wantedId = expectedId || crxId;
  const candidates = wantedId
    ? proofs.filter((proof) => extensionIdFromPublicKey(proof.publicKey) === wantedId)
    : proofs;
  if (!candidates.length) {
    return { ok: false, reason: 'no-proof-for-key', publicKey: null, crxId };
  }

  const data = signedDataFor(parts, signedHeaderData);
  const valid = candidates.find((proof) => verifyProof(proof, data));
  if (!valid) {
    return { ok: false, reason: 'bad-signature', publicKey: null, crxId };
  }

  return {
    ok: true,
    reason: null,
    publicKey: valid.publicKey,
    crxId: crxId || extensionIdFromPublicKey(valid.publicKey),
    proofType: valid.type
  };
}

module.exports = {
  verifyCrx3Signature,
  extensionIdFromPublicKey,
  extensionIdFromBytes,
  EXTENSION_UNVERIFIED_MESSAGE
};
