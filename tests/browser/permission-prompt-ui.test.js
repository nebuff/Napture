/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const pageHtml = fs.readFileSync(path.join(root, 'napture', 'renderer', 'permission-prompt.html'), 'utf8');
// Parse the real page and drop its scripts instead of regex-stripping markup.
const pageDom = new DOMParser().parseFromString(pageHtml, 'text/html');
pageDom.querySelectorAll('script').forEach((script) => script.remove());
const bodyHtml = pageDom.body.innerHTML;

let api;
let showPrompt;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function basePayload(overrides = {}) {
  return Object.assign({
    requestId: 7,
    host: 'permission.site',
    kind: 'notifications',
    deviceKind: '',
    choices: ['block', 'allow'],
    label: 'Show notifications',
    labelTemplate: '',
    labels: {
      wantsTo: 'wants to',
      allow: 'Allow',
      block: 'Block',
      allowWhileVisiting: 'Allow while visiting the site',
      allowOnce: 'Allow this time',
      neverAllow: 'Never allow',
      preview: 'Preview',
      stopPreview: 'Stop preview',
      systemDefault: 'System default',
      camera: 'Camera',
      microphone: 'Microphone',
      device: 'Device',
      close: 'Close',
      shareScreen: 'Share your screen',
      shareTab: 'Share a Napture tab',
      chooseTab: 'Choose a tab',
      noTabs: 'No other tabs to share',
      cancel: 'Cancel'
    }
  }, overrides);
}

beforeAll(() => {
  window.requestAnimationFrame = (cb) => { cb(0); return 0; };
  window.cancelAnimationFrame = () => {};
  api = {
    onPermissionPrompt: jest.fn(),
    respondPermission: jest.fn(),
    setPermissionPromptHeight: jest.fn(),
    translate: (key) => key
  };
  window.naptureAPI = api;
  document.body.innerHTML = bodyHtml;
  require('../../napture/renderer/permission-prompt.js');
  showPrompt = api.onPermissionPrompt.mock.calls[0][0];
});

beforeEach(() => {
  jest.clearAllMocks();
  document.getElementById('permission-card').hidden = true;
  document.getElementById('permission-actions').innerHTML = '';
});

