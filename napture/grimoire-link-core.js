// SPDX-License-Identifier: MIT
// Copyright (c) 2026 the Grimoire authors
//
// Copied into Napture unchanged from Grimoire commit 6db99a89a24cc5aa92d7a3b0562a1b00bec904c8
// (docs/link-protocol/js/grimoire-link-core.js). Change it in Grimoire first and copy it again, so the
// Kindle side and this file keep one specification; tests/browser/grimoire-link-core.test.js runs the
// module's own checks against tests/browser/fixtures/grimoire-link-vectors.json from the same commit.
//
// grimoire-link-core.js: the computer's side of the Grimoire link protocol, version 2 (grimoire-link/2),
// as LINK-PROTOCOL.md in the Grimoire repository specifies it. One CommonJS file, Node's built-in `crypto`
// only, for Electron's main process. It opens no socket and touches no file: the app passes in a `send`
// function and keeps the pairing record (encrypted with Electron safeStorage) itself.
//
// ---------------------------------------------------------------------------------------------------------
// API
//
//   const core = require('./grimoire-link-core');
//   const link = core.createLink({ send });           // send: see "The send function" below
//
// Discovery (pure helpers; the app owns the UDP socket on core.DISCOVERY_PORT, 47823):
//   core.discoveryProbes()        -> [Buffer, Buffer]  broadcast both while looking for a Kindle to pair;
//                                    the second only finds Kindles that need a Grimoire update
//   core.parseDatagram(buf, rinfo)-> { kind: 'card', name, host, port }          a Kindle with its pairing card open
//                                  | { kind: 'old-kindle', name, host, error }   an older Grimoire: show error.message
//                                  | null                                         anything else
//
// Pairing (one attempt per click on Pair; no retries happen inside):
//   const attempt = link.pair({ host, port, computerId, computerName });
//       computerId: core.newDeviceId() once, kept in settings (not secret)
//       computerName: core.cleanName(os.hostname()) or the user's choice
//   const { numberText, kindleName } = await attempt.begin();
//       SHOW numberText ("012 345") large, with kindleName, and the question
//       "Does the Kindle show the same number?". Keep Confirm disabled for now.
//   await attempt.reveal();      the Kindle now shows its number: enable Confirm and Cancel
//   const { record, kindleId, kindleName } = await attempt.confirm();   the user pressed Confirm
//       record is a string holding the long-term key: store only
//       safeStorage.encryptString(record), never the string itself
//   attempt.cancel();            the user pressed Cancel, or closed the screen (any time)
//
// Sessions (one per paired Kindle; started and restarted on demand):
//   const s = link.session(safeStorage.decryptString(stored), { host, port });
//   await s.library()                         -> { revision, notebooks, folders }
//   await s.cover(notebookId)                 -> Buffer (PNG)
//   await s.page(notebookId, page, layer)     -> Buffer (PNG); layer 'ink' | 'paper' | undefined
//   await s.folderIcon(folderPath)            -> Buffer (PNG)
//   await s.events(revision)                  -> { revision, changed }   held up to 25 s by the Kindle
//   await s.pushPdf({ name, size, source, onState, signal })   -> { name }
//       source: a Buffer, or an async iterable of Buffers (fs.createReadStream(file)) of exactly size bytes;
//       onState('asking' | 'sending'): while 'asking', SHOW "Waiting for the Kindle" with Cancel
//   await s.liveStart({ onState, signal })    -> { origin, path, cookie: { name, value } }
//       the same shape the Live pane takes today; onState('asking'): SHOW "Allow on the Kindle to start
//       watching". The Live page and its frames are NOT encrypted (see Known limits in the spec).
//   await s.liveStop()                        when the Live pane closes
//   s.find()                                  -> { datagram, check(buf, rinfo) -> { host, port } | null }
//       when the Kindle cannot be reached: send datagram by broadcast and to the last address, pass
//       datagrams that come back to check() for 5 s, then s.moveTo(host, port) and save the address
//   await s.unpair()                          then delete the stored record whatever the result
//   await s.end()                             when the app closes the link
//
// Every failure is a core.LinkError: err.code is a stable code for logic, err.message a stable English
// sentence for the user (shown as is). Codes the app acts on:
//   'unknown-peer'  the Kindle does not know this computer: offer to pair again, but KEEP the record until
//                   the user decides (the error is not authenticated)
//   'old-kindle'    the Kindle runs an older Grimoire;  'newer-kindle'  Napture needs an update
//   'offline'       no answer; the app may run s.find() and try again
//   'pair-busy', 'pair-wait'   another attempt is running / too many attempts this minute
// Arguments of the wrong type throw TypeError (a bug in the caller, not a user-facing failure).
//
// The send function: async ({ host, port, method, path, headers, body, timeoutMs }) ->
//   { status, headers, body }. Send exactly these headers (Node adds Host and, with agent: false,
//   Connection: close), use http.request with agent: false, connect to the IP literal given, write body
//   (a Buffer, or for a PDF an async iterable of Buffers; Content-Length is always set), and resolve with
//   the whole answer body as a Buffer, refusing to buffer more than core.ANSWER_WIRE_MAX bytes. Reject on
//   network errors and on timeoutMs. Never call it from a renderer.
// ---------------------------------------------------------------------------------------------------------

'use strict';

const crypto = require('crypto');

const VERSION = 2;
const PROTOCOL = 'grimoire-link/2';
const DISCOVERY_PORT = 47823;
const PREFIX = '/link/v2/';

const RECORD_MAX = 65536;
const TAG = 16;
const HEAD_PAD = 256;
const REQUEST_HEAD_MAX = 1024;
const ANSWER_HEAD_MAX = 8192;
const COUNTER_MAX = 0xffffffff;
const SESSION_MAX_MS = 4 * 60 * 60 * 1000;
const SESSION_BYTES_MAX = 2 ** 36;
const IN_FLIGHT_MAX = 4;
const PDF_MIN = 5;
const PDF_MAX = 67108864;
const ANSWER_WIRE_MAX = 17 * 1024 * 1024;

