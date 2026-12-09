// Napture's side of the Grimoire link, version 2 (napture/grimoire-link.js), against the in-process
// Kindle built from Grimoire's own protocol tests (helpers/grimoire-kindle.js). The protocol module is
// tested on its own in grimoire-link-core.test.js; these tests cover what Napture adds around it:
// discovery, the pairing screen's steps, the sealed record, sessions found again at a new address, the
// events loop, the local copy, PDF and Live view, Forget, the migration from 2.4, and the send function.
const crypto = require('crypto');
const dgram = require('dgram');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { core, Kindle, fakeTime, sendTo, tick, PNG: noHeaderPng } = require('./helpers/grimoire-kindle');
const {
  GrimoireLink,
  LINKS_KEY,
  NOTICE_KEY,
  sendRequest,
  errorInfo,
  normalizeFolder,
  pdfName
} = require('../../napture/grimoire-link');

const KINDLE_HOST = '192.168.1.30';
const KINDLE_PORT = 8765;
const OLD_TEXT = 'This Kindle runs an older Grimoire. Update Grimoire on the Kindle, then pair again.';
const NEWER_TEXT = 'This Kindle runs a newer Grimoire. Update Napture, then pair again.';

function memorySettings(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    get(key, fallback) {
      return values.has(key) ? values.get(key) : fallback;
    },
    set(key, value) {
      values.set(key, value);
      return true;
    }
  };
}

// A PNG with a real IHDR (what the size check reads), padded to `size` bytes.
function png(width = 1, height = 1, size = 64) {
  const head = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
    Buffer.from('IHDR', 'latin1'),
    Buffer.alloc(8),
    Buffer.from([0x08, 0x06, 0x00, 0x00, 0x00])
  ]);
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return Buffer.concat([head, Buffer.alloc(Math.max(0, size - head.length), 0x5a)]);
}

// The OS key store as Electron offers it: asynchronous, and with the backend it chose where it says.
function fakeSafeStorage({ available = true, store = 'store-1', backend = null, syncAvailable, reseal = false } = {}) {
  const fake = {
    available,
    sealed: 0,
    opened: 0,
    isAsyncEncryptionAvailable: async () => fake.available,
    encryptStringAsync: async (text) => {
      fake.sealed += 1;
      return Buffer.from(store + ':' + Buffer.from(text, 'utf8').toString('hex'));
    },
    decryptStringAsync: async (buffer) => {
      const value = Buffer.from(buffer).toString('utf8');
      if (!value.startsWith(store + ':')) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
      fake.opened += 1;
      return { shouldReEncrypt: reseal, result: Buffer.from(value.slice(store.length + 1), 'hex').toString('utf8') };
    }
  };
  if (backend) fake.getSelectedStorageBackend = () => backend;
  if (syncAvailable !== undefined) fake.isEncryptionAvailable = () => syncAvailable;
  return fake;
}

function openSealed(store, sealed) {
  return store.decryptStringAsync(Buffer.from(sealed.slice('safe:'.length), 'base64')).then((out) => out.result);
}

// A Kindle whose user confirms on the Kindle as soon as this computer confirmed (both users compared
// the number and pressed Confirm), unless a test turns that off.
function makeKindle(options = {}) {
  const kindle = new Kindle({ time: fakeTime(), name: 'Study Kindle', ...options });
  kindle.confirmsToo = true;
  kindle.picture = () => png(4, 4, 300);
  const route = kindle.pairRoute.bind(kindle);
  kindle.pairRoute = (name, body) => {
    const out = route(name, body);
    const attempt = kindle.card && kindle.card.attempt;
    if (name === 'pair/confirm' && kindle.confirmsToo && attempt && attempt.computerConfirmed && attempt.phase === 'comparing') kindle.userConfirm();
    return out;
  };
  return kindle;
}

// The network between this computer and the Kindle: the Kindle answers at its address and port only
// (a test moves it, or takes it away), and answers a find probe from wherever it is.
function network(kindle, { at = KINDLE_HOST, port = KINDLE_PORT } = {}) {
  const net = { at, port, down: false, tries: 0, log: [], answer: null };
  const inner = sendTo(kindle, { log: net.log });
  net.send = async (req) => {
    net.tries += 1;
    if (net.answer) return net.answer(req);
    if (net.down || req.host !== net.at || req.port !== net.port) {
      throw Object.assign(new Error('connect EHOSTUNREACH ' + req.host), { code: 'EHOSTUNREACH' });
    }
    return inner(req);
  };
  net.routes = () => net.log.map((req) => req.path.replace('/link/v2/', ''));
  return net;
}

function makeLink({ kindle, net, socket = false, ...options }) {
  const link = new GrimoireLink({
    settings: memorySettings(),
    safeStorage: fakeSafeStorage(),
    send: net.send,
    now: kindle.time.now,
    sleep: kindle.time.sleep,
    discoveryPort: 0,
    broadcastHost: '127.0.0.1',
    findWindowMs: 50,
    eventsRetryMs: 20,
    ...options
  });
  if (!socket) link._ensureSocket = () => true;
  // Datagrams go to the in-process Kindle, which answers a find probe for a computer it has paired.
  link.datagrams = [];
  link._sendDatagram = (buf, port, host) => {
    link.datagrams.push({ buf: Buffer.from(buf), port, host });
    if (net.down) return;
    const answer = kindle.answerFind(buf, net.port);
    if (answer) setImmediate(() => link._onDatagram(answer, { address: net.at, port: core.DISCOVERY_PORT }));
  };
  return link;
}

function showCard(link, kindle, net) {
  kindle.openCard();
  link.noteCard({ kind: 'card', name: kindle.name, host: net.at, port: net.port });
  return net.at + ':' + net.port;
}

// Pair as the page does: Pair pressed, the number shown, the Kindle shows it too, Confirm pressed.
async function pair(link, kindle, net, { owner = 1 } = {}) {
  const deviceId = showCard(link, kindle, net);
  const shown = await link.pairBegin(deviceId, { owner });
  await link.pairReveal({ owner });
  expect(kindle.cardNumber()).toBe(shown.numberText.replace(' ', ''));
  const done = await link.pairConfirm({ owner });
  kindle.closeCard();
  return { shown, link: done.link };
}

async function setup(options = {}) {
  const { kindleOptions, ...rest } = options;
  const kindle = makeKindle(kindleOptions);
  const net = network(kindle);
  const link = makeLink({ kindle, net, ...rest });
  const paired = await pair(link, kindle, net);
  return { kindle, net, link, id: paired.link.id };
}

async function until(check, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting for ' + check.toString());
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function rejectsCode(promise, code) {
  let error = null;
  try {
    await promise;
  } catch (err) {
    error = err;
  }
  expect(error).not.toBeNull();
  if (code.startsWith('grimoire-')) {
    expect(error.message).toBe(code);
  } else {
    expect(error).toBeInstanceOf(core.LinkError);
    expect(error.code).toBe(code);
  }
  return error;
}

function writePdf(dir, name, size = 70) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(size - 9)]));
  return file;
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'napture-grimoire-'));
}

