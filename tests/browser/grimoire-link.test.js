const crypto = require('crypto');
const http = require('http');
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
  const state = { session: null, key: null, manifests: 0, rejected: 0 };

  const server = http.createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    const body = await readBody(req);
    const json = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };

    if (path === '/link/pair/begin') {
      const request = JSON.parse(body.toString('utf8'));
      state.session = 'ab'.repeat(16);
      state.clientPub = request.pub;
      json(200, { v: 1, session: state.session });
      return;
    }

    if (path === '/link/pair/finish') {
      const request = JSON.parse(body.toString('utf8'));
      if (request.code !== '123456' || request.session !== state.session) {
        json(403, { error: 'wrong' });
        return;
      }
      state.key = deriveSessionKey(agent.privateKey, request.pub, state.session, request.code);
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
        close: () => new Promise((done) => server.close(done))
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
