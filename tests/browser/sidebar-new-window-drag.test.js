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
  sidebar = document.getElementById('sidebar');
  sidebarTop = document.querySelector('.sidebar-top');
  // jsdom has no layout; the gesture decides outside/inside from this rect.
  sidebar.getBoundingClientRect = () => SIDEBAR_RECT;
});

beforeEach(() => {
  openNewWindow = jest.fn();
  window.naptureAPI.openNewWindow = openNewWindow;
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
