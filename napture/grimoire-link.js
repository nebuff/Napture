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
const PROBE = 'GRIMOIRE-LINK-PROBE/1';
const PROTOCOL_VERSION = 1;
const ANNOUNCE_TTL_MS = 15000;
const MANIFEST_TTL_MS = 60000;
const REQUEST_TIMEOUT_MS = 6000;
const MAX_DATAGRAM = 4096;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const THUMB_CACHE_LIMIT = 80;
/** A PDF sent to the Kindle: below the agent's own upload ceiling, and streamed, never held. */
const MAX_PDF_BYTES = 64 * 1024 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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

class GrimoireLink {
  constructor(options = {}) {
    if (!options.settings || typeof options.settings.get !== 'function' || typeof options.settings.set !== 'function') {
      throw new Error('GrimoireLink needs a settings store');
    }
    this.settings = options.settings;
    this.now = typeof options.now === 'function' ? options.now : Date.now;
    this.log = typeof options.log === 'function' ? options.log : () => {};

    this.discoveryPort = Number(options.discoveryPort) || DISCOVERY_PORT;
    this.broadcastHost = typeof options.broadcastHost === 'string' ? options.broadcastHost : '255.255.255.255';

    this.devices = new Map();
    this.manifests = new Map();
    this.thumbs = new Map();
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
  }

  // --- Identity -------------------------------------------------------------

  identity() {
    if (this._identity) return this._identity;

    let privateKey = null;
    const stored = this.settings.get('grimoire_device_private_key', null);
    if (typeof stored === 'string' && stored) {
      try {
        privateKey = crypto.createPrivateKey({ key: fromBase64(stored), format: 'der', type: 'pkcs8' });
      } catch (e) {
        privateKey = null;
      }
    }

    if (!privateKey) {
      privateKey = crypto.generateKeyPairSync('x25519').privateKey;
      this.settings.set('grimoire_device_private_key', toBase64(privateKey.export({ type: 'pkcs8', format: 'der' })));
      // A fresh key cannot open pairings made with the old one.
      this.settings.set('grimoire_links', []);
    }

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

    const publicKey = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
    this._identity = { id, name: name.slice(0, 64), privateKey, publicKey: toBase64(publicKey) };
    return this._identity;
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
    const me = this.identity();
    return {
      deviceId: me.id,
      deviceName: me.name,
      discovery: Boolean(this.socket) && !this.socketError,
      discoveryError: this.socketError,
      links: this.links().map((link) => ({
        ...publicLink(link),
        online: this.devices.has(link.id)
      }))
    };
  }

  // --- Discovery ------------------------------------------------------------

