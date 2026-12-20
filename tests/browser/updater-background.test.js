const { EventEmitter } = require('events');
const AdmZip = require('adm-zip');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '../..');
const ASSET_NAME = 'napture-0.24.0-x64-linux-update.zip';

jest.setTimeout(30000);

function waitFor(predicate, timeoutMs = 6000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (predicate()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error('Timed out waiting for background update'));
      setTimeout(check, 20);
    };
    check();
  });
}

function startReleaseServer(zipBytes) {
  const assetPath = '/' + ASSET_NAME;
  const counts = { asset: 0, signature: 0 };
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === assetPath) {
      counts.asset += 1;
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zipBytes.length, Connection: 'close' });
      res.end(zipBytes);
      return;
    }
    if (pathname === assetPath + '.sig') {
      counts.signature += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain', Connection: 'close' });
      res.end('test-signature');
      return;
    }
    res.writeHead(404, { Connection: 'close' });
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        counts,
        close: () => new Promise((done) => server.close(done))
      });
    });
  });
}

function mockReleaseApi(release) {
  return jest.spyOn(https, 'get').mockImplementation((url, options, callback) => {
    const req = new EventEmitter();
    req.setTimeout = jest.fn();
    req.destroy = jest.fn();
    setImmediate(() => {
      const res = new EventEmitter();
      res.statusCode = 200;
      res.setEncoding = jest.fn();
      callback(res);
      setImmediate(() => {
        res.emit('data', JSON.stringify([release]));
        res.emit('end');
      });
    });
    return req;
  });
}

