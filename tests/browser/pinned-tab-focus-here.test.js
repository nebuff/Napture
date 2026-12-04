/**
 * @jest-environment jsdom
 *
 * Issue #127: a pinned shortcut opened in a second window must reach the
 * cross-window "Focus here" screen, like a bookmarked tab does. Bookmarks get
 * it because every window resolves the bookmark to the same tab id; pinned
 * sites therefore share their live tab id by URL too, and a window that has not
 * opened the pin yet opens it with that id instead of a duplicate page.
 */
const { loadRendererFixture } = require('./helpers/renderer-fixture');

const PIN_URL = 'https://pinned.example/';

let renderer;

function seedPin(url = PIN_URL) {
  localStorage.setItem('pinned-sites', JSON.stringify([{ title: 'Pinned Site', url, favicon: null }]));
  window.dispatchEvent(new window.StorageEvent('storage', { key: 'pinned-sites' }));
  return document.querySelector('.shortcut-btn');
}

beforeAll(() => {
  jest.useFakeTimers();
  renderer = loadRendererFixture();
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
  window.naptureAPI.syncPinnedTabs = jest.fn();
  window.naptureAPI.savePinnedSites = jest.fn();
  localStorage.setItem('pinned-sites', '[]');
  window.dispatchEvent(new window.StorageEvent('storage', { key: 'pinned-sites' }));
});

describe('Pinned tabs share the tab id of the window already showing them', () => {
  it('publishes live pin ids together with their url', () => {
    seedPin().click();

    const shared = window.naptureAPI.syncPinnedTabs.mock.calls.at(-1)[0];
    expect(Array.isArray(shared)).toBe(true);
    expect(shared).toEqual([
      { tabId: window.activeTabId, url: PIN_URL, containerId: 'none' }
    ]);
  });

  it('adopts the id another window uses for the same pin', () => {
    seedPin();

    const changed = renderer.applySharedPinnedTabs([
      { tabId: 'tab-other-window', url: PIN_URL, containerId: 'none' }
    ]);

    expect(changed).toBe(true);
  });

  it('opens the pin with the shared id so main shows "Focus here" instead of a copy', () => {
    seedPin();
    renderer.applySharedPinnedTabs([{ tabId: 'tab-other-window', url: PIN_URL }]);

    document.querySelector('.shortcut-btn').click();

    expect(window.naptureAPI.createTab).toHaveBeenCalledTimes(1);
    expect(window.naptureAPI.createTab.mock.calls[0][0]).toBe('tab-other-window');
    expect(window.activeTabId).toBe('tab-other-window');
  });

  it('keeps a pin this window already displays on its own tab id', () => {
    const localId = renderer.createTab(PIN_URL, true);
    seedPin();

    renderer.applySharedPinnedTabs([{ tabId: 'tab-other-window', url: PIN_URL }]);
    document.querySelector('.shortcut-btn').click();

    // Only the local tab was ever created; the shared id was not adopted.
    expect(window.naptureAPI.createTab).toHaveBeenCalledTimes(1);
    expect(window.naptureAPI.createTab.mock.calls[0][0]).toBe(localId);
    expect(window.activeTabId).toBe(localId);
  });

  it('ignores shared ids for pins with a different url', () => {
    seedPin();

    const changed = renderer.applySharedPinnedTabs([
      { tabId: 'tab-other-window', url: 'https://elsewhere.example/' }
    ]);

    expect(changed).toBe(false);
  });
});