const peerOf = (kindle) => Array.from(kindle.peers.keys())[0];

// --- Discovery ------------------------------------------------------------

describe('Grimoire link discovery', () => {
  test('lists Kindles with an open card, and Kindles on Grimoire 2.4 with the update text and no pairing', async () => {
    const kindle = makeKindle();
    const net = network(kindle);
    const link = makeLink({ kindle, net });
    const card = Buffer.from('GRIMOIRE-LINK-CARD/2 ' + JSON.stringify({ v: 2, name: 'Study Kindle', port: KINDLE_PORT }));
    const old = Buffer.from('GRIMOIRE-LINK/1 ' + JSON.stringify({ v: 1, id: 'c'.repeat(16), name: 'Old Kindle', port: 8765, pub: 'A'.repeat(60) }));
    link._onDatagram(card, { address: KINDLE_HOST, port: core.DISCOVERY_PORT });
    link._onDatagram(old, { address: '192.168.1.31', port: core.DISCOVERY_PORT });
    // (anything else is no Kindle at all)
    link._onDatagram(Buffer.from('GRIMOIRE-LINK-CARD/2 {'), { address: '192.168.1.32', port: core.DISCOVERY_PORT });
    link._onDatagram(Buffer.from('hello'), { address: '192.168.1.33', port: core.DISCOVERY_PORT });

    expect(link.liveDevices()).toEqual([
      { id: KINDLE_HOST + ':' + KINDLE_PORT, kind: 'card', name: 'Study Kindle', host: KINDLE_HOST, port: KINDLE_PORT },
      { id: 'old:192.168.1.31', kind: 'old-kindle', name: 'Old Kindle', host: '192.168.1.31', message: OLD_TEXT }
    ]);

    // A Kindle on 2.4 is never paired with, and nothing is asked of it.
    await rejectsCode(link.pairBegin('old:192.168.1.31'), 'grimoire-device-missing');
    // Nor is an address the page names that no card announced.
    await rejectsCode(link.pairBegin('192.168.1.99:8765'), 'grimoire-device-missing');
    expect(net.tries).toBe(0);

    // A card not heard for 15 s has closed.
    kindle.time.ms += 16000;
    expect(link.liveDevices()).toEqual([]);
    await link.stop();
  });

  test('broadcasts both probes, so a Kindle on 2.4 answers too and can be told to update', async () => {
    const kindle = makeKindle();
    const net = network(kindle);
    const link = makeLink({ kindle, net, socket: true });
    try {
      const found = await link.discover({ timeoutMs: 30 });
      expect(found).toEqual({ devices: [], discovery: expect.any(Boolean) });
      const sent = link.datagrams.map((d) => d.buf.toString('latin1'));
      const [probe, legacy] = core.discoveryProbes().map((b) => b.toString('latin1'));
      expect(sent).toContain(probe);
      expect(sent).toContain(legacy);
      expect(link.datagrams.every((d) => d.host === '127.0.0.1')).toBe(true);
    } finally {
      await link.stop();
    }
  });

  test('hears a card on its UDP socket', async () => {
    const kindle = makeKindle();
    const net = network(kindle);
    const link = makeLink({ kindle, net, socket: true });
    const sender = dgram.createSocket('udp4');
    try {
      expect(link.start()).toBe(true);
      await until(() => link.socket && (() => { try { return link.socket.address().port > 0; } catch (e) { return false; } })());
      const card = Buffer.from('GRIMOIRE-LINK-CARD/2 ' + JSON.stringify({ v: 2, name: 'Study Kindle', port: KINDLE_PORT }));
      sender.send(card, link.socket.address().port, '127.0.0.1');
      await until(() => link.liveDevices().length === 1);
      expect(link.liveDevices()[0]).toMatchObject({ kind: 'card', host: '127.0.0.1', port: KINDLE_PORT });
      expect(link.getStatus().discovery).toBe(true);
    } finally {
      sender.close();
      await link.stop();
    }
  });
});

// --- Pairing ---------------------------------------------------------------

