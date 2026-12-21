/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const {
  loadRendererFixture,
  setRendererSetting,
  sendTabContextMenuAction,
  sendPageColorPicked,
  sendZoomChanged,
  sendOmnibarPopupAction
} = require('./helpers/renderer-fixture');
const { readMainSource } = require('./helpers/main-source');

const root = path.join(__dirname, '..', '..');
const pageActions = require(path.join(root, 'napture', 'page-actions.js'));
// The UMD modules attach themselves to jsdom's window, matching the order the
// real index.html loads them in before renderer.js.
require(path.join(root, 'napture', 'custom-background-rules.js'));

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

function flattenLabels(items) {
  const labels = [];
  (items || []).forEach((item) => {
    if (!item) return;
    if (item.label) labels.push(item.label);
    if (Array.isArray(item.submenu)) labels.push(...flattenLabels(item.submenu));
  });
  return labels;
}

function findTopLevel(items, label) {
  return (items || []).find((item) => item && item.label === label);
}

async function flushMicrotasks() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

describe('page-actions menu model', () => {
  const containers = [
    { id: 'none', name: 'No Container', color: null },
    { id: 'work', name: 'Work', color: '#e05252' },
    { id: 'personal', name: 'Personal', color: '#4caf50' }
  ];

  it('extracts a clean hostname from http(s) URLs', () => {
    expect(pageActions.hostFromUrl('https://www.Example.com/path?q=1')).toBe('www.example.com');
    expect(pageActions.hostFromUrl('http://localhost:3000/')).toBe('localhost');
    expect(pageActions.hostFromUrl('napture://welcome')).toBe('');
    expect(pageActions.hostFromUrl('not a url')).toBe('');
    expect(pageActions.hostFromUrl('')).toBe('');
  });

  it('builds a link-bar menu with nested page color and dynamic background panels', () => {
    const items = pageActions.buildPageActionsMenu({
      url: 'https://docs.example.com/guide',
      dynamicBackground: true,
      containers,
      currentContainerId: 'work'
    });

    const labels = flattenLabels(items);
    expect(labels).toEqual(expect.arrayContaining([
      'Pick a color for docs.example.com…',
      'Dynamic Background',
      'Turn off Dynamic Background',
      'Inspect Element',
      'Move to Container',
      'Mute / Unmute Tab',
      'Copy Page Address',
      'Reload Page',
      'View Page Source',
      'Save Page As…'
    ]));
    expect(labels).not.toContain('Page Colors');

    const dynamic = findTopLevel(items, 'Dynamic Background');
    expect(dynamic).toBeTruthy();
    expect(dynamic.accelerator).toBe('On');
    expect(dynamic.submenu[0]).toMatchObject({
      label: 'Turn off Dynamic Background',
      action: 'page-actions-toggle-dynamic'
    });
    expect(dynamic.submenu.some((item) => item.action === 'page-actions-pick-color')).toBe(true);
    expect(dynamic.submenu.some((item) => item.action === 'page-actions-manage-colors')).toBe(false);
  });

  it('offers a clear-color action and an automatic-color action when a rule exists', () => {
    const items = pageActions.buildPageActionsMenu({
      url: 'https://example.com/',
      dynamicBackground: false,
      savedRule: { id: 'cbr-1', domain: 'example.com', color: '#123456', includeSubdomains: true },
      containers,
      currentContainerId: 'none'
    });

    const dynamic = findTopLevel(items, 'Dynamic Background');
    expect(dynamic.accelerator).toBe('Off');
    expect(dynamic.submenu[0].label).toBe('Turn on Dynamic Background');

    const clear = dynamic.submenu.find((item) => item.action === 'page-actions-clear-color');
    expect(clear).toEqual(expect.objectContaining({
      label: 'Use automatic color',
      payload: { ruleId: 'cbr-1' }
    }));
  });

  it('marks the current container and offers every other container', () => {
    const items = pageActions.buildPageActionsMenu({
      url: 'https://example.com/',
      containers,
      currentContainerId: 'work'
    });

    const move = findTopLevel(items, 'Move to Container');
    expect(move).toBeTruthy();
    const choices = move.submenu.filter((item) => item.action === 'page-actions-move-container');
    expect(choices).toHaveLength(3);
    expect(choices.find((item) => item.payload.containerId === 'work').accelerator).toBe('Current');
    expect(choices.find((item) => item.payload.containerId === 'personal').accelerator).toBe('');
    expect(move.submenu.some((item) => item.action === 'page-actions-manage-containers')).toBe(true);
  });

  it('offers per-site cache and cookie clearing from the lock badge menu', () => {
    const items = pageActions.buildSecurityMenu({ url: 'https://docs.example.com/guide' });

    const siteData = findTopLevel(items, 'Site Data');
    expect(siteData).toBeTruthy();
    expect(siteData.submenu).toEqual([
      expect.objectContaining({
        label: 'Clear Cached Files for This Site',
        action: 'page-actions-clear-site-cache',
        payload: { host: 'docs.example.com' }
      }),
      expect.objectContaining({
        label: 'Clear Cookies & Site Data for This Site',
        action: 'page-actions-clear-site-cookies',
        payload: { host: 'docs.example.com' }
      })
    ]);

    // The three-dot menu stays about the page itself.
    const pageMenu = pageActions.buildPageActionsMenu({
      url: 'https://docs.example.com/guide',
      containers,
      currentContainerId: 'none'
    });
    expect(flattenLabels(pageMenu)).not.toContain('Site Data');

    const emptyMenu = pageActions.buildSecurityMenu({ url: '' });
    expect(flattenLabels(emptyMenu)).not.toContain('Site Data');
  });

  it('builds a Site Blocker submenu with ads and AI toggles', () => {
    const items = pageActions.buildPageActionsMenu({
      url: 'https://docs.google.com/document/d/1/edit',
      containers,
      currentContainerId: 'none',
      adBlockAllowlisted: false,
      blockAiSupported: true,
      blockAiBlocking: false
    });

    const blocker = findTopLevel(items, 'Site Blocker');
    expect(blocker).toBeTruthy();
    expect(blocker.submenu).toEqual(expect.arrayContaining([
      expect.objectContaining({
        label: 'Allow Ads & Trackers on This Site',
        action: 'page-actions-toggle-adblock-allowlist',
        accelerator: 'Off'
      }),
      expect.objectContaining({
        label: 'AI Blocker',
        action: 'page-actions-toggle-block-ai',
        payload: { host: 'docs.google.com' },
        accelerator: 'Off',
        enabled: true
      })
    ]));

    const blocking = pageActions.buildPageActionsMenu({
      url: 'https://docs.google.com/document/d/1/edit',
      containers,
      currentContainerId: 'none',
      blockAiSupported: true,
      blockAiBlocking: true
    });
    const aiOn = findTopLevel(blocking, 'Site Blocker').submenu
      .find((item) => item.action === 'page-actions-toggle-block-ai');
    expect(aiOn.accelerator).toBe('On');

    const unsupported = pageActions.buildPageActionsMenu({
      url: 'https://github.com/nebuff/Napture',
      containers,
      currentContainerId: 'none'
    });
    const blockerOnOtherSite = findTopLevel(unsupported, 'Site Blocker');
    expect(blockerOnOtherSite).toBeTruthy();
    const aiOff = blockerOnOtherSite.submenu.find((item) => item.action === 'page-actions-toggle-block-ai');
    expect(aiOff.enabled).toBe(false);
    expect(aiOff.accelerator).toBe('Not available');
  });

  it('falls back to the default container and a generic pick label without a host', () => {
    const items = pageActions.buildPageActionsMenu({ url: '', containers: [] });
    const dynamic = findTopLevel(items, 'Dynamic Background');
    const pick = dynamic.submenu.find((item) => item.action === 'page-actions-pick-color');
    expect(pick.label).toBe('Pick a color for this page…');

    const move = findTopLevel(items, 'Move to Container');
    const choices = move.submenu.filter((item) => item.action === 'page-actions-move-container');
    expect(choices).toHaveLength(1);
    expect(choices[0].payload).toEqual({ containerId: 'none' });
  });
});