  start() {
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

    socket.on('message', (message, rinfo) => this._onAnnouncement(message, rinfo));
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

  _onAnnouncement(message, rinfo) {
    const device = parseAnnouncement(message.toString('utf8'), this.identity().id);
    if (!device || !rinfo || !rinfo.address) return;
    this.noteDevice({ ...device, host: rinfo.address });
  }

  /** Records a device seen on the network (also the seam tests use). */
  noteDevice(device) {
    if (!device || typeof device.id !== 'string') return;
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

    const me = this.identity();
    const res = await this._http({
      host: device.host,
      port: device.port,
      method: 'POST',
      path: '/link/pair/begin?' + queryString({ v: PROTOCOL_VERSION, id: me.id, name: me.name, pub: me.publicKey })
    });

    if (res.status !== 200) {
      this.log('Grimoire pairing was refused (' + res.status + '):', res.body.toString('utf8').slice(0, 200));
      throw new Error('grimoire-pair-refused');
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
      throw new Error('grimoire-pair-refused');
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
      key: toBase64(key),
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
    const root = this._cacheRoot(linkId);
    if (root) fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
    return { links: this.getStatus().links };
  }

  // --- Notebook data --------------------------------------------------------

  /** A safe file-name part for the cache: ids are hex/alnum, revisions are whatever the Kindle says. */
  _safeName(value) {
    return String(value == null ? '' : value).replace(/[^A-Za-z0-9._-]/g, '').slice(0, 96) || 'x';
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
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const temp = file + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.part';
      await fs.promises.writeFile(temp, data);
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
      notebooks: entry.notebooks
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
      if (/grimoire-not-linked|grimoire-rejected/.test(code)) throw err;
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
      if (/grimoire-not-linked|grimoire-rejected/.test(code)) throw err;
      // Asleep or away: read the page as it was last copied, and only then say it is not here.
      const older = await this._cachedPage(linkId, notebookId, number, ink, '', true);
      if (this._isPng(older)) return { dataUrl: this._imageDataUrl(older) };
      throw new Error('grimoire-page-missing');
    }
  }

  /**
   * Live view: the Kindle's screen as it draws it, the same tile stream Share > Live gives a
   * browser (`/link/live`), with no code to type on the Kindle. The first request also turns the
   * Kindle's live streams on; they stop again a few seconds after this one goes away.
   *
   * onChunk gets the stream's bytes as they come (the page reads the frames), onEnd(why) is called
   * once when it ends on its own (the Kindle went away, or live view was refused). The returned
   * handle's stop() hangs up.
   */
  startLive(linkId, onChunk, onEnd) {
    const id = String(linkId || '');
    const state = { stopped: false, request: null, retry: null, fails: 0, began: this.now() };
    let ended = false;
    let told = false;
    const end = (err) => {
      if (ended) return;
      ended = true;
      stop();
      if (typeof onEnd === 'function') onEnd(err || null);
    };
    const stop = () => {
      state.stopped = true;
      if (state.retry) {
        clearTimeout(state.retry);
        state.retry = null;
      }
      if (state.request) {
        const request = state.request;
        state.request = null;
        try { request.destroy(); } catch (e) {}
      }
      // However the view ended, the Kindle is told at once: it stops its streams now instead of
      // waiting out the idle time it keeps for a tab that closed without saying goodbye.
      if (!told) {
        told = true;
        this._liveStop(id);
      }
    };

    const attempt = () => {
      if (state.stopped) return;
      const link = this.links().find((entry) => entry.id === id);
      if (!link) { end(new Error('grimoire-not-linked')); return; }
      // Follow a new DHCP lease, as every other request does.
      const seen = this.liveDevices().find((entry) => entry.id === id);
      const host = seen && seen.host ? seen.host : link.host;
      const port = seen && seen.port ? seen.port : link.port;

      const timestamp = Math.floor(this.now() / 1000);
      const nonce = crypto.randomBytes(12).toString('hex');
      const signature = computeSignature(this._linkKey(link), {
        method: 'GET', path: '/link/live', timestamp, nonce
      });
      const retry = (ms) => {
        if (state.stopped) return;
        state.retry = setTimeout(attempt, ms);
      };

      // One attempt's error is not another retry on top of the one its answer already asked for.
      let answered = false;
      let request;
      try {
        request = http.request({
          host,
          port,
          method: 'GET',
          path: '/link/live',
          agent: false,
          headers: {
            'X-Grimoire-Id': this.identity().id,
            'X-Grimoire-Ts': String(timestamp),
            'X-Grimoire-Nonce': nonce,
            'X-Grimoire-Sig': signature,
            Accept: 'application/octet-stream'
          }
        }, (res) => {
          if (state.stopped) { res.resume(); return; }
          if (res.statusCode === 503) {
            answered = true;
            // The Kindle starts its live streams on the first ask: it answers this one before they
            // are on, so ask again in a moment (two viewers already would keep saying so: the
            // retries then stop after a while).
            res.resume();
            state.request = null;
            if (this.now() - state.began > 30000) { end(new Error('grimoire-live-refused')); return; }
            retry(350);
            return;
          }
          if (res.statusCode === 401 || res.statusCode === 403) {
            answered = true;
            res.resume();
            end(new Error('grimoire-rejected'));
            return;
          }
          if (res.statusCode !== 200) {
            answered = true;
            res.resume();
            end(new Error('grimoire-http-' + (res.statusCode || 0)));
            return;
          }
          state.fails = 0;
          res.on('data', (chunk) => {
            if (!state.stopped) onChunk(chunk);
          });
          res.on('end', () => end(new Error('grimoire-live-ended')));
          res.on('error', (err) => end(err));
        });
      } catch (e) {
        state.fails += 1;
        if (state.fails > 3) { end(e); return; }
        retry(1200);
        return;
      }
      state.request = request;
      request.on('error', (err) => {
        if (state.stopped || answered) return;
        state.request = null;
        state.fails += 1;
        // A Kindle that is asleep or has just moved answers nothing: try a few times, then say so.
        if (state.fails > 8) { end(err); return; }
        retry(1200);
      });
      request.end();
    };

    attempt();
    return { stop };
  }

  /**
   * Tells a Kindle that this Live view is over. Best effort and never awaited: the view may have
   * ended because the Kindle went away, and a page being left must not wait on it.
   */
  _liveStop(linkId) {
    const link = this.links().find((entry) => entry.id === linkId);
    if (!link) return;
    const seen = this.liveDevices().find((entry) => entry.id === linkId);
    const target = seen && seen.host ? { ...link, host: seen.host, port: seen.port || link.port } : link;
    this._signed(target, { method: 'POST', path: '/link/live/stop' }).catch((err) => {
      this.log('Grimoire was not told the Live view ended:', String((err && err.message) || err));
    });
  }

  /** The Kindle's screen, half size, for a still picture of it. */
  async getScreen(linkId) {
    const res = await this._withLink(linkId, (link) => this._signed(link, {
      method: 'GET',
      path: '/link/screen.png'
    }));
    return { dataUrl: this._imageDataUrl(res.body) };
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

    const hash = await hashFile(file);
    // An HTTP header carries ASCII only: a name with other characters is sent with them replaced.
    const stem = path.basename(file, path.extname(file))
      .replace(/[^\x20-\x7E]/g, '_')
      .replace(/["\\]/g, '_')
      .slice(0, 92) || 'document';
    const name = stem + '.pdf';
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
      'X-Grimoire-Name': name,
      'Content-Length': String(stat.size),
      'Content-Type': 'application/pdf'
    };

    return await new Promise((resolve, reject) => {
      let settled = false;
      const done = (err, value) => {
        if (settled) return;
        settled = true;
        if (err) reject(err); else resolve(value);
      };
      const request = http.request({
        host: link.host,
        port: link.port,
        method: 'POST',
        path: '/link/send',
        headers,
        agent: false,
        timeout: 120000
      }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks);
          if (res.statusCode === 401 || res.statusCode === 403) return done(new Error('grimoire-rejected'));
          if (res.statusCode !== 200) return done(new Error('grimoire-http-' + (res.statusCode || 0)));
          done(null, { name, size: stat.size });
        });
        res.on('error', (err) => done(err));
      });
      request.on('timeout', () => request.destroy(new Error('timeout')));
      request.on('error', (err) => done(err));
      const stream = fs.createReadStream(file);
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
    if (!body.slice(0, PNG_MAGIC.length).equals(PNG_MAGIC)) throw new Error('grimoire-bad-image');
    return 'data:image/png;base64,' + body.toString('base64');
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
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => resolve({
            status: res.statusCode || 0,
            headers: res.headers || {},
            body: Buffer.concat(chunks)
          }));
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
    return fromBase64(link.key);
  }

  async _signed(link, { method, path, body = null }) {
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
      body: payload.length ? payload : null
    });

    if (res.status === 401 || res.status === 403) throw new Error('grimoire-rejected');
    if (res.status !== 200) throw new Error('grimoire-http-' + res.status);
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
  PROBE,
  PROTOCOL_VERSION,
  computeSignature,
  deriveSessionKey,
  pairProof,
  parseAnnouncement,
  normalizeNotebook,
  publicLink
};
