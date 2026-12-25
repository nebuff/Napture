/**
 * @jest-environment jsdom
 *
 * Favicon sync and bookmark/pinned icon refresh.
 *
 * The sync engine already resolves conflicts by entry number. The loop from
 * the bug report came from the renderer: a tab's favicon event rewrote the
 * bookmark/pinned copy without checking the page URL or whether the tab icon
 * really changed, so a page that still reported its old icon sent the old
 * favicon back to the other computer. These tests cover both the sync exchange
 * and the renderer refresh rules.
 */
const {
  loadRendererFixture,
  sendTabFaviconUpdated,
  sendBrowserDataImported
} = require('./helpers/renderer-fixture');
const { makeFakeServer, makeClient, firstSync } = require('./helpers/sync-fixture');

// The sync engine yields with setImmediate, which jsdom does not provide.
if (typeof global.setImmediate === 'undefined') {
  global.setImmediate = (fn, ...args) => setTimeout(fn, 0, ...args);
}

let renderer;
let bookmarks;

beforeAll(async () => {
  renderer = loadRendererFixture();
  await Promise.resolve();
  await Promise.resolve();
  bookmarks = require('../../napture/renderer/bookmarks');
});

function resetBookmarks() {
  window.customBookmarks = [];
  localStorage.removeItem('napture-bookmarks');
  bookmarks.renderCustomBookmarks();
}

function resetPins() {
  localStorage.removeItem('pinned-sites');
  sendBrowserDataImported({ importedPinnedSites: [] });
  renderer.renderPinnedSites();
}

beforeEach(() => {
  window.tabs = [];
  window.activeTabId = null;
  resetBookmarks();
  resetPins();
  window.naptureAPI.saveBookmarksTree = jest.fn();
  window.naptureAPI.savePinnedSites = jest.fn();
});

afterEach(() => {
  resetBookmarks();
  resetPins();
  window.tabs = [];
  localStorage.clear();
});