const PAIR_PER_MINUTE = 3;
const PAIR_POLL_MS = 500;
const PAIR_TIMEOUT_MS = 150000;
const LIVE_POLL_MS = 500;
const LIVE_WAIT_MS = 60000;
const PUSH_POLL_MS = 1000;
const PUSH_ASK_MS = 130000;
const FIND_WINDOW_MS = 5000;
const REQUEST_TIMEOUT_MS = 15000;
const EVENTS_TIMEOUT_MS = 35000;
const PUSH_BODY_TIMEOUT_MS = 630000;

const CARD_PREFIX = 'GRIMOIRE-LINK-CARD/2 ';
const PROBE_TEXT = 'GRIMOIRE-LINK-PROBE/2';
const LEGACY_PROBE = 'GRIMOIRE-LINK-PROBE/1';
const LEGACY_PREFIX = 'GRIMOIRE-LINK/1 ';
const FIND_PREFIX = 'GRIMOIRE-LINK-FIND/2 ';

// ---- errors ----

const TEXT = {
  offline: 'The Kindle did not answer. Check that it is awake and on the same network.',
  off: 'Link to Napture is off on the Kindle. Turn it on in Grimoire\'s Settings on the Kindle.',
  'old-kindle': 'This Kindle runs an older Grimoire. Update Grimoire on the Kindle, then pair again.',
  'newer-kindle': 'This Kindle runs a newer Grimoire. Update Napture, then pair again.',
  'no-card': 'Open Pair a computer in Grimoire\'s Settings on the Kindle, then try again.',
  'pair-failed': 'Pairing did not complete. Open Pair a computer on the Kindle again and start over.',
  'pair-another': 'Another computer tried to pair at the same time. Open Pair a computer on the Kindle again.',
  'pair-cancelled': 'Pairing was cancelled on the Kindle.',
  'pair-timeout': 'Pairing timed out. Open Pair a computer on the Kindle again.',
  'pair-busy': 'A pairing is already under way.',
  'pair-wait': 'Too many pairing attempts. Wait a minute, then try again.',
  cancelled: 'Cancelled.',
  asleep: 'The Kindle went to sleep. Wake it and try again.',
  storage: 'The Kindle could not save. Try again.',
  'unknown-peer': 'The Kindle does not recognise this computer. It may have been forgotten on the Kindle. Pair again to reconnect.',
  'live-declined': 'Live view was declined on the Kindle.',
  'live-expired': 'Nobody answered on the Kindle. Try again and allow Live view on the Kindle.',
  'live-busy': 'The Kindle is already asking about Live view. Try again in a moment.',
  'pdf-declined': 'The PDF was declined on the Kindle.',
  'pdf-expired': 'The Kindle did not answer, so the PDF was not sent.',
  'pdf-busy': 'The Kindle is busy with another PDF. Try again in a moment.',
  'pdf-too-large': 'The PDF is too large for the Kindle (64 MB at most).',
  'pdf-no-room': 'The Kindle does not have room for this PDF.',
  'pdf-cancelled': 'The PDF was not sent.',
  'pdf-failed': 'The PDF did not arrive whole on the Kindle. Nothing was kept.',
  'not-found': 'The Kindle does not have that any more.',
  busy: 'The Kindle is busy. Try again in a moment.',
  'render-failed': 'The Kindle could not draw that page.',
  refused: 'The Kindle refused the request. Napture or Grimoire may need an update.',
  'bad-answer': 'The Kindle sent an answer Napture could not use. Try again.',
  internal: 'Something went wrong on the Kindle. Try again.',
};

class LinkError extends Error {
  constructor(code, detail) {
    super(TEXT[code] || TEXT.internal);
    this.name = 'LinkError';
    this.code = TEXT[code] ? code : 'internal';
    // For logs only: never shown, never holds a key, a number or a name.
    this.detail = detail ? String(detail).slice(0, 200) : '';
  }
}

// ---- primitives ----

const sha256 = (...parts) => {
  const h = crypto.createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};
const hmac = (key, ...parts) => {
  const m = crypto.createHmac('sha256', key);
  for (const p of parts) m.update(p);
  return m.digest();
};
const hkdf = (ikm, salt, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));
const label = (s) => Buffer.from(`${PROTOCOL} ${s}`, 'latin1');
const sameBytes = (a, b) => Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.length === b.length && crypto.timingSafeEqual(a, b);
const wipe = (...bufs) => {
  for (const b of bufs) if (Buffer.isBuffer(b)) b.fill(0);
};

// X25519 keys from raw bytes: a private key through PKCS#8 DER, a public key through JWK. Both import paths
// exist in every crypto library Node and Electron are built with.
const PKCS8_X25519 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const x25519Private = (raw) => {
  const der = Buffer.concat([PKCS8_X25519, raw]);
  try {
    return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  } finally {
    wipe(der);
  }
};
const x25519PublicOf = (privateKey) => Buffer.from(crypto.createPublicKey(privateKey).export({ format: 'jwk' }).x, 'base64url');
// The shared secret, or null for an all-zero result (a low-order public key) or a key that does not import.
const x25519 = (privateKey, publicRaw) => {
  let shared;
  try {
    const pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: publicRaw.toString('base64url') }, format: 'jwk' });
    shared = crypto.diffieHellman({ privateKey, publicKey: pub });
  } catch (e) {
    return null;
  }
  if (shared.equals(Buffer.alloc(32))) return null;
  return shared;
};

// AES-256-GCM. The decipher's update() returns plaintext before final() has checked the tag: that output is
// held, and dropped (zeroed) if final() throws.
const aeadSeal = (key, nonce, aad, plain) => {
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG });
  c.setAAD(aad);
  return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
};
const aeadOpen = (key, nonce, aad, sealed) => {
  if (sealed.length < TAG) return null;
  const d = crypto.createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG });
  d.setAAD(aad);
  d.setAuthTag(sealed.subarray(sealed.length - TAG));
  const held = d.update(sealed.subarray(0, sealed.length - TAG));
  try {
    d.final();
  } catch (e) {
    wipe(held);
    return null;
  }
  return held;
};

const lp = (x) => {
  if (x.length > 0xffff) throw new Error('field too long');
  const n = Buffer.alloc(2);
  n.writeUInt16BE(x.length);
  return Buffer.concat([n, x]);
};
const u16be = (v) => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(v);
  return b;
};

// ---- names (section 3) ----

