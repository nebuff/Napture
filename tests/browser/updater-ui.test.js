const { getUpdaterHtml: buildUpdaterHtml } = require('../../napture/updater-ui');
const vm = require('vm');
const fs = require('fs');
const nodePath = require('path');
const { JSDOM } = require('jsdom');
const { getFirstInlineScript } = require('./helpers/inline-script');

// The page now loads its code from files written next to updater.html. jsdom
// does not fetch them, so the test puts that code back into the document it
// gives to the script engine.
const pageDir = nodePath.resolve(__dirname, '../../napture/pages');
function getUpdaterHtml(...args) {
  return buildUpdaterHtml(...args).replace(/<script src="([a-z-]+\.js)"><\/script>/g, (tag, name) => {
    if (name === 'locale.js') {
      return '<script>' + require('../../napture/i18n').clientLocaleCode('en-US') + '</script>';
    }
    const file = nodePath.join(pageDir, name);
    let exists = false;
    try { exists = fs.existsSync(file); } catch (e) { exists = false; }
    if (!exists) return tag;
    return '<script>' + fs.readFileSync(file, 'utf8').replace(/<\/script>/g, '<\\/script>') + '</script>';
  });
}

describe('Updater UI (getUpdaterHtml)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders valid updater HTML document', () => {
    const html = getUpdaterHtml();

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Napture updating');
    expect(html).toContain('progress-bar');
    expect(html).toContain('status-title');
    expect(html).toContain('status-subtitle');
  });

  it('embeds logo image tag when logoBase64 parameter is supplied', () => {
    const fakeLogo = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const html = getUpdaterHtml(fakeLogo);

    expect(html).toContain('class="brand-logo"');
    expect(html).toContain(fakeLogo);
  });

  it('replaces LOGO_PLACEHOLDER with empty string when logoBase64 is omitted', () => {
    const html = getUpdaterHtml();

    expect(html).not.toContain('{{LOGO_PLACEHOLDER}}');
  });

  it('contains embedded client script that parses syntax cleanly', () => {
    const html = getUpdaterHtml();
    const scriptCode = getFirstInlineScript(html);

    expect(() => {
      new vm.Script(scriptCode);
    }).not.toThrow();
  });

  it('inlines design tokens instead of linking a stylesheet it cannot resolve', () => {
    const html = getUpdaterHtml();

    // The document is loaded from userData, so a relative stylesheet would be
    // a 404 and every var(--nb-*) would collapse the layout.
    expect(html).not.toContain('href="styles/design-system.css"');
    expect(html).not.toContain('fonts.googleapis.com');
    expect(html).toContain('--nb-accent:');
    expect(html).toContain('--nb-text-primary:');
    expect(html).not.toContain('{{TOKENS}}');
  });

  it('shows how much of the update was already downloaded when it resumes', () => {
    let progressCb = null;
    const dom = new JSDOM(getUpdaterHtml(), {
      runScripts: 'dangerously',
      beforeParse(window) {
        window.naptureAPI = {
          onUpdateDownloadProgress: (cb) => { progressCb = cb; },
          onUpdateDownloadError: () => {},
          onUpdateDownloadCancelled: () => {},
          cancelUpdate: async () => ({ cancelled: true })
        };
      }
    });

    progressCb({
      percent: 42,
      receivedBytes: 42 * 1024 * 1024,
      totalBytes: 100 * 1024 * 1024,
      speedBps: 1024 * 1024,
      remainingSeconds: 60,
      resumedFromBytes: 42 * 1024 * 1024,
      isExtracting: false
    });

    expect(dom.window.document.getElementById('status-title').textContent).toBe('Resuming update');
    expect(dom.window.document.getElementById('status-subtitle').textContent).toBe('Resuming from 42.0 MB already downloaded.');
    dom.window.close();
  });

  it('offers a cancel control wired to the preload bridge', () => {
    const html = getUpdaterHtml();

    expect(html).toContain('id="cancel-btn"');
    expect(html).toContain('cancelUpdate()');
    expect(html).toContain('onUpdateDownloadCancelled');
  });

  it('shows the version chip when a version is supplied', () => {
    const html = getUpdaterHtml(undefined, 'v0.22.10-beta');

    expect(html).toContain('<span class="version-chip">v0.22.10-beta</span>');
    expect(html).not.toContain('{{VERSION_PLACEHOLDER}}');
  });

  it('omits the version chip when no version is supplied', () => {
    const html = getUpdaterHtml();

    expect(html).not.toContain('class="version-chip"');
    expect(html).not.toContain('{{VERSION_PLACEHOLDER}}');
  });

  it('reads updater-ui.html from disk if it exists', () => {
    const customHtml = '<html><body>Custom Updater {{LOGO_PLACEHOLDER}}</body></html>';
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs, 'readFileSync').mockReturnValue(customHtml);

    const fakeLogo = 'iVBORw0KGgo=';
    const html = getUpdaterHtml(fakeLogo);

    expect(fs.existsSync).toHaveBeenCalled();
    expect(fs.readFileSync).toHaveBeenCalled();
    expect(html).toContain('Custom Updater');
    expect(html).toContain('class="brand-logo"');
    expect(html).not.toContain('{{LOGO_PLACEHOLDER}}');
  });

  it('uses FALLBACK_HTML if updater-ui.html does not exist on disk', () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(false);
    jest.spyOn(fs, 'readFileSync');

    const html = getUpdaterHtml();

    expect(fs.existsSync).toHaveBeenCalled();
    expect(fs.readFileSync).not.toHaveBeenCalled();
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Napture updating');
    expect(html).toContain('progress-bar');
  });

  it('handles fs errors gracefully, logging to console.error and returning fallback html', () => {
    jest.spyOn(fs, 'existsSync').mockImplementation(() => {
      throw new Error('Fake FS error');
    });
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const html = getUpdaterHtml();

    expect(errorSpy).toHaveBeenCalledWith('Failed to read updater-ui.html for updater:', expect.any(Error));
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Napture updating');
    expect(html).toContain('progress-bar');
  });
});

