// Page-actions menu model.
//
// The three-dot menu in the link bar is built here instead of in the renderer
// so its structure can be tested without a DOM. The module returns the same
// nested item shape the native context-menu overlay already understands:
// `{ label, action, payload, submenu, enabled, accelerator, icon }`.
//
// Loads as CommonJS in Node and as a browser script
// (`window.NapturePageActions`).

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.NapturePageActions = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const ICONS = {
    palette: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"></circle><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"></circle><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"></circle><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"></circle><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125 0-.94.755-1.698 1.687-1.698h1.75c3.314 0 6-2.686 6-6 0-4.42-4.03-8-10-8z"></path></svg>',
    sparkles: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"></path></svg>',
    eyedropper: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="m2 22 1-1h3l9-9"></path><path d="M3 21v-3l9-9"></path><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"></path></svg>',
    inspect: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>',
    container: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M3 9h18"></path><path d="M9 21V9"></path></svg>'
  };

  const DEFAULT_CONTAINER_ID = 'none';

  /** Extract the lower-case hostname from an http(s) URL, or ''. */
  function hostFromUrl(url) {
    if (!url) return '';
    try {
      const parsed = new URL(String(url));
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      return String(parsed.hostname || '').toLowerCase().replace(/\.+$/, '');
    } catch (e) {
      return '';
    }
  }

  function normalizeContainerId(value) {
    const id = String(value == null ? '' : value).trim();
    return id && id !== DEFAULT_CONTAINER_ID && /^[a-zA-Z0-9_-]{1,64}$/.test(id)
      ? id
      : DEFAULT_CONTAINER_ID;
  }

  function buildContainerSubmenu(containers, currentContainerId) {
    const current = normalizeContainerId(currentContainerId);
    const choices = (Array.isArray(containers) ? containers : [])
      .filter((container) => container && container.id)
      .map((container) => {
        const id = normalizeContainerId(container.id);
        return {
          label: container.name || (id === DEFAULT_CONTAINER_ID ? 'No Container' : id),
          action: 'page-actions-move-container',
          payload: { containerId: id },
          accelerator: id === current ? 'Current' : '',
          icon: id === DEFAULT_CONTAINER_ID
            ? '<span class="container-swatch is-none"></span>'
            : `<span class="container-swatch" style="background:${String(container.color || 'transparent').replace(/"/g, '&quot;')}"></span>`
        };
      });

    if (choices.length === 0) {
      choices.push({ label: 'No Container', action: 'page-actions-move-container', payload: { containerId: DEFAULT_CONTAINER_ID } });
    }
    return choices;
  }

  /**
   * Build the page-actions menu.
   *
   * @param {object} context
   * @param {string} context.url Active tab URL.
   * @param {boolean} context.dynamicBackground Master Dynamic Background setting.
   * @param {object|null} context.savedRule Rule matching the active URL, if any.
   * @param {Array} context.containers Container list.
   * @param {string} context.currentContainerId Active tab container.
   */
  function buildPageActionsMenu(context) {
    const ctx = context || {};
    const url = typeof ctx.url === 'string' ? ctx.url : '';
    const host = hostFromUrl(url);
    const dynamicEnabled = ctx.dynamicBackground !== false;
    const savedRule = ctx.savedRule && typeof ctx.savedRule === 'object' && ctx.savedRule.color
      ? ctx.savedRule
      : null;
    const domainLabel = host || 'this page';
    const pickLabel = `Pick a color for ${domainLabel}…`;

    const pageColorItems = [
      { label: pickLabel, action: 'page-actions-pick-color', icon: ICONS.eyedropper }
    ];
    if (savedRule) {
      pageColorItems.push({
        label: `Remove saved color (${savedRule.color})`,
        action: 'page-actions-clear-color',
        payload: { ruleId: savedRule.id || '' }
      });
    }
    pageColorItems.push({ type: 'separator' });
    pageColorItems.push({ label: 'Manage Page Colors…', action: 'page-actions-manage-colors' });

    const dynamicItems = [
      {
        label: dynamicEnabled ? 'Turn off Dynamic Background' : 'Turn on Dynamic Background',
        action: 'page-actions-toggle-dynamic',
        icon: ICONS.sparkles
      },
      { type: 'separator' },
      { label: pickLabel, action: 'page-actions-pick-color', icon: ICONS.eyedropper }
    ];
    if (savedRule) {
      dynamicItems.push({
        label: 'Use automatic color',
        action: 'page-actions-clear-color',
        payload: { ruleId: savedRule.id || '' }
      });
    }
    dynamicItems.push({ type: 'separator' });
    dynamicItems.push({ label: 'Manage Page Colors…', action: 'page-actions-manage-colors' });

    const items = [
      {
        label: 'Page Colors',
        icon: ICONS.palette,
        submenu: pageColorItems
      },
      {
        label: 'Dynamic Background',
        icon: ICONS.sparkles,
        accelerator: dynamicEnabled ? 'On' : 'Off',
        submenu: dynamicItems
      },
      { type: 'separator' },
      {
        label: 'Inspect Element',
        action: 'page-actions-inspect',
        accelerator: 'Ctrl+Shift+I',
        icon: ICONS.inspect
      }
    ];

    const containers = buildContainerSubmenu(ctx.containers, ctx.currentContainerId);
    items.push({
      label: 'Move to Container',
      icon: ICONS.container,
      submenu: containers.concat([
        { type: 'separator' },
        { label: 'Manage Containers…', action: 'page-actions-manage-containers' }
      ])
    });

    items.push({ type: 'separator' });
    items.push({ label: 'Mute / Unmute Tab', action: 'page-actions-mute' });
    items.push({ label: 'Copy Page Address', action: 'page-actions-copy-url' });
    items.push({ label: 'Reload Page', action: 'page-actions-reload' });
    items.push({ label: 'Zoom In', action: 'page-actions-zoom-in' });
    items.push({ label: 'Zoom Out', action: 'page-actions-zoom-out' });
    items.push({ label: 'Reset Zoom', action: 'page-actions-zoom-reset' });
    items.push({ type: 'separator' });
    items.push({ label: 'View Page Source', action: 'page-actions-view-source' });
    items.push({ label: 'Save Page As…', action: 'page-actions-save-as' });

    return items;
  }

  return {
    ICONS,
    hostFromUrl,
    normalizeContainerId,
    buildPageActionsMenu
  };
});
