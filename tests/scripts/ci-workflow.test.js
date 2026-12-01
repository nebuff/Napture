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

  test('declares a read-only token instead of the default write-all one', () => {
    expect(loadWorkflow().permissions).toEqual({ contents: 'read' });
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
  });
});

describe('GitHub Actions ECS Widevine smoke workflow', () => {
  const workflowPath = path.resolve(__dirname, '../../.github/workflows/ecs-widevine-smoke.yml');

  function loadWorkflow() {
    expect(fs.existsSync(workflowPath)).toBe(true);
    return YAML.parse(fs.readFileSync(workflowPath, 'utf8'));
  }

  test('packages and smoke-tests on Windows and macOS', () => {
    const workflow = loadWorkflow();

    expect(workflow.name).toBe('ECS Widevine Smoke');
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch', 'push', 'pull_request']);
    expect(workflow.jobs.smoke.strategy.matrix.os).toEqual(['windows-latest', 'macos-latest']);
    expect(workflow.jobs.smoke['timeout-minutes']).toBe(30);
  });

  test('installs, packages the ECS runtime, then runs the live smoke test', () => {
    const commands = loadWorkflow().jobs.smoke.steps
      .filter((step) => step.run)
      .map((step) => step.run);

    const ciIndex = commands.findIndex((cmd) => /\bnpm ci\b/.test(cmd));
    const buildIndex = commands.findIndex((cmd) => /electron-builder --dir/.test(cmd));
    const smokeIndex = commands.findIndex((cmd) => cmd.includes('scripts/smoke-ecs-widevine.js'));

    expect(ciIndex).toBeGreaterThanOrEqual(0);
    expect(buildIndex).toBeGreaterThan(ciIndex);
    expect(smokeIndex).toBeGreaterThan(buildIndex);
    expect(commands.some((cmd) => cmd.includes('verify:engine'))).toBe(true);
  });

  test('never publishes and uploads the smoke log on failure', () => {
    const workflow = loadWorkflow();
    const steps = workflow.jobs.smoke.steps;
    const yamlText = fs.readFileSync(workflowPath, 'utf8');
    const upload = steps.find((step) => step.uses === 'actions/upload-artifact@v4');

    expect(yamlText).not.toMatch(/--publish\s+(always|onTag)/);
    expect(upload).toBeDefined();
    expect(upload.if).toBe('failure()');
    expect(upload.with.path).toBe('dist/ecs-smoke.log');
  });

  test('asserts component-updater state and live EME support', () => {
    const script = fs.readFileSync(
      path.resolve(__dirname, '../../scripts/smoke-ecs-widevine.js'),
      'utf8'
    );

    expect(script).toContain('componentUpdater');
    expect(script).toContain('getDrmStatus');
    expect(script).toContain('eme.supported');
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
