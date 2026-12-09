const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {
  GrimoireLink,
  MAX_RESPONSE_BYTES,
  ANNOUNCEMENT_PREFIX,
  EVENT_PREFIX,
  parseAnnouncement,
  parseEvent,
  computeSignature,
  deriveSessionKey,
  pairProof,
  normalizeFolder
} = require('../../napture/grimoire-link');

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

function keyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519');
  return {
    privateKey,
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  };
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

// A 1x1 PNG header (magic, IHDR length/type, 1x1, 8 bits, RGBA): enough for the size check.
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0x00, 0x00, 0x00, 0x0d]),
  Buffer.from('IHDR', 'latin1'),
  Buffer.from([0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00])
]);

// A stand-in for Grimoire's link agent: the same key exchange, proof and
// signature check, serving one notebook.
function fakeAgent() {
  const agent = keyPair();
  const agentId = 'c'.repeat(16);
  const state = {
    session: null, key: null, manifests: 0, pages: 0, rejected: 0, sent: null,
    livePageAsked: false, badLivePage: false, starting: 0, stops: 0, refuseSend: null, sends: 0,
    refuseManifest: null, faces: 0, hugeManifest: false, hugeImage: false, asked: [],
    // Grimoire 2.4's refusals: a pairing step refused with its plain-text reason, and the ask on
    // the Kindle before a computer watches ({ waiting: tries answered 503, then: 'allow' | 'refuse' }).
    refuseBegin: null, refuseFinish: null, ask: null, liveTries: [], clock: null
  };

  const server = http.createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    state.asked.push(path);
    const body = await readBody(req);
    const json = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    // Grimoire answers a refusal with a short plain-text reason.
    const text = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(value);
    };

    // Pairing data is in the query, as Grimoire's agent reads it (no body).
    if (path === '/link/pair/begin') {
      if (state.refuseBegin) {
        text(state.refuseBegin.status, state.refuseBegin.text);
        return;
      }
      const url = new URL(req.url, 'http://kindle');
      state.session = 'ab'.repeat(16);
      state.clientPub = url.searchParams.get('pub');
      json(200, { v: 1, session: state.session });
      return;
    }

    if (path === '/link/pair/finish') {
      const url = new URL(req.url, 'http://kindle');
      const code = url.searchParams.get('code');
      const session = url.searchParams.get('session');
      const clientPub = url.searchParams.get('pub');
      if (state.refuseFinish) {
        text(state.refuseFinish.status, state.refuseFinish.text);
        return;
      }
      if (code !== '123456' || session !== state.session) {
        text(403, 'wrong code');
        return;
      }
      state.key = deriveSessionKey(agent.privateKey, clientPub, state.session, code);
      json(200, {
        v: 1,
        id: agentId,
        name: 'Kindle Scribe',
        pub: agent.publicKey,
        proof: pairProof(state.key, state.session)
      });
      return;
    }

    const key = state.key;
    const signature = computeSignature(key, {
      method: req.method,
      path: req.url,
      timestamp: req.headers['x-grimoire-ts'],
      nonce: req.headers['x-grimoire-nonce'],
      body
    });
    if (!key || signature !== req.headers['x-grimoire-sig']) {
      state.rejected += 1;
      json(401, { error: 'unauthorized' });
      return;
    }

    // A computer checks a newly discovered address with a challenge only the pairing key can
    // answer; a spoofed address cannot get past this.
    if (path === '/link/ping') {
      const challenge = new URL(req.url, 'http://kindle').searchParams.get('c') || '';
      const proof = crypto.createHmac('sha256', key).update('grimoire-host-v1:' + challenge).digest('hex');
      json(200, { proof });
      return;
    }

    if (path === '/link/manifest') {
      state.manifests += 1;
      if (state.hugeManifest) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(Buffer.alloc(MAX_RESPONSE_BYTES + 1, 0x20));
        return;
      }
      if (state.refuseManifest) {
        if (state.refuseManifest.text) text(state.refuseManifest.status, state.refuseManifest.text);
        else json(state.refuseManifest.status, { error: 'no' });
        return;
      }
      json(200, {
        v: 1,
        revision: 'rev-7',
        notebooks: [
          { id: 'nb1', name: 'Ideas', folder: '', pageCount: 3, updatedAt: 1700000000 },
          { id: 'nb2', name: 'Sketchbook', folder: 'Art', pageCount: 12, updatedAt: 1700000100 }
        ],
        folders: [
          { path: 'Art', icon: 'art', picture: '' },
          { path: 'Empty', icon: '', picture: '' }
        ]
      });
      return;
    }

    if (path === '/link/notebook/nb1/thumb.png') {
      const header = Buffer.from(PNG);
      if (state.hugeImage) {
        header.writeUInt32BE(100000, 16);
        header.writeUInt32BE(100000, 20);
      }
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(header);
      return;
    }

    if (path.startsWith('/link/folder/') && path.endsWith('/face.png')) {
      state.faces += 1;
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(PNG);
      return;
    }

    if (path.startsWith('/link/notebook/') && path.includes('/page/')) {
      state.pages += 1;
    }

    if (path === '/link/notebook/nb1/page/1.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(PNG);
      return;
    }

    // The computer closing its Live view: the Kindle's streams go at its next tick.
    if (path === '/link/live/stop') {
      state.stops += 1;
      json(200, { ok: true });
      return;
    }

    // Live view: Share's own page, with a session minted for this computer (no code to type on the
    // Kindle), which the view then loads from the Kindle itself.
    if (path === '/link/live/page') {
      state.livePageAsked = true;
      state.liveTries.push(state.clock ? state.clock() : Date.now());
      // The Kindle asks its user each time a computer starts watching: 503 while it asks, then
      // 403 after Not now, or the streams start after Allow.
      if (state.ask) {
        if (state.ask.waiting > 0) {
          state.ask.waiting -= 1;
          text(503, 'waiting for the Kindle');
          return;
        }
        const answer = state.ask.then;
        if (answer !== 'allow') {
          if (answer === 'refuse') state.ask = null;
          if (answer === 'refuse') text(403, 'refused on the Kindle');
          else text(503, 'waiting for the Kindle');
          return;
        }
        state.ask = null;
      }
      if (state.starting > 0) {
        state.starting -= 1;
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        res.end('live view is starting');
        return;
      }
      json(200, state.badLivePage
        ? { path: '/live', name: 'grimoire_session', value: 'not-a-token' }
        : { path: '/live', name: 'grimoire_session', value: 'a'.repeat(32) });
      return;
    }

    if (path === '/link/send') {
      state.sends += 1;
      state.sent = {
        name: req.headers['x-grimoire-name'],
        hash: req.headers['x-grimoire-body-sha256'],
        body
      };
      if (state.refuseSend) {
        // The agent answers a refusal with a short plain-text reason, as Grimoire does.
        const refusal = state.refuseSend;
        if (refusal.once) state.refuseSend = null;
        res.writeHead(refusal.status, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(refusal.text + '\n');
        return;
      }
      json(200, { ok: true });
      return;
    }

    if (path === '/link/unlink') {
      json(200, { ok: true });
      return;
    }

    json(404, { error: 'not found' });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        state,
        agentId,
        publicKey: agent.publicKey,
        port: server.address().port,
        close: () => new Promise((done) => {
          server.close(done);
        })
      });
    });
  });
}

