/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const { loadRendererFixture, setRendererSetting } = require('./helpers/renderer-fixture');

const root = path.join(__dirname, '..', '..');
const siteData = require(path.join(root, 'napture', 'site-data'));
const pageActions = require(path.join(root, 'napture', 'page-actions.js'));
const registerPermissionsIpc = require(path.join(root, 'napture', 'main', 'ipc', 'permissions'));

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

describe('permission submenu model', () => {
  const blockedMic = [{ name: 'microphone', label: 'Microphone', decision: 'block' }];
  const allowedCamera = [{ name: 'camera', label: 'Camera', decision: 'allow' }];

  it('offers Allow, Ask every time and Block for a blocked permission', () => {
    const rows = pageActions.buildPermissionMenu(blockedMic);
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe('Microphone');
    expect(rows[0].accelerator).toBe('Blocked');

    expect(rows[0].submenu.map((item) => item.payload.decision)).toEqual(['allow', 'ask', 'block']);
    expect(rows[0].submenu[0]).toEqual(expect.objectContaining({
      label: 'Allow',
      action: 'page-actions-set-permission',
      payload: { name: 'microphone', decision: 'allow' }
    }));
    expect(rows[0].submenu[1].label).toBe('Ask every time');
  });

  it('keeps the same three answers for an allowed permission and marks it', () => {
    const rows = pageActions.buildPermissionMenu(allowedCamera);
    expect(rows[0].submenu.map((item) => item.payload.decision)).toEqual(['allow', 'ask', 'block']);
    expect(rows[0].submenu.find((item) => item.payload.decision === 'block').label).toBe('Block');
    expect(rows[0].submenu.find((item) => item.payload.decision === 'allow').accelerator).toBe('Current');
    expect(rows[0].submenu.find((item) => item.payload.decision === 'ask').accelerator).toBe('');
  });

  it('lets an undecided permission be allowed, asked every time, or blocked', () => {
    const rows = pageActions.buildPermissionMenu([{ name: 'camera', label: 'Camera', decision: 'ask' }]);
    expect(rows[0].accelerator).toBe('Ask');
    expect(rows[0].submenu.map((item) => item.payload.decision)).toEqual(['allow', 'ask', 'block']);
    expect(rows[0].submenu.find((item) => item.payload.decision === 'ask').accelerator).toBe('Current');
  });

  it('adds a Permissions submenu to the lock-badge menu for the active site', () => {
    const items = pageActions.buildSecurityMenu({
      url: 'https://discord.com/channels/1',
      permissions: blockedMic
    });
    const permissions = items.find((item) => item.label === 'Permissions');
    expect(permissions).toBeTruthy();
    expect(permissions.submenu[0]).toEqual(expect.objectContaining({ label: 'Microphone' }));
    expect(items[0]).toEqual(expect.objectContaining({
      label: 'Connection is secure (HTTPS)',
      enabled: false
    }));

    const withoutData = pageActions.buildSecurityMenu({
      url: 'https://discord.com/',
      permissions: blockedMic
    });
    expect(withoutData.some((item) => item.label === 'Permissions')).toBe(true);

    // The three-dot menu no longer carries the permission rows.
    const pageMenu = pageActions.buildPageActionsMenu({
      url: 'https://discord.com/channels/1',
      containers: [],
      permissions: blockedMic
    });
    expect(pageMenu.some((item) => item.label === 'Permissions')).toBe(false);
  });
});

function createHarness(initialUrl = 'https://discord.com/channels/1') {
  const handlers = new Map();
  const store = {};
  const reloads = [];
  const state = { url: initialUrl };

  function decisionFor(origin, name) {
    const key = siteData.permissionStoreKey('none', origin);
    const record = store[key];
    return record && record[name] ? record[name].decision : null;
  }

  registerPermissionsIpc({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    siteData,
    readSitePermissions: () => store,
    writeSitePermissions: (next) => {
      for (const key of Object.keys(store)) delete store[key];
      Object.assign(store, next);
    },
    recordSitePermission: (origin, name, containerId, decision) => {
      const key = siteData.permissionStoreKey(containerId, origin);
      store[key] = { ...(store[key] || {}), [name]: { decision, updatedAt: 1 } };
    },
    getSitePermissionDecision: (origin, name) => decisionFor(origin, name),
    getPageActionTarget: () => ({ view: { webContents: { id: 1 } }, url: state.url }),
    getContainerForWebContents: () => 'none',
    broadcastSiteDataChanged: () => {},
    reloadTabsForSite: (host, containerId) => reloads.push({ host, containerId })
  });

  return {
    store,
    reloads,
    state,
    site: handlers.get('permissions:site'),
    set: handlers.get('permissions:set')
  };
}

