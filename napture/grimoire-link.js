// Grimoire link.
//
// Pairs Napture with a Kindle running Grimoire and reads its notebooks over the link, version 2
// (grimoire-link/2, Grimoire's docs/LINK-PROTOCOL.md). The protocol itself is grimoire-link-core.js,
// copied from Grimoire: pairing by a number that both screens show and both users compare, then
// encrypted, authenticated sessions for every request. This file is Napture's side around it:
//   * the send function the module calls, over Node's http, in the main process only,
//   * UDP discovery: Kindles with their pairing card open, and Kindles still on Grimoire 2.4 (listed so
//     their users know to update, never paired with),
//   * the pairing record, sealed with the system key store (safeStorage) and never stored in the clear,
//   * one session per paired Kindle, found again with a find probe when its address changed,
//   * a held events request while a page shows the Kindle, so the shelf hears of a change at once,
//   * a local copy of the listing and of pages as they are read, so the shelf opens at once and keeps
//     working while the Kindle is asleep or away.
//
// There is deliberately no relay: across networks a VPN is required, and that is a network decision,
// not a browser one.

'use strict';

const dgram = require('dgram');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const core = require('./grimoire-link-core');

const DISCOVERY_PORT = core.DISCOVERY_PORT;
/** A Kindle broadcasts its card every 2 s while the card is open: one not heard for this long has closed it. */
const CARD_TTL_MS = 15000;
const MANIFEST_TTL_MS = 60000;
/** Reachable means a sealed answer this recently: a held events request answers at least every 25 s. */
const ONLINE_TTL_MS = 60000;
/** How long the answers to a find probe are taken (section 4.2). */
const FIND_WINDOW_MS = 5000;
/** The first pause after a failed events request; each failure doubles it, up to the maximum. */
const EVENTS_RETRY_MS = 5000;
const EVENTS_RETRY_MAX_MS = 60000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** A PNG header may name any size; the renderer must not be asked to allocate a huge bitmap. */
const MAX_IMAGE_PIXELS = 12 * 1024 * 1024;
const MAX_IMAGE_SIDE = 8192;
const THUMB_CACHE_LIMIT = 80;
/** The Kindle's import limit for one PDF (section 9.6); the module refuses more as well. */
const MAX_PDF_BYTES = 64 * 1024 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** A value sealed with the OS's own key store (safeStorage) is stored as this, then its bytes in base64. */
const SEALED_PREFIX = 'safe:';
/** The paired Kindles: each one's id, name, last address and its sealed pairing record. */
const LINKS_KEY = 'grimoire_link2';
/** Set when Grimoire 2.4 pairings were removed, until a Kindle is paired again. */
const NOTICE_KEY = 'grimoire_link2_notice';
/** What Grimoire 2.4's link stored: its X25519 secret, and each pairing with its key (section 16.3). */
const LEGACY_KEYS = ['grimoire_device_private_key', 'grimoire_links'];
const LINK_ID = /^[0-9a-f]{32}$/;
/**
 * Failures that are about the pairing or the link itself, not the Kindle being away: the local copy
 * does not stand in for them, so the shelf can say what is wrong (and offer Pair again). A key store
 * that is locked for now is not one of them: the copy on disk is read as when the Kindle is away.
 */
const PAIRING_CODES = new Set(['unknown-peer', 'old-kindle', 'newer-kindle', 'off', 'refused']);
/** Failures where a page that was never copied is "not saved on this computer yet". */
const AWAY_CODES = new Set(['offline', 'asleep', 'busy']);

