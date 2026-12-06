/**
 * @jest-environment jsdom
 *
 * Dragging from an empty part of the sidebar and releasing outside it opens a
 * new window on the new tab screen. Uses the real renderer controller and the
 * app's actual index.html markup.
 */
const fs = require('fs');
const path = require('path');
const { loadRendererFixture } = require('./helpers/renderer-fixture');
const { readMainSource } = require('./helpers/main-source');

const REPO_ROOT = path.join(__dirname, '..', '..');
const SIDEBAR_RECT = { left: 0, top: 0, right: 240, bottom: 800, width: 240, height: 800 };

let sidebar;
let sidebarTop;
let openNewWindow;
let panelLayout;

function dragEvent(type, { x = 0, y = 0, dropEffect = 'move' } = {}) {
  const dataTransfer = {
    dropEffect,
    effectAllowed: '',
    setDragImage: jest.fn(),
    setData: jest.fn(),
    getData: () => ''
  };
  const event = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y
  });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  return event;
}

function pressElement(el, x = 120, y = 400) {
  el.dispatchEvent(new window.MouseEvent('mousedown', {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: x,
    clientY: y
  }));
}

beforeAll(() => {
  loadRendererFixture();
  panelLayout = require('../../napture/renderer/panel-layout');
  sidebar = document.getElementById('sidebar');
  sidebarTop = document.querySelector('.sidebar-top');
  // jsdom has no layout; the gesture decides outside/inside from this rect.
  sidebar.getBoundingClientRect = () => SIDEBAR_RECT;
});

function addSidePanel() {
  const layout = panelLayout.getLayout();
  layout.panels.push({
    id: 'test-side-drag-panel',
    name: 'Side drag panel',
    edge: 'left',
    thickness: 220,
    widgets: [{ id: 'test-side-drag-link', type: 'link', name: 'Drag', url: 'https://drag.example' }]
  });
  panelLayout.render();
  const panel = document.getElementById('napture-panel-test-side-drag-panel');
  panel.getBoundingClientRect = () => ({ left: 0, top: 40, right: 220, bottom: 800, width: 220, height: 760 });
  return { panel, host: panel.querySelector(':scope > .panel-widgets') };
}

// Adds a visible top panel before the address bar, so the address bar is no
// longer the titlebar and keeps the panel gestures.
function addTopPanel() {
  const layout = panelLayout.getLayout();
  layout.panels.unshift({
    id: 'test-top-drag-panel',
    name: 'Top drag panel',
    edge: 'top',
    thickness: 44,
    widgets: [{ id: 'test-top-spacer', type: 'spacer', name: 'Space' }]
  });
  panelLayout.render();
  const panel = document.getElementById('napture-panel-test-top-drag-panel');
  panel.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1200, bottom: 44, width: 1200, height: 44 });
  return { panel, host: panel.querySelector(':scope > .panel-widgets') };
}

afterEach(() => {
  const layout = panelLayout.getLayout();
  const before = layout.panels.length;
  layout.panels = layout.panels.filter((panel) => !String(panel.id).startsWith('test-'));
  if (layout.panels.length !== before) panelLayout.render();
});

beforeEach(() => {
  openNewWindow = jest.fn();
  window.naptureAPI.openNewWindow = openNewWindow;
  window.tabs = [];
  window.activeTabId = null;
  sidebarTop.draggable = false;
  document.body.classList.remove('is-dragging-sidebar-window');
  document.getElementById('drag-ghost').classList.add('hidden');
});

