// Overlay subsystem: the views Napture floats above a page (context menu,
// omnibar popup, page colour picker and permission prompts) plus the IPC
// channels they own. The main process supplies window/tab state through the
// factory contract so this module never reaches back into main.js.
const { getAlphaSafeBlurScript, getFaviconContrastScript } = require('../src/components/shared-ui');
const { lockNavigation } = require('./navigation-lock');

// Menu rows are built as trusted HTML. Favicons can come from pages or history,
// so keep only https icons and raster data:image URLs; callers must also escape
// the returned value as an HTML attribute.
function safeFaviconUrl(value) {
  const url = typeof value === 'string' ? value.trim() : '';
  if (!url || /[\u0000-\u001f\u007f]/.test(url)) return '';
  if (/^data:image\/(?:png|jpe?g|gif|webp|bmp|x-icon|vnd\.microsoft\.icon)(?:;[a-z0-9=._-]+)*,[a-z0-9+/=%._~-]*$/i.test(url)) {
    return url;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') return url;
  } catch (e) {}
  return '';
}

module.exports = function createOverlays(deps) {
  const {
    WebContentsView,
    ipcMain,
    path,
    MENU_GEOMETRY,
    menuOuterHeight,
    menuOuterWidth,
    menuDepth,
    menuChainWidth,
    browserWindows,
    nativeTheme,
    searchHistory,
    sitePalette,
    siteData,
    permissionPrompts,
    getDesignSystemCss,
    escapeHtml,
    t,
    getAppLang,
    getDownloadHistory,
    getMainWindow,
    getWindowFromWebContents,
    getWindowState,
    getActiveView,
    bringGlanceToFront,
    isGlanceContents,
    hideExtensionPopup,
    resolveStoredThemeColor,
    isWelcomeUrl,
    recordSitePermission,
    storedPermissionDecision,
    grantEphemeralPermission,
    hasEphemeralPermission,
    getContextMenuActions,
    setContextMenuTarget
  } = deps;

function raiseGlanceAbove(win) {
  if (typeof bringGlanceToFront !== 'function') return;
  try { bringGlanceToFront(win); } catch (e) {}
}

function hideSuggestionsView(win) {
  if (!win) return;
  const state = getWindowState(win);
  if (state && state.suggestionsView) {
    state.suggestionsView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    if (win.contentView && win.contentView.children.includes(state.suggestionsView)) {
      win.contentView.removeChildView(state.suggestionsView);
    }
    scheduleOverlayTeardown(win, state, 'suggestions');
  }
}

function hideContextMenu(win) {
  if (!win) win = getMainWindow();
  if (!win) return;
  const state = getWindowState(win);
  if (state && state.contextMenuView) {
    const wasVisible = !!state.isContextMenuVisible;
    state.isContextMenuVisible = false;
    state.pendingContextMenu = null;
    state.isContextMenuHovered = false;
    try {
      state.contextMenuView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      if (typeof state.contextMenuView.setIgnoreMouseEvents === 'function') {
        state.contextMenuView.setIgnoreMouseEvents(true, { forward: true });
      }
      if (wasVisible && state.contextMenuView.webContents && !state.contextMenuView.webContents.isDestroyed()) {
        state.contextMenuView.webContents.executeJavaScript("if (window.hideContent) window.hideContent();").catch(() => {});
        try {
          if (!win.isDestroyed && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
            win.webContents.send('context-menu-closed');
          }
        } catch (e) {}
        // Let the open link bar know its menu is gone so it can close normally
        // (or stay put while the pointer is still on the bar).
        if (state.activeOmnibarPopupType === 'linkbar' && state.omnibarPopupView &&
            state.omnibarPopupView.webContents && !state.omnibarPopupView.webContents.isDestroyed()) {
          state.omnibarPopupView.webContents.executeJavaScript(
            "if (window.setLinkbarContextMenuOpen) window.setLinkbarContextMenuOpen(false);"
          ).catch(() => {});
        }
      }
    } catch (e) {
      console.error('[ContextMenu] hideContextMenu error:', e);
    }
    scheduleOverlayTeardown(win, state, 'contextMenu');
  }
  setContextMenuTarget(null);
}

function hideOmnibarPopup(win) {
  if (!win) win = getMainWindow();
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state) return;
  const wasVisible = !!state.isOmnibarPopupVisible;
  const wasActiveWidgets = state.activeOmnibarPopupType === 'active-widgets';
  const wasLinkbar = state.activeOmnibarPopupType === 'linkbar';
  const wasSiteSettings = state.activeOmnibarPopupType === 'site-settings';
  state.isOmnibarPopupVisible = false;
  state.activeOmnibarPopupType = null;
  state.pendingOmnibarPopup = null;
  // Tell the chrome renderer even if the overlay view was already torn down;
  // this is what restores the compact icons after a failed native menu.
  if (wasVisible && wasActiveWidgets && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send('active-widgets-overlay-closed');
  }
  // Let the chrome renderer reset its hover throttle so the bar does not
  // immediately reopen under a stationary pointer after Escape or a tab switch.
  if (wasVisible && wasLinkbar && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send('omnibar-popup-action', { action: 'linkbar-close', data: null });
  }
  if (wasSiteSettings && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send('omnibar-popup-action', { action: 'site-settings-closed', data: null });
    // Hand keyboard focus back to the chrome bar after Escape or an outside click.
    try { win.webContents.focus(); } catch (e) {}
  }
  if (wasLinkbar) {
    hideSuggestionsView(win);
  }
  if (state.omnibarPopupView) {
    try {
      state.omnibarPopupView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      if (typeof state.omnibarPopupView.setIgnoreMouseEvents === 'function') {
        state.omnibarPopupView.setIgnoreMouseEvents(true, { forward: true });
      }
      if (wasVisible && state.omnibarPopupView.webContents && !state.omnibarPopupView.webContents.isDestroyed()) {
        state.omnibarPopupView.webContents.executeJavaScript("if (window.hidePopup) window.hidePopup();").catch(() => {});
      }
    } catch (e) {
      console.error('[OmnibarPopup] hideOmnibarPopup error:', e);
    }
    scheduleOverlayTeardown(win, state, 'omnibar');
  }
}

// Popups that float above the page (context menu, omnibar popup, extension
// popup, chrome menus) close whenever the user presses inside the page itself.
// The page preload reports presses from the main frame, and before-mouse-event
// reports presses from every frame, so this is the one dismissal path.
function dismissPagePopups(win) {
  if (!win || win.isDestroyed()) return;
  hideContextMenu(win);
  hideOmnibarPopup(win);
  hideExtensionPopup(win);
  try {
    if (win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send('close-all-popups');
    }
  } catch (e) {}
}

function clearOverlayTeardown(state, key) {
  if (!state || !state._overlayTeardownTimers) return;
  const timer = state._overlayTeardownTimers[key];
  if (timer) {
    clearTimeout(timer);
    delete state._overlayTeardownTimers[key];
  }
}

// Hidden overlay views keep a whole renderer process alive. Tear them down after
// a minute of disuse; they are recreated on the next click.
function scheduleOverlayTeardown(win, state, key, delayMs = 60000) {
  if (!win || win.isDestroyed() || !state) return;
  state._overlayTeardownTimers = state._overlayTeardownTimers || {};
  clearOverlayTeardown(state, key);

  const timer = setTimeout(() => {
    if (!state._overlayTeardownTimers || state._overlayTeardownTimers[key] !== timer) return;
    delete state._overlayTeardownTimers[key];
    if (!win || win.isDestroyed()) return;

    const view = key === 'omnibar'
      ? state.omnibarPopupView
      : key === 'suggestions'
        ? state.suggestionsView
        : key === 'pageColor'
          ? state.pageColorPickerView
          : state.contextMenuView;
    if (!view) return;
    if (key === 'omnibar' && state.isOmnibarPopupVisible) return;
    if (key === 'pageColor' && state.isPageColorPickerVisible) return;

    try {
      if (win.contentView && win.contentView.children && win.contentView.children.includes(view)) {
        win.contentView.removeChildView(view);
      }
    } catch (e) {}
    try {
      if (view.webContents && !view.webContents.isDestroyed()) view.webContents.destroy();
    } catch (e) {}

    if (key === 'omnibar') {
      state.omnibarPopupView = null;
      state.isOmnibarPopupViewLoaded = false;
      state.pendingOmnibarPopup = null;
    } else if (key === 'suggestions') {
      state.suggestionsView = null;
      state.isSuggestionsViewLoaded = false;
    } else if (key === 'pageColor') {
      state.pageColorPickerView = null;
      state.isPageColorPickerLoaded = false;
      state.pendingPageColorPicker = null;
    } else {
      state.contextMenuView = null;
      state.isContextMenuViewLoaded = false;
      state.pendingContextMenu = null;
    }
  }, delayMs);
  if (timer.unref) timer.unref();
  state._overlayTeardownTimers[key] = timer;
}

// Overlay renderers are created lazily: every WebContentsView costs a full
// renderer process, and most windows never open the omnibar popup.
function initOmnibarPopupOverlay(win, state) {
  if (state.omnibarPopupView && state.omnibarPopupView.webContents && !state.omnibarPopupView.webContents.isDestroyed()) return;
  state.omnibarPopupView = null;
  state.isOmnibarPopupVisible = false;
  state.activeOmnibarPopupType = null;
  state.isOmnibarPopupViewLoaded = false;
  state.pendingOmnibarPopup = null;
  state.lastOmnibarPopupRect = null;
}

