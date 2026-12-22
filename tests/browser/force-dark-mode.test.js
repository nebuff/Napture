const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '../..');
const forceDarkMode = require('../../napture/force-dark-mode');

describe('force dark mode setting defaults and markup', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  test('is off by default in Settings, reset defaults and sync defaults', () => {
    const settingsUi = require('../../napture/settings-ui');
    expect(settingsUi.getDefaultSettings().forceDarkMode).toBe(false);

    const resetDefaults = fs.readFileSync(path.join(root, 'napture/main/ipc/settings.js'), 'utf8');
    const syncDefaults = fs.readFileSync(path.join(root, 'napture/db/sync-engine.js'), 'utf8');
    expect(resetDefaults).toContain('forceDarkMode: false');
    expect(syncDefaults).toContain('forceDarkMode: false');
  });

  test('renders the toggle with a Beta badge in Appearance', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = buildSettingsPage();

    expect(html).toContain('id="setting-forceDarkMode"');
    expect(html).toContain('Force dark mode <span class="beta-badge">Beta</span>');
    expect(html).not.toMatch(/id="setting-forceDarkMode"[^>]*checked/);

    const appearanceStart = html.indexOf('id="sec-appearance"');
    const appearanceEnd = html.indexOf('<!-- SECTION:', appearanceStart + 1);
    const appearance = html.slice(appearanceStart, appearanceEnd);
    expect(appearance).toContain('id="setting-forceDarkMode"');
    expect(appearance).toContain('<span class="beta-badge">Beta</span>');
    expect(html).toContain('.beta-badge');
  });

  test('has a label and description in all three languages', () => {
    const i18n = require('../../napture/i18n');
    for (const lang of ['en-US', 'en-CA', 'cute']) {
      for (const key of ['force_dark_mode_label', 'force_dark_mode_desc']) {
        expect(typeof i18n.t(key, lang)).toBe('string');
        expect(i18n.t(key, lang)).not.toBe(key);
      }
    }
    expect(i18n.t('force_dark_mode_label', 'en-US')).toBe('Force dark mode');
  });

  test('is listed in the settings page mapping, preferences IPC and reset flow', () => {
    const page = fs.readFileSync(path.join(root, 'napture/pages/settings-page.js'), 'utf8');
    const preferences = fs.readFileSync(path.join(root, 'napture/main/ipc/preferences.js'), 'utf8');
    const settingsIpc = fs.readFileSync(path.join(root, 'napture/main/ipc/settings.js'), 'utf8');
    const mainSource = fs.readFileSync(path.join(root, 'napture/main.js'), 'utf8');

    expect(page).toContain("'setting-forceDarkMode': 'forceDarkMode'");
    expect(preferences).toContain("key === 'forceDarkMode'");
    expect(preferences).toContain('onForceDarkModeSettingChanged');
    expect(settingsIpc).toContain('onForceDarkModeSettingChanged');
    expect(settingsIpc).toContain('defaults.forceDarkMode');
    expect(mainSource).toContain('forceDarkModeController');
    expect(mainSource).toContain('onForceDarkModeSettingChanged: applyForceDarkModeToAllTabs');
    // The setting uses the existing preload bridges.
    const settingsPreload = fs.readFileSync(path.join(root, 'napture/settings-preload.js'), 'utf8');
    expect(settingsPreload).toContain("ipcRenderer.invoke('save-setting'");
  });
});

describe('force dark mode toggle wiring', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  test('saves the setting when the switch changes and follows live updates', async () => {
    jest.doMock('electron', () => ({
      app: { getPath: jest.fn(() => require('os').tmpdir()) }
    }));
    jest.doMock('../../napture/db/history', () => ({
      getSetting: jest.fn(() => null),
      setSetting: jest.fn(),
      getAllSettings: jest.fn(() => ({})),
      saveAllSettings: jest.fn()
    }));

    const settingsScript = fs.readFileSync(path.join(root, 'napture/pages/settings-page.js'), 'utf8');
    const sharedUiScript = fs.readFileSync(path.join(root, 'napture/pages/shared-ui.js'), 'utf8');
    const releaseNotesScript = fs.readFileSync(path.join(root, 'napture/release-notes.js'), 'utf8');
    const html = require('../../napture/settings-ui').buildSettingsPage()
      .replace('<script src="napture://pages/release-notes.js"></script>', '<script>' + releaseNotesScript + '</script>')
      .replace('<script src="napture://pages/settings-page.js"></script>', '<script>' + settingsScript + '</script>')
      .replace('<script src="napture://pages/shared-ui.js"></script>', '<script>' + sharedUiScript + '</script>');

    const saved = [];
    const settingListeners = [];
    const api = {
      saveSetting: (key, value) => {
        saved.push({ key, value });
        return Promise.resolve(true);
      },
      getSettings: () => Promise.resolve({}),
      onSettingChanged: (callback) => { settingListeners.push(callback); return () => {}; },
      onBrowserDataImported: () => () => {},
      isDefaultBrowser: () => Promise.resolve(false),
      checkForUpdates: () => Promise.resolve({ updateAvailable: false })
    };

    const dom = new JSDOM(html, {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureAPI = new Proxy(api, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => Promise.resolve(null);
          }
        });
        window.scrollTo = () => {};
      }
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const document = dom.window.document;
      const toggle = document.getElementById('setting-forceDarkMode');
      expect(toggle).not.toBeNull();
      expect(toggle.checked).toBe(false);

      toggle.checked = true;
      toggle.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(saved).toContainEqual({ key: 'forceDarkMode', value: true });

      settingListeners.forEach((callback) => callback({ key: 'forceDarkMode', value: false }));
      expect(toggle.checked).toBe(false);
    } finally {
      dom.window.close();
    }
  });
});

