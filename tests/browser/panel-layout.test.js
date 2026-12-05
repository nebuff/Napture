/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const { loadRendererFixture, sendTabContextMenuAction } = require('./helpers/renderer-fixture');

const CHROME_CSS = fs.readFileSync(
  path.join(__dirname, '..', '..', 'napture', 'newebx', 'chrome', 'userChrome.css'),
  'utf8'
);

describe('KDE-style panel and widget chrome', () => {
  let panelLayout;

  beforeAll(() => {
    loadRendererFixture();
    panelLayout = require('../../napture/renderer/panel-layout');
  });

  it('renders the default top and sidebar panels with address and tabs widgets', () => {
    const layout = panelLayout.getLayout();
    expect(layout.panels.map((panel) => panel.id)).toEqual(['panel-top', 'panel-sidebar']);

    expect(document.querySelector('#panel-dock-top #header-bar')).not.toBeNull();
    expect(document.querySelector('#panel-dock-left #sidebar')).not.toBeNull();
    expect(document.querySelector('#header-bar [data-widget-id="address-container"] #address-container')).not.toBeNull();
    expect(document.querySelector('#sidebar [data-widget-id="tabs"] .tabs-section')).not.toBeNull();
    expect(document.querySelector('#sidebar [data-widget-id="bookmarks"] .bookmarks-section')).not.toBeNull();

    // The two mandatory widgets have no remove affordance.
    expect(panelLayout.isRequiredWidget('brand-menu-btn')).toBe(true);
    expect(panelLayout.isRequiredWidget('address-container')).toBe(true);
    expect(document.querySelector('[data-widget-id="address-container"] .panel-widget-remove')).toBeNull();
  });

  it('uses empty horizontal spacers as window drag handles outside layout editing', () => {
    expect(CHROME_CSS).toMatch(/#header-bar > \.panel-widgets > \.panel-widget--spacer,[\s\S]*?\{\s*-webkit-app-region:\s*drag !important;/);
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode #header-bar > \.panel-widgets > \.panel-widget--spacer,[\s\S]*?\{\s*-webkit-app-region:\s*no-drag !important;/);
  });

  it('scopes collapsed-rail tab styling to the sidebar so moved tabs keep their labels', () => {
    expect(CHROME_CSS).toContain('body.sidebar-collapsed #sidebar .tab-title');
    expect(CHROME_CSS).toContain('body.sidebar-collapsed #sidebar #tabs-container .tab .tab-close');
    expect(CHROME_CSS).not.toMatch(/body\.sidebar-collapsed \.tab-title\s*\{/);
  });

  it('opens the panel editor from the native toolbar action', () => {
    sendTabContextMenuAction('customize-toolbar');

    expect(document.body.classList.contains('toolbar-customizing')).toBe(true);
    expect(document.body.classList.contains('panel-edit-mode')).toBe(true);
    expect(document.getElementById('toolbar-customizer-workspace').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('panel-widget-sheet')).not.toBeNull();
  });

  it('adds an extra panel and a custom link widget, then docks the panel on another edge', () => {
    document.getElementById('btn-panel-add-panel').click();
    expect(document.getElementById('panel-add-panel-menu').classList.contains('hidden')).toBe(false);
    document.querySelector('#panel-add-panel-menu [data-add-edge="right"]').click();

    let layout = panelLayout.getLayout();
    expect(layout.panels).toHaveLength(3);
    const extra = layout.panels[2];
    expect(extra.edge).toBe('right');
    expect(document.getElementById('napture-panel-' + extra.id).parentElement.id).toBe('panel-dock-right');

    document.querySelector('#customizer-palette-grid [data-catalog-id="template-link"]').click();
    expect(document.getElementById('panel-link-overlay').classList.contains('hidden')).toBe(false);
    document.getElementById('panel-link-title').value = 'Example';
    document.getElementById('panel-link-url').value = 'example.com';
    document.getElementById('panel-link-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    layout = panelLayout.getLayout();
    const linkWidget = layout.panels[2].widgets.find((widget) => widget.type === 'link');
    expect(linkWidget).toMatchObject({ name: 'Example', url: 'https://example.com' });
    expect(document.querySelector('#napture-panel-' + extra.id + ' .panel-link-btn')).not.toBeNull();

    // Move the selected (extra) panel from the right edge to the bottom edge.
    document.querySelector('#panel-edge-switch [data-panel-edge="bottom"]').click();
    layout = panelLayout.getLayout();
    const moved = layout.panels.find((panel) => panel.id === extra.id);
    expect(moved.edge).toBe('bottom');
    expect(document.getElementById('napture-panel-' + extra.id).parentElement.id).toBe('panel-dock-bottom');

    // The move/CRUD operations are persisted for the next launch.
    const saved = JSON.parse(localStorage.getItem('napture-panel-layout'));
    expect(saved.panels.some((panel) => panel.id === extra.id && panel.edge === 'bottom')).toBe(true);

    // Deleting the extra panel folds its widgets back into a remaining panel.
    document.getElementById('btn-panel-delete').click();
    layout = panelLayout.getLayout();
    expect(layout.panels.some((panel) => panel.id === extra.id)).toBe(false);
    expect(layout.panels.some((panel) => panel.widgets.some((widget) => widget.type === 'link'))).toBe(true);
  });

  it('moves a widget between panels with drag and drop', () => {
    // Reset first so this test starts from the known default layout.
    document.getElementById('btn-customizer-restore-defaults').click();
    const source = document.querySelector('#header-bar [data-widget-id="bookmarks-btn"]');
    const target = document.querySelector('#sidebar [data-widget-id="pinned"]');
    expect(source).not.toBeNull();
    expect(target).not.toBeNull();

    source.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    target.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 1 }));
    target.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: 1 }));

    const layout = panelLayout.getLayout();
    expect(layout.panels[0].widgets.some((widget) => widget.id === 'bookmarks-btn')).toBe(false);
    expect(layout.panels[1].widgets.some((widget) => widget.id === 'bookmarks-btn')).toBe(true);
    expect(document.querySelector('#sidebar [data-widget-id="bookmarks-btn"]')).not.toBeNull();
  });

  it('renders sidebar actions in one bottom row instead of a centered list', () => {
    document.getElementById('btn-customizer-restore-defaults').click();

    expect(document.querySelector('#sidebar .sidebar-top [data-widget-id="newtab-btn"]')).toBeNull();
    expect(document.querySelector('#sidebar .sidebar-bottom-container .sidebar-bottom [data-widget-id="newtab-btn"]')).not.toBeNull();
    expect(document.querySelectorAll('#sidebar .sidebar-bottom .panel-widget').length).toBeGreaterThan(0);

    // The divider above the old action row was pure CSS: no widget could move
    // or remove it. Actions and dividers are widgets now.
    expect(CHROME_CSS).not.toContain('.sidebar-bottom-container::before');
    expect(CHROME_CSS).toMatch(/\.sidebar-bottom\.panel-widgets-host\s*\{[^}]*flex-direction:\s*row/s);
  });

  it('top-aligns tab lists instead of centering them in a stretched slot', () => {
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--tabs\s*\{[^}]*flex:\s*0 0 auto/s);
    expect(CHROME_CSS).toMatch(/#sidebar \.sidebar-top > \.panel-widget--tabs[\s\S]*?justify-content:\s*flex-start/s);
  });

  it('lets the address bar be resized from a drag handle in the editor', () => {
    const wrapper = document.querySelector('#header-bar [data-widget-id="address-container"]');
    const handle = wrapper.querySelector('.panel-widget-width-resizer');
    expect(handle).not.toBeNull();
    expect(CHROME_CSS).toContain('.panel-widget-width-resizer');

    handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 400 }));
    window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 520 }));
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 520 }));

    let address = panelLayout.getLayout().panels[0].widgets.find((widget) => widget.id === 'address-container');
    expect(address.width).toBe(360);
    expect(wrapper.style.flex).toBe('0 1 360px');

    handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    address = panelLayout.getLayout().panels[0].widgets.find((widget) => widget.id === 'address-container');
    expect(address.width).toBeUndefined();
  });

  it('greys out widgets that are already placed and drops the explainer copy', () => {
    document.getElementById('btn-panel-add-widget').click();
    const brandCard = document.querySelector('#customizer-palette-grid [data-catalog-id="brand-menu-btn"]');
    expect(brandCard).not.toBeNull();
    expect(brandCard.disabled).toBe(true);
    expect(brandCard.classList.contains('is-placed')).toBe(true);
    expect(brandCard.querySelector('.panel-palette-badge').textContent).toBe('Top');

    const sheet = document.getElementById('panel-widget-sheet');
    expect(sheet.querySelector('.panel-sheet-footer')).toBeNull();
    expect(sheet.textContent).not.toContain('Panels can sit on every edge');
    expect(sheet.textContent).not.toContain('Click to place');
    expect(document.getElementById('panel-editor-selection')).toBeNull();
  });

  it('styles the editor surface like the native Napture menu, without glass or shadow', () => {
    expect(CHROME_CSS).toMatch(/\.panel-editor-bar\s*\{[^}]*background:\s*var\(--nb-popup-bg/s);
    expect(CHROME_CSS).toMatch(/\.panel-editor-bar\s*\{[^}]*box-shadow:\s*none/s);
    expect(CHROME_CSS).not.toMatch(/\.panel-editor-bar\s*\{[^}]*backdrop-filter:\s*blur/s);
    expect(CHROME_CSS).toMatch(/\.panel-sheet\s*\{[^}]*box-shadow:\s*none/s);
  });

  it('resets to defaults and closes the editor', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    expect(panelLayout.getLayout().panels).toHaveLength(2);

    document.getElementById('btn-customizer-done').click();
    expect(document.body.classList.contains('toolbar-customizing')).toBe(false);
    expect(document.body.classList.contains('panel-edit-mode')).toBe(false);
    expect(document.getElementById('toolbar-customizer-workspace').classList.contains('hidden')).toBe(true);
  });
});
