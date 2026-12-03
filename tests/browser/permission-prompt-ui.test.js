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
      close: 'Close'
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

  it('ignores answers for a request that is already settled', () => {
    showPrompt(basePayload({ requestId: 10 }));
    document.querySelector('#permission-actions [data-choice="block"]').click();
    document.querySelector('#permission-actions [data-choice="allow"]').click();

    expect(api.respondPermission).toHaveBeenCalledTimes(1);
    expect(api.respondPermission).toHaveBeenCalledWith({ requestId: 10, choice: 'block' });
  });
});
