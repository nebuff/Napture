// Boots the real renderer controller inside jsdom. The document is built from
// the app's actual index.html body so the controller sees the same ids, classes
// and toolbar structure as it does at runtime.

const fs = require('fs');
const path = require('path');

const RENDERER_DIR = path.join(__dirname, '..', '..', '..', 'napture', 'renderer');
const INDEX_PATH = path.join(RENDERER_DIR, 'index.html');

function readIndexBody() {
  const html = fs.readFileSync(INDEX_PATH, 'utf8');
  const match = html.match(/<body([^>]*)>([\s\S]*)<\/body>/i);
  if (!match) throw new Error('Renderer fixture: <body> not found in index.html');
  return match[2];
}

const BODY_CONTENT = readIndexBody();
const settingHandlers = [];
const shortcutHandlers = [];
const tabContextMenuHandlers = [];
const tabNavigatedHandlers = [];
const tabFaviconHandlers = [];
const browserDataImportedHandlers = [];
const contextMenuClosedHandlers = [];
const tabSleptHandlers = [];
const themeColorHandlers = [];
const pageColorHandlers = [];
const suggestionSelectedHandlers = [];
const zoomHandlers = [];
const pasteAndGoHandlers = [];
const readerModeHandlers = [];
const toolbarFolderItemHandlers = [];
const bookmarkMenuDragHandlers = [];
const closeAllPopupsHandlers = [];
const windowMaterialHandlers = [];
const omnibarPopupActionHandlers = [];
const autoHideEdgeHoverHandlers = [];
const autoHidePointerOverPageHandlers = [];
const autoHidePointerPositionHandlers = [];
const autoHidePopupOpenHandlers = [];

function installBrowserStubs() {
  // jsdom has no layout/observer/timer machinery; the renderer expects them.
  window.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.requestAnimationFrame = (cb) => { cb(0); return 0; };
  window.cancelAnimationFrame = () => {};
}

const SUBSCRIPTION_NAMES = [
  'onTabLoadingState',
  'onTabNavigated',
  'onTabTitleUpdated',
  'onTabSlept',
  'onTabFaviconUpdated',
  'onOpenUrlInNewTab',
  'onTriggerResize',
  'onWindowMaximizeState',
  'onThemeColorUpdated',
  'onZoomChanged',
  'onPasteAndGo',
  'onBrowserDataImported'
];

// Same no-ops the controller installs for itself when it runs outside Electron.
const FALLBACK_NOOP_NAMES = [
  'createTab',
  'switchTab',
  'closeTab',
  'navigate',
  'goBack',
  'goForward',
  'reload',
  'windowMinimize',
  'windowMaximize',
  'windowClose',
  'resizeViewContents',
  'setDraggingState',
  'warmupTab',
  'syncPinnedTabs',
  'hideOmnibarPopup'
];