describe('Sidebar drag to new window', () => {
  it('opens a new window when an empty-sidebar drag is released outside the sidebar', () => {
    pressElement(sidebarTop);
    expect(sidebarTop.draggable).toBe(true);

    sidebarTop.dispatchEvent(dragEvent('dragstart', { x: 120, y: 400 }));
    expect(document.body.classList.contains('is-dragging-sidebar-window')).toBe(true);

    sidebarTop.dispatchEvent(dragEvent('dragend', { x: 500, y: 400 }));

    expect(openNewWindow).toHaveBeenCalledTimes(1);
    expect(sidebarTop.draggable).toBe(false);
    expect(document.body.classList.contains('is-dragging-sidebar-window')).toBe(false);
  });

  it('opens a new window when the drag is released outside the window', () => {
    pressElement(sidebarTop);
    sidebarTop.dispatchEvent(dragEvent('dragstart', { x: 120, y: 400 }));
    sidebarTop.dispatchEvent(dragEvent('dragend', { x: -40, y: 400 }));

    expect(openNewWindow).toHaveBeenCalledTimes(1);
  });

  it('does not open a window when the drag is released inside the sidebar', () => {
    pressElement(sidebarTop);
    sidebarTop.dispatchEvent(dragEvent('dragstart', { x: 120, y: 400 }));
    sidebarTop.dispatchEvent(dragEvent('dragend', { x: 100, y: 300 }));

    expect(openNewWindow).not.toHaveBeenCalled();
  });

  it('arms on empty space below the tabs but not on a tab or a control', () => {
    const tabsContainer = document.getElementById('tabs-container');
    const tab = document.createElement('div');
    tab.className = 'tab';
    tab.draggable = true;
    tabsContainer.appendChild(tab);

    pressElement(tab);
    expect(sidebarTop.draggable).toBe(false);
    tab.dispatchEvent(dragEvent('dragstart', { x: 120, y: 200 }));
    tab.dispatchEvent(dragEvent('dragend', { x: 500, y: 200 }));
    expect(openNewWindow).not.toHaveBeenCalled();

    const button = document.createElement('button');
    sidebarTop.appendChild(button);
    pressElement(button);
    expect(sidebarTop.draggable).toBe(false);

    tab.remove();
    button.remove();
  });

  it('does not react to a press that never becomes a drag', () => {
    pressElement(sidebarTop);
    expect(sidebarTop.draggable).toBe(true);

    document.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, button: 0 }));

    expect(sidebarTop.draggable).toBe(false);
    expect(openNewWindow).not.toHaveBeenCalled();
  });

  it('does not open a window when the drag is canceled with Escape', () => {
    pressElement(sidebarTop);
    sidebarTop.dispatchEvent(dragEvent('dragstart', { x: 120, y: 400 }));
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    sidebarTop.dispatchEvent(dragEvent('dragend', { x: 500, y: 400 }));

    expect(openNewWindow).not.toHaveBeenCalled();
  });

  it('opens a new window when an added sidebar panel is dragged out', () => {
    const { host } = addSidePanel();
    expect(host).not.toBeNull();

    pressElement(host, 80, 300);
    expect(host.draggable).toBe(true);

    host.dispatchEvent(dragEvent('dragstart', { x: 80, y: 300 }));
    expect(document.body.classList.contains('is-dragging-sidebar-window')).toBe(true);

    host.dispatchEvent(dragEvent('dragend', { x: 600, y: 300 }));

    expect(openNewWindow).toHaveBeenCalledTimes(1);
    expect(host.draggable).toBe(false);
  });

  it('keeps the drag inside an added sidebar from opening a window', () => {
    const { host } = addSidePanel();
    pressElement(host, 80, 300);
    host.dispatchEvent(dragEvent('dragstart', { x: 80, y: 300 }));
    host.dispatchEvent(dragEvent('dragend', { x: 120, y: 300 }));

    expect(openNewWindow).not.toHaveBeenCalled();
    expect(host.draggable).toBe(false);
  });

  it('does not arm a new-window drag from the titlebar panel', () => {
    const { panel, host } = addTopPanel();
    expect(panel.classList.contains('panel-window-drag')).toBe(true);

    pressElement(host, 600, 20);
    expect(host.draggable).toBe(false);
    host.dispatchEvent(dragEvent('dragstart', { x: 600, y: 20 }));
    host.dispatchEvent(dragEvent('dragend', { x: 900, y: 400 }));

    expect(openNewWindow).not.toHaveBeenCalled();
    expect(document.body.classList.contains('is-dragging-sidebar-window')).toBe(false);
  });

  it('opens a new window when a lower top panel is dragged out', () => {
    const { panel } = addTopPanel();
    const topBar = document.querySelector('#header-bar > .panel-widgets');
    expect(panel.classList.contains('panel-window-drag')).toBe(true);
    expect(document.getElementById('header-bar').classList.contains('panel-window-drag')).toBe(false);

    pressElement(topBar, 300, 20);
    expect(topBar.draggable).toBe(true);
    topBar.dispatchEvent(dragEvent('dragstart', { x: 300, y: 20 }));
    expect(document.body.classList.contains('is-dragging-sidebar-window')).toBe(true);
    topBar.dispatchEvent(dragEvent('dragend', { x: 600, y: 300 }));

    expect(openNewWindow).toHaveBeenCalledTimes(1);
    expect(topBar.draggable).toBe(false);
  });
});

