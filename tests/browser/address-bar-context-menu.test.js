/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const { loadRendererFixture, sendContextMenuClosed } = require('./helpers/renderer-fixture');

describe('address bar right-click menu', () => {
  let showContextMenu;

  beforeAll(() => {
    jest.useFakeTimers();
    loadRendererFixture();
    showContextMenu = jest.fn();
    window.naptureAPI.showTabContextMenu = showContextMenu;
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    showContextMenu.mockClear();
  });

  it('opens the native edit menu for the address bar instead of the toolbar menu', () => {
    const display = document.getElementById('address-display');
    const input = document.getElementById('address-input');
    input.classList.add('hidden');
    display.classList.remove('hidden');

    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 400,
      clientY: 40
    });
    display.dispatchEvent(event);

    // Not preventDefault'd: the main process turns the event into the
    // cut/copy/paste menu. The toolbar menu must not take over the click.
    expect(event.defaultPrevented).toBe(false);
    expect(showContextMenu).not.toHaveBeenCalled();
    // The editable input is focused so those edit roles have a target.
    expect(input.classList.contains('hidden')).toBe(false);
    expect(document.activeElement).toBe(input);

    // The menu overlay takes focus when a row is clicked; that must not hide
    // the address bar out from under the pending copy/paste action.
    window.dispatchEvent(new Event('blur'));
    expect(input.classList.contains('hidden')).toBe(false);

    sendContextMenuClosed();
    expect(input.classList.contains('hidden')).toBe(false);

    // Once the menu is gone the address bar goes back to normal blur handling.
    window.dispatchEvent(new Event('blur'));
    expect(input.classList.contains('hidden')).toBe(true);
  });

  it('wires the context-menu handler on windows created by createBrowserWindow', () => {
    const mainJsContent = fs.readFileSync(path.join(__dirname, '../../napture/main.js'), 'utf8');
    const start = mainJsContent.indexOf('function createBrowserWindow');
    expect(start).toBeGreaterThan(-1);
    const end = mainJsContent.indexOf('\nfunction resizeActiveView', start);
    expect(end).toBeGreaterThan(start);
    const body = mainJsContent.slice(start, end);

    expect(body).toContain("win.webContents.on('context-menu', (e, params) => handleContextMenu(e, params, win.webContents));");
  });
});
