// SPDX-License-Identifier: MIT
// Copyright (c) 2026 the Grimoire authors
//
// The in-process Kindle and test tools from Grimoire's docs/link-protocol/js/test.mjs (commit
// 6db99a89a24cc5aa92d7a3b0562a1b00bec904c8), as CommonJS for Napture's Jest suites: the Kindle side of
// grimoire-link/2 written from LINK-PROTOCOL.md, which grimoire-link-core.test.js runs the module against
// and grimoire-link.test.js serves over a local HTTP server. Napture adds three things, marked in the
// class: events held as the real Kindle holds them (section 9.5), a library change that wakes them, and
// answers to find probes (section 4.2). Everything else is the original, unchanged.

'use strict';

const assert = require('assert').strict;
const crypto = require('crypto');
const core = require('../../../napture/grimoire-link-core');

const I = core.internals;
const hx = (s) => Buffer.from(s, 'hex');

// ---- clock, randomness, and the send function ----

// A clock that moves only when the code under test sleeps, so polls and timeouts run at once.
function fakeTime() {
  const t = { ms: 1765238400000 };
  t.now = () => t.ms;
  t.sleep = async (ms) => {
    t.ms += ms;
    await new Promise((r) => setImmediate(r));
  };
  return t;
}
const tick = async (n = 3) => {
  for (let k = 0; k < n; k++) await new Promise((r) => setImmediate(r));
};

// Randomness that hands out queued buffers first (to reproduce the vectors), then real random bytes.
function scripted(...queue) {
  const q = queue.map((b) => Buffer.from(b));
  return (n) => {
    if (q.length) {
      const b = q.shift();
      assert.equal(b.length, n, 'scripted randomness: wrong length requested');
      return b;
    }
    return crypto.randomBytes(n);
  };
}
// Deterministic randomness from a seed, for tests that must not depend on luck.
function seeded(name) {
  let k = 0;
  return (n) => {
    const out = [];
    let len = 0;
    while (len < n) {
      const b = crypto.createHash('sha256').update(`${name} ${k++}`).digest();
      out.push(b);
      len += b.length;
    }
    return Buffer.concat(out).subarray(0, n);
  };
}

// The send function Napture would pass, wired to an in-process Kindle instead of http.request.
function sendTo(kindle, { from = '192.168.1.20', log = null, tamper = null } = {}) {
  return async ({ host, port, method, path, headers, body, timeoutMs }) => {
    assert.equal(typeof host, 'string');
    assert.ok(Number.isInteger(port) && Number.isInteger(timeoutMs));
    let b = body;
    if (b && !Buffer.isBuffer(b)) {
      const parts = [];
      for await (const p of b) parts.push(p);
      b = Buffer.concat(parts);
    }
    const h = {};
    for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = String(v);
    h.host = `${host}:${port}`;
    h.connection = 'close';
    const req = { method, path, headers: h, body: b || Buffer.alloc(0), remoteAddress: from };
    if (log) log.push(req);
    let res = await kindle.handle(req);
    if (tamper) res = (await tamper(req, res)) || res;
    return res;
  };
}

// ---- an in-process Kindle (the protocol's Kindle side, from the spec) ----

const LABEL = (s) => I.label(s);
const json = (status, obj) => ({ status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: Buffer.from(JSON.stringify(obj)) });
const plainErr = (status, code) => json(status, { error: code });
const ROUTES_PLAIN = new Set(['pair/begin', 'pair/reveal', 'pair/confirm', 'pair/status', 'pair/cancel', 'session/start', 'session/confirm']);
const ROUTES_SEALED = new Set(['library', 'cover', 'page', 'folder-icon', 'events', 'push/offer', 'push/status', 'push/body', 'push/cancel', 'live/start', 'live/stop', 'unpair', 'session/end']);
const OLD_COMPUTER_TEXT = 'This Kindle runs a newer Grimoire. Update Napture, then pair this computer again.';
const PNG = (len) => {
  const b = Buffer.alloc(len, 0x5a);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(b);
  return b;
};

