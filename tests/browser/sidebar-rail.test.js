/**
 * @jest-environment jsdom
 *
 * Regression coverage for the resizable sidebar and its collapsed favicon rail.
 * Uses the real renderer controller and the app's actual index.html markup.
 */
const fs = require('fs');
const path = require('path');
const { loadRendererFixture, setRendererSetting, sendContextMenuClosed, sendTabContextMenuAction } = require('./helpers/renderer-fixture');

const REPO_ROOT = path.join(__dirname, '..', '..');
const CSS_PATH = path.join(REPO_ROOT, 'napture', 'newebx', 'chrome', 'userChrome.css');
const INDEX_PATH = path.join(REPO_ROOT, 'napture', 'renderer', 'index.html');

let resizer;
let brandBtn;
let mainMenu;
let sidebar;
let cssContent;
let htmlContent;
let saveSetting;
let showTabContextMenu;
let contextMenuAction;
let tabsContainer;
let renderer;

function pressResizerKey(key) {
  resizer.dispatchEvent(new window.KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true
  }));
}

// jsdom has no PointerEvent. The renderer only reads fields that MouseEvent
// carries (button, clientX, buttons), so this is enough to exercise its paths.
function pointerEvent(type, init = {}) {
  return new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    ...init
  });
}

function doubleClickResizer() {
  resizer.dispatchEvent(new window.MouseEvent('dblclick', {
    bubbles: true,
    cancelable: true
  }));
}

function isCollapsed() {
  return document.body.classList.contains('sidebar-collapsed');
}

function isResizing() {
  return document.body.classList.contains('is-resizing-sidebar');
}

function isHoverSuppressed() {
  return document.body.classList.contains('sidebar-resize-settled');
}

function sidebarWidthVariable() {
  return document.documentElement.style.getPropertyValue('--sidebar-width');
}

beforeAll(async () => {
  jest.useFakeTimers();
  renderer = loadRendererFixture();
  await Promise.resolve();
  await Promise.resolve();

  resizer = document.getElementById('sidebar-resizer');
  brandBtn = document.getElementById('brand-menu-btn');
  mainMenu = document.getElementById('napture-main-menu');
  sidebar = document.getElementById('sidebar');
  tabsContainer = document.getElementById('tabs-container');
  cssContent = fs.readFileSync(CSS_PATH, 'utf8');
  htmlContent = fs.readFileSync(INDEX_PATH, 'utf8');
});

afterAll(() => {
  jest.useRealTimers();
});

beforeEach(() => {
  sendContextMenuClosed();
  resizer.blur();
  document.body.classList.remove('is-resizing-sidebar', 'sidebar-resize-settled');
  resizer.classList.remove('is-keyboard-resizing');
  mainMenu.classList.add('hidden');
  mainMenu.classList.remove('is-context-menu');
  mainMenu.style.left = '';
  mainMenu.style.top = '';
  delete window.naptureAPI.toggleOmnibarPopup;
  showTabContextMenu = jest.fn();
  contextMenuAction = jest.fn();
  window.naptureAPI.showTabContextMenu = showTabContextMenu;
  window.naptureAPI.contextMenuAction = contextMenuAction;
  saveSetting = jest.fn();
  window.naptureAPI.saveSetting = saveSetting;
  setRendererSetting('sidebarWidth', 240);
  setRendererSetting('sidebarCollapsed', false);
  saveSetting.mockClear();
});

describe('Sidebar collapse', () => {
  it('collapses from the resize handle and restores the last expanded width', () => {
    resizer.focus();
    for (let i = 0; i < 11; i += 1) pressResizerKey('ArrowLeft');

    expect(isCollapsed()).toBe(true);
    expect(sidebar.classList.contains('is-collapsed')).toBe(true);
    expect(sidebarWidthVariable()).toBe('52px');
    expect(resizer.getAttribute('aria-valuenow')).toBe('52');
    expect(resizer.getAttribute('aria-valuemin')).toBe('52');
    expect(resizer.title).toBe('Click to expand the sidebar');
    expect(resizer.classList.contains('is-keyboard-resizing')).toBe(true);

    pressResizerKey('ArrowRight');

    expect(isCollapsed()).toBe(false);
    expect(sidebar.classList.contains('is-collapsed')).toBe(false);
    expect(sidebarWidthVariable()).toBe('140px');
    expect(resizer.getAttribute('aria-valuenow')).toBe('140');

    resizer.blur();
    expect(resizer.classList.contains('is-keyboard-resizing')).toBe(false);
  });

  it('snaps to the rail when the handle is dragged below the minimum', () => {
    resizer.focus();
    resizer.dispatchEvent(pointerEvent('pointerdown', { button: 0, clientX: 300 }));
    expect(isResizing()).toBe(true);

    window.dispatchEvent(pointerEvent('pointermove', { clientX: 100, buttons: 1 }));

    expect(isCollapsed()).toBe(true);
    expect(sidebarWidthVariable()).toBe('52px');
    expect(isResizing()).toBe(false);
    expect(isHoverSuppressed()).toBe(true);
  });

  it('keeps the mark visible and stacks the rail actions vertically', () => {
    expect(htmlContent).toContain('id="brand-menu-btn"');
    expect(htmlContent).toContain('class="brand-logo"');
    // Container management stays in Settings, not in the logo menu.
    expect(htmlContent).not.toContain('id="menu-item-containers"');
    expect(htmlContent).not.toContain('Manage Containers');
    expect(htmlContent).not.toContain('sidebar-expand-btn');
    expect(cssContent).not.toContain('.sidebar-expand-btn');
    expect(cssContent).toContain('body.sidebar-collapsed .brand-logo');
    expect(cssContent).toMatch(/body\.sidebar-collapsed \.sidebar-bottom\s*\{[^}]*flex-direction:\s*column/s);
    expect(cssContent).toContain('body.sidebar-collapsed .sidebar-bottom .sidebar-action-btn');
    expect(cssContent).not.toContain('.sidebar-rail-menu-open');
  });
});

