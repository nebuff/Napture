// Secondary window IPC (shortcuts, about, settings, new windows), opening
// external links, and the language lookup the chrome preload makes at boot.
// The windows themselves are created by the main process helpers.
module.exports = function registerWindowIpc(deps) {
  const {
    ipcMain,
    shell,
    getSetting,
    closeSecondaryWindows,
    openShortcutsWindow,
    openAboutWindow,
    openSettingsWindow,
    createBrowserWindow
  } = deps;

  ipcMain.on('close-secondary-windows', () => {
    closeSecondaryWindows();
  });

  ipcMain.on('open-shortcuts-window', () => {
    openShortcutsWindow();
  });

  // Opens a fresh browser window from the sidebar drag gesture. The window is
  // marked detached so it starts on its own welcome tab instead of restoring
  // (and duplicating) the session tabs in the original window.
  ipcMain.on('open-new-window', () => {
    createBrowserWindow({ isDetached: true });
  });

  ipcMain.on('open-about-window', () => {
    openAboutWindow();
  });

  ipcMain.on('open-settings-window', (event, options) => {
    openSettingsWindow(options);
  });

  // Opens http(s) links from the settings window (manual update downloads) in the
  // user's real browser instead of navigating the settings page away.
  ipcMain.handle('open-external', async (event, url) => {
    const target = typeof url === 'string' ? url.trim() : '';
    if (!/^https?:\/\//i.test(target)) {
      throw new Error('Refusing to open a non-http(s) URL');
    }
    await shell.openExternal(target);
    return true;
  });

  // The chrome renderer asks for the saved language while its preload boots, so
  // its first paint is already translated instead of flashing English.
  ipcMain.on('get-language', (event) => {
    let language = 'en-US';
    try {
      language = getSetting('language', 'en-US') || 'en-US';
    } catch (e) {
      language = 'en-US';
    }
    event.returnValue = language;
  });
};
