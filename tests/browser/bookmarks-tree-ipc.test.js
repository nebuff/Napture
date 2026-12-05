const registerBookmarkIpc = require('../../napture/main/ipc/bookmarks');

function createHarness(options = {}) {
  const settings = options.settings || {};
  const rows = options.rows || [];
  const handlers = new Map();
  const db = {
    getBookmarks: jest.fn(() => rows),
    setSetting: jest.fn()
  };

  registerBookmarkIpc({
    ipcMain: {
      handle: (channel, handler) => handlers.set(channel, handler)
    },
    BrowserWindow: { fromWebContents: () => ({}) },
    getWindowState: () => null,
    getSetting: (key, fallback) => (
      Object.prototype.hasOwnProperty.call(settings, key) ? settings[key] : fallback
    ),
    db,
    scheduleDebouncedSyncPush: jest.fn()
  });

  return {
    db,
    call: (channel) => handlers.get(channel)()
  };
}

describe('Bookmark tree IPC', () => {
  it('rebuilds a tree from flat rows when the stored tree is empty', () => {
    const harness = createHarness({
      settings: { bookmarks_tree: [] },
      rows: [
        { id: 1, title: 'Reading', url: '', parent_id: 0, is_folder: 1, date_added: 10 },
        { id: 2, title: 'Example', url: 'https://example.com', parent_id: 1, is_folder: 0, date_added: 11 },
        { id: 3, title: 'Napture', url: 'https://napture.example', parent_id: 0, is_folder: 0, date_added: 12 }
      ]
    });

    expect(harness.call('get-bookmarks-tree')).toEqual([
      {
        id: 'db-1',
        type: 'folder',
        title: 'Reading',
        url: '',
        dateAdded: 10,
        children: [
          {
            id: 'db-2',
            type: 'link',
            title: 'Example',
            url: 'https://example.com',
            dateAdded: 11
          }
        ]
      },
      {
        id: 'db-3',
        type: 'link',
        title: 'Napture',
        url: 'https://napture.example',
        dateAdded: 12
      }
    ]);
  });

  it('returns a populated stored tree without consulting the flat table', () => {
    const tree = [
      { id: 'bookmark-1', type: 'link', title: 'Stored', url: 'https://stored.example' }
    ];
    const harness = createHarness({ settings: { bookmarks_tree: tree } });

    expect(harness.call('get-bookmarks-tree')).toBe(tree);
    expect(harness.db.getBookmarks).not.toHaveBeenCalled();
  });

  it('keeps an empty tree empty when the flat table has no rows', () => {
    const harness = createHarness({ settings: { bookmarks_tree: [] } });

    expect(harness.call('get-bookmarks-tree')).toEqual([]);
  });
});
