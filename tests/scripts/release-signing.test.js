const { execFile, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const YAML = require('yaml');

const REPO_ROOT = path.join(__dirname, '..', '..');
const WORKFLOW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'release.yml');

function loadWorkflow() {
  return YAML.parse(fs.readFileSync(WORKFLOW_PATH, 'utf8'));
}

function runSigner(args, env = {}) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts', 'sign-release-assets.js'), ...args],
      { env: { ...process.env, ...env }, cwd: REPO_ROOT },
      (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })
    );
  });
}

describe('release workflow signs every installable asset', () => {
  test('refuses to start when the signing secret is missing', () => {
    const prepare = loadWorkflow().jobs.prepare;
    const check = prepare.steps.find((step) => step.name === 'Check the update signing secret');

    expect(check).toBeDefined();
    expect(check.env.UPDATE_SIGNING_KEY).toBe('${{ secrets.UPDATE_SIGNING_KEY }}');
    expect(check.run).toContain('UPDATE_SIGNING_KEY is missing');
    expect(check.run).toContain('exit 1');
  });

  test('signs each platform after its build and before the upload', () => {
    const jobs = loadWorkflow().jobs;
    const platforms = { 'build-windows': 'windows', 'build-linux': 'linux', 'build-macos': 'macos' };

    for (const [jobName, target] of Object.entries(platforms)) {
      const commands = jobs[jobName].steps.filter((step) => step.run).map((step) => step.run);
      const signIndex = commands.findIndex((cmd) => cmd.includes(`sign-assets.sh ${target}`));
      const buildIndex = commands.findIndex((cmd) => cmd.includes('dist:'));
      const publishIndex = commands.findIndex((cmd) => cmd.includes(`ci-publish.sh ${target}`));
      const signStep = jobs[jobName].steps.find((step) => step.name === 'Sign release assets');

      expect(signIndex).toBeGreaterThan(buildIndex);
      expect(signIndex).toBeLessThan(publishIndex);
      expect(signStep.env.UPDATE_SIGNING_KEY).toBe('${{ secrets.UPDATE_SIGNING_KEY }}');
      // The key is handed over through the environment, never echoed.
      expect(commands.join('\n')).not.toContain('UPDATE_SIGNING_KEY"');
      expect(commands.join('\n')).not.toContain('echo $UPDATE_SIGNING_KEY');
    }
  });

  test('the upload script refuses an asset without a .sig and uploads the .sig files', () => {
    const publish = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'publish', 'ci-publish.sh'), 'utf8');
    const lib = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'publish', 'lib.sh'), 'utf8');

    expect(publish).toContain('require_signatures_for_dist');
    expect(publish).toContain('upload_signatures');
    expect(publish).toContain('verify_release_signatures');
    expect(lib).toContain('unsigned release assets in dist/');
    expect(lib).toContain('gh release upload');
    expect(lib).toContain('.sig');
  });
});