describe('permissions IPC', () => {
  it('lists every tracked permission with its decision', async () => {
    const harness = createHarness();
    const payload = await harness.site(null);

    expect(payload.host).toBe('discord.com');
    expect(payload.permissions.map((permission) => permission.name)).toEqual(siteData.TRACKED_PERMISSIONS);
    expect(payload.permissions.every((permission) => permission.decision === 'ask')).toBe(true);
  });

  it('blocks and allows a permission for the current origin', async () => {
    const harness = createHarness();

    const blocked = await harness.set(null, { name: 'microphone', decision: 'block' });
    expect(blocked.ok).toBe(true);
    expect(blocked.permissions.find((permission) => permission.name === 'microphone').decision).toBe('block');
    // Nothing was granted yet, so the page does not need a reload.
    expect(harness.reloads).toEqual([]);
    expect(Object.keys(harness.store)).toEqual(['https://discord.com']);

    const allowed = await harness.set(null, { name: 'microphone', decision: 'allow' });
    expect(allowed.permissions.find((permission) => permission.name === 'microphone').decision).toBe('allow');
    expect(harness.reloads).toEqual([{ host: 'discord.com', containerId: 'none' }]);
  });

  it('does not share a grant between https and http on the same host', async () => {
    const harness = createHarness('https://example.com/page');
    await harness.set(null, { name: 'camera', decision: 'allow' });

    const https = await harness.site(null);
    expect(https.origin).toBe('https://example.com');
    expect(https.permissions.find((permission) => permission.name === 'camera').decision).toBe('allow');

    harness.state.url = 'http://example.com/page';
    const http = await harness.site(null);
    expect(http.origin).toBe('http://example.com');
    expect(http.permissions.find((permission) => permission.name === 'camera').decision).toBe('ask');
  });

  it('does not share a grant between different ports on the same host', async () => {
    const harness = createHarness('https://example.com:8443/page');
    await harness.set(null, { name: 'microphone', decision: 'allow' });

    harness.state.url = 'https://example.com/page';
    const defaultPort = await harness.site(null);
    expect(defaultPort.permissions.find((permission) => permission.name === 'microphone').decision).toBe('ask');

    harness.state.url = 'https://example.com:8443/other';
    const sameOrigin = await harness.site(null);
    expect(sameOrigin.permissions.find((permission) => permission.name === 'microphone').decision).toBe('allow');
  });

  it('clears a decision so the site asks again', async () => {
    const harness = createHarness();
    await harness.set(null, { name: 'microphone', decision: 'block' });

    const reset = await harness.set(null, { name: 'microphone', decision: 'ask' });
    expect(reset.ok).toBe(true);
    expect(reset.permissions.find((permission) => permission.name === 'microphone').decision).toBe('ask');
    expect(harness.store).toEqual({});
    // The site had a recorded block, so it reloads and is asked again.
    expect(harness.reloads).toHaveLength(1);
  });

  it('keeps another origin when clearing one origin decision', async () => {
    const harness = createHarness('https://example.com/page');
    await harness.set(null, { name: 'camera', decision: 'allow' });
    harness.state.url = 'http://example.com/page';
    await harness.set(null, { name: 'camera', decision: 'block' });

    const reset = await harness.set(null, { name: 'camera', decision: 'ask' });
    expect(reset.permissions.find((permission) => permission.name === 'camera').decision).toBe('ask');
    expect(harness.store['https://example.com'].camera.decision).toBe('allow');
    expect(harness.store['http://example.com']).toBeUndefined();
  });

  it('rejects unknown permissions instead of writing a record', async () => {
    const harness = createHarness();
    const result = await harness.set(null, { name: 'usb', decision: 'allow' });
    expect(result.ok).toBe(false);
    expect(harness.store).toEqual({});
    expect(harness.reloads).toEqual([]);
  });
});

describe('link-bar permission badge wiring', () => {
  const shell = read('napture/renderer/index.html');
  const renderer = read('napture/renderer/renderer.js');
  const preload = read('napture/preload.js');
  const main = read('napture/main.js');
  const css = read('napture/newebx/chrome/userChrome.css');

  it('places the badge row inside the address container', () => {
    const addressStart = shell.indexOf('id="address-container"');
    const badgesAt = shell.indexOf('id="permission-badges"');
    expect(badgesAt).toBeGreaterThan(addressStart);
    expect(badgesAt).toBeLessThan(shell.indexOf('id="page-actions-btn"'));
    expect(css).toContain('.permission-badge');
    expect(css).toContain('@keyframes permissionBadgeIn');
    expect(css).toContain('.permission-badge-slash');
  });

  it('renders badges from the main-process decisions and opens the shared menu', () => {
    expect(renderer).toContain('function renderPermissionBadges()');
    expect(renderer).toContain('function refreshSitePermissions(force)');
    expect(renderer).toContain('function openPermissionMenu(anchor)');
    expect(renderer).toContain('function openSecurityMenu()');
    expect(renderer).toContain('NapturePageActions.buildSecurityMenu');
    expect(renderer).toContain('buildPermissionMenu');
    expect(shell).toContain('id="security-badge"');
    expect(shell).toContain('aria-haspopup="menu"');
    expect(renderer).toContain('updateSitePermission');
    expect(renderer).toContain("case 'page-actions-set-permission'");
    expect(renderer).toContain('permissions: sitePermissionsState.list');
    expect(preload).toContain('getSitePermissions');
    expect(preload).toContain('setSitePermission');
    expect(main).toContain("require('./main/ipc/permissions')");
    expect(main).toContain('function reloadTabsForSite(');
    // Without this Blink switch NDEFReader never exists, so Chromium never asks
    // for NFC and the per-site decision can never be used.
    expect(main).toContain("appendSwitch('enable-blink-features', 'WebNFC')");
  });
});

