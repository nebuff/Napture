const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const YAML = require('yaml');

const {
  normalizeReleaseInput,
  ReleaseInputError
} = require(path.resolve(__dirname, '../../scripts/publish/release-inputs.js'));

const WORKFLOW = YAML.parse(
  fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/release.yml'), 'utf8')
);
const INPUTS = WORKFLOW.on.workflow_dispatch.inputs;

describe('release workflow version inputs', () => {
  test('asks for a plain version and a beta toggle', () => {
    expect(INPUTS.version).toMatchObject({ type: 'string', required: true });
    expect(INPUTS.version.description).toMatch(/0\.26\.7/);
    expect(INPUTS.beta).toMatchObject({ type: 'boolean', default: false });
    expect(INPUTS.beta.description).toMatch(/beta release/i);
    // The tag is built from the two inputs, never typed.
    expect(INPUTS.tag).toBeUndefined();
    // The existing override stays.
    expect(INPUTS.force).toMatchObject({ type: 'boolean', default: false });
  });

  test('uses one resolver for the version, the tag and the prerelease flag', () => {
    const { jobs } = WORKFLOW;
    const resolver = jobs.prepare.steps.find(
      (step) => (step.run || '').trim() === 'node scripts/publish/prepare-release.js'
    );

    expect(resolver).toBeDefined();
    expect(resolver.env.RELEASE_VERSION).toContain('inputs.version');
    expect(resolver.env.RELEASE_BETA).toContain('inputs.beta');

    for (const name of ['build-windows', 'build-linux', 'build-macos']) {
      const steps = jobs[name].steps.filter((step) => step.run);
      const commands = steps.map((step) => step.run);
      const writer = steps.find(
        (step) => step.run.trim() === 'node scripts/publish/prepare-release.js'
      );

      expect(writer).toBeDefined();
      // Each job has its own checkout, so it resolves the same two inputs.
      expect(writer.env.RELEASE_VERSION).toContain('inputs.version');
      expect(writer.env.RELEASE_BETA).toContain('inputs.beta');
      // Written before the build, so the installers carry the new version.
      expect(commands.indexOf('node scripts/publish/prepare-release.js')).toBeLessThan(
        commands.findIndex((cmd) => cmd.includes('dist:'))
      );
    }
  });

  test('stops on an existing tag unless force is ticked, and keeps signing', () => {
    const { jobs } = WORKFLOW;
    const tagCheck = jobs.prepare.steps.find((step) => step.name === 'Check the tag is free');

    expect(tagCheck).toBeDefined();
    expect(tagCheck.if).toContain('!inputs.force');
    expect(tagCheck.run).toContain('gh release view');
    expect(tagCheck.run).toContain('exit 1');

    for (const name of ['build-windows', 'build-linux', 'build-macos']) {
      const commands = jobs[name].steps.filter((step) => step.run).map((step) => step.run);
      expect(commands.some((cmd) => cmd.includes('sign-assets.sh'))).toBe(true);
    }
  });
});

