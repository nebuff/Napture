// Grimoire link.
//
// Pairs Napture with a Kindle Scribe running Grimoire and keeps the pairing
// across restarts, networks and DHCP lease changes. Grimoire's own Share server
// is owned by its Share screen, so the link speaks to a small always-on agent
// in Grimoire that answers the same notebook data plus /link/* routes.
//
// The shape follows Syncthing, scaled down for two devices on a home network:
//   * a stable X25519 identity per side (the device ID is derived from it),
//   * UDP announcements so nobody types an IP address,
//   * a one-time 6-digit code that authenticates the key exchange,
//   * HMAC-signed requests afterwards, so a pairing survives reboots,
//   * last-known addresses are refreshed from discovery when a device moves.
//
// There is deliberately no relay here: across networks a rendezvous/relay (or a
// VPN such as Tailscale) is required, and that is a server decision, not a
// browser one. On a LAN this file is complete on its own.

'use strict';

const crypto = require('crypto');
const dgram = require('dgram');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const DISCOVERY_PORT = 47823;
const ANNOUNCEMENT_PREFIX = 'GRIMOIRE-LINK/1 ';
/** A paired Kindle's "the Library changed" datagram, signed with this computer's link key. */
const EVENT_PREFIX = 'GRIMOIRE-LINK-EVENT/1 ';
const PROBE = 'GRIMOIRE-LINK-PROBE/1';
const PROTOCOL_VERSION = 1;
const ANNOUNCE_TTL_MS = 15000;
const MANIFEST_TTL_MS = 60000;
const REQUEST_TIMEOUT_MS = 6000;
const MAX_DATAGRAM = 4096;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** No answer may make the app hold more than this: a hostile or broken agent must not exhaust memory. */
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
/** A short refusal or proof is all a send's answer holds. */
const MAX_ANSWER_BYTES = 64 * 1024;
/** A PNG header may name any size; the renderer must not be asked to allocate a huge bitmap. */
const MAX_IMAGE_PIXELS = 12 * 1024 * 1024;
const MAX_IMAGE_SIDE = 8192;
/** A moved address is checked again after this long, in case a spoof took the name meanwhile. */
const HOST_PROOF_TTL_MS = 30000;
const HOST_PROOF_TIMEOUT_MS = 2500;
const THUMB_CACHE_LIMIT = 80;
/** A PDF sent to the Kindle: below the agent's own upload ceiling, and streamed, never held. */
const MAX_PDF_BYTES = 64 * 1024 * 1024;
/**
 * The Kindle asks its user before a computer watches, and drops an ask nobody answered 20 s after
 * the computer's first try; a try after that puts a new question up. The asking stops short of it,
 * so a slow try never reaches the Kindle after its ask has gone. (After Allow the Kindle keeps the
 * answer as long again, so the wait for its streams has the same limit.)
 */
const LIVE_ASK_MS = 19000;
/** A person answers the ask: once a second is soon enough, and spares the Kindle a signed request every 0.4 s. */
const LIVE_ASK_RETRY_MS = 1000;
/** After Allow the streams start in a moment: asked as often as Share's page asks. */
const LIVE_START_RETRY_MS = 400;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** A key sealed with the OS's own key store (safeStorage) is stored as this, then its bytes in base64. */
const SEALED_PREFIX = 'safe:';

function isSealed(value) {
  return typeof value === 'string' && value.startsWith(SEALED_PREFIX);
}

function toBase64(buffer) {
  return Buffer.from(buffer).toString('base64');
}

// Pairing carries its small payload in the query, as Grimoire's /live/pair does: the agent then
// reads no request body. encodeURIComponent keeps `+`, `/` and `=` of a base64 key intact.
function queryString(params) {
  return Object.keys(params)
    .map((key) => encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key])))
    .join('&');
}

function fromBase64(value) {
  return Buffer.from(String(value || ''), 'base64');
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacHex(key, text) {
  return crypto.createHmac('sha256', key).update(text).digest('hex');
}

function equalHex(a, b) {
  const left = Buffer.from(String(a || ''), 'hex');
  const right = Buffer.from(String(b || ''), 'hex');
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

/**
 * A PNG's size from its IHDR. A small file can claim millions of pixels; decoding that is a
 * memory bomb, so the header is checked before the image is handed to the renderer.
 */
function pngSize(body) {
  if (!Buffer.isBuffer(body) || body.length < 29) return null;
  if (!body.slice(0, PNG_MAGIC.length).equals(PNG_MAGIC)) return null;
  if (body.toString('latin1', 12, 16) !== 'IHDR') return null;
  const width = body.readUInt32BE(16);
  const height = body.readUInt32BE(20);
  if (!width || !height || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) return null;
  if (width * height > MAX_IMAGE_PIXELS) return null;
  return { width, height };
}

/**
 * The signature an agent verifies on every request after pairing. The body hash
 * means a relay cannot swap the bytes of a request without the key.
 */
function computeSignature(key, { method, path, timestamp, nonce, body, bodyHash }) {
  const hash = bodyHash || sha256Hex(body && body.length ? body : Buffer.alloc(0));
  return hmacHex(key, [
    String(method || 'GET').toUpperCase(),
    String(path || '/'),
    String(timestamp),
    String(nonce),
    hash
  ].join('\n'));
}

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/** How much of a name the Kindle reads: it cleans what it gets to 252 bytes and adds `.pdf`. */
const PDF_NAME_BYTES = 180;

/**
 * The name a PDF takes in the Kindle's library: its own, with what a file name there may not hold
 * replaced and cut to a header's room, `.pdf` at its end. Percent-encoded when sent, as Share's page
 * sends it, so a space, a `%` or a letter past ASCII arrives as itself (the Kindle decodes it).
 */
function pdfName(file) {
  const base = path.basename(String(file || ''))
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_')
    .trim();
  const stem = base.replace(/\.pdf$/i, '').replace(/[. ]+$/, '');
  let cut = '';
  for (const ch of stem) {
    if (Buffer.byteLength(cut + ch, 'utf8') > PDF_NAME_BYTES) break;
    cut += ch;
  }
  return (cut || 'document') + '.pdf';
}

/** X25519 exchange bound to the pairing session and the one-time code. */
function deriveSessionKey(privateKey, peerPublicBase64, session, code) {
  const peer = crypto.createPublicKey({
    key: fromBase64(peerPublicBase64),
    format: 'der',
    type: 'spki'
  });
  const shared = crypto.diffieHellman({ privateKey, publicKey: peer });
  const salt = Buffer.from(String(session) + ':' + String(code), 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', shared, salt, Buffer.from('grimoire-link-v1'), 32));
}

/** The agent proves it derived the same key; a code-less MITM cannot. */
function pairProof(key, session) {
  return hmacHex(key, 'grimoire-pair-v1:' + String(session));
}

/**
 * One UDP announcement, as Grimoire's agent broadcasts it:
 * `GRIMOIRE-LINK/1 {"v":1,"id":"…","name":"…","port":8765,"pub":"…"}`
 * Returns null for anything malformed rather than trusting the network.
 */
function parseAnnouncement(raw, selfId) {
  const text = String(raw == null ? '' : raw);
  if (!text.startsWith(ANNOUNCEMENT_PREFIX) || text.length > MAX_DATAGRAM) return null;

  let data;
  try {
    data = JSON.parse(text.slice(ANNOUNCEMENT_PREFIX.length));
  } catch (e) {
    return null;
  }
  if (!data || typeof data !== 'object') return null;

  const id = typeof data.id === 'string' ? data.id.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{16,64}$/.test(id) || id === selfId) return null;

  const port = Number(data.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;

  const pub = typeof data.pub === 'string' ? data.pub : '';
  if (!/^[A-Za-z0-9+/]{40,400}={0,2}$/.test(pub)) return null;

  return {
    id,
    name: typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 64) : 'Kindle Scribe',
    port,
    pub,
    protocol: Number(data.v) || 0
  };
}

/**
 * One change event from a Kindle: `GRIMOIRE-LINK-EVENT/1 {"v":1,"id":"…","boot":"…","serial":n,"sig":"…"}`.
 * The boot names one run of the Kindle app (the counter starts again after a restart), and the
 * signature is over both, with the link key, so a spoofed or replayed datagram is ignored.
 */
function parseEvent(raw) {
  const text = String(raw == null ? '' : raw);
  if (!text.startsWith(EVENT_PREFIX) || text.length > MAX_DATAGRAM) return null;

  let data;
  try {
    data = JSON.parse(text.slice(EVENT_PREFIX.length));
  } catch (e) {
    return null;
  }
  if (!data || typeof data !== 'object') return null;

  const id = typeof data.id === 'string' ? data.id.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{16,64}$/.test(id)) return null;
  const boot = typeof data.boot === 'string' ? data.boot : '';
  if (!/^[a-f0-9]{8,32}$/.test(boot)) return null;
  const serial = Number(data.serial);
  if (!Number.isInteger(serial) || serial < 1 || serial > 0xffffffff) return null;
  const sig = typeof data.sig === 'string' ? data.sig : '';
  if (!/^[a-f0-9]{64}$/.test(sig)) return null;
  return { id, boot, serial, sig };
}

function normalizeNotebook(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  const pageCount = Number(raw.pageCount);
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 128) : id,
    folder: typeof raw.folder === 'string' ? raw.folder.slice(0, 128) : '',
    pageCount: Number.isFinite(pageCount) ? Math.max(0, Math.min(10000, Math.floor(pageCount))) : 0,
    updatedAt: Number(raw.updatedAt) || 0
  };
}

