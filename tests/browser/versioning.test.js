const fs = require('fs');
const os = require('os');
const path = require('path');
const versioning = require('../../napture/versioning');

const tempRoots = [];

function makeRoot(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-versioning-'));
  tempRoots.push(root);
  for (const [relative, content] of Object.entries(files)) {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    if (Buffer.isBuffer(content)) fs.writeFileSync(full, content);
    else fs.writeFileSync(full, content, 'utf8');
  }
  return root;
}

function pngHeader(width = 1, height = 1) {
  const buffer = Buffer.alloc(33);
  versioning.PNG_SIGNATURE.copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'ascii');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  buffer[24] = 8;
  buffer[25] = 6;
  return buffer;
}

afterEach(() => {
  while (tempRoots.length) {
    fs.rmSync(tempRoots.pop(), { recursive: true, force: true });
  }
});

describe('VERSIONING release names and icons', () => {
  test('looks up the exact version directory and formats the display name', () => {
    const root = makeRoot({
      'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: 'Tomoya Okazaki' }),
      'VERSIONING/1.0.0/icon.png': pngHeader()
    });

    const info = versioning.getVersionInfo('1.0.0', { root });

    expect(info.found).toBe(true);
    expect(info.directory).toBe('1.0.0');
    expect(info.name).toBe('Tomoya Okazaki');
    expect(info.displayName).toBe('Napture 1.0.0 "Tomoya Okazaki"');
    expect(info.hasName).toBe(true);
    expect(info.hasIcon).toBe(true);
    expect(info.iconDataUrl.startsWith('data:image/png;base64,')).toBe(true);
  });

  test('falls back without a directory and never fuzzy matches', () => {
    const root = makeRoot({
      'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: 'Tomoya Okazaki' }),
      'VERSIONING/1.0.0/icon.png': pngHeader(),
      'VERSIONING/1.0.0-beta/name.json': JSON.stringify({ NAME: 'Beta only' })
    });

    expect(versioning.getVersionInfo('0.28.0', { root })).toMatchObject({
      found: false,
      name: '',
      displayName: 'Napture 0.28.0',
      hasName: false,
      hasIcon: false,
      iconDataUrl: ''
    });
    expect(versioning.getVersionInfo('1.0', { root }).found).toBe(false);
    expect(versioning.getVersionInfo('v1.0.0', { root }).found).toBe(false);
    expect(versioning.getVersionInfo('../1.0.0', { root }).found).toBe(false);
    expect(versioning.getVersionInfo('1.0.0-beta', { root }).name).toBe('Beta only');
  });

  test('inherits the 1.0.0 name and icon for 1.0.1 and 1.1.0', () => {
    const root = makeRoot({
      'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: 'Tomoya Okazaki' }),
      'VERSIONING/1.0.0/icon.png': pngHeader()
    });

    for (const version of ['1.0.1', '1.1.0', '1.0.0-beta']) {
      const info = versioning.getVersionInfo(version, { root });
      expect(info).toMatchObject({
        found: true,
        directory: '1.0.0',
        name: 'Tomoya Okazaki',
        displayName: `Napture ${version} "Tomoya Okazaki"`,
        hasName: true,
        hasIcon: true
      });
      expect(info.iconDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    }
  });

  test('a later 1.x folder takes over only from its own version', () => {
    const root = makeRoot({
      'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: 'Tomoya Okazaki' }),
      'VERSIONING/1.2.0/name.json': JSON.stringify({ NAME: 'New Character' }),
      'VERSIONING/2.0.0/name.json': JSON.stringify({ NAME: 'Next Major' })
    });

    expect(versioning.getVersionInfo('1.0.0', { root })).toMatchObject({
      directory: '1.0.0',
      name: 'Tomoya Okazaki'
    });
    expect(versioning.getVersionInfo('1.1.9', { root })).toMatchObject({
      directory: '1.0.0',
      name: 'Tomoya Okazaki',
      displayName: 'Napture 1.1.9 "Tomoya Okazaki"'
    });
    expect(versioning.getVersionInfo('1.2.0', { root })).toMatchObject({
      directory: '1.2.0',
      name: 'New Character',
      displayName: 'Napture 1.2.0 "New Character"'
    });
    expect(versioning.getVersionInfo('1.2.1', { root })).toMatchObject({
      directory: '1.2.0',
      name: 'New Character',
      displayName: 'Napture 1.2.1 "New Character"'
    });
  });

  test('0.x stays plain and never uses another major or a higher folder', () => {
    const root = makeRoot({
      'VERSIONING/1.2.0/name.json': JSON.stringify({ NAME: 'New Character' }),
      'VERSIONING/2.0.0/name.json': JSON.stringify({ NAME: 'Next Major' })
    });

    expect(versioning.getVersionInfo('1.1.0', { root })).toMatchObject({
      found: false,
      name: '',
      displayName: 'Napture 1.1.0',
      hasName: false,
      hasIcon: false
    });
    for (const version of ['0.28.0', '0.99.99']) {
      expect(versioning.getVersionInfo(version, { root })).toMatchObject({
        found: false,
        name: '',
        displayName: `Napture ${version}`,
        hasName: false,
        hasIcon: false
      });
    }
    expect(versioning.getVersionInfo('1.2.1', { root })).toMatchObject({
      directory: '1.2.0',
      name: 'New Character'
    });
  });

  test('keeps the name when the icon is missing or invalid', () => {
    const missingIcon = makeRoot({
      'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: 'Tomoya Okazaki' })
    });
    const textIcon = makeRoot({
      'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: 'Tomoya Okazaki' }),
      'VERSIONING/1.0.0/icon.png': 'not a png'
    });
    const corruptPng = makeRoot({
      'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: 'Tomoya Okazaki' }),
      'VERSIONING/1.0.0/icon.png': Buffer.concat([versioning.PNG_SIGNATURE, Buffer.from('garbage')])
    });
    const zeroSize = pngHeader(0, 0);

    for (const root of [missingIcon, textIcon, corruptPng]) {
      const info = versioning.getVersionInfo('1.0.0', { root });
      expect(info.hasName).toBe(true);
      expect(info.name).toBe('Tomoya Okazaki');
      expect(info.hasIcon).toBe(false);
      expect(info.iconDataUrl).toBe('');
    }
    expect(versioning.isValidPng(zeroSize)).toBe(false);
  });

  test('shows only the plain version when name.json is missing, empty, or has no NAME', () => {
    const cases = [
      { 'VERSIONING/1.0.0/icon.png': pngHeader() },
      { 'VERSIONING/1.0.0/name.json': '', 'VERSIONING/1.0.0/icon.png': pngHeader() },
      { 'VERSIONING/1.0.0/name.json': '{"NAME":"   "}', 'VERSIONING/1.0.0/icon.png': pngHeader() },
      { 'VERSIONING/1.0.0/name.json': '{"NAME":42}', 'VERSIONING/1.0.0/icon.png': pngHeader() },
      { 'VERSIONING/1.0.0/name.json': '{bad json', 'VERSIONING/1.0.0/icon.png': pngHeader() }
    ];

    for (const files of cases) {
      const root = makeRoot(files);
      const info = versioning.getVersionInfo('1.0.0', { root });
      expect(info.found).toBe(true);
      expect(info.hasName).toBe(false);
      expect(info.name).toBe('');
      expect(info.displayName).toBe('Napture 1.0.0');
      // The version icon still belongs to the folder and can replace the logo.
      expect(info.hasIcon).toBe(true);
    }
  });

  test('escapes a release name as untrusted display text', () => {
    const evil = '<img src=x onerror="alert(1)"> & \' <script>alert(2)</script>';
    const root = makeRoot({
      'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: evil })
    });

    const info = versioning.getVersionInfo('1.0.0', { root });
    expect(info.displayName).toBe(`Napture 1.0.0 "${evil}"`);

    const escaped = versioning.escapeHtmlText(info.displayName);
    expect(escaped).not.toContain('<img');
    expect(escaped).not.toContain('<script');
    expect(escaped).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(escaped).toContain('&amp; &#39; &lt;script&gt;alert(2)&lt;/script&gt;');
  });

  test('accepts the shipped 1.0.0 name and PNG icon', () => {
    const root = path.resolve(__dirname, '..', '..');
    const info = versioning.getVersionInfo('1.0.0', { root });
    const nameFile = JSON.parse(fs.readFileSync(path.join(root, 'VERSIONING', '1.0.0', 'name.json'), 'utf8'));

    expect(nameFile).toEqual({ NAME: 'Tomoya Okazaki' });
    expect(info).toMatchObject({
      found: true,
      name: 'Tomoya Okazaki',
      displayName: 'Napture 1.0.0 "Tomoya Okazaki"',
      hasIcon: true
    });

    const bytes = fs.readFileSync(path.join(root, 'VERSIONING', '1.0.0', 'icon.png'));
    expect(versioning.isValidPng(bytes)).toBe(true);
    // The shipped icon is a valid PNG (RGB or RGBA colour type).
    expect([2, 6]).toContain(bytes[25]);
  });

  test('ships VERSIONING in packaged builds and update bundles', () => {
    const root = path.resolve(__dirname, '..', '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const buildScript = fs.readFileSync(path.join(root, 'scripts', 'build-update-packages.js'), 'utf8');

    expect(pkg.build.files).toContain('VERSIONING/**/*');
    expect(buildScript).toContain("addFolder('VERSIONING')");
  });
});