describe('normalizeReleaseInput', () => {
  test('0.26.7 with beta off is a normal release', () => {
    expect(normalizeReleaseInput('0.26.7', false)).toEqual({
      version: '0.26.7',
      core: '0.26.7',
      channel: 'stable',
      tag: 'v0.26.7',
      prerelease: false
    });
  });

  test('0.26.7 with beta on is a beta release', () => {
    expect(normalizeReleaseInput('0.26.7', true)).toEqual({
      version: '0.26.7-beta',
      core: '0.26.7',
      channel: 'beta',
      tag: 'v0.26.7-beta',
      prerelease: true
    });
  });

  test('strips a leading v', () => {
    expect(normalizeReleaseInput('v0.26.7', false).version).toBe('0.26.7');
    expect(normalizeReleaseInput('V0.26.7', true).tag).toBe('v0.26.7-beta');
  });

  test('normalises a typed -beta suffix; the toggle decides the channel', () => {
    expect(normalizeReleaseInput('0.26.7-beta', true)).toMatchObject({
      version: '0.26.7-beta',
      tag: 'v0.26.7-beta',
      prerelease: true
    });
    expect(normalizeReleaseInput('0.26.7-beta', false)).toMatchObject({
      version: '0.26.7',
      tag: 'v0.26.7',
      prerelease: false
    });
    expect(normalizeReleaseInput('v0.26.7-beta.2', true).version).toBe('0.26.7-beta');
  });

  test('rejects an empty version with a clear message', () => {
    for (const value of ['', '   ', undefined, null]) {
      expect(() => normalizeReleaseInput(value, false)).toThrow(ReleaseInputError);
      expect(() => normalizeReleaseInput(value, false)).toThrow(/Version is required/);
    }
  });

  test('rejects a value that is not a version number', () => {
    for (const value of ['banana', '0.26', '0.26.7.1', '1.2.x', '0.26.7-rc.1', 'v']) {
      expect(() => normalizeReleaseInput(value, false)).toThrow(ReleaseInputError);
      expect(() => normalizeReleaseInput(value, false)).toThrow(/not a version number/);
    }
  });

  test('accepts the boolean strings GitHub passes between jobs', () => {
    expect(normalizeReleaseInput('0.26.7', 'true').channel).toBe('beta');
    expect(normalizeReleaseInput('0.26.7', 'false').channel).toBe('stable');
  });
});

describe('prepare-release.js', () => {
  function makeRepo() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-release-'));
    const publishDir = path.join(root, 'scripts', 'publish');
    fs.mkdirSync(publishDir, { recursive: true });
    fs.mkdirSync(path.join(root, 'napture'));
    for (const name of ['prepare-release.js', 'release-inputs.js']) {
      fs.copyFileSync(
        path.resolve(__dirname, '../../scripts/publish', name),
        path.join(publishDir, name)
      );
    }
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'napture', version: '0.0.0' }, null, 2) + '\n'
    );
    fs.writeFileSync(path.join(root, 'versions.json'), JSON.stringify({ napture: '0.0.0' }, null, 2) + '\n');
    fs.writeFileSync(
      path.join(root, 'napture', 'versions.json'),
      JSON.stringify({ napture: '0.0.0' }, null, 2) + '\n'
    );
    fs.writeFileSync(
      path.join(publishDir, 'state.json'),
      JSON.stringify({ version: '0.0.0', channel: 'stable', tag: 'v0.0.0' }, null, 2) + '\n'
    );
    return { root, script: path.join(publishDir, 'prepare-release.js') };
  }

  function read(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  function run(script, env) {
    return execFileSync(process.execPath, [script], {
      env: { ...process.env, ...env },
      encoding: 'utf8',
      stdio: 'pipe'
    });
  }

  test('writes the beta version into every file and reports the tag', () => {
    const { root, script } = makeRepo();
    const output = path.join(root, 'github_output');

    run(script, {
      RELEASE_VERSION: 'v0.26.7',
      RELEASE_BETA: 'true',
      GITHUB_OUTPUT: output
    });

    expect(read(path.join(root, 'package.json')).version).toBe('0.26.7-beta');
    expect(read(path.join(root, 'versions.json')).napture).toBe('0.26.7-beta');
    expect(read(path.join(root, 'napture', 'versions.json')).napture).toBe('0.26.7-beta');
    expect(read(path.join(root, 'scripts', 'publish', 'state.json'))).toEqual({
      version: '0.26.7-beta',
      channel: 'beta',
      tag: 'v0.26.7-beta'
    });

    const outputs = fs.readFileSync(output, 'utf8');
    expect(outputs).toContain('version=0.26.7-beta');
    expect(outputs).toContain('tag=v0.26.7-beta');
    expect(outputs).toContain('prerelease=true');
  });

  test('leaves the files alone and exits non-zero on a bad version', () => {
    const { root, script } = makeRepo();

    expect(() =>
      run(script, { RELEASE_VERSION: 'banana', RELEASE_BETA: 'false' })
    ).toThrow(/not a version number/);
    expect(read(path.join(root, 'package.json')).version).toBe('0.0.0');
    expect(read(path.join(root, 'scripts', 'publish', 'state.json')).tag).toBe('v0.0.0');
  });
});
