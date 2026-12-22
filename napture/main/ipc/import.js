// Bookmark file and browser data import IPC. The importer window, bookmark
// parsing and Chromium cookie decryption stay in the main process and are
// injected; the import flag is reached through a setter.
function buildImportedCookieDetails({ url, name, value, host, path, secure, httpOnly, sameSite }) {
  const details = { url, name, value, path, secure, httpOnly, sameSite };
  // A leading dot marks a domain cookie in Chromium and Firefox stores.
  // Host-only cookies omit the domain attribute so they stay host-only.
  if (String(host).startsWith('.')) {
    details.domain = String(host);
  }
  return details;
}

module.exports = function registerImportIpc(deps) {
  const {
    ipcMain,
    BrowserWindow,
    browserWindows,
    createBrowserWindow,
    createImporterWindow,
    decryptChromiumCookieValue,
    dialog,
    findDirsWithFile,
    fs,
    getMainWindow,
    path,
    session,
    t,
    getSettingsWindow,
    setIsImporting
  } = deps;

ipcMain.handle('import-bookmarks-file', async (event, customFilePath, options) => {
  const { parseBookmarkFile } = require('../../bookmark-parser');
  // Setup uses the same importer window as Settings; it only holds back the
  // fresh browser window, because setup has a window of its own to return to.
  const setup = !!(options && options.setup);
  let filePath = customFilePath;

  if (!filePath) {
    const focusedWindow = BrowserWindow.getFocusedWindow() || (typeof getMainWindow === 'function' ? getMainWindow() : null);
    const res = await dialog.showOpenDialog(focusedWindow || undefined, {
      title: t('import_bookmarks_file'),
      properties: ['openFile'],
      filters: [
        { name: t('filter_bookmark_files'), extensions: ['html', 'htm', 'json'] },
        { name: t('filter_html_files'), extensions: ['html', 'htm'] },
        { name: t('filter_json_files'), extensions: ['json'] },
        { name: t('filter_all_files'), extensions: ['*'] }
      ]
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return { success: false, canceled: true, importedBookmarksCount: 0 };
    }
    filePath = res.filePaths[0];
  }

  if (!fs.existsSync(filePath)) {
    return { success: false, error: t('file_does_not_exist'), importedBookmarksCount: 0 };
  }

  // 1. Open importer window first and wait until completely loaded and painted
  setIsImporting(true);
  const impWin = await createImporterWindow('file');
  await new Promise(r => setTimeout(r, 100));

  // 2. Close main and settings windows so main process frees memory & webviews
  const activeMainWindows = Array.from(browserWindows);
  activeMainWindows.forEach(win => { if (win && win !== impWin && !win.isDestroyed()) win.close(); });
  if (getSettingsWindow() && !getSettingsWindow().isDestroyed()) getSettingsWindow().close();

  try {
    await new Promise(r => setTimeout(r, 20));
    const content = await fs.promises.readFile(filePath, 'utf8');
    const nodes = parseBookmarkFile(content);
    if (!nodes || nodes.length === 0) {
      if (impWin && !impWin.isDestroyed()) impWin.close();
      setIsImporting(false);
      if (!setup) createBrowserWindow();
      return { success: false, error: t('no_valid_bookmarks'), importedBookmarksCount: 0 };
    }

    const { addBookmarksBatch, setSetting } = require('../../db/history');
    const importedCount = addBookmarksBatch(nodes, 0);
    setSetting('bookmarks_last_modified', Date.now());

    if (impWin && !impWin.isDestroyed()) {
      impWin.webContents.send('import-progress', {
        title: t('import_completed'),
        subtitle: t('import_bookmarks_summary', { count: importedCount }),
        count: importedCount,
        isComplete: true
      });
    }

    await new Promise(r => setTimeout(r, 1400));
    if (impWin && !impWin.isDestroyed()) impWin.close();
    setIsImporting(false);

    // Re-open fresh main window, unless setup is going to keep its own window.
    if (!setup) {
      const newMainWin = createBrowserWindow();
      if (newMainWin && newMainWin.webContents) {
        newMainWin.webContents.once('did-finish-load', () => {
          newMainWin.webContents.send('browser-data-imported', {
            browser: 'File',
            importedBookmarks: nodes,
            importedBookmarksCount: importedCount,
            importedHistoryCount: 0
          });
        });
      }
    }

    return {
      success: true,
      browser: 'File',
      importedBookmarks: nodes,
      importedBookmarksCount: importedCount,
      importedHistoryCount: 0,
      importedCount: importedCount
    };
  } catch (e) {
    console.error('Error importing bookmarks file:', e);
    if (impWin && !impWin.isDestroyed()) impWin.close();
    setIsImporting(false);
    if (!setup) createBrowserWindow();
    return { success: false, error: e.message, importedBookmarksCount: 0 };
  }
});

ipcMain.handle('import-browser-data', async (event, browserName, options) => {
  // Setup uses the same importer window as Settings; it only holds back the
  // fresh browser window, because setup has a window of its own to return to.
  const setup = !!(options && options.setup);
  const os = require('os');
  const Database = require('better-sqlite3');
  const { copySqliteWithWal, removeSqliteCopy } = require('../../sqlite-copy');
  const winAppData = process.env.LOCALAPPDATA || '';
  const appData = process.env.APPDATA || '';
  const homeDir = os.homedir();
  const osTemp = os.tmpdir();
  const platform = process.platform;

  // 1. Open dedicated importer window first and wait until completely painted
  setIsImporting(true);
  const impWin = await createImporterWindow(browserName);
  await new Promise(r => setTimeout(r, 100));

  // 2. Close main and settings windows to free resources and prevent not-responding freeze
  const activeMainWindows = Array.from(browserWindows);
  activeMainWindows.forEach(win => { if (win && win !== impWin && !win.isDestroyed()) win.close(); });
  if (getSettingsWindow() && !getSettingsWindow().isDestroyed()) getSettingsWindow().close();

  let bookmarkPaths = [];
  let historyPaths = [];
  let cookiePaths = [];
  let firefoxCookiePaths = [];
  let isFirefox = false;

  const browserLower = (browserName || 'chrome').toLowerCase();

  // Older callers pass no options: import bookmarks + history and leave cookies out.
  const requestedTypes = options && typeof options === 'object' ? options : {};
  const wantBookmarks = requestedTypes.bookmarks !== false;
  const wantHistory = requestedTypes.history !== false;
  const wantCookies = requestedTypes.cookies === true;

  // Helper to resolve profiles for Chromium-based browsers
  const resolveChromiumPaths = (baseDir) => {
    if (!baseDir || !fs.existsSync(baseDir)) return;
    try {
      const subdirs = fs.readdirSync(baseDir);
      for (const d of subdirs) {
        const fullDir = path.join(baseDir, d);
        try {
          if (fs.statSync(fullDir).isDirectory()) {
            const bmFile = path.join(fullDir, 'Bookmarks');
            const histFile = path.join(fullDir, 'History');
            const cookieFile = path.join(fullDir, 'Cookies');
            const networkCookieFile = path.join(fullDir, 'Network', 'Cookies');
            if (fs.existsSync(bmFile) && !bookmarkPaths.includes(bmFile)) bookmarkPaths.push(bmFile);
            if (fs.existsSync(histFile) && !historyPaths.includes(histFile)) historyPaths.push(histFile);
            if (fs.existsSync(cookieFile) && !cookiePaths.includes(cookieFile)) cookiePaths.push(cookieFile);
            if (fs.existsSync(networkCookieFile) && !cookiePaths.includes(networkCookieFile)) cookiePaths.push(networkCookieFile);
          }
        } catch (e) {}
      }
    } catch (e) {}
  };

  const resolveAllBrowserPaths = () => {
    if (platform === 'win32') {
      resolveChromiumPaths(path.join(winAppData, 'Google', 'Chrome', 'User Data'));
      resolveChromiumPaths(path.join(appData, 'Google', 'Chrome', 'User Data'));
      resolveChromiumPaths(path.join(winAppData, 'Microsoft', 'Edge', 'User Data'));
      resolveChromiumPaths(path.join(winAppData, 'BraveSoftware', 'Brave-Browser', 'User Data'));
      resolveChromiumPaths(path.join(appData, 'Opera Software', 'Opera Stable'));
      resolveChromiumPaths(path.join(appData, 'Opera Software', 'Opera GX Stable'));
      resolveChromiumPaths(path.join(winAppData, 'Vivaldi', 'User Data'));
      resolveChromiumPaths(path.join(winAppData, 'Arc', 'User Data'));
    } else if (platform === 'darwin') {
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Google', 'Chrome'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Microsoft Edge'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'com.operasoftware.Opera'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Vivaldi'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Arc', 'User Data'));
    } else {
      resolveChromiumPaths(path.join(homeDir, '.config', 'google-chrome'));
      resolveChromiumPaths(path.join(homeDir, '.config', 'chromium'));
      resolveChromiumPaths(path.join(homeDir, '.config', 'microsoft-edge'));
      resolveChromiumPaths(path.join(homeDir, '.config', 'BraveSoftware', 'Brave-Browser'));
      resolveChromiumPaths(path.join(homeDir, '.config', 'opera'));
      resolveChromiumPaths(path.join(homeDir, '.config', 'vivaldi'));
    }
  };

  if (browserLower === 'chrome') {
    if (platform === 'win32') {
      resolveChromiumPaths(path.join(winAppData, 'Google', 'Chrome', 'User Data'));
      resolveChromiumPaths(path.join(appData, 'Google', 'Chrome', 'User Data'));
      resolveChromiumPaths(path.join(winAppData, 'Chromium', 'User Data'));
      resolveChromiumPaths(path.join(winAppData, 'Google', 'Chrome SxS', 'User Data'));
    } else if (platform === 'darwin') {
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Google', 'Chrome'));
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Chromium'));
    } else {
      resolveChromiumPaths(path.join(homeDir, '.config', 'google-chrome'));
      resolveChromiumPaths(path.join(homeDir, '.config', 'chromium'));
    }
  } else if (browserLower === 'edge') {
    if (platform === 'win32') resolveChromiumPaths(path.join(winAppData, 'Microsoft', 'Edge', 'User Data'));
    else if (platform === 'darwin') resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Microsoft Edge'));
    else resolveChromiumPaths(path.join(homeDir, '.config', 'microsoft-edge'));
  } else if (browserLower === 'brave') {
    if (platform === 'win32') resolveChromiumPaths(path.join(winAppData, 'BraveSoftware', 'Brave-Browser', 'User Data'));
    else if (platform === 'darwin') resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser'));
    else resolveChromiumPaths(path.join(homeDir, '.config', 'BraveSoftware', 'Brave-Browser'));
  } else if (browserLower === 'opera') {
    if (platform === 'win32') {
      resolveChromiumPaths(path.join(appData, 'Opera Software', 'Opera Stable'));
      resolveChromiumPaths(path.join(appData, 'Opera Software', 'Opera GX Stable'));
    } else if (platform === 'darwin') {
      resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'com.operasoftware.Opera'));
    }
  } else if (browserLower === 'vivaldi') {
    if (platform === 'win32') resolveChromiumPaths(path.join(winAppData, 'Vivaldi', 'User Data'));
    else if (platform === 'darwin') resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Vivaldi'));
    else resolveChromiumPaths(path.join(homeDir, '.config', 'vivaldi'));
  } else if (browserLower === 'arc') {
    if (platform === 'win32') resolveChromiumPaths(path.join(winAppData, 'Arc', 'User Data'));
    else if (platform === 'darwin') resolveChromiumPaths(path.join(homeDir, 'Library', 'Application Support', 'Arc', 'User Data'));
  } else if (browserLower === 'firefox') {
    isFirefox = true;
  } else {
    resolveAllBrowserPaths();
  }

  await new Promise(r => setTimeout(r, 20));

  let importedBookmarksCount = 0;
  let importedHistoryCount = 0;
  let importedBookmarkNodes = [];

  const { addBookmark, addBookmarksBatch, addHistory } = require('../../db/history');
  const { parseBookmarkJson } = require('../../bookmark-parser');

  const processChromiumBookmarks = async () => {
    for (const bPath of bookmarkPaths) {
      if (fs.existsSync(bPath)) {
        try {
          const raw = await fs.promises.readFile(bPath, 'utf8');
          const nodes = parseBookmarkJson(raw);
          if (nodes && nodes.length > 0) {
            const count = addBookmarksBatch(nodes, 0);
            importedBookmarksCount += count;
            importedBookmarkNodes.push(...nodes);
          }
        } catch (e) {
          console.error('Failed reading chromium bookmarks:', e);
        }
      }
    }
  };

  if (!isFirefox) {
    if (wantBookmarks) {
      await processChromiumBookmarks();
      if (importedBookmarksCount === 0) {
        resolveAllBrowserPaths();
        await processChromiumBookmarks();
      }
    }

    // 2. Process History for Chromium-based browsers
    for (const hPath of (wantHistory ? historyPaths : [])) {
      if (fs.existsSync(hPath)) {
        const tmpFile = path.join(osTemp, `napture_import_hist_${Date.now()}_${Math.random().toString(36).substr(2, 5)}.db`);
        try {
          copySqliteWithWal(hPath, tmpFile);
          const tempDb = new Database(tmpFile);
          const rows = tempDb.prepare(`
            SELECT url, title, visit_count
            FROM urls
            WHERE url IS NOT NULL
              AND url NOT LIKE 'chrome%'
              AND url NOT LIKE 'edge%'
              AND url NOT LIKE 'about%'
            ORDER BY last_visit_time DESC
            LIMIT 1500
          `).all();
          tempDb.close();

          for (const row of rows) {
            if (row.url) {
              addHistory(row.url, row.title || row.url, '');
              importedHistoryCount++;
            }
          }
        } catch (e) {
          console.error('Failed reading chromium history db:', e);
        } finally {
          removeSqliteCopy(tmpFile);
        }
        if (importedHistoryCount > 0) break;
      }
    }
  }

  // "Everything detected" means Firefox too: the path discovery above only
  // covers Chromium profiles, so an all-import has to read Firefox as well.
  if (isFirefox || browserLower === 'all') {
    // Firefox
    const ffSearchRoots = [];
    if (platform === 'win32') {
      if (appData) ffSearchRoots.push(path.join(appData, 'Mozilla', 'Firefox'));
      if (winAppData) ffSearchRoots.push(path.join(winAppData, 'Mozilla', 'Firefox'));
    } else if (platform === 'darwin') {
      ffSearchRoots.push(path.join(homeDir, 'Library', 'Application Support', 'Firefox'));
      ffSearchRoots.push(path.join(homeDir, 'Library', 'Mozilla', 'Firefox'));
      // Sandboxed Firefox builds keep their profile inside the app container.
      for (const containerId of ['org.mozilla.firefox', 'org.mozilla.firefox.esr', 'org.mozilla.firefoxdeveloperedition']) {
        const containerLibrary = path.join(homeDir, 'Library', 'Containers', containerId, 'Data', 'Library');
        ffSearchRoots.push(path.join(containerLibrary, 'Application Support', 'Firefox'));
        ffSearchRoots.push(path.join(containerLibrary, 'Mozilla', 'Firefox'));
      }
    } else {
      // Linux: Modern XDG standard (~/.config) + legacy (~/.mozilla) + Flatpak + Snap
      ffSearchRoots.push(path.join(homeDir, '.config', 'mozilla', 'firefox'));
      ffSearchRoots.push(path.join(homeDir, '.mozilla', 'firefox'));
      ffSearchRoots.push(path.join(homeDir, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'));
      ffSearchRoots.push(path.join(homeDir, '.var', 'app', 'org.mozilla.firefox', '.config', 'mozilla', 'firefox'));
      ffSearchRoots.push(path.join(homeDir, 'snap', 'firefox', 'common', '.mozilla', 'firefox'));
    }

    const candidateProfiles = [];

    for (const rootDir of ffSearchRoots) {
      if (!fs.existsSync(rootDir)) continue;

      // 1. Check profiles.ini in rootDir to prioritize default profile
      const iniFile = path.join(rootDir, 'profiles.ini');
      if (fs.existsSync(iniFile)) {
        try {
          const iniText = await fs.promises.readFile(iniFile, 'utf8');
          const lines = iniText.split(/\r?\n/);
          let currentPath = '';
          let isRel = true;
          let isDefault = false;

          for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed.startsWith('[')) {
              if (currentPath) {
                const fullP = isRel ? path.join(rootDir, currentPath) : currentPath;
                if (isDefault) candidateProfiles.unshift(fullP);
                else if (!candidateProfiles.includes(fullP)) candidateProfiles.push(fullP);
              }
              currentPath = '';
              isRel = true;
              isDefault = false;
            } else if (trimmed.startsWith('Path=')) {
              currentPath = trimmed.substring(5).trim();
            } else if (trimmed.startsWith('IsRelative=')) {
              isRel = trimmed.substring(11).trim() === '1';
            } else if (trimmed.startsWith('Default=1')) {
              isDefault = true;
            }
          }
          if (currentPath) {
            const fullP = isRel ? path.join(rootDir, currentPath) : currentPath;
            if (isDefault) candidateProfiles.unshift(fullP);
            else if (!candidateProfiles.includes(fullP)) candidateProfiles.push(fullP);
          }
        } catch (e) {}
      }

      // Also check subdirectories directly (e.g. Profiles/ or *.default-release)
      try {
        const subs = fs.readdirSync(rootDir);
        for (const sub of subs) {
          const p = path.join(rootDir, sub);
          try {
            if (fs.statSync(p).isDirectory() && !candidateProfiles.includes(p)) {
              candidateProfiles.push(p);
            }
          } catch (e) {}
        }
      } catch (e) {}

      const subProfilesDir = path.join(rootDir, 'Profiles');
      if (fs.existsSync(subProfilesDir)) {
        try {
          const subs = fs.readdirSync(subProfilesDir);
          for (const sub of subs) {
            const p = path.join(subProfilesDir, sub);
            try {
              if (fs.statSync(p).isDirectory() && !candidateProfiles.includes(p)) {
                candidateProfiles.push(p);
              }
            } catch (e) {}
          }
        } catch (e) {}
      }
    }

    // Some installations (notably sandboxed Firefox inside the macOS app
    // container) keep profiles where profiles.ini does not point, so fall back
    // to a bounded walk for places.sqlite before giving up.
    if (!candidateProfiles.some(dir => fs.existsSync(path.join(dir, 'places.sqlite')))) {
      for (const rootDir of ffSearchRoots) {
        if (!fs.existsSync(rootDir)) continue;
        for (const dir of findDirsWithFile(rootDir, 'places.sqlite')) {
          if (!candidateProfiles.includes(dir)) candidateProfiles.push(dir);
        }
      }
    }

    const { parseFirefoxPlacesTree } = require('../../bookmark-parser');

    for (const profDir of candidateProfiles) {
      const placesPath = path.join(profDir, 'places.sqlite');
      if (fs.existsSync(placesPath)) {
        const tmpFile = path.join(osTemp, `napture_import_ff_${Date.now()}_${Math.random().toString(36).substr(2, 5)}.db`);
        let tempDb = null;
        try {
          // Firefox keeps uncheckpointed places.sqlite pages in its -wal file,
          // so the copy has to bring that journal along or it reads as empty.
          copySqliteWithWal(placesPath, tmpFile);
          tempDb = new Database(tmpFile);

          const { bookmarkNodes, historyRows } = parseFirefoxPlacesTree(tempDb);

          if (wantHistory && historyRows && historyRows.length > 0) {
            for (const h of historyRows) {
              addHistory(h.url, h.title, '');
              importedHistoryCount++;
            }
          }

          if (wantBookmarks && bookmarkNodes && bookmarkNodes.length > 0) {
            const count = addBookmarksBatch(bookmarkNodes, 0);
            importedBookmarksCount += count;
            importedBookmarkNodes.push(...bookmarkNodes);
          }
        } catch (e) {
          console.error('Failed reading firefox places.sqlite:', e);
        } finally {
          try { if (tempDb) tempDb.close(); } catch (e) {}
          removeSqliteCopy(tmpFile);
        }

        if (importedBookmarksCount > 0 || importedHistoryCount > 0) {
          break;
        }
      }
    }

    if (importedBookmarksCount === 0 && importedHistoryCount === 0) {
      console.warn('[Import] No Firefox bookmarks or history found. Profiles checked:', candidateProfiles.length ? candidateProfiles : ffSearchRoots);
    }

    if (wantCookies) {
      for (const profDir of candidateProfiles) {
        const cPath = path.join(profDir, 'cookies.sqlite');
        if (fs.existsSync(cPath) && !firefoxCookiePaths.includes(cPath)) firefoxCookiePaths.push(cPath);
      }
    }
  }

  // 3. Cookies (Chromium and Firefox stores, best effort - see decryptChromiumCookieValue)
  let importedCookiesCount = 0;
  let skippedCookiesCount = 0;

  if (wantCookies) {
    const chromSameSite = { '-1': 'unspecified', '0': 'no_restriction', '1': 'lax', '2': 'strict' };
    const firefoxSameSite = { 0: 'no_restriction', 1: 'lax', 2: 'strict' };
    const activeSession = session.defaultSession;

    const saveCookie = async (details) => {
      try {
        await activeSession.cookies.set(details);
        importedCookiesCount++;
      } catch (e) {
        skippedCookiesCount++;
      }
    };

    for (const cPath of cookiePaths) {
      const tmpFile = path.join(osTemp, `napture_import_cookies_${Date.now()}_${Math.random().toString(36).substr(2, 5)}.db`);
      try {
        copySqliteWithWal(cPath, tmpFile);
        const tempDb = new Database(tmpFile);
        const rows = tempDb.prepare('SELECT * FROM cookies').all();
        tempDb.close();

        for (const row of rows) {
          const host = row.host_key;
          const name = row.name;
          if (!host || !name) { skippedCookiesCount++; continue; }

          let value = row.value ? String(row.value) : '';
          if (!value && row.encrypted_value) {
            value = decryptChromiumCookieValue(row.encrypted_value, host);
          }
          if (!value) { skippedCookiesCount++; continue; }

          const secure = Boolean(row.is_secure);
          const cookiePath = row.path || '/';
          const details = buildImportedCookieDetails({
            url: `${secure ? 'https' : 'http'}://${String(host).replace(/^\./, '')}${cookiePath}`,
            name: String(name),
            value: value,
            host: host,
            path: cookiePath,
            secure: secure,
            httpOnly: Boolean(row.is_httponly),
            sameSite: chromSameSite[String(row.samesite)] || 'unspecified'
          });
          const expirySeconds = Number(row.expires_utc) > 0 ? Math.round(Number(row.expires_utc) / 1000000 - 11644473600) : 0;
          if (expirySeconds > Math.floor(Date.now() / 1000)) details.expirationDate = expirySeconds;
          await saveCookie(details);
        }
      } catch (e) {
        console.error('Failed reading chromium cookies db:', e);
      } finally {
        removeSqliteCopy(tmpFile);
      }
    }

    for (const cPath of firefoxCookiePaths) {
      const tmpFile = path.join(osTemp, `napture_import_ff_cookies_${Date.now()}_${Math.random().toString(36).substr(2, 5)}.db`);
      try {
        copySqliteWithWal(cPath, tmpFile);
        const tempDb = new Database(tmpFile);
        const rows = tempDb.prepare('SELECT host, name, value, path, expiry, isSecure, isHttpOnly, sameSite FROM cookies').all();
        tempDb.close();

        for (const row of rows) {
          if (!row.host || !row.name || !row.value) { skippedCookiesCount++; continue; }
          const secure = Boolean(row.isSecure);
          const cookiePath = row.path || '/';
          const details = buildImportedCookieDetails({
            url: `${secure ? 'https' : 'http'}://${String(row.host).replace(/^\./, '')}${cookiePath}`,
            name: String(row.name),
            value: String(row.value),
            host: row.host,
            path: cookiePath,
            secure: secure,
            httpOnly: Boolean(row.isHttpOnly),
            sameSite: firefoxSameSite[row.sameSite] || 'unspecified'
          });
          const expirySeconds = Number(row.expiry) || 0;
          if (expirySeconds > Math.floor(Date.now() / 1000)) details.expirationDate = expirySeconds;
          await saveCookie(details);
        }
      } catch (e) {
        console.error('Failed reading firefox cookies db:', e);
      } finally {
        removeSqliteCopy(tmpFile);
      }
    }
  }

  const totalCount = importedBookmarksCount + importedHistoryCount + importedCookiesCount;

  // 3. Show completion status on importer window
  if (impWin && !impWin.isDestroyed()) {
    const subtitleParts = [];
    if (importedBookmarksCount > 0) subtitleParts.push(t('import_count_bookmarks', { count: importedBookmarksCount }));
    if (importedHistoryCount > 0) subtitleParts.push(t('import_count_history', { count: importedHistoryCount }));
    if (importedCookiesCount > 0) subtitleParts.push(t('import_count_cookies', { count: importedCookiesCount }));
    const subtitleMsg = totalCount > 0
      ? t('import_summary', { items: subtitleParts.join(', ') })
      : t('import_no_data');
    impWin.webContents.send('import-progress', {
      title: totalCount > 0 ? t('import_completed') : t('import_finished'),
      subtitle: subtitleMsg,
      count: totalCount,
      isComplete: true
    });
  }

  await new Promise(r => setTimeout(r, 1400));

  if (impWin && !impWin.isDestroyed()) {
    impWin.close();
  }

  setIsImporting(false);

  // 4. Open a fresh main window, unless setup is going to keep its own window.
  if (!setup) {
    const newMainWin = createBrowserWindow();
    if (newMainWin && newMainWin.webContents) {
      newMainWin.webContents.once('did-finish-load', () => {
        newMainWin.webContents.send('browser-data-imported', {
          browser: browserName,
          importedBookmarks: importedBookmarkNodes,
          importedBookmarksCount,
          importedHistoryCount,
          importedCookiesCount,
          skippedCookiesCount
        });
      });
    }
  }

  return {
    success: true,
    browser: browserName,
    importedBookmarks: importedBookmarkNodes,
    importedBookmarksCount,
    importedHistoryCount,
    importedCookiesCount,
    skippedCookiesCount,
    importedCount: totalCount
  };
});
};

module.exports.buildImportedCookieDetails = buildImportedCookieDetails;
