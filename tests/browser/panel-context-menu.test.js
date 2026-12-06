/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const { loadRendererFixture, sendTabContextMenuAction } = require('./helpers/renderer-fixture');

const CSS_PATH = path.join(__dirname, '..', '..', 'napture', 'newebx', 'chrome', 'userChrome.css');

describe('Panel blank-space context menu', () => {
  let panelLayout;
  let showTabContextMenu;

  beforeAll(() => {
    loadRendererFixture();
    panelLayout = require('../../napture/renderer/panel-layout');
  });

  beforeEach(() => {
    if (panelLayout.isEditing()) {
      sendTabContextMenuAction('customize-toolbar');
    }
    document.body.classList.remove('toolbar-customizing');
    const workspace = document.getElementById('toolbar-customizer-workspace');
    if (workspace) workspace.classList.add('hidden');

    showTabContextMenu = jest.fn();
    window.naptureAPI.showTabContextMenu = showTabContextMenu;
    window.naptureAPI.contextMenuAction = jest.fn();
  });

  function rightClick(target, x = 320, y = 180) {
    return target.dispatchEvent(new window.MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: x,
      clientY: y
    }));
  }

  it('opens the Napture menu from a blank extra panel', () => {
    const layout = panelLayout.getLayout();
    layout.panels.push({
      id: 'test-context-panel',
      name: 'Context panel',
      edge: 'right',
      thickness: 220,
      widgets: [{ id: 'test-context-link', type: 'link', name: 'Context', url: 'https://context.example' }]
    });
    panelLayout.render();

    const panel = document.getElementById('napture-panel-test-context-panel');
    const blank = panel.querySelector(':scope > .panel-widgets');
    expect(rightClick(blank, 520, 210)).toBe(false);

    expect(showTabContextMenu).toHaveBeenCalledTimes(1);
    const [items, point] = showTabContextMenu.mock.calls[0];
    expect(point).toEqual({ x: 520, y: 210 });
    expect(items.some((item) => item.label === 'New Tab')).toBe(true);
    const editLayout = items.find((item) => item.label === 'Edit Layout');
    expect(editLayout).toMatchObject({ action: 'napture-menu-edit-layout' });

    showTabContextMenu.mockClear();
    rightClick(panel.querySelector('[data-widget-id="test-context-link"]'));
    expect(showTabContextMenu).not.toHaveBeenCalled();

    panelLayout.getLayout().panels = panelLayout.getLayout().panels.filter((candidate) => candidate.id !== 'test-context-panel');
    panelLayout.render();
  });

  it('makes the top bar a native window-drag region', () => {
    const css = fs.readFileSync(CSS_PATH, 'utf8');
    expect(css).toMatch(/#header-bar\s*\{[^}]*-webkit-app-region:\s*drag/s);
    expect(css).toMatch(/#header-bar > \.panel-widgets\s*\{[^}]*-webkit-app-region:\s*drag/s);
    expect(css).toMatch(/\.panel-widget--spacer[\s\S]*?-webkit-app-region:\s*drag !important/s);
    // Side panels remain client areas so their blank-space menu still works.
    expect(css).toMatch(/\.chrome-panel--vertical\s*\{[^}]*-webkit-app-region:\s*no-drag/s);
  });

  it('does not let an empty tabs widget replace the Napture menu', () => {
    const layout = panelLayout.getLayout();
    const originalPanels = JSON.parse(JSON.stringify(layout.panels));
    layout.panels = [
      layout.panels.find((panel) => panel.id === 'panel-top'),
      {
        id: 'test-context-tabs-panel',
        name: 'Tabs panel',
        edge: 'right',
        thickness: 220,
        widgets: [{ id: 'test-context-tabs', type: 'tabs', enabled: true }]
      }
    ].filter(Boolean);
    panelLayout.render();

    const panel = document.getElementById('napture-panel-test-context-tabs-panel');
    const tabs = panel.querySelector('.tabs-section');
    expect(tabs).not.toBeNull();
    rightClick(tabs, 300, 260);

    expect(showTabContextMenu).toHaveBeenCalledTimes(1);
    const [items, point] = showTabContextMenu.mock.calls[0];
    expect(point).toEqual({ x: 300, y: 260 });
    expect(items.some((item) => item.label === 'Edit Layout')).toBe(true);
    expect(items.map((item) => item.action)).not.toContain('new-tab');

    layout.panels = originalPanels;
    panelLayout.render();
  });

  it('starts panel editing from the Napture Edit Layout action', () => {
    const layout = panelLayout.getLayout();
    layout.panels.push({
      id: 'test-edit-layout-panel',
      name: 'Edit layout panel',
      edge: 'right',
      thickness: 220,
      widgets: [{ id: 'test-edit-layout-link', type: 'link', name: 'Edit', url: 'https://edit.example' }]
    });
    panelLayout.render();

    const panel = document.getElementById('napture-panel-test-edit-layout-panel');
    rightClick(panel.querySelector(':scope > .panel-widgets'));
    const [items] = showTabContextMenu.mock.calls[0];
    const editLayout = items.find((item) => item.label === 'Edit Layout');
    expect(editLayout).toBeTruthy();

    sendTabContextMenuAction(editLayout.action);

    expect(document.body.classList.contains('toolbar-customizing')).toBe(true);
    expect(panelLayout.isEditing()).toBe(true);
    expect(document.getElementById('toolbar-customizer-workspace').classList.contains('hidden')).toBe(false);

    sendTabContextMenuAction('customize-toolbar');
    expect(document.body.classList.contains('toolbar-customizing')).toBe(false);
    expect(panelLayout.isEditing()).toBe(false);

    panelLayout.getLayout().panels = panelLayout.getLayout().panels.filter((candidate) => candidate.id !== 'test-edit-layout-panel');
    panelLayout.render();
  });
});
