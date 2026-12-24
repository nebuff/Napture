'use strict';

const fs = require('fs');
const path = require('path');
const {
  shouldRunStartupSync,
  progressToStartupStatus,
  createStartupSync
} = require('../../napture/main/startup-sync');

const ROOT = path.resolve(__dirname, '..', '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function makeWindow() {
  const statuses = [];
  return {
    statuses,
    setStatus(update) {
      statuses.push(update);
    }
  };
}

describe('Startup sync decision', () => {
  test('runs for a linked computer with data to update', () => {
    expect(shouldRunStartupSync({ linked: true, firstSyncDone: true })).toBe(true);
    expect(shouldRunStartupSync({ linked: true, firstSyncDone: false, firstSyncChoice: 'this' })).toBe(true);
    expect(shouldRunStartupSync({ linked: true, firstSyncDone: false, firstSyncChoice: 'other' })).toBe(true);
  });

  test('skips unlinked, new-pair and relink states', () => {
    expect(shouldRunStartupSync(null)).toBe(false);
    expect(shouldRunStartupSync({ linked: false })).toBe(false);
    expect(shouldRunStartupSync({ linked: true, firstSyncDone: true, relinkRequired: true })).toBe(false);
    expect(shouldRunStartupSync({ linked: true, firstSyncDone: false, firstSyncChoice: null })).toBe(false);
  });
});

describe('Startup sync progress mapping', () => {
  test('maps engine progress to the startup screen status', () => {
    const update = progressToStartupStatus({
      stage: 'download',
      stageLabel: 'Updating',
      title: 'Updating synced data',
      activity: 'Updating items 250 of 500…',
      done: 250,
      total: 500,
      isComplete: false
    });
    expect(update.title).toBe('Updating synced data');
    expect(update.subtitle).toBe('Updating items 250 of 500…');
    expect(update.progress).toMatchObject({ indeterminate: false, canCancel: true, percent: 50, time: '250 / 500' });

    const done = progressToStartupStatus({
      title: 'Sync complete',
      summary: 'Everything is up to date.',
      done: 1,
      total: 1,
      isComplete: true
    });
    expect(done.progress.canCancel).toBe(false);
    expect(done.progress.percent).toBe(100);
  });
});

