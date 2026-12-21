let mockVersion = '1.0.0';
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
    naptureVersion: mockVersion,
    newebChromiumVersion: 'v0.9b15265',
    electronVersion: '46.0.0-beta.3',
    chromiumVersion: '160.0.8195.20'
  }),
  getLogoDataUrl: () => ''
}));

function builtPage() {
  jest.resetModules();
  return require('../../napture/settings-ui').buildSettingsPage();
}

function selectedChannel(html) {
  const select = /<select id="setting-updateChannel">([\s\S]*?)<\/select>/.exec(html);
  expect(select).not.toBeNull();
  const selected = /<option value="(\w+)"[^>]*\bselected\b/.exec(select[1]);
  return selected ? selected[1] : null;
}

function expectBothOptionsEnabled(html) {
  const select = /<select id="setting-updateChannel">([\s\S]*?)<\/select>/.exec(html);
  expect(select).not.toBeNull();
  expect(select[1]).toMatch(/<option value="stable"[^>]*>/);
  expect(select[1]).toMatch(/<option value="beta"[^>]*>/);
  expect(select[1]).not.toMatch(/\bdisabled\b/);
}

describe('settings update channel follows the saved choice and installed build', () => {
  afterEach(() => {
    mockVersion = '1.0.0';
    mockStoredSettings = {};
  });

  test('a fresh beta build defaults to beta and both options are enabled', () => {
    mockVersion = '1.2.3-beta.2';
    mockStoredSettings = {};
    const html = builtPage();
    expect(selectedChannel(html)).toBe('beta');
    expectBothOptionsEnabled(html);
  });

  test('a fresh stable build defaults to stable and both options are enabled', () => {
    mockVersion = '1.2.3';
    mockStoredSettings = {};
    const html = builtPage();
    expect(selectedChannel(html)).toBe('stable');
    expectBothOptionsEnabled(html);
  });

  test('a beta build keeps a saved stable choice and both options are enabled', () => {
    mockVersion = '1.2.3-beta.2';
    mockStoredSettings = { updateChannel: 'stable' };
    const html = builtPage();
    expect(selectedChannel(html)).toBe('stable');
    expectBothOptionsEnabled(html);
  });

  test('a stable build keeps a saved beta choice and both options are enabled', () => {
    mockVersion = '1.2.3';
    mockStoredSettings = { updateChannel: 'beta' };
    const html = builtPage();
    expect(selectedChannel(html)).toBe('beta');
    expectBothOptionsEnabled(html);
  });
});