describe('Update available prompt (getUpdatePromptHtml)', () => {
  const { getUpdatePromptHtml } = require('../../napture/update-prompt-ui');

  it('renders an update-available card with Later and Restart and Update buttons', () => {
    const html = getUpdatePromptHtml('', 'v0.24.0');

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Update available');
    expect(html).toContain('id="update-later-btn"');
    expect(html).toContain('id="update-install-btn"');
    expect(html).toContain('Restart and Update');
    expect(html).toContain('<span class="version-chip">v0.24.0</span>');
    expect(html).not.toContain('{{LOGO_PLACEHOLDER}}');
    expect(html).not.toContain('{{VERSION_PLACEHOLDER}}');
    expect(html).toContain('--nb-accent:');
  });

  it('starts the install only when the user clicks Restart and Update', () => {
    const pageScript = fs.readFileSync(nodePath.join(pageDir, 'update-prompt-page.js'), 'utf8');
    const html = getUpdatePromptHtml('', 'v0.24.0').replace(
      /<script src="update-prompt-page\.js"><\/script>/,
      '<script>' + pageScript + '</script>'
    );
    const calls = [];
    const dom = new JSDOM(html, {
      runScripts: 'dangerously',
      beforeParse(window) {
        window.naptureAPI = {
          installUpdate: async () => { calls.push('install'); return { cancelled: true }; },
          dismissUpdatePrompt: async () => { calls.push('dismiss'); }
        };
      }
    });

    expect(calls).toEqual([]);
    dom.window.document.getElementById('update-later-btn').click();
    expect(calls).toEqual(['dismiss']);
    dom.window.document.getElementById('update-install-btn').click();
    expect(calls).toEqual(['dismiss', 'install']);
    expect(dom.window.document.getElementById('update-install-btn').textContent).toBe('Installing...');
    dom.window.close();
  });
});

