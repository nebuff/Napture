/**
 * @jest-environment jsdom
 */

const BOOKMARKS_PATH = '../../napture/renderer/bookmarks';

const TREE = [
  {
    id: 'b-docs',
    type: 'link',
    title: 'Docs',
    url: 'https://docs.example.com'
  }
];

function createApi(overrides = {}) {
  return {
    getBookmarksTree: jest.fn().mockResolvedValue(null),
    saveBookmarksTree: jest.fn(),
    initEmptyBookmarksTree: jest.fn(),
    syncBookmarkTabs: jest.fn(),
    ...overrides
  };
}

function loadModule(api) {
  window.naptureAPI = api;
  return require(BOOKMARKS_PATH);
}

function bookmarkStorageReads(spy) {
  return spy.mock.calls.filter(([key]) => key === 'napture-bookmarks');
}

describe('Async bookmark loading', () => {
  beforeEach(() => {
    jest.resetModules();
    localStorage.clear();
    document.body.innerHTML = `
      <div class="bookmarks-section">
        <div id="bookmarks-container"></div>
      </div>
      <div id="tab-context-menu" class="hidden"></div>
    `;
    window.tabs = [];
    window.activeTabId = null;
    window.currentSettings = { folderHoverOpen: false };
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete window.naptureAPI;
  });

  it('loads the SQLite tree and hydrates the mirror without reading localStorage', async () => {
    const api = createApi({
      getBookmarksTree: jest.fn().mockResolvedValue(TREE)
    });
    const getItemSpy = jest.spyOn(window.Storage.prototype, 'getItem');

    loadModule(api);
    await window.loadBookmarks();

    expect(api.getBookmarksTree).toHaveBeenCalledTimes(1);
    expect(window.customBookmarks).toHaveLength(1);
    expect(window.customBookmarks[0]).toMatchObject({
      title: 'Docs',
      url: 'https://docs.example.com'
    });

    expect(bookmarkStorageReads(getItemSpy)).toHaveLength(0);
    expect(api.saveBookmarksTree).not.toHaveBeenCalled();
    expect(api.initEmptyBookmarksTree).not.toHaveBeenCalled();

    const mirror = JSON.parse(localStorage.getItem('napture-bookmarks'));
    expect(mirror).toHaveLength(1);
    expect(mirror[0]).toMatchObject({
      title: 'Docs',
      url: 'https://docs.example.com'
    });
  });

  it('migrates a legacy localStorage tree when the database has no tree', async () => {
    const api = createApi();
    localStorage.setItem('napture-bookmarks', JSON.stringify(TREE));

    loadModule(api);
    await window.loadBookmarks();

    expect(api.getBookmarksTree).toHaveBeenCalledTimes(1);
    expect(api.saveBookmarksTree).toHaveBeenCalledWith(TREE);
    expect(api.initEmptyBookmarksTree).not.toHaveBeenCalled();
    expect(window.customBookmarks[0]).toMatchObject({
      title: 'Docs',
      url: 'https://docs.example.com'
    });
  });

  it('initializes an empty database tree for a fresh profile without syncing', async () => {
    const api = createApi();

    loadModule(api);
    await window.loadBookmarks();

    expect(api.getBookmarksTree).toHaveBeenCalledTimes(1);
    expect(api.initEmptyBookmarksTree).toHaveBeenCalledTimes(1);
    expect(api.saveBookmarksTree).not.toHaveBeenCalled();
    expect(window.customBookmarks).toEqual([]);
    expect(localStorage.getItem('napture-bookmarks')).toBeNull();
  });

  it('treats an empty database tree as authoritative over stale localStorage data', async () => {
    const api = createApi({
      getBookmarksTree: jest.fn().mockResolvedValue([])
    });
    localStorage.setItem('napture-bookmarks', JSON.stringify(TREE));
    const getItemSpy = jest.spyOn(window.Storage.prototype, 'getItem');

    loadModule(api);
    await window.loadBookmarks();

    expect(window.customBookmarks).toEqual([]);
    expect(bookmarkStorageReads(getItemSpy)).toHaveLength(0);
    expect(api.saveBookmarksTree).not.toHaveBeenCalled();
    expect(api.initEmptyBookmarksTree).not.toHaveBeenCalled();
  });
});
