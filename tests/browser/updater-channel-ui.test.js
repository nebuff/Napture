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

describe('settings update channel follows the installed build', () => {
  afterEach(() => {
    mockVersion = '1.0.0';
    mockStoredSettings = {};
  });

  test('a beta build shows beta on a fresh profile', () => {
    mockVersion = '1.2.3-beta.2';
    mockStoredSettings = {};
    const html = builtPage();
    expect(selectedChannel(html)).toBe('beta');
    expect(html).not.toMatch(/<option value="beta"[^>]*disabled/);
  });

  test('a beta build shows beta even when the saved setting says stable', () => {
    mockVersion = '1.2.3-beta.2';
    mockStoredSettings = { updateChannel: 'stable' };
    expect(selectedChannel(builtPage())).toBe('beta');
  });

  test('a stable build shows stable even when the saved setting says beta', () => {
    mockVersion = '1.2.3';
    mockStoredSettings = { updateChannel: 'beta', updateChannelVersion: '1.2.3-beta.2' };
    const html = builtPage();
    expect(selectedChannel(html)).toBe('stable');
    expect(html).toMatch(/<option value="beta"[^>]*disabled/);
  });
});
