// Delete Napture: removes all Napture data and the Napture install itself.
//
// The action is available only from the Settings window and needs the typed
// confirmation string "DELETE". It runs in this order:
//   1. Close every browser window and settings window, flush sessions.
//   2. Remove Napture's own data folders (userData, sessionData, caches, logs,
//      update cache) and Napture-only temp folders.
//   3. Remove the install for the current platform:
//      - Windows: run the NSIS uninstaller silently with --delete-app-data.
//      - macOS: move Napture.app to the Trash, with an admin fallback.
//      - Linux: delete the AppImage or install folder when allowed.
//   4. Quit the app.
//
// Every data path is checked against a fixed list of Napture folder names and
// parent folders, so a bad path can never remove a parent folder or anything
// outside Napture's own data.
const fs = require('fs');
const path = require('path');
const os = require('os');

const DELETE_CONFIRM_TEXT = 'DELETE';
const NAPTURE_FOLDER_NAMES = new Set(['napture', 'napture-dev']);
const TEMP_ENTRY_PATTERN = /^(napture-updater\.log|napture-updater-|napture-update-|napture-update\.|napture-install\.)/i;

function isDeleteConfirmation(value) {
  return typeof value === 'string' && value.trim() === DELETE_CONFIRM_TEXT;
}

function safeCall(fn, fallback = null) {
  try {
    const value = fn();
    return value === undefined || value === null ? fallback : value;
  } catch (e) {
    return fallback;
  }
}

function normalizeForCompare(target, pathImpl, caseInsensitive) {
  if (typeof target !== 'string' || !target.trim() || target.includes('\0')) return null;
  try {
    const resolved = pathImpl.resolve(target);
    return caseInsensitive ? resolved.toLowerCase() : resolved;
  } catch (e) {
    return null;
  }
}

// A path is safe only when its own name is Napture/napture-dev and its parent
// is one of the known system data parents (never the folder above it).
function isSafeNaptureDataPath(target, allowedParents, options = {}) {
  const pathImpl = options.path || path;
  const platform = options.platform || process.platform;
  const caseInsensitive = platform === 'win32';
  if (typeof target !== 'string') return false;
  const trimmed = target.trim();
  if (!trimmed || trimmed.includes('\0')) return false;
  let absolute = false;
  try { absolute = typeof pathImpl.isAbsolute === 'function' && pathImpl.isAbsolute(trimmed); } catch (e) { absolute = false; }
  if (!absolute) return false;

  let resolved;
  try {
    resolved = pathImpl.resolve(trimmed);
  } catch (e) {
    return false;
  }
  const parsed = pathImpl.parse(resolved);
  if (!parsed.root || resolved === parsed.root) return false;
  if (!parsed.base) return false;
  if (!NAPTURE_FOLDER_NAMES.has(parsed.base.toLowerCase())) return false;

  const parent = pathImpl.dirname(resolved);
  if (!parent || parent === resolved) return false;
  // Never accept a folder directly inside a filesystem root.
  if (pathImpl.dirname(parent) === parent) return false;
  const parentNorm = normalizeForCompare(parent, pathImpl, caseInsensitive);
  if (!parentNorm) return false;

  for (const allowed of allowedParents || []) {
    const allowedNorm = normalizeForCompare(allowed, pathImpl, caseInsensitive);
    if (allowedNorm && allowedNorm === parentNorm) return true;
  }
  return false;
}

// Temp entries: only direct children with a Napture-updater/update/install name.
// The temp folder itself is never returned and symlinks are skipped.
function getNaptureTempTargets(tempDir, options = {}) {
  const fsImpl = options.fs || fs;
  const pathImpl = options.path || path;
  if (typeof tempDir !== 'string' || !tempDir.trim() || tempDir.includes('\0')) return [];
  let tempResolved;
  try {
    tempResolved = pathImpl.resolve(tempDir);
  } catch (e) {
    return [];
  }
  const root = pathImpl.parse(tempResolved).root;
  if (!root || tempResolved === root) return [];

  let entries = [];
  try {
    entries = fsImpl.readdirSync(tempResolved);
  } catch (e) {
    return [];
  }

  const targets = [];
  for (const name of entries) {
    if (!TEMP_ENTRY_PATTERN.test(name)) continue;
    if (name.includes('/') || name.includes('\\') || name === '.' || name === '..') continue;
    const fullPath = pathImpl.join(tempResolved, name);
    const resolved = pathImpl.resolve(fullPath);
    if (pathImpl.dirname(resolved) !== tempResolved) continue;
    if (resolved === tempResolved) continue;
    try {
      if (fsImpl.lstatSync(resolved).isSymbolicLink()) continue;
    } catch (e) {
      continue;
    }
    targets.push(resolved);
  }
  return targets;
}