function ensureOmnibarPopupOverlay(win, state) {
  if (state.omnibarPopupView && state.omnibarPopupView.webContents && !state.omnibarPopupView.webContents.isDestroyed()) return state.omnibarPopupView;
  clearOverlayTeardown(state, 'omnibar');
  state.isOmnibarPopupViewLoaded = false;

  state.omnibarPopupView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      preload: path.join(__dirname, '..', 'omnibar-popup-preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  lockNavigation(state.omnibarPopupView.webContents);
  state.omnibarPopupView.webContents.on('before-input-event', (event, input) => {
    if (state.activeOmnibarPopupType !== 'active-widgets') return;
    if (input && input.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault();
      hideOmnibarPopup(win);
    }
  });
  state.omnibarPopupView.setBackgroundColor('#00000000');
  if (typeof state.omnibarPopupView.setIgnoreMouseEvents === 'function') {
    state.omnibarPopupView.setIgnoreMouseEvents(true, { forward: true });
  }
  state.isOmnibarPopupVisible = false;
  state.activeOmnibarPopupType = null;
  state.isOmnibarPopupViewLoaded = false;
  state.pendingOmnibarPopup = null;
  state.lastOmnibarPopupRect = null;

  state.omnibarPopupView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  if (win && win.contentView && win.contentView.children && !win.contentView.children.includes(state.omnibarPopupView)) {
    win.contentView.addChildView(state.omnibarPopupView);
  }
  raiseGlanceAbove(win);
  state.omnibarPopupView.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'omnibar-popup.html'), { query: { lang: getAppLang() } })
    .then(() => {
      state.isOmnibarPopupViewLoaded = true;
      if (state.pendingOmnibarPopup) {
        const { type, rect, isLight, paletteTokens, popupData } = state.pendingOmnibarPopup;
        state.pendingOmnibarPopup = null;
        showOmnibarPopup(win, type, rect, isLight, paletteTokens, popupData);
      }
    })
    .catch((err) => {
      console.error('[OmnibarPopup] Failed to load omnibar popup:', err);
    });

  return state.omnibarPopupView;
}

// Position the Active Widgets card overlay relative to the actual hovered
// icon. The renderer measures the cards before opening; this also runs again
// when the overlay reports its final height.
function activeWidgetPopupPosition(winContentBounds, rect, menuWidth, menuHeight, placement) {
  const r = rect || {};
  let x = winContentBounds.width - menuWidth - 10;
  let y = 54;
  if (!rect || typeof r.left !== 'number' || typeof r.top !== 'number') {
    return { x: Math.max(8, x), y };
  }

  if (placement === 'right' || (!placement && typeof r.left === 'number' && r.left < 150)) {
    x = Math.round(r.right + 8);
    y = Math.round(r.top);
  } else if (placement === 'left' || (!placement && typeof r.right === 'number' && r.right > winContentBounds.width - 150)) {
    x = Math.round(r.left - menuWidth - 8);
    y = Math.round(r.top);
  } else if (placement === 'above') {
    x = Math.round(r.left + r.width / 2 - menuWidth / 2);
    // Keep the menu above the hovered icon for its whole lifetime. The view
    // height is capped to the room available below once the cards report it.
    y = Math.round(r.top - menuHeight - 8);
  } else {
    x = Math.round(r.left + r.width / 2 - menuWidth / 2);
    // Do not flip to the other side while the provisional height is replaced
    // by the measured height; that caused the menu to jump above then below.
    y = Math.round(r.bottom + 8);
  }

  if (x + menuWidth > winContentBounds.width - 8) {
    x = Math.max(8, winContentBounds.width - menuWidth - 8);
  }
  if (x < 8) x = 8;
  if (y < 8) y = 8;
  const maxY = winContentBounds.height - menuHeight - 8;
  if (y > maxY) y = Math.max(8, maxY);
  return { x, y };
}

// One row's status line. Live downloads show progress, transferred bytes and
// remaining time; finished ones show their size and when they landed.
function downloadMenuMeta(item) {
  if (item.failed) return t('status_failed');
  if (item.cancelled) return t('status_cancelled');

  const active = !item.completed;
  const parts = [];
  if (active) {
    if (item.paused) parts.push(t('status_paused'));
    const percent = Math.min(100, Math.max(0, Number(item.progress) || 0));
    parts.push(`${percent}%`);
    if (item.receivedStr && item.sizeStr) {
      parts.push(t('download_progress_size', { received: item.receivedStr, total: item.sizeStr }));
    } else if (item.sizeStr) {
      parts.push(item.sizeStr);
    }
    // timeStr is "42% • 35s left" for page downloads and may already be only
    // the remaining time for media downloads; never repeat the percentage.
    const eta = typeof item.timeStr === 'string' ? item.timeStr.replace(/^\s*\d+%\s*•\s*/, '').trim() : '';
    if (!item.paused && eta && !/%$/.test(eta)) parts.push(eta);
  } else {
    if (item.sizeStr) parts.push(item.sizeStr);
    if (item.timeStr) parts.push(item.timeStr);
  }
  return parts.filter(Boolean).join(' • ') || t('status_done');
}

const MENU_PAUSE_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>';
const MENU_RESUME_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>';
const MENU_CANCEL_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
const MENU_FOLDER_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>';

// Inline row controls: pause/resume and cancel while a transfer runs, reveal in
// the folder once it is done. Kept out of the row's own click target so opening
// a finished file stays a single, unambiguous action.
function downloadMenuRowActions(item, payloadStr) {
  const action = (name, label, icon, extraClass = '') => `
    <button type="button" class="downloads-menu-row__action${extraClass}" data-action="${name}" data-payload="${payloadStr}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon}</button>`;

  if (!item.completed && !item.cancelled) {
    const pauseLabel = item.paused ? t('resume') : t('pause');
    const pauseButton = item.pausable === false
      ? ''
      : item.paused
        ? action('resume-download', pauseLabel, MENU_RESUME_ICON)
        : action('pause-download', pauseLabel, MENU_PAUSE_ICON);
    return `<span class="downloads-menu-row__actions">${pauseButton}${action('cancel-download', t('cancel'), MENU_CANCEL_ICON, ' downloads-menu-row__action--danger')}</span>`;
  }
  if (item.completed) {
    return `<span class="downloads-menu-row__actions">${action('show-in-folder', t('show_in_folder'), MENU_FOLDER_ICON)}</span>`;
  }
  return '';
}

// The content of the native downloads menu. Shared by the first paint and the
// live refresh so an open menu always shows the current transfer state.
function buildDownloadsMenuContent() {
  let htmlItems = '';
  let menuItemCount = 0;
  let menuDividerCount = 0;

  const recent = (getDownloadHistory() || []).filter(Boolean).slice(0, 5);
  if (recent.length === 0) {
    htmlItems += `<button class="nb-menu__item is-disabled" role="menuitem" aria-disabled="true"><span class="nb-menu__label">${escapeHtml(t('no_recent_downloads'))}</span></button>`;
    menuItemCount++;
  } else {
    recent.forEach((item) => {
      const safeName = escapeHtml(item.name || t('download'));
      const payloadStr = encodeURIComponent(JSON.stringify({ id: item.id || '', path: item.path || '', name: item.name || '' }));
      const active = !item.completed && !item.cancelled;
      const iconUrl = safeFaviconUrl(item.iconUrl);
      const iconMarkup = iconUrl
        ? `<img src="${escapeHtml(iconUrl)}" width="16" height="16" alt="" />`
        : `<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>`;
      const progress = Math.min(100, Math.max(0, Number(item.progress) || 0));
      const progressHtml = active && item.progress !== undefined
        ? `<span class="nb-progress downloads-menu-row__progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}">
            <span class="nb-progress__bar" style="width: ${progress}%"></span>
          </span>`
        : '';
      // Finished files open from the row; a live transfer is controlled by the
      // inline buttons instead.
      const rowAction = item.completed ? ` data-action="open-download" data-payload="${payloadStr}"` : '';
      // A finished file is also draggable out of the menu. The popup renderer
      // handles the drag for the whole document, so the row only needs to carry
      // the file it names.
      const dragAttrs = item.completed && !item.cancelled && item.path
        ? ` draggable="true" data-drag-payload="${payloadStr}"`
        : '';

      htmlItems += `
        <div class="nb-menu__item downloads-menu-row" role="menuitem" tabindex="0"${rowAction}${dragAttrs}>
          <span class="nb-menu__icon">${iconMarkup}</span>
          <span class="nb-menu__label downloads-menu-row__body">
            <span class="downloads-menu-row__name">${safeName}</span>
            <span class="downloads-menu-row__meta"><span class="downloads-menu-row__meta-text">${escapeHtml(downloadMenuMeta(item))}</span></span>
            ${progressHtml}
          </span>
          ${downloadMenuRowActions(item, payloadStr)}
        </div>
      `;
      menuItemCount++;
    });
  }

  htmlItems += '<div class="nb-menu__divider" role="separator"></div>';
  menuDividerCount++;

  const showAllDownloadsPayload = encodeURIComponent(JSON.stringify({ url: 'napture://downloads', newTab: true }));
  htmlItems += `
    <button class="nb-menu__item" role="menuitem" data-action="open-url" data-payload="${showAllDownloadsPayload}">
      <span class="nb-menu__icon">
        <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
          <polyline points="7 10 12 15 17 10"></polyline>
          <line x1="12" y1="15" x2="12" y2="3"></line>
        </svg>
      </span>
      <span class="nb-menu__label">${escapeHtml(t('show_all_downloads'))}</span>
      <span class="nb-menu__meta">Ctrl+J</span>
    </button>
  `;
  menuItemCount++;

  htmlItems += `
    <button class="nb-menu__item" role="menuitem" data-action="open-downloads-folder">
      <span class="nb-menu__icon">
        <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
        </svg>
      </span>
      <span class="nb-menu__label">${escapeHtml(t('open_downloads_folder'))}</span>
    </button>
  `;
  menuItemCount++;

  return { htmlItems, menuItemCount, menuDividerCount };
}

// Repaint an open downloads menu from the main-process history. Download
// progress is broadcast a few times a second, and the menu is a separate view,
// so without this it froze on whatever it showed when it opened.
function refreshDownloadsPopup(win) {
  if (!win || win.isDestroyed()) return false;
  const state = getWindowState(win);
  if (!state || !state.isOmnibarPopupVisible || state.activeOmnibarPopupType !== 'downloads') return false;
  const view = state.omnibarPopupView;
  if (!view || !view.webContents || view.webContents.isDestroyed() || !state.isOmnibarPopupViewLoaded) return false;

  const { htmlItems } = buildDownloadsMenuContent();
  // refreshContent remeasures and reports the new height, so the view resizes
  // itself instead of snapping back to the provisional item-count height.
  const script = `(function () {
    var html = ${JSON.stringify(htmlItems)};
    if (window.refreshContent) {
      window.refreshContent(html);
    } else if (window.updateContent) {
      window.updateContent(html, ${state.omnibarPopupIsLight ? 'true' : 'false'}, ${JSON.stringify(state.omnibarPopupPalette || null)}, 'downloads');
    }
  })();`;
  view.webContents.executeJavaScript(script).catch(() => {});
  return true;
}

