/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const {
  loadRendererFixture,
  setRendererSetting,
  sendOmnibarPopupAction
} = require('./helpers/renderer-fixture');
const { readMainSource } = require('./helpers/main-source');

const root = path.join(__dirname, '..', '..');
const pageActions = require(path.join(root, 'napture', 'page-actions.js'));
require(path.join(root, 'napture', 'custom-background-rules.js'));

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

function decodePayload(node) {
  return JSON.parse(decodeURIComponent(node.getAttribute('data-payload')));
}

async function flushMicrotasks() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

describe('site settings popup model and markup', () => {
  const containers = [
    { id: 'none', name: 'No Container', color: null },
    { id: 'work', name: 'Work', color: '#e05252' },
    { id: 'personal', name: 'Personal', color: '#4caf50' }
  ];

  function sampleModel(overrides = {}) {
    return pageActions.buildSiteSettingsModel({
      url: 'https://docs.example.com/guide',
      securityLabel: 'Connection is secure (HTTPS)',
      securityTone: 'secure',
      permissions: [
        { name: 'microphone', label: 'Microphone', decision: 'block' },
        { name: 'camera', label: 'Camera', decision: 'ask' }
      ],
      adBlockAllowlisted: false,
      blockAiSupported: true,
      blockAiBlocking: false,
      dynamicBackground: true,
      savedRule: null,
      containers,
      currentContainerId: 'work',
      readerModeAvailable: true,
      readerModeActive: false,
      booked: true,
      zoomPercent: 110,
      mediaDownload: {
        label: 'Download Media',
        submenu: [
          {
            label: 'Video',
            action: 'page-actions-download-media',
            payload: { kind: 'video', quality: 'best' }
          }
        ]
      },
      ...overrides
    });
  }

  function renderRoot(html) {
    const root = document.createElement('div');
    root.innerHTML = html;
    return root;
  }

  it('builds the screenshot layout with quick actions and titled sections, without Extensions', () => {
    const html = pageActions.renderSiteSettingsHtml(sampleModel());
    const root = renderRoot(html);

    expect(root.querySelector('.site-settings')).not.toBeNull();
    expect(html.toLowerCase()).not.toContain('extensions');

    const quick = root.querySelectorAll('.site-settings-top .site-settings-round');
    expect(quick).toHaveLength(4);
    expect(quick[0].getAttribute('aria-label')).toBe('Bookmark');
    expect(quick[0].getAttribute('aria-pressed')).toBe('true');
    expect(decodePayload(quick[0])).toEqual({ action: 'site-settings-toggle-bookmark', payload: null });
    expect(decodePayload(quick[1]).action).toBe('page-actions-toggle-reader');
    expect(decodePayload(quick[1]).payload).toBeNull();
    expect(quick[2].getAttribute('aria-label')).toBe('Pick a color for docs.example.com…');
    expect(decodePayload(quick[2]).action).toBe('page-actions-pick-color');
    expect(decodePayload(quick[3]).action).toBe('page-actions-copy-url');

    // Each quick action uses a clear icon: bookmark, open book, palette, link.
    expect(Array.from(quick).map((node) => node.getAttribute('data-icon'))).toEqual([
      'bookmark', 'book', 'palette', 'link'
    ]);
    quick.forEach((node) => expect(node.querySelector('svg')).not.toBeNull());

    const headings = Array.from(root.querySelectorAll('.site-settings-heading'))
      .map((node) => node.querySelector('span:last-child').textContent);
    expect(headings).toEqual(['Security', 'Permissions', 'Cookies & Trackers', 'Page']);
    expect(root.querySelectorAll('.site-settings-heading svg')).toHaveLength(4);
  });

  it('puts connection, permission and site-data security controls in the popup', () => {
    const html = pageActions.renderSiteSettingsHtml(sampleModel());
    const root = renderRoot(html);

    const connection = root.querySelector('.site-settings-row.is-static');
    expect(connection.textContent).toContain('Connection is secure (HTTPS)');
    expect(connection.textContent).toContain('docs.example.com');
    expect(connection.querySelector('.site-settings-row-icon').getAttribute('data-tone')).toBe('secure');

    const permissionRows = Array.from(root.querySelectorAll('.site-settings-row'))
      .filter((row) => row.querySelector('.site-settings-row-title') &&
        (row.textContent.includes('Microphone') || row.textContent.includes('Camera')));
    expect(permissionRows).toHaveLength(2);
    expect(permissionRows[0].querySelector('.site-settings-pill').textContent).toBe('Blocked');
    expect(permissionRows[1].querySelector('.site-settings-pill').textContent).toBe('Ask');
    expect(permissionRows[0].querySelector('.site-settings-row-status')).toBeNull();
    expect(permissionRows[0].querySelector('.site-settings-row-copy')).toBeNull();
    expect(decodePayload(permissionRows[0])).toEqual({
      action: 'site-settings-cycle-permission',
      payload: { name: 'microphone' }
    });

    const adblockRow = root.querySelector('[aria-label="Site Blocker: On"]');
    expect(adblockRow).not.toBeNull();
    expect(adblockRow.querySelector('.site-settings-switch').getAttribute('data-on')).toBe('true');
    const aiRow = root.querySelector('[aria-label="AI Blocker: Off"]');
    expect(aiRow.querySelector('.site-settings-switch').getAttribute('data-on')).toBe('false');

    const actions = Array.from(root.querySelectorAll('[data-action="site-settings-action"]'))
      .map((node) => decodePayload(node));
    expect(actions).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'page-actions-clear-site-cache', payload: { host: 'docs.example.com' } }),
      expect.objectContaining({ action: 'page-actions-clear-site-cookies', payload: { host: 'docs.example.com' } }),
      expect.objectContaining({ action: 'page-actions-toggle-adblock-allowlist', payload: { host: 'docs.example.com' } }),
      expect.objectContaining({ action: 'page-actions-toggle-block-ai', payload: { host: 'docs.example.com' } })
    ]));

    const page = root.querySelector('section[aria-label="Page"]');
    expect(page.textContent).toContain('Dynamic Background');
    const dynamicRow = page.querySelector('[aria-label="Dynamic Background: On"]');
    expect(dynamicRow).not.toBeNull();
    expect(dynamicRow.querySelector('.site-settings-switch').getAttribute('data-on')).toBe('true');
    expect(page.textContent).toContain('Move to Container');
    expect(page.textContent).toContain('Work');
    expect(page.textContent).toContain('Download Media');
    expect(page.querySelectorAll('.site-settings-tool')).toHaveLength(8);
  });

  it('renders container and media submenus with a back button', () => {
    const containersHtml = pageActions.renderSiteSettingsHtml(sampleModel({ submenu: 'containers' }));
    const containersRoot = renderRoot(containersHtml);
    const back = containersRoot.querySelector('.site-settings-back');
    expect(back).not.toBeNull();
    expect(decodePayload(back).action).toBe('site-settings-close-submenu');
    const containerRows = Array.from(containersRoot.querySelectorAll('.site-settings-rows .site-settings-row'));
    expect(containerRows).toHaveLength(3);
    expect(containerRows[1].textContent).toContain('Work');
    expect(containerRows[1].textContent).toContain('Current');
    expect(decodePayload(containerRows[1])).toEqual({
      action: 'page-actions-move-container',
      payload: { containerId: 'work' }
    });

    const mediaHtml = pageActions.renderSiteSettingsHtml(sampleModel({ submenu: 'media' }));
    const mediaRoot = renderRoot(mediaHtml);
    expect(mediaRoot.querySelector('.site-settings-subtitle').textContent).toBe('Download Media');
    const mediaRow = mediaRoot.querySelector('.site-settings-rows .site-settings-row');
    expect(decodePayload(mediaRow)).toEqual({
      action: 'page-actions-download-media',
      payload: { kind: 'video', quality: 'best' }
    });
  });

  it('escapes untrusted labels and keeps unsafe swatch colours out of styles', () => {
    const html = pageActions.renderSiteSettingsHtml(sampleModel({
      permissions: [{ name: 'camera', label: '<img src=x onerror=alert(1)>', decision: 'ask' }],
      containers: [{ id: 'bad', name: '"><script>alert(1)</script>', color: 'url(javascript:alert(1))' }]
    }));
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('javascript:alert');
    expect(html).not.toContain('url(javascript');
  });
});

