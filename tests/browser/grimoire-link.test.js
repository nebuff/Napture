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
    refuseManifest: null, faces: 0, hugeManifest: false, hugeImage: false
  };

  const server = http.createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    const body = await readBody(req);
    const json = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };

    // Pairing data is in the query, as Grimoire's agent reads it (no body).
    if (path === '/link/pair/begin') {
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
      if (code !== '123456' || session !== state.session) {
        json(403, { error: 'wrong' });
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
        json(state.refuseManifest.status, { error: 'no' });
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

    if (path === '/link/screen.png') {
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

  test('keeps a local copy, sends a PDF and mirrors the screen', async () => {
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

      const screen = await link.getScreen(agent.agentId);
      expect(screen.dataUrl.startsWith('data:image/png;base64,')).toBe(true);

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

      await expect(link.getManifest(agent.agentId, { force: true })).rejects.toThrow('grimoire-rejected');
      expect(agent.state.rejected).toBeGreaterThan(0);
    } finally {
      await agent.close();
    }
  });
});
