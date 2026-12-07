// Napture panel layout themes
//
// These are complete panelLayout documents offered from Settings → Toolbar
// Settings. Applying one replaces the user's whole panel layout, so the
// definitions must stay valid on their own: every theme includes panel-top, the
// mandatory brand and address widgets, and only known widget ids/types.

const LAYOUT_VERSION = 4;

function widget(id, type, extra) {
  return Object.assign({ id: id, type: type, enabled: true }, extra || {});
}

function spacer(id) {
  return { id: id, type: 'spacer', enabled: true };
}

function separator(id) {
  return { id: id, type: 'separator', enabled: true };
}

const NAV_WIDGETS = [
  widget('back-btn', 'system'),
  widget('forward-btn', 'system'),
  widget('reload-btn', 'system')
];

const WINDOW_CONTROLS = widget('window-controls', 'window-controls');
const BRAND = widget('brand-menu-btn', 'brand');
const ADDRESS = widget('address-container', 'urlbar');

const PANEL_LAYOUT_THEMES = [
  {
    id: 'chrome',
    name: 'Chrome',
    description: 'Tab strip, classic toolbar and bookmarks bar, with no side panel.',
    layout: {
      version: LAYOUT_VERSION,
      panels: [
        {
          id: 'panel-chrome-tabs',
          edge: 'top',
          thickness: 40,
          border: true,
          sidebarCutoff: false,
          name: 'Tab strip',
          widgets: [
            BRAND,
            widget('pinned', 'pinned', { display: 'icons' }),
            widget('tabs', 'tabs', { display: 'full' }),
            spacer('chrome-tabs-spacer'),
            WINDOW_CONTROLS
          ]
        },
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 48,
          border: true,
          sidebarCutoff: false,
          widgets: NAV_WIDGETS.concat([
            widget('home-btn', 'system'),
            spacer('spacer-mxcnkqlx-94'),
            ADDRESS,
            spacer('chrome-toolbar-spacer'),
            widget('downloads-btn', 'system'),
            widget('history-btn', 'system')
          ])
        },
        {
          id: 'panel-mxcnldwq-95',
          edge: 'top',
          thickness: 38,
          border: true,
          sidebarCutoff: false,
          name: 'Panel 2',
          widgets: [
            widget('bookmarks', 'bookmarks', { display: 'full' })
          ]
        }
      ]
    }
  },
  {
    id: 'arc',
    name: 'Arc',
    description: 'Left-panel-first: navigation, address bar and tabs live in the rail.',
    layout: {
      version: LAYOUT_VERSION,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 38,
          border: true,
          widgets: [
            BRAND,
            spacer('arc-top-spacer'),
            WINDOW_CONTROLS
          ]
        },
        {
          id: 'panel-sidebar',
          edge: 'left',
          thickness: 300,
          border: true,
          widgets: [
            ADDRESS,
            widget('back-btn', 'system'),
            widget('forward-btn', 'system'),
            widget('reload-btn', 'system'),
            separator('arc-sidebar-separator'),
            widget('pinned', 'pinned', { display: 'icons' }),
            widget('tabs', 'tabs', { display: 'full' }),
            widget('bookmarks', 'bookmarks', { display: 'full' }),
            widget('newtab-btn', 'system')
          ]
        }
      ]
    }
  },
  {
    id: 'napture',
    name: 'Napture',
    description: 'The original hardcoded top bar and left panel layout.',
    layout: {
      version: LAYOUT_VERSION,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 48,
          border: true,
          widgets: [
            BRAND,
            widget('back-btn', 'system'),
            widget('forward-btn', 'system'),
            widget('reload-btn', 'system'),
            widget('home-btn', 'system'),
            ADDRESS,
            spacer('napture-top-spacer'),
            widget('downloads-btn', 'system'),
            widget('history-btn', 'system'),
            WINDOW_CONTROLS
          ]
        },
        {
          id: 'panel-sidebar',
          edge: 'left',
          thickness: 240,
          border: true,
          widgets: [
            widget('pinned', 'pinned', { display: 'icons' }),
            separator('napture-sidebar-separator'),
            widget('bookmarks', 'bookmarks', { display: 'full' }),
            widget('tabs', 'tabs', { display: 'full' }),
            widget('newtab-btn', 'system')
          ]
        }
      ]
    }
  },
  {
    id: 'zen',
    name: 'Zen',
    description: 'Vertical tabs in a left panel while the address bar stays on top.',
    layout: {
      version: LAYOUT_VERSION,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 44,
          border: true,
          widgets: NAV_WIDGETS.concat([
            ADDRESS,
            spacer('zen-top-spacer'),
            widget('downloads-btn', 'system'),
            widget('history-btn', 'system'),
            WINDOW_CONTROLS
          ])
        },
        {
          id: 'panel-sidebar',
          edge: 'left',
          thickness: 230,
          border: true,
          widgets: [
            BRAND,
            widget('tabs', 'tabs', { display: 'full' }),
            separator('zen-sidebar-separator'),
            widget('pinned', 'pinned', { display: 'icons' }),
            widget('bookmarks', 'bookmarks', { display: 'full' }),
            widget('newtab-btn', 'system')
          ]
        }
      ]
    }
  }
];

function getPanelLayoutTheme(id) {
  return PANEL_LAYOUT_THEMES.find((theme) => theme.id === id) || null;
}

module.exports = {
  PANEL_LAYOUT_THEMES,
  getPanelLayoutTheme
};
