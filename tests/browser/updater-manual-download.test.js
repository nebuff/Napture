/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');

jest.mock('electron', () => ({
  app: { getPath: jest.fn(() => require('os').tmpdir()) }
}));

jest.mock('../../napture/db/history', () => ({
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
  getAllSettings: jest.fn(() => ({})),
  saveAllSettings: jest.fn()
}));

const { sanitizeInstallerName } = require('../../napture/updater-core');

// Mounting the full settings page is CPU-bound: it builds a large HTML string,
// parses it with jsdom and evaluates every page script. That routinely takes
// ~1s on an idle machine, so the default 5s per-test budget is too tight when
// this file shares the CPU with the rest of the suites in a full Jest run.
// Budget for the loaded case instead of letting worker contention flake it.
jest.setTimeout(30000);

const REPO_ROOT = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

const INSTALLER = 'napture-0.22.7-beta-x86_64-linux.rpm';
const INSTALLER_URL = `https://github.com/nebuff/Napture/releases/download/v0.22.7-beta/${INSTALLER}`;
const MANUAL_RESULT = {
  updateAvailable: true,
  manual: true,
  version: '0.22.7-beta',
  install_action: 'manual',
  installer_url: INSTALLER_URL,
  installer_name: INSTALLER,
  installer_size: 104857600,
  last_download_speed_bps: 10485760,
  release_url: 'https://github.com/nebuff/Napture/releases'
};

describe('sanitizeInstallerName', () => {
  test.each([
    [INSTALLER, INSTALLER_URL, INSTALLER],
    [null, INSTALLER_URL, INSTALLER],
    ['../../etc/passwd', null, 'passwd'],
    ['C:\\temp\\evil.exe', null, 'evil.exe'],
    ['..', null, 'napture-update'],
    ['', '', 'napture-update'],
    ['napture update (1).rpm', null, 'napture_update_1_.rpm']
  ])('sanitizes %p', (name, url, expected) => {
    expect(sanitizeInstallerName(name, url)).toBe(expected);
  });
});

describe('manual update download wiring', () => {
  const main = read('napture/main.js') + read('napture/main/updater.js');

  function handlerSource() {
    const start = main.indexOf("ipcMain.handle('download-update-package'");
    expect(start).toBeGreaterThan(-1);
    const end = main.indexOf('// --- End Auto Updater Logic ---', start);
    expect(end).toBeGreaterThan(start);
    return main.slice(start, end);
  }

  test('the main process fetches the installer into the Downloads folder', () => {
    const handler = handlerSource();
    expect(handler).toContain('downloadUpdateToFile(');
    expect(handler).toContain("app.getPath('downloads')");
    expect(handler).toContain('sanitizeInstallerName(');
    expect(handler).toContain('shell.showItemInFolder(');
    // Never download the HTML release page as if it were a package.
    expect(handler).toContain('latestUpdateInfo.installer_url');
    expect(handler).not.toContain('latestUpdateInfo.release_url');
    expect(handler).not.toContain("app.getPath('userData')");
    expect(handler).not.toMatch(/clearAll|resetAll|deleteProfile/i);
  });

  test('downloads to .part and resumes it after an interruption', () => {
    const handler = handlerSource();
    expect(handler).toContain('const partPath = `${destPath}.part`');
    expect(handler).toContain('resume: true');
    // The signature asset is named after the release asset, not the URL path.
    expect(handler).toContain('assetName: latestUpdateInfo.installer_name');
    expect(handler).toContain('fs.renameSync(partPath, destPath)');
    // A failed attempt must keep the partial file, not delete it.
    expect(handler).not.toContain('fs.unlinkSync(destPath)');
  });

  test('the preload exposes the download bridge', () => {
    expect(read('napture/preload.js')).toContain(
      "downloadUpdatePackage: () => ipcRenderer.invoke('download-update-package')"
    );
  });

  test('the settings Download button uses the in-app download before openExternal', () => {
    const settings = read('napture/settings-ui.js') + read('napture/pages/settings-page.js');
    const start = settings.indexOf("btnCheckUpdate.dataset.action === 'download'");
    expect(start).toBeGreaterThan(-1);
    const end = settings.indexOf("dataset.action === 'install'", start);
    expect(end).toBeGreaterThan(start);

    const branch = settings.slice(start, end);
    expect(branch).toContain('downloadUpdatePackage()');
    expect(branch.indexOf('downloadUpdatePackage()')).toBeLessThan(branch.indexOf('openExternal'));
    expect(branch).toContain('Retry Download');
  });

  test('the new tab update card uses the same download bridge', () => {
    expect(read('napture/renderer/renderer.js')).toContain('downloadUpdatePackage()');
  });

  test('the downloader never touches the browser profile', () => {
    const downloader = read('napture/update-download.js');
    expect(downloader).not.toMatch(/userData|history\.db|Application Support|Library/i);
  });
});

