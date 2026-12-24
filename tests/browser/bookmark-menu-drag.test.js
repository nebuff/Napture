/**
 * @jest-environment jsdom
 *
 * Bookmarks dragged inside an open folder menu. That menu is its own overlay
 * view, so a bookmark dropped in it never reaches the bookmarks bar as a native
 * drop. The overlay reports the pointer and the row under it, and the chrome
 * renderer applies the move with the same rules a bar drag uses.
 *
 * The overlay half runs the real menu HTML and script in jsdom with a stubbed
 * bridge, so the drag events come from the test, not from a real window. The
 * renderer half drives the real handler through the preload subscription.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The jsdom test environment ships no TextEncoder, and jsdom's URL parser needs
// one while this file builds its own overlay document.
const { TextEncoder, TextDecoder } = require('util');
if (typeof global.TextEncoder === 'undefined') global.TextEncoder = TextEncoder;
if (typeof global.TextDecoder === 'undefined') global.TextDecoder = TextDecoder;
const { JSDOM } = require('jsdom');
const { loadRendererFixture, sendBookmarkMenuDrag } = require('./helpers/renderer-fixture');

const root = path.join(__dirname, '..', '..');
const overlaySource = fs.readFileSync(path.join(root, 'napture', 'main', 'overlays.js'), 'utf8');

// What context-menu.js hands to the menu for a folder: leaf rows carry their
// bookmark id, and a nested folder row carries its own.
const FOLDER_MENU = [
  { label: 'First', bookmarkId: 'b-1' },
  { label: 'Second', bookmarkId: 'b-2' },
  { label: 'Nested', bookmarkId: 'f-2', submenu: [{ label: 'Third', bookmarkId: 'b-3' }] }
];

// Run the real menu HTML builder from overlays.js.
function renderMenuHtml(template) {
  const start = overlaySource.indexOf('const renderItems = (items) => {');
  const end = overlaySource.indexOf('const parentMenu = renderItems(template);');
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);

  const contextMenuActions = new Map();
  const sandbox = {
    submenus: [],
    getContextMenuActions: () => contextMenuActions,
    nextActionIndex: 0,
    escapeHtml: (value) => String(value == null ? '' : value),
    menuOuterHeight: () => 30
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(
    overlaySource.slice(start, end) + '\nglobalThis.renderItemsForTest = renderItems;',
    context,
    { filename: 'overlays-renderItems.js' }
  );

  const rendered = sandbox.renderItemsForTest(template);
  return { parentHtml: rendered.html, submenus: sandbox.submenus };
}

// Load the real overlay document from overlays.js with a recording bridge.
function loadOverlay() {
  const start = overlaySource.indexOf('  <div id="menuRoot">');
  const end = overlaySource.indexOf('</html>', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);

  const overlay = overlaySource
    .slice(start, end)
    .replace('${JSON.stringify(sitePalette.POPUP_TOKENS)}', '[]')
    .replace('${MENU_GEOMETRY.submenuGap + MENU_GEOMETRY.width}', '219');

  const dom = new JSDOM('<!DOCTYPE html><html><body>' + overlay + '</body></html>', {
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  const { window } = dom;
  window.reported = [];
  window.naptureAPI = {
    contextMenuAction: (index) => { window.lastAction = index; },
    bookmarkMenuDrag: (data) => { window.reported.push(data); }
  };
  return window;
}

function showMenu(window, template, hoverClose = false) {
  const { parentHtml, submenus } = renderMenuHtml(template);
  window.updateContent(parentHtml, true, null, submenus, 'right', 1, hoverClose);
}

function rowLabeled(window, label) {
  return Array.from(window.document.querySelectorAll('.nb-menu__item'))
    .find((row) => row.textContent.trim() === label);
}

function dragEvent(window, type, props) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  return Object.assign(event, { screenX: 0, screenY: 0, clientX: 0, clientY: 0 }, props);
}

function fakeDataTransfer() {
  return {
    effectAllowed: '',
    dropEffect: '',
    data: {},
    setData(type, value) { this.data[type] = value; },
    getData(type) { return this.data[type] || ''; }
  };
}

describe('Folder menu drag reports', () => {
  it('marks bookmark rows as draggable and reports the row being dragged', () => {
    const window = loadOverlay();
    showMenu(window, FOLDER_MENU);
    const first = rowLabeled(window, 'First');

    expect(first.getAttribute('draggable')).toBe('true');
    expect(first.getAttribute('data-bookmark-id')).toBe('b-1');

    first.dispatchEvent(dragEvent(window, 'dragstart', { dataTransfer: fakeDataTransfer(), screenX: 10, screenY: 20 }));

    expect(window.reported[0]).toMatchObject({ id: 'b-1', phase: 'move', screenX: 10, screenY: 20 });
    expect(first.classList.contains('is-dragging')).toBe(true);
  });

  it('reports the row under the pointer and its position as the drop target', () => {
    const window = loadOverlay();
    showMenu(window, FOLDER_MENU);
    const first = rowLabeled(window, 'First');
    const second = rowLabeled(window, 'Second');
    second.getBoundingClientRect = () => ({ top: 100, height: 20 });

    first.dispatchEvent(dragEvent(window, 'dragstart', { dataTransfer: fakeDataTransfer() }));
    second.dispatchEvent(dragEvent(window, 'dragover', { clientY: 112 }));
    expect(second.classList.contains('is-drop-target')).toBe(true);

    first.dispatchEvent(dragEvent(window, 'dragend', { screenX: 30, screenY: 140 }));

    const end = window.reported[window.reported.length - 1];
    expect(end).toMatchObject({ id: 'b-1', phase: 'end', screenX: 30, screenY: 140 });
    expect(end.menuTarget).toEqual({ id: 'b-2', position: 'inside' });
    // The menu closes once the drop is reported.
    expect(window.lastAction).toBe(-1);
  });

  it('keeps a hover-opened menu up while the drag is out', () => {
    const window = loadOverlay();
    showMenu(window, FOLDER_MENU, true);
    const first = rowLabeled(window, 'First');

    first.dispatchEvent(dragEvent(window, 'dragstart', { dataTransfer: fakeDataTransfer() }));
    window.document.dispatchEvent(new window.Event('mouseleave'));
    expect(window.lastAction).toBeUndefined();

    // Without a drag the same pointer move still closes the menu.
    const idle = loadOverlay();
    showMenu(idle, FOLDER_MENU, true);
    idle.document.dispatchEvent(new idle.Event('mouseleave'));
    expect(idle.lastAction).toBe(-1);
  });
});

describe('Applying a folder menu drag in the renderer', () => {
  let bookmarks;

  function tree() {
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
      },
      {
        id: 'f-2',
        type: 'folder',
        title: 'Other',
        isOpen: false,
        children: [
          { id: 'b-3', type: 'link', title: 'Third', url: 'https://third.example/', favicon: null, tabId: null }
        ]
      }
    ];
  }

  beforeAll(async () => {
    loadRendererFixture();
    await Promise.resolve();
    await Promise.resolve();
    bookmarks = require('../../napture/renderer/bookmarks');
  });

  beforeEach(() => {
    window.tabs = [];
    window.activeTabId = null;
    window.customBookmarks = tree();
    window.currentSettings = { ...(window.currentSettings || {}), openFolderInMenu: true, folderHoverOpen: false };
    bookmarks.renderCustomBookmarks();
  });

  afterEach(() => {
    delete document.elementFromPoint;
  });

  it('reorders bookmarks inside their folder', () => {
    sendBookmarkMenuDrag({ id: 'b-1', phase: 'end', x: 0, y: 0, insideMenu: true, menuTarget: { id: 'b-2', position: 'after' } });

    expect(window.customBookmarks[0].children.map((item) => item.id)).toEqual(['b-2', 'b-1']);
  });

  it('moves a bookmark out of its folder and onto the bar', () => {
    sendBookmarkMenuDrag({ id: 'b-1', phase: 'end', x: 0, y: 0, insideMenu: false, menuTarget: null });

    expect(window.customBookmarks.map((item) => item.id)).toEqual(['f-1', 'f-2', 'b-1']);
    expect(window.customBookmarks[0].children.map((item) => item.id)).toEqual(['b-2']);
  });

  it('moves a bookmark into the folder whose row is under the pointer', () => {
    const otherRow = document.querySelector('#bookmarks-container .bookmark-item[data-id="f-2"]');
    otherRow.getBoundingClientRect = () => ({ top: 0, height: 20 });
    document.elementFromPoint = () => otherRow;

    sendBookmarkMenuDrag({ id: 'b-1', phase: 'end', x: 10, y: 10, insideMenu: false, menuTarget: null });

    expect(window.customBookmarks[1].children.map((item) => item.id)).toEqual(['b-3', 'b-1']);
  });

  it('keeps the bookmark in place when the drop lands on the menu but not on a row', () => {
    sendBookmarkMenuDrag({ id: 'b-1', phase: 'end', x: 0, y: 0, insideMenu: true, menuTarget: null });

    expect(window.customBookmarks[0].children.map((item) => item.id)).toEqual(['b-1', 'b-2']);
  });

  it('ignores a drop on the dragged bookmark itself', () => {
    sendBookmarkMenuDrag({ id: 'b-1', phase: 'end', x: 0, y: 0, insideMenu: true, menuTarget: { id: 'b-1', position: 'after' } });

    expect(window.customBookmarks[0].children.map((item) => item.id)).toEqual(['b-1', 'b-2']);
  });

  it('updates only the bookmark whose tab favicon changed', () => {
    window.customBookmarks = [
      { id: 'b-plain', type: 'link', title: 'Plain', url: 'https://plain.example/', favicon: null, tabId: null },
      { id: 'b-live', type: 'link', title: 'Live', url: 'https://live.example/', favicon: null, tabId: 'tab-live' }
    ];
    bookmarks.renderCustomBookmarks();
    const plainIcon = document.querySelector('#bookmarks-container .bookmark-item[data-id="b-plain"] .tab-favicon');
    const fallbackSvg = plainIcon.querySelector('svg');
    const liveIcon = document.querySelector('#bookmarks-container .bookmark-item[data-id="b-live"] .tab-favicon');

    window.updateBookmarkFavicon('tab-live', 'https://live.example/favicon.ico');

    expect(document.querySelector('#bookmarks-container .bookmark-item[data-id="b-plain"] .tab-favicon')).toBe(plainIcon);
    expect(plainIcon.querySelector('svg')).toBe(fallbackSvg);
    expect(liveIcon.querySelector('img').getAttribute('src')).toBe('https://live.example/favicon.ico');
  });
});