describe('Grimoire link pairing', () => {
  test('shows the number at once, and stores the pairing only after both users confirm', async () => {
    const kindle = makeKindle();
    const net = network(kindle);
    const store = fakeSafeStorage();
    const settings = memorySettings();
    const link = makeLink({ kindle, net, settings, safeStorage: store });
    const deviceId = showCard(link, kindle, net);

    const shown = await link.pairBegin(deviceId, { owner: 7 });
    expect(shown).toEqual({ numberText: expect.stringMatching(/^\d{3} \d{3}$/), kindleName: 'Study Kindle' });
    // The Kindle draws its number only once it has the reveal: Confirm waits for that.
    expect(kindle.cardNumber()).toBeNull();
    await link.pairReveal({ owner: 7 });
    expect(kindle.cardNumber()).toBe(shown.numberText.replace(' ', ''));
    expect(link.links()).toEqual([]);

    const done = await link.pairConfirm({ owner: 7 });
    expect(done.link).toEqual({ id: kindle.id.toString('hex'), name: 'Study Kindle', host: KINDLE_HOST, port: KINDLE_PORT, pairedAt: expect.any(String) });
    expect(kindle.peers.size).toBe(1);

    // Stored once, sealed by the key store: never the record itself, never to a page.
    const saved = settings.get(LINKS_KEY);
    expect(saved).toHaveLength(1);
    expect(saved[0].sealed).toMatch(/^safe:[A-Za-z0-9+/]+=*$/);
    const record = await openSealed(store, saved[0].sealed);
    expect(core.describeRecord(record).kindleId).toBe(kindle.id.toString('hex'));
    expect(JSON.stringify(Array.from(settings.values.entries()))).not.toContain(record);
    const status = link.getStatus();
    expect(status.links).toEqual([{ ...done.link, online: true }]);
    expect(status.deviceId).toMatch(/^[0-9a-f]{32}$/);
    expect(settings.get('grimoire_device_id')).toBe(status.deviceId);
    await link.stop();
  });

  test('a machine in the middle leaves two different numbers: Cancel on both pairs nothing', async () => {
    const time = fakeTime();
    const real = makeKindle({ time });
    const stand = makeKindle({ time }); // the attacker's stand-in for the Kindle, which this computer reaches
    const net = network(stand);
    const settings = memorySettings();
    const link = makeLink({ kindle: stand, net, settings });
    const attacker = core.createLink({ send: sendTo(real), now: time.now, sleep: time.sleep });

    real.openCard();
    const deviceId = showCard(link, stand, net);
    const onComputer = await link.pairBegin(deviceId, { owner: 1 });
    const middle = attacker.pair({ host: KINDLE_HOST, port: KINDLE_PORT, computerId: link.me().id, computerName: link.me().name });
    await middle.begin();
    await link.pairReveal({ owner: 1 });
    await middle.reveal();

    expect(real.cardNumber()).not.toBeNull();
    expect(real.cardNumber()).not.toBe(onComputer.numberText.replace(' ', ''));
    // The users see two numbers and press Cancel on both.
    real.userCancel();
    link.pairCancel({ owner: 1 });
    await expect(middle.confirm()).rejects.toMatchObject({ code: 'pair-cancelled' });
    expect(real.peers.size).toBe(0);
    expect(settings.get(LINKS_KEY, null)).toBeNull();
    expect(link.links()).toEqual([]);
    await link.stop();
  });

  test('Cancel works at every step, and ends the attempt on the Kindle too', async () => {
    const kindle = makeKindle();
    kindle.confirmsToo = false;
    const net = network(kindle);
    const link = makeLink({ kindle, net });

    // After the number is shown, before the Kindle shows its own.
    await link.pairBegin(showCard(link, kindle, net), { owner: 1 });
    link.pairCancel({ owner: 1 });
    await until(() => kindle.card.attempt.ended === 'cancelled');
    await rejectsCode(link.pairReveal({ owner: 1 }), 'grimoire-pair-none');

    // While waiting for Confirm on the Kindle.
    await link.pairBegin(showCard(link, kindle, net), { owner: 1 });
    await link.pairReveal({ owner: 1 });
    const confirming = link.pairConfirm({ owner: 1 });
    await tick();
    link.pairCancel({ owner: 1 });
    await rejectsCode(confirming, 'cancelled');
    expect(kindle.peers.size).toBe(0);
    expect(link.links()).toEqual([]);

    // Cancel from a page with no attempt, or another page's, changes nothing and never throws.
    expect(link.pairCancel({ owner: 2 })).toEqual({});
    await link.stop();
  });

  test('one attempt per press: another page waits, and three attempts a minute at most', async () => {
    const kindle = makeKindle();
    const net = network(kindle);
    const link = makeLink({ kindle, net });

    await link.pairBegin(showCard(link, kindle, net), { owner: 1 });
    // Another page presses Pair while this attempt runs: refused, with the module's own words.
    const busy = await rejectsCode(link.pairBegin(showCard(link, kindle, net), { owner: 2 }), 'pair-busy');
    expect(errorInfo(busy)).toEqual({ error: 'grimoire-pair-busy', message: 'A pairing is already under way.' });
    // Only the page that pressed Pair moves its attempt on.
    await rejectsCode(link.pairReveal({ owner: 2 }), 'grimoire-pair-none');
    link.pairCancel({ owner: 1 });

    await link.pairBegin(showCard(link, kindle, net), { owner: 1 });
    // The same page pressing Pair again (a reload) ends its earlier attempt first.
    await link.pairBegin(showCard(link, kindle, net), { owner: 1 });
    link.pairCancel({ owner: 1 });
    const begins = net.routes().filter((route) => route === 'pair/begin').length;
    expect(begins).toBe(3);

    const wait = await rejectsCode(link.pairBegin(showCard(link, kindle, net), { owner: 1 }), 'pair-wait');
    expect(errorInfo(wait)).toEqual({ error: 'grimoire-pair-wait', message: 'Too many pairing attempts. Wait a minute, then try again.' });
    expect(net.routes().filter((route) => route === 'pair/begin').length).toBe(3);

    // A minute later the next press is taken.
    kindle.time.ms += 61000;
    await pair(link, kindle, net);
    expect(link.links()).toHaveLength(1);
    await link.stop();
  });

  test('says why an attempt failed, in the module\'s words, and never tries again by itself', async () => {
    const kindle = makeKindle();
    kindle.confirmsToo = false;
    const net = network(kindle);
    const link = makeLink({ kindle, net });

    // The card closed on the Kindle (its user closed it, or it timed out).
    link.noteCard({ kind: 'card', name: kindle.name, host: net.at, port: net.port });
    const closed = await rejectsCode(link.pairBegin(net.at + ':' + net.port, { owner: 1 }), 'no-card');
    expect(closed.message).toBe('Open Pair a computer in Grimoire\'s Settings on the Kindle, then try again.');
    expect(net.routes()).toEqual(['pair/begin']);

    // The Kindle's user pressed Cancel there.
    await link.pairBegin(showCard(link, kindle, net), { owner: 1 });
    await link.pairReveal({ owner: 1 });
    const confirming = link.pairConfirm({ owner: 1 });
    await tick();
    kindle.userCancel();
    const cancelled = await rejectsCode(confirming, 'pair-cancelled');
    expect(errorInfo(cancelled)).toEqual({ error: 'grimoire-pair-cancelled', message: 'Pairing was cancelled on the Kindle.' });
    expect(link.links()).toEqual([]);
    expect(net.routes().filter((route) => route === 'pair/begin').length).toBe(2);
    // The attempt is over: the next step needs the next press.
    await rejectsCode(link.pairConfirm({ owner: 1 }), 'grimoire-pair-none');
    await link.stop();
  });

  test('refuses to pair without a key store, or with one that keeps keys in plain text, and asks the Kindle nothing', async () => {
    const kindle = makeKindle();
    const net = network(kindle);
    const cases = [
      [null, 'grimoire-no-keystore'],
      [fakeSafeStorage({ available: false }), 'grimoire-no-keystore'],
      [fakeSafeStorage({ syncAvailable: false }), 'grimoire-no-keystore'],
      [fakeSafeStorage({ backend: 'basic_text' }), 'grimoire-basic-text']
    ];
    for (const [safeStorage, code] of cases) {
      const link = makeLink({ kindle, net, safeStorage });
      await rejectsCode(link.pairBegin(showCard(link, kindle, net), { owner: 1 }), code);
      await link.stop();
    }
    expect(net.tries).toBe(0);

    // A key store that protects keys pairs.
    const link = makeLink({ kindle, net, safeStorage: fakeSafeStorage({ syncAvailable: true }) });
    await pair(link, kindle, net);
    expect(link.links()).toHaveLength(1);
    await link.stop();
  });

  test('a Kindle on an older or a newer Grimoire is refused with the update text', async () => {
    const kindle = makeKindle();
    const net = network(kindle);
    const link = makeLink({ kindle, net });

    // A 2.4 Kindle answers a version 2 route with plain text.
    net.answer = async () => ({ status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: Buffer.from('not found') });
    const old = await rejectsCode(link.pairBegin(showCard(link, kindle, net), { owner: 1 }), 'old-kindle');
    expect(old.message).toBe(OLD_TEXT);

    // A later Kindle answers with the plain error `version`.
    net.answer = async () => ({ status: 400, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ error: 'version' })) });
    const newer = await rejectsCode(link.pairBegin(showCard(link, kindle, net), { owner: 1 }), 'newer-kindle');
    expect(newer.message).toBe(NEWER_TEXT);
    expect(link.links()).toEqual([]);
    await link.stop();
  });
});

// --- Sessions and reads ------------------------------------------------------

