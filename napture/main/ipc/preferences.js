// Preference IPC: raw settings read/write, default-browser registration and
// the Widevine probe. Persistence and window fan-out stay in the main process.
const { normalizeChannel, resolveUpdateChannel } = require('../../updater-core');
const networkLimiterCore = require('../../network-limiter');

module.exports = function registerPreferencesIpc(deps) {
  const {
    ipcMain,
    app,
    BrowserWindow,
    shell,
    dialog,
    fs,
    path,
    getAllSettings,
    containerStore,
    getWidevineStatus,
    browserWindows,
    tabViews,
    customBackgroundRules,
    setSetting,
    saveAllSettings,
    applyPerformanceMode,
    getAllBrowserSessions,
    broadcastSettingChanged,
    broadcastLanguageChanged,
    refreshAllTabBackgrounds,
    scheduleDebouncedSyncPush,
    i18n,
    t,
    getMainWindow,
    ensureLinuxDesktopFile,
    registerWindowsBrowser,
    getSettingsWindow,
    getAdblockCustomFilterReloader,
    onAutoDownloadSettingChanged,
    onBlockAiSettingsChanged,
    onUserAgentSettingChanged,
    onNetworkLimiterSettingsChanged,
    onForceDarkModeSettingChanged
  } = deps;

ipcMain.handle('get-settings', () => {
  const settings = getAllSettings();
  settings.updateChannel = resolveUpdateChannel({
    version: app.getVersion(),
    savedChannel: settings.updateChannel
  });
  try {
    settings.containers = containerStore.getContainers();
    settings.containerSites = containerStore.readSites();
  } catch (e) {}
  return settings;
});

ipcMain.handle('get-widevine-status', () => getWidevineStatus());

ipcMain.handle('trigger-toolbar-customize', () => {
  const targetWin = Array.from(browserWindows)[0] || BrowserWindow.getFocusedWindow();
  const settingsWindow = getSettingsWindow();
  if (targetWin && !targetWin.isDestroyed()) {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.close();
    }
    targetWin.focus();
    targetWin.webContents.send('start-toolbar-customize');
    return true;
  }
  return false;
});

// Every Linux check below is an xdg-utils shell script, so each call costs
// 35-150 ms of process startup. The renderer asks for this on startup and the
// settings window asks again on every focus: answer from a short-lived cache
// and never run two probes at once.
const DEFAULT_BROWSER_CACHE_MS = 10000;
let defaultBrowserCache = null; // { value, expiresAt }
let defaultBrowserProbe = null; // in-flight promise

async function queryDefaultBrowserOnLinux() {
  const { execFile } = require('child_process');
  const query = (command, args) => new Promise((resolve) => {
    execFile(command, args, { encoding: 'utf8', timeout: 1500 }, (err, stdout) => {
      resolve(err ? '' : String(stdout || ''));
    });
  });

  // Run the three sources together: sequentially they held the main process
  // for ~220 ms at startup, while in parallel they finish in ~40 ms.
  const [currentBrowser, currentMime, gioMime] = await Promise.all([
    query('xdg-settings', ['get', 'default-web-browser']),
    query('xdg-mime', ['query', 'default', 'x-scheme-handler/http']),
    query('gio', ['mime', 'x-scheme-handler/http'])
  ]);

  return currentBrowser.trim().toLowerCase().includes('napture') ||
    currentMime.trim().toLowerCase().includes('napture') ||
    gioMime.toLowerCase().includes('napture.desktop');
}

function checkDefaultBrowser() {
  if (defaultBrowserCache && defaultBrowserCache.expiresAt > Date.now()) {
    return Promise.resolve(defaultBrowserCache.value);
  }
  if (defaultBrowserProbe) {
    return defaultBrowserProbe;
  }
  defaultBrowserProbe = (async () => {
    let value = false;
    try {
      if (app.isDefaultProtocolClient('http')) {
        value = true;
      } else if (process.platform === 'linux') {
        value = await queryDefaultBrowserOnLinux();
      }
    } catch (e) {
      value = false;
    } finally {
      defaultBrowserProbe = null;
    }
    defaultBrowserCache = { value, expiresAt: Date.now() + DEFAULT_BROWSER_CACHE_MS };
    return value;
  })();
  return defaultBrowserProbe;
}

