const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {
  GrimoireLink,
  parseAnnouncement,
  computeSignature,
  deriveSessionKey,
  pairProof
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

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);

// A stand-in for Grimoire's link agent: the same key exchange, proof and
// signature check, serving one notebook.
function fakeAgent() {
  const agent = keyPair();
  const agentId = 'c'.repeat(16);
  const state = {
    session: null, key: null, manifests: 0, pages: 0, rejected: 0, sent: null,
    livePageAsked: false, badLivePage: false, starting: 0, stops: 0, refuseSend: null, sends: 0,
    refuseManifest: null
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

    if (path === '/link/manifest') {
      state.manifests += 1;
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
        ]
      });
      return;
    }

    if (path === '/link/notebook/nb1/thumb.png') {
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

      // The Kindle is gone: the shelf and its pages still come from the local copy.
      const offline = new GrimoireLink({ settings, cacheDir, discoveryPort: 0, broadcastHost: '127.0.0.1' });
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