function normalizeFolder(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const folder = String(raw.path == null ? '' : raw.path)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .slice(0, 128);
  if (!folder) return null;
  // `.` and `..` are directory references, never a folder the Kindle lists.
  if (folder.split(/[\\/]/).some((part) => part === '.' || part === '..')) return null;
  return {
    path: folder,
    // library.rs's FOLDER_ICONS names: a folder with none gets the plain folder icon.
    icon: typeof raw.icon === 'string' ? raw.icon.replace(/[^a-z0-9-]/g, '').slice(0, 31) : '',
    picture: typeof raw.picture === 'string' ? raw.picture.slice(0, 128) : ''
  };
}

function publicLink(link) {
  return {
    id: link.id,
    name: link.name,
    host: link.host,
    port: link.port,
    pairedAt: link.pairedAt || null
  };
}

function isNetworkError(err) {
  const text = String((err && (err.code || err.message)) || err);
  return /ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|timeout|socket hang up|grimoire-offline/i.test(text);
}

/**
 * A failure that proves the request never got to the Kindle (no connection was made). Only these can
 * be tried again without any risk: nothing was sent, so a second try keeps no second copy.
 */
function isConnectError(err) {
  const text = String((err && (err.code || err.message)) || err);
  return /ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN/i.test(text);
}

/**
 * What the Kindle said when it did not take a PDF. It answers a refusal with a short plain-text
 * reason ("no room", "another PDF is being sent", "Link to Napture is off."), which is the only way
 * to tell the user which one it was instead of calling every failure "not reachable".
 */
function sendError(status, body) {
  const said = String((body && body.toString('utf8')) || '').trim().slice(0, 120);
  const refused = (name) => new Error(name + (said ? ': ' + said : ''));
  if (status === 401) return new Error('grimoire-unpaired');
  if (status === 403) return /off/i.test(said) ? refused('grimoire-link-off') : new Error('grimoire-rejected');
  if (status === 408) return refused('grimoire-pdf-slow');
  if (status === 409) return refused('grimoire-pdf-busy');
  if (status === 413) return refused('grimoire-pdf-too-big');
  if (status === 415) return refused('grimoire-pdf-invalid');
  if (status === 507) return refused('grimoire-pdf-no-room');
  return refused('grimoire-http-' + (status || 0));
}

/**
 * What a signed request's refusal means. A 401 is the Kindle not knowing this computer: it drops
 * pairings made with earlier test builds, and Forget on the Kindle does the same. A 403 is the link
 * switched off, or Live view declined on the Kindle, and either leaves the pairing as it was. Other
 * answers keep their status and the Kindle's reason, which the Live view wait reads.
 */
function replyError(status, body) {
  const said = String((body && body.toString('utf8')) || '').trim().slice(0, 120);
  if (status === 401) return new Error('grimoire-unpaired');
  if (status === 403) {
    if (/refused on the Kindle/i.test(said)) return new Error('grimoire-live-refused');
    if (/off/i.test(said)) return new Error('grimoire-link-off');
    return new Error('grimoire-rejected' + (said ? ': ' + said : ''));
  }
  return new Error('grimoire-http-' + (status || 0) + (said ? ': ' + said : ''));
}

/**
 * Why the Kindle refused a pairing step. It takes one only while its pairing card is open, and
 * after five wrong codes it ends the card and locks pairing for 30 s. Its reasons are plain English
 * on the Kindle, so they are matched here and shown in the user's language.
 */
function pairError(status, body) {
  const said = String((body && body.toString('utf8')) || '').trim().slice(0, 120);
  const refused = (name) => new Error(name + (said ? ': ' + said : ''));
  if (status === 403 && /pairing card/i.test(said)) return refused('grimoire-pair-no-card');
  if (status === 403 && /too many/i.test(said)) return refused('grimoire-pair-locked');
  if (status === 403 && /off/i.test(said)) return refused('grimoire-link-off');
  return refused('grimoire-pair-refused');
}

class GrimoireLink {
  constructor(options = {}) {
    if (!options.settings || typeof options.settings.get !== 'function' || typeof options.settings.set !== 'function') {
      throw new Error('GrimoireLink needs a settings store');
    }
    this.settings = options.settings;
    this.now = typeof options.now === 'function' ? options.now : Date.now;
    this.sleep = typeof options.sleep === 'function'
      ? options.sleep
      : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    this.log = typeof options.log === 'function' ? options.log : () => {};

    this.discoveryPort = Number(options.discoveryPort) || DISCOVERY_PORT;
    this.broadcastHost = typeof options.broadcastHost === 'string' ? options.broadcastHost : '255.255.255.255';

    this.devices = new Map();
    this.manifests = new Map();
    this.thumbs = new Map();
    this.faces = new Map();
    // Addresses that proved they hold the pairing key, before a move is believed.
    this.provenHosts = new Map();
    // The last change event seen per link, so a datagram sent twice (or replayed) is one refresh.
    this.events = new Map();
    this.onLibraryChange = typeof options.onLibraryChange === 'function' ? options.onLibraryChange : null;
    this.pending = null;
    // A local copy of what has been read, so the shelf opens instantly and works when the Kindle
    // is off. Only the link ever writes it: no cloud, no other path to the network. Nothing is
    // copied ahead of reading: the Kindle renders one page per page actually opened here.
    this.cacheDir = typeof options.cacheDir === 'string' && options.cacheDir ? options.cacheDir : null;
    this.refreshing = new Map();

    this.socket = null;
    this.socketError = null;
    this.probeTimer = null;
    this._identity = null;
    this._self = null;

    // safeStorage: this computer's private key and each pairing's key are sealed with the OS's own
    // key store and never kept in the clear in the settings database. Without it, or where the OS
    // has no key store, they are kept as before.
    this.safeStorage = options.safeStorage && typeof options.safeStorage.encryptStringAsync === 'function'
      ? options.safeStorage
      : null;
    // A sealed key -> its text, for this run only.
    this._opened = new Map();
    this._sealing = false;
    this._unlocked = false;
    this._unlocking = null;
  }

