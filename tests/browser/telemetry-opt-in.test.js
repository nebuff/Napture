// Telemetry is opt-in: the setting decides whether anything runs. These cases
// pin down the gate itself, the default the settings page starts from, and the
// first-run answer that writes the setting, without touching the network, the
// key store or the disk.
//
// The crypto layer and the HTTP transports are replaced with fakes, so a test
// that says "nothing was sent" means no request left the client.

const mockRequests = [];

jest.mock('https', () => ({
  request: jest.fn(() => {
    const req = {
      on: jest.fn(() => req),
      write: jest.fn(),
      end: jest.fn(() => mockRequests.push(req)),
      destroy: jest.fn()
    };
    return req;
  })
}));

jest.mock('http', () => ({ request: jest.fn() }));

jest.mock('../../napture/src/telemetry/telemetryCrypto', () => ({
  encryptPayload: jest.fn(() => ({ envelope: 'envelope', tokenHash: 'hash', dailyToken: 'token' })),
  readTelemetryConfig: jest.fn(() => ({})),
  writeTelemetryConfig: jest.fn(),
  getOfflineQueue: jest.fn(() => []),
  enqueueOfflineReport: jest.fn(),
  removeOfflineReport: jest.fn()
}));

jest.mock('electron', () => ({
  app: { getPath: jest.fn(() => require('os').tmpdir()), getVersion: jest.fn(() => '0.0.0-test') }
}));

jest.mock('../../napture/db/history', () => ({
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
  getAllSettings: jest.fn(() => ({}))
}));

const https = require('https');
const telemetry = require('../../napture/src/telemetry/telemetryClient');
const { getDefaultSettings } = require('../../napture/settings-ui');
const { buildOnboardingSettings, registerOnboardingIpc } = require('../../napture/onboarding');

function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

describe('telemetry opt-in gate', () => {
  beforeEach(() => {
    mockRequests.length = 0;
    https.request.mockClear();
    telemetry.stopTelemetry();
  });

  afterEach(() => {
    telemetry.stopTelemetry();
  });

  it('sends nothing when the setting is off', async () => {
    const listenersBefore = process.listenerCount('uncaughtException');

    expect(telemetry.initTelemetry({ getSetting: () => false })).toBe(false);
    await flush();

    expect(https.request).not.toHaveBeenCalled();
    expect(process.listenerCount('uncaughtException')).toBe(listenersBefore);
  });

  it('sends nothing when the setting is missing', async () => {
    const listenersBefore = process.listenerCount('uncaughtException');

    // A profile that never answered the question has no row at all.
    expect(telemetry.initTelemetry({ getSetting: (key, fallback) => fallback })).toBe(false);
    expect(telemetry.initTelemetry({})).toBe(false);
    await flush();

    expect(https.request).not.toHaveBeenCalled();
    expect(process.listenerCount('uncaughtException')).toBe(listenersBefore);
  });

  it('sends the startup ping when the setting is on', async () => {
    const listenersBefore = process.listenerCount('uncaughtException');

    expect(telemetry.initTelemetry({ getSetting: () => true })).toBe(true);
    await flush();

    expect(https.request).toHaveBeenCalledTimes(1);
    expect(process.listenerCount('uncaughtException')).toBe(listenersBefore + 1);
  });

  it('stops again when the setting is turned off', async () => {
    const listenersBefore = process.listenerCount('uncaughtException');

    telemetry.initTelemetry({ getSetting: () => true });
    await flush();
    telemetry.stopTelemetry();

    expect(process.listenerCount('uncaughtException')).toBe(listenersBefore);

    https.request.mockClear();
    telemetry.initTelemetry({ getSetting: () => false });
    await flush();
    expect(https.request).not.toHaveBeenCalled();
  });
});

describe('telemetry setting default', () => {
  it('is off in the settings defaults', () => {
    expect(getDefaultSettings().telemetry).toBe(false);
  });
});

describe('first-run answer', () => {
  it('keeps telemetry off unless the user turns it on', () => {
    expect(buildOnboardingSettings({}).telemetry).toBe(false);
    expect(buildOnboardingSettings({ telemetry: false }).telemetry).toBe(false);
    expect(buildOnboardingSettings({ telemetry: true }).telemetry).toBe(true);
    expect(buildOnboardingSettings({ skip: true })).toEqual({ onboardingComplete: true });
  });

  it('starts telemetry after an accepted answer, and not after a skip', async () => {
    const handlers = new Map();
    const ipcMain = {
      handle: (channel, fn) => handlers.set(channel, fn),
      on: () => {}
    };
    const saved = {};
    const startTelemetry = jest.fn();

    registerOnboardingIpc({
      ipcMain,
      setSetting: (key, value) => { saved[key] = value; },
      broadcastSettingChanged: () => {},
      finishOnboarding: () => {},
      closeOnboardingWindow: () => {},
      startTelemetry
    });

    handlers.get('complete-onboarding')({}, { telemetry: true });
    expect(saved.telemetry).toBe(true);
    expect(startTelemetry).toHaveBeenCalledTimes(1);

    startTelemetry.mockClear();
    handlers.get('complete-onboarding')({}, { skip: true });
    expect(saved.telemetry).toBe(true);
    expect(startTelemetry).not.toHaveBeenCalled();
  });
});
