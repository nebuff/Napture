const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  markUpdateRestart,
  readUpdateRestart,
  consumeUpdateRestart,
  cleanupStaleUpdatePartials,
  UPDATE_RESTART_FILE
} = require('../../napture/update-session');

const REPO_ROOT = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');

let userDataDir;

beforeEach(() => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-update-session-'));
});

afterEach(() => {
  fs.rmSync(userDataDir, { recursive: true, force: true });
});

describe('update restart marker', () => {
  test('is consumed exactly once by the first launch after an update', () => {
    expect(markUpdateRestart(userDataDir)).toBe(true);
    expect(fs.existsSync(path.join(userDataDir, UPDATE_RESTART_FILE))).toBe(true);

    expect(consumeUpdateRestart(userDataDir)).toBe(true);
    expect(fs.existsSync(path.join(userDataDir, UPDATE_RESTART_FILE))).toBe(false);
    // A normal launch afterwards follows the startup preference again.
    expect(consumeUpdateRestart(userDataDir)).toBe(false);
  });

  test('stores the target version without changing the one-shot restore', () => {
    expect(markUpdateRestart(userDataDir, Date.now(), 'v0.22.10-beta')).toBe(true);
    expect(readUpdateRestart(userDataDir)).toMatchObject({
      targetVersion: '0.22.10-beta'
    });

    expect(consumeUpdateRestart(userDataDir)).toBe(true);
    expect(readUpdateRestart(userDataDir)).toBeNull();
  });

  test('a malformed marker is removed without forcing a restore', () => {
    fs.writeFileSync(path.join(userDataDir, UPDATE_RESTART_FILE), 'not json', 'utf8');

    expect(consumeUpdateRestart(userDataDir)).toBe(false);
    expect(fs.existsSync(path.join(userDataDir, UPDATE_RESTART_FILE))).toBe(false);
  });

  test('a missing marker or unwritable directory is harmless', () => {
    expect(consumeUpdateRestart(userDataDir)).toBe(false);
    expect(markUpdateRestart(path.join(userDataDir, 'missing', 'dir'))).toBe(false);
  });
});

describe('stale update partial cleanup', () => {
  test('removes only versioned update files from temp', () => {
    const deb = path.join(userDataDir, 'napture-update-0.22.9-beta-napture.deb');
    const zip = path.join(userDataDir, 'napture-update-0.22.9-beta.zip');
    const unlocked = path.join(userDataDir, 'napture-update-0.22.9-beta.ready.json');
    const stagedDir = path.join(userDataDir, 'napture-update-0.22.9-beta-files');
    const unrelated = path.join(userDataDir, 'keep.zip');
    const extractDir = path.join(userDataDir, 'napture-update-files');
    fs.writeFileSync(deb, 'partial');
    fs.writeFileSync(zip, 'partial');
    fs.writeFileSync(unlocked, '{}');
    fs.writeFileSync(unrelated, 'keep');
    fs.mkdirSync(stagedDir);
    fs.writeFileSync(path.join(stagedDir, 'staged.js'), 'old');
    fs.mkdirSync(extractDir);

    expect(cleanupStaleUpdatePartials(userDataDir)).toBe(4);

    expect(fs.existsSync(deb)).toBe(false);
    expect(fs.existsSync(zip)).toBe(false);
    expect(fs.existsSync(unlocked)).toBe(false);
    expect(fs.existsSync(stagedDir)).toBe(false);
    expect(fs.existsSync(unrelated)).toBe(true);
    expect(fs.statSync(extractDir).isDirectory()).toBe(true);
  });

  test('cleans temporary downloads only after the updated version starts', () => {
    const main = read('napture/main.js') + read('napture/main/updater.js');
    const start = main.indexOf("ipcMain.handle('consume-update-restart'");
    const end = main.indexOf("ipcMain.handle('check-for-updates'", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = main.slice(start, end);

    expect(body).toContain('readUpdateRestart(');
    expect(body).toContain('consumeUpdateRestart(');
    expect(body).toContain('cleanupStaleUpdatePartials(updateCacheDirectory())');
    expect(body).toContain('marker.targetVersion === runningVersion');
    expect(body).toContain('app.getVersion()');
  });
});

describe('update restart restore wiring', () => {
  test('the browser window restores the saved session after an update', () => {
    const renderer = read('napture/renderer/renderer.js');
    expect(renderer).toContain('consumeUpdateRestart()');
    expect(renderer).toContain("(mode !== 'restore_none') || restoreAfterUpdate");
  });

  test('the browser preload exposes the one-shot marker only', () => {
    expect(read('napture/preload.js')).toContain("consumeUpdateRestart: () => ipcRenderer.invoke('consume-update-restart')");
    // Tab views render web pages; they must not be able to consume the marker.
    expect(read('napture/tab-preload.js')).not.toContain('consume-update-restart');
  });

  test('an update restart saves tabs and writes the marker', () => {
    const main = read('napture/main.js') + read('napture/main/updater.js');
    const start = main.indexOf('function prepareUpdateRestart()');
    expect(start).toBeGreaterThan(-1);
    const body = main.slice(start, main.indexOf('\n}', start));
    expect(body).toContain('saveCurrentSessionFromMain()');
    expect(body).toContain('markUpdateRestart(');
    // The target version lets the next launch verify the update really landed.
    expect(body).toContain('latestUpdateInfo && latestUpdateInfo.version');
  });
});
