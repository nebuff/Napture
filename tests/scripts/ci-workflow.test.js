const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

describe('GitHub Actions packaging workflow', () => {
  const workflowPath = path.resolve(__dirname, '../../.github/workflows/release.yml');

  function loadWorkflow() {
    expect(fs.existsSync(workflowPath)).toBe(true);
    return YAML.parse(fs.readFileSync(workflowPath, 'utf8'));
  }

  test('runs the full Jest suite before packaging', () => {
    const workflow = loadWorkflow();
    const job = workflow.jobs.test;

    expect(job).toBeDefined();

    const commands = (job.steps || []).filter((step) => step.run).map((step) => step.run);
    expect(commands.some((cmd) => /(^|\s)npm (test|run test)(\s|$)/.test(cmd))).toBe(true);

    const uses = (job.steps || []).filter((step) => step.uses).map((step) => step.uses);
    expect(uses).toContain('actions/checkout@v4');
    expect(uses).toContain('actions/setup-node@v4');
  });

  test('installs dependencies from the lockfile before testing', () => {
    const job = loadWorkflow().jobs.test;
    const commands = job.steps.filter((step) => step.run).map((step) => step.run);
    const ciIndex = commands.findIndex((cmd) => /\bnpm ci\b/.test(cmd));
    const testIndex = commands.findIndex((cmd) => /\bnpm (test|run test)\b/.test(cmd));

    expect(ciIndex).toBeGreaterThanOrEqual(0);
    expect(testIndex).toBeGreaterThan(ciIndex);
  });

  test('gates every platform build on the prepare job, which waits for the tests', () => {
    const { jobs } = loadWorkflow();

    expect(jobs.prepare.needs).toBe('test');
    for (const name of ['build-windows', 'build-linux', 'build-macos']) {
      expect(jobs[name]).toBeDefined();
      expect(jobs[name].needs).toBe('prepare');
    }
  });

  test('declares the writable token needed to upload into the draft release', () => {
    expect(loadWorkflow().permissions).toEqual({ contents: 'write' });
  });

  test('packages each platform and uploads through the shared publish script', () => {
    const jobs = loadWorkflow().jobs;
    const platforms = {
      'build-windows': 'windows',
      'build-linux': 'linux',
      'build-macos': 'macos'
    };

    for (const [name, target] of Object.entries(platforms)) {
      const commands = jobs[name].steps.filter((step) => step.run).map((step) => step.run);
      expect(commands.some((cmd) => cmd.includes('dist:'))).toBe(true);
      expect(commands).toContain(`bash scripts/publish/ci-publish.sh ${target}`);
      expect(commands.some((cmd) => /\bgh release\b|\belectron-builder\b.*--publish\s+(always|onTag)/.test(cmd))).toBe(false);
    }
  });
});

describe('GitHub Actions tests workflow', () => {
  const testsPath = path.resolve(__dirname, '../../.github/workflows/tests.yml');

  function loadTests() {
    expect(fs.existsSync(testsPath)).toBe(true);
    return YAML.parse(fs.readFileSync(testsPath, 'utf8'));
  }

  test('declares a read-only token instead of the default write-all one', () => {
    expect(loadTests().permissions).toEqual({ contents: 'read' });
  });

  test('is named Tests and runs automatically on commits and pull requests', () => {
    const workflow = loadTests();

    expect(workflow.name).toBe('Tests');
    expect(Object.keys(workflow.on)).toEqual(['push', 'pull_request', 'workflow_dispatch']);
  });

  test('installs from the lockfile and then runs the full Jest suite', () => {
    const commands = loadTests().jobs.test.steps.filter((step) => step.run).map((step) => step.run);
    const ciIndex = commands.findIndex((cmd) => /\bnpm ci\b/.test(cmd));
    const testIndex = commands.findIndex((cmd) => /\bnpm (test|run test)\b/.test(cmd));

    expect(testIndex).toBeGreaterThanOrEqual(0);
    expect(testIndex).toBeGreaterThan(ciIndex);
  });
});