const REFUSED = [
  [0x0000, 0x001f], [0x007f, 0x009f], [0x00ad, 0x00ad], [0x0600, 0x0605], [0x061c, 0x061c], [0x06dd, 0x06dd],
  [0x070f, 0x070f], [0x0890, 0x0891], [0x08e2, 0x08e2], [0x180e, 0x180e], [0x200b, 0x200b], [0x200e, 0x200f],
  [0x2028, 0x202e], [0x2060, 0x2064], [0x2066, 0x206f], [0xfeff, 0xfeff], [0xfff9, 0xfffb], [0x110bd, 0x110bd],
  [0x110cd, 0x110cd], [0x13430, 0x1343f], [0x1bca0, 0x1bca3], [0x1d173, 0x1d17a], [0xe0001, 0xe0001],
  [0xe0020, 0xe007f],
];
const EDGE = [[0x0020, 0x0020], [0x00a0, 0x00a0], [0x1680, 0x1680], [0x2000, 0x200a], [0x200c, 0x200d], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000]];
const inRanges = (cp, ranges) => ranges.some(([a, b]) => cp >= a && cp <= b);
const wellFormed = (s) => (typeof s.isWellFormed === 'function' ? s.isWellFormed() : !/[\ud800-\udbff](?![\udc00-\udfff])|(?:^|[^\ud800-\udbff])[\udc00-\udfff]/.test(s));

// Whether a name as UTF-8 bytes may go on the wire (and is taken from it).
function nameBytesOk(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > 128) return false;
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (e) {
    return false;
  }
  const cps = Array.from(text, (c) => c.codePointAt(0));
  if (cps.length < 1 || cps.length > 64) return false;
  if (cps.some((cp) => inRanges(cp, REFUSED))) return false;
  return !inRanges(cps[0], EDGE) && !inRanges(cps[cps.length - 1], EDGE);
}

// Whether a decoded JSON string is a valid name.
function nameOk(s) {
  return typeof s === 'string' && wellFormed(s) && nameBytesOk(Buffer.from(s, 'utf8'));
}

// Makes any text a valid name: NFC, refused scalars dropped, edges trimmed, cut to 64 scalars and 128 bytes.
function cleanName(s, fallback = 'Napture') {
  let cps = Array.from(String(s == null ? '' : s).normalize('NFC'))
    .map((c) => c.codePointAt(0))
    .filter((cp) => !(cp >= 0xd800 && cp <= 0xdfff) && !inRanges(cp, REFUSED));
  const trim = () => {
    while (cps.length && inRanges(cps[0], EDGE)) cps.shift();
    while (cps.length && inRanges(cps[cps.length - 1], EDGE)) cps.pop();
  };
  trim();
  if (cps.length > 64) cps = cps.slice(0, 64);
  while (cps.length && Buffer.byteLength(String.fromCodePoint(...cps), 'utf8') > 128) cps.pop();
  trim();
  const out = cps.length ? String.fromCodePoint(...cps) : '';
  return nameOk(out) ? out : fallback;
}

// ---- the protocol's formulas ----

const HEX = (n) => new RegExp(`^[0-9a-f]{${n}}$`);
const HEX16 = HEX(32);
const HEX32 = HEX(64);
const unhex = (s, re) => {
  if (typeof s !== 'string' || !re.test(s)) return null;
  return Buffer.from(s, 'hex');
};

const commitOf = (pkC, nC) => sha256(label('commit'), pkC, nC);
const pairTranscript = (f) =>
  Buffer.concat([label('pair'), Buffer.from([VERSION]), f.idK, f.nameK, f.idC, f.nameC, f.pkK, f.pkC, f.nK, f.nC].map(lp));
const numberOf = (th) => (sha256(label('number'), th).readBigUInt64BE(0) % 1000000n).toString().padStart(6, '0');
const startKey = (ltk, peerId) => hkdf(ltk, peerId, label('start key'), 32);
const startTag = (kStart, nc, eC) => hmac(kStart, label('start'), nc, eC).subarray(0, 16);
const sessionTranscript = (peerId, nc, ns, eC, eK) =>
  Buffer.concat([label('session'), Buffer.from([VERSION]), peerId, nc, ns, eC, eK].map(lp));
const findKey = (ltk, peerId) => hkdf(ltk, peerId, label('find key'), 32);

const nonceOf = (dir, last, n, i) => {
  const b = Buffer.alloc(12);
  b[0] = dir;
  b[1] = last ? 1 : 0;
  b.writeUInt32BE(n, 4);
  b.writeUInt32BE(i, 8);
  return b;
};
const aadOf = (route) => Buffer.concat([lp(label('record')), lp(Buffer.from(route, 'latin1'))]);
const DIR_C2K = 1;
const DIR_K2C = 2;

function sealRecord(key, dir, n, i, last, route, plain) {
  if (plain.length > RECORD_MAX) throw new Error('record too long');
  if (i >= COUNTER_MAX) throw new Error('record index limit');
  const c = aeadSeal(key, nonceOf(dir, last, n, i), aadOf(route), plain);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(c.length);
  return Buffer.concat([len, c]);
}

// A request head: compact JSON, then spaces up to the next multiple of 256 bytes (at most 1024).
function padHead(obj) {
  const b = Buffer.from(JSON.stringify(obj), 'utf8');
  const to = Math.max(HEAD_PAD, Math.ceil(b.length / HEAD_PAD) * HEAD_PAD);
  if (to > REQUEST_HEAD_MAX) throw new TypeError('request head over 1024 bytes');
  return Buffer.concat([b, Buffer.alloc(to - b.length, 0x20)]);
}

// The wire length of a request body: record 0 holds the head, then data records of exactly 65536 bytes but the
// last.
function requestWireLength(headLen, dataLen) {
  const records = dataLen === 0 ? 0 : Math.ceil(dataLen / RECORD_MAX);
  return 4 + TAG + headLen + records * (4 + TAG) + dataLen;
}