describe('Sidebar double-click reset', () => {
  it('resets an expanded sidebar to the default width', () => {
    setRendererSetting('sidebarWidth', 400);
    saveSetting.mockClear();
    expect(sidebarWidthVariable()).toBe('400px');

    doubleClickResizer();

    expect(sidebarWidthVariable()).toBe('240px');
    expect(resizer.getAttribute('aria-valuenow')).toBe('240');
    expect(window.currentSettings.sidebarWidth).toBe(240);
    expect(saveSetting).toHaveBeenCalledWith('sidebarWidth', 240);
  });

  it('expands a collapsed rail without replacing the stored width', () => {
    setRendererSetting('sidebarWidth', 360);
    setRendererSetting('sidebarCollapsed', true);
    saveSetting.mockClear();

    doubleClickResizer();

    expect(isCollapsed()).toBe(false);
    expect(sidebarWidthVariable()).toBe('360px');
    expect(window.currentSettings.sidebarWidth).toBe(360);
    const widthSaves = saveSetting.mock.calls.filter(([key]) => key === 'sidebarWidth');
    expect(widthSaves).toHaveLength(0);
  });
});

describe('Sidebar width persistence', () => {
  it('persists the width chosen with the keyboard', () => {
    resizer.focus();
    pressResizerKey('ArrowRight');

    expect(sidebarWidthVariable()).toBe('250px');
    expect(window.currentSettings.sidebarWidth).toBe(250);
    expect(saveSetting).toHaveBeenCalledWith('sidebarWidth', 250);
  });

  it('persists the width chosen by dragging the handle', () => {
    resizer.focus();
    resizer.dispatchEvent(pointerEvent('pointerdown', { button: 0, clientX: 300 }));
    window.dispatchEvent(pointerEvent('pointermove', { clientX: 360, buttons: 1 }));
    expect(sidebarWidthVariable()).toBe('300px');

    window.dispatchEvent(pointerEvent('pointerup', { button: 0 }));

    expect(sidebarWidthVariable()).toBe('300px');
    expect(window.currentSettings.sidebarWidth).toBe(300);
    expect(saveSetting).toHaveBeenCalledWith('sidebarWidth', 300);
  });

  it('applies a restored width and keeps it when the rail is expanded', () => {
    setRendererSetting('sidebarWidth', 360);
    expect(sidebarWidthVariable()).toBe('360px');
    expect(resizer.getAttribute('aria-valuenow')).toBe('360');

    setRendererSetting('sidebarCollapsed', true);
    expect(sidebarWidthVariable()).toBe('52px');

    doubleClickResizer();

    expect(isCollapsed()).toBe(false);
    expect(sidebarWidthVariable()).toBe('360px');
  });

  it('clamps an oversized restored width and saves the correction', () => {
    setRendererSetting('sidebarWidth', 9999);

    expect(sidebarWidthVariable()).toBe('520px');
    expect(window.currentSettings.sidebarWidth).toBe(520);
    expect(saveSetting).toHaveBeenCalledWith('sidebarWidth', 520);
  });
});

