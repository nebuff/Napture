// Three-dot page menu IPC: color picking, inspect, view-source, save-as and
// reader mode. The page target resolution and overlay/window helpers stay in
// the main process and are injected.
module.exports = function registerPageActionsIpc(deps) {
  const {
    ipcMain,
    getPageActionTarget,
    getWindowFromWebContents,
    getWindowState,
    getWindowByTabId,
    getTabContainerId,
    hideContextMenu,
    hideOmnibarPopup,
    showPageColorPicker,
    hidePageColorPicker,
    customBackgroundRules,
    readCustomBackgroundRules,
    getSetting,
    getCustomPageBackground,
    tabThemeColors,
    resolveCachedThemeColor,
    resolveStoredThemeColor,
    applyForceDarkToDynamicColor,
    tabViews,
    t,
    buildReaderModeScript,
    readReaderModePreferences,
    saveReaderModePreferences,
    sendReaderModeState,
    findTabIdForWebContents
  } = deps;

  ipcMain.handle('start-page-color-pick', async (event) => {
    const target = getPageActionTarget(event);
    if (!target) return { error: 'Open a website tab first, then pick a color from it.' };
    const { win, state, view, url } = target;
    try {
      hideContextMenu(win);
      hideOmnibarPopup(win);
      const image = await view.webContents.capturePage();
      if (!image || image.isEmpty()) {
        return { error: 'The page could not be captured. Open a website tab and try again.' };
      }
      const size = image.getSize();
      const existingRule = customBackgroundRules.findRuleForUrl(readCustomBackgroundRules(), url);
      showPageColorPicker(win, state, view, {
        dataUrl: image.toDataURL(),
        url,
        width: size.width,
        height: size.height,
        includeSubdomains: !!(existingRule && existingRule.includeSubdomains)
      });
      return { ok: true };
    } catch (e) {
      return { error: 'The page could not be captured. Open a website tab and try again.' };
    }
  });

  ipcMain.on('finish-page-color-pick', (event, payload) => {
    const win = getWindowFromWebContents(event.sender);
    const state = getWindowState(win);
    if (!win || !state || !state.pageColorPickerView) return;
    if (event.sender !== state.pageColorPickerView.webContents) return;
    const color = customBackgroundRules.normalizeColor(payload && payload.color);
    if (!color) return;
    const url = state.pageColorPickerUrl || '';
    if (!url) return;
    hidePageColorPicker(win, state);
    try {
      win.webContents.send('page-color-picked', {
        url,
        color,
        includeSubdomains: !!(payload && payload.includeSubdomains)
      });
    } catch (e) {}
  });

  ipcMain.on('cancel-page-color-pick', (event) => {
    const win = getWindowFromWebContents(event.sender);
    const state = getWindowState(win);
    if (!win || !state || !state.pageColorPickerView) return;
    if (event.sender !== state.pageColorPickerView.webContents) return;
    hidePageColorPicker(win, state);
  });

  ipcMain.handle('inspect-active-tab', (event) => {
    const target = getPageActionTarget(event);
    if (!target) return false;
    try {
      const contents = target.view.webContents;
      if (typeof contents.isDevToolsOpened === 'function' && contents.isDevToolsOpened()) {
        contents.focus();
        return true;
      }
      contents.openDevTools({ mode: 'detach' });
      return true;
    } catch (e) {
      return false;
    }
  });

  ipcMain.handle('page-actions-view-source', (event) => {
    const target = getPageActionTarget(event);
    if (!target) return false;
    try {
      const sourceUrl = /^(https?|file):/i.test(target.url) ? `view-source:${target.url}` : target.url;
      target.win.webContents.send('open-url-in-new-tab', {
        url: sourceUrl,
        containerId: getTabContainerId(target.state.activeTabId)
      });
      return true;
    } catch (e) {
      return false;
    }
  });

  ipcMain.handle('page-actions-save-as', (event) => {
    const target = getPageActionTarget(event);
    if (!target) return false;
    try {
      target.view.webContents.downloadURL(target.url);
      return true;
    } catch (e) {
      return false;
    }
  });

  // The tone the reader view should adopt: a custom per-site rule wins, then the
  // tone the page already reported. The master Dynamic Background toggle turns
  // the whole thing off, exactly like the chrome tint.
  function getReaderThemeColor(tabId, contents) {
    try {
      if (getSetting('dynamicBackground', true) === false) return null;
    } catch (e) {}
    let url = '';
    try { url = contents.getURL(); } catch (e) {}
    const customColor = getCustomPageBackground(url);
    if (customColor) return customColor;
    if (tabThemeColors.has(tabId)) return tabThemeColors.get(tabId) || null;
    try {
      const cached = resolveCachedThemeColor(url);
      if (cached !== undefined) return cached;
    } catch (e) {}
    return null;
  }

  // Reader mode paints its own surface over the page, so the window's dynamic
  // background follows the reading tone while it is open and returns to the
  // page's own tone afterwards. The reading tone lives on the view so it is
  // dropped together with the tab that owned it.
  function applyReaderChromeTint(win, tabId, view) {
    if (!tabId) return;
    const targetWin = win && !win.isDestroyed() ? win : getWindowByTabId(tabId);
    const targetView = view || tabViews.get(tabId);
    const readerTone = targetView && targetView._naptureReaderThemeColor;
    const rawColor = readerTone || resolveStoredThemeColor(tabId);
    if (rawColor === undefined) return;
    const color = typeof applyForceDarkToDynamicColor === 'function'
      ? applyForceDarkToDynamicColor(rawColor)
      : rawColor;
    if (targetView && typeof targetView._naptureSetMaskColor === 'function') {
      try { targetView._naptureSetMaskColor(color || 'transparent'); } catch (e) {}
    }
    if (targetWin && !targetWin.isDestroyed()) {
      try { targetWin.webContents.send('theme-color-updated', { tabId, color: color || null }); } catch (e) {}
    }
  }

  ipcMain.handle('page-actions-toggle-reader-mode', async (event) => {
    const target = getPageActionTarget(event);
    if (!target) return { ok: false, active: false, available: false, error: 'no-page' };
    const contents = target.view.webContents;
    const tabId = findTabIdForWebContents(contents);
    try {
      const labels = {
        view: t('reader_mode'),
        exit: t('reader_mode_exit'),
        by: t('reader_mode_by'),
        readingTime: t('reader_mode_reading_time'),
        fontSize: t('reader_mode_font_size'),
        fontSmaller: t('reader_mode_font_smaller'),
        fontLarger: t('reader_mode_font_larger'),
        theme: t('reader_mode_theme'),
        themeAuto: t('reader_mode_theme_auto'),
        themeLight: t('reader_mode_theme_light'),
        themeSepia: t('reader_mode_theme_sepia'),
        themeDark: t('reader_mode_theme_dark')
      };
      // The reader surface picks up the page's dynamic background tone, so the
      // reading view and the window stay in step instead of clashing.
      const readerTone = tabId ? getReaderThemeColor(tabId, contents) : null;
      const result = await contents.executeJavaScript(
        buildReaderModeScript(
          'window.NaptureReaderMode.toggleReaderMode(document, { labels: ' + JSON.stringify(labels) +
          ', themeColor: ' + JSON.stringify(readerTone) +
          ', preferences: ' + JSON.stringify(readReaderModePreferences()) + ' })'
        ),
        false
      );
      if (tabId && result) {
        target.view._naptureReaderThemeColor = result.active ? (result.themeColor || null) : null;
        sendReaderModeState(tabId, {
          available: result.available !== false,
          active: !!result.active
        });
        applyReaderChromeTint(target.win || getWindowByTabId(tabId), tabId, target.view);
      }
      return result || { ok: false, active: false, available: false };
    } catch (err) {
      return { ok: false, active: false, available: false, error: String((err && err.message) || err) };
    }
  });

  // The reader view also closes itself (exit button, Esc); keep the menu label
  // and the window tint in sync when that happens.
  ipcMain.on('reader-mode-view-closed', (event) => {
    const tabId = findTabIdForWebContents(event.sender);
    if (!tabId) return;
    const view = tabViews.get(tabId);
    if (view) view._naptureReaderThemeColor = null;
    sendReaderModeState(tabId, { available: true, active: false });
    applyReaderChromeTint(getWindowByTabId(tabId), tabId, view);
  });

  // Text size or theme changed inside the view: remember it, and let the window
  // tint follow the surface the reader actually chose.
  ipcMain.on('reader-mode-prefs', (event, detail) => {
    saveReaderModePreferences(detail);
    const tabId = findTabIdForWebContents(event.sender);
    if (!tabId) return;
    const view = tabViews.get(tabId);
    if (view) view._naptureReaderThemeColor = (detail && detail.themeColor) || null;
    applyReaderChromeTint(getWindowByTabId(tabId), tabId, view);
  });
};