// The preload bridge implements all of these; the Proxy keeps the fixture honest
// about new APIs without listing dozens of no-ops. Pass withGetSettings: false
// to emulate the plain-browser fallback (bridge present, but no getSettings).
function installApiMock(options = {}) {
  settingHandlers.length = 0;
  shortcutHandlers.length = 0;
  tabContextMenuHandlers.length = 0;
  tabNavigatedHandlers.length = 0;
  tabFaviconHandlers.length = 0;
  browserDataImportedHandlers.length = 0;
  contextMenuClosedHandlers.length = 0;
  tabSleptHandlers.length = 0;
  themeColorHandlers.length = 0;
  pageColorHandlers.length = 0;
  suggestionSelectedHandlers.length = 0;
  zoomHandlers.length = 0;
  pasteAndGoHandlers.length = 0;
  readerModeHandlers.length = 0;
  toolbarFolderItemHandlers.length = 0;
  bookmarkMenuDragHandlers.length = 0;
  closeAllPopupsHandlers.length = 0;
  windowMaterialHandlers.length = 0;
  omnibarPopupActionHandlers.length = 0;
  autoHideEdgeHoverHandlers.length = 0;
  autoHidePointerOverPageHandlers.length = 0;
  autoHidePointerPositionHandlers.length = 0;
  autoHidePopupOpenHandlers.length = 0;
  const overrides = {
    windowMaterialEnabled: options.windowMaterialEnabled === true,
    isWindowMaterialEnabled: () => options.windowMaterialEnabled === true,
    onWindowMaterialChanged: (cb) => { windowMaterialHandlers.push(cb); return () => {}; },
    getSettings: () => Promise.resolve({}),
    onSettingChanged: (cb) => { settingHandlers.push(cb); return () => {}; },
    onShortcutAction: (cb) => { shortcutHandlers.push(cb); return () => {}; },
    onTabContextMenuAction: (cb) => { tabContextMenuHandlers.push(cb); return () => {}; },
    onTabNavigated: (cb) => { tabNavigatedHandlers.push(cb); return () => {}; },
    onTabFaviconUpdated: (cb) => { tabFaviconHandlers.push(cb); return () => {}; },
    onBrowserDataImported: (cb) => { browserDataImportedHandlers.push(cb); return () => {}; },
    onContextMenuClosed: (cb) => { contextMenuClosedHandlers.push(cb); return () => {}; },
    onTabSlept: (cb) => { tabSleptHandlers.push(cb); return () => {}; },
    onThemeColorUpdated: (cb) => { themeColorHandlers.push(cb); return () => {}; },
    onPageColorPicked: (cb) => { pageColorHandlers.push(cb); return () => {}; },
    onSuggestionSelected: (cb) => { suggestionSelectedHandlers.push(cb); return () => {}; },
    onZoomChanged: (cb) => { zoomHandlers.push(cb); return () => {}; },
    onPasteAndGo: (cb) => { pasteAndGoHandlers.push(cb); return () => {}; },
    onReaderModeState: (cb) => { readerModeHandlers.push(cb); return () => {}; },
    onToolbarFolderItemClicked: (cb) => { toolbarFolderItemHandlers.push(cb); return () => {}; },
    onBookmarkMenuDrag: (cb) => { bookmarkMenuDragHandlers.push(cb); return () => {}; },
    onCloseAllPopups: (cb) => { closeAllPopupsHandlers.push(cb); return () => {}; },
    onOmnibarPopupAction: (cb) => { omnibarPopupActionHandlers.push(cb); return () => {}; },
    onAutoHideEdgeHover: (cb) => { autoHideEdgeHoverHandlers.push(cb); return () => {}; },
    onAutoHidePointerOverPage: (cb) => { autoHidePointerOverPageHandlers.push(cb); return () => {}; },
    onAutoHidePointerPosition: (cb) => { autoHidePointerPositionHandlers.push(cb); return () => {}; },
    onAutoHidePopupOpen: (cb) => { autoHidePopupOpenHandlers.push(cb); return () => {}; },
    loadSession: () => Promise.resolve([]),
    extensionsList: () => Promise.resolve([]),
    getRecentDownloads: () => Promise.resolve([]),
    getHistory: () => Promise.resolve([]),
    getSuggestions: () => Promise.resolve([]),
    getActiveMediaInfo: () => Promise.resolve(null),
    isDefaultBrowser: () => Promise.resolve(false),
    checkForUpdates: () => Promise.resolve({ updateAvailable: false })
  };
  if (options.withGetSettings === false) {
    const api = {};
    for (const name of SUBSCRIPTION_NAMES) api[name] = () => () => {};
    for (const name of FALLBACK_NOOP_NAMES) api[name] = () => {};
    window.naptureAPI = api;
    return;
  }

  window.naptureAPI = new Proxy(overrides, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop !== 'string') return undefined;
      if (prop.startsWith('on')) return () => () => {};
      return () => {};
    }
  });
}

function loadRendererFixture(options = {}) {
  installBrowserStubs();
  installApiMock(options);
  if (!window.NaptureSitePalette) {
    window.NaptureSitePalette = require(path.join(RENDERER_DIR, '..', 'site-palette.js'));
  }
  document.body.innerHTML = BODY_CONTENT;
  // Required only after the DOM and bridge exist, because the controller runs
  // its startup sequence as soon as it is evaluated.
  return require(path.join(RENDERER_DIR, 'renderer.js'));
}

// Pushes a settings change through the same IPC bridge the main process uses,
// so tests exercise the renderer's real settings merge instead of mutating a
// stale settings object.
function setRendererSetting(key, value) {
  for (const handler of settingHandlers) handler({ key, value });
}

// Pushes a shortcut action through the same preload subscription the main
// process uses, so tests exercise handleShortcutAction and its guards.
function sendShortcutAction(action, data) {
  for (const handler of shortcutHandlers) handler(action, data);
}

// Dispatches the action the main process sends after a tab context-menu item is
// clicked. bookmarks.js registers this listener and owns the action logic.
function sendTabContextMenuAction(action, payload) {
  for (const handler of tabContextMenuHandlers) handler(action, payload);
}