// Place a menu next to its trigger, or right-aligned under a toolbar button,
// and keep the whole menu inside the window. This runs twice: once with the
// item-count estimate while the menu is still invisible, then again with the
// height the popup measured. A live download row is about twice as tall as an
// item, so an estimate-based placement sat too low near the screen edge and the
// height report then cut the bottom of the menu off.
function positionOmnibarPopup(winContentBounds, type, rect, menuWidth, menuHeight) {
  let x = winContentBounds.width - menuWidth - 10;
  let y = 54;

  if (rect) {
    if (typeof rect.left === 'number' && rect.left < 150) {
      // Sidebar button: position popup as a flyout to the right of the sidebar button
      x = Math.round(rect.right + 6);
      y = Math.round(rect.top);
    } else if (typeof rect.right === 'number') {
      // Toolbar button. The container chooser opens from the badge toward the
      // right so it reads as attached to the badge; other toolbar popups keep
      // their right-aligned placement.
      x = type === 'containers' ? Math.round(rect.left) : Math.round(rect.right - menuWidth);
      y = Math.round(rect.bottom + 4);
    }
  }

  if (y + menuHeight > winContentBounds.height - 8) {
    if (rect && typeof rect.top === 'number' && rect.left >= 150) {
      y = Math.max(8, Math.round(rect.top - menuHeight - 4));
    } else {
      y = Math.max(8, winContentBounds.height - menuHeight - 8);
    }
  }
  if (x + menuWidth > winContentBounds.width - 8) {
    x = Math.max(8, winContentBounds.width - menuWidth - 8);
  }
  if (x < 8) x = 8;
  return { x, y };
}