describe('background update download and fast finalize', () => {
  let tempRoot;
  let server;
  let httpsSpy;
  let spawnSpy;
  let verifySpy;
  let handlers;
  let events;
  let windows;
  let app;
  let deps;
  let updaterApi;

  beforeEach(async () => {
    jest.resetModules();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-background-update-'));
    fs.mkdirSync(path.join(tempRoot, 'temp'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'userData'), { recursive: true });

    const zip = new AdmZip();
    zip.addFile('napture/marker.txt', Buffer.from('updated files'));
    server = await startReleaseServer(zip.toBuffer());

    const release = {
      tag_name: 'v0.24.0',
      name: 'Napture 0.24.0',
      body: 'Background updates',
      prerelease: false,
      draft: false,
      html_url: 'https://github.com/nebuff/Napture/releases/tag/v0.24.0',
      assets: [{
        name: ASSET_NAME,
        size: zip.toBuffer().length,
        browser_download_url: `${server.baseUrl}/${ASSET_NAME}`
      }]
    };
    httpsSpy = mockReleaseApi(release);

    const signature = require('../../napture/update-signature');
    verifySpy = jest.spyOn(signature, 'verifyUpdateSignature').mockReturnValue({ ok: true });
    spawnSpy = jest.spyOn(childProcess, 'spawn').mockReturnValue({ unref: jest.fn() });

    handlers = {};
    events = [];
    windows = [];
    class FakeBrowserWindow extends EventEmitter {
      constructor(options) {
        super();
        this.options = options;
        this.webContents = new EventEmitter();
        this.webContents.send = jest.fn();
        this.webContents.setWindowOpenHandler = jest.fn();
        this.webContents.isDestroyed = () => false;
        windows.push(this);
      }
      loadFile(file) { this.loadedFile = file; }
      isDestroyed() { return false; }
      close() { this.emit('closed'); }
      destroy() {}
      hide() {}
      static getAllWindows() { return windows.slice(); }
    }

    app = {
      isPackaged: false,
      getVersion: () => '0.23.0',
      getPath: (name) => {
        if (name === 'temp') return path.join(tempRoot, 'temp');
        if (name === 'userData') return path.join(tempRoot, 'userData');
        if (name === 'downloads') return path.join(tempRoot, 'downloads');
        return tempRoot;
      },
      getAppPath: () => path.join(tempRoot, 'app'),
      exit: jest.fn(),
      quit: jest.fn(),
      relaunch: jest.fn()
    };

    const settings = {};
    deps = {
      app,
      BrowserWindow: FakeBrowserWindow,
      ipcMain: { handle: jest.fn((channel, fn) => { handlers[channel] = fn; }) },
      shell: {},
      dialog: { showMessageBox: jest.fn() },
      fs,
      path,
      clipboard: { writeText: jest.fn() },
      t: (key) => key,
      getSetting: jest.fn((key, fallback) => (key in settings ? settings[key] : fallback)),
      setSetting: jest.fn((key, value) => { settings[key] = value; }),
      browserWindows: new Set(),
      getAllBrowserSessions: () => [],
      saveCurrentSessionFromMain: jest.fn(),
      getSettingsWindow: () => null,
      getIsImporting: () => false,
      getAppLang: () => 'en-US',
      getDevUpdateOverride: () => null,
      broadcastToAllRenderers: jest.fn((channel, payload) => {
        if (channel === 'update-download-state') events.push(payload);
      })
    };

    updaterApi = require('../../napture/main/updater')(deps);
  });

  afterEach(async () => {
    if (httpsSpy) httpsSpy.mockRestore();
    if (spawnSpy) spawnSpy.mockRestore();
    if (verifySpy) verifySpy.mockRestore();
    if (server) await server.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('downloads and extracts once, then install reuses the ready files without another download', async () => {
    const checked = await handlers['check-for-updates']();
    expect(checked.updateAvailable).toBe(true);
    expect(checked.background_download.state).toBe('downloading');

    await waitFor(() => events.some((event) => event.state === 'ready' && event.version === '0.24.0'));

    const stagedFile = path.join(
      tempRoot, 'userData', 'update-cache', 'napture-update-0.24.0-files', 'napture', 'marker.txt'
    );
    expect(fs.readFileSync(stagedFile, 'utf8')).toBe('updated files');
    expect(server.counts.asset).toBe(1);
    // The downloaded update waits for the user: one popup, no install, no restart.
    expect(windows).toHaveLength(1);
    expect(windows[0].loadedFile).toMatch(/update-prompt\.html$/);
    expect(windows[0].options.webPreferences.preload).toMatch(/update-prompt-preload\.js$/);
    expect(app.exit).not.toHaveBeenCalled();
    expect(spawnSpy).not.toHaveBeenCalled();

    // A later check reports the cached update as ready and does not redownload
    // or open a second popup for the same release.
    const secondCheck = await handlers['check-for-updates']();
    expect(secondCheck.background_download.state).toBe('ready');
    expect(server.counts.asset).toBe(1);
    expect(windows).toHaveLength(1);

    // Only the user's install action applies the staged files and restarts.
    await handlers['install-update']();
    expect(server.counts.asset).toBe(1);
    expect(deps.saveCurrentSessionFromMain).toHaveBeenCalledTimes(1);
    expect(spawnSpy).toHaveBeenCalled();
    expect(app.exit).toHaveBeenCalledWith(0);
    const updaterWin = windows.find((win) => /updater\.html$/.test(win.loadedFile || ''));
    expect(updaterWin).toBeTruthy();
    expect(updaterWin.webContents.send).toHaveBeenCalledWith(
      'update-download-progress',
      expect.objectContaining({ isExtracting: true })
    );
    expect(updaterApi.isUpdating()).toBe(true);
  });

  test('reports a failed background download and retries it on the next check', async () => {
    // The mock verifier rejects the first package, so its download fails.
    verifySpy.mockReturnValue({ ok: false, reason: 'signature-mismatch' });

    const checked = await handlers['check-for-updates']();
    expect(checked.updateAvailable).toBe(true);
    await waitFor(() => events.some((event) => event.state === 'error'));
    const failed = events.find((event) => event.state === 'error');
    expect(failed.error).toContain('could not be verified');
    expect(events.some((event) => event.state === 'ready')).toBe(false);
    expect(server.counts.asset).toBe(1);

    // The next check retries the download and can finish when verification passes.
    verifySpy.mockReturnValue({ ok: true });
    const retried = await handlers['check-for-updates']();
    expect(retried.updateAvailable).toBe(true);
    expect(retried.background_download.state).toBe('downloading');
    await waitFor(() => events.some((event) => event.state === 'ready'));
    expect(server.counts.asset).toBe(2);
  });

  test('never installs automatically even when an old autoInstallUpdates setting is stored', async () => {
    deps.getSetting.mockImplementation((key, fallback) => (
      key === 'autoInstallUpdates' ? true : fallback
    ));

    const checked = await handlers['check-for-updates']();
    expect(checked.updateAvailable).toBe(true);
    await waitFor(() => events.some((event) => event.state === 'ready' && event.version === '0.24.0'));

    // The downloaded update waits for a click: popup is shown, nothing restarts.
    expect(server.counts.asset).toBe(1);
    expect(windows).toHaveLength(1);
    expect(windows[0].loadedFile).toMatch(/update-prompt\.html$/);
    expect(spawnSpy).not.toHaveBeenCalled();
    expect(deps.saveCurrentSessionFromMain).not.toHaveBeenCalled();
    expect(app.exit).not.toHaveBeenCalled();
    expect(updaterApi.isUpdating()).toBe(false);
  });

  test('dismissing the popup keeps the update ready and does not show it again', async () => {
    await handlers['check-for-updates']();
    await waitFor(() => events.some((event) => event.state === 'ready'));
    expect(windows).toHaveLength(1);
    expect(app.exit).not.toHaveBeenCalled();

    await handlers['dismiss-update-prompt']();
    const checked = await handlers['check-for-updates']();
    expect(checked.background_download.state).toBe('ready');
    expect(windows).toHaveLength(1);
    expect(server.counts.asset).toBe(1);
    expect(spawnSpy).not.toHaveBeenCalled();
    expect(app.exit).not.toHaveBeenCalled();
  });

  test('does not download or show the popup when auto download is off', async () => {
    deps.getSetting.mockImplementation((key, fallback) => (
      key === 'autoDownloadUpdates' ? false : fallback
    ));

    const checked = await handlers['check-for-updates']();
    expect(checked.updateAvailable).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(server.counts.asset).toBe(0);
    expect(events.some((event) => event.state === 'ready')).toBe(false);
    expect(windows).toHaveLength(0);
    expect(app.exit).not.toHaveBeenCalled();
  });

  test('turning auto download on after an update is found starts the download and popup', async () => {
    let autoDownload = false;
    deps.getSetting.mockImplementation((key, fallback) => (
      key === 'autoDownloadUpdates' ? autoDownload : fallback
    ));

    const checked = await handlers['check-for-updates']();
    expect(checked.updateAvailable).toBe(true);
    expect(server.counts.asset).toBe(0);
    expect(windows).toHaveLength(0);

    autoDownload = true;
    expect(updaterApi.applyAutoDownloadSetting()).toBe(true);
    await waitFor(() => events.some((event) => event.state === 'ready'));
    expect(server.counts.asset).toBe(1);
    expect(windows).toHaveLength(1);
    expect(windows[0].loadedFile).toMatch(/update-prompt\.html$/);
    expect(app.exit).not.toHaveBeenCalled();
  });

  test('the auto-download toggle replaces the old auto-install toggle', () => {
    const prefs = fs.readFileSync(path.join(REPO_ROOT, 'napture/main/ipc/preferences.js'), 'utf8');
    const settingsUi = fs.readFileSync(path.join(REPO_ROOT, 'napture/settings-ui.js'), 'utf8');
    const settingsPage = fs.readFileSync(path.join(REPO_ROOT, 'napture/pages/settings-page.js'), 'utf8');
    const main = fs.readFileSync(path.join(REPO_ROOT, 'napture/main.js'), 'utf8');
    const updaterSource = fs.readFileSync(path.join(REPO_ROOT, 'napture/main/updater.js'), 'utf8');
    expect(settingsUi).toContain("id: 'setting-autoDownloadUpdates'");
    expect(settingsUi).toContain('auto_download_updates');
    expect(settingsUi).not.toContain('setting-autoInstallUpdates');
    expect(settingsUi).not.toContain('auto_install_updates');
    expect(settingsPage).toContain("'setting-autoDownloadUpdates': 'autoDownloadUpdates'");
    expect(settingsPage).not.toContain("'setting-autoInstallUpdates'");
    expect(prefs).toContain("key === 'autoDownloadUpdates'");
    expect(prefs).not.toContain('autoInstallUpdates');
    expect(main).toContain('updater.applyAutoDownloadSetting()');
    expect(main).not.toContain('triggerAutoInstallIfReady');
    expect(updaterSource).not.toContain('maybeAutoInstallReadyUpdate');
    expect(updaterSource).not.toContain('autoInstallUpdates');
    expect(updaterApi.triggerAutoInstallIfReady).toBeUndefined();
  });
});