class Window {
  constructor() {
    this.hi = 0;
    this.bits = 0n;
  }
  check(n) {
    if (n < 1 || n > 0xffffffff) return false;
    if (n > this.hi) return true;
    const d = this.hi - n;
    return d < 64 && ((this.bits >> BigInt(d)) & 1n) === 0n;
  }
  mark(n) {
    if (n > this.hi) {
      const shift = n - this.hi;
      this.bits = shift >= 64 ? 0n : (this.bits << BigInt(shift)) & 0xffffffffffffffffn;
      this.bits |= 1n;
      this.hi = n;
    } else this.bits |= 1n << BigInt(this.hi - n);
  }
}

class Kindle {
  constructor({ random = crypto.randomBytes, time = fakeTime(), name = 'Kindle Scribe', id = null } = {}) {
    this.random = random;
    this.time = time;
    this.name = name;
    this.id = id || this.random(16);
    this.peers = new Map(); // peer_id hex -> { ltk, peerId, idC, nameC, gen, ncs }
    this.gen = 0;
    this.card = null;
    this.halfOpen = new Map(); // peer_id hex -> { sid, ... }
    this.sessions = new Map(); // sid hex -> session
    this.starts = [];
    this.live = null; // { sid, state, answer, token, ip, askedAt }
    this.push = null;
    this.pushes = [];
    this.inFlight = 0;
    this.maxInFlight = 0;
    this.delay = 0;
    this.listing = { revision: 'r1', notebooks: [{ id: 'nb1', name: 'Notes', folder: '', pageCount: 3, updatedAt: 1765238400 }], folders: [] };
    // (Napture's additions, from sections 9.5 and 4.2: see holdEvents, changeLibrary and answerFind)
    this.eventsHoldMs = 0;
    this.heldEvents = [];
    this.finds = [];
    // (Napture's: what each sealed request asked, and the picture a cover, page or folder icon answers
    // with: `(route, head) => Buffer`; unset, test.mjs's PNG(len))
    this.asked = [];
    this.picture = null;
  }

  // ---- added for Napture's tests ----

  // Section 9.5: hold an events request until the listing changes or `ms` pass (real time), instead of
  // answering at once as test.mjs does. 0 answers at once.
  holdEvents(ms) {
    this.eventsHoldMs = ms;
  }
  // The Kindle's library changes: a new revision, and every held events request answers now.
  changeLibrary(revision) {
    this.listing = { ...this.listing, revision };
    const held = this.heldEvents.splice(0);
    for (const wake of held) wake();
  }
  // Section 4.2: a find probe checked against every paired computer's find key; the HERE answer for one
  // that matches, or null.
  answerFind(buf, port) {
    const m = /^GRIMOIRE-LINK-FIND\/2 ([0-9a-f]{32}) ([0-9a-f]{32})$/.exec(Buffer.from(buf).toString('latin1'));
    if (!m) return null;
    const r = hx(m[1]);
    for (const p of this.peers.values()) {
      const kf = I.findKey(p.ltk, p.peerId);
      if (!crypto.timingSafeEqual(I.hmac(kf, LABEL('find'), r).subarray(0, 16), hx(m[2]))) continue;
      this.finds.push(m[1]);
      const port16 = Buffer.alloc(2);
      port16.writeUInt16BE(port);
      const a = I.hmac(kf, LABEL('here'), r, port16).subarray(0, 16);
      return Buffer.from(`GRIMOIRE-LINK-HERE/2 ${port} ${a.toString('hex')}`, 'latin1');
    }
    return null;
  }

  now() {
    return this.time.now();
  }

  // ---- the user, on the Kindle ----

