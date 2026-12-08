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
const http = require('http');
const os = require('os');

const DISCOVERY_PORT = 47823;
const ANNOUNCEMENT_PREFIX = 'GRIMOIRE-LINK/1 ';
const PROBE = 'GRIMOIRE-LINK-PROBE/1';
const PROTOCOL_VERSION = 1;
const ANNOUNCE_TTL_MS = 15000;
const MANIFEST_TTL_MS = 15000;
const REQUEST_TIMEOUT_MS = 6000;
const MAX_DATAGRAM = 4096;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const THUMB_CACHE_LIMIT = 80;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function toBase64(buffer) {
  return Buffer.from(buffer).toString('base64');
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
function computeSignature(key, { method, path, timestamp, nonce, body }) {
  const bodyHash = sha256Hex(body && body.length ? body : Buffer.alloc(0));
  return hmacHex(key, [
    String(method || 'GET').toUpperCase(),
    String(path || '/'),
    String(timestamp),
    String(nonce),
    bodyHash
  ].join('\n'));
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
      path: '/link/pair/begin',
      headers: { 'Content-Type': 'application/json' },
      body: Buffer.from(JSON.stringify({ v: PROTOCOL_VERSION, id: me.id, name: me.name, pub: me.publicKey }))
    });

    if (res.status !== 200) throw new Error('grimoire-pair-refused');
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
      path: '/link/pair/finish',
      headers: { 'Content-Type': 'application/json' },
      body: Buffer.from(JSON.stringify({
        v: PROTOCOL_VERSION,
        session,
        code: digits,
        id: me.id,
        name: me.name,
        pub: me.publicKey
      }))
    });
    if (res.status !== 200) throw new Error('grimoire-pair-refused');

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
    return { links: this.getStatus().links };
  }

  // --- Notebook data --------------------------------------------------------

  async getManifest(linkId, { force = false } = {}) {
    const cached = this.manifests.get(linkId);
    if (!force && cached && this.now() - cached.fetchedAt < MANIFEST_TTL_MS) return cached;

    try {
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
      return entry;
    } catch (err) {
      if (cached) return { ...cached, stale: true, error: err.message };
      throw err;
    }
  }

  async getThumbnail(linkId, notebookId, revision = '') {
    const key = linkId + ':' + notebookId;
    const cached = this.thumbs.get(key);
    if (cached && cached.revision === revision) return { dataUrl: cached.dataUrl };

    const res = await this._withLink(linkId, (link) => this._signed(link, {
      method: 'GET',
      path: '/link/notebook/' + encodeURIComponent(notebookId) + '/thumb.png'
    }));
    const dataUrl = this._imageDataUrl(res.body);
    this.thumbs.set(key, { revision, dataUrl });
    if (this.thumbs.size > THUMB_CACHE_LIMIT) {
      this.thumbs.delete(this.thumbs.keys().next().value);
    }
    return { dataUrl };
  }

  async getPage(linkId, notebookId, page, layer = '') {
    const number = Math.floor(Number(page));
    if (!Number.isFinite(number) || number < 1) throw new Error('grimoire-bad-page');
    const suffix = layer === 'ink' ? '?layer=ink' : '';
    const res = await this._withLink(linkId, (link) => this._signed(link, {
      method: 'GET',
      path: '/link/notebook/' + encodeURIComponent(notebookId) + '/page/' + number + '.png' + suffix
    }));
    return { dataUrl: this._imageDataUrl(res.body) };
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