  // --- Identity -------------------------------------------------------------

  /** This computer's id and name: public, so the status and announcements need no key opened. */
  me() {
    if (this._self) return this._self;

    let id = this.settings.get('grimoire_device_id', null);
    if (typeof id !== 'string' || !/^[a-f0-9]{16,64}$/.test(id)) {
      id = crypto.randomBytes(8).toString('hex');
      this.settings.set('grimoire_device_id', id);
    }

    let name = this.settings.get('grimoire_device_name', null);
    if (typeof name !== 'string' || !name.trim()) {
      name = os.hostname() || 'Napture';
      this.settings.set('grimoire_device_name', name);
    }

    this._self = { id, name: name.slice(0, 64) };
    return this._self;
  }

  identity() {
    if (this._identity) return this._identity;

    let privateKey = this._storedPrivateKey();
    // A sealed key is opened by unlock(), which everything that needs the key waits for: until
    // then, or while the OS's key store cannot be reached, it is never replaced, which would drop
    // every pairing.
    if (privateKey === undefined) throw new Error('grimoire-locked');

    if (!privateKey) {
      privateKey = crypto.generateKeyPairSync('x25519').privateKey;
      this.settings.set('grimoire_device_private_key', toBase64(privateKey.export({ type: 'pkcs8', format: 'der' })));
      // A fresh key cannot open pairings made with the old one.
      this.settings.set('grimoire_links', []);
    }

    const { id, name } = this.me();
    const publicKey = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
    this._identity = { id, name, privateKey, publicKey: toBase64(publicKey) };
    return this._identity;
  }

  /** The stored private key: null when there is none (or none this computer can open), undefined while a sealed one cannot be opened yet. */
  _storedPrivateKey() {
    const text = this._open(this.settings.get('grimoire_device_private_key', null));
    if (text === undefined) return undefined;
    if (!text) return null;
    try {
      return crypto.createPrivateKey({ key: fromBase64(text), format: 'der', type: 'pkcs8' });
    } catch (e) {
      return null;
    }
  }

  // --- Sealed keys ----------------------------------------------------------

  /**
   * Opens the sealed keys, once (safeStorage works asynchronously), and seals what is still stored
   * in the clear: keys written before they were sealed, and a new identity, which is sealed before
   * it is stored. Every request that signs waits for this; nothing else needs a key.
   */
  unlock() {
    if (!this._unlocking) {
      this._unlocking = this._unlockKeys().catch((err) => {
        this.log('Grimoire: the link keys could not be sealed:', String((err && err.message) || err));
      }).then(() => {
        this._unlocked = true;
      });
    }
    return this._unlocking;
  }

  async _unlockKeys() {
    const store = this.safeStorage;
    let sealing = false;
    try { sealing = Boolean(store && await store.isAsyncEncryptionAvailable()); } catch (e) { sealing = false; }
    // (sealed under a key the OS store has replaced since: sealed again below)
    const stale = new Set();
    const open = async (stored) => {
      if (!sealing || !isSealed(stored) || this._opened.has(stored)) return;
      try {
        const out = await store.decryptStringAsync(Buffer.from(stored.slice(SEALED_PREFIX.length), 'base64'));
        if (!out || typeof out.result !== 'string') return;
        this._opened.set(stored, out.result);
        if (out.shouldReEncrypt) stale.add(stored);
      } catch (e) {
        this.log('Grimoire: a link key could not be opened:', String((e && e.message) || e));
      }
    };
    await open(this.settings.get('grimoire_device_private_key', null));
    for (const link of this.links()) await open(link.key);
    this._sealing = sealing;
    this._unlocked = true;
    if (!sealing) return;

    // No key yet, or one this computer cannot open (another computer's key store, or one reset since):
    // a new identity, sealed before it is stored. Pairings made with the old key cannot be used again.
    if (!this._storedPrivateKey()) {
      const fresh = crypto.generateKeyPairSync('x25519').privateKey;
      this.settings.set('grimoire_device_private_key', await this._seal(toBase64(fresh.export({ type: 'pkcs8', format: 'der' }))));
      this.settings.set('grimoire_links', []);
      this._identity = null;
    }
    const stored = this.settings.get('grimoire_device_private_key', null);
    if (!isSealed(stored) || stale.has(stored)) {
      this.settings.set('grimoire_device_private_key', await this._seal(this._open(stored)));
    }
    let resealed = false;
    const links = [];
    for (const link of this.links()) {
      const text = this._open(link.key);
      if (text && (!isSealed(link.key) || stale.has(link.key))) {
        links.push({ ...link, key: await this._seal(text) });
        resealed = true;
      } else {
        links.push(link);
      }
    }
    if (resealed) this.saveLinks(links);
  }

  /** A key sealed with the OS's key store; as it is where there is none (or it refuses). */
  async _seal(text) {
    if (!this._sealing) return text;
    try {
      const sealed = SEALED_PREFIX + Buffer.from(await this.safeStorage.encryptStringAsync(text)).toString('base64');
      this._opened.set(sealed, text);
      return sealed;
    } catch (e) {
      this.log('Grimoire: a link key could not be sealed:', String((e && e.message) || e));
      return text;
    }
  }

  /**
   * A stored key's text: null when there is none, or the OS's key store cannot open it (sealed on
   * another computer, or before the store was reset). Undefined while a sealed one cannot be opened
   * yet: before unlock(), or in a run where the key store could not be reached, which keeps the key
   * for a run that can reach it.
   */
  _open(stored) {
    if (typeof stored !== 'string' || !stored) return null;
    if (!isSealed(stored)) return stored;
    if (this._opened.has(stored)) return this._opened.get(stored);
    return this._unlocked && this._sealing ? null : undefined;
  }

  // --- Paired Kindles -------------------------------------------------------

  links() {
    const list = this.settings.get('grimoire_links', []);
    return Array.isArray(list) ? list.filter((link) => link && typeof link.id === 'string' && typeof link.key === 'string') : [];
  }

  saveLinks(list) {
    this.settings.set('grimoire_links', list);
  }

  getStatus() {
    const me = this.me();
    // Connected means heard from just now: a Kindle that went to sleep (or off the network) stops
    // announcing, and the dot must not go on saying it is there. liveDevices() drops what timed out.
    const live = new Set(this.liveDevices().map((device) => device.id));
    return {
      deviceId: me.id,
      deviceName: me.name,
      discovery: Boolean(this.socket) && !this.socketError,
      discoveryError: this.socketError,
      links: this.links().map((link) => ({
        ...publicLink(link),
        online: live.has(link.id)
      }))
    };
  }

  // --- Discovery ------------------------------------------------------------

  start() {
    // (opened now, so pairings stored in the clear by an earlier version are sealed at launch)
    this.unlock();
    if (!this._ensureSocket()) return false;
    this._probe();
    if (!this.probeTimer) {
      this.probeTimer = setInterval(() => this._probe(), 15000);
      if (typeof this.probeTimer.unref === 'function') this.probeTimer.unref();
    }
    return true;
  }

