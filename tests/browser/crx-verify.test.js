const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const AdmZip = require('adm-zip');

jest.mock('https', () => ({ get: jest.fn() }));
jest.mock('electron', () => {
  const makeSession = () => ({
    extensions: {
      loadExtension: jest.fn(),
      removeExtension: jest.fn(),
      getAllExtensions: jest.fn(() => []),
      getExtension: jest.fn(() => null)
    }
  });
  const partitions = new Map();
  return {
    app: { getPath: jest.fn((name) => (name === 'userData' ? mockUserDataPath : '')) },
    session: {
      defaultSession: makeSession(),
      fromPartition: jest.fn((name) => {
        if (!partitions.has(name)) partitions.set(name, makeSession());
        return partitions.get(name);
      })
    }
  };
});

const crxVerify = require('../../napture/crx-verify');
const { verifyCrx3Signature, extensionIdFromPublicKey, EXTENSION_UNVERIFIED_MESSAGE } = crxVerify;

let mockUserDataPath = path.join(os.tmpdir(), 'napture-crx-test-' + process.pid);

function varint(value) {
  const bytes = [];
  let rest = value;
  do {
    let byte = rest & 0x7f;
    rest = Math.floor(rest / 128);
    if (rest) byte |= 0x80;
    bytes.push(byte);
  } while (rest);
  return Buffer.from(bytes);
}

function lengthDelimited(fieldNumber, payload) {
  return Buffer.concat([varint((fieldNumber << 3) | 2), varint(payload.length), payload]);
}

function u32(value) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value, 0);
  return buffer;
}

function makeKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { publicKey: publicKey.export({ type: 'spki', format: 'der' }), privateKey };
}

function crxIdBytes(publicKey) {
  return crypto.createHash('sha256').update(publicKey).digest().slice(0, 16);
}

function makeZip(files = { 'manifest.json': JSON.stringify({ name: 'Test Extension', version: '1.0.0' }) }) {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(files)) {
    zip.addFile(name, Buffer.from(content));
  }
  return zip.toBuffer();
}

function signatureData(signedHeader, zip) {
  return Buffer.concat([
    Buffer.from('CRX3 SignedData'),
    Buffer.from([0]),
    u32(signedHeader.length),
    signedHeader,
    zip
  ]);
}

function buildCrx(options = {}) {
  const keyPair = options.keyPair || makeKeyPair();
  const zip = options.zip || makeZip();
  const declaredId = options.declaredId || crxIdBytes(keyPair.publicKey);
  const signedHeader = lengthDelimited(1, declaredId);
  const signer = options.signatureKey || keyPair;
  const signature = crypto.sign('sha256', signatureData(signedHeader, zip), signer.privateKey);

  const proofParts = [lengthDelimited(1, keyPair.publicKey)];
  if (options.includeSignature !== false) proofParts.push(lengthDelimited(2, signature));
  const proof = Buffer.concat(proofParts);

  const headerParts = [];
  if (options.includeProof !== false) headerParts.push(lengthDelimited(3, proof));
  if (options.includeSignedHeader !== false) headerParts.push(lengthDelimited(10000, signedHeader));
  const header = Buffer.concat(headerParts);

  return Buffer.concat([Buffer.from('Cr24'), u32(3), u32(header.length), header, zip]);
}

function serveCrx(crx) {
  require('https').get.mockImplementation((url, requestOptions, callback) => {
    const request = new EventEmitter();
    request.destroy = jest.fn();
    const response = new EventEmitter();
    response.statusCode = 200;
    response.headers = {};
    response.resume = jest.fn();
    process.nextTick(() => {
      callback(response);
      process.nextTick(() => {
        response.emit('data', crx);
        response.emit('end');
      });
    });
    return request;
  });
}