describe('Renderer favicon refresh for bookmarks and pinned sites', () => {
  test('refreshes a bookmark icon from a matching tab even when the bookmark has no tab id', () => {
    window.customBookmarks = [{
      id: 'b-site',
      type: 'link',
      title: 'Site',
      url: 'https://site.example/',
      favicon: 'https://site.example/old.ico',
      tabId: null
    }];
    bookmarks.renderCustomBookmarks();
    const tabId = renderer.createTab('https://site.example', true);
    const tab = window.tabs.find((item) => item.id === tabId);
    tab.favicon = null;

    sendTabFaviconUpdated({ tabId, favicon: 'https://site.example/new.ico' });

    expect(window.customBookmarks[0].favicon).toBe('https://site.example/new.ico');
    const icon = document.querySelector('#bookmarks-container .bookmark-item[data-id="b-site"] .tab-favicon img');
    expect(icon.getAttribute('src')).toBe('https://site.example/new.ico');
    expect(window.naptureAPI.saveBookmarksTree).toHaveBeenCalled();
  });

  test('does not let a drifted tab or a repeated old icon revert a synced bookmark favicon', () => {
    window.customBookmarks = [
      {
        id: 'b-site',
        type: 'link',
        title: 'Site',
        url: 'https://site.example/',
        favicon: 'https://site.example/old.ico',
        tabId: 'tab-drift'
      },
      {
        id: 'b-synced',
        type: 'link',
        title: 'Synced',
        url: 'https://synced.example/',
        favicon: 'https://synced.example/new.ico',
        tabId: 'tab-synced'
      }
    ];
    window.tabs = [
      { id: 'tab-drift', url: 'https://other.example/', title: 'Other', favicon: 'https://other.example/icon.ico' },
      // The live page still holds the old favicon; sync already applied the new one.
      { id: 'tab-synced', url: 'https://synced.example/', title: 'Synced', favicon: 'https://synced.example/old.ico' }
    ];
    bookmarks.renderCustomBookmarks();
    const syncedIcon = document.querySelector('#bookmarks-container .bookmark-item[data-id="b-synced"] .tab-favicon img');
    expect(syncedIcon.getAttribute('src')).toBe('https://synced.example/new.ico');

    // A bookmarked tab that navigated elsewhere must not rewrite the bookmark.
    sendTabFaviconUpdated({ tabId: 'tab-drift', favicon: 'https://other.example/new.ico' });
    expect(window.customBookmarks[0].favicon).toBe('https://site.example/old.ico');

    // A repeated favicon for the stale tab is not a new change.
    sendTabFaviconUpdated({ tabId: 'tab-synced', favicon: 'https://synced.example/old.ico' });
    expect(window.customBookmarks[1].favicon).toBe('https://synced.example/new.ico');
    expect(window.naptureAPI.saveBookmarksTree).not.toHaveBeenCalled();
    expect(document.querySelector('#bookmarks-container .bookmark-item[data-id="b-synced"] .tab-favicon img').getAttribute('src'))
      .toBe('https://synced.example/new.ico');
  });

  test('does not save a bookmark when the favicon did not change', () => {
    window.customBookmarks = [{
      id: 'b-site',
      type: 'link',
      title: 'Site',
      url: 'https://site.example/',
      favicon: 'https://site.example/new.ico',
      tabId: 'tab-live'
    }];
    bookmarks.renderCustomBookmarks();

    expect(window.updateBookmarkFavicon('tab-live', 'https://site.example/new.ico')).toBe(false);
    expect(window.naptureAPI.saveBookmarksTree).not.toHaveBeenCalled();

    expect(window.updateBookmarkFavicon('tab-live', 'https://site.example/newer.ico')).toBe(true);
    expect(window.customBookmarks[0].favicon).toBe('https://site.example/newer.ico');
    expect(window.naptureAPI.saveBookmarksTree).toHaveBeenCalledTimes(1);
  });

  test('shows the synced bookmark favicon instead of the stale live tab favicon', () => {
    window.tabs = [{
      id: 'tab-live',
      url: 'https://site.example/',
      title: 'Site',
      favicon: 'https://site.example/old.ico'
    }];
    window.customBookmarks = [{
      id: 'b-site',
      type: 'link',
      title: 'Site',
      url: 'https://site.example/',
      favicon: 'https://site.example/old.ico',
      tabId: 'tab-live'
    }];
    bookmarks.applyBookmarksTree([{
      id: 'b-site',
      type: 'link',
      title: 'Site',
      url: 'https://site.example/',
      favicon: 'https://site.example/new.ico'
    }], { persistLocalStorage: true });

    expect(window.customBookmarks[0].favicon).toBe('https://site.example/new.ico');
    const icon = document.querySelector('#bookmarks-container .bookmark-item[data-id="b-site"] .tab-favicon img');
    expect(icon.getAttribute('src')).toBe('https://site.example/new.ico');
  });

  test('refreshes a pinned site icon from a matching tab even when the pin has no live tab id', () => {
    sendBrowserDataImported({
      importedPinnedSites: [{
        title: 'Pin',
        url: 'https://pin.example/',
        favicon: 'https://pin.example/old.ico'
      }]
    });
    expect(document.querySelector('#shortcuts-grid .shortcut-btn[data-index="0"] .shortcut-icon img').getAttribute('src'))
      .toBe('https://pin.example/old.ico');
    const tabId = renderer.createTab('https://pin.example', true);
    const tab = window.tabs.find((item) => item.id === tabId);
    tab.favicon = null;

    sendTabFaviconUpdated({ tabId, favicon: 'https://pin.example/new.ico' });

    expect(JSON.parse(localStorage.getItem('pinned-sites'))[0].favicon).toBe('https://pin.example/new.ico');
    expect(document.querySelector('#shortcuts-grid .shortcut-btn[data-index="0"] .shortcut-icon img').getAttribute('src'))
      .toBe('https://pin.example/new.ico');
    expect(window.naptureAPI.savePinnedSites).toHaveBeenCalled();
  });

  test('keeps a synced pinned icon when a stale tab reports the old icon again', () => {
    sendBrowserDataImported({
      importedPinnedSites: [{
        title: 'Pin',
        url: 'https://pin.example/',
        favicon: 'https://pin.example/new.ico'
      }]
    });
    window.tabs = [{
      id: 'tab-stale-pin',
      url: 'https://pin.example/',
      title: 'Pin',
      favicon: 'https://pin.example/old.ico'
    }];
    window.naptureAPI.savePinnedSites = jest.fn();

    sendTabFaviconUpdated({ tabId: 'tab-stale-pin', favicon: 'https://pin.example/old.ico' });

    expect(JSON.parse(localStorage.getItem('pinned-sites'))[0].favicon).toBe('https://pin.example/new.ico');
    expect(document.querySelector('#shortcuts-grid .shortcut-btn[data-index="0"] .shortcut-icon img').getAttribute('src'))
      .toBe('https://pin.example/new.ico');
    expect(window.naptureAPI.savePinnedSites).not.toHaveBeenCalled();
  });
});

