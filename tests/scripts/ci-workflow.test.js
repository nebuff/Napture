const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

describe('GitHub Actions test coverage', () => {
  const workflowPath = path.resolve(__dirname, '../../.github/workflows/build.yml');

  function loadWorkflow() {
    expect(fs.existsSync(workflowPath)).toBe(true);
    return YAML.parse(fs.readFileSync(workflowPath, 'utf8'));
  }

  test('runs the full Jest suite on every workflow run', () => {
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

  test('gates every platform build on the test job', () => {
    const { jobs } = loadWorkflow();

    for (const name of ['build-windows', 'build-linux', 'build-macos']) {
      expect(jobs[name]).toBeDefined();
      expect(jobs[name].needs).toBe('test');
    }
  });

  test('still publishes nothing from CI', () => {
    const jobs = loadWorkflow().jobs;

    for (const name of ['build-windows', 'build-linux', 'build-macos']) {
      const commands = jobs[name].steps.filter((step) => step.run).map((step) => step.run);
      expect(commands.some((cmd) => cmd.includes('dist:'))).toBe(true);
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

  test('builds the native CEF engine after the Electron installers', () => {
    const { jobs } = loadRelease();

    for (const jobName of ['build-windows', 'build-linux']) {
      const commands = jobs[jobName].steps.filter((step) => step.run).map((step) => step.run);
      const electronIndex = commands.findIndex((cmd) => cmd.includes('dist:win') || cmd.includes('dist:linux'));
      const nativeIndex = commands.findIndex((cmd) => cmd.includes('dist:native'));

      expect(electronIndex).toBeGreaterThanOrEqual(0);
      expect(nativeIndex).toBeGreaterThan(electronIndex);
    }
  });

  test('caches the CEF download keyed by the resolved CEF build', () => {
    const { jobs } = loadRelease();

    for (const jobName of ['build-windows', 'build-linux']) {
      const steps = jobs[jobName].steps;
      const resolveIndex = steps.findIndex((step) => (step.run || '').includes('--print-version'));
      const cacheIndex = steps.findIndex((step) => (step.uses || '').startsWith('actions/cache@'));
      const nativeIndex = steps.findIndex((step) => (step.run || '').includes('dist:native'));

      expect(resolveIndex).toBeGreaterThanOrEqual(0);
      expect(cacheIndex).toBeGreaterThan(resolveIndex);
      expect(nativeIndex).toBeGreaterThan(cacheIndex);
      expect(steps[cacheIndex].with.path).toBe('.deps');
      expect(steps[cacheIndex].with.key).toContain('steps.cef.outputs.version');
    }
  });

  test('uploads the native engine next to the installers', () => {
    const script = fs.readFileSync(publishScriptPath, 'utf8');

    expect(script).toContain('napture-native-$VERSION-x64-windows.zip');
    expect(script).toContain('napture-native-$VERSION-x64-linux.zip');
    expect(script).toContain('napture-native-$VERSION-arm64-windows.zip');
    expect(script).toContain('napture-native-$VERSION-arm64-linux.zip');
    expect(script).toContain('napture-native-$VERSION-arm64-macos.zip');
    expect(script).toContain('napture-native-$VERSION-x64-macos.zip');
  });

  test('builds the arm64 native engine on arm64 runners', () => {
    const { jobs } = loadRelease();

    const arm64Jobs = {
      'native-windows-arm64': { runner: 'windows-11-arm', target: 'windows-arm64', platform: 'windows' },
      'native-linux-arm64': { runner: 'ubuntu-24.04-arm', target: 'linux-arm64', platform: 'linux' },
      'native-macos-arm64': { runner: 'macos-latest', target: 'macos-arm64', platform: 'macos' }
    };

    for (const [jobName, expected] of Object.entries(arm64Jobs)) {
      const job = jobs[jobName];
      expect(job).toBeDefined();
      expect(job.needs).toBe('prepare');
      expect(job['runs-on']).toBe(expected.runner);
      expect(job.if).toContain(`inputs.platforms == '${expected.platform}'`);

      const steps = job.steps;
      const resolveIndex = steps.findIndex((step) => (step.run || '').includes('--print-version'));
      const cacheIndex = steps.findIndex((step) => (step.uses || '').startsWith('actions/cache@'));
      const nativeIndex = steps.findIndex((step) => (step.run || '').includes('dist:native'));

      expect(resolveIndex).toBeGreaterThanOrEqual(0);
      expect(cacheIndex).toBeGreaterThan(resolveIndex);
      expect(nativeIndex).toBeGreaterThan(cacheIndex);
      expect(steps[cacheIndex].with.key).toContain('steps.cef.outputs.version');

      const commands = steps.filter((step) => step.run).map((step) => step.run);
      expect(commands).toContain(`bash scripts/publish/ci-publish.sh ${expected.target}`);
    }
  });

  test('builds the Intel macOS native engine on an Intel runner', () => {
    const { jobs } = loadRelease();
    const job = jobs['native-macos-x64'];

    expect(job).toBeDefined();
    expect(job.needs).toBe('prepare');
    expect(job['runs-on']).toBe('macos-15-intel');
    expect(job.if).toContain("inputs.platforms == 'macos'");

    const steps = job.steps;
    const resolveIndex = steps.findIndex((step) => (step.run || '').includes('--print-version'));
    const cacheIndex = steps.findIndex((step) => (step.uses || '').startsWith('actions/cache@'));
    const nativeIndex = steps.findIndex((step) => (step.run || '').includes('dist:native'));

    expect(resolveIndex).toBeGreaterThanOrEqual(0);
    expect(cacheIndex).toBeGreaterThan(resolveIndex);
    expect(nativeIndex).toBeGreaterThan(cacheIndex);
    expect(steps[cacheIndex].with.path).toBe('.deps');

    const commands = steps.filter((step) => step.run).map((step) => step.run);
    expect(commands).toContain('bash scripts/publish/ci-publish.sh macos-x64');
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

describe('GitHub Actions Electron update workflow', () => {
  const updatePath = path.resolve(__dirname, '../../.github/workflows/update-electron.yml');

  function loadUpdate() {
    expect(fs.existsSync(updatePath)).toBe(true);
    return YAML.parse(fs.readFileSync(updatePath, 'utf8'));
  }

  test('runs weekly and on demand with permission to open a pull request', () => {
    const workflow = loadUpdate();

    expect(workflow.on.schedule).toEqual([{ cron: '0 6 * * 1' }]);
    expect(workflow.on.workflow_dispatch).toBeDefined();
    expect(workflow.permissions.contents).toBe('write');
    expect(workflow.permissions['pull-requests']).toBe('write');
  });

  test('updates only Electron stable, verifies it, tests it, then opens a PR', () => {
    const commands = loadUpdate().jobs.update.steps
      .filter((step) => step.run)
      .map((step) => step.run);

    const updateIndex = commands.findIndex((cmd) => cmd.includes('update-engine.js --stable'));
    const verifyIndex = commands.findIndex((cmd) => cmd.includes('verify:engine'));
    const testIndex = commands.findIndex((cmd) => /\bnpm (test|run test)\b/.test(cmd));
    const prIndex = commands.findIndex((cmd) => cmd.includes('gh pr create'));

    expect(updateIndex).toBeGreaterThanOrEqual(0);
    expect(verifyIndex).toBeGreaterThan(updateIndex);
    expect(testIndex).toBeGreaterThan(verifyIndex);
    expect(prIndex).toBeGreaterThan(testIndex);
    expect(commands.some((cmd) => cmd.includes('--skip-native'))).toBe(true);
  });
});

describe('engine version verification in CI', () => {
  test('runs before the test suite in build, release and tests workflows', () => {
    for (const file of ['build.yml', 'release.yml', 'tests.yml']) {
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
