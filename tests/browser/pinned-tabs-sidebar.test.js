/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const { loadRendererFixture, sendTabContextMenuAction, sendTabNavigated } = require('./helpers/renderer-fixture');

const BOOKMARKS_PATH = path.join(__dirname, '..', '..', 'napture', 'renderer', 'bookmarks.js');
const USER_CHROME_PATH = path.join(__dirname, '..', '..', 'napture', 'newebx', 'chrome', 'userChrome.css');
const NAVIGATION_CSS_PATH = path.join(__dirname, '..', '..', 'napture', 'newebx', 'chrome', 'components', 'navigation.css');
const PIN_URL = 'https://pinned.example/';

let renderer;
let bookmarks;

function dropEvent(payload) {
  const event = new window.Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      dropEffect: 'move',
      getData: (type) => (type === 'text/plain' ? JSON.stringify(payload) : '')
    }
  });
  return event;
}

function clearPinnedSites() {
  localStorage.setItem('pinned-sites', '[]');
  window.dispatchEvent(new window.StorageEvent('storage', { key: 'pinned-sites' }));
}

// Mirrors what a restart leaves behind: a persisted pin without its runtime tabId.
function seedPin(url = PIN_URL, title = 'Pinned Site') {
  localStorage.setItem('pinned-sites', JSON.stringify([{ title, url, favicon: null }]));
  window.dispatchEvent(new window.StorageEvent('storage', { key: 'pinned-sites' }));
  return document.querySelector('.shortcut-btn');
}

beforeAll(async () => {
  jest.useFakeTimers();
  renderer = loadRendererFixture();
  await Promise.resolve();
  await Promise.resolve();
  // bookmarks.js uses these as browser globals; expose the live renderer
  // implementations before loading it.
  globalThis.unpinPinnedSite = renderer.unpinPinnedSite;
  bookmarks = require(BOOKMARKS_PATH);
});

afterAll(() => {
  jest.useRealTimers();
  delete globalThis.unpinPinnedSite;
});

beforeEach(() => {
  window.tabs = [];
  window.activeTabId = null;
  window.customBookmarks = [];
  window.naptureAPI.createTab = jest.fn();
  window.naptureAPI.switchTab = jest.fn();
  window.naptureAPI.closeTab = jest.fn();
  window.naptureAPI.syncPinnedTabs = jest.fn();
  window.naptureAPI.savePinnedSites = jest.fn();
  window.naptureAPI.navigate = jest.fn();
  clearPinnedSites();
});

describe('Pinned tab persistence', () => {
  it('opens a persisted pinned site inside the pinned section', () => {
    const btn = seedPin();
    expect(btn).not.toBeNull();

    btn.click();

    const pinnedTabs = window.tabs.filter((tab) => tab.url === PIN_URL);
    expect(pinnedTabs).toHaveLength(1);
    expect(window.activeTabId).toBe(pinnedTabs[0].id);
    expect(document.querySelectorAll('#tabs-container .tab')).toHaveLength(0);
    expect(document.querySelector('.shortcut-btn').classList.contains('active')).toBe(true);
    // The runtime id is kept in memory only, never in the persisted pin.
    expect(JSON.parse(localStorage.getItem('pinned-sites'))[0].tabId).toBeUndefined();
  });

  it('adopts an already-open tab with the pinned URL instead of duplicating it', () => {
    const tabId = renderer.createTab(PIN_URL, true);
    expect(document.querySelector(`#tabs-container .tab[data-tab-id="${tabId}"]`)).not.toBeNull();

    seedPin();
    document.querySelector('.shortcut-btn').click();

    expect(window.tabs.filter((tab) => tab.url === PIN_URL)).toHaveLength(1);
    expect(window.activeTabId).toBe(tabId);
    expect(document.querySelector(`#tabs-container .tab[data-tab-id="${tabId}"]`)).toBeNull();
  });

  it('reopens a closed pinned tab and keeps it out of the regular list', () => {
    seedPin();
    document.querySelector('.shortcut-btn').click();
    const firstId = window.activeTabId;

    renderer.closeTab(firstId);
    expect(window.tabs.some((tab) => tab.url === PIN_URL)).toBe(false);

    document.querySelector('.shortcut-btn').click();
    const reopened = window.tabs.filter((tab) => tab.url === PIN_URL);
    expect(reopened).toHaveLength(1);
    expect(reopened[0].id).not.toBe(firstId);
    expect(document.querySelectorAll('#tabs-container .tab')).toHaveLength(0);
  });
});

