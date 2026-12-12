const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const {
  verifyUpdateSignature,
  signUpdateBytes,
  signatureUrlFor,
  decodeSignature,
  isUpdateSigningConfigured,
  PINNED_UPDATE_PUBLIC_KEY_PEM,
  UPDATE_UNVERIFIED_MESSAGE
} = require('../../napture/update-signature');
const { downloadUpdateToFile } = require('../../napture/update-download');

const PACKAGE_BYTES = Buffer.from(Array.from({ length: 2048 }, (_, i) => (i * 7) % 251));

function makeKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' })
  };
}

describe('update signature verification', () => {
  const { publicKeyPem, privateKeyPem } = makeKeyPair();
  const other = makeKeyPair();

  function signatureFor(bytes = PACKAGE_BYTES, key = privateKeyPem) {
    return signUpdateBytes(bytes, key);
  }

  test('accepts the exact bytes that were signed', () => {
    const result = verifyUpdateSignature(PACKAGE_BYTES, signatureFor(), publicKeyPem);

    expect(result).toEqual({ ok: true });
  });

  test('accepts a signature that carries surrounding whitespace', () => {
    const signature = `\n  ${signatureFor()}\n`;

    expect(verifyUpdateSignature(PACKAGE_BYTES, signature, publicKeyPem).ok).toBe(true);
  });

  test('rejects a file with one changed byte', () => {
    const tampered = Buffer.from(PACKAGE_BYTES);
    tampered[100] = tampered[100] ^ 0x01;

    const result = verifyUpdateSignature(tampered, signatureFor(), publicKeyPem);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('signature-mismatch');
    expect(result.message).toBe(UPDATE_UNVERIFIED_MESSAGE);
  });

  test('rejects a signature made with another key', () => {
    const result = verifyUpdateSignature(
      PACKAGE_BYTES,
      signatureFor(PACKAGE_BYTES, other.privateKeyPem),
      publicKeyPem
    );

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('signature-mismatch');
  });

  test('rejects a missing signature', () => {
    for (const missing of ['', null, undefined]) {
      const result = verifyUpdateSignature(PACKAGE_BYTES, missing, publicKeyPem);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe('missing-signature');
    }
  });

  test('rejects a truncated or non-base64 signature', () => {
    expect(verifyUpdateSignature(PACKAGE_BYTES, 'not a signature', publicKeyPem).reason).toBe('bad-signature');
    expect(verifyUpdateSignature(PACKAGE_BYTES, Buffer.alloc(10), publicKeyPem).reason).toBe('bad-signature');
  });

  test('fails closed while no key is pinned', () => {
    const result = verifyUpdateSignature(PACKAGE_BYTES, signatureFor(), '');

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('no-pinned-key');
    expect(result.message).toBe(UPDATE_UNVERIFIED_MESSAGE);
  });

  test('ships the pinned maintainer key', () => {
    expect(PINNED_UPDATE_PUBLIC_KEY_PEM).toContain('-----BEGIN PUBLIC KEY-----');
    expect(PINNED_UPDATE_PUBLIC_KEY_PEM).toContain('-----END PUBLIC KEY-----');
    expect(isUpdateSigningConfigured()).toBe(true);
  });

  test('rejects a public key that is not Ed25519', () => {
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = rsa.publicKey.export({ type: 'spki', format: 'pem' });

    const result = verifyUpdateSignature(PACKAGE_BYTES, signatureFor(), pem);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('bad-public-key');
  });

  test('builds the signature asset name from the package URL', () => {
    expect(signatureUrlFor('https://example.test/napture-update.zip'))
      .toBe('https://example.test/napture-update.zip.sig');
    expect(signatureUrlFor('')).toBe('');
  });

  test('drops a query string from the download URL', () => {
    expect(signatureUrlFor('https://github.com/nebuff/Napture/releases/download/v1.0.0/napture-1.0.0-x64-linux.AppImage?download=1'))
      .toBe('https://github.com/nebuff/Napture/releases/download/v1.0.0/napture-1.0.0-x64-linux.AppImage.sig');
    expect(signatureUrlFor('https://example.test/pkg?token=abc#frag'))
      .toBe('https://example.test/pkg.sig');
  });

  test('uses the release asset name when it differs from the URL path', () => {
    expect(signatureUrlFor('https://github.com/o/r/releases/download/v1/old-name.zip', 'napture 1.0.zip'))
      .toBe('https://github.com/o/r/releases/download/v1/napture%201.0.zip.sig');
    expect(signatureUrlFor('https://github.com/o/r/releases/download/v1/old-name.zip', '../escape.zip'))
      .toBe('https://github.com/o/r/releases/download/v1/escape.zip.sig');
  });

  test('decodes only a real 64-byte Ed25519 signature', () => {
    expect(decodeSignature(signatureFor())).toHaveLength(64);
    expect(decodeSignature('')).toBeNull();
    expect(decodeSignature('AAAA')).toBeNull();
  });

  test('accepts a signature read from a .sig file as bytes', () => {
    const fileBytes = Buffer.from(`${signatureFor()}\n`, 'utf8');

    expect(verifyUpdateSignature(PACKAGE_BYTES, fileBytes, publicKeyPem).ok).toBe(true);
  });
});

describe('the downloader refuses a package that does not verify', () => {
  const BODY = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 251));
  let server;
  let baseUrl;
  let tmpDir;
  let dest;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Length': BODY.length, Connection: 'close' });
      res.end(BODY);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    if (server.closeAllConnections) server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-update-verify-'));
    dest = path.join(tmpDir, 'napture-0.27.0-update.zip');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function run(options) {
    return new Promise((resolve, reject) => {
      downloadUpdateToFile(`${baseUrl}/pkg`, dest, resolve, reject, options);
    });
  }

  test('calls done and keeps the file when the verifier passes', async () => {
    const verify = jest.fn(() => ({ ok: true }));

    await run({ verify });

    expect(verify).toHaveBeenCalledWith(dest);
    expect(fs.readFileSync(dest)).toEqual(BODY);
  });

  test('fails, deletes the file and never reports success when the verifier rejects', async () => {
    let resolved = false;
    const done = () => { resolved = true; };

    await new Promise((resolve) => {
      downloadUpdateToFile(
        `${baseUrl}/pkg`,
        dest,
        done,
        (error) => {
          expect(error).toMatchObject({
            code: 'UPDATE_UNVERIFIED',
            reason: 'signature-mismatch',
            message: UPDATE_UNVERIFIED_MESSAGE
          });
          resolve();
        },
        { verify: () => ({ ok: false, reason: 'signature-mismatch' }) }
      );
    });

    expect(resolved).toBe(false);
    expect(fs.existsSync(dest)).toBe(false);
  });

  test('fails when the verifier throws', async () => {
    await expect(run({ verify: () => { throw new Error('signature fetch broke'); } }))
      .rejects.toMatchObject({ code: 'UPDATE_UNVERIFIED' });

    expect(fs.existsSync(dest)).toBe(false);
  });
});