// Opens a body by section 8.4. kind: 'answer' (what this module opens) or 'request' (for tests and checkers).
function openBody(key, dir, n, route, body, kind) {
  const aad = aadOf(route);
  const out = [];
  let at = 0;
  for (let i = 0; ; i++) {
    if (body.length - at < 4) return { error: 'truncated' };
    const len = body.readUInt32BE(at);
    if (len < TAG || len > RECORD_MAX + TAG) return { error: 'length' };
    if (i === 0 && len > (kind === 'request' ? REQUEST_HEAD_MAX : ANSWER_HEAD_MAX) + TAG) return { error: 'length' };
    if (len === TAG && (kind === 'request' || i === 0)) return { error: 'length' };
    if (body.length - at - 4 < len) return { error: 'truncated' };
    const sealed = body.subarray(at + 4, at + 4 + len);
    const end = at + 4 + len;
    let p = aeadOpen(key, nonceOf(dir, false, n, i), aad, sealed);
    if (p) {
      if (len === TAG) return { error: 'length' };
      if (kind === 'request' && i >= 1 && len !== RECORD_MAX + TAG) return { error: 'length' };
      if (i + 1 >= COUNTER_MAX) return { error: 'length' };
      out.push(p);
      at = end;
      continue;
    }
    p = aeadOpen(key, nonceOf(dir, true, n, i), aad, sealed);
    if (p) {
      out.push(p);
      if (end !== body.length) {
        wipe(...out);
        return { error: 'trailing' };
      }
      return { plains: out };
    }
    wipe(...out);
    return { error: 'tag' };
  }
}

// ---- discovery ----

function discoveryProbes() {
  const v2 = Buffer.alloc(256, 0x20);
  v2.write(PROBE_TEXT, 0, 'latin1');
  return [v2, Buffer.from(LEGACY_PROBE, 'latin1')];
}

function parseDatagram(buf, rinfo) {
  if (!Buffer.isBuffer(buf) || buf.length > 512 || !rinfo || typeof rinfo.address !== 'string') return null;
  const text = buf.toString('utf8');
  if (text.startsWith(CARD_PREFIX)) {
    let d;
    try {
      d = JSON.parse(text.slice(CARD_PREFIX.length));
    } catch (e) {
      return null;
    }
    if (!d || d.v !== VERSION || !nameOk(d.name) || !Number.isInteger(d.port) || d.port < 1 || d.port > 65535) return null;
    return { kind: 'card', name: d.name, host: rinfo.address, port: d.port };
  }
  if (text.startsWith(LEGACY_PREFIX)) {
    let d = null;
    try {
      d = JSON.parse(text.slice(LEGACY_PREFIX.length));
    } catch (e) {
      d = null;
    }
    const name = cleanName(d && typeof d.name === 'string' ? d.name : '', 'Kindle');
    return { kind: 'old-kindle', name, host: rinfo.address, error: new LinkError('old-kindle') };
  }
  return null;
}

function newDeviceId(random = crypto.randomBytes) {
  return Buffer.from(random(16)).toString('hex');
}

// ---- answers ----

// A plain (unsealed) answer: 200 with a JSON object, or an error {"error": "<code>"}. Anything else on a
// /link/v2/ route comes from a Kindle that does not speak this version.
function readPlain(res) {
  if (!res || !Number.isInteger(res.status) || !Buffer.isBuffer(res.body)) throw new LinkError('bad-answer', 'send returned no answer');
  let json = null;
  try {
    json = JSON.parse(res.body.toString('utf8'));
  } catch (e) {
    json = null;
  }
  const isObj = json && typeof json === 'object' && !Array.isArray(json);
  if (res.status === 200) {
    if (!isObj) throw new LinkError('old-kindle', `200 without JSON`);
    return { ok: true, json };
  }
  if (!isObj || typeof json.error !== 'string' || !/^[a-z-]{1,32}$/.test(json.error)) {
    throw new LinkError('old-kindle', `HTTP ${res.status} without a v2 error`);
  }
  return { ok: false, status: res.status, code: json.error };
}

const PAIR_PLAIN = {
  off: 'off', 'no-card': 'no-card', commit: 'pair-failed', key: 'pair-failed', mac: 'pair-failed', busy: 'pair-another',
  order: 'pair-failed', cancelled: 'pair-cancelled', mismatch: 'pair-failed', timeout: 'pair-timeout', asleep: 'asleep',
  storage: 'storage', version: 'newer-kindle', full: 'busy',
};
const SESSION_PLAIN = { off: 'off', 'unknown-peer': 'unknown-peer', version: 'newer-kindle', full: 'busy', asleep: 'asleep' };
const GENERIC_SEALED = { 'not-found': 'not-found', busy: 'busy', 'render-failed': 'render-failed', storage: 'storage', 'bad-request': 'refused', internal: 'internal' };
const plainError = (table, code, status) => new LinkError(table[code] || 'refused', `HTTP ${status} ${code}`);

// ---- the link ----

function createLink(options = {}) {
  if (typeof options.send !== 'function') throw new TypeError('createLink needs a send function');
  const io = {
    send: options.send,
    random: typeof options.random === 'function' ? options.random : crypto.randomBytes,
    now: typeof options.now === 'function' ? options.now : Date.now,
    sleep: typeof options.sleep === 'function' ? options.sleep : (ms) => new Promise((r) => setTimeout(r, ms)),
  };
  const rand = (n) => {
    const b = Buffer.from(io.random(n));
    if (b.length !== n) throw new LinkError('internal', 'no randomness');
    return b;
  };
  const post = async (host, port, path, headers, body, timeoutMs) => {
    try {
      return await io.send({ host, port, method: 'POST', path, headers, body, timeoutMs });
    } catch (e) {
      throw new LinkError('offline', e && (e.code || e.message));
    }
  };
  const postJson = (host, port, route, obj, timeoutMs = REQUEST_TIMEOUT_MS) => {
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    return post(host, port, route, { 'Content-Type': 'application/json', 'Content-Length': String(body.length) }, body, timeoutMs);
  };
  const pairing = { active: null, starts: [] };
  return {
    pair: (o) => new PairingAttempt(io, rand, postJson, pairing, o),
    session: (record, o) => new Session(io, rand, post, postJson, record, o),
  };
}

function checkTarget(o) {
  if (!o || typeof o.host !== 'string' || !o.host || !Number.isInteger(o.port) || o.port < 1 || o.port > 65535) {
    throw new TypeError('host (an IP literal) and port are required');
  }
}