  openCard() {
    const kRaw = this.random(32);
    this.card = { k: I.x25519Private(kRaw), nK: this.random(32), openedAt: this.now(), attempt: null };
    this.card.pkK = I.x25519PublicOf(this.card.k);
  }
  closeCard() {
    if (this.card && this.card.attempt && !this.card.attempt.ended) this.endAttempt('cancelled');
    this.card = null;
  }
  cardNumber() {
    const a = this.card && this.card.attempt;
    return a && a.number && !a.ended ? a.number : null;
  }
  userConfirm() {
    const a = this.card && this.card.attempt;
    if (!a || a.ended || a.phase !== 'comparing') return false;
    a.kindleConfirmed = true;
    if (a.computerConfirmed) this.store(a);
    return true;
  }
  userCancel() {
    if (this.card && this.card.attempt && !this.card.attempt.ended) this.endAttempt('cancelled');
  }
  answerLive(allow) {
    if (!this.live || this.live.state !== 'asking') return false;
    this.live.state = allow ? 'allowed' : 'declined';
    return true;
  }
  answerPush(accept) {
    if (!this.push || this.push.state !== 'asking') return false;
    this.push.state = accept ? 'accepted' : 'declined';
    return true;
  }
  forget(peerHex) {
    if (!this.peers.delete(peerHex)) return false;
    this.gen++;
    this.halfOpen.delete(peerHex);
    for (const [sid, s] of this.sessions) if (s.peer === peerHex) this.endSession(sid);
    return true;
  }
  liveTokenOk(value, ip) {
    return Boolean(this.live && this.live.token && this.live.token === value && this.live.ip === ip && this.sessions.has(this.live.sid));
  }

  // ---- pairing (section 5) ----

  endAttempt(reason) {
    const a = this.card.attempt;
    a.ended = reason;
  }
  store(a) {
    for (const [hex, p] of this.peers) if (p.idC.equals(a.idC)) this.forget(hex);
    if (this.peers.size >= 8) return this.endAttempt('storage');
    this.peers.set(a.peerId.toString('hex'), { ltk: a.ltk, peerId: a.peerId, idC: a.idC, nameC: a.nameC, gen: ++this.gen, ncs: [] });
    a.phase = 'done';
    a.storedAt = this.now();
  }