describe('settings Download button', () => {
  function makeApi(overrides = {}) {
    const base = {
      checkForUpdates: jest.fn(() => Promise.resolve(MANUAL_RESULT)),
      downloadUpdatePackage: jest.fn(() =>
        Promise.resolve({ downloaded: true, file_name: INSTALLER, file_path: '/home/user/Downloads/' + INSTALLER })
      ),
      onUpdateDownloadProgress: jest.fn(() => () => {}),
      openExternal: jest.fn(),
      getSettings: jest.fn(() => Promise.resolve({})),
      saveSetting: jest.fn(() => Promise.resolve())
    };
    return new Proxy({ ...base, ...overrides }, {
      get(target, prop) {
        if (typeof prop !== 'string') return undefined;
        if (!(prop in target)) {
          target[prop] = prop.startsWith('on')
            ? jest.fn(() => () => {})
            : jest.fn(() => Promise.resolve());
        }
        return target[prop];
      }
    });
  }

  // Parsing the settings document is the expensive half of mounting and the
  // markup does not depend on the per-test API mock, so do it once.
  let settingsPage;
  beforeAll(() => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const fs = require('fs');
    const path = require('path');
    const pageFile = (name) => fs.readFileSync(path.resolve(__dirname, '../../napture', name), 'utf8');
    // jsdom does not fetch napture://, so the page's scripts are put inline.
    const html = buildSettingsPage()
      .replace('<script src="napture://pages/release-notes.js"></script>', '<script>' + pageFile('release-notes.js') + '</script>')
      .replace('<script src="napture://pages/settings-page.js"></script>', '<script>' + pageFile('pages/settings-page.js') + '</script>')
      .replace('<script src="napture://pages/shared-ui.js"></script>', '<script>' + pageFile('pages/shared-ui.js') + '</script>');
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    settingsPage = {
      html: parsed.documentElement.innerHTML,
      // Skip the JSON data block: it is data, not code.
      scripts: Array.from(parsed.querySelectorAll('script')).filter((script) => script.type !== 'application/json').map((script) => script.textContent)
    };
  });

  function mountSettingsPage(api) {
    document.documentElement.innerHTML = settingsPage.html;
    window.naptureAPI = api;
    settingsPage.scripts.forEach((code) => window.eval(code));
  }

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const buttonText = () => document.getElementById('btn-check-update-text').textContent;
  const statusText = () => document.getElementById('update-card-status').textContent;

  test('clicking Download downloads the package instead of opening a browser', async () => {
    const api = makeApi();
    mountSettingsPage(api);
    const button = document.getElementById('btn-check-update');

    button.click();
    await flush();
    expect(api.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(buttonText()).toBe('Download');
    expect(statusText()).toContain('100.0 MB');
    // 100 MB at the 10 MB/s measured during the last download.
    expect(statusText()).toContain('about 10s at 10.0 MB/s');

    button.click();
    expect(api.downloadUpdatePackage).toHaveBeenCalledTimes(1);
    await flush();

    expect(api.openExternal).not.toHaveBeenCalled();
    expect(buttonText()).toBe('Download Again');
    expect(statusText()).toContain('Downloaded');
    expect(statusText()).toContain(INSTALLER);
  });

  test('download progress is rendered while the package downloads', async () => {
    let resolveDownload;
    let pushProgress;
    const api = makeApi({
      downloadUpdatePackage: jest.fn(() => new Promise((resolve) => { resolveDownload = resolve; })),
      onUpdateDownloadProgress: jest.fn((callback) => { pushProgress = callback; return () => {}; })
    });
    mountSettingsPage(api);
    const button = document.getElementById('btn-check-update');

    button.click();
    await flush();
    button.click();

    const progress = document.getElementById('update-card-progress');
    expect(progress.style.display).toBe('block');

    pushProgress({ percent: 42, receivedBytes: 42, totalBytes: 100 });
    expect(document.getElementById('update-progress-bar-inner').style.width).toBe('42%');
    expect(document.getElementById('update-progress-percent').textContent).toBe('42%');

    resolveDownload({ downloaded: true, file_name: INSTALLER });
    await flush();
    expect(document.getElementById('update-progress-percent').textContent).toBe('100%');
    expect(buttonText()).toBe('Download Again');
  });

  test('a release with no package still opens the release page instead', async () => {
    const releaseUrl = 'https://github.com/nebuff/Napture/releases';
    const api = makeApi({
      checkForUpdates: jest.fn(() => Promise.resolve({
        updateAvailable: true,
        manual: true,
        version: '0.22.7-beta',
        install_action: 'manual',
        installer_url: null,
        installer_name: null,
        release_url: releaseUrl
      }))
    });
    mountSettingsPage(api);
    const button = document.getElementById('btn-check-update');

    button.click();
    await flush();
    expect(buttonText()).toBe('Open Releases');

    button.click();
    await flush();
    expect(api.downloadUpdatePackage).not.toHaveBeenCalled();
    expect(api.openExternal).toHaveBeenCalledWith(releaseUrl);
  });

  test('a failed download shows the error and offers a retry', async () => {
    const api = makeApi({
      downloadUpdatePackage: jest.fn(() => Promise.reject(new Error('Failed to download update (HTTP 404)')))
    });
    mountSettingsPage(api);
    const button = document.getElementById('btn-check-update');

    button.click();
    await flush();
    button.click();
    await flush();

    expect(buttonText()).toBe('Retry Download');
    expect(button.disabled).toBe(false);
    expect(statusText()).toContain('Download failed');
    expect(statusText()).toContain('HTTP 404');
  });

  test('shows background download progress, then becomes a Restart and Update prompt', async () => {
    let stateCallback = null;
    const api = makeApi({
      checkForUpdates: jest.fn(() => Promise.resolve({
        updateAvailable: true,
        manual: false,
        version: '0.24.0',
        install_action: 'extract',
        download_url: 'https://github.com/nebuff/Napture/releases/download/v0.24.0/napture-update.zip',
        download_size: 1048576,
        release_notes: 'Background download',
        background_download: { state: 'downloading', version: '0.24.0', percent: 45 }
      })),
      installUpdate: jest.fn(() => Promise.resolve({ success: true })),
      onUpdateDownloadState: jest.fn((callback) => { stateCallback = callback; return () => {}; })
    });
    mountSettingsPage(api);
    const button = document.getElementById('btn-check-update');

    button.click();
    await flush();

    expect(button.disabled).toBe(true);
    expect(buttonText()).toBe('Downloading...');
    expect(statusText()).toContain('Downloading version 0.24.0 in the background (45%). You can keep browsing.');

    expect(typeof stateCallback).toBe('function');
    stateCallback({ state: 'ready', version: '0.24.0', percent: 100 });

    expect(button.disabled).toBe(false);
    expect(buttonText()).toBe('Restart and Update');
    expect(statusText()).toContain('Version 0.24.0 is downloaded and ready. Restart Napture to finish updating.');

    button.click();
    expect(api.installUpdate).toHaveBeenCalledTimes(1);
    expect(statusText()).toContain('Restarting to finish the update...');
  });

  test('the Update Channel section has an Automatically install updates toggle', () => {
    const api = makeApi({
      saveSetting: jest.fn(() => Promise.resolve())
    });
    mountSettingsPage(api);
    const toggle = document.getElementById('setting-autoInstallUpdates');

    expect(toggle).toBeTruthy();
    expect(toggle.type).toBe('checkbox');
    expect(toggle.checked).toBe(false);
    const row = toggle.closest('.card-row');
    expect(row.textContent).toContain('Automatically install updates');
    expect(row.textContent).toContain('restart Napture');

    toggle.checked = true;
    toggle.dispatchEvent(new window.Event('change', { bubbles: true }));
    expect(api.saveSetting).toHaveBeenCalledWith('autoInstallUpdates', true);
  });
});