ipcMain.handle('is-default-browser', () => checkDefaultBrowser());

ipcMain.handle('make-default-browser', async () => {
  // The association is about to change on disk, so the next status check must
  // not reuse the answer cached before the change.
  defaultBrowserCache = null;
  try {
    if (process.platform === 'win32') {
      registerWindowsBrowser();
      if (process.defaultApp) {
        if (process.argv.length >= 2) {
          app.setAsDefaultProtocolClient('http', process.execPath, [path.resolve(process.argv[1])]);
          app.setAsDefaultProtocolClient('https', process.execPath, [path.resolve(process.argv[1])]);
        }
      } else {
        app.setAsDefaultProtocolClient('http');
        app.setAsDefaultProtocolClient('https');
      }
      shell.openExternal('ms-settings:defaultapps');
      return true;
    }

    if (process.platform === 'linux') {
      ensureLinuxDesktopFile();
      const desktopName = 'napture.desktop';
      const os = require('os');
      const homeDir = os.homedir();

      const mimeTargetFiles = [
        path.join(homeDir, '.config', 'mimeapps.list'),
        path.join(homeDir, '.config', 'kde-mimeapps.list'),
        path.join(homeDir, '.config', 'kdedefaults', 'mimeapps.list'),
        path.join(homeDir, '.config', 'kdedefaults', 'kde-mimeapps.list'),
        path.join(homeDir, '.local', 'share', 'applications', 'mimeapps.list')
      ];

      for (const mimePath of mimeTargetFiles) {
        try {
          fs.mkdirSync(path.dirname(mimePath), { recursive: true });
          let content = fs.existsSync(mimePath) ? fs.readFileSync(mimePath, 'utf8') : '';
          const lines = content.split(/\r?\n/);
          const defaultLines = [];
          const addedLines = [];
          let currentSection = '';

          for (const l of lines) {
            const trim = l.trim();
            if (trim.startsWith('[')) {
              currentSection = trim;
            } else if (currentSection === '[Default Applications]') {
              if (!trim.startsWith('x-scheme-handler/http') &&
                  !trim.startsWith('x-scheme-handler/https') &&
                  !trim.startsWith('text/html') &&
                  !trim.startsWith('application/xhtml+xml') &&
                  trim.length > 0) {
                defaultLines.push(trim);
              }
            } else if (currentSection === '[Added Associations]') {
              if (!trim.startsWith('x-scheme-handler/http') &&
                  !trim.startsWith('x-scheme-handler/https') &&
                  !trim.startsWith('text/html') &&
                  !trim.startsWith('application/xhtml+xml') &&
                  trim.length > 0) {
                addedLines.push(trim);
              }
            }
          }

          defaultLines.unshift(
            `x-scheme-handler/http=${desktopName}`,
            `x-scheme-handler/https=${desktopName}`,
            `text/html=${desktopName}`,
            `application/xhtml+xml=${desktopName}`
          );

          addedLines.unshift(
            `x-scheme-handler/http=${desktopName};`,
            `x-scheme-handler/https=${desktopName};`,
            `text/html=${desktopName};`,
            `application/xhtml+xml=${desktopName};`
          );

          const isDesktopSpecific = path.basename(mimePath).includes('kde-');
          const out = isDesktopSpecific
            ? `[Default Applications]\n${defaultLines.join('\n')}\n`
            : `[Default Applications]\n${defaultLines.join('\n')}\n\n[Added Associations]\n${addedLines.join('\n')}\n`;
          fs.writeFileSync(mimePath, out, 'utf8');
        } catch (e) {}
      }

      const { execSync } = require('child_process');
      // KDE Plasma
      try { execSync(`kwriteconfig6 --file kdeglobals --group General --key BrowserApplication ${desktopName} 2>/dev/null || true`); } catch (e) {}
      try { execSync(`kwriteconfig5 --file kdeglobals --group General --key BrowserApplication ${desktopName} 2>/dev/null || true`); } catch (e) {}

      // GIO / GNOME
      try {
        execSync(`gio mime x-scheme-handler/http ${desktopName} 2>/dev/null || true`);
        execSync(`gio mime x-scheme-handler/https ${desktopName} 2>/dev/null || true`);
        execSync(`gio mime text/html ${desktopName} 2>/dev/null || true`);
      } catch (e) {}

      // XDG
      try {
        execSync(`xdg-settings set default-web-browser ${desktopName} 2>/dev/null || true`);
        execSync(`xdg-mime default ${desktopName} x-scheme-handler/http x-scheme-handler/https text/html application/xhtml+xml 2>/dev/null || true`);
      } catch (e) {}

      if (process.defaultApp) {
        if (process.argv.length >= 2) {
          app.setAsDefaultProtocolClient('http', process.execPath, [path.resolve(process.argv[1])]);
          app.setAsDefaultProtocolClient('https', process.execPath, [path.resolve(process.argv[1])]);
        }
      } else {
        app.setAsDefaultProtocolClient('http');
        app.setAsDefaultProtocolClient('https');
      }
      return true;
    }

    // macOS & other platforms
    if (process.defaultApp) {
      if (process.argv.length >= 2) {
        app.setAsDefaultProtocolClient('http', process.execPath, [path.resolve(process.argv[1])]);
        app.setAsDefaultProtocolClient('https', process.execPath, [path.resolve(process.argv[1])]);
      }
    } else {
      app.setAsDefaultProtocolClient('http');
      app.setAsDefaultProtocolClient('https');
    }
    return app.isDefaultProtocolClient('http');
  } catch (e) {
    console.error('Failed to set Napture as default browser:', e);
    return false;
  }
});