describe('Rail logo click', () => {
  it('opens the native Napture menu at the pointer without expanding the rail, then toggles it closed', () => {
    setRendererSetting('sidebarCollapsed', true);
    expect(isCollapsed()).toBe(true);
    expect(mainMenu.classList.contains('hidden')).toBe(true);

    brandBtn.dispatchEvent(new window.MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      detail: 1,
      clientX: 64,
      clientY: 18
    }));

    expect(isCollapsed()).toBe(true);
    expect(sidebar.classList.contains('is-collapsed')).toBe(true);
    expect(sidebarWidthVariable()).toBe('52px');
    expect(saveSetting).not.toHaveBeenCalledWith('sidebarCollapsed', false);
    expect(showTabContextMenu).toHaveBeenCalledTimes(1);
    const [items, point] = showTabContextMenu.mock.calls[0];
    expect(point).toEqual({ x: 64, y: 18 });
    expect(items.map((item) => item.label || item.type)).toEqual([
      'New Tab',
      'New Container Tab',
      'History',
      'Downloads',
      'Edit Layout',
      'separator',
      'Settings',
      'Keyboard Shortcuts',
      'separator',
      'About Napture'
    ]);

    brandBtn.dispatchEvent(new window.MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      detail: 1,
      clientX: 64,
      clientY: 18
    }));
    expect(contextMenuAction).toHaveBeenCalledWith(-1);
    expect(showTabContextMenu).toHaveBeenCalledTimes(1);
  });

  it('closes the menu when the rail is collapsed again', () => {
    setRendererSetting('sidebarCollapsed', true);
    brandBtn.click();
    expect(showTabContextMenu).toHaveBeenCalledTimes(1);

    setRendererSetting('sidebarCollapsed', true);

    expect(isCollapsed()).toBe(true);
    expect(contextMenuAction).toHaveBeenCalledWith(-1);
  });

  it('does not reveal the brand text on hover', () => {
    expect(cssContent).not.toContain('.brand-badge.collapsed:hover .brand-text-group');
    expect(cssContent).toContain('body.sidebar-collapsed .brand-badge .brand-text-group');
    expect(cssContent).toContain('body.sidebar-collapsed .brand-menu-btn');
  });
});

describe('Sidebar context menu', () => {
  it('opens the native Napture menu from the collapsed rail without expanding it', () => {
    setRendererSetting('sidebarCollapsed', true);
    saveSetting.mockClear();

    sidebar.dispatchEvent(new window.MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 120,
      clientY: 240
    }));

    expect(isCollapsed()).toBe(true);
    expect(sidebarWidthVariable()).toBe('52px');
    expect(saveSetting).not.toHaveBeenCalledWith('sidebarCollapsed', false);
    expect(showTabContextMenu).toHaveBeenCalledTimes(1);
    expect(showTabContextMenu.mock.calls[0][1]).toEqual({ x: 120, y: 240 });
  });

  it('opens the native Napture menu at the pointer on an empty-sidebar right-click', () => {
    const event = new window.MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 120,
      clientY: 240
    });

    sidebar.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(showTabContextMenu).toHaveBeenCalledTimes(1);
    expect(showTabContextMenu.mock.calls[0][1]).toEqual({ x: 120, y: 240 });
    expect(mainMenu.classList.contains('hidden')).toBe(true);
  });

  it('opens the native Napture menu at the pointer when right-clicking the logo', () => {
    const event = new window.MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 72,
      clientY: 22
    });

    brandBtn.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(showTabContextMenu).toHaveBeenCalledTimes(1);
    expect(showTabContextMenu.mock.calls[0][1]).toEqual({ x: 72, y: 22 });
  });

  it('leaves right-clicks on tabs to the tab menu', () => {
    const tab = document.createElement('div');
    tab.className = 'tab';
    sidebar.appendChild(tab);

    tab.dispatchEvent(new window.MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 40,
      clientY: 180
    }));

    expect(mainMenu.classList.contains('hidden')).toBe(true);
    tab.remove();
  });

  it('keeps the container choices in the native New Container Tab submenu', () => {
    const containers = [
      { id: 'work', name: 'Work', color: '#e0af68' },
      { id: 'personal', name: 'Personal', color: '#7aa2f7' }
    ];
    renderer.applyContainerState({ containers, sites: {} });

    brandBtn.click();
    const [items] = showTabContextMenu.mock.calls[0];
    const newContainerTab = items.find((item) => item.label === 'New Container Tab');
    expect(newContainerTab.submenu.map((item) => item.label || item.type)).toEqual([
      'No Container',
      'Work',
      'Personal',
      'separator',
      'Manage Containers…'
    ]);
    expect(newContainerTab.submenu[0].accelerator).toBe('Current');
    expect(newContainerTab.submenu[1].icon).toContain('container-swatch');
    expect(newContainerTab.submenu[1].icon).toContain('#e0af68');
  });

  it('routes native Napture menu actions to the existing handlers', () => {
    const navigate = jest.fn();
    window.naptureAPI.navigate = navigate;

    sendTabContextMenuAction('napture-menu-history');

    expect(navigate).toHaveBeenCalledWith('napture://history');
  });
});