  stop() {
    if (this.probeTimer) {
      clearInterval(this.probeTimer);
      this.probeTimer = null;
    }
    if (this.socket) {
      const socket = this.socket;
      this.socket = null;
      try { socket.close(); } catch (e) {}
    }
  }

  _ensureSocket() {
    if (this.socket) return true;
    let socket;
    try {
      socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    } catch (e) {
      this.socketError = e.message;
      return false;
    }

    socket.on('message', (message, rinfo) => this._onDatagram(message, rinfo));
    socket.on('error', (err) => {
      this.socketError = err && err.message ? err.message : String(err);
      this.log('Grimoire discovery failed:', this.socketError);
      try { socket.close(); } catch (e) {}
      if (this.socket === socket) this.socket = null;
    });
    socket.on('listening', () => {
      this.socketError = null;
      try { socket.setBroadcast(true); } catch (e) {}
      this._probe();
    });

    try {
      socket.bind(this.discoveryPort);
    } catch (e) {
      this.socketError = e.message;
      try { socket.close(); } catch (err) {}
      return false;
    }
    this.socket = socket;
    return true;
  }

  _destinations() {
    if (this.broadcastHost !== '255.255.255.255') return [this.broadcastHost];
    const hosts = ['255.255.255.255'];
    let interfaces = {};
    try { interfaces = os.networkInterfaces(); } catch (e) { interfaces = {}; }
    for (const list of Object.values(interfaces)) {
      for (const entry of list || []) {
        if (!entry || entry.family !== 'IPv4' || entry.internal) continue;
        const address = String(entry.address || '').split('.').map(Number);
        const mask = String(entry.netmask || '').split('.').map(Number);
        if (address.length !== 4 || mask.length !== 4) continue;
        const broadcast = address.map((octet, i) => ((octet | (~mask[i] & 255)) >>> 0)).join('.');
        if (broadcast) hosts.push(broadcast);
      }
    }
    return Array.from(new Set(hosts));
  }

  _probe() {
    if (!this.socket) return;
    const payload = Buffer.from(PROBE, 'utf8');
    for (const host of this._destinations()) {
      try {
        this.socket.send(payload, 0, payload.length, this.discoveryPort, host);
      } catch (e) {}
    }
  }

  _onDatagram(message, rinfo) {
    const text = message.toString('utf8');
    if (text.startsWith(EVENT_PREFIX)) {
      this._onEvent(text);
      return;
    }
    this._onAnnouncement(message, rinfo);
  }

  /**
   * A change in the Kindle's Library: verify it came from that Kindle, then let the shelf know it
   * is out of date. Only one event per boot and serial is acted on.
   */
  _onEvent(raw) {
    const event = parseEvent(raw);
    if (!event) return;
    const link = this.links().find((entry) => entry.id === event.id);
    // (a key not opened, or not openable here, proves nothing: an empty key is anyone's)
    if (!link || !this._open(link.key)) return;
    const expected = hmacHex(this._linkKey(link), 'grimoire-event-v1:' + event.id + ':' + event.boot + ':' + event.serial);
    if (!equalHex(expected, event.sig)) return;

    const seen = this.events.get(link.id);
    if (seen && seen.boot === event.boot && event.serial <= seen.serial) return;
    this.events.set(link.id, { boot: event.boot, serial: event.serial });

    // The listing is stale from now on, even if the shelf asks without asking for a fresh read.
    this.manifests.delete(link.id);
    if (this.onLibraryChange) {
      try {
        this.onLibraryChange(link.id);
      } catch (err) {
        this.log('Grimoire change callback failed:', String((err && err.message) || err));
      }
    }
  }

  _onAnnouncement(message, rinfo) {
    const device = parseAnnouncement(message.toString('utf8'), this.me().id);
    if (!device || !rinfo || !rinfo.address) return;
    this.noteDevice({ ...device, host: rinfo.address });
  }

  /** Records a device seen on the network (also the seam tests use). */
  noteDevice(device) {
    if (!device || typeof device.id !== 'string') return;
    // A paired Kindle is known by its key: an announcement reusing its id under another key is
    // not it. (The key alone is not proof of an address; _proveHost checks that before a move.)
    const paired = this.links().find((entry) => entry.id === device.id);
    if (paired && paired.pub && device.pub !== paired.pub) return;
    this.devices.set(device.id, {
      id: device.id,
      name: device.name || 'Kindle Scribe',
      host: device.host,
      port: Number(device.port),
      pub: device.pub || '',
      lastSeen: this.now()
    });
  }