describe('force dark mode controller', () => {
  function makeContents(url, methods = {}) {
    const listeners = {};
    const inserted = [];
    const removed = [];
    const contents = {
      getURL: () => url,
      isDestroyed: () => false,
      on: jest.fn((name, handler) => { listeners[name] = handler; }),
      insertCSS: jest.fn((css) => Promise.resolve('css-key')),
      removeInsertedCSS: jest.fn((key) => { removed.push(key); return Promise.resolve(); }),
      executeJavaScript: jest.fn(() => Promise.resolve(true)),
      setColorScheme: jest.fn(),
      ...methods
    };
    return { contents, listeners, inserted, removed };
  }

  test('only treats http and https pages as invertible', () => {
    expect(forceDarkMode.isInvertibleUrl('https://example.com')).toBe(true);
    expect(forceDarkMode.isInvertibleUrl('http://example.com/page')).toBe(true);
    expect(forceDarkMode.isInvertibleUrl('napture://settings')).toBe(false);
    expect(forceDarkMode.isInvertibleUrl('napture://newtab')).toBe(false);
    expect(forceDarkMode.isInvertibleUrl('napture://error?url=https://example.com')).toBe(false);
    expect(forceDarkMode.isInvertibleUrl('napture://netwatch')).toBe(false);
    expect(forceDarkMode.isInvertibleUrl('about:blank')).toBe(false);
    expect(forceDarkMode.isInvertibleUrl('file:///tmp/page.html')).toBe(false);
    expect(forceDarkMode.isInvertibleUrl('')).toBe(false);
  });

  test('dark stylesheet inverts the root and restores media and form inputs', () => {
    const css = forceDarkMode.DARK_MODE_CSS;
    expect(css).toContain('invert(1) hue-rotate(180deg)');
    expect(css).toContain('html.napture-force-dark-root img');
    expect(css).toContain('html.napture-force-dark-root video');
    expect(css).toContain('html.napture-force-dark-root iframe');
    expect(css).toContain('html.napture-force-dark-root input');
    expect(css).toContain('html.napture-force-dark-root textarea');
    expect(css).toContain('background-color: #2b2d31');
    expect(forceDarkMode.APPLY_ROOT_SCRIPT).toContain('napture-force-dark-root');
  });

  test('applies to an open tab and removes the effect cleanly when turned off', async () => {
    let enabled = true;
    const controller = forceDarkMode.createForceDarkController({ getEnabled: () => enabled });
    const { contents, removed } = makeContents('https://example.com');
    controller.wireTab(contents);
    controller.applyToContents(contents);

    expect(contents.setColorScheme).toHaveBeenCalledWith('dark');
    expect(contents.insertCSS).toHaveBeenCalledWith(forceDarkMode.DARK_MODE_CSS, { cssOrigin: 'user' });
    expect(contents.executeJavaScript).toHaveBeenCalledWith(forceDarkMode.APPLY_ROOT_SCRIPT);

    await Promise.resolve();
    enabled = false;
    controller.applyToContents(contents);
    expect(contents.setColorScheme).toHaveBeenLastCalledWith('inherit');
    expect(removed).toContain('css-key');
    expect(contents.executeJavaScript).toHaveBeenLastCalledWith(forceDarkMode.REMOVE_ROOT_SCRIPT);
  });

  test('does not apply to internal pages and removes the effect on navigation to one', async () => {
    let url = 'https://example.com';
    let enabled = true;
    const controller = forceDarkMode.createForceDarkController({ getEnabled: () => enabled });
    const { contents } = makeContents(url);
    contents.getURL = () => url;
    controller.wireTab(contents);
    controller.applyToContents(contents);
    expect(contents.insertCSS).toHaveBeenCalledTimes(1);

    url = 'napture://newtab';
    controller.applyToContents(contents);
    expect(contents.insertCSS).toHaveBeenCalledTimes(1);
    expect(contents.setColorScheme).toHaveBeenLastCalledWith('inherit');

    enabled = true;
    controller.applyToContents(contents);
    expect(contents.setColorScheme).toHaveBeenLastCalledWith('inherit');
  });

  test('falls back to CDP media feature emulation when setColorScheme is unavailable', async () => {
    let enabled = true;
    const controller = forceDarkMode.createForceDarkController({ getEnabled: () => enabled });
    const sendCommand = jest.fn(() => Promise.resolve());
    const debuggerApi = {
      isAttached: jest.fn(() => false),
      attach: jest.fn(),
      detach: jest.fn(),
      sendCommand
    };
    const { contents } = makeContents('https://example.com', {
      setColorScheme: undefined,
      debugger: debuggerApi
    });
    controller.applyToContents(contents);

    expect(debuggerApi.attach).toHaveBeenCalled();
    expect(sendCommand).toHaveBeenCalledWith('Emulation.setEmulatedMedia', {
      media: '',
      features: [{ name: 'prefers-color-scheme', value: 'dark' }]
    });

    await Promise.resolve();
    enabled = false;
    controller.applyToContents(contents);
    expect(sendCommand).toHaveBeenLastCalledWith('Emulation.setEmulatedMedia', { media: '', features: [] });
  });
});
