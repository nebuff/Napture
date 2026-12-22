'use strict';

const fs = require('fs');
const path = require('path');

const limiterCore = require('../../napture/network-limiter');
const { createNetworkLimiter } = require('../../napture/main/network-limiter');

describe('network limiter speed formatting', () => {
  test('formats zero and small speeds in KB/s', () => {
    expect(limiterCore.formatSpeed(0)).toBe('0.0 KB/s');
    expect(limiterCore.formatSpeed(-10)).toBe('0.0 KB/s');
    expect(limiterCore.formatSpeed(512)).toBe('0.5 KB/s');
    expect(limiterCore.formatSpeed(1536)).toBe('1.5 KB/s');
  });

  test('formats megabytes per second', () => {
    expect(limiterCore.formatSpeed(1024 * 1024)).toBe('1.0 MB/s');
    expect(limiterCore.formatSpeed(25 * 1024 * 1024)).toBe('25.0 MB/s');
    expect(limiterCore.formatSpeed(1.5 * 1024 * 1024)).toBe('1.5 MB/s');
  });
});

describe('network limiter cap selection', () => {
  test('lists the expected caps with their byte rates', () => {
    expect(limiterCore.SPEED_CAPS.map((cap) => cap.id)).toEqual([
      'unlimited', '56kb', '256kb', '1mb', '5mb', '10mb', '25mb'
    ]);
    expect(limiterCore.capBytesPerSecond('56kb')).toBe(56 * 1024);
    expect(limiterCore.capBytesPerSecond('256kb')).toBe(256 * 1024);
    expect(limiterCore.capBytesPerSecond('1mb')).toBe(1024 * 1024);
    expect(limiterCore.capBytesPerSecond('5mb')).toBe(5 * 1024 * 1024);
    expect(limiterCore.capBytesPerSecond('10mb')).toBe(10 * 1024 * 1024);
    expect(limiterCore.capBytesPerSecond('25mb')).toBe(25 * 1024 * 1024);
    expect(limiterCore.capBytesPerSecond('unlimited')).toBe(0);
  });

  test('defaults to 1 MB/s for missing or unknown caps', () => {
    expect(limiterCore.DEFAULT_CAP).toBe('1mb');
    expect(limiterCore.normalizeCap(undefined)).toBe('1mb');
    expect(limiterCore.normalizeCap('bogus')).toBe('1mb');
    expect(limiterCore.normalizeCap('25MB')).toBe('25mb');
    expect(limiterCore.normalizeCap('unlimited')).toBe('unlimited');
  });
});

describe('network limiter on and off decisions', () => {
  test('is inactive when switched off, even with a real cap', () => {
    const plan = limiterCore.evaluateLimiter(false, '1mb');
    expect(plan.active).toBe(false);
    expect(plan.enabled).toBe(false);
    expect(plan.bytesPerSecond).toBe(1024 * 1024);
  });

  test('is active when switched on with a speed cap', () => {
    const plan = limiterCore.evaluateLimiter(true, '25mb');
    expect(plan.active).toBe(true);
    expect(plan.bytesPerSecond).toBe(25 * 1024 * 1024);
  });

  test('stays unlimited when switched on with the Unlimited cap', () => {
    const plan = limiterCore.evaluateLimiter(true, 'unlimited');
    expect(plan.enabled).toBe(true);
    expect(plan.active).toBe(false);
    expect(plan.bytesPerSecond).toBe(0);
  });
});

