/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const { loadRendererFixture, setRendererSetting } = require('./helpers/renderer-fixture');

const root = path.join(__dirname, '..', '..');
require(path.join(root, 'napture', 'page-actions.js'));

describe('debug', () => {
  let renderer;
  beforeAll(async () => {
    jest.useFakeTimers();
    renderer = loadRendererFixture();
    await Promise.resolve();
    await Promise.resolve();
  });
  afterAll(() => { jest.useRealTimers(); });

  it('debugs lock menu', async () => {
    window.tabs = [];
    window.activeTabId = null;
    setRendererSetting('switchToExistingTab', false);
    window.naptureAPI.createTab = jest.fn();
    window.naptureAPI.switchTab = jest.fn();
    window.naptureAPI.saveSetting = jest.fn();
    window.naptureAPI.showTabContextMenu = jest.fn();
    window.naptureAPI.toggleOmnibarPopup = jest.fn();
    window.naptureAPI.getSitePermissions = jest.fn(() => Promise.resolve({
      host: 'discord.com',
      permissions: [{ name: 'microphone', label: 'Microphone', decision: 'block' }]
    }));

    console.log('NapturePageActions?', !!window.NapturePageActions);
    renderer.createTab('https://discord.com/channels/1', true);
    await Promise.resolve();
    await Promise.resolve();

    try {
      document.getElementById('page-actions-btn').click();
    } catch (err) {
      console.log('CLICK THREW', err);
    }
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    console.log('getSitePermissions calls', window.naptureAPI.getSitePermissions.mock.calls.length);
    console.log('showTabContextMenu calls', window.naptureAPI.showTabContextMenu.mock.calls.length);
    expect(true).toBe(true);
  });
});
