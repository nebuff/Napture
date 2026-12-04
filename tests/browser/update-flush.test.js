const fs = require('fs');
const path = require('path');

const { flushBrowserData, flushSession } = require('../../napture/update-flush');

const REPO_ROOT = path.resolve(__dirname, '../..');
const mainSource = fs.readFileSync(path.join(REPO_ROOT, 'napture/main.js'), 'utf8')
  + fs.readFileSync(path.join(REPO_ROOT, 'napture/main/updater.js'), 'utf8');

// Returns the body of a top-level function in main.js, stopping at whatever
// top-level construct follows it.
function functionSource(name) {
  const marker = `function ${name}(`;
  const start = mainSource.indexOf(marker);
  expect(start).toBeGreaterThan(-1);
  const after = mainSource.slice(start + marker.length);
  const stops = ['\nfunction ', '\nipcMain.handle(', '\n// ---']
    .map((stop) => after.indexOf(stop))
    .filter((index) => index !== -1);
  const end = stops.length > 0 ? Math.min(...stops) : after.length;
  return after.slice(0, end);
}

function installUpdateSource() {
  const start = mainSource.indexOf("ipcMain.handle('install-update'");
  const end = mainSource.indexOf('// --- End Auto Updater Logic ---', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return mainSource.slice(start, end);
}

function fakeSession(name, behaviour = {}) {
  const calls = [];
  return {
    name,
    calls,
    cookies: {
      flushStore: () => {
        calls.push('flushStore');
        return behaviour.flushStore ? behaviour.flushStore() : Promise.resolve();
      }
    },
    flushStorageData: () => {
      calls.push('flushStorageData');
    }
  };
}

describe('flushing browser data before an update restarts Napture', () => {
  test('writes cookies and DOM storage for every session', async () => {
    const first = fakeSession('default');
    const second = fakeSession('container');

    const result = await flushBrowserData([first, second]);

    expect(result).toEqual({ sessions: 2, flushed: 2, failed: 0, timedOut: false });
    expect(first.calls).toEqual(['flushStore', 'flushStorageData']);
    expect(second.calls).toEqual(['flushStore', 'flushStorageData']);
  });

  test('flushes the same session only once', async () => {
    const only = fakeSession('default');
    const result = await flushBrowserData([only, only, null, undefined]);

    expect(result.sessions).toBe(1);
    expect(only.calls).toEqual(['flushStore', 'flushStorageData']);
  });

  test('a failing session is reported without stopping the others', async () => {
    const broken = fakeSession('broken', {
      flushStore: () => Promise.reject(new Error('disk is gone'))
    });
    const failingCookies = { cookies: { flushStore: () => { throw new Error('no cookies'); } } };
    const healthy = fakeSession('healthy');

    const result = await flushBrowserData([broken, failingCookies, healthy]);

    expect(result).toEqual({ sessions: 3, flushed: 1, failed: 2, timedOut: false });
    expect(healthy.calls).toEqual(['flushStore', 'flushStorageData']);
  });

  test('a session without cookies still flushes its DOM storage', async () => {
    const calls = [];
    const result = await flushBrowserData([{ flushStorageData: () => calls.push('storage') }]);

    expect(result).toEqual({ sessions: 1, flushed: 1, failed: 0, timedOut: false });
    expect(calls).toEqual(['storage']);
  });

  test('nothing to flush resolves immediately', async () => {
    expect(await flushBrowserData([])).toEqual({ sessions: 0, flushed: 0, failed: 0, timedOut: false });
    expect(await flushBrowserData()).toEqual({ sessions: 0, flushed: 0, failed: 0, timedOut: false });
  });

  test('a stalled flush cannot keep the update from restarting', async () => {
    const stuck = fakeSession('stuck', { flushStore: () => new Promise(() => {}) });

    const result = await flushBrowserData([stuck], { timeoutMs: 25 });

    expect(result).toEqual({ sessions: 1, flushed: 0, failed: 1, timedOut: true });
  });

  test('flushSession resolves only after the cookie store is written', async () => {
    let written = false;
    const target = {
      cookies: { flushStore: () => Promise.resolve().then(() => { written = true; }) },
      flushStorageData: () => {}
    };

    expect(written).toBe(false);
    await flushSession(target);
    expect(written).toBe(true);
  });
});

describe('the updater flushes the profile before replacing the app', () => {
  test('the helper flushes every browser session, containers included', () => {
    const body = functionSource('flushBrowserDataForUpdate');
    expect(body).toContain('flushBrowserData(getAllBrowserSessions())');
    expect(body).toMatch(/try\s*{/);
    expect(body).toMatch(/catch\s*\(/);
  });

  test.each([
    'replaceAppImage',
    'replacePortableExecutable',
    'installMacDmg',
    'installWindowsNsis'
  ])('%s flushes the profile in the exit timer, just before it exits', (name) => {
    const body = functionSource(name);
    const timerAt = body.indexOf('setTimeout(async () => {');
    const flushAt = body.indexOf('await flushBrowserDataForUpdate()');
    const exitAt = body.indexOf('app.exit(0)');

    expect(timerAt).toBeGreaterThan(-1);
    expect(flushAt).toBeGreaterThan(timerAt);
    // Anything written after the flush would be lost again, so the two calls
    // share the one timer that replaces the process.
    expect(exitAt).toBeGreaterThan(flushAt);
  });

  test('installLinuxPackage flushes before it snaps the session and relaunches', () => {
    const body = functionSource('installLinuxPackage');
    const flushAt = body.indexOf('await flushBrowserDataForUpdate()');
    expect(flushAt).toBeGreaterThan(-1);
    expect(body.indexOf('prepareUpdateRestart()')).toBeGreaterThan(flushAt);
    // lastIndexOf: a comment above also mentions app.relaunch().
    expect(body.lastIndexOf('app.relaunch()')).toBeGreaterThan(flushAt);
  });

  test('the zip flow flushes before it destroys the browser windows', () => {
    const install = installUpdateSource();
    const flushAt = install.indexOf('await flushBrowserDataForUpdate()');
    const destroyAt = install.indexOf('win.destroy()');

    expect(flushAt).toBeGreaterThan(-1);
    expect(destroyAt).toBeGreaterThan(flushAt);
  });

  test('the flush never touches the profile files itself', () => {
    const body = fs.readFileSync(path.join(REPO_ROOT, 'napture/update-flush.js'), 'utf8');
    expect(body).not.toMatch(/rmSync|unlinkSync|rmdirSync|clearStorageData|removeAllCookies|DROP TABLE/i);
  });
});