// ---- pairing (section 5) ----

class PairingAttempt {
  constructor(io, rand, postJson, shared, o) {
    checkTarget(o);
    if (typeof o.computerId !== 'string' || !HEX16.test(o.computerId)) throw new TypeError('computerId: 32 lowercase hex');
    if (!nameOk(o.computerName)) throw new TypeError('computerName: pass it through cleanName first');
    const now = io.now();
    shared.starts = shared.starts.filter((t) => now - t < 60000);
    if (shared.active) throw new LinkError('pair-busy');
    if (shared.starts.length >= PAIR_PER_MINUTE) throw new LinkError('pair-wait');
    shared.starts.push(now);
    shared.active = this;
    this._io = io;
    this._rand = rand;
    this._post = postJson;
    this._shared = shared;
    this._host = o.host;
    this._port = o.port;
    this._idC = Buffer.from(o.computerId, 'hex');
    this._nameC = o.computerName;
    this._state = 'new';
    this._began = now;
  }

  _end(state) {
    if (this._ended) return;
    this._ended = true;
    this._state = state;
    if (this._shared.active === this) this._shared.active = null;
    wipe(this._nC, this._macC, this._macK, this._ltk, this._kpc);
  }

  _fail(err) {
    this._end('failed');
    return err;
  }

  async _call(route, obj) {
    if (this._cancelled) throw new LinkError('cancelled');
    const res = await this._post(this._host, this._port, route, obj);
    if (this._cancelled) throw new LinkError('cancelled');
    return readPlain(res);
  }

  // P1: commit, then read the Kindle's key and random; the number is known from here on.
  async begin() {
    if (this._state !== 'new') throw new TypeError('begin() runs once');
    this._state = 'begun';
    const kRaw = this._rand(32);
    this._nC = this._rand(32);
    let kC;
    try {
      kC = x25519Private(kRaw);
    } finally {
      wipe(kRaw);
    }
    const pkC = x25519PublicOf(kC);
    const commit = commitOf(pkC, this._nC);
    let a;
    try {
      a = await this._call(`${PREFIX}pair/begin`, { v: VERSION, id: this._idC.toString('hex'), name: this._nameC, pub: pkC.toString('hex'), commit: commit.toString('hex') });
    } catch (e) {
      throw this._fail(e);
    }
    if (!a.ok) throw this._fail(plainError(PAIR_PLAIN, a.code, a.status));
    const j = a.json;
    const ps = unhex(j.ps, HEX16);
    const idK = unhex(j.id, HEX16);
    const pkK = unhex(j.pub, HEX32);
    const nK = unhex(j.random, HEX32);
    if (j.v !== VERSION || !ps || !idK || !pkK || !nK || !nameOk(j.name)) throw this._fail(new LinkError('pair-failed', 'malformed begin answer'));
    const nameK = Buffer.from(j.name, 'utf8');
    const th = sha256(pairTranscript({ idK, nameK, idC: this._idC, nameC: Buffer.from(this._nameC, 'utf8'), pkK, pkC, nK, nC: this._nC }));
    const dh = x25519(kC, pkK);
    if (!dh) throw this._fail(new LinkError('pair-failed', 'low-order key'));
    this._kpc = hkdf(dh, th, label('pair confirm key'), 32);
    this._ltk = hkdf(dh, th, label('link key'), 32);
    this._peerId = hkdf(dh, th, label('peer id'), 16);
    wipe(dh);
    this._macC = hmac(this._kpc, label('computer confirms'), th);
    this._macK = hmac(this._kpc, label('kindle confirms'), th);
    this._ps = ps;
    this._idK = idK;
    this._nameK = j.name;
    this._state = 'numbered';
    const number = numberOf(th);
    return { number, numberText: `${number.slice(0, 3)} ${number.slice(3)}`, kindleName: j.name, kindleId: idK.toString('hex') };
  }

  // P3: reveal N_C. Resolves once the Kindle shows its number; Confirm may be enabled from then on.
  async reveal() {
    if (this._state !== 'numbered') throw new TypeError('reveal() follows begin()');
    this._state = 'revealing';
    let a;
    try {
      a = await this._call(`${PREFIX}pair/reveal`, { ps: this._ps.toString('hex'), random: this._nC.toString('hex') });
    } catch (e) {
      throw this._fail(e);
    }
    wipe(this._nC);
    if (!a.ok) throw this._fail(plainError(PAIR_PLAIN, a.code, a.status));
    if (a.json.state !== 'compare') throw this._fail(new LinkError('pair-failed', 'reveal answer'));
    this._state = 'comparing';
  }

  // P4, then P5 until the Kindle's MAC arrives and checks. Only a MAC that checks ends the wait in success; one
  // that does not is treated as not authenticated, and the wait goes on to its time limit.
  async confirm() {
    if (this._state !== 'comparing') throw new TypeError('confirm() follows reveal()');
    this._state = 'confirming';
    const ps = this._ps.toString('hex');
    const p4 = { ps, mac: this._macC.toString('hex') };
    let sendP4 = true;
    for (;;) {
      if (this._cancelled) throw new LinkError('cancelled');
      if (this._io.now() - this._began > PAIR_TIMEOUT_MS) throw this._fail(new LinkError('pair-timeout'));
      let a = null;
      try {
        a = await this._call(`${PREFIX}pair/${sendP4 ? 'confirm' : 'status'}`, sendP4 ? p4 : { ps });
      } catch (e) {
        if (e.code === 'cancelled') throw e;
        if (e.code !== 'offline') throw this._fail(e);
        a = null;
      }
      sendP4 = false;
      if (a && !a.ok) {
        if (a.code === 'slow') a = null;
        else throw this._fail(plainError(PAIR_PLAIN, a.code, a.status));
      }
      if (a) {
        const st = a.json.state;
        if (st === 'compare') sendP4 = true;
        else if (st === 'done') {
          const mac = unhex(a.json.mac, HEX32);
          if (mac && sameBytes(mac, this._macK)) {
            const record = JSON.stringify({
              'grimoire-link': VERSION,
              kindle_id: this._idK.toString('hex'),
              kindle_name: this._nameK,
              computer_id: this._idC.toString('hex'),
              peer_id: this._peerId.toString('hex'),
              link_key: this._ltk.toString('hex'),
              paired_at: new Date(this._io.now()).toISOString(),
            });
            const out = { record, kindleId: this._idK.toString('hex'), kindleName: this._nameK };
            this._end('paired');
            return out;
          }
        }
      }
      await this._io.sleep(PAIR_POLL_MS);
    }
  }