describe('Moving unloaded pins to Tabs', () => {
  const unloadedPin = () => ({ title: 'Pinned Site', url: PIN_URL, favicon: null, tabId: null });

  it('recreates an unloaded pin as a visible sleeping tab when moved', () => {
    seedPin();

    renderer.movePinnedSiteToTabs(unloadedPin());

    expect(document.querySelectorAll('.shortcut-btn')).toHaveLength(0);
    const movedTabs = window.tabs.filter((tab) => tab.url === PIN_URL);
    expect(movedTabs).toHaveLength(1);
    expect(movedTabs[0].isSleeping).toBe(true);
    expect(movedTabs[0].title).toBe('Pinned Site');

    const tabEl = document.querySelector(`#tabs-container .tab[data-tab-id="${movedTabs[0].id}"]`);
    expect(tabEl).not.toBeNull();
    expect(tabEl.classList.contains('is-sleeping')).toBe(true);
    expect(tabEl.querySelector('.tab-sleep-icon')).not.toBeNull();
  });

  it('keeps an unloaded pin visible when it is dragged into the tab list', () => {
    seedPin();

    document.getElementById('tabs-container').dispatchEvent(dropEvent({
      source: 'pinned',
      index: 0,
      ...unloadedPin()
    }));

    expect(document.querySelectorAll('.shortcut-btn')).toHaveLength(0);
    const movedTabs = window.tabs.filter((tab) => tab.url === PIN_URL);
    expect(movedTabs).toHaveLength(1);
    expect(movedTabs[0].isSleeping).toBe(true);
    expect(document.querySelector(`#tabs-container .tab[data-tab-id="${movedTabs[0].id}"]`)).not.toBeNull();
  });

  it('keeps an unloaded pin visible when moved with the Tabs context action', () => {
    seedPin();

    sendTabContextMenuAction('move-to-tabs', {
      target: { type: 'pinned', data: unloadedPin() }
    });

    expect(document.querySelectorAll('.shortcut-btn')).toHaveLength(0);
    const movedTabs = window.tabs.filter((tab) => tab.url === PIN_URL);
    expect(movedTabs).toHaveLength(1);
    expect(movedTabs[0].isSleeping).toBe(true);
  });
});

describe('Moving between Bookmarks and Pinned', () => {
  it('turns a dropped bookmark into a pinned site and removes the bookmark', () => {
    window.customBookmarks = [
      { id: 'b-1', type: 'link', title: 'Bookmark', url: 'https://bookmark.example', favicon: null, tabId: null }
    ];

    document.getElementById('pinned-shortcuts').dispatchEvent(dropEvent({
      source: 'bookmark',
      id: 'b-1',
      type: 'link',
      title: 'Bookmark',
      url: 'https://bookmark.example',
      favicon: null,
      tabId: null
    }));

    expect(window.customBookmarks).toHaveLength(0);
    const pinBtns = Array.from(document.querySelectorAll('.shortcut-btn'));
    expect(pinBtns).toHaveLength(1);
    expect(pinBtns[0].title).toBe('Bookmark');
    expect(window.tabs.some((tab) => tab.url === 'https://bookmark.example')).toBe(true);
  });

  it('turns a dropped pinned site into a bookmark and removes the pin', () => {
    seedPin();
    expect(document.querySelectorAll('.shortcut-btn')).toHaveLength(1);

    document.getElementById('bookmarks-container').dispatchEvent(dropEvent({
      source: 'pinned',
      index: 0,
      title: 'Pinned Site',
      url: PIN_URL,
      favicon: null,
      tabId: null
    }));

    expect(window.customBookmarks).toHaveLength(1);
    expect(window.customBookmarks[0].url).toBe(PIN_URL);
    expect(document.querySelectorAll('.shortcut-btn')).toHaveLength(0);
  });
});