describe('link-bar page actions integration', () => {
  let renderer;
  let button;
  let showContextMenu;

  beforeAll(async () => {
    jest.useFakeTimers();
    renderer = loadRendererFixture();
    await Promise.resolve();
    await Promise.resolve();
    button = document.getElementById('page-actions-btn');
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    sendOmnibarPopupAction({ action: 'site-settings-closed', data: null });
    window.tabs = [];
    window.activeTabId = null;
    setRendererSetting('switchToExistingTab', false);
    setRendererSetting('customBackgroundRules', '[]');
    setRendererSetting('dynamicBackground', true);
    window.naptureAPI.createTab = jest.fn();
    window.naptureAPI.switchTab = jest.fn();
    window.naptureAPI.saveSetting = jest.fn();
    window.naptureAPI.startPageColorPick = jest.fn(() => Promise.resolve({ ok: true }));
    window.naptureAPI.inspectActiveTab = jest.fn();
    showContextMenu = jest.fn();
    window.naptureAPI.showTabContextMenu = showContextMenu;
    window.naptureAPI.toggleOmnibarPopup = jest.fn();
  });

  it('shows the three-dot button only for real pages', () => {
    renderer.createTab('napture://welcome', true);
    expect(button.classList.contains('hidden')).toBe(true);

    renderer.createTab('https://docs.example.com/guide', true);
    expect(button.classList.contains('hidden')).toBe(false);
  });

  it('hides the three-dot button when the link bar is too narrow to hold it', () => {
    const bar = document.getElementById('address-container');
    bar.getBoundingClientRect = () => ({ top: 0, bottom: 36, left: 0, right: 120, width: 120, height: 36 });
    button.getBoundingClientRect = () => ({ top: 6, bottom: 30, left: 112, right: 136, width: 24, height: 24 });

    renderer.createTab('https://docs.example.com/guide', true);

    expect(button.classList.contains('hidden')).toBe(false);
    expect(button.classList.contains('is-clipped')).toBe(true);

    delete bar.getBoundingClientRect;
    delete button.getBoundingClientRect;
  });

  it('shows the three-dot button again when the link bar has room', () => {
    const bar = document.getElementById('address-container');
    bar.getBoundingClientRect = () => ({ top: 0, bottom: 36, left: 0, right: 120, width: 120, height: 36 });
    button.getBoundingClientRect = () => ({ top: 6, bottom: 30, left: 112, right: 136, width: 24, height: 24 });
    renderer.createTab('https://docs.example.com/guide', true);
    expect(button.classList.contains('is-clipped')).toBe(true);

    bar.getBoundingClientRect = () => ({ top: 0, bottom: 36, left: 0, right: 260, width: 260, height: 36 });
    button.getBoundingClientRect = () => ({ top: 6, bottom: 30, left: 214, right: 238, width: 24, height: 24 });
    sendZoomChanged(100, window.activeTabId);

    expect(button.classList.contains('hidden')).toBe(false);
    expect(button.classList.contains('is-clipped')).toBe(false);

    delete bar.getBoundingClientRect;
    delete button.getBoundingClientRect;
  });

  it('opens the site settings popup from the three-dot button', async () => {
    renderer.createTab('https://docs.example.com/guide', true);
    button.click();
    await flushMicrotasks();

    expect(showContextMenu).not.toHaveBeenCalled();
    expect(window.naptureAPI.toggleOmnibarPopup).toHaveBeenCalledTimes(1);
    const [call] = window.naptureAPI.toggleOmnibarPopup.mock.calls[0];
    expect(call.type).toBe('site-settings');
    expect(call.rect).toEqual(expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }));
    const html = call.data.html;
    expect(html).not.toContain('Page Colors');
    expect(html).toContain('Dynamic Background');
    expect(html).toContain('page-actions-pick-color');
  });

  it('toggles Dynamic Background from the nested menu', () => {
    renderer.createTab('https://docs.example.com/guide', true);
    sendTabContextMenuAction('page-actions-toggle-dynamic');

    expect(window.naptureAPI.saveSetting).toHaveBeenCalledWith('dynamicBackground', false);
  });

  it('toggles AI Blocker for the active site from the Site Blocker menu', async () => {
    window.naptureAPI.getBlockAiSiteState = jest.fn(() => Promise.resolve({
      ok: true,
      host: 'docs.google.com',
      supported: true,
      blocking: false
    }));
    window.naptureAPI.setBlockAiSiteRules = jest.fn(() => Promise.resolve({
      ok: true,
      host: 'docs.google.com',
      features: ['panel'],
      override: true
    }));
    renderer.createTab('https://docs.google.com/document/d/1/edit', true);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    sendTabContextMenuAction('page-actions-toggle-block-ai', { host: 'docs.google.com' });

    expect(window.naptureAPI.setBlockAiSiteRules).toHaveBeenCalledWith({
      host: 'docs.google.com',
      enabled: true
    });
  });

  it('starts the eyedropper for the active tab', () => {
    renderer.createTab('https://docs.example.com/guide', true);
    sendTabContextMenuAction('page-actions-pick-color');

    expect(window.naptureAPI.startPageColorPick).toHaveBeenCalledTimes(1);
  });

  it('stores a sampled color as a domain rule', () => {
    renderer.createTab('https://docs.example.com/guide', true);
    sendPageColorPicked({
      url: 'https://docs.example.com/guide',
      color: '#A1B2C3',
      includeSubdomains: true
    });

    const call = window.naptureAPI.saveSetting.mock.calls.find(([key]) => key === 'customBackgroundRules');
    expect(call).toBeTruthy();
    const rules = JSON.parse(call[1]);
    expect(rules).toEqual([
      expect.objectContaining({
        domain: 'docs.example.com',
        color: '#a1b2c3',
        includeSubdomains: true
      })
    ]);
  });

  it('clears cached files for the active site from the page menu', () => {
    renderer.createTab('https://docs.example.com/guide', true);
    window.confirm = jest.fn(() => true);
    window.naptureAPI.clearPageSiteData = jest.fn(() => Promise.resolve({ ok: true, host: 'docs.example.com' }));

    sendTabContextMenuAction('page-actions-clear-site-cache');

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('cached files'));
    expect(window.naptureAPI.clearPageSiteData).toHaveBeenCalledWith({ category: 'cache' });
  });

  it('does nothing when the per-site clear is cancelled', () => {
    renderer.createTab('https://docs.example.com/guide', true);
    window.confirm = jest.fn(() => false);
    window.naptureAPI.clearPageSiteData = jest.fn();

    sendTabContextMenuAction('page-actions-clear-site-cookies');

    expect(window.naptureAPI.clearPageSiteData).not.toHaveBeenCalled();
  });

  it('clears the saved rule for the current domain', () => {
    renderer.createTab('https://docs.example.com/guide', true);
    setRendererSetting('customBackgroundRules', JSON.stringify([
      { id: 'cbr-docs', domain: 'docs.example.com', color: '#123456', includeSubdomains: false }
    ]));

    sendTabContextMenuAction('page-actions-clear-color', { ruleId: 'cbr-docs' });

    const call = window.naptureAPI.saveSetting.mock.calls.find(([key]) => key === 'customBackgroundRules');
    expect(call).toBeTruthy();
    expect(JSON.parse(call[1])).toEqual([]);
  });
});

