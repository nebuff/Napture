// Napture Panel & Widget Layout Engine
//
// The browser chrome is built from panels docked to any window edge. Every
// control (address bar, tabs, navigation buttons, bookmarks, the app menu,
// window controls, spacers, custom links) is a widget that can live in any
// panel and be dragged between panels while the panel editor is open.
//
// This file is a classic script in the renderer (it publishes
// window.NapturePanelLayout) and a CommonJS module for tests/tooling. The
// controller in renderer.js owns browser state; this module only builds the
// chrome and asks the controller to perform browser actions through `ctx`.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.NapturePanelLayout = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EDGES = ['top', 'bottom', 'left', 'right'];
  const HORIZONTAL_EDGES = new Set(['top', 'bottom']);
  const MULTI_TYPES = new Set(['spacer', 'separator', 'link', 'collapse']);
  // Only the top bar is mandatory. The sidebar can be removed and added back.
  const CORE_PANELS = new Set(['panel-top']);
  const REQUIRED_WIDGETS = new Set(['brand-menu-btn', 'address-container']);
  // Horizontal bars can shrink to a slim strip. A vertical rail cannot go as
  // low: its 32px tiles plus the panel's padding need the 40px floor.
  const PANEL_SIZE_MIN = 24;
  const PANEL_SIZE_MIN_VERTICAL = 40;
  const PANEL_SIZE_MAX_HORIZONTAL = 320;
  const PANEL_SIZE_MAX_VERTICAL = 520;
  const PANEL_COMPACT_MAX = 120;
  // Internal chrome is designed for a 44px horizontal bar and a 220px vertical
  // panel. The size slider publishes the ratio as --panel-scale so the widgets
  // inside shrink and grow with the panel instead of staying fixed and
  // clipping in a slim bar.
  const PANEL_SCALE_REF_HORIZONTAL = 44;
  const PANEL_SCALE_REF_VERTICAL = 220;
  const SIDEBAR_SCALE_REF = 240;
  const PANEL_SCALE_MIN_HORIZONTAL = 0.55;
  const PANEL_SCALE_MIN_VERTICAL = 0.85;
  const PANEL_SCALE_MAX = 1.5;
  const SIDEBAR_SIZE_MIN = 140;
  const SIDEBAR_SIZE_MAX = 520;
  // Per-widget display modes. Pinned sites can turn their icon grid into
  // labelled rows; tabs and bookmarks can drop their labels and become icon
  // tiles. These live on the widget in the layout so they survive a reload.
  const WIDGET_DISPLAY_OPTIONS = {
    pinned: [
      { value: 'icons', label: 'Icons only', desc: 'Compact favicon grid.' },
      { value: 'rows', label: 'Rows', desc: 'Favicon and title for each site.' }
    ],
    tabs: [
      { value: 'full', label: 'Full width', desc: 'Show tab titles and close buttons.' },
      { value: 'icons', label: 'Icons only', desc: 'Show just the favicon for each tab.' }
    ],
    bookmarks: [
      { value: 'full', label: 'Full width', desc: 'Show bookmark titles like a tab list.' },
      { value: 'icons', label: 'Icons only', desc: 'Show bookmarks as compact icon tiles.' }
    ]
  };
  const WIDGET_DISPLAY_DEFAULT = { pinned: 'icons', tabs: 'full', bookmarks: 'full' };
  const WIDGET_WIDTH_MIN = 120;
  const WIDGET_WIDTH_MAX = 900;
  // A collapsed vertical side panel shrinks to a slim clickable strip.
  const PANEL_COLLAPSED_SIZE = 10;
  const LAYOUT_VERSION = 4;
  // Auto-hide copies Zen's compact-mode sidebar: a 6px float leaves a 4px
  // peek in the window, the panel slides in with the same spring curve, and
  // it hides again 150ms after the pointer leaves.
  const AUTO_HIDE_FLOAT = 6;
  const AUTO_HIDE_PEEK = AUTO_HIDE_FLOAT / 2 + 1;
  const AUTO_HIDE_KEEP_OPEN_MS = 150;
  const AUTO_HIDE_HIDE_MS = 150;
  const AUTO_HIDE_SHOW_MS = 250;
  // Let the CSS transition finish before releasing the page bounds lock.
  const AUTO_HIDE_VIEW_GRACE_MS = 60;

  const ICONS = {
    brand: '<img src="logo.png" class="panel-palette-brand-logo" width="16" height="16" alt="">',
    back: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>',
    forward: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>',
    reload: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"></path></svg>',
    home: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>',
    urlbar: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="10.5" r="7"></circle><line x1="21" y1="21" x2="16.2" y2="16.2"></line></svg>',
    newtab: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
    downloads: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>',
    history: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>',
    bookmark: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>',
    tabs: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="2.5"></rect><path d="M2.5 9.5h19"></path><path d="M8 5v4.5"></path><path d="M13 5v4.5"></path></svg>',
    pinned: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"></path><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"></path></svg>',
    window: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4" width="19" height="16" rx="2"></rect><path d="M2.5 8h19"></path><circle cx="5.6" cy="6" r="0.7" fill="currentColor" stroke="none"></circle><circle cx="8" cy="6" r="0.7" fill="currentColor" stroke="none"></circle></svg>',
    spacer: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="12" x2="21" y2="12"></line><polyline points="8 7 3 12 8 17"></polyline><polyline points="16 7 21 12 16 17"></polyline></svg>',
    separator: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="12" y1="4" x2="12" y2="20"></line></svg>',
    link: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>',
    extension: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6v4a3 3 0 1 0 0 6v4H9v-4a3 3 0 1 0 0-6z"></path></svg>',
    collapse: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="9" y1="4" x2="9" y2="20"></line></svg>',
    active: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2.5-7 5 14 2.5-7h4"></path></svg>',
    music: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l10-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="16" cy="16" r="3"></circle></svg>',
    update: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="6 11 12 5 18 11"></polyline></svg>',
    sparkle: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.7 4.6L18.3 9.3l-4.6 1.7L12 15.6l-1.7-4.6L5.7 9.3l4.6-1.7z"></path><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"></path></svg>',
    sync: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 2v6h-6"></path><path d="M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"></path></svg>',
    sidebar: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="9" y1="4" x2="9" y2="20"></line></svg>',
    panel: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="12" y1="9" x2="12" y2="15"></line><line x1="9" y1="12" x2="15" y2="12"></line></svg>',
    sliders: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="4" y1="7" x2="20" y2="7"></line><line x1="4" y1="17" x2="20" y2="17"></line><circle cx="9" cy="7" r="2"></circle><circle cx="15" cy="17" r="2"></circle></svg>',
    check: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>',
    trash: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>',
    plus: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
    close: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>',
    chevronUp: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"></polyline></svg>',
    chevronDown: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>',
    chevronLeft: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>',
    chevronRight: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>'
  };

  const EDGE_ICONS = {
    top: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line></svg>',
    bottom: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="3" y1="15" x2="21" y2="15"></line></svg>',
    left: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="9" y1="4" x2="9" y2="20"></line></svg>',
    right: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="15" y1="4" x2="15" y2="20"></line></svg>'
  };

  const BASE_CATALOG = [
    { id: 'brand-menu-btn', type: 'brand', group: 'Navigation', name: 'Napture Menu', desc: 'App logo, main menu and settings.', icon: ICONS.brand, required: true },
    { id: 'back-btn', type: 'system', group: 'Navigation', name: 'Back', desc: 'Go back in the current tab.', icon: ICONS.back },
    { id: 'forward-btn', type: 'system', group: 'Navigation', name: 'Forward', desc: 'Go forward in the current tab.', icon: ICONS.forward },
    { id: 'reload-btn', type: 'system', group: 'Navigation', name: 'Reload', desc: 'Reload the current page.', icon: ICONS.reload },
    { id: 'home-btn', type: 'system', group: 'Navigation', name: 'Home', desc: 'Open your home page.', icon: ICONS.home },
    { id: 'address-container', type: 'urlbar', group: 'Navigation', name: 'Address & Search', desc: 'The link bar. Put it anywhere: top, side or bottom.', icon: ICONS.urlbar, required: true },
    { id: 'newtab-btn', type: 'system', group: 'Navigation', name: 'New Tab', desc: 'Open a fresh tab.', icon: ICONS.newtab },
    { id: 'tabs', type: 'tabs', group: 'Tabs & Bookmarks', name: 'Tabs', desc: 'Your open tabs. Works vertically or as a top tab strip.', icon: ICONS.tabs },
    { id: 'pinned', type: 'pinned', group: 'Tabs & Bookmarks', name: 'Pinned Sites', desc: 'Pinned shortcuts and dragged-in sites.', icon: ICONS.pinned },
    { id: 'bookmarks', type: 'bookmarks', group: 'Tabs & Bookmarks', name: 'Bookmarks', desc: 'The bookmarks list, docks anywhere.', icon: ICONS.bookmark },
    { id: 'downloads-btn', type: 'system', group: 'Tabs & Bookmarks', name: 'Downloads', desc: 'Recent downloads popup.', icon: ICONS.downloads },
    { id: 'history-btn', type: 'system', group: 'Tabs & Bookmarks', name: 'History', desc: 'Recent browsing history popup.', icon: ICONS.history },
    { id: 'active-widgets', type: 'active', group: 'Tabs & Bookmarks', name: 'Active Widgets', desc: 'Media, updates and browser notices. Expands into live cards; compacts to status icons in a bar or rail.', icon: ICONS.active },
    { id: 'extensions', type: 'extensions', group: 'Extensions', name: 'Extensions', desc: 'All installed extension buttons in one widget.', icon: ICONS.extension },
    { id: 'window-controls', type: 'window-controls', group: 'Window', name: 'Window Controls', desc: 'Minimize, maximize and close.', icon: ICONS.window },
    { id: 'template-spacer', type: 'spacer', group: 'Layout', name: 'Flexible Space', desc: 'Pushes neighbouring widgets apart.', icon: ICONS.spacer, multi: true },
    { id: 'template-separator', type: 'separator', group: 'Layout', name: 'Separator', desc: 'A thin divider between widgets.', icon: ICONS.separator, multi: true },
    { id: 'template-link', type: 'link', group: 'Layout', name: 'Custom Link', desc: 'A button that opens any site.', icon: ICONS.link, multi: true, customLink: true },
    { id: 'template-collapse', type: 'collapse', group: 'Layout', name: 'Panel Collapse', desc: 'Collapse or expand a configured vertical side panel.', icon: ICONS.collapse, multi: true }
  ];

  let ctx = null;
  let layout = null;
  let editing = false;
  let initialized = false;
  let selectedPanelId = null;
  let editorBuilt = false;
  let dragPayload = null;
  let widgetTooltipTarget = null;
  let widgetTooltipHideTimer = null;
  let widgetTooltipHovered = false;
  let widgetConfigTarget = null;
  // A custom link is placed before it has a URL so the settings card has an
  // anchor. If that card closes without saving, the blank widget is dropped.
  let pendingLinkDraft = null;
  let panelSizeSyncFrame = null;
  let sidebarCutoffObserver = null;
  const autoHideGroups = new Map();
  const autoHideTriggers = new Map();
  let autoHideGlobalBound = false;
  let autoHideOverPageUnsubscribe = null;
  let autoHidePointerPositionUnsubscribe = null;
  let autoHidePopupOpenUnsubscribe = null;
  let autoHideEdgeHoverUnsubscribe = null;
  let autoHideNativePopupOpen = false;
  // While an auto-hide panel moves, the native page view cannot use CSS
  // transitions. Drive its bounds each frame from the panel's visual position
  // so the page moves with the panel instead of jumping.
  const autoHideViewEdges = new Map();
  let autoHideViewFrame = null;
  let autoHideViewLocked = false;

  // A palette entry is copied into the target panel; an existing widget is
  // moved. The native drag session rejects a drop whose dropEffect is not in
  // the source's effectAllowed, so every panel drop target must match this.
  function dragDropEffect() {
    return dragPayload && dragPayload.kind === 'palette' ? 'copy' : 'move';
  }
  let paletteSearch = '';
  let counter = 0;
  let sidebarBottomRows = [];
  let sidebarBottomOrder = [];
  // Widget ids the sidebar had when it was removed, so adding it back can pull
  // them home instead of leaving them in whichever panel they were folded to.
  let removedSidebarWidgets = null;
  let sidebarStateObserver = null;
  let sidebarResizeObserver = null;
  let sidebarSizeObserver = null;
  let lastSidebarCollapsed = null;
  let panelActionsObserver = null;
  const panelActionState = new WeakMap();

  // The activity cards are part of the browser chrome, not the panel engine.
  // The Active Widgets widget re-homes this existing node instead of cloning
  // its media/update controllers, so there is still exactly one source of
  // truth for every card. `activeCardsHome` is where it returns when the
  // widget is removed from the layout.
  let activeCardsElement = null;
  let activeCardsHome = null;
  let activeCardsObserver = null;
  let activeArtworkObserver = null;
  let activeWidgetListenersBound = false;
  let activeVisibleKeys = new Set();
  let activeOrder = [];
  // The compact menu is briefly re-parented to <body> so fixed positioning is
  // not clipped by a narrow panel's layout container. Keep the real host node
  // reachable while it is detached from the widget.
  const activeCardsHosts = new WeakMap();
  let activeOverlayContent = null;
  let activeOverlayCloseTimer = null;
  let activeOverlayRefreshTimer = null;
  let activeOverlayRect = null;
  let activeOverlayHtml = null;

  const ACTIVE_CARD_IDS = ['media-card', 'update-card', 'whats-new-card', 'default-browser-card', 'sync-card'];

  const sources = new Map();
  const dynamicNodes = new Map();
  const panelEls = new Map();

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------
  function tOr(key, fallback) {
    try {
      const value = ctx && ctx.t ? ctx.t(key) : key;
      return value && value !== key ? value : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function esc(value) {
    return ctx && ctx.escapeHtml ? ctx.escapeHtml(value) : String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function cleanId(value, fallback) {
    const id = String(value == null ? '' : value).trim().replace(/[^a-zA-Z0-9_-]/g, '-');
    return id || fallback;
  }

  function nextUid(prefix) {
    counter += 1;
    return prefix + '-' + Date.now().toString(36) + '-' + counter;
  }

  function isHorizontal(panel) {
    return HORIZONTAL_EDGES.has(panel && panel.edge);
  }

  // A panel with no widgets is collapsed once the editor closes (renderPanel
  // hides it), so layout geometry must treat it as absent in that state: a
  // hidden row takes no space and cannot be the row a rail reaches a bar
  // through.
  function panelHasVisibleWidgets(panel) {
    return !!panel && Array.isArray(panel.widgets) &&
      panel.widgets.some((widget) => widget && widget.enabled !== false);
  }

  function panelOccupiesSpace(panel) {
    if (!panel) return false;
    if (editing) return true;
    // An auto-hidden panel is out of flow, so it takes no space in the dock
    // or in a cut-off stack until it slides back in.
    if (panel.autoHide === true) {
      const group = autoHideGroups.get(panel.edge);
      if (!group || !group.inflow) return false;
      // An empty panel that auto-hides still takes its slot while it is open.
      return true;
    }
    return panelHasVisibleWidgets(panel);
  }

  // A panel with no widgets rests in auto-hide instead of disappearing. Keep
  // track of which panels auto-hid because they were empty, so placing a
  // widget in one of them turns auto-hide back off and the panel stays open.
  const autoHiddenEmptyPanels = new Set();

  function syncEmptyPanelAutoHide() {
    if (!layout) return false;
    let changed = false;
    const ids = new Set(layout.panels.map((panel) => panel.id));
    autoHiddenEmptyPanels.forEach((id) => { if (!ids.has(id)) autoHiddenEmptyPanels.delete(id); });
    layout.panels.forEach((panel) => {
      if (!panelHasVisibleWidgets(panel)) {
        autoHiddenEmptyPanels.add(panel.id);
        if (panel.autoHide !== true) {
          panel.autoHide = true;
          changed = true;
        }
      } else if (autoHiddenEmptyPanels.has(panel.id)) {
        autoHiddenEmptyPanels.delete(panel.id);
        if (panel.autoHide === true) {
          panel.autoHide = false;
          changed = true;
        }
      }
    });
    return changed;
  }

  function isCorePanel(id) {
    return CORE_PANELS.has(id);
  }

  function isMulti(item) {
    return !!item && (item.multi === true || MULTI_TYPES.has(item.type));
  }

  function isRequired(item) {
    return !!item && (REQUIRED_WIDGETS.has(item.id) || item.required === true);
  }

  function widgetKey(item) {
    if (!item) return '';
    if (item.type === 'extension') return 'ext:' + (item.extensionId || item.id);
    return item.id || item.type;
  }

  function sizeLimits(panel) {
    // The sidebar's width is owned by the renderer's sidebar setting, which has
    // a wider minimum than the compact chrome panels.
    if (panel && panel.id === 'panel-sidebar') {
      return { min: SIDEBAR_SIZE_MIN, max: SIDEBAR_SIZE_MAX };
    }
    return {
      min: isHorizontal(panel) ? PANEL_SIZE_MIN : PANEL_SIZE_MIN_VERTICAL,
      max: isHorizontal(panel) ? PANEL_SIZE_MAX_HORIZONTAL : PANEL_SIZE_MAX_VERTICAL
    };
  }

  function defaultPanelSize(panel) {
    if (!panel) return 48;
    if (isHorizontal(panel)) return panel.id === 'panel-top' ? 48 : 44;
    return panel.id === 'panel-sidebar' ? (ctx && ctx.getSidebarWidth ? ctx.getSidebarWidth() : 240) : 220;
  }

  // ---------------------------------------------------------------------------
  // Model
  // ---------------------------------------------------------------------------
  function widgetDisplay(item) {
    if (!item) return null;
    const options = WIDGET_DISPLAY_OPTIONS[item.type];
    if (!options) return null;
    return options.some((option) => option.value === item.display)
      ? item.display
      : WIDGET_DISPLAY_DEFAULT[item.type];
  }

  function widgetCanConfigure(item) {
    if (!item) return false;
    return !!WIDGET_DISPLAY_OPTIONS[item.type] || item.type === 'urlbar' || item.type === 'link' || item.type === 'collapse' || item.type === 'window-controls';
  }

  function defaultWidget(id, type) {
    const widget = { id: id, type: type, enabled: true };
    if (WIDGET_DISPLAY_DEFAULT[type]) widget.display = WIDGET_DISPLAY_DEFAULT[type];
    return widget;
  }

  function defaultLayout() {
    return {
      version: LAYOUT_VERSION,
      panels: [
        {
          id: 'panel-top',
          edge: 'top',
          thickness: 48,
          widgets: [
            defaultWidget('brand-menu-btn', 'brand'),
            defaultWidget('back-btn', 'system'),
            defaultWidget('forward-btn', 'system'),
            defaultWidget('reload-btn', 'system'),
            defaultWidget('home-btn', 'system'),
            defaultWidget('address-container', 'urlbar'),
            { id: nextUid('spacer'), type: 'spacer', enabled: true },
            defaultWidget('downloads-btn', 'system'),
            defaultWidget('history-btn', 'system'),
            defaultWidget('window-controls', 'window-controls')
          ]
        },
        {
          id: 'panel-sidebar',
          edge: 'left',
          thickness: 240,
          widgets: [
            defaultWidget('pinned', 'pinned'),
            { id: nextUid('sep'), type: 'separator', enabled: true },
            defaultWidget('bookmarks', 'bookmarks'),
            // Tabs are the flexible filler: everything after them is pushed
            // into the bottom action row, so no extra spacer is needed.
            defaultWidget('tabs', 'tabs'),
            defaultWidget('newtab-btn', 'system')
          ]
        }
      ]
    };
  }

  function widgetFromOldItem(item) {
    if (!item || typeof item !== 'object') return null;
    const type = String(item.type || '').toLowerCase();
    if (type === 'margin' || type === 'spacer') return { id: nextUid('spacer'), type: 'spacer', enabled: true };
    if (type === 'separator') return { id: nextUid('sep'), type: 'separator', enabled: true };
    if (type === 'link') {
      return { id: item.id || nextUid('link'), type: 'link', name: item.name || item.url || 'Link', url: item.url || '', favicon: item.favicon, enabled: true };
    }
    if (type === 'extension' && item.extensionId) {
      return { id: item.id || 'ext:' + item.extensionId, type: 'extension', extensionId: item.extensionId, name: item.name || 'Extension', enabled: true };
    }
    const entry = BASE_CATALOG.find((candidate) => candidate.id === item.id);
    if (!entry) return null;
    const widget = { id: entry.id, type: entry.type, enabled: true };
    if (entry.type === 'bookmarks') {
      const width = Number(item.width);
      if (Number.isFinite(width) && width > 0) {
        widget.width = clamp(Math.round(width), WIDGET_WIDTH_MIN, WIDGET_WIDTH_MAX);
      }
    }
    const display = widgetDisplay(widget);
    if (display) widget.display = display;
    return widget;
  }

  function migrateFromLegacy(settings) {
    const base = defaultLayout();
    try {
      const rawToolbar = settings && settings.toolbarLayout;
      const parsedToolbar = typeof rawToolbar === 'string' ? JSON.parse(rawToolbar) : rawToolbar;
      if (Array.isArray(parsedToolbar) && parsedToolbar.length) {
        const widgets = [];
        parsedToolbar.forEach((item) => {
          const widget = widgetFromOldItem(item);
          if (widget) widgets.push(widget);
        });
        // Brand and window controls used to live outside the customisable list.
        if (!widgets.some((widget) => widget.id === 'brand-menu-btn')) {
          widgets.unshift(defaultWidget('brand-menu-btn', 'brand'));
        }
        if (!widgets.some((widget) => widget.id === 'window-controls')) {
          widgets.push(defaultWidget('window-controls', 'window-controls'));
        }
        base.panels[0].widgets = widgets;
      }
    } catch (e) {}
    try {
      const rawBottom = settings && settings.sidebarBottomLayout;
      const parsedBottom = typeof rawBottom === 'string' ? JSON.parse(rawBottom) : rawBottom;
      if (Array.isArray(parsedBottom) && parsedBottom.length) {
        const sidebar = base.panels[1];
        const existing = new Set(sidebar.widgets.map(widgetKey));
        parsedBottom.forEach((item) => {
          const widget = widgetFromOldItem(item);
          if (!widget) return;
          const key = widgetKey(widget);
          if (existing.has(key)) return;
          existing.add(key);
          if (widget.type === 'spacer') {
            sidebar.widgets.splice(sidebar.widgets.length - 1, 0, widget);
          } else {
            sidebar.widgets.push(widget);
          }
        });
      }
    } catch (e) {}
    return base;
  }

  function normalizeWidget(raw) {
    if (!raw || typeof raw !== 'object') return null;
    let type = String(raw.type || '').toLowerCase();
    const entry = BASE_CATALOG.find((candidate) => candidate.id === raw.id);
    if (!type && entry) type = entry.type;
    if (type === 'margin') type = 'spacer';
    if (type === 'custom-link') type = 'link';

    if (type === 'spacer' || type === 'separator') {
      return { id: cleanId(raw.id, nextUid(type)), type: type, enabled: raw.enabled !== false };
    }
    if (type === 'link') {
      const url = typeof raw.url === 'string' ? raw.url.trim() : '';
      if (!url) return null;
      const name = typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim()
        : (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return 'Link'; } })();
      return {
        id: cleanId(raw.id, nextUid('link')),
        type: 'link',
        name: name,
        url: url,
        favicon: raw.favicon || (ctx && ctx.getFaviconForUrl ? ctx.getFaviconForUrl(url) : null),
        openInSidebar: raw.openInSidebar === true || raw.sidebar === true || raw.openInSide === true,
        sidebarSide: (raw.sidebarSide || raw.sidebarPosition || raw.side) === 'left' ? 'left' : 'right',
        requestMobileSite: raw.requestMobileSite !== false && raw.mobileSite !== false,
        enabled: raw.enabled !== false
      };
    }
    if (type === 'collapse' || type === 'panel-collapse' || type === 'collapse-panel' || type === 'auto-collapse' || type === 'autocollapse' || type === 'panel-toggle') {
      const panelId = typeof raw.panelId === 'string' ? raw.panelId
        : (typeof raw.targetPanelId === 'string' ? raw.targetPanelId
          : (typeof raw.targetPanel === 'string' ? raw.targetPanel
            : (typeof raw.collapsePanel === 'string' ? raw.collapsePanel
              : (typeof raw.panel === 'string' ? raw.panel : 'panel-top'))));
      return {
        id: cleanId(raw.id, nextUid('collapse')),
        type: 'collapse',
        panelId: panelId,
        enabled: raw.enabled !== false
      };
    }
    if (type === 'extension') {
      const extensionId = String(raw.extensionId || String(raw.id || '').replace(/^ext:/, '')).trim();
      if (!extensionId) return null;
      return {
        id: cleanId(raw.id, 'ext:' + extensionId),
        type: 'extension',
        extensionId: extensionId,
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Extension',
        enabled: raw.enabled !== false
      };
    }
    if (type === 'system' || type === 'brand' || type === 'urlbar' || type === 'tabs' || type === 'pinned' || type === 'bookmarks' || type === 'window-controls' || type === 'active' || type === 'extensions') {
      const known = BASE_CATALOG.find((candidate) => candidate.id === raw.id);
      if (!known && type !== 'extension') {
        if (type === 'system') return null;
      }
      const normalized = {
        id: cleanId(raw.id, nextUid(type)),
        type: known ? known.type : type,
        enabled: raw.enabled !== false
      };
      if (normalized.type === 'urlbar' || normalized.type === 'bookmarks') {
        const width = Number(raw.width);
        if (Number.isFinite(width) && width > 0) {
          normalized.width = clamp(Math.round(width), WIDGET_WIDTH_MIN, WIDGET_WIDTH_MAX);
        }
      }
      if (normalized.type === 'urlbar' && typeof raw.showFullUrl === 'boolean') {
        normalized.showFullUrl = raw.showFullUrl;
      }
      if (normalized.type === 'bookmarks') {
        if (typeof raw.folderHoverOpen === 'boolean') normalized.folderHoverOpen = raw.folderHoverOpen;
        if (typeof raw.openFolderInMenu === 'boolean') normalized.openFolderInMenu = raw.openFolderInMenu;
      }
      const display = widgetDisplay({ type: normalized.type, display: raw.display });
      if (display) normalized.display = display;
      if (normalized.type === 'window-controls') {
        if (raw.flipHorizontal === true) normalized.flipHorizontal = true;
        if (raw.flipVertical === true) normalized.flipVertical = true;
      }
      return normalized;
    }
    return null;
  }

  // Sidebar cut-off is one contiguous block touching the rail: the bottom
  // rows of a top stack, or the top rows of a bottom stack. Keeping it
  // contiguous is what lets the rail rise to the bar immediately above the
  // block without crossing a full-width bar.
  function normalizeCutoffList(panels, edge) {
    if (!Array.isArray(panels) || !HORIZONTAL_EDGES.has(edge)) return;
    const flags = panels.map((panel) => panel.sidebarCutoff === true);
    if (edge === 'top') {
      const first = flags.indexOf(true);
      if (first < 0) return;
      panels.forEach((panel, index) => { panel.sidebarCutoff = index >= first; });
    } else {
      const last = flags.lastIndexOf(true);
      if (last < 0) return;
      panels.forEach((panel, index) => { panel.sidebarCutoff = index <= last; });
    }
  }

  function normalizeSidebarCutoff(edge) {
    if (!layout || !HORIZONTAL_EDGES.has(edge)) return;
    normalizeCutoffList(layout.panels.filter((panel) => panel.edge === edge), edge);
  }

  function sanitizeLayout(raw) {
    let input = raw;
    if (typeof input === 'string') {
      try { input = JSON.parse(input); } catch (e) { input = null; }
    }
    if (!input || typeof input !== 'object' || !Array.isArray(input.panels)) input = defaultLayout();
    const sourceVersion = Number(input.version);
    const migrating = !Number.isFinite(sourceVersion) || sourceVersion < LAYOUT_VERSION;

    const panels = [];
    const seenPanels = new Set();
    const usedWidgets = new Set();

    input.panels.forEach((rawPanel) => {
      if (!rawPanel || typeof rawPanel !== 'object') return;
      let id = cleanId(rawPanel.id, '');
      if (!id) return;
      if (seenPanels.has(id)) return;
      seenPanels.add(id);

      let edge = EDGES.includes(rawPanel.edge) ? rawPanel.edge : 'top';
      if (id === 'panel-top') edge = 'top';
      if (id === 'panel-sidebar' && HORIZONTAL_EDGES.has(edge)) edge = 'left';

      const probe = { id: id, edge: edge };
      const limits = sizeLimits(probe);
      let thickness = Number(rawPanel.thickness);
      if (!Number.isFinite(thickness) || thickness <= 0) thickness = defaultPanelSize(probe);
      thickness = clamp(Math.round(thickness), limits.min, limits.max);

      // A compact vertical panel keeps its rail width while it is docked to a
      // horizontal edge, so it can return to that width instead of the default
      // vertical size.
      let compactThickness;
      if (isHorizontal(probe)) {
        const stored = Number(rawPanel.compactThickness);
        if (Number.isFinite(stored)) {
          const candidate = clamp(Math.round(stored), PANEL_SIZE_MIN, PANEL_SIZE_MAX_VERTICAL);
          if (candidate <= PANEL_COMPACT_MAX) compactThickness = candidate;
        }
      }

      const widgets = [];
      (Array.isArray(rawPanel.widgets) ? rawPanel.widgets : []).forEach((rawWidget) => {
        const widget = normalizeWidget(rawWidget);
        if (!widget) return;
        const key = widgetKey(widget);
        if (!isMulti(widget)) {
          if (usedWidgets.has(key)) return;
          usedWidgets.add(key);
        } else if (widgets.some((existing) => existing.id === widget.id)) {
          widget.id = nextUid(widget.type);
        }
        widget.enabled = true;
        widgets.push(widget);
      });

      // Tabs became the sidebar's flexible filler in layout v3. A spacer
      // below them is now redundant and would leave a dead gap in the bottom
      // action row, so drop one during the upgrade.
      if (migrating && id === 'panel-sidebar') {
        const tabsIndex = widgets.findIndex((widget) => widget.type === 'tabs');
        if (tabsIndex >= 0) {
          for (let i = widgets.length - 1; i > tabsIndex; i -= 1) {
            if (widgets[i].type === 'spacer') widgets.splice(i, 1);
          }
        }
      }

      const panel = {
        id: id,
        edge: edge,
        thickness: thickness,
        // Only extra vertical side panels collapse to a slim strip. Horizontal
        // bars keep their height, and the built-in sidebar has its own rail.
        collapsed: !HORIZONTAL_EDGES.has(edge) && id !== 'panel-sidebar' && rawPanel.collapsed === true,
        // Auto-hide slides the panel out of the window edge until hovered.
        autoHide: rawPanel.autoHide === true,
        // The page-facing divider is on by default; only an explicit false
        // turns it off so older saved layouts keep their lines.
        border: rawPanel.border !== false,
        // Horizontal bars can stop at the left rail so the sidebar runs to
        // the window edge through the freed space. Vertical panels cannot
        // use it, so ignore stale values when a panel was moved.
        sidebarCutoff: HORIZONTAL_EDGES.has(edge) && rawPanel.sidebarCutoff === true,
        name: typeof rawPanel.name === 'string' && rawPanel.name.trim() ? rawPanel.name.trim() : undefined,
        widgets: widgets
      };
      if (compactThickness !== undefined) panel.compactThickness = compactThickness;
      panels.push(panel);
    });

    // Version 3 treated cut-off as edge-wide, so several rows could carry the
    // flag. Keep only the row touching the rail: that is the smallest block
    // and matches a bar the user picked from a stack.
    HORIZONTAL_EDGES.forEach((edge) => {
      const edgePanels = panels.filter((panel) => panel.edge === edge);
      const cut = edgePanels.filter((panel) => panel.sidebarCutoff);
      if (sourceVersion === 3 && cut.length > 1) {
        const keep = edge === 'top' ? cut[cut.length - 1] : cut[0];
        edgePanels.forEach((panel) => { panel.sidebarCutoff = panel === keep; });
      }
      normalizeCutoffList(edgePanels, edge);
    });

    // The main chrome panels always exist; losing them would leave no reliable
    // way back into the editor.
    if (!panels.some((panel) => panel.id === 'panel-top')) {
      panels.unshift(defaultLayout().panels[0]);
    }
    // The sidebar is optional. It is only present when the user's saved layout
    // includes it, so deleting it survives a reload.

    // Required widgets cannot be deleted, only moved.
    const topPanel = panels.find((panel) => panel.id === 'panel-top');
    const allWidgets = () => panels.reduce((list, panel) => list.concat(panel.widgets), []);

    if (!allWidgets().some((widget) => widget.id === 'brand-menu-btn')) {
      const target = panels.find(isHorizontal) || topPanel;
      target.widgets.unshift(defaultWidget('brand-menu-btn', 'brand'));
    }
    if (!allWidgets().some((widget) => widget.id === 'address-container')) {
      const target = panels.find(isHorizontal) || topPanel;
      const brandIndex = target.widgets.findIndex((widget) => widget.id === 'brand-menu-btn');
      target.widgets.splice(brandIndex >= 0 ? brandIndex + 1 : 0, 0, defaultWidget('address-container', 'urlbar'));
    }

    // Remove singleton duplicates that could appear after merging core panels.
    const finalSeen = new Set();
    panels.forEach((panel) => {
      panel.widgets = panel.widgets.filter((widget) => {
        if (isMulti(widget)) return true;
        const key = widgetKey(widget);
        if (finalSeen.has(key)) return false;
        finalSeen.add(key);
        return true;
      });
    });

    // A collapse widget always points at a vertical side panel that still
    // exists. Horizontal bars cannot collapse. The built-in sidebar is a
    // valid target and toggles its own collapsed rail.
    const verticalIds = panels
      .filter((panel) => !HORIZONTAL_EDGES.has(panel.edge))
      .map((panel) => panel.id);
    const fallbackCollapsePanel = verticalIds[0] || '';
    panels.forEach((panel) => {
      panel.widgets.forEach((widget) => {
        if (!widget || widget.type !== 'collapse') return;
        if (!verticalIds.includes(widget.panelId)) widget.panelId = fallbackCollapsePanel;
      });
    });

    return { version: LAYOUT_VERSION, panels: panels };
  }

  function loadLayout() {
    const settings = ctx && ctx.getSettings ? ctx.getSettings() : null;
    let raw = null;
    try {
      if (settings && settings.panelLayout) {
        raw = typeof settings.panelLayout === 'string' ? JSON.parse(settings.panelLayout) : settings.panelLayout;
      }
    } catch (e) { raw = null; }
    if (!raw && typeof localStorage !== 'undefined') {
      try {
        const stored = localStorage.getItem('napture-panel-layout');
        if (stored) raw = JSON.parse(stored);
      } catch (e) { raw = null; }
    }
    if (!raw) {
      const legacyIsDefault = ctx && typeof ctx.isLegacyToolbarDefault === 'function'
        ? ctx.isLegacyToolbarDefault()
        : false;
      raw = legacyIsDefault ? defaultLayout() : migrateFromLegacy(settings);
    }
    return sanitizeLayout(raw);
  }

  function serialize() {
    if (!layout) layout = defaultLayout();
    return JSON.stringify(layout);
  }

  function persist(skipSave) {
    if (!layout) return;
    const json = serialize();
    if (ctx && ctx.getSettings) {
      const settings = ctx.getSettings();
      if (settings) settings.panelLayout = json;
    }
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem('napture-panel-layout', json);
    } catch (e) {}
    if (!skipSave && ctx && ctx.saveSetting) {
      try {
        const pending = ctx.saveSetting('panelLayout', json);
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch (e) {}
    }
  }

  // Widget settings cards for the link bar and bookmarks used to live only in
  // top-level settings. Keep them on the widget too so a preset or saved layout
  // carries the complete widget configuration, then sync them to the shared
  // settings the address bar and bookmark rows read at render time.
  function applyWidgetConfigFromLayout(targetLayout) {
    if (!targetLayout) return;
    const settings = ctx && ctx.getSettings ? ctx.getSettings() : null;
    if (!settings) return;
    let changed = false;
    let folderChanged = false;
    const saveSetting = (key, value) => {
      if (!ctx || !ctx.saveSetting) return;
      try {
        const pending = ctx.saveSetting(key, value);
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch (e) {}
    };
    targetLayout.panels.forEach((panel) => {
      panel.widgets.forEach((item) => {
        if (!item) return;
        if (item.type === 'urlbar' && typeof item.showFullUrl === 'boolean') {
          const value = item.showFullUrl === true;
          if (!!settings.showFullUrl !== value) {
            settings.showFullUrl = value;
            if (typeof window !== 'undefined' && window.currentSettings) window.currentSettings.showFullUrl = value;
            if (ctx && ctx.setShowFullUrl) ctx.setShowFullUrl(value);
            saveSetting('showFullUrl', value);
            changed = true;
          }
        }
        if (item.type === 'bookmarks') {
          ['folderHoverOpen', 'openFolderInMenu'].forEach((key) => {
            if (typeof item[key] !== 'boolean') return;
            const value = item[key] === true;
            if (!!settings[key] === value) return;
            settings[key] = value;
            if (typeof window !== 'undefined' && window.currentSettings) window.currentSettings[key] = value;
            saveSetting(key, value);
            changed = true;
            folderChanged = true;
          });
        }
      });
    });
    if (folderChanged && typeof window !== 'undefined' && typeof window.renderCustomBookmarks === 'function') {
      window.renderCustomBookmarks();
    }
    return changed;
  }

  function syncFromSettings() {
    if (!ctx) return;
    const settings = ctx.getSettings ? ctx.getSettings() : null;
    if (!settings) return;
    const rawLayout = settings.panelLayout;
    let next = null;
    if (rawLayout) {
      try {
        next = sanitizeLayout(rawLayout);
      } catch (e) {
        return;
      }
    } else if (typeof ctx.isLegacyToolbarDefault === 'function' && !ctx.isLegacyToolbarDefault()) {
      // The first run after upgrading: adopt the user's old customized toolbar
      // instead of dropping it for the new defaults.
      next = sanitizeLayout(migrateFromLegacy(settings));
    } else {
      return;
    }
    if (layout && JSON.stringify(layout) === JSON.stringify(next)) return;
    resetAutoHideRuntime(true);
    layout = next;
    applyWidgetConfigFromLayout(layout);
    // Do not echo a layout that already came back in our own serialized form.
    // Saving it again would broadcast another setting-changed event and let two
    // quick layout updates bounce each other in a loop.
    const alreadyNormalized = typeof rawLayout === 'string' && rawLayout === JSON.stringify(next);
    if (editing && !layout.panels.some((panel) => panel.id === selectedPanelId)) {
      selectedPanelId = 'panel-top';
    }
    persist(alreadyNormalized);
    render();
  }

  function getPanel(panelId) {
    if (!layout) return null;
    return layout.panels.find((panel) => panel.id === panelId) || null;
  }

  function findPanelOfWidget(widgetId) {
    if (!layout) return null;
    return layout.panels.find((panel) => panel.widgets.some((widget) => widget.id === widgetId)) || null;
  }

  function panelDisplayName(panel) {
    if (!panel) return tOr('panel_layout_title', 'Panel');
    if (panel.id === 'panel-top') return tOr('panel_name_top', 'Top bar');
    if (panel.id === 'panel-sidebar') {
      return panel.edge === 'right'
        ? tOr('panel_name_right', 'Right panel')
        : tOr('panel_name_left', 'Left panel');
    }
    return panel.name || tOr('panel_name_default', 'Panel');
  }

  function edgeLabel(edge) {
    return tOr('panel_edge_' + edge, edge.charAt(0).toUpperCase() + edge.slice(1));
  }

  // ---------------------------------------------------------------------------
  // DOM scaffold
  // ---------------------------------------------------------------------------
  function makeDiv(className) {
    const el = document.createElement('div');
    el.className = className;
    return el;
  }

  function ensureDocks() {
    const app = document.getElementById('app');
    const main = document.getElementById('main-container');
    if (!app || !main) return null;

    let top = document.getElementById('panel-dock-top');
    if (!top) {
      top = makeDiv('panel-dock panel-dock--top');
      top.id = 'panel-dock-top';
      top.dataset.edge = 'top';
      app.insertBefore(top, app.firstChild);
    }

    let bottom = document.getElementById('panel-dock-bottom');
    if (!bottom) {
      bottom = makeDiv('panel-dock panel-dock--bottom');
      bottom.id = 'panel-dock-bottom';
      bottom.dataset.edge = 'bottom';
      app.appendChild(bottom);
    }

    const viewport = document.getElementById('viewport-container');
    let left = document.getElementById('panel-dock-left');
    if (!left) {
      left = makeDiv('panel-dock panel-dock--left');
      left.id = 'panel-dock-left';
      left.dataset.edge = 'left';
      main.insertBefore(left, viewport || main.firstChild);
    }

    let right = document.getElementById('panel-dock-right');
    if (!right) {
      right = makeDiv('panel-dock panel-dock--right');
      right.id = 'panel-dock-right';
      right.dataset.edge = 'right';
      if (viewport && viewport.parentElement === main) {
        main.insertBefore(right, viewport.nextSibling);
      } else {
        main.appendChild(right);
      }
    }

    const header = document.getElementById('header-bar');
    if (header && header.parentElement !== top) top.appendChild(header);
    const sidebar = document.getElementById('sidebar');
    if (sidebar && sidebar.parentElement !== left) left.appendChild(sidebar);

    const workspace = document.getElementById('toolbar-customizer-workspace');
    if (workspace && workspace.parentElement !== app) app.appendChild(workspace);

    return { app: app, main: main, top: top, bottom: bottom, left: left, right: right };
  }

  function collectSources() {
    if (sources.size) return;

    const brand = document.getElementById('brand-menu-btn');
    const menu = document.getElementById('napture-main-menu');
    if (brand) {
      const brandContent = makeDiv('panel-brand-content');
      brandContent.appendChild(brand);
      if (menu) brandContent.appendChild(menu);
      sources.set('brand-menu-btn', brandContent);
    }

    ['back-btn', 'forward-btn', 'reload-btn', 'home-btn'].forEach((id) => {
      const node = document.getElementById(id);
      if (node) sources.set(id, node);
    });

    const address = document.getElementById('address-container');
    if (address) sources.set('address-container', address);

    const windowControls = document.querySelector('.window-controls');
    if (windowControls) sources.set('window-controls', windowControls);

    const tabs = document.querySelector('.tabs-section');
    if (tabs) sources.set('tabs', tabs);

    const pinned = document.getElementById('pinned-shortcuts');
    if (pinned) sources.set('pinned', pinned);

    const bookmarks = document.querySelector('.bookmarks-section');
    if (bookmarks) sources.set('bookmarks', bookmarks);

    const activityCards = document.getElementById('activity-cards-container');
    if (activityCards) {
      activeCardsElement = activityCards;
      if (!activeCardsHome) activeCardsHome = activityCards.parentElement;
      observeActiveCards();
    }
    ensureActiveWidgetListeners();
  }

  function stripLegacyChrome() {
    const header = document.getElementById('header-bar');
    if (header) {
      ['.header-left', '.header-center', '.header-right'].forEach((selector) => {
        const wrapper = header.querySelector(selector);
        if (wrapper) wrapper.remove();
      });
    }
    const sidebar = document.getElementById('sidebar');
    if (sidebar) {
      sidebar.querySelectorAll('.pinned-divider, .bookmarks-divider').forEach((node) => node.remove());
      const legacyBottom = document.getElementById('sidebar-bottom');
      if (legacyBottom) legacyBottom.remove();
    }
  }

  function getSidebarBottomHost(el) {
    let container = el.querySelector(':scope > .sidebar-bottom-container');
    if (!container) {
      container = makeDiv('sidebar-bottom-container');
      el.appendChild(container);
    }
    let host = container.querySelector(':scope > .sidebar-bottom');
    if (!host) {
      host = makeDiv('sidebar-bottom');
      container.appendChild(host);
    }
    host.classList.add('panel-widgets-host');
    host.dataset.panelId = 'panel-sidebar';
    return host;
  }

  // Extra vertical panels get the same action row as the sidebar: widgets
  // after the flexible tabs/spacer area sit in their own host, wrap into a
  // grid while the panel is open, and fold into one column in the rail.
  function getPanelActionHost(el, panel) {
    let host = el.querySelector(':scope > .panel-actions');
    if (!host) {
      host = makeDiv('panel-actions');
      el.appendChild(host);
    }
    host.classList.add('panel-widgets-host');
    host.dataset.panelId = panel.id;
    return host;
  }

  function panelActionStateFor(host) {
    let state = panelActionState.get(host);
    if (!state) {
      state = { order: [], rows: [], expandedWidth: 0, narrow: undefined, lastExpanded: false };
      panelActionState.set(host, state);
    }
    return state;
  }

  function capturePanelActionRows(host, state) {
    if (!host || !state || !host.isConnected) return;
    const children = sidebarWidgetChildren(host);
    const rows = [];
    let lastCenter = null;
    children.forEach((child) => {
      const rect = child.getBoundingClientRect();
      if (!rect || !(rect.height > 0)) return;
      const center = Math.round(rect.top + rect.height / 2);
      if (!rows.length || Math.abs(center - lastCenter) > 6) {
        rows.push([]);
        lastCenter = center;
      }
      rows[rows.length - 1].push(child.dataset.widgetId);
    });
    if (!rows.length) return;
    state.rows = rows;
    state.expandedWidth = host.clientWidth || host.offsetWidth || state.expandedWidth;
  }

  // A rail measured before its expanded row was ever rendered still needs the
  // right bottom-to-top order. Pack the widgets at the last expanded width so
  // the bottom-left entry stays at the bottom of the column.
  function estimatePanelActionRows(host, state) {
    const children = sidebarWidgetChildren(host).filter((child) => {
      const rects = typeof child.getClientRects === 'function' ? child.getClientRects() : [];
      return !rects || rects.length > 0;
    });
    if (!children.length) return [];
    const available = Math.max(0, (state.expandedWidth || 220) - 20);
    const rows = [[]];
    let used = 0;
    children.forEach((child) => {
      const fullRow = child.dataset.widgetType === 'active';
      const width = fullRow
        ? available
        : (child.dataset.widgetType === 'separator' ? 9 : (child.offsetWidth || 32));
      const row = rows[rows.length - 1];
      if (row.length && (fullRow || used + 4 + width > available)) {
        rows.push([]);
        used = 0;
      }
      used += (rows[rows.length - 1].length ? 4 : 0) + width;
      rows[rows.length - 1].push(child.dataset.widgetId);
    });
    return rows;
  }

  // A separator between actions is a narrow vertical line while they share a
  // row. As soon as the row wraps, a 9px line would be stranded at an edge, so
  // promote every action separator to its own full-width horizontal row. The
  // wrap decision is simulated with inline separators (9px) so the class does
  // not feed back into its own layout and flip indefinitely.
  function updatePanelActionSeparatorMode(host) {
    if (!host || !host.isConnected) return;
    const children = sidebarWidgetChildren(host).filter((child) => {
      const rects = typeof child.getClientRects === 'function' ? child.getClientRects() : [];
      return !rects || rects.length > 0;
    });
    const hasSeparator = children.some((child) => child.dataset.widgetType === 'separator');
    if (!hasSeparator || children.length < 2) {
      host.classList.remove('panel-actions--wrapped');
      return;
    }
    const available = host.clientWidth;
    if (!available) {
      host.classList.remove('panel-actions--wrapped');
      return;
    }
    let rows = 1;
    let used = 0;
    children.forEach((child) => {
      const width = child.dataset.widgetType === 'separator' ? 9 : (child.offsetWidth || 32);
      const next = used ? used + 4 + width : width;
      if (used && next > available) {
        rows += 1;
        used = width;
      } else {
        used = next;
      }
    });
    host.classList.toggle('panel-actions--wrapped', rows > 1);
  }

  function observePanelActions(host, panel) {
    if (typeof ResizeObserver === 'undefined' || !host) return;
    if (!panelActionsObserver) {
      panelActionsObserver = new ResizeObserver((entries) => {
        entries.forEach((entry) => {
          const target = entry.target;
          const targetPanel = getPanel(target.dataset.panelId);
          if (!targetPanel || isHorizontal(targetPanel) || targetPanel.thickness <= PANEL_COMPACT_MAX) return;
          const state = panelActionState.get(target);
          if (!state) return;
          updatePanelActionSeparatorMode(target);
          capturePanelActionRows(target, state);
        });
      });
    }
    panelActionsObserver.observe(host);
  }

  function orderPanelActionHost(host, panel, force) {
    if (!host || !panel) return;
    const state = panelActionStateFor(host);
    const narrow = panel.thickness <= PANEL_COMPACT_MAX;
    if (!force && state.narrow === narrow) return;
    state.narrow = narrow;

    if (!narrow) {
      state.lastExpanded = true;
      orderSidebarWidgets(host, state.order);
      updatePanelActionSeparatorMode(host);
      capturePanelActionRows(host, state);
      observePanelActions(host, panel);
      return;
    }

    const children = sidebarWidgetChildren(host);
    const present = new Set(children.map((child) => child.dataset.widgetId));
    let rows = state.rows
      .map((row) => row.filter((id) => present.has(id)))
      .filter((row) => row.length);
    if (!rows.length && state.lastExpanded) rows = estimatePanelActionRows(host, state);
    if (!rows.length) {
      // A panel born in the rail has no expanded grid to fold back, so keep
      // its model order. A panel that was expanded first falls back to a
      // single reversed row when the row geometry was never measurable.
      const fallback = state.lastExpanded
        ? children.slice().reverse().map((child) => child.dataset.widgetId)
        : (state.order.length ? state.order : children.map((child) => child.dataset.widgetId));
      orderSidebarWidgets(host, fallback);
      return;
    }
    const leading = [];
    const activeChild = children.find((child) => child.dataset.widgetType === 'active');
    const activeWidgetId = activeChild ? activeChild.dataset.widgetId : null;
    if (activeWidgetId && rows.length > 1 && rows[0].length === 1 && rows[0][0] === activeWidgetId) {
      leading.push(activeWidgetId);
      rows = rows.slice(1);
    }
    const columns = rows.reduce((max, row) => Math.max(max, row.length), 0);
    const ids = [];
    const queued = new Set(leading);
    for (let column = columns - 1; column >= 0; column -= 1) {
      rows.forEach((row) => {
        const id = row[column];
        if (!id || queued.has(id)) return;
        queued.add(id);
        ids.push(id);
      });
    }
    children.forEach((child) => {
      if (queued.has(child.dataset.widgetId)) return;
      queued.add(child.dataset.widgetId);
      ids.push(child.dataset.widgetId);
    });
    orderSidebarWidgets(host, leading.concat(ids));
  }

  function getHost(panel, el) {
    if (panel.id === 'panel-sidebar') {
      let host = el.querySelector('.sidebar-top');
      if (!host) {
        host = makeDiv('sidebar-top');
        el.insertBefore(host, el.firstChild);
      }
      host.classList.add('panel-widgets-host');
      host.dataset.panelId = panel.id;
      return host;
    }
    let host = el.querySelector(':scope > .panel-widgets');
    if (!host) {
      host = makeDiv('panel-widgets');
      el.insertBefore(host, el.firstChild);
    }
    host.classList.add('panel-widgets-host');
    host.dataset.panelId = panel.id;
    return host;
  }

  function getPanelElement(panel) {
    let el = panelEls.get(panel.id);
    if (el && !el.isConnected) {
      panelEls.delete(panel.id);
      el = null;
    }
    if (!el) {
      if (panel.id === 'panel-top') el = document.getElementById('header-bar');
      else if (panel.id === 'panel-sidebar') el = document.getElementById('sidebar');
    }
    if (!el) {
      el = makeDiv('chrome-panel panel-extra');
      el.id = 'napture-panel-' + panel.id;
      panelEls.set(panel.id, el);
    } else {
      panelEls.set(panel.id, el);
    }
    el.classList.add('chrome-panel');
    return el;
  }

  // ---------------------------------------------------------------------------
  // Widget content
  // ---------------------------------------------------------------------------
  function actionButtonConfig(id) {
    switch (id) {
      case 'downloads-btn':
        return {
          elementId: 'downloads-btn',
          title: tOr('nav_downloads', 'Downloads'),
          icon: ICONS.downloads,
          onClick: (btn) => ctx.toggleDownloads && ctx.toggleDownloads(btn)
        };
      case 'history-btn':
        return {
          elementId: 'history-btn',
          title: tOr('history', 'History'),
          icon: ICONS.history,
          onClick: (btn) => ctx.toggleHistory && ctx.toggleHistory(btn)
        };
      case 'newtab-btn':
        return {
          elementId: 'new-tab-btn',
          title: tOr('new_tab', 'New Tab'),
          icon: ICONS.newtab,
          onClick: () => ctx.createTab && ctx.createTab('napture://welcome', true)
        };
      default:
        return null;
    }
  }

  function getActionButton(id) {
    const cacheKey = 'button:' + id;
    if (dynamicNodes.has(cacheKey)) return dynamicNodes.get(cacheKey);
    const config = actionButtonConfig(id);
    if (!config) return null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = config.elementId;
    btn.className = 'nav-btn panel-action-btn';
    btn.title = config.title;
    btn.setAttribute('aria-label', config.title);
    btn.innerHTML = config.icon;
    btn.addEventListener('click', (event) => {
      if (editing) return;
      event.stopPropagation();
      config.onClick(btn);
    });
    dynamicNodes.set(cacheKey, btn);
    return btn;
  }

  function updateLinkButtonState(btn, item) {
    if (!btn || !item) return;
    const sidebarMode = item.openInSidebar === true;
    const side = item.sidebarSide === 'left' ? 'left' : 'right';
    const open = sidebarMode && ctx && ctx.isSideLinkOpen ? !!ctx.isSideLinkOpen(item.id) : false;
    btn.classList.toggle('panel-link-btn--sidebar', sidebarMode);
    btn.classList.toggle('is-active', open);
    if (sidebarMode) {
      btn.dataset.sidebarSide = side;
      btn.setAttribute('aria-pressed', open ? 'true' : 'false');
      btn.title = (item.name || tOr('link', 'Link')) + ' — ' + (open ? 'Close side page' : 'Open in side page (' + side + ')');
    } else {
      delete btn.dataset.sidebarSide;
      btn.removeAttribute('aria-pressed');
      btn.title = (item.name || tOr('link', 'Link')) + (item.url ? ' — ' + item.url : '');
    }
  }

  function getLinkButton(item) {
    const cacheKey = 'link:' + item.id;
    let btn = dynamicNodes.get(cacheKey);
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nav-btn panel-action-btn panel-link-btn';
      dynamicNodes.set(cacheKey, btn);
    }
    btn.id = 'panel-link-' + item.id;
    btn.setAttribute('aria-label', item.name || tOr('link', 'Link'));
    const favicon = item.favicon || (ctx.getFaviconForUrl ? ctx.getFaviconForUrl(item.url) : null);
    const iconMarkup = favicon
      ? '<img src="' + esc(favicon) + '" width="16" height="16" alt="" onerror="this.style.display=\'none\';if(this.nextElementSibling)this.nextElementSibling.classList.remove(\'hidden\');"><span class="panel-link-fallback hidden">' + ICONS.link + '</span>'
      : ICONS.link;
    btn.innerHTML = iconMarkup;
    updateLinkButtonState(btn, item);
    btn.onclick = (event) => {
      if (editing) return;
      event.stopPropagation();
      if (!item.url) return;
      if (item.openInSidebar === true && ctx.toggleSideLink) {
        ctx.toggleSideLink(item);
        return;
      }
      if (ctx.createTab) ctx.createTab(item.url, true);
      else if (ctx.navigate) ctx.navigate(item.url);
    };
    return btn;
  }

  function syncSideLinks() {
    if (!layout) return;
    layout.panels.forEach((panel) => {
      panel.widgets.forEach((item) => {
        if (!item || item.type !== 'link') return;
        const btn = dynamicNodes.get('link:' + item.id);
        if (btn) updateLinkButtonState(btn, item);
      });
    });
  }

  function createExtensionButton(extensionId, name, descriptor, icon) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-btn panel-action-btn panel-extension-btn';
    btn.dataset.extensionId = extensionId;
    btn.title = name;
    btn.setAttribute('aria-label', name);
    btn.innerHTML = icon || (ctx.extensionIconMarkup ? ctx.extensionIconMarkup(descriptor, 16) : ICONS.extension);
    btn.addEventListener('click', (event) => {
      if (editing) return;
      event.stopPropagation();
      if (!ctx.openExtensionPopup) return;
      const rect = btn.getBoundingClientRect();
      ctx.openExtensionPopup(extensionId, {
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom)
      });
    });
    return btn;
  }

  function getExtensionButton(item) {
    const cacheKey = 'extnode:' + item.id;
    let btn = dynamicNodes.get(cacheKey);
    const descriptor = ctx.getExtensionDescriptor ? ctx.getExtensionDescriptor(item.extensionId) : null;
    const name = (descriptor && descriptor.name) || item.name || 'Extension';
    if (!btn) {
      btn = createExtensionButton(item.extensionId, name, descriptor);
      // Keep the original id-based hook for layouts saved before the
      // combined Extensions widget existed.
      btn.id = 'panel-extension-' + item.id;
      dynamicNodes.set(cacheKey, btn);
    }
    btn.title = name;
    btn.setAttribute('aria-label', name);
    btn.innerHTML = ctx.extensionIconMarkup ? ctx.extensionIconMarkup(descriptor, 16) : ICONS.extension;
    return btn;
  }

  function getExtensionsWidget(item) {
    const cacheKey = 'extensions:' + item.id;
    let box = dynamicNodes.get(cacheKey);
    if (!box) {
      box = document.createElement('div');
      box.className = 'panel-extensions-widget';
      dynamicNodes.set(cacheKey, box);
    }
    box.innerHTML = '';
    let entries = [];
    try {
      entries = ctx && ctx.getExtensionPaletteItems ? (ctx.getExtensionPaletteItems() || []) : [];
    } catch (e) {
      entries = [];
    }
    const usable = entries.filter((entry) => entry && entry.extensionId);
    if (!usable.length) {
      const placeholder = document.createElement('span');
      placeholder.className = 'panel-extensions-empty';
      placeholder.title = tOr('extensions', 'Extensions');
      placeholder.setAttribute('aria-hidden', 'true');
      placeholder.innerHTML = ICONS.extension;
      box.appendChild(placeholder);
    } else {
      usable.forEach((entry) => {
        const descriptor = ctx.getExtensionDescriptor ? ctx.getExtensionDescriptor(entry.extensionId) : null;
        const name = entry.name || (descriptor && descriptor.name) || 'Extension';
        const icon = entry.icon || (ctx.extensionIconMarkup ? ctx.extensionIconMarkup(descriptor, 16) : ICONS.extension);
        box.appendChild(createExtensionButton(entry.extensionId, name, descriptor, icon));
      });
    }
    return box;
  }

  function isCollapsiblePanel(panel) {
    return !!panel && !isHorizontal(panel);
  }

  function isPanelTargetCollapsed(panel) {
    if (!panel) return false;
    if (panel.id === 'panel-sidebar') {
      return !!(ctx && typeof ctx.isSidebarCollapsed === 'function' && ctx.isSidebarCollapsed());
    }
    return panel.collapsed === true;
  }

  function collapseTargetPanel(item) {
    if (!item || !layout) return null;
    const target = getPanel(item.panelId);
    if (isCollapsiblePanel(target)) return target;
    return layout.panels.find((panel) => isCollapsiblePanel(panel)) || null;
  }

  // Same outline panel mark as the other Napture icons. The divider sits at
  // the target edge, closer to the edge while collapsed so the icon shows
  // both the side and the state without any arrows.
  function collapsePanelIcon(edge, collapsed) {
    const right = edge === 'right';
    const dividerX = right ? (collapsed ? 18 : 15) : (collapsed ? 6 : 9);
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<rect x="3" y="4" width="18" height="16" rx="2"></rect>' +
      '<line x1="' + dividerX + '" y1="4" x2="' + dividerX + '" y2="20"></line>' +
    '</svg>';
  }

  function updateCollapseButton(btn, item) {
    if (!btn || !item) return;
    const target = collapseTargetPanel(item);
    const collapsed = isPanelTargetCollapsed(target);
    btn.disabled = !target;
    btn.classList.toggle('is-active', collapsed);
    btn.setAttribute('aria-pressed', collapsed ? 'true' : 'false');
    if (target) {
      btn.title = (collapsed ? 'Expand ' : 'Collapse ') + panelDisplayName(target);
      btn.innerHTML = collapsePanelIcon(target.edge, collapsed);
    } else {
      btn.title = 'No vertical panel to collapse';
      btn.innerHTML = ICONS.collapse;
    }
    btn.setAttribute('aria-label', btn.title);
  }

  function syncCollapseButtons() {
    if (!layout) return;
    layout.panels.forEach((panel) => {
      panel.widgets.forEach((item) => {
        if (!item || item.type !== 'collapse') return;
        const btn = dynamicNodes.get('collapse:' + item.id);
        if (btn) updateCollapseButton(btn, item);
      });
    });
  }

  function getCollapseButton(item) {
    const cacheKey = 'collapse:' + item.id;
    let btn = dynamicNodes.get(cacheKey);
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nav-btn panel-action-btn panel-collapse-btn';
      dynamicNodes.set(cacheKey, btn);
    }
    btn.id = 'panel-collapse-' + item.id;
    updateCollapseButton(btn, item);
    btn.onclick = (event) => {
      if (editing) return;
      event.stopPropagation();
      const current = collapseTargetPanel(item);
      if (!current) return;
      togglePanelCollapsed(current.id);
    };
    return btn;
  }

  function getWidgetContent(item) {
    if (item.type === 'system') {
      if (sources.has(item.id)) return sources.get(item.id);
      return getActionButton(item.id);
    }
    if (item.type === 'brand') return sources.get('brand-menu-btn') || null;
    if (item.type === 'urlbar') return sources.get('address-container') || null;
    if (item.type === 'window-controls') return sources.get('window-controls') || null;
    if (item.type === 'tabs') return sources.get('tabs') || null;
    if (item.type === 'pinned') return sources.get('pinned') || null;
    if (item.type === 'bookmarks') return sources.get('bookmarks') || null;
    if (item.type === 'link') return getLinkButton(item);
    if (item.type === 'extension') return getExtensionButton(item);
    if (item.type === 'extensions') return getExtensionsWidget(item);
    if (item.type === 'collapse') return getCollapseButton(item);
    return null;
  }

  // ---------------------------------------------------------------------------
  // Active Widgets
  // ---------------------------------------------------------------------------
  function activeCardKey(card) {
    return String(card && card.id || '').replace(/-card$/, '');
  }

  function activeCardPriority(card) {
    return ACTIVE_CARD_IDS.indexOf(card && card.id);
  }

  function activeCardIsVisible(card) {
    return !!card && !card.classList.contains('hidden') && !card.classList.contains('dismissed');
  }

  // The cards are kept in a fixed DOM order, but the icon strip follows the
  // order in which activities became visible. That keeps the newest activity
  // first without duplicating any of the media/update controllers.
  function activeCardItems() {
    if (!activeCardsElement) return [];
    return ACTIVE_CARD_IDS
      .map((id) => activeCardsElement.querySelector('#' + id))
      .filter(activeCardIsVisible)
      .sort((a, b) => activeCardPriority(a) - activeCardPriority(b))
      .map((card) => ({ key: activeCardKey(card), card: card }));
  }

  function updateActiveOrder(items) {
    const visible = items.map((item) => item.key);
    const newlyVisible = visible.filter((key) => !activeVisibleKeys.has(key));
    if (newlyVisible.length) {
      newlyVisible.sort((a, b) => {
        return ACTIVE_CARD_IDS.indexOf(a + '-card') - ACTIVE_CARD_IDS.indexOf(b + '-card');
      });
      activeOrder = newlyVisible.concat(activeOrder);
    }
    activeOrder = activeOrder.filter((key) => visible.includes(key));
    visible.forEach((key) => {
      if (!activeOrder.includes(key)) activeOrder.push(key);
    });
    activeVisibleKeys = new Set(visible);
  }

  function activeArtworkSource() {
    if (!activeCardsElement) return '';
    const artwork = activeCardsElement.querySelector('#media-artwork-img');
    if (!artwork || artwork.classList.contains('hidden')) return '';
    return artwork.getAttribute('src') || '';
  }

  function activeIconSignature(items) {
    const present = new Set(items.map((item) => item.key));
    return activeOrder
      .filter((key) => present.has(key))
      .map((key) => key + ':' + (key === 'media' ? activeArtworkSource() : ''))
      .join('|');
  }

  function activeIconLabel(key) {
    switch (key) {
      case 'media': return tOr('active_widgets_media', 'Media playing');
      case 'update': return tOr('active_widgets_update', 'Update available');
      case 'whats-new': return tOr('active_widgets_whats_new', 'What\'s new');
      case 'default-browser': return tOr('active_widgets_default_browser', 'Default browser notice');
      case 'sync': return tOr('active_widgets_sync', 'Sync activity');
      default: return tOr('active_widgets', 'Active widgets');
    }
  }

  function renderActiveIcons(content, items) {
    const icons = content.querySelector('.active-widget-icons');
    if (!icons) return;
    icons.innerHTML = '';
    const present = new Set(items.map((item) => item.key));
    const ordered = activeOrder.filter((key) => present.has(key));
    ordered.forEach((key, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'active-widget-icon active-widget-icon--' + key + (index === 0 ? ' is-primary' : '');
      button.dataset.activeKind = key;
      button.title = activeIconLabel(key);
      button.setAttribute('aria-label', activeIconLabel(key));
      if (key === 'media') {
        const artwork = activeArtworkSource();
        if (artwork) {
          const image = document.createElement('img');
          image.src = artwork;
          image.alt = '';
          button.appendChild(image);
        } else {
          button.innerHTML = ICONS.music;
        }
      } else if (key === 'update') {
        button.innerHTML = ICONS.update;
      } else if (key === 'whats-new') {
        button.innerHTML = ICONS.sparkle;
      } else if (key === 'default-browser') {
        button.innerHTML = ICONS.window;
      } else if (key === 'sync') {
        button.innerHTML = ICONS.sync;
      } else {
        button.innerHTML = ICONS.active;
      }
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        openActiveWidgetMenu(content, button);
      });
      icons.appendChild(button);
    });
    icons.classList.toggle('is-empty', ordered.length === 0);
  }

  function activeWidgetIsCompact(panel) {
    if (!panel) return true;
    if (isHorizontal(panel)) return true;
    if (panel.id === 'panel-sidebar') return isSidebarCollapsed();
    return Number(panel.thickness) <= PANEL_COMPACT_MAX;
  }

  function notifyActiveWidgetLayoutChange() {
    if (!ctx || typeof ctx.onActiveWidgetLayoutChange !== 'function') return;
    try { ctx.onActiveWidgetLayoutChange(); } catch (e) {}
  }

  function updateActiveWidgetMode(content, panel) {
    if (!content || !panel) return;
    const wasCompact = content.classList.contains('is-compact');
    const compact = activeWidgetIsCompact(panel);
    const horizontal = isHorizontal(panel);
    content.classList.toggle('is-compact', compact);
    content.classList.toggle('is-expanded', !compact);
    content.classList.toggle('is-horizontal', horizontal);
    content.classList.toggle('is-vertical', !horizontal);
    const icons = content.querySelector('.active-widget-icons');
    if (icons) {
      // Mirror the expanded/compact decision inline so a stale stylesheet can
      // never leave the trigger visible above the inline full cards.
      icons.style.display = compact ? '' : 'none';
    }
    if (!compact) setActiveIconsExpanded(content, false);
    const cards = activeCardsFor(content);
    if (cards) {
      cards.setAttribute('role', compact ? 'dialog' : 'group');
      cards.setAttribute('aria-label', tOr('active_widgets', 'Active widgets'));
    }
    if (!compact) closeActiveWidgetMenu(content);
    if (wasCompact !== compact) notifyActiveWidgetLayoutChange();
  }

  function activeCardsFor(content) {
    if (!content) return null;
    return activeCardsHosts.get(content) || content.querySelector('.active-widgets-cards');
  }

  function positionActiveWidgetMenu(content) {
    const cards = activeCardsFor(content);
    if (!cards) return;
    const panelEl = content.closest('.chrome-panel');
    const rect = content.getBoundingClientRect();
    const viewportWidth = (typeof window !== 'undefined' && window.innerWidth) || 1200;
    const viewportHeight = (typeof window !== 'undefined' && window.innerHeight) || 800;
    const horizontal = panelEl ? panelEl.classList.contains('chrome-panel--horizontal') : false;
    const edge = (panelEl && panelEl.dataset.edge) || '';
    const maxWidth = Math.max(180, viewportWidth - 16);
    const wantedWidth = Math.min(300, Math.max(220, Math.round(rect.width) || 260), maxWidth);
    cards.style.width = wantedWidth + 'px';
    const menuWidth = Math.min(cards.offsetWidth || wantedWidth, maxWidth);
    const menuHeight = Math.min(cards.offsetHeight || 320, Math.max(160, viewportHeight - 16));
    let left;
    let top;
    if (horizontal || edge === 'top' || edge === 'bottom') {
      left = rect.left + rect.width / 2 - menuWidth / 2;
      top = rect.bottom + 8;
      if (edge === 'bottom' || (top + menuHeight > viewportHeight - 8 && rect.top - menuHeight - 8 >= 8)) {
        top = rect.top - menuHeight - 8;
      }
    } else if (edge === 'right') {
      left = rect.left - menuWidth - 8;
      if (left < 8) left = rect.right + 8;
      top = rect.top;
    } else {
      left = rect.right + 8;
      if (left + menuWidth > viewportWidth - 8) left = rect.left - menuWidth - 8;
      top = rect.top;
    }
    left = clamp(left, 8, Math.max(8, viewportWidth - menuWidth - 8));
    top = clamp(top, 8, Math.max(8, viewportHeight - menuHeight - 8));
    cards.style.left = Math.round(left) + 'px';
    cards.style.top = Math.round(top) + 'px';
    cards.style.maxHeight = Math.max(160, viewportHeight - 16) + 'px';
  }

  function activeOverlayClone() {
    if (!activeCardsElement) return null;
    const clone = activeCardsElement.cloneNode(true);
    clone.classList.remove('hidden', 'is-active-widget-unplaced', 'is-active-widget-menu');
    clone.classList.add('is-active-widget-menu');
    clone.querySelectorAll('.activity-card.hidden, .activity-card.dismissed').forEach((card) => card.remove());
    const mediaCard = clone.querySelector('#media-card');
    if (mediaCard) mediaCard.classList.remove('has-video');
    const video = clone.querySelector('#media-video-container');
    if (video) video.classList.add('hidden');
    const player = clone.querySelector('#media-video-player');
    if (player) player.removeAttribute('src');
    return clone;
  }

  // Measure the cards at the overlay's inner width before showing the native
  // view. This avoids opening at a provisional height and then jumping when the
  // real height arrives.
  function measureActiveOverlayHeight(clone) {
    if (!clone || typeof document === 'undefined' || !document.body) return 320;
    const probe = clone.cloneNode(true);
    probe.style.position = 'fixed';
    probe.style.left = '-10000px';
    probe.style.top = '0';
    probe.style.width = '282px';
    probe.style.margin = '0';
    probe.style.padding = '0';
    probe.style.visibility = 'hidden';
    probe.style.pointerEvents = 'none';
    probe.style.maxHeight = 'none';
    document.body.appendChild(probe);
    const measured = probe.getBoundingClientRect ? probe.getBoundingClientRect().height : 0;
    probe.remove();
    // The window, not the small omnibar-popup cap, is the real limit. The main
    // process still clamps the final bounds to the display.
    const viewport = Math.max(80, (window.innerHeight || 800) - 16);
    return Math.max(80, Math.min(viewport, Math.ceil(Number(measured) || 0) + 18));
  }

  function clearActiveOverlayClose() {
    if (activeOverlayCloseTimer) clearTimeout(activeOverlayCloseTimer);
    activeOverlayCloseTimer = null;
  }

  function scheduleActiveOverlayClose() {
    clearActiveOverlayClose();
    if (!activeOverlayContent) return;
    activeOverlayCloseTimer = setTimeout(() => {
      activeOverlayCloseTimer = null;
      closeActiveWidgetMenu(activeOverlayContent);
    }, 220);
  }

  function setActiveIconsExpanded(content, expanded) {
    if (!content) return;
    const icons = content.querySelector('.active-widget-icons');
    if (!icons) return;
    // The compact trigger stays visible while its menu is open; only expanded
    // panels hide the strip (via the inline display set in its mode update).
    icons.style.opacity = '';
    icons.removeAttribute('aria-hidden');
    icons.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  }

  function clearActiveOverlayState() {
    if (activeOverlayRefreshTimer) clearTimeout(activeOverlayRefreshTimer);
    activeOverlayRefreshTimer = null;
    activeOverlayRect = null;
    activeOverlayHtml = null;
    if (!activeOverlayContent) return;
    const content = activeOverlayContent;
    activeOverlayContent = null;
    clearActiveOverlayClose();
    content.classList.remove('active-widgets-overlay-open');
    setActiveIconsExpanded(content, false);
  }

  function activeOverlayPlacement(content) {
    const panelEl = content.closest('.chrome-panel');
    const edge = panelEl && panelEl.dataset.edge;
    if (edge === 'left') return 'right';
    if (edge === 'right') return 'left';
    if (edge === 'bottom') return 'above';
    return 'below';
  }

  function showActiveWidgetsOverlay(content, anchor) {
    if (typeof window === 'undefined' || !window.naptureAPI) return false;
    if (typeof window.naptureAPI.showActiveWidgetsOverlay !== 'function') return false;
    // Opening is idempotent. Re-sending on focus/click used to reset the
    // overlay's provisional height and make the menu jump.
    if (activeOverlayContent === content) return true;
    const target = anchor || content.querySelector('.active-widget-icon:hover') || content;
    const rect = target.getBoundingClientRect();
    const rectPayload = {
      top: rect.top,
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height
    };
    const clone = activeOverlayClone();
    if (!clone) return false;
    const html = clone.outerHTML;
    const height = measureActiveOverlayHeight(clone);
    let shown = false;
    try {
      shown = window.naptureAPI.showActiveWidgetsOverlay({
        html,
        width: 300,
        height: height,
        placement: activeOverlayPlacement(content),
        rect: rectPayload
      }) === true;
    } catch (e) {
      shown = false;
    }
    if (!shown) return false;
    activeOverlayContent = content;
    activeOverlayRect = rectPayload;
    activeOverlayHtml = html;
    clearActiveOverlayClose();
    content.classList.add('active-widgets-overlay-open');
    setActiveIconsExpanded(content, true);
    return true;
  }

  // Re-send the cards snapshot while the overlay is open so a clicked media
  // control and changed artwork show up without closing the menu.
  function refreshActiveWidgetsOverlay() {
    if (!activeOverlayContent || !activeOverlayRect || typeof window === 'undefined' || !window.naptureAPI) return;
    if (typeof window.naptureAPI.showActiveWidgetsOverlay !== 'function') return;
    const clone = activeOverlayClone();
    if (!clone) return;
    const html = clone.outerHTML;
    if (html === activeOverlayHtml) return;
    try {
      window.naptureAPI.showActiveWidgetsOverlay({
        html,
        width: 300,
        height: measureActiveOverlayHeight(clone),
        placement: activeOverlayPlacement(activeOverlayContent),
        rect: activeOverlayRect
      });
      activeOverlayHtml = html;
    } catch (e) {}
  }

  function scheduleActiveOverlayRefresh() {
    if (!activeOverlayContent) return;
    if (activeOverlayRefreshTimer) clearTimeout(activeOverlayRefreshTimer);
    activeOverlayRefreshTimer = setTimeout(() => {
      activeOverlayRefreshTimer = null;
      refreshActiveWidgetsOverlay();
    }, 30);
  }

  function openActiveWidgetMenu(content, anchor) {
    if (!content || editing || !content.classList.contains('is-compact') || content.classList.contains('is-empty')) return;
    // Native overlay stays above the page view; keep the page visible instead
    // of parking it and blanking the loaded document.
    if (showActiveWidgetsOverlay(content, anchor)) return;
    const cards = activeCardsFor(content);
    if (!cards) return;
    cards.style.visibility = 'hidden';
    content.classList.add('active-widget-menu-open');
    // A fixed child of a narrow vertical panel is contained by that panel and
    // clipped by the main workspace. Float the menu from <body> so it can use
    // the viewport and sit above every panel stacking context.
    if (cards.parentElement !== document.body) {
      cards.classList.add('is-active-widget-floating');
      document.body.appendChild(cards);
    }
    if (activeCardsElement && !activeCardsElement.classList.contains('is-active-widget-menu')) {
      activeCardsElement.classList.add('is-active-widget-menu');
    }
    setActiveIconsExpanded(content, true);
    positionActiveWidgetMenu(content);
    cards.style.visibility = '';
  }

  function closeActiveWidgetMenu(target) {
    if (activeOverlayContent && (!target || target === activeOverlayContent)) {
      clearActiveOverlayState();
      try {
        if (window.naptureAPI && typeof window.naptureAPI.hideActiveWidgetsOverlay === 'function') {
          window.naptureAPI.hideActiveWidgetsOverlay();
        }
      } catch (e) {}
    }
    const contents = target
      ? [target]
      : Array.from(document.querySelectorAll('.active-widgets-content.active-widget-menu-open'));
    contents.forEach((content) => {
      content.classList.remove('active-widget-menu-open');
      const cards = activeCardsFor(content);
      if (cards) {
        cards.style.visibility = '';
        cards.classList.remove('is-active-widget-floating');
        cards.style.left = '';
        cards.style.top = '';
        cards.style.width = '';
        cards.style.maxHeight = '';
        if (cards.parentElement === document.body) {
          const placeholder = content.querySelector('.active-widgets-placeholder');
          if (placeholder) content.insertBefore(cards, placeholder);
          else content.appendChild(cards);
        }
      }
      setActiveIconsExpanded(content, false);
    });
    if (activeCardsElement && activeCardsElement.classList.contains('is-active-widget-menu')) {
      activeCardsElement.classList.remove('is-active-widget-menu');
    }
  }

  function refreshActiveWidget(content) {
    if (!content || !content.isConnected) return;
    const items = activeCardItems();
    updateActiveOrder(items);
    content.classList.toggle('is-empty', items.length === 0);
    const wrapper = content.closest('.panel-widget--active');
    if (wrapper) wrapper.classList.toggle('is-empty', items.length === 0);
    content.dataset.activeCount = String(items.length);
    const signature = activeIconSignature(items);
    if (content.dataset.activeIconSignature !== signature) {
      content.dataset.activeIconSignature = signature;
      renderActiveIcons(content, items);
    }
    if (!items.length) {
      closeActiveWidgetMenu(content);
    } else {
      if (content.classList.contains('active-widget-menu-open')) {
        positionActiveWidgetMenu(content);
      }
      if (activeOverlayContent === content) scheduleActiveOverlayRefresh();
    }
  }

  function refreshActiveWidgets() {
    document.querySelectorAll('.active-widgets-content').forEach(refreshActiveWidget);
  }

  function updateActiveWidgetModes() {
    document.querySelectorAll('.active-widgets-content').forEach((content) => {
      const panel = getPanel(content.dataset.panelId);
      if (panel) updateActiveWidgetMode(content, panel);
    });
  }

  function bindActiveWidget(content) {
    let closeTimer = null;
    const clearCloseTimer = () => {
      if (closeTimer) clearTimeout(closeTimer);
      closeTimer = null;
    };
    const requestClose = () => {
      clearCloseTimer();
      if (activeOverlayContent === content) {
        scheduleActiveOverlayClose();
        return;
      }
      closeTimer = setTimeout(() => closeActiveWidgetMenu(content), 180);
    };
    const requestOpen = () => {
      clearCloseTimer();
      openActiveWidgetMenu(content);
    };
    content.addEventListener('mouseenter', requestOpen);
    content.addEventListener('mouseleave', requestClose);
    content.addEventListener('focusin', requestOpen);
    content.addEventListener('focusout', (event) => {
      // Clicking a non-focusable card area reports a null relatedTarget. The
      // pointer is still on the widget, so mouseleave/outside-click will close
      // the menu; only an explicit focus move to another control closes here.
      if (!event.relatedTarget) return;
      if (content.contains(event.relatedTarget)) return;
      requestClose();
    });
    const cards = activeCardsFor(content);
    if (cards) {
      // The menu is position:fixed, so crossing the small gap between the
      // icons and the cards can fire mouseleave on the widget. Entering the
      // menu cancels the pending close.
      cards.addEventListener('mouseenter', requestOpen);
      cards.addEventListener('mouseleave', requestClose);
      // The floating menu lives outside the widget, so its focus does not
      // bubble through the content's focusout handler.
      cards.addEventListener('focusout', (event) => {
        if (!event.relatedTarget) return;
        if (cards.contains(event.relatedTarget)) return;
        requestClose();
      });
    }
    content.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      clearCloseTimer();
      closeActiveWidgetMenu(content);
    });
  }

  function buildActiveWidget(panel, item) {
    const content = makeDiv('active-widgets-content');
    content.dataset.panelId = panel.id;
    const icons = makeDiv('active-widget-icons');
    icons.setAttribute('role', 'group');
    icons.setAttribute('aria-label', tOr('active_widgets', 'Active widgets'));
    icons.setAttribute('aria-expanded', 'false');
    const cards = makeDiv('active-widgets-cards');
    cards.setAttribute('role', 'group');
    cards.setAttribute('aria-label', tOr('active_widgets', 'Active widgets'));
    activeCardsHosts.set(content, cards);
    if (activeCardsElement) {
      activeCardsElement.classList.remove('is-active-widget-unplaced');
      cards.appendChild(activeCardsElement);
    }
    const placeholder = makeDiv('active-widgets-placeholder');
    placeholder.innerHTML = '<span class="active-widgets-placeholder-icon">' + ICONS.active + '</span>' +
      '<span class="active-widgets-placeholder-text">' + esc(tOr('active_widgets_empty', 'No active widgets')) + '</span>';
    content.appendChild(icons);
    content.appendChild(cards);
    content.appendChild(placeholder);
    bindActiveWidget(content);
    updateActiveWidgetMode(content, panel);
    refreshActiveWidget(content);
    return content;
  }

  function observeActiveCards() {
    if (!activeCardsElement || activeCardsObserver || typeof MutationObserver === 'undefined') return;
    activeCardsObserver = new MutationObserver(() => {
      if (initialized) refreshActiveWidgets();
    });
    activeCardsObserver.observe(activeCardsElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class']
    });
    // The video preview rewrites its own src for every captured frame. Only the
    // artwork image needs src tracking; observing the whole card subtree would
    // refresh the widget at video frame rate for no visible change.
    const artwork = activeCardsElement.querySelector('#media-artwork-img');
    if (artwork) {
      activeArtworkObserver = new MutationObserver(() => {
        if (initialized) refreshActiveWidgets();
      });
      activeArtworkObserver.observe(artwork, { attributes: true, attributeFilter: ['src'] });
    }
  }

  function ensureActiveWidgetListeners() {
    if (activeWidgetListenersBound || typeof document === 'undefined') return;
    activeWidgetListenersBound = true;
    if (window.naptureAPI && typeof window.naptureAPI.onActiveWidgetsOverlayHover === 'function') {
      window.naptureAPI.onActiveWidgetsOverlayHover((hovered) => {
        if (!activeOverlayContent) return;
        if (hovered) clearActiveOverlayClose();
        else scheduleActiveOverlayClose();
      });
    }
    if (window.naptureAPI && typeof window.naptureAPI.onActiveWidgetsOverlayClosed === 'function') {
      window.naptureAPI.onActiveWidgetsOverlayClosed(() => clearActiveOverlayState());
    }
    if (window.naptureAPI && typeof window.naptureAPI.onOmnibarPopupAction === 'function') {
      window.naptureAPI.onOmnibarPopupAction((payload) => {
        if (!payload || payload.action !== 'active-widget-click') return;
        const id = payload.data && payload.data.id;
        if (!id) return;
        const control = document.getElementById(String(id));
        if (!control || typeof control.click !== 'function') return;
        // The card control lives in the chrome behind the native overlay. Run
        // its real click handler without letting the global outside-click
        // listener dismiss the overlay the user is still pointing at.
        window.__naptureActiveWidgetClick = true;
        try {
          control.click();
        } finally {
          window.__naptureActiveWidgetClick = false;
        }
        scheduleActiveOverlayRefresh();
      });
    }
    document.addEventListener('pointerdown', (event) => {
      if (!event.target || !event.target.closest) return closeActiveWidgetMenu();
      if (event.target.closest('.active-widgets-content')) return;
      if (event.target.closest('.active-widgets-cards.is-active-widget-floating')) return;
      closeActiveWidgetMenu();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeActiveWidgetMenu();
    });
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => closeActiveWidgetMenu());
    }
  }

  function homeActiveCards() {
    if (!activeCardsElement || !activeCardsHome) return;
    const anchor = activeCardsHome.querySelector('#downloads-panel') ||
      activeCardsHome.querySelector('.sidebar-bottom') || null;
    if (activeCardsElement.parentElement === activeCardsHome && activeCardsElement.nextElementSibling === anchor) return;
    activeCardsHome.insertBefore(activeCardsElement, anchor);
  }

  function detachActiveCards() {
    closeActiveWidgetMenu();
    if (!activeCardsElement) return;
    if (activeCardsElement.classList.contains('is-active-widget-menu')) {
      activeCardsElement.classList.remove('is-active-widget-menu');
    }
    if (activeCardsElement.parentElement) activeCardsElement.remove();
  }

  function placeActiveCards() {
    if (!activeCardsElement) return;
    const content = document.querySelector('.active-widgets-content');
    if (content) {
      activeCardsElement.classList.remove('is-active-widget-unplaced');
      const host = activeCardsFor(content);
      if (host && activeCardsElement.parentElement !== host) host.appendChild(activeCardsElement);
      const panel = getPanel(content.dataset.panelId);
      if (panel) updateActiveWidgetMode(content, panel);
      refreshActiveWidget(content);
      notifyActiveWidgetLayoutChange();
      return;
    }
    if (activeCardsElement.classList.contains('is-active-widget-menu')) {
      activeCardsElement.classList.remove('is-active-widget-menu');
    }
    // The activity cards are now owned by the panel widget. Without one in the
    // layout they must not appear as an unremovable card in the sidebar; keep
    // the real node in its home so media/update state stays alive, but hide it
    // until Active Widgets is placed somewhere.
    homeActiveCards();
    activeCardsElement.classList.add('is-active-widget-unplaced');
    notifyActiveWidgetLayoutChange();
  }

  function activeWidgetInLayout() {
    if (!layout) return false;
    return layout.panels.some((panel) => panel.widgets.some((item) => (
      item && item.type === 'active' && item.enabled !== false
    )));
  }

  function widgetClassNames(item) {
    const classes = [];
    if (item.type === 'system') {
      classes.push('panel-widget--system', 'panel-widget--compact');
      if (['back-btn', 'forward-btn', 'reload-btn', 'home-btn'].includes(item.id)) classes.push('panel-widget--nav');
      if (['downloads-btn', 'history-btn', 'newtab-btn'].includes(item.id)) classes.push('panel-widget--action');
    }
    if (item.type === 'brand') classes.push('panel-widget--brand', 'panel-widget--compact');
    if (item.type === 'urlbar') classes.push('panel-widget--urlbar', 'toolbar-address-wrapper');
    if (item.type === 'window-controls') classes.push('panel-widget--window', 'panel-widget--compact');
    if (item.type === 'tabs') classes.push('panel-widget--tabs');
    if (item.type === 'pinned') classes.push('panel-widget--pinned');
    if (item.type === 'bookmarks') classes.push('panel-widget--bookmarks');
    if (item.type === 'spacer') classes.push('panel-widget--spacer');
    if (item.type === 'separator') classes.push('panel-widget--separator', 'panel-widget--compact');
    if (item.type === 'link') classes.push('panel-widget--link', 'panel-widget--compact');
    if (item.type === 'extension') classes.push('panel-widget--extension', 'panel-widget--compact');
    if (item.type === 'extensions') classes.push('panel-widget--extensions');
    if (item.type === 'collapse') classes.push('panel-widget--collapse', 'panel-widget--compact');
    if (item.type === 'active') classes.push('panel-widget--active');
    if (['back-btn', 'forward-btn', 'reload-btn', 'home-btn', 'address-container', 'downloads-btn', 'history-btn', 'newtab-btn'].includes(item.id)) {
      classes.push('panel-widget--browser');
    }
    return classes;
  }

  function applyWidgetWidth(wrapper, item, panel) {
    if (!wrapper) return;
    if ((item.type !== 'urlbar' && item.type !== 'bookmarks') || !isHorizontal(panel) || !item.width) {
      wrapper.style.removeProperty('flex');
      wrapper.style.removeProperty('width');
      return;
    }
    const width = clamp(Math.round(Number(item.width) || 0), WIDGET_WIDTH_MIN, WIDGET_WIDTH_MAX);
    wrapper.style.flex = '0 1 ' + width + 'px';
    wrapper.style.width = width + 'px';
  }

  function beginWidgetWidthResize(event, handle, panelId, widgetId) {
    if (event.button !== undefined && event.button !== 0) return;
    const panel = getPanel(panelId);
    if (!panel) return;
    const item = panel.widgets.find((widget) => widget.id === widgetId);
    if (!item) return;
    event.preventDefault();
    event.stopPropagation();
    const wrapper = handle.parentElement;
    const startWidth = item.width || Math.round(wrapper.getBoundingClientRect().width) || 240;
    const startX = event.clientX;
    try { handle.setPointerCapture(event.pointerId); } catch (e) {}
    document.body.classList.add('is-resizing-widget');

    const move = (moveEvent) => {
      item.width = clamp(Math.round(startWidth + (moveEvent.clientX - startX)), WIDGET_WIDTH_MIN, WIDGET_WIDTH_MAX);
      applyWidgetWidth(wrapper, item, panel);
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      document.body.classList.remove('is-resizing-widget');
      try { handle.releasePointerCapture(event.pointerId); } catch (e) {}
      persist();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  function buildWidget(panel, item, index) {
    const wrapper = makeDiv('panel-widget');
    wrapper.dataset.widgetId = item.id;
    wrapper.dataset.widgetType = item.type;
    wrapper.dataset.index = String(index);
    widgetClassNames(item).forEach((className) => wrapper.classList.add(className));
    applyWidgetWidth(wrapper, item, panel);
    const display = widgetDisplay(item);
    if (display) {
      wrapper.dataset.display = display;
      wrapper.classList.add('panel-widget--display-' + display);
    }

    if (editing) {
      wrapper.classList.add('is-editable');
      wrapper.setAttribute('draggable', 'true');
      wrapper.setAttribute('role', 'group');
      wrapper.setAttribute('aria-label', widgetLabel(item));

      // Edit mode is layout-only: a transparent shield keeps the real control
      // (address input, bookmark, window buttons) from firing while dragging.
      wrapper.appendChild(makeDiv('panel-widget-shield'));

      if ((item.type === 'urlbar' || item.type === 'bookmarks') && isHorizontal(panel)) {
        const isBookmarks = item.type === 'bookmarks';
        const widthHandle = makeDiv('panel-widget-width-resizer');
        widthHandle.setAttribute('role', 'separator');
        widthHandle.setAttribute('aria-orientation', 'vertical');
        widthHandle.title = isBookmarks
          ? tOr('panel_resize_bookmarks_tip', 'Drag to resize the bookmarks widget. Double-click to reset.')
          : tOr('panel_resize_address_tip', 'Drag to resize the address bar. Double-click to reset.');
        widthHandle.setAttribute('aria-label', isBookmarks
          ? tOr('panel_resize_bookmarks', 'Resize bookmarks widget')
          : tOr('panel_resize_address', 'Resize address bar'));
        widthHandle.addEventListener('pointerdown', (event) => beginWidgetWidthResize(event, widthHandle, panel.id, item.id));
        widthHandle.addEventListener('dblclick', (event) => {
          event.preventDefault();
          event.stopPropagation();
          const target = getPanel(panel.id);
          const widget = target && target.widgets.find((candidate) => candidate.id === item.id);
          if (!widget) return;
          delete widget.width;
          persist();
          render();
          selectPanel(panel.id);
        });
        wrapper.appendChild(widthHandle);
      }

      wrapper.addEventListener('dragstart', (event) => {
        if (!editing) { event.preventDefault(); return; }
        // Resizing the address bar must not start a widget drag.
        if (event.target && event.target.closest && event.target.closest('.panel-widget-width-resizer')) {
          event.preventDefault();
          return;
        }
        hideWidgetTooltip();
        closeWidgetConfig();
        dragPayload = { kind: 'widget', panelId: panel.id, widgetId: item.id };
        wrapper.classList.add('is-dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', 'napture-panel-widget:' + item.id);
        }
      });
      wrapper.addEventListener('dragend', () => {
        wrapper.classList.remove('is-dragging');
        dragPayload = null;
        hideWidgetTooltip();
        clearDropIndicators();
      });
      wrapper.addEventListener('contextmenu', (event) => {
        // Right-clicking a widget while laying out should select its panel, not
        // open the normal browser/toolbar menu underneath the editor.
        event.preventDefault();
        event.stopPropagation();
        selectPanel(panel.id);
      });
      wrapper.addEventListener('dragover', (event) => {
        if (!dragPayload) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = dragDropEffect();
        const rect = wrapper.getBoundingClientRect();
        const horizontal = actionHostIsHorizontal(wrapper.parentElement, panel);
        const wrapped = horizontal && actionHostIsWrapped(wrapper.parentElement);
        const before = horizontal
          ? (wrapped
            ? event.clientY < rect.top + rect.height / 2
            : event.clientX < rect.left + rect.width / 2)
          : event.clientY < rect.top + rect.height / 2;
        wrapper.classList.toggle('drop-before', before);
        wrapper.classList.toggle('drop-after', !before);
      });
      wrapper.addEventListener('dragleave', (event) => {
        if (event.relatedTarget && wrapper.contains(event.relatedTarget)) return;
        wrapper.classList.remove('drop-before', 'drop-after');
      });
      wrapper.addEventListener('drop', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const before = wrapper.classList.contains('drop-before');
        clearDropIndicators();
        const targetIndex = index + (before ? 0 : 1);
        handleDropPayload(panel.id, targetIndex);
      });

      if (isRequired(item)) {
        wrapper.classList.add('is-required');
        wrapper.dataset.required = 'true';
        wrapper.setAttribute('aria-description', tOr('panel_required_widget', 'Required widget — move it anywhere, but it cannot be removed.'));
      }
    }

    if (item.type === 'separator') {
      const line = document.createElement('span');
      line.className = 'panel-separator-line';
      line.setAttribute('aria-hidden', 'true');
      wrapper.appendChild(line);
    } else if (item.type === 'active') {
      wrapper.appendChild(buildActiveWidget(panel, item));
    } else {
      const content = getWidgetContent(item);
      if (content) {
        // Layout editing must never type into the address bar, activate window
        // buttons or navigate a bookmark. Keep the control visible but inert.
        if (typeof content.toggleAttribute === 'function') content.toggleAttribute('inert', editing);
        if (item.type === 'window-controls') {
          content.classList.toggle('window-controls--flip-horizontal', item.flipHorizontal === true);
          content.classList.toggle('window-controls--flip-vertical', item.flipVertical === true);
        }
        wrapper.appendChild(content);
      }
    }

    // Keep the empty state on the wrapper too, so separator rules can tell
    // which neighbours gave their slot back without a nested `:has()`.
    if (item.type === 'tabs' || item.type === 'pinned' || item.type === 'bookmarks' || item.type === 'active') {
      const section = wrapper.querySelector('.tabs-section, .bookmarks-section, .pinned-shortcuts, .active-widgets-content');
      wrapper.classList.toggle('is-empty', !!(section && section.classList.contains('is-empty')));
    }

    if (editing) {
      // KDE-style hover affordance: the remove/configure controls live in a
      // floating chip so a wide widget never has a badge clipped by its panel.
      wrapper.addEventListener('mouseenter', () => handleWidgetTooltipEnter(panel.id, item.id, wrapper));
      wrapper.addEventListener('mouseleave', scheduleWidgetTooltipHide);
    }
    return wrapper;
  }

  function isToolbarControl(item) {
    if (!item) return false;
    // The Napture menu is the same compact height as the navigation buttons,
    // so it belongs in their row: a brand on a line of its own sat half a row
    // above the refresh button and never lined up with it.
    if (item.type === 'brand') return true;
    return item.type === 'system' &&
      ['back-btn', 'forward-btn', 'reload-btn', 'home-btn'].includes(item.id);
  }

  // Adjacent compact controls share one row in a vertical panel. One
  // full-width button per line wastes the rail, while a compact row matches the
  // browser toolbar they came from. The widgets stay separate and draggable.
  function appendVerticalWidgets(host, panel, items, startIndex) {
    let navRow = null;
    let navStart = 0;
    const flushNavRow = () => {
      if (!navRow) return;
      if (editing) bindHostDrop(navRow, panel, true, navStart);
      navRow = null;
    };
    // Separators and flexible spaces only belong inside the compact row when
    // another toolbar control follows them. A trailing divider still spans the
    // whole panel, and a leading one is ordinary content above the row.
    const hasNavAhead = (from) => {
      for (let i = from; i < items.length; i += 1) {
        if (isToolbarControl(items[i])) return true;
        if (!items[i] || (items[i].type !== 'separator' && items[i].type !== 'spacer')) return false;
      }
      return false;
    };
    items.forEach((item, offset) => {
      const index = startIndex + offset;
      const wrapper = buildWidget(panel, item, index);
      const inRow = isToolbarControl(item) ||
        (navRow && (item.type === 'separator' || item.type === 'spacer') && hasNavAhead(offset + 1));
      if (inRow) {
        if (!navRow) {
          navRow = makeDiv('panel-widget-row panel-widget-row--nav');
          navStart = index;
          host.appendChild(navRow);
        }
        navRow.appendChild(wrapper);
        return;
      }
      flushNavRow();
      host.appendChild(wrapper);
    });
    flushNavRow();
  }

  function widgetLabel(item) {
    const entry = BASE_CATALOG.find((candidate) => candidate.id === item.id);
    if (entry) return entry.name;
    if (item.type === 'link') return item.name || 'Custom Link';
    if (item.type === 'extension') return item.name || 'Extension';
    if (item.type === 'extensions') return tOr('extensions', 'Extensions');
    if (item.type === 'collapse') return 'Panel Collapse';
    if (item.type === 'separator') return tOr('fixed_separator', 'Separator');
    if (item.type === 'spacer') return tOr('flexible_space', 'Flexible Space');
    return item.type || 'Widget';
  }

  // ---------------------------------------------------------------------------
  // Widget tooltip & settings
  // ---------------------------------------------------------------------------
  function findWidgetAnchor(widgetId) {
    if (!widgetId || typeof document === 'undefined') return null;
    return document.querySelector('.panel-widget[data-widget-id="' + widgetId + '"]');
  }

  function cancelWidgetTooltipHide() {
    if (widgetTooltipHideTimer) {
      clearTimeout(widgetTooltipHideTimer);
      widgetTooltipHideTimer = null;
    }
  }

  function ensureWidgetTooltip() {
    let tooltip = document.getElementById('panel-widget-tooltip');
    if (tooltip) return tooltip;
    tooltip = makeDiv('panel-widget-tooltip hidden');
    tooltip.id = 'panel-widget-tooltip';
    tooltip.setAttribute('role', 'tooltip');
    tooltip.innerHTML =
      '<span class="panel-widget-tooltip-name"></span>' +
      '<div class="panel-widget-tooltip-actions">' +
        '<button type="button" class="panel-widget-tooltip-btn" data-tooltip-configure title="' +
          esc(tOr('panel_configure_widget', 'Configure widget')) + '" aria-label="' +
          esc(tOr('panel_configure_widget', 'Configure widget')) + '">' + ICONS.sliders + '</button>' +
        '<button type="button" class="panel-widget-tooltip-btn panel-widget-tooltip-btn--danger" data-tooltip-remove title="' +
          esc(tOr('panel_remove_widget', 'Remove widget')) + '" aria-label="' +
          esc(tOr('panel_remove_widget', 'Remove widget')) + '">' + ICONS.trash + '</button>' +
      '</div>';
    document.body.appendChild(tooltip);
    tooltip.addEventListener('mouseenter', () => {
      // Reaching the chip is the whole point of hover: never let the hide win
      // while the pointer is on an action button.
      widgetTooltipHovered = true;
      cancelWidgetTooltipHide();
    });
    tooltip.addEventListener('mouseleave', () => {
      widgetTooltipHovered = false;
      scheduleWidgetTooltipHide();
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('pointermove', (event) => {
        if (!pointerInWidgetTooltipZone(event.clientX, event.clientY)) return;
        cancelWidgetTooltipHide();
      });
    }

    const configure = tooltip.querySelector('[data-tooltip-configure]');
    configure.addEventListener('mousedown', (event) => event.stopPropagation());
    configure.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const target = widgetTooltipTarget;
      if (!target) return;
      hideWidgetTooltip();
      openWidgetConfig(target.panelId, target.widgetId, target.anchor);
    });

    const remove = tooltip.querySelector('[data-tooltip-remove]');
    remove.addEventListener('mousedown', (event) => event.stopPropagation());
    remove.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const target = widgetTooltipTarget;
      if (!target) return;
      hideWidgetTooltip();
      closeWidgetConfig();
      removeWidget(target.panelId, target.widgetId);
    });
    return tooltip;
  }

  function rectOverlapArea(a, b) {
    const overlapX = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const overlapY = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return overlapX * overlapY;
  }

  function tooltipPlacementScore(left, top, width, height, anchorRect, samePanelRects, otherPanelRects) {
    const margin = 8;
    const viewportWidth = (typeof window !== 'undefined' && window.innerWidth) || 1200;
    const viewportHeight = (typeof window !== 'undefined' && window.innerHeight) || 800;
    const clampedLeft = clamp(left, margin, Math.max(margin, viewportWidth - width - margin));
    const clampedTop = clamp(top, margin, Math.max(margin, viewportHeight - height - margin));
    const overflow = Math.abs(left - clampedLeft) + Math.abs(top - clampedTop);
    const placed = {
      left: clampedLeft,
      top: clampedTop,
      right: clampedLeft + width,
      bottom: clampedTop + height
    };
    // The widget being hovered is untouchable: covering it would hide the very
    // thing the pointer is on. Neighbours in the same panel are the next most
    // important obstacle, while widgets in other panels may be floated over so
    // the action chip is never squeezed into a gap that does not exist.
    const anchorOverlap = rectOverlapArea(placed, anchorRect);
    let samePanelOverlap = 0;
    samePanelRects.forEach((rect) => {
      samePanelOverlap += rectOverlapArea(placed, rect);
    });
    let otherPanelOverlap = 0;
    otherPanelRects.forEach((rect) => {
      otherPanelOverlap += rectOverlapArea(placed, rect);
    });
    return {
      left: clampedLeft,
      top: clampedTop,
      score: anchorOverlap * 1000000 + samePanelOverlap * 1000 + otherPanelOverlap * 10 + overflow
    };
  }

  function positionWidgetTooltip(anchor) {
    const tooltip = document.getElementById('panel-widget-tooltip');
    if (!tooltip || !anchor || tooltip.classList.contains('hidden')) return;
    const rect = anchor.getBoundingClientRect();
    const width = tooltip.offsetWidth || 170;
    const height = tooltip.offsetHeight || 32;
    const gap = 8;

    // Read every widget once. Widgets are split by panel so the chip can float
    // over another panel instead of being clamped back onto its own row.
    const anchorPanel = anchor.closest ? anchor.closest('.chrome-panel') : null;
    const samePanelRects = [];
    const otherPanelRects = [];
    const widgets = new Set();
    if (typeof document !== 'undefined' && document.querySelectorAll) {
      document.querySelectorAll('.panel-widget').forEach((el) => widgets.add(el));
    }
    widgets.forEach((el) => {
      if (!el || el === anchor) return;
      if (anchor.contains(el) || el.contains(anchor)) return;
      const widgetRect = el.getBoundingClientRect();
      if (!widgetRect || widgetRect.width <= 0 || widgetRect.height <= 0) return;
      const panel = el.closest ? el.closest('.chrome-panel') : null;
      if (!anchorPanel || !panel || panel === anchorPanel) samePanelRects.push(widgetRect);
      else otherPanelRects.push(widgetRect);
    });

    const centeredLeft = rect.left + (rect.width - width) / 2;
    const centeredTop = rect.top + (rect.height - height) / 2;
    // Right and below read naturally for a vertical sidebar and a top bar;
    // left and above are their flips, and ties keep that order. The aligned
    // variants only exist to keep the chip in the window without sliding it
    // back over the hovered widget.
    const candidates = [
      { left: rect.right + gap, top: centeredTop },
      { left: centeredLeft, top: rect.bottom + gap },
      { left: rect.left - width - gap, top: centeredTop },
      { left: centeredLeft, top: rect.top - height - gap },
      { left: rect.right + gap, top: rect.top },
      { left: rect.right + gap, top: rect.bottom - height },
      { left: rect.left - width - gap, top: rect.top },
      { left: rect.left - width - gap, top: rect.bottom - height },
      { left: rect.left, top: rect.bottom + gap },
      { left: rect.right - width, top: rect.bottom + gap },
      { left: rect.left, top: rect.top - height - gap },
      { left: rect.right - width, top: rect.top - height - gap }
    ];
    let best = null;
    candidates.forEach((candidate) => {
      const placement = tooltipPlacementScore(candidate.left, candidate.top, width, height, rect, samePanelRects, otherPanelRects);
      if (!best || placement.score < best.score) best = placement;
    });
    tooltip.style.left = Math.round(best.left) + 'px';
    tooltip.style.top = Math.round(best.top) + 'px';
  }

  function showWidgetTooltip(panelId, widgetId, anchor) {
    if (!editing || !anchor) return;
    const panel = getPanel(panelId);
    const item = panel && panel.widgets.find((widget) => widget.id === widgetId);
    if (!item) return;
    const tooltip = ensureWidgetTooltip();
    cancelWidgetTooltipHide();
    widgetTooltipTarget = { panelId: panelId, widgetId: widgetId, anchor: anchor };
    tooltip.querySelector('.panel-widget-tooltip-name').textContent = widgetLabel(item);
    const canConfigure = widgetCanConfigure(item);
    const canRemove = !isRequired(item);
    tooltip.querySelector('[data-tooltip-configure]').classList.toggle('hidden', !canConfigure);
    tooltip.querySelector('[data-tooltip-remove]').classList.toggle('hidden', !canRemove);
    tooltip.querySelector('.panel-widget-tooltip-actions').classList.toggle('hidden', !canConfigure && !canRemove);
    tooltip.classList.remove('hidden');
    positionWidgetTooltip(anchor);
  }

  function hideWidgetTooltip() {
    cancelWidgetTooltipHide();
    widgetTooltipHovered = false;
    widgetTooltipTarget = null;
    const tooltip = document.getElementById('panel-widget-tooltip');
    if (tooltip) tooltip.classList.add('hidden');
  }

  function scheduleWidgetTooltipHide() {
    cancelWidgetTooltipHide();
    widgetTooltipHideTimer = setTimeout(() => {
      widgetTooltipHideTimer = null;
      if (widgetTooltipHovered) return;
      hideWidgetTooltip();
    }, 320);
  }

  function handleWidgetTooltipEnter(panelId, widgetId, anchor) {
    if (!editing || !anchor) return;
    cancelWidgetTooltipHide();
    if (widgetTooltipTarget && widgetTooltipTarget.widgetId === widgetId) return;
    if (widgetTooltipTarget) {
      const tooltip = document.getElementById('panel-widget-tooltip');
      const tooltipRect = tooltip && !tooltip.classList.contains('hidden') ? tooltip.getBoundingClientRect() : null;
      // A widget underneath the visible chip is being crossed on the way to the
      // action buttons, not chosen. Keep the chip still so it stays reachable.
      if (tooltipRect && rectOverlapArea(anchor.getBoundingClientRect(), tooltipRect) > 0) return;
    }
    showWidgetTooltip(panelId, widgetId, anchor);
  }

  function pointNearRect(x, y, rect, padding) {
    return x >= rect.left - padding && x <= rect.right + padding &&
      y >= rect.top - padding && y <= rect.bottom + padding;
  }

  // While the chip is visible, the pointer may cross the empty gap between it
  // and the widget (or float over another panel) without dismissing it.
  function pointerInWidgetTooltipZone(x, y) {
    if (!widgetTooltipTarget) return false;
    const anchor = widgetTooltipTarget.anchor;
    const tooltip = document.getElementById('panel-widget-tooltip');
    if (!anchor || !tooltip || tooltip.classList.contains('hidden')) return false;
    if (!anchor.isConnected) return false;
    return pointNearRect(x, y, anchor.getBoundingClientRect(), 16) ||
      pointNearRect(x, y, tooltip.getBoundingClientRect(), 16);
  }

  function ensureWidgetConfig() {
    let config = document.getElementById('panel-widget-config');
    if (config) return config;
    config = makeDiv('panel-widget-config hidden');
    config.id = 'panel-widget-config';
    config.setAttribute('role', 'dialog');
    config.setAttribute('aria-label', tOr('panel_widget_settings', 'Widget settings'));
    config.innerHTML =
      '<div class="panel-widget-config-header">' +
        '<span class="panel-widget-config-title"></span>' +
        '<button type="button" class="panel-widget-config-close" data-widget-config-close title="' +
          esc(tOr('close', 'Close')) + '" aria-label="' + esc(tOr('close', 'Close')) + '">' + ICONS.close + '</button>' +
      '</div>' +
      '<div class="panel-widget-config-body"></div>';
    document.body.appendChild(config);
    config.addEventListener('mousedown', (event) => event.stopPropagation());
    config.addEventListener('click', (event) => {
      event.stopPropagation();
      if (event.target.closest('[data-widget-config-close]')) {
        closeWidgetConfig();
        return;
      }
      const option = event.target.closest('[data-widget-option]');
      if (!option || !widgetConfigTarget) return;
      setWidgetDisplay(widgetConfigTarget.panelId, widgetConfigTarget.widgetId, option.dataset.widgetOption);
    });
    config.addEventListener('change', (event) => {
      if (event.target.id === 'panel-widget-config-full-url') {
        applyFullUrlSetting(!!event.target.checked);
        return;
      }
      if (event.target.id === 'panel-widget-config-folder-hover') {
        applyBookmarkFolderSetting('folderHoverOpen', !!event.target.checked);
        return;
      }
      if (event.target.id === 'panel-widget-config-folder-menu') {
        applyBookmarkFolderSetting('openFolderInMenu', !!event.target.checked);
        return;
      }
      if (event.target.id === 'panel-widget-collapse-panel') {
        setCollapseTarget(event.target.value);
        return;
      }
      if (event.target.id === 'panel-widget-config-flip-horizontal') {
        applyWindowControlsFlip('flipHorizontal', !!event.target.checked);
        return;
      }
      if (event.target.id === 'panel-widget-config-flip-vertical') {
        applyWindowControlsFlip('flipVertical', !!event.target.checked);
        return;
      }
      if (event.target.id === 'panel-widget-link-sidebar') {
        const sideSelect = document.getElementById('panel-widget-link-sidebar-side');
        if (sideSelect) sideSelect.classList.toggle('is-inactive', !event.target.checked);
        const mobileInput = document.getElementById('panel-widget-link-mobile');
        const mobileSwitch = mobileInput && mobileInput.closest ? mobileInput.closest('.panel-widget-config-switch') : null;
        if (mobileSwitch) mobileSwitch.classList.toggle('is-inactive', !event.target.checked);
      }
    });
    config.addEventListener('submit', (event) => {
      if (!event.target.matches || !event.target.matches('[data-widget-link-form]')) return;
      event.preventDefault();
      saveLinkWidget();
    });
    return config;
  }

  function widgetConfigSwitchMarkup(id, name, desc, checked) {
    return '<label class="panel-widget-config-switch">' +
      '<span class="panel-widget-config-switch-text">' +
        '<span class="panel-widget-config-option-name">' + esc(name) + '</span>' +
        '<span class="panel-widget-config-option-desc">' + esc(desc) + '</span>' +
      '</span>' +
      '<input type="checkbox" id="' + esc(id) + '"' + (checked ? ' checked' : '') + '>' +
      '<span class="panel-widget-config-switch-track" aria-hidden="true"></span>' +
    '</label>';
  }

  function widgetConfigMarkup(item, panel) {
    const options = WIDGET_DISPLAY_OPTIONS[item.type];
    if (options) {
      const current = widgetDisplay(item);
      let markup = '<div class="panel-widget-config-label">' + esc(tOr('panel_widget_show_as', 'Show as')) + '</div>' +
        '<div class="panel-widget-config-options">' +
          options.map((option) => (
            '<button type="button" class="panel-widget-config-option' + (current === option.value ? ' is-active' : '') + '"' +
              ' data-widget-option="' + esc(option.value) + '" role="menuitemradio" aria-checked="' + (current === option.value ? 'true' : 'false') + '">' +
              '<span class="panel-widget-config-option-text">' +
                '<span class="panel-widget-config-option-name">' + esc(option.label) + '</span>' +
                '<span class="panel-widget-config-option-desc">' + esc(option.desc) + '</span>' +
              '</span>' +
              (current === option.value ? '<span class="panel-widget-config-check">' + ICONS.check + '</span>' : '') +
            '</button>'
          )).join('') +
        '</div>';
      // Folder behaviour belongs with the bookmark widget it controls, not in
      // the global Settings page.
      if (item.type === 'bookmarks') {
        const settings = (ctx && ctx.getSettings ? ctx.getSettings() : null) || {};
        const folderHover = typeof item.folderHoverOpen === 'boolean' ? item.folderHoverOpen : !!settings.folderHoverOpen;
        const folderMenu = typeof item.openFolderInMenu === 'boolean' ? item.openFolderInMenu : !!settings.openFolderInMenu;
        markup += '<div class="panel-widget-config-label">' + esc(tOr('panel_widget_folders', 'Folders')) + '</div>' +
          '<label class="panel-widget-config-switch">' +
            '<span class="panel-widget-config-switch-text">' +
              '<span class="panel-widget-config-option-name">' + esc(tOr('folder_hover_label', 'Hover to Open Folders')) + '</span>' +
              '<span class="panel-widget-config-option-desc">' + esc(tOr('folder_hover_desc', 'Open or close a folder by hovering over it.')) + '</span>' +
            '</span>' +
            '<input type="checkbox" id="panel-widget-config-folder-hover"' + (folderHover ? ' checked' : '') + '>' +
            '<span class="panel-widget-config-switch-track" aria-hidden="true"></span>' +
          '</label>' +
          '<label class="panel-widget-config-switch">' +
            '<span class="panel-widget-config-switch-text">' +
              '<span class="panel-widget-config-option-name">' + esc(tOr('folder_menu_label', 'Open Folders in a Menu')) + '</span>' +
              '<span class="panel-widget-config-option-desc">' + esc(tOr('folder_menu_desc', 'Open a folder and its bookmarks in a menu instead of expanding the list.')) + '</span>' +
            '</span>' +
            '<input type="checkbox" id="panel-widget-config-folder-menu"' + (folderMenu ? ' checked' : '') + '>' +
            '<span class="panel-widget-config-switch-track" aria-hidden="true"></span>' +
          '</label>';
      }
      return markup;
    }
    if (item.type === 'link') {
      const sidebarOn = item.openInSidebar === true;
      const side = item.sidebarSide === 'left' ? 'left' : 'right';
      const mobileOn = item.requestMobileSite !== false;
      return '<form class="panel-widget-config-link-form panel-widget-config-form" data-widget-link-form>' +
        '<label class="panel-widget-config-field">' +
          '<span>' + esc(tOr('panel_link_name', 'Name')) + '</span>' +
          '<input type="text" id="panel-widget-link-name" value="' + esc(item.name || '') + '"' +
            ' placeholder="' + esc(tOr('panel_link_name_placeholder', 'GitHub, YouTube, Reddit…')) + '" autocomplete="off">' +
        '</label>' +
        '<label class="panel-widget-config-field">' +
          '<span>' + esc(tOr('panel_link_url', 'Website URL')) + '</span>' +
          '<input type="text" inputmode="url" id="panel-widget-link-url" value="' + esc(item.url || '') + '"' +
            ' placeholder="' + esc(tOr('panel_link_url_placeholder', 'example.com or https://example.com')) + '" autocomplete="off" required>' +
        '</label>' +
        '<label class="panel-widget-config-switch">' +
          '<span class="panel-widget-config-switch-text">' +
            '<span class="panel-widget-config-option-name">' + esc(tOr('panel_link_open_sidebar', 'Open in sidebar')) + '</span>' +
            '<span class="panel-widget-config-option-desc">' + esc(tOr('panel_link_open_sidebar_desc', 'Open this site in a side page and toggle it from the link button.')) + '</span>' +
          '</span>' +
          '<input type="checkbox" id="panel-widget-link-sidebar" data-widget-link-sidebar' + (sidebarOn ? ' checked' : '') + '>' +
          '<span class="panel-widget-config-switch-track" aria-hidden="true"></span>' +
        '</label>' +
        '<label class="panel-widget-config-field">' +
          '<span>' + esc(tOr('panel_link_sidebar_side', 'Sidebar side')) + '</span>' +
          '<select id="panel-widget-link-sidebar-side" data-widget-link-sidebar-side' + (sidebarOn ? '' : ' class="is-inactive"') + '>' +
            '<option value="left"' + (side === 'left' ? ' selected' : '') + '>' + esc(tOr('left', 'Left')) + '</option>' +
            '<option value="right"' + (side === 'right' ? ' selected' : '') + '>' + esc(tOr('right', 'Right')) + '</option>' +
          '</select>' +
        '</label>' +
        '<label class="panel-widget-config-switch' + (sidebarOn ? '' : ' is-inactive') + '">' +
          '<span class="panel-widget-config-switch-text">' +
            '<span class="panel-widget-config-option-name">' + esc(tOr('panel_link_request_mobile', 'Request mobile site')) + '</span>' +
            '<span class="panel-widget-config-option-desc">' + esc(tOr('panel_link_request_mobile_desc', 'Ask this site for its mobile version inside the sidebar.')) + '</span>' +
          '</span>' +
          '<input type="checkbox" id="panel-widget-link-mobile" name="requestMobileSite" data-widget-link-mobile data-widget-link-request-mobile' + (mobileOn ? ' checked' : '') + '>' +
          '<span class="panel-widget-config-switch-track" aria-hidden="true"></span>' +
        '</label>' +
        '<div class="panel-widget-config-link-actions">' +
          '<button type="submit" class="panel-widget-config-link-save">' + esc(tOr('save', 'Save')) + '</button>' +
        '</div>' +
      '</form>';
    }
    if (item.type === 'collapse') {
      const panels = layout ? layout.panels.filter((panel) => isCollapsiblePanel(panel)) : [];
      if (!panels.length) {
        return '<div class="panel-widget-config-hint">' +
          esc(tOr('panel_collapse_no_target', 'Add a left or right panel first. Horizontal bars cannot collapse.')) +
        '</div>';
      }
      const currentId = (collapseTargetPanel(item) || panels[0] || {}).id || '';
      return '<div class="panel-widget-config-form">' +
        '<label class="panel-widget-config-field">' +
          '<span>' + esc(tOr('panel_collapse_target', 'Vertical panel')) + '</span>' +
          '<select id="panel-widget-collapse-panel" data-widget-collapse-panel>' +
            panels.map((panel) => (
              '<option value="' + esc(panel.id) + '"' + (panel.id === currentId ? ' selected' : '') + '>' + esc(panelDisplayName(panel)) + '</option>'
            )).join('') +
          '</select>' +
        '</label>' +
      '</div>';
    }
    if (item.type === 'window-controls') {
      const resolvedPanel = panel || (widgetConfigTarget ? getPanel(widgetConfigTarget.panelId) : null);
      const horizontal = !resolvedPanel || isHorizontal(resolvedPanel);
      const rowFlip = widgetConfigSwitchMarkup(
        'panel-widget-config-flip-horizontal',
        tOr(horizontal ? 'panel_window_flip' : 'panel_window_flip_open', horizontal ? 'Flip window controls' : 'Flip open panel'),
        tOr(horizontal ? 'panel_window_flip_desc' : 'panel_window_flip_open_desc', horizontal
          ? 'Put Close on the left and Minimize on the right.'
          : 'Put Close on the left and Minimize on the right when the panel is open.'),
        item.flipHorizontal === true
      );
      if (horizontal) return rowFlip;
      const verticalFlip = widgetConfigSwitchMarkup(
        'panel-widget-config-flip-vertical',
        tOr('panel_window_flip_collapsed', 'Flip collapsed panel'),
        tOr('panel_window_flip_collapsed_desc', 'Put Close at the top and Minimize at the bottom when the panel is collapsed.'),
        item.flipVertical === true
      );
      return '<div class="panel-widget-config-label">' + esc(tOr('panel_window_order', 'Window button order')) + '</div>' +
        rowFlip + verticalFlip;
    }
    if (item.type === 'urlbar') {
      const settings = ctx && ctx.getSettings ? ctx.getSettings() : null;
      const checked = typeof item.showFullUrl === 'boolean' ? item.showFullUrl : !!(settings && settings.showFullUrl);
      return '<label class="panel-widget-config-switch">' +
        '<span class="panel-widget-config-switch-text">' +
          '<span class="panel-widget-config-option-name">' + esc(tOr('panel_show_full_url', 'Show full URL')) + '</span>' +
          '<span class="panel-widget-config-option-desc">' + esc(tOr('panel_show_full_url_desc', 'Display the complete address instead of just the site and page.')) + '</span>' +
        '</span>' +
        '<input type="checkbox" id="panel-widget-config-full-url"' + (checked ? ' checked' : '') + '>' +
        '<span class="panel-widget-config-switch-track" aria-hidden="true"></span>' +
      '</label>';
    }
    return '';
  }

  function renderWidgetConfig(item) {
    if (!item || !widgetCanConfigure(item)) return;
    const config = ensureWidgetConfig();
    const panel = widgetConfigTarget ? getPanel(widgetConfigTarget.panelId) : null;
    config.querySelector('.panel-widget-config-title').textContent = widgetLabel(item);
    config.querySelector('.panel-widget-config-body').innerHTML = widgetConfigMarkup(item, panel);
  }

  function positionWidgetConfig(anchor) {
    const config = document.getElementById('panel-widget-config');
    if (!config || config.classList.contains('hidden')) return;
    const target = anchor || (widgetConfigTarget ? findWidgetAnchor(widgetConfigTarget.widgetId) : null);
    if (!target) {
      closeWidgetConfig();
      return;
    }
    const panel = widgetConfigTarget ? getPanel(widgetConfigTarget.panelId) : null;
    const rect = target.getBoundingClientRect();
    const width = config.offsetWidth || 250;
    const height = config.offsetHeight || 130;
    const viewportWidth = (typeof window !== 'undefined' && window.innerWidth) || 1200;
    const viewportHeight = (typeof window !== 'undefined' && window.innerHeight) || 800;
    let left;
    let top;
    if (panel && isHorizontal(panel)) {
      left = rect.left + rect.width / 2 - width / 2;
      top = rect.bottom + 10;
      if (top + height > viewportHeight - 8) top = Math.max(8, rect.top - height - 10);
    } else {
      left = rect.right + 10;
      top = rect.top;
      if (left + width > viewportWidth - 8) left = Math.max(8, rect.left - width - 10);
      if (top + height > viewportHeight - 8) top = Math.max(8, viewportHeight - height - 8);
    }
    left = clamp(left, 8, Math.max(8, viewportWidth - width - 8));
    config.style.left = Math.round(left) + 'px';
    config.style.top = Math.round(top) + 'px';
  }

  function openWidgetConfig(panelId, widgetId, anchor) {
    const panel = getPanel(panelId);
    const item = panel && panel.widgets.find((widget) => widget.id === widgetId);
    if (!item || !widgetCanConfigure(item)) return;
    // Opening another widget's card abandons an unsaved new link. The only
    // exception is reopening the same card, which keeps its typed values.
    const draft = pendingLinkDraft;
    if (draft && (draft.panelId !== panelId || draft.widgetId !== widgetId) && discardPendingLinkDraft()) {
      persist();
      render();
    }
    const target = (anchor && anchor.isConnected) ? anchor : findWidgetAnchor(widgetId);
    if (!target) return;
    hideWidgetTooltip();
    widgetConfigTarget = { panelId: panelId, widgetId: widgetId };
    const config = ensureWidgetConfig();
    renderWidgetConfig(item);
    config.classList.remove('hidden');
    positionWidgetConfig(target);
  }

  // Drops the blank widget behind an unsaved custom-link card. Returns true
  // when a widget was removed; the caller owns persisting and re-rendering.
  function discardPendingLinkDraft() {
    const draft = pendingLinkDraft;
    if (!draft) return false;
    pendingLinkDraft = null;
    const panel = getPanel(draft.panelId);
    const item = panel && panel.widgets.find((widget) => widget.id === draft.widgetId);
    if (!item || item.url) return false;
    panel.widgets = panel.widgets.filter((widget) => widget.id !== draft.widgetId);
    return true;
  }

  function closeWidgetConfig() {
    widgetConfigTarget = null;
    const config = document.getElementById('panel-widget-config');
    if (config) config.classList.add('hidden');
    if (!discardPendingLinkDraft()) return;
    persist();
    render();
  }

  function setWidgetDisplay(panelId, widgetId, value) {
    const panel = getPanel(panelId);
    const item = panel && panel.widgets.find((widget) => widget.id === widgetId);
    const options = item && WIDGET_DISPLAY_OPTIONS[item.type];
    if (!options || !options.some((option) => option.value === value)) return;
    if (item.display === value) return;
    item.display = value;
    persist();
    render();
  }

  function applyWindowControlsFlip(key, value) {
    if (!widgetConfigTarget) return;
    if (key !== 'flipHorizontal' && key !== 'flipVertical') return;
    const panel = getPanel(widgetConfigTarget.panelId);
    const item = panel && panel.widgets.find((widget) => widget.id === widgetConfigTarget.widgetId);
    if (!item || item.type !== 'window-controls') return;
    if (value) item[key] = true;
    else delete item[key];
    persist();
    render();
  }

  function saveLinkWidget() {
    if (!widgetConfigTarget) return;
    const panel = getPanel(widgetConfigTarget.panelId);
    const item = panel && panel.widgets.find((widget) => widget.id === widgetConfigTarget.widgetId);
    if (!item || item.type !== 'link') return;
    const config = document.getElementById('panel-widget-config');
    const nameInput = config && config.querySelector('#panel-widget-link-name');
    const urlInput = config && config.querySelector('#panel-widget-link-url');
    let url = urlInput ? urlInput.value.trim() : '';
    if (!url) { if (urlInput) urlInput.focus(); return; }
    const lower = url.toLowerCase();
    if (!lower.startsWith('http://') && !lower.startsWith('https://') && !lower.startsWith('napture://') && !lower.startsWith('file://')) {
      url = 'https://' + url;
    }
    let parsedUrl = null;
    try { parsedUrl = new URL(url); } catch (e) { parsedUrl = null; }
    if (!parsedUrl) {
      if (urlInput) urlInput.focus();
      if (ctx.toast) ctx.toast('Enter a valid website URL');
      return;
    }
    const sidebarInput = config && config.querySelector('#panel-widget-link-sidebar');
    const sideSelect = config && config.querySelector('#panel-widget-link-sidebar-side');
    const mobileInput = config && config.querySelector('#panel-widget-link-mobile');
    let name = nameInput ? nameInput.value.trim() : '';
    if (!name) name = parsedUrl.hostname.replace(/^www\./, '') || 'Link';
    item.name = name;
    item.url = url;
    item.favicon = ctx && ctx.getFaviconForUrl ? ctx.getFaviconForUrl(url) : null;
    item.openInSidebar = !!(sidebarInput && sidebarInput.checked);
    item.sidebarSide = sideSelect && sideSelect.value === 'left' ? 'left' : 'right';
    item.requestMobileSite = mobileInput ? !!mobileInput.checked : item.requestMobileSite !== false;
    pendingLinkDraft = null;
    closeWidgetConfig();
    persist();
    render();
    syncSideLinks();
  }

  function setCollapseTarget(panelId) {
    if (!widgetConfigTarget) return;
    const panel = getPanel(widgetConfigTarget.panelId);
    const item = panel && panel.widgets.find((widget) => widget.id === widgetConfigTarget.widgetId);
    if (!item || item.type !== 'collapse') return;
    const target = getPanel(panelId);
    if (!isCollapsiblePanel(target)) return;
    if (item.panelId === target.id) return;
    item.panelId = target.id;
    persist();
    render();
  }

  function togglePanelCollapsed(panelId) {
    const panel = getPanel(panelId);
    if (!panel || isHorizontal(panel)) return false;
    if (panel.id === 'panel-sidebar') {
      const collapsed = !isPanelTargetCollapsed(panel);
      if (ctx && ctx.setSidebarCollapsed) ctx.setSidebarCollapsed(collapsed);
      render();
      if (ctx && ctx.syncViewSize) ctx.syncViewSize();
      return collapsed;
    }
    panel.collapsed = panel.collapsed !== true;
    persist();
    render();
    if (ctx && ctx.syncViewSize) ctx.syncViewSize();
    return panel.collapsed;
  }

  function normalizeCollapseTargets() {
    if (!layout) return;
    const verticalIds = layout.panels.filter((panel) => isCollapsiblePanel(panel)).map((panel) => panel.id);
    const fallback = verticalIds[0] || '';
    layout.panels.forEach((panel) => {
      panel.widgets.forEach((widget) => {
        if (!widget || widget.type !== 'collapse') return;
        if (!verticalIds.includes(widget.panelId)) widget.panelId = fallback;
      });
    });
  }

  function applyFullUrlSetting(value) {
    const next = !!value;
    const settings = ctx && ctx.getSettings ? ctx.getSettings() : null;
    if (settings) settings.showFullUrl = next;
    if (ctx && ctx.setShowFullUrl) ctx.setShowFullUrl(next);
    const item = widgetConfigTarget ? findConfigWidget('urlbar') : null;
    if (item) {
      item.showFullUrl = next;
      persist();
    }
    if (ctx && ctx.saveSetting) {
      try {
        const pending = ctx.saveSetting('showFullUrl', next);
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch (e) {}
    }
    if (item) renderWidgetConfig(item);
  }

  function findConfigWidget(type) {
    if (!widgetConfigTarget) return null;
    const panel = getPanel(widgetConfigTarget.panelId);
    const item = panel && panel.widgets.find((widget) => widget.id === widgetConfigTarget.widgetId);
    return item && item.type === type ? item : null;
  }

  // Folder options live on the bookmarks widget so layouts keep them, and are
  // mirrored to the shared setting the bookmark rows read while rendering.
  function applyBookmarkFolderSetting(key, value) {
    if (key !== 'folderHoverOpen' && key !== 'openFolderInMenu') return;
    const next = !!value;
    const settings = ctx && ctx.getSettings ? ctx.getSettings() : null;
    if (settings) settings[key] = next;
    if (typeof window !== 'undefined' && window.currentSettings) window.currentSettings[key] = next;
    const item = findConfigWidget('bookmarks');
    if (item) {
      item[key] = next;
      persist();
    }
    if (ctx && ctx.saveSetting) {
      try {
        const pending = ctx.saveSetting(key, next);
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch (e) {}
    }
    // The bookmark rows read the setting while rendering.
    if (typeof window !== 'undefined' && typeof window.renderCustomBookmarks === 'function') {
      window.renderCustomBookmarks();
    }
  }

  // ---------------------------------------------------------------------------
  // Panel rendering
  // ---------------------------------------------------------------------------
  function applyPanelScale(el, scale) {
    if (!el || !el.style || !Number.isFinite(scale)) return;
    el.style.setProperty('--panel-scale', String(Math.round(clamp(scale, 0.3, 2.5) * 1000) / 1000));
  }

  function sidebarPanelScale() {
    const width = ctx && ctx.getSidebarWidth ? Number(ctx.getSidebarWidth()) : NaN;
    const current = Number.isFinite(width) && width > 0 ? width : SIDEBAR_SCALE_REF;
    return clamp(current / SIDEBAR_SCALE_REF, PANEL_SCALE_MIN_VERTICAL, PANEL_SCALE_MAX);
  }

  function applyPanelBorder(el, panel) {
    if (!el || !panel) return;
    const enabled = panel.border !== false;
    el.classList.toggle('panel-border-on', enabled);
    el.classList.toggle('panel-border-off', !enabled);
  }

  function applyPanelSize(el, panel) {
    if (panel.id === 'panel-sidebar') {
      applyPanelScale(el, sidebarPanelScale());
      el.classList.remove('panel-is-narrow', 'panel-collapsed');
      el.style.removeProperty('height');
      el.style.removeProperty('width');
      el.style.removeProperty('--panel-thickness');
      return;
    }
    const limits = sizeLimits(panel);
    const size = clamp(Math.round(Number(panel.thickness) || defaultPanelSize(panel)), limits.min, limits.max);
    panel.thickness = size;
    // Only vertical side panels can collapse. Horizontal bars keep their
    // height, and the built-in sidebar has its own collapsed rail.
    const verticalPanel = !isHorizontal(panel);
    if (!verticalPanel) panel.collapsed = false;
    const collapsed = verticalPanel && panel.collapsed === true;
    el.classList.toggle('panel-collapsed', collapsed);
    el.classList.remove('is-collapsed');
    el.dataset.collapsed = collapsed ? 'true' : 'false';
    const appliedSize = collapsed ? PANEL_COLLAPSED_SIZE : size;
    el.style.setProperty('--panel-thickness', appliedSize + 'px');
    const scaleMin = verticalPanel ? PANEL_SCALE_MIN_VERTICAL : PANEL_SCALE_MIN_HORIZONTAL;
    const scaleRef = verticalPanel ? PANEL_SCALE_REF_VERTICAL : PANEL_SCALE_REF_HORIZONTAL;
    applyPanelScale(el, clamp(size / scaleRef, scaleMin, PANEL_SCALE_MAX));
    if (verticalPanel) {
      el.style.width = appliedSize + 'px';
      el.style.height = '';
    } else {
      el.style.height = appliedSize + 'px';
      el.style.width = '';
    }
    // Narrow side panels use the compact rail chrome, including editor
    // controls that the normal panel label and remove badge would overhang.
    el.classList.toggle('panel-is-narrow', !isHorizontal(panel) && size <= PANEL_COMPACT_MAX);
    const activeContent = el.querySelector('.active-widgets-content');
    if (activeContent) updateActiveWidgetMode(activeContent, panel);

    // Crossing the compact boundary during a resize should re-flow an extra
    // panel's action row immediately, not wait for the next full render.
    if (!isHorizontal(panel) && panel.id !== 'panel-sidebar') {
      const actions = el.querySelector(':scope > .panel-actions');
      const state = actions && panelActionState.get(actions);
      if (actions && state && state.narrow !== undefined && !actions.classList.contains('is-empty')) {
        orderPanelActionHost(actions, panel, false);
      }
    }
  }

  function schedulePanelViewSync() {
    if (!ctx || !ctx.syncViewSize) return;
    if (typeof requestAnimationFrame !== 'function') {
      ctx.syncViewSize();
      return;
    }
    if (panelSizeSyncFrame) return;
    panelSizeSyncFrame = requestAnimationFrame(() => {
      panelSizeSyncFrame = null;
      if (ctx && ctx.syncViewSize) ctx.syncViewSize();
    });
  }

  function currentPanelSize(panel) {
    const limits = sizeLimits(panel);
    let current = Number(panel.thickness) || defaultPanelSize(panel);
    if (panel.id === 'panel-sidebar' && ctx && ctx.getSidebarWidth) {
      const width = Number(ctx.getSidebarWidth());
      if (Number.isFinite(width)) current = width;
    }
    return clamp(Math.round(current), limits.min, limits.max);
  }

  // The size slider, stepper buttons and typed field all scale the whole
  // selected panel. Horizontal panels change height, vertical panels change
  // width, and the sidebar asks the renderer to move its width tokens so the
  // page view and rail follow.
  function applySelectedPanelSize(value) {
    const panel = getPanel(selectedPanelId);
    if (!panel) return;
    const limits = sizeLimits(panel);
    let size = clamp(Math.round(Number(value) || defaultPanelSize(panel)), limits.min, limits.max);
    panel.thickness = size;
    if (panel.id === 'panel-sidebar') {
      if (ctx && ctx.setSidebarWidth) {
        // The renderer can clamp further to leave room for the page and window
        // controls; show and store the width it actually applied.
        const applied = Number(ctx.setSidebarWidth(size));
        if (Number.isFinite(applied) && applied > 0) size = applied;
        panel.thickness = size;
        applyPanelScale(getPanelElement(panel), sidebarPanelScale());
      } else if (typeof document !== 'undefined') {
        document.documentElement.style.setProperty('--sidebar-width', size + 'px');
        document.documentElement.style.setProperty('--nb-sidebar-width', size + 'px');
      }
    } else {
      applyPanelSize(getPanelElement(panel), panel);
    }
    const valueEl = document.getElementById('panel-size-value');
    const range = document.getElementById('panel-size-range');
    if (range) range.value = String(size);
    if (valueEl) {
      valueEl.textContent = String(size);
      valueEl.setAttribute('aria-label', size + ' pixels');
    }
    updateSidebarCutoff();
    schedulePanelViewSync();
  }

  function syncPanelSizeControl(panel) {
    const range = document.getElementById('panel-size-range');
    if (!range || !panel) return;
    const limits = sizeLimits(panel);
    const current = currentPanelSize(panel);
    range.min = String(limits.min);
    range.max = String(limits.max);
    range.value = String(current);
    range.setAttribute('aria-valuetext', current + ' pixels');
    const valueEl = document.getElementById('panel-size-value');
    if (valueEl) {
      valueEl.textContent = String(current);
      valueEl.setAttribute('aria-label', current + ' pixels');
    }
  }

  function dockHeight(dockId, panels) {
    const dock = document.getElementById(dockId);
    const rect = dock && dock.getBoundingClientRect ? dock.getBoundingClientRect() : null;
    // jsdom reports zero for layout boxes; the panel thicknesses are the
    // reliable fallback there and on the very first paint.
    if (rect && rect.height > 0) return Math.round(rect.height);
    return Math.round(panels.reduce((sum, panel) => sum + currentPanelSize(panel), 0));
  }

  // Width a dock contributes as a rail. A dock with no visible panel has no
  // width even while a removed panel's box is still being cleaned up, and a
  // collapsed empty panel must not reserve a phantom strip beside the page.
  function dockRailWidth(dockId, panels) {
    if (!panels.length) return 0;
    // A collapsed rail visually shrinks to a slim strip, but it must not resize
    // the cut-off horizontal bars. Keep using the panel's configured width so
    // collapsing or expanding it leaves those bars at the same size.
    if (panels.some(isPanelTargetCollapsed)) {
      return Math.round(panels.reduce((sum, panel) => sum + currentPanelSize(panel), 0));
    }
    const dock = document.getElementById(dockId);
    const rect = dock && dock.getBoundingClientRect ? dock.getBoundingClientRect() : null;
    if (rect && rect.width > 0) return Math.round(rect.width);
    return Math.round(panels.reduce((sum, panel) => sum + currentPanelSize(panel), 0));
  }

  // How far the rail must grow to cover the cut-off block. The rows are
  // contiguous against the page-facing edge of the dock, so the block height
  // is their sum. Measuring the rows themselves keeps an auto-hide bar's
  // translate out of the value and stops the rail from snapping by the full
  // bar height while the bar slides.
  function cutoffExtent(dockId, panels, edge) {
    return Math.round(panels.reduce((sum, panel) => {
      const el = getPanelElement(panel);
      let height = 0;
      if (el) {
        height = Number(el.offsetHeight) || 0;
        if (!height && el.getBoundingClientRect) {
          const rect = el.getBoundingClientRect();
          height = rect ? Number(rect.height) || 0 : 0;
        }
      }
      return sum + (height > 0 ? height : currentPanelSize(panel));
    }, 0));
  }

  // Publish the cut-off geometry as CSS variables on #app. Keeping this in one
  // place means the bars, the raised rail and the viewport all read the same
  // sidebar edge.
  function updateSidebarCutoff() {
    const app = document.getElementById('app');
    if (!app || !layout) return;
    const leftPanels = layout.panels.filter((panel) => panel.edge === 'left' && panelOccupiesSpace(panel));
    const rightPanels = layout.panels.filter((panel) => panel.edge === 'right' && panelOccupiesSpace(panel));
    const leftWidth = dockRailWidth('panel-dock-left', leftPanels);
    const rightWidth = dockRailWidth('panel-dock-right', rightPanels);
    const topPanels = layout.panels.filter((panel) => panel.edge === 'top');
    const bottomPanels = layout.panels.filter((panel) => panel.edge === 'bottom');
    // Collapsed empty rows are not part of the cut block; only a row that is
    // actually drawn can carry the freed strip up to the bar above it.
    const topCut = topPanels.filter((panel) => panel.sidebarCutoff === true && panelOccupiesSpace(panel));
    const bottomCut = bottomPanels.filter((panel) => panel.sidebarCutoff === true && panelOccupiesSpace(panel));
    // The sidebar docks left or right and either dock is a rail. A bar between
    // two rails stops at both edges; the cut block is the same rows for each.
    const hasRail = leftWidth > 0 || rightWidth > 0;
    // A cut-off bar that auto-hides still reserves its edge while it rests
    // outside the window. Keep the rail at the same height as when the bar is
    // open: the permanent cut-off rows plus the peek strip above them. Without
    // this the rail changes height each time the bar slides in or out.
    const topAutoCut = topPanels.filter((panel) =>
      panel.sidebarCutoff === true && panel.autoHide === true && panelHasVisibleWidgets(panel));
    const bottomAutoCut = bottomPanels.filter((panel) =>
      panel.sidebarCutoff === true && panel.autoHide === true && panelHasVisibleWidgets(panel));
    const topStaticCut = topCut.filter((panel) => panel.autoHide !== true);
    const bottomStaticCut = bottomCut.filter((panel) => panel.autoHide !== true);
    const topRestHeight = hasRail
      ? cutoffExtent('panel-dock-top', topStaticCut, 'top') + (topAutoCut.length ? AUTO_HIDE_PEEK : 0)
      : 0;
    const bottomRestHeight = hasRail
      ? cutoffExtent('panel-dock-bottom', bottomStaticCut, 'bottom') + (bottomAutoCut.length ? AUTO_HIDE_PEEK : 0)
      : 0;
    const topResting = !editing && topAutoCut.length > 0 &&
      !(autoHideGroups.get('top') && autoHideGroups.get('top').inflow);
    const bottomResting = !editing && bottomAutoCut.length > 0 &&
      !(autoHideGroups.get('bottom') && autoHideGroups.get('bottom').inflow);
    const topOn = hasRail && (topCut.length > 0 || topAutoCut.length > 0);
    const bottomOn = hasRail && (bottomCut.length > 0 || bottomAutoCut.length > 0);
    const topHeight = topResting ? topRestHeight
      : (topCut.length ? cutoffExtent('panel-dock-top', topCut, 'top') : 0);
    const bottomHeight = bottomResting ? bottomRestHeight
      : (bottomCut.length ? cutoffExtent('panel-dock-bottom', bottomCut, 'bottom') : 0);

    layout.panels.forEach((panel) => {
      const el = getPanelElement(panel);
      if (!el) return;
      if (hasRail && HORIZONTAL_EDGES.has(panel.edge) && panel.sidebarCutoff === true) {
        el.dataset.sidebarCutoff = 'true';
      } else {
        delete el.dataset.sidebarCutoff;
      }
    });

    // The left/right pair drives the mirrored bar and rail rules; either dock
    // can be the rail, and a bar between two rails stops at both edges.
    app.style.setProperty('--sidebar-cutoff-left-width', leftWidth + 'px');
    app.style.setProperty('--sidebar-cutoff-right-width', rightWidth + 'px');
    // A vertical panel on either side gets the same 4px page gap; a side
    // without a panel keeps the 12px window inset. Moving a panel between the
    // left and right docks mirrors the page margins instead of keeping the
    // old left-panel padding.
    app.style.setProperty('--viewport-gutter-left', (leftPanels.length ? 4 : 12) + 'px');
    app.style.setProperty('--viewport-gutter-right', (rightPanels.length ? 4 : 12) + 'px');
    // A horizontal panel docked at the top or bottom neighbours the page just
    // like a vertical panel on a side: the page keeps the same 4px gutter
    // beside it. An edge without a panel keeps the 12px window inset as the
    // floating-card gutter.
    app.style.setProperty('--viewport-gutter-top', (topPanels.some((panel) => panelOccupiesSpace(panel)) ? 4 : 12) + 'px');
    app.style.setProperty('--viewport-gutter-bottom', (bottomPanels.some((panel) => panelOccupiesSpace(panel)) ? 4 : 12) + 'px');
    app.style.setProperty('--sidebar-cutoff-top', topHeight + 'px');
    app.style.setProperty('--sidebar-cutoff-bottom', bottomHeight + 'px');
    app.style.setProperty('--sidebar-cutoff-top-rest', topRestHeight + 'px');
    app.style.setProperty('--sidebar-cutoff-bottom-rest', bottomRestHeight + 'px');
    if (topOn) app.dataset.sidebarCutoffTop = 'true';
    else delete app.dataset.sidebarCutoffTop;
    if (bottomOn) app.dataset.sidebarCutoffBottom = 'true';
    else delete app.dataset.sidebarCutoffBottom;
  }

  // The rail can be resized from renderer.js without a panel-layout render,
  // so follow its live width here. Window and panel-height changes land in the
  // same callback.
  function observeCutoffDocks() {
    if (sidebarCutoffObserver || typeof ResizeObserver !== 'function') return;
    const docks = ['panel-dock-left', 'panel-dock-top', 'panel-dock-bottom']
      .map((id) => document.getElementById(id))
      .filter(Boolean);
    if (!docks.length) return;
    sidebarCutoffObserver = new ResizeObserver(() => updateSidebarCutoff());
    docks.forEach((dock) => sidebarCutoffObserver.observe(dock));
  }

  function stepSelectedPanelSize(delta) {
    const panel = getPanel(selectedPanelId);
    if (!panel) return;
    const limits = sizeLimits(panel);
    const current = currentPanelSize(panel);
    const next = clamp(current + delta, limits.min, limits.max);
    if (next === current) return;
    applySelectedPanelSize(next);
    persist();
  }

  function panelConfigMarkup(panel) {
    const borderOn = panel.border !== false;
    const cutoffOn = panel.sidebarCutoff === true;
    const autoHideOn = panel.autoHide === true;
    // Horizontal bars always expose the option; it becomes visible in the
    // layout as soon as a rail is present on the left.
    const showCutoff = isHorizontal(panel);
    return '<div class="panel-widget-config-label">' + esc(tOr('panel_appearance', 'Appearance')) + '</div>' +
      '<label class="panel-widget-config-switch">' +
        '<span class="panel-widget-config-switch-text">' +
          '<span class="panel-widget-config-option-name">' + esc(tOr('panel_border', 'Panel border')) + '</span>' +
          '<span class="panel-widget-config-option-desc">' + esc(tOr('panel_border_desc', 'Draw a divider on the side facing the page.')) + '</span>' +
        '</span>' +
        '<input type="checkbox" id="panel-config-border"' + (borderOn ? ' checked' : '') + '>' +
        '<span class="panel-widget-config-switch-track" aria-hidden="true"></span>' +
      '</label>' +
      (showCutoff
        ? '<div class="panel-widget-config-label">' + esc(tOr('panel_layout', 'Layout')) + '</div>' +
          '<label class="panel-widget-config-switch">' +
            '<span class="panel-widget-config-switch-text">' +
              '<span class="panel-widget-config-option-name">' + esc(tOr('panel_sidebar_cutoff', 'Panel cut-off')) + '</span>' +
              '<span class="panel-widget-config-option-desc">' + esc(tOr('panel_sidebar_cutoff_desc', 'Stop this bar where the side panel begins and let the panel fill the space.')) + '</span>' +
            '</span>' +
            '<input type="checkbox" id="panel-config-sidebar-cutoff"' + (cutoffOn ? ' checked' : '') + '>' +
            '<span class="panel-widget-config-switch-track" aria-hidden="true"></span>' +
          '</label>'
        : '') +
      '<div class="panel-widget-config-label">' + esc(tOr('panel_behavior', 'Behavior')) + '</div>' +
      '<label class="panel-widget-config-switch">' +
        '<span class="panel-widget-config-switch-text">' +
          '<span class="panel-widget-config-option-name">' + esc(tOr('panel_auto_hide', 'Auto-hide')) + '</span>' +
          '<span class="panel-widget-config-option-desc">' + esc(tOr('panel_auto_hide_desc', 'Slide this panel out of the way until you move the pointer to the edge.')) + '</span>' +
        '</span>' +
        '<input type="checkbox" id="panel-config-auto-hide"' + (autoHideOn ? ' checked' : '') + '>' +
        '<span class="panel-widget-config-switch-track" aria-hidden="true"></span>' +
      '</label>';
  }

  function renderPanelConfig(panel) {
    const config = document.getElementById('panel-config');
    if (!config || !panel) return;
    config.querySelector('.panel-widget-config-title').textContent = panelDisplayName(panel);
    config.querySelector('.panel-widget-config-body').innerHTML = panelConfigMarkup(panel);
  }

  function positionPanelConfig() {
    const config = document.getElementById('panel-config');
    if (!config || config.classList.contains('hidden')) return;
    const anchor = document.getElementById('btn-panel-config');
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const width = config.offsetWidth || 252;
    const height = config.offsetHeight || 118;
    const viewportWidth = (typeof window !== 'undefined' && window.innerWidth) || 1200;
    const viewportHeight = (typeof window !== 'undefined' && window.innerHeight) || 800;
    let left = rect.left + rect.width / 2 - width / 2;
    // The config lives in the floating bar at the bottom of the window, so it
    // normally opens upward; flip below only when there is no room above.
    let top = rect.top - height - 8;
    if (top < 8) top = rect.bottom + 8;
    left = clamp(left, 8, Math.max(8, viewportWidth - width - 8));
    top = clamp(top, 8, Math.max(8, viewportHeight - height - 8));
    config.style.left = Math.round(left) + 'px';
    config.style.top = Math.round(top) + 'px';
  }

  function openPanelConfig() {
    const panel = getPanel(selectedPanelId);
    const config = document.getElementById('panel-config');
    if (!panel || !config) return;
    renderPanelConfig(panel);
    config.classList.remove('hidden');
    positionPanelConfig();
    const button = document.getElementById('btn-panel-config');
    if (button) {
      button.classList.add('is-active');
      button.setAttribute('aria-expanded', 'true');
    }
  }

  function closePanelConfig() {
    const config = document.getElementById('panel-config');
    if (config) config.classList.add('hidden');
    const button = document.getElementById('btn-panel-config');
    if (button) {
      button.classList.remove('is-active');
      button.setAttribute('aria-expanded', 'false');
    }
  }

  function setPanelBorder(value) {
    const panel = getPanel(selectedPanelId);
    if (!panel) return;
    panel.border = !!value;
    applyPanelBorder(getPanelElement(panel), panel);
    persist();
  }

  function setPanelAutoHide(value) {
    const panel = getPanel(selectedPanelId);
    if (!panel) return;
    panel.autoHide = !!value;
    persist();
    // Auto-hide rests while the editor is open, so the toggle only changes the
    // stored state; leaving the editor starts the panel hidden.
    if (!editing) {
      resetAutoHideRuntime(true);
      layout.panels.forEach((candidate) => applyAutoHidePanelState(candidate));
      syncAutoHideChrome();
      updateSidebarCutoff();
      schedulePanelViewSync();
    }
    if (selectedPanelId === panel.id) renderPanelConfig(getPanel(panel.id));
  }

  function setSidebarCutoff(value) {
    const panel = getPanel(selectedPanelId);
    if (!panel || !HORIZONTAL_EDGES.has(panel.edge)) return;
    const enabled = !!value;
    const edgePanels = layout.panels.filter((candidate) => candidate.edge === panel.edge);
    const index = edgePanels.indexOf(panel);
    if (index < 0) return;
    // Cut off the selected bar and every bar between it and the rail. Turning
    // it off clears the selected bar and the bars above it (top) or below it
    // (bottom), leaving any smaller block that still touches the rail.
    edgePanels.forEach((candidate, candidateIndex) => {
      if (enabled) {
        if (panel.edge === 'top' ? candidateIndex >= index : candidateIndex <= index) {
          candidate.sidebarCutoff = true;
        }
      } else if (panel.edge === 'top' ? candidateIndex <= index : candidateIndex >= index) {
        candidate.sidebarCutoff = false;
      }
    });
    normalizeSidebarCutoff(panel.edge);
    persist();
    render();
    if (selectedPanelId === panel.id) renderPanelConfig(getPanel(panel.id));
  }

  function panelLabel(panel) {
    if (panel.id === 'panel-top' || panel.id === 'panel-sidebar') return panelDisplayName(panel);
    return panelDisplayName(panel) + ' · ' + edgeLabel(panel.edge).toLowerCase();
  }

  // Horizontal bars (tabs, address bar and anything stacked with them) have a
  // fixed height. Their edge sits next to the tab strip, so dragging it gets
  // mistaken for resizing the tabs; only vertically docked panels resize.
  function ensurePanelResizer(el, panel) {
    if (panel.id === 'panel-sidebar' || isHorizontal(panel)) {
      const stale = el.querySelector(':scope > .panel-resizer');
      if (stale) stale.remove();
      return;
    }
    let resizer = el.querySelector(':scope > .panel-resizer');
    if (!resizer) {
      resizer = makeDiv('panel-resizer');
      resizer.id = panel.id === 'panel-top' ? 'header-panel-resizer' : 'panel-resizer-' + panel.id;
      resizer.setAttribute('role', 'separator');
      resizer.tabIndex = 0;
      resizer.title = tOr('panel_resize_tip', 'Drag to resize this panel');
      resizer.addEventListener('pointerdown', (event) => beginPanelResize(event, resizer, panel.id));
      resizer.addEventListener('dblclick', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const target = getPanel(panel.id);
        if (!target) return;
        target.thickness = defaultPanelSize(target);
        applyPanelSize(getPanelElement(target), target);
        syncPanelSizeControl(target);
        persist();
        if (ctx.syncViewSize) ctx.syncViewSize();
      });
      resizer.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown' && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        const target = getPanel(panel.id);
        if (!target) return;
        event.preventDefault();
        event.stopPropagation();
        const horizontal = isHorizontal(target);
        let delta = 0;
        if (horizontal) {
          if (event.key === 'ArrowDown') delta = 10;
          if (event.key === 'ArrowUp') delta = -10;
          if (target.edge === 'bottom') delta = -delta;
        } else {
          if (event.key === 'ArrowRight') delta = 10;
          if (event.key === 'ArrowLeft') delta = -10;
          if (target.edge === 'right') delta = -delta;
        }
        if (!delta) return;
        const limits = sizeLimits(target);
        target.thickness = clamp((target.thickness || defaultPanelSize(target)) + delta, limits.min, limits.max);
        applyPanelSize(getPanelElement(target), target);
        syncPanelSizeControl(target);
        persist();
        if (ctx.syncViewSize) ctx.syncViewSize();
      });
      el.appendChild(resizer);
    }
    resizer.dataset.edge = panel.edge;
    resizer.tabIndex = editing ? 0 : -1;
    resizer.className = 'panel-resizer panel-resizer--' + panel.edge;
    resizer.setAttribute('aria-orientation', isHorizontal(panel) ? 'horizontal' : 'vertical');
  }

  function beginPanelResize(event, resizer, panelId) {
    if (event.button !== undefined && event.button !== 0) return;
    const panel = getPanel(panelId);
    if (!panel) return;
    event.preventDefault();
    const verticalPanel = !isHorizontal(panel);
    const start = verticalPanel ? event.clientX : event.clientY;
    const startSize = panel.thickness || defaultPanelSize(panel);
    const growingPositive = panel.edge === 'top' || panel.edge === 'left';
    const limits = sizeLimits(panel);
    let raf = null;
    try { resizer.setPointerCapture(event.pointerId); } catch (e) {}
    document.body.classList.add('is-resizing-panel');

          const move = (moveEvent) => {
      const current = verticalPanel ? moveEvent.clientX : moveEvent.clientY;
      const delta = growingPositive ? current - start : start - current;
      const size = clamp(Math.round(startSize + delta), limits.min, limits.max);
      panel.thickness = size;
      applyPanelSize(getPanelElement(panel), panel);
      updateSidebarCutoff();
      syncPanelSizeControl(panel);
      if (panel.edge === 'bottom') syncEditorOffsets();
      if (!raf && ctx.syncViewSize) {
        raf = requestAnimationFrame(() => { raf = null; ctx.syncViewSize(); });
      }
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      document.body.classList.remove('is-resizing-panel');
      try { resizer.releasePointerCapture(event.pointerId); } catch (e) {}
      if (raf) { cancelAnimationFrame(raf); raf = null; }
      persist();
      if (ctx.syncViewSize) ctx.syncViewSize();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  function isSidebarCollapsed() {
    return typeof document !== 'undefined' && document.body
      ? document.body.classList.contains('sidebar-collapsed')
      : false;
  }

  function sidebarWidgetChildren(host) {
    if (!host) return [];
    return Array.from(host.children).filter((child) => (
      child.classList && child.classList.contains('panel-widget')
    ));
  }

  function orderSidebarWidgets(host, ids) {
    if (!host) return;
    const children = sidebarWidgetChildren(host);
    const byId = new Map(children.map((child) => [child.dataset.widgetId, child]));
    const placed = new Set();
    ids.forEach((id) => {
      const child = byId.get(id);
      if (!child || placed.has(id)) return;
      placed.add(id);
      host.appendChild(child);
    });
    children.forEach((child) => {
      if (!placed.has(child.dataset.widgetId)) host.appendChild(child);
    });
  }

  // The expanded action row wraps into a left-to-right grid. Record which
  // widget sits in which row so the collapsed rail can re-flow it without
  // guessing from the rail's one-column width.
  function captureSidebarBottomRows(host) {
    if (!host || isSidebarCollapsed()) return;
    const children = sidebarWidgetChildren(host);
    const rows = [];
    let lastCenter = null;
    children.forEach((child) => {
      const rect = child.getBoundingClientRect();
      if (!rect || !(rect.height > 0)) return;
      const center = Math.round(rect.top + rect.height / 2);
      if (!rows.length || Math.abs(center - lastCenter) > 6) {
        rows.push([]);
        lastCenter = center;
      }
      rows[rows.length - 1].push(child.dataset.widgetId);
    });
    sidebarBottomRows = rows;
  }

  // The rail reads the wrapped grid column by column from the right edge, so
  // the top-right widget becomes the first rail entry and the bottom-left
  // widget stays last. A single row simply reverses.
  // A session can start with the rail already collapsed, before the expanded
  // row was ever measured. Pack the widgets into the stored expanded width so
  // the rail still gets the correct column-by-column order.
  function estimateSidebarBottomRows(host) {
    const children = sidebarWidgetChildren(host).filter((child) => {
      const rects = typeof child.getClientRects === 'function' ? child.getClientRects() : [];
      return !rects || rects.length > 0;
    });
    if (!children.length) return [];
    const width = ctx && ctx.getSidebarWidth ? Number(ctx.getSidebarWidth()) : 240;
    const available = Math.max(0, (Number.isFinite(width) ? width : 240) - 24);
    const rows = [[]];
    let used = 0;
    children.forEach((child) => {
      const fullRow = child.dataset.widgetType === 'active';
      const itemWidth = fullRow
        ? available
        : (child.dataset.widgetType === 'separator' ? 9 : (child.offsetWidth || 32));
      const row = rows[rows.length - 1];
      if (row.length && (fullRow || used + 4 + itemWidth > available)) {
        rows.push([]);
        used = 0;
      }
      used += (rows[rows.length - 1].length ? 4 : 0) + itemWidth;
      rows[rows.length - 1].push(child.dataset.widgetId);
    });
    return rows;
  }

  function orderSidebarBottomCollapsed(host) {
    const children = sidebarWidgetChildren(host);
    if (!children.length) return;
    const present = new Set(children.map((child) => child.dataset.widgetId));
    let rows = sidebarBottomRows
      .map((row) => row.filter((id) => present.has(id)))
      .filter((row) => row.length);
    if (!rows.length) rows = estimateSidebarBottomRows(host);
    const ids = [];
    const queued = new Set();
    const leading = [];
    // A full-width Active Widgets row above the icon grid is a separate band,
    // not another column to interleave. Keep it at the top of the rail.
    const activeChild = children.find((child) => child.dataset.widgetType === 'active');
    const activeWidgetId = activeChild ? activeChild.dataset.widgetId : null;
    if (activeWidgetId && rows.length > 1 && rows[0].length === 1 && rows[0][0] === activeWidgetId) {
      leading.push(activeWidgetId);
      queued.add(activeWidgetId);
      rows = rows.slice(1);
    }
    if (!rows.length) {
      children.slice().reverse().forEach((child) => {
        if (queued.has(child.dataset.widgetId)) return;
        queued.add(child.dataset.widgetId);
        ids.push(child.dataset.widgetId);
      });
    } else {
      const columns = rows.reduce((max, row) => Math.max(max, row.length), 0);
      for (let column = columns - 1; column >= 0; column -= 1) {
        rows.forEach((row) => {
          const id = row[column];
          if (!id || queued.has(id)) return;
          queued.add(id);
          ids.push(id);
        });
      }
      children.forEach((child) => {
        if (!queued.has(child.dataset.widgetId)) {
          queued.add(child.dataset.widgetId);
          ids.push(child.dataset.widgetId);
        }
      });
    }
    orderSidebarWidgets(host, leading.concat(ids));
  }

  function orderSidebarBottomExpanded(host) {
    orderSidebarWidgets(host, sidebarBottomOrder);
  }

  function observeSidebarBottom(host) {
    if (typeof ResizeObserver === 'undefined' || !host) return;
    if (!sidebarResizeObserver) {
      sidebarResizeObserver = new ResizeObserver(() => {
        if (!initialized || !ctx || isSidebarCollapsed()) return;
        const current = document.querySelector('#sidebar .sidebar-bottom.panel-widgets-host');
        if (!current) return;
        updatePanelActionSeparatorMode(current);
        captureSidebarBottomRows(current);
      });
    }
    sidebarResizeObserver.disconnect();
    sidebarResizeObserver.observe(host);
  }

  function refreshSidebarBottom(host) {
    if (!host) return;
    if (isSidebarCollapsed()) {
      orderSidebarBottomCollapsed(host);
      return;
    }
    orderSidebarBottomExpanded(host);
    updatePanelActionSeparatorMode(host);
    captureSidebarBottomRows(host);
    observeSidebarBottom(host);
  }

  function observeSidebarCollapse() {
    if (sidebarStateObserver || typeof MutationObserver === 'undefined' ||
      typeof document === 'undefined' || !document.body) return;
    lastSidebarCollapsed = isSidebarCollapsed();
    sidebarStateObserver = new MutationObserver(() => {
      if (!initialized || !ctx || !layout) return;
      const next = isSidebarCollapsed();
      if (next === lastSidebarCollapsed) return;
      lastSidebarCollapsed = next;
      updateActiveWidgetModes();
      syncCollapseButtons();
      const host = document.querySelector('#sidebar .sidebar-bottom.panel-widgets-host');
      if (!host) return;
      if (next) {
        orderSidebarBottomCollapsed(host);
        return;
      }
      orderSidebarBottomExpanded(host);
      updatePanelActionSeparatorMode(host);
      captureSidebarBottomRows(host);
    });
    sidebarStateObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  // The sidebar's width lives in the renderer, so follow the element itself
  // and republish --panel-scale whenever a drag or the size slider changes it.
  function observeSidebarSize() {
    if (typeof ResizeObserver === 'undefined') return;
    const el = document.getElementById('sidebar');
    if (!el) return;
    if (!sidebarSizeObserver) {
      sidebarSizeObserver = new ResizeObserver(() => {
        if (!initialized || !ctx) return;
        applyPanelScale(el, sidebarPanelScale());
      });
    }
    sidebarSizeObserver.disconnect();
    sidebarSizeObserver.observe(el);
  }

  // The action host changes orientation with the panel: a wrapped row while
  // open, a single column in the compact rail. Resolve this at interaction
  // time so a resize does not need to rebind listeners.
  function actionHostIsHorizontal(host, panel) {
    if (host && host.classList.contains('panel-actions')) {
      return panel.thickness > PANEL_COMPACT_MAX;
    }
    if (host && host.classList.contains('sidebar-bottom')) {
      return !isSidebarCollapsed();
    }
    if (host && host.classList.contains('panel-widget-row')) return true;
    return isHorizontal(panel);
  }

  // An expanded action row can wrap into several lines, especially when a
  // full-width widget such as Active Widgets is present. Horizontal hit-testing
  // alone then ignores the row the pointer is actually over.
  function actionHostIsWrapped(host) {
    if (!host || !host.children) return false;
    const centers = [];
    Array.from(host.children).forEach((child) => {
      if (!child.classList || !child.classList.contains('panel-widget')) return;
      const rect = child.getBoundingClientRect();
      if (!rect || !(rect.height > 0)) return;
      centers.push(rect.top + rect.height / 2);
    });
    if (centers.length < 2) return false;
    centers.sort((a, b) => a - b);
    let rows = 1;
    let lastCenter = centers[0];
    for (let i = 1; i < centers.length; i += 1) {
      if (Math.abs(centers[i] - lastCenter) > 6) {
        rows += 1;
        lastCenter = centers[i];
      }
    }
    return rows > 1;
  }

  function bindHostDrop(host, panel, horizontal, indexOffset) {
    host.ondragover = (event) => {
      if (!editing || !dragPayload) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = dragDropEffect();
      host.classList.add('drop-target');
    };
    host.ondragleave = (event) => {
      if (!host.contains(event.relatedTarget)) host.classList.remove('drop-target');
    };
    host.ondrop = (event) => {
      if (!editing) return;
      event.preventDefault();
      host.classList.remove('drop-target');
      const axisHorizontal = typeof horizontal === 'function' ? horizontal() : horizontal;
      const index = computeDropIndex(host, event, axisHorizontal) + indexOffset;
      handleDropPayload(panel.id, index);
    };
  }

  // Only the panel facing the page on each side dock owns the page edge: the
  // last visible left panel and the first visible right panel. Interior panels
  // in a stack, hidden panels and auto-hidden panels must not affect the edge.
  function markDockEdges() {
    document.querySelectorAll('.chrome-panel.panel-dock-edge').forEach((el) => el.classList.remove('panel-dock-edge'));
    const mark = (dockId, pickLast) => {
      const dock = document.getElementById(dockId);
      if (!dock) return;
      const panels = Array.from(dock.children).filter((el) => el.classList && el.classList.contains('chrome-panel'));
      const visible = panels.filter((el) => getComputedStyle(el).display !== 'none' && !panelElementHiddenByAutoHide(el));
      if (!visible.length) return;
      const target = pickLast ? visible[visible.length - 1] : visible[0];
      target.classList.add('panel-dock-edge');
    };
    mark('panel-dock-left', true);
    mark('panel-dock-right', false);
  }

  // Only the first visible panel on the top edge is the window titlebar. The
  // others must stay client areas so their blank-space menus and gestures keep
  // working, even when they are stacked above the address bar.
  function markWindowDragPanel() {
    const dock = document.getElementById('panel-dock-top');
    if (!dock) return;
    // The class may still sit on a panel that was just moved to another dock.
    document.querySelectorAll('.chrome-panel.panel-window-drag').forEach((el) => el.classList.remove('panel-window-drag'));
    const panels = Array.from(dock.children).filter((el) => el.classList && el.classList.contains('chrome-panel'));
    const topmost = panels.find((el) => getComputedStyle(el).display !== 'none' && !panelElementHiddenByAutoHide(el));
    if (topmost) topmost.classList.add('panel-window-drag');
  }

  // ---------------------------------------------------------------------------
  // Auto-hide panels
  // ---------------------------------------------------------------------------
  // Auto-hide copies Zen's compact-mode sidebar. A panel rests just outside
  // the window with a small peek, slides in when the pointer reaches that
  // edge, and slides back out 150ms after the pointer leaves. The native page
  // view sits above the renderer, so an open panel stays in the flex layout
  // (the page shrinks to make room) while the peek keeps a 4px strip clear as
  // the hover target.

  function autoHideGroupFor(edge) {
    let group = autoHideGroups.get(edge);
    if (!group) {
      group = { open: false, inflow: false, revealing: false, closeTimer: null, finishTimer: null, revealFrame: null, refPanelId: null, restEdge: 0, groupSize: 0 };
      autoHideGroups.set(edge, group);
    }
    return group;
  }

  function autoHidePanelsForEdge(edge) {
    if (!layout || editing) return [];
    return layout.panels.filter((panel) => panel && panel.edge === edge && panel.autoHide === true);
  }

  function autoHideViewSupported() {
    return !!(ctx &&
      typeof ctx.measureViewBounds === 'function' &&
      typeof ctx.setViewBounds === 'function' &&
      typeof ctx.releaseViewBounds === 'function');
  }

  function autoHideNow() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
    return Date.now();
  }

  function measureAutoHideViewRect() {
    if (!autoHideViewSupported()) return null;
    let bounds = null;
    try { bounds = ctx.measureViewBounds(); } catch (e) { bounds = null; }
    if (!bounds) return null;
    const x = Number(bounds.x);
    const y = Number(bounds.y);
    const width = Number(bounds.width);
    const height = Number(bounds.height);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) return null;
    if (width <= 0 || height <= 0) return null;
    return { left: x, top: y, right: x + width, bottom: y + height };
  }

  function sendAutoHideViewRect(rect) {
    if (!rect || !autoHideViewSupported()) return;
    const width = rect.right - rect.left;
    const height = rect.bottom - rect.top;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
    try { ctx.setViewBounds({ x: rect.left, y: rect.top, width: width, height: height }); } catch (e) {}
  }

  function holdAutoHideViewBounds() {
    if (!autoHideViewSupported() || autoHideViewLocked) return;
    const rect = measureAutoHideViewRect();
    if (!rect) return;
    sendAutoHideViewRect(rect);
    autoHideViewLocked = true;
  }

  // 1 while the panel is at its hidden position, 0 at its resting slot. The
  // value follows the panel's real rendered edge, so the page matches the CSS
  // spring curve and its small overshoot exactly.
  function autoHideHiddenFraction(edge, group) {
    if (!group || !group.inflow || !group.refPanelId) return 0;
    const refEl = panelEls.get(group.refPanelId);
    if (!refEl || typeof refEl.getBoundingClientRect !== 'function') return 0;
    const rect = refEl.getBoundingClientRect();
    const viewportWidth = (typeof window !== 'undefined' && window.innerWidth) || 1200;
    const viewportHeight = (typeof window !== 'undefined' && window.innerHeight) || 800;
    let current;
    let hidden;
    if (edge === 'left') {
      current = rect.right;
      hidden = AUTO_HIDE_PEEK;
    } else if (edge === 'right') {
      current = rect.left;
      hidden = viewportWidth - AUTO_HIDE_PEEK;
    } else if (edge === 'top') {
      current = rect.bottom;
      hidden = AUTO_HIDE_PEEK;
    } else {
      current = rect.top;
      hidden = viewportHeight - AUTO_HIDE_PEEK;
    }
    const rest = Number(group.restEdge);
    if (!Number.isFinite(rest)) return 0;
    const denom = hidden - rest;
    if (Math.abs(denom) < 0.5) return 0;
    const value = (current - rest) / denom;
    if (!Number.isFinite(value)) return 0;
    return Math.max(-0.1, Math.min(1.1, value));
  }

  function computeAutoHideViewBounds() {
    const base = measureAutoHideViewRect();
    if (!base) return null;
    let left = base.left;
    let top = base.top;
    let right = base.right;
    let bottom = base.bottom;
    autoHideViewEdges.forEach((anim, edge) => {
      const group = autoHideGroups.get(edge);
      if (!group || !group.inflow) return;
      const q = autoHideHiddenFraction(edge, group);
      const delta = Math.max(0, (Number(group.groupSize) || 0) - AUTO_HIDE_PEEK);
      if (edge === 'left') left = base.left - q * delta;
      else if (edge === 'right') right = base.right + q * delta;
      else if (edge === 'top') top = base.top - q * delta;
      else if (edge === 'bottom') bottom = base.bottom + q * delta;
    });
    return { left: left, top: top, right: right, bottom: bottom };
  }

  function releaseAutoHideViewLock() {
    if (!autoHideViewLocked) return;
    autoHideViewLocked = false;
    if (autoHideViewSupported()) {
      try { ctx.releaseViewBounds(); } catch (e) {}
    }
  }

  function stepAutoHideViewAnimation() {
    autoHideViewFrame = null;
    if (!autoHideViewEdges.size) {
      releaseAutoHideViewLock();
      return;
    }
    const now = autoHideNow();
    autoHideViewEdges.forEach((anim, edge) => {
      if (now - anim.start >= anim.duration + AUTO_HIDE_VIEW_GRACE_MS) autoHideViewEdges.delete(edge);
    });
    if (!autoHideViewEdges.size) {
      releaseAutoHideViewLock();
      return;
    }
    const rect = computeAutoHideViewBounds();
    if (rect) sendAutoHideViewRect(rect);
    if (typeof requestAnimationFrame === 'function') {
      autoHideViewFrame = requestAnimationFrame(stepAutoHideViewAnimation);
    } else {
      releaseAutoHideViewLock();
    }
  }

  function startAutoHideViewTransition(edge, duration) {
    if (!autoHideViewSupported()) return;
    holdAutoHideViewBounds();
    if (!autoHideViewLocked) return;
    autoHideViewEdges.set(edge, { start: autoHideNow(), duration: duration });
    if (!autoHideViewFrame && typeof requestAnimationFrame === 'function') {
      autoHideViewFrame = requestAnimationFrame(stepAutoHideViewAnimation);
    }
  }

  function cancelAutoHideViewAnimation() {
    autoHideViewEdges.clear();
    if (autoHideViewFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(autoHideViewFrame);
    autoHideViewFrame = null;
    /* Also unlock the controller: its bounds lock lives outside this closure. */
    releaseAutoHideViewLock();
  }

  function panelElementHiddenByAutoHide(el) {
    return !!(el && el.classList && el.classList.contains('panel-auto-hide') &&
      !el.classList.contains('panel-auto-hide-inflow'));
  }

  function autoHidePanelVisible(panel) {
    return !!panel && panel.autoHide === true && !editing;
  }

  function applyAutoHidePanelState(panel, targetEl) {
    if (!panel) return;
    // renderPanel passes its element before it is attached to a dock. Calling
    // getPanelElement there would see a disconnected node and replace it.
    const el = targetEl || getPanelElement(panel);
    if (!el) return;
    const active = autoHidePanelVisible(panel);
    el.classList.toggle('panel-auto-hide', active);
    if (!active) {
      el.classList.remove('panel-auto-hide-inflow', 'panel-auto-hide-shown', 'panel-auto-hide-measure');
      el.style.removeProperty('--nb-autohide-dx');
      el.style.removeProperty('--nb-autohide-dy');
      return;
    }
    const group = autoHideGroupFor(panel.edge);
    const inflow = !!group.inflow;
    el.classList.toggle('panel-auto-hide-inflow', inflow);
    if (!inflow) {
      el.classList.remove('panel-auto-hide-shown', 'panel-auto-hide-measure');
      return;
    }
    el.classList.toggle('panel-auto-hide-shown', !!group.open && !group.revealing);
  }

  function ensureAutoHideTriggers() {
    if (typeof document === 'undefined' || !document.body) return;
    EDGES.forEach((edge) => {
      let trigger = autoHideTriggers.get(edge);
      if (!trigger || !trigger.isConnected) {
        trigger = document.querySelector('.panel-autohide-trigger[data-edge="' + edge + '"]');
      }
      if (!trigger) {
        trigger = makeDiv('panel-autohide-trigger');
        trigger.dataset.edge = edge;
        trigger.setAttribute('aria-hidden', 'true');
        trigger.addEventListener('mouseenter', () => openAutoHideEdge(edge));
        trigger.addEventListener('pointerdown', () => openAutoHideEdge(edge));
        document.body.appendChild(trigger);
      }
      autoHideTriggers.set(edge, trigger);
    });
  }

  function syncAutoHideMainTracking() {
    if (typeof window === 'undefined' || !window.naptureAPI) return;
    let anyOpen = false;
    // Keep polling while a panel slides out too, so the pointer can bring it
    // back before it finishes hiding.
    autoHideGroups.forEach((group) => { if (group.open || group.inflow) anyOpen = true; });
    const hiddenEdges = [];
    EDGES.forEach((edge) => {
      const panels = autoHidePanelsForEdge(edge);
      const group = autoHideGroupFor(edge);
      if (panels.length && !group.inflow) hiddenEdges.push(edge);
    });
    try {
      if (typeof window.naptureAPI.setAutoHideOpen === 'function') window.naptureAPI.setAutoHideOpen(anyOpen);
    } catch (e) {}
    try {
      if (typeof window.naptureAPI.setAutoHideEdges === 'function') window.naptureAPI.setAutoHideEdges(hiddenEdges);
    } catch (e) {}
  }

  function syncAutoHideChrome() {
    ensureAutoHideTriggers();
    EDGES.forEach((edge) => {
      const panels = autoHidePanelsForEdge(edge);
      const group = autoHideGroupFor(edge);
      const dock = document.getElementById('panel-dock-' + edge);
      if (dock) {
        if (panels.length && !group.inflow) dock.dataset.autoHidePeek = 'true';
        else delete dock.dataset.autoHidePeek;
      }
      const trigger = autoHideTriggers.get(edge);
      if (trigger) trigger.classList.toggle('is-visible', panels.length > 0 && !group.inflow);
    });
    // Opening, closing or resetting an auto-hide panel changes which top panel
    // is visible, so refresh the window titlebar drag role at the same time.
    markWindowDragPanel();
    syncAutoHideMainTracking();
  }

  function resetAutoHideRuntime(skipSync) {
    EDGES.forEach((edge) => {
      const group = autoHideGroups.get(edge);
      if (!group) return;
      if (group.closeTimer) clearTimeout(group.closeTimer);
      if (group.finishTimer) clearTimeout(group.finishTimer);
      if (group.revealFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(group.revealFrame);
      group.open = false;
      group.inflow = false;
      group.revealing = false;
      group.closeTimer = null;
      group.finishTimer = null;
      group.revealFrame = null;
      group.refPanelId = null;
      group.restEdge = 0;
      group.groupSize = 0;
    });
    cancelAutoHideViewAnimation();
    panelEls.forEach((el) => {
      if (!el || !el.classList) return;
      el.classList.remove('panel-auto-hide', 'panel-auto-hide-inflow', 'panel-auto-hide-shown', 'panel-auto-hide-measure');
      if (el.style) {
        el.style.removeProperty('--nb-autohide-dx');
        el.style.removeProperty('--nb-autohide-dy');
      }
    });
    if (!skipSync) syncAutoHideChrome();
    else syncAutoHideMainTracking();
    notifyActiveWidgetLayoutChange();
  }

  function openAutoHideEdge(edge) {
    if (editing) return;
    const panels = autoHidePanelsForEdge(edge);
    if (!panels.length) return;
    const group = autoHideGroupFor(edge);
    if (group.closeTimer) { clearTimeout(group.closeTimer); group.closeTimer = null; }
    if (group.finishTimer) { clearTimeout(group.finishTimer); group.finishTimer = null; }
    if (group.open && group.inflow) return;
    group.open = true;
    if (group.inflow) {
      // Still sliding out: reverse with the same spring.
      if (group.revealFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(group.revealFrame);
      group.revealFrame = null;
      group.revealing = false;
      panels.forEach((panel) => {
        const el = getPanelElement(panel);
        if (!el) return;
        el.classList.remove('panel-auto-hide-measure');
        el.classList.add('panel-auto-hide-shown');
      });
      syncAutoHideChrome();
      updateSidebarCutoff();
      schedulePanelViewSync();
      startAutoHideViewTransition(edge, AUTO_HIDE_SHOW_MS);
      notifyActiveWidgetLayoutChange();
      return;
    }
    const entries = [];
    panels.forEach((panel) => {
      const el = getPanelElement(panel);
      if (!el) return;
      entries.push({ panel, el });
    });
    if (!entries.length) { group.open = false; return; }
    // Lock the page at its current (hidden) bounds before the dock grows, then
    // let the animation loop follow the panel as it slides in.
    holdAutoHideViewBounds();
    entries.forEach(({ el }) => {
      el.classList.remove('panel-auto-hide-shown');
      // A previous close keeps its measured offset; clear it before measuring
      // the natural dock slot again.
      el.style.removeProperty('--nb-autohide-dx');
      el.style.removeProperty('--nb-autohide-dy');
      el.classList.add('panel-auto-hide-inflow', 'panel-auto-hide-measure');
    });
    // Drop the peek spacer before measuring: the panel's resting slot is the
    // slot it has after the dock opens, not the 4px-peek layout.
    const peekDock = document.getElementById('panel-dock-' + edge);
    if (peekDock) delete peekDock.dataset.autoHidePeek;
    // Lay the panels out in their dock slots before measuring, so the hidden
    // translate distance reaches off the window edge for any panel stack.
    void document.body.offsetWidth;
    const viewportWidth = (typeof window !== 'undefined' && window.innerWidth) || 1200;
    const viewportHeight = (typeof window !== 'undefined' && window.innerHeight) || 800;
    entries.forEach((entry) => {
      const { panel, el } = entry;
      const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
      entry.rect = rect;
      let dx = 0;
      let dy = 0;
      if (panel.edge === 'left') dx = AUTO_HIDE_PEEK - rect.right;
      else if (panel.edge === 'right') dx = (viewportWidth - AUTO_HIDE_PEEK) - rect.left;
      else if (panel.edge === 'top') dy = AUTO_HIDE_PEEK - rect.bottom;
      else if (panel.edge === 'bottom') dy = (viewportHeight - AUTO_HIDE_PEEK) - rect.top;
      el.style.setProperty('--nb-autohide-dx', Math.round(dx) + 'px');
      el.style.setProperty('--nb-autohide-dy', Math.round(dy) + 'px');
    });
    const firstEntry = entries[0];
    const firstRect = firstEntry.rect || { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
    group.refPanelId = firstEntry.panel.id;
    group.restEdge = firstEntry.panel.edge === 'left' ? firstRect.right
      : firstEntry.panel.edge === 'right' ? firstRect.left
      : firstEntry.panel.edge === 'top' ? firstRect.bottom : firstRect.top;
    group.groupSize = entries.reduce((sum, entry) => {
      const r = entry.rect || { width: 0, height: 0 };
      return sum + (entry.panel.edge === 'left' || entry.panel.edge === 'right' ? (Number(r.width) || 0) : (Number(r.height) || 0));
    }, 0);
    group.inflow = true;
    group.revealing = true;
    syncAutoHideChrome();
    updateSidebarCutoff();
    schedulePanelViewSync();
    // The measure class keeps transitions off while this reflow commits the
    // hidden offset. Removing it together with adding the shown state starts
    // the spring from the edge instead of jumping or sliding out first.
    void document.body.offsetWidth;
    startAutoHideViewTransition(edge, AUTO_HIDE_SHOW_MS);
    const reveal = () => {
      group.revealFrame = null;
      if (!group.open || !group.inflow) { group.revealing = false; return; }
      autoHidePanelsForEdge(edge).forEach((panel) => {
        const el = getPanelElement(panel);
        if (!el) return;
        el.classList.remove('panel-auto-hide-measure');
        el.classList.add('panel-auto-hide-shown');
      });
      group.revealing = false;
      updateSidebarCutoff();
      schedulePanelViewSync();
      notifyActiveWidgetLayoutChange();
    };
    if (typeof requestAnimationFrame === 'function') {
      group.revealFrame = requestAnimationFrame(reveal);
    } else {
      reveal();
    }
  }

  function autoHideGroupMustStayOpen(edge) {
    if (editing) return true;
    const panels = autoHidePanelsForEdge(edge);
    if (!panels.length) return false;
    if (typeof document !== 'undefined' && document.body) {
      const body = document.body;
      if (body.classList.contains('is-resizing-panel') ||
          body.classList.contains('dragging-tab') ||
          body.classList.contains('dragging-bookmark') ||
          body.classList.contains('dragging-pinned-site')) return true;
    }
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    for (const panel of panels) {
      const el = getPanelElement(panel);
      if (!el) continue;
      if (active && el.contains && el.contains(active)) {
        const tag = active.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (active.isContentEditable && active.getAttribute && active.getAttribute('contenteditable') === 'true')) return true;
      }
    }
    if (typeof document !== 'undefined' && document.querySelector &&
        document.querySelector(
          '#napture-main-menu:not(.hidden), .napture-dropdown-menu:not(.hidden), ' +
          '.omnibar-popup:not(.hidden), #downloads-panel:not(.hidden), #history-panel:not(.hidden), ' +
          '#address-suggestions:not(.hidden), #quick-menu-panel:not(.hidden), ' +
          '.toolbar-folder-dropdown:not(.hidden), ' +
          '.active-widgets-content.active-widget-menu-open .activity-cards-container:not(.hidden), ' +
          '.activity-cards-container.is-active-widget-floating:not(.hidden)'
        )) return true;
    if (autoHideNativePopupOpen) return true;
    return false;
  }

  function autoHideGroupHeld(edge) {
    if (autoHideGroupMustStayOpen(edge)) return true;
    const panels = autoHidePanelsForEdge(edge);
    for (const panel of panels) {
      const el = getPanelElement(panel);
      if (!el) continue;
      try {
        if (el.matches && el.matches(':hover')) return true;
      } catch (e) {}
    }
    return false;
  }

  function scheduleAutoHideClose(edge) {
    const panels = autoHidePanelsForEdge(edge);
    if (!panels.length) return;
    const group = autoHideGroupFor(edge);
    if (!group.open || group.closeTimer || group.finishTimer) return;
    if (autoHideGroupMustStayOpen(edge)) return;
    group.closeTimer = setTimeout(() => {
      group.closeTimer = null;
      if (!group.open) return;
      if (autoHideGroupHeld(edge)) return;
      startAutoHide(edge);
    }, AUTO_HIDE_KEEP_OPEN_MS);
  }

  function startAutoHide(edge) {
    const group = autoHideGroupFor(edge);
    if (!group.open && !group.inflow) return;
    group.open = false;
    if (group.revealing) {
      if (group.revealFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(group.revealFrame);
      group.revealFrame = null;
      group.revealing = false;
    }
    if (!group.inflow) {
      syncAutoHideChrome();
      return;
    }
    // Start following the panel out before removing the shown state, so the
    // page moves with it instead of waiting for the layout change.
    startAutoHideViewTransition(edge, AUTO_HIDE_HIDE_MS);
    autoHidePanelsForEdge(edge).forEach((panel) => {
      const el = getPanelElement(panel);
      if (el) el.classList.remove('panel-auto-hide-shown');
    });
    notifyActiveWidgetLayoutChange();
    syncAutoHideMainTracking();
    // Keep the panel in flow while it slides out, then free its space and let
    // the page grow back.
    group.finishTimer = setTimeout(() => {
      group.finishTimer = null;
      finishAutoHide(edge);
    }, AUTO_HIDE_HIDE_MS);
  }

  function finishAutoHide(edge) {
    const group = autoHideGroupFor(edge);
    group.inflow = false;
    group.open = false;
    group.revealing = false;
    autoHidePanelsForEdge(edge).forEach((panel) => {
      const el = getPanelElement(panel);
      if (!el) return;
      el.classList.remove('panel-auto-hide-inflow', 'panel-auto-hide-shown', 'panel-auto-hide-measure');
    });
    notifyActiveWidgetLayoutChange();
    syncAutoHideChrome();
    updateSidebarCutoff();
    // The dock left the flex layout while the bounds lock is still held for a
    // few grace frames. Re-apply the current frame now so the page and side
    // page drop their motion offset with the panel instead of one frame later.
    if (autoHideViewLocked) {
      const rect = computeAutoHideViewBounds();
      if (rect) sendAutoHideViewRect(rect);
    }
    schedulePanelViewSync();
  }

  function autoHideEdgeContainsPoint(edge, x, y) {
    let inside = false;
    autoHidePanelsForEdge(edge).forEach((panel) => {
      if (inside) return;
      const el = getPanelElement(panel);
      const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (!rect) return;
      if (x >= rect.left - AUTO_HIDE_PEEK && x <= rect.right + AUTO_HIDE_PEEK &&
          y >= rect.top - AUTO_HIDE_PEEK && y <= rect.bottom + AUTO_HIDE_PEEK) {
        inside = true;
      }
    });
    return inside;
  }

  function handleAutoHidePointerAt(x, y) {
    if (!layout || editing) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    EDGES.forEach((edge) => {
      const group = autoHideGroups.get(edge);
      if (!group || !group.inflow) return;
      const inside = autoHideEdgeContainsPoint(edge, x, y);
      if (inside) {
        // Moving back onto a panel that is still sliding out brings it back.
        if (!group.open) { openAutoHideEdge(edge); return; }
        if (group.closeTimer) { clearTimeout(group.closeTimer); group.closeTimer = null; }
      } else if (group.open) {
        scheduleAutoHideClose(edge);
      }
    });
  }

  function handleAutoHideMouseMove(event) {
    if (!layout || editing || !event) return;
    handleAutoHidePointerAt(Number(event.clientX), Number(event.clientY));
  }

  // Main polls the real cursor while an auto-hide panel is open. Its position
  // is needed over blank titlebar space, where draggable regions swallow DOM
  // mouse events and :hover, so a pending close timer must be cancelled here.
  function handleAutoHidePointerPosition(point) {
    if (!layout || editing || !point) return;
    handleAutoHidePointerAt(Number(point.x), Number(point.y));
  }

  function handleAutoHideMouseLeave() {
    if (!layout || editing) return;
    EDGES.forEach((edge) => {
      const group = autoHideGroups.get(edge);
      if (group && group.open && !autoHideGroupHeld(edge)) scheduleAutoHideClose(edge);
    });
  }

  // A popup owned by the main process (menu, omnibar popup, extension popup,
  // prompt) stays above the panel and swallows pointer events. Hold every open
  // panel, and bring back one that already started to slide out.
  function handleAutoHidePopupOpen(open) {
    if (!layout || editing) return;
    autoHideNativePopupOpen = !!open;
    if (!autoHideNativePopupOpen) return;
    EDGES.forEach((edge) => {
      const group = autoHideGroups.get(edge);
      if (!group) return;
      if (group.closeTimer) {
        clearTimeout(group.closeTimer);
        group.closeTimer = null;
      }
      if (group.inflow && !group.open) openAutoHideEdge(edge);
    });
  }

  function handleAutoHideEdgeHover(edge) {
    if (!layout || editing || !EDGES.includes(edge)) return;
    if (!autoHidePanelsForEdge(edge).length) return;
    const group = autoHideGroupFor(edge);
    if (group.open && group.inflow) return;
    openAutoHideEdge(edge);
  }

  // The native page view swallows pointer events, so the main process mirrors
  // pointer movement over the page back to the chrome. The pointer is then
  // definitely outside every panel on that edge, so close without asking
  // :hover (which may still be stale while the view had the pointer).
  function handleAutoHidePointerOverPage() {
    if (!layout || editing) return;
    EDGES.forEach((edge) => {
      const group = autoHideGroups.get(edge);
      if (!group || !group.open || group.closeTimer || group.finishTimer) return;
      if (autoHideGroupMustStayOpen(edge)) return;
      group.closeTimer = setTimeout(() => {
        group.closeTimer = null;
        if (!group.open) return;
        if (autoHideGroupMustStayOpen(edge)) return;
        startAutoHide(edge);
      }, AUTO_HIDE_KEEP_OPEN_MS);
    });
  }

  function handleAutoHideFocusIn(event) {
    if (!layout || editing) return;
    const target = event && event.target;
    if (!target || !target.closest) return;
    const panelEl = target.closest('.chrome-panel.panel-auto-hide');
    if (!panelEl || !panelEl.dataset) return;
    const edge = panelEl.dataset.edge;
    if (edge && autoHidePanelsForEdge(edge).length) openAutoHideEdge(edge);
  }

  function handleAutoHideFocusOut() {
    if (!layout || editing) return;
    setTimeout(() => {
      if (!layout || editing) return;
      EDGES.forEach((edge) => {
        const group = autoHideGroups.get(edge);
        if (group && group.open && !autoHideGroupHeld(edge)) scheduleAutoHideClose(edge);
      });
    }, 0);
  }

  function handleAutoHideWindowBlur() {
    handleAutoHideMouseLeave();
  }

  function bindAutoHideGlobalEvents() {
    if (autoHideGlobalBound || typeof document === 'undefined') return;
    autoHideGlobalBound = true;
    ensureAutoHideTriggers();
    document.addEventListener('mousemove', handleAutoHideMouseMove);
    document.addEventListener('mouseleave', handleAutoHideMouseLeave);
    if (document.documentElement) document.documentElement.addEventListener('mouseleave', handleAutoHideMouseLeave);
    document.addEventListener('focusin', handleAutoHideFocusIn);
    document.addEventListener('focusout', handleAutoHideFocusOut);
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', handleAutoHideWindowBlur);
      if (window.naptureAPI && typeof window.naptureAPI.onAutoHideEdgeHover === 'function') {
        try { autoHideEdgeHoverUnsubscribe = window.naptureAPI.onAutoHideEdgeHover(handleAutoHideEdgeHover); } catch (e) { autoHideEdgeHoverUnsubscribe = null; }
      }
      if (window.naptureAPI && typeof window.naptureAPI.onAutoHidePointerOverPage === 'function') {
        try { autoHideOverPageUnsubscribe = window.naptureAPI.onAutoHidePointerOverPage(handleAutoHidePointerOverPage); } catch (e) { autoHideOverPageUnsubscribe = null; }
      }
      if (window.naptureAPI && typeof window.naptureAPI.onAutoHidePointerPosition === 'function') {
        try { autoHidePointerPositionUnsubscribe = window.naptureAPI.onAutoHidePointerPosition(handleAutoHidePointerPosition); } catch (e) { autoHidePointerPositionUnsubscribe = null; }
      }
      if (window.naptureAPI && typeof window.naptureAPI.onAutoHidePopupOpen === 'function') {
        try { autoHidePopupOpenUnsubscribe = window.naptureAPI.onAutoHidePopupOpen(handleAutoHidePopupOpen); } catch (e) { autoHidePopupOpenUnsubscribe = null; }
      }
    }
  }

  function teardownAutoHide() {
    resetAutoHideRuntime(true);
    if (autoHideGlobalBound && typeof document !== 'undefined') {
      autoHideGlobalBound = false;
      document.removeEventListener('mousemove', handleAutoHideMouseMove);
      document.removeEventListener('mouseleave', handleAutoHideMouseLeave);
      if (document.documentElement) document.documentElement.removeEventListener('mouseleave', handleAutoHideMouseLeave);
      document.removeEventListener('focusin', handleAutoHideFocusIn);
      document.removeEventListener('focusout', handleAutoHideFocusOut);
      if (typeof window !== 'undefined') window.removeEventListener('blur', handleAutoHideWindowBlur);
    }
    if (typeof autoHideEdgeHoverUnsubscribe === 'function') {
      try { autoHideEdgeHoverUnsubscribe(); } catch (e) {}
    }
    autoHideEdgeHoverUnsubscribe = null;
    if (typeof autoHideOverPageUnsubscribe === 'function') {
      try { autoHideOverPageUnsubscribe(); } catch (e) {}
    }
    autoHideOverPageUnsubscribe = null;
    if (typeof autoHidePointerPositionUnsubscribe === 'function') {
      try { autoHidePointerPositionUnsubscribe(); } catch (e) {}
    }
    autoHidePointerPositionUnsubscribe = null;
    if (typeof autoHidePopupOpenUnsubscribe === 'function') {
      try { autoHidePopupOpenUnsubscribe(); } catch (e) {}
    }
    autoHidePopupOpenUnsubscribe = null;
    autoHideNativePopupOpen = false;
    if (typeof window !== 'undefined' && window.naptureAPI) {
      try {
        if (typeof window.naptureAPI.setAutoHideOpen === 'function') window.naptureAPI.setAutoHideOpen(false);
      } catch (e) {}
      try {
        if (typeof window.naptureAPI.setAutoHideEdges === 'function') window.naptureAPI.setAutoHideEdges([]);
      } catch (e) {}
    }
    autoHideTriggers.forEach((trigger) => { if (trigger && trigger.parentElement) trigger.parentElement.removeChild(trigger); });
    autoHideTriggers.clear();
    EDGES.forEach((edge) => {
      const dock = typeof document !== 'undefined' ? document.getElementById('panel-dock-' + edge) : null;
      if (dock) delete dock.dataset.autoHidePeek;
    });
  }

  function renderPanel(panel) {
    const el = getPanelElement(panel);
    const host = getHost(panel, el);
    const horizontal = isHorizontal(panel);

    el.dataset.panelId = panel.id;
    el.dataset.edge = panel.edge;
    el.dataset.panelLabel = panelLabel(panel);
    el.classList.toggle('chrome-panel--horizontal', horizontal);
    el.classList.toggle('chrome-panel--vertical', !horizontal);
    el.classList.remove('panel-selected');
    if (selectedPanelId === panel.id && editing) el.classList.add('panel-selected');

    applyPanelSize(el, panel);
    applyPanelBorder(el, panel);
    applyAutoHidePanelState(panel, el);
    if (horizontal) panel.collapsed = false;

    const visibleWidgets = panel.widgets.filter((item) => item && item.enabled !== false);
    el.classList.toggle('panel-is-empty', visibleWidgets.length === 0);

    // The sidebar keeps its actions in a real bottom row, but only when a
    // widget actually pushes them down: tabs are the flexible filler, and a
    // spacer does the same job. Without either, widgets are ordinary content
    // and flow from the top of the panel, so trailing buttons stay in place.
    const sidebar = panel.id === 'panel-sidebar';
    let bottomStart = visibleWidgets.length;
    if (!horizontal) {
      const tabsIndex = visibleWidgets.findIndex((item) => item.type === 'tabs');
      if (tabsIndex >= 0) {
        bottomStart = tabsIndex + 1;
      } else {
        for (let i = visibleWidgets.length - 1; i >= 0; i -= 1) {
          if (visibleWidgets[i].type === 'spacer') {
            bottomStart = i + 1;
            break;
          }
        }
      }
      // In an extra vertical panel the separator belongs to the content above
      // the action row, not to the wrap grid itself; otherwise reversing the
      // grid would move the divider below the buttons in the rail.
      if (!sidebar) {
        while (bottomStart < visibleWidgets.length && visibleWidgets[bottomStart].type === 'separator') {
          bottomStart += 1;
        }
      }
    }
    const topWidgets = horizontal ? visibleWidgets : visibleWidgets.slice(0, bottomStart);
    const bottomWidgets = horizontal ? [] : visibleWidgets.slice(bottomStart);

    host.innerHTML = '';
    host.classList.toggle('panel-widgets--horizontal', horizontal);
    host.classList.toggle('panel-widgets--vertical', !horizontal);
    // Vertical hosts scroll their widgets, so they get the design system's
    // edge fade like every other scroll region.
    host.classList.toggle('nb-scroll', !horizontal);
    if (horizontal) {
      topWidgets.forEach((item, index) => {
        host.appendChild(buildWidget(panel, item, index));
      });
    } else {
      appendVerticalWidgets(host, panel, topWidgets, 0);
    }

    let bottomHost = null;
    if (sidebar) {
      bottomHost = getSidebarBottomHost(el);
      bottomHost.innerHTML = '';
      bottomHost.classList.toggle('is-empty', bottomWidgets.length === 0);
      sidebarBottomOrder = bottomWidgets.map((item) => item.id);
      bottomWidgets.forEach((item, index) => {
        bottomHost.appendChild(buildWidget(panel, item, bottomStart + index));
      });
      if (bottomWidgets.length) {
        refreshSidebarBottom(bottomHost);
      } else {
        sidebarBottomRows = [];
      }
    } else if (!horizontal) {
      const stale = el.querySelector(':scope > .panel-actions');
      if (bottomWidgets.length) {
        bottomHost = getPanelActionHost(el, panel);
        bottomHost.innerHTML = '';
        bottomHost.classList.remove('is-empty');
        panelActionStateFor(bottomHost).order = bottomWidgets.map((item) => item.id);
        bottomWidgets.forEach((item, index) => {
          bottomHost.appendChild(buildWidget(panel, item, bottomStart + index));
        });
      } else if (stale) {
        stale.innerHTML = '';
        stale.classList.add('is-empty');
        const state = panelActionState.get(stale);
        if (state) state.rows = [];
      }
    } else {
      // A panel moved from a side to a horizontal edge has no bottom action
      // row. Leaving the old host in place would duplicate every widget when
      // the top host is rebuilt.
      const stale = el.querySelector(':scope > .panel-actions');
      if (stale) stale.remove();
    }

    el.querySelectorAll(':scope > .panel-empty-hint').forEach((node) => node.remove());
    if (visibleWidgets.length === 0) {
      const hint = makeDiv('panel-empty-hint');
      const hintText = tOr('panel_empty_hint', 'Drop widgets here');
      // Narrow rails show a compact add marker instead of the full sentence;
      // the title keeps the explanation available on hover.
      hint.title = hintText;
      hint.innerHTML = '<span>' + esc(hintText) + '</span>';
      el.appendChild(hint);
    }

    bindHostDrop(host, panel, horizontal, 0);
    if (bottomHost) bindHostDrop(bottomHost, panel, () => actionHostIsHorizontal(bottomHost, panel), bottomStart);

    el.onclick = null;
    if (editing) {
      el.onclick = (event) => {
        if (!editing) return;
        if (event.target.closest('.panel-widget-remove')) return;
        if (event.target.closest('.panel-widget') || event.target.closest('.panel-widgets')) {
          event.preventDefault();
          event.stopPropagation();
          selectPanel(panel.id);
        }
        selectPanel(panel.id);
      };
    } else if (!horizontal && panel.collapsed === true) {
      // The slim strip left behind is still clickable: clicking it expands the
      // panel even when its toggle widget lives somewhere else.
      el.onclick = (event) => {
        if (event.target.closest('.panel-widget')) return;
        event.preventDefault();
        event.stopPropagation();
        togglePanelCollapsed(panel.id);
      };
    }

    const isEmpty = visibleWidgets.length === 0;
    // Empty panels auto-hide, so they must stay rendered to show their edge
    // peek. Only an empty panel that is not auto-hiding is hidden outright.
    el.style.display = isEmpty && !editing && panel.autoHide !== true ? 'none' : '';
    el.dataset.empty = isEmpty ? 'true' : 'false';

    ensurePanelResizer(el, panel);

    const dock = document.getElementById('panel-dock-' + panel.edge);
    if (dock) dock.appendChild(el);
    if (bottomHost && !sidebar) orderPanelActionHost(bottomHost, panel, true);
  }

  function computeDropIndex(host, event, horizontal) {
    const children = Array.from(host.children).filter((child) => child.classList && (
      child.classList.contains('panel-widget') || child.classList.contains('panel-widget-row')
    ));

    if (horizontal && typeof event.clientY === 'number' && Number.isFinite(event.clientY)) {
      const rows = [];
      let total = 0;
      children.forEach((child) => {
        const rect = child.getBoundingClientRect();
        const count = child.classList.contains('panel-widget-row')
          ? child.querySelectorAll(':scope > .panel-widget').length
          : 1;
        total += count;
        if (!rect || !(rect.height > 0)) return;
        const center = rect.top + rect.height / 2;
        let row = rows.find((candidate) => Math.abs(candidate.center - center) <= 6);
        if (!row) {
          row = { center, top: rect.top, bottom: rect.bottom, entries: [] };
          rows.push(row);
        }
        row.top = Math.min(row.top, rect.top);
        row.bottom = Math.max(row.bottom, rect.bottom);
        row.entries.push({ rect, count });
      });

      if (rows.length > 1) {
        rows.sort((a, b) => a.top - b.top);
        let running = 0;
        rows.forEach((row) => {
          row.start = running;
          row.entries.sort((a, b) => a.rect.left - b.rect.left);
          row.entries.forEach((entry) => { running += entry.count; });
        });

        const y = event.clientY;
        if (y < rows[0].top) return 0;
        if (y > rows[rows.length - 1].bottom) return total;
        let row = rows.find((candidate) => y >= candidate.top && y <= candidate.bottom);
        if (!row) {
          // The pointer is in the gap between rows. Inserting at the start of
          // the next row is the same position as the end of the previous one.
          row = rows.find((candidate) => y < candidate.top) || rows[rows.length - 1];
          if (y < row.top) return row.start;
        }

        let widgetIndex = row.start;
        for (let i = 0; i < row.entries.length; i += 1) {
          const entry = row.entries[i];
          if (event.clientX < entry.rect.left + entry.rect.width / 2) return widgetIndex;
          widgetIndex += entry.count;
        }
        return widgetIndex;
      }
    }

    let widgetIndex = 0;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      const rect = child.getBoundingClientRect();
      const midpoint = horizontal ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
      const position = horizontal ? event.clientX : event.clientY;
      if (position < midpoint) return widgetIndex;
      widgetIndex += child.classList.contains('panel-widget-row')
        ? child.querySelectorAll(':scope > .panel-widget').length
        : 1;
    }
    return widgetIndex;
  }

  function render() {
    if (!ctx || !layout) return;
    hideWidgetTooltip();
    ensureDocks();
    collectSources();
    // Only pull the cards out of the DOM when a widget is about to be
    // rebuilt. With no Active Widgets in the layout they can stay in the
    // sidebar across renders and keep their animations intact.
    if (activeWidgetInLayout()) detachActiveCards();
    stripLegacyChrome();

    const validIds = new Set(layout.panels.map((panel) => panel.id));
    panelEls.forEach((el, id) => {
      if (validIds.has(id)) return;
      // Keep the real sidebar element alive but detached from the layout, so
      // the Add panel menu can bring the same sidebar back without rebuilding
      // its action row or observers.
      if (id === 'panel-sidebar') return;
      if (!el.isConnected) {
        panelEls.delete(id);
        return;
      }
      if (el.parentElement && el.classList.contains('panel-extra')) {
        el.remove();
        panelEls.delete(id);
      }
    });

    if (syncEmptyPanelAutoHide()) persist();
    layout.panels.forEach(renderPanel);
    // The old widget wrappers were just cleared. Re-home the real activity
    // cards into the new Active Widgets instance, or back to the sidebar when
    // the widget is not in the layout.
    placeActiveCards();

    // Show or hide the built-in sidebar before measuring the cut-off rail: a
    // removed sidebar must not leave its old width in the freed strip.
    const sidebarEl = document.getElementById('sidebar');
    if (sidebarEl) {
      if (getPanel('panel-sidebar')) {
        delete sidebarEl.dataset.panelRemoved;
      } else {
        sidebarEl.dataset.panelRemoved = 'true';
        sidebarEl.style.display = 'none';
      }
    }

    syncAutoHideChrome();
    updateSidebarCutoff();
    observeCutoffDocks();
    markDockEdges();
    markWindowDragPanel();
    document.body.classList.toggle('panel-edit-mode', editing);
    if (widgetConfigTarget) {
      const targetPanel = getPanel(widgetConfigTarget.panelId);
      const targetWidget = targetPanel && targetPanel.widgets.find((widget) => widget.id === widgetConfigTarget.widgetId);
      if (!targetWidget) {
        closeWidgetConfig();
      } else {
        renderWidgetConfig(targetWidget);
        positionWidgetConfig(findWidgetAnchor(widgetConfigTarget.widgetId));
      }
    }
    updateEditorUI();
    if (ctx.syncViewSize) {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => ctx.syncViewSize());
        setTimeout(() => { if (ctx && ctx.syncViewSize) ctx.syncViewSize(); }, 40);
      } else {
        ctx.syncViewSize();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Editing operations
  // ---------------------------------------------------------------------------
  function selectPanel(panelId) {
    if (!panelId || !getPanel(panelId)) return;
    if (selectedPanelId === panelId) {
      updateEditorUI();
      return;
    }
    selectedPanelId = panelId;
    panelEls.forEach((el, id) => {
      if (id === panelId && editing) el.classList.add('panel-selected');
      else el.classList.remove('panel-selected');
    });
    updateEditorUI();
  }

  function clearDropIndicators() {
    document.querySelectorAll('.panel-widget.drop-before, .panel-widget.drop-after').forEach((el) => {
      el.classList.remove('drop-before', 'drop-after');
    });
    document.querySelectorAll('.panel-widgets-host.drop-target, .panel-widget-row.drop-target')
      .forEach((el) => el.classList.remove('drop-target'));
  }

  function insertWidget(panel, widget, index) {
    if (!panel || !widget) return;
    if (!isMulti(widget)) {
      layout.panels.forEach((candidate) => {
        candidate.widgets = candidate.widgets.filter((existing) => widgetKey(existing) !== widgetKey(widget));
      });
    }
    const target = getPanel(panel.id);
    if (!target) return;
    const insertAt = Math.max(0, Math.min(Number(index), target.widgets.length));
    target.widgets.splice(insertAt, 0, widget);
  }

  function moveWidget(widgetId, fromPanelId, toPanelId, targetIndex) {
    const from = getPanel(fromPanelId);
    const to = getPanel(toPanelId);
    if (!from || !to) return;
    const index = from.widgets.findIndex((widget) => widget.id === widgetId);
    if (index < 0) return;
    const [item] = from.widgets.splice(index, 1);
    let insertAt = Number.isFinite(Number(targetIndex)) ? Number(targetIndex) : to.widgets.length;
    if (from.id === to.id && index < insertAt) insertAt -= 1;
    insertAt = Math.max(0, Math.min(insertAt, to.widgets.length));
    to.widgets.splice(insertAt, 0, item);
    persist();
    render();
    selectPanel(to.id);
  }

  function handleDropPayload(panelId, index) {
    const payload = dragPayload;
    if (!payload) return;
    dragPayload = null;
    clearDropIndicators();
    if (payload.kind === 'widget') {
      if (payload.panelId === panelId) {
        const panel = getPanel(panelId);
        if (!panel) return;
        const fromIndex = panel.widgets.findIndex((widget) => widget.id === payload.widgetId);
        if (fromIndex < 0) return;
        let insertAt = index;
        if (fromIndex < insertAt) insertAt -= 1;
        insertAt = Math.max(0, Math.min(insertAt, panel.widgets.length - 1));
        if (insertAt === fromIndex) return;
        const [item] = panel.widgets.splice(fromIndex, 1);
        panel.widgets.splice(insertAt, 0, item);
        persist();
        render();
        return;
      }
      moveWidget(payload.widgetId, payload.panelId, panelId, index);
      return;
    }
    if (payload.kind === 'palette') {
      addWidgetFromCatalog(payload.entry, panelId, index);
    }
  }

  function addWidgetFromCatalog(entry, panelId, index) {
    if (!entry || !layout) return;
    const targetPanel = getPanel(panelId) || getPanel(selectedPanelId) || layout.panels[0];
    if (!targetPanel) return;

    if (entry.customLink) {
      // Only one unsaved link card can exist. Placing another link abandons
      // the previous blank draft instead of leaving it behind in the panel.
      discardPendingLinkDraft();
      // The card still points at the old widget. Clear it before the render
      // below so it cannot close the brand-new draft as a missing target.
      widgetConfigTarget = null;
      const staleConfig = document.getElementById('panel-widget-config');
      if (staleConfig) staleConfig.classList.add('hidden');
      const widget = { id: nextUid('link'), type: 'link', url: '', favicon: null, enabled: true };
      insertWidget(targetPanel, widget, Number.isFinite(Number(index)) ? Number(index) : targetPanel.widgets.length);
      pendingLinkDraft = { panelId: targetPanel.id, widgetId: widget.id };
      persist();
      render();
      selectPanel(targetPanel.id);
      // Place the widget first so its settings card has a real anchor. The
      // URL starts empty and is filled from the card without a second dialog.
      openWidgetConfig(targetPanel.id, widget.id);
      const urlInput = document.getElementById('panel-widget-link-url');
      if (urlInput && typeof urlInput.focus === 'function') urlInput.focus();
      return;
    }

    const existingPanel = layout.panels.find((panel) => panel.widgets.some((widget) => widgetKey(widget) === entry.id));
    if (!entry.multi && existingPanel) {
      selectPanel(existingPanel.id);
      pulsePanel(existingPanel.id);
      return;
    }

    let widget = null;
    if (entry.type === 'spacer') widget = { id: nextUid('spacer'), type: 'spacer', enabled: true };
    else if (entry.type === 'separator') widget = { id: nextUid('sep'), type: 'separator', enabled: true };
    else if (entry.type === 'collapse') {
      const verticalPanels = layout.panels.filter((panel) => isCollapsiblePanel(panel));
      const preferred = verticalPanels.find((panel) => panel.id !== targetPanel.id) || verticalPanels[0];
      widget = { id: nextUid('collapse'), type: 'collapse', panelId: preferred ? preferred.id : '', enabled: true };
    }
    else if (entry.type === 'extension') widget = { id: entry.id, type: 'extension', extensionId: entry.extensionId, name: entry.name, enabled: true };
    else {
      widget = { id: entry.id, type: entry.type, enabled: true };
      const display = widgetDisplay(widget);
      if (display) widget.display = display;
    }

    const insertAt = Number.isFinite(Number(index)) ? Number(index) : targetPanel.widgets.length;
    insertWidget(targetPanel, widget, insertAt);
    persist();
    render();
    selectPanel(targetPanel.id);
    pulsePanel(targetPanel.id);
    if (ctx.toast) ctx.toast(entry.name + ' added to ' + panelDisplayName(targetPanel));
  }

  function pulsePanel(panelId) {
    const el = panelEls.get(panelId);
    if (!el) return;
    el.classList.remove('panel-pulse');
    void el.offsetWidth;
    el.classList.add('panel-pulse');
    setTimeout(() => el.classList.remove('panel-pulse'), 650);
  }

  function removeWidget(panelId, widgetId) {
    const panel = getPanel(panelId);
    if (!panel) return;
    const item = panel.widgets.find((widget) => widget.id === widgetId);
    if (!item || isRequired(item)) return;
    panel.widgets = panel.widgets.filter((widget) => widget.id !== widgetId);
    persist();
    render();
    if (ctx.toast) ctx.toast(widgetLabel(item) + ' removed');
  }

  function moveSelectedPanel(edge) {
    const panel = getPanel(selectedPanelId);
    if (!panel || !EDGES.includes(edge) || panel.edge === edge) return;
    // The top bar stays on the top edge so the window always keeps its title
    // bar; add a separate panel for the other edges.
    if (panel.id === 'panel-top' && edge !== 'top') return;
    if (panel.id === 'panel-sidebar' && HORIZONTAL_EDGES.has(edge)) return;

    const wasHorizontal = isHorizontal(panel);
    const wasCompact = !wasHorizontal && panel.thickness <= PANEL_COMPACT_MAX;
    const previousEdge = panel.edge;
    panel.edge = edge;
    if (HORIZONTAL_EDGES.has(edge)) {
      // A panel docked at the end of a top stack lands next to the rail and
      // joins an existing block there. Appending to a bottom stack lands away
      // from the rail, so it starts full-width.
      panel.sidebarCutoff = edge === 'top' && layout.panels.some((candidate) =>
        candidate.edge === edge && candidate.sidebarCutoff === true);
      if (!wasHorizontal) panel.collapsed = false;
    } else {
      delete panel.sidebarCutoff;
      panel.collapsed = false;
    }
    normalizeCollapseTargets();
    normalizeSidebarCutoff(previousEdge);
    normalizeSidebarCutoff(edge);
    if (panel.id !== 'panel-sidebar' && wasHorizontal !== isHorizontal(panel)) {
      const limits = sizeLimits(panel);
      if (isHorizontal(panel)) {
        if (wasCompact) panel.compactThickness = panel.thickness;
        else delete panel.compactThickness;
        panel.thickness = clamp(48, limits.min, limits.max);
      } else if (Number.isFinite(panel.compactThickness)) {
        panel.thickness = clamp(panel.compactThickness, limits.min, limits.max);
        delete panel.compactThickness;
      } else {
        panel.thickness = clamp(220, limits.min, limits.max);
      }
    }
    persist();
    render();
    selectPanel(panel.id);
  }

  function moveSelectedPanelWithinEdge(direction) {
    const panel = getPanel(selectedPanelId);
    if (!panel || !layout) return;
    const step = direction === 'up' ? -1 : 1;
    const siblings = layout.panels.filter((candidate) => candidate.edge === panel.edge);
    const index = siblings.indexOf(panel);
    const swap = siblings[index + step];
    if (!swap) return;
    const a = layout.panels.indexOf(panel);
    const b = layout.panels.indexOf(swap);
    if (a < 0 || b < 0) return;
    layout.panels[a] = swap;
    layout.panels[b] = panel;
    normalizeSidebarCutoff(panel.edge);
    persist();
    render();
    selectPanel(panel.id);
  }

  function addPanel(edge) {
    if (!layout || !EDGES.includes(edge)) return;
    const horizontal = HORIZONTAL_EDGES.has(edge);
    const number = layout.panels.filter((panel) => !isCorePanel(panel.id) && panel.id !== 'panel-sidebar').length + 1;
    const panel = {
      id: nextUid('panel'),
      name: 'Panel ' + number,
      edge: edge,
      thickness: horizontal ? 44 : 220,
      sidebarCutoff: edge === 'top' && layout.panels.some((candidate) =>
        candidate.edge === edge && candidate.sidebarCutoff === true),
      widgets: []
    };
    layout.panels.push(panel);
    selectedPanelId = panel.id;
    persist();
    render();
    if (ctx.toast) ctx.toast('Panel added on the ' + edge);
  }

  function addSidebarPanel() {
    if (!layout || getPanel('panel-sidebar')) return;
    let widgets = [];
    if (removedSidebarWidgets) {
      // Pull the widgets the sidebar had before deletion back out of the panel
      // they were folded into, preserving their order.
      const wanted = new Set(removedSidebarWidgets);
      layout.panels.forEach((panel) => {
        panel.widgets = panel.widgets.filter((widget) => {
          if (!wanted.has(widget.id)) return true;
          widgets.push(widget);
          return false;
        });
      });
      widgets.sort((a, b) => removedSidebarWidgets.indexOf(a.id) - removedSidebarWidgets.indexOf(b.id));
    } else {
      // After a restart there is nothing remembered; use the default sidebar
      // widgets that are not already placed elsewhere.
      const defaults = defaultLayout().panels.find((panel) => panel.id === 'panel-sidebar');
      const placed = new Set();
      layout.panels.forEach((panel) => panel.widgets.forEach((widget) => placed.add(widgetKey(widget))));
      widgets = defaults.widgets
        .filter((widget) => isMulti(widget) || !placed.has(widgetKey(widget)))
        .map((widget) => Object.assign({}, widget));
    }
    const width = ctx && ctx.getSidebarWidth ? Number(ctx.getSidebarWidth()) : 240;
    layout.panels.push({
      id: 'panel-sidebar',
      edge: 'left',
      thickness: clamp(Number.isFinite(width) ? Math.round(width) : 240, PANEL_SIZE_MIN, PANEL_SIZE_MAX_VERTICAL),
      widgets: widgets
    });
    removedSidebarWidgets = null;
    selectedPanelId = 'panel-sidebar';
    persist();
    render();
    selectPanel('panel-sidebar');
    if (ctx.toast) ctx.toast('Left panel added');
  }

  function deleteSelectedPanel() {
    const panel = getPanel(selectedPanelId);
    if (!panel || panel.id === 'panel-top') return;
    if (panel.id === 'panel-sidebar') removedSidebarWidgets = panel.widgets.map((widget) => widget.id);
    const fallback = layout.panels.find((candidate) => candidate.id !== panel.id && candidate.edge === panel.edge) ||
      layout.panels.find((candidate) => candidate.id !== panel.id && isHorizontal(candidate) === isHorizontal(panel)) ||
      layout.panels[0];
    if (fallback && fallback.id !== panel.id) {
      panel.widgets.forEach((widget) => {
        if (!isMulti(widget) && fallback.widgets.some((existing) => widgetKey(existing) === widgetKey(widget))) return;
        fallback.widgets.push(widget);
      });
    }
    layout.panels = layout.panels.filter((candidate) => candidate.id !== panel.id);
    normalizeSidebarCutoff(panel.edge);
    normalizeCollapseTargets();
    selectedPanelId = fallback ? fallback.id : 'panel-top';
    persist();
    render();
    if (ctx.toast) ctx.toast(panelDisplayName(panel) + ' removed');
  }

  function resetLayout() {
    layout = sanitizeLayout(defaultLayout());
    removedSidebarWidgets = null;
    selectedPanelId = 'panel-top';
    persist();
    render();
    if (ctx.toast) ctx.toast('Panel layout restored to defaults');
  }

  // ---------------------------------------------------------------------------
  // Editor UI
  // ---------------------------------------------------------------------------
  function editorMarkup() {
    const edgeButtons = EDGES.map((edge) => (
      '<button type="button" class="panel-edge-button" data-panel-edge="' + edge + '" title="' +
      esc('Move panel to the ' + edge) + '" aria-label="' + esc('Move panel to the ' + edge) + '">' +
      EDGE_ICONS[edge] + '</button>'
    )).join('');

    const addPanelButtons = EDGES.map((edge) => (
      '<button type="button" class="panel-add-option" data-add-edge="' + edge + '" role="menuitem">' +
      '<span class="panel-add-option-icon">' + EDGE_ICONS[edge] + '</span>' +
      '<span class="panel-add-option-title">' + edge.charAt(0).toUpperCase() + edge.slice(1) + '</span>' +
      '</button>'
    )).join('') +
      '<button type="button" class="panel-add-option" id="panel-add-sidebar-option" data-add-sidebar role="menuitem">' +
      '<span class="panel-add-option-icon">' + ICONS.sidebar + '</span>' +
      '<span class="panel-add-option-title">Restore left panel</span>' +
      '</button>';

    return '' +
      '<div class="panel-editor-bar" role="toolbar" aria-label="Panel layout editor">' +
        '<div class="panel-editor-heading">' +
          '<div class="panel-editor-heading-text">' +
            '<div class="panel-editor-title">Panel Layout</div>' +
          '</div>' +
        '</div>' +
        '<div class="panel-editor-divider" aria-hidden="true"></div>' +
        '<div class="panel-edge-switch" id="panel-edge-switch" role="group" aria-label="Move selected panel">' +
          edgeButtons +
        '</div>' +
        '<div class="panel-order-switch" id="panel-order-switch" role="group" aria-label="Reorder selected panel">' +
          '<button type="button" class="panel-edge-button" data-panel-order="up" title="Move panel above" aria-label="Move panel above">' + ICONS.chevronUp + '</button>' +
          '<button type="button" class="panel-edge-button" data-panel-order="down" title="Move panel below" aria-label="Move panel below">' + ICONS.chevronDown + '</button>' +
        '</div>' +
        '<div class="panel-editor-divider" aria-hidden="true"></div>' +
        '<div class="panel-size-control" id="panel-size-control" title="' +
          esc(tOr('panel_size_tip', 'Scale the selected panel')) + '">' +
          '<span class="panel-size-label">' + esc(tOr('panel_size', 'Size')) + '</span>' +
          '<div class="panel-size-stepper">' +
            '<button type="button" class="panel-size-step" id="btn-panel-size-decrease" title="' +
              esc(tOr('panel_size_decrease', 'Decrease panel size')) + '" aria-label="' +
              esc(tOr('panel_size_decrease', 'Decrease panel size')) + '">\u2212</button>' +
            '<span class="panel-size-value" id="panel-size-value"></span>' +
            '<span class="panel-size-unit" aria-hidden="true">px</span>' +
            '<button type="button" class="panel-size-step" id="btn-panel-size-increase" title="' +
              esc(tOr('panel_size_increase', 'Increase panel size')) + '" aria-label="' +
              esc(tOr('panel_size_increase', 'Increase panel size')) + '">+</button>' +
          '</div>' +
          '<input type="range" class="panel-size-range" id="panel-size-range" min="24" max="320" step="1" aria-label="' +
            esc(tOr('panel_size', 'Panel size')) + '">' +
        '</div>' +
        '<button type="button" class="panel-editor-btn panel-editor-btn--icon" id="btn-panel-config" title="' +
          esc(tOr('panel_settings', 'Panel settings')) + '" aria-label="' +
          esc(tOr('panel_settings', 'Panel settings')) + '" aria-haspopup="dialog" aria-expanded="false">' +
          '<span class="panel-editor-btn-icon">' + ICONS.sliders + '</span>' +
        '</button>' +
        '<div class="panel-editor-divider" aria-hidden="true"></div>' +
        '<button type="button" class="panel-editor-btn" id="btn-panel-add-widget" title="Add widget" aria-label="Add widget">' +
          '<span class="panel-editor-btn-icon">' + ICONS.plus + '</span><span>Widgets</span>' +
        '</button>' +
        '<button type="button" class="panel-editor-btn" id="btn-panel-add-panel" title="Add panel" aria-label="Add panel">' +
          '<span class="panel-editor-btn-icon">' + ICONS.panel + '</span><span>Panel</span>' +
        '</button>' +
        '<button type="button" class="panel-editor-btn panel-editor-btn--danger" id="btn-panel-delete" title="Remove selected panel" aria-label="Remove selected panel">' +
          '<span class="panel-editor-btn-icon">' + ICONS.trash + '</span>' +
        '</button>' +
        '<div class="panel-editor-divider" aria-hidden="true"></div>' +
        '<button type="button" class="panel-editor-btn panel-editor-btn--ghost" id="btn-customizer-restore-defaults" title="Reset panel layout" aria-label="Reset panel layout">Reset</button>' +
        '<button type="button" class="panel-editor-btn panel-editor-btn--primary" id="btn-customizer-done" title="Done editing" aria-label="Done editing">Done</button>' +
      '</div>' +
      '<div class="panel-add-menu hidden" id="panel-add-panel-menu" role="menu" aria-label="Add a panel">' +
        '<div class="panel-add-menu-grid">' + addPanelButtons + '</div>' +
      '</div>' +
      '<div class="panel-widget-config panel-config hidden" id="panel-config" role="dialog" aria-label="' +
        esc(tOr('panel_settings', 'Panel settings')) + '">' +
        '<div class="panel-widget-config-header">' +
          '<span class="panel-widget-config-title"></span>' +
          '<button type="button" class="panel-widget-config-close" data-panel-config-close title="' +
            esc(tOr('close', 'Close')) + '" aria-label="' + esc(tOr('close', 'Close')) + '">' + ICONS.close + '</button>' +
        '</div>' +
        '<div class="panel-widget-config-body"></div>' +
      '</div>' +
      '<aside class="panel-sheet hidden" id="panel-widget-sheet" aria-label="Widgets">' +
        '<header class="panel-sheet-header">' +
          '<div class="panel-sheet-title">Widgets</div>' +
          '<button type="button" class="panel-sheet-close" id="btn-panel-widget-sheet-close" aria-label="Close widgets">' + ICONS.close + '</button>' +
        '</header>' +
        '<div class="panel-sheet-search">' +
          '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>' +
          '<input type="text" id="panel-widget-search" placeholder="Search widgets…" autocomplete="off">' +
        '</div>' +
        '<div class="panel-palette-groups" id="customizer-palette-grid"></div>' +
      '</aside>';
  }

  function ensureEditor() {
    const workspace = document.getElementById('toolbar-customizer-workspace');
    if (!workspace) return null;
    if (!editorBuilt) {
      workspace.innerHTML = editorMarkup();
      editorBuilt = true;
      bindEditorEvents(workspace);
    }
    return workspace;
  }

  function bindEditorEvents(workspace) {
    const done = workspace.querySelector('#btn-customizer-done');
    if (done) done.addEventListener('click', () => { if (ctx.stopEditing) ctx.stopEditing(true); });
    const reset = workspace.querySelector('#btn-customizer-restore-defaults');
    if (reset) reset.addEventListener('click', () => resetLayout());

    const addWidget = workspace.querySelector('#btn-panel-add-widget');
    if (addWidget) addWidget.addEventListener('click', () => openWidgetSheet(true));
    const closeSheet = workspace.querySelector('#btn-panel-widget-sheet-close');
    if (closeSheet) closeSheet.addEventListener('click', () => openWidgetSheet(false));

    const addPanelBtn = workspace.querySelector('#btn-panel-add-panel');
    const addMenu = workspace.querySelector('#panel-add-panel-menu');
    if (addPanelBtn && addMenu) {
      addPanelBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        addMenu.classList.toggle('hidden');
      });
      addMenu.addEventListener('click', (event) => {
        if (event.target.closest('[data-add-sidebar]')) {
          addMenu.classList.add('hidden');
          addSidebarPanel();
          return;
        }
        const option = event.target.closest('[data-add-edge]');
        if (!option) return;
        addMenu.classList.add('hidden');
        addPanel(option.dataset.addEdge);
      });
    }

    const deleteBtn = workspace.querySelector('#btn-panel-delete');
    if (deleteBtn) deleteBtn.addEventListener('click', () => deleteSelectedPanel());

    const panelSettingsBtn = workspace.querySelector('#btn-panel-config');
    if (panelSettingsBtn) {
      panelSettingsBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        const config = document.getElementById('panel-config');
        if (config && !config.classList.contains('hidden')) closePanelConfig();
        else openPanelConfig();
      });
    }

    const panelConfig = workspace.querySelector('#panel-config');
    if (panelConfig) {
      panelConfig.addEventListener('mousedown', (event) => event.stopPropagation());
      panelConfig.addEventListener('click', (event) => {
        event.stopPropagation();
        if (event.target.closest('[data-panel-config-close]')) closePanelConfig();
      });
      panelConfig.addEventListener('change', (event) => {
        if (event.target.id === 'panel-config-border') {
          setPanelBorder(!!event.target.checked);
        } else if (event.target.id === 'panel-config-sidebar-cutoff') {
          setSidebarCutoff(!!event.target.checked);
        } else if (event.target.id === 'panel-config-auto-hide') {
          setPanelAutoHide(!!event.target.checked);
        }
      });
    }

    const edgeSwitch = workspace.querySelector('#panel-edge-switch');
    if (edgeSwitch) {
      edgeSwitch.addEventListener('click', (event) => {
        const button = event.target.closest('[data-panel-edge]');
        if (!button || button.disabled) return;
        moveSelectedPanel(button.dataset.panelEdge);
      });
    }

    const orderSwitch = workspace.querySelector('#panel-order-switch');
    if (orderSwitch) {
      orderSwitch.addEventListener('click', (event) => {
        const button = event.target.closest('[data-panel-order]');
        if (!button || button.disabled) return;
        moveSelectedPanelWithinEdge(button.dataset.panelOrder);
      });
    }

    const sizeRange = workspace.querySelector('#panel-size-range');
    if (sizeRange) {
      sizeRange.addEventListener('input', () => applySelectedPanelSize(sizeRange.value));
      sizeRange.addEventListener('change', () => {
        persist();
        updateEditorUI();
      });
    }

    const sizeDecrease = workspace.querySelector('#btn-panel-size-decrease');
    if (sizeDecrease) sizeDecrease.addEventListener('click', () => stepSelectedPanelSize(-1));
    const sizeIncrease = workspace.querySelector('#btn-panel-size-increase');
    if (sizeIncrease) sizeIncrease.addEventListener('click', () => stepSelectedPanelSize(1));

    const search = workspace.querySelector('#panel-widget-search');
    if (search) {
      search.addEventListener('input', () => {
        paletteSearch = search.value || '';
        renderPalette();
      });
    }

    const grid = workspace.querySelector('#customizer-palette-grid');
    if (grid) {
      grid.addEventListener('click', (event) => {
        const card = event.target.closest('[data-catalog-id]');
        if (!card) return;
        // A placed widget is moved by dragging its card; clicking it only
        // selects the panel that currently owns it, never adds a duplicate.
        if (card.dataset.placedWidget && card.dataset.placedPanel) {
          selectPanel(card.dataset.placedPanel);
          return;
        }
        const entry = getCatalog().find((candidate) => candidate.id === card.dataset.catalogId);
        if (!entry) return;
        const target = getPanel(selectedPanelId) || layout.panels[0];
        // A custom link opens its settings card inside this click. Keep the
        // document-level outside-click handler from closing it immediately.
        if (entry.customLink) event.stopPropagation();
        // Click-to-add appends to the panel's action row, which makes a new
        // Flexible Space disappear below the tabs or behind the window
        // controls. Put it at the start of the panel instead; dragging still
        // supports a precise position. Without tabs, a leading spacer would
        // turn every widget after it into the bottom action row, so keep the
        // existing append behaviour there.
        const hasTabs = target.widgets.some((widget) => widget.type === 'tabs');
        const index = entry.type === 'spacer' && (isHorizontal(target) || hasTabs)
          ? 0
          : target.widgets.length;
        addWidgetFromCatalog(entry, target.id, index);
      });
      grid.addEventListener('dragstart', (event) => {
        const card = event.target.closest('[data-catalog-id]');
        if (!card) return;
        const entry = getCatalog().find((candidate) => candidate.id === card.dataset.catalogId);
        if (!entry) return;
        if (card.dataset.placedWidget && card.dataset.placedPanel) {
          // A widget that is already placed is dragged as the widget itself so
          // the drop moves it instead of creating a duplicate.
          dragPayload = {
            kind: 'widget',
            panelId: card.dataset.placedPanel,
            widgetId: card.dataset.placedWidget
          };
          card.classList.add('is-dragging');
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', 'napture-panel-widget:' + card.dataset.placedWidget);
          }
          return;
        }
        hideWidgetTooltip();
        closeWidgetConfig();
        dragPayload = { kind: 'palette', entry: entry };
        card.classList.add('is-dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'copy';
          event.dataTransfer.setData('text/plain', 'napture-panel-palette:' + entry.id);
        }
      });
      grid.addEventListener('dragend', () => {
        document.querySelectorAll('.panel-palette-card.is-dragging').forEach((card) => card.classList.remove('is-dragging'));
        dragPayload = null;
        clearDropIndicators();
      });
    }

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      const panelConfig = document.getElementById('panel-config');
      if (panelConfig && !panelConfig.classList.contains('hidden')) {
        event.stopPropagation();
        closePanelConfig();
        return;
      }
      const widgetConfig = document.getElementById('panel-widget-config');
      if (widgetConfig && !widgetConfig.classList.contains('hidden')) {
        event.stopPropagation();
        closeWidgetConfig();
        return;
      }
      if (!editing) return;
      if (addMenu && !addMenu.classList.contains('hidden')) {
        addMenu.classList.add('hidden');
        return;
      }
      const sheet = document.getElementById('panel-widget-sheet');
      if (sheet && !sheet.classList.contains('hidden')) {
        openWidgetSheet(false);
        return;
      }
      // Escape leaves layout editing once no popover is open.
      if (ctx.stopEditing) ctx.stopEditing(true);
    }, true);

    document.addEventListener('click', (event) => {
      if (!editing) return;
      const inPanelConfig = event.target.closest &&
        (event.target.closest('#panel-config') || event.target.closest('#btn-panel-config'));
      if (!inPanelConfig) closePanelConfig();
      if (!widgetConfigTarget) return;
      if (event.target.closest && (event.target.closest('#panel-widget-config') || event.target.closest('#panel-widget-tooltip'))) return;
      closeWidgetConfig();
    });

    document.addEventListener('mousedown', (event) => {
      const inPanelConfig = event.target.closest &&
        (event.target.closest('#panel-config') || event.target.closest('#btn-panel-config'));
      if (!inPanelConfig) closePanelConfig();
      if (!widgetConfigTarget) return;
      if (event.target.closest && (event.target.closest('#panel-widget-config') || event.target.closest('#panel-widget-tooltip'))) return;
      closeWidgetConfig();
    });

    window.addEventListener('resize', () => {
      hideWidgetTooltip();
      positionWidgetConfig();
      positionPanelConfig();
    });
    window.addEventListener('scroll', () => {
      hideWidgetTooltip();
      closeWidgetConfig();
    }, true);

    document.addEventListener('contextmenu', (event) => {
      if (!editing) return;
      // Editor popovers keep their normal menus; chrome underneath does not.
      if (event.target.closest('#toolbar-customizer-workspace')) return;
      event.preventDefault();
    }, true);
  }

  function openWidgetSheet(open) {
    const sheet = document.getElementById('panel-widget-sheet');
    if (!sheet) return;
    const shouldOpen = open === undefined ? sheet.classList.contains('hidden') : !!open;
    sheet.classList.toggle('hidden', !shouldOpen);
    document.body.classList.toggle('panel-sheet-open', shouldOpen);
    if (shouldOpen) {
      syncEditorOffsets();
      renderPalette();
      const search = document.getElementById('panel-widget-search');
      if (search) setTimeout(() => { try { search.focus(); } catch (e) {} }, 30);
    }
  }

  function getCatalog() {
    // Every installed extension lives in the single Extensions widget, so the
    // palette does not offer one card per extension.
    return BASE_CATALOG.slice();
  }

  function placedWidgetForEntry(entry) {
    if (!layout || !entry) return null;
    for (const panel of layout.panels) {
      const widget = panel.widgets.find((candidate) => {
        if (entry.type === 'extension') return candidate.type === 'extension' && (candidate.extensionId === entry.extensionId || candidate.id === entry.id);
        return widgetKey(candidate) === entry.id;
      });
      if (widget) return { panel: panel, widget: widget };
    }
    return null;
  }

  function placedPanelForEntry(entry) {
    const placed = placedWidgetForEntry(entry);
    return placed ? placed.panel : null;
  }

  function renderPalette() {
    const grid = document.getElementById('customizer-palette-grid');
    if (!grid) return;
    const search = paletteSearch.toLowerCase().trim();
    const catalog = getCatalog();
    const groups = new Map();
    catalog.forEach((entry) => {
      const haystack = (entry.name + ' ' + entry.desc + ' ' + entry.group).toLowerCase();
      if (search && !haystack.includes(search)) return;
      if (!groups.has(entry.group)) groups.set(entry.group, []);
      groups.get(entry.group).push(entry);
    });

    let html = '';
    groups.forEach((entries, group) => {
      html += '<div class="panel-palette-group"><div class="panel-palette-group-title">' + esc(group) + '</div><div class="panel-palette-grid">';
      entries.forEach((entry) => {
        const placed = placedWidgetForEntry(entry);
        const isPlaced = !!placed && !entry.multi;
        const title = isPlaced
          ? entry.name + ' is on ' + panelDisplayName(placed.panel) + '. Drag it to another panel to move it.'
          : entry.desc;
        const moveLabel = isPlaced
          ? ' aria-label="' + esc(entry.name + ', currently on ' + panelDisplayName(placed.panel) + '. Drag to move to another panel.') + '"'
          : '';
        html += '<button type="button" class="panel-palette-card' + (isPlaced ? ' is-placed' : '') + '" data-catalog-id="' + esc(entry.id) + '"' +
          ' draggable="true"' + moveLabel +
          ' title="' + esc(title) + '"' +
          (isPlaced ? ' data-placed-panel="' + esc(placed.panel.id) + '" data-placed-widget="' + esc(placed.widget.id) + '"' : '') + '>' +
          '<span class="panel-palette-icon">' + entry.icon + '</span>' +
          '<span class="panel-palette-name">' + esc(entry.name) + '</span>' +
          (isPlaced ? '<span class="panel-palette-badge">' + esc(placed.panel.id === 'panel-top' ? 'Top' : panelDisplayName(placed.panel)) + '</span>' : '') +
          '</button>';
      });
      html += '</div></div>';
    });

    if (!html) html = '<div class="panel-palette-empty">No widgets match “' + esc(paletteSearch) + '”.</div>';
    grid.innerHTML = html;
  }

  function syncEditorOffsets() {
    const workspace = document.getElementById('toolbar-customizer-workspace');
    if (!workspace) return;
    const topDock = document.getElementById('panel-dock-top');
    const bottomDock = document.getElementById('panel-dock-bottom');
    const leftDock = document.getElementById('panel-dock-left');
    const rightDock = document.getElementById('panel-dock-right');
    const selected = getPanel(selectedPanelId);
    // A bottom panel's label hangs above its edge; give that chip room under
    // the floating editor bar instead of letting the two overlap.
    const labelClearance = selected && selected.edge === 'bottom' ? 24 : 0;
    const topOffset = topDock ? Math.max(0, Math.round(topDock.getBoundingClientRect().height)) : 0;
    const bottomOffset = (bottomDock ? Math.max(0, Math.round(bottomDock.getBoundingClientRect().height)) : 0) + labelClearance;
    const leftOffset = leftDock ? Math.max(0, Math.round(leftDock.getBoundingClientRect().width)) : 0;
    const rightOffset = rightDock ? Math.max(0, Math.round(rightDock.getBoundingClientRect().width)) : 0;
    workspace.style.setProperty('--panel-editor-top-offset', topOffset + 'px');
    workspace.style.setProperty('--panel-editor-bottom-offset', bottomOffset + 'px');
    workspace.style.setProperty('--panel-editor-left-offset', leftOffset + 'px');
    workspace.style.setProperty('--panel-editor-right-offset', rightOffset + 'px');
  }

  function updateEditorUI() {
    if (!editorBuilt) return;
    syncEditorOffsets();
    const panel = getPanel(selectedPanelId) || (layout && layout.panels[0]);
    if (panel && selectedPanelId !== panel.id) selectedPanelId = panel.id;

    const orderSwitch = document.getElementById('panel-order-switch');
    if (orderSwitch) {
      const horizontal = panel ? isHorizontal(panel) : true;
      const siblings = panel && layout ? layout.panels.filter((candidate) => candidate.edge === panel.edge) : [];
      const index = panel ? siblings.indexOf(panel) : -1;
      const up = orderSwitch.querySelector('[data-panel-order="up"]');
      const down = orderSwitch.querySelector('[data-panel-order="down"]');
      const upTitle = horizontal ? 'Move panel above' : 'Move panel left';
      const downTitle = horizontal ? 'Move panel below' : 'Move panel right';
      if (up) {
        up.disabled = index <= 0;
        up.innerHTML = horizontal ? ICONS.chevronUp : ICONS.chevronLeft;
        up.title = upTitle;
        up.setAttribute('aria-label', upTitle);
      }
      if (down) {
        down.disabled = index < 0 || index >= siblings.length - 1;
        down.innerHTML = horizontal ? ICONS.chevronDown : ICONS.chevronRight;
        down.title = downTitle;
        down.setAttribute('aria-label', downTitle);
      }
    }

    syncPanelSizeControl(panel);

    // Keep the panel popover in step with the selection and with edits made
    // from the size slider or the edge buttons.
    const panelConfig = document.getElementById('panel-config');
    if (panel && panelConfig && !panelConfig.classList.contains('hidden')) {
      renderPanelConfig(panel);
      positionPanelConfig();
    }

    document.querySelectorAll('#panel-edge-switch [data-panel-edge]').forEach((button) => {
      const edge = button.dataset.panelEdge;
      let allowed = true;
      if (panel && panel.id === 'panel-top') allowed = edge === 'top';
      if (panel && panel.id === 'panel-sidebar') allowed = !HORIZONTAL_EDGES.has(edge);
      button.disabled = !allowed || !panel;
      button.classList.toggle('is-active', !!panel && panel.edge === edge);
      if (!allowed) {
        button.title = panel.id === 'panel-top'
          ? 'The top bar stays on the top edge. Add a new panel for another edge.'
          : 'This panel can dock to the left or right edge. Add a new panel for a top or bottom edge.';
      } else {
        button.title = 'Move panel to the ' + edge;
      }
    });

    const deleteBtn = document.getElementById('btn-panel-delete');
    if (deleteBtn) {
      const canDelete = !!panel && panel.id !== 'panel-top';
      deleteBtn.classList.toggle('is-hidden', !canDelete);
      deleteBtn.disabled = !canDelete;
      if (canDelete) {
        const label = panel.id === 'panel-sidebar'
          ? 'Remove ' + panelDisplayName(panel).toLowerCase()
          : 'Remove selected panel';
        deleteBtn.title = label;
        deleteBtn.setAttribute('aria-label', label);
      }
    }

    // Adding a sidebar only makes sense when it is not already docked.
    const addSidebarOption = document.getElementById('panel-add-sidebar-option');
    if (addSidebarOption) addSidebarOption.classList.toggle('hidden', !!getPanel('panel-sidebar'));

    if (panel) {
      panelEls.forEach((el, id) => {
        el.classList.toggle('panel-selected', editing && id === panel.id);
      });
    }
    if (editing) {
      renderPalette();
    }
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------
  function setEditing(value) {
    editing = !!value;
    resetAutoHideRuntime(true);
    const workspace = ensureEditor();
    if (editing) {
      if (!selectedPanelId || !getPanel(selectedPanelId)) selectedPanelId = 'panel-top';
      document.body.classList.add('panel-edit-mode');
      if (workspace) workspace.classList.remove('hidden');
    } else {
      document.body.classList.remove('panel-edit-mode');
      document.body.classList.remove('panel-sheet-open');
      hideWidgetTooltip();
      closeWidgetConfig();
      closePanelConfig();
      openWidgetSheet(false);
      const addMenu = document.getElementById('panel-add-panel-menu');
      if (addMenu) addMenu.classList.add('hidden');
      if (workspace) workspace.classList.add('hidden');
    }
    render();
  }

  function init(context) {
    if (initialized) return api;
    ctx = context || {};
    if (typeof document === 'undefined' || !document.getElementById('app')) return api;
    initialized = true;
    ensureDocks();
    collectSources();
    stripLegacyChrome();
    layout = loadLayout();
    applyWidgetConfigFromLayout(layout);
    ensureEditor();
    bindAutoHideGlobalEvents();
    render();
    observeSidebarCollapse();
    observeSidebarSize();
    return api;
  }

  function renderEditor() {
    if (!ensureEditor()) return;
    if (editing) updateEditorUI();
  }

  function destroy() {
    initialized = false;
    editing = false;
    closeActiveWidgetMenu();
    if (activeCardsObserver) {
      activeCardsObserver.disconnect();
      activeCardsObserver = null;
    }
    if (activeArtworkObserver) {
      activeArtworkObserver.disconnect();
      activeArtworkObserver = null;
    }
    if (sidebarStateObserver) {
      sidebarStateObserver.disconnect();
      sidebarStateObserver = null;
    }
    if (sidebarResizeObserver) {
      sidebarResizeObserver.disconnect();
      sidebarResizeObserver = null;
    }
    if (panelActionsObserver) {
      panelActionsObserver.disconnect();
      panelActionsObserver = null;
    }
    if (panelSizeSyncFrame && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(panelSizeSyncFrame);
      panelSizeSyncFrame = null;
    }
    hideWidgetTooltip();
    // Teardown must not re-render; the blank draft is sanitized away on the
    // next load anyway. Discarding it here would persist and repaint.
    pendingLinkDraft = null;
    closeWidgetConfig();
    closePanelConfig();
    teardownAutoHide();
    if (sidebarSizeObserver) {
      sidebarSizeObserver.disconnect();
      sidebarSizeObserver = null;
    }
    sidebarBottomRows = [];
    sidebarBottomOrder = [];
    removedSidebarWidgets = null;
    lastSidebarCollapsed = null;
    activeOrder = [];
    activeVisibleKeys = new Set();
    activeCardsElement = null;
    activeCardsHome = null;
    panelEls.clear();
    sources.clear();
    dynamicNodes.clear();
  }

  const api = {
    init: init,
    render: render,
    renderEditor: renderEditor,
    enterEditMode: function () { setEditing(true); },
    exitEditMode: function () { setEditing(false); },
    syncFromSettings: syncFromSettings,
    syncSizes: function () {
      if (!layout) return;
      layout.panels.forEach((panel) => applyPanelSize(getPanelElement(panel), panel));
      updateSidebarCutoff();
      if (ctx && ctx.syncViewSize) ctx.syncViewSize();
    },
    reset: resetLayout,
    removeWidgetById: function (widgetId) {
      const panel = findPanelOfWidget(widgetId);
      if (panel) removeWidget(panel.id, widgetId);
    },
    isRequiredWidget: function (widgetId) {
      if (!layout) return false;
      for (const panel of layout.panels) {
        const item = panel.widgets.find((widget) => widget.id === widgetId);
        if (item) return isRequired(item);
      }
      return false;
    },
    getWidgetInfo: function (widgetId) {
      const panel = findPanelOfWidget(widgetId);
      if (!panel) return null;
      const item = panel.widgets.find((widget) => widget.id === widgetId);
      return item ? {
        panelId: panel.id,
        panelName: panelDisplayName(panel),
        item: item,
        name: widgetLabel(item)
      } : null;
    },
    getLayout: function () { return layout; },
    getSerializedLayout: serialize,
    setEditing: setEditing,
    syncSideLinks: syncSideLinks,
    togglePanelCollapsed: togglePanelCollapsed,
    isPanelCollapsed: function (panelId) {
      return isPanelTargetCollapsed(getPanel(panelId));
    },
    destroy: destroy,
    isEditing: function () { return editing; }
  };

  return api;
});
