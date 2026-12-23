const { EventEmitter } = require('events');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');

let mockStoredSettings = {};

jest.mock('electron', () => ({
  app: { getPath: jest.fn(() => require('os').tmpdir()) }
}));

jest.mock('../../napture/db/history', () => ({
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
  getAllSettings: jest.fn(() => mockStoredSettings),
  saveAllSettings: jest.fn()
}));

jest.mock('../../napture/shared-utils', () => ({
  getAppVersions: () => ({
    naptureVersion: '1.0.0',
    newebChromiumVersion: 'v0.9b15265',
    electronVersion: '46.0.0-alpha.15+wvcus',
    chromiumVersion: '160.0.8195.20'
  }),
  getLogoDataUrl: () => ''
}));

const {
  FLATPAK_APP_ID,
  FLATPAK_INFO_PATH,
  FLATPAK_UPDATES_MESSAGE,
  isFlatpak,
  openPathViaPortal,
  shellForFlatpak
} = require('../../napture/flatpak');

function mockEmptyReleaseApi() {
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
        res.emit('data', '[]');
        res.emit('end');
      });
    });
    return req;
  });
}

describe('Flatpak runtime detection', () => {
  test('detects the FLATPAK_ID environment variable', () => {
    expect(isFlatpak({ FLATPAK_ID: FLATPAK_APP_ID }, () => false)).toBe(true);
    expect(isFlatpak({ FLATPAK_ID: '   ' }, () => false)).toBe(false);
    expect(isFlatpak({}, () => false)).toBe(false);
  });

  test('detects the /.flatpak-info file', () => {
    const seen = [];
    const exists = (target) => {
      seen.push(target);
      return target === FLATPAK_INFO_PATH;
    };
    expect(isFlatpak({}, exists)).toBe(true);
    expect(seen).toContain('/.flatpak-info');
    expect(isFlatpak({}, () => false)).toBe(false);
  });

  test('survives an fs error while probing the sandbox file', () => {
    expect(isFlatpak({}, () => { throw new Error('EACCES'); })).toBe(false);
  });
});

describe('Flatpak portal helpers', () => {
  test('leaves the shell untouched outside Flatpak', () => {
    const shell = { openPath: jest.fn(), showItemInFolder: jest.fn() };
    expect(shellForFlatpak(shell, false)).toBe(shell);
  });

  test('opens files through the xdg-open portal helper inside Flatpak', async () => {
    const calls = [];
    const spawnImpl = (command, args) => {
      calls.push([command, args]);
      const child = new EventEmitter();
      setImmediate(() => child.emit('exit', 0));
      return child;
    };
    const shell = { openPath: jest.fn(() => Promise.resolve('fallback')) };
    await expect(openPathViaPortal('/home/user/Downloads/notes.pdf', shell, spawnImpl)).resolves.toBe('');
    expect(calls).toEqual([['xdg-open', ['/home/user/Downloads/notes.pdf']]]);
    expect(shell.openPath).not.toHaveBeenCalled();
  });

  test('falls back to the Electron shell when xdg-open fails', async () => {
    const spawnImpl = () => {
      const child = new EventEmitter();
      setImmediate(() => child.emit('error', new Error('ENOENT')));
      return child;
    };
    const shell = { openPath: jest.fn(() => Promise.resolve('')) };
    await expect(openPathViaPortal('/home/user/Downloads', shell, spawnImpl)).resolves.toBe('');
    expect(shell.openPath).toHaveBeenCalledWith('/home/user/Downloads');
  });

  test('show in folder opens the parent directory through the portal', async () => {
    const calls = [];
    const realSpawn = require('child_process').spawn;
    const childProcess = require('child_process');
    const spawnSpy = jest.spyOn(childProcess, 'spawn').mockImplementation((command, args) => {
      calls.push([command, args]);
      const child = new EventEmitter();
      setImmediate(() => child.emit('exit', 0));
      return child;
    });
    try {
      const wrapped = shellForFlatpak({ openPath: jest.fn(), showItemInFolder: jest.fn() }, true);
      await wrapped.showItemInFolder('/home/user/Downloads/report.pdf');
      expect(calls).toEqual([['xdg-open', ['/home/user/Downloads']]]);
    } finally {
      spawnSpy.mockRestore();
      expect(typeof realSpawn).toBe('function');
    }
  });
});

