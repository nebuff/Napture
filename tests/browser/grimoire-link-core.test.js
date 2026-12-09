// SPDX-License-Identifier: MIT
// Copyright (c) 2026 the Grimoire authors
//
// The checks of Grimoire's docs/link-protocol/js/test.mjs (commit 6db99a89a24cc5aa92d7a3b0562a1b00bec904c8),
// run by Jest so Napture's CI runs them on every change: napture/grimoire-link-core.js against
// fixtures/grimoire-link-vectors.json (through its public API with scripted randomness, and through its
// formulas), then through whole exchanges with the in-process Kindle in helpers/grimoire-kindle.js. The
// test bodies are the original ones, unchanged; only the imports differ.

'use strict';

const assert = require('assert').strict;
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  core, I, hx, fakeTime, tick, scripted, seeded, sendTo, json, OLD_COMPUTER_TEXT, Window, Kindle, pairUp, rejectsWith
} = require('./helpers/grimoire-kindle');

const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'grimoire-link-vectors.json'), 'utf8'));

describe('Grimoire link core (grimoire-link/2)', () => {
  // ---- vectors ----

  test('vectors: names, JSON names and numbers', () => {
    for (const n of vectors.names) assert.equal(I.nameBytesOk(hx(n.utf8)), n.expect === 'ok', n.why);
    for (const n of vectors.json_names) {
      let s = null;
      try {
        s = JSON.parse(n.literal);
      } catch (e) {}
      assert.equal(core.nameOk(s), n.expect === 'ok', n.why);
    }
    for (const x of vectors.numbers) assert.equal(I.numberOf(hx(x.transcript_hash)), x.number);
    assert.equal(core.cleanName('  Lucía’s‮ MacBook\u0000  '), 'Lucía’s MacBook');
    assert.equal(core.cleanName('​'), 'Napture');
    assert.ok(core.nameOk(core.cleanName('x'.repeat(200))));
  });

  test('vectors: primitives, records and bodies through the module formulas', () => {
    const p = vectors.primitives;
    const g = p.aes256gcm_gcm_spec_test_case_16;
    assert.equal(I.aeadSeal(hx(g.key), hx(g.iv), hx(g.aad), hx(g.plaintext)).toString('hex'), g.ciphertext + g.tag);
    const sk = I.x25519Private(hx(p.x25519_rfc7748_6_1.alice_secret));
    assert.equal(I.x25519PublicOf(sk).toString('hex'), p.x25519_rfc7748_6_1.alice_public);
    assert.equal(I.x25519(sk, hx(p.x25519_rfc7748_6_1.bob_public)).toString('hex'), p.x25519_rfc7748_6_1.shared);
    const lo = I.x25519Private(hx(p.x25519_low_order.secret));
    for (const pub of p.x25519_low_order.publics_refused) assert.equal(I.x25519(lo, hx(pub)), null, pub);
    assert.equal(I.x25519(I.x25519Private(hx(p.x25519_non_canonical.secret)), hx(p.x25519_non_canonical.public)).toString('hex'), p.x25519_non_canonical.shared);
    const sd = vectors.session.derived;
    const pattern = (len) => Buffer.from(Array.from({ length: len }, (_, i) => i % 251));
    for (const b of vectors.bodies) {
      const key = hx(b.key === 'computer_to_kindle' ? sd.computer_to_kindle : sd.kindle_to_computer);
      const plainOf = (r) => (r.plaintext !== undefined ? hx(r.plaintext) : pattern(r.plaintext_pattern.length));
      const body = b.body !== undefined ? hx(b.body) : Buffer.concat(b.records.map((r) => I.sealRecord(key, b.direction, b.counter, r.index, r.last, b.route, plainOf(r))));
      if (b.body_sha256) assert.equal(I.sha256(body).toString('hex'), b.body_sha256, b.name);
      const got = I.openBody(key, b.direction, b.counter, b.route, body, b.kind);
      assert.equal(got.error || 'ok', b.expect, b.name);
      if (b.expect === 'ok') b.records.forEach((r, i) => assert.ok(got.plains[i].equals(plainOf(r)), `${b.name} record ${i}`));
    }
    // The module's own sealing of a push body gives the vector's bytes, and its Content-Length rule the length.
    const push = vectors.bodies.find((b) => b.route === '/link/v2/push/body' && b.expect === 'ok');
    const head = JSON.parse(hx(push.records[0].plaintext).toString('utf8'));
    assert.ok(I.padHead(head).equals(hx(push.records[0].plaintext)));
    assert.equal(I.requestWireLength(256, 65536 + 6), push.body_length);
  });

  test('vectors: datagrams and find', () => {
    const [probe, legacy] = core.discoveryProbes();
    assert.equal(probe.toString('hex'), vectors.datagrams.card_probe);
    assert.equal(legacy.toString(), vectors.datagrams.legacy_probe_2_4);
    const card = core.parseDatagram(Buffer.from(vectors.datagrams.announcement), { address: '192.168.1.30' });
    assert.deepEqual(card, { kind: 'card', name: 'Kindle Scribe', host: '192.168.1.30', port: 8765 });
    const old = core.parseDatagram(Buffer.from('GRIMOIRE-LINK/1 {"v":1,"id":"00112233445566778899aabbccddeeff","name":"Scribe","port":8765,"pub":"x"}'), { address: '192.168.1.31' });
    assert.equal(old.kind, 'old-kindle');
    assert.equal(old.error.code, 'old-kindle');
    assert.equal(core.parseDatagram(probe, { address: '192.168.1.32' }), null, 'a probe is not a Kindle');
    const f = vectors.find;
    const record = JSON.stringify({ 'grimoire-link': 2, kindle_id: '00'.repeat(16), kindle_name: 'Kindle Scribe', computer_id: '11'.repeat(16), peer_id: f.inputs.peer_id, link_key: f.inputs.link_key, paired_at: null });
    const time = fakeTime();
    const link = core.createLink({ send: async () => assert.fail('no request'), random: scripted(hx(f.inputs.random)), now: time.now, sleep: time.sleep });
    const s = link.session(record, { host: '192.168.1.30', port: 8765 });
    const finder = s.find();
    assert.equal(finder.datagram.toString(), f.derived.probe);
    assert.deepEqual(finder.check(Buffer.from(f.derived.answer), { address: '192.168.1.44' }), { host: '192.168.1.44', port: 8765 });
    assert.equal(finder.check(Buffer.from(f.derived.answer.replace(/.$/, '0')), { address: '192.168.1.44' }), null, 'a wrong tag');
    time.ms += 5001;
    assert.equal(finder.check(Buffer.from(f.derived.answer), { address: '192.168.1.44' }), null, 'too late');
  });

  test('vectors: the counter window as the in-process Kindle keeps it', () => {
    const w = new Window();
    for (const c of vectors.counter_window) {
      const ok = w.check(c.n);
      if (ok) w.mark(c.n);
      assert.equal(ok ? 'accept' : 'refuse', c.expect, `n = ${c.n}`);
    }
  });

  test('vectors: a whole pairing and session through the public API reproduce every message', async () => {
    const pi = vectors.pairing.inputs;
    const pm = vectors.pairing.messages;
    const si = vectors.session.inputs;
    const sm = vectors.session.messages;
    const time = fakeTime();
    const kindle = new Kindle({ time, id: hx(pi.kindle_id), random: scripted(hx(pi.kindle_secret), hx(pi.kindle_random), hx(pi.pairing_session), hx(si.kindle_random), hx(si.kindle_ephemeral_secret)) });
    const log = [];
    const link = core.createLink({
      send: sendTo(kindle, { log }),
      random: scripted(hx(pi.computer_secret), hx(pi.computer_random), hx(si.computer_random), hx(si.computer_ephemeral_secret)),
      now: time.now,
      sleep: time.sleep,
    });
    const out = await pairUp({ kindle, link, computerName: pi.computer_name, computerId: pi.computer_id });
    assert.equal(out.shown.number, vectors.pairing.derived.number);
    assert.equal(out.shown.numberText, `${vectors.pairing.derived.number.slice(0, 3)} ${vectors.pairing.derived.number.slice(3)}`);
    const sent = (route) => JSON.parse(log.find((r) => r.path === `/link/v2/${route}`).body.toString());
    assert.deepEqual(sent('pair/begin'), pm.begin_request);
    assert.deepEqual(sent('pair/reveal'), pm.reveal_request);
    assert.deepEqual(sent('pair/confirm'), pm.confirm_request);
    const rec = JSON.parse(out.record);
    assert.equal(rec.link_key, vectors.pairing.derived.link_key);
    assert.equal(rec.peer_id, vectors.pairing.derived.peer_id);
    assert.equal(rec.kindle_id, pi.kindle_id);
    assert.deepEqual(core.describeRecord(out.record), { kindleId: pi.kindle_id, kindleName: 'Kindle Scribe', computerId: pi.computer_id, pairedAt: rec.paired_at });

    const s = link.session(out.record, { host: '192.168.1.30', port: 8765 });
    const listing = await s.library();
    assert.deepEqual(listing, kindle.listing);
    assert.deepEqual(sent('session/start'), sm.start_request);
    assert.deepEqual(sent('session/confirm'), sm.confirm_request);
    const first = log.find((r) => r.path === '/link/v2/library');
    assert.equal(first.headers['x-link-counter'], '1');
    assert.equal(first.headers['x-link-session'], vectors.session.derived.session_id);
    assert.equal(first.body.toString('hex'), vectors.bodies[0].body, 'the first sealed request is the vector body');
  });

  // ---- whole exchanges ----

  test('pairing, a session, every read, events, end', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    const { record, kindleName } = await pairUp({ kindle, link });
    assert.equal(kindleName, 'Kindle Scribe');
    assert.equal(kindle.peers.size, 1);
    const s = link.session(record, { host: '192.168.1.30', port: 8765 });
    assert.equal((await s.library()).revision, 'r1');
    const page = await s.page('nb1', 1, 'ink');
    assert.equal(page.length, 150000, 'a page over three answer records');
    assert.equal((await s.cover('nb1')).length, 2000);
    assert.equal((await s.folderIcon('Work')).length, 900);
    await rejectsWith(s.page('nope', 1), 'not-found');
    assert.deepEqual(await s.events('r0'), { revision: 'r1', changed: true });
    assert.deepEqual(await s.events('r1'), { revision: 'r1', changed: false });
    await s.end();
    assert.equal(kindle.sessions.size, 0);
    assert.equal((await s.library()).revision, 'r1', 'a new session starts by itself');
  });

  test('at most 4 requests in flight per session', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    const { record } = await pairUp({ kindle, link });
    const s = link.session(record, { host: '192.168.1.30', port: 8765 });
    await s.library();
    kindle.delay = 5;
    kindle.maxInFlight = 0;
    const pages = await Promise.all(Array.from({ length: 10 }, (_, i) => s.cover('nb1')));
    assert.equal(pages.length, 10);
    assert.ok(kindle.maxInFlight <= 4, `in flight: ${kindle.maxInFlight}`);
  });

  test('a replayed sealed request, start or confirm is refused, and gets nothing sealed', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const log = [];
    const link = core.createLink({ send: sendTo(kindle, { log }), now: time.now, sleep: time.sleep });
    const { record } = await pairUp({ kindle, link });
    const s = link.session(record, { host: '192.168.1.30', port: 8765 });
    await s.library();
    const sealedReq = log.find((r) => r.path === '/link/v2/library');
    const again = await kindle.handle({ ...sealedReq });
    assert.equal(again.status, 409);
    assert.deepEqual(JSON.parse(again.body), { error: 'replay' });
    const start = log.find((r) => r.path === '/link/v2/session/start');
    const startAgain = await kindle.handle({ ...start });
    assert.equal(startAgain.status, 409, 'a start whose random was seen');
    const confirm = log.find((r) => r.path === '/link/v2/session/confirm');
    assert.equal((await kindle.handle({ ...confirm })).status, 401, 'the half-open session went with its confirm');
    // A sealed request under another session's counter, or with a body changed in flight, opens nothing.
    const changed = Buffer.from(sealedReq.body);
    changed[10] ^= 1;
    const res = await kindle.handle({ ...sealedReq, body: changed, headers: { ...sealedReq.headers, 'x-link-counter': '99' } });
    assert.deepEqual([res.status, JSON.parse(res.body).error], [400, 'bad-record']);
    // The module's next request still works: its own counters moved on.
    assert.equal((await s.library()).revision, 'r1');
  });

  test('a forged start tag and a wrong confirm MAC change nothing on the Kindle', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    const { record } = await pairUp({ kindle, link });
    const post = (path, obj) => {
      const body = Buffer.from(JSON.stringify(obj));
      return kindle.handle({ method: 'POST', path, headers: { host: '192.168.1.30:8765', 'content-type': 'application/json', 'content-length': String(body.length) }, body, remoteAddress: '192.168.1.66' });
    };
    const eSecret = I.x25519Private(crypto.randomBytes(32));
    const eC = I.x25519PublicOf(eSecret);
    const nc = crypto.randomBytes(32);
    const forged = await post('/link/v2/session/start', { v: 2, random: nc.toString('hex'), pub: eC.toString('hex'), tag: 'cd'.repeat(16) });
    assert.deepEqual([forged.status, JSON.parse(forged.body).error], [403, 'unknown-peer']);
    assert.equal(kindle.halfOpen.size, 0, 'no X25519 work, no half-open session for a tag that matches no peer');
    // A real start (as the computer would make it), then a confirm with a wrong MAC: refused, the half-open stays.
    const r = JSON.parse(record);
    const ltk = hx(r.link_key);
    const peerId = hx(r.peer_id);
    const tag = I.startTag(I.startKey(ltk, peerId), nc, eC);
    const started = await post('/link/v2/session/start', { v: 2, random: nc.toString('hex'), pub: eC.toString('hex'), tag: tag.toString('hex') });
    assert.equal(started.status, 200);
    const a = JSON.parse(started.body);
    const wrong = await post('/link/v2/session/confirm', { sid: a.sid, mac: '00'.repeat(32) });
    assert.deepEqual([wrong.status, JSON.parse(wrong.body).error], [403, 'mac']);
    assert.equal(kindle.halfOpen.size, 1, 'a wrong MAC does not delete the half-open session');
    const ths = I.sha256(I.sessionTranscript(peerId, nc, hx(a.random), eC, hx(a.pub)));
    const ikm = Buffer.concat([ltk, I.x25519(eSecret, hx(a.pub))]);
    const sc = I.hkdf(ikm, ths, I.label('session confirm key'), 32);
    assert.ok(I.hmac(sc, I.label('kindle session'), ths).equals(hx(a.mac)), "the Kindle's MAC checks");
    const right = await post('/link/v2/session/confirm', { sid: a.sid, mac: I.hmac(sc, I.label('computer session'), ths).toString('hex') });
    assert.equal(right.status, 200);
    assert.equal(kindle.sessions.size, 1);
  });

  test('a Kindle name that breaks section 3 ends the attempt', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time, name: 'Kindle\u202E' });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    kindle.openCard();
    const attempt = link.pair({ host: '192.168.1.30', port: 8765, computerId: core.newDeviceId(), computerName: 'Test Computer' });
    await rejectsWith(attempt.begin(), 'pair-failed');
  });

  test('the computer cancels after seeing the numbers: nothing is stored on either side', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    kindle.openCard();
    const attempt = link.pair({ host: '192.168.1.30', port: 8765, computerId: core.newDeviceId(), computerName: 'Test Computer' });
    await attempt.begin();
    await attempt.reveal();
    attempt.cancel();
    await tick();
    assert.equal(kindle.card.attempt.ended, 'cancelled');
    assert.equal(kindle.peers.size, 0);
    assert.equal(kindle.userConfirm(), false, 'the Kindle takes no Confirm after the attempt ended');
    await assert.rejects(attempt.confirm(), TypeError);
  });

  test('wrong number: a machine in the middle leaves two different numbers, the users cancel, nothing pairs', async () => {
    const time = fakeTime();
    const real = new Kindle({ time, random: seeded('real kindle') });
    const fake = new Kindle({ time, random: seeded('fake kindle') }); // the attacker's stand-in for the Kindle
    const victim = core.createLink({ send: sendTo(fake), now: time.now, sleep: time.sleep, random: seeded('computer') });
    const attacker = core.createLink({ send: sendTo(real), now: time.now, sleep: time.sleep, random: seeded('attacker') });
    real.openCard();
    fake.openCard();
    const a = victim.pair({ host: '192.168.1.30', port: 8765, computerId: '22'.repeat(16), computerName: 'Test Computer' });
    const m = attacker.pair({ host: '192.168.1.30', port: 8765, computerId: '22'.repeat(16), computerName: 'Test Computer' });
    const onComputer = await a.begin();
    await m.begin();
    await a.reveal();
    await m.reveal();
    assert.ok(real.cardNumber(), 'the real Kindle shows a number');
    assert.notEqual(onComputer.number, real.cardNumber(), 'the numbers differ');
    // The user sees two numbers and cancels on both.
    real.userCancel();
    a.cancel();
    const mConfirm = m.confirm();
    await rejectsWith(mConfirm, 'pair-cancelled');
    assert.equal(real.peers.size, 0);
    assert.equal(real.userConfirm(), false);
  });

  test('the Kindle\'s user cancels: the computer\'s Confirm ends in pair-cancelled', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    kindle.openCard();
    const attempt = link.pair({ host: '192.168.1.30', port: 8765, computerId: core.newDeviceId(), computerName: 'Test Computer' });
    await attempt.begin();
    await attempt.reveal();
    const done = attempt.confirm();
    await tick();
    kindle.userCancel();
    await rejectsWith(done, 'pair-cancelled');
    assert.equal(kindle.peers.size, 0);
  });

  test('a lost confirm answer and a forged Kindle MAC do not end the wait; the real MAC pairs', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    let dropped = false;
    let forged = 0;
    const tamper = async (req, res) => {
      if (req.path === '/link/v2/pair/confirm' && !dropped) {
        dropped = true;
        throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
      }
      const j = res.status === 200 && req.path === '/link/v2/pair/status' ? JSON.parse(res.body) : null;
      if (j && j.state === 'done' && forged < 2) {
        forged++;
        return json(200, { state: 'done', mac: '00'.repeat(32) });
      }
      return res;
    };
    const link = core.createLink({ send: sendTo(kindle, { tamper }), now: time.now, sleep: time.sleep });
    kindle.openCard();
    const attempt = link.pair({ host: '192.168.1.30', port: 8765, computerId: core.newDeviceId(), computerName: 'Test Computer' });
    await attempt.begin();
    await attempt.reveal();
    assert.ok(kindle.userConfirm(), 'the Kindle confirms first');
    const { record } = await attempt.confirm();
    assert.ok(dropped && forged === 2);
    assert.equal(JSON.parse(record).peer_id, [...kindle.peers.keys()][0]);
  });

  test('one attempt at a time, three a minute, and none without the card', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    const o = { host: '192.168.1.30', port: 8765, computerId: core.newDeviceId(), computerName: 'Test Computer' };
    const first = link.pair(o);
    assert.throws(() => link.pair(o), (e) => e.code === 'pair-busy');
    await rejectsWith(first.begin(), 'no-card');
    const second = link.pair(o);
    second.cancel();
    link.pair(o).cancel();
    assert.throws(() => link.pair(o), (e) => e.code === 'pair-wait' && /Wait a minute/.test(e.message));
    time.ms += 60001;
    link.pair(o).cancel();
    // A second computer's begin during an attempt ends it for both.
    kindle.openCard();
    const other = core.createLink({ send: sendTo(kindle, { from: '192.168.1.21' }), now: time.now, sleep: time.sleep });
    const mine = link.pair(o);
    await mine.begin();
    await rejectsWith(other.pair({ ...o, computerId: core.newDeviceId() }).begin(), 'pair-another');
    await rejectsWith(mine.reveal(), 'pair-another');
  });

  test('PDF push: asks first, then streams records; a decline and a short source fail cleanly', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    const { record } = await pairUp({ kindle, link });
    const s = link.session(record, { host: '192.168.1.30', port: 8765 });
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.randomBytes(150000)]);
    async function* chunks() {
      for (let at = 0; at < pdf.length; at += 7000) yield pdf.subarray(at, at + 7000);
    }
    const states = [];
    const sending = s.pushPdf({ name: 'notes.pdf', size: pdf.length, source: chunks(), onState: (st) => states.push(st) });
    await tick(6);
    assert.equal(kindle.push.state, 'asking');
    assert.equal(kindle.pushes.length, 0, 'nothing arrives before the yes');
    kindle.answerPush(true);
    assert.deepEqual(await sending, { name: 'notes.pdf' });
    assert.deepEqual(states, ['asking', 'sending']);
    assert.ok(kindle.pushes[0].data.equals(pdf));

    time.ms += 6000;
    const declined = s.pushPdf({ name: 'b.pdf', size: 100, source: Buffer.alloc(100, 1) });
    await tick(6);
    kindle.answerPush(false);
    await rejectsWith(declined, 'pdf-declined');

    time.ms += 6000;
    async function* short() {
      yield Buffer.alloc(50);
    }
    const shortSend = s.pushPdf({ name: 'c.pdf', size: 100, source: short() });
    await tick(6);
    kindle.answerPush(true);
    await rejectsWith(shortSend, 'pdf-failed');
    assert.equal(kindle.pushes.length, 1);
    await rejectsWith(s.pushPdf({ name: 'd.pdf', size: 67108865, source: short() }), 'pdf-too-large');
    await assert.rejects(s.pushPdf({ name: 'e.pdf', size: 100, source: Buffer.alloc(99) }), TypeError);
  });

  test('Live view: the Kindle asks; allowed gives the Live page and a token bound to this computer; declined says so', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    const { record } = await pairUp({ kindle, link });
    const s = link.session(record, { host: '192.168.1.30', port: 8765 });
    const states = [];
    const starting = s.liveStart({ onState: (st) => states.push(st) });
    await tick(6);
    assert.equal(kindle.live.state, 'asking');
    kindle.answerLive(true);
    const page = await starting;
    assert.equal(page.origin, 'http://192.168.1.30:8765');
    assert.equal(page.path, '/live');
    assert.equal(page.cookie.name, 'grimoire_session');
    assert.ok(kindle.liveTokenOk(page.cookie.value, '192.168.1.20'));
    assert.ok(!kindle.liveTokenOk(page.cookie.value, '192.168.1.99'), 'not from another address');
    assert.deepEqual(states, ['asking', 'starting']);
    await s.liveStop();
    assert.ok(!kindle.liveTokenOk(page.cookie.value, '192.168.1.20'), 'gone after stop');

    const again = s.liveStart();
    await tick(6);
    kindle.answerLive(false);
    await rejectsWith(again, 'live-declined');

    const unanswered = s.liveStart();
    await rejectsWith(unanswered, 'live-expired');
  });

  test('Forget on the Kindle: the session ends, the token goes, and the next start is unknown-peer', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    const { record } = await pairUp({ kindle, link });
    const s = link.session(record, { host: '192.168.1.30', port: 8765 });
    const starting = s.liveStart();
    await tick(6);
    kindle.answerLive(true);
    const page = await starting;
    const peer = JSON.parse(record).peer_id;
    assert.ok(kindle.forget(peer));
    assert.ok(!kindle.liveTokenOk(page.cookie.value, '192.168.1.20'), 'Forget ends the Live token');
    assert.equal(kindle.sessions.size, 0);
    await rejectsWith(s.library(), 'unknown-peer');
  });

  test('unpair from the computer forgets it on the Kindle', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    const { record } = await pairUp({ kindle, link });
    const s = link.session(record, { host: '192.168.1.30', port: 8765 });
    await s.unpair();
    assert.equal(kindle.peers.size, 0);
    await rejectsWith(s.library(), 'unknown-peer');
  });

  test('re-pairing the same computer replaces its entry and ends its old session', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const link = core.createLink({ send: sendTo(kindle), now: time.now, sleep: time.sleep });
    const computerId = core.newDeviceId();
    const one = await pairUp({ kindle, link, computerId });
    const s1 = link.session(one.record, { host: '192.168.1.30', port: 8765 });
    await s1.library();
    const two = await pairUp({ kindle, link, computerId });
    assert.equal(kindle.peers.size, 1);
    assert.equal(kindle.sessions.size, 0, 'the old entry\'s session ended');
    await rejectsWith(s1.library(), 'unknown-peer');
    assert.equal((await link.session(two.record, { host: '192.168.1.30', port: 8765 }).library()).revision, 'r1');
  });

  test('older and newer peers: stable refusals both ways', async () => {
    const time = fakeTime();
    // A 2.4 Kindle answers /link/v2/ routes with plain text.
    const oldKindle = async ({ path }) => ({ status: 404, headers: { 'content-type': 'text/plain' }, body: Buffer.from('not found') });
    const link = core.createLink({ send: oldKindle, now: time.now, sleep: time.sleep });
    const attempt = link.pair({ host: '192.168.1.30', port: 8765, computerId: core.newDeviceId(), computerName: 'Test Computer' });
    await rejectsWith(attempt.begin(), 'old-kindle');
    // The new Kindle's answer to a 2.4 computer's request: a fixed English sentence, whatever the method.
    const kindle = new Kindle({ time });
    for (const [method, path] of [['GET', '/link/manifest'], ['POST', '/link/pair/begin?v=1'], ['POST', '/link/send']]) {
      const res = await kindle.handle({ method, path, headers: {}, body: Buffer.alloc(0), remoteAddress: '192.168.1.20' });
      assert.equal(res.status, 403);
      assert.equal(res.body.toString(), OLD_COMPUTER_TEXT);
      assert.ok(!/off/i.test(res.body.toString()), 'the 2.4 client reads "off" in a 403 as Link turned off');
    }
    // A later version's routes get a JSON refusal this module reads as newer-kindle.
    const v3 = async () => json(400, { error: 'version' });
    const link3 = core.createLink({ send: v3, now: time.now, sleep: time.sleep });
    await rejectsWith(link3.pair({ host: '192.168.1.30', port: 8765, computerId: core.newDeviceId(), computerName: 'Test Computer' }).begin(), 'newer-kindle');
    // No answer at all.
    const down = core.createLink({ send: async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); }, now: time.now, sleep: time.sleep });
    await rejectsWith(down.pair({ host: '192.168.1.30', port: 8765, computerId: core.newDeviceId(), computerName: 'Test Computer' }).begin(), 'offline');
  });

  test('requests carry only the headers the Kindle\'s gate takes', async () => {
    const time = fakeTime();
    const kindle = new Kindle({ time });
    const log = [];
    const link = core.createLink({ send: sendTo(kindle, { log }), now: time.now, sleep: time.sleep });
    const { record } = await pairUp({ kindle, link });
    await link.session(record, { host: '192.168.1.30', port: 8765 }).library();
    for (const r of log) {
      assert.equal(r.method, 'POST');
      assert.ok(/^\/link\/v2\/[a-z/-]+$/.test(r.path), r.path);
      const names = Object.keys(r.headers).sort();
      const sealedRoute = !/pair|session\/(start|confirm)/.test(r.path);
      const want = sealedRoute ? ['connection', 'content-length', 'content-type', 'host', 'x-link-counter', 'x-link-session'] : ['connection', 'content-length', 'content-type', 'host'];
      assert.deepEqual(names, want, r.path);
      assert.equal(Number(r.headers['content-length']), r.body.length);
    }
  });
});
