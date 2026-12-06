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

  it('stacks panels on the same edge and reorders them above or below', () => {
    panelLayout.enterEditMode();
    const addPanel = (edge) => {
      document.getElementById('btn-panel-add-panel').click();
      document.querySelector('#panel-add-panel-menu [data-add-edge="' + edge + '"]').click();
    };

    addPanel('top');
    const first = panelLayout.getLayout().panels[panelLayout.getLayout().panels.length - 1];
    addPanel('top');
    const second = panelLayout.getLayout().panels[panelLayout.getLayout().panels.length - 1];

    const topOrder = () => panelLayout.getLayout().panels.filter((panel) => panel.edge === 'top').map((panel) => panel.id);
    const dockOrder = () => Array.from(document.querySelectorAll('#panel-dock-top > .chrome-panel')).map((el) => el.dataset.panelId);

    expect(topOrder()).toEqual(['panel-top', first.id, second.id]);
    expect(dockOrder()).toEqual(['panel-top', first.id, second.id]);

    // The newly added panel is selected; move it above its neighbour.
    document.querySelector('#panel-order-switch [data-panel-order="up"]').click();
    expect(topOrder()).toEqual(['panel-top', second.id, first.id]);
    expect(dockOrder()).toEqual(['panel-top', second.id, first.id]);

    document.querySelector('#panel-order-switch [data-panel-order="down"]').click();
    expect(topOrder()).toEqual(['panel-top', first.id, second.id]);

    expect(CHROME_CSS).toMatch(/#panel-dock-top,\s*#panel-dock-bottom\s*\{[^}]*flex-direction:\s*column/s);
    expect(CHROME_CSS).toMatch(/#panel-dock-left,\s*#panel-dock-right\s*\{[^}]*flex-direction:\s*row/s);

    // Remove the empty extras so later tests start from the core layout.
    document.getElementById('btn-customizer-restore-defaults').click();
    expect(panelLayout.getLayout().panels).toHaveLength(2);
  });

  it('moves a widget between panels with drag and drop', () => {
    // Reset first so this test starts from the known default layout.
    document.getElementById('btn-customizer-restore-defaults').click();
    const source = document.querySelector('#header-bar [data-widget-id="downloads-btn"]');
    const target = document.querySelector('#sidebar [data-widget-id="pinned"]');
    expect(source).not.toBeNull();
    expect(target).not.toBeNull();

    source.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    target.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 1 }));
    target.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: 1 }));

    const layout = panelLayout.getLayout();
    expect(layout.panels[0].widgets.some((widget) => widget.id === 'downloads-btn')).toBe(false);
    expect(layout.panels[1].widgets.some((widget) => widget.id === 'downloads-btn')).toBe(true);
    expect(document.querySelector('#sidebar [data-widget-id="downloads-btn"]')).not.toBeNull();
  });

  it('keeps the bookmarks section mounted when its widget moves to another panel', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const source = document.querySelector('#sidebar [data-widget-id="bookmarks"]');
    const target = document.querySelector('#header-bar [data-widget-id="address-container"]');
    expect(source).not.toBeNull();
    expect(target).not.toBeNull();

    source.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    target.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 1, clientY: 1 }));
    target.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 1, clientY: 1 }));

    expect(document.querySelector('#sidebar [data-widget-id="bookmarks"]')).toBeNull();
    const moved = document.querySelector('#header-bar [data-widget-id="bookmarks"]');
    expect(moved).not.toBeNull();
    expect(moved.querySelector('.bookmarks-section')).not.toBeNull();
    expect(moved.querySelector('#bookmarks-container')).not.toBeNull();

    document.getElementById('btn-customizer-restore-defaults').click();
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

  it('makes tabs the flexible filler and top-aligns the tab list', () => {
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--tabs\s*\{[^}]*flex:\s*1 1 auto/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--tabs #tabs-container\s*\{[^}]*flex:\s*1 1 auto/s);
    expect(CHROME_CSS).toMatch(/#sidebar \.sidebar-top > \.panel-widget--tabs[\s\S]*?justify-content:\s*flex-start/s);
  });

  it('hides empty bookmarks only while no drag is in progress', () => {
    const hideRule = CHROME_CSS.match(/body:not\(\.panel-edit-mode\)[^{]+\{\s*display:\s*none !important;/s);
    expect(hideRule).not.toBeNull();
    expect(hideRule[0]).toContain('.panel-widget--pinned');
    expect(hideRule[0]).toContain('.panel-widget--bookmarks');
    // The selector must release the hidden widget as soon as a drag starts.
    expect(hideRule[0]).toContain(':not(.dragging-tab)');
    expect(hideRule[0]).toContain(':not(.dragging-pinned-site)');
    // The layout editor still has to expose the empty widget as a slot.
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.panel-widget--bookmarks \.bookmarks-section\.is-empty\s*\{[^}]*display:\s*flex/s);
  });

  it('uses tabs as the sidebar spacer and drops the separate bookmarks button', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const layout = panelLayout.getLayout();
    const topWidgets = layout.panels[0].widgets;
    const sidebarWidgets = layout.panels[1].widgets;

    expect(topWidgets.some((widget) => widget.id === 'bookmarks-btn')).toBe(false);
    expect(document.getElementById('bookmarks-btn')).toBeNull();

    const types = sidebarWidgets.map((widget) => widget.type);
    const tabsIndex = types.indexOf('tabs');
    expect(tabsIndex).toBeGreaterThan(-1);
    expect(types).not.toContain('spacer');
    expect(types).toContain('separator');

    // Every widget after tabs is pushed into the real bottom row.
    const bottomIds = Array.from(document.querySelectorAll('#sidebar .sidebar-bottom .panel-widget'))
      .map((widget) => widget.dataset.widgetId);
    expect(bottomIds).toEqual(sidebarWidgets.slice(tabsIndex + 1).map((widget) => widget.id));
    expect(bottomIds).toContain('newtab-btn');

    document.getElementById('btn-panel-add-widget').click();
    expect(document.querySelector('#customizer-palette-grid [data-catalog-id="bookmarks-btn"]')).toBeNull();
    document.getElementById('btn-panel-widget-sheet-close').click();
  });

  it('wraps the action row and hides empty pins and bookmarks until a drag', () => {
    expect(CHROME_CSS).toMatch(/\.sidebar-bottom\.panel-widgets-host\s*\{[^}]*flex-wrap:\s*wrap/s);
    expect(CHROME_CSS).toMatch(/\.sidebar-bottom\.panel-widgets-host\s*\{[^}]*align-content:\s*flex-end/s);
    expect(CHROME_CSS).toMatch(/\.panel-widget--pinned:has\(\.pinned-shortcuts\.is-empty:not\(\.is-dragging\)\)/);
    // Empty bookmarks take no room, but the existing drag rules reveal the
    // section as a drop target while a tab or pinned site is dragged.
    expect(CHROME_CSS).toMatch(/\.panel-widget--bookmarks:has\(\.bookmarks-section\.is-empty\)\s*\{[^}]*display:\s*none/s);
    expect(CHROME_CSS).not.toMatch(/\.bookmarks-empty-hint/);
    expect(CHROME_CSS).toMatch(/body\.dragging-tab \.bookmarks-section\.is-empty/);
    expect(CHROME_CSS).toMatch(/\.panel-widget--separator:has\(\+ \.panel-widget--bookmarks:has\(\.bookmarks-section\.is-empty\)\)/);
    expect(CHROME_CSS).toMatch(/\.panel-widget--separator:has\(\+ \.panel-widget--pinned:has\(\.pinned-shortcuts\.is-empty/);
  });

  it('stretches sidebar widget content to the panel width', () => {
    const widthRule = CHROME_CSS.match(/\.chrome-panel--vertical \.panel-widget--pinned \.pinned-shortcuts,[\s\S]*?\{\s*width:\s*100%/);
    expect(widthRule).not.toBeNull();
    expect(widthRule[0]).toContain('.panel-widget--bookmarks .bookmarks-section');
    expect(widthRule[0]).toContain('.panel-widget--tabs .tabs-section');
  });

  it('keeps bookmark and tab labels in vertical panels, icons in horizontal ones', () => {
    expect(CHROME_CSS).not.toMatch(/\.chrome-panel--vertical \.panel-widget--bookmarks \.bookmark-item\s*\{[^}]*width:\s*32px/s);
    expect(CHROME_CSS).not.toMatch(/\.chrome-panel--vertical \.panel-widget--bookmarks \.bookmark-item \.tab-title\s*\{[^}]*display:\s*none/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks\s*\{[^}]*flex:\s*0 1 auto/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks \.bookmark-item\s*\{[^}]*width:\s*32px/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks \.bookmark-item \.tab-title\s*\{[^}]*display:\s*none/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks \.bookmark-folder-group\s*\{[^}]*flex-direction:\s*row/s);
    // Tabs keep their labels in every orientation.
    expect(CHROME_CSS).not.toMatch(/\.chrome-panel--vertical \.panel-widget--tabs \.tab\s*\{[^}]*width:\s*32px/s);
    expect(CHROME_CSS).not.toMatch(/\.chrome-panel--vertical \.panel-widget--tabs \.tab \.tab-title\s*\{[^}]*display:\s*none/s);
    // An empty bookmarks widget still gets a usable slot in the layout editor.
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.panel-widget--bookmarks \.bookmarks-section\.is-empty\s*\{[^}]*min-width:\s*32px/s);
  });

  it('reverses the wrapped action row into a corner-preserving rail list', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const sidebar = panelLayout.getLayout().panels[1];
    sidebar.widgets.push(
      { id: 'downloads-btn', type: 'system', enabled: true },
      { id: 'history-btn', type: 'system', enabled: true }
    );
    panelLayout.render();

    const readOrder = () => Array.from(document.querySelectorAll('#sidebar .sidebar-bottom .panel-widget'))
      .map((widget) => widget.dataset.widgetId);
    const expandedOrder = readOrder();
    expect(expandedOrder).toEqual(['newtab-btn', 'downloads-btn', 'history-btn']);

    document.body.classList.add('sidebar-collapsed');
    panelLayout.render();
    expect(readOrder()).toEqual(['history-btn', 'downloads-btn', 'newtab-btn']);

    document.body.classList.remove('sidebar-collapsed');
    panelLayout.render();
    expect(readOrder()).toEqual(expandedOrder);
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
    expect(document.querySelector('#customizer-palette-grid [data-catalog-id="bookmarks-btn"]')).toBeNull();
  });

  it('removes the sidebar and offers it again from the Add panel menu', () => {
    panelLayout.enterEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
    const sidebar = document.getElementById('sidebar');
    sidebar.querySelector('.sidebar-top').click();

    const deleteBtn = document.getElementById('btn-panel-delete');
    expect(deleteBtn.classList.contains('is-hidden')).toBe(false);
    expect(deleteBtn.title).toBe('Remove sidebar');
    deleteBtn.click();

    expect(panelLayout.getLayout().panels.map((panel) => panel.id)).toEqual(['panel-top']);
    expect(sidebar.style.display).toBe('none');

    document.getElementById('btn-panel-add-panel').click();
    const addSidebar = document.getElementById('panel-add-sidebar-option');
    expect(addSidebar.classList.contains('hidden')).toBe(false);
    addSidebar.click();

    const restored = panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-sidebar');
    expect(restored).toBeDefined();
    expect(restored.edge).toBe('left');
    expect(restored.widgets.some((widget) => widget.id === 'bookmarks')).toBe(true);
    expect(document.querySelector('#sidebar [data-widget-id="bookmarks"]')).not.toBeNull();
    expect(sidebar.style.display).not.toBe('none');
  });

  it('keeps the link bar visible and clickable on the welcome page', () => {
    const rule = CHROME_CSS.match(/#header-bar\.is-welcome-tab \.panel-widget--browser\s*\{[^}]*\}/s);
    expect(rule).not.toBeNull();
    expect(rule[0]).toContain('opacity: 1 !important');
    expect(rule[0]).toContain('pointer-events: auto !important');
    expect(rule[0]).not.toContain('pointer-events: none');
  });

  it('keeps top tab strips at browser-sized tabs with a divider between bars', () => {
    expect(CHROME_CSS).toMatch(/#header-bar \.panel-widget--tabs \.tab\s*\{[^}]*width:\s*190px/s);
    expect(CHROME_CSS).toMatch(/#header-bar \.panel-widget--tabs \.tab\s*\{[^}]*max-width:\s*230px/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--tabs\s*\{[^}]*flex:\s*0 1 auto/s);
    expect(CHROME_CSS).toMatch(/#panel-dock-top > \.chrome-panel--horizontal \+ \.chrome-panel--horizontal\s*\{[^}]*border-top:\s*1px solid var\(--border-subtle\)/s);
  });

  it('centers pinned tiles and fits bookmark tiles in horizontal panels', () => {
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--pinned\s*\{[^}]*height:\s*auto/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks\s*\{[^}]*width:\s*40px/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks\s*\{[^}]*min-width:\s*40px/s);
  });

  it('keeps vertical bookmark rows inside the panel', () => {
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--bookmarks #bookmarks-container\s*\{[^}]*overflow-x:\s*hidden/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--bookmarks \.bookmark-folder-group,[\s\S]*?\{[^}]*min-width:\s*0/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--bookmarks \.bookmark-children\s*\{[^}]*max-width:\s*100%/s);
  });

  it('keeps tabs at full width and scrolls the strip instead of squeezing them', () => {
    expect(CHROME_CSS).toMatch(/#header-bar \.panel-widget--tabs \.tab\s*\{[^}]*min-width:\s*190px/s);
    expect(CHROME_CSS).toMatch(/#header-bar \.panel-widget--tabs \.tab\s*\{[^}]*flex:\s*0 0 190px/s);
    expect(CHROME_CSS).toMatch(/#header-bar \.panel-widget--tabs #tabs-container\s*\{[^}]*overscroll-behavior-x:\s*contain/s);
  });

  it('keeps horizontal bars fixed-size and only resizes vertical panels', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    expect(document.querySelector('#header-bar > .panel-resizer')).toBeNull();
    expect(document.getElementById('header-panel-resizer')).toBeNull();

    // A new bottom bar is horizontal too, so it gets no drag handle.
    document.getElementById('btn-panel-add-panel').click();
    document.querySelector('#panel-add-panel-menu [data-add-edge="bottom"]').click();
    const extra = panelLayout.getLayout().panels[panelLayout.getLayout().panels.length - 1];
    const extraEl = document.getElementById('napture-panel-' + extra.id);
    expect(extraEl.parentElement.id).toBe('panel-dock-bottom');
    expect(extraEl.querySelector(':scope > .panel-resizer')).toBeNull();

    // Docking the same panel to the left makes its height irrelevant, so the
    // width handle comes back.
    document.querySelector('#panel-edge-switch [data-panel-edge="left"]').click();
    expect(extraEl.parentElement.id).toBe('panel-dock-left');
    expect(extraEl.querySelector(':scope > .panel-resizer')).not.toBeNull();

    document.getElementById('btn-customizer-restore-defaults').click();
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