describe('permission badges in the chrome renderer', () => {
  let renderer;

  // Opening the lock menu re-asks the main process first, which chains a few
  // promise hops on top of the IPC result.
  async function flushMicrotasks() {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  }

  beforeAll(async () => {
    jest.useFakeTimers();
    renderer = loadRendererFixture();
    await Promise.resolve();
    await Promise.resolve();
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    window.tabs = [];
    window.activeTabId = null;
    setRendererSetting('switchToExistingTab', false);
    window.naptureAPI.createTab = jest.fn();
    window.naptureAPI.switchTab = jest.fn();
    window.naptureAPI.saveSetting = jest.fn();
    window.naptureAPI.showTabContextMenu = jest.fn();
    window.naptureAPI.setSitePermission = jest.fn(() => Promise.resolve({ ok: true, permissions: [] }));
    window.naptureAPI.getSitePermissions = jest.fn(() => Promise.resolve({
      host: 'discord.com',
      permissions: [
        { name: 'microphone', label: 'Microphone', decision: 'block' },
        { name: 'camera', label: 'Camera', decision: 'ask' }
      ]
    }));
  });

  it('shows one badge per blocked permission and hides it for undecided ones', async () => {
    renderer.createTab('https://discord.com/channels/1', true);
    await Promise.resolve();
    await Promise.resolve();

    const badges = document.getElementById('permission-badges');
    expect(badges.classList.contains('hidden')).toBe(false);
    const rows = badges.querySelectorAll('.permission-badge');
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute('aria-label')).toBe('Microphone blocked');
    expect(rows[0].classList.contains('is-entering')).toBe(true);
  });

  it('opens the connection, permissions and site-data menu from the lock badge', async () => {
    renderer.createTab('https://discord.com/channels/1', true);
    await Promise.resolve();
    await Promise.resolve();

    document.getElementById('security-badge').click();
    await flushMicrotasks();

    const [items, coords] = window.naptureAPI.showTabContextMenu.mock.calls[0];
    expect(items[0]).toEqual(expect.objectContaining({ label: 'Connection is secure (HTTPS)' }));
    expect(items.some((item) => item.label === 'Permissions')).toBe(true);
    expect(items.some((item) => item.label === 'Site Data')).toBe(true);
    expect(coords).toEqual(expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }));
  });

  it('re-asks for site permissions before opening the lock menu', async () => {
    // The refresh that runs while the tab is opening can land before the window
    // has an active tab, leaving an empty cache. Opening the menu must ask
    // again instead of dropping the Permissions submenu.
    window.naptureAPI.getSitePermissions = jest.fn(() => Promise.resolve({
      host: 'example.com',
      permissions: []
    }));
    renderer.createTab('https://example.com/page', true);
    await Promise.resolve();
    await Promise.resolve();

    window.naptureAPI.getSitePermissions = jest.fn(() => Promise.resolve({
      host: 'example.com',
      permissions: [{ name: 'camera', label: 'Camera', decision: 'ask' }]
    }));
    document.getElementById('security-badge').click();
    await flushMicrotasks();

    const [items] = window.naptureAPI.showTabContextMenu.mock.calls[0];
    const permissions = items.find((item) => item.label === 'Permissions');
    expect(permissions).toBeTruthy();
    expect(permissions.submenu[0]).toEqual(expect.objectContaining({ label: 'Camera' }));
  });

  it('opens the permission menu from the badge and dispatches the decision', async () => {
    renderer.createTab('https://discord.com/channels/1', true);
    await Promise.resolve();
    await Promise.resolve();

    const badge = document.getElementById('permission-badges').querySelector('.permission-badge');
    badge.click();

    const [items] = window.naptureAPI.showTabContextMenu.mock.calls[0];
    const microphone = items.find((item) => item.label === 'Microphone');
    expect(microphone.accelerator).toBe('Blocked');
    const allow = microphone.submenu.find((item) => item.payload && item.payload.decision === 'allow');
    expect(allow.payload).toEqual({ name: 'microphone', decision: 'allow' });
  });
});