describe('CRX3 signature verification', () => {
  it('accepts a package whose signature matches its declared key', () => {
    const keyPair = makeKeyPair();
    const crx = buildCrx({ keyPair });
    const expectedId = extensionIdFromPublicKey(keyPair.publicKey);

    const result = verifyCrx3Signature(crx, expectedId);

    expect(result.ok).toBe(true);
    expect(result.crxId).toBe(expectedId);
    expect(result.publicKey.equals(keyPair.publicKey)).toBe(true);
  });

  it('rejects a package with one changed byte', () => {
    const keyPair = makeKeyPair();
    const crx = buildCrx({ keyPair });
    crx[crx.length - 1] ^= 0xff;

    const result = verifyCrx3Signature(crx, extensionIdFromPublicKey(keyPair.publicKey));

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('bad-signature');
  });

  it('rejects a signature made by a different key than the one in the header', () => {
    const declared = makeKeyPair();
    const signer = makeKeyPair();
    const crx = buildCrx({ keyPair: declared, signatureKey: signer });

    const result = verifyCrx3Signature(crx, extensionIdFromPublicKey(declared.publicKey));

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('bad-signature');
  });

  it('rejects a package whose proof key does not hash to the requested ID', () => {
    const declared = makeKeyPair();
    const other = makeKeyPair();
    const crx = buildCrx({ keyPair: declared });

    const result = verifyCrx3Signature(crx, extensionIdFromPublicKey(other.publicKey));

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('id-mismatch');
  });

  it('rejects a package with no proof at all', () => {
    const crx = buildCrx({ includeProof: false });

    const result = verifyCrx3Signature(crx);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('missing-proof');
  });

  it('rejects a proof that carries no signature', () => {
    const crx = buildCrx({ includeSignature: false });

    const result = verifyCrx3Signature(crx);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('missing-proof');
  });

  it('rejects a package with no signed header data', () => {
    const crx = buildCrx({ includeSignedHeader: false });

    const result = verifyCrx3Signature(crx);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('missing-signed-header');
  });

  it('rejects CRX2 and files that are not CRX packages', () => {
    const crx2 = Buffer.concat([Buffer.from('Cr24'), u32(2), u32(0), u32(0), Buffer.from('zip')]);

    expect(verifyCrx3Signature(crx2).reason).toBe('not-crx3');
    expect(verifyCrx3Signature(Buffer.from('<html>not found</html>')).reason).toBe('not-crx3');
  });

  it('rejects a truncated header instead of reading past the buffer', () => {
    const header = Buffer.concat([Buffer.from('Cr24'), u32(3), u32(1024), Buffer.from('short')]);

    expect(verifyCrx3Signature(header).reason).toBe('not-crx3');
  });
});

describe('extension install verifies the CRX3 signature', () => {
  let extensions;
  let loadExtension;

  beforeEach(() => {
    mockUserDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-crx-'));
    jest.resetModules();
    require('https').get.mockReset();
    const electron = require('electron');
    loadExtension = electron.session.defaultSession.extensions.loadExtension;
    extensions = require('../../napture/extensions');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(mockUserDataPath, { recursive: true, force: true });
  });

  function mockLoadedExtension(id, manifest) {
    loadExtension.mockResolvedValue({
      id,
      name: manifest.name,
      version: manifest.version,
      manifest
    });
  }

  it('extracts and loads a correctly signed extension', async () => {
    const keyPair = makeKeyPair();
    const id = extensionIdFromPublicKey(keyPair.publicKey);
    const manifest = { name: 'Signed Extension', version: '1.0.0' };
    const crx = buildCrx({ keyPair, zip: makeZip({ 'manifest.json': JSON.stringify(manifest) }) });
    serveCrx(crx);
    mockLoadedExtension(id, manifest);

    const descriptor = await extensions.installFromStore(id);

    expect(descriptor).toMatchObject({ id, name: 'Signed Extension' });
    expect(loadExtension).toHaveBeenCalledTimes(1);
    const installedManifest = JSON.parse(
      fs.readFileSync(path.join(mockUserDataPath, 'extensions', id, 'manifest.json'), 'utf8')
    );
    expect(installedManifest.key).toBe(keyPair.publicKey.toString('base64'));
  });

  it('refuses a package with a changed byte and never loads or extracts it', async () => {
    const keyPair = makeKeyPair();
    const id = extensionIdFromPublicKey(keyPair.publicKey);
    const crx = buildCrx({ keyPair });
    crx[crx.length - 1] ^= 0xff;
    serveCrx(crx);

    await expect(extensions.installFromStore(id)).rejects.toThrow(EXTENSION_UNVERIFIED_MESSAGE);

    expect(loadExtension).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(mockUserDataPath, 'extensions', id))).toBe(false);
    expect(extensions.list()).toEqual([]);
  });

  it('refuses a package signed by a key that is not the store key', async () => {
    const storeKey = makeKeyPair();
    const attackerKey = makeKeyPair();
    const id = extensionIdFromPublicKey(storeKey.publicKey);
    // The header names the store key, but the signature belongs to another key.
    const crx = buildCrx({ keyPair: storeKey, signatureKey: attackerKey });
    serveCrx(crx);

    await expect(extensions.installFromStore(id)).rejects.toThrow(EXTENSION_UNVERIFIED_MESSAGE);

    expect(loadExtension).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(mockUserDataPath, 'extensions', id))).toBe(false);
  });
});