  // The user's Cancel (or the screen closed). Tells the Kindle when it has an attempt to end; never throws.
  cancel() {
    if (this._ended) return;
    this._cancelled = true;
    const ps = this._ps;
    this._end('cancelled');
    if (ps) this._post(this._host, this._port, `${PREFIX}pair/cancel`, { ps: ps.toString('hex') }).catch(() => {});
  }
}

// ---- the stored record ----

function parseRecord(text) {
  let r;
  try {
    r = typeof text === 'string' ? JSON.parse(text) : null;
  } catch (e) {
    r = null;
  }
  const ok = r && r['grimoire-link'] === VERSION && HEX16.test(r.kindle_id || '') && HEX16.test(r.computer_id || '') &&
    HEX16.test(r.peer_id || '') && HEX32.test(r.link_key || '') && nameOk(r.kindle_name);
  if (!ok) throw new TypeError('not a grimoire-link/2 pairing record');
  return r;
}

// The record's public part, for lists: no key.
function describeRecord(text) {
  const r = parseRecord(text);
  return { kindleId: r.kindle_id, kindleName: r.kindle_name, computerId: r.computer_id, pairedAt: r.paired_at || null };
}

// ---- sessions (sections 7 to 9) ----

class Session {
  constructor(io, rand, post, postJson, recordText, o) {
    checkTarget(o);
    const r = parseRecord(recordText);
    this._io = io;
    this._rand = rand;
    this._post = post;
    this._postJson = postJson;
    this._ltk = Buffer.from(r.link_key, 'hex');
    this._peerId = Buffer.from(r.peer_id, 'hex');
    this.kindleId = r.kindle_id;
    this.kindleName = r.kindle_name;
    this.host = o.host;
    this.port = o.port;
    this._live = null; // the session's keys and counters
    this._starting = null;
    this._inFlight = 0;
    this._waiting = [];
  }

  moveTo(host, port) {
    checkTarget({ host, port });
    this.host = host;
    this.port = port;
  }

  // ---- start (section 7.1) ----

  async _ensure() {
    const s = this._live;
    if (s && this._io.now() - s.startedAt < SESSION_MAX_MS && s.counter < COUNTER_MAX - 1 && s.sealed < SESSION_BYTES_MAX - 2 * RECORD_MAX) return s;
    this._drop();
    if (!this._starting) {
      this._starting = this._start().finally(() => {
        this._starting = null;
      });
    }
    return this._starting;
  }

  async _start(retried = false) {
    const nc = this._rand(32);
    const eRaw = this._rand(32);
    let e;
    try {
      e = x25519Private(eRaw);
    } finally {
      wipe(eRaw);
    }
    const eC = x25519PublicOf(e);
    const kStart = startKey(this._ltk, this._peerId);
    const tag = startTag(kStart, nc, eC);
    wipe(kStart);
    const a = readPlain(await this._postJson(this.host, this.port, `${PREFIX}session/start`, { v: VERSION, random: nc.toString('hex'), pub: eC.toString('hex'), tag: tag.toString('hex') }));
    if (!a.ok) {
      if (a.code === 'full' && !retried) {
        await this._io.sleep(1000);
        return this._start(true);
      }
      throw plainError(SESSION_PLAIN, a.code, a.status);
    }
    const j = a.json;
    const sid = unhex(j.sid, HEX16);
    const ns = unhex(j.random, HEX32);
    const eK = unhex(j.pub, HEX32);
    const macK = unhex(j.mac, HEX32);
    if (j.v !== VERSION || !sid || !ns || !eK || !macK) throw new LinkError('bad-answer', 'malformed start answer');
    const ths = sha256(sessionTranscript(this._peerId, nc, ns, eC, eK));
    const dhE = x25519(e, eK);
    if (!dhE) throw new LinkError('bad-answer', 'low-order ephemeral key');
    const ikm = Buffer.concat([this._ltk, dhE]);
    wipe(dhE);
    const keys = {
      sid: hkdf(ikm, ths, label('session id'), 16),
      c2k: hkdf(ikm, ths, label('computer to kindle'), 32),
      k2c: hkdf(ikm, ths, label('kindle to computer'), 32),
      sc: hkdf(ikm, ths, label('session confirm key'), 32),
    };
    wipe(ikm);
    const ok = sameBytes(keys.sid, sid) && sameBytes(hmac(keys.sc, label('kindle session'), ths), macK);
    if (!ok) {
      wipe(keys.c2k, keys.k2c, keys.sc);
      throw new LinkError('bad-answer', 'start answer did not verify');
    }
    const macC = hmac(keys.sc, label('computer session'), ths);
    wipe(keys.sc);
    const c = readPlain(await this._postJson(this.host, this.port, `${PREFIX}session/confirm`, { sid: sid.toString('hex'), mac: macC.toString('hex') }));
    if (!c.ok) {
      wipe(keys.c2k, keys.k2c);
      throw plainError(SESSION_PLAIN, c.code, c.status);
    }
    if (c.json.ok !== true) throw new LinkError('bad-answer', 'confirm answer');
    this._live = { sid: keys.sid.toString('hex'), c2k: keys.c2k, k2c: keys.k2c, counter: 0, sealed: 0, startedAt: this._io.now() };
    return this._live;
  }

  _drop() {
    if (this._live) wipe(this._live.c2k, this._live.k2c);
    this._live = null;
  }

  // ---- sealed requests (section 8) ----

  async _slot() {
    if (this._inFlight < IN_FLIGHT_MAX) {
      this._inFlight++;
      return;
    }
    await new Promise((r) => this._waiting.push(r));
  }

  _release() {
    const next = this._waiting.shift();
    if (next) next();
    else this._inFlight--;
  }