function getNaptureDataCandidates(context) {
  const { app, path: pathImpl, os: osImpl, runtimeProcess } = context;
  const platform = (runtimeProcess && runtimeProcess.platform) || process.platform;
  const env = (runtimeProcess && runtimeProcess.env) || process.env;
  const names = new Set(['Napture', 'napture-dev']);
  const appName = safeCall(() => app.getName());
  if (appName) names.add(appName);

  const candidates = [];
  const allowedParents = [];
  const addAllowed = (value) => {
    if (typeof value === 'string' && value.trim() && !allowedParents.includes(value)) {
      allowedParents.push(value);
    }
  };
  const addCandidate = (value) => {
    if (typeof value === 'string' && value.trim()) candidates.push(value);
  };

  const home = safeCall(() => osImpl.homedir()) || safeCall(() => app.getPath('home'));
  const appData = safeCall(() => app.getPath('appData'));
  const userData = safeCall(() => app.getPath('userData'));
  const sessionData = safeCall(() => app.getPath('sessionData'));
  const logs = safeCall(() => app.getPath('logs'));

  if (userData) {
    addAllowed(pathImpl.dirname(userData));
    addCandidate(userData);
  }
  if (sessionData) {
    addAllowed(pathImpl.dirname(sessionData));
    addCandidate(sessionData);
  }
  if (logs) {
    addAllowed(pathImpl.dirname(logs));
    addCandidate(logs);
  }

  const addNamedUnder = (parent) => {
    if (!parent) return;
    addAllowed(parent);
    for (const name of names) addCandidate(pathImpl.join(parent, name));
  };

  if (appData) addNamedUnder(appData);

  if (platform === 'darwin') {
    if (home) {
      addNamedUnder(pathImpl.join(home, 'Library', 'Application Support'));
      addNamedUnder(pathImpl.join(home, 'Library', 'Caches'));
      addNamedUnder(pathImpl.join(home, 'Library', 'Logs'));
    }
  } else if (platform === 'linux') {
    addNamedUnder(env.XDG_CONFIG_HOME || (home ? pathImpl.join(home, '.config') : null));
    addNamedUnder(env.XDG_CACHE_HOME || (home ? pathImpl.join(home, '.cache') : null));
    addNamedUnder(home ? pathImpl.join(home, '.local', 'share') : null);
  } else if (platform === 'win32') {
    addNamedUnder(env.APPDATA || appData);
    addNamedUnder(env.LOCALAPPDATA || null);
  }

  const seen = new Set();
  const targets = [];
  for (const candidate of candidates) {
    if (!isSafeNaptureDataPath(candidate, allowedParents, { path: pathImpl, platform })) continue;
    const key = normalizeForCompare(candidate, pathImpl, platform === 'win32');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    targets.push(pathImpl.resolve(candidate));
  }

  const tempDir = safeCall(() => app.getPath('temp')) || osImpl.tmpdir();
  return { targets, allowedParents, tempDir, userData: userData ? pathImpl.resolve(userData) : null };
}