describe('Force Updater (buildForceUpdatePage & napture://update-force)', () => {
  const { buildForceUpdatePage } = require('../../napture/protocol-handler');

  // jsdom and the script engine do not fetch napture://, so the test reads the
  // page script and puts the data block values in place of the JSON.parse line.
  function getForcePageCode() {
    const html = buildForceUpdatePage();
    const data = /id="page-data">([\s\S]*?)<\/script>/.exec(html)[1];
    const code = fs
      .readFileSync(nodePath.join(pageDir, 'force-update-page.js'), 'utf8')
      .replace(/^var PAGE_DATA = .*$/m, 'var PAGE_DATA = ' + data + ';');
    return { html, code };
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders valid force update HTML document with basic text and no icons or fancy fonts', () => {
    const html = buildForceUpdatePage();

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('Napture Force Update');
    expect(html).toContain('id="status"');
    expect(html).toContain('Checking for updates...');
    expect(html).toContain('Napture is up to date');
    // Ensure no external fancy font stylesheets or image/icon tags
    expect(html).not.toContain('href="https://fonts.googleapis.com');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<svg');
    expect(html).toContain('font-family: sans-serif;');
  });

  it('loads its script from a file and keeps the text in the data block', () => {
    const html = buildForceUpdatePage();

    expect(html).toContain('<script src="napture://pages/force-update-page.js"></script>');
    expect(html.toLowerCase()).not.toContain('<script>');
    expect(html).toContain('id="page-data"');
    expect(html).toContain('Content-Security-Policy');

    const data = JSON.parse(/id="page-data">([\s\S]*?)<\/script>/.exec(html)[1]);
    for (const key of [
      'force_update_api_unavailable',
      'force_update_found_prefix',
      'force_update_new_version',
      'force_update_installing',
      'force_update_check_failed',
      'force_update_up_to_date',
      'force_update_error',
      'force_update_unknown_error'
    ]) {
      expect(typeof data[key]).toBe('string');
    }
  });

  it('contains embedded client script that parses cleanly into vm.Script without syntax errors', () => {
    const { code: scriptCode } = getForcePageCode();

    expect(() => {
      new vm.Script(scriptCode);
    }).not.toThrow();
  });

  it('automatically triggers installUpdate when an update is available', async () => {
    const { code: scriptCode } = getForcePageCode();

    const mockStatusEl = { textContent: '' };

    let checkCalled = false;
    let installCalled = false;

    const mockContext = {
      document: {
        getElementById: (id) => (id === 'status' ? mockStatusEl : null),
        readyState: 'complete',
        addEventListener: jest.fn()
      },
      window: {
        naptureAPI: {
          checkForUpdates: jest.fn().mockImplementation(async () => {
            checkCalled = true;
            return { updateAvailable: true, version: '1.2.0', download_url: '/updates/v1.2.0.zip' };
          }),
          installUpdate: jest.fn().mockImplementation(async () => {
            installCalled = true;
            return { success: true };
          })
        }
      },
      setTimeout: (fn) => fn()
    };

    vm.createContext(mockContext);
    vm.runInContext(scriptCode, mockContext);

    // Allow async execution to settle
    await new Promise((r) => setTimeout(r, 50));

    expect(checkCalled).toBe(true);
    expect(installCalled).toBe(true);
    expect(mockStatusEl.textContent).toContain('Update found (v1.2.0). Installing update...');
  });

  it('displays basic text "Napture is up to date" and does NOT call installUpdate when on latest version', async () => {
    const { code: scriptCode } = getForcePageCode();

    const mockStatusEl = { textContent: '' };

    let checkCalled = false;
    let installCalled = false;

    const mockContext = {
      document: {
        getElementById: (id) => (id === 'status' ? mockStatusEl : null),
        readyState: 'complete',
        addEventListener: jest.fn()
      },
      window: {
        naptureAPI: {
          checkForUpdates: jest.fn().mockImplementation(async () => {
            checkCalled = true;
            return { updateAvailable: false };
          }),
          installUpdate: jest.fn().mockImplementation(async () => {
            installCalled = true;
            return { success: true };
          })
        }
      },
      setTimeout: (fn) => fn()
    };

    vm.createContext(mockContext);
    vm.runInContext(scriptCode, mockContext);

    await new Promise((r) => setTimeout(r, 50));

    expect(checkCalled).toBe(true);
    expect(installCalled).toBe(false);
    expect(mockStatusEl.textContent).toBe('Napture is up to date');
  });

  it('displays basic error text when update check encounters an error', async () => {
    const { code: scriptCode } = getForcePageCode();

    const mockStatusEl = { textContent: '' };

    const mockContext = {
      document: {
        getElementById: (id) => (id === 'status' ? mockStatusEl : null),
        readyState: 'complete',
        addEventListener: jest.fn()
      },
      window: {
        naptureAPI: {
          checkForUpdates: jest.fn().mockResolvedValue({ error: 'Connection refused by server' }),
          installUpdate: jest.fn()
        }
      },
      setTimeout: (fn) => fn()
    };

    vm.createContext(mockContext);
    vm.runInContext(scriptCode, mockContext);

    await new Promise((r) => setTimeout(r, 50));

    expect(mockStatusEl.textContent).toContain('Unable to check for updates: Connection refused by server');
  });

  it('gracefully handles missing naptureAPI', async () => {
    const { code: scriptCode } = getForcePageCode();

    const mockStatusEl = { textContent: '' };

    const mockContext = {
      document: {
        getElementById: (id) => (id === 'status' ? mockStatusEl : null),
        readyState: 'complete',
        addEventListener: jest.fn()
      },
      window: {},
      setTimeout: (fn) => fn()
    };

    vm.createContext(mockContext);
    vm.runInContext(scriptCode, mockContext);

    await new Promise((r) => setTimeout(r, 50));

    expect(mockStatusEl.textContent).toBe('Updater API not available.');
  });
});