  // One sealed request: { head, data } back, or a LinkError. A request the Kindle refused before reading it
  // (no-session, replay, bad-record) is sent once more in a new session, with a new counter.
  async request(route, head, opt = {}) {
    if (typeof route !== 'string' || !route.startsWith(PREFIX)) throw new TypeError('route');
    await this._slot();
    try {
      for (let attempt = 0; ; attempt++) {
        const s = await this._ensure();
        const n = ++s.counter;
        const headBytes = padHead(head || {});
        const dataLen = opt.size || 0;
        const length = requestWireLength(headBytes.length, dataLen);
        s.sealed += length;
        let body;
        if (!dataLen) body = sealRecord(s.c2k, DIR_C2K, n, 0, true, route, headBytes);
        else body = sealStream(s.c2k, n, route, headBytes, opt.source, dataLen, opt.state || {});
        const headers = {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(length),
          'X-Link-Session': s.sid,
          'X-Link-Counter': String(n),
        };
        const res = await this._post(this.host, this.port, route, headers, body, opt.timeoutMs || REQUEST_TIMEOUT_MS);
        if (!res || !Number.isInteger(res.status) || !Buffer.isBuffer(res.body)) throw new LinkError('bad-answer', 'send returned no answer');
        if (res.status !== 200) {
          const a = readPlain(res);
          if (['no-session', 'replay', 'bad-record'].includes(a.code)) {
            if (this._live === s) this._drop();
            if (attempt === 0 && !dataLen) continue;
          }
          throw plainError(SESSION_PLAIN, a.code, a.status);
        }
        if (res.body.length > ANSWER_WIRE_MAX) throw new LinkError('bad-answer', 'answer too large');
        const got = openBody(s.k2c, DIR_K2C, n, route, res.body, 'answer');
        if (got.error) throw new LinkError('bad-answer', `answer ${got.error}`);
        let h;
        try {
          h = JSON.parse(got.plains[0].toString('utf8'));
        } catch (e) {
          h = null;
        }
        if (!h || typeof h !== 'object' || Array.isArray(h)) throw new LinkError('bad-answer', 'answer head');
        return { head: h, data: Buffer.concat(got.plains.slice(1)) };
      }
    } finally {
      this._release();
    }
  }

  // A sealed request whose answer must be {"ok": true, ...}; a sealed error maps through `table`, then GENERIC.
  async _op(route, head, table = {}, opt = {}) {
    const { head: h, data } = await this.request(route, head, opt);
    if (h.ok === true) return { head: h, data };
    const code = typeof h.error === 'string' ? h.error : 'internal';
    throw new LinkError(table[code] || GENERIC_SEALED[code] || 'internal', `sealed ${code}`);
  }

  async _png(route, head) {
    const { head: h, data } = await this._op(route, head);
    if (h.type !== 'image/png' || data.length < 8 || data.readUInt32BE(0) !== 0x89504e47) throw new LinkError('bad-answer', 'not a PNG');
    return data;
  }