  liveDevices() {
    const now = this.now();
    for (const [id, device] of this.devices) {
      if (now - device.lastSeen > ANNOUNCE_TTL_MS) this.devices.delete(id);
    }
    return Array.from(this.devices.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Probes the LAN and resolves with everything that answered inside the
   * window, so a caller can show devices without any address typing.
   */
  discover({ timeoutMs = 1800 } = {}) {
    this._ensureSocket();
    this._probe();
    const started = this.now();
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        if (this.now() - started > Math.max(0, timeoutMs)) {
          clearInterval(timer);
          resolve({ devices: this.liveDevices(), discovery: Boolean(this.socket) && !this.socketError });
          return;
        }
        this._probe();
      }, 300);
      if (typeof timer.unref === 'function') timer.unref();
    });
  }

  // --- Pairing --------------------------------------------------------------

  async beginPairing(deviceId) {
    const device = this.liveDevices().find((entry) => entry.id === deviceId);
    if (!device) throw new Error('grimoire-device-missing');
    await this.unlock();

    const me = this.identity();
    const res = await this._http({
      host: device.host,
      port: device.port,
      method: 'POST',
      path: '/link/pair/begin?' + queryString({ v: PROTOCOL_VERSION, id: me.id, name: me.name, pub: me.publicKey })
    });

    if (res.status !== 200) {
      this.log('Grimoire pairing was refused (' + res.status + '):', res.body.toString('utf8').slice(0, 200));
      throw pairError(res.status, res.body);
    }
    let data = null;
    try { data = JSON.parse(res.body.toString('utf8')); } catch (e) { data = null; }
    if (!data || typeof data.session !== 'string' || !/^[a-f0-9]{16,64}$/.test(data.session)) {
      throw new Error('grimoire-pair-bad-reply');
    }

    this.pending = { deviceId: device.id, host: device.host, port: device.port, session: data.session };
    return { device: publicLink({ ...device, pairedAt: null }) };
  }

  async finishPairing(code) {
    if (!this.pending) throw new Error('grimoire-no-pending');
    const digits = String(code == null ? '' : code).trim();
    if (!/^\d{6}$/.test(digits)) throw new Error('grimoire-code-invalid');

    const { session, host, port, deviceId } = this.pending;
    await this.unlock();
    const me = this.identity();

    const res = await this._http({
      host,
      port,
      method: 'POST',
      path: '/link/pair/finish?' + queryString({
        v: PROTOCOL_VERSION,
        session,
        code: digits,
        id: me.id,
        name: me.name,
        pub: me.publicKey
      })
    });
    if (res.status !== 200) {
      this.log('Grimoire pairing was refused (' + res.status + '):', res.body.toString('utf8').slice(0, 200));
      const err = pairError(res.status, res.body);
      // The card closed, or locked after five wrong codes: this session is over on the Kindle, and
      // the next attempt starts from Link again. A wrong code keeps it, for the code to be typed again.
      if (/grimoire-pair-no-card|grimoire-pair-locked|grimoire-link-off/.test(err.message)) this.pending = null;
      throw err;
    }

    let data = null;
    try { data = JSON.parse(res.body.toString('utf8')); } catch (e) { data = null; }
    if (!data || typeof data.pub !== 'string' || !data.pub) throw new Error('grimoire-pair-bad-reply');

    let key;
    try {
      key = deriveSessionKey(me.privateKey, data.pub, session, digits);
    } catch (e) {
      throw new Error('grimoire-pair-bad-reply');
    }
    if (!equalHex(pairProof(key, session), data.proof)) throw new Error('grimoire-pair-proof');

    const peerId = typeof data.id === 'string' && /^[a-f0-9]{16,64}$/.test(data.id) ? data.id : deviceId;
    const link = {
      id: peerId,
      name: typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 64) : 'Kindle Scribe',
      key: await this._seal(toBase64(key)),
      pub: data.pub,
      host,
      port,
      pairedAt: new Date(this.now()).toISOString()
    };

    this.saveLinks(this.links().filter((entry) => entry.id !== link.id).concat(link));
    this.manifests.delete(link.id);
    this.pending = null;
    return { link: publicLink(link) };
  }

  async unlink(linkId) {
    const link = this.links().find((entry) => entry.id === linkId);
    if (!link) return { links: this.getStatus().links };
    try {
      await this._withLink(linkId, (target) => this._signed(target, { method: 'POST', path: '/link/unlink' }));
    } catch (e) {
      this.log('Grimoire unlink: kindle did not answer:', e && e.message);
    }
    this.saveLinks(this.links().filter((entry) => entry.id !== linkId));
    this.manifests.delete(linkId);
    for (const key of Array.from(this.thumbs.keys())) {
      if (key.startsWith(linkId + ':')) this.thumbs.delete(key);
    }
    for (const key of Array.from(this.faces.keys())) {
      if (key.startsWith(linkId + ':')) this.faces.delete(key);
    }
    for (const key of Array.from(this.provenHosts.keys())) {
      if (key.startsWith(linkId + ':')) this.provenHosts.delete(key);
    }
    this.events.delete(linkId);
    const root = this._cacheRoot(linkId);
    if (root) fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
    return { links: this.getStatus().links };
  }

  // --- Notebook data --------------------------------------------------------

  /** A safe file-name part for the cache: ids are hex/alnum, revisions are whatever the Kindle says. */
  _safeName(value) {
    const name = String(value == null ? '' : value).replace(/[^A-Za-z0-9._-]/g, '').slice(0, 96);
    // `.` and `..` are directory references, not file names: never join one into a cache path.
    return name && !/^\.+$/.test(name) ? name : 'x';
  }

  _cacheRoot(linkId) {
    if (!this.cacheDir || !/^[a-f0-9]{16,64}$/.test(String(linkId))) return null;
    return path.join(this.cacheDir, linkId);
  }

  _revision(linkId) {
    const entry = this.manifests.get(linkId);
    return entry ? entry.revision : '';
  }

  /** Anything on disk that is not a whole PNG is a half-written or foreign file. */
  _isPng(body) {
    return Buffer.isBuffer(body) && body.length > PNG_MAGIC.length && body.slice(0, PNG_MAGIC.length).equals(PNG_MAGIC);
  }

  /**
   * A page from the local copy. Its file name carries the manifest revision, which changes when the
   * Kindle re-saves a notebook, so the copy for the current revision is preferred and an earlier
   * one is used next. Reading never waits for the Kindle once a page has been copied.
   */
  async _cachedPage(linkId, notebookId, page, ink, revision, anyRevision = true) {
    const root = this._cacheRoot(linkId);
    if (!root) return null;
    const dir = path.join(root, 'pages', this._safeName(notebookId));
    const name = String(page) + (ink ? '-ink' : '') + '.png';
    if (revision) {
      const exact = await this._readCache(path.join(dir, this._safeName(revision), name));
      if (this._isPng(exact)) return exact;
    }
    if (!anyRevision) return null;
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return null; }
    const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().reverse();
    for (const folder of folders) {
      const hit = await this._readCache(path.join(dir, folder, name));
      if (this._isPng(hit)) return hit;
    }
    return null;
  }

  /** A notebook's cover from the local copy, whichever revision it was saved under. */
  async _cachedThumb(linkId, notebookId) {
    const root = this._cacheRoot(linkId);
    if (!root) return null;
    const dir = path.join(root, 'thumbs');
    let entries;
    try { entries = await fs.promises.readdir(dir); } catch (e) { return null; }
    const prefix = this._safeName(notebookId) + '-';
    const files = entries.filter((name) => name.startsWith(prefix)).sort().reverse();
    for (const name of files) {
      const hit = await this._readCache(path.join(dir, name));
      if (this._isPng(hit)) return hit;
    }
    return null;
  }

  async _readCache(file) {
    if (!file) return null;
    try { return await fs.promises.readFile(file); } catch (e) { return null; }
  }

  async _writeCache(file, data) {
    if (!file) return;
    try {
      // Notebook pages are private: the cache and every file in it are the owner's alone.
      await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      const temp = file + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.part';
      await fs.promises.writeFile(temp, data, { mode: 0o600 });
      await fs.promises.rename(temp, file);
    } catch (e) {
      this.log('Grimoire cache: could not write:', e && e.message);
    }
  }

  async _loadManifest(linkId) {
    const root = this._cacheRoot(linkId);
    const raw = root ? await this._readCache(path.join(root, 'manifest.json')) : null;
    if (!raw) return null;
    try {
      const data = JSON.parse(raw.toString('utf8'));
      if (!data || !Array.isArray(data.notebooks)) return null;
      const entry = {
        linkId,
        revision: String(data.revision || ''),
        notebooks: data.notebooks.map(normalizeNotebook).filter(Boolean),
        folders: Array.isArray(data.folders) ? data.folders.map(normalizeFolder).filter(Boolean) : [],
        fetchedAt: Number(data.fetchedAt) || 0
      };
      this.manifests.set(linkId, entry);
      return entry;
    } catch (e) {
      return null;
    }
  }

  async _saveManifest(linkId, entry) {
    const root = this._cacheRoot(linkId);
    if (!root) return;
    await this._writeCache(path.join(root, 'manifest.json'), Buffer.from(JSON.stringify({
      revision: entry.revision,
      fetchedAt: entry.fetchedAt,
      notebooks: entry.notebooks,
      folders: entry.folders
    })));
  }

  async getManifest(linkId, { force = false } = {}) {
    const cached = this.manifests.get(linkId) || (await this._loadManifest(linkId));
    if (!force && cached) {
      if (this.now() - cached.fetchedAt < MANIFEST_TTL_MS) return cached;
      // Stale-while-revalidate: the shelf opens at once from the copy, and the link updates it.
      this._refreshManifest(linkId).catch(() => {});
      return { ...cached, cached: true };
    }

    try {
      return await this._refreshManifest(linkId);
    } catch (err) {
      if (cached) return { ...cached, stale: true, cached: true, error: err.message };
      throw err;
    }
  }

  /** One fetch per link at a time: a shelf poll and a reader's refresh share it. */
  _refreshManifest(linkId) {
    if (!this.refreshing.has(linkId)) {
      const run = this._fetchManifest(linkId).finally(() => this.refreshing.delete(linkId));
      this.refreshing.set(linkId, run);
    }
    return this.refreshing.get(linkId);
  }

  async _fetchManifest(linkId) {
    const entry = await this._withLink(linkId, async (link) => {
      const res = await this._signed(link, { method: 'GET', path: '/link/manifest' });
      let data = null;
      try { data = JSON.parse(res.body.toString('utf8')); } catch (e) { data = null; }
      if (!data || typeof data !== 'object') throw new Error('grimoire-bad-manifest');
      const notebooks = Array.isArray(data.notebooks)
        ? data.notebooks.map(normalizeNotebook).filter(Boolean)
        : [];
      return {
        linkId,
        revision: String(data.revision || ''),
        notebooks,
        folders: Array.isArray(data.folders) ? data.folders.map(normalizeFolder).filter(Boolean) : [],
        fetchedAt: this.now()
      };
    });
    this.manifests.set(linkId, entry);
    await this._saveManifest(linkId, entry);
    return entry;
  }

  async getThumbnail(linkId, notebookId, revision = '') {
    const key = linkId + ':' + notebookId;
    const cached = this.thumbs.get(key);
    if (cached && cached.revision === revision) return { dataUrl: cached.dataUrl };

    const root = this._cacheRoot(linkId);
    const file = root
      ? path.join(root, 'thumbs', this._safeName(notebookId) + '-' + this._safeName(revision || 'none') + '.png')
      : null;
    const stored = await this._readCache(file);
    if (this._isPng(stored)) {
      const dataUrl = this._imageDataUrl(stored);
      this.thumbs.set(key, { revision, dataUrl });
      return { dataUrl };
    }

    try {
      const res = await this._withLink(linkId, (link) => this._signed(link, {
        method: 'GET',
        path: '/link/notebook/' + encodeURIComponent(notebookId) + '/thumb.png'
      }));
      const dataUrl = this._imageDataUrl(res.body);
      this.thumbs.set(key, { revision, dataUrl });
      if (this.thumbs.size > THUMB_CACHE_LIMIT) {
        this.thumbs.delete(this.thumbs.keys().next().value);
      }
      await this._writeCache(file, res.body);
      return { dataUrl };
    } catch (err) {
      const code = String((err && err.message) || err);
      if (/grimoire-not-linked|grimoire-rejected|grimoire-unpaired|grimoire-link-off/.test(code)) throw err;
      // The Kindle is away: a cover copied before a re-save is still this notebook's cover.
      const older = await this._cachedThumb(linkId, notebookId);
      if (this._isPng(older)) {
        const dataUrl = this._imageDataUrl(older);
        this.thumbs.set(key, { revision, dataUrl });
        return { dataUrl };
      }
      throw err;
    }
  }

  /**
   * A folder's card face as the Kindle's Library draws it: its folder-looks.ini icon on white paper.
   * The copy is kept per look, so changing the icon on the Kindle fetches the new one and a re-render
   * never asks again.
   */
  async getFolderFace(linkId, folderPath, version = '') {
    const folder = normalizeFolder({ path: folderPath });
    if (!folder) throw new Error('grimoire-bad-folder');
    const key = linkId + ':' + folder.path + ':' + version;
    const cached = this.faces.get(key);
    if (cached) return { dataUrl: cached };

    const root = this._cacheRoot(linkId);
    const file = root
      ? path.join(root, 'folders', this._safeName(folder.path) + '-' + sha256Hex(folder.path + '\n' + version).slice(0, 16) + '.png')
      : null;
    const stored = await this._readCache(file);
    if (this._isPng(stored)) {
      const dataUrl = this._imageDataUrl(stored);
      this.faces.set(key, dataUrl);
      return { dataUrl };
    }

    try {
      const res = await this._withLink(linkId, (link) => this._signed(link, {
        method: 'GET',
        path: '/link/folder/' + encodeURIComponent(folder.path) + '/face.png'
      }));
      const dataUrl = this._imageDataUrl(res.body);
      this.faces.set(key, dataUrl);
      if (this.faces.size > THUMB_CACHE_LIMIT) {
        this.faces.delete(this.faces.keys().next().value);
      }
      await this._writeCache(file, res.body);
      return { dataUrl };
    } catch (err) {
      const code = String((err && err.message) || err);
      if (/grimoire-not-linked|grimoire-rejected|grimoire-unpaired|grimoire-link-off/.test(code)) throw err;
      // The Kindle is away: a face copied before an icon changed is still this folder's own icon.
      const older = await this._cachedFace(linkId, folder.path);
      if (this._isPng(older)) {
        const dataUrl = this._imageDataUrl(older);
        this.faces.set(key, dataUrl);
        return { dataUrl };
      }
      throw err;
    }
  }

  async _cachedFace(linkId, folderPath) {
    const root = this._cacheRoot(linkId);
    if (!root) return null;
    const dir = path.join(root, 'folders');
    const base = this._safeName(folderPath) + '-';
    try {
      const names = (await fs.promises.readdir(dir)).filter((name) => name.startsWith(base) && name.endsWith('.png'));
      for (const name of names.sort()) {
        const data = await this._readCache(path.join(dir, name));
        if (this._isPng(data)) return data;
      }
    } catch (e) {}
    return null;
  }

  async getPage(linkId, notebookId, page, layer = '') {
    const number = Math.floor(Number(page));
    if (!Number.isFinite(number) || number < 1) throw new Error('grimoire-bad-page');
    const ink = layer === 'ink';
    // The revision names the local copy's folder: without the manifest, read it back from disk.
    if (!this.manifests.has(linkId)) await this._loadManifest(linkId);
    const revision = this._revision(linkId);
    // The copy for this revision is the page as the Kindle has it now, so it costs the Kindle no
    // render at all. Nothing is copied ahead: the Kindle renders a page only when it is read.
    const stored = await this._cachedPage(linkId, notebookId, number, ink, revision, false);
    if (this._isPng(stored)) return { dataUrl: this._imageDataUrl(stored) };

    const suffix = ink ? '?layer=ink' : '';
    try {
      const res = await this._withLink(linkId, (link) => this._signed(link, {
        method: 'GET',
        path: '/link/notebook/' + encodeURIComponent(notebookId) + '/page/' + number + '.png' + suffix
      }));
      const dataUrl = this._imageDataUrl(res.body);
      const root = this._cacheRoot(linkId);
      if (root) {
        await this._writeCache(path.join(root, 'pages', this._safeName(notebookId), this._safeName(revision || 'none'), number + (ink ? '-ink' : '') + '.png'), res.body);
      }
      return { dataUrl };
    } catch (err) {
      const code = String((err && err.message) || err);
      if (/grimoire-not-linked|grimoire-rejected|grimoire-unpaired|grimoire-link-off/.test(code)) throw err;
      // Asleep or away: read the page as it was last copied, and only then say it is not here.
      const older = await this._cachedPage(linkId, notebookId, number, ink, '', true);
      if (this._isPng(older)) return { dataUrl: this._imageDataUrl(older) };
      throw new Error('grimoire-page-missing');
    }
  }

  /**
   * Share's own Live view page, on the Kindle: the page a browser opens at http://<kindle>/live,
   * served by the Kindle itself, with a session minted for this link (so there is no code to type
   * on the Kindle). Napture shows it in a native view, so the page talks to the Kindle directly:
   * it draws at the speed Share's page draws and has every control Share's page has. Once the Kindle
   * allows it, the ask also turns the Kindle's live streams on; stopLive() turns them off again.
   *
   * `onState` hears 'waiting' while the Kindle asks its user and 'starting' while the streams start;
   * `cancelled` says the Live view was left, and the asking stops (resolving null).
   */
  async livePage(linkId, { onState, cancelled } = {}) {
    const id = String(linkId || '');
    const tell = (state) => {
      if (typeof onState !== 'function') return;
      try { onState(state); } catch (e) {}
    };
    // The Kindle asks its user first, every time: it answers 503 "waiting for the Kindle" while it
    // asks, 403 "refused on the Kindle" after Not now, and after Allow 503 "live view is starting"
    // until its streams are on. Each 503 is asked again in a moment, so the page is never loaded
    // before it can draw, and never past the time the Kindle keeps its ask or its answer.
    let began = this.now();
    let phase = '';
    let res;
    for (;;) {
      try {
        res = await this._withLink(id, (link) => this._signed(link, {
          method: 'GET',
          path: '/link/live/page'
        }));
        break;
      } catch (err) {
        const said = String((err && err.message) || err);
        if (!/grimoire-http-503/.test(said)) throw err;
        const next = /waiting for the Kindle/i.test(said) ? 'waiting' : 'starting';
        if (next !== phase) {
          // (the Kindle keeps its Allow for as long again from the answer)
          if (phase === 'waiting') began = this.now();
          phase = next;
          tell(phase);
        }
        const pause = phase === 'waiting' ? LIVE_ASK_RETRY_MS : LIVE_START_RETRY_MS;
        if (this.now() - began + pause >= LIVE_ASK_MS) {
          throw phase === 'waiting' ? new Error('grimoire-live-timeout') : err;
        }
        await this.sleep(pause);
        // Live view was left while the Kindle asked: no more tries, so its ask goes in its own time.
        if (typeof cancelled === 'function' && cancelled()) return null;
      }
    }
    let page = null;
    try { page = JSON.parse(res.body.toString('utf8')); } catch (e) { page = null; }
    // (What the Kindle sends is a path under its own origin, a cookie name and a token: nothing
    // else is taken from it, and the view loads only that path from that origin.)
    if (!page || typeof page.path !== 'string' || !/^\/[a-z\/]*$/.test(page.path) ||
        typeof page.name !== 'string' || !/^[a-z_]{1,40}$/.test(page.name) ||
        typeof page.value !== 'string' || !/^[0-9a-f]{32}$/.test(page.value)) {
      throw new Error('grimoire-bad-live-page');
    }
    const link = this.links().find((entry) => entry.id === id);
    if (!link) throw new Error('grimoire-not-linked');
    // The address the signed session came from, never one that only an announcement named: an
    // unproven host must not get the page that holds the Kindle's own live session.
    return {
      origin: 'http://' + link.host + ':' + link.port,
      path: page.path,
      cookie: { name: page.name, value: page.value }
    };
  }

  /**
   * Tells a Kindle that this Live view is over, so its streams stop now instead of when its wait
   * for a viewer runs out. Best effort and never awaited: the page may have ended because the
   * Kindle went away, and leaving Live view must not wait on it.
   */
  stopLive(linkId) {
    const id = String(linkId || '');
    const link = this.links().find((entry) => entry.id === id);
    if (!link) return;
    // The saved address is where a signed request has reached (a move is saved only after the new
    // host proved it holds the key), so a spoofed announcement cannot draw this POST.
    this._signed(link, { method: 'POST', path: '/link/live/stop' }).catch((err) => {
      this.log('Grimoire was not told the Live view ended:', String((err && err.message) || err));
    });
  }

  /**
   * A PDF for the Kindle's library, streamed from disk. The signature covers the file's SHA-256
   * (`X-Grimoire-Body-Sha256`), and the agent hashes what it receives and compares before keeping
   * it, so a relay cannot swap the bytes.
   */
  async sendPdf(linkId, file) {
    const link = this.links().find((entry) => entry.id === linkId);
    if (!link) throw new Error('grimoire-not-linked');
    let stat;
    try { stat = await fs.promises.stat(file); } catch (e) { throw new Error('grimoire-pdf-missing'); }
    if (!stat.isFile()) throw new Error('grimoire-pdf-missing');
    if (stat.size < 5) throw new Error('grimoire-pdf-empty');
    if (stat.size > MAX_PDF_BYTES) throw new Error('grimoire-pdf-too-big');

    const pause = (ms) => this.sleep(ms);
    // Hashed before the ask, so the send follows the Kindle's answer at once: a Kindle near its idle
    // timer has no pause here in which to fall asleep between the preflight and the body.
    const hash = await hashFile(file);
    const name = pdfName(file);
    // A small signed request first: a Kindle that is asleep, off the network or not answering the
    // link fails here in seconds, instead of after a whole PDF was pushed at a socket nobody reads.
    // A Kindle that has just woken has no server up for a moment: one connect failure is tried
    // again, as a send's is, so the first Add PDF after waking is not called "did not answer".
    // (a longer leash than the shelf's: the Kindle lists its notebooks for this, and a big library
    // takes a moment there; it is still seconds, not the minutes a whole PDF would wait)
    const ask = (target) => this._signed(target, { method: 'GET', path: '/link/manifest', timeout: 15000 });
    const preflight = async () => {
      try {
        await this._withLink(linkId, ask);
      } catch (err) {
        if (!isConnectError(err)) throw err;
        try { this._probe(); } catch (e) {}
        await pause(1500);
        await this._withLink(linkId, ask);
      }
    };
    try {
      await preflight();
    } catch (err) {
      const said = String((err && err.message) || err);
      if (/grimoire-not-linked|grimoire-rejected|grimoire-unpaired|grimoire-link-off|grimoire-code-invalid/.test(said)) throw err;
      throw new Error('grimoire-pdf-offline: ' + said);
    }

    const send = (target) => this._streamPdf(target, file, stat, name, hash);

    // Sent where the Kindle is now, not only where it was paired: a new DHCP lease is the normal
    // case, and the shelf's reads already heal from one (this used to be the one request that did
    // not, so a Kindle that moved could be browsed but never given a PDF).
    try {
      return await this._withLink(linkId, send);
    } catch (err) {
      const said = String((err && err.message) || err);
      if (isConnectError(err)) {
        // A Kindle that has just woken has no server up yet: look on the LAN once more, then try
        // again. Nothing was sent, so this cannot keep the PDF twice.
        this.log('Grimoire send: no answer from', link.host + ':' + link.port, '-', said);
        try { this._probe(); } catch (e) {}
        await pause(1500);
        return await this._withLink(linkId, send);
      }
      if (/grimoire-pdf-slow|grimoire-pdf-busy/.test(said)) {
        // The Kindle dropped the part, so nothing was kept: after a stall of half a minute (a Wi-Fi
        // hiccup, or the Kindle busy with the last import) one more try often goes straight through.
        this.log('Grimoire send:', said, '- trying once more');
        await pause(2000);
        return await this._withLink(linkId, send);
      }
      throw err;
    }
  }

  /** One try at `POST /link/send`, streamed from disk, never held in memory. */
  _streamPdf(link, file, stat, name, hash) {
    this.log('Grimoire send:', name, '(' + Math.round(stat.size / 1024) + ' KB) to', link.host + ':' + link.port);
    const timestamp = Math.floor(this.now() / 1000);
    const nonce = crypto.randomBytes(12).toString('hex');
    const signature = computeSignature(this._linkKey(link), {
      method: 'POST', path: '/link/send', timestamp, nonce, bodyHash: hash
    });
    const headers = {
      'X-Grimoire-Id': this.identity().id,
      'X-Grimoire-Ts': String(timestamp),
      'X-Grimoire-Nonce': nonce,
      'X-Grimoire-Sig': signature,
      'X-Grimoire-Body-Sha256': hash,
      // The file's own name, percent-encoded: an HTTP header carries ASCII only, this is how Share's
      // page sends one too, and the Kindle decodes it back to the name it shows.
      'X-Grimoire-Name': encodeURIComponent(name),
      'Accept': 'application/json',
      'Content-Length': String(stat.size),
      'Content-Type': 'application/pdf'
    };

    return new Promise((resolve, reject) => {
      let settled = false;
      let stream = null;
      let request = null;
      const done = (err, value) => {
        if (settled) return;
        settled = true;
        // A refusal comes while the body may still be going out: stop reading the file, and let the
        // connection go, rather than pushing a whole PDF into one the Kindle already answered.
        if (err) {
          if (stream) stream.destroy();
          if (request) request.destroy();
        }
        if (err) reject(err); else resolve(value);
      };
      request = http.request({
        host: link.host,
        port: link.port,
        method: 'POST',
        path: '/link/send',
        headers,
        agent: false,
        timeout: 120000
      }, (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_ANSWER_BYTES) {
            request.destroy(new Error('grimoire-response-too-big'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (res.statusCode !== 200) return done(sendError(res.statusCode, Buffer.concat(chunks)));
          done(null, { name, size: stat.size });
        });
        res.on('error', (err) => done(err));
      });
      request.on('timeout', () => request.destroy(new Error('timeout')));
      request.on('error', (err) => done(err));
      stream = fs.createReadStream(file);
      stream.on('error', (err) => { request.destroy(); done(err); });
      stream.pipe(request);
    });
  }

  /** What the local copy holds: pages, thumbnails and bytes, for the shelf's badge. */
  async getCacheStatus(linkId) {
    const out = { pages: 0, thumbs: 0, bytes: 0, saved: false };
    const root = this._cacheRoot(linkId);
    if (!root) return out;
    const walk = async (dir) => {
      let entries;
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
      for (const entry of entries) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(file);
          continue;
        }
        try { out.bytes += (await fs.promises.stat(file)).size; } catch (e) {}
        if (entry.name.endsWith('.png')) {
          if (file.includes(path.sep + 'pages' + path.sep)) out.pages += 1;
          else out.thumbs += 1;
        }
      }
    };
    await walk(root);
    out.saved = out.pages > 0;
    return out;
  }

  _imageDataUrl(body) {
    if (!Buffer.isBuffer(body) || body.length === 0 || body.length > MAX_IMAGE_BYTES) {
      throw new Error('grimoire-bad-image');
    }
    if (!pngSize(body)) throw new Error('grimoire-bad-image');
    return 'data:image/png;base64,' + body.toString('base64');
  }

  /**
   * Whether a newly announced address is really the paired Kindle. The announcement's public key
   * is public, so it proves nothing; a signed challenge answered with an HMAC only the pairing key
   * can make does. Without it, a spoofed announcement could draw signed requests to another host.
   */
  async _proveHost(link, host, port) {
    const seen = link.id + ':' + host + ':' + port;
    const at = this.provenHosts.get(seen);
    if (at && this.now() - at < HOST_PROOF_TTL_MS) return true;

    const challenge = crypto.randomBytes(16).toString('hex');
    try {
      const res = await this._signed({ ...link, host, port }, {
        method: 'GET',
        path: '/link/ping?c=' + challenge,
        timeout: HOST_PROOF_TIMEOUT_MS
      });
      let data = null;
      try { data = JSON.parse(res.body.toString('utf8')); } catch (e) { data = null; }
      if (!this._open(link.key)) return false;
      const expected = hmacHex(this._linkKey(link), 'grimoire-host-v1:' + challenge);
      if (!data || !equalHex(expected, data.proof)) return false;
      this.provenHosts.set(seen, this.now());
      return true;
    } catch (e) {
      return false;
    }
  }

  // --- Transport ------------------------------------------------------------

  _http({ host, port, method = 'GET', path, headers = {}, body = null, timeout = REQUEST_TIMEOUT_MS }) {
    return new Promise((resolve, reject) => {
      const requestHeaders = { ...headers };
      if (body && body.length) requestHeaders['Content-Length'] = String(body.length);

      let request;
      try {
        request = http.request({ host, port, method, path, headers: requestHeaders, timeout, agent: false }, (res) => {
          const chunks = [];
          let total = 0;
          let tooBig = false;
          res.on('data', (chunk) => {
            if (tooBig) return;
            total += chunk.length;
            if (total > MAX_RESPONSE_BYTES) {
              tooBig = true;
              chunks.length = 0;
              request.destroy(new Error('grimoire-response-too-big'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            if (tooBig) return;
            resolve({
              status: res.statusCode || 0,
              headers: res.headers || {},
              body: Buffer.concat(chunks)
            });
          });
          res.on('error', reject);
        });
      } catch (e) {
        reject(e);
        return;
      }

      request.on('timeout', () => request.destroy(new Error('timeout')));
      request.on('error', reject);
      if (body && body.length) request.write(body);
      request.end();
    });
  }

  _linkKey(link) {
    // (a key this computer cannot open signs nothing the Kindle accepts: it answers 401, and the
    // shelf offers to pair again)
    return fromBase64(this._open(link.key) || '');
  }

  async _signed(link, { method, path, body = null, timeout = REQUEST_TIMEOUT_MS }) {
    await this.unlock();
    if (this._open(link.key) === undefined) throw new Error('grimoire-locked');
    const payload = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const timestamp = Math.floor(this.now() / 1000);
    const nonce = crypto.randomBytes(12).toString('hex');
    const signature = computeSignature(this._linkKey(link), { method, path, timestamp, nonce, body: payload });

    const headers = {
      'X-Grimoire-Id': this.identity().id,
      'X-Grimoire-Ts': String(timestamp),
      'X-Grimoire-Nonce': nonce,
      'X-Grimoire-Sig': signature,
      Accept: 'application/json, image/png'
    };
    if (payload.length) headers['Content-Type'] = 'application/json';

    const res = await this._http({
      host: link.host,
      port: link.port,
      method,
      path,
      headers,
      body: payload.length ? payload : null,
      timeout
    });

    if (res.status !== 200) throw replyError(res.status, res.body);
    return res;
  }

  /**
   * Runs a request for a link, and when it cannot be reached where it was last
   * seen, looks on the LAN again (a new DHCP lease is the normal case).
   */
  async _withLink(linkId, run) {
    const link = this.links().find((entry) => entry.id === linkId);
    if (!link) throw new Error('grimoire-not-linked');

    try {
      return await run(link);
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      const device = this.liveDevices().find((entry) => entry.id === linkId);
      if (!device || (device.host === link.host && device.port === link.port)) throw err;
      // Anyone on the LAN can announce any address: believe a move only from a host that answers
      // a signed challenge with the pairing key.
      if (!(await this._proveHost(link, device.host, device.port))) throw err;

      const moved = { ...link, host: device.host, port: device.port };
      this.saveLinks(this.links().map((entry) => (entry.id === linkId ? moved : entry)));
      return await run(moved);
    }
  }
}

module.exports = {
  GrimoireLink,
  DISCOVERY_PORT,
  ANNOUNCEMENT_PREFIX,
  EVENT_PREFIX,
  PROBE,
  PROTOCOL_VERSION,
  MAX_RESPONSE_BYTES,
  computeSignature,
  deriveSessionKey,
  pairProof,
  parseAnnouncement,
  parseEvent,
  normalizeNotebook,
  normalizeFolder,
  publicLink
};