describe('in-app updater is disabled inside Flatpak', () => {
  let tempRoot;
  let httpsSpy;
  let handlers;
  let originalFlatpakId;
  let originalFlatpakInfo;

  function loadUpdater() {
    handlers = {};
    const settings = {};
    const app = {
      isPackaged: true,
      getVersion: () => '1.0.0',
      getPath: (name) => {
        if (name === 'temp') return path.join(tempRoot, 'temp');
        if (name === 'userData') return path.join(tempRoot, 'userData');
        return tempRoot;
      },
      exit: jest.fn(),
      quit: jest.fn(),
      relaunch: jest.fn()
    };
    const deps = {
      app,
      BrowserWindow: { getAllWindows: () => [] },
      ipcMain: { handle: jest.fn((channel, fn) => { handlers[channel] = fn; }) },
      shell: {},
      dialog: {},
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
      broadcastToAllRenderers: jest.fn()
    };
    return require('../../napture/main/updater')(deps);
  }

  beforeEach(() => {
    jest.resetModules();
    originalFlatpakId = process.env.FLATPAK_ID;
    originalFlatpakInfo = Object.prototype.hasOwnProperty.call(process.env, 'FLATPAK_ID');
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-flatpak-'));
    fs.mkdirSync(path.join(tempRoot, 'temp'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'userData'), { recursive: true });
    httpsSpy = mockEmptyReleaseApi();
  });

  afterEach(() => {
    if (originalFlatpakInfo) process.env.FLATPAK_ID = originalFlatpakId;
    else delete process.env.FLATPAK_ID;
    if (httpsSpy) httpsSpy.mockRestore();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('check-for-updates reports the Flatpak state without network access', async () => {
    process.env.FLATPAK_ID = FLATPAK_APP_ID;
    loadUpdater();
    expect(handlers['is-flatpak']()).toBe(true);
    const result = await handlers['check-for-updates']();
    expect(result).toMatchObject({
      updateAvailable: false,
      flatpak: true,
      updatesDisabled: true,
      updateMessage: FLATPAK_UPDATES_MESSAGE,
      channel: 'stable',
      currentVersion: '1.0.0'
    });
    expect(httpsSpy).not.toHaveBeenCalled();
  });

  test('install and download handlers refuse to run inside Flatpak', async () => {
    process.env.FLATPAK_ID = FLATPAK_APP_ID;
    loadUpdater();
    await expect(handlers['install-update']()).resolves.toMatchObject({
      cancelled: true,
      disabled: true,
      reason: 'flatpak',
      message: FLATPAK_UPDATES_MESSAGE
    });
    await expect(handlers['download-update-package']()).rejects.toThrow(FLATPAK_UPDATES_MESSAGE);
    expect(httpsSpy).not.toHaveBeenCalled();
  });

  test('non-Flatpak builds still run the normal update check', async () => {
    delete process.env.FLATPAK_ID;
    loadUpdater();
    expect(handlers['is-flatpak']()).toBe(false);
    const result = await handlers['check-for-updates']();
    expect(result.flatpak).toBeUndefined();
    expect(result.updatesDisabled).toBeUndefined();
    expect(httpsSpy).toHaveBeenCalled();
  });
});

describe('settings page hides updater controls inside Flatpak', () => {
  afterEach(() => {
    mockStoredSettings = {};
  });

  test('Flatpak page shows the Flatpak message and no update check, channel or auto-download controls', () => {
    const html = require('../../napture/settings-ui').buildSettingsPage({ flatpak: true });
    expect(html).toContain('Napture updates come from Flatpak.');
    expect(html).not.toContain('id="btn-check-update"');
    expect(html).not.toContain('id="setting-updateChannel"');
    expect(html).not.toContain('id="setting-autoDownloadUpdates"');
    expect(html).toContain('"flatpak":true');
  });

  test('non-Flatpak page keeps the updater controls', () => {
    const html = require('../../napture/settings-ui').buildSettingsPage({ flatpak: false });
    expect(html).not.toContain('Napture updates come from Flatpak.');
    expect(html).toContain('id="btn-check-update"');
    expect(html).toContain('id="setting-updateChannel"');
    expect(html).toContain('id="setting-autoDownloadUpdates"');
    expect(html).toContain('"flatpak":false');
  });
});

describe('main process Flatpak integration', () => {
  test('uses the portal shell adapter, PipeWire camera feature and Flatpak settings flag', () => {
    const mainSource = fs.readFileSync(path.resolve(__dirname, '../../napture/main.js'), 'utf8');
    expect(mainSource).toContain('shellForFlatpak(shell, runningInFlatpak)');
    expect(mainSource).toContain('WebRtcPipeWireCamera');
    expect(mainSource).toContain('flatpak: runningInFlatpak');
    expect(mainSource).toContain('isFlatpak(process.env, fs.existsSync)');
  });

  test('preloads expose isFlatpak to renderer pages', () => {
    for (const file of ['preload.js', 'tab-preload.js']) {
      const source = fs.readFileSync(path.resolve(__dirname, '../../napture', file), 'utf8');
      expect(source).toContain("isFlatpak: () => ipcRenderer.invoke('is-flatpak')");
    }
  });
});