describe('Startup sync runner', () => {
  test('waits for the linked sync before returning and shows progress status', async () => {
    const win = makeWindow();
    let resolveSync;
    let called = 0;
    const engine = {
      getSyncStatus: () => ({ linked: true, firstSyncDone: true }),
      syncNow: () => {
        called += 1;
        return new Promise((resolve) => { resolveSync = resolve; });
      }
    };
    const startupSync = createStartupSync({ engine, startupWindow: win });
    const pending = startupSync.run();
    await Promise.resolve();
    await Promise.resolve();
    expect(called).toBe(1);
    expect(startupSync.isRunning()).toBe(true);
    expect(win.statuses[0].progress.canCancel).toBe(true);
    resolveSync({ ok: true, push: { pushed: 0 }, pull: { pulled: 0 } });
    const result = await pending;
    expect(result).toMatchObject({ started: true, ok: true, firstSync: false });
    expect(startupSync.isRunning()).toBe(false);
    expect(win.statuses[win.statuses.length - 1].progress.canCancel).toBe(false);
  });

  test('skips a new pair with no starting-copy choice', async () => {
    const win = makeWindow();
    let called = 0;
    const engine = {
      getSyncStatus: () => ({ linked: true, firstSyncDone: false, firstSyncChoice: null }),
      syncNow: async () => { called += 1; return { ok: true }; }
    };
    const startupSync = createStartupSync({ engine, startupWindow: win });
    const result = await startupSync.run();
    expect(result).toEqual({ skipped: true });
    expect(called).toBe(0);
  });

  test('cancel stops the startup wait and cancels the running sync', async () => {
    const win = makeWindow();
    let canceledFirst = 0;
    let canceledNormal = 0;
    const engine = {
      getSyncStatus: () => ({ linked: true, firstSyncDone: true }),
      syncNow: () => new Promise(() => {}),
      cancelFirstSync: () => { canceledFirst += 1; return { canceled: true }; },
      cancelNormalSync: () => { canceledNormal += 1; return { canceled: true }; }
    };
    const startupSync = createStartupSync({ engine, startupWindow: win });
    const pending = startupSync.run();
    await Promise.resolve();
    await Promise.resolve();
    expect(startupSync.cancel()).toEqual({ canceled: true });
    const result = await pending;
    expect(result).toMatchObject({ started: true, canceled: true, ok: false });
    expect(canceledNormal).toBe(1);
    expect(canceledFirst).toBe(0);
    expect(win.statuses[win.statuses.length - 1].subtitle).toMatch(/Opening Napture now/);
  });

  test('a first sync in progress cancels through cancelFirstSync', async () => {
    const win = makeWindow();
    let canceledFirst = 0;
    const engine = {
      getSyncStatus: () => ({ linked: true, firstSyncDone: false, firstSyncChoice: 'other' }),
      syncNow: () => new Promise(() => {}),
      cancelFirstSync: () => { canceledFirst += 1; return { canceled: true }; },
      cancelNormalSync: () => ({ canceled: true })
    };
    const startupSync = createStartupSync({ engine, startupWindow: win });
    const pending = startupSync.run();
    await Promise.resolve();
    await Promise.resolve();
    startupSync.cancel();
    const result = await pending;
    expect(result.canceled).toBe(true);
    expect(canceledFirst).toBe(1);
  });

  test('an offline server shows an error status but does not block the app', async () => {
    const win = makeWindow();
    const engine = {
      getSyncStatus: () => ({ linked: true, firstSyncDone: true }),
      syncNow: async () => ({ ok: false, network: true, retryable: true, temporary: true })
    };
    const startupSync = createStartupSync({ engine, startupWindow: win });
    const result = await startupSync.run();
    expect(result).toMatchObject({ started: true, ok: false, retryable: true, firstSync: false });
    expect(win.statuses[win.statuses.length - 1].subtitle).toMatch(/Opening Napture now/);
    expect(win.statuses[win.statuses.length - 1].progress.canCancel).toBe(false);
  });

  test('an exception from the engine does not prevent the app from opening', async () => {
    const win = makeWindow();
    const engine = {
      getSyncStatus: () => ({ linked: true, firstSyncDone: true }),
      syncNow: async () => { throw new Error('fetch failed'); }
    };
    const startupSync = createStartupSync({ engine, startupWindow: win });
    const result = await startupSync.run();
    expect(result).toMatchObject({ started: true, ok: false, error: 'fetch failed' });
    expect(startupSync.isRunning()).toBe(false);
  });

  test('a server that does not answer times out and continues to the app', async () => {
    jest.useFakeTimers();
    try {
      const win = makeWindow();
      let canceledNormal = 0;
      const engine = {
        getSyncStatus: () => ({ linked: true, firstSyncDone: true }),
        syncNow: () => new Promise(() => {}),
        cancelNormalSync: () => { canceledNormal += 1; return { canceled: true }; }
      };
      const startupSync = createStartupSync({ engine, startupWindow: win, timeoutMs: 5000 });
      const pending = startupSync.run();
      await Promise.resolve();
      await Promise.resolve();
      jest.advanceTimersByTime(5000);
      const result = await pending;
      expect(result).toMatchObject({ started: true, timedOut: true, ok: false });
      expect(canceledNormal).toBe(1);
      expect(win.statuses[win.statuses.length - 1].subtitle).toMatch(/did not answer in time/);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('Startup loading screen wiring', () => {
  test('startup page has a Cancel control that calls the startup cancel IPC', () => {
    const html = read('napture/startup-ui.html');
    expect(html).toContain('id="startup-cancel"');
    expect(html).toContain('data-i18n="startup_sync_cancel"');
    const page = read('napture/pages/startup-page.js');
    expect(page).toContain("getElementById('startup-cancel')");
    expect(page).toContain('cancelSync');
    expect(page).toContain('progress.percent');
    const preload = read('napture/startup-preload.js');
    expect(preload).toContain("ipcRenderer.invoke('startup:cancel-sync')");
    const fallback = read('napture/startup-ui.js');
    expect(fallback).toContain('id="startup-cancel"');
  });

  test('main waits for the startup sync before opening the browser window', () => {
    const main = read('napture/main.js');
    const runIndex = main.indexOf('await startupSync.run()');
    const browserIndex = main.indexOf('if (!setupPending || !openOnboardingWindow()) createBrowserWindow();');
    expect(runIndex).toBeGreaterThan(0);
    expect(browserIndex).toBeGreaterThan(runIndex);
    expect(main).toContain("ipcMain.handle('startup:cancel-sync'");
    expect(main.indexOf('await startupSync.run()')).toBeLessThan(main.indexOf('syncEngine.startBackgroundSync();'));
    // Progress from the engine reaches the startup screen while it waits.
    expect(main).toMatch(/function sendSyncProgress\(data\)[\s\S]*startupSync\.isRunning\(\)[\s\S]*progressToStartupStatus\(data\)/);
  });
});
