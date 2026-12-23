// Auto updater: update check, package download, platform install steps and the
// post-update restart bookkeeping. Everything here is self-contained apart from
// the Electron handles and the active UI language passed in by main.js.
module.exports = function registerUpdaterIpc(deps) {
  const {
    app,
    BrowserWindow,
    ipcMain,
    shell,
    dialog,
    fs,
    path,
    clipboard,
    t,
    getSetting,
    setSetting,
    browserWindows,
    getAllBrowserSessions,
    saveCurrentSessionFromMain,
    getSettingsWindow,
    getIsImporting,
    getAppLang,
    getDevUpdateOverride,
    broadcastToAllRenderers
  } = deps;

const http = require('http');
const https = require('https');
const AdmZip = require('adm-zip');
const { lockNavigation } = require('./navigation-lock');
const { spawn } = require('child_process');
const {
  createUpdaterWorkFolder,
  writeUpdaterScript,
  removeUpdaterWorkFolder,
  addRunFolderCleanup,
  removeLegacyUpdaterLog
} = require('../updater-workdir');
const { isFlatpak, FLATPAK_UPDATES_MESSAGE } = require('../flatpak');

// Old builds kept one updater log at a fixed path in the temp folder. Clear it
// on startup so the leftover file does not stay on the machine. This has to run
// after the require above: before it, the binding is still uninitialised and
// reading it throws, which stops the whole main process from loading.
try {
  removeLegacyUpdaterLog(['/tmp/napture-updater.log', path.join(app.getPath('temp'), 'napture-updater.log')]);
} catch (e) {
  // A leftover log is never worth failing startup over.
}

let latestUpdateInfo = null;
let updaterWindow = null;
let updatePromptWindow = null;
let promptedUpdateKey = null;
let isUpdating = false;
let updateCancelRequested = false;
let updateApplyStarted = false;
let cancelActiveUpdateDownload = null;
let lastMeasuredDownloadSpeedBps = 0;
let lastDownloadSpeedSavedAt = 0;
// The package check-for-updates downloads in the background. install-update
// waits for it or reuses its cached, verified file instead of downloading again.
let backgroundUpdateTask = null;
let lastBackgroundStateEmitAt = 0;
// The last progress payload sent while an updater popup is opening. The popup
// script may not have subscribed yet, so send it again once the page loads.
let pendingUpdaterProgress = null;
const {
  GITHUB_RELEASES_URL,
  resolveUpdateChannel,
  buildUpdateCheckResult,
  sanitizeInstallerName
} = require('../updater-core');
const { buildDevUpdateResult } = require('../dev-console');
const { downloadUpdateToFile: downloadFile } = require('../update-download');
const {
  buildUpdateCachePaths,
  updateDownloadKey,
  writeUpdateReadyMarker,
  removeUpdateReadyMarker,
  isUpdateCacheReady,
  ensurePrivateUpdateCacheDir,
  verifyCachedUpdate,
  readSafeUpdateFile,
  lstatOwned,
  isSafeRegularFile,
  isSafeDirectory
} = require('../update-cache');
const {
  buildLinuxPackagePlan,
  buildLinuxFallbackPlan,
  formatLinuxInstallFailure,
  pkexecFailedBecauseBlocked,
  getMacBundlePath,
  buildMacInstallScript,
  buildWindowsInstallerScript
} = require('../update-install');
const {
  markUpdateRestart,
  readUpdateRestart,
  consumeUpdateRestart,
  cleanupStaleUpdatePartials
} = require('../update-session');
const { flushBrowserData } = require('../update-flush');
const {
  verifyUpdateSignature,
  signatureUrlFor,
  PINNED_UPDATE_PUBLIC_KEY_PEM,
  UPDATE_UNVERIFIED_MESSAGE
} = require('../update-signature');

let getUpdaterHtml;
try {
  ({ getUpdaterHtml } = require('../updater-ui'));
} catch (e) {
  console.warn('Failed to load updater-ui module, using built-in fallback:', e);
  getUpdaterHtml = (logoBase64) => `<!DOCTYPE html><html><body style="background:#0F0F14;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;font-family:sans-serif;"><h3>Updating Napture...</h3></body></html>`;
}

let getUpdatePromptHtml;
try {
  ({ getUpdatePromptHtml } = require('../update-prompt-ui'));
} catch (e) {
  console.warn('Failed to load update-prompt-ui module, using built-in fallback:', e);
  getUpdatePromptHtml = () => '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Update available</title></head><body><h3>Update available</h3><p>A new version of Napture has been downloaded.</p></body></html>';
}


function fetchGitHubReleases() {
  return new Promise((resolve, reject) => {
    const req = https.get(GITHUB_RELEASES_URL, {
      headers: {
        'User-Agent': `Napture/${app.getVersion()} (+https://github.com/nebuff/Napture)`,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode === 403 || res.statusCode === 429) {
          return reject(new Error('GitHub API rate limit reached. Try again later.'));
        }
        if (res.statusCode !== 200) {
          return reject(new Error(`GitHub release API returned HTTP ${res.statusCode}`));
        }
        try {
          const parsed = JSON.parse(data);
          if (!Array.isArray(parsed)) {
            return reject(new Error(parsed && parsed.message ? `GitHub: ${parsed.message}` : 'Unexpected response from GitHub'));
          }
          resolve(parsed);
        } catch (e) {
          reject(new Error('Invalid response from GitHub release API'));
        }
      });
    });

    req.on('error', (err) => reject(err));
    req.setTimeout(15000, () => {
      req.destroy(new Error('Timed out contacting GitHub'));
    });
  });
}

// How this copy was installed decides which artifact can actually replace it:
// an AppImage dropped next to an rpm/deb install updates nothing. Cached once
// per run; null means "not packaged / unknown", which keeps the old ordering.
let cachedInstallKind;
function detectInstallKind() {
  if (cachedInstallKind !== undefined) return cachedInstallKind;
  cachedInstallKind = computeInstallKind();
  return cachedInstallKind;
}

// Flatpak updates the app itself, so every in-app updater path is disabled.
function updatesDisabledByFlatpak() {
  return isFlatpak(process.env, fs.existsSync);
}

function computeInstallKind() {
  if (!app.isPackaged) return null;

  if (process.platform === 'win32') {
    // electron-builder's portable target runs from a temp copy and exposes the
    // real .exe in these vars, so the portable build can be replaced in place.
    return (process.env.PORTABLE_EXECUTABLE_FILE || process.env.PORTABLE_EXECUTABLE_DIR)
      ? 'portable'
      : 'nsis';
  }
  if (process.platform === 'darwin') return 'mac';
  if (process.platform !== 'linux') return null;

  if (process.env.APPIMAGE) return 'appimage';
  // Sandboxed builds are updated by their store; never hand them a package.
  if (process.env.SNAP || updatesDisabledByFlatpak()) return 'sandbox';

  // rpm and deb packages are owned by the system package manager.
  const execPath = process.execPath;
  const owners = [
    { kind: 'rpm', cmd: 'rpm', args: ['-qf', execPath] },
    { kind: 'deb', cmd: 'dpkg-query', args: ['-S', execPath] }
  ];
  const { execFileSync } = require('child_process');
  for (const owner of owners) {
    try {
      execFileSync(owner.cmd, owner.args, { stdio: 'ignore', timeout: 3000 });
      return owner.kind;
    } catch (e) {
      // ENOENT (manager not installed) or non-zero (file not owned by it).
    }
  }
  // A plain extracted tarball is what is left (Arch and manual installs).
  return 'tar';
}

ipcMain.handle('consume-update-restart', () => {
  try {
    const marker = readUpdateRestart(app.getPath('userData'));
    const restored = consumeUpdateRestart(app.getPath('userData'));
    try {
      // Only a confirmed update (the relaunched version is the version that
      // was being installed) makes the leftover package files safe to delete.
      const runningVersion = String(app.getVersion() || '').replace(/^v/i, '').trim();
      if (restored && marker && marker.targetVersion === runningVersion) {
        cleanupStaleUpdatePartials(updateCacheDirectory());
      }
    } catch (e) {
      // Cleanup must never prevent the post-update tab restore.
    }
    return restored;
  } catch (e) {
    return false;
  }
});

// Returns the update channel. A saved choice is kept across updates and is
// never rewritten here. Only when nothing is saved yet (first run or fresh
// install) does the installed build set the default.
function syncUpdateChannel() {
  const version = String(app.getVersion() || '');
  let savedChannel = null;
  try { savedChannel = getSetting('updateChannel', null); } catch (e) {}

  const channel = resolveUpdateChannel({ version, savedChannel });
  const hasSavedChannel = savedChannel !== null && savedChannel !== undefined && String(savedChannel).trim() !== '';
  if (!hasSavedChannel) {
    try { setSetting('updateChannel', channel); } catch (e) {}
  }
  return channel;
}

