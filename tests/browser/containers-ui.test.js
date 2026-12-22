/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const { loadRendererFixture, sendThemeColor, setRendererSetting } = require('./helpers/renderer-fixture');

const CHROME_CSS = fs.readFileSync(
  path.join(__dirname, '..', '..', 'napture', 'newebx', 'chrome', 'userChrome.css'),
  'utf8'
);

const CONTAINERS = [
  { id: 'work', name: 'Work', color: '#f18e32', icon: 'briefcase' },
  { id: 'personal', name: 'Personal', color: '#4f7cff', icon: 'circle' }
];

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
  window.tabs = [];
  window.activeTabId = null;
  window.naptureAPI.createTab = jest.fn();
  window.naptureAPI.switchTab = jest.fn();
  window.naptureAPI.closeTab = jest.fn();
  window.naptureAPI.openSettingsWindow = jest.fn();
  window.naptureAPI.setContainerOverlayOpen = jest.fn();
  delete window.naptureAPI.toggleOmnibarPopup;
  window.naptureAPI.setContainerSite = jest.fn(() => Promise.resolve({
    containers: CONTAINERS,
    sites: { 'example.com': 'work' }
  }));
  renderer.applyContainerState({ containers: CONTAINERS, sites: {} });
});

describe('container tabs in the renderer', () => {
  it('creates an isolated tab and paints its container stripe and badge', () => {
    const tabId = renderer.createTab('https://private.example/', true, null, false, false, 'work');

    expect(window.tabs[0]).toMatchObject({ id: tabId, containerId: 'work' });
    expect(window.naptureAPI.createTab).toHaveBeenCalledWith(
      tabId,
      'https://private.example/',
      { activate: true, containerId: 'work' }
    );

    const tabEl = document.querySelector(`.tab[data-tab-id="${tabId}"]`);
    expect(tabEl.classList.contains('has-container')).toBe(true);
    expect(tabEl.querySelector('.tab-container-stripe')).not.toBeNull();
    expect(document.querySelector('.container-swatch svg')).toBeNull();
    expect(document.getElementById('container-badge').classList.contains('nb-u-hidden')).toBe(false);
    expect(document.getElementById('container-badge').classList.contains('nb-chip')).toBe(true);
    expect(document.getElementById('container-badge-label').textContent).toBe('Work');
  });

  it('keeps new tabs in the current container when none is chosen', () => {
    renderer.createTab('https://work.example/', true, null, false, false, 'work');
    const newId = renderer.createTab('napture://welcome');

    expect(window.tabs.find((tab) => tab.id === newId).containerId).toBe('work');
    expect(window.naptureAPI.createTab).toHaveBeenLastCalledWith(
      newId,
      'napture://welcome',
      { activate: true, containerId: 'work' }
    );
  });

  it('keeps a new-tab surface neutral when a late page tone names the container colour', () => {
    const tabId = renderer.createTab('napture://welcome', true, null, false, false, 'work');
    renderer.switchTab(tabId);

    sendThemeColor({ tabId, color: '#f18e32' });

    expect(window.tabs.find((tab) => tab.id === tabId).themeColor).toBeNull();
    expect(document.body.classList.contains('has-custom-theme')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--bg-darkest'))
      .toBe('#171720');
  });

  it('opens the tab in the container chosen from the picker', () => {
    renderer.openContainerPicker({ mode: 'new', url: 'https://picked.example/' });
    const picker = document.getElementById('container-picker');
    const workItem = Array.from(picker.querySelectorAll('.menu-item'))
      .find((item) => item.textContent.includes('Work'));
    expect(workItem).toBeTruthy();

    workItem.click();

    expect(window.tabs).toHaveLength(1);
    expect(window.tabs[0]).toMatchObject({ url: 'https://picked.example/', containerId: 'work' });
    expect(window.naptureAPI.createTab).toHaveBeenCalledWith(
      window.tabs[0].id,
      'https://picked.example/',
      { activate: true, containerId: 'work' }
    );
  });

  it('uses a site assignment when opening a URL without an explicit container', () => {
    renderer.applyContainerState({ containers: CONTAINERS, sites: { 'example.com': 'work' } });

    const tabId = renderer.createTab('https://accounts.example.com/login', true);
    expect(window.tabs.find((tab) => tab.id === tabId).containerId).toBe('work');
    expect(window.naptureAPI.createTab).toHaveBeenCalledWith(
      tabId,
      'https://accounts.example.com/login',
      { activate: true, containerId: 'work' }
    );
  });

  it('does not merge the same URL across container boundaries', () => {
    const url = 'https://shared.example/';
    const defaultTabId = renderer.createTab(url, true);
    const workTabId = renderer.createTab(url, true, null, false, false, 'work');

    expect(workTabId).not.toBe(defaultTabId);
    expect(window.tabs).toHaveLength(2);
    expect(window.tabs.map((tab) => tab.containerId)).toEqual(['none', 'work']);
  });

  it('builds the container chooser from the same menu components as the Napture menu', () => {
    renderer.openContainerPicker({ mode: 'new' });

    const picker = document.getElementById('container-picker');
    expect(picker.classList.contains('napture-dropdown-menu')).toBe(true);
    expect(picker.classList.contains('container-picker')).toBe(true);
    expect(picker.classList.contains('hidden')).toBe(false);
    // Menus are not dialogs: no heading/title row.
    expect(picker.querySelector('.nb-menu__group')).toBeNull();
    expect(picker.querySelector('.container-picker-heading')).toBeNull();
    expect(picker.querySelector('.menu-divider')).not.toBeNull();
    // No Container, the two configured containers, and Manage Containers.
    const items = picker.querySelectorAll('.menu-item');
    expect(items).toHaveLength(4);
    expect(window.naptureAPI.setContainerOverlayOpen).not.toHaveBeenCalled();

    items[items.length - 1].click();
    expect(window.naptureAPI.openSettingsWindow).not.toHaveBeenCalled();
    expect(window.naptureAPI.createTab).toHaveBeenCalledWith(
      expect.any(String),
      'napture://settings/#containers',
      { activate: true }
    );
  });

  it('keeps a collapsed sidebar collapsed when the container badge opens the picker', () => {
    window.naptureAPI.saveSetting = jest.fn();
    window.naptureAPI.toggleOmnibarPopup = jest.fn();
    renderer.createTab('https://collapsed.example/', true, null, false, false, 'work');
    setRendererSetting('sidebarCollapsed', true);
    expect(document.body.classList.contains('sidebar-collapsed')).toBe(true);

    document.getElementById('container-badge').click();

    expect(document.body.classList.contains('sidebar-collapsed')).toBe(true);
    expect(document.getElementById('sidebar').classList.contains('is-collapsed')).toBe(true);
    expect(window.naptureAPI.saveSetting).not.toHaveBeenCalledWith('sidebarCollapsed', false);
    expect(window.naptureAPI.toggleOmnibarPopup).toHaveBeenCalledWith(expect.objectContaining({ type: 'containers' }));

    setRendererSetting('sidebarCollapsed', false);
    delete window.naptureAPI.toggleOmnibarPopup;
  });

  it('keeps an expanded sidebar expanded when the container badge opens the picker', () => {
    window.naptureAPI.saveSetting = jest.fn();
    window.naptureAPI.toggleOmnibarPopup = jest.fn();
    renderer.createTab('https://expanded.example/', true, null, false, false, 'work');
    setRendererSetting('sidebarCollapsed', false);
    expect(document.body.classList.contains('sidebar-collapsed')).toBe(false);

    document.getElementById('container-badge').click();

    expect(document.body.classList.contains('sidebar-collapsed')).toBe(false);
    expect(window.naptureAPI.saveSetting).not.toHaveBeenCalledWith('sidebarCollapsed', false);
    expect(window.naptureAPI.saveSetting).not.toHaveBeenCalledWith('sidebarCollapsed', true);
    expect(window.naptureAPI.toggleOmnibarPopup).toHaveBeenCalledWith(expect.objectContaining({ type: 'containers' }));
    delete window.naptureAPI.toggleOmnibarPopup;
  });

  it('folds the container badge into its coloured dot when the address bar is small', () => {
    expect(CHROME_CSS).toMatch(/#address-container\s*\{[^}]*container-type:\s*inline-size/s);
    expect(CHROME_CSS).toMatch(/#address-container\s*\{[^}]*container-name:\s*linkbar/s);
    const query = CHROME_CSS.match(/@container\s+linkbar\s*\(max-width:\s*\d+px\)\s*\{([\s\S]*?)\n\}/);
    expect(query).not.toBeNull();
    expect(query[1]).toMatch(/#address-container \.container-badge\s*\{[^}]*width:\s*var\(--nb-control-sm\)/s);
    expect(query[1]).toMatch(/#address-container \.container-badge\s*\{[^}]*padding:\s*0/s);
    expect(query[1]).toMatch(/#address-container \.container-badge\s*\{[^}]*justify-content:\s*center/s);
    expect(query[1]).toMatch(/#address-container \.container-badge-label\s*\{[^}]*display:\s*none/s);

    // The compact badge is the same button, so it still opens the picker.
    window.naptureAPI.toggleOmnibarPopup = jest.fn();
    renderer.createTab('https://compact.example/', true, null, false, false, 'work');
    document.getElementById('container-badge').click();
    expect(window.naptureAPI.toggleOmnibarPopup).toHaveBeenCalledWith(expect.objectContaining({ type: 'containers' }));
    delete window.naptureAPI.toggleOmnibarPopup;
  });

  it('anchors the picker to the container badge in the overlay when available', () => {
    window.naptureAPI.toggleOmnibarPopup = jest.fn();
    renderer.createTab('https://anchored.example/', true, null, false, false, 'work');

    document.getElementById('container-badge').click();

    expect(window.naptureAPI.toggleOmnibarPopup).toHaveBeenCalledWith(expect.objectContaining({
      type: 'containers',
      rect: expect.objectContaining({ top: expect.any(Number), right: expect.any(Number) }),
      data: expect.objectContaining({
        currentId: 'work',
        containers: CONTAINERS.map(({ id, name, color }) => ({ id, name, color }))
      })
    }));
    expect(document.getElementById('container-picker').classList.contains('hidden')).toBe(true);
  });
});
