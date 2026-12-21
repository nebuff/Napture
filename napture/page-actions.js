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
    permissions: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 4 6v6c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V6z"></path><path d="m9 12 2 2 4-4"></path></svg>',
    bookmark: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"></path></svg>',
    pen: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg>',
    camera: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>',
    share: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path><polyline points="16 6 12 2 8 6"></polyline><line x1="12" y1="2" x2="12" y2="15"></line></svg>',
    cookie: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5z"></path><circle cx="8.5" cy="8.5" r="1"></circle><circle cx="12" cy="15" r="1"></circle><circle cx="16" cy="11" r="1"></circle></svg>',
    download: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>',
    reload: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>',
    volume: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>',
    zoomIn: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line><line x1="11" y1="8" x2="11" y2="14"></line><line x1="8" y1="11" x2="14" y2="11"></line></svg>',
    zoomOut: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line><line x1="8" y1="11" x2="14" y2="11"></line></svg>',
    zoomReset: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"></polyline><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path></svg>',
    code: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>',
    save: '<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>',
    back: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>',
    palette: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a10 10 0 0 0 0 20 2.5 2.5 0 0 0 2.5-2.5c0-.7-.3-1.3-.7-1.8-.4-.5-.7-1-.8-1.7a2.5 2.5 0 0 1 2.5-2.5H17a5 5 0 0 0 5-5c0-3.9-4.5-6.5-10-6.5z"></path><circle cx="7.5" cy="10.5" r="1"></circle><circle cx="12" cy="7.5" r="1"></circle><circle cx="16.5" cy="10.5" r="1"></circle></svg>',
    link: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>',
    key: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="m21 2-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"></path></svg>',
    page: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>'
  };

  const PERMISSION_ICONS = {
    camera: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2"></rect><polygon points="16 10 22 7 22 17 16 14"></polygon></svg>',
    microphone: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line></svg>',
    location: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>',
    notifications: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.7 21a2 2 0 0 1-3.4 0"></path></svg>',
    clipboard: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path><rect x="8" y="2" width="8" height="4" rx="1"></rect></svg>',
    bluetooth: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 7 10 10-5 4V3l5 4L7 17"></path></svg>',
    'encrypted-media': '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="m10 9 5 3-5 3z"></path></svg>',
    nfc: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8.5a8 8 0 0 0 0 7"></path><path d="M9.5 6a12 12 0 0 0 0 12"></path><path d="M13 3.5a16 16 0 0 1 0 17"></path></svg>'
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

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function safeColor(value) {
    const raw = String(value || '').trim();
    return /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i.test(raw)
      ? raw
      : '';
  }

  function containerLabelFor(containers, currentContainerId) {
    const current = normalizeContainerId(currentContainerId);
    if (current === DEFAULT_CONTAINER_ID) return translate('no_container');
    const found = (Array.isArray(containers) ? containers : []).find((container) => (
      container && normalizeContainerId(container.id) === current
    ));
    return found ? (found.name || found.id) : translate('no_container');
  }

  function flattenMediaRows(item, prefix, rows) {
    if (!item) return;
    const label = prefix ? prefix + ' / ' + (item.label || '') : (item.label || '');
    if (Array.isArray(item.submenu) && item.submenu.length > 0) {
      item.submenu.forEach((child) => flattenMediaRows(child, label, rows));
      return;
    }
    if (item.action) {
      rows.push({
        key: 'media-' + rows.length,
        title: label,
        status: '',
        icon: ICONS.download,
        action: item.action,
        payload: item.payload || null
      });
    }
  }

  /**
   * Build the view model behind the three-dot site settings popup. The layout
   * is the browser-popup layout: a row of round quick actions, then titled
   * sections of round-icon rows. It carries every page action plus the
   * connection, permission and site-data controls that used to sit behind the
   * lock badge.
   */
  function buildSiteSettingsModel(context) {
    const ctx = context || {};
    const url = typeof ctx.url === 'string' ? ctx.url : '';
    const host = hostFromUrl(url);
    const domainLabel = host || translate('this_page');
    const pickLabel = translate('pick_color_for', { domain: domainLabel });
    const dynamicEnabled = ctx.dynamicBackground !== false;
    const savedRule = ctx.savedRule && typeof ctx.savedRule === 'object' && ctx.savedRule.color
      ? ctx.savedRule
      : null;
    const securityLabel = ctx.securityLabel || connectionLabel(url);
    const securityTone = ctx.securityTone || 'unknown';
    const permissions = Array.isArray(ctx.permissions) ? ctx.permissions : [];
    const containers = Array.isArray(ctx.containers) ? ctx.containers : [];
    const currentContainerId = normalizeContainerId(ctx.currentContainerId);
    const readerActive = !!ctx.readerModeActive;
    const readerAvailable = !!ctx.readerModeAvailable;

    const quickActions = [
      {
        key: 'bookmark',
        label: translate('bookmark'),
        icon: ICONS.bookmark,
        action: 'site-settings-toggle-bookmark',
        pressed: !!ctx.booked
      },
      {
        key: 'reader',
        iconKey: 'book',
        label: readerActive ? translate('exit_reader_mode') : translate('reader_mode'),
        icon: ICONS.reader,
        action: 'page-actions-toggle-reader',
        pressed: readerActive,
        disabled: !readerAvailable
      },
      {
        key: 'color',
        iconKey: 'palette',
        label: pickLabel,
        icon: ICONS.palette,
        action: 'page-actions-pick-color'
      },
      {
        key: 'share',
        iconKey: 'link',
        label: translate('copy_page_address'),
        icon: ICONS.link,
        action: 'page-actions-copy-url'
      }
    ];
    quickActions[0].iconKey = 'bookmark';

    const sections = [];

    // Security: the old lock-badge connection line, now a status row.
    sections.push({
      id: 'security',
      title: translate('site_settings_security'),
      icon: ICONS.shield,
      rows: [{
        key: 'connection',
        type: 'status',
        title: securityLabel,
        status: host || url,
        icon: ICONS.shield,
        tone: securityTone
      }]
    });

    // Permissions: one compact row per tracked permission with its decision as
    // a small pill on the right.
    if (permissions.length > 0) {
      sections.push({
        id: 'permissions',
        title: translate('permissions_menu'),
        icon: ICONS.key,
        rows: permissions
          .filter((permission) => permission && permission.name)
          .map((permission) => ({
            key: 'permission-' + permission.name,
            title: permission.label || permission.name,
            status: permissionStateLabel(permission.decision),
            pill: true,
            pillTone: permission.decision === 'block'
              ? 'blocked'
              : (permission.decision === 'allow' ? 'allowed' : 'ask'),
            icon: PERMISSION_ICONS[permission.name] || ICONS.key,
            action: 'site-settings-cycle-permission',
            payload: { name: permission.name },
            current: permission.decision === 'allow' || permission.decision === 'block' ? permission.decision : 'ask'
          }))
      });
    }

    // Cookies and trackers: the site blocker, AI blocker and per-site data.
    const adblockOn = !ctx.adblockAllowlisted;
    sections.push({
      id: 'trackers',
      title: translate('site_settings_trackers'),
      icon: ICONS.cookie,
      rows: [
        {
          key: 'adblock',
          title: translate('adblock_menu'),
          status: adblockOn ? translate('on') : translate('off'),
          toggle: adblockOn,
          icon: ICONS.shield,
          action: 'page-actions-toggle-adblock-allowlist',
          payload: { host }
        },
        {
          key: 'block-ai',
          title: translate('block_ai_menu_label'),
          status: ctx.blockAiSupported
            ? (ctx.blockAiBlocking ? translate('on') : translate('off'))
            : translate('block_ai_unavailable'),
          icon: ICONS.sparkles,
          action: 'page-actions-toggle-block-ai',
          payload: { host },
          disabled: !ctx.blockAiSupported,
          toggle: ctx.blockAiSupported ? !!ctx.blockAiBlocking : undefined,
          pill: !ctx.blockAiSupported,
          pillTone: 'ask'
        },
        {
          key: 'clear-cache',
          title: translate('clear_site_cache'),
          status: host,
          icon: ICONS.database,
          action: 'page-actions-clear-site-cache',
          payload: { host }
        },
        {
          key: 'clear-cookies',
          title: translate('clear_site_cookies'),
          status: host,
          icon: ICONS.cookie,
          action: 'page-actions-clear-site-cookies',
          payload: { host }
        }
      ]
    });

    const pageRows = [
      {
        key: 'dynamic-background',
        title: translate('dynamic_background'),
        status: (dynamicEnabled ? translate('on') : translate('off')) +
          (savedRule ? ' · ' + translate('site_settings_custom_color') : ''),
        toggle: dynamicEnabled,
        icon: ICONS.sparkles,
        action: 'page-actions-toggle-dynamic'
      },
      {
        key: 'container',
        title: translate('move_to_container'),
        status: containerLabelFor(containers, currentContainerId),
        icon: ICONS.container,
        action: 'site-settings-open-submenu',
        payload: { menu: 'containers' },
        chevron: true
      }
    ];
    if (ctx.mediaDownload) {
      pageRows.push({
        key: 'download-media',
        title: ctx.mediaDownload.label || translate('download_media'),
        status: '',
        icon: ICONS.download,
        action: 'site-settings-open-submenu',
        payload: { menu: 'media' },
        chevron: true
      });
    }

    sections.push({
      id: 'page',
      title: translate('site_settings_page'),
      icon: ICONS.page,
      rows: pageRows,
      tools: [
        { key: 'mute', label: translate('mute_unmute_tab'), icon: ICONS.volume, action: 'page-actions-mute' },
        { key: 'reload', label: translate('reload_page'), icon: ICONS.reload, action: 'page-actions-reload' },
        { key: 'zoom-out', label: translate('zoom_out'), icon: ICONS.zoomOut, action: 'page-actions-zoom-out' },
        { key: 'zoom-in', label: translate('zoom_in'), icon: ICONS.zoomIn, action: 'page-actions-zoom-in' },
        {
          key: 'zoom-reset',
          label: translate('reset_zoom') + ' (' + Math.round(Number(ctx.zoomPercent) || 100) + '%)',
          icon: ICONS.zoomReset,
          action: 'page-actions-zoom-reset'
        },
        { key: 'inspect', label: translate('inspect_element'), icon: ICONS.inspect, action: 'page-actions-inspect' },
        { key: 'view-source', label: translate('view_page_source_title'), icon: ICONS.code, action: 'page-actions-view-source' },
        { key: 'save-as', label: translate('save_page_as'), icon: ICONS.save, action: 'page-actions-save-as' }
      ]
    });

    const containerMenu = {
      title: translate('move_to_container'),
      rows: [{ id: DEFAULT_CONTAINER_ID, name: translate('no_container'), color: null }]
        .concat(containers.filter((container) => container && container.id &&
          normalizeContainerId(container.id) !== DEFAULT_CONTAINER_ID))
        .map((container) => {
          const id = normalizeContainerId(container.id);
          return {
            key: 'container-' + id,
            title: container.name || (id === DEFAULT_CONTAINER_ID ? translate('no_container') : id),
            status: id === currentContainerId ? translate('current') : '',
            icon: ICONS.container,
            swatch: safeColor(container.color),
            action: 'page-actions-move-container',
            payload: { containerId: id }
          };
        })
    };

    const mediaRows = [];
    if (ctx.mediaDownload) flattenMediaRows(ctx.mediaDownload, '', mediaRows);
    const mediaMenu = ctx.mediaDownload ? {
      title: ctx.mediaDownload.label || translate('download_media'),
      rows: mediaRows
    } : null;

    return {
      url,
      host,
      submenu: ctx.submenu || null,
      quickActions,
      sections,
      containerMenu,
      mediaMenu
    };
  }

  function settingsActionAttrs(action, payload, focusKey) {
    const raw = encodeURIComponent(JSON.stringify({ action, payload: payload || null }));
    return ' data-action="site-settings-action" data-payload="' + escapeHtml(raw) + '"' +
      (focusKey ? ' data-focus-key="' + escapeHtml(focusKey) + '"' : '');
  }

  function renderSiteSettingsRow(row) {
    const icon = row.swatch
      ? '<span class="site-settings-row-swatch" style="background:' + escapeHtml(row.swatch) + '"></span>'
      : (row.icon || '');
    const iconHtml = '<span class="site-settings-row-icon"' +
      (row.tone ? ' data-tone="' + escapeHtml(row.tone) + '"' : '') + '>' + icon + '</span>';
    const titleHtml = '<span class="site-settings-row-title">' + escapeHtml(row.title) + '</span>';
    let trailing = '';
    if (row.toggle !== undefined) {
      trailing = '<span class="site-settings-switch" data-on="' + (row.toggle ? 'true' : 'false') +
        '" aria-hidden="true"></span>';
    } else if (row.pill && row.status) {
      trailing = '<span class="site-settings-pill"' +
        (row.pillTone ? ' data-tone="' + escapeHtml(row.pillTone) + '"' : '') + '>' +
        escapeHtml(row.status) + '</span>';
    } else if (row.status) {
      trailing = '<span class="site-settings-row-meta">' + escapeHtml(row.status) + '</span>';
    }
    if (row.chevron) trailing += '<span class="nb-menu__chevron" aria-hidden="true"></span>';
    const body = iconHtml + titleHtml + trailing;

    if (row.type === 'status') {
      return '<div class="site-settings-row is-static" data-focus-key="row:' + escapeHtml(row.key) + '">' +
        body + '</div>';
    }

    const disabled = row.disabled ? ' disabled aria-disabled="true"' : '';
    const pressed = row.toggle !== undefined
      ? ' aria-pressed="' + (row.toggle ? 'true' : 'false') + '"'
      : (row.pressed !== undefined ? ' aria-pressed="' + (row.pressed ? 'true' : 'false') + '"' : '');
    const ariaLabel = row.status && row.title ? row.title + ': ' + row.status : row.title;
    return '<button type="button" class="site-settings-row"' +
      settingsActionAttrs(row.action, row.payload, 'row:' + row.key) +
      ' title="' + escapeHtml(ariaLabel) + '" aria-label="' + escapeHtml(ariaLabel) + '"' +
      disabled + pressed + '>' + body + '</button>';
  }

  function renderSiteSettingsSubmenu(menu, rows) {
    if (!menu) return '';
    const backLabel = translate('go_back');
    const rowsHtml = rows.map((row) => renderSiteSettingsRow(row)).join('');
    return '<div class="site-settings" data-site-settings="1">' +
      '<div class="site-settings-subheader">' +
        '<button type="button" class="site-settings-back"' +
          settingsActionAttrs('site-settings-close-submenu', null, 'submenu-back') +
          ' title="' + escapeHtml(backLabel) + '" aria-label="' + escapeHtml(backLabel) + '">' +
          ICONS.back + '</button>' +
        '<span class="site-settings-subtitle">' + escapeHtml(menu.title) + '</span>' +
      '</div>' +
      '<div class="site-settings-rows">' + rowsHtml + '</div>' +
    '</div>';
  }

  /**
   * Render the site settings popup markup. The overlay supplies the .nb-menu
   * glass shell; this fills it with the popup layout and design-system rows.
   */
  function renderSiteSettingsHtml(model) {
    const data = model || {};
    if (data.submenu === 'containers' && data.containerMenu) {
      return renderSiteSettingsSubmenu(data.containerMenu, data.containerMenu.rows || []);
    }
    if (data.submenu === 'media' && data.mediaMenu) {
      return renderSiteSettingsSubmenu(data.mediaMenu, data.mediaMenu.rows || []);
    }

    const quick = (data.quickActions || []).map((action) => {
      const disabled = action.disabled ? ' disabled aria-disabled="true"' : '';
      const pressed = action.pressed !== undefined ? ' aria-pressed="' + (action.pressed ? 'true' : 'false') + '"' : '';
      return '<button type="button" class="site-settings-round"' +
        settingsActionAttrs(action.action, action.payload, 'quick:' + action.key) +
        (action.iconKey ? ' data-icon="' + escapeHtml(action.iconKey) + '"' : '') +
        ' title="' + escapeHtml(action.label) + '" aria-label="' + escapeHtml(action.label) + '"' +
        disabled + pressed + '>' + action.icon + '</button>';
    }).join('');

    const sections = (data.sections || []).map((section) => {
      const rows = (section.rows || []).map((row) => renderSiteSettingsRow(row)).join('');
      const tools = (section.tools || []).length > 0
        ? '<div class="site-settings-tools" role="group" aria-label="' + escapeHtml(section.title) + '">' +
          section.tools.map((tool) => (
            '<button type="button" class="site-settings-tool"' +
              settingsActionAttrs(tool.action, tool.payload, 'tool:' + tool.key) +
              ' title="' + escapeHtml(tool.label) + '" aria-label="' + escapeHtml(tool.label) + '">' +
              tool.icon + '</button>'
          )).join('') +
        '</div>'
        : '';
      return '<section class="site-settings-section" aria-label="' + escapeHtml(section.title) + '">' +
        '<div class="nb-menu__group site-settings-heading">' +
          (section.icon ? '<span class="site-settings-heading-icon" aria-hidden="true">' + section.icon + '</span>' : '') +
          '<span>' + escapeHtml(section.title) + '</span>' +
        '</div>' +
        rows + tools +
      '</section>';
    }).join('');

    return '<div class="site-settings" data-site-settings="1">' +
      '<div class="site-settings-top" role="group" aria-label="' + escapeHtml(translate('site_settings')) + '">' + quick + '</div>' +
      sections +
    '</div>';
  }

  return {
    ICONS,
    hostFromUrl,
    normalizeContainerId,
    connectionLabel,
    permissionStateLabel,
    buildPermissionSubmenu,
    buildPermissionMenu: buildPermissionSubmenu,
    buildPageActionsMenu,
    buildSecurityMenu,
    buildSiteSettingsModel,
    renderSiteSettingsHtml
  };
});