ipcMain.handle('is-flatpak', () => updatesDisabledByFlatpak());

ipcMain.handle('check-for-updates', async () => {
  const channel = syncUpdateChannel();
  const currentVersion = app.getVersion();

  // Flatpak installs and updates the app. No check, download or install runs.
  if (updatesDisabledByFlatpak()) {
    stopBackgroundUpdate();
    latestUpdateInfo = null;
    return {
      updateAvailable: false,
      channel,
      currentVersion,
      flatpak: true,
      updatesDisabled: true,
      updateMessage: FLATPAK_UPDATES_MESSAGE,
      background_download: publicBackgroundDownloadState(null)
    };
  }

  // The dev console can arm a fake release. Returning it here keeps every check
  // surface (Settings, the update card) on the same path as a real update.
  const devVersion = typeof getDevUpdateOverride === 'function' ? getDevUpdateOverride() : null;
  if (devVersion) {
    stopBackgroundUpdate();
    const result = buildDevUpdateResult({ version: devVersion, currentVersion });
    latestUpdateInfo = { ...result, currentVersion };
    return { ...result, currentVersion, background_download: publicBackgroundDownloadState(latestUpdateInfo) };
  }

  try {
    const releases = await fetchGitHubReleases();
    const result = buildUpdateCheckResult({
      releases,
      channel,
      currentVersion,
      platform: process.platform,
      arch: process.arch,
      installKind: detectInstallKind(),
      lastDownloadSpeedBps: getLastDownloadSpeedBps()
    });

    const checked = { ...result, currentVersion };
    latestUpdateInfo = result.updateAvailable ? checked : null;
    if (latestUpdateInfo) ensureBackgroundUpdateDownload(latestUpdateInfo);
    else stopBackgroundUpdate();
    return { ...checked, background_download: publicBackgroundDownloadState(latestUpdateInfo) };
  } catch (err) {
    return {
      error: err.message,
      channel,
      currentVersion,
      background_download: publicBackgroundDownloadState(latestUpdateInfo)
    };
  }
});