  pairRoute(route, body) {
    const card = this.card;
    if (card && this.now() - card.openedAt > 120000 && card.attempt && !card.attempt.ended && card.attempt.phase !== 'done') this.endAttempt('timeout');
    const a = card && card.attempt;
    const doneWindow = a && a.phase === 'done' && this.now() - a.storedAt <= 30000;
    if (route === 'pair/begin') {
      const ok = body.v === 2 && /^[0-9a-f]{32}$/.test(body.id || '') && core.nameOk(body.name) && /^[0-9a-f]{64}$/.test(body.pub || '') && /^[0-9a-f]{64}$/.test(body.commit || '');
      if (!ok) return plainErr(400, 'bad-request');
      if (!card) return plainErr(403, 'no-card');
      if (a) {
        if (!a.ended && a.phase !== 'done') this.endAttempt('busy');
        return plainErr(409, 'busy');
      }
      card.attempt = { ps: this.random(16), idC: hx(body.id), nameC: body.name, pkC: hx(body.pub), commit: hx(body.commit), phase: 'begun' };
      return json(200, { v: 2, ps: card.attempt.ps.toString('hex'), id: this.id.toString('hex'), name: this.name, pub: card.pkK.toString('hex'), random: card.nK.toString('hex') });
    }
    if (typeof body.ps !== 'string' || !/^[0-9a-f]{32}$/.test(body.ps)) return plainErr(400, 'bad-request');
    if (!a || a.ps.toString('hex') !== body.ps) return card ? plainErr(409, 'order') : plainErr(403, 'no-card');
    if (!card && !doneWindow) return plainErr(403, 'no-card');
    if (a.ended) return plainErr(410, a.ended);
    if (route === 'pair/cancel') {
      if (a.phase === 'done') return plainErr(409, 'order');
      this.endAttempt('cancelled');
      return json(200, { state: 'cancelled' });
    }
    if (route === 'pair/reveal') {
      if (a.phase !== 'begun') return plainErr(409, 'order');
      const nC = /^[0-9a-f]{64}$/.test(body.random || '') ? hx(body.random) : null;
      if (!nC) return plainErr(400, 'bad-request');
      if (!crypto.timingSafeEqual(I.commitOf(a.pkC, nC), a.commit)) {
        this.endAttempt('mismatch');
        return plainErr(403, 'commit');
      }
      const th = I.sha256(I.pairTranscript({ idK: this.id, nameK: Buffer.from(this.name), idC: a.idC, nameC: Buffer.from(a.nameC), pkK: card.pkK, pkC: a.pkC, nK: card.nK, nC }));
      const dh = I.x25519(card.k, a.pkC);
      if (!dh) {
        this.endAttempt('mismatch');
        return plainErr(403, 'key');
      }
      const kpc = I.hkdf(dh, th, LABEL('pair confirm key'), 32);
      a.ltk = I.hkdf(dh, th, LABEL('link key'), 32);
      a.peerId = I.hkdf(dh, th, LABEL('peer id'), 16);
      a.macC = I.hmac(kpc, LABEL('computer confirms'), th);
      a.macK = I.hmac(kpc, LABEL('kindle confirms'), th);
      a.number = I.numberOf(th);
      a.phase = 'comparing';
      return json(200, { state: 'compare' });
    }
    const stateOf = () => (a.phase === 'done' ? { state: 'done', mac: a.macK.toString('hex') } : { state: a.computerConfirmed ? 'waiting' : 'compare' });
    if (route === 'pair/confirm') {
      if (a.phase === 'begun') return plainErr(409, 'order');
      const mac = /^[0-9a-f]{64}$/.test(body.mac || '') ? hx(body.mac) : null;
      if (!mac) return plainErr(400, 'bad-request');
      if (!crypto.timingSafeEqual(mac, a.macC)) {
        if (a.phase !== 'done') this.endAttempt('mismatch');
        return plainErr(403, 'mac');
      }
      a.computerConfirmed = true;
      if (a.kindleConfirmed && a.phase !== 'done') this.store(a);
      return json(200, stateOf());
    }
    if (route === 'pair/status') {
      if (a.phase === 'begun') return plainErr(409, 'order');
      if (a.lastPoll && this.now() - a.lastPoll < 400) return plainErr(429, 'slow');
      a.lastPoll = this.now();
      return json(200, stateOf());
    }
    return plainErr(404, 'not-found');
  }

  // ---- sessions (section 7) ----

