// Napture panel layout presets
//
// These are complete panelLayout documents offered from Settings → Toolbar
// Settings. Applying one replaces the user's whole panel layout, so the
// definitions must stay valid on their own: every preset includes panel-top, the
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
    name: 'Tab strip with toolbar and bookmarks',
    description: 'Tabs and window controls on their own strip, toolbar below, bookmarks at the bottom.',
    layout: {
      version: LAYOUT_VERSION,
      panels: [
        {
          id: 'panel-chrome-tabs',
          edge: 'top',
          thickness: 40,
          collapsed: false,
          autoHide: false,
          border: false,
          sidebarCutoff: false,
          name: 'Tab strip',
          widgets: [
            BRAND,
            widget('pinned', 'pinned', { display: 'icons' }),
            separator('sep-mxtv0th3-132'),
            widget('tabs', 'tabs', { display: 'full' }),
            widget('newtab-btn', 'system'),
            separator('sep-mxtv0pbn-131'),
            WINDOW_CONTROLS
          ]
        },
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 48,
          collapsed: false,
          autoHide: false,
          border: false,
          sidebarCutoff: false,
          widgets: NAV_WIDGETS.concat([
            spacer('spacer-mxcnkqlx-94'),
            widget('home-btn', 'system'),
            widget('address-container', 'urlbar', { width: 692, showFullUrl: true }),
            widget('extensions', 'extensions'),
            spacer('chrome-toolbar-spacer'),
            widget('active-widgets', 'active'),
            widget('downloads-btn', 'system'),
            widget('history-btn', 'system')
          ])
        },
        {
          id: 'panel-mxcnldwq-95',
          edge: 'top',
          thickness: 38,
          collapsed: false,
          autoHide: false,
          border: false,
          sidebarCutoff: false,
          name: 'Panel 2',
          widgets: [
            widget('bookmarks', 'bookmarks', { width: 209, display: 'full', folderHoverOpen: true, openFolderInMenu: true })
          ]
        }
      ]
    }
  },
  {
    id: 'arc',
    name: 'Sidebar for tabs with linkbar at top',
    description: 'Navigation, address bar, pins and tabs in the left panel, with actions along the bottom.',
    layout: {
      version: LAYOUT_VERSION,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 38,
          border: false,
          sidebarCutoff: true,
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
          border: false,
          sidebarCutoff: false,
          widgets: [
            widget('back-btn', 'system'),
            widget('forward-btn', 'system'),
            spacer('arc-nav-spacer'),
            widget('reload-btn', 'system'),
            ADDRESS,
            widget('pinned', 'pinned', { display: 'icons' }),
            widget('bookmarks', 'bookmarks', { display: 'full' }),
            widget('tabs', 'tabs', { display: 'full' }),
            widget('active-widgets', 'active'),
            widget('downloads-btn', 'system'),
            spacer('arc-bottom-spacer'),
            widget('newtab-btn', 'system')
          ]
        }
      ]
    }
  },
  {
    id: 'napture',
    name: 'Sidebar for tabs with top linkbar',
    description: 'Toolbar navigation and address bar up top, with pins, tabs and bottom actions in the left panel.',
    layout: {
      version: LAYOUT_VERSION,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 48,
          collapsed: false,
          autoHide: false,
          border: false,
          sidebarCutoff: false,
          widgets: [
            BRAND,
            widget('collapse-mxtvrbvr-468', 'collapse', { panelId: 'panel-sidebar' }),
            widget('back-btn', 'system'),
            widget('forward-btn', 'system'),
            widget('reload-btn', 'system'),
            spacer('napture-nav-spacer'),
            widget('home-btn', 'system'),
            widget('address-container', 'urlbar', { showFullUrl: true }),
            spacer('napture-top-spacer'),
            widget('extensions', 'extensions'),
            separator('sep-mxtvqr6h-467'),
            WINDOW_CONTROLS
          ]
        },
        {
          id: 'panel-sidebar',
          edge: 'left',
          thickness: 240,
          collapsed: false,
          autoHide: false,
          border: false,
          sidebarCutoff: false,
          widgets: [
            widget('pinned', 'pinned', { display: 'icons' }),
            separator('napture-sidebar-separator'),
            widget('bookmarks', 'bookmarks', { display: 'full', folderHoverOpen: true, openFolderInMenu: true }),
            widget('tabs', 'tabs', { display: 'full' }),
            widget('active-widgets', 'active'),
            widget('newtab-btn', 'system'),
            spacer('napture-bottom-spacer-a'),
            widget('history-btn', 'system'),
            spacer('napture-bottom-spacer-b'),
            widget('downloads-btn', 'system')
          ]
        }
      ]
    }
  }
];

function getPanelLayoutTheme(id) {
  return PANEL_LAYOUT_THEMES.find((preset) => preset.id === id) || null;
}

module.exports = {
  PANEL_LAYOUT_THEMES,
  getPanelLayoutTheme
};
