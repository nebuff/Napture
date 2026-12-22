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
    sparkles: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"></path></svg>',
    eyedropper: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="m2 22 1-1h3l9-9"></path><path d="M3 21v-3l9-9"></path><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"></path></svg>',
    inspect: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>',
    container: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M3 9h18"></path><path d="M9 21V9"></path></svg>',
    database: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"></ellipse><path d="M3 5v14a9 3 0 0 0 18 0V5"></path><path d="M3 12a9 3 0 0 0 18 0"></path></svg>',
    reader: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z"></path><path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z"></path></svg>',
    shield: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>',
    lock: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>',
    permissions: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 4 6v6c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V6z"></path><path d="m9 12 2 2 4-4"></path></svg>'
  };

  const DEFAULT_CONTAINER_ID = 'none';

  // Node resolves the downloader options directly; the renderer gets them from
  // media-download-options.js, which index.html loads before this file.
  let mediaDownloadOptions = null;
  if (typeof module !== 'undefined' && typeof require === 'function') {
    try {
      mediaDownloadOptions = require('./media-download-options');
    } catch (e) {
      mediaDownloadOptions = null;
    }
  }

  // Menu labels are built lazily, so they read the language the renderer set on
  // the shared i18n module instead of baking English in at load time.
  let i18n = null;
  if (typeof module !== 'undefined' && typeof require === 'function') {
    try {
      i18n = require('./i18n');
    } catch (e) {
      i18n = null;
    }
  }

  function translate(key, params) {
    const api = i18n || (typeof window !== 'undefined' ? window.NaptureI18n : null);
    if (!api) return key;
    if (typeof api.tr === 'function') return api.tr(key, params);
    return api.t(key, 'en-US', params);
  }

  function getMediaDownloadOptions() {
    if (mediaDownloadOptions) return mediaDownloadOptions;
    if (typeof window !== 'undefined' && window.NaptureMediaDownloadOptions) {
      return window.NaptureMediaDownloadOptions;
    }
    return null;
  }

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
          label: container.name || (id === DEFAULT_CONTAINER_ID ? translate('no_container') : id),
          action: 'page-actions-move-container',
          payload: { containerId: id },
          accelerator: id === current ? translate('current') : '',
          icon: id === DEFAULT_CONTAINER_ID
            ? '<span class="container-swatch is-none"></span>'
            : `<span class="container-swatch" style="background:${String(container.color || 'transparent').replace(/"/g, '&quot;')}"></span>`
        };
      });

    if (choices.length === 0) {
      choices.push({ label: translate('no_container'), action: 'page-actions-move-container', payload: { containerId: DEFAULT_CONTAINER_ID } });
    }
    return choices;
  }

  /** Human-readable connection state for the lock badge's own menu. */
  function connectionLabel(url) {
    const value = typeof url === 'string' ? url : '';
    if (value.startsWith('https://')) return translate('security_secure_https');
    if (value.startsWith('napture://')) return translate('security_system_page');
    if (value.startsWith('file://')) return translate('security_local_file');
    return translate('security_not_secure_http');
  }

  function permissionStateLabel(decision) {
    if (decision === 'allow') return translate('permission_allowed');
    if (decision === 'block') return translate('permission_blocked');
    return translate('permission_ask');
  }

  /**
   * Rows for the Permissions submenu: one row per tracked permission with the
   * current state on the right and the opposite action in its hover submenu.
   * The same rows back the badge's own menu, so both entry points stay in step.
   */
  function permissionDecisionLabel(decision) {
    if (decision === 'allow') return translate('permission_allow');
    if (decision === 'block') return translate('permission_block');
    return translate('permission_ask_again');
  }

  function buildPermissionSubmenu(permissions) {
    const list = Array.isArray(permissions) ? permissions : [];
    const rows = [];
    for (const permission of list) {
      if (!permission || !permission.name) continue;
      const current = permission.decision === 'allow' || permission.decision === 'block'
        ? permission.decision
        : 'ask';
      // Every permission always offers the same three answers: Allow remembers
      // the grant, Ask every time forgets the decision so the site prompts on
      // each visit (and that grant is temporary), and Block never lets it ask
      // again. The current answer is marked instead of being hidden.
      const actions = ['allow', 'ask', 'block'].map((decision) => ({
        label: permissionDecisionLabel(decision),
        action: 'page-actions-set-permission',
        payload: { name: permission.name, decision },
        accelerator: decision === current ? translate('current') : ''
      }));
      rows.push({
        label: permission.label || permission.name,
        accelerator: permissionStateLabel(permission.decision),
        submenu: actions
      });
    }
    return rows;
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
   * @param {boolean} context.readerModeAvailable Page has an extractable article.
   * @param {boolean} context.readerModeActive Reader view is showing for the tab.
   * @param {boolean} context.adBlockAllowlisted Ads and trackers pass through on this site.
   * @param {boolean} context.blockAiSupported AI blocking is available on this page.
   * @param {boolean} context.blockAiBlocking AI Blocker is on for this site.
   */
  function buildPageActionsMenu(context) {
    const ctx = context || {};
    const url = typeof ctx.url === 'string' ? ctx.url : '';
    const host = hostFromUrl(url);
    const dynamicEnabled = ctx.dynamicBackground !== false;
    const savedRule = ctx.savedRule && typeof ctx.savedRule === 'object' && ctx.savedRule.color
      ? ctx.savedRule
      : null;
    const domainLabel = host || translate('this_page');
    const pickLabel = translate('pick_color_for', { domain: domainLabel });

    const dynamicItems = [
      {
        label: dynamicEnabled ? translate('turn_off_dynamic_background') : translate('turn_on_dynamic_background'),
        action: 'page-actions-toggle-dynamic',
        icon: ICONS.sparkles
      },
      { type: 'separator' },
      { label: pickLabel, action: 'page-actions-pick-color', icon: ICONS.eyedropper }
    ];
    if (savedRule) {
      dynamicItems.push({
        label: translate('use_automatic_color'),
        action: 'page-actions-clear-color',
        payload: { ruleId: savedRule.id || '' }
      });
    }

    const items = [];

    // Reader Mode only appears when the main process found an article in the
    // current page; the label flips while the reader view is open.
    if (ctx.readerModeAvailable) {
      items.push({
        label: ctx.readerModeActive ? translate('exit_reader_mode') : translate('reader_mode'),
        action: 'page-actions-toggle-reader',
        icon: ICONS.reader,
        accelerator: ctx.readerModeActive ? translate('on') : ''
      });
      items.push({ type: 'separator' });
    }

    if (host) {
      const allowlisted = !!ctx.adBlockAllowlisted;
      const blockAiSupported = !!ctx.blockAiSupported;
      const blockAiBlocking = blockAiSupported && !!ctx.blockAiBlocking;
      items.push({
        label: translate('adblock_menu'),
        icon: ICONS.shield,
        accelerator: allowlisted ? translate('adblock_state_allowlisted') : translate('adblock_state_blocking'),
        submenu: [
          {
            label: translate('adblock_allow_site'),
            action: 'page-actions-toggle-adblock-allowlist',
            payload: { host },
            accelerator: allowlisted ? translate('on') : translate('off')
          },
          {
            label: translate('block_ai_menu_label'),
            action: 'page-actions-toggle-block-ai',
            payload: { host },
            enabled: blockAiSupported,
            accelerator: blockAiSupported
              ? (blockAiBlocking ? translate('on') : translate('off'))
              : translate('block_ai_unavailable')
          }
        ]
      });
      items.push({ type: 'separator' });
    }

    items.push(
      {
        label: translate('dynamic_background'),
        icon: ICONS.sparkles,
        accelerator: dynamicEnabled ? translate('on') : translate('off'),
        submenu: dynamicItems
      },
      { type: 'separator' },
      {
        label: translate('inspect_element'),
        action: 'page-actions-inspect',
        accelerator: 'Ctrl+Shift+I',
        icon: ICONS.inspect
      }
    );

    const containers = buildContainerSubmenu(ctx.containers, ctx.currentContainerId);
    items.push({
      label: translate('move_to_container'),
      icon: ICONS.container,
      submenu: containers.concat([
        { type: 'separator' },
        { label: translate('manage_containers'), action: 'page-actions-manage-containers' }
      ])
    });

    items.push({ type: 'separator' });
    items.push({ label: translate('mute_unmute_tab'), action: 'page-actions-mute' });
    items.push({ label: translate('copy_page_address'), action: 'page-actions-copy-url' });
    items.push({ label: translate('reload_page'), action: 'page-actions-reload' });
    items.push({ label: translate('zoom_in'), action: 'page-actions-zoom-in' });
    items.push({ label: translate('zoom_out'), action: 'page-actions-zoom-out' });
    items.push({ label: translate('reset_zoom'), action: 'page-actions-zoom-reset' });
    items.push({ type: 'separator' });

    // Only YouTube video pages get the downloader submenu; it lists every
    // audio/video format the yt-dlp backend supports (issue #36).
    const mediaOptions = getMediaDownloadOptions();
    const downloadMedia = mediaOptions ? mediaOptions.buildDownloadMediaMenu(url) : null;
    if (downloadMedia) {
      items.push(downloadMedia);
      items.push({ type: 'separator' });
    }

    items.push({ label: translate('view_page_source_title'), action: 'page-actions-view-source' });
    items.push({ label: translate('save_page_as'), action: 'page-actions-save-as' });

    return items;
  }

  /**
   * Build the lock-badge menu: the connection state first, then the site's
   * permissions and per-site data actions that used to live in the three-dot
   * menu. The tab's own session (and therefore its container) decides which
   * cookie jar and cache are cleared.
   *
   * @param {object} context
   * @param {string} context.url Active tab URL.
   * @param {Array} context.permissions Tracked permissions for the site.
   */
  function buildSecurityMenu(context) {
    const ctx = context || {};
    const url = typeof ctx.url === 'string' ? ctx.url : '';
    const host = hostFromUrl(url);
    const items = [{
      label: connectionLabel(url),
      icon: ICONS.lock,
      enabled: false
    }];
    if (!host) return items;

    const permissionRows = buildPermissionSubmenu(ctx.permissions);
    if (permissionRows.length > 0) {
      items.push({
        label: translate('permissions_menu'),
        icon: ICONS.permissions,
        submenu: permissionRows
      });
    }
    items.push({
      label: translate('site_data_menu'),
      icon: ICONS.database,
      submenu: [
        { label: translate('clear_site_cache'), action: 'page-actions-clear-site-cache', payload: { host } },
        { label: translate('clear_site_cookies'), action: 'page-actions-clear-site-cookies', payload: { host } }
      ]
    });
    return items;
  }

  return {
    ICONS,
    hostFromUrl,
    normalizeContainerId,
    connectionLabel,
    buildPermissionSubmenu,
    buildPermissionMenu: buildPermissionSubmenu,
    buildPageActionsMenu,
    buildSecurityMenu
  };
});