describe('link-bar page actions wiring', () => {
  const shell = read('napture/renderer/index.html');
  const renderer = read('napture/renderer/renderer.js');
  const main = readMainSource();
  const preload = read('napture/preload.js');
  const css = read('napture/newebx/chrome/userChrome.css');
  const picker = read('napture/renderer/page-color-picker.html') + read('napture/renderer/page-color-picker.js');

  it('places a three-dot button at the right edge of the address container', () => {
    const addressStart = shell.indexOf('id="address-container"');
    const addressEnd = shell.indexOf('id="address-suggestions"');
    const buttonAt = shell.indexOf('id="page-actions-btn"');
    expect(addressStart).toBeGreaterThan(-1);
    expect(buttonAt).toBeGreaterThan(addressStart);
    expect(buttonAt).toBeLessThan(addressEnd);
    expect(shell).toContain('aria-label="Site settings"');
    expect(shell).toContain('<script src="../page-actions.js"></script>');
    expect(shell).toContain('<script src="../custom-background-rules.js"></script>');
    expect(css).toContain('#page-actions-btn');
    expect(css).toContain('#page-actions-btn.is-clipped');
  });

  it('builds and dispatches the menu from the renderer', () => {
    expect(renderer).toContain('function buildPageActionsMenuItems()');
    expect(renderer).toMatch(/function openPageActionsMenu\(/);
    expect(renderer).toContain('function handlePageAction(action, payload)');
    expect(renderer).toContain("action.indexOf('page-actions-') === 0");
    expect(renderer).toContain('NapturePageActions.buildPageActionsMenu');
    expect(renderer).toContain('onPageColorPicked');
  });

  it('saves picked colors as domain rules and can clear them', () => {
    expect(renderer).toContain('api.upsertRule(rules');
    expect(renderer).toContain("saveSetting('customBackgroundRules'");
    expect(renderer).toContain('api.removeRule(readCustomBackgroundRules()');
    expect(renderer).toContain("saveSetting('dynamicBackground'");
    expect(renderer).not.toContain('page-actions-manage-colors');
  });

  it('captures the active page and hosts the eyedropper in a top-level overlay view', () => {
    expect(main).toContain("ipcMain.handle('start-page-color-pick'");
    expect(main).toContain('capturePage()');
    expect(main).toContain("win.webContents.send('page-color-picked'");
    expect(main).toContain("ipcMain.on('finish-page-color-pick'");
    expect(main).toContain("ipcMain.on('cancel-page-color-pick'");
    expect(main).toContain('page-color-picker.html');
    expect(main).toContain("'inspect-active-tab'");
    expect(main).toContain("'page-actions-view-source'");
    expect(main).toContain("'page-actions-save-as'");
    expect(main).toContain("'page-actions-clear-site-data'");
    expect(preload).toContain('clearPageSiteData');
  });

  it('exposes the page action APIs through the chrome preload bridge', () => {
    expect(preload).toContain('startPageColorPick');
    expect(preload).toContain('finishPageColorPick');
    expect(preload).toContain('cancelPageColorPick');
    expect(preload).toContain('onPageColorPicked');
    expect(preload).toContain('inspectActiveTab');
    expect(preload).toContain('viewPageSource');
    expect(preload).toContain('savePageAs');
  });

  it('renders a full-page screenshot picker with scope and apply controls', () => {
    expect(picker).toContain('id="page-color-canvas"');
    expect(picker).toContain('window.showShot');
    expect(picker).toContain('getImageData');
    expect(picker).toContain('id="include-subdomains"');
    expect(picker).toContain('id="btn-apply"');
    expect(picker).toContain('finishPageColorPick');
    expect(picker).toContain('cancelPageColorPick');
  });
});