describe('Permission prompt overlay', () => {
  it('shows the site, request label and block/allow choices', () => {
    showPrompt(basePayload());

    expect(document.getElementById('permission-card').hidden).toBe(false);
    expect(document.getElementById('permission-host').textContent).toBe('permission.site');
    expect(document.getElementById('permission-wants-to').textContent).toBe('wants to');
    expect(document.getElementById('permission-label').textContent).toBe('Show notifications');
    const buttons = Array.from(document.querySelectorAll('#permission-actions .permission-btn'));
    expect(buttons.map((button) => button.textContent)).toEqual(['Block', 'Allow']);
    expect(buttons.map((button) => button.dataset.choice)).toEqual(['block', 'allow']);
    expect(document.getElementById('permission-device-panel').hidden).toBe(true);
    expect(api.setPermissionPromptHeight).toHaveBeenCalled();
  });

  it('shows the device panel and the three visiting-site choices for cameras', () => {
    showPrompt(basePayload({
      requestId: 8,
      kind: 'camera',
      deviceKind: 'videoinput',
      choices: ['allow', 'once', 'block'],
      label: 'Use available cameras (1)',
      labelTemplate: 'Use available cameras ({count})'
    }));

    expect(document.getElementById('permission-device-panel').hidden).toBe(false);
    expect(document.getElementById('permission-preview').hidden).toBe(false);
    expect(document.getElementById('permission-audio').hidden).toBe(true);
    const buttons = Array.from(document.querySelectorAll('#permission-actions .permission-btn'));
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Allow while visiting the site',
      'Allow this time',
      'Never allow'
    ]);
    expect(buttons.map((button) => button.dataset.choice)).toEqual(['allow', 'once', 'block']);
    expect(document.getElementById('permission-actions').classList.contains('is-stacked')).toBe(true);
    expect(document.getElementById('permission-device-select').options.length).toBeGreaterThan(0);
  });

  it('sends the chosen answer back to the main process', () => {
    showPrompt(basePayload());
    const allow = document.querySelector('#permission-actions [data-choice="allow"]');
    allow.click();

    expect(api.respondPermission).toHaveBeenCalledWith({ requestId: 7, choice: 'allow' });
    expect(document.getElementById('permission-card').hidden).toBe(true);
  });

  it('treats the close button and Escape as a dismiss', () => {
    showPrompt(basePayload());
    document.getElementById('permission-close').click();
    expect(api.respondPermission).toHaveBeenCalledWith({ requestId: 7, choice: 'dismiss' });

    jest.clearAllMocks();
    showPrompt(basePayload({ requestId: 9 }));
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    expect(api.respondPermission).toHaveBeenCalledWith({ requestId: 9, choice: 'dismiss' });
  });

  it('offers the screen or a Napture tab as the screen-mirroring source', () => {
    showPrompt(basePayload({
      requestId: 11,
      kind: 'screen',
      choices: ['allow', 'block'],
      label: 'Choose what to share',
      tabs: [
        { id: 'tab-1', title: 'Docs' },
        { id: 'tab-2', title: 'Mail' }
      ]
    }));

    expect(document.getElementById('permission-share-panel').hidden).toBe(false);
    expect(document.getElementById('permission-device-panel').hidden).toBe(true);
    expect(document.querySelectorAll('#permission-actions .permission-btn')).toHaveLength(0);
    expect(document.getElementById('permission-share-screen-label').textContent).toBe('Share your screen');
    expect(document.getElementById('permission-share-tab-label').textContent).toBe('Share a Napture tab');

    document.getElementById('permission-share-tab').click();
    expect(document.getElementById('permission-tab-panel').hidden).toBe(false);
    expect(document.getElementById('permission-tab-heading').textContent).toBe('Choose a tab');
    const tabs = Array.from(document.querySelectorAll('#permission-tab-list .permission-tab'));
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Docs', 'Mail']);

    tabs[1].click();
    expect(api.respondPermission).toHaveBeenCalledWith({
      requestId: 11,
      choice: 'allow',
      source: 'tab',
      tabId: 'tab-2'
    });
  });

  it('shares the whole screen, or cancels without starting a share', () => {
    showPrompt(basePayload({
      requestId: 12,
      kind: 'screen',
      choices: ['allow', 'block'],
      label: 'Choose what to share',
      tabs: []
    }));

    expect(document.getElementById('permission-share-tab').disabled).toBe(true);
    expect(document.getElementById('permission-tab-empty').hidden).toBe(false);
    expect(document.getElementById('permission-tab-empty').textContent).toBe('No other tabs to share');

    document.getElementById('permission-share-screen').click();
    expect(api.respondPermission).toHaveBeenCalledWith({ requestId: 12, choice: 'allow', source: 'screen' });

    jest.clearAllMocks();
    showPrompt(basePayload({
      requestId: 13,
      kind: 'screen',
      choices: ['allow', 'block'],
      label: 'Choose what to share',
      tabs: [{ id: 'tab-1', title: 'Docs' }]
    }));
    document.getElementById('permission-share-cancel').click();
    expect(api.respondPermission).toHaveBeenCalledWith({ requestId: 13, choice: 'dismiss' });
  });

  it('asks whether to install an extension and sends the install answer', () => {
    showPrompt(basePayload({
      requestId: 14,
      host: 'Chrome Web Store',
      kind: 'extension-install',
      choices: ['cancel', 'install'],
      label: 'Do you want to install "Ultimate Car Driving Game"?',
      labels: Object.assign({}, basePayload().labels, {
        wantsTo: 'wants to install an extension',
        install: 'Install'
      })
    }));

    expect(document.getElementById('permission-host').textContent).toBe('Chrome Web Store');
    expect(document.getElementById('permission-wants-to').textContent).toBe('wants to install an extension');
    expect(document.getElementById('permission-label').textContent).toBe('Do you want to install "Ultimate Car Driving Game"?');
    const buttons = Array.from(document.querySelectorAll('#permission-actions .permission-btn'));
    expect(buttons.map((button) => button.textContent)).toEqual(['Cancel', 'Install']);
    expect(buttons.map((button) => button.dataset.choice)).toEqual(['cancel', 'install']);
    expect(document.getElementById('permission-actions').classList.contains('is-stacked')).toBe(false);

    buttons[1].click();
    expect(api.respondPermission).toHaveBeenCalledWith({ requestId: 14, choice: 'install' });
    expect(document.getElementById('permission-card').hidden).toBe(true);
  });

  it('ignores answers for a request that is already settled', () => {
    showPrompt(basePayload({ requestId: 10 }));
    document.querySelector('#permission-actions [data-choice="block"]').click();
    document.querySelector('#permission-actions [data-choice="allow"]').click();

    expect(api.respondPermission).toHaveBeenCalledTimes(1);
    expect(api.respondPermission).toHaveBeenCalledWith({ requestId: 10, choice: 'block' });
  });
});