describe('Sync favicon exchange', () => {
  test('newest favicon wins in both directions and the receiver does not answer with the old icon', async () => {
    const server = makeFakeServer();
    try {
      const a = makeClient(server, 'A');
      const b = makeClient(server, 'B');
      const oldFavicon = 'https://site.example/old.ico';
      a.settings.bookmarks_tree = [{ id: 'b-site', type: 'link', title: 'Site', url: 'https://site.example', favicon: oldFavicon }];
      a.settings.pinned_sites_sync = [{ title: 'Site', url: 'https://site.example', favicon: oldFavicon }];
      a.setHistory([{ url: 'https://site.example', title: 'Site', favicon_url: oldFavicon, visit_count: 1, last_visited_timestamp: 100 }]);
      await firstSync(a, b);

      // A's site changes its icon.
      a.settings.bookmarks_tree[0].favicon = 'https://site.example/from-a.ico';
      a.settings.pinned_sites_sync[0].favicon = 'https://site.example/from-a.ico';
      a.setHistory([{ url: 'https://site.example', title: 'Site', favicon_url: 'https://site.example/from-a.ico', visit_count: 2, last_visited_timestamp: 200 }]);
      await a.engine.syncNow();
      await b.engine.syncNow();

      expect(b.settings.bookmarks_tree[0].favicon).toBe('https://site.example/from-a.ico');
      expect(b.settings.pinned_sites_sync[0].favicon).toBe('https://site.example/from-a.ico');
      expect(b.getHistory()[0].favicon_url).toBe('https://site.example/from-a.ico');
      expect(b.engine.captureLocalChanges()).toEqual([]);

      // B's second sync must send nothing back and must not change A.
      const reply = await b.engine.syncNow();
      expect(reply.push.pushed).toBe(0);
      await a.engine.syncNow();
      expect(a.settings.bookmarks_tree[0].favicon).toBe('https://site.example/from-a.ico');
      expect(a.settings.pinned_sites_sync[0].favicon).toBe('https://site.example/from-a.ico');

      // A real newer change on B wins on both computers.
      b.settings.bookmarks_tree[0].favicon = 'https://site.example/from-b.ico';
      b.settings.pinned_sites_sync[0].favicon = 'https://site.example/from-b.ico';
      await b.engine.syncNow();
      await a.engine.syncNow();
      expect(a.settings.bookmarks_tree[0].favicon).toBe('https://site.example/from-b.ico');
      expect(a.settings.pinned_sites_sync[0].favicon).toBe('https://site.example/from-b.ico');
      expect(b.settings.bookmarks_tree[0].favicon).toBe('https://site.example/from-b.ico');
      expect(b.settings.pinned_sites_sync[0].favicon).toBe('https://site.example/from-b.ico');

      const settleA = await a.engine.syncNow();
      const settleB = await b.engine.syncNow();
      expect(settleA.push.pushed).toBe(0);
      expect(settleB.push.pushed).toBe(0);
    } finally {
      server.cleanup();
    }
  });

  test('a stale open tab on the second computer cannot send the old favicon back', async () => {
    const server = makeFakeServer();
    try {
      const a = makeClient(server, 'A');
      const b = makeClient(server, 'B');
      const oldFavicon = 'https://site.example/old.ico';
      const newFavicon = 'https://site.example/new.ico';
      a.settings.bookmarks_tree = [{ id: 'b-site', type: 'link', title: 'Site', url: 'https://site.example', favicon: oldFavicon }];
      a.settings.pinned_sites_sync = [{ title: 'Site', url: 'https://site.example', favicon: oldFavicon }];
      await firstSync(a, b);

      // A updates the favicon and syncs.
      a.settings.bookmarks_tree[0].favicon = newFavicon;
      a.settings.pinned_sites_sync[0].favicon = newFavicon;
      await a.engine.syncNow();
      await b.engine.syncNow();
      expect(b.settings.bookmarks_tree[0].favicon).toBe(newFavicon);
      expect(b.settings.pinned_sites_sync[0].favicon).toBe(newFavicon);

      // B's renderer gets the synced values, but its open tabs still show the
      // old icon and report it again (as a real page does on updates/restores).
      bookmarks.applyBookmarksTree(JSON.parse(JSON.stringify(b.settings.bookmarks_tree)), { persistLocalStorage: true });
      sendBrowserDataImported({ importedPinnedSites: JSON.parse(JSON.stringify(b.settings.pinned_sites_sync)) });
      window.tabs = [
        { id: 'tab-b-bookmark', url: 'https://site.example', title: 'Site', favicon: oldFavicon },
        { id: 'tab-b-pin', url: 'https://site.example', title: 'Site', favicon: oldFavicon }
      ];
      sendTabFaviconUpdated({ tabId: 'tab-b-bookmark', favicon: oldFavicon });
      sendTabFaviconUpdated({ tabId: 'tab-b-pin', favicon: oldFavicon });

      // The repeated old icons did not rewrite B's stored or rendered icons.
      expect(window.customBookmarks[0].favicon).toBe(newFavicon);
      expect(JSON.parse(localStorage.getItem('pinned-sites'))[0].favicon).toBe(newFavicon);
      expect(document.querySelector('#bookmarks-container .bookmark-item[data-id="b-site"] .tab-favicon img').getAttribute('src'))
        .toBe(newFavicon);
      expect(document.querySelector('#shortcuts-grid .shortcut-btn[data-index="0"] .shortcut-icon img').getAttribute('src'))
        .toBe(newFavicon);

      // B has no local change to send back, so A stays on the new favicon.
      const reply = await b.engine.syncNow();
      expect(reply.push.pushed).toBe(0);
      await a.engine.syncNow();
      expect(a.settings.bookmarks_tree[0].favicon).toBe(newFavicon);
      expect(a.settings.pinned_sites_sync[0].favicon).toBe(newFavicon);

      // A real newer favicon on B still travels to A.
      sendTabFaviconUpdated({ tabId: 'tab-b-bookmark', favicon: 'https://site.example/newer.ico' });
      expect(window.customBookmarks[0].favicon).toBe('https://site.example/newer.ico');
      b.settings.bookmarks_tree[0].favicon = 'https://site.example/newer.ico';
      await b.engine.syncNow();
      await a.engine.syncNow();
      expect(a.settings.bookmarks_tree[0].favicon).toBe('https://site.example/newer.ico');
    } finally {
      server.cleanup();
    }
  });
});