ipcMain.handle('save-setting', (event, { key, value }) => {
  if (key === 'customBackgroundRules') {
    value = customBackgroundRules.serializeRules(value);
  }
  if (key === 'updateChannel') {
    value = normalizeChannel(value);
  }
  if (key === 'networkLimiterEnabled') {
    value = value === true || value === 'true';
  }
  if (key === 'networkLimiterCap') {
    value = networkLimiterCore.normalizeCap(value);
  }
  const res = setSetting(key, value);
  setSetting('settings_last_modified', Date.now());
  if (key === 'autoDownloadUpdates' && typeof onAutoDownloadSettingChanged === 'function') {
    try { onAutoDownloadSettingChanged(value); } catch (e) {}
  }
  if (key === 'sendNaptureUserAgent' && typeof onUserAgentSettingChanged === 'function') {
    try { onUserAgentSettingChanged(value); } catch (e) {}
  }
  if (key === 'forceDarkMode' && typeof onForceDarkModeSettingChanged === 'function') {
    try { onForceDarkModeSettingChanged(value); } catch (e) {}
  }
  if (key === 'performanceMode') {
    setSetting('batterySaver', value === 'battery_saver');
    applyPerformanceMode(value);
  }
  if (key === 'batterySaver') {
    const derived = value ? 'battery_saver' : 'balanced';
    setSetting('performanceMode', derived);
    applyPerformanceMode(derived);
  }
  const reloadAdblockFilters = getAdblockCustomFilterReloader();
  if (key === 'customFilters' && typeof reloadAdblockFilters === 'function') {
    reloadAdblockFilters(value);
  }
  if (key === 'blockAi' || key === 'blockAiFeatures' || key === 'blockAiGroup' || key === 'blockAiSites') {
    if (typeof onBlockAiSettingsChanged === 'function') {
      try { onBlockAiSettingsChanged(); } catch (e) {}
    }
  }
  if ((key === 'networkLimiterEnabled' || key === 'networkLimiterCap') && typeof onNetworkLimiterSettingsChanged === 'function') {
    try { onNetworkLimiterSettingsChanged(key); } catch (e) {}
  }
  if (key === 'spellCheck') {
    for (const targetSession of getAllBrowserSessions()) {
      try { targetSession.setSpellCheckerEnabled(Boolean(value)); } catch (e) {}
    }
  }
  if (key === 'defaultZoom') {
    const factor = parseInt(value, 10) / 100;
    if (!isNaN(factor) && typeof tabViews !== 'undefined') {
      for (const view of tabViews.values()) {
        if (view && view.webContents && !view.webContents.isDestroyed()) {
          view.webContents.setZoomFactor(factor);
        }
      }
    }
  }
  // Sidebar collapsed/width are per-window. Persist as the default for new
  // windows but do not broadcast to other open windows.
  const PER_WINDOW_SETTINGS = new Set(['sidebarCollapsed', 'sidebarWidth']);
  if (!PER_WINDOW_SETTINGS.has(key)) {
    broadcastSettingChanged(key, value);
  } else if (event && event.sender && !event.sender.isDestroyed()) {
    // Echo back to the sender only so its UI stays in sync without
    // affecting other windows.
    try { event.sender.send('setting-changed', { key, value }); } catch (e) {}
  }
  if (key === 'language') {
    i18n.setActiveLanguage(value);
    broadcastLanguageChanged(value);
  }
  if (key === 'customBackgroundRules') {
    refreshAllTabBackgrounds();
  }
  if (typeof scheduleDebouncedSyncPush === 'function') {
    scheduleDebouncedSyncPush();
  }
  return res;
});

