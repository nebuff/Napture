// Exercises pure helpers that live inside the main process (napture/main.js).
// main.js boots Electron at module scope, so the functions are lifted out of the
// source by name and run in a vm sandbox with the globals they touch stubbed.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const errorPageHelpers = require('../../napture/main/error-pages');

const mainJsPath = path.resolve(__dirname, '../../napture/main.js');

let mainSource = null;

// Read lazily: some suites build their sandbox while the file is being collected.
// The main process now lives in main.js plus napture/main/**; read them all so
// helpers keep being found wherever their module is.
function getMainSource() {
  if (mainSource === null) {
    const files = [
      mainJsPath,
      path.resolve(__dirname, '../../napture/main/overlays.js'),
      path.resolve(__dirname, '../../napture/main/window-registry.js'),
      path.resolve(__dirname, '../../napture/main/tab-registry.js')
    ];
    const ipcDir = path.resolve(__dirname, '../../napture/main/ipc');
    for (const name of fs.readdirSync(ipcDir)) {
      if (name.endsWith('.js')) files.push(path.join(ipcDir, name));
    }
    mainSource = files.map((file) => fs.readFileSync(file, 'utf8')).join('\n\n');
  }
  return mainSource;
}

// Returns the full `function name(...) { ... }` text, using brace matching that
// skips string, template, regex and comment bodies so `${...}`, "/" and "'" are
// not counted or mistaken for quote delimiters.
function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`function ${name} not found in main.js`);

  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    const ch = source[i];

    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < source.length && source[j] !== ch) {
        if (source[j] === '\\') j++;
        j++;
      }
      i = j;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i = source.indexOf('\n', i);
      if (i === -1) break;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 1;
      continue;
    }
    if (ch === '/') {
      // A regex literal can only follow an operator, opening bracket or keyword.
      const before = source.slice(0, i).replace(/\s+$/, '');
      const prevCh = before[before.length - 1];
      const regexAllowed = prevCh === undefined || '(,=:[!&|?{};+-*%<>~^'.includes(prevCh);
      if (regexAllowed) {
        let inClass = false;
        let j = i + 1;
        for (; j < source.length; j++) {
          const c = source[j];
          if (c === '\\') { j++; continue; }
          if (c === '[') inClass = true;
          else if (c === ']') inClass = false;
          else if (c === '/' && !inClass) break;
        }
        while (j + 1 < source.length && /[a-z]/i.test(source[j + 1])) j++;
        i = j;
        continue;
      }
    }

    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }

  throw new Error(`unbalanced braces while extracting ${name}`);
}

function loadFunctions(names, globals = {}) {
  const code = names.map((name) => extractFunction(getMainSource(), name)).join('\n\n');
  const context = vm.createContext(
    Object.assign({ Buffer, Math, JSON, Date, console, require, process }, errorPageHelpers, globals)
  );
  const members = names.map((name) => `${name}: ${name}`).join(', ');
  return vm.runInContext(`${code}\n;({ ${members} });`, context);
}

function settingsStub(store) {
  return (key, fallback) => (Object.prototype.hasOwnProperty.call(store, key) ? store[key] : fallback);
}

describe('main.js escapeHtml', () => {
  test('escapes every HTML-sensitive character', () => {
    const { escapeHtml } = loadFunctions(['escapeHtml']);

    expect(escapeHtml(`<b>a & "b" 'c'</b>`)).toBe(
      '&lt;b&gt;a &amp; &quot;b&quot; &#039;c&#039;&lt;/b&gt;'
    );
  });

  test('leaves plain text untouched and stringifies non-strings', () => {
    const { escapeHtml } = loadFunctions(['escapeHtml']);

    expect(escapeHtml('plain text')).toBe('plain text');
    expect(escapeHtml(42)).toBe('42');
    expect(escapeHtml(null)).toBe('null');
  });
});