function sendContextMenuClosed() {
  for (const handler of contextMenuClosedHandlers) handler();
}

// Pushes the navigation notification the main process emits once a view loads
// a new URL.
function sendTabNavigated(data) {
  for (const handler of tabNavigatedHandlers) handler(data);
}

// Pushes the sleep notification the main-process memory saver emits after it
// writes a tab archive.
function sendTabSlept(data) {
  for (const handler of tabSleptHandlers) handler(data);
}

// Pushes the favicon notification the main process emits after a page reports
// its icon.
function sendTabFaviconUpdated(data) {
  for (const handler of tabFaviconHandlers) handler(data);
}

// Pushes the synced data notification the main process emits after a sync apply.
function sendBrowserDataImported(data) {
  for (const handler of browserDataImportedHandlers) handler(data);
}

// Pushes the page-tone notification the main process emits after extracting a
// website's background colour.
function sendThemeColor(data) {
  for (const handler of themeColorHandlers) handler(data);
}

// Pushes the eyedropper result the main process forwards after the user samples
// a pixel from the active page.
function sendPageColorPicked(data) {
  for (const handler of pageColorHandlers) handler(data);
}

// Dispatches the suggestion the main process sends after a row in the
// address-bar dropdown is clicked.
function sendSuggestionSelected(suggestion) {
  for (const handler of suggestionSelectedHandlers) handler(suggestion);
}

// Pushes the zoom notification the main process emits after any zoom change,
// including ctrl+wheel and the level restored on navigation.
function sendZoomChanged(percent, tabId = 'tab-test') {
  for (const handler of zoomHandlers) handler({ tabId, percent });
}

// Dispatches the text the main process reads from the clipboard when the
// address bar's "Paste and Go" item is used.
function sendPasteAndGo(text) {
  for (const handler of pasteAndGoHandlers) handler(text);
}

// Pushes the reader-mode availability the main process reports after a load or
// a toggle.
function sendReaderModeState(data) {
  for (const handler of readerModeHandlers) handler(data);
}

// Dispatches the bookmark the main process sends after a row in a bookmark
// folder menu is clicked.
function sendToolbarFolderItemClicked(child) {
  for (const handler of toolbarFolderItemHandlers) handler(child);
}

// Pushes the pointer report the folder menu overlay sends while a bookmark is
// dragged in it.
function sendBookmarkMenuDrag(data) {
  for (const handler of bookmarkMenuDragHandlers) handler(data);
}

// Fires the dismissal the main process broadcasts when the user presses inside
// the page (or presses Escape there).
function sendCloseAllPopups() {
  for (const handler of closeAllPopupsHandlers) handler();
}

// Pushes the main process's material fallback notice after a compositor error.
function sendWindowMaterialChanged(data) {
  for (const handler of windowMaterialHandlers) handler(data);
}

// Dispatches an action the native omnibar/active-widgets overlay sent to main.
function sendOmnibarPopupAction(payload) {
  for (const handler of omnibarPopupActionHandlers) handler(payload);
}

// Mirrors the main process detecting the pointer at a hidden panel's edge.
function sendAutoHideEdgeHover(edge) {
  for (const handler of autoHideEdgeHoverHandlers) handler(edge);
}

// Mirrors pointer movement over the native page view while a panel is open.
function sendAutoHidePointerOverPage() {
  for (const handler of autoHidePointerOverPageHandlers) handler();
}

// Mirrors the main process cursor poll while a panel is open.
function sendAutoHidePointerPosition(point) {
  for (const handler of autoHidePointerPositionHandlers) handler(point);
}

// Mirrors the main process reporting whether a native popup is open.
function sendAutoHidePopupOpen(open) {
  for (const handler of autoHidePopupOpenHandlers) handler(open);
}

module.exports = {
  loadRendererFixture,
  setRendererSetting,
  sendShortcutAction,
  sendTabContextMenuAction,
  sendTabNavigated,
  sendContextMenuClosed,
  sendTabSlept,
  sendTabFaviconUpdated,
  sendBrowserDataImported,
  sendThemeColor,
  sendPageColorPicked,
  sendSuggestionSelected,
  sendZoomChanged,
  sendPasteAndGo,
  sendReaderModeState,
  sendToolbarFolderItemClicked,
  sendBookmarkMenuDrag,
  sendCloseAllPopups,
  sendWindowMaterialChanged,
  sendOmnibarPopupAction,
  sendAutoHideEdgeHover,
  sendAutoHidePointerOverPage,
  sendAutoHidePointerPosition,
  sendAutoHidePopupOpen
};
