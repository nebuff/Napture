// What's New IPC: the chrome asks whether the sidebar card should appear, can
// open the standalone window again, and the window itself closes or hands a
// link to the real browser.
module.exports = function registerWhatsNewIpc(deps) {
  const {
    ipcMain,
    BrowserWindow,
    shell,
    getSetting,
    setSetting,
    getWhatsNewCardState,
    openWhatsNewWindow,
    acknowledgeWhatsNewWindow
  } = deps;

  ipcMain.handle('whats-new:get-card-state', () => getWhatsNewCardState());

  ipcMain.handle('whats-new:dismiss-card', () => {
    const state = getWhatsNewCardState();
    if (state && state.version) {
      setSetting('whatsNewWidgetDismissedVersion', state.version);
    }
    return true;
  });

  ipcMain.handle('whats-new:open', (event, options) => {
    const parent = BrowserWindow.fromWebContents(event.sender) || null;
    return openWhatsNewWindow({ parent, preview: !!(options && options.preview) });
  });

  ipcMain.on('whats-new:close', (event, options) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    if (options && options.acknowledged) acknowledgeWhatsNewWindow(win);
    win.close();
  });

  ipcMain.handle('whats-new:open-external', async (event, url) => {
    const target = typeof url === 'string' ? url.trim() : '';
    if (!/^https?:\/\//i.test(target)) {
      throw new Error('Refusing to open a non-http(s) URL');
    }
    await shell.openExternal(target);
    return true;
  });
};