describe('site settings popup wiring', () => {
  const shell = read('napture/renderer/index.html');
  const renderer = read('napture/renderer/renderer.js');
  const popupJs = read('napture/renderer/omnibar-popup.js');
  const popupHtml = read('napture/renderer/omnibar-popup.html');
  const main = readMainSource();

  it('removes the lock badge from the link bar and keeps the three-dot trigger', () => {
    expect(shell).not.toContain('id="security-badge"');
    expect(shell).toContain('id="page-actions-btn"');
    expect(shell).toContain('aria-label="Site settings"');
    expect(shell).toContain('data-i18n-aria-label="site_settings"');
    expect(renderer).not.toContain('function openSecurityMenu');
    expect(renderer).toContain('function getSecurityInfo(');
    expect(renderer).toContain('NapturePageActions.buildSiteSettingsModel');
    expect(renderer).toContain('NapturePageActions.renderSiteSettingsHtml');
  });

  it('wires outside click, Escape and keyboard navigation for the popup', () => {
    expect(renderer).toContain("!e.target.closest('#page-actions-btn')");
    expect(renderer).toContain("action === 'site-settings-closed'");
    expect(renderer).toContain("action === 'site-settings-action'");
    expect(renderer).toContain('function handleSiteSettingsAction(');
    expect(popupJs).toContain("overlayType === 'site-settings'");
    expect(popupJs).toContain("e.key === 'ArrowDown'");
    expect(popupJs).toContain("e.key === 'Home'");
    expect(popupJs).toContain("e.key === 'Escape'");
    expect(popupJs).toContain('data-focus-key');
    expect(popupHtml).toContain('.site-settings-round');
    expect(popupHtml).toContain('.site-settings-row');
    expect(popupHtml).toContain('body[data-overlay-type="site-settings"]');
  });

  it('keeps the popup and its rows compact, with toggles and pills instead of tile rows', () => {
    expect(popupHtml).toContain('.site-settings-switch');
    expect(popupHtml).toContain('.site-settings-pill');
    expect(popupHtml).not.toContain('.site-settings-row-copy');
    expect(popupHtml).not.toContain('.site-settings-row-status');
    expect(popupHtml).toMatch(/\.site-settings-row \{[\s\S]*?min-height: 28px;[\s\S]*?height: 28px;/);
    expect(popupHtml).toMatch(/\.site-settings-row-icon \{[\s\S]*?width: 18px;[\s\S]*?height: 18px;/);
    expect(popupHtml).toMatch(/\.site-settings-round \{[\s\S]*?width: 32px;[\s\S]*?height: 32px;/);
    expect(main).toContain('siteSettings ? 320');
    expect(popupJs).toContain("document.body.dataset.overlayType === 'site-settings' ? 420 : 460");
  });

  it('refreshes the site settings overlay in main and keeps it open on actions', () => {
    expect(main).toContain("type === 'active-widgets' || type === 'linkbar' || type === 'site-settings'");
    expect(main).toContain("'site-settings-action'");
    expect(main).toContain("type === 'site-settings'");
    expect(main).toContain("action: 'site-settings-closed'");
    expect(main).not.toContain("'linkbar-security-menu'");
  });
});

describe('site settings popup in the chrome renderer', () => {
  let renderer;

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
    sendOmnibarPopupAction({ action: 'site-settings-closed', data: null });
    window.tabs = [];
    window.activeTabId = null;
    window.customBookmarks = [];
    setRendererSetting('switchToExistingTab', false);
    setRendererSetting('customBackgroundRules', '[]');
    setRendererSetting('dynamicBackground', true);
    window.naptureAPI.createTab = jest.fn();
    window.naptureAPI.switchTab = jest.fn();
    window.naptureAPI.saveSetting = jest.fn();
    window.naptureAPI.showTabContextMenu = jest.fn();
    window.naptureAPI.toggleOmnibarPopup = jest.fn();
    window.naptureAPI.hideOmnibarPopup = jest.fn();
    window.naptureAPI.getSitePermissions = jest.fn(() => Promise.resolve({
      host: 'discord.com',
      permissions: [
        { name: 'microphone', label: 'Microphone', decision: 'block' },
        { name: 'camera', label: 'Camera', decision: 'ask' }
      ]
    }));
    window.naptureAPI.getAdblockSiteState = jest.fn(() => Promise.resolve({
      ok: true,
      host: 'discord.com',
      allowlisted: false
    }));
    window.naptureAPI.getBlockAiSiteState = jest.fn(() => Promise.resolve({
      ok: true,
      host: 'discord.com',
      supported: true,
      blocking: false
    }));
  });

  function openPopup() {
    document.getElementById('page-actions-btn').click();
    return flushMicrotasks();
  }

  function latestHtml() {
    const calls = window.naptureAPI.toggleOmnibarPopup.mock.calls;
    return calls[calls.length - 1][0].data.html;
  }

  it('opens the popup for the active site and reports security info from the old badge', async () => {
    renderer.createTab('https://discord.com/channels/1', true);
    await Promise.resolve();
    await Promise.resolve();

    expect(document.getElementById('security-badge')).toBeNull();
    await openPopup();

    expect(window.naptureAPI.toggleOmnibarPopup).toHaveBeenCalledTimes(1);
    const [call] = window.naptureAPI.toggleOmnibarPopup.mock.calls[0];
    expect(call.type).toBe('site-settings');
    expect(call.data.html).toContain('Connection is secure (HTTPS)');
    expect(call.data.html).toContain('Microphone');
    expect(call.data.html.toLowerCase()).not.toContain('extensions');
    expect(window.naptureAPI.showTabContextMenu).not.toHaveBeenCalled();
  });

  it('updates the popup when a setting changes', async () => {
    renderer.createTab('https://discord.com/channels/1', true);
    await Promise.resolve();
    await Promise.resolve();
    await openPopup();
    expect(latestHtml()).toContain('Dynamic Background: On');

    setRendererSetting('dynamicBackground', false);
    expect(window.naptureAPI.toggleOmnibarPopup.mock.calls.length).toBeGreaterThan(1);
    expect(latestHtml()).toContain('Dynamic Background: Off');
  });

  it('cycles a site permission from the popup and repaints with the new state', async () => {
    let decision = 'block';
    window.naptureAPI.getSitePermissions = jest.fn(() => Promise.resolve({
      host: 'discord.com',
      permissions: [{ name: 'microphone', label: 'Microphone', decision }]
    }));
    window.naptureAPI.setSitePermission = jest.fn(({ name, decision: next }) => {
      decision = next;
      return Promise.resolve({
        ok: true,
        permissions: [{ name, label: 'Microphone', decision }]
      });
    });
    renderer.createTab('https://discord.com/channels/1', true);
    await Promise.resolve();
    await Promise.resolve();
    await openPopup();

    sendOmnibarPopupAction({
      action: 'site-settings-action',
      data: { action: 'site-settings-cycle-permission', payload: { name: 'microphone' } }
    });
    await flushMicrotasks();

    expect(window.naptureAPI.setSitePermission).toHaveBeenCalledWith({
      name: 'microphone',
      decision: 'allow'
    });
    expect(latestHtml()).toContain('Microphone: Allowed');
  });

  it('toggles the page bookmark from the quick action row', async () => {
    renderer.createTab('https://discord.com/channels/1', true);
    await Promise.resolve();
    await Promise.resolve();
    await openPopup();
    expect(latestHtml()).toContain('aria-pressed="false"');

    sendOmnibarPopupAction({
      action: 'site-settings-action',
      data: { action: 'site-settings-toggle-bookmark', payload: null }
    });
    await flushMicrotasks();

    expect(window.customBookmarks.some((item) => item.url === 'https://discord.com/channels/1')).toBe(true);
    expect(latestHtml()).toContain('aria-label="Bookmark" aria-pressed="true"');
  });

  it('opens and closes the container submenu inside the popup', async () => {
    renderer.createTab('https://discord.com/channels/1', true);
    await Promise.resolve();
    await Promise.resolve();
    await openPopup();

    sendOmnibarPopupAction({
      action: 'site-settings-action',
      data: { action: 'site-settings-open-submenu', payload: { menu: 'containers' } }
    });
    await flushMicrotasks();
    expect(latestHtml()).toContain('site-settings-close-submenu');
    expect(latestHtml()).toContain('No Container');
    expect(latestHtml()).toContain('Current');

    sendOmnibarPopupAction({
      action: 'site-settings-action',
      data: { action: 'site-settings-close-submenu', payload: null }
    });
    await flushMicrotasks();
    expect(latestHtml()).not.toContain('site-settings-close-submenu');
    expect(latestHtml()).toContain('Cookies &amp; Trackers');
  });

  it('closes when the main process hides the popup and reopens on the next click', async () => {
    renderer.createTab('https://discord.com/channels/1', true);
    await Promise.resolve();
    await Promise.resolve();
    await openPopup();

    sendOmnibarPopupAction({ action: 'site-settings-closed', data: null });

    document.getElementById('page-actions-btn').click();
    await flushMicrotasks();
    expect(window.naptureAPI.toggleOmnibarPopup).toHaveBeenCalledTimes(2);
    expect(window.naptureAPI.hideOmnibarPopup).not.toHaveBeenCalled();
  });

  it('does not close on an outside click of another chrome control until dismissed', async () => {
    renderer.createTab('https://discord.com/channels/1', true);
    await Promise.resolve();
    await Promise.resolve();
    await openPopup();

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(window.naptureAPI.hideOmnibarPopup).toHaveBeenCalled();
  });
});