describe('Pinned return control', () => {
  const css = fs.readFileSync(USER_CHROME_PATH, 'utf8');

  // Opens the seeded pin so the runtime tab association exists.
  function openSeededPin() {
    seedPin().click();
    return window.tabs.find((tab) => tab.url === PIN_URL);
  }

  it('shows no return control while the pinned tab is on its pinned page', () => {
    openSeededPin();
    expect(document.querySelector('.shortcut-btn .shortcut-return-btn')).toBeNull();

    // A trailing slash is not drift.
    window.tabs[0].url = 'https://pinned.example';
    renderer.renderPinnedSites();
    expect(document.querySelector('.shortcut-btn .shortcut-return-btn')).toBeNull();
  });

  it('shows a return control when the pinned tab navigated away', () => {
    openSeededPin();
    window.tabs[0].url = 'https://elsewhere.example/page';
    renderer.renderPinnedSites();

    const returnBtn = document.querySelector('.shortcut-btn .shortcut-return-btn');
    expect(returnBtn).not.toBeNull();
    expect(returnBtn.getAttribute('role')).toBe('button');
    expect(returnBtn.getAttribute('aria-label')).toBe('Return to pinned page');
  });

  it('does not open the pin when the return control is selected', () => {
    openSeededPin();
    window.tabs[0].url = 'https://elsewhere.example/page';
    renderer.renderPinnedSites();

    document.querySelector('.shortcut-btn .shortcut-return-btn').click();
    jest.advanceTimersByTime(60);

    expect(window.naptureAPI.navigate).toHaveBeenCalledWith(PIN_URL);
    expect(window.tabs).toHaveLength(1);
  });

  it('adds the return control as soon as the pinned tab navigates away', () => {
    const tab = openSeededPin();

    sendTabNavigated({ tabId: tab.id, url: 'https://elsewhere.example/page', title: 'Elsewhere' });

    expect(document.querySelector('.shortcut-btn .shortcut-return-btn')).not.toBeNull();

    sendTabNavigated({ tabId: tab.id, url: PIN_URL, title: 'Pinned Site' });

    expect(document.querySelector('.shortcut-btn .shortcut-return-btn')).toBeNull();
  });

  it('positions the pinned return control like a tab close button', () => {
    expect(css).toMatch(/\.shortcut-return-btn\s*\{[^}]*position:\s*absolute/s);
    expect(css).toMatch(/\.shortcut-return-btn\s*\{[^}]*top:\s*1px/s);
    expect(css).toMatch(/\.shortcut-return-btn\s*\{[^}]*right:\s*1px/s);
    expect(css).toMatch(/\.shortcut-btn:hover \.shortcut-return-btn\s*\{[^}]*opacity:\s*1/s);
  });

  it('gives bookmarked and pinned returns the same compact rail presentation', () => {
    const match = css.match(/body\.sidebar-collapsed \.shortcut-btn \.shortcut-return-btn,\s*body\.sidebar-collapsed \.bookmark-item \.bookmark-revert-btn\s*\{([^}]*)\}/s);
    expect(match).not.toBeNull();
    expect(match[1]).toMatch(/position:\s*absolute/);
    expect(match[1]).toMatch(/top:\s*1px/);
    expect(match[1]).toMatch(/right:\s*1px/);
    expect(match[1]).toMatch(/width:\s*14px/);
    expect(match[1]).toMatch(/height:\s*14px/);
  });
});

describe('Drag drop outlines', () => {
  const css = fs.readFileSync(USER_CHROME_PATH, 'utf8');
  const navigationCss = fs.readFileSync(NAVIGATION_CSS_PATH, 'utf8');

  it('uses the same dashed outline for Pinned, Bookmarks, and Tabs drop zones', () => {
    expect(css).toMatch(/\.shortcuts-grid\s*\{[\s\S]*?border:\s*1\.5px dashed transparent;/);
    expect(css).toMatch(/#bookmarks-container\s*\{[\s\S]*?border:\s*1\.5px dashed transparent;/);
    expect(css).toMatch(/#bookmarks-container\.drag-over\s*\{[\s\S]*?border-color:\s*var\(--text-primary\)/);
    expect(navigationCss).toMatch(/#tabs-container\s*\{[\s\S]*?border:\s*1\.5px dashed transparent;/);
    expect(navigationCss).toMatch(/#tabs-container\.drag-over\s*\{[\s\S]*?border-color:\s*var\(--text-primary\)/);
    expect(navigationCss).toMatch(/#tabs-container\.drag-over\s*\{[\s\S]*?box-shadow:\s*0 0 16px rgba\(127, 140, 255, 0\.3\)/);
  });

  it('reveals each section as a drop target for the other kind of drag', () => {
    expect(css).toMatch(/body\.dragging-bookmark \.pinned-shortcuts/);
    expect(css).toMatch(/body\.dragging-pinned-site \.bookmarks-section\.is-empty/);
  });
});