describe('GitHub Actions release draft workflow', () => {
  const releasePath = path.resolve(__dirname, '../../.github/workflows/release.yml');
  const publishScriptPath = path.resolve(__dirname, '../../scripts/publish/ci-publish.sh');

  function loadRelease() {
    expect(fs.existsSync(releasePath)).toBe(true);
    return YAML.parse(fs.readFileSync(releasePath, 'utf8'));
  }

  test('only runs when dispatched by hand', () => {
    const workflow = loadRelease();

    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
    expect(workflow.on.workflow_dispatch.inputs.platforms.options).toEqual([
      'all', 'windows', 'linux', 'macos'
    ]);
  });

  test('can upload into the draft release', () => {
    const workflow = loadRelease();

    expect(workflow.permissions.contents).toBe('write');
    expect(workflow.env.GH_TOKEN).toBe('${{ secrets.GITHUB_TOKEN }}');
  });

  test('tests, creates the draft once, then builds each platform into it', () => {
    const { jobs } = loadRelease();

    expect(jobs.test.steps.some((step) => /\bnpm (test|run test)\b/.test(step.run || ''))).toBe(true);
    expect(jobs.prepare.needs).toBe('test');
    expect(jobs.prepare.steps.some((step) => (step.run || '').includes('ci-publish.sh --ensure-only'))).toBe(true);

    const platforms = {
      'build-windows': ['windows', 'win'],
      'build-linux': ['linux', 'linux'],
      'build-macos': ['macos', 'mac']
    };
    for (const [jobName, [target, distScript]] of Object.entries(platforms)) {
      const job = jobs[jobName];
      expect(job).toBeDefined();
      expect(job.needs).toBe('prepare');
      expect(job.if).toContain(`inputs.platforms == '${target}'`);

      const commands = job.steps.filter((step) => step.run).map((step) => step.run);
      expect(commands.some((cmd) => cmd.includes(`dist:${distScript}`))).toBe(true);
      expect(commands).toContain(`bash scripts/publish/ci-publish.sh ${target}`);
    }
  });

  test('does not define native CEF release jobs', () => {
    const { jobs } = loadRelease();

    expect(Object.keys(jobs).sort()).toEqual([
      'build-linux', 'build-macos', 'build-windows', 'prepare', 'test'
    ]);
  });

  test('publishes each platform through the shared lib.sh upload helper', () => {
    const script = fs.readFileSync(publishScriptPath, 'utf8');

    expect(script).toContain('source "$(dirname -- "$0")/lib.sh"');
    expect(script).toContain('ensure_draft_release');
    expect(script).toContain('upload_assets "Windows" "napture-$VERSION-*-windows*.exe"');
    expect(script).toContain('upload_assets "Linux" "napture-$VERSION-*-linux.AppImage"');
    expect(script).toContain('upload_assets "macOS" "napture-$VERSION-*-macos.dmg"');
  });

  test('points at the release scripts when the checkout does not match state.json', () => {
    const script = fs.readFileSync(publishScriptPath, 'utf8');

    expect(script).toContain('scripts/publish/state.json');
    expect(script).toMatch(/CURRENT_VERSION" != "\$VERSION"/);
    expect(script).toContain('scripts/publish/version.sh $VERSION');
  });
});

describe('engine version verification in CI', () => {
  test('runs before the test suite in the release and tests workflows', () => {
    for (const file of ['release.yml', 'tests.yml']) {
      const workflow = YAML.parse(
        fs.readFileSync(path.resolve(__dirname, `../../.github/workflows/${file}`), 'utf8')
      );
      const commands = workflow.jobs.test.steps
        .filter((step) => step.run)
        .map((step) => step.run);

      const verifyIndex = commands.findIndex((cmd) => cmd.includes('verify:engine'));
      const testIndex = commands.findIndex((cmd) => /\bnpm (test|run test)\b/.test(cmd));

      expect(verifyIndex).toBeGreaterThanOrEqual(0);
      expect(testIndex).toBeGreaterThan(verifyIndex);
    }
  });
});