describe('Panel double-click gestures', () => {
  function dblclick(target, options = {}) {
    target.dispatchEvent(new window.MouseEvent('dblclick', {
      bubbles: true,
      cancelable: true,
      button: 0,
      ...options
    }));
  }

  it('opens a new tab on a non-titlebar panel', () => {
    addTopPanel();
    window.tabs = [];
    window.activeTabId = null;
    const createTabMock = jest.fn();
    window.naptureAPI.createTab = createTabMock;

    dblclick(document.querySelector('#header-bar > .panel-widgets'));

    expect(createTabMock).toHaveBeenCalledTimes(1);
    expect(createTabMock.mock.calls[0][1]).toBe('napture://welcome');
    expect(window.tabs.length).toBe(1);
    expect(window.tabs[0].url).toBe('napture://welcome');
  });

  it('replaces the active tab on Shift + double click', () => {
    addTopPanel();
    window.tabs = [{ id: 'tab-replace', url: 'https://example.com', title: 'Example' }];
    window.activeTabId = 'tab-replace';
    const createTabMock = jest.fn();
    const navigateMock = jest.fn();
    window.naptureAPI.createTab = createTabMock;
    window.naptureAPI.navigate = navigateMock;

    dblclick(document.querySelector('#header-bar > .panel-widgets'), { shiftKey: true });

    expect(createTabMock).not.toHaveBeenCalled();
    expect(navigateMock).toHaveBeenCalledWith('napture://welcome');
    expect(window.tabs.length).toBe(1);
    expect(window.tabs[0].url).toBe('napture://welcome');
  });

  it('leaves double clicks on the titlebar panel to window dragging', () => {
    addTopPanel();
    window.tabs = [];
    window.activeTabId = null;
    const createTabMock = jest.fn();
    window.naptureAPI.createTab = createTabMock;

    const titlebar = document.querySelector('#panel-dock-top > .chrome-panel.panel-window-drag');
    dblclick(titlebar.querySelector(':scope > .panel-widgets'));

    expect(createTabMock).not.toHaveBeenCalled();
    expect(window.tabs.length).toBe(0);
  });
});

describe('New window IPC wiring', () => {
  const mainJs = readMainSource();
  const preloadJs = fs.readFileSync(path.join(REPO_ROOT, 'napture', 'preload.js'), 'utf8');

  it('exposes openNewWindow through the chrome preload bridge', () => {
    expect(preloadJs).toMatch(/openNewWindow:\s*\(\)\s*=>\s*ipcRenderer\.send\('open-new-window'\)/);
  });

  it('creates a detached window so it starts on the new tab screen', () => {
    expect(mainJs).toMatch(
      /ipcMain\.on\('open-new-window',\s*\(\)\s*=>\s*\{\s*createBrowserWindow\(\{\s*isDetached:\s*true\s*\}\);\s*\}\);/
    );
  });
});
