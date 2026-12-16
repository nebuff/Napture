const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function makeReleaseRepo({ version, channel = 'stable', tag = `v${version}`, files = {} }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-release-title-'));
  fs.mkdirSync(path.join(root, 'scripts', 'publish'), { recursive: true });
  fs.copyFileSync(
    path.join(REPO_ROOT, 'scripts', 'publish', 'lib.sh'),
    path.join(root, 'scripts', 'publish', 'lib.sh')
  );
  fs.mkdirSync(path.join(root, 'napture'), { recursive: true });
  fs.copyFileSync(
    path.join(REPO_ROOT, 'napture', 'versioning.js'),
    path.join(root, 'napture', 'versioning.js')
  );
  fs.writeFileSync(
    path.join(root, 'scripts', 'publish', 'state.json'),
    JSON.stringify({ version, channel, tag }, null, 2) + '\n'
  );
  for (const [relative, content] of Object.entries(files)) {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return root;
}

function releaseTitle(root) {
  return execFileSync(
    'bash',
    ['-c', 'source scripts/publish/lib.sh; load_release; printf "%s" "$RELEASE_TITLE"'],
    { cwd: root, encoding: 'utf8', stdio: 'pipe' }
  );
}

describe('release workflow title', () => {
  test('uses the VERSIONING name for a matching version', () => {
    const root = makeReleaseRepo({
      version: '1.0.0',
      files: { 'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: 'Tomoya Okazaki' }) }
    });
    try {
      expect(releaseTitle(root)).toBe('Napture 1.0.0 "Tomoya Okazaki"');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('uses the 1.0.0 name for 1.0.1 and 1.1.0', () => {
    for (const version of ['1.0.1', '1.1.0', '1.0.0-beta']) {
      const root = makeReleaseRepo({
        version,
        files: { 'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: 'Tomoya Okazaki' }) }
      });
      try {
        expect(releaseTitle(root)).toBe(`Napture ${version} "Tomoya Okazaki"`);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  });

  test('lets a later 1.x folder take over only from its own version', () => {
    const files = {
      'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: 'Tomoya Okazaki' }),
      'VERSIONING/1.2.0/name.json': JSON.stringify({ NAME: 'New Character' })
    };
    for (const [version, expected] of [
      ['1.1.0', 'Napture 1.1.0 "Tomoya Okazaki"'],
      ['1.2.0', 'Napture 1.2.0 "New Character"'],
      ['1.2.1', 'Napture 1.2.1 "New Character"']
    ]) {
      const root = makeReleaseRepo({ version, files });
      try {
        expect(releaseTitle(root)).toBe(expected);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  });

  test('keeps 0.x plain and never uses a higher folder', () => {
    const zero = makeReleaseRepo({
      version: '0.28.0',
      files: { 'VERSIONING/1.0.0/name.json': JSON.stringify({ NAME: 'Tomoya Okazaki' }) }
    });
    const lower = makeReleaseRepo({
      version: '1.1.0',
      files: { 'VERSIONING/1.2.0/name.json': JSON.stringify({ NAME: 'New Character' }) }
    });
    try {
      expect(releaseTitle(zero)).toBe('Napture 0.28.0');
      expect(releaseTitle(lower)).toBe('Napture 1.1.0');
    } finally {
      fs.rmSync(zero, { recursive: true, force: true });
      fs.rmSync(lower, { recursive: true, force: true });
    }
  });

  test('keeps the plain release title when the version folder is missing', () => {
    const root = makeReleaseRepo({ version: '0.28.0' });
    try {
      expect(releaseTitle(root)).toBe('Napture 0.28.0');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('keeps the plain release title for an empty or invalid name.json', () => {
    for (const content of ['', '{bad json', '{"OTHER":"x"}', '{"NAME":"   "}']) {
      const root = makeReleaseRepo({
        version: '1.0.1',
        files: { 'VERSIONING/1.0.1/name.json': content }
      });
      try {
        expect(releaseTitle(root)).toBe('Napture 1.0.1');
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  });
});