function isSealed(value) {
  return typeof value === 'string' && value.startsWith(SEALED_PREFIX) && value.length > SEALED_PREFIX.length;
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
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

/** How much of a name the Kindle shows: it cleans what it gets, as Share's uploads, and keeps `.pdf`. */
const PDF_NAME_BYTES = 180;

/**
 * The name a PDF takes in the Kindle's library: its own, with what a file name there may not hold
 * replaced and cut to a sensible length, `.pdf` at its end. It travels inside the sealed offer's head
 * as JSON, so a space, a `%` or a letter past ASCII arrives as itself.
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

/** What a page may know of a pairing: never the sealed record. */
function publicLink(link) {
  return {
    id: link.id,
    name: link.name,
    host: link.host,
    port: link.port,
    pairedAt: link.pairedAt || null
  };
}

/**
 * What a page is told about a failure: a code for its logic and, for the module's errors, the module's
 * own English sentence, shown as it is (its messages are fixed text: never a key, a number or a name).
 * Napture's own codes get their text from i18n in the page.
 */
function errorInfo(err) {
  if (err instanceof core.LinkError) return { error: 'grimoire-' + err.code, message: err.message };
  return { error: String((err && err.message) || err || 'grimoire-error') };
}

function isPairingError(err) {
  if (err instanceof core.LinkError) return PAIRING_CODES.has(err.code);
  return /grimoire-not-linked|grimoire-key-unreadable/.test(String((err && err.message) || err));
}

/** For the log only: a LinkError's code and its detail (which never holds a key, a number or a name). */
function describe(err) {
  if (err instanceof core.LinkError) return err.code + (err.detail ? ' (' + err.detail + ')' : '');
  return String((err && err.message) || err);
}

/**
 * The send function the module calls for every request (section 15). One request per connection
 * (`agent: false`: the Kindle takes no kept-alive connection), to the IP literal the module gives (the
 * Kindle refuses names in Host), with exactly the module's headers (Node adds Host and
 * `Connection: close`, nothing else), a body that is a Buffer or, for a PDF, an async iterable streamed
 * as it is sealed, at most core.ANSWER_WIRE_MAX bytes of answer held, and `timeoutMs` as a deadline for
 * the whole request. Main process only: no renderer ever reaches the Kindle.
 */
function sendRequest({ host, port, method, path: target, headers, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value);
    };
    let req;
    try {
      req = http.request({ host, port, method, path: target, headers, agent: false }, (res) => {
        const parts = [];
        let size = 0;
        res.on('data', (b) => {
          size += b.length;
          if (size > core.ANSWER_WIRE_MAX) req.destroy(new Error('answer too large'));
          else parts.push(b);
        });
        res.on('end', () => finish(null, { status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
        res.on('error', (err) => finish(err));
      });
    } catch (err) {
      reject(err);
      return;
    }
    timer = setTimeout(() => req.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })), timeoutMs);
    req.on('error', (err) => finish(err));
    if (!body || Buffer.isBuffer(body)) req.end(body);
    else pipeline(Readable.from(body), req).catch((err) => req.destroy(err));
  });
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

    this.discoveryPort = Number.isInteger(options.discoveryPort) ? options.discoveryPort : DISCOVERY_PORT;
    this.broadcastHost = typeof options.broadcastHost === 'string' ? options.broadcastHost : '255.255.255.255';
    this.findWindowMs = Number.isFinite(options.findWindowMs) ? options.findWindowMs : FIND_WINDOW_MS;
    this.eventsRetryMs = Number.isFinite(options.eventsRetryMs) ? options.eventsRetryMs : EVENTS_RETRY_MS;

    // safeStorage: the pairing record holds the long-term key, so it is stored only sealed with the
    // OS's own key store. Without one, Napture does not pair (_keyStoreRefusal).
    const store = options.safeStorage;
    this.safeStorage = store && typeof store.encryptStringAsync === 'function' && typeof store.decryptStringAsync === 'function'
      ? store
      : null;

    // The protocol: pairing attempts, sessions, sealing. `now` and `sleep` are the link's own, so the
    // module's polls and limits follow the same clock as everything here.
    this.v2 = core.createLink({
      send: typeof options.send === 'function' ? options.send : sendRequest,
      now: this.now,
      sleep: this.sleep,
      ...(typeof options.random === 'function' ? { random: options.random } : {})
    });

    this.cards = new Map(); // 'host:port' -> a Kindle with its pairing card open
    this.oldKindles = new Map(); // host -> a Kindle on Grimoire 2.4, to be updated
    this.finders = new Set(); // the find probes waiting for an answer
    this.finding = new Map(); // link id -> the find under way for it
    this.sessions = new Map(); // link id -> { session, sealed }: one session per paired Kindle
    this.opening = new Map(); // link id -> its record being opened
    this.seen = new Map(); // link id -> when its last sealed answer came
    this.watchers = new Map(); // link id -> the pages that show it
    this.loops = new Map(); // link id -> its events loop
    this.pairing = null; // { attempt, owner, host, port }: at most one pairing attempt
    this.manifests = new Map();
    this.changed = new Set(); // link ids whose listing changed on the Kindle since it was last read
    this.thumbs = new Map();
    this.faces = new Map();
    this.refreshing = new Map();
    this.onLibraryChange = typeof options.onLibraryChange === 'function' ? options.onLibraryChange : null;
    // A local copy of what has been read, so the shelf opens instantly and works when the Kindle
    // is off. Only the link ever writes it: no cloud, no other path to the network. Nothing is
    // copied ahead of reading: the Kindle renders one page per page actually opened here.
    this.cacheDir = typeof options.cacheDir === 'string' && options.cacheDir ? options.cacheDir : null;

    this.socket = null;
    this.socketError = null;
    this.stopped = false;
    this._waits = new Set();
    this._migrated = false;
    this._self = null;
  }

  // --- Identity -------------------------------------------------------------

  /**
   * This computer's id and name. The id is in the transcript the pairing number covers: 32 hex digits,
   * made once and kept (not secret). An id from Grimoire 2.4 (16 digits) is replaced, since no Kindle
   * knows it any more. The name is cleaned by section 3's rules before it goes on the wire.
   */
  me() {
    if (this._self) return this._self;

    let id = this.settings.get('grimoire_device_id', null);
    if (typeof id !== 'string' || !LINK_ID.test(id)) {
      id = core.newDeviceId();
      this.settings.set('grimoire_device_id', id);
    }

    let name = this.settings.get('grimoire_device_name', null);
    if (typeof name !== 'string' || !name.trim()) {
      name = os.hostname() || 'Napture';
      this.settings.set('grimoire_device_name', name);
    }

    this._self = { id, name: core.cleanName(name) };
    return this._self;
  }

  // --- Migration from Grimoire 2.4 (section 16.3) ---------------------------

  /**
   * Pairings made with Grimoire 2.4 do not carry over: its secret and its pairing keys are key
   * material stored in the clear that opens nothing any more, so they are deleted on the first start
   * of this version. The local copy kept under 2.4's Kindle ids goes with them (no pairing of this
   * version can reach it, and it holds private pages). Until a Kindle is paired again, the shelf says
   * that Kindles paired before must be paired again.
   */
  _migrate() {
    if (this._migrated) return;
    this._migrated = true;
    const old = this.settings.get('grimoire_links', null);
    const oldKey = this.settings.get('grimoire_device_private_key', null);
    if (old == null && oldKey == null) return;
    const had = Array.isArray(old) ? old.filter((entry) => entry && typeof entry.id === 'string') : [];
    if (had.length) this.settings.set(NOTICE_KEY, true);
    for (const key of LEGACY_KEYS) this.settings.set(key, null);
    const current = new Set(this.links().map((link) => link.id));
    for (const entry of had) {
      const root = current.has(entry.id) ? null : this._cacheRoot(entry.id);
      if (root) fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
    }
    this.log('Grimoire: removed the Grimoire 2.4 link keys; Kindles paired with 2.4 pair again.');
  }

  // --- Paired Kindles -------------------------------------------------------

  links() {
    this._migrate();
    const list = this.settings.get(LINKS_KEY, []);
    if (!Array.isArray(list)) return [];
    return list.filter((link) => link && typeof link.id === 'string' && LINK_ID.test(link.id) &&
      typeof link.name === 'string' && isSealed(link.sealed) && net.isIP(String(link.host)) &&
      Number.isInteger(link.port) && link.port >= 1 && link.port <= 65535);
  }

  saveLinks(list) {
    this.settings.set(LINKS_KEY, list);
  }

  getStatus() {
    const me = this.me();
    const now = this.now();
    const links = this.links();
    return {
      deviceId: me.id,
      deviceName: me.name,
      discovery: Boolean(this.socket) && !this.socketError,
      discoveryError: this.socketError,
      // (said until a Kindle is paired again: pairings made with Grimoire 2.4 were removed)
      repairNotice: this.settings.get(NOTICE_KEY, false) === true && links.length === 0,
      links: links.map((link) => ({
        ...publicLink(link),
        online: this.seen.has(link.id) && now - this.seen.get(link.id) < ONLINE_TTL_MS
      }))
    };
  }

  // --- Discovery (section 4) ------------------------------------------------

  start() {
    this.stopped = false;
    this._migrate();
    return this._ensureSocket();
  }

  /**
   * Closes the link: the pairing attempt is cancelled, the events loops end, each live session is
   * ended on its Kindle (section 9.9, best effort) and the socket closes. Resolves when the Kindles
   * have answered or failed, for whoever wants to wait.
   */
  stop() {
    this.stopped = true;
    for (const wake of Array.from(this._waits)) wake();
    if (this.pairing) this.pairCancel({ owner: this.pairing.owner });
    this.watchers.clear();
    const ends = Array.from(this.sessions.values()).map(({ session }) => session.end().catch(() => {}));
    this.sessions.clear();
    for (const finder of Array.from(this.finders)) finder.cancel();
    if (this.socket) {
      const socket = this.socket;
      this.socket = null;
      try { socket.close(); } catch (e) {}
    }
    return Promise.all(ends).then(() => {});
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

  _sendDatagram(payload, port, host) {
    if (!this.socket) return;
    try {
      this.socket.send(payload, 0, payload.length, port, host);
    } catch (e) {}
  }

  /** Both probes: the card probe, and Grimoire 2.4's, which only a Kindle that needs an update answers. */
  _probe() {
    if (!this.socket) return;
    const probes = core.discoveryProbes();
    for (const host of this._destinations()) {
      for (const probe of probes) this._sendDatagram(probe, this.discoveryPort, host);
    }
  }

  _onDatagram(message, rinfo) {
    if (!Buffer.isBuffer(message) || !rinfo) return;
    for (const finder of Array.from(this.finders)) finder(message, rinfo);
    const got = core.parseDatagram(message, rinfo);
    if (got) this.noteCard(got);
  }

  /** Records a Kindle heard on the network (also the seam tests use): an open card, or a 2.4 Kindle. */
  noteCard(got) {
    if (!got || !net.isIP(String(got.host))) return;
    if (got.kind === 'card') {
      this.cards.set(got.host + ':' + got.port, { name: got.name, host: got.host, port: got.port, lastSeen: this.now() });
    } else if (got.kind === 'old-kindle' && got.error) {
      this.oldKindles.set(got.host, { name: got.name, host: got.host, message: got.error.message, lastSeen: this.now() });
    }
  }

  /**
   * What can be listed to pair with: Kindles whose card is open (keyed by address and port: the card
   * carries no id), then Kindles still on Grimoire 2.4 with the module's text and no Pair button.
   */
  liveDevices() {
    const now = this.now();
    for (const [key, card] of this.cards) if (now - card.lastSeen > CARD_TTL_MS) this.cards.delete(key);
    for (const [key, old] of this.oldKindles) if (now - old.lastSeen > CARD_TTL_MS) this.oldKindles.delete(key);
    const byName = (a, b) => a.name.localeCompare(b.name);
    const cards = Array.from(this.cards.values())
      .map((card) => ({ id: card.host + ':' + card.port, kind: 'card', name: card.name, host: card.host, port: card.port }))
      .sort(byName);
    const hosts = new Set(cards.map((card) => card.host));
    const old = Array.from(this.oldKindles.values())
      .filter((entry) => !hosts.has(entry.host))
      .map((entry) => ({ id: 'old:' + entry.host, kind: 'old-kindle', name: entry.name, host: entry.host, message: entry.message }))
      .sort(byName);
    return cards.concat(old);
  }

  /**
   * Probes the LAN and resolves with everything that answered inside the window, so a caller can show
   * Kindles without any address typing. The Kindle answers a card probe only while its card is open.
   */
  discover({ timeoutMs = 1800 } = {}) {
    this._ensureSocket();
    this._probe();
    return new Promise((resolve) => {
      const again = setInterval(() => this._probe(), 500);
      if (typeof again.unref === 'function') again.unref();
      setTimeout(() => {
        clearInterval(again);
        resolve({ devices: this.liveDevices(), discovery: Boolean(this.socket) && !this.socketError });
      }, Math.max(0, timeoutMs));
    });
  }

  // --- The key store (sections 6.2 and 15) ---------------------------------

  /**
   * Why Napture will not pair here, or null. The pairing key is kept only sealed by the system key
   * store: with none, or with the basic_text store (a fixed key that any program can use), there is
   * nothing that keeps the key from other programs, so Napture refuses to pair at all.
   */
  async _keyStoreRefusal() {
    const store = this.safeStorage;
    if (!store) return 'grimoire-no-keystore';
    let available = false;
    try { available = Boolean(await store.isAsyncEncryptionAvailable()); } catch (e) { available = false; }
    // (where Electron still offers the synchronous check, it must agree)
    if (available && typeof store.isEncryptionAvailable === 'function') {
      try { available = Boolean(store.isEncryptionAvailable()); } catch (e) { available = false; }
    }
    if (!available) return 'grimoire-no-keystore';
    if (typeof store.getSelectedStorageBackend === 'function') {
      let backend = '';
      try { backend = String(store.getSelectedStorageBackend()); } catch (e) { backend = ''; }
      if (backend === 'basic_text') return 'grimoire-basic-text';
    }
    return null;
  }

  async _seal(text) {
    const refused = await this._keyStoreRefusal();
    if (refused) throw new Error(refused);
    let sealed;
    try {
      sealed = await this.safeStorage.encryptStringAsync(text);
    } catch (e) {
      this.log('Grimoire: the pairing could not be sealed:', String((e && e.message) || e));
      throw new Error('grimoire-no-keystore');
    }
    return SEALED_PREFIX + Buffer.from(sealed).toString('base64');
  }

  /**
   * A stored pairing record, opened. Throws grimoire-locked while the key store cannot be reached (the
   * record is kept for a run that can reach it), and grimoire-key-unreadable when the key store cannot
   * open it (sealed on another computer, or before the store was reset): that pairing needs pairing
   * again, and it is kept until the user pairs again or forgets it.
   */
  async _openRecord(entry) {
    const store = this.safeStorage;
    let available = false;
    try { available = Boolean(store && await store.isAsyncEncryptionAvailable()); } catch (e) { available = false; }
    if (!available) throw new Error('grimoire-locked');
    let out = null;
    try {
      out = await store.decryptStringAsync(Buffer.from(entry.sealed.slice(SEALED_PREFIX.length), 'base64'));
    } catch (e) {
      this.log('Grimoire: a pairing could not be opened:', String((e && e.message) || e));
      throw new Error('grimoire-key-unreadable');
    }
    const record = out && typeof out.result === 'string' ? out.result : '';
    try {
      core.describeRecord(record);
    } catch (e) {
      throw new Error('grimoire-key-unreadable');
    }
    return { record, reseal: Boolean(out.shouldReEncrypt) };
  }

  // --- Sessions (sections 7 and 8) -----------------------------------------

  /** The session for a paired Kindle: one per Kindle while the app runs; it starts and restarts itself. */
  async _session(linkId) {
    const entry = this.links().find((link) => link.id === linkId);
    if (!entry) throw new Error('grimoire-not-linked');
    const have = this.sessions.get(linkId);
    if (have && have.sealed === entry.sealed) return have.session;
    if (!this.opening.has(linkId)) {
      const run = this._openRecord(entry).then(({ record, reseal }) => {
        const session = this.v2.session(record, { host: entry.host, port: entry.port });
        const still = this.links().find((link) => link.id === linkId);
        if (still && still.sealed === entry.sealed) {
          const held = { session, sealed: entry.sealed };
          this.sessions.set(linkId, held);
          // The key store rotated its key: sealed again under the new one (best effort).
          if (reseal) {
            this._seal(record).then((sealed) => {
              this.saveLinks(this.links().map((link) => (link.id === linkId && link.sealed === entry.sealed ? { ...link, sealed } : link)));
              held.sealed = sealed;
            }).catch(() => {});
          }
        }
        return session;
      }).finally(() => this.opening.delete(linkId));
      this.opening.set(linkId, run);
    }
    return this.opening.get(linkId);
  }

  /**
   * Runs a session call for a paired Kindle. When the Kindle does not answer where it was, it is looked
   * for with a find probe (a new DHCP lease is the normal case), and the call is made once more at the
   * address that answered. Only the paired Kindle can answer a find, and the session it starts there
   * authenticates it again.
   */
  async _withSession(linkId, run) {
    const session = await this._session(linkId);
    try {
      const out = await run(session);
      this.seen.set(linkId, this.now());
      return out;
    } catch (err) {
      if (!(err instanceof core.LinkError) || err.code !== 'offline') throw err;
      this.seen.delete(linkId);
      const found = await this._find(linkId, session);
      if (!found) throw err;
      this._moveTo(linkId, session, found);
      const out = await run(session);
      this.seen.set(linkId, this.now());
      return out;
    }
  }

  _moveTo(linkId, session, { host, port }) {
    session.moveTo(host, port);
    this.saveLinks(this.links().map((link) => (link.id === linkId ? { ...link, host, port } : link)));
  }

  /**
   * Section 4.2: a find probe, by broadcast and to the last address, that only the paired Kindle can
   * answer. The module checks each answer that comes in the next five seconds; the first that checks
   * gives the Kindle's new address. One find per Kindle at a time: calls that fail together share it.
   */
  _find(linkId, session) {
    if (this.finding.has(linkId)) return this.finding.get(linkId);
    if (this.stopped || !this._ensureSocket()) return Promise.resolve(null);
    const probe = session.find();
    const run = new Promise((resolve) => {
      let timer = null;
      const done = (value) => {
        if (!this.finders.has(finder)) return;
        this.finders.delete(finder);
        clearTimeout(timer);
        resolve(value);
      };
      const finder = (buf, rinfo) => {
        const got = probe.check(buf, rinfo);
        if (got && net.isIP(got.host)) done(got);
      };
      finder.cancel = () => done(null);
      this.finders.add(finder);
      timer = setTimeout(() => done(null), this.findWindowMs);
      const hosts = new Set(this._destinations().concat(session.host));
      for (const host of hosts) this._sendDatagram(probe.datagram, this.discoveryPort, host);
    }).finally(() => this.finding.delete(linkId));
    this.finding.set(linkId, run);
    return run;
  }

  // --- Pairing (section 5) --------------------------------------------------
  //
  // One attempt per press of Pair, never retried by itself: each attempt is one more guess for a
  // machine in the middle, which the number comparison limits to one in a million per attempt. The
  // attempt belongs to the page that started it (`owner`), and only that page moves it on.

  /**
   * Starts an attempt with a Kindle whose card is listed (never an address a page names), and
   * resolves with the number to show at once and the Kindle's name.
   */
  async pairBegin(deviceId, { owner = null } = {}) {
    const card = this.liveDevices().find((device) => device.kind === 'card' && device.id === String(deviceId || ''));
    if (!card) throw new Error('grimoire-device-missing');
    const refused = await this._keyStoreRefusal();
    if (refused) throw new Error(refused);
    // A press from the page that holds an attempt ends that attempt: its screen is gone (a reload).
    if (this.pairing && this.pairing.owner === owner) this.pairCancel({ owner });
    const me = this.me();
    // (throws pair-busy while another page's attempt runs, pair-wait after three in a minute)
    const attempt = this.v2.pair({ host: card.host, port: card.port, computerId: me.id, computerName: me.name });
    const pairing = { attempt, owner, host: card.host, port: card.port };
    this.pairing = pairing;
    try {
      const shown = await attempt.begin();
      return { numberText: shown.numberText, kindleName: shown.kindleName };
    } catch (err) {
      if (this.pairing === pairing) this.pairing = null;
      throw err;
    }
  }

  _pairingOf(owner) {
    const pairing = this.pairing;
    if (!pairing || pairing.owner !== owner) throw new Error('grimoire-pair-none');
    return pairing;
  }

  /** Resolves once the Kindle shows its number too: from then on Confirm may be pressed. */
  async pairReveal({ owner = null } = {}) {
    const pairing = this._pairingOf(owner);
    try {
      await pairing.attempt.reveal();
      return {};
    } catch (err) {
      if (this.pairing === pairing) this.pairing = null;
      throw err;
    }
  }

  /**
   * The user pressed Confirm: resolves once the Kindle's user confirmed as well and the Kindle proved
   * it holds the same key (the module waits up to 150 s from the start). The record is stored sealed;
   * no page ever sees it.
   */
  async pairConfirm({ owner = null } = {}) {
    const pairing = this._pairingOf(owner);
    let paired;
    try {
      paired = await pairing.attempt.confirm();
    } finally {
      if (this.pairing === pairing) this.pairing = null;
    }
    const link = await this._storePairing(paired, pairing);
    return { link: publicLink(link) };
  }

  /** Cancel pressed, or the screen closed: at any step. Never throws. */
  pairCancel({ owner = null } = {}) {
    const pairing = this.pairing;
    if (!pairing || pairing.owner !== owner) return {};
    this.pairing = null;
    pairing.attempt.cancel();
    return {};
  }

  async _storePairing({ record, kindleId, kindleName }, pairing) {
    const sealed = await this._seal(record);
    let pairedAt = null;
    try { pairedAt = core.describeRecord(record).pairedAt; } catch (e) { pairedAt = null; }
    const link = { id: kindleId, name: kindleName, host: pairing.host, port: pairing.port, pairedAt, sealed };
    this.saveLinks(this.links().filter((entry) => entry.id !== kindleId).concat(link));
    this.settings.set(NOTICE_KEY, false);
    // The Kindle replaced any entry it had for this computer, and ended that entry's session: the new
    // session starts from the record at hand, without opening it again.
    this.opening.delete(kindleId);
    this.sessions.set(kindleId, { session: this.v2.session(record, { host: link.host, port: link.port }), sealed });
    this.manifests.delete(kindleId);
    this.seen.set(kindleId, this.now());
    return link;
  }

  /**
   * Forget: the Kindle is asked to forget this computer (section 9.8), then the pairing is deleted
   * here whatever it answered. `reached` says whether the Kindle took it; when not, its user forgets
   * this computer on the Kindle too.
   */
  async unlink(linkId) {
    const id = String(linkId || '');
    const entry = this.links().find((link) => link.id === id);
    if (!entry) return { links: this.getStatus().links, reached: true };
    let reached = false;
    try {
      const session = await this._session(id);
      await session.unpair();
      reached = true;
    } catch (err) {
      this.log('Grimoire unpair: the Kindle did not take it:', describe(err));
    }
    this.saveLinks(this.links().filter((link) => link.id !== id));
    this.sessions.delete(id);
    this.opening.delete(id);
    this.seen.delete(id);
    this.watchers.delete(id);
    this.manifests.delete(id);
    this.changed.delete(id);
    for (const key of Array.from(this.thumbs.keys())) {
      if (key.startsWith(id + ':')) this.thumbs.delete(key);
    }
    for (const key of Array.from(this.faces.keys())) {
      if (key.startsWith(id + ':')) this.faces.delete(key);
    }
    const root = this._cacheRoot(id);
    if (root) fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
    return { links: this.getStatus().links, reached };
  }

  // --- Changes (section 9.5) ------------------------------------------------

  /**
   * A page shows a Kindle (on) or no longer does (off). While any page shows it, one events request is
   * held on that Kindle, which answers it as soon as its library changes: the shelf reads the listing
   * again at once. A page watches one Kindle at a time.
   */
  watch(linkId, on, owner = null) {
    const id = String(linkId || '');
    for (const [key, owners] of this.watchers) {
      owners.delete(owner);
      if (!owners.size) this.watchers.delete(key);
    }
    if (on && !this.stopped && this.links().some((link) => link.id === id)) {
      if (!this.watchers.has(id)) this.watchers.set(id, new Set());
      this.watchers.get(id).add(owner);
      if (!this.loops.has(id)) this._startLoop(id);
    }
    return { watching: this.watchers.has(id) };
  }

  _startLoop(id) {
    const run = this._eventsLoop(id)
      .catch((err) => this.log('Grimoire events stopped:', describe(err)))
      .finally(() => {
        this.loops.delete(id);
        // (a page that started watching just as the loop ended)
        if (!this.stopped && this.watchers.has(id)) this._startLoop(id);
      });
    this.loops.set(id, run);
  }

  async _eventsLoop(id) {
    let revision = this._revision(id);
    let pause = this.eventsRetryMs;
    while (!this.stopped && this.watchers.has(id)) {
      const asked = Date.now();
      let answer;
      try {
        answer = await this._withSession(id, (session) => session.events(revision));
      } catch (err) {
        if (this.stopped || !this.watchers.has(id)) return;
        // Away, asleep, or no longer paired: asked again later, less often each time.
        this.log('Grimoire events:', describe(err));
        await this._pause(pause);
        pause = Math.min(pause * 2, EVENTS_RETRY_MAX_MS);
        continue;
      }
      pause = this.eventsRetryMs;
      const was = revision;
      if (answer.revision && answer.revision !== revision) revision = answer.revision;
      // (the first answer only says where the listing is now, when this computer had none)
      if (was && revision !== was) {
        this._libraryChanged(id);
      } else if (Date.now() - asked < Math.min(1000, this.eventsRetryMs)) {
        // An answer with no change should have been held: never ask in a tight loop.
        await this._pause(Math.min(1000, this.eventsRetryMs));
      }
    }
  }

  _libraryChanged(id) {
    // The listing is stale from now on, even if the shelf asks without asking for a fresh read (and
    // the copy on disk is no fresher).
    this.manifests.delete(id);
    this.changed.add(id);
    if (!this.onLibraryChange) return;
    try {
      this.onLibraryChange(id);
    } catch (err) {
      this.log('Grimoire change callback failed:', String((err && err.message) || err));
    }
  }

  /** A pause in real time (the events loop's), which stop() ends early. */
  _pause(ms) {
    return new Promise((resolve) => {
      let timer = null;
      const wake = () => {
        clearTimeout(timer);
        this._waits.delete(wake);
        resolve();
      };
      timer = setTimeout(wake, Math.max(0, ms));
      if (typeof timer.unref === 'function') timer.unref();
      this._waits.add(wake);
    });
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
  async _cachedPage(linkId, notebookId, page, suffix, revision, anyRevision = true) {
    const root = this._cacheRoot(linkId);
    if (!root) return null;
    const dir = path.join(root, 'pages', this._safeName(notebookId));
    const name = String(page) + suffix + '.png';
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
    if (!force && cached && !this.changed.has(linkId)) {
      if (this.now() - cached.fetchedAt < MANIFEST_TTL_MS) return cached;
      // Stale-while-revalidate: the shelf opens at once from the copy, and the link updates it.
      this._refreshManifest(linkId).catch(() => {});
      return { ...cached, cached: true };
    }

    try {
      return await this._refreshManifest(linkId);
    } catch (err) {
      if (cached) return { ...cached, stale: true, cached: true, ...errorInfo(err) };
      throw err;
    }
  }

  /** One fetch per link at a time: a shelf poll and a reader's refresh share it. */
  _refreshManifest(linkId) {
    if (!this.refreshing.has(linkId)) {
      this.changed.delete(linkId);
      const run = this._fetchManifest(linkId).finally(() => this.refreshing.delete(linkId));
      this.refreshing.set(linkId, run);
    }
    return this.refreshing.get(linkId);
  }

  async _fetchManifest(linkId) {
    const data = await this._withSession(linkId, (session) => session.library());
    const entry = {
      linkId,
      revision: String(data.revision || '').slice(0, 64),
      notebooks: Array.isArray(data.notebooks) ? data.notebooks.map(normalizeNotebook).filter(Boolean) : [],
      folders: Array.isArray(data.folders) ? data.folders.map(normalizeFolder).filter(Boolean) : [],
      fetchedAt: this.now()
    };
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
      const body = await this._withSession(linkId, (session) => session.cover(String(notebookId)));
      const dataUrl = this._imageDataUrl(body);
      this.thumbs.set(key, { revision, dataUrl });
      if (this.thumbs.size > THUMB_CACHE_LIMIT) {
        this.thumbs.delete(this.thumbs.keys().next().value);
      }
      await this._writeCache(file, body);
      return { dataUrl };
    } catch (err) {
      if (isPairingError(err)) throw err;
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
      const body = await this._withSession(linkId, (session) => session.folderIcon(folder.path));
      const dataUrl = this._imageDataUrl(body);
      this.faces.set(key, dataUrl);
      if (this.faces.size > THUMB_CACHE_LIMIT) {
        this.faces.delete(this.faces.keys().next().value);
      }
      await this._writeCache(file, body);
      return { dataUrl };
    } catch (err) {
      if (isPairingError(err)) throw err;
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
    const part = layer === 'ink' || layer === 'paper' ? layer : undefined;
    const suffix = part ? '-' + part : '';
    // The revision names the local copy's folder: without the manifest, read it back from disk.
    if (!this.manifests.has(linkId)) await this._loadManifest(linkId);
    const revision = this._revision(linkId);
    // The copy for this revision is the page as the Kindle has it now, so it costs the Kindle no
    // render at all. Nothing is copied ahead: the Kindle renders a page only when it is read.
    const stored = await this._cachedPage(linkId, notebookId, number, suffix, revision, false);
    if (this._isPng(stored)) return { dataUrl: this._imageDataUrl(stored) };

    try {
      const body = await this._withSession(linkId, (session) => session.page(String(notebookId), number, part));
      const dataUrl = this._imageDataUrl(body);
      const root = this._cacheRoot(linkId);
      if (root) {
        await this._writeCache(path.join(root, 'pages', this._safeName(notebookId), this._safeName(revision || 'none'), number + suffix + '.png'), body);
      }
      return { dataUrl };
    } catch (err) {
      if (isPairingError(err)) throw err;
      // Asleep or away: read the page as it was last copied, and only then say it is not here.
      const older = await this._cachedPage(linkId, notebookId, number, suffix, '', true);
      if (this._isPng(older)) return { dataUrl: this._imageDataUrl(older) };
      // (the Kindle's own answer, such as a page it no longer has, is told as it is)
      if (err instanceof core.LinkError && !AWAY_CODES.has(err.code)) throw err;
      throw new Error('grimoire-page-missing');
    }
  }

  /**
   * Share's own Live view page, on the Kindle (section 9.7). The Kindle asks its user every time; the
   * module repeats the start until the Kindle says on, and returns the page's origin (the address the
   * session reached), its path and the token cookie, which the Live pane (main/grimoire-live.js) loads
   * in its own in-memory session. The page and its frames are not encrypted in this version.
   *
   * `onState` hears 'waiting' while the Kindle asks its user and 'starting' while the streams start;
   * aborting `signal` stops the asking (the module takes the Kindle's question down) and resolves null.
   */
  async livePage(linkId, { onState, signal } = {}) {
    const tell = (state) => {
      if (typeof onState !== 'function') return;
      try { onState(state === 'asking' ? 'waiting' : state); } catch (e) {}
    };
    try {
      return await this._withSession(String(linkId || ''), (session) => session.liveStart({ onState: tell, signal }));
    } catch (err) {
      if (signal && signal.aborted) return null;
      throw err;
    }
  }

  /**
   * Ends this computer's Live view on the Kindle now (its token goes, and its question if it was still
   * asking), instead of when the Kindle's wait for a viewer runs out. Best effort and never awaited.
   */
  stopLive(linkId) {
    const held = this.sessions.get(String(linkId || ''));
    if (!held) return;
    held.session.liveStop().catch(() => {});
  }

  /**
   * A PDF for the Kindle's library (section 9.6). The Kindle asks its user first and takes nothing
   * before the yes: `onState` hears 'asking' while it asks (the page offers Cancel, which aborts
   * `signal`) and 'sending' once the PDF goes, streamed from disk, sealed as it is read. A PDF the
   * Kindle declined, or that nobody answered, is never offered again by itself.
   */
  async sendPdf(linkId, file, { onState, signal } = {}) {
    if (!this.links().some((link) => link.id === linkId)) throw new Error('grimoire-not-linked');
    let stat;
    try { stat = await fs.promises.stat(file); } catch (e) { throw new Error('grimoire-pdf-missing'); }
    if (!stat.isFile()) throw new Error('grimoire-pdf-missing');
    if (stat.size < 5) throw new Error('grimoire-pdf-empty');
    if (stat.size > MAX_PDF_BYTES) throw new Error('grimoire-pdf-too-big');
    const name = pdfName(file);

    // A sealed read first: a Kindle that moved is found again here (an offer is never sent twice by
    // itself), one that is asleep fails in seconds, and the shelf gets the listing it then watches for
    // the new notebook in.
    await this._refreshManifest(linkId);
    const session = await this._session(linkId);
    // The file is opened only when the Kindle said yes and the body is sealed: a declined or
    // cancelled offer opens nothing (and leaves no open file behind).
    const source = { [Symbol.asyncIterator]: () => fs.createReadStream(file)[Symbol.asyncIterator]() };
    const tell = (state) => {
      if (typeof onState !== 'function') return;
      try { onState(state); } catch (e) {}
    };
    try {
      const done = await session.pushPdf({ name, size: stat.size, source, onState: tell, signal });
      this.seen.set(linkId, this.now());
      return { name: done.name, size: stat.size };
    } catch (err) {
      if (err instanceof core.LinkError && err.code === 'offline') this.seen.delete(linkId);
      throw err;
    }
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
}

module.exports = {
  GrimoireLink,
  DISCOVERY_PORT,
  LINKS_KEY,
  NOTICE_KEY,
  LEGACY_KEYS,
  sendRequest,
  errorInfo,
  isPairingError,
  pdfName,
  normalizeNotebook,
  normalizeFolder,
  publicLink
};