function openUpdaterWindow() {
  let logoBase64 = '';
  try {
    const logoPath = path.join(__dirname, '..', 'logo.png');
    if (fs.existsSync(logoPath)) {
      logoBase64 = fs.readFileSync(logoPath).toString('base64');
    }
  } catch (e) {
    console.error('Failed to read logo.png for updater:', e);
  }

  const win = new BrowserWindow({
    width: 460,
    height: 296,
    frame: false,
    // The card paints its own rounded surface; an opaque window would show a
    // square slab around it on Linux and Windows.
    transparent: true,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, '..', 'logo.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'updater-preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  lockNavigation(win.webContents);
  pendingUpdaterProgress = null;
  win.webContents.once('did-finish-load', () => {
    if (pendingUpdaterProgress && !win.isDestroyed()) {
      try { win.webContents.send('update-download-progress', pendingUpdaterProgress); } catch (e) {}
    }
  });

  const updaterHtmlPath = path.join(app.getPath('userData'), 'updater.html');
  try {
    const version = latestUpdateInfo && latestUpdateInfo.version;
    fs.writeFileSync(updaterHtmlPath, getUpdaterHtml(logoBase64, version, getAppLang()), 'utf8');
    writeUpdaterPageFiles(app.getPath('userData'), getAppLang());
    win.loadFile(updaterHtmlPath);
  } catch (e) {
    console.error('Failed to write/load updater HTML:', e);
  }
  return win;
}

// The updater page is loaded from userData, so its script and its locale data
// go next to the HTML file. The page asks for exactly these files and loads no
// other script.
function writeUpdaterPageFiles(dir, lang) {
  const pageDir = path.join(__dirname, '..', 'pages');
  for (const name of ['updater-page.js', 'updater-fallback-page.js', 'update-prompt-page.js']) {
    fs.writeFileSync(path.join(dir, name), fs.readFileSync(path.join(pageDir, name), 'utf8'), 'utf8');
  }
  fs.writeFileSync(path.join(dir, 'locale.js'), require('../i18n').clientLocaleCode(lang), 'utf8');
}

function closeUpdatePromptWindow() {
  const win = updatePromptWindow;
  updatePromptWindow = null;
  if (win && !win.isDestroyed()) {
    try { win.close(); } catch (e) {}
  }
}

// Shows the small "update available" card after the background download is
// ready. It never starts the install by itself: the user picks Later or
// Restart and Update. One prompt per release per app run keeps it from being
// annoying; the sidebar and Settings cards stay as reminders.
function openUpdatePromptWindow(info) {
  if (updatePromptWindow && !updatePromptWindow.isDestroyed()) {
    try {
      updatePromptWindow.show();
      updatePromptWindow.focus();
    } catch (e) {}
    return updatePromptWindow;
  }

  let logoBase64 = '';
  try {
    const logoPath = path.join(__dirname, '..', 'logo.png');
    if (fs.existsSync(logoPath)) {
      logoBase64 = fs.readFileSync(logoPath).toString('base64');
    }
  } catch (e) {
    console.error('Failed to read logo.png for update prompt:', e);
  }

  const win = new BrowserWindow({
    width: 460,
    height: 280,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    title: t('update_prompt_title'),
    icon: path.join(__dirname, '..', 'logo.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'update-prompt-preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  lockNavigation(win.webContents);
  updatePromptWindow = win;
  win.on('closed', () => {
    if (updatePromptWindow === win) updatePromptWindow = null;
  });
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    win.show();
    win.focus();
  });

  const promptHtmlPath = path.join(app.getPath('userData'), 'update-prompt.html');
  try {
    fs.writeFileSync(
      promptHtmlPath,
      getUpdatePromptHtml(logoBase64, info && info.version, getAppLang()),
      'utf8'
    );
    writeUpdaterPageFiles(app.getPath('userData'), getAppLang());
    win.loadFile(promptHtmlPath);
  } catch (e) {
    console.error('Failed to write/load update prompt HTML:', e);
  }
  return win;
}

function autoDownloadUpdatesEnabled() {
  try {
    const value = getSetting('autoDownloadUpdates', true);
    return value !== false && value !== 0 && value !== '0' && value !== 'false';
  } catch (e) {
    return true;
  }
}

function showUpdateAvailablePrompt(task) {
  if (!task || backgroundUpdateTask !== task) return false;
  if (task.state !== 'ready' || !isBackgroundTaskReady(task)) return false;
  if (!latestUpdateInfo || updateDownloadKey(latestUpdateInfo) !== task.key) return false;
  if (latestUpdateInfo.manual || latestUpdateInfo.dev || !latestUpdateInfo.download_url) return false;
  if (!autoDownloadUpdatesEnabled()) return false;
  if (isUpdating) return false;
  if (promptedUpdateKey === task.key) return false;
  promptedUpdateKey = task.key;
  openUpdatePromptWindow(task.info);
  return true;
}

// Remembers the average speed the downloader reports so the next update check
// can estimate its download time from a real transfer instead of a guess.
function rememberDownloadSpeed(speedBps) {
  const value = Number(speedBps);
  if (!Number.isFinite(value) || value <= 0) return;
  lastMeasuredDownloadSpeedBps = value;
  const now = Date.now();
  if (now - lastDownloadSpeedSavedAt < 1500) return;
  lastDownloadSpeedSavedAt = now;
  try {
    setSetting('lastDownloadSpeedBps', Math.round(value));
  } catch (e) {
    // A failed speed preference must never affect the update itself.
  }
}

function flushDownloadSpeed() {
  if (!(lastMeasuredDownloadSpeedBps > 0)) return;
  try {
    setSetting('lastDownloadSpeedBps', Math.round(lastMeasuredDownloadSpeedBps));
  } catch (e) {}
}

function getLastDownloadSpeedBps() {
  if (lastMeasuredDownloadSpeedBps > 0) return lastMeasuredDownloadSpeedBps;
  try {
    const stored = Number(getSetting('lastDownloadSpeedBps', 0));
    if (Number.isFinite(stored) && stored > 0) {
      lastMeasuredDownloadSpeedBps = stored;
      return stored;
    }
  } catch (e) {}
  return 0;
}

function broadcastBackgroundUpdateState(payload) {
  if (typeof broadcastToAllRenderers !== 'function') return;
  try { broadcastToAllRenderers('update-download-state', payload); } catch (e) {}
}

function publicBackgroundDownloadState(info) {
  const task = info && backgroundUpdateTask && backgroundUpdateTask.key === updateDownloadKey(info)
    ? backgroundUpdateTask
    : null;
  if (!task) return { state: 'idle', version: info && info.version ? info.version : null };
  return {
    state: task.state,
    version: task.version || null,
    percent: Math.max(0, Math.min(100, Math.round(Number(task.percent) || 0))),
    receivedBytes: Number(task.receivedBytes) || 0,
    totalBytes: Number(task.totalBytes) || 0,
    speedBps: Number(task.speedBps) || 0,
    remainingSeconds: Number(task.remainingSeconds) || 0,
    isExtracting: !!task.isExtracting,
    error: task.error || null
  };
}

function emitBackgroundUpdateState(task, force = false) {
  if (!task || backgroundUpdateTask !== task) return;
  const now = Date.now();
  if (!force && now - lastBackgroundStateEmitAt < 500) return;
  lastBackgroundStateEmitAt = now;
  broadcastBackgroundUpdateState(publicBackgroundDownloadState(task.info));
}

function currentBackgroundTask(info) {
  if (!info || !backgroundUpdateTask) return null;
  return backgroundUpdateTask.key === updateDownloadKey(info) ? backgroundUpdateTask : null;
}

function isBackgroundTaskReady(task) {
  return !!(task && task.state === 'ready' && task.verified === true &&
    isUpdateCacheReady(task.paths, task.key, task.info && task.info.download_size));
}

function stopBackgroundUpdate() {
  const task = backgroundUpdateTask;
  if (!task) return;
  backgroundUpdateTask = null;
  if (!task.settled) {
    try { task.controller.abort(); } catch (e) {}
    // A task waiting on verification has no download callback to settle its
    // promise, so settle it here to release any installer waiting on it.
    settleBackgroundTask(task, 'cancelled', null);
  }
}

function updateCacheDirectory() {
  return ensurePrivateUpdateCacheDir(path.join(app.getPath('userData'), 'update-cache'));
}

function updateCachePathsFor(info) {
  return buildUpdateCachePaths({
    version: info.version,
    installAction: info.install_action || 'extract',
    installerName: info.installer_name,
    cacheDir: updateCacheDirectory()
  });
}


// A complete file left by an earlier run can be reused without downloading it
// again, but only after its signature is checked. A smaller file is a partial
// for the resumable downloader to continue, so it is left untouched here.
async function reuseVerifiedUpdateFile(task, filePath) {
  const stat = lstatOwned(filePath);
  if (!stat || !stat.isFile() || stat.size <= 0) return false;
  const expected = Number(task.info.download_size);
  if (!Number.isFinite(expected) || expected <= 0 || stat.size !== expected) return false;

  let result;
  try {
    result = await verifyDownloadedUpdate(filePath, task.info.download_url, task.info.download_name);
  } catch (e) {
    result = { ok: false };
  }
  if (backgroundUpdateTask !== task) return false;
  if (result && result.ok) return true;
  if (isSafeRegularFile(filePath)) {
    try { fs.unlinkSync(filePath); } catch (e) {}
  }
  if (task.paths && task.paths.extractDir) {
    try { fs.rmSync(task.paths.extractDir, { recursive: true, force: true }); } catch (e) {}
  }
  removeUpdateReadyMarker(task.paths);
  return false;
}

function settleBackgroundTask(task, state, error) {
  if (!task || task.settled) return;
  task.settled = true;
  task.state = state;
  task.error = state === 'error'
    ? (error && error.message ? error.message : 'Update download failed')
    : null;
  task.isExtracting = false;
  task.resolve(state === 'ready'
    ? { ok: true, state: 'ready', version: task.version, task }
    : { ok: false, state, cancelled: state === 'cancelled', error: task.error, task });
}

function completeBackgroundTask(task) {
  if (!task || task.settled) return;
  if (backgroundUpdateTask !== task) {
    settleBackgroundTask(task, 'cancelled', null);
    return;
  }
  task.percent = 100;
  task.isExtracting = false;
  task.error = null;
  flushDownloadSpeed();
  settleBackgroundTask(task, 'ready', null);
  emitBackgroundUpdateState(task, true);
  showUpdateAvailablePrompt(task);
}

function failBackgroundTask(task, err) {
  if (!task || task.settled) return;
  const cancelled = !!(err && err.name === 'AbortError') ||
    !!(task.controller && task.controller.signal && task.controller.signal.aborted);
  if (backgroundUpdateTask === task) {
    settleBackgroundTask(task, cancelled ? 'cancelled' : 'error', cancelled ? null : err);
    emitBackgroundUpdateState(task, true);
  } else {
    settleBackgroundTask(task, 'cancelled', null);
  }
}

function finishPackageBackgroundTask(task) {
  if (!task || task.settled) return;
  if (backgroundUpdateTask !== task) {
    settleBackgroundTask(task, 'cancelled', null);
    return;
  }
  task.verified = true;
  writeUpdateReadyMarker(task.paths, task.info, task.key);
  completeBackgroundTask(task);
}

// Unzips a verified update bundle while the user keeps browsing. AdmZip's
// async extraction yields between files instead of blocking the main process.
async function extractBackgroundTask(task) {
  if (!task || task.settled) return;
  if (backgroundUpdateTask !== task) {
    settleBackgroundTask(task, 'cancelled', null);
    return;
  }

  task.state = 'preparing';
  task.isExtracting = true;
  task.percent = 100;
  task.error = null;
  emitBackgroundUpdateState(task, true);

  try {
    // Check the signed package again right before extraction.
    const verified = await verifyDownloadedUpdate(
      task.paths.zipPath,
      task.info.download_url,
      task.info.download_name
    );
    if (!verified || !verified.ok) {
      removeUpdateReadyMarker(task.paths);
      try { fs.unlinkSync(task.paths.zipPath); } catch (e) {}
      failBackgroundTask(task, new Error(UPDATE_UNVERIFIED_MESSAGE));
      return;
    }
    fs.rmSync(task.paths.extractDir, { recursive: true, force: true });
    fs.mkdirSync(task.paths.extractDir, { recursive: true, mode: 0o700 });
    const zip = new AdmZip(task.paths.zipPath);
    await new Promise((resolve, reject) => {
      zip.extractAllToAsync(task.paths.extractDir, true, false, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    if (backgroundUpdateTask !== task) {
      try { fs.rmSync(task.paths.extractDir, { recursive: true, force: true }); } catch (e) {}
      settleBackgroundTask(task, 'cancelled', null);
      return;
    }
    task.verified = true;
    writeUpdateReadyMarker(task.paths, task.info, task.key);
    completeBackgroundTask(task);
  } catch (err) {
    try { fs.rmSync(task.paths.extractDir, { recursive: true, force: true }); } catch (e) {}
    failBackgroundTask(task, new Error('Could not prepare the update: ' + ((err && err.message) || 'extraction failed')));
  }
}

async function runBackgroundUpdateTask(task) {
  const info = task.info;
  if (task.action === 'extract') {
    if (await reuseVerifiedUpdateFile(task, task.paths.zipPath)) {
      await extractBackgroundTask(task);
      return;
    }
  } else if (await reuseVerifiedUpdateFile(task, task.paths.filePath)) {
    finishPackageBackgroundTask(task);
    return;
  }
  if (task.settled || backgroundUpdateTask !== task) return;

  downloadUpdateToFile(info.download_url, task.paths.downloadPath, () => {
    if (backgroundUpdateTask !== task) {
      settleBackgroundTask(task, 'cancelled', null);
      return;
    }
    if (task.action === 'extract') extractBackgroundTask(task);
    else finishPackageBackgroundTask(task);
  }, (err) => {
    if (backgroundUpdateTask === task) failBackgroundTask(task, err);
    else settleBackgroundTask(task, 'cancelled', null);
  }, {
    resume: true,
    signal: task.controller.signal,
    assetName: info.download_name,
    onProgress: (payload) => {
      task.percent = Number(payload.percent) || 0;
      task.receivedBytes = Number(payload.receivedBytes) || 0;
      task.totalBytes = Number(payload.totalBytes) || 0;
      task.speedBps = Number(payload.speedBps) || 0;
      task.remainingSeconds = Number(payload.remainingSeconds) || 0;
      task.isExtracting = false;
      emitBackgroundUpdateState(task, false);
    }
  });
}

function startBackgroundUpdateTask(info) {
  const paths = updateCachePathsFor(info);
  const key = updateDownloadKey(info);
  const controller = new AbortController();
  let resolveTask;
  const promise = new Promise((resolve) => { resolveTask = resolve; });
  const task = {
    key,
    info,
    version: info.version || null,
    action: paths.action,
    paths,
    controller,
    promise,
    resolve: resolveTask,
    settled: false,
    state: 'downloading',
    percent: 0,
    receivedBytes: 0,
    totalBytes: Number(info.download_size) || 0,
    speedBps: 0,
    remainingSeconds: 0,
    isExtracting: false,
    error: null
  };
  backgroundUpdateTask = task;

  if (isUpdateCacheReady(paths, key, info.download_size)) {
    // Re-check the signed package before a cached entry counts as ready.
    verifyCachedUpdate(
      paths,
      key,
      info.download_size,
      (filePath) => verifyDownloadedUpdate(filePath, info.download_url, info.download_name)
    ).then((ok) => {
      if (backgroundUpdateTask !== task || task.settled) return;
      if (ok) {
        task.percent = 100;
        task.verified = true;
        completeBackgroundTask(task);
        return;
      }
      runBackgroundUpdateTask(task).catch((err) => failBackgroundTask(task, err));
    });
    return task;
  }

  emitBackgroundUpdateState(task, true);
  runBackgroundUpdateTask(task).catch((err) => failBackgroundTask(task, err));
  return task;
}

function ensureBackgroundUpdateDownload(info) {
  if (updatesDisabledByFlatpak()) {
    stopBackgroundUpdate();
    return null;
  }
  if (!info || info.manual || info.dev || !info.download_url || !/^https?:\/\//i.test(info.download_url) || !autoDownloadUpdatesEnabled()) {
    stopBackgroundUpdate();
    return null;
  }

  const key = updateDownloadKey(info);
  if (backgroundUpdateTask && backgroundUpdateTask.key === key) {
    if (backgroundUpdateTask.state === 'downloading' || backgroundUpdateTask.state === 'preparing') {
      return backgroundUpdateTask;
    }
    if (isBackgroundTaskReady(backgroundUpdateTask)) {
      showUpdateAvailablePrompt(backgroundUpdateTask);
      return backgroundUpdateTask;
    }
    backgroundUpdateTask = null;
  } else if (backgroundUpdateTask) {
    stopBackgroundUpdate();
  }
  return startBackgroundUpdateTask(info);
}

// The Settings toggle controls only the background download and its ready
// popup. Turning it off stops the transfer and closes the popup; it never
// installs anything. Turning it on starts (or reuses) the background download.
function applyAutoDownloadSetting() {
  if (updatesDisabledByFlatpak()) return false;
  if (!autoDownloadUpdatesEnabled()) {
    const hadTask = !!backgroundUpdateTask;
    promptedUpdateKey = null;
    stopBackgroundUpdate();
    closeUpdatePromptWindow();
    if (hadTask) {
      broadcastBackgroundUpdateState({
        state: 'cancelled',
        version: latestUpdateInfo && latestUpdateInfo.version ? latestUpdateInfo.version : null
      });
    }
    return false;
  }
  if (!latestUpdateInfo || latestUpdateInfo.manual || latestUpdateInfo.dev || !latestUpdateInfo.download_url) {
    return false;
  }
  ensureBackgroundUpdateDownload(latestUpdateInfo);
  return true;
}

function sendUpdaterProgress(payload) {
  if (payload) {
    pendingUpdaterProgress = payload;
    rememberDownloadSpeed(payload.speedBps);
  }
  if (updaterWindow && !updaterWindow.isDestroyed()) {
    updaterWindow.webContents.send('update-download-progress', payload);
  }
  // The settings About card downloads manual installers in place, so it needs
  // the same progress events as the updater window.
  if (getSettingsWindow() && !getSettingsWindow().isDestroyed()) {
    getSettingsWindow().webContents.send('update-download-progress', payload);
  }
}

// The installer helpers need Napture to exit, so the updater card is left as the
// only visible window with a clear "reopening" message instead of the whole app
// appearing to vanish at once.
function hideWindowsForUpdate() {
  if (!updaterWindow || updaterWindow.isDestroyed()) return;
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win || win === updaterWindow || win.isDestroyed()) continue;
    try { win.hide(); } catch (e) {}
  }
}

function prepareUpdaterInstallScreen(status) {
  hideWindowsForUpdate();
  sendUpdaterProgress({
    percent: 100,
    receivedBytes: 0,
    totalBytes: 0,
    speedBps: 0,
    remainingSeconds: 0,
    isExtracting: true,
    status
  });
}

function installingUpdateStatus() {
  const version = latestUpdateInfo && latestUpdateInfo.version ? ` ${latestUpdateInfo.version}` : '';
  return `Installing Napture${version}. It will reopen with your tabs.`;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

// The detached signature that must sit next to every release asset. A missing
// or unreachable signature is not an error here: the verifier reports it as
// "missing-signature" and the update is refused.
const MAX_SIGNATURE_BYTES = 16 * 1024;

function fetchUpdateSignatureText(url, redirectsLeft = 5) {
  return new Promise((resolve) => {
    if (!url || !/^https?:\/\//i.test(url)) {
      resolve('');
      return;
    }
    const client = url.startsWith('https:') ? https : http;
    let request;
    try {
      request = client.get(url, {
        headers: { 'User-Agent': `Napture/${app.getVersion()}`, Connection: 'close' }
      }, (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirectsLeft > 0) {
          res.resume();
          let nextUrl = '';
          try { nextUrl = new URL(res.headers.location, url).toString(); } catch (e) { nextUrl = ''; }
          resolve(nextUrl ? fetchUpdateSignatureText(nextUrl, redirectsLeft - 1) : '');
          return;
        }
        if (status !== 200) {
          res.resume();
          resolve('');
          return;
        }
        let text = '';
        let tooBig = false;
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (tooBig) return;
          text += chunk;
          if (text.length > MAX_SIGNATURE_BYTES) {
            tooBig = true;
            text = '';
            try { res.destroy(); } catch (e) {}
          }
        });
        res.on('end', () => resolve(tooBig ? '' : text));
        res.on('error', () => resolve(''));
      });
    } catch (e) {
      resolve('');
      return;
    }
    request.on('error', () => resolve(''));
    request.setTimeout(15000, () => {
      try { request.destroy(); } catch (e) {}
      resolve('');
    });
  });
}

// Reads the bytes on disk and checks them against the pinned key. The signature
// is a detached release asset, never a value taken from the update server, so a
// package that does not match the published signature cannot pass.
async function verifyDownloadedUpdate(filePath, downloadUrl, assetName) {
  let signatureText = '';
  try {
    signatureText = await fetchUpdateSignatureText(signatureUrlFor(downloadUrl, assetName));
  } catch (e) {
    signatureText = '';
  }
  const data = readSafeUpdateFile(filePath);
  if (!data) return { ok: false, reason: 'unreadable-file', message: UPDATE_UNVERIFIED_MESSAGE };
  return verifyUpdateSignature(data, signatureText, PINNED_UPDATE_PUBLIC_KEY_PEM);
}

// Streams an update package into destPath, emitting the same progress events the
// updater window renders for the zip flow. The retry/resume logic lives in
// update-download.js so it can be tested without Electron.
//
// Every caller (automatic install, zip extract, manual package download) goes
// through here, and the verifier below is always attached, so no download can
// reach an installer or an extract step without a valid signature.
function downloadUpdateToFile(url, destPath, done, fail, options = {}) {
  const customOnProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  downloadFile(url, destPath, done, fail, {
    ...options,
    userAgent: `Napture/${app.getVersion()}`,
    onProgress: (payload) => {
      sendUpdaterProgress(payload);
      if (customOnProgress) customOnProgress(payload);
    },
    verify: (filePath) => verifyDownloadedUpdate(filePath, url, options.assetName)
  });
}

// Chromium writes cookies and DOM storage out lazily. Every automatic install
// path below restarts Napture with app.exit() (or a detached helper that kills
// the process), which skips the graceful shutdown that normally flushes them,
// so the profile the new build opened was missing everything written since the
// last periodic write. Flush every session first: containers included.
async function flushBrowserDataForUpdate() {
  try {
    const result = await flushBrowserData(getAllBrowserSessions());
    if (result.failed > 0) {
      console.warn(`[Update] ${result.failed} of ${result.sessions} browser sessions did not flush before the restart${result.timedOut ? ' (timed out)' : ''}.`);
    }
    return result;
  } catch (e) {
    // A failed flush must never block the update from restarting.
    console.error('[Update] Failed to flush browser data before the restart:', e);
    return null;
  }
}

// Saves the open tabs and leaves a one-shot marker so the relaunched app
// restores them even when the startup preference is "new tab page".
function prepareUpdateRestart() {
  saveCurrentSessionFromMain();
  try {
    markUpdateRestart(
      app.getPath('userData'),
      Date.now(),
      latestUpdateInfo && latestUpdateInfo.version
    );
  } catch (e) {
    console.error('Failed to mark the update restart:', e);
  }
}

// AppImages are plain single files the user owns, so the swap needs no root:
// wait for this process to exit, overwrite the file, relaunch it.
function replaceAppImage(newFilePath) {
  const target = process.env.APPIMAGE;
  if (!target || !fs.existsSync(target)) {
    throw new Error('This copy is not running from an AppImage, so it cannot be replaced automatically.');
  }
  try {
    fs.accessSync(target, fs.constants.W_OK);
  } catch (e) {
    throw new Error(`No permission to replace ${target}. The new AppImage was downloaded to ${newFilePath}.`);
  }

  // app.exit() below skips before-quit, so snapshot the tabs here; the profile
  // is flushed in the exit timer, right before the process is replaced.
  prepareUpdateRestart();
  const workDir = createUpdaterWorkFolder(app.getPath('temp'));
  const script = `#!/bin/bash
# The helper lives in this run's private folder; remove the folder when done.
trap 'rm -rf "$(dirname "$0")"' EXIT
TARGET=${shellQuote(target)}
NEW=${shellQuote(newFilePath)}
PID=${process.pid}
while kill -0 "$PID" 2>/dev/null; do sleep 0.3; done
cp -f "$NEW" "$TARGET" && chmod +x "$TARGET"
rm -f "$NEW"
nohup "$TARGET" >/dev/null 2>&1 &
rm -rf "$(dirname "$0")"
`;
  try {
    const scriptPath = writeUpdaterScript(workDir, 'napture-appimage-update.sh', script);
    const child = spawn('/bin/bash', [scriptPath], { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e) {
    removeUpdaterWorkFolder(workDir);
    throw e;
  }
  prepareUpdaterInstallScreen(installingUpdateStatus());
  setTimeout(async () => {
    // app.exit() skips the graceful shutdown that writes Chromium's cookies
    // and DOM storage out, so flush the profile right before it goes away.
    await flushBrowserDataForUpdate();
    app.exit(0);
  }, 1800);
}

// The portable build runs from a temp copy; the file the user launches lives in
// PORTABLE_EXECUTABLE_FILE, so it can be swapped for the new one and relaunched.
function replacePortableExecutable(newFilePath) {
  const target = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  prepareUpdateRestart();
  const workDir = createUpdaterWorkFolder(app.getPath('temp'));
  const script = `@echo off
setlocal
set "NEW=${newFilePath}"
set "TARGET=${target}"
powershell -NoProfile -WindowStyle Hidden -Command "Wait-Process -Id ${process.pid} -ErrorAction SilentlyContinue"
move /y "%NEW%" "%TARGET%" >nul 2>&1
start "" "%TARGET%"
del /f /q "%~f0"
rmdir /s /q "%~dp0"
`;
  try {
    const scriptPath = writeUpdaterScript(workDir, 'napture-portable-update.cmd', script);
    const child = spawn('cmd.exe', ['/c', scriptPath], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  } catch (e) {
    removeUpdaterWorkFolder(workDir);
    throw e;
  }
  prepareUpdaterInstallScreen(installingUpdateStatus());
  setTimeout(async () => {
    // app.exit() skips the graceful shutdown that writes Chromium's cookies
    // and DOM storage out, so flush the profile right before it goes away.
    await flushBrowserDataForUpdate();
    app.exit(0);
  }, 1800);
}

function runCommand(command, args) {
  return new Promise((resolve) => {
    let output = '';
    let child;
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      resolve({ code: -1, output: e.message });
      return;
    }
    child.stdout.on('data', (chunk) => { output += chunk.toString(); });
    child.stderr.on('data', (chunk) => { output += chunk.toString(); });
    child.on('error', (err) => resolve({ code: -1, output: `${output}${err.message}` }));
    child.on('close', (code) => resolve({ code, output }));
  });
}

// When automatic installation still fails (elevation refused, a dependency
// error, ...), the updater popup closes within seconds: far too short to copy a
// long command. Keep the exact sudo command in a modal that can copy it.
async function showManualInstallDialog(err) {
  const manualCommand = err && err.manualCommand;
  if (!manualCommand) return false;

  const options = {
    type: 'error',
    title: t('update_dialog_title'),
    message: t('update_manual_message'),
    detail: t('update_manual_detail', { command: manualCommand }),
    buttons: [t('copy_command'), t('close')],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  };
  const parent = updaterWindow && !updaterWindow.isDestroyed() ? updaterWindow : null;
  const result = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);

  if (result.response === 0) {
    clipboard.writeText(manualCommand);
    return true;
  }
  return false;
}

// deb/rpm upgrades replace files in place; only the relaunch has to wait. The
// desktop's polkit dialog asks for permission once, then Napture restarts on the
// installed version with the session saved just before quitting.
async function installLinuxPackage(installKind, filePath) {
  const planOptions = {
    // Running as root (a container, or Napture started with sudo) needs no
    // elevation and must not open a password dialog.
    isRoot: typeof process.geteuid === 'function' && process.geteuid() === 0,
    pid: process.pid
  };
  let plan = buildLinuxPackagePlan(installKind, filePath, planOptions);
  if (plan.error) {
    const error = new Error(plan.error);
    if (plan.manualCommand) error.manualCommand = plan.manualCommand;
    throw error;
  }

  sendUpdaterProgress({
    percent: 100, receivedBytes: 0, totalBytes: 0, speedBps: 0, remainingSeconds: 0,
    isExtracting: true,
    status: plan.elevation === 'none'
      ? 'Installing update...'
      : 'Approve the system prompt to install Napture.'
  });

  let result = await runCommand(plan.command, plan.args);

  // Chromium marks this process no_new_privs (app.relaunch() does it on Linux
  // too), and the kernel then ignores pkexec's setuid bit: pkexec exits with
  // "pkexec must be setuid root" before any password dialog appears. Ask the
  // system manager instead; it shows the same polkit dialog but runs the
  // installer as root, outside this process tree.
  if (result.code !== 0 && pkexecFailedBecauseBlocked(result.output)) {
    const fallback = buildLinuxFallbackPlan(installKind, filePath, planOptions);
    if (fallback.error) {
      const error = new Error(fallback.error);
      if (fallback.manualCommand) error.manualCommand = fallback.manualCommand;
      throw error;
    }
    plan = fallback;
    result = await runCommand(plan.command, plan.args);
  }

  if (result.code !== 0) {
    const lines = String(result.output || '').split('\n').map((line) => line.trim()).filter(Boolean);
    const detail = lines[lines.length - 1] || '';
    const error = new Error(formatLinuxInstallFailure(detail, plan.manualCommand));
    // The install-update handler turns this into a copyable in-app dialog; the
    // command also stays on the error so a retry surface can show it again.
    error.manualCommand = plan.manualCommand || null;
    throw error;
  }

  await flushBrowserDataForUpdate();
  prepareUpdateRestart();
  const version = latestUpdateInfo && latestUpdateInfo.version ? ` ${latestUpdateInfo.version}` : '';
  prepareUpdaterInstallScreen(`Restarting Napture${version}. Your tabs will reopen.`);
  await new Promise((resolve) => setTimeout(resolve, 1600));
  app.relaunch();
  app.quit();
}

// macOS cannot replace its own running bundle. The detached helper waits for
// the app to exit, mounts the dmg, swaps the .app, and opens it once.
function installMacDmg(filePath) {
  const bundlePath = getMacBundlePath(process.execPath);
  if (!bundlePath) {
    throw new Error('This copy of Napture is not running from an app bundle, so it cannot replace itself.');
  }
  // The install script has its own EXIT trap for the mounted dmg; run that one
  // and then remove this run's folder, so the helper leaves nothing behind.
  const script = buildMacInstallScript({ dmgPath: filePath, bundlePath, pid: process.pid })
    .replace('trap cleanup EXIT', 'cleanup_run() { cleanup; rm -rf "$(dirname "$0")"; }\ntrap cleanup_run EXIT');
  prepareUpdateRestart();
  const workDir = createUpdaterWorkFolder(app.getPath('temp'));
  try {
    const scriptPath = writeUpdaterScript(workDir, 'napture-mac-update.sh', script);
    const child = spawn('/bin/bash', [scriptPath], { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e) {
    removeUpdaterWorkFolder(workDir);
    throw e;
  }
  prepareUpdaterInstallScreen(installingUpdateStatus());
  setTimeout(async () => {
    // app.exit() skips the graceful shutdown that writes Chromium's cookies
    // and DOM storage out, so flush the profile right before it goes away.
    await flushBrowserDataForUpdate();
    app.exit(0);
  }, 1800);
}

// A detached cmd helper waits for Napture to exit, runs the NSIS installer with
// /S --force-run (silent install plus one relaunch) and disappears. The install
// folder comes from this executable's path: left to itself, a silent assisted
// install falls back to its default directory instead of the one the user chose.
// A portable copy runs unpacked from a temp folder, so it must never be passed.
function installWindowsNsis(filePath) {
  prepareUpdateRestart();
  const installDir = detectInstallKind() === 'nsis' ? path.dirname(process.execPath) : '';
  const workDir = createUpdaterWorkFolder(app.getPath('temp'));
  // The batch file already deletes itself; the helper adds the folder so the
  // run leaves no trace. `(goto)` releases the file handle first.
  const script = addRunFolderCleanup(buildWindowsInstallerScript());
  try {
    const scriptPath = writeUpdaterScript(workDir, 'napture-nsis-update.cmd', script);
    const child = spawn('cmd.exe', ['/c', scriptPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: {
        ...process.env,
        NAPTURE_UPDATE_PID: String(process.pid),
        NAPTURE_UPDATE_INSTALLER: filePath,
        NAPTURE_UPDATE_TARGET: process.execPath,
        NAPTURE_UPDATE_INSTALL_DIR: installDir
      }
    });
    child.unref();
  } catch (e) {
    removeUpdaterWorkFolder(workDir);
    throw e;
  }
  prepareUpdaterInstallScreen(installingUpdateStatus());
  setTimeout(async () => {
    // app.exit() skips the graceful shutdown that writes Chromium's cookies
    // and DOM storage out, so flush the profile right before it goes away.
    await flushBrowserDataForUpdate();
    app.exit(0);
  }, 1800);
}

// Development console install: shows the same progress events the updater window
// renders, then returns without downloading, extracting or restarting anything.
let devInstallRun = 0;
async function simulateDevInstall() {
  const run = ++devInstallRun;
  const version = latestUpdateInfo && latestUpdateInfo.version ? latestUpdateInfo.version : '';
  const steps = [
    { percent: 0, status: 'Simulated update: preparing...' },
    { percent: 30, status: 'Simulated update: downloading package...' },
    { percent: 65, status: 'Simulated update: verifying package...' },
    { percent: 100, status: 'Simulated update: finished. Nothing was changed.' }
  ];
  for (const step of steps) {
    if (run !== devInstallRun) return { simulated: true, cancelled: true };
    sendUpdaterProgress({
      percent: step.percent,
      receivedBytes: 0,
      totalBytes: 0,
      speedBps: 0,
      remainingSeconds: 0,
      status: step.status
    });
    await new Promise((resolve) => setTimeout(resolve, 260));
  }
  return { simulated: true, version };
}

ipcMain.handle('dismiss-update-prompt', () => {
  closeUpdatePromptWindow();
  return { dismissed: true };
});

ipcMain.handle('install-update', async () => performInstallUpdate());

// The body stays below the handler registration so the source-inspection
// safety tests can keep checking the whole install path in one slice.
async function performInstallUpdate() {
  if (updatesDisabledByFlatpak()) {
    return { cancelled: true, disabled: true, reason: 'flatpak', message: FLATPAK_UPDATES_MESSAGE };
  }
  if (latestUpdateInfo && latestUpdateInfo.dev) return simulateDevInstall();
  if (isUpdating) return { cancelled: true };
  if (!latestUpdateInfo) throw new Error("No update information available. Check for updates first.");
  if (!latestUpdateInfo.download_url) {
    throw new Error(`Version ${latestUpdateInfo.version} has no automatic update package for this platform. Download it from ${latestUpdateInfo.release_url || 'https://github.com/nebuff/Napture/releases'}.`);
  }

  const action = latestUpdateInfo.install_action || 'extract';
  closeUpdatePromptWindow();
  isUpdating = true;
  updateCancelRequested = false;
  updateApplyStarted = false;
  cancelActiveUpdateDownload = null;
  updaterWindow = openUpdaterWindow();
  const thisUpdaterWindow = updaterWindow;

  function cleanupAndCloseUpdater(errMsg = null) {
    if (updaterWindow === thisUpdaterWindow) {
      isUpdating = false;
      updateApplyStarted = false;
      cancelActiveUpdateDownload = null;
    }
    if (thisUpdaterWindow && !thisUpdaterWindow.isDestroyed()) {
      if (errMsg) {
        try {
          thisUpdaterWindow.webContents.send('update-download-error', { error: errMsg });
        } catch (e) {}
        setTimeout(() => {
          if (thisUpdaterWindow && !thisUpdaterWindow.isDestroyed()) {
            thisUpdaterWindow.close();
          }
        }, 3000);
      } else {
        thisUpdaterWindow.close();
      }
    }
    if (browserWindows.size === 0 && !getIsImporting() && !isUpdating) {
      if (process.platform !== 'darwin') {
        app.quit();
      }
    }
  }

  // Cancellation is a clean no-op update: keep the popup up just long enough
  // to confirm, then close it without showing an error. Both the cancel path
  // and the downloader's abort callback can call this, so it stays one-shot.
  let updateCancelAnnounced = false;
  function markUpdateCancelled() {
    if (updateCancelAnnounced) return;
    updateCancelAnnounced = true;
    if (updaterWindow === thisUpdaterWindow) {
      updateCancelRequested = true;
      updateApplyStarted = false;
      isUpdating = false;
      cancelActiveUpdateDownload = null;
    }
    if (!thisUpdaterWindow || thisUpdaterWindow.isDestroyed()) return;
    try {
      thisUpdaterWindow.webContents.send('update-download-cancelled');
    } catch (e) {}
    setTimeout(() => {
      if (thisUpdaterWindow && !thisUpdaterWindow.isDestroyed()) thisUpdaterWindow.close();
    }, 900);
  }

  thisUpdaterWindow.on('closed', () => {
    // A fast retry can open a new popup before this one finishes closing; only
    // the current window may clear shared update state.
    if (updaterWindow === thisUpdaterWindow) {
      updaterWindow = null;
      isUpdating = false;
      updateApplyStarted = false;
      cancelActiveUpdateDownload = null;
    }
    if (browserWindows.size === 0 && !getIsImporting() && !isUpdating) {
      if (process.platform !== 'darwin') {
        app.quit();
      }
    }
  });

  // AppImage / portable / installer updates are applied by the platform itself,
  // so they only need the download, not the zip extraction below.
  if (action !== 'extract') {
    return new Promise((resolve, reject) => {
      // Same version-scoped cache path as the background download, so a partial
      // from one release is never appended to another and a ready file is reused.
      const cachePaths = updateCachePathsFor(latestUpdateInfo);
      const filePath = cachePaths.filePath;
      const controller = new AbortController();

      const finishPackageUpdate = async () => {
        // Check the signed package again right before install.
        let verified = null;
        try {
          verified = await verifyDownloadedUpdate(
            filePath,
            latestUpdateInfo.download_url,
            latestUpdateInfo.download_name
          );
        } catch (e) {
          verified = { ok: false };
        }
        if (!verified || !verified.ok) {
          removeUpdateReadyMarker(cachePaths);
          if (isSafeRegularFile(filePath)) {
            try { fs.unlinkSync(filePath); } catch (e) {}
          }
          failPackageUpdate(new Error(UPDATE_UNVERIFIED_MESSAGE));
          return;
        }
        cancelActiveUpdateDownload = null;
        updateApplyStarted = true;
        flushDownloadSpeed();
        sendUpdaterProgress({ percent: 100, receivedBytes: 0, totalBytes: 0, speedBps: 0, remainingSeconds: 0, isExtracting: true, status: 'Installing update...' });
        try {
          if (action === 'appimage') replaceAppImage(filePath);
          else if (action === 'portable') replacePortableExecutable(filePath);
          else if (action === 'deb' || action === 'rpm') {
            installLinuxPackage(action, filePath).then(resolve).catch(async (err) => {
              // Show the manual sudo command before the popup disappears; a
              // dialog problem must still close the updater instead of hanging it.
              try {
                await showManualInstallDialog(err);
              } finally {
                cleanupAndCloseUpdater(err.message || 'Could not install the update');
                reject(err);
              }
            });
            return;
          }
          else if (action === 'dmg') installMacDmg(filePath);
          else installWindowsNsis(filePath);
          resolve();
        } catch (err) {
          cleanupAndCloseUpdater(err.message || 'Could not apply the update');
          reject(err);
        }
      };

      const failPackageUpdate = (err) => {
        cancelActiveUpdateDownload = null;
        if (updateCancelRequested || (err && err.name === 'AbortError')) {
          // Keep the partial installer; the next click resumes it.
          markUpdateCancelled();
          resolve({ cancelled: true });
          return;
        }
        cleanupAndCloseUpdater(err.message || 'Network download error');
        reject(err);
      };

      // The background check already fetched and verified the package: apply
      // it now so the user only waits for the restart.
      const readyTask = currentBackgroundTask(latestUpdateInfo);
      if (isBackgroundTaskReady(readyTask)) {
        finishPackageUpdate();
        return;
      }
      if (readyTask && readyTask.state === 'ready' && backgroundUpdateTask === readyTask) {
        backgroundUpdateTask = null;
      }

      // A download is still running in the background. Wait for that transfer
      // instead of starting a second download for the same release.
      const runningTask = currentBackgroundTask(latestUpdateInfo);
      if (runningTask && (runningTask.state === 'downloading' || runningTask.state === 'preparing') && !runningTask.settled) {
        // Cancel is only offered while bytes are arriving; once the installer is
        // handed off, interrupting it would be unsafe.
        cancelActiveUpdateDownload = () => {
          try { controller.abort(); } catch (e) {}
          try { runningTask.controller.abort(); } catch (e) {}
        };
        runningTask.promise.then((outcome) => {
          if (outcome && outcome.cancelled) {
            cancelActiveUpdateDownload = null;
            markUpdateCancelled();
            resolve({ cancelled: true });
            return;
          }
          if (outcome && outcome.ok && isBackgroundTaskReady(runningTask)) {
            finishPackageUpdate();
            return;
          }
          failPackageUpdate(new Error((outcome && outcome.error) || 'Network download error'));
        });
        return;
      }

      // No background copy is available (for example it failed earlier): fetch
      // through the resumable foreground path.
      cancelActiveUpdateDownload = () => controller.abort();

      downloadUpdateToFile(latestUpdateInfo.download_url, filePath, finishPackageUpdate, failPackageUpdate, {
        resume: true,
        signal: controller.signal,
        assetName: latestUpdateInfo.download_name
      });
    });
  }

  return new Promise((resolve, reject) => {
    const url = latestUpdateInfo.download_url;
    
    const cachePaths = updateCachePathsFor(latestUpdateInfo);
    const zipPath = cachePaths.zipPath;
    const extractDir = cachePaths.extractDir;
    // One private folder for this run's helper script and log.
    let workDir = null;

    let extractCancelled = false;
    const controller = new AbortController();

    const verifyBeforeUse = async () => {
      let checked = null;
      try {
        checked = await verifyDownloadedUpdate(
          zipPath,
          latestUpdateInfo.download_url,
          latestUpdateInfo.download_name
        );
      } catch (e) {
        checked = { ok: false };
      }
      if (checked && checked.ok) return true;
      removeUpdateReadyMarker(cachePaths);
      try { fs.rmSync(extractDir, { recursive: true, force: true }); } catch (e) {}
      if (isSafeRegularFile(zipPath)) {
        try { fs.unlinkSync(zipPath); } catch (e) {}
      }
      return false;
    };

    const finishExtractedUpdate = async (alreadyExtracted = false) => {
      cancelActiveUpdateDownload = null;
      updateApplyStarted = true;
      try {
        // Check the signed package before extraction or reuse of a cached
        // folder.
        if (!(await verifyBeforeUse())) {
          throw new Error(UPDATE_UNVERIFIED_MESSAGE);
        }
        if (updaterWindow && !updaterWindow.isDestroyed()) {
          updaterWindow.webContents.send('update-download-progress', {
            percent: 100,
            receivedBytes: 0,
            totalBytes: 0,
            speedBps: 0,
            remainingSeconds: 0,
            isExtracting: true
          });
        }

        const reuseExtracted = alreadyExtracted && isSafeDirectory(extractDir);
        if (!reuseExtracted) {
          // Extract zip
          if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
          fs.mkdirSync(extractDir, { recursive: true, mode: 0o700 });

          const zip = new AdmZip(zipPath);
          zip.extractAllTo(extractDir, true);
        }

        // Check the signed package again right before install.
        if (!(await verifyBeforeUse())) {
          throw new Error(UPDATE_UNVERIFIED_MESSAGE);
        }

        flushDownloadSpeed();
            // The zip flow destroys the browser windows and exits through
            // app.exit(), so write cookies and DOM storage to the profile
            // before the tabs go away, then save the session to restore.
            await flushBrowserDataForUpdate();
            prepareUpdateRestart();

            // Close/destroy all other active browser and settings windows now that extraction is complete and verified
            const allWindows = BrowserWindow.getAllWindows();
            for (const win of allWindows) {
              if (win !== updaterWindow && !win.isDestroyed()) {
                win.destroy();
              }
            }

            const appPath = app.getAppPath(); // Should be resources/app without asar
            const execPath = process.execPath;
            const currentPid = process.pid;
            const isPackagedStr = app.isPackaged ? 'true' : 'false';
            
            workDir = createUpdaterWorkFolder(app.getPath('temp'));
            if (process.platform === 'win32') {
              const cmdPath = path.join(workDir, 'updater.cmd');
              const winExtractDir = extractDir.replace(/\//g, '\\');
              const winAppPath = appPath.replace(/\//g, '\\');
              const winExecPath = execPath.replace(/\//g, '\\');

              const cmdScript = `@echo off
setlocal
set "pidToWait=${currentPid}"
set "sourceDir=${winExtractDir}"
set "targetDir=${winAppPath}"
set "execPath=${winExecPath}"
set "isPackaged=${isPackagedStr}"

ping 127.0.0.1 -n 3 >nul 2>&1
taskkill /F /PID %pidToWait% >nul 2>&1

:continue_update
for %%F in ("%execPath%") do set "appName=%%~nxF"
taskkill /F /IM "%appName%" >nul 2>&1
ping 127.0.0.1 -n 2 >nul 2>&1

set "testFile=%targetDir%\\.write_test_%RANDOM%"
echo test > "%testFile%" 2>nul
if errorlevel 1 (
    if "%~1"=="ELEVATED" (
        exit /b
    )
    powershell -NoProfile -Command "Start-Process cmd.exe -ArgumentList '/c', '\"\"\"%~f0\"\"\" ELEVATED' -Verb RunAs -WindowStyle Hidden"
    exit /b
)
del "%testFile%" 2>nul

robocopy "%sourceDir%" "%targetDir%" /E /IS /IT /R:3 /W:1 /NP /NDL /NFL /NJH /NJS >nul 2>&1
if %ERRORLEVEL% GEQ 8 (
    xcopy "%sourceDir%\\*" "%targetDir%\\" /E /Y /H /R /C >nul 2>&1
)

if "%isPackaged%"=="true" (
    start "" "%execPath%"
) else (
    start "" "%execPath%" "%targetDir%"
)

(goto) 2>nul & del /f /q "%~f0"
`;
              writeUpdaterScript(workDir, 'updater.cmd', addRunFolderCleanup(cmdScript));
              const child = spawn('cmd.exe', ['/c', cmdPath], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true
              });
              child.unref();
            } else {
              const shPath = path.join(workDir, 'updater.sh');
              const appImageEnv = process.env.APPIMAGE || '';
              
              const shScript = `#!/bin/bash
# Napture Updater Script for Linux & macOS
# The log and the script sit in this run's private folder; remove both at exit.
trap 'rm -rf "$(dirname "$0")"' EXIT
LOG_FILE="${path.join(workDir, 'napture-updater.log')}"
echo "[\$(date)] Starting Napture update process..." > "\$LOG_FILE"

# Wait for main process to exit
WAIT_COUNT=0
while kill -0 ${currentPid} 2>/dev/null; do
    if [ \$WAIT_COUNT -ge 20 ]; then
        echo "[\$(date)] Terminating main PID ${currentPid}..." >> "\$LOG_FILE"
        kill -9 ${currentPid} 2>/dev/null
        sleep 1
        break
    fi
    WAIT_COUNT=\$((WAIT_COUNT+1))
    sleep 0.5
done

sleep 1

# Handle AppImage update mode
APPIMAGE_TARGET="${appImageEnv}"
if [ -n "\$APPIMAGE_TARGET" ] && [ -f "\$APPIMAGE_TARGET" ]; then
    echo "[\$(date)] AppImage mode detected. Target: \$APPIMAGE_TARGET" >> "\$LOG_FILE"
    NEW_APPIMAGE=\$(find "${extractDir}" -maxdepth 2 -name "*.AppImage" 2>/dev/null | head -n 1)
    if [ -n "\$NEW_APPIMAGE" ] && [ -f "\$NEW_APPIMAGE" ]; then
        echo "[\$(date)] Found new AppImage: \$NEW_APPIMAGE" >> "\$LOG_FILE"
        cp -f "\$NEW_APPIMAGE" "\$APPIMAGE_TARGET" >> "\$LOG_FILE" 2>&1
        chmod +x "\$APPIMAGE_TARGET" >> "\$LOG_FILE" 2>&1
    fi
    nohup "\$APPIMAGE_TARGET" >/dev/null 2>&1 &
    rm -rf "${extractDir}" "${zipPath}" "\$0"
    exit 0
fi

# Directory update mode (RPM, DEB, or local application folder)
TARGET_DIR="${appPath}"
echo "[\$(date)] Target application directory: \$TARGET_DIR" >> "\$LOG_FILE"

if [ -w "\$TARGET_DIR" ]; then
    echo "[\$(date)] Target directory is directly writable." >> "\$LOG_FILE"
    cp -rf "${extractDir}"/* "\$TARGET_DIR/" >> "\$LOG_FILE" 2>&1
else
    echo "[\$(date)] Target directory requires root elevation..." >> "\$LOG_FILE"
    if [ "\$(uname)" == "Darwin" ]; then
        osascript -e "do shell script \\"cp -rf '${extractDir}'/* '\$TARGET_DIR/'\\" with administrator privileges" >> "\$LOG_FILE" 2>&1
    else
        # Linux Polkit / sudo elevation
        if command -v pkexec >/dev/null 2>&1; then
            echo "[\$(date)] Invoking pkexec authentication..." >> "\$LOG_FILE"
            pkexec bash -c "cp -rf '${extractDir}'/* '\$TARGET_DIR/' && chmod -R a+rX '\$TARGET_DIR/'" >> "\$LOG_FILE" 2>&1
        elif command -v kdesu >/dev/null 2>&1; then
            echo "[\$(date)] Invoking kdesu..." >> "\$LOG_FILE"
            kdesu -c "cp -rf '${extractDir}'/* '\$TARGET_DIR/' && chmod -R a+rX '\$TARGET_DIR/'" >> "\$LOG_FILE" 2>&1
        elif command -v gksu >/dev/null 2>&1; then
            echo "[\$(date)] Invoking gksu..." >> "\$LOG_FILE"
            gksu "bash -c \\"cp -rf '${extractDir}'/* '\$TARGET_DIR/' && chmod -R a+rX '\$TARGET_DIR/'\\"" >> "\$LOG_FILE" 2>&1
        elif [ -n "\$SUDO_ASKPASS" ] && command -v sudo >/dev/null 2>&1; then
            echo "[\$(date)] Invoking sudo -A..." >> "\$LOG_FILE"
            sudo -A bash -c "cp -rf '${extractDir}'/* '\$TARGET_DIR/' && chmod -R a+rX '\$TARGET_DIR/'" >> "\$LOG_FILE" 2>&1
        else
            echo "[\$(date)] Invoking sudo..." >> "\$LOG_FILE"
            sudo bash -c "cp -rf '${extractDir}'/* '\$TARGET_DIR/' && chmod -R a+rX '\$TARGET_DIR/'" >> "\$LOG_FILE" 2>&1
        fi
    fi
fi

chmod -R a+rX "\$TARGET_DIR/" 2>/dev/null || true
echo "[\$(date)] Copy finished. Relaunching Napture..." >> "\$LOG_FILE"
sleep 1

# Relaunch application cleanly
if [ "\$(uname)" == "Darwin" ] && [ "${isPackagedStr}" == "true" ]; then
    open -a "${execPath}/../../.."
else
    if [ "${isPackagedStr}" == "true" ]; then
        nohup "${execPath}" >/dev/null 2>&1 &
    else
        nohup "${execPath}" "\$TARGET_DIR" >/dev/null 2>&1 &
    fi
fi

echo "[\$(date)] Relaunch complete. Cleaning up..." >> "\$LOG_FILE"
rm -rf "${extractDir}" "${zipPath}" "\$(dirname "\$0")"
`;
              writeUpdaterScript(workDir, 'updater.sh', shScript, { executable: true });
              const child = spawn(shPath, [], { detached: true, stdio: 'ignore' });
              child.unref();
            }
            
            setTimeout(() => {
              app.exit(0);
              resolve();
            }, 600);
      } catch (e) {
        removeUpdaterWorkFolder(workDir);
        cleanupAndCloseUpdater("Extraction or script creation failed: " + e.message);
        reject(new Error("Extraction or script creation failed: " + e.message));
      }
      // The install helper removes the staged folder and zip after it finishes.
    };

    const failExtractDownload = (err) => {
      cancelActiveUpdateDownload = null;
      if (updateCancelRequested || (err && err.name === 'AbortError')) {
        // The partial zip stays in temp so the next click resumes it.
        markUpdateCancelled();
        resolve({ cancelled: true });
        return;
      }
      cleanupAndCloseUpdater(err.message || 'Network download error');
      reject(err);
    };

    // The background task already downloaded and extracted this release, so
    // only the final swap and restart remain.
    const readyTask = currentBackgroundTask(latestUpdateInfo);
    if (isBackgroundTaskReady(readyTask)) {
      finishExtractedUpdate(true);
      return;
    }
    if (readyTask && readyTask.state === 'ready' && backgroundUpdateTask === readyTask) {
      backgroundUpdateTask = null;
    }

    // A background download is still in flight: attach to it and keep the
    // cancel control working while its bytes are arriving.
    const runningTask = currentBackgroundTask(latestUpdateInfo);
    if (runningTask && (runningTask.state === 'downloading' || runningTask.state === 'preparing') && !runningTask.settled) {
      if (runningTask.state === 'preparing') {
        // Extraction already started while browsing. Finishing the swap is the
        // only safe path now, so show the preparing state and lock cancel.
        updateApplyStarted = true;
        sendUpdaterProgress({ percent: 100, receivedBytes: 0, totalBytes: 0, speedBps: 0, remainingSeconds: 0, isExtracting: true, status: 'Preparing update...' });
      } else {
        cancelActiveUpdateDownload = () => {
          if (extractCancelled) return;
          extractCancelled = true;
          try { controller.abort(); } catch (e) {}
          try { runningTask.controller.abort(); } catch (e) {}
        };
      }
      runningTask.promise.then((outcome) => {
        if (!outcome || outcome.cancelled) {
          cancelActiveUpdateDownload = null;
          markUpdateCancelled();
          resolve({ cancelled: true });
          return;
        }
        if (outcome.ok && isBackgroundTaskReady(runningTask)) {
          finishExtractedUpdate(true);
          return;
        }
        failExtractDownload(new Error((outcome && outcome.error) || 'Network download error'));
      });
      return;
    }

    cancelActiveUpdateDownload = () => {
      if (extractCancelled) return;
      extractCancelled = true;
      try { controller.abort(); } catch (e) {}
      markUpdateCancelled();
    };

    // Fetch through the resumable downloader so a cancelled update can keep
    // its partial zip and pick up with a Range request on the next try.
    downloadUpdateToFile(url, zipPath, () => {
      finishExtractedUpdate(false);
    }, failExtractDownload, { resume: true, signal: controller.signal, assetName: latestUpdateInfo.download_name });
  });
}

// Only a download can be cancelled. Once the package is extracted or handed to
// the platform installer, stopping halfway would leave the app in a partial
// state, so the request is refused and the popup hides its cancel control.
ipcMain.handle('cancel-update', () => {
  if (updateApplyStarted) return { cancelled: false, reason: 'install-started' };
  if (!cancelActiveUpdateDownload) return { cancelled: false, reason: 'not-downloading' };
  updateCancelRequested = true;
  try {
    cancelActiveUpdateDownload();
  } catch (e) {
    updateCancelRequested = false;
    return { cancelled: false, reason: 'abort-failed' };
  }
  return { cancelled: true };
});

// Manual updates (deb/rpm/dmg/tar) cannot be applied in place. Instead of
// handing the asset URL to the system browser (which silently does nothing on
// machines with no default browser configured), fetch the package itself.
ipcMain.handle('download-update-package', async () => {
  if (updatesDisabledByFlatpak()) throw new Error(FLATPAK_UPDATES_MESSAGE);
  if (!latestUpdateInfo) throw new Error('Check for updates first.');
  // Only a real package is downloaded. When this system has none (snap/flatpak)
  // the UI falls back to opening the release page instead.
  const url = latestUpdateInfo.installer_url;
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error('This release has no downloadable package for your system.');
  }
  if (latestUpdateInfo.install_action && latestUpdateInfo.install_action !== 'manual') {
    throw new Error('This update can be installed automatically.');
  }

  const downloadDir = app.getPath('downloads');
  const fileName = sanitizeInstallerName(latestUpdateInfo.installer_name, url);
  const destPath = path.join(downloadDir, fileName);
  // Write to .part and rename only when complete, so a half-written file is
  // never mistaken for an installer. The .part file survives a failure and the
  // next click resumes from it with a Range request.
  const partPath = `${destPath}.part`;

  await new Promise((resolve, reject) => {
    downloadUpdateToFile(url, partPath, resolve, reject, { resume: true, assetName: latestUpdateInfo.installer_name });
  });
  fs.renameSync(partPath, destPath);
  flushDownloadSpeed();

  try { shell.showItemInFolder(destPath); } catch (e) {}
  return { downloaded: true, file_path: destPath, file_name: fileName };
});


  return {
    isUpdating: () => isUpdating,
    setIsUpdating: (value) => { isUpdating = value; },
    flushBrowserData,
    applyAutoDownloadSetting,
    syncUpdateChannel,
    // Development console hooks: run the simulated installer, and drop fake
    // update info so a later install cannot simulate after the override cleared.
    simulateDevInstall,
    clearDevUpdate: () => {
      if (latestUpdateInfo && latestUpdateInfo.dev) latestUpdateInfo = null;
    }
  };
};

// --- End Auto Updater Logic ---
