/**
 * @jest-environment jsdom
 *
 * Folder menus ("Open Folders in a Menu") open the chosen bookmark as a tab and
 * mark its bookmark row active without expanding any folder in the list.
 */
const { loadRendererFixture, sendToolbarFolderItemClicked } = require('./helpers/renderer-fixture');

let bookmarks;
let renderer;

function folderTree() {
  return [
    {
      id: 'f-1',
      type: 'folder',
      title: 'Folder',
      isOpen: false,
      children: [
        { id: 'b-1', type: 'link', title: 'First', url: 'https://example.com/', favicon: null, tabId: null },
        { id: 'b-2', type: 'link', title: 'Second', url: 'https://second.example/', favicon: null, tabId: null }
      ]
    }
  ];
}

function folderElements() {
  return {
    folderBtn: document.querySelector('#bookmarks-container .bookmark-item[data-type="folder"]'),
    rows: Array.from(document.querySelectorAll('#bookmarks-container .bookmark-item[data-type="link"]'))
  };
}

beforeAll(async () => {
  renderer = loadRendererFixture();
  await Promise.resolve();
  await Promise.resolve();
  globalThis.createTab = renderer.createTab;
  globalThis.switchTab = renderer.switchTab;
  bookmarks = require('../../napture/renderer/bookmarks');
});

afterAll(() => {
  delete globalThis.createTab;
  delete globalThis.switchTab;
});

beforeEach(() => {
  window.tabs = [];
  window.activeTabId = null;
  window.customBookmarks = folderTree();
  window.currentSettings = { ...(window.currentSettings || {}), openFolderInMenu: true, folderHoverOpen: false };
  bookmarks.renderCustomBookmarks();
});

describe('Choosing a bookmark from a folder menu', () => {
  it('opens the bookmark as the active tab', () => {
    sendToolbarFolderItemClicked({ bookmarkId: 'b-1', url: 'https://example.com/' });

    expect(window.tabs).toHaveLength(1);
    expect(window.tabs[0].url).toBe('https://example.com/');
    expect(window.activeTabId).toBe(window.tabs[0].id);
    expect(window.customBookmarks[0].children[0].tabId).toBe(window.tabs[0].id);
  });

  it('highlights the opened bookmark without opening its folder', () => {
    sendToolbarFolderItemClicked({ bookmarkId: 'b-1', url: 'https://example.com/' });

    const { folderBtn, rows } = folderElements();
    const opened = rows.find((row) => row.dataset.id === 'b-1');
    const sibling = rows.find((row) => row.dataset.id === 'b-2');

    expect(opened.classList.contains('active')).toBe(true);
    // No folder is force-opened and the folder's saved state is untouched.
    expect(folderBtn.classList.contains('folder-open')).toBe(false);
    expect(window.customBookmarks[0].isOpen).toBe(false);
    // The rest of the folder's contents are not revealed.
    expect(sibling.classList.contains('folder-minimized-hidden')).toBe(true);
  });

  it('keeps opening the folder menu when its header is clicked', () => {
    sendToolbarFolderItemClicked({ bookmarkId: 'b-1', url: 'https://example.com/' });
    const showToolbarFolderMenu = jest.fn();
    window.naptureAPI.showToolbarFolderMenu = showToolbarFolderMenu;

    folderElements().folderBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(showToolbarFolderMenu).toHaveBeenCalledTimes(1);
  });
});