function showOmnibarPopup(win, type, rect, isLight, paletteTokens = null, popupData = null) {
  if (!win || win.isDestroyed()) return;
  const state = getWindowState(win);
  if (!state) return;

  clearOverlayTeardown(state, 'omnibar');
  if (!state.omnibarPopupView || !state.omnibarPopupView.webContents || state.omnibarPopupView.webContents.isDestroyed()) {
    state.omnibarPopupView = null;
    ensureOmnibarPopupOverlay(win, state);
  }

  state.lastOmnibarPopupRect = rect;
  state.lastOmnibarPopupPlacement = type === 'active-widgets' && popupData ? (popupData.placement || null) : null;
  // Remembered so refreshDownloadsPopup can repaint in the same theme.
  state.omnibarPopupIsLight = !!isLight;
  state.omnibarPopupPalette = paletteTokens || null;
  const omnibarPopupView = state.omnibarPopupView;
  if (!omnibarPopupView || !omnibarPopupView.webContents || omnibarPopupView.webContents.isDestroyed()) return;

  if (!state.isOmnibarPopupViewLoaded) {
    state.pendingOmnibarPopup = { type, rect, isLight, paletteTokens, popupData };
    return;
  }

  const winContentBounds = win.getContentBounds ? win.getContentBounds() : win.getBounds();
  const activeWidgets = type === 'active-widgets';
  const linkbar = type === 'linkbar';
  const siteSettings = type === 'site-settings';

  // The Active Widgets menu is already open and the chrome sent a fresh
  // snapshot (a media control was used, artwork changed, ...). Patch the open
  // menu in place instead of running the open path again: that replaced the
  // cards and restarted their slide-in animation on every media update, which
  // made the menu flicker (issue #223).
  if (activeWidgets && state.isOmnibarPopupVisible && state.activeOmnibarPopupType === 'active-widgets') {
    const htmlItems = popupData && typeof popupData.html === 'string' ? popupData.html : '';
    const refreshArgs = [htmlItems, !!isLight, paletteTokens || null];
    const refreshScript = `(function() {
      const args = ${JSON.stringify(refreshArgs)};
      if (window.refreshActiveWidgetsContent) {
        window.refreshActiveWidgetsContent.apply(null, args);
      } else if (window.refreshContent) {
        window.refreshContent(args[0]);
      }
    })();`;
    omnibarPopupView.webContents.executeJavaScript(refreshScript).catch(() => {});
    return;
  }

  // Site settings state can change while the popup is open (a permission is
  // cycled, a blocker is toggled, a submenu opens). Repaint the open popup in
  // place so it keeps its position and does not replay the open animation.
  if (siteSettings && state.isOmnibarPopupVisible && state.activeOmnibarPopupType === 'site-settings') {
    const html = popupData && typeof popupData.html === 'string' ? popupData.html : '';
    const refreshScript = 'if (window.refreshContent) window.refreshContent(' + JSON.stringify(html) + ');';
    omnibarPopupView.webContents.executeJavaScript(refreshScript).catch(() => {});
    return;
  }

  let htmlItems = '';
  let menuItemCount = 0;
  let menuDividerCount = 0;

  if (activeWidgets || linkbar || siteSettings) {
    htmlItems = popupData && typeof popupData.html === 'string' ? popupData.html : '';
  } else if (type === 'downloads') {
    const downloadsMenu = buildDownloadsMenuContent();
    htmlItems = downloadsMenu.htmlItems;
    menuItemCount = downloadsMenu.menuItemCount;
    menuDividerCount = downloadsMenu.menuDividerCount;
  } else if (type === 'history') {
    const historyList = (typeof searchHistory === 'function' ? searchHistory('') : []) || [];
    const recent = historyList.slice(0, 5);
    if (recent.length === 0) {
      htmlItems += `<button class="nb-menu__item is-disabled" role="menuitem" aria-disabled="true"><span class="nb-menu__label">${escapeHtml(t('no_recent_history'))}</span></button>`;
      menuItemCount++;
    } else {
      recent.forEach((item) => {
        const safeTitle = escapeHtml(item.title || item.url || t('history_item'));
        let domain = '';
        try {
          if (item.url) domain = new URL(item.url).hostname;
        } catch(e) {}
        const fallbackFavicon = domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32` : '';
        const faviconUrl = safeFaviconUrl(item.favicon_url) || fallbackFavicon;
        const iconMarkup = faviconUrl
          ? `<img src="${escapeHtml(faviconUrl)}" width="15" height="15" alt="" onerror="this.style.display='none'" />`
          : `<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <polyline points="12 6 12 12 16 14"></polyline>
            </svg>`;
        let timeStr = '';
        const timestamp = item.last_visited_timestamp || item.timestamp;
        if (timestamp) {
          try {
            timeStr = new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          } catch(e) {}
        }
        const itemPayloadStr = encodeURIComponent(JSON.stringify({ url: item.url, newTab: false }));
        htmlItems += `
          <button class="nb-menu__item" role="menuitem" data-action="open-url" data-payload="${itemPayloadStr}">
            <span class="nb-menu__icon">${iconMarkup}</span>
            <span class="nb-menu__label">${safeTitle}</span>
            ${timeStr ? `<span class="nb-menu__meta">${escapeHtml(timeStr)}</span>` : ''}
          </button>
        `;
        menuItemCount++;
      });
    }

    htmlItems += '<div class="nb-menu__divider" role="separator"></div>';
    menuDividerCount++;

    const showAllHistoryPayload = encodeURIComponent(JSON.stringify({ url: 'napture://history', newTab: true }));
    htmlItems += `
      <button class="nb-menu__item" role="menuitem" data-action="open-url" data-payload="${showAllHistoryPayload}">
        <span class="nb-menu__icon">
          <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none">
            <circle cx="12" cy="12" r="10"></circle>
            <polyline points="12 6 12 12 16 14"></polyline>
          </svg>
        </span>
        <span class="nb-menu__label">${escapeHtml(t('show_all_history'))}</span>
        <span class="nb-menu__meta">Ctrl+H</span>
      </button>
      <button class="nb-menu__item" role="menuitem" data-action="clear-history">
        <span class="nb-menu__icon">
          <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
        </span>
        <span class="nb-menu__label">${escapeHtml(t('clear_recent_history'))}</span>
      </button>
    `;
    menuItemCount += 2;
  } else if (type === 'containers') {
    const containers = popupData && Array.isArray(popupData.containers) ? popupData.containers : [];
    const currentId = popupData && popupData.currentId ? String(popupData.currentId) : 'none';
    const assignedId = popupData && popupData.assignedId ? String(popupData.assignedId) : null;
    const isAssign = !!(popupData && popupData.mode === 'assign');

    const containerChoice = (id, name, color) => {
      const payload = encodeURIComponent(JSON.stringify({ containerId: id }));
      const hint = isAssign
        ? (assignedId === id ? t('assigned') : '')
        : (currentId === id ? t('current') : '');
      const swatch = id === 'none'
        ? '<span class="container-swatch is-none"></span>'
        : `<span class="container-swatch" style="background:${escapeHtml(color || 'transparent')}"></span>`;
      htmlItems += `
        <button class="nb-menu__item" role="menuitem" data-action="container-pick" data-payload="${payload}">
          <span class="nb-menu__icon">${swatch}</span>
          <span class="nb-menu__label">${escapeHtml(name)}</span>
          ${hint ? `<span class="nb-menu__meta">${hint}</span>` : ''}
        </button>
      `;
      menuItemCount++;
    };

    containerChoice('none', t('no_container'), null);
    containers.forEach((container) => {
      containerChoice(String(container.id), container.name || container.id, container.color);
    });

    htmlItems += '<div class="nb-menu__divider" role="separator"></div>';
    menuDividerCount++;
    htmlItems += `
      <button class="nb-menu__item" role="menuitem" data-action="container-manage">
        <span class="nb-menu__label">${escapeHtml(t('manage_containers'))}</span>
      </button>
    `;
    menuItemCount++;
  }

  const menuWidth = activeWidgets
    ? Math.min(360, Math.max(240, Number(popupData && popupData.width) || 300))
    : (siteSettings ? 320 : (type === 'containers' ? 260 : 300));
  const requestedHeight = Math.max(120, Number(popupData && popupData.height) || 320);
  const menuHeight = activeWidgets
    ? Math.max(80, Math.min(requestedHeight, Math.max(80, winContentBounds.height - 16)))
    : (siteSettings ? Math.min(420, Math.max(120, requestedHeight)) : menuOuterHeight(menuItemCount, menuDividerCount));

  let x = winContentBounds.width - menuWidth - 10;
  let y = 54;
  let linkbarBounds = null;
  let linkbarMeta = null;

  if (linkbar) {
    // The collapsed rail icon is in the chrome renderer, behind the page view.
    // Show the expanded bar as a fixed-size native view over the page: an
    // inner 320x36 bar plus 8px of transparent shadow padding.
    const pad = 8;
    const barWidth = Math.min(320, Math.max(200, winContentBounds.width - 24));
    const barHeight = 36;
    const side = popupData && popupData.side === 'right' ? 'right' : 'left';
    const iconRect = rect && Number.isFinite(rect.left)
      ? rect
      : { left: 8, right: 40, top: 52, bottom: 84 };
    const iconRight = Number.isFinite(iconRect.right) ? iconRect.right : iconRect.left + 32;
    const iconTop = Number.isFinite(iconRect.top) ? iconRect.top : 52;
    const iconBottom = Number.isFinite(iconRect.bottom) ? iconRect.bottom : iconTop + 32;
    const width = barWidth + pad * 2;
    const height = barHeight + pad * 2;
    let linkX = side === 'right' ? iconRight - barWidth - pad : iconRect.left - pad;
    let linkY = Math.round(((iconTop + iconBottom) / 2) - barHeight / 2) - pad;
    linkX = Math.max(0, Math.min(Math.round(linkX), Math.max(0, winContentBounds.width - width)));
    linkY = Math.max(0, Math.min(Math.round(linkY), Math.max(0, winContentBounds.height - height)));
    linkbarBounds = { x: linkX, y: linkY, width, height };
    // Window coordinates of the inner address bar. The overlay uses them to
    // place the suggestion dropdown and the site menus under the right control.
    linkbarMeta = {
      pad,
      barRect: { x: linkX + pad, y: linkY + pad, width: barWidth, height: barHeight }
    };
  } else if (activeWidgets) {
    const placement = popupData && popupData.placement;
    const position = activeWidgetPopupPosition(winContentBounds, rect, menuWidth, menuHeight, placement);
    x = position.x;
    y = position.y;
  } else {
    const position = positionOmnibarPopup(winContentBounds, type, rect, menuWidth, menuHeight);
    x = position.x;
    y = position.y;
  }

  if (win.contentView && win.contentView.children) {
    if (!win.contentView.children.includes(omnibarPopupView)) {
      win.contentView.addChildView(omnibarPopupView);
    } else {
      const idx = win.contentView.children.indexOf(omnibarPopupView);
      if (idx !== win.contentView.children.length - 1) {
        win.contentView.addChildView(omnibarPopupView);
      }
    }
  }
  raiseGlanceAbove(win);

  if (typeof omnibarPopupView.setIgnoreMouseEvents === 'function') {
    omnibarPopupView.setIgnoreMouseEvents(false);
  }

  // Menus start one pixel tall and only get their real position and size when
  // the popup reports its measured height. Opening at the item-count estimate
  // showed a menu that was too short (a download row is about twice as tall as
  // an item) and, near the screen edge, too low: its bottom was clipped.
  omnibarPopupView.setBounds(linkbarBounds || { x, y, width: menuWidth, height: activeWidgets ? menuHeight : 1 });
  if (state.activeOmnibarPopupType === 'active-widgets' && type !== 'active-widgets' && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send('active-widgets-overlay-closed');
  }
  if (state.activeOmnibarPopupType === 'linkbar' && type !== 'linkbar' && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send('omnibar-popup-action', { action: 'linkbar-close', data: null });
  }
  state.isOmnibarPopupVisible = true;
  state.activeOmnibarPopupType = type;

  const argsArray = [htmlItems, isLight, paletteTokens, type, linkbarMeta];

  const updateScript = `(function() {
    const args = ${JSON.stringify(argsArray)};
    if (window.updateContent) {
      window.updateContent.apply(null, args);
    } else {
      window.pendingUpdate = args;
      let attempts = 0;
      const interval = setInterval(function() {
        attempts++;
        if (window.updateContent) {
          clearInterval(interval);
          window.updateContent.apply(null, window.pendingUpdate || args);
        } else if (attempts >= 20) {
          clearInterval(interval);
        }
      }, 10);
    }
  })();`;

  const updatePromise = omnibarPopupView.webContents.executeJavaScript(updateScript);
  if (siteSettings) {
    // The popup is keyboard usable from the moment it opens: give the overlay
    // focus so Tab, arrow keys and Escape reach its controls.
    updatePromise.then(() => {
      if (state.isOmnibarPopupVisible && state.activeOmnibarPopupType === 'site-settings' &&
          omnibarPopupView.webContents && !omnibarPopupView.webContents.isDestroyed()) {
        try { omnibarPopupView.webContents.focus(); } catch (e) {}
      }
    }).catch((err) => {
      console.error('[OmnibarPopup] executeJavaScript failed:', err);
      state.omnibarPopupView = null;
      hideOmnibarPopup(win);
    });
  } else {
    updatePromise.catch((err) => {
      console.error('[OmnibarPopup] executeJavaScript failed:', err);
      state.omnibarPopupView = null;
      hideOmnibarPopup(win);
    });
  }
}

function initContextMenuOverlay(win, state) {
  if (state.contextMenuView && state.contextMenuView.webContents && !state.contextMenuView.webContents.isDestroyed()) return;
  state.contextMenuView = null;
  state.isContextMenuViewLoaded = false;
  state.isContextMenuVisible = false;
  state.pendingContextMenu = null;
}

function ensureContextMenuOverlay(win, state) {
  if (state.contextMenuView && state.contextMenuView.webContents && !state.contextMenuView.webContents.isDestroyed()) return state.contextMenuView;
  clearOverlayTeardown(state, 'contextMenu');
  state.isContextMenuViewLoaded = false;
  state.contextMenuView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      preload: path.join(__dirname, '..', 'context-menu-preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  lockNavigation(state.contextMenuView.webContents);
  state.contextMenuView.setBackgroundColor('#00000000');
  if (typeof state.contextMenuView.setIgnoreMouseEvents === 'function') {
    state.contextMenuView.setIgnoreMouseEvents(true, { forward: true });
  }
  state.isContextMenuViewLoaded = false;

  const popupHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.gstatic.com; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:;">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; -webkit-user-select: none; }
    /* Tokens and components: napture/styles/design-system.css */
    ${getDesignSystemCss()}
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: transparent !important;
      margin: 0;
      padding: 0;
    }
    #menuRoot {
      position: absolute;
      inset: 0;
    }
    /* The overlay is sized to the parent menu plus its nested panel. */
    .nb-menu {
      position: absolute;
      top: 0;
      left: 0;
      width: ${MENU_GEOMETRY.width}px;
      height: auto;
      transform-origin: top left;
      animation: nb-pop-in var(--nb-duration-fast) var(--nb-ease-out);
    }
    .nb-menu--submenu {
      left: ${MENU_GEOMETRY.width + MENU_GEOMETRY.submenuGap}px;
      z-index: 1;
    }
    .nb-menu__icon .container-swatch {
      display: inline-block;
      width: 10px;
      height: 10px;
      border-radius: var(--nb-radius-full);
    }
    .nb-menu__icon .container-swatch.is-none {
      background: transparent;
      border: 1px dashed var(--nb-border-strong);
    }
    /* A row being dragged, and the row that would receive it. */
    .nb-menu__item.is-dragging { opacity: 0.5; }
    .nb-menu__item.is-drop-target { background: var(--nb-popup-hover); }
    /* Near the right edge the parent stays under the pointer and the nested
       panel opens to its left. */
    body[data-submenu-side="left"] .nb-menu {
      left: ${MENU_GEOMETRY.width + MENU_GEOMETRY.submenuGap}px;
    }
    body[data-submenu-side="left"] .nb-menu--submenu {
      left: 0;
    }
    .nb-menu.is-hidden {
      display: none !important;
    }
  </style>
</head>
<body>
  <div id="menuRoot">
    <div class="nb-menu" id="menuContainer" role="menu"></div>
    <div class="nb-menu nb-menu--submenu is-hidden" id="submenuContainer" role="menu"></div>
  </div>
  ${getAlphaSafeBlurScript()}
  ${getFaviconContrastScript()}
  <script>
    const POPUP_TOKENS = ${JSON.stringify(sitePalette.POPUP_TOKENS)};
    const MENU_STEP = ${MENU_GEOMETRY.submenuGap + MENU_GEOMETRY.width};
    let menuDepthLevels = 0;
    let hoverCloseEnabled = false;
    let menuPointerInside = false;
    // Report menu hover to the main process so a hover-opened folder menu is
    // not dismissed while the pointer is moving through it.
    function reportMenuHover(hovered) {
      if (menuPointerInside === hovered) return;
      menuPointerInside = hovered;
      if (window.naptureAPI && window.naptureAPI.setContextMenuHovered) {
        window.naptureAPI.setContextMenuHovered(hovered);
      }
    }

    function triggerAction(index) {
      if (window.naptureAPI && window.naptureAPI.contextMenuAction) {
        window.naptureAPI.contextMenuAction(index);
      }
    }

    // Light favicons in menu rows get the same dark plate as tab favicons.
    var menuFaviconContrast = (window.NaptureFaviconContrast && window.naptureAPI && typeof window.naptureAPI.loadFaviconImage === 'function')
      ? window.NaptureFaviconContrast.createFaviconContrastController({
          loadImage: function(url) { return window.naptureAPI.loadFaviconImage(url); }
        })
      : null;
    function applyMenuFaviconContrast(root) {
      if (!menuFaviconContrast || !root || typeof root.querySelectorAll !== 'function') return;
      var icons = root.querySelectorAll('.nb-menu__icon');
      for (var i = 0; i < icons.length; i++) {
        var img = icons[i].querySelector('img');
        menuFaviconContrast.apply(icons[i], img ? img.getAttribute('src') : null);
      }
    }
    // Every nesting level gets its own panel, so Download Media › Audio › MP3 ›
    // 192 kbps works. Panels are created on demand and positioned from the
    // depth the main process reserved room for.
    function rootMenu() {
      return document.getElementById('menuContainer');
    }
    function panelForLevel(level) {
      if (level <= 0) return rootMenu();
      return document.getElementById(level === 1 ? 'submenuContainer' : 'submenuContainer' + level);
    }
    function panelFor(level) {
      const existing = panelForLevel(level);
      if (existing) return existing;
      const host = document.getElementById('menuRoot');
      if (!host) return null;
      const panel = document.createElement('div');
      panel.className = 'nb-menu nb-menu--submenu is-hidden';
      panel.id = 'submenuContainer' + level;
      panel.setAttribute('role', 'menu');
      host.appendChild(panel);
      return panel;
    }
    function placePanel(panel, level) {
      if (!panel) return;
      panel.dataset.level = String(level);
      const side = document.body.getAttribute('data-submenu-side') === 'left' ? 'left' : 'right';
      const left = side === 'left' ? (menuDepthLevels - level) * MENU_STEP : level * MENU_STEP;
      panel.style.left = left + 'px';
    }
    function levelOf(item) {
      const panel = item ? item.closest('.nb-menu') : null;
      return panel && panel.dataset.level ? Number(panel.dataset.level) : 0;
    }
    function clearExpanded() {
      document.querySelectorAll('.nb-menu__item[aria-expanded="true"]').forEach(function(el) {
        el.setAttribute('aria-expanded', 'false');
      });
    }
    function closeFrom(level) {
      for (let l = Math.max(1, level); l <= menuDepthLevels; l++) {
        const panel = panelForLevel(l);
        if (!panel) continue;
        panel.classList.add('is-hidden');
        panel.innerHTML = '';
      }
      clearExpanded();
    }
    function closeSubmenu() {
      closeFrom(1);
    }
    function openSubmenu(index, item) {
      const data = (window.__submenus || [])[index];
      const level = levelOf(item);
      const panel = panelFor(level + 1);
      if (!data || !panel) return;
      if (item.getAttribute('aria-expanded') === 'true') return;
      closeFrom(level + 2);
      panel.innerHTML = data.html;
      applyMenuFaviconContrast(panel);
      placePanel(panel, level + 1);
      panel.classList.remove('is-hidden');
      // Line the panel up with the row that opened it, inside this overlay.
      // The parent panel's offset matters too: a menu anchored above a bottom
      // bar is bottom-aligned, not at the top of the overlay.
      const parentPanel = panelForLevel(level);
      const parentTop = parentPanel ? parentPanel.offsetTop : 0;
      const maxTop = Math.max(0, window.innerHeight - panel.offsetHeight);
      panel.style.top = Math.max(0, Math.min(parentTop + item.offsetTop, maxTop)) + 'px';
      clearExpanded();
      item.setAttribute('aria-expanded', 'true');
    }
    window.hideContent = function() {
      const container = document.getElementById('menuContainer');
      closeSubmenu();
      if (container) container.classList.add('is-hidden');
    };
    window.__submenus = [];
    window.pendingUpdate = null;
    // The design system owns the skin; the palette carries the page tone.
    window.updateContent = function(html, isLight, palette, submenus, submenuSide, depth, hoverClose, alignBottom) {
      window.pendingUpdate = null;
      const container = document.getElementById('menuContainer');
      if (!container) return;

      document.documentElement.setAttribute('data-nb-theme', isLight ? 'light' : 'dark');
      document.body.setAttribute('data-submenu-side', submenuSide === 'left' ? 'left' : 'right');
      POPUP_TOKENS.forEach(function(name) {
        document.documentElement.style.removeProperty(name);
      });
      if (palette) {
        Object.keys(palette).forEach(function(name) {
          document.documentElement.style.setProperty(name, palette[name]);
        });
      }

      window.__submenus = Array.isArray(submenus) ? submenus : [];
      menuDepthLevels = Number(depth) > 0 ? Number(depth) : (window.__submenus.length ? 1 : 0);
      // Panels left over from a deeper previous menu must not resurface.
      for (let l = menuDepthLevels + 1; l <= 8; l++) {
        const stale = panelForLevel(l);
        if (!stale) continue;
        stale.classList.add('is-hidden');
        stale.innerHTML = '';
      }
      closeSubmenu();
      container.innerHTML = html;
      applyMenuFaviconContrast(container);
      container.classList.remove('is-hidden');
      placePanel(container, 0);
      // The overlay is sized for the parent menu plus its nested panels. When
      // it was anchored above a bottom bar, bottom-align the parent so it sits
      // just above that bar while the nested panels use the room above.
      container.style.top = alignBottom
        ? Math.max(0, window.innerHeight - container.offsetHeight) + 'px'
        : '0px';
      hoverCloseEnabled = !!hoverClose;
      menuPointerInside = false;
    };
    if (window.pendingUpdate) {
      window.updateContent.apply(null, window.pendingUpdate);
    }

    // One listener covers the parent menu and every nested panel.
    const menuRoot = document.getElementById('menuRoot');
    if (menuRoot) {
      menuRoot.addEventListener('pointerover', function(event) {
        const item = event.target.closest('.nb-menu__item');
        if (!item) return;
        if (item.classList.contains('is-disabled')) {
          closeFrom(levelOf(item) + 1);
          return;
        }
        if (item.dataset.submenu !== undefined) {
          openSubmenu(Number(item.dataset.submenu), item);
        } else {
          closeFrom(levelOf(item) + 1);
        }
      });
      menuRoot.addEventListener('click', function(event) {
        const item = event.target.closest('.nb-menu__item.has-submenu');
        if (!item) return;
        event.preventDefault();
        if (item.getAttribute('aria-expanded') === 'true') {
          closeFrom(levelOf(item) + 1);
        } else {
          openSubmenu(Number(item.dataset.submenu), item);
        }
      });
    }

    // Folder menu rows can be dragged. This overlay is its own view, so a drop
    // here cannot reach the bookmarks bar as a native drop: report the pointer
    // and the row under it, and the chrome window applies the move.
    let menuDragId = null;
    let menuDragRow = null;
    let menuDragTarget = null;

    function clearMenuDragTarget() {
      menuDragTarget = null;
      document.querySelectorAll('.nb-menu__item.is-drop-target').forEach(function(el) {
        el.classList.remove('is-drop-target');
      });
    }

    function reportMenuDrag(phase, event, target, dragId) {
      const id = dragId || menuDragId;
      if (!id || !window.naptureAPI || typeof window.naptureAPI.bookmarkMenuDrag !== 'function') return;
      window.naptureAPI.bookmarkMenuDrag({
        id: id,
        phase: phase,
        screenX: event.screenX,
        screenY: event.screenY,
        menuTarget: target && target.id ? { id: target.id, position: target.position } : null
      });
    }

    function menuRowPosition(row, event) {
      const rect = row.getBoundingClientRect();
      const relY = event.clientY - rect.top;
      if (rect.height > 0 && relY > rect.height * 0.25 && relY < rect.height * 0.75) return 'inside';
      if (rect.height > 0 && relY >= rect.height * 0.5) return 'after';
      return 'before';
    }

    document.addEventListener('dragstart', function(event) {
      const row = event.target && event.target.closest ? event.target.closest('.nb-menu__item[data-bookmark-id]') : null;
      if (!row) return;
      menuDragId = row.getAttribute('data-bookmark-id');
      menuDragRow = row;
      clearMenuDragTarget();
      row.classList.add('is-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        try { event.dataTransfer.setData('text/plain', menuDragId); } catch (err) {}
      }
      reportMenuDrag('move', event, null);
    });

    document.addEventListener('dragover', function(event) {
      if (!menuDragId) return;
      if (event.preventDefault) event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      const row = event.target && event.target.closest ? event.target.closest('.nb-menu__item[data-bookmark-id]') : null;
      if (!row || row.getAttribute('data-bookmark-id') === menuDragId) {
        clearMenuDragTarget();
        return;
      }
      if (menuDragTarget && menuDragTarget.row === row) return;
      clearMenuDragTarget();
      menuDragTarget = { row: row, id: row.getAttribute('data-bookmark-id'), position: menuRowPosition(row, event) };
      row.classList.add('is-drop-target');
    });

    document.addEventListener('drag', function(event) {
      if (!menuDragId) return;
      reportMenuDrag('move', event, menuDragTarget);
    });

    document.addEventListener('dragend', function(event) {
      if (!menuDragId) return;
      const dragId = menuDragId;
      const target = menuDragTarget ? { id: menuDragTarget.id, position: menuDragTarget.position } : null;
      menuDragId = null;
      clearMenuDragTarget();
      if (menuDragRow) menuDragRow.classList.remove('is-dragging');
      menuDragRow = null;
      reportMenuDrag('end', event, target, dragId);
      triggerAction(-1);
    });

    // Hover-opened menus close as soon as the pointer leaves the menu; the
    // folder's own leave handler closes them when the pointer never entered.
    document.addEventListener('mouseenter', function() {
      if (hoverCloseEnabled) reportMenuHover(true);
    });
    // A menu that appears under the cursor may not emit mouseenter until the
    // pointer moves; any movement inside the menu counts as hovering it.
    document.addEventListener('pointermove', function() {
      if (hoverCloseEnabled) reportMenuHover(true);
    }, { passive: true });
    document.addEventListener('mouseleave', function() {
      // A drag that leaves the menu must keep the menu up until the drop lands.
      if (menuDragId) return;
      if (!hoverCloseEnabled) return;
      reportMenuHover(false);
      triggerAction(-1);
    });

    document.addEventListener('keydown', function(e) {
      if (e.key !== 'Escape') return;
      let deepest = 0;
      for (let l = menuDepthLevels; l >= 1; l--) {
        const panel = panelForLevel(l);
        if (panel && !panel.classList.contains('is-hidden')) {
          deepest = l;
          break;
        }
      }
      if (deepest > 0) closeFrom(deepest);
      else triggerAction(-1);
    });
    document.addEventListener('pointerdown', function(e) {
      if (!e.target.closest('.nb-menu__item')) {
        triggerAction(-1);
      }
    });
    document.addEventListener('contextmenu', function(e) {
      e.preventDefault();
      if (!e.target.closest('.nb-menu__item')) {
        triggerAction(-1);
      }
    });
  </script>
</body>
</html>`;

  state.contextMenuView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  if (win && win.contentView && win.contentView.children && !win.contentView.children.includes(state.contextMenuView)) {
    win.contentView.addChildView(state.contextMenuView);
  }
  raiseGlanceAbove(win);
  state.contextMenuView.webContents.once('did-finish-load', () => {
    state.isContextMenuViewLoaded = true;
    const pending = state.pendingContextMenu;
    state.pendingContextMenu = null;
    if (pending) {
      showCustomContextMenu(pending.template, pending.x, pending.y, pending.target, pending.options);
    }
  });
  state.contextMenuView.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(popupHtml));
}

function showCustomContextMenu(template, x, y, webContentsTarget, options) {
  let win = null;
  try {
    win = getWindowFromWebContents(webContentsTarget) || getMainWindow();
    if (!win || win.isDestroyed() || !Array.isArray(template) || template.length === 0) return;
    const state = getWindowState(win);
    if (!state) return;
    const hoverClose = !!(options && options.hoverClose);
    // A caller can anchor the menu to the panel it belongs to, so a brand menu
    // docked in the bottom bar opens above the bar instead of under the pointer.
    const placement = options && (options.placement === 'above' || options.placement === 'below')
      ? options.placement
      : null;
    const anchorRect = placement && options.anchor ? options.anchor : null;
    state.isContextMenuHovered = false;

    hideExtensionPopup(win);
    clearOverlayTeardown(state, 'contextMenu');
    if (!state.contextMenuView || !state.contextMenuView.webContents || state.contextMenuView.webContents.isDestroyed()) {
      state.contextMenuView = null;
      ensureContextMenuOverlay(win, state);
    }
    if (!state.isContextMenuViewLoaded) {
      state.pendingContextMenu = { template, x, y, target: webContentsTarget, options };
      return;
    }
    const contextMenuView = state.contextMenuView;
    if (!contextMenuView || !contextMenuView.webContents || contextMenuView.webContents.isDestroyed()) return;

    setContextMenuTarget(webContentsTarget);
    getContextMenuActions().clear();

    const submenus = [];
    let nextActionIndex = 0;

    const renderItems = (items) => {
      let html = '';
      let itemCount = 0;
      let dividerCount = 0;

      items.forEach((item) => {
        if (!item) return;
        if (item.type === 'separator') {
          dividerCount++;
          html += '<div class="nb-menu__divider" role="separator"></div>';
          return;
        }

        itemCount++;
        let label = item.label;
        if (!label && item.role) {
          if (item.role === 'selectAll') label = 'Select All';
          else label = item.role.charAt(0).toUpperCase() + item.role.slice(1);
        }
        if (!label) label = 'Item';
        const isDisabled = item.enabled === false;
        const children = Array.isArray(item.submenu) ? item.submenu.filter(Boolean) : [];
        const iconHtml = typeof item.icon === 'string' && item.icon
          ? `<span class="nb-menu__icon" aria-hidden="true">${item.icon}</span>`
          : '';
        // A bookmark row can be dragged out of the menu. Its id travels to the
        // chrome window, which owns the bookmarks bar and applies the move.
        const dragAttrs = item.bookmarkId
          ? ` data-bookmark-id="${escapeHtml(String(item.bookmarkId))}" draggable="true"`
          : '';

        if (children.length > 0) {
          // Reserve this panel's slot before rendering its rows: deeper panels
          // claim their own slots first, so capturing the index afterwards would
          // point every level at the same (deepest) panel.
          const submenuIndex = submenus.length;
          submenus.push({ html: '', height: 0 });
          const submenu = renderItems(children);
          submenus[submenuIndex] = { html: submenu.html, height: submenu.height };
          html += `
            <button type="button" class="nb-menu__item has-submenu${isDisabled ? ' is-disabled' : ''}" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-submenu="${submenuIndex}"${dragAttrs}${isDisabled ? ' aria-disabled="true"' : ''}>
              ${iconHtml}
              <span class="nb-menu__label">${escapeHtml(label)}</span>
              <span class="nb-menu__chevron" aria-hidden="true"></span>
            </button>
          `;
          return;
        }

        const actionIndex = nextActionIndex++;
        getContextMenuActions().set(actionIndex, item);
        const accelHtml = item.accelerator
          ? `<span class="nb-menu__meta">${escapeHtml(item.accelerator)}</span>`
          : '';

        html += `
          <button type="button" class="nb-menu__item${isDisabled ? ' is-disabled' : ''}" role="menuitem"${dragAttrs}${isDisabled ? ' aria-disabled="true"' : ''} onclick="if(!this.classList.contains('is-disabled')) { triggerAction(${actionIndex}); }">
            ${iconHtml}
            <span class="nb-menu__label">${escapeHtml(label)}</span>
            ${accelHtml}
          </button>
        `;
      });

      return {
        html,
        itemCount,
        dividerCount,
        height: menuOuterHeight(itemCount, dividerCount)
      };
    };

    const parentMenu = renderItems(template);
    const menuDepthCount = menuDepth(template);
    const hasSubmenus = menuDepthCount > 0;
    const menuStep = MENU_GEOMETRY.submenuGap + MENU_GEOMETRY.width;
    const menuWidth = menuDepthCount > 1 ? menuChainWidth(menuDepthCount) : menuOuterWidth(hasSubmenus);
    const menuHeight = Math.max(
      parentMenu.height,
      ...submenus.map((submenu) => submenu.height)
    );

    const themeColor = resolveStoredThemeColor(state.activeTabId);
    const pagePalette = sitePalette.buildSitePalette(themeColor);
    const isLight = pagePalette ? pagePalette.isLight : !nativeTheme.shouldUseDarkColors;
    const paletteTokens = pagePalette ? pagePalette.tokens : null;

    const winContentBounds = win.getContentBounds ? win.getContentBounds() : win.getBounds();
    const parentWidth = MENU_GEOMETRY.width;
    let finalX = typeof x === 'number' ? Math.round(x) : 100;
    let finalY = typeof y === 'number' ? Math.round(y) : 100;
    let submenuSide = 'right';

    // Keep the parent menu under the pointer. If a nested panel would run off
    // the right edge, reserve its width on the left instead.
    finalX = Math.max(8, Math.min(finalX, winContentBounds.width - parentWidth - 8));
    if (hasSubmenus && finalX + menuWidth > winContentBounds.width - 8) {
      const leftViewX = finalX - menuDepthCount * menuStep;
      if (leftViewX >= 8) {
        submenuSide = 'left';
        finalX = leftViewX;
      } else {
        finalX = Math.max(8, winContentBounds.width - menuWidth - 8);
      }
    }
    if (anchorRect) {
      const anchorTop = Number(anchorRect.top);
      const anchorBottom = Number(anchorRect.bottom);
      if (placement === 'above' && Number.isFinite(anchorTop)) {
        finalY = Math.round(anchorTop - menuHeight - 8);
      } else if (placement === 'below' && Number.isFinite(anchorBottom)) {
        finalY = Math.round(anchorBottom + 8);
      }
    }
    if (finalY + menuHeight > winContentBounds.height) {
      finalY = Math.max(8, winContentBounds.height - menuHeight - 8);
    }
    finalY = Math.max(8, finalY);

    if (win.contentView && win.contentView.children) {
      if (!win.contentView.children.includes(contextMenuView)) {
        win.contentView.addChildView(contextMenuView);
      } else {
        const idx = win.contentView.children.indexOf(contextMenuView);
        if (idx !== win.contentView.children.length - 1) {
          win.contentView.addChildView(contextMenuView);
        }
      }
    }
    const menuForGlance = typeof isGlanceContents === 'function' && isGlanceContents(webContentsTarget);
    if (!menuForGlance) raiseGlanceAbove(win);
    if (typeof contextMenuView.setIgnoreMouseEvents === 'function') {
      contextMenuView.setIgnoreMouseEvents(false);
    }
    contextMenuView.setBounds({ x: finalX, y: finalY, width: menuWidth, height: menuHeight });
    state.isContextMenuVisible = true;
    // A menu opened from the link bar sits beside it: keep the bar open and
    // stop its hover-close until the menu hides.
    if (state.activeOmnibarPopupType === 'linkbar' && state.omnibarPopupView &&
        state.omnibarPopupView.webContents && !state.omnibarPopupView.webContents.isDestroyed()) {
      state.omnibarPopupView.webContents.executeJavaScript(
        "if (window.setLinkbarContextMenuOpen) window.setLinkbarContextMenuOpen(true);"
      ).catch(() => {});
    }
    if (typeof contextMenuView.webContents.invalidate === 'function') {
      try { contextMenuView.webContents.invalidate(); } catch(e) {}
    }

    const argsArray = [
      parentMenu.html,
      isLight,
      paletteTokens,
      submenus.map((submenu) => ({ html: submenu.html })),
      submenuSide,
      menuDepthCount,
      hoverClose,
      // A menu reserved above a bottom bar is taller than its visible parent;
      // the popup hangs the parent at the bottom of that box so it stays near
      // the bar instead of floating at the top of the reserved space.
      placement === 'above'
    ];

    const updateScript = `(function() {
      const args = ${JSON.stringify(argsArray)};
      if (window.updateContent) {
        window.updateContent.apply(null, args);
      } else {
        window.pendingUpdate = args;
        let attempts = 0;
        const interval = setInterval(function() {
          attempts++;
          if (window.updateContent) {
            clearInterval(interval);
            window.updateContent.apply(null, window.pendingUpdate || args);
          } else if (attempts >= 20) {
            clearInterval(interval);
            if (window.naptureAPI && window.naptureAPI.contextMenuAction) {
              window.naptureAPI.contextMenuAction(-1);
            }
          }
        }, 10);
      }
    })();`;

    contextMenuView.webContents.executeJavaScript(updateScript).catch((err) => {
      console.error('[ContextMenu] executeJavaScript failed:', err);
      state.contextMenuView = null;
      hideContextMenu(win);
    });
  } catch (err) {
    console.error('[ContextMenu] showCustomContextMenu error:', err);
    if (win) hideContextMenu(win);
  }
}

// ---- Link-bar page actions: screenshot eyedropper overlay ----
// Settings has its own eyedropper, but the Page Actions menu lives in the chrome
// above the native page view. This overlay is a WebContentsView that sits in the
// tab's exact bounds, shows a frozen screenshot of the page, and reports the
// clicked pixel. That keeps sampling working regardless of page CSP, canvas
// tainting or cross-origin restrictions.
function initPageColorPickerOverlay(win, state) {
  if (state.pageColorPickerView && state.pageColorPickerView.webContents && !state.pageColorPickerView.webContents.isDestroyed()) return;
  state.pageColorPickerView = null;
  state.isPageColorPickerVisible = false;
  state.isPageColorPickerLoaded = false;
  state.pendingPageColorPicker = null;
  state.pageColorPickerUrl = '';
}

function ensurePageColorPickerOverlay(win, state) {
  if (state.pageColorPickerView && state.pageColorPickerView.webContents && !state.pageColorPickerView.webContents.isDestroyed()) {
    return state.pageColorPickerView;
  }
  clearOverlayTeardown(state, 'pageColor');
  state.isPageColorPickerLoaded = false;

  state.pageColorPickerView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      preload: path.join(__dirname, '..', 'page-color-picker-preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  lockNavigation(state.pageColorPickerView.webContents);
  state.pageColorPickerView.setBackgroundColor('#00000000');
  if (typeof state.pageColorPickerView.setIgnoreMouseEvents === 'function') {
    state.pageColorPickerView.setIgnoreMouseEvents(true, { forward: true });
  }
  state.pageColorPickerView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  if (win && win.contentView && win.contentView.children && !win.contentView.children.includes(state.pageColorPickerView)) {
    win.contentView.addChildView(state.pageColorPickerView);
  }
  raiseGlanceAbove(win);

  state.pageColorPickerView.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'page-color-picker.html'), { query: { lang: getAppLang() } })
    .then(() => {
      state.isPageColorPickerLoaded = true;
      if (state.pendingPageColorPicker) {
        const pending = state.pendingPageColorPicker;
        state.pendingPageColorPicker = null;
        showPageColorPicker(win, state, pending.view, pending.shot);
      }
    })
    .catch((err) => {
      console.error('[PageColorPicker] Failed to load overlay:', err);
      state.pageColorPickerView = null;
      state.isPageColorPickerVisible = false;
    });

  return state.pageColorPickerView;
}

function showPageColorPicker(win, state, view, shot) {
  if (!win || win.isDestroyed() || !state || !view) return;
  clearOverlayTeardown(state, 'pageColor');
  const overlay = ensurePageColorPickerOverlay(win, state);
  if (!overlay) return;
  if (!state.isPageColorPickerLoaded) {
    state.pendingPageColorPicker = { view, shot };
    return;
  }

  let bounds;
  try { bounds = view.getBounds(); } catch (e) { bounds = null; }
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
    try { bounds = state.lastViewportBounds; } catch (e) { bounds = null; }
  }
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;

  if (win.contentView && win.contentView.children) {
    if (!win.contentView.children.includes(overlay)) {
      win.contentView.addChildView(overlay);
    } else {
      const idx = win.contentView.children.indexOf(overlay);
      if (idx !== win.contentView.children.length - 1) {
        win.contentView.addChildView(overlay);
      }
    }
  }
  raiseGlanceAbove(win);
  if (typeof overlay.setIgnoreMouseEvents === 'function') {
    overlay.setIgnoreMouseEvents(false);
  }
  overlay.setBounds(bounds);
  state.isPageColorPickerVisible = true;
  state.pageColorPickerUrl = shot && shot.url ? shot.url : '';

  const payload = JSON.stringify(shot || {});
  // Build the call without a template literal: a URL containing a backtick must
  // not be able to terminate the injected script.
  overlay.webContents.executeJavaScript('window.showShot && window.showShot(' + payload + ');').catch((err) => {
    console.error('[PageColorPicker] Failed to show screenshot:', err);
  });
}

function hidePageColorPicker(win, state) {
  if (!win || win.isDestroyed() || !state || !state.pageColorPickerView) return;
  const wasVisible = !!state.isPageColorPickerVisible;
  state.isPageColorPickerVisible = false;
  state.pageColorPickerUrl = '';
  state.pendingPageColorPicker = null;
  try {
    state.pageColorPickerView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    if (typeof state.pageColorPickerView.setIgnoreMouseEvents === 'function') {
      state.pageColorPickerView.setIgnoreMouseEvents(true, { forward: true });
    }
  } catch (e) {}
  if (wasVisible) {
    const activeView = getActiveView(win);
    if (activeView && activeView.webContents && !activeView.webContents.isDestroyed()) {
      try { activeView.webContents.focus(); } catch (e) {}
    }
  }
  scheduleOverlayTeardown(win, state, 'pageColor');
}

// ---- Site permission prompts (media, location, notifications, clipboard, ----
// ---- Bluetooth, Encrypted Media, NFC) ----
// The card is a WebContentsView floating above the page, like the eyedropper
// overlay, so it is never covered by the native page view and never affects
// page layout. Requests are queued per window: one prompt is visible at a time.
let permissionPromptSequence = 0;

function initPermissionPromptOverlay(win, state) {
  if (state.permissionPromptView && state.permissionPromptView.webContents && !state.permissionPromptView.webContents.isDestroyed()) return;
  state.permissionPromptView = null;
  state.isPermissionPromptLoaded = false;
  state.permissionPromptHeight = 0;
  state.permissionPromptQueue = [];
  state.activePermissionPrompt = null;
}

function ensurePermissionPromptOverlay(win, state) {
  if (state.permissionPromptView && state.permissionPromptView.webContents && !state.permissionPromptView.webContents.isDestroyed()) {
    return state.permissionPromptView;
  }
  if (!win || win.isDestroyed() || !win.contentView) return null;

  const view = new WebContentsView({
    webPreferences: {
      sandbox: true,
      preload: path.join(__dirname, '..', 'permission-prompt-preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  lockNavigation(view.webContents);
  state.permissionPromptView = view;
  state.isPermissionPromptLoaded = false;
  view.setBackgroundColor('#00000000');
  try { view.setBorderRadius(16); } catch (e) {}
  view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  win.contentView.addChildView(view);
  raiseGlanceAbove(win);

  view.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'permission-prompt.html'), { query: { lang: getAppLang() } })
    .then(() => {
      if (state.permissionPromptView !== view) return;
      state.isPermissionPromptLoaded = true;
      sendActivePermissionPrompt(win, state);
    })
    .catch((err) => {
      console.error('[PermissionPrompt] Failed to load overlay:', err);
      if (state.permissionPromptView === view) {
        state.permissionPromptView = null;
        state.isPermissionPromptLoaded = false;
      }
      cancelActivePermissionPrompt(win, state);
    });

  return view;
}

function isPermissionPromptWebContents(target) {
  if (!target) return false;
  for (const win of browserWindows) {
    if (win.isDestroyed()) continue;
    const state = getWindowState(win);
    if (state && state.permissionPromptView && !state.permissionPromptView.webContents.isDestroyed()
      && state.permissionPromptView.webContents === target) return true;
  }
  return false;
}

function permissionPromptLabel(kind, names) {
  if (kind === 'camera') {
    return names.includes('microphone')
      ? { label: t('permission_use_camera_and_microphone'), template: '' }
      : { label: t('permission_use_cameras', { count: 1 }), template: t('permission_use_cameras', { count: '{count}' }) };
  }
  if (kind === 'microphone') {
    return { label: t('permission_use_microphones', { count: 1 }), template: t('permission_use_microphones', { count: '{count}' }) };
  }
  if (kind === 'screen') return { label: t('permission_share_screen_label'), template: '' };
  if (kind === 'notifications') return { label: t('permission_show_notifications'), template: '' };
  if (kind === 'geolocation') return { label: t('permission_know_location'), template: '' };
  if (kind === 'clipboard') return { label: t('permission_read_clipboard'), template: '' };
  if (kind === 'bluetooth') return { label: t('permission_use_bluetooth'), template: '' };
  if (kind === 'encrypted-media') return { label: t('permission_play_protected_content'), template: '' };
  if (kind === 'nfc') return { label: t('permission_use_nfc'), template: '' };
  return { label: '', template: '' };
}

function isExtensionInstallPrompt(request) {
  return !!(request && request.prompt && request.prompt.kind === 'extension-install');
}

function buildPermissionPromptPayload(request) {
  const installPrompt = isExtensionInstallPrompt(request);
  const config = permissionPrompts.PERMISSION_KINDS[request.prompt.kind] || {};
  const text = installPrompt
    ? { label: t('extension_install_prompt_label', { name: request.extensionName || '' }), template: '' }
    : permissionPromptLabel(request.prompt.kind, request.prompt.names);
  return {
    requestId: request.id,
    host: request.host,
    kind: request.prompt.kind,
    deviceKind: installPrompt ? '' : (config.deviceKind || ''),
    choices: installPrompt ? ['cancel', 'install'] : (request.prompt.choices || config.choices || ['block', 'allow']),
    // Only the screen prompt needs the tab list; it is empty for every other kind.
    tabs: installPrompt ? [] : (Array.isArray(request.tabs) ? request.tabs : []),
    label: text.label,
    labelTemplate: text.template,
    labels: {
      wantsTo: installPrompt ? t('extension_install_prompt_wants_to') : t('permission_wants_to'),
      allow: t('permission_allow'),
      block: t('permission_block'),
      install: t('extension_install_btn'),
      allowWhileVisiting: t('permission_allow_while_visiting'),
      allowOnce: t('permission_allow_once'),
      neverAllow: t('permission_never_allow'),
      preview: t('permission_preview'),
      stopPreview: t('permission_stop_preview'),
      systemDefault: t('permission_system_default'),
      camera: t('permission_camera'),
      microphone: t('permission_microphone'),
      device: t('permission_device'),
      close: t('permission_prompt_close'),
      shareScreen: t('permission_share_your_screen'),
      shareTab: t('permission_share_napture_tab'),
      chooseTab: t('permission_select_tab'),
      noTabs: t('permission_no_shareable_tabs'),
      cancel: t('permission_cancel')
    }
  };
}

function sendActivePermissionPrompt(win, state) {
  const view = state.permissionPromptView;
  const request = state.activePermissionPrompt;
  if (!win || win.isDestroyed() || !view || !request) return;
  if (!state.isPermissionPromptLoaded || view.webContents.isDestroyed()) return;
  try {
    view.webContents.send('permission-prompt:show', buildPermissionPromptPayload(request));
  } catch (e) {
    return;
  }
  layoutPermissionPrompt(win, state);
  try { view.webContents.focus(); } catch (e) {}
}

function layoutPermissionPrompt(win, state) {
  const view = state.permissionPromptView;
  if (!win || win.isDestroyed() || !view || !state.activePermissionPrompt) return;

  let base = null;
  const activeView = getActiveView(win);
  if (activeView) {
    try { base = activeView.getBounds(); } catch (e) { base = null; }
  }
  if (!base && state.lastViewportBounds) base = state.lastViewportBounds;
  if (!base) {
    const bounds = win.getContentBounds();
    base = { x: 0, y: 52, width: bounds.width, height: Math.max(1, bounds.height - 64) };
  }
  if (!base || base.width <= 0 || base.height <= 0) return;

  const width = Math.min(372, Math.max(240, base.width - 16));
  const measured = Number(state.permissionPromptHeight) || 240;
  const height = Math.max(160, Math.min(measured, Math.max(160, base.height - 16)));
  const x = Math.max(base.x + 8, base.x + base.width - width - 8);
  const y = base.y + 8;

  try {
    if (win.contentView && win.contentView.children) {
      const children = win.contentView.children;
      if (!children.includes(view) || children[children.length - 1] !== view) {
        win.contentView.addChildView(view);
      }
    }
    view.setBounds({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });
  } catch (e) {}
  raiseGlanceAbove(win);
}

function destroyPermissionPromptView(win, state) {
  const view = state.permissionPromptView;
  state.permissionPromptView = null;
  state.isPermissionPromptLoaded = false;
  state.permissionPromptHeight = 0;
  if (!view) return;
  try {
    if (win && !win.isDestroyed() && win.contentView && win.contentView.children && win.contentView.children.includes(view)) {
      win.contentView.removeChildView(view);
    }
  } catch (e) {}
  try {
    if (view.webContents && !view.webContents.isDestroyed()) view.webContents.destroy();
  } catch (e) {}
  if (win && !win.isDestroyed()) {
    const active = getActiveView(win);
    if (active && active.webContents && !active.webContents.isDestroyed()) {
      try { active.webContents.focus(); } catch (e) {}
    }
  }
}

function showNextPermissionPrompt(win, state) {
  if (!win || win.isDestroyed() || !state) return;
  if (state.activePermissionPrompt) return;

  // An earlier answer in the same batch (or in Settings) may already cover the
  // queued request; resolve those instead of asking the same question twice.
  while (state.permissionPromptQueue.length > 0) {
    const next = state.permissionPromptQueue.shift();
    if (!next || next.settled) continue;
    if (!isExtensionInstallPrompt(next)) {
      const decision = storedPermissionDecision(next.origin, next.prompt.names, next.containerId);
      if (decision === 'block') {
        settlePermissionRequest(next, false);
        continue;
      }
      if (decision === 'allow' || hasEphemeralPermission(next.webContents, next.origin, next.prompt.names)) {
        for (const name of next.prompt.names) recordSitePermission(next.origin, name, next.containerId, 'allow');
        settlePermissionRequest(next, true);
        continue;
      }
    }
    state.activePermissionPrompt = next;
    break;
  }

  if (!state.activePermissionPrompt) {
    destroyPermissionPromptView(win, state);
    return;
  }
  ensurePermissionPromptOverlay(win, state);
  if (state.isPermissionPromptLoaded) sendActivePermissionPrompt(win, state);
}

function settlePermissionRequest(request, result) {
  if (!request || request.settled) return false;
  request.settled = true;
  if (request.cleanup) {
    try { request.cleanup(); } catch (e) {}
    request.cleanup = null;
  }
  // Booleans for ordinary prompts; the screen prompt resolves with its source.
  try { request.resolve(result); } catch (e) {}
  return true;
}

function cleanupPermissionRequest(request) {
  return settlePermissionRequest(request, false);
}

function cancelPermissionRequest(request) {
  if (!request || request.settled) return;
  const win = request.win;
  const state = win && !win.isDestroyed() ? getWindowState(win) : null;

  if (state && state.activePermissionPrompt === request) {
    state.activePermissionPrompt = null;
    cleanupPermissionRequest(request);
    destroyPermissionPromptView(win, state);
    showNextPermissionPrompt(win, state);
    return;
  }
  if (state) {
    const index = state.permissionPromptQueue.indexOf(request);
    if (index !== -1) state.permissionPromptQueue.splice(index, 1);
  }
  cleanupPermissionRequest(request);
}

function cancelActivePermissionPrompt(win, state) {
  if (!state || !state.activePermissionPrompt) return;
  const request = state.activePermissionPrompt;
  state.activePermissionPrompt = null;
  cleanupPermissionRequest(request);
  destroyPermissionPromptView(win, state);
  showNextPermissionPrompt(win, state);
}

function requestSitePermissionDecision(win, webContents, origin, containerId, prompt, options) {
  return new Promise((resolve) => {
    const state = getWindowState(win);
    if (!state) {
      resolve(false);
      return;
    }
    const request = {
      id: ++permissionPromptSequence,
      win,
      webContents,
      origin,
      host: (options && typeof options.host === 'string' && options.host) || siteData.normalizeHost(origin),
      containerId,
      prompt,
      tabs: Array.isArray(options && options.tabs) ? options.tabs : [],
      // Dev-console previews show the prompt without touching the per-site
      // decisions Settings displays.
      dev: !!(options && options.dev),
      resolve,
      settled: false,
      cleanup: null
    };

    const onNavigate = (event, url, isInPlace, isMainFrame) => {
      if (isMainFrame) cancelPermissionRequest(request);
    };
    const onDestroyed = () => cancelPermissionRequest(request);
    request.cleanup = () => {
      try { webContents.removeListener('did-start-navigation', onNavigate); } catch (e) {}
      try { webContents.removeListener('destroyed', onDestroyed); } catch (e) {}
    };
    try { webContents.on('did-start-navigation', onNavigate); } catch (e) {}
    try { webContents.once('destroyed', onDestroyed); } catch (e) {}

    state.permissionPromptQueue.push(request);
    showNextPermissionPrompt(win, state);
  });
}

function requestExtensionInstallPrompt(win, webContents, info) {
  return new Promise((resolve) => {
    const state = getWindowState(win);
    if (!state || !info || !info.id) {
      resolve(false);
      return;
    }
    const duplicate = state.permissionPromptQueue.concat(state.activePermissionPrompt ? [state.activePermissionPrompt] : [])
      .some((entry) => entry && !entry.settled && isExtensionInstallPrompt(entry) && entry.extensionId === info.id);
    if (duplicate) {
      resolve(false);
      return;
    }
    const request = {
      id: ++permissionPromptSequence,
      win,
      webContents,
      origin: '',
      host: t('extension_store_name'),
      containerId: '',
      prompt: { kind: 'extension-install', names: ['extension-install'], choices: ['cancel', 'install'] },
      extensionId: info.id,
      extensionName: info.name || info.id,
      tabs: [],
      dev: false,
      resolve,
      settled: false,
      cleanup: null
    };

    const onNavigate = (event, url, isInPlace, isMainFrame) => {
      if (isMainFrame) cancelPermissionRequest(request);
    };
    const onDestroyed = () => cancelPermissionRequest(request);
    request.cleanup = () => {
      try { webContents.removeListener('did-start-navigation', onNavigate); } catch (e) {}
      try { webContents.removeListener('destroyed', onDestroyed); } catch (e) {}
    };
    try { webContents.on('did-start-navigation', onNavigate); } catch (e) {}
    try { webContents.once('destroyed', onDestroyed); } catch (e) {}

    state.permissionPromptQueue.push(request);
    showNextPermissionPrompt(win, state);
  });
}

function respondToPermissionPrompt(win, state, payload) {
  const request = state && state.activePermissionPrompt;
  if (!request || !payload) return;
  if (Number(payload.requestId) !== request.id) return;
  if (isExtensionInstallPrompt(request)) {
    const choice = payload.choice;
    if (choice !== 'install' && choice !== 'cancel' && choice !== 'dismiss') return;
    state.activePermissionPrompt = null;
    settlePermissionRequest(request, choice);
    destroyPermissionPromptView(win, state);
    showNextPermissionPrompt(win, state);
    return choice === 'install';
  }
  if (!permissionPrompts.isValidAnswer(payload.choice, request.prompt.kind)) return;

  let result = false;
  const names = request.prompt.names || [];
  if (payload.choice === 'allow') {
    if (request.prompt.kind === 'screen') {
      // A share with no usable source is not an answer; keep the card open so
      // the user can pick again.
      result = permissionPrompts.normalizeDisplaySource(payload);
      if (!result) return;
    } else {
      if (!request.dev) {
        for (const name of names) recordSitePermission(request.origin, name, request.containerId, 'allow');
      }
      result = true;
    }
  } else if (payload.choice === 'once') {
    if (!request.dev) grantEphemeralPermission(request.webContents, request.origin, names);
    result = true;
  } else if (payload.choice === 'block') {
    if (!request.dev) {
      for (const name of names) recordSitePermission(request.origin, name, request.containerId, 'block');
    }
  }

  state.activePermissionPrompt = null;
  settlePermissionRequest(request, result);
  destroyPermissionPromptView(win, state);
  showNextPermissionPrompt(win, state);
  return result;
}

ipcMain.on('permission-prompt:respond', (event, payload) => {
  const win = getWindowFromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state || !state.permissionPromptView) return;
  if (event.sender !== state.permissionPromptView.webContents) return;
  respondToPermissionPrompt(win, state, payload);
});

ipcMain.on('permission-prompt:resize', (event, height) => {
  const win = getWindowFromWebContents(event.sender);
  const state = getWindowState(win);
  if (!win || !state || !state.permissionPromptView) return;
  if (event.sender !== state.permissionPromptView.webContents) return;
  const value = Number(height);
  if (!Number.isFinite(value) || value <= 0) return;
  state.permissionPromptHeight = Math.round(value);
  layoutPermissionPrompt(win, state);
});

function getPageActionTarget(event) {
  const win = getWindowFromWebContents(event.sender);
  if (!win || win.isDestroyed()) return null;
  const state = getWindowState(win);
  const view = getActiveView(win);
  if (!state || !view || !view.webContents || view.webContents.isDestroyed()) return null;
  let url = '';
  try { url = view.webContents.getURL(); } catch (e) {}
  if (!url || isWelcomeUrl(url) || url.startsWith('napture://') || url.startsWith('about:')) return null;
  return { win, state, view, url };
}

  return {
    hideSuggestionsView,
    hideContextMenu,
    hideOmnibarPopup,
    dismissPagePopups,
    clearOverlayTeardown,
    scheduleOverlayTeardown,
    initOmnibarPopupOverlay,
    ensureOmnibarPopupOverlay,
    showOmnibarPopup,
    refreshDownloadsPopup,
    positionOmnibarPopup,
    activeWidgetPopupPosition,
    initContextMenuOverlay,
    ensureContextMenuOverlay,
    showCustomContextMenu,
    initPageColorPickerOverlay,
    ensurePageColorPickerOverlay,
    showPageColorPicker,
    hidePageColorPicker,
    initPermissionPromptOverlay,
    ensurePermissionPromptOverlay,
    isPermissionPromptWebContents,
    permissionPromptLabel,
    buildPermissionPromptPayload,
    sendActivePermissionPrompt,
    layoutPermissionPrompt,
    destroyPermissionPromptView,
    showNextPermissionPrompt,
    settlePermissionRequest,
    cleanupPermissionRequest,
    cancelPermissionRequest,
    cancelActivePermissionPrompt,
    requestSitePermissionDecision,
    requestExtensionInstallPrompt,
    respondToPermissionPrompt,
    getPageActionTarget
  };
};
