// Extension popups open as an in-window overlay anchored to their toolbar
// button, like the Downloads/History menus, instead of a separate OS window.
const fs = require('fs');
const path = require('path');
const { readMainSource } = require('./helpers/main-source');

describe('Extension popup in-window overlay', () => {
  let mainJsContent;
  let preloadJsContent;
  let popupPreloadJsContent;
  let rendererJsContent;

  beforeAll(() => {
    mainJsContent = readMainSource();
    preloadJsContent = fs.readFileSync(path.join(__dirname, '../../napture/preload.js'), 'utf8');
    popupPreloadJsContent = fs.readFileSync(path.join(__dirname, '../../napture/extension-popup-preload.js'), 'utf8');
    rendererJsContent = fs.readFileSync(path.join(__dirname, '../../napture/renderer/renderer.js'), 'utf8');
  });

  it('renders extension popups as a WebContentsView inside the browser window', () => {
    expect(mainJsContent).toMatch(/function openExtensionPopup\([\s\S]*?new WebContentsView\(/);
    expect(mainJsContent).toMatch(/function openExtensionPopup\([\s\S]*?parentWin\.contentView\.addChildView\(frame\)/);
    expect(mainJsContent).toMatch(/function openExtensionPopup\([\s\S]*?extension-popup-preload\.js/);
  });

  it('uses a blank white background when the extension popup sets none', () => {
    expect(mainJsContent).toContain("const EXTENSION_POPUP_BACKGROUND = '#ffffff';");
    expect(mainJsContent).toMatch(/view\.setBackgroundColor\(EXTENSION_POPUP_BACKGROUND\)/);
  });

  it('draws a rounded 1px border around the popup frame', () => {
    expect(mainJsContent).toContain('const EXTENSION_POPUP_RADIUS = 10;');
    expect(mainJsContent).toContain('const EXTENSION_POPUP_BORDER_WIDTH = 1;');
    expect(mainJsContent).toMatch(/const frame = new View\(\);[\s\S]*?frame\.setBorderRadius\(EXTENSION_POPUP_RADIUS\)/);
    expect(mainJsContent).toMatch(/view\.setBorderRadius\(Math\.max\(0, EXTENSION_POPUP_RADIUS - EXTENSION_POPUP_BORDER_WIDTH\)\)/);
    expect(mainJsContent).toMatch(/function positionExtensionPopup\([\s\S]*?frame\.setBounds\([\s\S]*?view\.setBounds\(/);
    expect(mainJsContent).toMatch(/function hideExtensionPopup\([\s\S]*?removeChildView\(frame\)/);
  });

  it('anchors the popup to the clicked toolbar button and keeps it on screen', () => {
    expect(mainJsContent).toContain('function positionExtensionPopup(view, parentWin, rect, contentWidth, contentHeight)');
    expect(mainJsContent).toMatch(/function positionExtensionPopup\([\s\S]*?anchor\.right[\s\S]*?x = Math\.round\(anchor\.right\) - width/);
    expect(mainJsContent).toMatch(/function positionExtensionPopup\([\s\S]*?anchor\.bottom[\s\S]*?\+ 6/);
    expect(rendererJsContent).toMatch(/openExtensionPopup\(\{[\s\S]*?right: Math\.round\(rect\.right\)[\s\S]*?top: Math\.round\(rect\.top\)/);
  });

  it('toggles the popup when its toolbar button is clicked again', () => {
    expect(mainJsContent).toMatch(/extensionPopupId === extensionId[\s\S]*?hideExtensionPopup\(parentWin\)/);
  });

  it('sizes the view to the popup content instead of a fixed window', () => {
    expect(mainJsContent).toMatch(/function fitExtensionPopupToContent\([\s\S]*?positionExtensionPopup\(view, parentWin, extensionPopupAnchorRect, width, height\)/);
    expect(mainJsContent).toContain("ipcMain.on('extensions:popup-resize'");
    expect(mainJsContent).toContain("ipcMain.on('extensions:popup-zoom'");
  });

  it('dismisses on outside click, page click, tab switch, Escape, and window blur', () => {
    expect(rendererJsContent).toMatch(/hideExtensionPopup[\s\S]*?toolbar-extension-btn/);
    expect(mainJsContent).toMatch(/ipcMain\.on\('page-clicked'[\s\S]*?dismissPagePopups\(win\)/);
    expect(mainJsContent).toMatch(/function dismissPagePopups\(win\)[\s\S]*?hideExtensionPopup\(win\)/);
    expect(mainJsContent).toMatch(/ipcMain\.on\('switch-tab'[\s\S]*?hideExtensionPopup\(win\)/);
    expect(mainJsContent).toMatch(/ipcMain\.on\('navigate'[\s\S]*?hideExtensionPopup\(win\)/);
    expect(mainJsContent).toMatch(/key === 'Escape'[\s\S]*?hideExtensionPopup\(focusedWindow\)/);
    expect(mainJsContent).toMatch(/win\.on\('blur'[\s\S]*?hideExtensionPopup\(win\)/);
    expect(rendererJsContent).toMatch(/function closeAllPopups\([\s\S]*?hideExtensionPopup\(\)/);
  });

  it('closes the popup on Escape, including keys pressed in its iframes', () => {
    expect(mainJsContent).toMatch(/function openExtensionPopup\([\s\S]*?before-input-event[\s\S]*?hideExtensionPopup\(parentWin\)/);
  });

  // A password manager runs its login flow inside the popup page. Hiding the
  // popup to look a password up elsewhere must not reload it, or the user has to
  // re-enter their email before reaching the password screen again.
  it('keeps a hidden popup alive so its login flow resumes where it left off', () => {
    expect(mainJsContent).toContain('const suspendedExtensionPopups = new Map();');
    expect(mainJsContent).toMatch(/function suspendExtensionPopup\([\s\S]*?suspendedExtensionPopups\.set\(key, record\)/);
    expect(mainJsContent).toMatch(/function hideExtensionPopup\(win, options\)[\s\S]*?suspendExtensionPopup\(parentWin, \{ view, frame, extensionId, containerId, zoom, size: appliedSize \}\)/);
    expect(mainJsContent).toMatch(/function resumeExtensionPopup\([\s\S]*?revealExtensionPopup\(\)/);
    expect(mainJsContent).toMatch(/resumeExtensionPopup\(parentWin, extensionId, rect, popupContainerId\)\) return;/);
    expect(mainJsContent).toMatch(/ipcMain\.on\('extensions:popup-resize'[\s\S]*?suspendedExtensionPopups\.values\(\)/);
    expect(mainJsContent).toContain('destroySuspendedExtensionPopupsForWindow(win);');
    expect(mainJsContent).toContain('destroyExtensionPopupsForExtension(extensionId);');
    expect(popupPreloadJsContent).toContain("ipcRenderer.on('extensions:popup-measure'");
  });

  // A container tab renders in its own Electron session, so the popup must open
  // the extension instance loaded there or its tabs/scripting calls cannot see
  // the tab it was opened from.
  it('opens the popup in the session of the active tab container', () => {
    expect(mainJsContent).toMatch(/function openExtensionPopup\([\s\S]*?getTabContainerId\(state\.activeTabId\)/);
    expect(mainJsContent).toMatch(/function openExtensionPopup\([\s\S]*?ensureContainerSessionConfigured\(activeContainerId\)/);
    expect(mainJsContent).toMatch(/function openExtensionPopup\([\s\S]*?new WebContentsView\(\{[\s\S]*?popupSession \? \{ session: popupSession \}/);
    expect(mainJsContent).toMatch(/function extensionPopupKey\(win, extensionId, containerId\)/);
  });

  it('registers the popup IPC channels and preload bridge', () => {
    expect(mainJsContent).toContain("ipcMain.on('hide-extension-popup'");
    expect(preloadJsContent).toContain('hideExtensionPopup:');
    expect(preloadJsContent).toContain('onActivateTab:');
    expect(rendererJsContent).toMatch(/onActivateTab[\s\S]*?switchTab\(tabId\)/);
    expect(mainJsContent).toMatch(/state\.extensionPopupView[\s\S]*?=== webContents/);
    expect(mainJsContent).toMatch(/state\.extensionPopupView[\s\S]*?=== contents/);
  });

  it('gives extensions a Chrome-shaped view of real browser tabs', () => {
    expect(mainJsContent).toContain('function getWindowTabsSnapshot(');
    expect(mainJsContent).toContain('function collectExtensionTabs(');
    expect(mainJsContent).toContain('function tabUrlMatchesPattern(');
    expect(mainJsContent).toContain('function tabMatchesQuery(');
    expect(mainJsContent).toMatch(/ipcMain\.handle\('extensions:tabs-query'[\s\S]*?tabsForAccess\(access, collectExtensionTabs\(\)\)[\s\S]*?\.filter\(/);
    expect(mainJsContent).toContain("ipcMain.handle('extensions:tabs-get'");
    expect(mainJsContent).toContain("ipcMain.handle('extensions:tabs-get-current'");
    expect(mainJsContent).toContain("ipcMain.handle('extensions:tabs-reload'");
    expect(popupPreloadJsContent).toContain("extensions:tabs-get");
    expect(popupPreloadJsContent).toContain("'onActivated'");
    expect(popupPreloadJsContent).toContain("'onUpdated'");
  });

  it('persists optional permissions so clipboard prompts do not repeat', () => {
    const apiShim = fs.readFileSync(path.join(__dirname, '../../napture/extension-api-shim.js'), 'utf8');
    const tabPreload = fs.readFileSync(path.join(__dirname, '../../napture/tab-preload.js'), 'utf8');

    expect(popupPreloadJsContent).toContain('function installNapturePermissionsShim()');
    expect(popupPreloadJsContent).toContain("__napture_granted_permissions_v1");
    expect(tabPreload).toContain('function installNapturePermissionsShim()');
    expect(tabPreload).toContain("extensions:tabs-get-current");
    expect(apiShim).toContain('function installNapturePermissionsShim()');
    expect(apiShim).toContain('installNapturePermissionsShim()');
  });

  // Password managers call chrome.windows on startup; Electron has no such API.
  // Bitwarden's import route opens a popout via chrome.windows.create before it
  // can render the import form; without the method the click threw and looked
  // unresponsive. Napture opens that page in a tab so it outlives the popup.
  it('opens extension popouts requested with chrome.windows.create', () => {
    const tabPreload = fs.readFileSync(path.join(__dirname, '../../napture/tab-preload.js'), 'utf8');

    expect(mainJsContent).toContain("ipcMain.handle('extensions:windows-create'");
    expect(mainJsContent).toMatch(/ipcMain\.handle\('extensions:windows-create'[\s\S]*?openExtensionTab\(/);
    expect(popupPreloadJsContent).toContain('createWindow:');
    expect(tabPreload).toContain('createWindow:');
    expect(popupPreloadJsContent).toContain("windows.create = mark((options, callback) => callBridge('createWindow'");
    expect(tabPreload).toContain("windows.create = mark((options, callback) => callBridge('createWindow'");
    expect(popupPreloadJsContent).toMatch(/create: mark\(\(options, callback\) => [\s\S]*?bridged\('createWindow'/);
    expect(tabPreload).toMatch(/create: mark\(\(options, callback\) => [\s\S]*?bridged\('createWindow'/);
  });

  it('bridges chrome.windows to Napture windows', () => {
    const tabPreload = fs.readFileSync(path.join(__dirname, '../../napture/tab-preload.js'), 'utf8');
    const apiShim = fs.readFileSync(path.join(__dirname, '../../napture/extension-api-shim.js'), 'utf8');

    expect(mainJsContent).toContain('function collectExtensionWindows(');
    expect(mainJsContent).toContain("ipcMain.handle('extensions:windows-get-all'");
    expect(mainJsContent).toContain("ipcMain.handle('extensions:windows-get'");
    expect(mainJsContent).toContain("ipcMain.handle('extensions:windows-get-last-focused'");
    expect(popupPreloadJsContent).toContain('getAllWindows:');
    expect(popupPreloadJsContent).toContain('WINDOW_ID_CURRENT = -2');
    expect(tabPreload).toContain('getAllWindows:');
    expect(apiShim).toContain('function installNaptureWindowsShim()');
    expect(apiShim).toContain('installNaptureWindowsShim()');
  });

  // Worker-registered chrome.contextMenus items appear in Napture's own menu.
  it('injects extension context menu items and routes clicks to the worker', () => {
    const apiShim = fs.readFileSync(path.join(__dirname, '../../napture/extension-api-shim.js'), 'utf8');
    const tabPreload = fs.readFileSync(path.join(__dirname, '../../napture/tab-preload.js'), 'utf8');

    expect(mainJsContent).toContain('function buildExtensionContextMenuEntries(');
    expect(mainJsContent).toMatch(/const extensionEntries = buildExtensionContextMenuEntries\(/);
    expect(mainJsContent).toContain('function sendExtensionContextMenuClick(');
    expect(mainJsContent).toContain('__napture_context_menu_clicked');
    expect(mainJsContent).toContain("refreshAllExtensionContextMenus().catch");
    expect(apiShim).toContain('function installNaptureContextMenusShim()');
    expect(apiShim).toContain('__napture_context_menus_v1');
    expect(popupPreloadJsContent).toContain('__napture_context_menus_page_v1');
    expect(tabPreload).toContain('__napture_context_menus_page_v1');
    expect(mainJsContent).toContain('__napture_context_menus_page_v1');
    expect(mainJsContent).toContain("extensions:context-menus-changed");
    expect(popupPreloadJsContent).toContain('contextMenusChanged:');
    expect(tabPreload).toContain('contextMenusChanged:');
  });
});
