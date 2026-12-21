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

const userAgent = require('../../napture/user-agent');

describe('Napture user agent builder', () => {
  const chrome = '160.0.8195.20';

  test('adds the Napture token after the full standard Chromium user agent', () => {
    const ua = userAgent.buildUserAgent({
      chromiumVersion: chrome,
      version: '0.29.0',
      osName: 'Linux Fedora 41',
      platform: 'linux'
    });
    expect(ua).toBe(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.8195.20 Safari/537.36 Napture/0.29.0 (Linux Fedora 41)'
    );
  });

  test('keeps the standard Chromium user agent unchanged when the switch is off', () => {
    const ua = userAgent.buildUserAgent({
      chromiumVersion: chrome,
      version: '0.29.0',
      osName: 'Windows 11',
      platform: 'win32',
      includeNapture: false
    });
    expect(ua).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.8195.20 Safari/537.36'
    );
    expect(ua).not.toContain('Napture');
  });

  test('uses the Windows and macOS platform tokens with the Napture token', () => {
    expect(userAgent.buildUserAgent({
      chromiumVersion: chrome,
      version: '0.29.0',
      osName: 'Windows 11',
      platform: 'win32'
    })).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.8195.20 Safari/537.36 Napture/0.29.0 (Windows 11)'
    );
    expect(userAgent.buildUserAgent({
      chromiumVersion: chrome,
      version: '0.29.0',
      osName: 'macOS 15',
      platform: 'darwin'
    })).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.8195.20 Safari/537.36 Napture/0.29.0 (macOS 15)'
    );
  });

  test('strips a leading v from the app version', () => {
    expect(userAgent.buildNaptureToken('v0.29.0', 'Linux Fedora 41')).toBe('Napture/0.29.0 (Linux Fedora 41)');
    expect(userAgent.buildUserAgent({
      chromiumVersion: chrome,
      version: 'v0.29.0',
      osName: 'Windows 11',
      platform: 'win32'
    })).toContain(' Napture/0.29.0 (Windows 11)');
  });
});

describe('Operating system name detection', () => {
  test('reads the distro name and version from /etc/os-release on Linux', () => {
    const release = 'NAME="Fedora Linux"\nVERSION_ID="41"\nPRETTY_NAME="Fedora Linux 41 (Workstation Edition)"\n';
    expect(userAgent.detectOsName({ platform: 'linux', osReleaseText: release })).toBe('Linux Fedora 41');
  });

  test('handles Ubuntu and fallback Linux names', () => {
    expect(userAgent.detectOsName({
      platform: 'linux',
      osReleaseText: "NAME='Ubuntu'\nVERSION_ID='24.04'\n"
    })).toBe('Linux Ubuntu 24.04');
    expect(userAgent.detectOsName({
      platform: 'linux',
      osReleaseText: 'NAME="Arch Linux"\n'
    })).toBe('Linux Arch');
    expect(userAgent.detectOsName({ platform: 'linux', osReleaseText: '' })).toBe('Linux');
  });

  test('detects Windows 11 and Windows 10 from os.release()', () => {
    expect(userAgent.detectOsName({ platform: 'win32', release: '10.0.22631' })).toBe('Windows 11');
    expect(userAgent.detectOsName({ platform: 'win32', release: '10.0.19045' })).toBe('Windows 10');
  });

  test('detects the macOS release from the Darwin kernel version', () => {
    expect(userAgent.detectOsName({ platform: 'darwin', release: '24.3.0' })).toBe('macOS 15');
    expect(userAgent.detectOsName({ platform: 'darwin', release: '23.6.0' })).toBe('macOS 14');
    expect(userAgent.detectOsName({ platform: 'darwin', release: '25.0.0' })).toBe('macOS 26');
  });
});

describe('Send Napture in user agent setting', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  test('is on by default in Settings and shows a switch in Privacy & Security', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = buildSettingsPage();
    expect(html).toContain('id="setting-sendNaptureUserAgent"');
    expect(html).toContain('Send Napture in user agent');
    expect(html).toMatch(/id="setting-sendNaptureUserAgent"[^>]*checked/);
    const settingsPageSource = fs.readFileSync(path.resolve(__dirname, '../../napture/pages/settings-page.js'), 'utf8');
    expect(settingsPageSource).toContain("'setting-sendNaptureUserAgent': 'sendNaptureUserAgent'");
  });

  test('has a label and description in all three languages', () => {
    const i18n = require('../../napture/i18n');
    for (const code of ['en-US', 'en-CA', 'cute']) {
      expect(i18n.t('user_agent_napture_label', code)).toBeTruthy();
      expect(i18n.t('user_agent_napture_desc', code)).toBeTruthy();
    }
    expect(i18n.t('user_agent_napture_label', 'en-US')).toBe('Send Napture in user agent');
  });

  test('is listed in the settings defaults used by reset and sync', () => {
    const historyDb = require('../../napture/db/history');
    const { getChangedUserSettings } = require('../../napture/db/sync-engine');
    const stored = { sendNaptureUserAgent: false };
    historyDb.getAllSettings = jest.fn(() => ({ ...stored }));
    const changed = getChangedUserSettings();
    expect(changed.sendNaptureUserAgent).toBe(false);

    const settingsUiSource = fs.readFileSync(path.resolve(__dirname, '../../napture/settings-ui.js'), 'utf8');
    const settingsIpcSource = fs.readFileSync(path.resolve(__dirname, '../../napture/main/ipc/settings.js'), 'utf8');
    expect(settingsUiSource).toContain('sendNaptureUserAgent: true');
    expect(settingsIpcSource).toContain('sendNaptureUserAgent: true');
  });
});