function removeNaptureUserData(context) {
  const fsImpl = context.fs || fs;
  const pathImpl = context.path || path;
  const platform = (context.runtimeProcess && context.runtimeProcess.platform) || process.platform;
  const { targets, allowedParents, tempDir, userData } = getNaptureDataCandidates(context);
  const removed = [];
  const failed = [];

  // The update cache is inside userData. Remove it first so a locked profile
  // file cannot leave a large downloaded installer behind.
  if (userData && isSafeNaptureDataPath(userData, allowedParents, { path: pathImpl, platform })) {
    const updateCache = pathImpl.join(userData, 'update-cache');
    try {
      if (fsImpl.existsSync(updateCache)) {
        fsImpl.rmSync(updateCache, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        removed.push(updateCache);
      }
    } catch (e) {
      failed.push({ path: updateCache, error: (e && e.message) || String(e) });
    }
  }

  for (const target of targets) {
    if (!isSafeNaptureDataPath(target, allowedParents, { path: pathImpl, platform })) continue;
    try {
      if (!fsImpl.existsSync(target)) continue;
      let stat = null;
      try { stat = fsImpl.lstatSync(target); } catch (e) { stat = null; }
      if (stat && stat.isSymbolicLink()) continue;
      fsImpl.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      removed.push(target);
    } catch (e) {
      failed.push({ path: target, error: (e && e.message) || String(e) });
    }
  }

  for (const tempTarget of getNaptureTempTargets(tempDir, { fs: fsImpl, path: pathImpl })) {
    try {
      if (!fsImpl.existsSync(tempTarget)) continue;
      fsImpl.rmSync(tempTarget, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      removed.push(tempTarget);
    } catch (e) {
      failed.push({ path: tempTarget, error: (e && e.message) || String(e) });
    }
  }

  return { removed, failed };
}

// Windows registry output can hold several uninstall entries. Find the block
// whose DisplayName is Napture and return the executable path from its
// UninstallString.
function extractWindowsUninstaller(regOutput, pathImpl = path.win32) {
  if (typeof regOutput !== 'string' || !regOutput) return null;
  const lines = regOutput.split(/\r?\n/);
  let displayName = null;
  let uninstallString = null;
  let found = null;

  const flush = () => {
    if (!found && displayName && uninstallString && /^napture(\s|$)/i.test(displayName.trim())) {
      found = uninstallString;
    }
    displayName = null;
    uninstallString = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^HKEY_/i.test(line)) {
      flush();
      continue;
    }
    const match = /^([^\s]+)\s+REG_[^\s]+\s+(.*)$/i.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2].trim();
    if (key === 'displayname') displayName = value;
    else if (key === 'uninstallstring') uninstallString = value;
  }
  flush();

  if (!found) return null;
  const quoted = /^"([^"]+?\.exe)"/i.exec(found);
  if (quoted) return quoted[1];
  const bare = /^(.+?\.exe)(?:\s|$)/i.exec(found);
  if (bare) return bare[1].trim();
  return null;
}