describe('createNetworkLimiter applies caps to every session', () => {
  function makeSession() {
    return {
      webRequest: { onCompleted: jest.fn() },
      enableNetworkEmulation: jest.fn(),
      disableNetworkEmulation: jest.fn()
    };
  }

  test('enables emulation for down and up on all browser sessions when on', () => {
    const settings = { networkLimiterEnabled: true, networkLimiterCap: '25mb' };
    const sessions = [makeSession(), makeSession()];
    const ipcMain = { handle: jest.fn() };
    const limiter = createNetworkLimiter({
      ipcMain,
      getSetting: (key, fallback) => (settings[key] === undefined ? fallback : settings[key]),
      getAllBrowserSessions: () => sessions
    });

    const plan = limiter.apply();

    expect(plan.active).toBe(true);
    for (const targetSession of sessions) {
      expect(targetSession.enableNetworkEmulation).toHaveBeenCalledWith({
        offline: false,
        latency: 0,
        downloadThroughput: 25 * 1024 * 1024,
        uploadThroughput: 25 * 1024 * 1024
      });
      expect(targetSession.disableNetworkEmulation).not.toHaveBeenCalled();
    }
  });

  test('disables emulation on all sessions when off', () => {
    const settings = { networkLimiterEnabled: false, networkLimiterCap: '1mb' };
    const sessions = [makeSession(), makeSession()];
    const limiter = createNetworkLimiter({
      ipcMain: { handle: jest.fn() },
      getSetting: (key, fallback) => (settings[key] === undefined ? fallback : settings[key]),
      getAllBrowserSessions: () => sessions
    });

    const plan = limiter.apply();

    expect(plan.active).toBe(false);
    for (const targetSession of sessions) {
      expect(targetSession.disableNetworkEmulation).toHaveBeenCalled();
      expect(targetSession.enableNetworkEmulation).not.toHaveBeenCalled();
    }
  });

  test('new sessions attach usage tracking and inherit the active cap', () => {
    const settings = { networkLimiterEnabled: true, networkLimiterCap: '5mb' };
    const targetSession = makeSession();
    const limiter = createNetworkLimiter({
      ipcMain: { handle: jest.fn() },
      getSetting: (key, fallback) => (settings[key] === undefined ? fallback : settings[key]),
      getAllBrowserSessions: () => []
    });

    limiter.attachSession(targetSession);
    limiter.attachSession(targetSession);

    expect(targetSession.webRequest.onCompleted).toHaveBeenCalledTimes(1);
    expect(targetSession.enableNetworkEmulation).toHaveBeenCalledWith({
      offline: false,
      latency: 0,
      downloadThroughput: 5 * 1024 * 1024,
      uploadThroughput: 5 * 1024 * 1024
    });
  });

  test('measures download and upload speed over the last second', () => {
    let current = 1000000;
    const limiter = createNetworkLimiter({
      ipcMain: { handle: jest.fn() },
      getSetting: (key, fallback) => (key === 'networkLimiterEnabled' ? false : fallback),
      getAllBrowserSessions: () => [],
      now: () => current
    });

    limiter.recordCompleted({
      responseHeaders: { 'Content-Length': ['2048'] },
      uploadData: [{ bytes: Buffer.alloc(1024) }]
    });

    const speeds = limiter.getSpeeds();
    expect(speeds.downloadBytesPerSecond).toBe(2048);
    expect(speeds.uploadBytesPerSecond).toBe(1024);
    expect(speeds.downloadText).toBe('2.0 KB/s');
    expect(speeds.uploadText).toBe('1.0 KB/s');

    // Older than the one-second window: the readout falls back to zero.
    current += 1500;
    const later = limiter.getSpeeds();
    expect(later.downloadBytesPerSecond).toBe(0);
    expect(later.uploadBytesPerSecond).toBe(0);
    expect(later.downloadText).toBe('0.0 KB/s');
  });

  test('registers the speed IPC handler', () => {
    const handlers = {};
    const limiter = createNetworkLimiter({
      ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
      getSetting: (key, fallback) => (key === 'networkLimiterEnabled' ? false : fallback),
      getAllBrowserSessions: () => []
    });
    expect(typeof handlers['network-limiter:get-speed']).toBe('function');
    expect(handlers['network-limiter:get-speed']()).toMatchObject({
      downloadText: '0.0 KB/s',
      uploadText: '0.0 KB/s'
    });
    expect(limiter.isActive()).toBe(false);
  });
});