describe('Grimoire link sessions', () => {
  test('reads the listing, covers, pages and folder icons in sealed requests', async () => {
    const kindle = makeKindle();
    kindle.listing = {
      revision: 'r1',
      notebooks: [{ id: 'nb1', name: 'Ideas', folder: 'Art', pageCount: 3, updatedAt: 1765238400 }],
      folders: [{ path: 'Art', icon: 'art' }, { path: '../up' }]
    };
    const net = network(kindle);
    const link = makeLink({ kindle, net });
    const { link: paired } = await pair(link, kindle, net);
    const id = paired.id;

    const manifest = await link.getManifest(id);
    expect(manifest.revision).toBe('r1');
    expect(manifest.notebooks).toEqual([{ id: 'nb1', name: 'Ideas', folder: 'Art', pageCount: 3, updatedAt: 1765238400 }]);
    expect(manifest.folders).toEqual([{ path: 'Art', icon: 'art', picture: '' }]);
    // Opening the shelf asks the Kindle for no page.
    expect(kindle.asked.map((a) => a.route)).toEqual(['library']);
    // A second read inside a minute is the copy in memory.
    await link.getManifest(id);
    expect(kindle.asked.filter((a) => a.route === 'library')).toHaveLength(1);

    const thumb = await link.getThumbnail(id, 'nb1', 'r1');
    expect(thumb.dataUrl).toBe('data:image/png;base64,' + png(4, 4, 300).toString('base64'));
    const page = await link.getPage(id, 'nb1', 2, 'ink');
    expect(page.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(kindle.asked.find((a) => a.route === 'page').head).toMatchObject({ notebook: 'nb1', page: 2, layer: 'ink' });
    const face = await link.getFolderFace(id, 'Art', 'art|');
    expect(face.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    // The same look is not asked again on a re-render.
    await link.getFolderFace(id, 'Art', 'art|');
    expect(kindle.asked.filter((a) => a.route === 'folder-icon')).toHaveLength(1);
    await rejectsCode(link.getFolderFace(id, '../etc', ''), 'grimoire-bad-folder');

    // Every read went sealed, through one session.
    const reads = net.log.filter((req) => /\/(library|cover|page|folder-icon)$/.test(req.path));
    expect(reads).toHaveLength(4);
    for (const req of reads) {
      expect(req.headers['content-type']).toBe('application/octet-stream');
      expect(req.headers['x-link-session']).toBe(reads[0].headers['x-link-session']);
    }
    expect(net.routes().filter((route) => route === 'session/start')).toHaveLength(1);
    expect(link.getStatus().links[0].online).toBe(true);
    // A notebook the Kindle no longer has is told as the Kindle says it.
    const gone = await rejectsCode(link.getPage(id, 'nb9', 1), 'not-found');
    expect(gone.message).toBe('The Kindle does not have that any more.');
    await link.stop();
  });

  test('refuses an image that is not a whole PNG, or whose header names a huge bitmap', async () => {
    const { kindle, link, id } = await setup();
    kindle.picture = () => png(100000, 100000, 300);
    await rejectsCode(link.getThumbnail(id, 'nb1', 'r1'), 'grimoire-bad-image');
    kindle.picture = () => noHeaderPng(300);
    await rejectsCode(link.getFolderFace(id, 'Art', ''), 'grimoire-bad-image');
    await link.stop();
  });

  test('keeps a local copy, private to this user, and reads it while the Kindle is away', async () => {
    const cacheDir = tempDir();
    const settings = memorySettings();
    const store = fakeSafeStorage();
    try {
      const { kindle, net, link, id } = await setup({ settings, safeStorage: store, cacheDir });
      kindle.listing = { ...kindle.listing, folders: [{ path: 'Art', icon: 'art' }] };
      const manifest = await link.getManifest(id, { force: true });
      await link.getThumbnail(id, 'nb1', manifest.revision);
      await link.getPage(id, 'nb1', 1);
      await link.getFolderFace(id, 'Art', 'art|');

      const cache = await link.getCacheStatus(id);
      expect(cache).toMatchObject({ pages: 1, thumbs: 2, saved: true });
      expect(cache.bytes).toBeGreaterThan(0);
      if (process.platform !== 'win32') {
        expect(fs.statSync(path.join(cacheDir, id)).mode & 0o777).toBe(0o700);
        expect(fs.statSync(path.join(cacheDir, id, 'manifest.json')).mode & 0o777).toBe(0o600);
      }
      // A page in the copy for this revision costs the Kindle nothing.
      const asked = kindle.asked.length;
      await link.getPage(id, 'nb1', 1);
      expect(kindle.asked.length).toBe(asked);
      await link.stop();

      // The Kindle is gone: the shelf, its pages and the folder's face still come from the copy.
      net.down = true;
      const away = makeLink({ kindle, net, settings, safeStorage: store, cacheDir });
      expect((await away.getManifest(id)).notebooks.map((nb) => nb.id)).toEqual(['nb1']);
      expect((await away.getPage(id, 'nb1', 1)).dataUrl.startsWith('data:image/png;base64,')).toBe(true);
      expect((await away.getFolderFace(id, 'Art', 'another-icon|')).dataUrl.startsWith('data:image/png;base64,')).toBe(true);
      expect((await away.getThumbnail(id, 'nb1', 'r9')).dataUrl.startsWith('data:image/png;base64,')).toBe(true);
      // A forced read says it is the copy, and why.
      const stale = await away.getManifest(id, { force: true });
      expect(stale).toMatchObject({ stale: true, cached: true, error: 'grimoire-offline' });
      expect(stale.message).toBe('The Kindle did not answer. Check that it is awake and on the same network.');
      await away.stop();

      // A notebook the Kindle re-saved keeps its pages under the older revision: still local.
      const manifestFile = path.join(cacheDir, id, 'manifest.json');
      fs.writeFileSync(manifestFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifestFile, 'utf8')), revision: 'r9' }));
      const moved = makeLink({ kindle, net, settings, safeStorage: store, cacheDir });
      expect((await moved.getManifest(id)).revision).toBe('r9');
      expect((await moved.getPage(id, 'nb1', 1)).dataUrl.startsWith('data:image/png;base64,')).toBe(true);
      // A page that was never copied says so instead of waiting on a Kindle that is gone.
      await rejectsCode(moved.getPage(id, 'nb1', 3), 'grimoire-page-missing');
      await moved.stop();
    } finally {
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test('finds the Kindle at its new address, and saves it', async () => {
    const { kindle, net, link, id } = await setup();
    // A new lease: the Kindle answers somewhere else now.
    net.at = '192.168.1.44';
    net.port = 8766;
    const manifest = await link.getManifest(id, { force: true });
    expect(manifest.revision).toBe('r1');
    expect(link.links()[0]).toMatchObject({ host: '192.168.1.44', port: 8766 });
    expect(link.getStatus().links[0]).toMatchObject({ host: '192.168.1.44', online: true });
    // One find probe, sent by broadcast and to the last address (the Kindle hears it on both).
    expect(new Set(kindle.finds).size).toBe(1);
    const finds = link.datagrams.filter((d) => d.buf.toString('latin1').startsWith('GRIMOIRE-LINK-FIND/2 '));
    expect(finds.map((d) => d.host).sort()).toEqual(['127.0.0.1', KINDLE_HOST]);
    await link.stop();
  });

  test('follows no answer to a find that does not prove the pairing', async () => {
    const { net, link, id } = await setup();
    net.down = true;
    link._sendDatagram = (buf) => {
      const asked = buf.toString('latin1').split(' ')[1];
      expect(asked).toMatch(/^[0-9a-f]{32}$/);
      // Someone else on the network answers, without the find key.
      setImmediate(() => link._onDatagram(Buffer.from('GRIMOIRE-LINK-HERE/2 9999 ' + '0'.repeat(32)), { address: '10.0.0.66', port: 47823 }));
    };
    await rejectsCode(link.getManifest(id, { force: true }), 'offline');
    expect(link.links()[0]).toMatchObject({ host: KINDLE_HOST, port: KINDLE_PORT });
    await link.stop();
  });

  test('shows a Kindle as reachable only while its sealed answers come', async () => {
    const { kindle, net, link, id } = await setup();
    expect(link.getStatus().links[0].online).toBe(true);
    kindle.time.ms += 61000;
    expect(link.getStatus().links[0].online).toBe(false);
    await link.getManifest(id, { force: true });
    expect(link.getStatus().links[0].online).toBe(true);
    // Away: no answer, so not reachable, at once (the shelf shows its copy meanwhile).
    net.down = true;
    expect(await link.getManifest(id, { force: true })).toMatchObject({ stale: true, error: 'grimoire-offline' });
    expect(link.getStatus().links[0].online).toBe(false);
    await link.stop();
  });

  test('a Kindle that does not recognise this computer: says so, and keeps the pairing for the user to decide', async () => {
    const cacheDir = tempDir();
    try {
      const { kindle, net, link, id } = await setup({ cacheDir });
      await link.getManifest(id);
      await link.getPage(id, 'nb1', 1);
      kindle.forget(peerOf(kindle));

      // The shelf keeps its copy, and says why it is the copy.
      const stale = await link.getManifest(id, { force: true });
      expect(stale).toMatchObject({
        stale: true,
        cached: true,
        error: 'grimoire-unknown-peer',
        message: 'The Kindle does not recognise this computer. It may have been forgotten on the Kindle. Pair again to reconnect.'
      });
      // An older copy does not stand in for a page: the reader says what is wrong (and offers Pair again).
      await rejectsCode(link.getPage(id, 'nb1', 2), 'unknown-peer');
      // The error is not authenticated: the pairing stays until the user decides.
      expect(link.links()).toHaveLength(1);
      expect(fs.existsSync(path.join(cacheDir, id, 'manifest.json'))).toBe(true);

      // Pair again replaces the record; the copy stays.
      await pair(link, kindle, net);
      expect(link.links()).toHaveLength(1);
      expect((await link.getManifest(id, { force: true })).revision).toBe('r1');
      await link.stop();
    } finally {
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test('tells Link turned off on the Kindle, and older or newer Grimoire, from the Kindle being away', async () => {
    const { net, link, id } = await setup();
    const answers = [
      [{ status: 403, body: { error: 'off' } }, 'off', 'Link to Napture is off on the Kindle. Turn it on in Grimoire\'s Settings on the Kindle.'],
      [{ status: 400, body: { error: 'version' } }, 'newer-kindle', NEWER_TEXT],
      [{ status: 404, text: 'not found' }, 'old-kindle', OLD_TEXT]
    ];
    for (const [answer, code, text] of answers) {
      link.sessions.clear();
      net.answer = async () => (answer.text
        ? { status: answer.status, headers: { 'content-type': 'text/plain' }, body: Buffer.from(answer.text) }
        : { status: answer.status, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(answer.body)) });
      const err = await rejectsCode(link.getManifest(id, { force: true }), code);
      expect(err.message).toBe(text);
      // None of these is the Kindle being away: no find is sent for them.
      expect(link.datagrams).toEqual([]);
    }
    expect(link.links()).toHaveLength(1);
    await link.stop();
  });
});

// --- Changes -----------------------------------------------------------------

describe('Grimoire link changes', () => {
  test('holds an events request while a page shows the Kindle, and reads the listing again on a change', async () => {
    const changed = [];
    const cacheDir = tempDir();
    const { kindle, link, id } = await setup({ cacheDir, onLibraryChange: (linkId) => changed.push(linkId) });
    try {
      kindle.holdEvents(400);
      await link.getManifest(id);
      // No page shows it yet: nothing is held.
      expect(kindle.asked.filter((a) => a.route === 'events')).toEqual([]);
      // Another Kindle's listing is cached too: a change on this one must not stale it.
      const other = 'f'.repeat(32);
      link.manifests.set(other, { linkId: other, revision: 'other', notebooks: [], folders: [], fetchedAt: kindle.now() });

      expect(link.watch(id, true, 'page-1')).toEqual({ watching: true });
      await until(() => kindle.heldEvents.length === 1);
      kindle.changeLibrary('r2');
      await until(() => changed.length === 1);
      expect(changed).toEqual([id]);
      expect(link.manifests.has(id)).toBe(false);
      expect(link.manifests.has(other)).toBe(true);

      // The next look is a real read even though the shelf did not ask for a forced one (the copy on
      // disk is the old listing).
      expect((await link.getManifest(id)).revision).toBe('r2');
      expect(kindle.asked.filter((a) => a.route === 'library')).toHaveLength(2);

      // The page goes: the loop ends with its held request, and no other is sent.
      link.watch('', false, 'page-1');
      await until(() => !link.loops.has(id), 2000);
      const events = kindle.asked.filter((a) => a.route === 'events').length;
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(kindle.asked.filter((a) => a.route === 'events').length).toBe(events);
      expect(changed).toEqual([id]);
    } finally {
      await link.stop();
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test('watches only a paired Kindle, and one per page', async () => {
    const { kindle, link, id } = await setup();
    try {
      kindle.holdEvents(300);
      expect(link.watch('e'.repeat(32), true, 'page-1')).toEqual({ watching: false });
      expect(link.loops.size).toBe(0);
      link.watch(id, true, 'page-1');
      link.watch(id, true, 'page-2');
      await until(() => kindle.heldEvents.length === 1);
      link.watch('', false, 'page-1');
      // (the other page still shows it)
      expect(link.watchers.get(id)).toEqual(new Set(['page-2']));
      expect(link.loops.size).toBe(1);
    } finally {
      await link.stop();
    }
  });

  test('asks less often while the Kindle is away, and stops with the link', async () => {
    const { net, link, id } = await setup();
    net.down = true;
    const before = net.tries;
    link.watch(id, true, 'page-1');
    await new Promise((resolve) => setTimeout(resolve, 400));
    // Each failure waits for a find, then twice as long as the last pause: a handful in 400 ms.
    const tries = net.tries - before;
    expect(tries).toBeGreaterThan(0);
    expect(tries).toBeLessThan(8);
    await link.stop();
    await until(() => link.loops.size === 0, 2000);
  });
});

// --- PDF -----------------------------------------------------------------------

describe('Grimoire link PDF', () => {
  let dir;
  beforeEach(() => { dir = tempDir(); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('asks the Kindle first, and streams the PDF only after the yes', async () => {
    const { kindle, net, link, id } = await setup();
    const file = writePdf(dir, 'notes.pdf', 100000);
    const states = [];
    const sent = await link.sendPdf(id, file, {
      onState: (state) => {
        states.push(state);
        if (state === 'asking') {
          // Nothing of the PDF has gone while the Kindle asks.
          expect(net.routes()).not.toContain('push/body');
          kindle.answerPush(true);
        }
      }
    });
    expect(sent).toEqual({ name: 'notes.pdf', size: 100000 });
    expect(states).toEqual(['asking', 'sending']);
    expect(kindle.pushes).toHaveLength(1);
    expect(kindle.pushes[0].name).toBe('notes.pdf');
    expect(kindle.pushes[0].data.equals(fs.readFileSync(file))).toBe(true);
    // A sealed read first, then one offer.
    const routes = net.routes();
    expect(routes.indexOf('library')).toBeLessThan(routes.indexOf('push/offer'));
    expect(routes.filter((route) => route === 'push/offer')).toHaveLength(1);
    await link.stop();
  });

  test('a declined PDF says so in the module\'s words, and is never offered again by itself', async () => {
    const { kindle, net, link, id } = await setup();
    const file = writePdf(dir, 'plan.pdf');
    const err = await rejectsCode(link.sendPdf(id, file, { onState: (s) => s === 'asking' && kindle.answerPush(false) }), 'pdf-declined');
    expect(errorInfo(err)).toEqual({ error: 'grimoire-pdf-declined', message: 'The PDF was declined on the Kindle.' });
    expect(net.routes().filter((route) => route === 'push/offer')).toHaveLength(1);
    expect(net.routes()).not.toContain('push/body');
    expect(kindle.pushes).toEqual([]);
    await link.stop();
  });

  test('a Kindle busy with another PDF, and one where nobody answers', async () => {
    const { kindle, net, link, id } = await setup();
    const file = writePdf(dir, 'plan.pdf');
    kindle.push = { sid: 'x', transfer: 'y', name: 'other.pdf', size: 10, state: 'asking', at: kindle.now() };
    const busy = await rejectsCode(link.sendPdf(id, file), 'pdf-busy');
    expect(busy.message).toBe('The Kindle is busy with another PDF. Try again in a moment.');
    kindle.push = null;

    const asked = [];
    const expired = await rejectsCode(link.sendPdf(id, file, { onState: (s) => asked.push(s) }), 'pdf-expired');
    expect(expired.message).toBe('The Kindle did not answer, so the PDF was not sent.');
    expect(asked).toEqual(['asking']);
    // The question is taken down on the Kindle.
    expect(net.routes()).toContain('push/cancel');
    expect(kindle.push.state).toBe('cancelled');
    expect(net.routes().filter((route) => route === 'push/offer')).toHaveLength(2);
    expect(kindle.pushes).toEqual([]);
    await link.stop();
  });

  test('Cancel while the Kindle asks withdraws the offer', async () => {
    const { kindle, net, link, id } = await setup();
    const file = writePdf(dir, 'plan.pdf');
    const controller = new AbortController();
    await rejectsCode(link.sendPdf(id, file, { signal: controller.signal, onState: (s) => s === 'asking' && controller.abort() }), 'pdf-cancelled');
    expect(kindle.push.state).toBe('cancelled');
    expect(net.routes()).not.toContain('push/body');
    await link.stop();
  });

  test('refuses a missing, empty or too large file before asking the Kindle anything', async () => {
    const { net, link, id } = await setup();
    const before = net.log.length;
    await rejectsCode(link.sendPdf(id, path.join(dir, 'nothing.pdf')), 'grimoire-pdf-missing');
    fs.writeFileSync(path.join(dir, 'empty.pdf'), '%PD');
    await rejectsCode(link.sendPdf(id, path.join(dir, 'empty.pdf')), 'grimoire-pdf-empty');
    const big = path.join(dir, 'big.pdf');
    fs.writeFileSync(big, '%PDF-');
    fs.truncateSync(big, 64 * 1024 * 1024 + 1);
    await rejectsCode(link.sendPdf(id, big), 'grimoire-pdf-too-big');
    await rejectsCode(link.sendPdf('e'.repeat(32), writePdf(dir, 'a.pdf')), 'grimoire-not-linked');
    expect(net.log.length).toBe(before);
    await link.stop();
  });

  test('sends nothing when the Kindle is away, and sends to where the Kindle is now', async () => {
    const { kindle, net, link, id } = await setup();
    const file = writePdf(dir, 'plan.pdf');
    net.down = true;
    await rejectsCode(link.sendPdf(id, file), 'offline');
    expect(kindle.push).toBeNull();

    net.down = false;
    net.at = '192.168.1.45';
    const sent = await link.sendPdf(id, file, { onState: (s) => s === 'asking' && kindle.answerPush(true) });
    expect(sent.name).toBe('plan.pdf');
    expect(link.links()[0].host).toBe('192.168.1.45');
    expect(kindle.pushes).toHaveLength(1);
    expect(net.routes().filter((route) => route === 'push/offer')).toHaveLength(1);
    await link.stop();
  });

  test('names the PDF as the Kindle will keep it', () => {
    expect(pdfName('/tmp/Notes 2026.pdf')).toBe('Notes 2026.pdf');
    expect(pdfName('/tmp/a:b*c?.PDF')).toBe('a_b_c_.pdf');
    expect(pdfName('/tmp/.pdf')).toBe('document.pdf');
    expect(Buffer.byteLength(pdfName('/tmp/' + 'é'.repeat(200) + '.pdf'))).toBeLessThanOrEqual(184);
  });
});

// --- Live view -------------------------------------------------------------------

describe('Grimoire link Live view', () => {
  test('waits while the Kindle asks, then gives the Live page with a token for this computer', async () => {
    const { kindle, link, id } = await setup();
    const states = [];
    const page = await link.livePage(id, {
      onState: (state) => {
        states.push(state);
        if (state === 'waiting') kindle.answerLive(true);
      }
    });
    expect(states).toEqual(['waiting', 'starting']);
    expect(page).toEqual({ origin: 'http://' + KINDLE_HOST + ':' + KINDLE_PORT, path: '/live', cookie: { name: 'grimoire_session', value: expect.stringMatching(/^[0-9a-f]{32}$/) } });
    expect(kindle.liveTokenOk(page.cookie.value, '192.168.1.20')).toBe(true);

    // Leaving Live view tells the Kindle at once: its token goes.
    link.stopLive(id);
    await until(() => kindle.live === null);
    expect(kindle.liveTokenOk(page.cookie.value, '192.168.1.20')).toBe(false);
    await link.stop();
  });

  test('declined on the Kindle: says so, and the pairing stays', async () => {
    const { kindle, link, id } = await setup();
    const err = await rejectsCode(link.livePage(id, { onState: (s) => s === 'waiting' && kindle.answerLive(false) }), 'live-declined');
    expect(errorInfo(err)).toEqual({ error: 'grimoire-live-declined', message: 'Live view was declined on the Kindle.' });
    expect(link.links()).toHaveLength(1);
    expect((await link.getManifest(id, { force: true })).revision).toBe('r1');
    await link.stop();
  });

  test('nobody answers on the Kindle: stops asking, and says so', async () => {
    const { kindle, link, id } = await setup();
    const err = await rejectsCode(link.livePage(id), 'live-expired');
    expect(err.message).toBe('Nobody answered on the Kindle. Try again and allow Live view on the Kindle.');
    expect(kindle.live).toBeNull();
    await link.stop();
  });

  test('leaving Live view while the Kindle asks takes the question down', async () => {
    const { kindle, link, id } = await setup();
    const controller = new AbortController();
    const page = await link.livePage(id, { signal: controller.signal, onState: (s) => s === 'waiting' && controller.abort() });
    expect(page).toBeNull();
    expect(kindle.live).toBeNull();
    await link.stop();
  });
});

// --- Forget ------------------------------------------------------------------------

describe('Grimoire link Forget', () => {
  test('asks the Kindle to forget this computer, then deletes the pairing and its copy', async () => {
    const cacheDir = tempDir();
    try {
      const settings = memorySettings();
      const { kindle, link, id } = await setup({ settings, cacheDir });
      await link.getPage(id, 'nb1', 1);
      expect(fs.existsSync(path.join(cacheDir, id))).toBe(true);

      const out = await link.unlink(id);
      expect(out).toEqual({ links: [], reached: true });
      expect(kindle.peers.size).toBe(0);
      expect(settings.get(LINKS_KEY)).toEqual([]);
      await until(() => !fs.existsSync(path.join(cacheDir, id)));
      await link.stop();
    } finally {
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test('deletes the pairing when the Kindle is away too, and says to forget this computer there', async () => {
    const { kindle, net, link, id } = await setup();
    net.down = true;
    const out = await link.unlink(id);
    expect(out).toEqual({ links: [], reached: false });
    expect(link.links()).toEqual([]);
    expect(kindle.peers.size).toBe(1);
    // Tried once: no find for a pairing that is going anyway.
    expect(link.datagrams).toEqual([]);
    await link.stop();
  });
});

// --- Keys and the migration from 2.4 ------------------------------------------------

describe('Grimoire link keys', () => {
  test('are opened again on the next launch from the sealed record alone', async () => {
    const settings = memorySettings();
    const { kindle, net, link, id } = await setup({ settings });
    await link.stop();
    const store = fakeSafeStorage();
    const next = makeLink({ kindle, net, settings, safeStorage: store });
    expect((await next.getManifest(id, { force: true })).revision).toBe('r1');
    expect(store.opened).toBe(1);
    expect(store.sealed).toBe(0);
    await next.stop();
  });

  test('a record sealed again when the key store asks for it', async () => {
    const settings = memorySettings();
    const { kindle, net, link, id } = await setup({ settings });
    await link.stop();
    const before = settings.get(LINKS_KEY)[0].sealed;
    const store = fakeSafeStorage({ reseal: true, store: 'store-1' });
    const next = makeLink({ kindle, net, settings, safeStorage: store });
    await next.getManifest(id, { force: true });
    await until(() => store.sealed === 1);
    await until(() => settings.get(LINKS_KEY)[0].sealed !== before || store.sealed === 1);
    expect(settings.get(LINKS_KEY)).toHaveLength(1);
    expect(settings.get(LINKS_KEY)[0].sealed).toMatch(/^safe:/);
    await next.stop();
  });

  test('a record this computer cannot open asks to pair again, kept until it is replaced', async () => {
    const settings = memorySettings();
    const { kindle, net, link, id } = await setup({ settings });
    await link.stop();

    // The key store was reset since (or the settings came from another computer).
    const next = makeLink({ kindle, net, settings, safeStorage: fakeSafeStorage({ store: 'new' }) });
    await rejectsCode(next.getManifest(id, { force: true }), 'grimoire-key-unreadable');
    expect(next.links()).toHaveLength(1);
    const before = settings.get(LINKS_KEY)[0].sealed;

    await pair(next, kindle, net);
    expect(next.links()).toHaveLength(1);
    expect(settings.get(LINKS_KEY)[0].sealed).not.toBe(before);
    expect((await next.getManifest(id, { force: true })).revision).toBe('r1');
    await next.stop();
  });

  test('a record that is not one is refused, and the Kindle is asked nothing', async () => {
    const settings = memorySettings();
    const store = fakeSafeStorage();
    const { kindle, net, link, id } = await setup({ settings, safeStorage: store });
    await link.stop();
    const sealed = 'safe:' + Buffer.from(await store.encryptStringAsync('not a record')).toString('base64');
    settings.set(LINKS_KEY, settings.get(LINKS_KEY).map((entry) => ({ ...entry, sealed })));
    const before = net.log.length;
    const next = makeLink({ kindle, net, settings, safeStorage: store });
    await rejectsCode(next.getManifest(id, { force: true }), 'grimoire-key-unreadable');
    expect(net.log.length).toBe(before);
    await next.stop();
  });

  test('are kept for a later launch while the key store cannot be reached', async () => {
    const settings = memorySettings();
    const { kindle, net, link, id } = await setup({ settings });
    await link.stop();
    const saved = settings.get(LINKS_KEY);
    const before = net.log.length;

    const locked = makeLink({ kindle, net, settings, safeStorage: fakeSafeStorage({ available: false }) });
    await rejectsCode(locked.getManifest(id, { force: true }), 'grimoire-locked');
    await rejectsCode(locked.pairBegin(showCard(locked, kindle, net), { owner: 1 }), 'grimoire-no-keystore');
    // Nothing was sent, and nothing replaced.
    expect(net.log.length).toBe(before);
    expect(settings.get(LINKS_KEY)).toEqual(saved);
    expect(locked.getStatus().links).toHaveLength(1);
    await locked.stop();

    const back = makeLink({ kindle, net, settings });
    expect((await back.getManifest(id, { force: true })).revision).toBe('r1');
    await back.stop();
  });

  test('of Grimoire 2.4 are deleted on the first start, with its copy, and Kindles paired before pair again', async () => {
    const cacheDir = tempDir();
    try {
      const oldId = 'c'.repeat(16);
      fs.mkdirSync(path.join(cacheDir, oldId), { recursive: true });
      fs.writeFileSync(path.join(cacheDir, oldId, 'manifest.json'), '{}');
      const settings = memorySettings({
        grimoire_device_private_key: 'safe:' + Buffer.from('old device key').toString('base64'),
        grimoire_device_id: 'a'.repeat(16),
        grimoire_device_name: 'Desk',
        grimoire_links: [{ id: oldId, name: 'Study Kindle', key: 'safe:' + Buffer.from('old pairing key').toString('base64'), host: KINDLE_HOST, port: KINDLE_PORT }]
      });
      const kindle = makeKindle();
      const net = network(kindle);
      const link = makeLink({ kindle, net, settings, cacheDir });

      const status = link.getStatus();
      expect(settings.get('grimoire_device_private_key')).toBeNull();
      expect(settings.get('grimoire_links')).toBeNull();
      expect(settings.get(NOTICE_KEY)).toBe(true);
      expect(status).toMatchObject({ repairNotice: true, links: [], deviceName: 'Desk' });
      // The 2.4 id is in no Kindle's pairing any more: a new one, as the transcript needs.
      expect(status.deviceId).toMatch(/^[0-9a-f]{32}$/);
      await until(() => !fs.existsSync(path.join(cacheDir, oldId)));

      await pair(link, kindle, net);
      expect(settings.get(NOTICE_KEY)).toBe(false);
      expect(link.getStatus().repairNotice).toBe(false);
      await link.stop();

      // A settings store with nothing from 2.4 gets no notice.
      const fresh = memorySettings();
      const clean = makeLink({ kindle, net, settings: fresh });
      expect(clean.getStatus().repairNotice).toBe(false);
      expect(fresh.values.has(NOTICE_KEY)).toBe(false);
      expect(fresh.values.has('grimoire_links')).toBe(false);
      await clean.stop();
    } finally {
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test('are sealed in the app: main.js hands the link safeStorage', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../napture/main.js'), 'utf8');
    const setup = source.slice(source.indexOf('new GrimoireLink({'), source.indexOf('new GrimoireLink({') + 600);

    expect(setup).toMatch(/safeStorage: require\('electron'\)\.safeStorage/);
  });
});

// --- The send function --------------------------------------------------------------

function server(handler) {
  const srv = http.createServer(handler);
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv)));
}

function close(srv) {
  if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
  return new Promise((resolve) => srv.close(() => resolve()));
}

describe('Grimoire link send function', () => {
  test('sends exactly the module\'s headers, one request per connection, and streams an iterable body', async () => {
    let seen = null;
    const srv = await server((req, res) => {
      const parts = [];
      req.on('data', (b) => parts.push(b));
      req.on('end', () => {
        seen = { method: req.method, url: req.url, headers: req.headers, raw: req.rawHeaders, body: Buffer.concat(parts) };
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(Buffer.from('answer'));
      });
    });
    try {
      const port = srv.address().port;
      async function* body() {
        yield Buffer.from('hello ');
        yield Buffer.from('kindle');
      }
      const out = await sendRequest({
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/link/v2/library',
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': '12', 'X-Link-Session': 'ab'.repeat(16), 'X-Link-Counter': '1' },
        body: body(),
        timeoutMs: 2000
      });
      expect(out.status).toBe(200);
      expect(out.body.toString()).toBe('answer');
      expect(seen.method).toBe('POST');
      expect(seen.url).toBe('/link/v2/library');
      expect(seen.body.toString()).toBe('hello kindle');
      const names = seen.raw.filter((_, i) => i % 2 === 0).map((name) => name.toLowerCase()).sort();
      expect(names).toEqual(['connection', 'content-length', 'content-type', 'host', 'x-link-counter', 'x-link-session']);
      expect(seen.headers.connection).toBe('close');
      expect(seen.headers.host).toBe('127.0.0.1:' + port);
    } finally {
      await close(srv);
    }
  });

  test('holds no more of an answer than the module allows', async () => {
    const srv = await server((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      const chunk = Buffer.alloc(1024 * 1024, 1);
      let sent = 0;
      const more = () => {
        while (sent <= core.ANSWER_WIRE_MAX) {
          sent += chunk.length;
          if (!res.write(chunk)) return res.once('drain', more);
        }
        res.end();
      };
      more();
    });
    try {
      await expect(sendRequest({
        host: '127.0.0.1', port: srv.address().port, method: 'POST', path: '/link/v2/page',
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': '0' }, body: Buffer.alloc(0), timeoutMs: 10000
      })).rejects.toThrow('answer too large');
    } finally {
      await close(srv);
    }
  });

  test('rejects on the timeout it is given', async () => {
    const srv = await server(() => {}); // never answers
    try {
      const began = Date.now();
      await expect(sendRequest({
        host: '127.0.0.1', port: srv.address().port, method: 'POST', path: '/link/v2/events',
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': '0' }, body: Buffer.alloc(0), timeoutMs: 150
      })).rejects.toMatchObject({ code: 'ETIMEDOUT' });
      expect(Date.now() - began).toBeLessThan(2000);
    } finally {
      await close(srv);
    }
  });

  test('pairs and reads over real http with the Kindle\'s own gate', async () => {
    const kindle = makeKindle();
    const srv = await server((req, res) => {
      const parts = [];
      req.on('data', (b) => parts.push(b));
      req.on('end', async () => {
        const answer = await kindle.handle({ method: req.method, path: req.url, headers: req.headers, body: Buffer.concat(parts), remoteAddress: req.socket.remoteAddress });
        res.writeHead(answer.status, answer.headers);
        res.end(answer.body);
      });
    });
    const net = { at: '127.0.0.1', port: srv.address().port };
    const link = new GrimoireLink({
      settings: memorySettings(),
      safeStorage: fakeSafeStorage(),
      now: kindle.time.now,
      sleep: kindle.time.sleep,
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });
    link._ensureSocket = () => true;
    try {
      const { link: paired } = await pair(link, kindle, net);
      const manifest = await link.getManifest(paired.id, { force: true });
      expect(manifest.notebooks.map((nb) => nb.id)).toEqual(['nb1']);
      expect((await link.getPage(paired.id, 'nb1', 1)).dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    } finally {
      await link.stop();
      await close(srv);
    }
  });
});

// --- Listing data --------------------------------------------------------------------

describe('Grimoire link listing data', () => {
  test('reads folder looks and refuses one with no path', () => {
    expect(normalizeFolder({ path: '/School/Math/', icon: 'school!', picture: 'photo.jpg' }))
      .toEqual({ path: 'School/Math', icon: 'school', picture: 'photo.jpg' });
    expect(normalizeFolder({ path: '   ' })).toBeNull();
    expect(normalizeFolder(null)).toBeNull();
  });

  test('refuses folder paths that climb out of the library', () => {
    expect(normalizeFolder({ path: '../etc' })).toBeNull();
    expect(normalizeFolder({ path: 'Art/../Secrets' })).toBeNull();
    expect(normalizeFolder({ path: 'Art\\..\\Secrets' })).toBeNull();
    // Control bytes have no place in a path (and no folder can hold one).
    expect(normalizeFolder({ path: 'A\u0000B' })).toEqual({ path: 'AB', icon: '', picture: '' });
  });
});
