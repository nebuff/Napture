/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const {
  loadRendererFixture,
  sendTabContextMenuAction,
  setRendererSetting,
  sendAutoHideEdgeHover,
  sendAutoHidePointerOverPage,
  sendAutoHidePointerPosition,
  sendAutoHidePopupOpen
} = require('./helpers/renderer-fixture');
const { PANEL_LAYOUT_THEMES } = require('../../napture/panel-layout-themes');

const CHROME_CSS = fs.readFileSync(
  path.join(__dirname, '..', '..', 'napture', 'newebx', 'chrome', 'userChrome.css'),
  'utf8'
);
const DESIGN_SYSTEM_CSS = fs.readFileSync(
  path.join(__dirname, '..', '..', 'napture', 'styles', 'design-system.css'),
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

  it('applies every Settings layout preset through the live settings sync path', () => {
    for (const theme of PANEL_LAYOUT_THEMES) {
      setRendererSetting('panelLayout', JSON.stringify(theme.layout));
      const layout = panelLayout.getLayout();
      const widgets = layout.panels.reduce((list, panel) => list.concat(panel.widgets), []);
      const widgetIds = widgets.map((widget) => widget.id);

      expect(layout.panels.some((panel) => panel.id === 'panel-top')).toBe(true);
      expect(widgetIds).toContain('brand-menu-btn');
      expect(widgetIds).toContain('address-container');
      expect(document.querySelector('#panel-dock-top #header-bar')).not.toBeNull();

      if (theme.id === 'chrome') {
        expect(layout.panels.some((panel) => panel.id === 'panel-sidebar')).toBe(false);
        expect(document.getElementById('sidebar').style.display).toBe('none');
      } else {
        expect(layout.panels.some((panel) => panel.id === 'panel-sidebar')).toBe(true);
        expect(document.querySelector('#panel-dock-left #sidebar')).not.toBeNull();
      }
    }

    panelLayout.reset();
    expect(panelLayout.getLayout().panels.map((panel) => panel.id)).toEqual(['panel-top', 'panel-sidebar']);
  });

  it('groups adjacent navigation buttons into one row in a side panel', () => {
    setRendererSetting('panelLayout', JSON.stringify({
      version: 4,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 48,
          widgets: [
            { id: 'brand-menu-btn', type: 'brand', enabled: true },
            { id: 'address-container', type: 'urlbar', enabled: true }
          ]
        },
        {
          id: 'panel-sidebar',
          edge: 'left',
          thickness: 240,
          widgets: [
            { id: 'back-btn', type: 'system', enabled: true },
            { id: 'forward-btn', type: 'system', enabled: true },
            { id: 'reload-btn', type: 'system', enabled: true },
            { id: 'home-btn', type: 'system', enabled: true },
            { id: 'tabs', type: 'tabs', enabled: true }
          ]
        }
      ]
    }));

    const row = document.querySelector('#sidebar .sidebar-top > .panel-widget-row--nav');
    expect(row).not.toBeNull();
    expect(Array.from(row.querySelectorAll(':scope > .panel-widget')).map((widget) => widget.dataset.widgetId))
      .toEqual(['back-btn', 'forward-btn', 'reload-btn', 'home-btn']);
    // Tabs remain a full-height panel widget after the nav row.
    expect(row.nextElementSibling.dataset.widgetId).toBe('tabs');
    expect(CHROME_CSS).toMatch(/\.panel-widget-row--nav\s*\{[^}]*flex-wrap:\s*wrap/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget-row > \.panel-widget\s*\{[^}]*width:\s*auto/s);

    panelLayout.reset();
  });

  it('puts the Napture menu in the same row as the navigation buttons', () => {
    setRendererSetting('panelLayout', JSON.stringify({
      version: 4,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 48,
          widgets: [
            { id: 'address-container', type: 'urlbar', enabled: true }
          ]
        },
        {
          id: 'panel-sidebar',
          edge: 'left',
          thickness: 300,
          widgets: [
            { id: 'brand-menu-btn', type: 'brand', enabled: true },
            { id: 'back-btn', type: 'system', enabled: true },
            { id: 'forward-btn', type: 'system', enabled: true },
            { id: 'reload-btn', type: 'system', enabled: true },
            { id: 'tabs', type: 'tabs', enabled: true }
          ]
        }
      ]
    }));

    const row = document.querySelector('#sidebar .sidebar-top > .panel-widget-row--nav');
    expect(row).not.toBeNull();
    expect(Array.from(row.querySelectorAll(':scope > .panel-widget')).map((widget) => widget.dataset.widgetId))
      .toEqual(['brand-menu-btn', 'back-btn', 'forward-btn', 'reload-btn']);
    // The brand's window-edge inset is dropped as a panel widget so it shares
    // the row's gutter with the refresh button.
    expect(CHROME_CSS).toMatch(/\.panel-widget \.brand-menu-btn\s*\{[^}]*margin-left:\s*0/s);

    panelLayout.reset();
  });

  it('keeps separators and flexible spaces inside the navigation row', () => {
    setRendererSetting('panelLayout', JSON.stringify({
      version: 4,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 48,
          widgets: [
            { id: 'brand-menu-btn', type: 'brand', enabled: true },
            { id: 'address-container', type: 'urlbar', enabled: true }
          ]
        },
        {
          id: 'panel-sidebar',
          edge: 'left',
          thickness: 240,
          widgets: [
            { id: 'back-btn', type: 'system', enabled: true },
            { id: 'forward-btn', type: 'system', enabled: true },
            { id: 'nav-separator', type: 'separator', enabled: true },
            { id: 'nav-spacer', type: 'spacer', enabled: true },
            { id: 'reload-btn', type: 'system', enabled: true },
            { id: 'tabs', type: 'tabs', enabled: true }
          ]
        }
      ]
    }));

    const row = document.querySelector('#sidebar .sidebar-top > .panel-widget-row--nav');
    expect(row).not.toBeNull();
    expect(Array.from(row.querySelectorAll(':scope > .panel-widget')).map((widget) => widget.dataset.widgetId))
      .toEqual(['back-btn', 'forward-btn', 'nav-separator', 'nav-spacer', 'reload-btn']);
    expect(row.querySelector('[data-widget-id="nav-separator"] .panel-separator-line')).not.toBeNull();
    expect(row.nextElementSibling.dataset.widgetId).toBe('tabs');
    expect(panelLayout.getLayout().panels[1].widgets.map((widget) => widget.id))
      .toEqual(['back-btn', 'forward-btn', 'nav-separator', 'nav-spacer', 'reload-btn', 'tabs']);
    expect(CHROME_CSS).toMatch(/\.panel-widget-row--nav > \.panel-widget--separator\s*\{[^}]*flex:\s*0 0 9px/s);
    expect(CHROME_CSS).toMatch(/\.panel-widget-row--nav > \.panel-widget--spacer\s*\{[^}]*flex:\s*1 1 8px/s);

    panelLayout.reset();
  });

  it('names the built-in side panel as a left or right panel, not a sidebar', () => {
    expect(panelLayout.getWidgetInfo('tabs').panelName).toBe('Left panel');

    panelLayout.enterEditMode();
    expect(document.getElementById('panel-add-sidebar-option').textContent).toContain('Restore left panel');

    document.getElementById('sidebar').click();
    expect(document.getElementById('btn-panel-delete').title).toBe('Remove left panel');

    document.getElementById('btn-panel-config').click();
    const config = document.getElementById('panel-config');
    expect(config.querySelector('.panel-widget-config-title').textContent).toBe('Left panel');
    expect(config.textContent).not.toMatch(/sidebar/i);

    panelLayout.exitEditMode();
  });

  it('keeps spacers as window-drag handles in the titlebar', () => {
    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-window-drag > \.panel-widgets > \.panel-widget--spacer\s*\{[^}]*-webkit-app-region:\s*drag !important;/);
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode[\s\S]*?panel-widget--spacer[\s\S]*?\{\s*-webkit-app-region:\s*no-drag !important;/);
    expect(CHROME_CSS).not.toContain('#window-drag-strip');
  });

  it('moves the window only from the topmost top panel', () => {
    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-window-drag,\s*#header-bar\.panel-window-drag,\s*\.chrome-panel\.panel-window-drag > \.panel-widgets\s*\{\s*-webkit-app-region:\s*drag !important;/);
    expect(CHROME_CSS).toMatch(/#header-bar:not\(\.panel-window-drag\),[\s\S]*?\{\s*-webkit-app-region:\s*no-drag !important;/);
    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-extra\.chrome-panel--horizontal:not\(\.panel-window-drag\),[\s\S]*?\{\s*-webkit-app-region:\s*no-drag !important;/);
    expect(CHROME_CSS).toMatch(/\.panel-window-drag > \.panel-widgets > \.panel-widget--tabs #tabs-container\s*\{\s*-webkit-app-region:\s*drag !important;/);
    expect(CHROME_CSS).toMatch(/\.panel-window-drag > \.panel-widgets > \.panel-widget--tabs \.tab,[\s\S]*?\.tabs-empty,[\s\S]*?button\s*\{\s*-webkit-app-region:\s*no-drag !important;/);
  });

  it('marks only the topmost visible top panel as the titlebar', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.render();
    const header = document.getElementById('header-bar');
    expect(header.classList.contains('panel-window-drag')).toBe(true);

    const layout = panelLayout.getLayout();
    layout.panels.unshift({
      id: 'test-titlebar',
      name: 'Tabs',
      edge: 'top',
      thickness: 44,
      widgets: [{ id: 'test-titlebar-spacer', type: 'spacer' }]
    });
    panelLayout.render();
    const extra = document.getElementById('napture-panel-test-titlebar');
    expect(extra).not.toBeNull();
    expect(extra.classList.contains('panel-window-drag')).toBe(true);
    expect(header.classList.contains('panel-window-drag')).toBe(false);

    // Moving the panel off the top edge must drop its titlebar role.
    layout.panels[0].edge = 'left';
    panelLayout.render();
    expect(extra.classList.contains('panel-window-drag')).toBe(false);
    expect(header.classList.contains('panel-window-drag')).toBe(true);

    // Empty extra panels are hidden outside the editor, so the next visible
    // top panel becomes the window drag handle instead.
    layout.panels[0].edge = 'top';
    layout.panels[0].widgets = [];
    panelLayout.render();
    expect(extra.classList.contains('panel-window-drag')).toBe(false);
    expect(header.classList.contains('panel-window-drag')).toBe(true);

    layout.panels = layout.panels.filter((panel) => panel.id !== 'test-titlebar');
    panelLayout.render();
    expect(header.classList.contains('panel-window-drag')).toBe(true);
  });

  it('stretches empty horizontal hosts so a new panel accepts drops', () => {
    const hostRules = CHROME_CSS.match(/\.chrome-panel\.panel-extra\.chrome-panel--horizontal > \.panel-widgets\s*\{[^}]*\}/g) || [];
    expect(hostRules.some((rule) => /align-self:\s*stretch/.test(rule))).toBe(true);
  });

  it('turns native top-panel dragging off while the editor can accept drops', () => {
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode #header-bar > \.panel-widgets,[\s\S]*?\{\s*-webkit-app-region:\s*no-drag !important;/);
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.chrome-panel--horizontal > \.panel-widgets,[\s\S]*?\{\s*-webkit-app-region:\s*no-drag !important;/);
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.panel-widget,[\s\S]*?\{\s*-webkit-app-region:\s*no-drag !important;/);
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

    // The link is placed immediately and its widget settings card opens in
    // place of the old full-screen dialog.
    const config = document.getElementById('panel-widget-config');
    expect(document.getElementById('panel-link-overlay')).toBeNull();
    expect(config.classList.contains('hidden')).toBe(false);
    layout = panelLayout.getLayout();
    const linkWidget = layout.panels[2].widgets.find((widget) => widget.type === 'link');
    expect(linkWidget).toMatchObject({ url: '' });
    expect(config.querySelector('#panel-widget-link-name')).not.toBeNull();
    expect(config.querySelector('#panel-widget-link-url').value).toBe('');

    config.querySelector('#panel-widget-link-name').value = 'Example';
    config.querySelector('#panel-widget-link-url').value = 'example.com';
    config.querySelector('[data-widget-link-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(config.classList.contains('hidden')).toBe(true);

    layout = panelLayout.getLayout();
    expect(layout.panels[2].widgets.find((widget) => widget.id === linkWidget.id))
      .toMatchObject({ name: 'Example', url: 'https://example.com' });
    expect(document.querySelector('#napture-panel-' + extra.id + ' .panel-link-btn')).not.toBeNull();

    // An existing link reopens the same settings card from the configure chip.
    const linkEl = document.querySelector('#napture-panel-' + extra.id + ' [data-widget-id="' + linkWidget.id + '"]');
    linkEl.dispatchEvent(new MouseEvent('mouseenter'));
    document.querySelector('#panel-widget-tooltip [data-tooltip-configure]').click();
    expect(config.classList.contains('hidden')).toBe(false);
    expect(config.querySelector('.panel-widget-config-title').textContent).toBe('Example');
    expect(config.querySelector('#panel-widget-link-name').value).toBe('Example');
    expect(config.querySelector('#panel-widget-link-url').value).toBe('https://example.com');
    config.querySelector('#panel-widget-link-name').value = 'Example Org';
    config.querySelector('#panel-widget-link-url').value = 'https://example.org';
    config.querySelector('[data-widget-link-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(panelLayout.getLayout().panels[2].widgets.find((widget) => widget.id === linkWidget.id))
      .toMatchObject({ name: 'Example Org', url: 'https://example.org' });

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

  it('discards a new custom link when its settings card closes without saving', () => {
    panelLayout.enterEditMode();
    const config = document.getElementById('panel-widget-config');
    const allWidgets = () => panelLayout.getLayout().panels.flatMap((panel) => panel.widgets);

    // Closing with the X on the first card leaves no blank link behind.
    document.querySelector('#customizer-palette-grid [data-catalog-id="template-link"]').click();
    expect(config.classList.contains('hidden')).toBe(false);
    let draft = allWidgets().find((widget) => widget.type === 'link' && !widget.url);
    expect(draft).toBeTruthy();
    config.querySelector('[data-widget-config-close]').click();
    expect(config.classList.contains('hidden')).toBe(true);
    expect(allWidgets().some((widget) => widget.id === draft.id)).toBe(false);
    expect(document.querySelector('[data-widget-id="' + draft.id + '"]')).toBeNull();

    // Typing without saving is also a cancel: X drops the draft instead of
    // leaving a half-configured link in the panel.
    const linkCount = allWidgets().filter((widget) => widget.type === 'link').length;
    document.querySelector('#customizer-palette-grid [data-catalog-id="template-link"]').click();
    config.querySelector('#panel-widget-link-name').value = 'Unsaved';
    config.querySelector('#panel-widget-link-url').value = 'unsaved.example';
    config.querySelector('[data-widget-config-close]').click();
    expect(allWidgets().filter((widget) => widget.type === 'link')).toHaveLength(linkCount);
    expect(allWidgets().some((widget) => widget.name === 'Unsaved')).toBe(false);

    // Escape closes the card the same way.
    const beforeEscape = allWidgets().length;
    document.querySelector('#customizer-palette-grid [data-catalog-id="template-link"]').click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(config.classList.contains('hidden')).toBe(true);
    expect(allWidgets()).toHaveLength(beforeEscape);
  });

  it('replaces a blank custom link draft instead of leaving it behind', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const config = document.getElementById('panel-widget-config');
    const blankLinks = () => panelLayout.getLayout().panels
      .flatMap((panel) => panel.widgets)
      .filter((widget) => widget.type === 'link' && !widget.url);

    document.querySelector('#customizer-palette-grid [data-catalog-id="template-link"]').click();
    expect(blankLinks()).toHaveLength(1);
    const firstDraft = blankLinks()[0];

    // Placing another link opens the new card and drops the first blank draft.
    document.querySelector('#customizer-palette-grid [data-catalog-id="template-link"]').click();
    expect(config.classList.contains('hidden')).toBe(false);
    expect(blankLinks()).toHaveLength(1);
    expect(blankLinks()[0].id).not.toBe(firstDraft.id);
    expect(document.querySelector('[data-widget-id="' + firstDraft.id + '"]')).toBeNull();

    // Opening a different widget's card is also an abandon, not a way to strand
    // a half-configured button in the panel.
    document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('mouseenter'));
    document.querySelector('#panel-widget-tooltip [data-tooltip-configure]').click();
    expect(config.classList.contains('hidden')).toBe(false);
    expect(config.querySelector('[data-widget-option="icons"]')).not.toBeNull();
    expect(blankLinks()).toHaveLength(0);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('keeps a saved custom link when its settings card closes', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const config = document.getElementById('panel-widget-config');
    const savedLink = () => panelLayout.getLayout().panels
      .flatMap((panel) => panel.widgets)
      .find((widget) => widget.type === 'link');

    document.querySelector('#customizer-palette-grid [data-catalog-id="template-link"]').click();
    config.querySelector('#panel-widget-link-name').value = 'Example';
    config.querySelector('#panel-widget-link-url').value = 'example.com';
    config.querySelector('[data-widget-link-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const widget = savedLink();
    expect(widget).toMatchObject({ name: 'Example', url: 'https://example.com' });

    const openSavedCard = () => {
      document.querySelector('[data-widget-id="' + widget.id + '"]').dispatchEvent(new MouseEvent('mouseenter'));
      document.querySelector('#panel-widget-tooltip [data-tooltip-configure]').click();
      expect(config.classList.contains('hidden')).toBe(false);
    };

    // X and Escape only close a configured link; they must not delete it.
    openSavedCard();
    config.querySelector('[data-widget-config-close]').click();
    expect(config.classList.contains('hidden')).toBe(true);
    expect(savedLink()).toBeTruthy();
    expect(document.querySelector('[data-widget-id="' + widget.id + '"]')).not.toBeNull();

    openSavedCard();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(config.classList.contains('hidden')).toBe(true);
    expect(savedLink()).toBeTruthy();

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('keeps a blank link draft while the form has no usable URL', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const config = document.getElementById('panel-widget-config');
    const blankLinks = () => panelLayout.getLayout().panels
      .flatMap((panel) => panel.widgets)
      .filter((widget) => widget.type === 'link' && !widget.url);
    const submit = () => config.querySelector('[data-widget-link-form]')
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    document.querySelector('#customizer-palette-grid [data-catalog-id="template-link"]').click();
    // Nothing typed: the card stays open and the draft is untouched.
    submit();
    expect(config.classList.contains('hidden')).toBe(false);
    expect(blankLinks()).toHaveLength(1);

    // An unusable URL is rejected instead of saving a dead button.
    config.querySelector('#panel-widget-link-name').value = 'Broken';
    config.querySelector('#panel-widget-link-url').value = 'http://';
    submit();
    expect(config.classList.contains('hidden')).toBe(false);
    const draft = blankLinks()[0];
    expect(draft.url).toBe('');
    expect(draft.name).toBeUndefined();

    // X still cleans up a rejected draft.
    config.querySelector('[data-widget-config-close]').click();
    expect(blankLinks()).toHaveLength(0);

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('drops a persisted blank link draft on the next load', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const config = document.getElementById('panel-widget-config');

    document.querySelector('#customizer-palette-grid [data-catalog-id="template-link"]').click();
    const stored = JSON.parse(localStorage.getItem('napture-panel-layout'));
    expect(stored.panels.some((panel) => panel.widgets.some((widget) => widget.type === 'link' && !widget.url))).toBe(true);

    // The placeholder is not a real link: sanitizing the saved snapshot drops
    // it, which is what a restart with the settings card still open does.
    panelLayout.syncFromSettings();
    expect(panelLayout.getLayout().panels.some((panel) => panel.widgets.some((widget) => widget.type === 'link'))).toBe(false);
    expect(config.classList.contains('hidden')).toBe(true);

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('derives a custom link name from the URL host', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const config = document.getElementById('panel-widget-config');

    document.querySelector('#customizer-palette-grid [data-catalog-id="template-link"]').click();
    config.querySelector('#panel-widget-link-url').value = 'www.example.com/path';
    config.querySelector('[data-widget-link-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    const widget = panelLayout.getLayout().panels
      .flatMap((panel) => panel.widgets)
      .find((candidate) => candidate.type === 'link');
    expect(widget).toMatchObject({ name: 'example.com', url: 'https://www.example.com/path' });
    expect(document.querySelector('[data-widget-id="' + widget.id + '"]')).not.toBeNull();

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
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

  it('accepts a widget drop on an empty compact panel', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const layout = panelLayout.getLayout();
    layout.panels.push({ id: 'test-empty-compact', edge: 'left', thickness: 40, widgets: [] });
    panelLayout.render();
    panelLayout.enterEditMode();

    const panel = document.getElementById('napture-panel-test-empty-compact');
    const host = panel.querySelector('.panel-widgets');
    expect(panel.classList.contains('panel-is-empty')).toBe(true);
    expect(panel.querySelector('.panel-empty-hint')).not.toBeNull();

    const source = document.querySelector('#header-bar [data-widget-id="downloads-btn"]');
    source.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    host.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 10 }));
    expect(host.classList.contains('drop-target')).toBe(true);
    host.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: 10 }));

    expect(panel.querySelector('[data-widget-id="downloads-btn"]')).not.toBeNull();
    expect(panel.querySelector('.panel-empty-hint')).toBeNull();
    expect(panel.classList.contains('panel-is-empty')).toBe(false);
    expect(panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-empty-compact').widgets.map((widget) => widget.id)).toEqual(['downloads-btn']);

    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('preserves widget order when dropping several widgets into a compact panel', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const layout = panelLayout.getLayout();
    layout.panels.push({ id: 'test-compact-order', edge: 'left', thickness: 40, widgets: [] });
    panelLayout.render();
    panelLayout.enterEditMode();

    const panel = document.getElementById('napture-panel-test-compact-order');
    const host = panel.querySelector('.panel-widgets');
    const order = () => panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-compact-order').widgets.map((widget) => widget.id);
    const domOrder = () => Array.from(panel.querySelectorAll('.panel-widget')).map((widget) => widget.dataset.widgetId);
    const drag = (source, clientY) => {
      source.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
      host.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY }));
      host.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY }));
    };

    drag(document.querySelector('#header-bar [data-widget-id="downloads-btn"]'), 10);
    expect(order()).toEqual(['downloads-btn']);

    drag(document.querySelector('#header-bar [data-widget-id="history-btn"]'), 10);
    expect(order()).toEqual(['downloads-btn', 'history-btn']);

    drag(document.querySelector('#header-bar [data-widget-id="home-btn"]'), -1);
    expect(order()).toEqual(['home-btn', 'downloads-btn', 'history-btn']);

    drag(panel.querySelector('[data-widget-id="history-btn"]'), -1);
    expect(order()).toEqual(['history-btn', 'home-btn', 'downloads-btn']);
    expect(domOrder()).toEqual(['history-btn', 'home-btn', 'downloads-btn']);

    // Docking to the other side keeps the compact width and the widget order.
    document.querySelector('#panel-edge-switch [data-panel-edge="right"]').click();
    const dockedPanel = document.getElementById('napture-panel-test-compact-order');
    expect(dockedPanel.parentElement.id).toBe('panel-dock-right');
    expect(dockedPanel.classList.contains('panel-is-narrow')).toBe(true);
    expect(order()).toEqual(['history-btn', 'home-btn', 'downloads-btn']);
    expect(domOrder()).toEqual(['history-btn', 'home-btn', 'downloads-btn']);

    // The saved snapshot carries the edge and order, and a settings resync
    // (the same path a reload uses) restores both.
    const saved = JSON.parse(localStorage.getItem('napture-panel-layout'));
    const savedPanel = saved.panels.find((candidate) => candidate.id === 'test-compact-order');
    expect(savedPanel.edge).toBe('right');
    expect(savedPanel.widgets.map((widget) => widget.id)).toEqual(['history-btn', 'home-btn', 'downloads-btn']);
    panelLayout.getLayout().panels = panelLayout.getLayout().panels.filter((candidate) => candidate.id !== 'test-compact-order');
    panelLayout.syncFromSettings();
    const restored = document.getElementById('napture-panel-test-compact-order');
    expect(restored).not.toBeNull();
    expect(restored.parentElement.id).toBe('panel-dock-right');
    expect(restored.classList.contains('panel-is-narrow')).toBe(true);
    expect(Array.from(restored.querySelectorAll('.panel-widget')).map((widget) => widget.dataset.widgetId)).toEqual(['history-btn', 'home-btn', 'downloads-btn']);

    // A horizontal edge changes the orientation and size, but not the order.
    document.querySelector('#panel-edge-switch [data-panel-edge="bottom"]').click();
    let moved = document.getElementById('napture-panel-test-compact-order');
    let movedModel = panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-compact-order');
    expect(moved.parentElement.id).toBe('panel-dock-bottom');
    expect(movedModel.edge).toBe('bottom');
    expect(movedModel.thickness).toBe(48);
    expect(movedModel.compactThickness).toBe(40);
    expect(moved.classList.contains('panel-is-narrow')).toBe(false);
    expect(Array.from(moved.querySelectorAll('.panel-widget')).map((widget) => widget.dataset.widgetId)).toEqual(['history-btn', 'home-btn', 'downloads-btn']);

    // The compact width is part of the saved horizontal state, so a reload
    // while docked to the bottom does not lose it.
    const bottomSaved = JSON.parse(localStorage.getItem('napture-panel-layout')).panels.find((candidate) => candidate.id === 'test-compact-order');
    expect(bottomSaved.compactThickness).toBe(40);
    panelLayout.getLayout().panels = panelLayout.getLayout().panels.filter((candidate) => candidate.id !== 'test-compact-order');
    panelLayout.syncFromSettings();
    moved = document.getElementById('napture-panel-test-compact-order');
    movedModel = panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-compact-order');
    expect(movedModel.edge).toBe('bottom');
    expect(movedModel.thickness).toBe(48);
    expect(movedModel.compactThickness).toBe(40);

    // Returning to the left edge restores the compact rail width, not the
    // default vertical size, and keeps the widgets in the dropped order.
    document.querySelector('#panel-edge-switch [data-panel-edge="left"]').click();
    moved = document.getElementById('napture-panel-test-compact-order');
    movedModel = panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-compact-order');
    expect(moved.parentElement.id).toBe('panel-dock-left');
    expect(movedModel.edge).toBe('left');
    expect(movedModel.thickness).toBe(40);
    expect(movedModel.compactThickness).toBeUndefined();
    expect(moved.classList.contains('panel-is-narrow')).toBe(true);
    expect(Array.from(moved.querySelectorAll('.panel-widget')).map((widget) => widget.dataset.widgetId)).toEqual(['history-btn', 'home-btn', 'downloads-btn']);

    const roundTrip = JSON.parse(localStorage.getItem('napture-panel-layout')).panels.find((candidate) => candidate.id === 'test-compact-order');
    expect(roundTrip.edge).toBe('left');
    expect(roundTrip.thickness).toBe(40);
    expect(roundTrip.compactThickness).toBeUndefined();
    expect(roundTrip.widgets.map((widget) => widget.id)).toEqual(['history-btn', 'home-btn', 'downloads-btn']);

    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('uses vertical hit-testing when dropping into a compact action rail', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const layout = panelLayout.getLayout();
    layout.panels.push({
      id: 'test-rail-hit',
      name: 'Rail hit',
      edge: 'left',
      thickness: 40,
      widgets: [
        { id: 'test-rail-spacer', type: 'spacer' },
        { id: 'test-rail-a', type: 'link', name: 'A', url: 'https://a.example' },
        { id: 'test-rail-b', type: 'link', name: 'B', url: 'https://b.example' }
      ]
    });
    panelLayout.render();
    panelLayout.enterEditMode();

    const panel = document.getElementById('napture-panel-test-rail-hit');
    const actionHost = panel.querySelector(':scope > .panel-actions');
    const [first, second] = actionHost.querySelectorAll(':scope > .panel-widget');
    first.getBoundingClientRect = () => ({ top: 0, bottom: 32, left: 0, right: 32, width: 32, height: 32, x: 0, y: 0 });
    second.getBoundingClientRect = () => ({ top: 32, bottom: 64, left: 0, right: 32, width: 32, height: 32, x: 0, y: 32 });

    const source = document.querySelector('#header-bar [data-widget-id="downloads-btn"]');
    source.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    // A far-right X must not win over the near-top Y in the rail.
    actionHost.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 10, clientX: 5000 }));
    actionHost.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: 10, clientX: 5000 }));

    const model = panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-rail-hit');
    expect(model.widgets.map((widget) => widget.id)).toEqual(['test-rail-spacer', 'downloads-btn', 'test-rail-a', 'test-rail-b']);
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('uses horizontal hit-testing between widgets in an expanded action row', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const layout = panelLayout.getLayout();
    layout.panels.push({
      id: 'test-action-hit',
      name: 'Action hit',
      edge: 'left',
      thickness: 220,
      widgets: [
        { id: 'test-action-spacer', type: 'spacer' },
        { id: 'test-action-a', type: 'link', name: 'A', url: 'https://a.example' },
        { id: 'test-action-b', type: 'link', name: 'B', url: 'https://b.example' }
      ]
    });
    panelLayout.render();
    panelLayout.enterEditMode();

    const panel = document.getElementById('napture-panel-test-action-hit');
    const actionHost = panel.querySelector(':scope > .panel-actions');
    const target = actionHost.querySelectorAll(':scope > .panel-widget')[1];
    target.getBoundingClientRect = () => ({ top: 0, bottom: 32, left: 0, right: 32, width: 32, height: 32, x: 0, y: 0 });

    const source = document.querySelector('#header-bar [data-widget-id="downloads-btn"]');
    source.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    // A far-bottom Y must not win over the near-left X in the expanded row.
    target.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 2, clientY: 5000 }));
    expect(target.classList.contains('drop-before')).toBe(true);
    expect(target.classList.contains('drop-after')).toBe(false);

    source.dispatchEvent(new Event('dragend', { bubbles: true, cancelable: true }));
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('uses the pointer row when dropping into a wrapped action row', () => {
    const addWrappedPanel = () => {
      const layout = panelLayout.getLayout();
      layout.panels.push({
        id: 'test-wrapped-hit',
        name: 'Wrapped hit',
        edge: 'left',
        thickness: 220,
        widgets: [
          { id: 'test-wrapped-spacer', type: 'spacer' },
          { id: 'test-wrapped-a', type: 'link', name: 'A', url: 'https://a.example' },
          { id: 'history-btn', type: 'system' }
        ]
      });
      panelLayout.render();
      panelLayout.enterEditMode();
    };
    const mockRows = (panel) => {
      const actionHost = panel.querySelector(':scope > .panel-actions');
      const [first, second] = actionHost.querySelectorAll(':scope > .panel-widget');
      first.getBoundingClientRect = () => ({ top: 0, bottom: 32, left: 0, right: 32, width: 32, height: 32, x: 0, y: 0 });
      second.getBoundingClientRect = () => ({ top: 40, bottom: 72, left: 0, right: 32, width: 32, height: 32, x: 0, y: 40 });
      return { actionHost, first, second };
    };

    document.getElementById('btn-customizer-restore-defaults').click();
    addWrappedPanel();
    let panel = document.getElementById('napture-panel-test-wrapped-hit');
    let { actionHost, first } = mockRows(panel);

    // Below both rows, a left-edge pointer must append instead of returning 0.
    first.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    actionHost.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 1, clientY: 80 }));
    actionHost.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 1, clientY: 80 }));
    let model = panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-wrapped-hit');
    expect(model.widgets.map((widget) => widget.id)).toEqual(['test-wrapped-spacer', 'history-btn', 'test-wrapped-a']);

    document.getElementById('btn-customizer-restore-defaults').click();
    addWrappedPanel();
    panel = document.getElementById('napture-panel-test-wrapped-hit');
    const mocked = mockRows(panel);
    ({ actionHost, first } = mocked);
    const second = mocked.second;

    // Dropping low on the History icon places the dragged widget after it even
    // when the pointer is on the left half of the row.
    first.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    second.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 1, clientY: 60 }));
    expect(second.classList.contains('drop-after')).toBe(true);
    second.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 1, clientY: 60 }));
    model = panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-wrapped-hit');
    expect(model.widgets.map((widget) => widget.id)).toEqual(['test-wrapped-spacer', 'history-btn', 'test-wrapped-a']);

    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('restores the compact width at the 120px boundary but not above it', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const layout = panelLayout.getLayout();
    layout.panels.push({ id: 'test-compact-boundary', edge: 'left', thickness: 120, widgets: [] });
    panelLayout.render();
    panelLayout.enterEditMode();

    const panel = document.getElementById('napture-panel-test-compact-boundary');
    const model = () => panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-compact-boundary');
    panel.click();

    document.querySelector('#panel-edge-switch [data-panel-edge="bottom"]').click();
    expect(model().edge).toBe('bottom');
    expect(model().thickness).toBe(48);
    expect(model().compactThickness).toBe(120);

    // A settings resync while horizontal must retain the fallback.
    panelLayout.getLayout().panels = panelLayout.getLayout().panels.filter((candidate) => candidate.id !== 'test-compact-boundary');
    panelLayout.syncFromSettings();
    expect(model().edge).toBe('bottom');
    expect(model().compactThickness).toBe(120);

    document.querySelector('#panel-edge-switch [data-panel-edge="left"]').click();
    const restored = document.getElementById('napture-panel-test-compact-boundary');
    expect(model().edge).toBe('left');
    expect(model().thickness).toBe(120);
    expect(model().compactThickness).toBeUndefined();
    expect(restored.classList.contains('panel-is-narrow')).toBe(true);

    // 121px is outside the compact range, so the orientation round trip falls
    // back to the normal vertical width instead of preserving it.
    model().thickness = 121;
    panelLayout.render();
    document.querySelector('#panel-edge-switch [data-panel-edge="bottom"]').click();
    expect(model().thickness).toBe(48);
    expect(model().compactThickness).toBeUndefined();
    document.querySelector('#panel-edge-switch [data-panel-edge="left"]').click();
    expect(model().thickness).toBe(220);
    expect(model().compactThickness).toBeUndefined();
    expect(document.getElementById('napture-panel-test-compact-boundary').classList.contains('panel-is-narrow')).toBe(false);

    document.getElementById('btn-customizer-restore-defaults').click();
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

  it('leaves sidebar buttons at the top when no tabs or spacer pushes them down', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const sidebarModel = panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-sidebar');
    sidebarModel.widgets = [
      { id: 'downloads-btn', type: 'system', enabled: true },
      { id: 'history-btn', type: 'system', enabled: true },
      { id: 'newtab-btn', type: 'system', enabled: true }
    ];
    panelLayout.render();

    const topHost = document.querySelector('#sidebar .sidebar-top');
    const bottomHost = document.querySelector('#sidebar .sidebar-bottom');
    const ids = (host) => Array.from(host.querySelectorAll(':scope > .panel-widget')).map((widget) => widget.dataset.widgetId);

    // With nothing acting as a filler, the buttons are ordinary widgets in
    // normal order instead of being promoted into the bottom action row.
    expect(ids(topHost)).toEqual(['downloads-btn', 'history-btn', 'newtab-btn']);
    expect(bottomHost.classList.contains('is-empty')).toBe(true);
    expect(bottomHost.querySelectorAll('.panel-widget').length).toBe(0);

    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('makes tabs the flexible filler and top-aligns the tab list', () => {
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--tabs\s*\{[^}]*flex:\s*1 1 auto/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--tabs #tabs-container\s*\{[^}]*flex:\s*1 1 auto/s);
    expect(CHROME_CSS).toMatch(/#sidebar \.sidebar-top > \.panel-widget--tabs[\s\S]*?justify-content:\s*flex-start/s);
  });

  it('lets the sidebar tab list shrink and scroll instead of pushing tabs out of view', () => {
    // Sidebar widgets are fixed-size, so the tab widget must opt back into
    // shrinking; only then does its own list overflow and scroll.
    expect(CHROME_CSS).toMatch(/#sidebar \.sidebar-top > \.panel-widget--tabs\s*\{[^}]*flex:\s*1 1 auto/s);
    expect(CHROME_CSS).toMatch(/#sidebar \.sidebar-top > \.panel-widget--tabs #tabs-container\s*\{[^}]*min-height:\s*0/s);
  });

  it('adds a flexible space at the top of a vertical panel', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    document.getElementById('sidebar').click();
    document.getElementById('btn-panel-add-widget').click();
    document.querySelector('#customizer-palette-grid [data-catalog-id="template-spacer"]').click();

    const sidebar = panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-sidebar');
    expect(sidebar.widgets[0].type).toBe('spacer');
    expect(document.querySelector('#sidebar .sidebar-top > .panel-widget--spacer')).not.toBeNull();
    expect(document.querySelector('#sidebar .sidebar-bottom .panel-widget--spacer')).toBeNull();

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('adds a flexible space at the start of the top bar', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    document.getElementById('header-bar').click();
    expect(document.getElementById('header-bar').classList.contains('panel-selected')).toBe(true);

    document.getElementById('btn-panel-add-widget').click();
    document.querySelector('#customizer-palette-grid [data-catalog-id="template-spacer"]').click();

    const top = panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-top');
    expect(top.widgets[0].type).toBe('spacer');
    expect(document.querySelector('#header-bar > .panel-widgets').firstElementChild.dataset.widgetType).toBe('spacer');

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('moves a spacer from the sidebar action row to the top by dragging', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    const sidebar = panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-sidebar');
    sidebar.widgets.push({ id: 'test-spacer-move', type: 'spacer', enabled: true });
    panelLayout.render();

    const spacer = document.querySelector('#sidebar .sidebar-bottom [data-widget-id="test-spacer-move"]');
    expect(spacer).not.toBeNull();
    spacer.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));

    const topHost = document.querySelector('#sidebar .sidebar-top');
    topHost.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: -10 }));
    topHost.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: -10 }));

    expect(sidebar.widgets[0].id).toBe('test-spacer-move');
    expect(document.querySelector('#sidebar .sidebar-top [data-widget-id="test-spacer-move"]')).not.toBeNull();

    sidebar.widgets = sidebar.widgets.filter((widget) => widget.id !== 'test-spacer-move');
    panelLayout.render();
    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('keeps a partial row of pinned sites left-aligned and starts it at the panel top gutter', () => {
    expect(CHROME_CSS).toMatch(/\.shortcuts-grid\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(4,\s*1fr\)/s);
    expect(CHROME_CSS).not.toMatch(/#sidebar \.sidebar-top \.panel-widget--pinned\[data-display="icons"\] \.shortcuts-grid\s*\{[^}]*justify-content:\s*center/s);
    // Pinned sites no longer add an 8px block above the grid that pushed them
    // below the panel's normal 12px top padding.
    expect(CHROME_CSS).not.toMatch(/body:not\(\.sidebar-collapsed\) #sidebar \.sidebar-top \.panel-widget--pinned\[data-display="icons"\] \.pinned-shortcuts\s*\{[^}]*padding-top:\s*8px/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--pinned \.shortcuts-grid,\s*\.chrome-panel--vertical \.panel-widget--tabs #tabs-container,\s*\.chrome-panel--vertical \.panel-widget--bookmarks #bookmarks-container\s*\{[^}]*padding-top:\s*0[^}]*border-top:\s*none/s);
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
    // Empty pinned sites get that same bare slot instead of collapsing.
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.panel-widget--pinned \.pinned-shortcuts\.is-empty\s*\{[^}]*min-height:\s*32px/s);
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
    expect(CHROME_CSS).toMatch(/\.panel-widget--separator:has\([\s\S]{0,200}\+ \.panel-widget--bookmarks \.bookmarks-section\.is-empty/);
    expect(CHROME_CSS).toMatch(/\.panel-widget--separator:has\([\s\S]{0,200}\+ \.panel-widget--pinned \.pinned-shortcuts\.is-empty/);
    // The same divider rule collapses between any two hidden widgets.
    expect(CHROME_CSS).toMatch(/\.panel-widget--separator:has\([\s\S]{0,200}\+ \.panel-widget--active\.is-empty/);
    // Chromium rejects a `:has()` inside another `:has()` and drops the rule,
    // which left the divider floating between two hidden widgets.
    expect(CHROME_CSS).not.toMatch(/\.panel-widget--separator:has\([^)]*:has\(/);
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
    // Horizontal folders open in the popup menu, never the inline tree.
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks \.bookmark-children-wrapper\s*\{[^}]*display:\s*none/s);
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

    expect(CHROME_CSS).toMatch(/\.sidebar-bottom\.panel-widgets-host \.panel-widget--separator\s*\{[^}]*width:\s*9px/s);
    expect(CHROME_CSS).toMatch(/\.sidebar-bottom\.panel-widgets-host\.panel-actions--wrapped \.panel-widget--separator\s*\{[^}]*width:\s*100%/s);
    expect(CHROME_CSS).toMatch(/body\.sidebar-collapsed \.sidebar-bottom\.panel-widgets-host \.panel-widget--separator\s*\{[^}]*width:\s*24px/s);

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

  it('keeps a full-width Active Widgets row above the icon stack in the rail', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const sidebar = panelLayout.getLayout().panels[1];
    sidebar.widgets = [
      { id: 'tabs', type: 'tabs', enabled: true },
      { id: 'active-widgets', type: 'active', enabled: true },
      { id: 'history-btn', type: 'system', enabled: true },
      { id: 'downloads-btn', type: 'system', enabled: true }
    ];
    // jsdom has no layout, so give the expanded row the geometry the real
    // window has: Active Widgets owns a full-width line above the icon line.
    const originalRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function() {
      const id = this.dataset && this.dataset.widgetId;
      if (id === 'active-widgets') {
        return { top: 0, bottom: 100, left: 0, right: 220, width: 220, height: 100, x: 0, y: 0 };
      }
      if (id === 'history-btn' || id === 'downloads-btn') {
        return { top: 110, bottom: 142, left: 0, right: 32, width: 32, height: 32, x: 0, y: 110 };
      }
      return originalRect.call(this);
    };

    try {
      panelLayout.render();

      const readOrder = () => Array.from(document.querySelectorAll('#sidebar .sidebar-bottom .panel-widget'))
        .map((widget) => widget.dataset.widgetId);
      expect(readOrder()).toEqual(['active-widgets', 'history-btn', 'downloads-btn']);

      // The full-width widget is its own band, so collapsing must not fold it
      // into the middle of the icon columns.
      document.body.classList.add('sidebar-collapsed');
      panelLayout.render();
      const collapsed = readOrder();
      expect(collapsed[0]).toBe('active-widgets');
      expect(collapsed.slice(1).sort()).toEqual(['downloads-btn', 'history-btn']);

      document.body.classList.remove('sidebar-collapsed');
      panelLayout.render();
      expect(readOrder()).toEqual(['active-widgets', 'history-btn', 'downloads-btn']);
    } finally {
      document.body.classList.remove('sidebar-collapsed');
      Element.prototype.getBoundingClientRect = originalRect;
      document.getElementById('btn-customizer-restore-defaults').click();
    }
  });

  it('drops a row spacer from a collapsed action column but keeps it in the content area', () => {
    // A spacer that pushed the action widgets onto their own row has nothing to
    // do once the panel is one icon column; left flexible it spaces them apart.
    expect(CHROME_CSS).toMatch(
      /\.chrome-panel--vertical\.panel-is-narrow \.panel-actions\.panel-widgets-host > \.panel-widget--spacer,\s*body\.sidebar-collapsed #sidebar \.sidebar-bottom\.panel-widgets-host > \.panel-widget--spacer\s*\{[^}]*display:\s*none/s
    );
    // The editor keeps a grab target for it.
    expect(CHROME_CSS).toMatch(
      /body\.panel-edit-mode\.sidebar-collapsed #sidebar \.sidebar-bottom\.panel-widgets-host > \.panel-widget--spacer\s*\{[^}]*display:\s*flex/s
    );
    // Spacers outside the action hosts (tabs/pinned content) are untouched.
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--spacer,\s*#sidebar \.panel-widget--spacer\s*\{[^}]*flex:\s*1 1 8px/s);
  });

  it('wraps extra vertical panel actions into rows and folds them into a rail column', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const layout = panelLayout.getLayout();
    layout.panels.push({
      id: 'test-vertical-actions',
      name: 'Test actions',
      edge: 'left',
      thickness: 220,
      widgets: [
        { id: 'test-actions-spacer', type: 'spacer' },
        { id: 'test-actions-separator', type: 'separator' },
        { id: 'test-action-a', type: 'link', name: 'A', url: 'https://a.example' },
        { id: 'test-action-b', type: 'link', name: 'B', url: 'https://b.example' },
        { id: 'test-action-c', type: 'link', name: 'C', url: 'https://c.example' }
      ]
    });
    panelLayout.render();

    const panel = document.getElementById('napture-panel-test-vertical-actions');
    const topHost = panel.querySelector(':scope > .panel-widgets');
    const actionHost = panel.querySelector(':scope > .panel-actions');
    const ids = (host) => Array.from(host.querySelectorAll(':scope > .panel-widget')).map((widget) => widget.dataset.widgetId);

    expect(actionHost).not.toBeNull();
    expect(ids(topHost)).toEqual(['test-actions-spacer', 'test-actions-separator']);
    expect(ids(actionHost)).toEqual(['test-action-a', 'test-action-b', 'test-action-c']);
    expect(CHROME_CSS).toMatch(/\.panel-actions\.panel-widgets-host\s*\{[^}]*flex-wrap:\s*wrap/s);
    expect(CHROME_CSS).toMatch(/\.panel-actions\.panel-widgets-host > \.panel-widget\s*\{[^}]*width:\s*auto/s);
    expect(CHROME_CSS).toMatch(/\.panel-actions\.panel-widgets-host\s*\{[^}]*flex-wrap:\s*nowrap/s);
    expect(CHROME_CSS).toMatch(/\.panel-actions\.panel-widgets-host\s*\{[^}]*align-self:\s*stretch/s);
    expect(CHROME_CSS).toMatch(/\.panel-actions\.panel-actions--wrapped \.panel-widget--separator\s*\{[^}]*width:\s*100%/s);
    expect(CHROME_CSS).toMatch(/\.panel-actions\.panel-actions--wrapped \.panel-widget--separator \.panel-separator-line\s*\{[^}]*width:\s*100%/s);

    // The rail reads the wrapped row from the right edge, so the leftmost
    // action ends up at the bottom of the single collapsed column.
    panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-vertical-actions').thickness = 80;
    panelLayout.render();
    expect(panel.classList.contains('panel-is-narrow')).toBe(true);
    expect(ids(actionHost)).toEqual(['test-action-c', 'test-action-b', 'test-action-a']);

    panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-vertical-actions').thickness = 220;
    panelLayout.render();
    expect(panel.classList.contains('panel-is-narrow')).toBe(false);
    expect(ids(actionHost)).toEqual(['test-action-a', 'test-action-b', 'test-action-c']);

    panelLayout.getLayout().panels = panelLayout.getLayout().panels.filter((candidate) => candidate.id !== 'test-vertical-actions');
    panelLayout.render();
  });

  it('keeps trailing compact widgets in the normal flow without tabs or a spacer', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const layout = panelLayout.getLayout();
    layout.panels.push({
      id: 'test-trailing-actions',
      name: 'Trailing actions',
      edge: 'left',
      thickness: 220,
      widgets: [
        { id: 'test-trailing-separator', type: 'separator' },
        { id: 'test-trailing-a', type: 'link', name: 'A', url: 'https://a.example' },
        { id: 'test-trailing-b', type: 'link', name: 'B', url: 'https://b.example' },
        { id: 'test-trailing-c', type: 'link', name: 'C', url: 'https://c.example' }
      ]
    });
    panelLayout.render();

    const panel = document.getElementById('napture-panel-test-trailing-actions');
    const topHost = panel.querySelector(':scope > .panel-widgets');
    const ids = (host) => Array.from(host.querySelectorAll(':scope > .panel-widget')).map((widget) => widget.dataset.widgetId);

    // Nothing in the panel pushes the buttons down, so they stay in normal
    // widget order at the top instead of becoming a bottom action row.
    expect(ids(topHost)).toEqual(['test-trailing-separator', 'test-trailing-a', 'test-trailing-b', 'test-trailing-c']);
    expect(panel.querySelector(':scope > .panel-actions')).toBeNull();

    // Narrow rails keep the same order; there is no action grid to fold.
    const model = panelLayout.getLayout().panels.find((candidate) => candidate.id === 'test-trailing-actions');
    model.thickness = 80;
    panelLayout.render();
    expect(panel.classList.contains('panel-is-narrow')).toBe(true);
    expect(ids(topHost)).toEqual(['test-trailing-separator', 'test-trailing-a', 'test-trailing-b', 'test-trailing-c']);

    model.thickness = 121;
    panelLayout.render();
    expect(panel.classList.contains('panel-is-narrow')).toBe(false);
    expect(ids(topHost)).toEqual(['test-trailing-separator', 'test-trailing-a', 'test-trailing-b', 'test-trailing-c']);

    panelLayout.getLayout().panels = panelLayout.getLayout().panels.filter((candidate) => candidate.id !== 'test-trailing-actions');
    panelLayout.render();
  });

  it('marks only the final visible left panel as flush with the page', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    const layout = panelLayout.getLayout();
    layout.panels.push({
      id: 'test-left-edge',
      name: 'Left edge',
      edge: 'left',
      thickness: 220,
      widgets: [{ id: 'test-left-edge-link', type: 'link', name: 'Edge', url: 'https://edge.example' }]
    });
    panelLayout.render();

    const sidebar = document.getElementById('sidebar');
    const extra = document.getElementById('napture-panel-test-left-edge');
    expect(extra.classList.contains('panel-dock-edge')).toBe(true);
    expect(sidebar.classList.contains('panel-dock-edge')).toBe(false);
    expect(CHROME_CSS).toMatch(/#panel-dock-left > \.chrome-panel\.panel-dock-edge\s*\{[^}]*border-right:\s*none/s);

    panelLayout.getLayout().panels = panelLayout.getLayout().panels.filter((candidate) => candidate.id !== 'test-left-edge');
    panelLayout.render();
    expect(sidebar.classList.contains('panel-dock-edge')).toBe(true);
  });

  it('lets the address bar be resized from a drag handle in the editor', () => {
    panelLayout.enterEditMode();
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

  it('keeps bookmark widget display and width when a saved layout is applied', () => {
    if (document.body.classList.contains('toolbar-customizing')) {
      sendTabContextMenuAction('customize-toolbar');
    }
    setRendererSetting('panelLayout', JSON.stringify({
      version: 4,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 44,
          widgets: [
            { id: 'brand-menu-btn', type: 'brand', enabled: true },
            { id: 'address-container', type: 'urlbar', enabled: true }
          ]
        },
        {
          id: 'panel-bookmarks',
          edge: 'bottom',
          thickness: 42,
          widgets: [
            { id: 'bookmarks', type: 'bookmarks', enabled: true, display: 'icons', width: 340 }
          ]
        }
      ]
    }));

    const bookmarks = panelLayout.getLayout().panels
      .find((panel) => panel.id === 'panel-bookmarks').widgets
      .find((widget) => widget.id === 'bookmarks');
    expect(bookmarks.display).toBe('icons');
    expect(bookmarks.width).toBe(340);

    const wrapper = document.querySelector('#napture-panel-panel-bookmarks [data-widget-id="bookmarks"]');
    expect(wrapper.dataset.display).toBe('icons');
    expect(wrapper.style.width).toBe('340px');
    expect(wrapper.style.flex).toBe('0 1 340px');

    panelLayout.reset();
  });

  it('lets the bookmarks widget be resized from a drag handle and saves the width', () => {
    if (document.body.classList.contains('toolbar-customizing')) {
      sendTabContextMenuAction('customize-toolbar');
    }
    setRendererSetting('panelLayout', JSON.stringify({
      version: 4,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 44,
          widgets: [
            { id: 'brand-menu-btn', type: 'brand', enabled: true },
            { id: 'address-container', type: 'urlbar', enabled: true }
          ]
        },
        {
          id: 'panel-bookmarks',
          edge: 'bottom',
          thickness: 42,
          widgets: [
            { id: 'bookmarks', type: 'bookmarks', enabled: true, width: 300 }
          ]
        }
      ]
    }));

    panelLayout.enterEditMode();
    const wrapper = document.querySelector('#napture-panel-panel-bookmarks [data-widget-id="bookmarks"]');
    const handle = wrapper.querySelector('.panel-widget-width-resizer');
    expect(handle).not.toBeNull();

    handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 400 }));
    window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 460 }));
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 460 }));

    expect(panelLayout.getLayout().panels
      .find((panel) => panel.id === 'panel-bookmarks').widgets
      .find((widget) => widget.id === 'bookmarks').width).toBe(360);
    expect(wrapper.style.flex).toBe('0 1 360px');
    expect(wrapper.style.width).toBe('360px');

    handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(panelLayout.getLayout().panels
      .find((panel) => panel.id === 'panel-bookmarks').widgets
      .find((widget) => widget.id === 'bookmarks').width).toBeUndefined();

    panelLayout.exitEditMode();
    panelLayout.reset();
  });

  it('marks widgets that are already placed while keeping them draggable', () => {
    document.getElementById('btn-panel-add-widget').click();
    const brandCard = document.querySelector('#customizer-palette-grid [data-catalog-id="brand-menu-btn"]');
    expect(brandCard).not.toBeNull();
    expect(brandCard.disabled).toBe(false);
    expect(brandCard.getAttribute('draggable')).toBe('true');
    expect(brandCard.hasAttribute('aria-disabled')).toBe(false);
    expect(brandCard.classList.contains('is-placed')).toBe(true);
    expect(brandCard.querySelector('.panel-palette-badge').textContent).toBe('Top');

    // Clicking a placed card selects its panel instead of adding a duplicate.
    brandCard.click();
    const brandWidgets = panelLayout.getLayout().panels
      .reduce((widgets, panel) => widgets.concat(panel.widgets), [])
      .filter((widget) => widget.id === 'brand-menu-btn');
    expect(brandWidgets).toHaveLength(1);

    const sheet = document.getElementById('panel-widget-sheet');
    expect(sheet.querySelector('.panel-sheet-footer')).toBeNull();
    expect(sheet.textContent).not.toContain('Panels can sit on every edge');
    expect(sheet.textContent).not.toContain('Click to place');
    expect(document.getElementById('panel-editor-selection')).toBeNull();
    expect(document.querySelector('#customizer-palette-grid [data-catalog-id="bookmarks-btn"]')).toBeNull();
  });

  it('moves a widget between panels by dragging its placed palette card', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    document.getElementById('btn-panel-add-widget').click();

    const card = document.querySelector('#customizer-palette-grid [data-catalog-id="downloads-btn"]');
    expect(card).not.toBeNull();
    expect(card.dataset.placedPanel).toBe('panel-top');

    const target = document.querySelector('#sidebar .sidebar-top');
    card.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    target.dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: 10 }));
    target.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: 10 }));

    const panels = panelLayout.getLayout().panels;
    expect(panels.find((panel) => panel.id === 'panel-top').widgets.some((widget) => widget.id === 'downloads-btn')).toBe(false);
    expect(panels.find((panel) => panel.id === 'panel-sidebar').widgets.some((widget) => widget.id === 'downloads-btn')).toBe(true);
    expect(document.querySelector('#sidebar [data-widget-id="downloads-btn"]')).not.toBeNull();

    // The palette re-renders with the new owner's badge and remains draggable.
    const movedCard = document.querySelector('#customizer-palette-grid [data-catalog-id="downloads-btn"]');
    expect(movedCard.dataset.placedPanel).toBe('panel-sidebar');
    expect(movedCard.getAttribute('draggable')).toBe('true');

    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('matches the drop effect to the dragged palette payload', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    document.getElementById('btn-panel-add-widget').click();

    const card = document.querySelector('#customizer-palette-grid [data-catalog-id="template-separator"]');
    expect(card).not.toBeNull();
    const target = document.querySelector('#sidebar .sidebar-top');

    const makeTransfer = () => ({
      dropEffect: 'none',
      effectAllowed: 'none',
      setData: jest.fn(),
      getData: () => '',
      setDragImage: jest.fn()
    });
    const dragEvent = (type, dataTransfer) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
      return event;
    };

    // A palette entry allows a copy; the panel drop target must not demand a
    // move, or Chromium cancels the native drop.
    const copyTransfer = makeTransfer();
    card.dispatchEvent(dragEvent('dragstart', copyTransfer));
    expect(copyTransfer.effectAllowed).toBe('copy');
    target.dispatchEvent(dragEvent('dragover', copyTransfer));
    expect(copyTransfer.dropEffect).toBe('copy');
    card.dispatchEvent(new Event('dragend', { bubbles: true }));

    // Moving an already placed widget keeps the move effect.
    const source = document.querySelector('#header-bar [data-widget-id="downloads-btn"]');
    const moveTransfer = makeTransfer();
    source.dispatchEvent(dragEvent('dragstart', moveTransfer));
    expect(moveTransfer.effectAllowed).toBe('move');
    target.dispatchEvent(dragEvent('dragover', moveTransfer));
    expect(moveTransfer.dropEffect).toBe('move');
    source.dispatchEvent(new Event('dragend', { bubbles: true }));

    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('removes the sidebar and offers it again from the Add panel menu', () => {
    panelLayout.enterEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
    const sidebar = document.getElementById('sidebar');
    sidebar.querySelector('.sidebar-top').click();

    const deleteBtn = document.getElementById('btn-panel-delete');
    expect(deleteBtn.classList.contains('is-hidden')).toBe(false);
    expect(deleteBtn.title).toBe('Remove left panel');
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
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--tabs\s*\{[^}]*flex:\s*1 1 auto/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--tabs\s*\{[^}]*min-width:\s*0/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal:has\(> \.panel-widgets > \.panel-widget--tabs\) > \.panel-widgets > \.panel-widget--spacer\s*\{[^}]*flex-grow:\s*0/s);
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

  it('switches narrow extra vertical panels to an icon-only rail', () => {
    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-extra\.chrome-panel--vertical\s*\{[^}]*container-type:\s*inline-size/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-extra\.chrome-panel--vertical\s*\{[^}]*container-name:\s*narrow-vertical-panel/s);
    expect(CHROME_CSS).toMatch(/@container\s+narrow-vertical-panel\s*\(max-width:\s*95px\)\s*\{/);

    const queryStart = CHROME_CSS.indexOf('@container narrow-vertical-panel');
    const narrowRules = CHROME_CSS.slice(queryStart, CHROME_CSS.indexOf('@container', queryStart + 1));
    expect(narrowRules).toMatch(/\.panel-widget--bookmarks \.bookmark-item\s*\{[^}]*width:\s*32px/s);
    // The rail slides the label shut instead of hiding it, so crossing into
    // the narrow layout morphs the entry rather than snapping it.
    expect(narrowRules).toMatch(/\.panel-widget--bookmarks \.bookmark-item \.tab-title\s*\{[^}]*max-width:\s*0/s);
    expect(narrowRules).toMatch(/\.panel-widget--pinned \.shortcut-btn\s*\{[^}]*width:\s*32px/s);
    // Pins use the same bare squares as the rail's tabs and bookmarks.
    expect(narrowRules).toMatch(/\.panel-widget--pinned \.shortcut-btn\s*\{[^}]*background-color:\s*transparent/s);
    expect(narrowRules).toMatch(/\.panel-widget--pinned \.shortcut-btn\.active\s*\{[^}]*background-color:\s*var\(--bg-active\)/s);
    expect(narrowRules).toMatch(/\.panel-widgets\s*\{[^}]*margin-left:\s*-9px/s);
  });

  it('keeps panel editor chrome inside a narrow rail', () => {
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.chrome-panel\.panel-is-narrow::before\s*\{[^}]*display:\s*none/s);
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.panel-is-narrow \.panel-widget:hover\s*\{[^}]*outline-offset:\s*-1px/s);
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.chrome-panel--vertical\.panel-is-narrow \.panel-widget:not\(\.panel-widget--compact\) \.panel-widget-remove\s*\{[^}]*width:\s*14px/s);
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.chrome-panel--vertical\.panel-is-narrow[\s\S]*?panel-widget-remove svg\s*\{[^}]*width:\s*10px/s);
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.chrome-panel\.panel-is-narrow\.panel-is-empty\s*\{[^}]*min-width:\s*0/s);
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.chrome-panel\.panel-is-narrow \.panel-empty-hint\s*\{[^}]*overflow:\s*hidden/s);
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.chrome-panel\.panel-is-narrow \.panel-empty-hint span\s*\{[^}]*position:\s*absolute/s);
    expect(CHROME_CSS).toMatch(/body\.panel-edit-mode \.chrome-panel\.panel-is-narrow \.panel-empty-hint::before\s*\{[^}]*content:\s*'\+'/s);
  });

  it('marks narrow extra vertical panels for compact editor chrome', () => {
    panelLayout.enterEditMode();
    document.getElementById('btn-panel-add-panel').click();
    document.querySelector('#panel-add-panel-menu [data-add-edge="left"]').click();

    const layout = panelLayout.getLayout();
    const extra = layout.panels[layout.panels.length - 1];
    const extraEl = document.getElementById('napture-panel-' + extra.id);

    extra.thickness = 100;
    panelLayout.render();
    expect(extraEl.classList.contains('panel-is-narrow')).toBe(true);
    const hint = extraEl.querySelector('.panel-empty-hint');
    expect(hint).not.toBeNull();
    expect(hint.title.length).toBeGreaterThan(0);

    extra.thickness = 121;
    panelLayout.render();
    expect(extraEl.classList.contains('panel-is-narrow')).toBe(false);

    extra.thickness = 120;
    panelLayout.render();
    expect(extraEl.classList.contains('panel-is-narrow')).toBe(true);

    document.getElementById('btn-customizer-restore-defaults').click();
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

  it('gives horizontal separators a visible line and a usable slot', () => {
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--separator\s*\{[^}]*flex:\s*0 0 9px/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--separator\s*\{[^}]*width:\s*9px/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--separator\s*\{[^}]*height:\s*auto/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--separator\s*\{[^}]*align-self:\s*stretch/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-separator-line\s*\{[^}]*height:\s*22px/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-separator-line\s*\{[^}]*background-color:\s*var\(--nb-border-strong/s);

    const panel = panelLayout.getLayout().panels.find((candidate) => candidate.id === 'panel-top');
    panel.widgets.push({ id: 'test-horizontal-separator', type: 'separator', enabled: true });
    panelLayout.render();
    const separator = document.querySelector('#header-bar [data-widget-id="test-horizontal-separator"]');
    expect(separator).not.toBeNull();
    expect(separator.classList.contains('panel-widget--separator')).toBe(true);
    expect(separator.querySelector('.panel-separator-line')).not.toBeNull();
    panel.widgets = panel.widgets.filter((widget) => widget.id !== 'test-horizontal-separator');
    panelLayout.render();
  });

  it('gives vertical and sidebar separators a visible line', () => {
    // The subtle border token is 8% white, which disappears as a 1px line in
    // the sidebar. Vertical separators use the same strengthened border as the
    // horizontal ones.
    expect(CHROME_CSS).toMatch(/\.panel-separator-line\s*\{[^}]*background-color:\s*var\(--nb-border-strong/s);
    const verticalRule = CHROME_CSS.match(/\.chrome-panel--vertical > \.panel-widgets \.panel-separator-line,[\s\S]*?#sidebar \.sidebar-top \.panel-separator-line\s*\{[^}]*\}/s);
    expect(verticalRule).not.toBeNull();
    expect(verticalRule[0]).toContain('width: 100%');
    expect(verticalRule[0]).toContain('height: 1px');
  });

  it('positions the widgets sheet between the panels and the editor bar', () => {
    const rule = CHROME_CSS.match(/\.panel-sheet\s*\{[^}]*\}/s);
    expect(rule).not.toBeNull();
    expect(rule[0]).toContain('right: calc(20px + var(--panel-editor-right-offset, 0px))');
    expect(rule[0]).toContain('top: calc(20px + var(--panel-editor-top-offset, 38px))');
    expect(rule[0]).toContain('bottom: calc(76px + var(--panel-editor-bottom-offset, 0px))');
    expect(rule[0]).toContain('max-width: calc(100vw - 40px - var(--panel-editor-left-offset, 0px) - var(--panel-editor-right-offset, 0px))');

    const topDock = document.getElementById('panel-dock-top');
    const original = topDock.getBoundingClientRect;
    topDock.getBoundingClientRect = () => ({ width: 1200, height: 80, top: 0, left: 0, right: 1200, bottom: 80 });
    panelLayout.render();
    expect(document.getElementById('toolbar-customizer-workspace').style.getPropertyValue('--panel-editor-top-offset')).toBe('80px');
    topDock.getBoundingClientRect = original;
    panelLayout.render();
  });

  it('styles the editor surface like the native Napture menu, without glass or shadow', () => {
    expect(CHROME_CSS).toMatch(/\.panel-editor-bar\s*\{[^}]*background:\s*var\(--nb-popup-bg/s);
    expect(CHROME_CSS).toMatch(/\.panel-editor-bar\s*\{[^}]*box-shadow:\s*none/s);
    expect(CHROME_CSS).not.toMatch(/\.panel-editor-bar\s*\{[^}]*backdrop-filter:\s*blur/s);
    expect(CHROME_CSS).toMatch(/\.panel-sheet\s*\{[^}]*box-shadow:\s*none/s);
  });

  it('shows an instant widget tooltip with remove and configure actions', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    const tabs = document.querySelector('#sidebar [data-widget-id="tabs"]');
    tabs.dispatchEvent(new MouseEvent('mouseenter'));
    const tooltip = document.getElementById('panel-widget-tooltip');
    expect(tooltip).not.toBeNull();
    expect(tooltip.classList.contains('hidden')).toBe(false);
    expect(tooltip.querySelector('.panel-widget-tooltip-name').textContent).toBe('Tabs');
    expect(tooltip.querySelector('[data-tooltip-configure]').classList.contains('hidden')).toBe(false);
    expect(tooltip.querySelector('[data-tooltip-remove]').classList.contains('hidden')).toBe(false);

    // Required widgets can be configured but never removed.
    const address = document.querySelector('#header-bar [data-widget-id="address-container"]');
    address.dispatchEvent(new MouseEvent('mouseenter'));
    expect(tooltip.querySelector('[data-tooltip-remove]').classList.contains('hidden')).toBe(true);
    expect(tooltip.querySelector('[data-tooltip-configure]').classList.contains('hidden')).toBe(false);

    // A plain button only offers remove.
    const downloads = document.querySelector('#header-bar [data-widget-id="downloads-btn"]');
    downloads.dispatchEvent(new MouseEvent('mouseenter'));
    expect(tooltip.querySelector('[data-tooltip-configure]').classList.contains('hidden')).toBe(true);
    expect(tooltip.querySelector('[data-tooltip-remove]').classList.contains('hidden')).toBe(false);

    tooltip.querySelector('[data-tooltip-remove]').click();
    expect(panelLayout.getLayout().panels[0].widgets.some((widget) => widget.id === 'downloads-btn')).toBe(false);

    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('moves the widget tooltip away from neighbouring widgets', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    const tabs = document.querySelector('#sidebar [data-widget-id="tabs"]');
    const pinned = document.querySelector('#sidebar [data-widget-id="pinned"]');
    tabs.getBoundingClientRect = () => ({ left: 0, top: 100, right: 220, bottom: 140, width: 220, height: 40, x: 0, y: 100 });
    pinned.getBoundingClientRect = () => ({ left: 0, top: 40, right: 220, bottom: 80, width: 220, height: 40, x: 0, y: 40 });
    tabs.dispatchEvent(new MouseEvent('mouseenter'));

    const tooltip = document.getElementById('panel-widget-tooltip');
    const placed = () => ({
      left: parseFloat(tooltip.style.left),
      top: parseFloat(tooltip.style.top),
      right: parseFloat(tooltip.style.left) + 170,
      bottom: parseFloat(tooltip.style.top) + 32
    });
    let spot = placed();
    // The right side is free, so the chip sits beside the sidebar instead of
    // covering the pinned widget above or the tabs widget itself.
    expect(spot.left).toBeGreaterThanOrEqual(220);
    expect(spot.right).toBeLessThanOrEqual(window.innerWidth - 8);
    expect(spot.top).toBeGreaterThanOrEqual(100);
    expect(spot.bottom).toBeLessThanOrEqual(140);

    // In a top bar the right side is occupied by the next widget, so the chip
    // drops below the bar instead of covering the address bar or downloads.
    const address = document.querySelector('#header-bar [data-widget-id="address-container"]');
    const downloads = document.querySelector('#header-bar [data-widget-id="downloads-btn"]');
    address.getBoundingClientRect = () => ({ left: 300, top: 4, right: 600, bottom: 40, width: 300, height: 36, x: 300, y: 4 });
    downloads.getBoundingClientRect = () => ({ left: 608, top: 0, right: 720, bottom: 48, width: 112, height: 48, x: 608, y: 0 });
    address.dispatchEvent(new MouseEvent('mouseenter'));

    spot = placed();
    expect(spot.top).toBeGreaterThanOrEqual(48);
    expect(spot.left).toBeLessThan(608);

    // Even at the bottom-right corner, where every side candidate needs to be
    // clamped, the chip stays off the widget being hovered. Restart editing so
    // the previous chip is hidden before the new widget is measured.
    panelLayout.exitEditMode();
    panelLayout.enterEditMode();
    const newtab = document.querySelector('#sidebar [data-widget-id="newtab-btn"]');
    const newtabRect = { left: 1000, top: 700, right: 1040, bottom: 740, width: 40, height: 40, x: 1000, y: 700 };
    newtab.getBoundingClientRect = () => newtabRect;
    newtab.dispatchEvent(new MouseEvent('mouseenter'));
    spot = placed();
    expect(
      spot.right <= newtabRect.left || spot.left >= newtabRect.right ||
      spot.bottom <= newtabRect.top || spot.top >= newtabRect.bottom
    ).toBe(true);

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('keeps the widget chip reachable while crossing neighbouring widgets', () => {
    jest.useFakeTimers();
    try {
      document.getElementById('btn-customizer-restore-defaults').click();
      panelLayout.enterEditMode();

      const tabs = document.querySelector('#sidebar [data-widget-id="tabs"]');
      const pinned = document.querySelector('#sidebar [data-widget-id="pinned"]');
      tabs.dispatchEvent(new MouseEvent('mouseenter'));
      const tooltip = document.getElementById('panel-widget-tooltip');
      const name = () => tooltip.querySelector('.panel-widget-tooltip-name').textContent;
      expect(name()).toBe('Tabs');

      // The chip covers the pinned widget in this cramped layout. Crossing the
      // covered widget on the way to the action buttons must not swap the chip.
      const pinnedRect = { left: 0, top: 40, right: 220, bottom: 80, width: 220, height: 40, x: 0, y: 40 };
      pinned.getBoundingClientRect = () => pinnedRect;
      tooltip.getBoundingClientRect = () => ({ left: 10, top: 48, right: 180, bottom: 80, width: 170, height: 32, x: 10, y: 48 });
      pinned.dispatchEvent(new MouseEvent('mouseenter'));
      expect(name()).toBe('Tabs');
      expect(tooltip.classList.contains('hidden')).toBe(false);

      tooltip.dispatchEvent(new MouseEvent('mouseenter'));
      tabs.dispatchEvent(new MouseEvent('mouseleave'));
      jest.advanceTimersByTime(500);
      expect(tooltip.classList.contains('hidden')).toBe(false);
      tooltip.querySelector('[data-tooltip-configure]').click();
      expect(document.getElementById('panel-widget-config').classList.contains('hidden')).toBe(false);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

      tooltip.dispatchEvent(new MouseEvent('mouseleave'));
      jest.advanceTimersByTime(500);
      expect(tooltip.classList.contains('hidden')).toBe(true);

      panelLayout.exitEditMode();
      document.getElementById('btn-customizer-restore-defaults').click();
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows the widget chip for layout separators', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    const separator = document.querySelector('#sidebar [data-widget-type="separator"]');
    expect(separator).not.toBeNull();
    separator.dispatchEvent(new MouseEvent('mouseenter'));

    const tooltip = document.getElementById('panel-widget-tooltip');
    expect(tooltip.classList.contains('hidden')).toBe(false);
    expect(tooltip.querySelector('.panel-widget-tooltip-name').textContent).toMatch(/separator/i);
    // A separator has nothing to configure, but it can always be removed.
    expect(tooltip.querySelector('[data-tooltip-configure]').classList.contains('hidden')).toBe(true);
    expect(tooltip.querySelector('[data-tooltip-remove]').classList.contains('hidden')).toBe(false);

    const sidebarWidgets = () => panelLayout.getLayout().panels
      .find((panel) => panel.id === 'panel-sidebar').widgets;
    expect(sidebarWidgets().some((widget) => widget.id === separator.dataset.widgetId)).toBe(true);
    tooltip.querySelector('[data-tooltip-remove]').click();
    expect(sidebarWidgets().some((widget) => widget.id === separator.dataset.widgetId)).toBe(false);

    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('scales the selected panel from the panel configuration bar', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    const range = document.getElementById('panel-size-range');
    const value = document.getElementById('panel-size-value');
    expect(range).not.toBeNull();
    expect(value).not.toBeNull();
    expect(Number(range.min)).toBe(24);
    expect(Number(range.max)).toBe(320);
    expect(value.textContent).toBe('48');

    range.value = '96';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    let top = panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-top');
    expect(top.thickness).toBe(96);
    expect(document.getElementById('header-bar').style.height).toBe('96px');
    expect(value.textContent).toBe('96');

    range.dispatchEvent(new Event('change', { bubbles: true }));
    let saved = JSON.parse(localStorage.getItem('napture-panel-layout'));
    expect(saved.panels.find((panel) => panel.id === 'panel-top').thickness).toBe(96);

    // Selecting the sidebar retargets the slider and switches to its width
    // limits instead of the compact panel limits.
    document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(Number(range.min)).toBe(140);
    expect(Number(range.max)).toBe(520);
    expect(range.value).toBe('240');
    expect(value.textContent).toBe('240');

    range.value = '300';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    range.dispatchEvent(new Event('change', { bubbles: true }));
    saved = JSON.parse(localStorage.getItem('napture-panel-layout'));
    expect(saved.panels.find((panel) => panel.id === 'panel-sidebar').thickness).toBe(300);
    expect(value.textContent).toBe('300');

    // Selecting another panel and coming back reads the controller's live
    // sidebar width, proving the sidebar size survived the hand-off.
    document.getElementById('header-bar').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(range.value).toBe('300');
    expect(value.textContent).toBe('300');

    range.value = '240';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    range.dispatchEvent(new Event('change', { bubbles: true }));
    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('steps the selected panel size by one pixel', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    const value = document.getElementById('panel-size-value');
    const range = document.getElementById('panel-size-range');
    const decrease = document.getElementById('btn-panel-size-decrease');
    const increase = document.getElementById('btn-panel-size-increase');
    const topThickness = () => panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-top').thickness;
    expect(decrease).not.toBeNull();
    expect(increase).not.toBeNull();
    expect(value.textContent).toBe('48');

    increase.click();
    expect(topThickness()).toBe(49);
    expect(value.textContent).toBe('49');
    expect(range.value).toBe('49');

    decrease.click();
    expect(topThickness()).toBe(48);
    expect(value.textContent).toBe('48');

    // The stepper follows the sidebar's own limits and live width.
    document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(value.textContent).toBe('240');
    increase.click();
    expect(value.textContent).toBe('241');
    expect(JSON.parse(localStorage.getItem('napture-panel-layout')).panels.find((panel) => panel.id === 'panel-sidebar').thickness).toBe(241);

    // Stepping stops at the panel limit.
    range.value = '520';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    increase.click();
    expect(value.textContent).toBe('520');

    range.value = '240';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    range.dispatchEvent(new Event('change', { bubbles: true }));
    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('scales the chrome inside a resized panel', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    const header = document.getElementById('header-bar');
    const range = document.getElementById('panel-size-range');
    // 48px is the 44px design reference scaled slightly up.
    expect(header.style.getPropertyValue('--panel-scale')).toBe('1.091');

    range.value = '24';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    expect(header.style.getPropertyValue('--panel-scale')).toBe('0.55');

    // The controls inside the bar use the variable rather than fixed sizes.
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--tabs \.tab,[\s\S]*?height:\s*calc\(32px \* var\(--panel-scale/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel \.nav-btn\s*\{[^}]*width:\s*calc\(32px \* var\(--panel-scale/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel #address-container\s*\{[^}]*height:\s*calc\(36px \* var\(--panel-scale/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel \.tab-title\s*\{[^}]*font-size:\s*max\(9px, calc\(13px \* var\(--panel-scale/s);

    // Gutters and gaps stay on one constant grid, so a scaled top bar and a
    // scaled sidebar still start their widgets on the same line. Horizontal
    // panels own their side gutter on the panel itself, which keeps the widget
    // host (and its drop outline) edge to edge in every bar.
    expect(CHROME_CSS).toMatch(/#header-bar\.chrome-panel--horizontal\s*\{[^}]*padding-left:\s*12px/s);
    expect(CHROME_CSS).toMatch(/#header-bar\.chrome-panel--horizontal\s*\{[^}]*padding-right:\s*12px/s);
    expect(CHROME_CSS).toMatch(/#header-bar > \.panel-widgets\s*\{[^}]*padding:\s*0 12px/s);
    expect(CHROME_CSS).toMatch(/#header-bar\.chrome-panel--horizontal > \.panel-widgets\s*\{[^}]*padding:\s*0[;}]/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-extra\.chrome-panel--horizontal\s*\{[^}]*padding:\s*0 12px/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-extra\.chrome-panel--vertical\s*\{[^}]*padding:\s*12px/s);
    expect(CHROME_CSS).toMatch(/#sidebar\s*\{[^}]*padding:\s*12px/s);
    expect(CHROME_CSS).not.toMatch(/gap:\s*calc\(4px \* var\(--panel-scale/);

    // The sidebar follows its live width instead of the thickness slider.
    document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.getElementById('sidebar').style.getPropertyValue('--panel-scale')).toBe('1');
    range.value = '300';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.getElementById('sidebar').style.getPropertyValue('--panel-scale')).toBe('1.25');

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('toggles the page-facing panel border from the panel settings popover', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    const header = document.getElementById('header-bar');
    expect(header.classList.contains('panel-border-on')).toBe(true);

    document.getElementById('btn-panel-config').click();
    const config = document.getElementById('panel-config');
    expect(config.classList.contains('hidden')).toBe(false);
    expect(config.querySelector('.panel-widget-config-title').textContent).toBe('Top bar');

    const toggle = config.querySelector('#panel-config-border');
    expect(toggle.checked).toBe(true);
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(header.classList.contains('panel-border-off')).toBe(true);
    expect(JSON.parse(localStorage.getItem('napture-panel-layout')).panels[0].border).toBe(false);

    // Escape closes the popover, and selecting another panel retargets it.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(config.classList.contains('hidden')).toBe(true);
    document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    expect(config.querySelector('.panel-widget-config-title').textContent).toBe('Left panel');
    expect(document.getElementById('sidebar').classList.contains('panel-border-on')).toBe(true);

    const sidebarToggle = config.querySelector('#panel-config-border');
    sidebarToggle.checked = false;
    sidebarToggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.getElementById('sidebar').classList.contains('panel-border-off')).toBe(true);
    expect(JSON.parse(localStorage.getItem('napture-panel-layout')).panels.find((panel) => panel.id === 'panel-sidebar').border).toBe(false);

    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-border-on\[data-edge="top"\]::after\s*\{[^}]*bottom:\s*0/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-border-on\[data-edge="top"\]\s*\{[^}]*border-bottom-color:\s*transparent/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-border-on::after\s*\{[^}]*background-color:\s*var\(--nb-border-strong\)/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-border-off,[\s\S]*?\{[^}]*border-color:\s*transparent !important/s);

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('auto-hides any panel from its settings popover and reveals it at the edge', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const config = document.getElementById('panel-config');
    const sidebar = document.getElementById('sidebar');
    const header = document.getElementById('header-bar');

    document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    let toggle = config.querySelector('#panel-config-auto-hide');
    expect(toggle).not.toBeNull();
    expect(toggle.checked).toBe(false);
    expect(config.querySelector('.panel-widget-config-label:last-of-type').textContent).toBe('Behavior');

    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-sidebar').autoHide).toBe(true);
    expect(JSON.parse(localStorage.getItem('napture-panel-layout')).panels.find((panel) => panel.id === 'panel-sidebar').autoHide).toBe(true);
    // Auto-hide rests while the editor is open so every panel stays editable.
    expect(sidebar.classList.contains('panel-auto-hide')).toBe(false);

    panelLayout.exitEditMode();
    expect(sidebar.classList.contains('panel-auto-hide')).toBe(true);
    expect(sidebar.classList.contains('panel-auto-hide-inflow')).toBe(false);
    expect(document.getElementById('panel-dock-left').dataset.autoHidePeek).toBe('true');
    let trigger = document.querySelector('.panel-autohide-trigger[data-edge="left"]');
    expect(trigger.classList.contains('is-visible')).toBe(true);

    trigger.dispatchEvent(new MouseEvent('mouseenter'));
    expect(sidebar.classList.contains('panel-auto-hide-inflow')).toBe(true);
    expect(sidebar.classList.contains('panel-auto-hide-shown')).toBe(true);
    expect(document.getElementById('panel-dock-left').dataset.autoHidePeek).toBeUndefined();
    expect(trigger.classList.contains('is-visible')).toBe(false);

    // Re-enabling the editor closes the hidden panels and shows every switch.
    panelLayout.enterEditMode();
    expect(sidebar.classList.contains('panel-auto-hide')).toBe(false);
    header.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    expect(config.querySelector('#panel-config-sidebar-cutoff')).not.toBeNull();
    toggle = config.querySelector('#panel-config-auto-hide');
    expect(toggle).not.toBeNull();
    expect(toggle.checked).toBe(false);
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-top').autoHide).toBe(true);

    panelLayout.exitEditMode();
    expect(header.classList.contains('panel-auto-hide')).toBe(true);
    expect(header.classList.contains('panel-auto-hide-inflow')).toBe(false);
    // A hidden top bar cannot be the titlebar until it slides back in.
    expect(header.classList.contains('panel-window-drag')).toBe(false);
    expect(document.getElementById('panel-dock-top').dataset.autoHidePeek).toBe('true');
    trigger = document.querySelector('.panel-autohide-trigger[data-edge="top"]');
    expect(trigger.classList.contains('is-visible')).toBe(true);
    trigger.dispatchEvent(new MouseEvent('mouseenter'));
    expect(header.classList.contains('panel-auto-hide-inflow')).toBe(true);
    expect(header.classList.contains('panel-auto-hide-shown')).toBe(true);
    // Moving the window from the top must work again once the bar is open.
    expect(header.classList.contains('panel-window-drag')).toBe(true);
    expect(document.getElementById('panel-dock-top').dataset.autoHidePeek).toBeUndefined();
    expect(document.getElementById('panel-dock-left').dataset.autoHidePeek).toBe('true');

    // A reload reads the saved flags back and starts the panels hidden again.
    panelLayout.getLayout().panels.forEach((panel) => { panel.autoHide = false; });
    panelLayout.syncFromSettings();
    expect(panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-top').autoHide).toBe(true);
    expect(panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-sidebar').autoHide).toBe(true);
    expect(header.classList.contains('panel-auto-hide-inflow')).toBe(false);
    expect(sidebar.classList.contains('panel-auto-hide-inflow')).toBe(false);

    // Same float, peek and transitions as Zen compact mode.
    expect(DESIGN_SYSTEM_CSS).toMatch(/--nb-autohide-float:\s*6px/);
    expect(DESIGN_SYSTEM_CSS).toMatch(/--nb-autohide-peek:\s*calc\(var\(--nb-autohide-float\) \/ 2 \+ 1px\)/);
    expect(CHROME_CSS).toMatch(/transition:\s*translate 0\.25s var\(--nb-autohide-show-ease\)/);
    expect(CHROME_CSS).toMatch(/transition:\s*translate 0\.15s ease/);
    expect(DESIGN_SYSTEM_CSS).toMatch(/--nb-autohide-show-ease:\s*linear\(0 0%,/);
    expect(CHROME_CSS).toMatch(/\.panel-auto-hide:not\(\.panel-auto-hide-inflow\)\[data-edge="left"\]\s*\{[^}]*translate:\s*calc\(-100% \+ var\(--nb-autohide-peek\)\)/s);
    expect(CHROME_CSS).toMatch(/\.panel-auto-hide:not\(\.panel-auto-hide-inflow\)\[data-edge="right"\]\s*\{[^}]*translate:\s*calc\(100% - var\(--nb-autohide-peek\)\)/s);
    expect(CHROME_CSS).toMatch(/\.panel-auto-hide:not\(\.panel-auto-hide-inflow\)\[data-edge="top"\]\s*\{[^}]*translate:\s*0 calc\(-100% \+ var\(--nb-autohide-peek\)\)/s);
    expect(CHROME_CSS).toMatch(/\.panel-auto-hide:not\(\.panel-auto-hide-inflow\)\[data-edge="bottom"\]\s*\{[^}]*translate:\s*0 calc\(100% - var\(--nb-autohide-peek\)\)/s);
    expect(CHROME_CSS).toMatch(/#panel-dock-left\[data-auto-hide-peek="true"\][\s\S]*?width:\s*var\(--nb-autohide-peek\)/);
    expect(CHROME_CSS).toMatch(/\.panel-autohide-trigger\[data-edge="top"\]\s*\{[^}]*-webkit-app-region:\s*drag !important;/s);
    // Panel-specific rules such as #header-bar's position and transition must
    // not win over the auto-hide animation for any panel.
    expect(CHROME_CSS).toMatch(/#panel-dock-top > \.chrome-panel\.panel-auto-hide:not\(\.panel-auto-hide-inflow\)[\s\S]*?\{[^}]*position:\s*fixed !important;/);
    expect(CHROME_CSS).toMatch(/transition:\s*translate 0\.15s ease, visibility 0\.15s ease !important/);
    expect(CHROME_CSS).toMatch(/transition:\s*translate 0\.25s var\(--nb-autohide-show-ease\) !important/);
    expect(CHROME_CSS).toMatch(/\.chrome-panel\.panel-auto-hide\.panel-auto-hide-inflow\.panel-auto-hide-measure,\s*#sidebar\.panel-auto-hide\.panel-auto-hide-inflow\.panel-auto-hide-measure\s*\{\s*transition:\s*none !important;/);

    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.exitEditMode();
    expect(document.querySelector('.panel-autohide-trigger.is-visible')).toBeNull();
    expect(document.getElementById('panel-dock-left').dataset.autoHidePeek).toBeUndefined();
    expect(document.getElementById('panel-dock-top').dataset.autoHidePeek).toBeUndefined();
  });

  it('opens a hidden panel when the main process reports a pointer at the window edge', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.exitEditMode();
    panelLayout.enterEditMode();
    const sidebar = document.getElementById('sidebar');
    document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    const toggle = document.querySelector('#panel-config-auto-hide');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    panelLayout.exitEditMode();

    expect(sidebar.classList.contains('panel-auto-hide-inflow')).toBe(false);
    sendAutoHideEdgeHover('right');
    expect(sidebar.classList.contains('panel-auto-hide-inflow')).toBe(false);
    sendAutoHideEdgeHover('left');
    expect(sidebar.classList.contains('panel-auto-hide-inflow')).toBe(true);
    expect(sidebar.classList.contains('panel-auto-hide-shown')).toBe(true);
    expect(document.querySelector('.panel-autohide-trigger[data-edge="left"]').classList.contains('is-visible')).toBe(false);

    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.exitEditMode();
  });

  it('keeps an auto-hide panel open while the pointer sits on its blank drag area', () => {
    jest.useFakeTimers();
    const header = document.getElementById('header-bar');
    try {
      document.getElementById('btn-customizer-restore-defaults').click();
      panelLayout.exitEditMode();
      panelLayout.enterEditMode();
      header.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      document.getElementById('btn-panel-config').click();
      const toggle = document.querySelector('#panel-config-auto-hide');
      toggle.checked = true;
      toggle.dispatchEvent(new Event('change', { bubbles: true }));
      panelLayout.exitEditMode();

      header.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1200, bottom: 48, width: 1200, height: 48 });
      const trigger = document.querySelector('.panel-autohide-trigger[data-edge="top"]');
      trigger.dispatchEvent(new MouseEvent('mouseenter'));
      expect(header.classList.contains('panel-auto-hide-inflow')).toBe(true);
      jest.advanceTimersByTime(16);
      expect(header.classList.contains('panel-auto-hide-shown')).toBe(true);

      // A page hover starts the close timer, then the real cursor poll reports
      // the pointer on blank header space. Drag regions fire no mousemove or
      // :hover, so this poll is the only signal that keeps the panel open.
      sendAutoHidePointerOverPage();
      sendAutoHidePointerPosition({ x: 900, y: 24 });
      jest.advanceTimersByTime(400);
      expect(header.classList.contains('panel-auto-hide-inflow')).toBe(true);
      expect(header.classList.contains('panel-auto-hide-shown')).toBe(true);

      // Once the cursor is over the page, the next poll starts the close.
      sendAutoHidePointerPosition({ x: 600, y: 300 });
      jest.advanceTimersByTime(400);
      expect(header.classList.contains('panel-auto-hide-inflow')).toBe(false);
      expect(header.classList.contains('panel-auto-hide-shown')).toBe(false);
    } finally {
      delete header.getBoundingClientRect;
      document.getElementById('btn-customizer-restore-defaults').click();
      panelLayout.exitEditMode();
      jest.useRealTimers();
    }
  });

  it('keeps an auto-hide panel open while a native or inline popup is open', () => {
    jest.useFakeTimers();
    const header = document.getElementById('header-bar');
    const popup = document.getElementById('omnibar-downloads-popup');
    try {
      document.getElementById('btn-customizer-restore-defaults').click();
      panelLayout.exitEditMode();
      panelLayout.enterEditMode();
      header.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      document.getElementById('btn-panel-config').click();
      const toggle = document.querySelector('#panel-config-auto-hide');
      toggle.checked = true;
      toggle.dispatchEvent(new Event('change', { bubbles: true }));
      panelLayout.exitEditMode();

      header.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1200, bottom: 48, width: 1200, height: 48 });
      const trigger = document.querySelector('.panel-autohide-trigger[data-edge="top"]');
      trigger.dispatchEvent(new MouseEvent('mouseenter'));
      jest.advanceTimersByTime(16);
      expect(header.classList.contains('panel-auto-hide-shown')).toBe(true);

      // A native popup reports open while the pointer starts a close timer.
      // The open popup must cancel that timer and keep the panel visible.
      sendAutoHidePointerOverPage();
      sendAutoHidePopupOpen(true);
      sendAutoHidePointerPosition({ x: 600, y: 300 });
      jest.advanceTimersByTime(400);
      expect(header.classList.contains('panel-auto-hide-inflow')).toBe(true);
      expect(header.classList.contains('panel-auto-hide-shown')).toBe(true);

      // Closing the native popup lets the pointer over the page hide it again.
      sendAutoHidePopupOpen(false);
      sendAutoHidePointerPosition({ x: 600, y: 300 });
      jest.advanceTimersByTime(400);
      expect(header.classList.contains('panel-auto-hide-inflow')).toBe(false);
      expect(header.classList.contains('panel-auto-hide-shown')).toBe(false);

      // DOM popups hold the panel through the same path.
      trigger.dispatchEvent(new MouseEvent('mouseenter'));
      jest.advanceTimersByTime(16);
      popup.classList.remove('hidden');
      sendAutoHidePointerPosition({ x: 600, y: 300 });
      jest.advanceTimersByTime(400);
      expect(header.classList.contains('panel-auto-hide-inflow')).toBe(true);
      expect(header.classList.contains('panel-auto-hide-shown')).toBe(true);

      popup.classList.add('hidden');
      sendAutoHidePointerPosition({ x: 600, y: 300 });
      jest.advanceTimersByTime(400);
      expect(header.classList.contains('panel-auto-hide-inflow')).toBe(false);
      expect(header.classList.contains('panel-auto-hide-shown')).toBe(false);
    } finally {
      popup.classList.add('hidden');
      delete header.getBoundingClientRect;
      document.getElementById('btn-customizer-restore-defaults').click();
      panelLayout.exitEditMode();
      jest.useRealTimers();
    }
  });

  it('moves the native page view each frame while an auto-hide panel opens', () => {
    const placeholder = document.getElementById('viewport-placeholder');
    const sidebar = document.getElementById('sidebar');
    const leftDock = document.getElementById('panel-dock-left');
    const originalRaf = window.requestAnimationFrame;
    const originalCancel = window.cancelAnimationFrame;
    let frames = [];
    const flushFrame = () => {
      const pending = frames;
      frames = [];
      pending.forEach((cb) => cb(16));
    };
    try {
      window.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
      window.cancelAnimationFrame = () => {};
      window.naptureAPI.resizeViewContents = jest.fn();
      placeholder.getBoundingClientRect = () => (leftDock.dataset.autoHidePeek === 'true'
        ? { left: 4, top: 0, right: 1200, bottom: 800, width: 1196, height: 800 }
        : { left: 240, top: 0, right: 1200, bottom: 800, width: 960, height: 800 });
      let progress = 0;
      sidebar.getBoundingClientRect = () => {
        if (sidebar.classList.contains('panel-auto-hide-measure') &&
            !sidebar.style.getPropertyValue('--nb-autohide-dx')) {
          return { left: 0, top: 0, right: 240, bottom: 800, width: 240, height: 800 };
        }
        if (!sidebar.classList.contains('panel-auto-hide-inflow')) {
          return { left: -236, top: 0, right: 4, bottom: 800, width: 240, height: 800 };
        }
        const right = 4 + progress * 236;
        return { left: right - 240, top: 0, right: right, bottom: 800, width: 240, height: 800 };
      };

      document.getElementById('btn-customizer-restore-defaults').click();
      panelLayout.enterEditMode();
      document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      document.getElementById('btn-panel-config').click();
      const toggle = document.querySelector('#panel-config-auto-hide');
      toggle.checked = true;
      toggle.dispatchEvent(new Event('change', { bubbles: true }));
      panelLayout.exitEditMode();

      const trigger = document.querySelector('.panel-autohide-trigger[data-edge="left"]');
      trigger.dispatchEvent(new MouseEvent('mouseenter'));
      expect(window.naptureAPI.resizeViewContents).toHaveBeenCalledWith({ x: 4, y: 0, width: 1196, height: 800 });
      expect(sidebar.style.getPropertyValue('--nb-autohide-dx')).toBe('-236px');

      // First frame commits the hidden offset, then the panel starts moving.
      flushFrame();
      progress = 0.5;
      flushFrame();
      expect(window.naptureAPI.resizeViewContents).toHaveBeenCalledWith({ x: 122, y: 0, width: 1078, height: 800 });
    } finally {
      document.getElementById('btn-customizer-restore-defaults').click();
      panelLayout.exitEditMode();
      window.requestAnimationFrame = originalRaf;
      window.cancelAnimationFrame = originalCancel;
      delete window.naptureAPI.resizeViewContents;
      delete placeholder.getBoundingClientRect;
      delete sidebar.getBoundingClientRect;
    }
  });

  it('moves a side page and its frame each frame while an auto-hide panel opens', () => {
    const placeholder = document.getElementById('viewport-placeholder');
    const header = document.getElementById('header-bar');
    const topDock = document.getElementById('panel-dock-top');
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const originalRaf = window.requestAnimationFrame;
    const originalCancel = window.cancelAnimationFrame;
    const originalOpenSidePage = window.naptureAPI.openSidePage;
    const originalSetSidePageBounds = window.naptureAPI.setSidePageBounds;
    const originalResizeViewContents = window.naptureAPI.resizeViewContents;
    const originalCloseSidePage = window.naptureAPI.closeSidePage;
    let frames = [];
    const flushFrame = () => {
      const pending = frames;
      frames = [];
      pending.forEach((cb) => cb(16));
    };
    let progress = 0;
    let sidePage = null;
    let body = null;
    try {
      window.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
      window.cancelAnimationFrame = () => {};
      window.naptureAPI.openSidePage = jest.fn();
      window.naptureAPI.setSidePageBounds = jest.fn();
      window.naptureAPI.resizeViewContents = jest.fn();
      window.naptureAPI.closeSidePage = jest.fn();

      placeholder.getBoundingClientRect = () => (topDock.dataset.autoHidePeek === 'true'
        ? { left: 0, top: 4, right: vw, bottom: vh, width: vw, height: vh - 4 }
        : { left: 0, top: 48, right: vw, bottom: vh, width: vw, height: vh - 48 });
      header.getBoundingClientRect = () => {
        if (header.classList.contains('panel-auto-hide-measure') &&
            !header.style.getPropertyValue('--nb-autohide-dy')) {
          return { left: 0, top: 0, right: vw, bottom: 48, width: vw, height: 48 };
        }
        if (!header.classList.contains('panel-auto-hide-inflow')) {
          return { left: 0, top: -44, right: vw, bottom: 4, width: vw, height: 48 };
        }
        const bottom = 4 + progress * 44;
        return { left: 0, top: bottom - 48, right: vw, bottom: bottom, width: vw, height: 48 };
      };

      document.getElementById('btn-customizer-restore-defaults').click();
      panelLayout.exitEditMode();
      const layout = panelLayout.getLayout();
      layout.panels[0].widgets.push({
        id: 'test-side-link',
        type: 'link',
        name: 'Side page',
        url: 'https://example.com',
        openInSidebar: true,
        sidebarSide: 'right'
      });
      layout.panels[0].autoHide = true;
      panelLayout.render();
      expect(header.classList.contains('panel-auto-hide')).toBe(true);
      expect(header.classList.contains('panel-auto-hide-inflow')).toBe(false);

      const linkButton = document.querySelector('#panel-link-test-side-link');
      expect(linkButton).not.toBeNull();
      linkButton.click();
      sidePage = document.getElementById('side-page');
      expect(sidePage).not.toBeNull();
      body = sidePage.querySelector('.side-page-body');
      // Match a real browser: the DOM frame is at the final dock layout while
      // the panel is open, and at the compact edge layout while it is hidden.
      body.getBoundingClientRect = () => {
        const match = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(sidePage.style.transform || '');
        const dx = match ? Number(match[1]) : 0;
        const dy = match ? Number(match[2]) : 0;
        const heightMatch = /calc\(100% ([+-])\s*([\d.]+)px\)/.exec(sidePage.style.height || '');
        const extra = heightMatch
          ? (heightMatch[1] === '+' ? 1 : -1) * Number(heightMatch[2])
          : 0;
        const naturalTop = topDock.dataset.autoHidePeek === 'true' ? 46 : 90;
        return {
          left: vw - 352 + dx,
          top: naturalTop + dy,
          right: vw - 12 + dx,
          bottom: vh - 12 + dy + extra,
          width: 340,
          height: (vh - 12 - naturalTop) + extra
        };
      };

      frames = [];
      const trigger = document.querySelector('.panel-autohide-trigger[data-edge="top"]');
      trigger.dispatchEvent(new MouseEvent('mouseenter'));
      expect(window.naptureAPI.resizeViewContents).toHaveBeenCalledWith({ x: 0, y: 4, width: vw, height: vh - 4 });

      flushFrame();
      progress = 0.5;
      flushFrame();
      expect(window.naptureAPI.resizeViewContents).toHaveBeenCalledWith({ x: 0, y: 26, width: vw, height: vh - 26 });
      expect(window.naptureAPI.setSidePageBounds).toHaveBeenCalledWith({
        x: vw - 352,
        y: 68,
        width: 340,
        height: vh - 80
      });
      expect(sidePage.style.transform).toBe('translate(0px, -22px)');
      expect(sidePage.style.height).toBe('calc(100% + 22px)');
      expect(document.body.classList.contains('is-side-page-auto-hide-moving')).toBe(true);
      const sidebar = document.getElementById('sidebar');
      expect(sidebar.style.transform).toBe('translate(0px, -22px)');
      expect(sidebar.style.height).toBe('calc(100% + 22px)');
      expect(document.body.classList.contains('is-auto-hide-layout-moving')).toBe(true);
      expect(CHROME_CSS).toMatch(/body\.is-side-page-auto-hide-moving #main-container,\s*body\.is-auto-hide-layout-moving #main-container\s*\{[^}]*overflow:\s*visible/s);
    } finally {
      if (linkButtonExists()) document.querySelector('#panel-link-test-side-link').click();
      document.getElementById('btn-customizer-restore-defaults').click();
      panelLayout.exitEditMode();
      window.requestAnimationFrame = originalRaf;
      window.cancelAnimationFrame = originalCancel;
      window.naptureAPI.openSidePage = originalOpenSidePage;
      window.naptureAPI.setSidePageBounds = originalSetSidePageBounds;
      window.naptureAPI.resizeViewContents = originalResizeViewContents;
      window.naptureAPI.closeSidePage = originalCloseSidePage;
      delete placeholder.getBoundingClientRect;
      delete header.getBoundingClientRect;
      if (body) delete body.getBoundingClientRect;
      if (sidePage) {
        sidePage.style.removeProperty('transform');
        sidePage.style.removeProperty('height');
      }
      const sidebar = document.getElementById('sidebar');
      if (sidebar) {
        sidebar.style.removeProperty('transform');
        sidebar.style.removeProperty('height');
        sidebar.classList.remove('panel-auto-hide-layout-motion', 'panel-auto-hide-layout-size');
      }
      document.body.classList.remove('is-side-page-auto-hide-moving', 'is-auto-hide-layout-moving');
    }

    function linkButtonExists() {
      return !!document.querySelector('#panel-link-test-side-link');
    }
  });

  it('keeps vertical panels still when a cut-off top bar auto-hides', () => {
    const placeholder = document.getElementById('viewport-placeholder');
    const header = document.getElementById('header-bar');
    const topDock = document.getElementById('panel-dock-top');
    const sidebar = document.getElementById('sidebar');
    const app = document.getElementById('app');
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const originalRaf = window.requestAnimationFrame;
    const originalCancel = window.cancelAnimationFrame;
    let frames = [];
    const flushFrame = () => {
      const pending = frames;
      frames = [];
      pending.forEach((cb) => cb(16));
    };
    let progress = 0;
    try {
      window.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
      window.cancelAnimationFrame = () => {};
      window.naptureAPI.resizeViewContents = jest.fn();

      document.getElementById('btn-customizer-restore-defaults').click();
      panelLayout.exitEditMode();
      const layout = panelLayout.getLayout();
      layout.panels[0].autoHide = true;
      layout.panels[0].sidebarCutoff = true;
      panelLayout.render();

      placeholder.getBoundingClientRect = () => (topDock.dataset.autoHidePeek === 'true'
        ? { left: 0, top: 4, right: vw, bottom: vh, width: vw, height: vh - 4 }
        : { left: 0, top: 48, right: vw, bottom: vh, width: vw, height: vh - 48 });
      topDock.getBoundingClientRect = () => ({ left: 0, top: 0, right: vw, bottom: 48, width: vw, height: 48 });
      header.getBoundingClientRect = () => {
        if (header.classList.contains('panel-auto-hide-measure') &&
            !header.style.getPropertyValue('--nb-autohide-dy')) {
          return { left: 0, top: 0, right: vw, bottom: 48, width: vw, height: 48 };
        }
        if (!header.classList.contains('panel-auto-hide-inflow')) {
          return { left: 0, top: -44, right: vw, bottom: 4, width: vw, height: 48 };
        }
        const bottom = 4 + progress * 44;
        return { left: 0, top: bottom - 48, right: vw, bottom: bottom, width: vw, height: 48 };
      };

      frames = [];
      // The hidden bar still reserves the peek strip, so the rail stays full
      // height before the pointer reaches it.
      expect(app.dataset.sidebarCutoffTop).toBe('true');
      expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('4px');
      const trigger = document.querySelector('.panel-autohide-trigger[data-edge="top"]');
      trigger.dispatchEvent(new MouseEvent('mouseenter'));
      expect(app.dataset.sidebarCutoffTop).toBe('true');
      expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('48px');

      flushFrame();
      progress = 0.5;
      flushFrame();
      expect(sidebar.style.transform || '').toBe('');
      expect(sidebar.style.height || '').toBe('');
      expect(window.naptureAPI.resizeViewContents).toHaveBeenCalledWith({ x: 0, y: 26, width: vw, height: vh - 26 });
    } finally {
      document.getElementById('btn-customizer-restore-defaults').click();
      panelLayout.exitEditMode();
      window.requestAnimationFrame = originalRaf;
      window.cancelAnimationFrame = originalCancel;
      delete window.naptureAPI.resizeViewContents;
      delete placeholder.getBoundingClientRect;
      delete topDock.getBoundingClientRect;
      delete header.getBoundingClientRect;
      sidebar.style.removeProperty('transform');
      sidebar.style.removeProperty('height');
      sidebar.classList.remove('panel-auto-hide-layout-motion', 'panel-auto-hide-layout-size');
      document.body.classList.remove('is-side-page-auto-hide-moving', 'is-auto-hide-layout-moving');
    }
  });

  it('shows Panel cut-off only for horizontal panels and moves the rail', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    const app = document.getElementById('app');
    const config = document.getElementById('panel-config');
    document.getElementById('btn-panel-config').click();
    const cutoff = config.querySelector('#panel-config-sidebar-cutoff');
    expect(cutoff).not.toBeNull();
    expect(cutoff.checked).toBe(false);

    cutoff.checked = true;
    cutoff.dispatchEvent(new Event('change', { bubbles: true }));
    expect(app.dataset.sidebarCutoffTop).toBe('true');
    expect(Number.parseFloat(app.style.getPropertyValue('--sidebar-cutoff-left-width'))).toBeGreaterThan(0);
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('48px');
    expect(panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-top').sidebarCutoff).toBe(true);
    expect(JSON.parse(localStorage.getItem('napture-panel-layout')).panels.find((panel) => panel.id === 'panel-top').sidebarCutoff).toBe(true);

    const enabled = config.querySelector('#panel-config-sidebar-cutoff');
    expect(enabled.checked).toBe(true);
    enabled.checked = false;
    enabled.dispatchEvent(new Event('change', { bubbles: true }));
    expect(app.dataset.sidebarCutoffTop).toBeUndefined();
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('0px');

    // The control is absent for the vertical sidebar panel.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    expect(config.querySelector('#panel-config-sidebar-cutoff')).toBeNull();

    // It still exists on a horizontal bar after the sidebar is removed, so
    // the option does not disappear with the rail.
    document.getElementById('btn-panel-delete').click();
    document.getElementById('header-bar').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    expect(config.querySelector('#panel-config-sidebar-cutoff')).not.toBeNull();

    // A left dock made only of extra panels is still a rail: the cut-off must
    // work without the built-in sidebar.
    document.getElementById('btn-panel-config').click();
    document.getElementById('btn-panel-add-panel').click();
    document.querySelector('#panel-add-panel-menu [data-add-edge="left"]').click();
    document.getElementById('header-bar').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    const railToggle = config.querySelector('#panel-config-sidebar-cutoff');
    railToggle.checked = true;
    railToggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(app.dataset.sidebarCutoffTop).toBe('true');
    expect(Number.parseFloat(app.style.getPropertyValue('--sidebar-cutoff-left-width'))).toBeGreaterThan(0);

    expect(CHROME_CSS).toMatch(/#app\[data-sidebar-cutoff-top\] #panel-dock-top > \.chrome-panel\[data-sidebar-cutoff\],[\s\S]*?width:\s*calc\(100% - var\(--sidebar-cutoff-left-width[^)]*\) - var\(--sidebar-cutoff-right-width/s);
    expect(CHROME_CSS).toMatch(/#app\[data-sidebar-cutoff-top\] #panel-dock-left,[\s\S]*?\{[^}]*top:\s*calc\(-1 \* var\(--sidebar-cutoff-top/s);

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('cuts off the selected bar in a stack and raises the rail to the bar above it', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    const app = document.getElementById('app');
    const config = document.getElementById('panel-config');
    const header = document.getElementById('header-bar');

    // Panel 2 sits below the Top bar and directly above the sidebar.
    document.getElementById('btn-panel-add-panel').click();
    document.querySelector('#panel-add-panel-menu [data-add-edge="top"]').click();
    const layout = panelLayout.getLayout();
    const topEdge = layout.panels.filter((panel) => panel.edge === 'top');
    const panelTwo = topEdge[topEdge.length - 1];
    const panelTwoEl = document.getElementById('napture-panel-' + panelTwo.id);

    document.getElementById('btn-panel-config').click();
    const cutoff = config.querySelector('#panel-config-sidebar-cutoff');
    expect(cutoff.checked).toBe(false);
    cutoff.checked = true;
    cutoff.dispatchEvent(new Event('change', { bubbles: true }));

    // Only the lower row cuts off, so the rail rises by that row's height and
    // stops against the still full-width Top bar.
    expect(layout.panels.find((panel) => panel.id === 'panel-top').sidebarCutoff).toBe(false);
    expect(panelTwo.sidebarCutoff).toBe(true);
    expect(panelTwoEl.dataset.sidebarCutoff).toBe('true');
    expect(header.dataset.sidebarCutoff).toBeUndefined();
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('44px');

    // Selecting the Top bar reports its own (off) state; enabling it includes
    // the bar below so the block still reaches the rail.
    document.getElementById('btn-panel-config').click();
    header.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    expect(config.querySelector('#panel-config-sidebar-cutoff').checked).toBe(false);
    const headerCutoff = config.querySelector('#panel-config-sidebar-cutoff');
    headerCutoff.checked = true;
    headerCutoff.dispatchEvent(new Event('change', { bubbles: true }));
    expect(layout.panels.find((panel) => panel.id === 'panel-top').sidebarCutoff).toBe(true);
    expect(panelTwo.sidebarCutoff).toBe(true);
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('92px');

    // Turning the Top bar off leaves the smaller block that still touches the
    // rail instead of creating a gap under a cut-off bar.
    const enabled = config.querySelector('#panel-config-sidebar-cutoff');
    enabled.checked = false;
    enabled.dispatchEvent(new Event('change', { bubbles: true }));
    expect(layout.panels.find((panel) => panel.id === 'panel-top').sidebarCutoff).toBe(false);
    expect(panelTwo.sidebarCutoff).toBe(true);
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('44px');

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('cuts off bottom bars and raises the rail through both blocks', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const app = document.getElementById('app');
    const config = document.getElementById('panel-config');

    document.getElementById('btn-panel-add-panel').click();
    document.querySelector('#panel-add-panel-menu [data-add-edge="bottom"]').click();
    const bottomPanel = panelLayout.getLayout().panels.find((panel) => panel.edge === 'bottom');
    expect(bottomPanel).toBeTruthy();

    document.getElementById('btn-panel-config').click();
    const bottomToggle = config.querySelector('#panel-config-sidebar-cutoff');
    bottomToggle.checked = true;
    bottomToggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(bottomPanel.sidebarCutoff).toBe(true);
    expect(app.dataset.sidebarCutoffBottom).toBe('true');
    expect(app.dataset.sidebarCutoffTop).toBeUndefined();
    expect(app.style.getPropertyValue('--sidebar-cutoff-bottom')).toBe('44px');
    expect(document.getElementById('napture-panel-' + bottomPanel.id).dataset.sidebarCutoff).toBe('true');

    // The top bar can be cut off at the same time; the rail bridges both gaps.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.getElementById('header-bar').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    const topToggle = config.querySelector('#panel-config-sidebar-cutoff');
    topToggle.checked = true;
    topToggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(app.dataset.sidebarCutoffTop).toBe('true');
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('48px');
    expect(app.style.getPropertyValue('--sidebar-cutoff-bottom')).toBe('44px');
    expect(CHROME_CSS).toMatch(/#app\[data-sidebar-cutoff-top\]\[data-sidebar-cutoff-bottom\] #panel-dock-left,[\s\S]*?height:\s*calc\(100% \+ var\(--sidebar-cutoff-top, 0px\) \+ var\(--sidebar-cutoff-bottom, 0px\)\)/);
    expect(CHROME_CSS).toMatch(/#app\[data-sidebar-cutoff-top\]\[data-sidebar-cutoff-bottom\] #panel-dock-right/);

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('extends an active cut block when a new row joins the stack', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const app = document.getElementById('app');
    const config = document.getElementById('panel-config');

    document.getElementById('btn-panel-config').click();
    const toggle = config.querySelector('#panel-config-sidebar-cutoff');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('48px');

    // A row added below the Top bar joins the block so it still reaches the rail.
    document.getElementById('btn-panel-add-panel').click();
    document.querySelector('#panel-add-panel-menu [data-add-edge="top"]').click();
    const added = panelLayout.getLayout().panels.filter((panel) => panel.edge === 'top').pop();
    expect(added.sidebarCutoff).toBe(true);
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('92px');

    // A bottom row is the other end of the stack and stays full width.
    document.getElementById('btn-panel-add-panel').click();
    document.querySelector('#panel-add-panel-menu [data-add-edge="bottom"]').click();
    const bottom = panelLayout.getLayout().panels.find((panel) => panel.edge === 'bottom');
    expect(bottom.sidebarCutoff).toBe(false);
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('92px');
    expect(app.dataset.sidebarCutoffBottom).toBeUndefined();

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('ignores collapsed empty rows when measuring the cut-off', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const app = document.getElementById('app');
    const config = document.getElementById('panel-config');

    document.getElementById('btn-panel-add-panel').click();
    document.querySelector('#panel-add-panel-menu [data-add-edge="top"]').click();
    const extra = panelLayout.getLayout().panels.filter((panel) => panel.edge === 'top').pop();
    expect(extra.widgets).toHaveLength(0);

    // Cutting the empty row off includes the Top bar above it, so both rows
    // form the block while the editor is open.
    document.getElementById('btn-panel-config').click();
    let toggle = config.querySelector('#panel-config-sidebar-cutoff');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(extra.sidebarCutoff).toBe(true);
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('44px');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.getElementById('header-bar').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    toggle = config.querySelector('#panel-config-sidebar-cutoff');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('92px');

    // Closing the editor auto-hides the empty row: it leaves the layout, so
    // only the Top bar is drawn and the rail may only rise by that bar's height.
    panelLayout.exitEditMode();
    const extraEl = document.getElementById('napture-panel-' + extra.id);
    expect(extraEl.classList.contains('panel-auto-hide')).toBe(true);
    expect(extraEl.classList.contains('panel-auto-hide-inflow')).toBe(false);
    expect(extraEl.style.display).toBe('');
    expect(app.dataset.sidebarCutoffTop).toBe('true');
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('48px');

    panelLayout.enterEditMode();
    expect(extraEl.classList.contains('panel-auto-hide')).toBe(false);
    expect(extraEl.style.display).toBe('');
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('92px');

    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('treats a right-docked sidebar as the cut-off rail', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const app = document.getElementById('app');
    const config = document.getElementById('panel-config');

    document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.querySelector('#panel-edge-switch [data-panel-edge="right"]').click();
    expect(document.getElementById('sidebar').parentElement.id).toBe('panel-dock-right');

    document.getElementById('header-bar').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    const toggle = config.querySelector('#panel-config-sidebar-cutoff');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));

    expect(app.dataset.sidebarCutoffTop).toBe('true');
    expect(app.style.getPropertyValue('--sidebar-cutoff-left-width')).toBe('0px');
    expect(Number.parseFloat(app.style.getPropertyValue('--sidebar-cutoff-right-width'))).toBeGreaterThan(0);
    expect(document.getElementById('header-bar').dataset.sidebarCutoff).toBe('true');
    expect(CHROME_CSS).toMatch(/margin-right:\s*var\(--sidebar-cutoff-right-width/);
    expect(CHROME_CSS).toMatch(/#app\[data-sidebar-cutoff-top\] #panel-dock-right[\s\S]*?top:\s*calc\(-1 \* var\(--sidebar-cutoff-top/s);

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('drops the cut-off when the only rail row collapses outside the editor', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const app = document.getElementById('app');
    const config = document.getElementById('panel-config');

    // Remove the built-in sidebar, then make the left dock an empty extra panel.
    document.querySelector('#sidebar [data-widget-id="tabs"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-delete').click();
    document.getElementById('btn-panel-add-panel').click();
    document.querySelector('#panel-add-panel-menu [data-add-edge="left"]').click();
    const rail = panelLayout.getLayout().panels.find((panel) => panel.edge === 'left');
    expect(rail.widgets).toHaveLength(0);

    document.getElementById('header-bar').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.getElementById('btn-panel-config').click();
    const toggle = config.querySelector('#panel-config-sidebar-cutoff');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(app.dataset.sidebarCutoffTop).toBe('true');
    expect(Number.parseFloat(app.style.getPropertyValue('--sidebar-cutoff-left-width'))).toBeGreaterThan(0);

    // The empty rail collapses with the editor, so there is no strip to free.
    panelLayout.exitEditMode();
    expect(app.dataset.sidebarCutoffTop).toBeUndefined();
    expect(app.style.getPropertyValue('--sidebar-cutoff-left-width')).toBe('0px');

    panelLayout.enterEditMode();
    expect(app.dataset.sidebarCutoffTop).toBe('true');

    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('migrates edge-wide v3 cut-off flags to the row touching the rail', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    window.currentSettings.panelLayout = JSON.stringify({
      version: 3,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 48,
          sidebarCutoff: true,
          widgets: [
            { id: 'brand-menu-btn', type: 'brand' },
            { id: 'address-container', type: 'urlbar' }
          ]
        },
        {
          id: 'legacy-row',
          name: 'Legacy row',
          edge: 'top',
          thickness: 44,
          sidebarCutoff: true,
          widgets: [{ id: 'legacy-link', type: 'link', name: 'Legacy', url: 'https://legacy.example' }]
        },
        {
          id: 'panel-sidebar',
          edge: 'left',
          thickness: 240,
          sidebarCutoff: true,
          widgets: [{ id: 'tabs', type: 'tabs' }, { id: 'newtab-btn', type: 'system' }]
        }
      ]
    });
    panelLayout.syncFromSettings();

    const layout = panelLayout.getLayout();
    const top = layout.panels.find((panel) => panel.id === 'panel-top');
    const row = layout.panels.find((panel) => panel.id === 'legacy-row');
    const sidebar = layout.panels.find((panel) => panel.id === 'panel-sidebar');
    expect(layout.version).toBe(4);
    expect(top.sidebarCutoff).toBe(false);
    expect(row.sidebarCutoff).toBe(true);
    expect(sidebar.sidebarCutoff).toBe(false);
    expect(document.getElementById('app').style.getPropertyValue('--sidebar-cutoff-top')).toBe('44px');
    expect(JSON.parse(localStorage.getItem('napture-panel-layout')).version).toBe(4);

    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.exitEditMode();
  });

  it('restores the cut-off from the saved layout', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const app = document.getElementById('app');
    const config = document.getElementById('panel-config');
    const savedTop = () => JSON.parse(localStorage.getItem('napture-panel-layout')).panels
      .find((panel) => panel.id === 'panel-top');

    document.getElementById('btn-panel-config').click();
    const toggle = config.querySelector('#panel-config-sidebar-cutoff');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(savedTop().sidebarCutoff).toBe(true);

    // A reload that lost the in-memory flag must take the saved snapshot.
    panelLayout.getLayout().panels.forEach((panel) => { delete panel.sidebarCutoff; });
    panelLayout.syncFromSettings();
    expect(panelLayout.getLayout().panels.find((panel) => panel.id === 'panel-top').sidebarCutoff).toBe(true);
    expect(app.dataset.sidebarCutoffTop).toBe('true');
    expect(app.style.getPropertyValue('--sidebar-cutoff-top')).toBe('48px');

    // Turning it off persists the cleared state too.
    document.getElementById('btn-panel-config').click();
    const enabled = config.querySelector('#panel-config-sidebar-cutoff');
    expect(enabled.checked).toBe(true);
    enabled.checked = false;
    enabled.dispatchEvent(new Event('change', { bubbles: true }));
    expect(savedTop().sidebarCutoff).toBe(false);
    expect(app.dataset.sidebarCutoffTop).toBeUndefined();

    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.exitEditMode();
  });

  it('drops the cut-off when its row leaves the horizontal edge', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();
    const app = document.getElementById('app');
    const config = document.getElementById('panel-config');

    document.getElementById('btn-panel-add-panel').click();
    document.querySelector('#panel-add-panel-menu [data-add-edge="top"]').click();
    const row = panelLayout.getLayout().panels.filter((panel) => panel.edge === 'top').pop();

    document.getElementById('btn-panel-config').click();
    const toggle = config.querySelector('#panel-config-sidebar-cutoff');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(row.sidebarCutoff).toBe(true);
    expect(app.dataset.sidebarCutoffTop).toBe('true');

    // Moving the only cut-off row to a side edge frees the bar again.
    document.querySelector('#panel-edge-switch [data-panel-edge="left"]').click();
    expect(row.edge).toBe('left');
    expect(row.sidebarCutoff).toBeUndefined();
    expect(app.dataset.sidebarCutoffTop).toBeUndefined();

    // Returning to the top does not silently resurrect the old cut-off.
    document.querySelector('#panel-edge-switch [data-panel-edge="top"]').click();
    expect(row.edge).toBe('top');
    expect(row.sidebarCutoff).toBe(false);
    expect(app.dataset.sidebarCutoffTop).toBeUndefined();

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('configures pinned, tabs, bookmarks and the link bar from the tooltip', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    panelLayout.enterEditMode();

    const openConfig = (selector) => {
      const widget = document.querySelector(selector);
      widget.dispatchEvent(new MouseEvent('mouseenter'));
      document.querySelector('#panel-widget-tooltip [data-tooltip-configure]').click();
      const config = document.getElementById('panel-widget-config');
      expect(config.classList.contains('hidden')).toBe(false);
      return config;
    };
    const sidebarWidget = (type) => panelLayout.getLayout().panels
      .find((panel) => panel.id === 'panel-sidebar').widgets
      .find((widget) => widget.type === type);
    const savedSidebarWidget = (type) => JSON.parse(localStorage.getItem('napture-panel-layout')).panels
      .find((panel) => panel.id === 'panel-sidebar').widgets
      .find((widget) => widget.type === type);

    let config = openConfig('#sidebar [data-widget-id="tabs"]');
    expect(config.querySelector('[data-widget-option="full"]').classList.contains('is-active')).toBe(true);
    config.querySelector('[data-widget-option="icons"]').click();
    expect(sidebarWidget('tabs').display).toBe('icons');
    expect(document.querySelector('#sidebar [data-widget-id="tabs"]').dataset.display).toBe('icons');
    expect(savedSidebarWidget('tabs').display).toBe('icons');

    config = openConfig('#sidebar [data-widget-id="pinned"]');
    config.querySelector('[data-widget-option="rows"]').click();
    expect(sidebarWidget('pinned').display).toBe('rows');
    expect(document.querySelector('#sidebar [data-widget-id="pinned"]').dataset.display).toBe('rows');

    config = openConfig('#sidebar [data-widget-id="bookmarks"]');
    config.querySelector('[data-widget-option="icons"]').click();
    expect(sidebarWidget('bookmarks').display).toBe('icons');
    expect(document.querySelector('#sidebar [data-widget-id="bookmarks"]').dataset.display).toBe('icons');

    // Folder options live on the bookmarks widget card, not in Settings.
    const hoverToggle = config.querySelector('#panel-widget-config-folder-hover');
    const menuToggle = config.querySelector('#panel-widget-config-folder-menu');
    expect(hoverToggle).not.toBeNull();
    expect(menuToggle).not.toBeNull();
    hoverToggle.checked = true;
    hoverToggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.currentSettings.folderHoverOpen).toBe(true);
    expect(savedSidebarWidget('bookmarks').folderHoverOpen).toBe(true);
    menuToggle.checked = true;
    menuToggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.currentSettings.openFolderInMenu).toBe(true);
    expect(savedSidebarWidget('bookmarks').openFolderInMenu).toBe(true);
    menuToggle.checked = false;
    menuToggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.currentSettings.openFolderInMenu).toBe(false);
    hoverToggle.checked = false;
    hoverToggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.currentSettings.folderHoverOpen).toBe(false);

    config = openConfig('#header-bar [data-widget-id="address-container"]');
    const fullUrlToggle = config.querySelector('#panel-widget-config-full-url');
    expect(fullUrlToggle).not.toBeNull();
    fullUrlToggle.checked = true;
    fullUrlToggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.currentSettings.showFullUrl).toBe(true);
    const savedUrlbar = JSON.parse(localStorage.getItem('napture-panel-layout')).panels
      .flatMap((panel) => panel.widgets)
      .find((widget) => widget.id === 'address-container');
    expect(savedUrlbar.showFullUrl).toBe(true);

    // Escape closes the settings card before it closes the editor.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.getElementById('panel-widget-config').classList.contains('hidden')).toBe(true);
    expect(panelLayout.isEditing()).toBe(true);

    panelLayout.exitEditMode();
    document.getElementById('btn-customizer-restore-defaults').click();
  });

  it('styles icon, row and full widget display modes', () => {
    expect(CHROME_CSS).toMatch(/\.shortcut-label\s*\{[^}]*display:\s*none/s);
    expect(CHROME_CSS).toMatch(/\.panel-widget--pinned\[data-display="rows"\] \.shortcut-label\s*\{[^}]*display:\s*block/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--pinned\[data-display="rows"\] \.shortcut-btn\s*\{[^}]*width:\s*100%/s);
    expect(CHROME_CSS).toMatch(/\.panel-widget--tabs\[data-display="icons"\] \.tab-title\s*\{[^}]*display:\s*none/s);
    expect(CHROME_CSS).toMatch(/\.panel-widget--tabs\[data-display="icons"\] \.tab\s*\{[^}]*width:\s*100%[^}]*aspect-ratio:\s*1/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--tabs\[data-display="icons"\] #tabs-container\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*1fr\)/s);
    expect(CHROME_CSS).toMatch(/\.panel-widget--bookmarks\[data-display="icons"\] \.bookmark-item\s*\{[^}]*width:\s*100%[^}]*aspect-ratio:\s*1/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--bookmarks\[data-display="icons"\] #bookmarks-container\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*1fr\)/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--vertical \.panel-widget--bookmarks\[data-display="icons"\] \.bookmark-children-wrapper,[\s\S]*?\{[^}]*display:\s*contents/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks\[data-display="icons"\] \.bookmark-item,[\s\S]*?\{[^}]*width:\s*30px/s);
    // Full-width bookmarks in a horizontal bar hug their titles and only shrink
    // when the strip is full, with a small margin between entries.
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks\[data-display="full"\]\s*\{[^}]*flex:\s*0 1 auto/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks\[data-display="full"\] \.bookmark-item,[\s\S]*?\{[^}]*flex:\s*0 1 auto/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks\[data-display="full"\] \.bookmark-item,[\s\S]*?\{[^}]*max-width:\s*none/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks\[data-display="full"\] #bookmarks-container\s*\{[^}]*gap:\s*4px/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--pinned\[data-display="rows"\] \.shortcut-btn\s*\{[^}]*flex:\s*0 1 auto/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--pinned\[data-display="rows"\] \.shortcut-label\s*\{[^}]*max-width:\s*none/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--bookmarks\[data-display="full"\] \.bookmark-item \.tab-title\s*\{[^}]*display:\s*block !important/s);
    expect(CHROME_CSS).toMatch(/\.panel-widget-tooltip\s*\{[^}]*position:\s*fixed/s);
    expect(CHROME_CSS).toMatch(/\.panel-widget-config\s*\{[^}]*position:\s*fixed/s);
    // Floating chrome above every panel and the editor bar.
    expect(CHROME_CSS).toMatch(/\.panel-widget-tooltip\s*\{[^}]*z-index:\s*1000000/s);
    expect(CHROME_CSS).toMatch(/\.panel-widget-config\s*\{[^}]*z-index:\s*1000001/s);
  });

  it('restores per-widget settings saved in a layout preset', () => {
    for (const presetId of ['chrome', 'napture']) {
      setRendererSetting('showFullUrl', false);
      setRendererSetting('folderHoverOpen', false);
      setRendererSetting('openFolderInMenu', false);
      const preset = PANEL_LAYOUT_THEMES.find((theme) => theme.id === presetId);
      setRendererSetting('panelLayout', JSON.stringify(preset.layout));

      expect(window.currentSettings.showFullUrl).toBe(true);
      expect(window.currentSettings.folderHoverOpen).toBe(true);
      expect(window.currentSettings.openFolderInMenu).toBe(true);
      const widgets = panelLayout.getLayout().panels.flatMap((panel) => panel.widgets);
      expect(widgets.find((widget) => widget.id === 'address-container'))
        .toMatchObject({ showFullUrl: true });
      expect(widgets.find((widget) => widget.id === 'bookmarks'))
        .toMatchObject({ display: 'full', folderHoverOpen: true, openFolderInMenu: true });
      if (presetId === 'chrome') {
        expect(widgets.find((widget) => widget.id === 'address-container').width).toBe(692);
        expect(widgets.find((widget) => widget.id === 'bookmarks').width).toBe(209);
      }

      panelLayout.reset();
    }
    setRendererSetting('showFullUrl', false);
    setRendererSetting('folderHoverOpen', false);
    setRendererSetting('openFolderInMenu', false);
  });

  it('resets to defaults and closes the editor', () => {
    document.getElementById('btn-customizer-restore-defaults').click();
    expect(panelLayout.getLayout().panels).toHaveLength(2);

    document.getElementById('btn-customizer-done').click();
    expect(document.body.classList.contains('toolbar-customizing')).toBe(false);
    expect(document.body.classList.contains('panel-edit-mode')).toBe(false);
    expect(document.getElementById('toolbar-customizer-workspace').classList.contains('hidden')).toBe(true);
  });

  it('puts the container colour on the top edge of horizontal tabs', () => {
    document.getElementById('btn-customizer-restore-defaults').click();

    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--tabs \.tab-container-stripe,[\s\S]*?\{[^}]*top:\s*0/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--tabs \.tab-container-stripe,[\s\S]*?\{[^}]*height:\s*3px/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--tabs \.tab\.has-container\.active \.tab-container-stripe,[\s\S]*?\{[^}]*height:\s*4px/s);

    document.getElementById('btn-customizer-restore-defaults').click();
  });
});