describe('Grimoire link', () => {
  test('reads only well-formed announcements', () => {
    const self = 'a'.repeat(16);
    const announcement = 'GRIMOIRE-LINK/1 ' + JSON.stringify({
      v: 1,
      id: 'b'.repeat(16),
      name: 'Scribe',
      port: 8765,
      pub: 'A'.repeat(60)
    });

    expect(parseAnnouncement(announcement, self)).toMatchObject({
      id: 'b'.repeat(16),
      name: 'Scribe',
      port: 8765
    });

    expect(parseAnnouncement(announcement, 'b'.repeat(16))).toBeNull();
    expect(parseAnnouncement('nope', self)).toBeNull();
    expect(parseAnnouncement('GRIMOIRE-LINK/1 {', self)).toBeNull();
    expect(parseAnnouncement('GRIMOIRE-LINK/1 ' + JSON.stringify({
      id: 'b'.repeat(16), port: 80, pub: 'A'.repeat(60)
    }), self)).toBeNull();
    expect(parseAnnouncement('GRIMOIRE-LINK/1 ' + JSON.stringify({
      id: 'b'.repeat(16), port: 8765, pub: 'not a key'
    }), self)).toBeNull();
  });

  test('reads folder looks and refuses one with no path', () => {
    expect(normalizeFolder({ path: '/School/Math/', icon: 'school!', picture: 'photo.jpg' }))
      .toEqual({ path: 'School/Math', icon: 'school', picture: 'photo.jpg' });
    expect(normalizeFolder({ path: '   ' })).toBeNull();
    expect(normalizeFolder(null)).toBeNull();
  });

  test('reads only signed, well-formed change events', () => {
    const id = 'b'.repeat(16);
    const event = { v: 1, id, boot: '0123456789abcdef', serial: 2, sig: 'a'.repeat(64) };

    expect(parseEvent(EVENT_PREFIX + JSON.stringify(event))).toEqual({
      id, boot: '0123456789abcdef', serial: 2, sig: 'a'.repeat(64)
    });
    // An announcement is not an event, and a broken or unsigned one is no event at all.
    expect(parseEvent(ANNOUNCEMENT_PREFIX + JSON.stringify(event))).toBeNull();
    expect(parseEvent(EVENT_PREFIX + '{')).toBeNull();
    expect(parseEvent(EVENT_PREFIX + JSON.stringify({ ...event, id: 'nope' }))).toBeNull();
    expect(parseEvent(EVENT_PREFIX + JSON.stringify({ ...event, boot: 'nope' }))).toBeNull();
    expect(parseEvent(EVENT_PREFIX + JSON.stringify({ ...event, serial: 0 }))).toBeNull();
    expect(parseEvent(EVENT_PREFIX + JSON.stringify({ ...event, sig: 'nope' }))).toBeNull();
  });

  test('refuses folder paths that climb out of the library', () => {
    expect(normalizeFolder({ path: '../etc' })).toBeNull();
    expect(normalizeFolder({ path: 'Art/../Secrets' })).toBeNull();
    expect(normalizeFolder({ path: 'Art\\..\\Secrets' })).toBeNull();
    // Control bytes have no place in a path (and no folder can hold one).
    expect(normalizeFolder({ path: 'A\u0000B' })).toEqual({ path: 'AB', icon: '', picture: '' });
  });

  test('does not follow an address that cannot prove the pairing key', async () => {
    const agent = await fakeAgent();
    const link = new GrimoireLink({
      settings: memorySettings(),
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });
    const asked = [];
    const spoof = http.createServer((req, res) => {
      asked.push(req.url);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ proof: '0'.repeat(64) }));
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');
      // The paired address is dead, and a spoofed announcement names another host that has the
      // Kindle's public key (announcements carry it) but not its pairing key.
      link.saveLinks(link.links().map((saved) => ({ ...saved, port: 1 })));
      await new Promise((resolve) => spoof.listen(0, '127.0.0.1', resolve));
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: spoof.address().port,
        pub: agent.publicKey
      });

      await expect(link.getManifest(agent.agentId, { force: true })).rejects.toThrow();
      expect(asked.some((path) => path.startsWith('/link/ping'))).toBe(true);
      expect(asked.some((path) => path === '/link/manifest')).toBe(false);
      expect(link.links()[0].port).toBe(1);
    } finally {
      await new Promise((resolve) => spoof.close(resolve));
      await agent.close();
    }
  });

  test('caps an answer that would exhaust memory', async () => {
    const agent = await fakeAgent();
    const link = new GrimoireLink({
      settings: memorySettings(),
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');
      agent.state.hugeManifest = true;
      await expect(link.getManifest(agent.agentId, { force: true }))
        .rejects.toThrow('grimoire-response-too-big');
    } finally {
      await agent.close();
    }
  });

  test('refuses an image whose header names a huge bitmap', async () => {
    const agent = await fakeAgent();
    const link = new GrimoireLink({
      settings: memorySettings(),
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');
      agent.state.hugeImage = true;
      await expect(link.getThumbnail(agent.agentId, 'nb1', 'rev-7'))
        .rejects.toThrow('grimoire-bad-image');
    } finally {
      await agent.close();
    }
  });

  test('refreshes at once on a signed change from the Kindle', async () => {
    const agent = await fakeAgent();
    const changed = [];
    const link = new GrimoireLink({
      settings: memorySettings(),
      discoveryPort: 0,
      broadcastHost: '127.0.0.1',
      onLibraryChange: (linkId) => changed.push(linkId)
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');
      await link.getManifest(agent.agentId);
      expect(link.manifests.has(agent.agentId)).toBe(true);

      const saved = link.links()[0];
      const event = (serial, boot = '0123456789abcdef', key = saved.key) => {
        const sig = crypto.createHmac('sha256', Buffer.from(key, 'base64'))
          .update('grimoire-event-v1:' + saved.id + ':' + boot + ':' + serial)
          .digest('hex');
        return Buffer.from(EVENT_PREFIX + JSON.stringify({
          v: 1, id: saved.id, boot, serial, sig
        }));
      };
      const receive = (datagram) => link._onDatagram(datagram, { address: '127.0.0.1' });

      // A signed change makes the cached listing stale and tells the shelf to read it again.
      receive(event(1));
      expect(changed).toEqual([agent.agentId]);
      expect(link.manifests.has(agent.agentId)).toBe(false);

      // Each event is sent twice; the duplicate is not a second refresh.
      receive(event(1));
      expect(changed).toHaveLength(1);

      receive(event(2));
      expect(changed).toHaveLength(2);
      receive(event(1)); // a replay after something newer
      expect(changed).toHaveLength(2);

      // A new run of the Kindle app starts its counter again; the new boot makes it a new event.
      receive(event(1, 'fedcba9876543210'));
      expect(changed).toHaveLength(3);

      // A datagram not signed with this link's key is ignored.
      receive(event(9, '0123456789abcdef', Buffer.alloc(32, 7).toString('base64')));
      expect(changed).toHaveLength(3);

      // A signed event altered after signing (another serial or boot) is not that event.
      link.manifests.set(agent.agentId, { manifest: { revision: 'kept' } });
      const signed = JSON.parse(event(4).toString().slice(EVENT_PREFIX.length));
      receive(Buffer.from(EVENT_PREFIX + JSON.stringify({ ...signed, serial: 5 })));
      receive(Buffer.from(EVENT_PREFIX + JSON.stringify({ ...signed, boot: 'fedcba9876543210' })));
      expect(changed).toHaveLength(3);

      // A well-formed event for a Kindle that is not paired here, or a truncated one, is nothing
      // to act on: neither stales the listing.
      receive(Buffer.from(EVENT_PREFIX + JSON.stringify({
        v: 1, id: 'e'.repeat(16), boot: '0123456789abcdef', serial: 1, sig: 'a'.repeat(64)
      })));
      receive(Buffer.from(EVENT_PREFIX + '{"v":1}'));
      expect(changed).toHaveLength(3);
      expect(link.manifests.has(agent.agentId)).toBe(true);
    } finally {
      await agent.close();
    }
  });

  test('makes the shelf read the changed Kindle again, leaving the others alone', async () => {
    const agent = await fakeAgent();
    const changed = [];
    const link = new GrimoireLink({
      settings: memorySettings(),
      discoveryPort: 0,
      broadcastHost: '127.0.0.1',
      onLibraryChange: (linkId) => changed.push(linkId)
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');
      await link.getManifest(agent.agentId);
      const before = agent.state.manifests;

      // Another Kindle's listing is cached too: an event for this one must not stale it.
      const other = 'f'.repeat(16);
      link.manifests.set(other, { manifest: { revision: 'other' } });

      const saved = link.links()[0];
      const boot = '0123456789abcdef';
      const sig = crypto.createHmac('sha256', Buffer.from(saved.key, 'base64'))
        .update('grimoire-event-v1:' + saved.id + ':' + boot + ':1')
        .digest('hex');
      link._onDatagram(Buffer.from(EVENT_PREFIX + JSON.stringify({
        v: 1, id: saved.id, boot, serial: 1, sig
      })), { address: '127.0.0.1' });

      expect(changed).toEqual([agent.agentId]);
      expect(link.manifests.has(agent.agentId)).toBe(false);
      expect(link.manifests.has(other)).toBe(true);

      // The next look is a real read even though the shelf did not ask for a forced one.
      await link.getManifest(agent.agentId);
      expect(agent.state.manifests).toBe(before + 1);
    } finally {
      await agent.close();
    }
  });

  test('pairs with a code and reads signed notebook data', async () => {
    const agent = await fakeAgent();
    const link = new GrimoireLink({
      settings: memorySettings(),
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });

      await link.beginPairing(agent.agentId);
      const { link: paired } = await link.finishPairing('123456');

      expect(paired).toMatchObject({ id: agent.agentId, name: 'Kindle Scribe' });
      expect(link.getStatus().links).toHaveLength(1);
      expect(link.getStatus().links[0]).not.toHaveProperty('key');

      const manifest = await link.getManifest(agent.agentId);
      expect(manifest.revision).toBe('rev-7');
      expect(manifest.notebooks.map((nb) => nb.id)).toEqual(['nb1', 'nb2']);
      expect(manifest.notebooks[0]).toMatchObject({ name: 'Ideas', pageCount: 3 });
      expect(manifest.folders).toEqual([
        { path: 'Art', icon: 'art', picture: '' },
        { path: 'Empty', icon: '', picture: '' }
      ]);

      const face = await link.getFolderFace(agent.agentId, 'Art', 'art|');
      expect(face.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
      expect(agent.state.faces).toBe(1);
      // The same look is not asked again on a re-render.
      await link.getFolderFace(agent.agentId, 'Art', 'art|');
      expect(agent.state.faces).toBe(1);

      // A second read inside the TTL is served from the cache.
      await link.getManifest(agent.agentId);
      expect(agent.state.manifests).toBe(1);

      const thumb = await link.getThumbnail(agent.agentId, 'nb1', 'rev-7');
      expect(thumb.dataUrl.startsWith('data:image/png;base64,')).toBe(true);

      await link.unlink(agent.agentId);
      expect(link.getStatus().links).toHaveLength(0);
    } finally {
      await agent.close();
    }
  });

  test('keeps a local copy and sends a PDF', async () => {
    const agent = await fakeAgent();
    const settings = memorySettings();
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-grimoire-'));
    const link = new GrimoireLink({
      settings,
      cacheDir,
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');

      const manifest = await link.getManifest(agent.agentId);
      expect(manifest.notebooks).toHaveLength(2);

      // Opening the shelf does not start a render storm: the Kindle is asked for no page.
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(agent.state.pages).toBe(0);

      await link.getThumbnail(agent.agentId, 'nb1', manifest.revision);
      await link.getPage(agent.agentId, 'nb1', 1);
      await link.getFolderFace(agent.agentId, 'Art', 'art|');

      const cache = await link.getCacheStatus(agent.agentId);
      expect(cache.pages).toBeGreaterThanOrEqual(1);
      expect(cache.bytes).toBeGreaterThan(0);

      // Grimoire 2.4 serves no still picture of the screen (only Live view shows it), and the link
      // no longer asks for one.
      expect(link.getScreen).toBeUndefined();
      expect(agent.state.asked).not.toContain('/link/screen.png');

      const file = path.join(cacheDir, 'notes.pdf');
      fs.writeFileSync(file, Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 7)]));
      const sent = await link.sendPdf(agent.agentId, file);
      expect(sent).toMatchObject({ name: 'notes.pdf' });
      expect(agent.state.sent.name).toBe('notes.pdf');
      expect(agent.state.sent.body.slice(0, 5).toString()).toBe('%PDF-');
      expect(agent.state.sent.hash).toBe(crypto.createHash('sha256').update(agent.state.sent.body).digest('hex'));

      await agent.close();

      // The Kindle is gone: the shelf, its pages and the folder's face still come from the local copy.
      const offline = new GrimoireLink({ settings, cacheDir, discoveryPort: 0, broadcastHost: '127.0.0.1' });
      const offlineFace = await offline.getFolderFace(agent.agentId, 'Art', 'another-icon|');
      expect(offlineFace.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
      const cachedManifest = await offline.getManifest(agent.agentId);
      expect(cachedManifest.notebooks.map((nb) => nb.id)).toEqual(['nb1', 'nb2']);
      const page = await offline.getPage(agent.agentId, 'nb1', 1);
      expect(page.dataUrl.startsWith('data:image/png;base64,')).toBe(true);

      // A notebook the Kindle re-saved keeps its pages under the older revision: still local.
      const manifestFile = path.join(cacheDir, agent.agentId, 'manifest.json');
      const saved = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
      fs.writeFileSync(manifestFile, JSON.stringify({ ...saved, revision: 'rev-9' }));
      const moved = new GrimoireLink({ settings, cacheDir, discoveryPort: 0, broadcastHost: '127.0.0.1' });
      expect((await moved.getManifest(agent.agentId)).revision).toBe('rev-9');
      const older = await moved.getPage(agent.agentId, 'nb1', 1);
      expect(older.dataUrl.startsWith('data:image/png;base64,')).toBe(true);

      // A page that was never copied says so instead of waiting on a Kindle that is gone.
      await expect(moved.getPage(agent.agentId, 'nb2', 11)).rejects.toThrow('grimoire-page-missing');
    } finally {
      await agent.close().catch(() => {});
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test("tells why the Kindle refused a PDF", async () => {
    const agent = await fakeAgent();
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-grimoire-'));
    const link = new GrimoireLink({
      settings: memorySettings(),
      cacheDir,
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');

      const file = path.join(cacheDir, 'plan.pdf');
      fs.writeFileSync(file, Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 3)]));

      // Every refusal the agent can give has its own answer: "not reachable" for all of them hid
      // which one it was.
      const refusals = [
        [{ status: 403, text: 'Link to Napture is off.' }, 'grimoire-link-off'],
        [{ status: 409, text: 'another PDF is being sent' }, 'grimoire-pdf-busy'],
        [{ status: 507, text: 'no room' }, 'grimoire-pdf-no-room'],
        [{ status: 408, text: 'too slow' }, 'grimoire-pdf-slow'],
        [{ status: 413, text: 'too big' }, 'grimoire-pdf-too-big'],
        [{ status: 415, text: 'not a PDF' }, 'grimoire-pdf-invalid'],
        [{ status: 500, text: 'could not keep it' }, 'grimoire-http-500']
      ];
      for (const [refusal, code] of refusals) {
        agent.state.refuseSend = refusal;
        await expect(link.sendPdf(agent.agentId, file)).rejects.toThrow(code);
      }
    } finally {
      await agent.close();
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test('tries once more when the Kindle drops an upload it called too slow', async () => {
    const agent = await fakeAgent();
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-grimoire-'));
    const link = new GrimoireLink({
      settings: memorySettings(),
      cacheDir,
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');

      const file = path.join(cacheDir, 'plan.pdf');
      fs.writeFileSync(file, Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 3)]));

      // A stalled Wi-Fi link of half a minute: the Kindle keeps nothing, so the same PDF is sent again.
      agent.state.refuseSend = { status: 408, text: 'too slow', once: true };
      const sent = await link.sendPdf(agent.agentId, file);
      expect(sent).toMatchObject({ name: 'plan.pdf' });
      expect(agent.state.sends).toBe(2);
      expect(agent.state.sent.body.length).toBe(fs.statSync(file).size);
    } finally {
      await agent.close();
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test('asks the Kindle before it sends a PDF, and sends nothing when it is away', async () => {
    const agent = await fakeAgent();
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-grimoire-'));
    const link = new GrimoireLink({
      settings: memorySettings(),
      cacheDir,
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');

      const file = path.join(cacheDir, 'plan.pdf');
      fs.writeFileSync(file, Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 3)]));

      // A Kindle that is asleep (or still starting its link) answers nothing a PDF could go to.
      agent.state.refuseManifest = { status: 503 };
      await expect(link.sendPdf(agent.agentId, file)).rejects.toThrow('grimoire-pdf-offline');
      expect(agent.state.sends).toBe(0);
    } finally {
      await agent.close();
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test('shows a Kindle as connected only while it is still announcing', () => {
    let clock = 1000;
    const id = 'd'.repeat(16);
    const link = new GrimoireLink({
      settings: memorySettings(),
      now: () => clock,
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });
    link.identity(); // (before the link: a fresh identity forgets pairings made with another)
    link.saveLinks([{
      id, name: 'Kindle Scribe', key: Buffer.alloc(32, 1).toString('base64'),
      pub: '', host: '127.0.0.1', port: 8799, pairedAt: null
    }]);

    link.noteDevice({ id, name: 'Kindle Scribe', host: '127.0.0.1', port: 8799 });
    expect(link.getStatus().links[0].online).toBe(true);

    // It went to sleep: no announcement for longer than one lives, so the dot goes out with it.
    clock += 16000;
    expect(link.getStatus().links[0].online).toBe(false);

    clock += 1000;
    link.noteDevice({ id, name: 'Kindle Scribe', host: '127.0.0.1', port: 8799 });
    expect(link.getStatus().links[0].online).toBe(true);
  });

  test('sends a PDF to where the Kindle is now', async () => {
    const agent = await fakeAgent();
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-grimoire-'));
    const link = new GrimoireLink({
      settings: memorySettings(),
      cacheDir,
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');

      // The address the pairing kept is dead (a new lease); the Kindle is announcing where it is.
      link.saveLinks(link.links().map((saved) => ({ ...saved, port: 1 })));

      const file = path.join(cacheDir, 'plan.pdf');
      fs.writeFileSync(file, Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 3)]));

      const sent = await link.sendPdf(agent.agentId, file);
      expect(sent).toMatchObject({ name: 'plan.pdf' });
      expect(agent.state.sent.body.length).toBe(fs.statSync(file).size);
      expect(link.links()[0].port).toBe(agent.port);
    } finally {
      await agent.close();
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test("opens the Kindle's own Live view page", async () => {
    const agent = await fakeAgent();
    const link = new GrimoireLink({
      settings: memorySettings(),
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');

      // The page a browser opens at /live, with the session that lets this computer have it: the
      // view loads it from the Kindle itself, so the page draws, scrolls and controls itself as it
      // does in a browser, and nothing is re-drawn here. The first ask turns the Kindle's streams
      // on and is answered 503, so it is asked again until the streams are on.
      agent.state.starting = 1;
      const page = await link.livePage(agent.agentId);
      expect(page.origin).toBe('http://127.0.0.1:' + agent.port);
      expect(page.path).toBe('/live');
      expect(page.cookie).toEqual({ name: 'grimoire_session', value: 'a'.repeat(32) });
      expect(agent.state.livePageAsked).toBe(true);

      // Leaving Live view tells the Kindle at once, so its streams stop instead of waiting out
      // the idle time it keeps for a viewer that has gone.
      link.stopLive(agent.agentId);
      await new Promise((resolve) => setTimeout(resolve, 250));
      expect(agent.state.stops).toBe(1);

      // An answer that is not a path, a cookie name and a token is refused: nothing is loaded from
      // a broken or hostile agent's answer.
      agent.state.badLivePage = true;
      await expect(link.livePage(agent.agentId)).rejects.toThrow('grimoire-bad-live-page');
    } finally {
      await agent.close();
    }
  });

  test('rejects a code the Kindle did not show', async () => {
    const agent = await fakeAgent();
    const link = new GrimoireLink({
      settings: memorySettings(),
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await expect(link.finishPairing('000000')).rejects.toThrow('grimoire-pair-refused');
      expect(link.getStatus().links).toHaveLength(0);
    } finally {
      await agent.close();
    }
  });

  test('a tampered pairing key is refused', async () => {
    const agent = await fakeAgent();
    const settings = memorySettings();
    const link = new GrimoireLink({
      settings,
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');

      const links = settings.get('grimoire_links');
      links[0].key = Buffer.alloc(32, 7).toString('base64');
      settings.set('grimoire_links', links);

      // The Kindle answers 401, which is its way of saying it does not know this computer: the
      // shelf then offers to pair again.
      await expect(link.getManifest(agent.agentId, { force: true })).rejects.toThrow('grimoire-unpaired');
      expect(agent.state.rejected).toBeGreaterThan(0);
    } finally {
      await agent.close();
    }
  });
});

// --- What Grimoire 2.4 answers ----------------------------------------------

async function pairedLink(agent, options = {}) {
  const link = new GrimoireLink({
    settings: memorySettings(),
    discoveryPort: 0,
    broadcastHost: '127.0.0.1',
    ...options
  });
  link.noteDevice({
    id: agent.agentId,
    name: 'Kindle Scribe',
    host: '127.0.0.1',
    port: agent.port,
    pub: agent.publicKey
  });
  await link.beginPairing(agent.agentId);
  await link.finishPairing('123456');
  return link;
}

describe('Grimoire 2.4 replies', () => {
  test('says why the Kindle refused to pair, and asks it once per attempt', async () => {
    const agent = await fakeAgent();
    const link = new GrimoireLink({
      settings: memorySettings(),
      discoveryPort: 0,
      broadcastHost: '127.0.0.1'
    });
    const asked = (route) => agent.state.asked.filter((path) => path === route).length;

    try {
      link.noteDevice({
        id: agent.agentId,
        name: 'Kindle Scribe',
        host: '127.0.0.1',
        port: agent.port,
        pub: agent.publicKey
      });

      // The pairing card is not open on the Kindle: said so, and not asked again by itself.
      agent.state.refuseBegin = { status: 403, text: 'Open the pairing card on the Kindle first.' };
      await expect(link.beginPairing(agent.agentId)).rejects.toThrow('grimoire-pair-no-card');
      agent.state.refuseBegin = { status: 403, text: 'Link to Napture is off.' };
      await expect(link.beginPairing(agent.agentId)).rejects.toThrow('grimoire-link-off');
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(asked('/link/pair/begin')).toBe(2);

      // The card is open: a wrong code keeps the attempt, for the code to be typed again.
      agent.state.refuseBegin = null;
      await link.beginPairing(agent.agentId);
      await expect(link.finishPairing('000000')).rejects.toThrow('grimoire-pair-refused');
      expect(link.pending).not.toBeNull();

      // Five wrong codes end the card and lock pairing: the attempt is over, and the next one
      // starts from Link again (nothing is sent with the old session).
      agent.state.refuseFinish = { status: 403, text: 'Too many wrong codes. Try again in 30 seconds.' };
      await expect(link.finishPairing('111111')).rejects.toThrow('grimoire-pair-locked');
      await expect(link.finishPairing('123456')).rejects.toThrow('grimoire-no-pending');
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(asked('/link/pair/finish')).toBe(2);
      expect(link.getStatus().links).toHaveLength(0);

      agent.state.refuseFinish = null;
      await link.beginPairing(agent.agentId);
      await link.finishPairing('123456');
      expect(link.getStatus().links).toHaveLength(1);
    } finally {
      await agent.close();
    }
  });

  test('tells a switched-off link from a Kindle that no longer knows this computer', async () => {
    const agent = await fakeAgent();
    try {
      const link = await pairedLink(agent);

      agent.state.refuseManifest = { status: 403, text: 'Link to Napture is off.' };
      await expect(link.getManifest(agent.agentId, { force: true })).rejects.toThrow('grimoire-link-off');

      // Pairings made with earlier test builds are dropped by the Kindle, which then answers 401.
      agent.state.refuseManifest = { status: 401, text: 'unauthorized' };
      await expect(link.getManifest(agent.agentId, { force: true })).rejects.toThrow('grimoire-unpaired');
      // (the pairing stays here until a new one replaces it)
      expect(link.links()).toHaveLength(1);
    } finally {
      await agent.close();
    }
  });

  test('waits while the Kindle asks, then opens Live view after Allow', async () => {
    const agent = await fakeAgent();
    try {
      const link = await pairedLink(agent, { sleep: async () => {} });
      agent.state.ask = { waiting: 3, then: 'allow' };
      agent.state.starting = 1;
      const states = [];

      const page = await link.livePage(agent.agentId, { onState: (state) => states.push(state) });

      expect(page.cookie).toEqual({ name: 'grimoire_session', value: 'a'.repeat(32) });
      // Asked while the Kindle asked its user, then while the streams started, then the page.
      expect(states).toEqual(['waiting', 'starting']);
      expect(agent.state.liveTries).toHaveLength(5);
    } finally {
      await agent.close();
    }
  });

  test('says Live view was declined on the Kindle and keeps the pairing', async () => {
    const agent = await fakeAgent();
    try {
      const link = await pairedLink(agent, { sleep: async () => {} });
      agent.state.ask = { waiting: 1, then: 'refuse' };

      await expect(link.livePage(agent.agentId)).rejects.toThrow('grimoire-live-refused');
      // Not asked again after Not now, and still paired: the shelf reads on as before.
      expect(agent.state.liveTries).toHaveLength(2);
      expect(link.links()).toHaveLength(1);
      const manifest = await link.getManifest(agent.agentId, { force: true });
      expect(manifest.notebooks).toHaveLength(2);
    } finally {
      await agent.close();
    }
  });

  test("stops asking before the Kindle's own wait for an answer runs out", async () => {
    const agent = await fakeAgent();
    try {
      let clock = 5000000;
      const link = await pairedLink(agent, { now: () => clock, sleep: async (ms) => { clock += ms; } });
      agent.state.clock = () => clock;
      agent.state.ask = { waiting: Infinity, then: null };

      await expect(link.livePage(agent.agentId)).rejects.toThrow('grimoire-live-timeout');

      // The Kindle drops an unanswered ask 20 s after the first try, and a try after that would put
      // a new question up: the asking goes on about once a second and ends short of it.
      const tries = agent.state.liveTries;
      const last = Math.max(...tries) - tries[0];
      expect(tries.length).toBeGreaterThan(10);
      expect(last).toBeLessThan(19000);
      expect(last).toBeGreaterThanOrEqual(17000);
      for (let i = 1; i < tries.length; i++) expect(tries[i] - tries[i - 1]).toBeGreaterThanOrEqual(1000);
    } finally {
      await agent.close();
    }
  });

  test('stops asking once Live view is left', async () => {
    const agent = await fakeAgent();
    try {
      const link = await pairedLink(agent, { sleep: async () => {} });
      agent.state.ask = { waiting: Infinity, then: null };

      const page = await link.livePage(agent.agentId, { cancelled: () => agent.state.liveTries.length >= 2 });

      expect(page).toBeNull();
      expect(agent.state.liveTries).toHaveLength(2);
    } finally {
      await agent.close();
    }
  });

  test('tells a PDF still waiting on the Kindle and a dropped pairing apart', async () => {
    const agent = await fakeAgent();
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-grimoire-'));
    try {
      const link = await pairedLink(agent, { cacheDir, sleep: async () => {} });
      const file = path.join(cacheDir, 'plan.pdf');
      fs.writeFileSync(file, Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 3)]));

      // One PDF of each computer waits for the Kindle's answer at a time: a second one is refused,
      // and nothing new is kept (it is tried once more, as a busy Kindle's is, and no more).
      agent.state.refuseSend = { status: 409, text: 'another PDF is waiting on the Kindle' };
      await expect(link.sendPdf(agent.agentId, file)).rejects.toThrow('grimoire-pdf-busy');
      expect(agent.state.sends).toBe(2);

      agent.state.refuseSend = { status: 401, text: 'unauthorized' };
      await expect(link.sendPdf(agent.agentId, file)).rejects.toThrow('grimoire-unpaired');
      expect(agent.state.sends).toBe(3);
    } finally {
      await agent.close();
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});

// --- Keys sealed with the OS's key store ------------------------------------

// safeStorage, stood in: `store` names the OS key store that sealed a value, and only the same store
// opens it again.
function fakeSafeStorage({ available = true, store = 'store-1' } = {}) {
  const fake = {
    sealed: 0,
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (text) => {
      fake.sealed += 1;
      return Buffer.from(store + ':' + Buffer.from(text, 'utf8').toString('hex'));
    },
    decryptStringAsync: async (buffer) => {
      const value = Buffer.from(buffer).toString('utf8');
      if (!value.startsWith(store + ':')) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.');
      return { shouldReEncrypt: false, result: Buffer.from(value.slice(store.length + 1), 'hex').toString('utf8') };
    }
  };
  return fake;
}

function storedKeys(settings) {
  return [settings.get('grimoire_device_private_key')].concat(settings.get('grimoire_links', []).map((link) => link.key));
}

describe('Grimoire link keys', () => {
  test('are sealed with the OS key store, and opened again on the next launch', async () => {
    const agent = await fakeAgent();
    try {
      const settings = memorySettings();
      await pairedLink(agent, { settings, safeStorage: fakeSafeStorage() });

      const keys = storedKeys(settings);
      expect(keys).toHaveLength(2);
      for (const key of keys) expect(key).toMatch(/^safe:[A-Za-z0-9+/]+=*$/);

      const next = new GrimoireLink({ settings, safeStorage: fakeSafeStorage(), discoveryPort: 0, broadcastHost: '127.0.0.1' });
      const manifest = await next.getManifest(agent.agentId, { force: true });
      expect(manifest.notebooks).toHaveLength(2);
      expect(storedKeys(settings)).toEqual(keys);
    } finally {
      await agent.close();
    }
  });

  test('stored in the clear by an earlier version are sealed, and the pairing kept', async () => {
    const agent = await fakeAgent();
    try {
      const settings = memorySettings();
      await pairedLink(agent, { settings });
      const [deviceKey, linkKey] = storedKeys(settings);
      expect(deviceKey).not.toMatch(/^safe:/);
      const id = settings.get('grimoire_device_id');

      const store = fakeSafeStorage();
      const next = new GrimoireLink({ settings, safeStorage: store, discoveryPort: 0, broadcastHost: '127.0.0.1' });
      await next.unlock();

      const sealed = storedKeys(settings);
      expect(sealed).toHaveLength(2);
      for (const key of sealed) expect(key).toMatch(/^safe:/);
      expect(sealed.join(' ')).not.toContain(deviceKey);
      expect(sealed.join(' ')).not.toContain(linkKey);
      expect(store.sealed).toBe(2);
      expect(settings.get('grimoire_device_id')).toBe(id);
      const manifest = await next.getManifest(agent.agentId, { force: true });
      expect(manifest.notebooks).toHaveLength(2);
    } finally {
      await agent.close();
    }
  });

  test('stay in the clear where the OS has no key store', async () => {
    const agent = await fakeAgent();
    try {
      const settings = memorySettings();
      const store = fakeSafeStorage({ available: false });
      const link = await pairedLink(agent, { settings, safeStorage: store });

      for (const key of storedKeys(settings)) expect(key).not.toMatch(/^safe:/);
      expect(store.sealed).toBe(0);
      const manifest = await link.getManifest(agent.agentId, { force: true });
      expect(manifest.notebooks).toHaveLength(2);
    } finally {
      await agent.close();
    }
  });

  test('that this computer cannot open are replaced, and the Kindle is paired again', async () => {
    const agent = await fakeAgent();
    try {
      const settings = memorySettings();
      await pairedLink(agent, { settings, safeStorage: fakeSafeStorage({ store: 'old' }) });
      const [oldKey] = storedKeys(settings);
      const id = settings.get('grimoire_device_id');

      // The key store was reset since (or the keys came from another computer): what it sealed is gone.
      const next = new GrimoireLink({ settings, safeStorage: fakeSafeStorage({ store: 'new' }), discoveryPort: 0, broadcastHost: '127.0.0.1' });
      await next.unlock();

      expect(next.getStatus().links).toEqual([]);
      expect(settings.get('grimoire_device_private_key')).toMatch(/^safe:/);
      expect(settings.get('grimoire_device_private_key')).not.toBe(oldKey);
      expect(settings.get('grimoire_device_id')).toBe(id);
      next.noteDevice({ id: agent.agentId, name: 'Kindle Scribe', host: '127.0.0.1', port: agent.port, pub: agent.publicKey });
      await next.beginPairing(agent.agentId);
      await next.finishPairing('123456');
      const manifest = await next.getManifest(agent.agentId, { force: true });
      expect(manifest.notebooks).toHaveLength(2);
    } finally {
      await agent.close();
    }
  });

  test('are kept for a later launch while the key store cannot be reached', async () => {
    const agent = await fakeAgent();
    try {
      const settings = memorySettings();
      await pairedLink(agent, { settings, safeStorage: fakeSafeStorage() });
      const keys = storedKeys(settings);
      const asked = agent.state.asked.length;

      const locked = new GrimoireLink({ settings, safeStorage: fakeSafeStorage({ available: false }), discoveryPort: 0, broadcastHost: '127.0.0.1' });
      await expect(locked.getManifest(agent.agentId, { force: true })).rejects.toThrow('grimoire-locked');
      locked.noteDevice({ id: agent.agentId, name: 'Kindle Scribe', host: '127.0.0.1', port: agent.port, pub: agent.publicKey });
      await expect(locked.beginPairing(agent.agentId)).rejects.toThrow('grimoire-locked');
      // Nothing was sent, and nothing replaced: the pairing works again once the store is back.
      expect(agent.state.asked.length).toBe(asked);
      expect(storedKeys(settings)).toEqual(keys);
      expect(locked.getStatus().links).toHaveLength(1);

      const back = new GrimoireLink({ settings, safeStorage: fakeSafeStorage(), discoveryPort: 0, broadcastHost: '127.0.0.1' });
      const manifest = await back.getManifest(agent.agentId, { force: true });
      expect(manifest.notebooks).toHaveLength(2);
    } finally {
      await agent.close();
    }
  });

  test('that cannot be opened here prove no change from the Kindle', async () => {
    const agent = await fakeAgent();
    try {
      const settings = memorySettings();
      await pairedLink(agent, { settings, safeStorage: fakeSafeStorage({ store: 'old' }) });
      // A pairing whose key the key store no longer opens (the device key opens, so it is kept).
      const sealedDevice = await fakeSafeStorage({ store: 'new' }).encryptStringAsync(
        Buffer.from(await fakeSafeStorage({ store: 'old' }).decryptStringAsync(
          Buffer.from(settings.get('grimoire_device_private_key').slice(5), 'base64')).then((out) => out.result))
      );
      settings.set('grimoire_device_private_key', 'safe:' + Buffer.from(sealedDevice).toString('base64'));
      const changed = [];
      const next = new GrimoireLink({
        settings,
        safeStorage: fakeSafeStorage({ store: 'new' }),
        discoveryPort: 0,
        broadcastHost: '127.0.0.1',
        onLibraryChange: (linkId) => changed.push(linkId)
      });
      await next.unlock();
      expect(next.links()).toHaveLength(1);

      // Signed with an empty key, which is all an unopened key would give.
      const saved = next.links()[0];
      const boot = '0123456789abcdef';
      const sig = crypto.createHmac('sha256', Buffer.alloc(0)).update('grimoire-event-v1:' + saved.id + ':' + boot + ':1').digest('hex');
      next._onDatagram(Buffer.from(EVENT_PREFIX + JSON.stringify({ v: 1, id: saved.id, boot, serial: 1, sig })), { address: '127.0.0.1' });
      expect(changed).toEqual([]);
    } finally {
      await agent.close();
    }
  });

  test('are sealed in the app: main.js hands the link safeStorage', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../napture/main.js'), 'utf8');
    const setup = source.slice(source.indexOf('new GrimoireLink({'), source.indexOf('new GrimoireLink({') + 600);

    expect(setup).toMatch(/safeStorage: require\('electron'\)\.safeStorage/);
  });
});