function readWindowsRegistryUninstaller(childProcess) {
  if (!childProcess || typeof childProcess.execFileSync !== 'function') return null;
  const hives = [
    'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
  ];
  for (const hive of hives) {
    try {
      const output = childProcess.execFileSync('reg', ['query', hive, '/s'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10000,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      const found = extractWindowsUninstaller(output, path.win32);
      if (found) return found;
    } catch (e) {
      // Key missing or access denied: try the next hive.
    }
  }
  return null;
}

function findWindowsUninstaller(options) {
  const { execPath, existsSync, readdirSync, readRegistryUninstaller, pathImpl } = options;
  if (execPath) {
    const dir = pathImpl.dirname(execPath);
    const names = ['Uninstall Napture.exe', 'Uninstall napture.exe', 'uninstall napture.exe'];
    for (const name of names) {
      const candidate = pathImpl.join(dir, name);
      if (existsSync && existsSync(candidate)) return candidate;
    }
    if (readdirSync) {
      try {
        const entries = readdirSync(dir) || [];
        const match = entries.find((name) => /^uninstall.*\.exe$/i.test(name));
        if (match) {
          const candidate = pathImpl.join(dir, match);
          if (existsSync && existsSync(candidate)) return candidate;
        }
      } catch (e) {}
    }
  }
  if (typeof readRegistryUninstaller === 'function') {
    const fromRegistry = safeCall(() => readRegistryUninstaller());
    if (typeof fromRegistry === 'string' && fromRegistry.trim()) return fromRegistry.trim();
  }
  return null;
}

function findMacAppBundle(options) {
  const { execPath, appPath, pathImpl } = options;
  const startPoints = [execPath, appPath].filter((value) => typeof value === 'string' && value.trim());
  for (const start of startPoints) {
    let current = start;
    // Walk up from a file path or bundle path until a .app folder is found.
    try {
      if (!/\.app$/i.test(pathImpl.basename(current))) current = pathImpl.dirname(current);
      for (let depth = 0; depth < 12 && current; depth++) {
        const base = pathImpl.basename(current);
        if (/\.app$/i.test(base)) {
          if (/^napture.*\.app$/i.test(base)) return current;
          break;
        }
        const parent = pathImpl.dirname(current);
        if (parent === current) break;
        current = parent;
      }
    } catch (e) {}
  }
  return null;
}

function findLinuxInstallDir(options) {
  const { execPath, pathImpl } = options;
  if (typeof execPath !== 'string' || !execPath.trim()) return null;
  const posix = execPath.replace(/\\/g, '/');
  const match = /^(\/(?:opt|usr\/lib|usr\/lib64|usr\/share)\/[Nn]apture)(?:\/|$)/.exec(posix);
  return match ? match[1] : null;
}

function escapeAppleScriptString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

// Pure platform selection: returns what uninstall action to take and the exact
// commands/arguments for it. Execution is handled by executeUninstallPlan.
function buildUninstallPlan(options = {}) {
  const platform = options.platform || process.platform;
  const execPath = options.execPath || '';
  const appPath = options.appPath || '';
  const env = options.env || process.env;
  const pathImpl = options.pathImpl || path;
  const existsSync = options.existsSync || fs.existsSync;
  const readdirSync = options.readdirSync || fs.readdirSync;
  const isWritableDir = options.isWritableDir || (() => false);
  const isPackaged = options.isPackaged === true;
  const readRegistryUninstaller = options.readRegistryUninstaller || (() => null);

  if (platform === 'win32') {
    const winPath = options.pathImpl || path.win32;
    const uninstallerPath = findWindowsUninstaller({
      execPath,
      existsSync,
      readdirSync,
      readRegistryUninstaller,
      pathImpl: winPath
    });
    if (uninstallerPath) {
      return {
        platform,
        action: 'windows-nsis',
        uninstallerPath,
        args: ['/S', '--delete-app-data'],
        detachedHelper: true
      };
    }
    return {
      platform,
      action: 'manual',
      manualRemoval: true,
      message: 'No Napture uninstaller was found. Napture data was removed. Remove the Napture program folder by hand.'
    };
  }

  if (platform === 'darwin') {
    const bundlePath = findMacAppBundle({ execPath, appPath, pathImpl });
    if (!bundlePath) {
      return {
        platform,
        action: 'manual',
        manualRemoval: false,
        message: 'Napture data was removed. Napture is not running from a Napture.app bundle, so there is no app to move to the Trash.'
      };
    }
    return {
      platform,
      action: 'mac-trash-bundle',
      bundlePath,
      detachedHelper: false,
      trashCommand: {
        file: '/usr/bin/osascript',
        args: ['-e', `tell application "Finder" to delete POSIX file "${escapeAppleScriptString(bundlePath)}"`]
      },
      adminFallback: {
        file: '/usr/bin/osascript',
        args: ['-e', `do shell script "rm -rf " & quoted form of "${escapeAppleScriptString(bundlePath)}" with administrator privileges`]
      }
    };
  }

  if (platform === 'linux') {
    const appImagePath = env && typeof env.APPIMAGE === 'string' ? env.APPIMAGE.trim() : '';
    if (appImagePath) {
      return {
        platform,
        action: 'linux-appimage',
        appImagePath,
        detachedHelper: true
      };
    }
    if (isPackaged) {
      const installDir = findLinuxInstallDir({ execPath, pathImpl });
      if (installDir && isWritableDir(installDir)) {
        return {
          platform,
          action: 'linux-remove-dir',
          installDir,
          detachedHelper: true
        };
      }
      if (installDir) {
        return {
          platform,
          action: 'manual',
          manualRemoval: true,
          installDir,
          message: 'Napture data was removed. Napture is installed as a package and its install folder needs admin rights. Remove it with your package manager, for example: sudo apt remove napture or sudo dnf remove napture.'
        };
      }
    }
    return {
      platform,
      action: 'manual',
      manualRemoval: true,
      message: 'Napture data was removed. Napture is not running from an AppImage or package install, so remove the app folder by hand.'
    };
  }

  return {
    platform,
    action: 'manual',
    manualRemoval: true,
    message: 'Napture data was removed. Remove the Napture app folder by hand.'
  };
}

function writeDetachedHelper(context, extension, contents, executable) {
  const fsImpl = context.fs || fs;
  const pathImpl = context.path || path;
  const tempDir = context.tempDir;
  if (!tempDir) return null;
  const helperPath = pathImpl.join(tempDir, `napture-delete-${context.runtimeProcess.pid || 0}-${Date.now()}${extension}`);
  try {
    fsImpl.writeFileSync(helperPath, contents, { encoding: 'utf8', mode: executable ? 0o700 : 0o600 });
    return helperPath;
  } catch (e) {
    return null;
  }
}

function spawnDetached(context, file, args) {
  const childProcess = context.childProcess;
  if (!childProcess || typeof childProcess.spawn !== 'function') return false;
  try {
    const child = childProcess.spawn(file, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      shell: false
    });
    if (child && typeof child.unref === 'function') child.unref();
    return true;
  } catch (e) {
    return false;
  }
}

// Quote a path for a batch file. Percent signs are doubled so cmd.exe does not
// expand environment variables inside the path, and quotes/newlines are removed.
function quoteCmdPath(value) {
  return `"${String(value).replace(/"/g, '').replace(/%/g, '%%').replace(/[\r\n\0]/g, '')}"`;
}

function buildWindowsHelperScript(options) {
  const { uninstallerPath, args, userDataTargets, pid } = options;
  const lines = ['@echo off'];
  lines.push('ping -n 3 127.0.0.1 >nul');
  const safePid = Number.isInteger(pid) && pid > 0 ? pid : 0;
  if (safePid) lines.push(`taskkill /F /PID ${safePid} >nul 2>nul`);
  for (const target of userDataTargets || []) {
    lines.push(`if exist ${quoteCmdPath(target)} rmdir /s /q ${quoteCmdPath(target)}`);
  }
  const safeArgs = (args || ['/S', '--delete-app-data'])
    .map((arg) => String(arg))
    .filter((arg) => /^[A-Za-z0-9/_-]+$/.test(arg));
  const argText = (safeArgs.length ? safeArgs : ['/S', '--delete-app-data']).join(' ');
  lines.push(`${quoteCmdPath(uninstallerPath)} ${argText}`);
  lines.push('(goto) 2>nul & del /f /q "%~f0"');
  return lines.join('\r\n');
}

function removePathWithHelper(context, target, isDirectory) {
  const fsImpl = context.fs || fs;
  const pathImpl = context.path || path;
  const isSafeTarget = (() => {
    if (typeof target !== 'string' || !target.trim()) return false;
    try {
      const resolved = pathImpl.resolve(target);
      const root = pathImpl.parse(resolved).root;
      if (!root || resolved === root) return false;
      if (pathImpl.basename(resolved).toLowerCase() === 'napture') return true;
      // AppImage files can have any name, but must not be a root or a folder.
      return /\.appimage$/i.test(resolved);
    } catch (e) {
      return false;
    }
  })();
  if (!isSafeTarget) return { removed: false, failed: true };
  try {
    fsImpl.rmSync(target, { recursive: !!isDirectory, force: true, maxRetries: 2, retryDelay: 50 });
    return { removed: true, failed: false };
  } catch (e) {
    // Use a fixed shell command and pass the target as a positional parameter,
    // so the target path is never parsed as shell code.
    const script = isDirectory
      ? 'sleep 2; rm -rf -- "$1"'
      : 'sleep 2; rm -f -- "$1"';
    if (spawnDetached(context, '/bin/sh', ['-c', script, 'napture-delete', target])) {
      return { removed: true, helper: true, failed: false };
    }
    return { removed: false, failed: true, error: (e && e.message) || String(e) };
  }
}

function executeUninstallPlan(plan, context = {}) {
  const runtimeProcess = context.runtimeProcess || process;
  const childProcess = context.childProcess || require('child_process');
  const dataResult = context.dataResult || { removed: [], failed: [] };

  if (!plan) return { action: 'none', failed: false };

  if (plan.action === 'windows-nsis') {
    const userDataTargets = (dataResult.removed || []).filter((target) => {
      const base = String(target).split(/[\\/]/).pop();
      return NAPTURE_FOLDER_NAMES.has(String(base).toLowerCase());
    });
    const script = buildWindowsHelperScript({
      uninstallerPath: plan.uninstallerPath,
      args: plan.args,
      userDataTargets: userDataTargets.concat((dataResult.failed || []).map((item) => item.path)),
      pid: runtimeProcess.pid
    });
    const helperPath = writeDetachedHelper(context, '.cmd', script, false);
    if (helperPath) {
      try {
        const child = childProcess.spawn('cmd.exe', ['/d', '/s', '/c', helperPath], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          shell: false
        });
        if (child && typeof child.unref === 'function') child.unref();
        return { action: plan.action, uninstallerPath: plan.uninstallerPath, helper: true, failed: false };
      } catch (e) {
        // Fall through and run the uninstaller directly.
      }
    }
    // No helper could be started: run the uninstaller directly and quit.
    try {
      childProcess.spawn(plan.uninstallerPath, plan.args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      return { action: plan.action, uninstallerPath: plan.uninstallerPath, helper: false, failed: false };
    } catch (e) {
      return { action: plan.action, uninstallerPath: plan.uninstallerPath, failed: true, error: (e && e.message) || String(e) };
    }
  }

  if (plan.action === 'mac-trash-bundle') {
    const run = (command) => {
      try {
        childProcess.execFileSync(command.file, command.args, { stdio: 'ignore', windowsHide: true });
        return true;
      } catch (e) {
        return false;
      }
    };
    if (run(plan.trashCommand)) {
      return { action: plan.action, bundlePath: plan.bundlePath, method: 'trash', failed: false };
    }
    if (plan.adminFallback && run(plan.adminFallback)) {
      return { action: plan.action, bundlePath: plan.bundlePath, method: 'admin', failed: false };
    }
    return {
      action: plan.action,
      bundlePath: plan.bundlePath,
      failed: true,
      manualRemoval: true,
      message: 'Napture data was removed, but Napture.app could not be moved to the Trash. Move Napture.app to the Trash by hand.'
    };
  }

  if (plan.action === 'linux-appimage') {
    const result = removePathWithHelper(context, plan.appImagePath, false);
    return { action: plan.action, appImagePath: plan.appImagePath, ...result };
  }

  if (plan.action === 'linux-remove-dir') {
    const result = removePathWithHelper(context, plan.installDir, true);
    return { action: plan.action, installDir: plan.installDir, ...result };
  }

  return {
    action: plan.action || 'manual',
    manualRemoval: !!plan.manualRemoval,
    failed: false,
    message: plan.message || ''
  };
}

function registerDeleteNaptureIpc(deps = {}) {
  const electronModule = (deps.ipcMain && deps.app && deps.dialog && deps.BrowserWindow)
    ? {}
    : (safeCall(() => require('electron'), {}) || {});
  const ipcMain = deps.ipcMain || electronModule.ipcMain;
  const app = deps.app || electronModule.app;
  const dialog = deps.dialog || electronModule.dialog;
  const BrowserWindow = deps.BrowserWindow || electronModule.BrowserWindow;
  const fsImpl = deps.fs || fs;
  const pathImpl = deps.path || path;
  const osImpl = deps.os || os;
  const runtimeProcess = deps.process || process;
  const childProcess = deps.childProcess || safeCall(() => require('child_process'));
  const browserWindows = deps.browserWindows || new Set();
  const getSettingsWindow = deps.getSettingsWindow || (() => null);
  const getAllBrowserSessions = deps.getAllBrowserSessions || (() => []);
  const closeSecondaryWindows = deps.closeSecondaryWindows;
  const sleep = deps.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  function quitApp() {
    if (typeof deps.quit === 'function') {
      try { deps.quit(); } catch (e) {}
      return;
    }
    try {
      if (app && typeof app.exit === 'function') app.exit(0);
      else if (app && typeof app.quit === 'function') app.quit();
    } catch (e) {
      try { if (app && typeof app.quit === 'function') app.quit(); } catch (e2) {}
    }
  }

  function closeAllWindows(settingsWindow) {
    const windows = new Set();
    for (const win of browserWindows) windows.add(win);
    if (settingsWindow) windows.add(settingsWindow);
    if (BrowserWindow && typeof BrowserWindow.getAllWindows === 'function') {
      try {
        for (const win of BrowserWindow.getAllWindows() || []) windows.add(win);
      } catch (e) {}
    }
    for (const win of windows) {
      if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) continue;
      try {
        if (typeof win.destroy === 'function') win.destroy();
        else if (typeof win.close === 'function') win.close();
      } catch (e) {
        try { if (typeof win.close === 'function') win.close(); } catch (e2) {}
      }
    }
    try { if (browserWindows && typeof browserWindows.clear === 'function') browserWindows.clear(); } catch (e) {}

    if (typeof closeSecondaryWindows === 'function') {
      try { closeSecondaryWindows(null); } catch (e) {}
    }

    const sessions = safeCall(() => getAllBrowserSessions(), []) || [];
    for (const targetSession of sessions) {
      try {
        if (targetSession && typeof targetSession.flushStorageData === 'function') targetSession.flushStorageData();
      } catch (e) {}
      try {
        if (targetSession && typeof targetSession.closeAllConnections === 'function') targetSession.closeAllConnections();
      } catch (e) {}
    }
  }

  async function showManualRemovalMessage(message) {
    if (!message || !dialog || typeof dialog.showMessageBox !== 'function') return;
    try {
      await dialog.showMessageBox({
        type: 'info',
        title: 'Delete Napture',
        message: 'Napture data was removed.',
        detail: message,
        buttons: ['OK']
      });
    } catch (e) {}
  }

  async function handleDeleteNapture(event, confirmation) {
    const settingsWindow = getSettingsWindow();
    if (!settingsWindow || (typeof settingsWindow.isDestroyed === 'function' && settingsWindow.isDestroyed())) {
      throw new Error('Delete Napture is only available from the Settings window.');
    }
    const sender = event && event.sender;
    if (!sender || sender !== settingsWindow.webContents) {
      throw new Error('Delete Napture is only available from the Settings window.');
    }
    if (!isDeleteConfirmation(confirmation)) {
      throw new Error('Type DELETE to confirm.');
    }

    // 1. Close every browser window and the settings window, then flush sessions.
    closeAllWindows(settingsWindow);
    if (typeof sleep === 'function') {
      try { await sleep(150); } catch (e) {}
    }

    // 2. Remove Napture's own data folders and temp entries.
    const dataResult = removeNaptureUserData({
      app,
      fs: fsImpl,
      path: pathImpl,
      os: osImpl,
      runtimeProcess
    });

    // 3. Select and run the platform uninstall action.
    const platform = runtimeProcess.platform;
    const pathForPlatform = platform === 'win32' ? (deps.winPath || path.win32) : pathImpl;
    const plan = buildUninstallPlan({
      platform,
      isPackaged: !!(app && app.isPackaged),
      execPath: safeCall(() => app.getPath('exe')) || runtimeProcess.execPath || '',
      appPath: safeCall(() => app.getAppPath ? app.getAppPath() : null) || '',
      env: runtimeProcess.env || process.env,
      pathImpl: pathForPlatform,
      existsSync: (value) => {
        try { return fsImpl.existsSync(value); } catch (e) { return false; }
      },
      readdirSync: (value) => fsImpl.readdirSync(value),
      isWritableDir: (dir) => {
        try { fsImpl.accessSync(dir, fsImpl.constants ? fsImpl.constants.W_OK : 2); return true; } catch (e) { return false; }
      },
      readRegistryUninstaller: platform === 'win32'
        ? () => readWindowsRegistryUninstaller(childProcess)
        : () => null
    });

    const installResult = executeUninstallPlan(plan, {
      fs: fsImpl,
      path: pathImpl,
      tempDir: safeCall(() => app.getPath('temp')) || osImpl.tmpdir(),
      runtimeProcess,
      childProcess,
      dataResult
    });

    // 4. Tell the user when they must remove the app by hand, then quit.
    if (installResult && installResult.manualRemoval && installResult.message) {
      await showManualRemovalMessage(installResult.message);
    }
    quitApp();
    return { ok: true, data: dataResult, install: installResult };
  }

  if (ipcMain && typeof ipcMain.handle === 'function') {
    ipcMain.handle('delete-napture', handleDeleteNapture);
  }
  return handleDeleteNapture;
}

module.exports = registerDeleteNaptureIpc;
module.exports.isDeleteConfirmation = isDeleteConfirmation;
module.exports.isSafeNaptureDataPath = isSafeNaptureDataPath;
module.exports.getNaptureTempTargets = getNaptureTempTargets;
module.exports.getNaptureDataCandidates = getNaptureDataCandidates;
module.exports.removeNaptureUserData = removeNaptureUserData;
module.exports.extractWindowsUninstaller = extractWindowsUninstaller;
module.exports.readWindowsRegistryUninstaller = readWindowsRegistryUninstaller;
module.exports.findWindowsUninstaller = findWindowsUninstaller;
module.exports.findMacAppBundle = findMacAppBundle;
module.exports.findLinuxInstallDir = findLinuxInstallDir;
module.exports.buildUninstallPlan = buildUninstallPlan;
module.exports.executeUninstallPlan = executeUninstallPlan;
module.exports.buildWindowsHelperScript = buildWindowsHelperScript;
module.exports.DELETE_CONFIRM_TEXT = DELETE_CONFIRM_TEXT;