describe('Network limiter settings wiring', () => {
  const root = path.resolve(__dirname, '../..');
  const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

  test('defaults to off with the 1 MB/s cap in the settings UI and reset defaults', () => {
    const settingsUi = require('../../napture/settings-ui');
    expect(settingsUi.getDefaultSettings().networkLimiterEnabled).toBe(false);
    expect(settingsUi.getDefaultSettings().networkLimiterCap).toBe('1mb');
    expect(read('napture/main/ipc/settings.js')).toContain('networkLimiterEnabled: false');
    expect(read('napture/main/ipc/settings.js')).toContain("networkLimiterCap: '1mb'");
    expect(read('napture/db/sync-engine.js')).toContain('networkLimiterEnabled: false');
    expect(read('napture/db/sync-engine.js')).toContain("networkLimiterCap: '1mb'");
  });

  test('renders the card in the DNS and network section with all cap labels', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = buildSettingsPage();
    expect(html).toContain('id="network-limiter-card"');
    expect(html).toContain('id="setting-networkLimiterEnabled"');
    expect(html).toContain('id="setting-networkLimiterCap"');
    expect(html).toContain('id="network-limiter-download-speed"');
    expect(html).toContain('id="network-limiter-upload-speed"');
    expect(html).toContain('Network limiter');
    expect(html).toContain('>Download<');
    expect(html).toContain('>Upload<');
    expect(html).toContain('0.0 KB/s');
    expect(html).toContain('<option value="unlimited"');
    expect(html).toContain('value="56kb"');
    expect(html).toContain('value="256kb"');
    expect(html).toContain('value="1mb" selected');
    expect(html).toContain('value="5mb"');
    expect(html).toContain('value="10mb"');
    expect(html).toContain('value="25mb"');
    expect(html).toContain('25 MB/s - 200 Mbps');
    expect(html).toContain('1 MB/s - 8 Mbps');
  });

  test('wires the settings page, IPC, preloads and all three languages', () => {
    const page = read('napture/pages/settings-page.js');
    const main = read('napture/main.js');
    const preferences = read('napture/main/ipc/preferences.js');
    const i18n = require('../../napture/i18n');

    expect(page).toContain("'setting-networkLimiterEnabled': 'networkLimiterEnabled'");
    expect(page).toContain("'setting-networkLimiterCap': 'networkLimiterCap'");
    expect(page).toContain('networkLimiterCap');
    expect(page).toContain('getNetworkSpeed');
    expect(page).toContain('setInterval(refreshSpeeds, 1000)');

    expect(main).toContain("createNetworkLimiter({");
    expect(main).toContain('networkLimiter.attachSession(targetSession)');
    expect(main).toContain('onNetworkLimiterSettingsChanged: () => networkLimiter.apply()');
    expect(preferences).toContain("key === 'networkLimiterEnabled'");
    expect(preferences).toContain("key === 'networkLimiterCap'");
    expect(preferences).toContain('onNetworkLimiterSettingsChanged');

    for (const preload of ['napture/preload.js', 'napture/settings-preload.js', 'napture/tab-preload.js']) {
      expect(read(preload)).toContain("getNetworkSpeed: () => ipcRenderer.invoke('network-limiter:get-speed')");
    }

    const keys = [
      'network_limiter_label', 'network_limiter_desc', 'network_limiter_download',
      'network_limiter_upload', 'network_limiter_cap_label', 'network_limiter_cap_unlimited',
      'network_limiter_cap_56kb', 'network_limiter_cap_256kb', 'network_limiter_cap_1mb',
      'network_limiter_cap_5mb', 'network_limiter_cap_10mb', 'network_limiter_cap_25mb'
    ];
    for (const lang of ['en-US', 'en-CA', 'cute']) {
      for (const key of keys) {
        expect(typeof i18n.t(key, lang)).toBe('string');
        expect(i18n.t(key, lang)).not.toBe(key);
      }
    }
  });
});