describe('the sign step and the upload guard share one asset list', () => {
  const keyPair = crypto.generateKeyPairSync('ed25519');
  const privateKeyPem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' });

  const WINDOWS_FILES = [
    // From the failed 0.26.7-beta run: two per-arch installers and the combined
    // x64+arm64 one, plus the same three as portable builds.
    'napture-0.26.7-beta-x64-windows.exe',
    'napture-0.26.7-beta-arm64-windows.exe',
    'napture-0.26.7-beta-windows.exe',
    'napture-0.26.7-beta-x64-windows-portable.exe',
    'napture-0.26.7-beta-arm64-windows-portable.exe',
    'napture-0.26.7-beta-windows-portable.exe'
  ];

  function makeReleaseRepo(version) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-release-'));
    for (const dir of ['dist', 'scripts/publish', 'napture', path.join('dist', 'win-unpacked')]) {
      fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    for (const name of ['lib.sh', 'sign-assets.sh']) {
      fs.copyFileSync(
        path.join(REPO_ROOT, 'scripts', 'publish', name),
        path.join(root, 'scripts', 'publish', name)
      );
    }
    fs.copyFileSync(
      path.join(REPO_ROOT, 'scripts', 'sign-release-assets.js'),
      path.join(root, 'scripts', 'sign-release-assets.js')
    );
    fs.copyFileSync(
      path.join(REPO_ROOT, 'napture', 'update-signature.js'),
      path.join(root, 'napture', 'update-signature.js')
    );
    fs.writeFileSync(
      path.join(root, 'scripts', 'publish', 'state.json'),
      JSON.stringify({ version, channel: 'beta', tag: `v${version}` }, null, 2) + '\n'
    );
    return root;
  }

  function touch(root, name, contents = name) {
    fs.writeFileSync(path.join(root, 'dist', name), contents);
  }

  test('signs all six windows files and then passes the guard', () => {
    const root = makeReleaseRepo('0.26.7-beta');
    for (const name of WINDOWS_FILES) touch(root, name);
    // None of these are installables: the guard and the signer must skip them.
    touch(root, 'latest.yml', 'version: 0.26.7-beta\n');
    touch(root, 'builder-effective-config.yaml', 'appId: napture\n');
    touch(root, 'napture-0.26.7-beta-windows.exe.blockmap');
    touch(root, 'napture-0.26.7-beta-windows.exe.__uninstaller.exe');
    touch(root, path.join('win-unpacked', 'napture.exe'));

    try {
      execFileSync('bash', ['scripts/publish/sign-assets.sh', 'windows'], {
        cwd: root,
        env: { ...process.env, UPDATE_SIGNING_KEY: privateKeyPem },
        encoding: 'utf8',
        stdio: 'pipe'
      });

      for (const name of WINDOWS_FILES) {
        expect(fs.existsSync(path.join(root, 'dist', name + '.sig'))).toBe(true);
      }
      for (const name of [
        'latest.yml',
        'builder-effective-config.yaml',
        'napture-0.26.7-beta-windows.exe.blockmap',
        'napture-0.26.7-beta-windows.exe.__uninstaller.exe',
        path.join('win-unpacked', 'napture.exe')
      ]) {
        expect(fs.existsSync(path.join(root, 'dist', name + '.sig'))).toBe(false);
      }

      // The guard the upload runs now finds every one of them signed.
      expect(() =>
        execFileSync('bash', ['-c', 'source scripts/publish/lib.sh; require_signatures_for_dist'], {
          cwd: root,
          encoding: 'utf8',
          stdio: 'pipe'
        })
      ).not.toThrow();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('still fails, and names the fix, when a signature is really missing', () => {
    const root = makeReleaseRepo('0.26.7-beta');
    for (const name of WINDOWS_FILES) touch(root, name);
    touch(root, 'napture-0.26.7-beta-windows-portable.exe.sig');

    try {
      let failure;
      try {
        execFileSync('bash', ['-c', 'source scripts/publish/lib.sh; require_signatures_for_dist'], {
          cwd: root,
          encoding: 'utf8',
          stdio: 'pipe'
        });
      } catch (e) {
        failure = e;
      }

      expect(failure).toBeDefined();
      expect(failure.status).not.toBe(0);
      expect(failure.stderr).toContain('unsigned release assets in dist/');
      expect(failure.stderr).toContain('napture-0.26.7-beta-windows.exe');
      expect(failure.stderr).toContain('sign-assets.sh');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('asks for a signature on combined mac and linux names too', () => {
    const root = makeReleaseRepo('1.0.0');
    const combined = [
      'napture-1.0.0-macos.dmg',
      'napture-1.0.0-macos.zip',
      'napture-1.0.0-linux.AppImage',
      'napture-1.0.0-linux.deb',
      'napture-1.0.0-linux.rpm',
      'napture-1.0.0-linux.tar.gz'
    ];
    for (const name of combined) touch(root, name);

    try {
      let failure;
      try {
        execFileSync('bash', ['-c', 'source scripts/publish/lib.sh; require_signatures_for_dist'], {
          cwd: root,
          encoding: 'utf8',
          stdio: 'pipe'
        });
      } catch (e) {
        failure = e;
      }

      expect(failure).toBeDefined();
      for (const name of combined) expect(failure.stderr).toContain(name);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('both scripts read the one signable_asset_paths list', () => {
    const lib = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'publish', 'lib.sh'), 'utf8');
    const sign = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'publish', 'sign-assets.sh'), 'utf8');
    const guard = lib.slice(lib.indexOf('require_signatures_for_dist()'));

    expect(lib).toContain('signable_asset_paths()');
    expect(guard).toContain('signable_asset_paths');
    expect(sign).toContain('signable_asset_paths');
    // The signer must not go back to a per-platform fixed list.
    expect(sign).not.toContain('platform_asset_paths');
    expect(sign).not.toContain('*.exe');
  });
});

describe('scripts/sign-release-assets.js', () => {
  let tempDir;
  const keyPair = crypto.generateKeyPairSync('ed25519');
  const privateKeyPem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const publicKeyPem = keyPair.publicKey.export({ type: 'spki', format: 'pem' });

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-sign-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('writes a verifiable NAME.sig next to each asset', async () => {
    const assetPath = path.join(tempDir, 'napture-1.0.0-x64-linux.AppImage');
    const bytes = Buffer.from('signed payload');
    fs.writeFileSync(assetPath, bytes);

    const result = await runSigner([assetPath], { UPDATE_SIGNING_KEY: privateKeyPem });

    expect(result.code).toBe(0);
    const signature = fs.readFileSync(assetPath + '.sig', 'utf8');
    const { verifyUpdateSignature } = require('../../napture/update-signature');
    expect(verifyUpdateSignature(bytes, signature, publicKeyPem).ok).toBe(true);
    // The key itself is never printed.
    expect(result.stdout).not.toContain('BEGIN PRIVATE KEY');
    expect(result.stderr).not.toContain('BEGIN PRIVATE KEY');
  });

  test('fails with a clear message when the key is missing', async () => {
    const assetPath = path.join(tempDir, 'napture-1.0.0-x64-linux.AppImage');
    fs.writeFileSync(assetPath, 'payload');

    const result = await runSigner([assetPath], { UPDATE_SIGNING_KEY: '' });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('UPDATE_SIGNING_KEY is not set');
    expect(fs.existsSync(assetPath + '.sig')).toBe(false);
  });

  test('fails when a key that is not Ed25519 is supplied', async () => {
    const assetPath = path.join(tempDir, 'napture-1.0.0-x64-linux.AppImage');
    fs.writeFileSync(assetPath, 'payload');
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const rsaPem = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' });

    const result = await runSigner([assetPath], { UPDATE_SIGNING_KEY: rsaPem });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('Ed25519');
    expect(fs.existsSync(assetPath + '.sig')).toBe(false);
  });
});