ipcMain.handle('save-all-settings', (event, settings) => {
  if (settings && settings.customBackgroundRules !== undefined) {
    settings = { ...settings, customBackgroundRules: customBackgroundRules.serializeRules(settings.customBackgroundRules) };
  }
  if (settings && settings.updateChannel !== undefined) {
    settings = {
      ...settings,
      updateChannel: normalizeChannel(settings.updateChannel)
    };
  }
  const res = saveAllSettings(settings);
  setSetting('settings_last_modified', Date.now());
  if (settings) {
    if (settings.performanceMode !== undefined) {
      applyPerformanceMode(settings.performanceMode);
    } else if (settings.batterySaver !== undefined) {
      applyPerformanceMode(settings.batterySaver ? 'battery_saver' : 'balanced');
    }
    if (settings.spellCheck !== undefined) {
      for (const targetSession of getAllBrowserSessions()) {
        try { targetSession.setSpellCheckerEnabled(Boolean(settings.spellCheck)); } catch (e) {}
      }
    }
    if (settings.sendNaptureUserAgent !== undefined && typeof onUserAgentSettingChanged === 'function') {
      try { onUserAgentSettingChanged(settings.sendNaptureUserAgent); } catch (e) {}
    }
    if (settings.forceDarkMode !== undefined && typeof onForceDarkModeSettingChanged === 'function') {
      try { onForceDarkModeSettingChanged(settings.forceDarkMode); } catch (e) {}
    }
  }
  if (settings && (settings.blockAi !== undefined || settings.blockAiFeatures !== undefined || settings.blockAiGroup !== undefined || settings.blockAiSites !== undefined)) {
    if (typeof onBlockAiSettingsChanged === 'function') {
      try { onBlockAiSettingsChanged(); } catch (e) {}
    }
  }
  broadcastSettingChanged('ALL', settings);
  if (settings && settings.customBackgroundRules !== undefined) {
    refreshAllTabBackgrounds();
  }
  if (typeof scheduleDebouncedSyncPush === 'function') {
    scheduleDebouncedSyncPush();
  }
  return res;
});

ipcMain.handle('select-download-directory', async () => {
  const settingsWindow = getSettingsWindow();
  const res = await dialog.showOpenDialog(settingsWindow || (BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0]), {
    properties: ['openDirectory', 'createDirectory'],
    title: t('select_download_location')
  });
  if (!res.canceled && res.filePaths.length > 0) {
    const pathSelected = res.filePaths[0];
    setSetting('downloadPath', pathSelected);
    const focusedWindow = BrowserWindow.getFocusedWindow() || Array.from(browserWindows)[0];
  if (focusedWindow && !focusedWindow.isDestroyed()) {
      getMainWindow().webContents.send('setting-changed', { key: 'downloadPath', value: pathSelected });
    }
    return pathSelected;
  }
  return null;
});
};