describe('Collapsed rail tab affordances', () => {
  it('shows the tab name as a tooltip only while the rail is collapsed', () => {
    setRendererSetting('sidebarCollapsed', false);
    const id = renderer.createTab('https://tooltip.example', true);
    const tabEl = tabsContainer.querySelector(`.tab[data-tab-id="${id}"]`);
    expect(tabEl).not.toBeNull();
    expect(tabEl.title).toBe('');

    setRendererSetting('sidebarCollapsed', true);

    expect(tabEl.title).toBe('tooltip.example');

    setRendererSetting('sidebarCollapsed', false);

    expect(tabEl.title).toBe('');
  });

  it('keeps bookmarked tabs visible while the rail is collapsed', () => {
    expect(cssContent).not.toMatch(/body\.sidebar-collapsed #sidebar \.bookmarks-section[^{]*\{[^}]*display:\s*none/s);
    expect(cssContent).toContain('body.sidebar-collapsed #sidebar .bookmarks-section');
    expect(cssContent).toContain('body.sidebar-collapsed #sidebar #bookmarks-container');
  });

  it('gives every rail entry the same square size', () => {
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar \.shortcut-btn,\s*body\.sidebar-collapsed #sidebar \.tab,\s*body\.sidebar-collapsed #sidebar \.bookmark-item\s*\{[^}]*width:\s*32px/s);
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar \.shortcut-btn,\s*body\.sidebar-collapsed #sidebar \.tab,\s*body\.sidebar-collapsed #sidebar \.bookmark-item\s*\{[^}]*height:\s*32px/s);
  });

  it('gives the rail bookmark list equal top and bottom padding', () => {
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar #tabs-container,\s*body\.sidebar-collapsed #sidebar #bookmarks-container\s*\{\s*padding:\s*4px 0;/s);
  });

  it('keeps the rail action row at the bottom without a CSS-only divider', () => {
    expect(cssContent).not.toContain('.sidebar-bottom-container::before');
    expect(cssContent).toMatch(/body\.sidebar-collapsed \.sidebar-bottom\s*\{[^}]*padding:\s*4px 0 0/s);
  });

  it('keeps dividers between pinned, bookmarks, and regular tabs in the rail', () => {
    expect(cssContent).not.toMatch(/body\.sidebar-collapsed #sidebar \.bookmarks-divider[^{]*\{[^}]*display:\s*none/s);
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar \.pinned-divider,\s*body\.sidebar-collapsed #sidebar \.bookmarks-divider\s*\{[^}]*height:\s*1px/s);
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar \.pinned-divider,\s*body\.sidebar-collapsed #sidebar \.bookmarks-divider\s*\{[^}]*margin:/s);
  });

  it('places a divider after the pinned section and after the bookmarks section', () => {
    const pinned = htmlContent.indexOf('id="pinned-shortcuts"');
    const pinnedDivider = htmlContent.indexOf('class="pinned-divider"');
    const bookmarks = htmlContent.indexOf('class="bookmarks-section');
    const bookmarksDivider = htmlContent.indexOf('class="bookmarks-divider"');
    const tabs = htmlContent.indexOf('class="tabs-section"');

    expect(pinned).toBeGreaterThan(-1);
    expect(pinnedDivider).toBeGreaterThan(pinned);
    expect(bookmarks).toBeGreaterThan(pinnedDivider);
    expect(bookmarksDivider).toBeGreaterThan(bookmarks);
    expect(tabs).toBeGreaterThan(bookmarksDivider);
  });

  it('pins a small rounded close chip to the tab top-right corner on hover', () => {
    const match = cssContent.match(/body\.sidebar-collapsed #sidebar #tabs-container \.tab \.tab-close,[\s\S]*?\{([^}]*)\}/);
    expect(match).not.toBeNull();
    expect(match[1]).toMatch(/position:\s*absolute/);
    expect(match[1]).toMatch(/top:\s*0/);
    expect(match[1]).toMatch(/right:\s*0/);
    expect(match[1]).toMatch(/width:\s*12px/);
    expect(match[1]).toMatch(/height:\s*12px/);
    expect(match[1]).toMatch(/border-radius:\s*50%/);
    expect(match[1]).toMatch(/font-size:\s*10px/);
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar #tabs-container \.tab:hover \.tab-close,[\s\S]*?\{[^}]*opacity:\s*1/);
  });

  it('never shows the close button on bookmarked or pinned entries', () => {
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar \.bookmark-item \.tab-close[^{]*\{[^}]*display:\s*none/s);
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar \.shortcut-btn \.tab-close[^{]*\{[^}]*display:\s*none/s);
    expect(tabsContainer.querySelectorAll('.bookmark-item .tab-close')).toHaveLength(0);
    expect(tabsContainer.querySelectorAll('.shortcut-btn .tab-close')).toHaveLength(0);
  });
});

describe('Sidebar resize line', () => {
  it('tracks the drag and suppresses the hover line after release', () => {
    resizer.focus();
    resizer.dispatchEvent(pointerEvent('pointerdown', { button: 0, clientX: 300 }));

    expect(isResizing()).toBe(true);
    expect(resizer.classList.contains('is-keyboard-resizing')).toBe(false);

    window.dispatchEvent(pointerEvent('pointerup', { button: 0 }));

    expect(isResizing()).toBe(false);
    expect(isHoverSuppressed()).toBe(true);
    expect(document.activeElement).not.toBe(resizer);

    // A move that stays on the handle must not undo the post-drag suppression.
    resizer.dispatchEvent(pointerEvent('pointermove'));
    expect(isHoverSuppressed()).toBe(true);

    // Moving to another element clears it so the next hover can show the line.
    document.body.dispatchEvent(pointerEvent('pointermove'));
    expect(isHoverSuppressed()).toBe(false);
  });

  it('ignores a release-time pointer entry but allows a later hover entry', () => {
    resizer.focus();
    resizer.dispatchEvent(pointerEvent('pointerdown', { button: 0, clientX: 300 }));
    window.dispatchEvent(pointerEvent('pointerup', { button: 0 }));

    resizer.dispatchEvent(pointerEvent('pointerenter'));
    expect(isHoverSuppressed()).toBe(true);

    jest.advanceTimersByTime(301);
    resizer.dispatchEvent(pointerEvent('pointerenter'));
    expect(isHoverSuppressed()).toBe(false);
  });

  it('shows the line for keyboard resizing and removes it on blur', () => {
    resizer.focus();
    pressResizerKey('ArrowRight');

    expect(resizer.classList.contains('is-keyboard-resizing')).toBe(true);

    resizer.blur();
    expect(resizer.classList.contains('is-keyboard-resizing')).toBe(false);
  });

  it('keeps the line scoped to hover, drag, keyboard, and post-drag states', () => {
    expect(cssContent).toContain('.sidebar-resizer:hover::after');
    expect(cssContent).toContain('.sidebar-resizer.is-keyboard-resizing::after');
    expect(cssContent).toContain('body.is-resizing-sidebar .sidebar-resizer::after');
    expect(cssContent).toContain('body.sidebar-resize-settled .sidebar-resizer:hover::after');
  });
});

describe('Rail display-mode fallback', () => {
  let block = '';

  beforeAll(() => {
    const start = cssContent.indexOf('/* Rail fallback for every saved display mode');
    const end = cssContent.indexOf('/* --------------------------------------------------------------------------\n   Panel scale', start);
    block = start >= 0 ? cssContent.slice(start, end) : '';
  });

  it('lays out full-width tabs and bookmarks as one centred icon column in the collapsed sidebar', () => {
    expect(block).toMatch(/body\.sidebar-collapsed #sidebar \.panel-widget--tabs #tabs-container,\s*body\.sidebar-collapsed #sidebar \.panel-widget--bookmarks #bookmarks-container\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*align-items:\s*center[^}]*gap:\s*4px/s);
    expect(block).toMatch(/body\.sidebar-collapsed #sidebar \.panel-widget--tabs \.tab,\s*body\.sidebar-collapsed #sidebar \.panel-widget--bookmarks \.bookmark-item\s*\{[^}]*width:\s*32px[^}]*height:\s*32px[^}]*flex:\s*0 0 32px[^}]*margin:\s*0 auto[^}]*padding:\s*0\s*!important[^}]*gap:\s*0[^}]*justify-content:\s*center/s);
    expect(block).toMatch(/body\.sidebar-collapsed #sidebar \.tab-favicon,\s*body\.sidebar-collapsed #sidebar \.panel-widget--bookmarks \.bookmark-item \.tab-favicon\s*\{[^}]*width:\s*16px[^}]*height:\s*16px/s);
    expect(block).toMatch(/body\.sidebar-collapsed #sidebar \.panel-widget--bookmarks \.bookmark-folder-icon\s*\{[^}]*width:\s*16px[^}]*height:\s*16px[^}]*margin-right:\s*0/s);
    expect(block).toMatch(/body\.sidebar-collapsed #sidebar \.panel-widget--bookmarks \.bookmark-folder-group,\s*body\.sidebar-collapsed #sidebar \.panel-widget--bookmarks \.bookmark-children-wrapper,\s*body\.sidebar-collapsed #sidebar \.panel-widget--bookmarks \.bookmark-children\s*\{[^}]*display:\s*contents/s);
  });

  it('applies the same icon-only fallback in a compact extra vertical panel, regardless of saved display mode', () => {
    expect(block).toMatch(/\.chrome-panel--vertical\.panel-is-narrow \.panel-widget--tabs #tabs-container,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-widget--bookmarks #bookmarks-container\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*align-items:\s*center/s);
    expect(block).toMatch(/\.chrome-panel--vertical\.panel-is-narrow \.panel-widget--tabs \.tab,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-widget--bookmarks \.bookmark-item\s*\{[^}]*width:\s*32px[^}]*height:\s*32px[^}]*padding:\s*0\s*!important[^}]*gap:\s*0[^}]*justify-content:\s*center/s);
    expect(block).toMatch(/\.chrome-panel--vertical\.panel-is-narrow \.tab-favicon,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-widget--bookmarks \.bookmark-item \.tab-favicon\s*\{[^}]*width:\s*16px[^}]*height:\s*16px/s);
    expect(block).toMatch(/\.chrome-panel--vertical\.panel-is-narrow \.panel-widget--bookmarks \.bookmark-folder-icon\s*\{[^}]*width:\s*16px[^}]*height:\s*16px[^}]*margin-right:\s*0/s);
    expect(block).toMatch(/\.chrome-panel--vertical\.panel-is-narrow \.panel-widget--bookmarks \.bookmark-folder-group,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-widget--bookmarks \.bookmark-children-wrapper,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-widget--bookmarks \.bookmark-children\s*\{[^}]*display:\s*contents/s);
  });

  it('does not gate the rail fallback selectors on a saved display mode', () => {
    expect(block).not.toContain('data-display');
  });

  it('keeps a full-width bookmarks widget marked full while the collapsed rail falls back to icons', () => {
    const panelLayout = require('../../napture/renderer/panel-layout');
    setRendererSetting('panelLayout', JSON.stringify({
      version: 4,
      panels: [
        { id: 'panel-top', edge: 'top', thickness: 48, widgets: [
          { id: 'brand-menu-btn', type: 'brand', enabled: true },
          { id: 'address-container', type: 'urlbar', enabled: true }
        ] },
        { id: 'panel-sidebar', edge: 'left', thickness: 240, widgets: [
          { id: 'pinned', type: 'pinned', enabled: true, display: 'rows' },
          { id: 'bookmarks', type: 'bookmarks', enabled: true, display: 'full' },
          { id: 'tabs', type: 'tabs', enabled: true, display: 'full' }
        ] }
      ]
    }));
    setRendererSetting('sidebarCollapsed', true);
    const bookmarksWidget = document.querySelector('#sidebar .panel-widget--bookmarks');
    const tabsWidget = document.querySelector('#sidebar .panel-widget--tabs');
    const pinnedWidget = document.querySelector('#sidebar .panel-widget--pinned');
    expect(bookmarksWidget.dataset.display).toBe('full');
    expect(tabsWidget.dataset.display).toBe('full');
    expect(pinnedWidget.dataset.display).toBe('rows');
    expect(block).toContain('body.sidebar-collapsed #sidebar .panel-widget--bookmarks #bookmarks-container');
    expect(block).toContain('body.sidebar-collapsed #sidebar .panel-widget--tabs #tabs-container');
    setRendererSetting('sidebarCollapsed', false);
    panelLayout.reset();
  });
});

describe('Collapsed rail geometry', () => {
  it('places every rail widget in one centred 32px column in top and bottom hosts', () => {
    const match = cssContent.match(/body\.sidebar-collapsed #sidebar \.sidebar-top > \.panel-widget,\s*body\.sidebar-collapsed #sidebar \.sidebar-bottom > \.panel-widget:not\(\.panel-widget--active\):not\(\.panel-widget--separator\):not\(\.panel-widget--spacer\)\s*\{([^}]*)\}/);
    expect(match).not.toBeNull();
    expect(match[1]).toMatch(/width:\s*32px/);
    expect(match[1]).toMatch(/min-width:\s*32px/);
    expect(match[1]).toMatch(/max-width:\s*32px/);
    expect(match[1]).toMatch(/margin-left:\s*auto/);
    expect(match[1]).toMatch(/margin-right:\s*auto/);
    expect(match[1]).toMatch(/justify-content:\s*center/);
  });

  it('keeps rail widget buttons 32px with a 14px icon despite the saved panel scale', () => {
    const controls = cssContent.match(/body\.sidebar-collapsed #sidebar \.panel-widget \.nav-btn,\s*body\.sidebar-collapsed #sidebar \.panel-widget \.sidebar-action-btn,\s*body\.sidebar-collapsed #sidebar \.panel-widget \.win-btn\s*\{([^}]*)\}/);
    expect(controls).not.toBeNull();
    expect(controls[1]).toMatch(/width:\s*32px/);
    expect(controls[1]).toMatch(/height:\s*32px/);
    expect(controls[1]).toMatch(/padding:\s*0/);
    const icons = cssContent.match(/body\.sidebar-collapsed #sidebar \.panel-widget \.nav-btn svg,\s*body\.sidebar-collapsed #sidebar \.panel-widget \.sidebar-action-btn svg,\s*body\.sidebar-collapsed #sidebar \.panel-widget \.win-btn svg\s*\{([^}]*)\}/);
    expect(icons).not.toBeNull();
    expect(icons[1]).toMatch(/width:\s*14px/);
    expect(icons[1]).toMatch(/height:\s*14px/);
  });

  it('hides rail scrollbars and flexible-space spacers so they cannot shift the column', () => {
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar #tabs-container,\s*body\.sidebar-collapsed #sidebar #bookmarks-container,\s*body\.sidebar-collapsed #sidebar \.pinned-shortcuts\s*\{[^}]*scrollbar-width:\s*none/s);
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar #tabs-container::-webkit-scrollbar,[\s\S]*?body\.sidebar-collapsed #sidebar \.pinned-shortcuts::-webkit-scrollbar\s*\{[^}]*display:\s*none/s);
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar \.panel-widget-row--nav > \.panel-widget--spacer\s*\{[^}]*display:\s*none/s);
  });

  it('gives a compact extra vertical panel the same rail column and controls', () => {
    const box = cssContent.match(/\.chrome-panel--vertical\.panel-is-narrow \.panel-widgets,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-actions\.panel-widgets-host\s*\{([^}]*)\}/);
    expect(box).not.toBeNull();
    expect(box[1]).toMatch(/width:\s*auto/);
    expect(box[1]).toMatch(/align-self:\s*stretch/);
    expect(box[1]).toMatch(/margin-left:\s*-9px/);
    expect(box[1]).toMatch(/margin-right:\s*-9px/);
    expect(box[1]).toMatch(/padding-left:\s*0/);
    expect(box[1]).toMatch(/padding-right:\s*0/);
    const column = cssContent.match(/\.chrome-panel--vertical\.panel-is-narrow \.panel-widgets > \.panel-widget,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-widget-row > \.panel-widget,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-actions\.panel-widgets-host > \.panel-widget:not\(\.panel-widget--active\):not\(\.panel-widget--separator\):not\(\.panel-widget--spacer\)\s*\{([^}]*)\}/);
    expect(column).not.toBeNull();
    expect(column[1]).toMatch(/width:\s*32px/);
    expect(column[1]).toMatch(/margin-left:\s*auto/);
    expect(column[1]).toMatch(/justify-content:\s*center/);
    expect(cssContent).toMatch(/\.chrome-panel--vertical\.panel-is-narrow \.panel-widget-row\s*\{[^}]*justify-content:\s*center/s);
    expect(cssContent).toMatch(/\.chrome-panel--vertical\.panel-is-narrow \.panel-widget \.nav-btn,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-widget \.sidebar-action-btn,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-widget \.win-btn\s*\{[^}]*width:\s*32px[^}]*height:\s*32px/s);
    expect(cssContent).toMatch(/\.chrome-panel--vertical\.panel-is-narrow #tabs-container,\s*\.chrome-panel--vertical\.panel-is-narrow #bookmarks-container,\s*\.chrome-panel--vertical\.panel-is-narrow \.pinned-shortcuts\s*\{[^}]*scrollbar-width:\s*none/s);
  });

  it('renders the bottom action column inside the collapsed sidebar with the same width', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    document.body.classList.add('sidebar-collapsed');
    const sidebar = document.getElementById('sidebar');
    const top = sidebar.querySelector('.sidebar-top');
    const bottom = sidebar.querySelector('.sidebar-bottom');
    expect(top).not.toBeNull();
    expect(bottom).not.toBeNull();
    expect(bottom.contains(bottom.querySelector('.nav-btn'))).toBe(true);
    document.body.classList.remove('sidebar-collapsed');
  });

  it('removes the side borders and horizontal scroll range from rail lists', () => {
    // A transparent 1.5px side border shrinks the 32px rail column to 29px,
    // off-centring tiles and making the tab list scroll horizontally, which
    // enables the design-system right-edge gradient mask.
    const rail = cssContent.match(/body\.sidebar-collapsed #sidebar \.shortcuts-grid,\s*body\.sidebar-collapsed #sidebar #tabs-container,\s*body\.sidebar-collapsed #sidebar #bookmarks-container,\s*\.chrome-panel--vertical\.panel-is-narrow \.shortcuts-grid,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-widget--tabs #tabs-container,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-widget--bookmarks #bookmarks-container\s*\{([^}]*)\}/);
    expect(rail).not.toBeNull();
    expect(rail[1]).toMatch(/padding-top:\s*0/);
    expect(rail[1]).toMatch(/border-top:\s*none/);
    expect(rail[1]).toMatch(/border-left:\s*none/);
    expect(rail[1]).toMatch(/border-right:\s*none/);
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar \.shortcuts-grid,\s*\.chrome-panel--vertical\.panel-is-narrow \.shortcuts-grid\s*\{[^}]*justify-items:\s*center/s);
    expect(cssContent).toMatch(/\.chrome-panel--vertical \.panel-widget--tabs #tabs-container\s*\{[^}]*overflow-x:\s*hidden[^}]*overflow-y:\s*auto/s);
    expect(cssContent).toMatch(/\.chrome-panel--vertical \.panel-widget--tabs #tabs-container\.nb-scroll\s*\{[^}]*overflow-x:\s*hidden/s);
  });

  it('keeps bottom action buttons on the same inline column as the top entries', () => {
    expect(cssContent).toMatch(/body:not\(\.sidebar-collapsed\) #sidebar \.sidebar-bottom,\s*\.chrome-panel--vertical:not\(\.panel-is-narrow\) > \.panel-actions\s*\{[^}]*width:\s*100%[^}]*margin-left:\s*0[^}]*margin-right:\s*0[^}]*padding-left:\s*0[^}]*padding-right:\s*0[^}]*align-self:\s*stretch/s);
    expect(cssContent).toMatch(/body\.sidebar-collapsed #sidebar \.sidebar-bottom > \.panel-widget--active,\s*\.chrome-panel--vertical\.panel-is-narrow \.panel-actions\.panel-widgets-host > \.panel-widget--active\s*\{[^}]*align-self:\s*center[^}]*margin-left:\s*auto[^}]*margin-right:\s*auto/s);
  });

  it('centers the bottom action column on the rail tab column', () => {
    const railActions = cssContent.match(/body\.sidebar-collapsed \.sidebar-bottom\s*\{([^}]*)\}/);
    expect(railActions).not.toBeNull();
    expect(railActions[1]).toMatch(/flex-direction:\s*column/);
    expect(railActions[1]).toMatch(/flex-wrap:\s*nowrap/);
    expect(railActions[1]).toMatch(/align-content:\s*center/);
    expect(railActions[1]).toMatch(/align-items:\s*center/);
    expect(railActions[1]).toMatch(/width:\s*100%/);
    expect(cssContent).toMatch(/\.panel-actions\.panel-widgets-host\s*\{[^}]*flex-direction:\s*column[^}]*flex-wrap:\s*nowrap[^}]*align-content:\s*center[^}]*align-items:\s*center/s);
  });

  it('starts the first widget at the normal panel top padding in every vertical mode', () => {
    expect(cssContent).toMatch(/\.chrome-panel--vertical \.panel-widget--pinned \.shortcuts-grid,\s*\.chrome-panel--vertical \.panel-widget--tabs #tabs-container,\s*\.chrome-panel--vertical \.panel-widget--bookmarks #bookmarks-container\s*\{[^}]*padding-top:\s*0[^}]*border-top:\s*none/s);
    expect(cssContent).not.toMatch(/\.pinned-shortcuts\s*\{[^}]*padding-top:\s*8px/s);
  });
});

describe('Rail focus rings', () => {
  it('insets keyboard focus rings on collapsed and narrow rail entries so they are not clipped', () => {
    const match = cssContent.match(/body\.sidebar-collapsed #sidebar :is\(([^)]+)\):focus-visible,\s*\.chrome-panel--vertical\.panel-is-narrow :is\(([^)]+)\):focus-visible\s*\{([^}]*)\}/);
    expect(match).not.toBeNull();
    for (const selector of [match[1], match[2]]) {
      for (const entry of ['.tab', '.bookmark-item', '.shortcut-btn', '.nav-btn', '.sidebar-action-btn', '.tabs-empty', '.panel-link-btn', '.active-widget-icon']) {
        expect(selector).toContain(entry);
      }
    }
    expect(match[3]).toMatch(/outline:\s*2px solid var\(--nb-border-focus\)/);
    expect(match[3]).toMatch(/outline-offset:\s*-2px/);
  });

  it('keeps the rail focus rule after the global focus ring rule', () => {
    const designSystem = fs.readFileSync(path.join(REPO_ROOT, 'napture', 'styles', 'design-system.css'), 'utf8');
    expect(designSystem).toMatch(/:focus-visible\s*\{[^}]*outline-offset:\s*2px/s);
    expect(cssContent).toMatch(/\.chrome-panel--vertical\.panel-is-narrow :is\([^)]*\):focus-visible\s*\{[^}]*outline-offset:\s*-2px/s);
  });
});
