const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { downloadUpdateToFile } = require('../../napture/update-download');
const {
  signUpdateBytes,
  verifyUpdateSignature,
  signatureUrlFor,
  UPDATE_UNVERIFIED_MESSAGE
} = require('../../napture/update-signature');

const ASSET_PATH = '/napture-1.0.0-x64-linux.AppImage';
const ASSET_BYTES = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 13) % 251));

function makeKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' })
  };
}

// Serves the package and, on request, its signature asset. `signature` is null
// for a release that never uploaded one.
function startReleaseServer({ bytes = ASSET_BYTES, signature = null }) {
  const requested = [];
  const server = http.createServer((req, res) => {
    requested.push(req.url);
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === ASSET_PATH) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.length });
      res.end(bytes);
      return;
    }
    if (pathname === ASSET_PATH + '.sig' && signature) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(signature);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        requested,
        close: () => new Promise((done) => server.close(done))
      });
    });
  });
}

function fetchSignature(url) {
  return new Promise((resolve) => {
    http.get(url, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve('');
        return;
      }
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve(text));
    }).on('error', () => resolve(''));
  });
}

// Mirrors napture/main/updater.js: fetch the .sig named after the download URL,
// then check the bytes that landed on disk.
async function verifierFor(downloadUrl, publicKeyPem) {
  const signatureText = await fetchSignature(signatureUrlFor(downloadUrl));
  return (filePath) => verifyUpdateSignature(fs.readFileSync(filePath), signatureText, publicKeyPem);
}

function runDownload(url, destPath, options) {
  return new Promise((resolve) => {
    downloadUpdateToFile(
      url,
      destPath,
      () => resolve({ ok: true }),
      (err) => resolve({ ok: false, err }),
      options
    );
  });
}

describe('signed update path end to end', () => {
  let tempDir;
  const keyPair = makeKeyPair();
  const otherKeyPair = makeKeyPair();

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-update-e2e-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('an old build with no verifier still downloads and installs the new asset', async () => {
    // A Napture from before the signing change passes no verify option at all.
    const server = await startReleaseServer({ signature: null });
    try {
      const destPath = path.join(tempDir, 'update.AppImage');
      const result = await runDownload(server.baseUrl + ASSET_PATH, destPath, {});

      expect(result.ok).toBe(true);
      expect(fs.readFileSync(destPath)).toEqual(ASSET_BYTES);
      expect(server.requested).toEqual([ASSET_PATH]);
    } finally {
      await server.close();
    }
  });

  test('a signed build accepts a package with a matching .sig', async () => {
    const signature = signUpdateBytes(ASSET_BYTES, keyPair.privateKeyPem);
    const server = await startReleaseServer({ signature });
    try {
      const url = server.baseUrl + ASSET_PATH;
      const destPath = path.join(tempDir, 'update.AppImage');
      const result = await runDownload(url, destPath, { verify: await verifierFor(url, keyPair.publicKeyPem) });

      expect(result.ok).toBe(true);
      expect(fs.existsSync(destPath)).toBe(true);
      // The signature comes from the release asset, named after the download.
      expect(server.requested).toContain(ASSET_PATH + '.sig');
    } finally {
      await server.close();
    }
  });

  test('a release with no .sig is refused and the file is deleted', async () => {
    const server = await startReleaseServer({ signature: null });
    try {
      const url = server.baseUrl + ASSET_PATH;
      const destPath = path.join(tempDir, 'update.AppImage');
      const result = await runDownload(url, destPath, { verify: await verifierFor(url, keyPair.publicKeyPem) });

      expect(result.ok).toBe(false);
      expect(result.err.message).toBe(UPDATE_UNVERIFIED_MESSAGE);
      expect(result.err.code).toBe('UPDATE_UNVERIFIED');
      expect(result.err.reason).toBe('missing-signature');
      expect(fs.existsSync(destPath)).toBe(false);
    } finally {
      await server.close();
    }
  });

  test('a package signed by another key is refused and deleted', async () => {
    const signature = signUpdateBytes(ASSET_BYTES, otherKeyPair.privateKeyPem);
    const server = await startReleaseServer({ signature });
    try {
      const url = server.baseUrl + ASSET_PATH;
      const destPath = path.join(tempDir, 'update.AppImage');
      const result = await runDownload(url, destPath, { verify: await verifierFor(url, keyPair.publicKeyPem) });

      expect(result.ok).toBe(false);
      expect(result.err.reason).toBe('signature-mismatch');
      expect(fs.existsSync(destPath)).toBe(false);
    } finally {
      await server.close();
    }
  });

  test('one changed byte in the package is refused and deleted', async () => {
    const signature = signUpdateBytes(ASSET_BYTES, keyPair.privateKeyPem);
    const tampered = Buffer.from(ASSET_BYTES);
    tampered[100] = tampered[100] ^ 0x01;
    const server = await startReleaseServer({ bytes: tampered, signature });
    try {
      const url = server.baseUrl + ASSET_PATH;
      const destPath = path.join(tempDir, 'update.AppImage');
      const result = await runDownload(url, destPath, { verify: await verifierFor(url, keyPair.publicKeyPem) });

      expect(result.ok).toBe(false);
      expect(result.err.reason).toBe('signature-mismatch');
      expect(fs.existsSync(destPath)).toBe(false);
    } finally {
      await server.close();
    }
  });

  test('the signature URL drops a query string on the download URL', async () => {
    const signature = signUpdateBytes(ASSET_BYTES, keyPair.privateKeyPem);
    const server = await startReleaseServer({ signature });
    try {
      const url = server.baseUrl + ASSET_PATH + '?download=1';
      const destPath = path.join(tempDir, 'update.AppImage');
      const result = await runDownload(url, destPath, { verify: await verifierFor(url, keyPair.publicKeyPem) });

      expect(result.ok).toBe(true);
      expect(server.requested).toContain(ASSET_PATH + '.sig');
    } finally {
      await server.close();
    }
  });
});
