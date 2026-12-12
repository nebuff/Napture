const { execFile } = require('child_process');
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