  async library() {
    const { head: h, data } = await this._op(`${PREFIX}library`, {});
    let doc = null;
    try {
      doc = h.type === 'application/json' ? JSON.parse(data.toString('utf8')) : null;
    } catch (e) {
      doc = null;
    }
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.notebooks)) throw new LinkError('bad-answer', 'listing');
    return doc;
  }

  cover(notebookId) {
    if (typeof notebookId !== 'string') throw new TypeError('notebookId');
    return this._png(`${PREFIX}cover`, { notebook: notebookId });
  }

  page(notebookId, page, layer) {
    if (typeof notebookId !== 'string' || !Number.isInteger(page) || page < 1) throw new TypeError('notebookId, page');
    const head = { notebook: notebookId, page };
    if (layer === 'ink' || layer === 'paper') head.layer = layer;
    return this._png(`${PREFIX}page`, head);
  }

  folderIcon(folderPath) {
    if (typeof folderPath !== 'string') throw new TypeError('folderPath');
    return this._png(`${PREFIX}folder-icon`, { folder: folderPath });
  }

  async events(revision) {
    const { head: h } = await this._op(`${PREFIX}events`, { revision: String(revision || '') }, {}, { timeoutMs: EVENTS_TIMEOUT_MS });
    return { revision: String(h.revision || ''), changed: h.changed === true };
  }

  // ---- PDF push (section 9.6) ----

  async pushPdf({ name, size, source, onState, signal } = {}) {
    if (typeof name !== 'string' || !name || Buffer.byteLength(name) > 1024) throw new TypeError('name');
    if (!Number.isInteger(size)) throw new TypeError('size');
    if (Buffer.isBuffer(source) && source.length !== size) throw new TypeError('source length differs from size');
    if (!Buffer.isBuffer(source) && !(source && typeof source[Symbol.asyncIterator] === 'function')) throw new TypeError('source');
    if (size < PDF_MIN || size > PDF_MAX) throw new LinkError('pdf-too-large');
    const tell = (st) => {
      try {
        if (typeof onState === 'function') onState(st);
      } catch (e) {}
    };
    const PUSH = { declined: 'pdf-declined', expired: 'pdf-expired', cancelled: 'pdf-cancelled', busy: 'pdf-busy', wait: 'pdf-busy', 'too-large': 'pdf-too-large', 'no-room': 'pdf-no-room', failed: 'pdf-failed', storage: 'pdf-failed', 'not-found': 'pdf-cancelled' };
    const { head: offer } = await this._op(`${PREFIX}push/offer`, { name, size }, PUSH);
    const transfer = typeof offer.transfer === 'string' && HEX16.test(offer.transfer) ? offer.transfer : null;
    if (!transfer) throw new LinkError('bad-answer', 'offer');
    const cancel = () => this._op(`${PREFIX}push/cancel`, { transfer }, PUSH).catch(() => {});
    tell('asking');
    const began = this._io.now();
    for (;;) {
      if (signal && signal.aborted) {
        await cancel();
        throw new LinkError('pdf-cancelled');
      }
      const { head: st } = await this._op(`${PREFIX}push/status`, { transfer }, PUSH);
      if (st.state === 'accepted') break;
      if (st.state !== 'asking') throw new LinkError(PUSH[st.state] || 'pdf-failed', `state ${st.state}`);
      if (this._io.now() - began > PUSH_ASK_MS) {
        await cancel();
        throw new LinkError('pdf-expired');
      }
      await this._io.sleep(PUSH_POLL_MS);
    }
    tell('sending');
    const src = Buffer.isBuffer(source) ? [source] : source;
    const state = { sourceError: false };
    let h;
    try {
      ({ head: h } = await this._op(`${PREFIX}push/body`, { transfer }, PUSH, { source: src, size, state, timeoutMs: PUSH_BODY_TIMEOUT_MS }));
    } catch (e) {
      if (state.sourceError) throw new LinkError('pdf-failed', 'source size');
      throw e;
    }
    if (h.state !== 'done' || typeof h.name !== 'string') throw new LinkError('pdf-failed', 'body answer');
    return { name: h.name };
  }

  // ---- Live view (section 9.7) ----

  // Asks the Kindle (its user answers there, every time) and returns what the Live pane loads: Grimoire's own
  // Live page at origin + path, with the cookie set in the pane's own in-memory session. The page and its
  // frames travel unencrypted, as for a browser on the same network.
  async liveStart({ onState, signal } = {}) {
    const tell = (st) => {
      try {
        if (typeof onState === 'function') onState(st);
      } catch (e) {}
    };
    const LIVE = { declined: 'live-declined', expired: 'live-expired', busy: 'live-busy' };
    const began = this._io.now();
    let told = '';
    for (;;) {
      if (signal && signal.aborted) {
        await this.liveStop();
        throw new LinkError('cancelled');
      }
      const { head: h } = await this._op(`${PREFIX}live/start`, {}, LIVE);
      if (h.state === 'on') {
        const ok = h.path === '/live' && typeof h.name === 'string' && /^[a-z_]{1,40}$/.test(h.name) && typeof h.value === 'string' && /^[0-9a-f]{32}$/.test(h.value);
        if (!ok) throw new LinkError('bad-answer', 'live page');
        const host = this.host.includes(':') ? `[${this.host}]` : this.host;
        return { origin: `http://${host}:${this.port}`, path: h.path, cookie: { name: h.name, value: h.value } };
      }
      if (h.state !== 'asking' && h.state !== 'starting') throw new LinkError('bad-answer', 'live state');
      if (h.state !== told) {
        told = h.state;
        tell(h.state);
      }
      if (this._io.now() - began > LIVE_WAIT_MS) {
        await this.liveStop();
        throw new LinkError('live-expired');
      }
      await this._io.sleep(LIVE_POLL_MS);
    }
  }

  // Ends this computer's Live view (and takes down its question). Best effort: never throws.
  async liveStop() {
    try {
      await this._op(`${PREFIX}live/stop`, {});
    } catch (e) {}
  }

  // ---- finding the Kindle (section 4.2) ----

  find() {
    const r = this._rand(16);
    const kf = findKey(this._ltk, this._peerId);
    const t = hmac(kf, label('find'), r).subarray(0, 16);
    const datagram = Buffer.from(`${FIND_PREFIX}${r.toString('hex')} ${t.toString('hex')}`, 'latin1');
    const sentAt = this._io.now();
    return {
      datagram,
      check: (buf, rinfo) => {
        if (this._io.now() - sentAt > FIND_WINDOW_MS || !Buffer.isBuffer(buf) || buf.length > 64 || !rinfo) return null;
        const m = /^GRIMOIRE-LINK-HERE\/2 ([1-9][0-9]{0,4}) ([0-9a-f]{32})$/.exec(buf.toString('latin1'));
        if (!m) return null;
        const port = Number(m[1]);
        if (port > 65535) return null;
        const want = hmac(kf, label('here'), r, u16be(port)).subarray(0, 16);
        if (!sameBytes(want, Buffer.from(m[2], 'hex'))) return null;
        return { host: rinfo.address, port };
      },
    };
  }

  // ---- unpair and end (sections 9.8, 9.9) ----

  async unpair() {
    try {
      await this._op(`${PREFIX}unpair`, {});
    } finally {
      this._drop();
    }
  }

  async end() {
    if (this._live) {
      try {
        await this._op(`${PREFIX}session/end`, {});
      } catch (e) {}
    }
    this._drop();
  }
}

// Seals a request body as it is read from `source`: record 0 is the head, then records of exactly 65536 bytes
// but the last, which ends at exactly `size` bytes. A source that gives more or fewer bytes ends the body with
// an error (flagged in `state`), and the Kindle then refuses the body whole.
async function* sealStream(key, n, route, headBytes, source, size, state) {
  const bad = () => {
    state.sourceError = true;
    return new Error('the PDF source gave more or fewer bytes than its size');
  };
  yield sealRecord(key, DIR_C2K, n, 0, false, route, headBytes);
  let i = 1;
  let sent = 0;
  let buf = Buffer.alloc(0);
  for await (const part of source) {
    const b = Buffer.isBuffer(part) ? part : Buffer.from(part);
    if (sent + buf.length + b.length > size) throw bad();
    buf = buf.length ? Buffer.concat([buf, b]) : b;
    // A full record is sealed as soon as it is known not to be the last one.
    while (buf.length >= RECORD_MAX && sent + RECORD_MAX < size) {
      yield sealRecord(key, DIR_C2K, n, i++, false, route, buf.subarray(0, RECORD_MAX));
      sent += RECORD_MAX;
      buf = buf.subarray(RECORD_MAX);
    }
  }
  if (sent + buf.length !== size || buf.length === 0 || buf.length > RECORD_MAX) throw bad();
  yield sealRecord(key, DIR_C2K, n, i, true, route, buf);
}

module.exports = {
  VERSION,
  PROTOCOL,
  DISCOVERY_PORT,
  ANSWER_WIRE_MAX,
  LinkError,
  createLink,
  discoveryProbes,
  parseDatagram,
  newDeviceId,
  cleanName,
  nameOk,
  describeRecord,
  // The formulas, for tests against vectors.json. The app does not call these.
  internals: Object.freeze({
    nameBytesOk, commitOf, pairTranscript, numberOf, startKey, startTag, sessionTranscript, findKey, nonceOf, aadOf,
    sealRecord, openBody, padHead, requestWireLength, x25519Private, x25519PublicOf, x25519, aeadSeal, aeadOpen, hkdf,
    hmac, sha256, label,
  }),
};