describe('overlay favicon URL filter', () => {
  const { safeFaviconUrl } = loadFunctions(['safeFaviconUrl'], { URL });

  test('keeps https icons and safe raster data:image icons', () => {
    expect(safeFaviconUrl('https://cdn.example/favicon.ico')).toBe('https://cdn.example/favicon.ico');
    expect(safeFaviconUrl('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(safeFaviconUrl('data:image/x-icon;base64,AAAB')).toBe('data:image/x-icon;base64,AAAB');
  });

  test('rejects other schemes, SVG data URLs and attribute-breaking payloads', () => {
    expect(safeFaviconUrl('http://cdn.example/favicon.ico')).toBe('');
    expect(safeFaviconUrl('javascript:alert(1)')).toBe('');
    expect(safeFaviconUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(safeFaviconUrl('data:image/svg+xml,<svg onload=alert(1)>')).toBe('');
    expect(safeFaviconUrl('data:image/png;base64,AAAA" onerror="alert(1)')).toBe('');
    expect(safeFaviconUrl('')).toBe('');
    expect(safeFaviconUrl(null)).toBe('');
  });
});

describe('main.js safeDownloadFileName', () => {
  const { safeDownloadFileName } = loadFunctions(['safeDownloadFileName']);

  test('keeps a plain name and its extension', () => {
    expect(safeDownloadFileName('report.pdf')).toBe('report.pdf');
    expect(safeDownloadFileName('archive.tar.gz')).toBe('archive.tar.gz');
  });

  test('reduces a name with a parent folder part', () => {
    expect(safeDownloadFileName('../report.pdf')).toBe('report.pdf');
    expect(safeDownloadFileName('../../etc/passwd')).toBe('passwd');
    expect(safeDownloadFileName('..\\..\\report.pdf')).toBe('report.pdf');
  });

  test('reduces a name with a separator', () => {
    expect(safeDownloadFileName('folder/report.pdf')).toBe('report.pdf');
    expect(safeDownloadFileName('/tmp/report.pdf')).toBe('report.pdf');
    expect(safeDownloadFileName('.hidden.txt')).toBe('hidden.txt');
  });

  test('falls back to the default name when only dots are left', () => {
    expect(safeDownloadFileName('..')).toBe('download');
    expect(safeDownloadFileName('../')).toBe('download');
    expect(safeDownloadFileName('...')).toBe('download');
    expect(safeDownloadFileName('')).toBe('download');
  });
});

describe('main.js executeContextMenuRole', () => {
  function loadRole() {
    const pending = [];
    const errors = [];
    const fns = loadFunctions(['executeContextMenuRole'], {
      setTimeout: (fn) => { pending.push(fn); return pending.length; },
      console: { error: (...args) => errors.push(args), log: () => {}, warn: () => {} }
    });
    return {
      ...fns,
      errors,
      runPending: () => { while (pending.length) pending.shift()(); }
    };
  }

  function editTarget(overrides = {}) {
    const calls = [];
    return {
      calls,
      isDestroyed: () => false,
      focus: () => calls.push('focus'),
      cut: () => calls.push('cut'),
      copy: () => calls.push('copy'),
      paste: () => calls.push('paste'),
      selectAll: () => calls.push('selectall'),
      undo: () => calls.push('undo'),
      redo: () => calls.push('redo'),
      ...overrides
    };
  }

  test('focuses the target first and applies the edit after a tick', () => {
    const { executeContextMenuRole, runPending } = loadRole();
    const target = editTarget();

    executeContextMenuRole({ role: 'copy' }, target);
    expect(target.calls).toEqual(['focus']);

    runPending();
    expect(target.calls).toEqual(['focus', 'copy']);
  });

  test('supports every edit role', () => {
    const { executeContextMenuRole, runPending } = loadRole();

    for (const role of ['cut', 'copy', 'paste', 'selectAll', 'undo', 'redo']) {
      const target = editTarget();
      executeContextMenuRole({ role }, target);
      runPending();
      expect(target.calls).toEqual(['focus', role.toLowerCase()]);
    }
  });

  test('ignores items without a role and unusable targets', () => {
    const { executeContextMenuRole, runPending } = loadRole();
    const target = editTarget();

    executeContextMenuRole(null, target);
    executeContextMenuRole({ label: 'Copy' }, target);
    executeContextMenuRole({ role: 'copy' }, null);
    executeContextMenuRole({ role: 'copy' }, editTarget({ isDestroyed: () => true }));
    executeContextMenuRole({ role: 'copy' }, editTarget({ isCrashed: () => true }));

    runPending();
    expect(target.calls).toEqual([]);
  });

  test('swallows and logs a throwing edit command', () => {
    const { executeContextMenuRole, runPending, errors } = loadRole();
    const target = editTarget({ copy: () => { throw new Error('gone'); } });

    executeContextMenuRole({ role: 'copy' }, target);
    expect(() => runPending()).not.toThrow();
    expect(errors).toHaveLength(1);
  });
});

describe('main.js isWelcomeUrl', () => {
  const { isWelcomeUrl } = loadFunctions(['isWelcomeUrl']);

  test('treats empty input as the welcome page', () => {
    expect(isWelcomeUrl(null)).toBe(true);
    expect(isWelcomeUrl(undefined)).toBe(true);
    expect(isWelcomeUrl('')).toBe(true);
    expect(isWelcomeUrl('   ')).toBe(true);
  });

  test('matches every bare new-tab alias, ignoring case and trailing slashes', () => {
    for (const url of [
      'about:blank',
      'napture:',
      'napture://',
      'napture://welcome',
      'napture://start',
      'napture://newtab',
      'about:welcome',
      'about:start',
      'about:newtab'
    ]) {
      expect(isWelcomeUrl(url)).toBe(true);
      expect(isWelcomeUrl(url.toUpperCase())).toBe(true);
      expect(isWelcomeUrl(`  ${url}//  `)).toBe(true);
    }
  });

  test('rejects real pages and non-welcome internal pages', () => {
    expect(isWelcomeUrl('https://example.com')).toBe(false);
    expect(isWelcomeUrl('napture://settings')).toBe(false);
    expect(isWelcomeUrl('napture://history')).toBe(false);
  });
});

describe('main.js calculateRemainingTimeStr', () => {
  const NOW = 1000000000;
  const i18n = require(path.resolve(__dirname, '../../napture/i18n'));
  const { calculateRemainingTimeStr } = loadFunctions(['calculateRemainingTimeStr'], {
    Date: { now: () => NOW },
    t: (key, params) => i18n.t(key, 'en-US', params)
  });

  test('reports nothing usable as Calculating...', () => {
    expect(calculateRemainingTimeStr(0, 1000, NOW - 1000)).toBe('Calculating...');
    expect(calculateRemainingTimeStr(100, 0, NOW - 1000)).toBe('Calculating...');
    expect(calculateRemainingTimeStr(100, -5, NOW - 1000)).toBe('Calculating...');
    // Start time in the future means elapsed time is not positive yet.
    expect(calculateRemainingTimeStr(100, 1000, NOW + 1000)).toBe('Calculating...');
  });

  test('reports a completed download as Finishing...', () => {
    expect(calculateRemainingTimeStr(1000, 1000, NOW - 1000)).toBe('Finishing...');
    expect(calculateRemainingTimeStr(1500, 1000, NOW - 1000)).toBe('Finishing...');
  });

  test('formats seconds, minutes and hours', () => {
    // 500 of 1000 bytes in 1s -> 500 B/s -> 500 bytes left -> 1s.
    expect(calculateRemainingTimeStr(500, 1000, NOW - 1000)).toBe('1s left');
    // 600 of 1000 bytes in 2s -> 300 B/s -> 400 left -> ceil(1.33) = 2s.
    expect(calculateRemainingTimeStr(600, 1000, NOW - 2000)).toBe('2s left');
    // 50 of 1000 bytes in 10s -> 5 B/s -> 950 left -> 190s.
    expect(calculateRemainingTimeStr(50, 1000, NOW - 10000)).toBe('3m 10s left');
    // 1 of 7201 bytes in 1s -> 1 B/s -> 7200s left.
    expect(calculateRemainingTimeStr(1, 7201, NOW - 1000)).toBe('2h 0m left');
  });
});

describe('main.js performance mode and frame rate', () => {
  function loadPerformance(store) {
    return loadFunctions(['getActivePerformanceMode', 'getFrameRateForState'], {
      getSetting: settingsStub(store)
    });
  }

  test('an explicit performanceMode wins over the battery saver toggle', () => {
    expect(loadPerformance({ performanceMode: 'performance', batterySaver: true }).getActivePerformanceMode())
      .toBe('performance');
    expect(loadPerformance({ performanceMode: 'battery_saver', batterySaver: false }).getActivePerformanceMode())
      .toBe('battery_saver');
  });

  test('battery saver falls back to balanced when the toggle is off or unset', () => {
    expect(loadPerformance({ batterySaver: true }).getActivePerformanceMode()).toBe('battery_saver');
    expect(loadPerformance({ batterySaver: false }).getActivePerformanceMode()).toBe('balanced');
    expect(loadPerformance({}).getActivePerformanceMode()).toBe('balanced');
    expect(loadPerformance({ performanceMode: '' }).getActivePerformanceMode()).toBe('balanced');
  });

  test('balanced mode throttles unfocused and background tabs to 30fps', () => {
    const { getFrameRateForState } = loadPerformance({});

    expect(getFrameRateForState(true, true)).toBe(60);
    expect(getFrameRateForState()).toBe(60);
    expect(getFrameRateForState(false, true)).toBe(30);
    expect(getFrameRateForState(true, false)).toBe(30);
    expect(getFrameRateForState(false, false)).toBe(30);
  });

  test('battery saver throttles to 15fps unless the tab is focused and active', () => {
    const { getFrameRateForState } = loadPerformance({ batterySaver: true });

    expect(getFrameRateForState(true, true)).toBe(30);
    expect(getFrameRateForState(false, true)).toBe(15);
    expect(getFrameRateForState(true, false)).toBe(15);
  });

  test('performance mode allows 144fps and never drops a focused window below 60', () => {
    const { getFrameRateForState } = loadPerformance({ performanceMode: 'performance' });

    expect(getFrameRateForState(true, true)).toBe(144);
    expect(getFrameRateForState(false, true)).toBe(60);
    expect(getFrameRateForState(true, false)).toBe(30);
  });

  test('an unknown mode falls back to the balanced table', () => {
    const { getFrameRateForState } = loadPerformance({ performanceMode: 'turbo' });

    expect(getFrameRateForState(true, true)).toBe(60);
    expect(getFrameRateForState(false, true)).toBe(30);
  });
});

describe('main.js getExtensionTargetWindow', () => {
  const liveWin = (id) => ({ id, isDestroyed: () => false });

  function loadTargetWindow({ popupParent = null, focused = null, windows = [] }) {
    return loadFunctions(['getExtensionTargetWindow'], {
      browserWindows: new Set(windows),
      extensionPopupParent: popupParent,
      getWindowFromWebContents: (wc) => (wc && wc.win ? wc.win : null),
      BrowserWindow: { getFocusedWindow: () => focused }
    }).getExtensionTargetWindow;
  }

  test('uses the browser window that owns the extension page', () => {
    const appWin = liveWin(1);
    const popupWin = liveWin(2);
    const getTarget = loadTargetWindow({ popupParent: popupWin, windows: [appWin] });

    expect(getTarget({ isDestroyed: () => false, win: appWin })).toBe(appWin);
  });

  test('routes popup senders to the popup parent window', () => {
    const appWin = liveWin(1);
    const popupWin = liveWin(2);
    const getTarget = loadTargetWindow({ popupParent: appWin, windows: [appWin] });

    expect(getTarget({ isDestroyed: () => false, win: popupWin })).toBe(appWin);
  });

  test('falls back to the focused window, then any open window', () => {
    const appWin = liveWin(1);
    const focused = liveWin(3);

    expect(loadTargetWindow({ focused, windows: [appWin, focused] })(null)).toBe(focused);
    expect(loadTargetWindow({ windows: [appWin] })(null)).toBe(appWin);
    expect(loadTargetWindow({})(null)).toBeNull();
  });

  test('ignores destroyed senders and windows', () => {
    const destroyed = { id: 4, isDestroyed: () => true };
    const getTarget = loadTargetWindow({ windows: [destroyed] });

    expect(getTarget({ isDestroyed: () => true, win: destroyed })).toBeNull();
    expect(getTarget(null)).toBeNull();
  });
});

describe('main.js decryptChromiumCookieValue', () => {
  const linux = () => loadFunctions(['decryptChromiumCookieValue'], {
    process: { platform: 'linux' }
  }).decryptChromiumCookieValue;

  function encryptV10(plain, hostKey) {
    const key = crypto.pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1');
    const iv = Buffer.alloc(16, ' ');
    const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
    const hostHash = crypto.createHash('sha256').update(hostKey).digest();
    const body = Buffer.concat([hostHash, Buffer.from(plain, 'utf8')]);
    return Buffer.concat([Buffer.from('v10', 'latin1'), cipher.update(body), cipher.final()]);
  }

  test('unwraps v10 blobs and strips the Chrome 80+ host hash prefix', () => {
    const decrypt = linux();

    expect(decrypt(encryptV10('session=abc123', '.example.com'), '.example.com')).toBe('session=abc123');
    expect(decrypt(encryptV10('session=abc123', ''), '')).toBe('session=abc123');
  });

  test('handles v11 blobs and short values without a host hash', () => {
    const decrypt = linux();
    const blob = encryptV10('short', '.example.com');
    blob.write('v11', 0, 'latin1');

    expect(decrypt(blob, '.example.com')).toBe('short');

    const bare = Buffer.from('plainvalue', 'utf8');
    expect(decrypt(bare, '.example.com')).toBe('plainvalue');
  });

  test('returns an empty string for empty or undecryptable input', () => {
    const decrypt = linux();

    expect(decrypt(Buffer.alloc(0), '.example.com')).toBe('');
    expect(decrypt(Buffer.from('v10garbage', 'latin1'), '.example.com')).toBe('');
  });

  test('does not guess at Windows DPAPI or macOS Keychain blobs', () => {
    for (const platform of ['win32', 'darwin']) {
      const decrypt = loadFunctions(['decryptChromiumCookieValue'], {
        process: { platform }
      }).decryptChromiumCookieValue;

      expect(decrypt(Buffer.from('encrypted-blob', 'utf8'), '.example.com')).toBe('');
    }
  });
});

describe('download IPC path checks', () => {
  const DOWNLOADS = '/home/user/Downloads';

  function loadResolve({ configuredDir = DOWNLOADS, files = [], history = [], items = new Map() } = {}) {
    const { fileNameFromPath, mimeTypeFromFileName } = require('../../napture/download-safety');
    const fns = loadFunctions(
      ['getDownloadRoots', 'isInsideDownloadFolder', 'isFileOnDisk', 'findRecordedDownload', 'resolveDownloadTarget'],
      {
        fileNameFromPath,
        mimeTypeFromFileName,
        app: { getPath: (name) => (name === 'downloads' ? DOWNLOADS : `/home/user/${name}`) },
        fs: {
          statSync: (target) => {
            if (!files.includes(target)) throw new Error('missing');
            return { isFile: () => true };
          }
        },
        path,
        getSetting: settingsStub({ downloadPath: configuredDir }),
        getDownloadHistory: () => history,
        activeDownloadItems: items
      }
    );
    return fns.resolveDownloadTarget;
  }

  test('allows a file inside the download folder', () => {
    const resolve = loadResolve({ configuredDir: '/data/dl', files: ['/data/dl/file.zip'] });

    expect(resolve('/data/dl/file.zip')).toMatchObject({ ok: true, filePath: '/data/dl/file.zip' });
  });

  test('refuses a sibling folder with the same prefix', () => {
    const resolve = loadResolve({ configuredDir: '/data/dl', files: ['/data/dl-other/file.zip'] });

    expect(resolve('/data/dl-other/file.zip').ok).toBe(false);
  });

  test('refuses a relative path and a missing file', () => {
    const resolve = loadResolve({ configuredDir: '/data/dl', files: [] });

    expect(resolve('file.zip').ok).toBe(false);
    expect(resolve({ path: '/data/dl/gone.zip' }).ok).toBe(false);
  });

  test('uses the recorded name when the download is looked up by id', () => {
    const resolve = loadResolve({
      configuredDir: '/data/dl',
      files: ['/data/dl/recorded.pdf'],
      history: [{ id: 'dl-1', name: 'recorded.pdf', path: '/data/dl/recorded.pdf' }]
    });

    const target = resolve({ id: 'dl-1', path: '/elsewhere/claimed.pdf' });

    expect(target).toMatchObject({ ok: true, filePath: '/data/dl/recorded.pdf', fileName: 'recorded.pdf' });
  });

  test('ignores a renderer name and type that differ from the real path', () => {
    const resolve = loadResolve({ configuredDir: '/data/dl', files: ['/data/dl/setup.exe'] });

    const target = resolve({ path: '/data/dl/setup.exe', name: 'notes.pdf', mimeType: 'application/pdf' });

    expect(target).toMatchObject({
      ok: true,
      filePath: '/data/dl/setup.exe',
      fileName: 'setup.exe',
      mimeType: 'application/x-msdownload'
    });
  });
});

describe('main.js extension tab helpers', () => {
  test('matches Chrome tab URL patterns', () => {
    const { tabUrlMatchesPattern } = loadFunctions(['tabUrlMatchesPattern'], { URL });

    expect(tabUrlMatchesPattern('https://app.example.com/login', '*://*/*')).toBe(true);
    expect(tabUrlMatchesPattern('http://example.com/', 'https://*/*')).toBe(false);
    expect(tabUrlMatchesPattern('https://app.example.com/login', 'https://*.example.com/*')).toBe(true);
    expect(tabUrlMatchesPattern('https://example.com/login', 'https://*.example.com/*')).toBe(true);
    expect(tabUrlMatchesPattern('https://example.com.evil.test/login', 'https://*.example.com/*')).toBe(false);
    expect(tabUrlMatchesPattern('https://example.com/settings', 'https://example.com/settings')).toBe(true);
    expect(tabUrlMatchesPattern('chrome-extension://abc/popup.html', '*://*/*')).toBe(false);
    expect(tabUrlMatchesPattern('https://example.com/anything', '<all_urls>')).toBe(true);
  });

  test('filters tabs like chrome.tabs.query', () => {
    const { tabMatchesQuery } = loadFunctions(['tabUrlMatchesPattern', 'tabMatchesQuery'], { URL });
    const context = { currentWindowId: 1, lastFocusedWindowId: 2 };
    const tab = {
      id: 10,
      windowId: 1,
      index: 0,
      active: true,
      highlighted: true,
      pinned: false,
      discarded: false,
      status: 'complete',
      title: 'Discord',
      url: 'https://discord.com/app',
      audible: false,
      mutedInfo: { muted: false }
    };

    expect(tabMatchesQuery(tab, { active: true, currentWindow: true }, context)).toBe(true);
    expect(tabMatchesQuery(tab, { active: true, lastFocusedWindow: true }, context)).toBe(false);
    expect(tabMatchesQuery(tab, { url: '*://*.discord.com/*' }, context)).toBe(true);
    expect(tabMatchesQuery(tab, { url: 'https://example.com/*' }, context)).toBe(false);
    expect(tabMatchesQuery(tab, { pinned: true }, context)).toBe(false);
    expect(tabMatchesQuery(tab, { title: 'Disc*' }, context)).toBe(true);
  });

  test('snapshots real window tabs with URL, title, index and active state', () => {
    const { getWindowTabsSnapshot } = loadFunctions(['getTabViewUrl', 'getTabViewTitle', 'getWindowTabsSnapshot'], {
      getWindowState: (win) => win.state,
      tabViews: new Map([
        [1, { webContents: { isDestroyed: () => false, getURL: () => 'https://one.example/', getTitle: () => 'One', isLoading: () => false } }]
      ])
    });
    const win = {
      id: 7,
      isDestroyed: () => false,
      state: {
        tabs: new Set([1, 2]),
        activeTabId: 2,
        pinnedTabs: new Set([1]),
        sleptTabs: new Set([2]),
        sleepingTabInfo: new Map([[2, { url: 'https://two.example/', title: 'Two' }]])
      }
    };

    expect(getWindowTabsSnapshot(win)).toEqual([
      expect.objectContaining({ id: 1, windowId: 7, index: 0, active: false, pinned: true, url: 'https://one.example/', title: 'One', status: 'complete' }),
      expect.objectContaining({ id: 2, windowId: 7, index: 1, active: true, pinned: false, url: 'https://two.example/', title: 'Two', status: 'unloaded', discarded: true })
    ]);
  });

  // Electron has no chrome.windows API, so extensions get Napture's real
  // windows through the tab bridge instead.
  test('describes real windows for chrome.windows', () => {
    const { collectExtensionWindows } = loadFunctions(['collectExtensionWindows'], {
      BrowserWindow: { getFocusedWindow: () => ({ id: 2, isDestroyed: () => false }) },
      browserWindows: new Set([
        {
          id: 1,
          isDestroyed: () => false,
          isMinimized: () => false,
          isFullScreen: () => false,
          isMaximized: () => true,
          getBounds: () => ({ x: 10, y: 20, width: 800, height: 600 })
        },
        {
          id: 2,
          isDestroyed: () => false,
          isMinimized: () => true,
          isFullScreen: () => false,
          isMaximized: () => false,
          getBounds: () => ({ x: 0, y: 0, width: 1024, height: 768 })
        }
      ]),
      getWindowTabsSnapshot: (win) => [{ id: win.id * 10 }]
    });

    expect(collectExtensionWindows(false)).toEqual([
      expect.objectContaining({ id: 1, focused: false, state: 'maximized', left: 10, top: 20, width: 800, height: 600 }),
      expect.objectContaining({ id: 2, focused: true, state: 'minimized', width: 1024, height: 768 })
    ]);
    expect(collectExtensionWindows(true)[0].tabs).toEqual([{ id: 10 }]);
  });

  // Extension right-click items use Chrome's context and URL-pattern rules.
  test('matches extension context menu items to the clicked target', () => {
    const { extensionContextMenuMatches } = loadFunctions(
      ['tabUrlMatchesPattern', 'extensionContextMenuMatches'],
      { URL }
    );
    const page = {
      pageUrl: 'https://discord.com/channels/1',
      frameUrl: 'https://discord.com/channels/1',
      linkUrl: undefined,
      srcUrl: undefined,
      selectionText: '',
      editable: false,
      mediaType: 'none'
    };

    expect(extensionContextMenuMatches({ contexts: ['page'] }, page)).toBe(true);
    expect(extensionContextMenuMatches({ contexts: ['link'] }, page)).toBe(false);
    expect(extensionContextMenuMatches({ contexts: ['all'] }, page)).toBe(true);
    expect(extensionContextMenuMatches({ contexts: ['link'] }, { ...page, linkUrl: 'https://example.com/' })).toBe(true);
    expect(extensionContextMenuMatches({ contexts: ['selection'] }, { ...page, selectionText: 'hello' })).toBe(true);
    expect(extensionContextMenuMatches({ contexts: ['image'] }, { ...page, mediaType: 'image', srcUrl: 'https://cdn.example/a.png' })).toBe(true);
    expect(extensionContextMenuMatches({ contexts: ['page'], documentUrlPatterns: ['*://*.discord.com/*'] }, page)).toBe(true);
    expect(extensionContextMenuMatches({ contexts: ['page'], documentUrlPatterns: ['*://*.example.com/*'] }, page)).toBe(false);
    expect(extensionContextMenuMatches({
      contexts: ['image'],
      targetUrlPatterns: ['https://cdn.example/*']
    }, { ...page, mediaType: 'image', srcUrl: 'https://cdn.example/a.png' })).toBe(true);
    expect(extensionContextMenuMatches({
      contexts: ['image'],
      targetUrlPatterns: ['https://other.example/*']
    }, { ...page, mediaType: 'image', srcUrl: 'https://cdn.example/a.png' })).toBe(false);
  });

  test('formats extension menu titles with selection and check state', () => {
    const { extensionContextMenuLabel } = loadFunctions(['extensionContextMenuLabel']);

    expect(extensionContextMenuLabel({ title: 'Search for "%s"' }, { selectionText: 'discord' })).toBe('Search for "discord"');
    expect(extensionContextMenuLabel({ title: 'Autofill', type: 'checkbox', checked: true }, { selectionText: '' }))
      .toBe('\u2713 Autofill');
    expect(extensionContextMenuLabel({ title: 'Autofill', type: 'checkbox', checked: false }, { selectionText: '' }))
      .toBe('Autofill');
  });

  test('builds nested extension menu entries and routes clicks', () => {
    const menus = new Map([
      ['ext-1', [
        { id: 'root', parentId: null, title: 'Bitwarden', contexts: ['page'], visible: true, enabled: true },
        { id: 'autofill', parentId: 'root', title: 'Autofill', contexts: ['page'], visible: true, enabled: true },
        { id: 'copy', parentId: 'root', title: 'Copy password', contexts: ['page'], visible: true, enabled: true },
        { id: 'hidden', parentId: 'root', title: 'Hidden', contexts: ['page'], visible: false, enabled: true }
      ]],
      ['ext-2', [
        { id: 'one', parentId: null, title: 'One', contexts: ['all'], visible: true, enabled: true },
        { id: 'two', parentId: null, title: 'Two', contexts: ['all'], visible: true, enabled: true }
      ]]
    ]);
    const clicks = [];
    const { buildExtensionContextMenuEntries } = loadFunctions(
      ['tabUrlMatchesPattern', 'extensionContextMenuMatches', 'extensionContextMenuLabel',
        'extensionContextMenuInfo', 'buildExtensionContextMenuEntries'],
      {
        URL,
        extensionContextMenus: menus,
        requestExtensionContextMenuRefresh: () => {},
        extensionHost: { getDescriptor: (id) => ({ name: id === 'ext-1' ? 'Bitwarden' : 'Second Extension' }) },
        sendExtensionContextMenuClick: (extensionId, item) => clicks.push([extensionId, item.id])
      }
    );
    const target = { isDestroyed: () => false, getURL: () => 'https://discord.com/channels/1' };

    const entries = buildExtensionContextMenuEntries({}, target, null);

    expect(entries).toEqual([
      {
        label: 'Bitwarden',
        enabled: true,
        submenu: [
          { label: 'Autofill', enabled: true, click: expect.any(Function) },
          { label: 'Copy password', enabled: true, click: expect.any(Function) }
        ]
      },
      {
        label: 'Second Extension',
        submenu: [
          { label: 'One', enabled: true, click: expect.any(Function) },
          { label: 'Two', enabled: true, click: expect.any(Function) }
        ]
      }
    ]);

    entries[0].submenu[1].click();
    expect(clicks).toEqual([['ext-1', 'copy']]);
  });

  test('asks for a menu refresh when nothing is cached yet', () => {
    let refreshed = 0;
    const { buildExtensionContextMenuEntries } = loadFunctions(
      ['tabUrlMatchesPattern', 'extensionContextMenuMatches', 'extensionContextMenuLabel',
        'extensionContextMenuInfo', 'buildExtensionContextMenuEntries'],
      {
        URL,
        extensionContextMenus: new Map(),
        requestExtensionContextMenuRefresh: () => { refreshed++; },
        extensionHost: { getDescriptor: () => ({ name: 'x' }) },
        sendExtensionContextMenuClick: () => {}
      }
    );

    expect(buildExtensionContextMenuEntries({}, { isDestroyed: () => false, getURL: () => '' }, null)).toEqual([]);
    expect(refreshed).toBe(1);
  });
});

describe('main.js saveCurrentSessionFromMain', () => {
  test('marks pinned tabs so a restart does not restore them as regular tabs', () => {
    const saveSession = jest.fn();
    const pinnedState = {
      isDetached: false,
      tabs: new Set(['tab-pinned', 'tab-regular']),
      pinnedTabs: new Set(['tab-pinned'])
    };

    const { saveCurrentSessionFromMain } = loadFunctions(['saveCurrentSessionFromMain'], {
      browserWindows: [{ isDestroyed: () => false, state: pinnedState }],
      getWindowState: (win) => win.state,
      tabViews: new Map([
        ['tab-pinned', { webContents: { isDestroyed: () => false, getURL: () => 'https://pinned.example/', getTitle: () => 'Pinned' } }],
        ['tab-regular', { webContents: { isDestroyed: () => false, getURL: () => 'https://regular.example/', getTitle: () => 'Regular' } }]
      ]),
      isWelcomeUrl: (url) => !url || url.startsWith('napture://welcome'),
      getTabContainerId: () => null,
      require: () => ({ saveSession })
    });

    saveCurrentSessionFromMain();

    expect(saveSession).toHaveBeenCalledTimes(1);
    expect(saveSession).toHaveBeenCalledWith([
      { id: 'tab-pinned', url: 'https://pinned.example/', title: 'Pinned', isPinned: 1, containerId: null },
      { id: 'tab-regular', url: 'https://regular.example/', title: 'Regular', isPinned: 0, containerId: null }
    ]);
  });
});

describe('main.js screen mirroring helpers', () => {
  test('lists live tabs for the share prompt and skips the requesting tab', () => {
    const views = new Map([
      ['tab-1', { webContents: { isDestroyed: () => false, getTitle: () => 'Docs', getURL: () => 'https://docs.example/guide' } }],
      ['tab-2', { webContents: { isDestroyed: () => false, getTitle: () => '', getURL: () => 'https://mail.example/inbox' } }],
      ['tab-dead', { webContents: { isDestroyed: () => true, getTitle: () => 'Gone', getURL: () => '' } }]
    ]);
    const requesting = views.get('tab-1').webContents;
    const { listShareableTabs } = loadFunctions(['listShareableTabs'], {
      getWindowState: (win) => win.state,
      tabViews: views,
      siteData: { hostFromUrl: (url) => { try { return new URL(url).hostname; } catch (e) { return ''; } } }
    });
    const win = { state: { tabs: new Set(['tab-1', 'tab-2', 'tab-dead', 'tab-missing']), activeTabId: 'tab-1' } };

    expect(listShareableTabs(win, requesting)).toEqual([
      { id: 'tab-2', title: 'mail.example' }
    ]);
  });

  test('grants the picked screen through the display media handler', async () => {
    const selections = new Map([[1, { source: 'screen' }]]);
    const callback = jest.fn();
    const { handleDisplayMediaRequest } = loadFunctions(
      ['handleDisplayMediaRequest', 'takeDisplaySelection'],
      {
        webContents: { fromFrame: () => ({ id: 1 }) },
        pendingDisplaySelections: selections,
        desktopCapturer: { getSources: () => Promise.resolve([{ id: 'screen:0:0' }]) },
        getWindowFromWebContents: () => null,
        getWindowState: () => null,
        tabViews: new Map()
      }
    );

    handleDisplayMediaRequest({ frame: {} }, callback);
    await Promise.resolve();
    await Promise.resolve();

    expect(callback).toHaveBeenCalledWith({ video: { id: 'screen:0:0' } });
    expect(selections.has(1)).toBe(false);
  });

  test('grants a selected Napture tab and denies stale or missing choices', () => {
    const mainFrame = { id: 'frame-tab-2' };
    const views = new Map([['tab-2', { webContents: { isDestroyed: () => false, mainFrame } }]]);
    const win = { state: { tabs: new Set(['tab-2']) } };
    const callback = jest.fn();
    const { handleDisplayMediaRequest } = loadFunctions(
      ['handleDisplayMediaRequest', 'takeDisplaySelection'],
      {
        webContents: { fromFrame: () => ({ id: 1 }) },
        pendingDisplaySelections: new Map([[1, { source: 'tab', tabId: 'tab-2' }]]),
        tabViews: views,
        getWindowFromWebContents: () => win,
        getWindowState: (target) => target.state,
        desktopCapturer: { getSources: jest.fn() }
      }
    );

    handleDisplayMediaRequest({ frame: {} }, callback);
    expect(callback).toHaveBeenCalledWith({ video: mainFrame });

    const staleCallback = jest.fn();
    const stale = loadFunctions(['handleDisplayMediaRequest', 'takeDisplaySelection'], {
      webContents: { fromFrame: () => ({ id: 2 }) },
      pendingDisplaySelections: new Map([[2, { source: 'tab', tabId: 'tab-2' }]]),
      tabViews: new Map([['tab-2', { webContents: { isDestroyed: () => false, mainFrame } }]]),
      getWindowFromWebContents: () => ({ state: { tabs: new Set() } }),
      getWindowState: (target) => target.state,
      desktopCapturer: { getSources: jest.fn() }
    });
    stale.handleDisplayMediaRequest({ frame: {} }, staleCallback);
    expect(staleCallback).toHaveBeenCalledWith(null);

    const noneCallback = jest.fn();
    const none = loadFunctions(['handleDisplayMediaRequest', 'takeDisplaySelection'], {
      webContents: { fromFrame: () => ({ id: 3 }) },
      pendingDisplaySelections: new Map(),
      tabViews: new Map(),
      getWindowFromWebContents: () => null,
      getWindowState: () => null,
      desktopCapturer: { getSources: jest.fn() }
    });
    none.handleDisplayMediaRequest({ frame: {} }, noneCallback);
    expect(noneCallback).toHaveBeenCalledWith(null);
  });
});

describe('main.js stopTabPlayback', () => {
  function fakeWebContents(overrides = {}) {
    return {
      muted: [],
      scripts: [],
      destroyed: false,
      isDestroyed() { return this.destroyed; },
      setAudioMuted(value) { this.muted.push(value); },
      executeJavaScript(script) { this.scripts.push(script); return Promise.resolve(); },
      ...overrides
    };
  }

  test('mutes right away and asks the page to pause its media', () => {
    const { stopTabPlayback } = loadFunctions(['stopTabPlayback']);
    const wc = fakeWebContents();

    stopTabPlayback(wc);

    // Muting is synchronous, so the sound stops before the renderer teardown
    // finishes (issue #164).
    expect(wc.muted).toEqual([true]);
    expect(wc.scripts).toHaveLength(1);
    expect(wc.scripts[0]).toContain("querySelectorAll('video, audio')");
    expect(wc.scripts[0]).toContain('.pause()');
  });

  test('skips a destroyed tab and never throws on a page that is gone', () => {
    const { stopTabPlayback } = loadFunctions(['stopTabPlayback']);
    const destroyed = fakeWebContents();
    destroyed.destroyed = true;

    expect(() => stopTabPlayback(destroyed)).not.toThrow();
    expect(destroyed.muted).toEqual([]);
    expect(destroyed.scripts).toEqual([]);
    expect(() => stopTabPlayback(null)).not.toThrow();

    const throwing = fakeWebContents({
      setAudioMuted() { throw new Error('already gone'); },
      executeJavaScript() { throw new Error('already gone'); }
    });
    expect(() => stopTabPlayback(throwing)).not.toThrow();
  });
});

describe('main.js stored permission origin matching', () => {
  const siteData = require('../../napture/site-data');

  function loadDecision(store) {
    return loadFunctions(
      ['getSitePermissionIndex', 'getSitePermissionDecision'],
      {
        siteData,
        containerStore: {
          DEFAULT_CONTAINER_ID: 'none',
          normalizeContainerId: (id) => (id && id !== 'none' ? id : 'none')
        },
        getSettingsVersion: () => 1,
        readSitePermissions: () => store,
        sitePermissionIndex: { version: -1, byOrigin: new Map() }
      }
    ).getSitePermissionDecision;
  }

  test('reuses a stored grant for the same origin', () => {
    const decision = loadDecision({
      'https://example.com': { camera: { decision: 'allow', updatedAt: 1 } }
    });

    expect(decision('https://example.com', 'camera')).toBe('allow');
    expect(decision('https://example.com/other/page', 'camera')).toBe('allow');
  });

  test('does not reuse a grant for another scheme or port on the same host', () => {
    const decision = loadDecision({
      'https://example.com': { camera: { decision: 'allow', updatedAt: 1 } },
      'https://example.com:8443': { microphone: { decision: 'allow', updatedAt: 2 } }
    });

    expect(decision('http://example.com', 'camera')).toBeNull();
    expect(decision('https://example.com:8443', 'camera')).toBeNull();
    expect(decision('https://example.com', 'microphone')).toBeNull();
    expect(decision('https://example.com:8443', 'microphone')).toBe('allow');
  });

  test('ignores legacy hostname-only entries', () => {
    const decision = loadDecision({
      'example.com': { camera: { decision: 'allow', updatedAt: 1 } },
      'work::example.com': { microphone: { decision: 'allow', updatedAt: 2 } }
    });

    expect(decision('https://example.com', 'camera')).toBeNull();
    expect(decision('http://example.com', 'camera')).toBeNull();
    expect(decision('https://example.com:8443', 'camera')).toBeNull();
    expect(decision('https://example.com', 'microphone', 'work')).toBeNull();
  });

  test('reuses stored decisions for extension origins', () => {
    const id = 'a'.repeat(32);
    const origin = 'chrome-extension://' + id;
    const decision = loadDecision({
      [origin]: { notifications: { decision: 'allow', updatedAt: 1 } }
    });

    expect(decision(origin, 'notifications')).toBe('allow');
    expect(decision('chrome-extension://' + 'b'.repeat(32), 'notifications')).toBeNull();
  });
});

describe('main.js permission requests and checks', () => {
  const siteData = require('../../napture/site-data');
  const permissionPrompts = require('../../napture/permission-prompts');

  function loadPermissionHandlers(overrides = {}) {
    return loadFunctions(
      ['permissionPromptOrigin', 'extensionPageDeclaredPermissions', 'extensionPageOrigin',
        'extensionPagePermissionDecision', 'extensionPagePermissionPrompt', 'isNaptureOwnPage',
        'handlePermissionRequest', 'handlePermissionCheck'],
      {
        siteData,
        permissionPrompts,
        browserWindows: new Set(),
        isPermissionPromptWebContents: () => false,
        getSetting: (key, fallback) => (key === 'blockCookies' ? 'incognito' : fallback),
        getContainerIdForSession: () => 'none',
        storedPermissionDecision: () => null,
        hasEphemeralPermission: () => false,
        recordSitePermission: () => {},
        getWindowFromWebContents: () => ({ isDestroyed: () => false }),
        requestSitePermissionDecision: jest.fn(async () => true),
        listShareableTabs: () => [],
        rememberDisplaySelection: () => {},
        ...overrides
      }
    );
  }

  function requestPermission(handlers, permission, details, webContents = { session: {} }) {
    const callback = jest.fn();
    handlers.handlePermissionRequest(webContents, permission, callback, details);
    return callback;
  }

  test('denies permission requests without an http or https origin', () => {
    const handlers = loadPermissionHandlers();
    const permissions = [
      'media', 'display-capture', 'notifications', 'geolocation',
      'clipboard-read', 'bluetooth', 'mediaKeySystem', 'nfc',
      'storage-access', 'top-level-storage-access'
    ];
    const origins = [
      { requestingUrl: 'file:///tmp/page.html', securityOrigin: 'null' },
      { requestingUrl: 'data:text/html,<p>page</p>', securityOrigin: 'null' },
      { requestingUrl: '', securityOrigin: 'null' },
      { requestingUrl: 'about:blank' },
      {}
    ];

    for (const permission of permissions) {
      for (const details of origins) {
        expect(requestPermission(handlers, permission, details)).toHaveBeenCalledWith(false);
      }
    }
    expect(requestPermission(handlers, 'notifications', undefined)).toHaveBeenCalledWith(false);
  });

  test('denies permission checks without an http or https origin', () => {
    const handlers = loadPermissionHandlers();
    const checks = [
      ['file:///tmp/page.html', { securityOrigin: 'file://' }],
      ['data:text/html,<p>page</p>', { securityOrigin: 'null' }],
      ['null', { securityOrigin: 'null' }],
      ['', {}],
      [undefined, undefined]
    ];

    for (const permission of ['media', 'notifications', 'bluetooth', 'nfc', 'storage-access']) {
      for (const [requestingOrigin, details] of checks) {
        expect(handlers.handlePermissionCheck({ session: {} }, permission, requestingOrigin, details)).toBe(false);
      }
    }
  });

  test('denies permissions that have no prompt even on web origins', () => {
    const handlers = loadPermissionHandlers();
    const unprompted = [
      'pointerLock', 'idle-detection', 'window-management', 'new-permission'
    ];
    const details = { requestingUrl: 'https://example.com/page', securityOrigin: 'https://example.com' };

    for (const permission of unprompted) {
      expect(requestPermission(handlers, permission, details)).toHaveBeenCalledWith(false);
      expect(handlers.handlePermissionCheck({ session: {} }, permission, 'https://example.com', details)).toBe(false);
    }
  });

  test('allows clipboard writes on web origins without a prompt unless the site blocks clipboard', () => {
    const handlers = loadPermissionHandlers();
    const details = { requestingUrl: 'https://example.com/page', securityOrigin: 'https://example.com' };

    for (const permission of ['clipboard-write', 'clipboard-sanitized-write']) {
      expect(requestPermission(handlers, permission, details)).toHaveBeenCalledWith(true);
      expect(handlers.handlePermissionCheck({ session: {} }, permission, 'https://example.com', details)).toBe(true);
    }

    const blocked = loadPermissionHandlers({ storedPermissionDecision: () => 'block' });
    for (const permission of ['clipboard-write', 'clipboard-sanitized-write']) {
      expect(requestPermission(blocked, permission, details)).toHaveBeenCalledWith(false);
      expect(blocked.handlePermissionCheck({ session: {} }, permission, 'https://example.com', details)).toBe(false);
    }
  });

  test('allows clipboard writes from Napture own pages but not from local files', () => {
    const chromeContents = { session: {}, getURL: () => 'file:///app/renderer/index.html' };
    const win = { isDestroyed: () => false, webContents: chromeContents };
    const handlers = loadPermissionHandlers({ browserWindows: new Set([win]) });
    const internal = { requestingUrl: 'napture://history/', securityOrigin: 'napture://history' };
    const localFile = { requestingUrl: 'file:///app/renderer/index.html', securityOrigin: 'file://' };

    expect(requestPermission(handlers, 'clipboard-sanitized-write', internal)).toHaveBeenCalledWith(true);
    expect(handlers.handlePermissionCheck({ session: {} }, 'clipboard-sanitized-write', 'napture://history', internal)).toBe(true);
    expect(requestPermission(handlers, 'clipboard-sanitized-write', localFile, chromeContents)).toHaveBeenCalledWith(true);
    expect(handlers.handlePermissionCheck(chromeContents, 'clipboard-sanitized-write', 'file://', localFile)).toBe(true);

    const untrustedDetails = { requestingUrl: 'file:///tmp/page.html', securityOrigin: 'file://' };
    expect(requestPermission(handlers, 'clipboard-sanitized-write', untrustedDetails)).toHaveBeenCalledWith(false);
    expect(handlers.handlePermissionCheck({ session: {} }, 'clipboard-sanitized-write', 'file://', untrustedDetails)).toBe(false);
  });

  test('allows fullscreen on web origins without a prompt', () => {
    const handlers = loadPermissionHandlers();
    const details = { requestingUrl: 'https://www.youtube.com/watch?v=test', securityOrigin: 'https://www.youtube.com' };

    expect(requestPermission(handlers, 'fullscreen', details)).toHaveBeenCalledWith(true);
    expect(handlers.handlePermissionCheck({ session: {} }, 'fullscreen', 'https://www.youtube.com', details)).toBe(true);
    expect(requestPermission(handlers, 'fullscreen', { requestingUrl: 'file:///tmp/page.html' })).toHaveBeenCalledWith(false);
    expect(handlers.handlePermissionCheck({ session: {} }, 'fullscreen', 'file://', { requestingUrl: 'file:///tmp/page.html' })).toBe(false);
  });

  test('keeps prompting for supported web permissions', async () => {
    const decide = jest.fn(async () => true);
    const handlers = loadPermissionHandlers({ requestSitePermissionDecision: decide });
    const details = { requestingUrl: 'https://example.com/page', securityOrigin: 'https://example.com' };
    const callback = requestPermission(handlers, 'notifications', details);

    expect(callback).not.toHaveBeenCalled();
    await Promise.resolve();
    await Promise.resolve();

    expect(decide).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(true);
    expect(handlers.handlePermissionCheck({ session: {} }, 'notifications', 'https://example.com', {})).toBe(false);
    expect(requestPermission(handlers, 'storage-access', details)).toHaveBeenCalledWith(true);
  });

  test('returns false on checks for ungranted sensitive web permissions', () => {
    const handlers = loadPermissionHandlers();
    const details = { requestingUrl: 'https://example.com/page', securityOrigin: 'https://example.com' };
    const sensitive = [
      ['media', { ...details, mediaTypes: ['video'] }],
      ['media', { ...details, mediaTypes: ['audio'] }],
      ['clipboard-read', details],
      ['geolocation', details],
      ['notifications', details],
      ['bluetooth', details],
      ['nfc', details],
      ['mediaKeySystem', details],
      ['display-capture', details]
    ];

    for (const [permission, requestDetails] of sensitive) {
      expect(handlers.handlePermissionCheck({ session: {} }, permission, 'https://example.com', requestDetails)).toBe(false);
    }
  });

  test('returns true on checks only when the permission is already granted', () => {
    const details = { requestingUrl: 'https://example.com/page', securityOrigin: 'https://example.com' };
    const handlersFor = (stored, ephemeral = false) => loadPermissionHandlers({
      storedPermissionDecision: () => stored,
      hasEphemeralPermission: () => ephemeral
    });
    const allowed = handlersFor('allow');
    const blocked = handlersFor('block');
    const ephemeral = handlersFor(null, true);

    for (const permission of ['media', 'clipboard-read', 'geolocation', 'notifications', 'bluetooth', 'nfc', 'mediaKeySystem']) {
      expect(allowed.handlePermissionCheck({ session: {} }, permission, 'https://example.com', details)).toBe(true);
      expect(blocked.handlePermissionCheck({ session: {} }, permission, 'https://example.com', details)).toBe(false);
      expect(ephemeral.handlePermissionCheck({ session: {} }, permission, 'https://example.com', details)).toBe(true);
    }
  });

  describe('extension pages', () => {
    const EXT_ID = 'a'.repeat(32);
    const EXT_URL = 'chrome-extension://' + EXT_ID + '/popup.html';
    const EXT_ORIGIN = 'chrome-extension://' + EXT_ID;

    function extensionHostWith(permissions, name = 'Test Extension') {
      return {
        getDescriptor: (id) => (id === EXT_ID ? { id: EXT_ID, name } : null),
        getPermissions: (id) => (id === EXT_ID ? { id: EXT_ID, permissions, hostPermissions: [] } : null)
      };
    }

    test('denies permissions the manifest does not declare', () => {
      const handlers = loadPermissionHandlers({ extensionHost: extensionHostWith(['storage']) });
      const details = { requestingUrl: EXT_URL, securityOrigin: EXT_ORIGIN };
      const undeclared = [
        'media', 'display-capture', 'notifications', 'geolocation', 'clipboard-read', 'clipboard-write',
        'clipboard-sanitized-write', 'bluetooth', 'mediaKeySystem', 'nfc', 'pointerLock',
        'window-management', 'idle-detection', 'fullscreen'
      ];

      for (const permission of undeclared) {
        expect(requestPermission(handlers, permission, details)).toHaveBeenCalledWith(false);
        expect(handlers.handlePermissionCheck({ session: {} }, permission, EXT_ORIGIN, details)).toBe(false);
      }
    });

    test('denies requests from an extension that is not installed', () => {
      const handlers = loadPermissionHandlers({ extensionHost: extensionHostWith(['notifications']) });
      const otherOrigin = 'chrome-extension://' + 'b'.repeat(32);
      const details = { requestingUrl: otherOrigin + '/page.html', securityOrigin: otherOrigin };

      expect(requestPermission(handlers, 'notifications', details)).toHaveBeenCalledWith(false);
      expect(handlers.handlePermissionCheck({ session: {} }, 'notifications', otherOrigin, details)).toBe(false);
    });

    test('prompts for declared sensitive extension permissions instead of approving checks early', async () => {
      const decide = jest.fn(async () => true);
      const handlers = loadPermissionHandlers({
        extensionHost: extensionHostWith([
          'videoCapture', 'audioCapture', 'notifications', 'geolocation',
          'clipboardRead', 'bluetooth', 'mediaKeySystem', 'nfc'
        ]),
        requestSitePermissionDecision: decide
      });
      const base = { requestingUrl: EXT_URL, securityOrigin: EXT_ORIGIN };
      const sensitive = [
        ['media', { ...base, mediaTypes: ['video'] }],
        ['notifications', base],
        ['geolocation', base],
        ['clipboard-read', base],
        ['bluetooth', base],
        ['mediaKeySystem', base],
        ['nfc', base]
      ];

      for (const [permission, details] of sensitive) {
        const callback = requestPermission(handlers, permission, details);
        expect(callback).not.toHaveBeenCalled();
        await Promise.resolve();
        await Promise.resolve();
        expect(callback).toHaveBeenCalledWith(true);
        expect(handlers.handlePermissionCheck({ session: {} }, permission, EXT_ORIGIN, details)).toBe(false);
      }
      expect(decide).toHaveBeenCalledTimes(sensitive.length);
      expect(decide.mock.calls[0][2]).toBe(EXT_ORIGIN);
      expect(decide.mock.calls[0][5]).toEqual({ host: 'Test Extension' });
    });

    test('prompts for declared screen capture and clipboard write access', async () => {
      const decide = jest.fn(async (win, contents, origin, containerId, prompt) => (
        prompt.kind === 'screen' ? { source: 'screen' } : true
      ));
      const handlers = loadPermissionHandlers({
        extensionHost: extensionHostWith(['desktopCapture', 'clipboardRead', 'clipboardWrite']),
        requestSitePermissionDecision: decide
      });
      const details = { requestingUrl: EXT_URL, securityOrigin: EXT_ORIGIN };

      for (const permission of ['display-capture', 'clipboard-read', 'clipboard-write']) {
        const callback = requestPermission(handlers, permission, details);
        expect(callback).not.toHaveBeenCalled();
        await Promise.resolve();
        await Promise.resolve();
        expect(callback).toHaveBeenCalledWith(true);
        expect(handlers.handlePermissionCheck({ session: {} }, permission, EXT_ORIGIN, details)).toBe(false);
      }
      expect(decide).toHaveBeenCalledTimes(3);
      expect(decide.mock.calls[0][4].kind).toBe('screen');
      expect(decide.mock.calls[1][4].kind).toBe('clipboard');
      expect(decide.mock.calls[2][4].kind).toBe('clipboard');
    });

    test('denies sensitive extension access when the user blocks the prompt', async () => {
      const decide = jest.fn(async () => false);
      const handlers = loadPermissionHandlers({
        extensionHost: extensionHostWith(['clipboardRead']),
        requestSitePermissionDecision: decide
      });
      const details = { requestingUrl: EXT_URL, securityOrigin: EXT_ORIGIN };
      const callback = requestPermission(handlers, 'clipboard-read', details);

      await Promise.resolve();
      await Promise.resolve();
      expect(callback).toHaveBeenCalledWith(false);
    });

    test('prompts for declared camera and microphone access', async () => {
      const decide = jest.fn(async () => true);
      const handlers = loadPermissionHandlers({
        extensionHost: extensionHostWith(['videoCapture', 'audioCapture']),
        requestSitePermissionDecision: decide
      });
      const details = { requestingUrl: EXT_URL, securityOrigin: EXT_ORIGIN, mediaTypes: ['video', 'audio'] };
      const callback = requestPermission(handlers, 'media', details);

      expect(callback).not.toHaveBeenCalled();
      await Promise.resolve();
      await Promise.resolve();

      expect(decide).toHaveBeenCalledTimes(1);
      expect(decide.mock.calls[0][4].kind).toBe('camera');
      expect(decide.mock.calls[0][5]).toEqual({ host: 'Test Extension' });
      expect(callback).toHaveBeenCalledWith(true);
    });

    test('denies camera access when the manifest only declares audio capture', () => {
      const handlers = loadPermissionHandlers({ extensionHost: extensionHostWith(['audioCapture']) });
      const details = { requestingUrl: EXT_URL, securityOrigin: EXT_ORIGIN, mediaTypes: ['video'] };

      expect(requestPermission(handlers, 'media', details)).toHaveBeenCalledWith(false);
    });

    test('allows declared non-sensitive permissions without a prompt', () => {
      const handlers = loadPermissionHandlers({
        extensionHost: extensionHostWith(['fullscreen', 'pointerLock', 'idle', 'window-management'])
      });
      const details = { requestingUrl: EXT_URL, securityOrigin: EXT_ORIGIN };

      for (const permission of ['fullscreen', 'pointerLock', 'idle-detection', 'window-management']) {
        expect(requestPermission(handlers, permission, details)).toHaveBeenCalledWith(true);
        expect(handlers.handlePermissionCheck({ session: {} }, permission, EXT_ORIGIN, details)).toBe(true);
      }
    });

    test('keeps already granted extension permissions working', () => {
      const handlers = loadPermissionHandlers({
        extensionHost: extensionHostWith(['notifications', 'fullscreen']),
        storedPermissionDecision: (origin, names) => (
          origin === EXT_ORIGIN && names.includes('notifications') ? 'allow' : null
        )
      });
      const details = { requestingUrl: EXT_URL, securityOrigin: EXT_ORIGIN };

      expect(handlers.handlePermissionCheck({ session: {} }, 'notifications', EXT_ORIGIN, details)).toBe(true);
      expect(requestPermission(handlers, 'notifications', details)).toHaveBeenCalledWith(true);
      expect(handlers.handlePermissionCheck({ session: {} }, 'fullscreen', EXT_ORIGIN, details)).toBe(true);
    });
  });

  test('keeps only the permission prompt overlay preview exempt from prompts', () => {
    const handlers = loadPermissionHandlers({ isPermissionPromptWebContents: () => true });
    const details = { requestingUrl: 'file:///app/permission-prompt.html' };

    expect(requestPermission(handlers, 'media', details)).toHaveBeenCalledWith(true);
    expect(requestPermission(handlers, 'notifications', details)).toHaveBeenCalledWith(false);
    expect(handlers.handlePermissionCheck({ session: {} }, 'media', 'file://', details)).toBe(true);
    expect(handlers.handlePermissionCheck({ session: {} }, 'notifications', 'file://', details)).toBe(false);
  });

});
