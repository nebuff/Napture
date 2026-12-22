const { EventEmitter } = require('events');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');

jest.setTimeout(10000);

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

describe('updater channel follows the saved choice and installed build', () => {
  let tempRoot;
  let httpsSpy;
  let handlers;
  let settings;
  let deps;
  let app;
  let updaterApi;

  function loadUpdater(version, saved = {}) {
    settings = { ...saved };
    handlers = {};
    app = {
      isPackaged: false,
      getVersion: () => version,
      getPath: (name) => {
        if (name === 'temp') return path.join(tempRoot, 'temp');
        if (name === 'userData') return path.join(tempRoot, 'userData');
        return tempRoot;
      },
      exit: jest.fn(),
      quit: jest.fn(),
      relaunch: jest.fn()
    };
    deps = {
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
    updaterApi = require('../../napture/main/updater')(deps);
    return updaterApi;
  }

  beforeEach(() => {
    jest.resetModules();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-channel-'));
    fs.mkdirSync(path.join(tempRoot, 'temp'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'userData'), { recursive: true });
    httpsSpy = mockEmptyReleaseApi();
  });

  afterEach(() => {
    if (httpsSpy) httpsSpy.mockRestore();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('a fresh beta build starts on beta and saves that default', async () => {
    loadUpdater('1.2.3-beta.2');
    const checked = await handlers['check-for-updates']();
    expect(checked.channel).toBe('beta');
    expect(settings.updateChannel).toBe('beta');
  });

  test('a fresh stable build starts on stable and saves that default', async () => {
    loadUpdater('1.2.3');
    const checked = await handlers['check-for-updates']();
    expect(checked.channel).toBe('stable');
    expect(settings.updateChannel).toBe('stable');
  });

  test('a stable build keeps a saved beta channel', async () => {
    loadUpdater('1.2.3', { updateChannel: 'beta' });
    const checked = await handlers['check-for-updates']();
    expect(checked.channel).toBe('beta');
    expect(settings.updateChannel).toBe('beta');
  });

  test('a beta build keeps a saved stable channel', async () => {
    loadUpdater('1.2.3-beta.1', { updateChannel: 'stable' });
    const checked = await handlers['check-for-updates']();
    expect(checked.channel).toBe('stable');
    expect(settings.updateChannel).toBe('stable');
  });

  test('an update to a new installed version does not overwrite a saved choice', async () => {
    loadUpdater('1.2.3', { updateChannel: 'stable' });
    await handlers['check-for-updates']();
    expect(settings.updateChannel).toBe('stable');
    loadUpdater('1.2.4-beta.1', { updateChannel: 'stable' });
    const checked = await handlers['check-for-updates']();
    expect(checked.channel).toBe('stable');
    expect(settings.updateChannel).toBe('stable');
  });

  test('startup sync keeps a saved channel without a network check', () => {
    const api = loadUpdater('1.2.3-beta.1', { updateChannel: 'stable' });
    expect(api.syncUpdateChannel()).toBe('stable');
    expect(settings.updateChannel).toBe('stable');
  });

  test('startup sync uses the installed default when nothing is saved', () => {
    const api = loadUpdater('1.2.3-beta.1');
    expect(api.syncUpdateChannel()).toBe('beta');
    expect(settings.updateChannel).toBe('beta');
  });

  test('main startup runs the channel sync after the database opens', () => {
    const main = fs.readFileSync(path.resolve(__dirname, '../../napture/main.js'), 'utf8');
    const start = main.indexOf("app.whenReady().then(async () => {");
    const init = main.indexOf('initDB();', start);
    const sync = main.indexOf('updater.syncUpdateChannel()', start);
    expect(start).toBeGreaterThan(-1);
    expect(init).toBeGreaterThan(start);
    expect(sync).toBeGreaterThan(init);
  });
});