  sessionRoute(route, body) {
    if (route === 'session/start') {
      const nc = /^[0-9a-f]{64}$/.test(body.random || '') ? hx(body.random) : null;
      const eC = /^[0-9a-f]{64}$/.test(body.pub || '') ? hx(body.pub) : null;
      const tag = /^[0-9a-f]{32}$/.test(body.tag || '') ? hx(body.tag) : null;
      if (body.v !== 2 || !nc || !eC || !tag) return plainErr(400, 'bad-request');
      let peer = null;
      for (const p of this.peers.values()) {
        const t = I.startTag(I.startKey(p.ltk, p.peerId), nc, eC);
        if (crypto.timingSafeEqual(t, tag) && !peer) peer = p;
      }
      if (!peer) return plainErr(403, 'unknown-peer');
      if (peer.ncs.some((x) => x.equals(nc))) return plainErr(409, 'replay');
      this.starts = this.starts.filter((t) => this.now() - t < 1000);
      if (this.starts.length >= 8) return plainErr(503, 'full');
      this.starts.push(this.now());
      peer.ncs.push(nc);
      if (peer.ncs.length > 64) peer.ncs.shift();
      const ns = this.random(32);
      const eRaw = this.random(32);
      const e = I.x25519Private(eRaw);
      const eK = I.x25519PublicOf(e);
      const dhE = I.x25519(e, eC);
      if (!dhE) return plainErr(403, 'key');
      const ths = I.sha256(I.sessionTranscript(peer.peerId, nc, ns, eC, eK));
      const ikm = Buffer.concat([peer.ltk, dhE]);
      const sc = I.hkdf(ikm, ths, LABEL('session confirm key'), 32);
      const h = {
        sid: I.hkdf(ikm, ths, LABEL('session id'), 16).toString('hex'),
        c2k: I.hkdf(ikm, ths, LABEL('computer to kindle'), 32),
        k2c: I.hkdf(ikm, ths, LABEL('kindle to computer'), 32),
        macC: I.hmac(sc, LABEL('computer session'), ths),
        peer: peer.peerId.toString('hex'),
        gen: peer.gen,
        at: this.now(),
      };
      this.halfOpen.set(h.peer, h);
      return json(200, { v: 2, sid: h.sid, random: ns.toString('hex'), pub: eK.toString('hex'), mac: I.hmac(sc, LABEL('kindle session'), ths).toString('hex') });
    }
    // session/confirm
    const mac = /^[0-9a-f]{64}$/.test(body.mac || '') ? hx(body.mac) : null;
    if (typeof body.sid !== 'string' || !mac) return plainErr(400, 'bad-request');
    const h = [...this.halfOpen.values()].find((x) => x.sid === body.sid && this.now() - x.at <= 10000);
    if (!h) return plainErr(401, 'no-session');
    const peer = this.peers.get(h.peer);
    if (!peer || peer.gen !== h.gen) {
      this.halfOpen.delete(h.peer);
      return plainErr(403, 'unknown-peer');
    }
    if (!crypto.timingSafeEqual(mac, h.macC)) return plainErr(403, 'mac');
    this.halfOpen.delete(h.peer);
    for (const [sid, s] of this.sessions) if (s.peer === h.peer) this.endSession(sid);
    this.sessions.set(h.sid, { sid: h.sid, peer: h.peer, c2k: h.c2k, k2c: h.k2c, window: new Window() });
    return json(200, { ok: true });
  }

  endSession(sid) {
    this.sessions.delete(sid);
    if (this.live && this.live.sid === sid) this.live = null;
    if (this.push && this.push.sid === sid && !['done', 'failed'].includes(this.push.state)) this.push.state = 'cancelled';
  }

  // ---- the gate and dispatch (sections 8.1, 9, 11) ----

  async handle(req) {
    const { method, path, headers, body } = req;
    if (path.startsWith('/link/') && !/^\/link\/v[0-9]+\//.test(path)) {
      return { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: Buffer.from(OLD_COMPUTER_TEXT) };
    }
    if (!path.startsWith('/link/')) return plainErr(404, 'not-found');
    if (method !== 'POST') return plainErr(405, 'method');
    if (!path.startsWith('/link/v2/')) return plainErr(400, 'version');
    const route = path.slice('/link/v2/'.length);
    const plain = ROUTES_PLAIN.has(route);
    if (!plain && !ROUTES_SEALED.has(route)) return plainErr(404, 'not-found');
    const host = headers.host || '';
    if (host && !/^(\d{1,3}\.){3}\d{1,3}(:\d+)?$|^\[[0-9a-f:]+\](:\d+)?$|^localhost(:\d+)?$/i.test(host)) return plainErr(400, 'bad-request');
    if (Object.keys(headers).some((k) => ['origin', 'referer', 'cookie'].includes(k) || k.startsWith('sec-fetch-'))) return plainErr(403, 'browser');
    if (headers['content-type'] !== (plain ? 'application/json' : 'application/octet-stream')) return plainErr(415, 'type');
    if ('transfer-encoding' in headers || !/^(0|[1-9][0-9]*)$/.test(headers['content-length'] || '')) return plainErr(411, 'length');
    const length = Number(headers['content-length']);
    if (length !== body.length) return plainErr(400, 'bad-request');
    if (route !== 'push/body' && length > 1100) return plainErr(413, 'too-large');
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
      if (plain) {
        let b;
        try {
          b = JSON.parse(body.toString('utf8'));
        } catch (e) {
          return plainErr(400, 'bad-request');
        }
        if (!b || typeof b !== 'object') return plainErr(400, 'bad-request');
        return route.startsWith('pair/') ? this.pairRoute(route, b) : this.sessionRoute(route, b);
      }
      return this.sealed(route, path, headers, body, req.remoteAddress);
    } finally {
      this.inFlight--;
    }
  }

  sealed(route, path, headers, body, ip) {
    const sid = headers['x-link-session'] || '';
    const ctr = headers['x-link-counter'] || '';
    if (!/^[0-9a-f]{32}$/.test(sid) || !/^[1-9][0-9]{0,9}$/.test(ctr) || Number(ctr) > 0xffffffff) return plainErr(400, 'bad-request');
    const s = this.sessions.get(sid);
    if (!s) return plainErr(401, 'no-session');
    const n = Number(ctr);
    if (!s.window.check(n)) return plainErr(409, 'replay');
    const got = I.openBody(s.c2k, 1, n, path, body, 'request');
    if (got.error && got.error !== 'truncated' && body.length >= 4) {
      // Record 0 decides between a plain refusal (nothing authenticated) and a sealed answer.
      const r0 = I.openBody(s.c2k, 1, n, path, body.subarray(0, 4 + body.readUInt32BE(0)), 'request');
      if (r0.error && r0.error !== 'truncated') return plainErr(400, 'bad-record');
    } else if (got.error) return plainErr(400, 'bad-record');
    s.window.mark(n);
    const seal = (head, data = Buffer.alloc(0)) => {
      const plains = [Buffer.from(JSON.stringify(head))];
      for (let at = 0; at < data.length; at += 65536) plains.push(data.subarray(at, at + 65536));
      return { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' }, body: Buffer.concat(plains.map((p, i) => I.sealRecord(s.k2c, 2, n, i, i === plains.length - 1, path, p))) };
    };
    if (got.error) return seal({ ok: false, error: route === 'push/body' ? 'failed' : 'bad-request' });
    if (got.plains[0].length % 256 !== 0) return seal({ ok: false, error: 'bad-request' });
    let head;
    try {
      head = JSON.parse(got.plains[0].toString('utf8'));
    } catch (e) {
      return seal({ ok: false, error: 'bad-request' });
    }
    const data = Buffer.concat(got.plains.slice(1));
    this.asked.push({ route, head });
    const picture = (len) => (this.picture ? this.picture(route, head) : PNG(len));
    switch (route) {
      case 'library':
        return seal({ ok: true, type: 'application/json' }, Buffer.from(JSON.stringify(this.listing)));
      case 'cover':
      case 'page':
        if (head.notebook !== 'nb1') return seal({ ok: false, error: 'not-found' });
        return seal({ ok: true, type: 'image/png' }, picture(route === 'page' ? 150000 : 2000));
      case 'folder-icon':
        return seal({ ok: true, type: 'image/png' }, picture(900));
      case 'events': {
        if (head.revision !== this.listing.revision || !this.eventsHoldMs) {
          return seal({ ok: true, revision: this.listing.revision, changed: head.revision !== this.listing.revision });
        }
        // (held, as section 9.5 says; handle() counts it out of flight early, which no test reads)
        return new Promise((resolve) => {
          const wake = () => {
            clearTimeout(timer);
            resolve(seal({ ok: true, revision: this.listing.revision, changed: head.revision !== this.listing.revision }));
          };
          const timer = setTimeout(() => {
            this.heldEvents = this.heldEvents.filter((w) => w !== wake);
            wake();
          }, this.eventsHoldMs);
          this.heldEvents.push(wake);
        });
      }
      case 'push/offer': {
        if (this.push && ['asking', 'accepted'].includes(this.push.state)) return seal({ ok: false, error: 'busy' });
        if (!Number.isInteger(head.size) || head.size < 5 || head.size > 67108864) return seal({ ok: false, error: 'too-large' });
        this.push = { sid, transfer: this.random(16).toString('hex'), name: head.name, size: head.size, state: 'asking', at: this.now() };
        return seal({ ok: true, transfer: this.push.transfer, state: 'asking' });
      }
      case 'push/status':
      case 'push/cancel':
      case 'push/body': {
        const p = this.push;
        if (!p || p.transfer !== head.transfer || p.sid !== sid) return seal({ ok: false, error: 'not-found' });
        if (route === 'push/status') return seal({ ok: true, state: p.state });
        if (route === 'push/cancel') {
          p.state = 'cancelled';
          return seal({ ok: true, state: 'cancelled' });
        }
        if (p.state !== 'accepted' || data.length !== p.size) {
          p.state = 'failed';
          return seal({ ok: false, error: 'failed' });
        }
        p.state = 'done';
        this.pushes.push({ name: p.name, data });
        return seal({ ok: true, state: 'done', name: p.name });
      }
      case 'live/start': {
        const l = this.live;
        if (!l || l.sid !== sid) {
          if (l && l.state === 'asking' && this.now() - l.askedAt <= 30000) return seal({ ok: false, error: 'busy' });
          this.live = { sid, state: 'asking', askedAt: this.now() };
          return seal({ ok: true, state: 'asking' });
        }
        if (l.state === 'asking' && this.now() - l.askedAt > 30000) {
          this.live = null;
          return seal({ ok: false, error: 'expired' });
        }
        if (l.state === 'asking') return seal({ ok: true, state: 'asking' });
        if (l.state === 'declined') {
          this.live = null;
          return seal({ ok: false, error: 'declined' });
        }
        if (l.state === 'allowed') {
          l.state = 'starting';
          return seal({ ok: true, state: 'starting' });
        }
        if (l.state === 'starting') {
          l.state = 'on';
          l.token = this.random(16).toString('hex');
          l.ip = ip;
          return seal({ ok: true, state: 'on', path: '/live', name: 'grimoire_session', value: l.token });
        }
        // on: the yes was spent; a new start asks again
        this.live = { sid, state: 'asking', askedAt: this.now() };
        return seal({ ok: true, state: 'asking' });
      }
      case 'live/stop':
        if (this.live && this.live.sid === sid) this.live = null;
        return seal({ ok: true });
      case 'unpair': {
        const answer = seal({ ok: true });
        this.forget(s.peer);
        return answer;
      }
      case 'session/end': {
        const answer = seal({ ok: true });
        this.endSession(sid);
        return answer;
      }
    }
    return seal({ ok: false, error: 'bad-request' });
  }
}

// Pairs a computer with a Kindle through the public API, the users confirming on both sides.
async function pairUp({ kindle, link, computerName = 'Test Computer', computerId = core.newDeviceId() }) {
  kindle.openCard();
  const attempt = link.pair({ host: '192.168.1.30', port: 8765, computerId, computerName });
  const shown = await attempt.begin();
  await attempt.reveal();
  assert.equal(kindle.cardNumber(), shown.number, 'both screens show the same number');
  const done = attempt.confirm();
  await tick();
  assert.ok(kindle.userConfirm());
  const out = await done;
  kindle.closeCard();
  return { ...out, shown };
}

const rejectsWith = async (p, code) => {
  await assert.rejects(p, (e) => {
    assert.ok(e instanceof core.LinkError, `a LinkError, got ${e && e.stack}`);
    assert.equal(e.code, code);
    assert.ok(typeof e.message === 'string' && e.message.length > 5);
    return true;
  });
};

module.exports = {
  core,
  I,
  hx,
  fakeTime,
  tick,
  scripted,
  seeded,
  sendTo,
  json,
  plainErr,
  OLD_COMPUTER_TEXT,
  PNG,
  Window,
  Kindle,
  pairUp,
  rejectsWith
};
