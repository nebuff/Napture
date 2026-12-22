// Delete Napture: removes all Napture data and the Napture install itself.
//
// The action is available only from Napture's Settings page (the Settings
// window or the napture://settings tab) and needs the typed confirmation string
// "DELETE". It runs in this order:
//   1. Stop normal quit handling, close every browser and settings window,
//      flush sessions.
//   2. Remove Napture's own data folders (userData, sessionData, caches, logs,
//      update cache), Napture-only temp folders and Linux desktop entries.
//   3. Remove the install for the current platform:
//      - Windows: run the NSIS uninstaller silently with --delete-app-data, or
//        remove a portable copy with a detached command helper.
//      - macOS: move Napture.app to the Trash, with a direct and an admin
//        fallback.
//      - Linux: delete the AppImage, or remove the install folder. Root-owned
//        package installs use the package manager or rm through pkexec /
//        systemd-run.
//   4. Quit the app.
//
// Every data path is checked against a fixed list of Napture folder names and
// parent folders, so a bad path can never remove a parent folder or anything
// outside Napture's own data.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { pkexecFailedBecauseBlocked, shellQuote } = require('../../update-install');

const DELETE_CONFIRM_TEXT = 'DELETE';
const NAPTURE_FOLDER_NAMES = new Set(['napture', 'napture-dev']);
const LINUX_PACKAGE_NAME = 'napture';
const TEMP_ENTRY_PATTERN = /^(napture-updater\.log|napture-updater-|napture-update-|napture-update\.|napture-install\.|napture-delete-)/i;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const FORBIDDEN_PATH_CHARS = /["'`;&|<>$]/;
const WINDOWS_CMD_EXE = 'C:\\Windows\\System32\\cmd.exe';
const DEFERRED_REMOVE_SCRIPT = `sleep 2
rm -rf -- "$1" 2>/dev/null || true
rm -f -- "$0" 2>/dev/null || true
`;
const POST_EXIT_CLEANUP_SCRIPT = `if [ -n "$1" ] && [ "$1" -gt 1 ]; then
  i=0
  while kill -0 "$1" 2>/dev/null && [ "$i" -lt 200 ]; do sleep 0.1; i=$((i + 1)); done
fi
shift
for target in "$@"; do
  rm -rf -- "$target" 2>/dev/null || true
done
`;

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

// Settings is served both in its own window (file://.../settings.html) and as a
// tab in the browser window (napture://settings). Both pages may run Delete.
function isSettingsPageUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'napture:') return false;
    const host = (parsed.hostname || '').toLowerCase();
    if (host === 'settings') return true;
    const first = String(parsed.pathname || '').split('/').filter(Boolean)[0];
    return typeof first === 'string' && first.toLowerCase() === 'settings';
  } catch (e) {
    return false;
  }
}

function isSettingsPageSender(event, settingsWindow) {
  const sender = event && event.sender;
  if (!sender) return false;
  if (settingsWindow
      && !(typeof settingsWindow.isDestroyed === 'function' && settingsWindow.isDestroyed())
      && sender === settingsWindow.webContents) {
    return true;
  }
  const urls = [];
  try {
    if (event.senderFrame && typeof event.senderFrame.url === 'string') urls.push(event.senderFrame.url);
  } catch (e) {}
  try {
    if (typeof sender.getURL === 'function') urls.push(sender.getURL());
  } catch (e) {}
  return urls.some(isSettingsPageUrl);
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

function hasTraversalSegment(value) {
  return String(value).split(/[\\/]+/).some((part) => part === '..');
}

// A derived path must be absolute, normalized and free of control characters,
// quotes, semicolons and traversal segments.
function isNormalizedAbsolutePath(target, pathImpl = path) {
  if (typeof target !== 'string' || !target.trim() || target.includes('\0')) return false;
  if (CONTROL_CHAR_PATTERN.test(target) || FORBIDDEN_PATH_CHARS.test(target)) return false;
  if (hasTraversalSegment(target)) return false;
  let absolute = false;
  try { absolute = typeof pathImpl.isAbsolute === 'function' && pathImpl.isAbsolute(target); } catch (e) { absolute = false; }
  if (!absolute) return false;
  let normalized;
  try { normalized = pathImpl.normalize(target); } catch (e) { return false; }
  if (normalized !== target) return false;
  const parsed = pathImpl.parse(normalized);
  if (!parsed.root || normalized === parsed.root) return false;
  return true;
}

// A path is safe as a command argument only when it is normalized, absolute,
// stays inside baseDir and contains no whitespace in its relative part (unless
// allowSpaces is set). Space characters in a trusted base folder are allowed
// only with allowBaseSpaces.
function isSafeDerivedPath(target, baseDir, options = {}) {
  const pathImpl = options.path || path;
  const allowBaseSpaces = options.allowBaseSpaces === true;
  const allowSpaces = options.allowSpaces === true;
  if (!isNormalizedAbsolutePath(target, pathImpl)) return false;
  if (!isNormalizedAbsolutePath(baseDir, pathImpl)) return false;
  if (!allowBaseSpaces && !allowSpaces && /\s/.test(target)) return false;
  let resolvedTarget;
  let resolvedBase;
  try {
    resolvedTarget = pathImpl.resolve(target);
    resolvedBase = pathImpl.resolve(baseDir);
  } catch (e) {
    return false;
  }
  if (resolvedTarget !== target) return false;
  const relative = pathImpl.relative(resolvedBase, resolvedTarget);
  if (!relative || pathImpl.isAbsolute(relative)) return false;
  if (relative === '..' || relative.startsWith('../') || relative.startsWith('..\\')) return false;
  const segments = relative.split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0) return false;
  for (const segment of segments) {
    if (segment === '.' || segment === '..') return false;
    if (!allowSpaces && /\s/.test(segment)) return false;
    if (FORBIDDEN_PATH_CHARS.test(segment) || CONTROL_CHAR_PATTERN.test(segment)) return false;
  }
  return true;
}

function isSafeDerivedPathInBases(target, bases, options = {}) {
  for (const base of bases || []) {
    if (isSafeDerivedPath(target, base, options)) return true;
  }
  return false;
}

function isSafeWindowsUninstallerPath(target, installDir, pathImpl = path.win32) {
  if (!isNormalizedAbsolutePath(target, pathImpl)) return false;
  if (/\s/.test(pathImpl.basename(target))) {
    // Windows uninstaller names contain a space ("Uninstall Napture.exe").
    if (!/^uninstall [a-z0-9._ -]+\.exe$/i.test(pathImpl.basename(target))) return false;
  }
  if (!/^uninstall.*\.exe$/i.test(pathImpl.basename(target))) return false;
  if (!installDir) return true;
  return isSafeDerivedPath(target, installDir, {
    path: pathImpl,
    platform: 'win32',
    allowBaseSpaces: true,
    allowSpaces: true
  });
}

function isSafeWindowsExecutablePath(target, pathImpl = path.win32) {
  if (!isNormalizedAbsolutePath(target, pathImpl)) return false;
  if (/\s/.test(pathImpl.basename(target))) return false;
  if (!/^napture(?:[-._][a-z0-9._-]*)?\.exe$/i.test(pathImpl.basename(target))) return false;
  return true;
}

function isSafeAppImagePath(target, pathImpl = path) {
  if (!isNormalizedAbsolutePath(target, pathImpl)) return false;
  if (/\s/.test(pathImpl.basename(target))) return false;
  if (!/\.appimage$/i.test(target)) return false;
  return isSafeDerivedPath(target, pathImpl.dirname(target), {
    allowBaseSpaces: true
  });
}

function isSafeMacAppBundlePath(target, pathImpl = path) {
  if (!isNormalizedAbsolutePath(target, pathImpl)) return false;
  const base = pathImpl.basename(target);
  if (!/^napture.*\.app$/i.test(base)) return false;
  if (/\s/.test(base)) return false;
  return true;
}

function isPathInside(target, ancestor) {
  if (typeof target !== 'string' || !target.trim()) return false;
  if (typeof ancestor !== 'string' || !ancestor.trim()) return false;
  try {
    const resolvedTarget = path.resolve(target);
    const resolvedAncestor = path.resolve(ancestor);
    const relative = path.relative(resolvedAncestor, resolvedTarget);
    return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
  } catch (e) {
    return false;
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
  if (CONTROL_CHAR_PATTERN.test(trimmed) || FORBIDDEN_PATH_CHARS.test(trimmed)) return false;
  if (hasTraversalSegment(trimmed)) return false;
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
  const names = new Set(['Napture', 'napture', 'napture-dev']);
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

  // Linux builds write a per-user launcher and icon on first run. Remove those
  // too so a deleted AppImage or tar.gz copy leaves no menu entry behind.
  if (platform === 'linux') {
    const homeDir = safeCall(() => context.os && context.os.homedir());
    const homeResolved = homeDir ? safeCall(() => pathImpl.resolve(homeDir)) : null;
    if (homeResolved) {
      const desktopTargets = [
        pathImpl.join(homeResolved, '.local', 'share', 'applications', 'napture.desktop'),
        pathImpl.join(homeResolved, '.local', 'share', 'icons', 'hicolor', '256x256', 'apps', 'napture.png')
      ];
      for (const desktopTarget of desktopTargets) {
        try {
          const resolved = pathImpl.resolve(desktopTarget);
          if (!resolved.startsWith(homeResolved + pathImpl.sep)) continue;
          if (!fsImpl.existsSync(resolved)) continue;
          const stat = fsImpl.lstatSync(resolved);
          if (!stat || stat.isSymbolicLink() || !stat.isFile()) continue;
          fsImpl.rmSync(resolved, { force: true });
          removed.push(resolved);
        } catch (e) {
          failed.push({ path: desktopTarget, error: (e && e.message) || String(e) });
        }
      }
    }
  }

  return { removed, failed, allowedParents };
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
      const output = childProcess.execFileSync('C:\\Windows\\System32\\reg.exe', ['query', hive, '/s'], {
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
      if (isSafeWindowsUninstallerPath(candidate, dir, pathImpl)
          && existsSync && existsSync(candidate)) return candidate;
    }
    if (readdirSync) {
      try {
        const entries = readdirSync(dir) || [];
        const match = entries.find((name) => /^uninstall.*\.exe$/i.test(name)
          && isSafeWindowsUninstallerPath(pathImpl.join(dir, name), dir, pathImpl));
        if (match) {
          const candidate = pathImpl.join(dir, match);
          if (existsSync && existsSync(candidate)) return candidate;
        }
      } catch (e) {}
    }
  }
  if (typeof readRegistryUninstaller === 'function') {
    const fromRegistry = safeCall(() => readRegistryUninstaller());
    if (typeof fromRegistry === 'string' && fromRegistry.trim()) {
      const candidate = fromRegistry.trim();
      if (isSafeWindowsUninstallerPath(candidate, null, pathImpl)) return candidate;
    }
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
          if (/^napture.*\.app$/i.test(base)
              && isSafeMacAppBundlePath(current, pathImpl)
              && (isPathInside(start, current) || start === current)) return current;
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

// An install folder is safe to remove only when its own name starts with
// Napture, it is not a root or top-level folder, and it is not the home folder.
function isSafeLinuxInstallDir(target, pathImpl = path, homeDir = null) {
  if (!isNormalizedAbsolutePath(target, pathImpl)) return false;
  if (/\s/.test(target)) return false;
  let resolved;
  try {
    resolved = pathImpl.resolve(target);
  } catch (e) {
    return false;
  }
  if (resolved !== target) return false;
  const parsed = pathImpl.parse(resolved);
  if (!parsed.root || resolved === parsed.root) return false;
  const base = parsed.base || '';
  if (!/^napture(?:[-._][A-Za-z0-9._-]*)?$/i.test(base)) return false;
  const parent = pathImpl.dirname(resolved);
  if (!parent || parent === resolved) return false;
  if (pathImpl.dirname(parent) === parent) return false;
  if (homeDir) {
    const homeResolved = safeCall(() => pathImpl.resolve(homeDir));
    if (homeResolved && resolved.toLowerCase() === homeResolved.toLowerCase()) return false;
  }
  return true;
}

// Tar.gz builds can be unpacked anywhere. Accept a folder whose own name starts
// with Napture and that holds Electron's resources folder.
function findLinuxAppDir(options) {
  const { execPath, pathImpl = path, existsSync = fs.existsSync, homeDir = null } = options;
  if (typeof execPath !== 'string' || !execPath.trim()) return null;
  let dir;
  try {
    dir = pathImpl.dirname(pathImpl.resolve(execPath));
  } catch (e) {
    return null;
  }
  if (!isSafeLinuxInstallDir(dir, pathImpl, homeDir)) return null;
  const markers = [
    ['resources', 'app.asar'],
    ['resources', 'app'],
    ['resources', 'package-type']
  ];
  const hasMarker = markers.some((parts) => safeCall(() => existsSync(pathImpl.join(dir, ...parts)), false));
  return hasMarker ? dir : null;
}

function detectLinuxPackageType(options) {
  const { installDir, pathImpl = path, readFileSync } = options;
  if (!installDir) return null;
  try {
    if (typeof readFileSync !== 'function') return null;
    const pkgPath = pathImpl.join(installDir, 'resources', 'package-type');
    const value = String(readFileSync(pkgPath, 'utf8')).trim().toLowerCase();
    return value === 'deb' || value === 'rpm' ? value : null;
  } catch (e) {
    return null;
  }
}

function findExecutableOnPath(name, options = {}) {
  if (typeof options.resolveExecutable === 'function') {
    const resolved = safeCall(() => options.resolveExecutable(name)) || null;
    return resolved && isNormalizedAbsolutePath(resolved) ? resolved : null;
  }
  const platform = options.platform || process.platform;
  const pathImpl = options.pathImpl || (platform === 'win32' ? path.win32 : path);
  const existsSync = options.existsSync || fs.existsSync;
  if (platform === 'win32') return null;
  const exts = [''];
  const dirs = ['/usr/bin', '/bin', '/usr/sbin', '/sbin', '/usr/local/bin'];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = pathImpl.join(dir, name + ext);
      try {
        if (existsSync(candidate) && isNormalizedAbsolutePath(candidate, pathImpl)) return candidate;
      } catch (e) {}
    }
  }
  return null;
}

function buildLinuxPackageRemoveCommand(packageType, packageName, options = {}) {
  const resolve = (name) => findExecutableOnPath(name, options);
  if (packageType === 'deb') {
    const aptGet = resolve('apt-get');
    if (aptGet) {
      const envBin = resolve('env');
      const args = ['remove', '-y', packageName];
      return envBin
        ? { command: envBin, args: ['DEBIAN_FRONTEND=noninteractive', aptGet, ...args], manager: 'apt-get' }
        : { command: aptGet, args, manager: 'apt-get' };
    }
    const dpkg = resolve('dpkg');
    if (dpkg) return { command: dpkg, args: ['-r', packageName], manager: 'dpkg' };
  } else if (packageType === 'rpm') {
    const dnf = resolve('dnf');
    if (dnf) return { command: dnf, args: ['remove', '-y', packageName], manager: 'dnf' };
    const zypper = resolve('zypper');
    if (zypper) return { command: zypper, args: ['--non-interactive', 'remove', packageName], manager: 'zypper' };
    const rpm = resolve('rpm');
    if (rpm) return { command: rpm, args: ['-e', packageName], manager: 'rpm' };
  }
  return null;
}

// Uses pkexec first (the desktop's polkit dialog). Chromium may mark Napture
// no_new_privs, which makes the kernel ignore pkexec's setuid bit; the systemd-run
// fallback asks PID 1 for the same polkit dialog and still works.
function buildLinuxElevationPlan(base, options = {}) {
  const resolve = (name) => findExecutableOnPath(name, options);
  const manualCommand = ['sudo', base.command, ...(base.args || [])]
    .map((part, index) => (index === 0 ? part : shellQuote(part)))
    .join(' ');
  if (options.isRoot) {
    return { command: base.command, args: base.args, elevation: 'none', manualCommand };
  }
  const systemdRun = resolve('systemd-run');
  const unit = `napture-delete-${Number(options.pid) || process.pid || 0}`.replace(/[^A-Za-z0-9_.-]/g, '-');
  const systemdPlan = systemdRun
    ? {
        command: systemdRun,
        args: [
          '--system', '--pipe', '--wait', '--collect', '--quiet',
          `--unit=${unit}`,
          base.command,
          ...base.args
        ],
        elevation: 'systemd-run',
        manualCommand
      }
    : null;
  const pkexec = resolve('pkexec');
  if (pkexec) {
    return {
      command: pkexec,
      args: [base.command, ...base.args],
      elevation: 'pkexec',
      fallback: systemdPlan || null,
      manualCommand
    };
  }
  if (systemdPlan) return systemdPlan;
  return { error: 'needs administrator rights', manualCommand };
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
  const homeDir = options.homeDir || '';
  const isRoot = options.isRoot === true;
  const readFileSync = options.readFileSync;
  const resolveExecutable = options.resolveExecutable;

  if (platform === 'win32') {
    const winPath = options.pathImpl || path.win32;
    // electron-builder's portable launcher unpacks the app under %TEMP% and
    // names the real single-file copy in PORTABLE_EXECUTABLE_FILE.
    const portableExeRaw = env && typeof env.PORTABLE_EXECUTABLE_FILE === 'string'
      ? env.PORTABLE_EXECUTABLE_FILE.trim()
      : '';
    const portableExe = portableExeRaw && isSafeWindowsExecutablePath(portableExeRaw, winPath)
      ? portableExeRaw
      : '';
    if (portableExe) {
      return {
        platform,
        action: 'windows-self-delete',
        targets: [portableExe],
        folderTargets: [],
        detachedHelper: true
      };
    }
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
    // A packaged copy without an uninstaller (portable or copied folder) can
    // remove itself with a detached helper after Napture exits.
    if (isPackaged && typeof execPath === 'string'
        && isSafeWindowsExecutablePath(execPath, winPath)) {
      const installDir = winPath.dirname(execPath);
      const hasAppDir = /^napture(?:[-._][A-Za-z0-9._-]*)?$/i.test(winPath.basename(installDir))
        && isSafeDerivedPath(execPath, installDir, { path: winPath, platform: 'win32', allowBaseSpaces: true })
        && safeCall(() => existsSync(winPath.join(installDir, 'resources', 'app.asar')), false);
      return {
        platform,
        action: 'windows-self-delete',
        execPath,
        targets: hasAppDir ? [] : [execPath],
        folderTargets: hasAppDir ? [installDir] : [],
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
    if (!bundlePath || !isSafeMacAppBundlePath(bundlePath, pathImpl)) {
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
        args: [
          '-e', 'on run argv',
          '-e', 'tell application "Finder" to delete POSIX file (item 1 of argv)',
          '-e', 'end run',
          bundlePath
        ]
      },
      adminFallback: {
        file: '/usr/bin/osascript',
        args: [
          '-e', 'on run argv',
          '-e', 'do shell script ("rm -rf " & quoted form of (item 1 of argv)) with administrator privileges',
          '-e', 'end run',
          bundlePath
        ]
      }
    };
  }

  if (platform === 'linux') {
    const appImagePathRaw = env && typeof env.APPIMAGE === 'string' ? env.APPIMAGE.trim() : '';
    const appImagePath = appImagePathRaw && isSafeAppImagePath(appImagePathRaw, pathImpl)
      ? appImagePathRaw
      : '';
    if (appImagePath) {
      return {
        platform,
        action: 'linux-appimage',
        appImagePath,
        detachedHelper: true
      };
    }
    if (appImagePathRaw) {
      return {
        platform,
        action: 'manual',
        manualRemoval: true,
        message: 'Napture data was removed, but the AppImage path is not safe to remove. Remove the AppImage by hand.'
      };
    }
    if (isPackaged) {
      let installDir = findLinuxInstallDir({ execPath, pathImpl });
      if (!installDir) {
        installDir = findLinuxAppDir({ execPath, pathImpl, existsSync, homeDir });
      }
      if (installDir && !isSafeLinuxInstallDir(installDir, pathImpl, homeDir)) installDir = null;
      if (installDir) {
        if (isWritableDir(installDir) || isRoot) {
          return {
            platform,
            action: 'linux-remove-dir',
            installDir,
            detachedHelper: true
          };
        }
        const common = { platform, env, pathImpl, existsSync, resolveExecutable, isRoot, pid: options.pid };
        const packageType = detectLinuxPackageType({ installDir, pathImpl, readFileSync, existsSync });
        if (packageType) {
          const base = buildLinuxPackageRemoveCommand(packageType, LINUX_PACKAGE_NAME, common);
          if (base) {
            const elevated = buildLinuxElevationPlan(base, common);
            if (!elevated.error) {
              const rmBase = {
                command: findExecutableOnPath('rm', common) || '/bin/rm',
                args: ['-rf', '--', installDir]
              };
              const dirElevated = buildLinuxElevationPlan(rmBase, common);
              return {
                platform,
                action: 'linux-package-remove',
                packageType,
                packageName: LINUX_PACKAGE_NAME,
                manager: base.manager,
                installDir,
                ...elevated,
                dirFallback: dirElevated.error ? null : dirElevated,
                detachedHelper: true
              };
            }
          }
        }
        const rmBase = { command: findExecutableOnPath('rm', common) || '/bin/rm', args: ['-rf', '--', installDir] };
        const elevated = buildLinuxElevationPlan(rmBase, common);
        if (!elevated.error) {
          return {
            platform,
            action: 'linux-remove-dir-elevated',
            installDir,
            ...elevated,
            detachedHelper: true
          };
        }
        return {
          platform,
          action: 'manual',
          manualRemoval: true,
          installDir,
          message: `Napture data was removed, but the Napture install folder needs administrator rights and no elevation tool was found. Run this command in a terminal: ${elevated.manualCommand}`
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
  const platform = (context.runtimeProcess && context.runtimeProcess.platform) || process.platform;
  if (!tempDir || !isNormalizedAbsolutePath(tempDir, pathImpl)) return null;
  const tempBase = pathImpl.resolve(tempDir);
  if (pathImpl.dirname(tempBase) === tempBase) return null;
  const helperPath = pathImpl.join(tempBase, `napture-delete-${(context.runtimeProcess && context.runtimeProcess.pid) || 0}-${Date.now()}${extension}`);
  if (!isSafeDerivedPath(helperPath, tempBase, { path: pathImpl, platform, allowBaseSpaces: true })) return null;
  try {
    fsImpl.writeFileSync(helperPath, contents, { encoding: 'utf8', mode: executable ? 0o700 : 0o600 });
    return helperPath;
  } catch (e) {
    return null;
  }
}

// Quote a path for a batch file. Percent signs are doubled so cmd.exe does not
// expand environment variables inside the path, and quotes/newlines are removed.
function quoteCmdPath(value) {
  return `"${String(value).replace(/"/g, '').replace(/%/g, '%%').replace(/[\r\n\0]/g, '')}"`;
}

function isSafeBatchTarget(target, pathImpl = path.win32) {
  if (!isNormalizedAbsolutePath(target, pathImpl)) return false;
  return isSafeDerivedPath(target, pathImpl.dirname(target), {
    path: pathImpl,
    platform: 'win32',
    allowBaseSpaces: true
  });
}

// Batch "if exist" treats a trailing backslash as a folder test; fall back to
// del for a file so failed temp files are removed too.
function cmdRemoveLine(target) {
  const quoted = quoteCmdPath(target);
  const dirProbe = quoteCmdPath(String(target).replace(/[\\/]+$/, '') + '\\');
  return `if exist ${dirProbe} (rmdir /s /q ${quoted}) else (del /f /q ${quoted})`;
}

function buildWindowsHelperScript(options) {
  const { uninstallerPath, args, userDataTargets, pid } = options;
  const winPath = path.win32;
  const lines = ['@echo off'];
  lines.push('ping -n 3 127.0.0.1 >nul');
  const safePid = Number.isInteger(pid) && pid > 0 ? pid : 0;
  if (safePid) lines.push(`taskkill /F /PID ${safePid} >nul 2>nul`);
  for (const target of userDataTargets || []) {
    if (!isSafeBatchTarget(target, winPath)) continue;
    lines.push(cmdRemoveLine(target));
  }
  const safeArgs = (args || ['/S', '--delete-app-data'])
    .map((arg) => String(arg))
    .filter((arg) => /^[A-Za-z0-9/_-]+$/.test(arg));
  const argText = (safeArgs.length ? safeArgs : ['/S', '--delete-app-data']).join(' ');
  if (isSafeWindowsUninstallerPath(uninstallerPath, null, winPath)) {
    lines.push(`${quoteCmdPath(uninstallerPath)} ${argText}`);
  }
  lines.push('(goto) 2>nul & del /f /q "%~f0"');
  return lines.join('\r\n');
}

function buildWindowsSelfDeleteScript(options) {
  const { targets = [], folderTargets = [], dataTargets = [], pid } = options;
  const winPath = path.win32;
  const lines = ['@echo off'];
  lines.push('ping -n 3 127.0.0.1 >nul');
  if (pid) lines.push(`taskkill /F /PID ${Number(pid) || 0} >nul 2>nul`);
  for (const target of dataTargets || []) {
    if (!isSafeBatchTarget(target, winPath)) continue;
    lines.push(cmdRemoveLine(target));
  }
  for (const target of targets || []) {
    if (!isSafeWindowsExecutablePath(target, winPath)) continue;
    lines.push(`if exist ${quoteCmdPath(target)} del /f /q ${quoteCmdPath(target)}`);
  }
  for (const target of folderTargets || []) {
    if (!isSafeBatchTarget(target, winPath)) continue;
    lines.push(`if exist ${quoteCmdPath(target)} rmdir /s /q ${quoteCmdPath(target)}`);
  }
  lines.push('(goto) 2>nul & del /f /q "%~f0"');
  return lines.join('\r\n');
}

// Remove a path after Napture has exited. The target is passed as a positional
// parameter, so it is never parsed as shell code.
function buildDeferredRemoveScript() {
  return DEFERRED_REMOVE_SCRIPT;
}

// Chromium can recreate a cache folder just as the app exits, so Linux and
// macOS run this helper after the process is gone and remove the data folders
// once more. It never removes anything outside the paths Napture passed in.
function buildPostExitCleanupScript() {
  return POST_EXIT_CLEANUP_SCRIPT;
}

function schedulePostExitCleanup(context, runtimeProcess, targets) {
  if (!Array.isArray(targets) || targets.length === 0) return false;
  const pathImpl = context.path || path;
  const platform = (runtimeProcess && runtimeProcess.platform) || process.platform;
  const bases = [context.tempDir, context.homeDir].concat(context.allowedParents || [])
    .filter((value) => typeof value === 'string' && value.trim());
  const unique = [];
  const seen = new Set();
  for (const target of targets) {
    if (!isSafeDerivedPathInBases(target, bases, { path: pathImpl, platform, allowBaseSpaces: true })) continue;
    if (seen.has(target)) continue;
    seen.add(target);
    unique.push(target);
  }
  if (unique.length === 0) return false;
  const childProcess = context.childProcess;
  if (!childProcess || typeof childProcess.spawn !== 'function') return false;
  const pid = Number(runtimeProcess && runtimeProcess.pid) || 0;
  try {
    const child = childProcess.spawn('/bin/sh', ['-c', 'if [ -n "$1" ] && [ "$1" -gt 1 ]; then\n  i=0\n  while kill -0 "$1" 2>/dev/null && [ "$i" -lt 200 ]; do sleep 0.1; i=$((i + 1)); done\nfi\nshift\nfor target in "$@"; do\n  rm -rf -- "$target" 2>/dev/null || true\ndone\n', 'napture-delete', String(pid), ...unique], {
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

function getWindowsDataTargets(dataResult) {
  const removed = (dataResult && dataResult.removed) || [];
  const failed = (dataResult && dataResult.failed) || [];
  const userDataTargets = removed.filter((target) => {
    const base = String(target).split(/[\\/]/).pop();
    return NAPTURE_FOLDER_NAMES.has(String(base).toLowerCase());
  });
  return userDataTargets
    .concat(failed.map((item) => item && item.path).filter(Boolean));
}

function runCommandResult(childProcess, command, args) {
  if (!command) return { code: 1, output: 'No command to run.' };
  if (!isNormalizedAbsolutePath(command) || /\s/.test(command)) {
    return { code: 1, output: 'Command path is not a trusted system path.' };
  }
  if (!childProcess) return { code: 1, output: 'Child process module unavailable.' };
  try {
    if (typeof childProcess.spawnSync === 'function') {
      const result = childProcess.spawnSync(command, args, {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 120000,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      const output = [result && result.stdout, result && result.stderr, result && result.error && result.error.message]
        .filter(Boolean).join('\n');
      const code = result && typeof result.status === 'number' ? result.status : 1;
      return { code, output };
    }
    if (typeof childProcess.execFileSync === 'function') {
      const stdout = childProcess.execFileSync(command, args, {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 120000,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      return { code: 0, output: String(stdout || '') };
    }
  } catch (e) {
    const output = [e && e.stdout, e && e.stderr, (e && e.message) || String(e)]
      .filter(Boolean).join('\n');
    return { code: e && typeof e.status === 'number' ? e.status : 1, output };
  }
  return { code: 1, output: 'No synchronous command runner is available.' };
}

function isElevationCancelled(result) {
  const output = String((result && result.output) || '');
  return /request dismissed|not authorized|cancell?ed|authentication failed|incorrect password/i.test(output);
}

function runElevationPlan(plan, childProcess) {
  if (!plan) return { code: 1, output: 'No elevation plan.', plan: null };
  let result = runCommandResult(childProcess, plan.command, plan.args);
  let usedPlan = plan;
  if (result.code !== 0 && plan.fallback && pkexecFailedBecauseBlocked(result.output)) {
    result = runCommandResult(childProcess, plan.fallback.command, plan.fallback.args);
    usedPlan = plan.fallback;
  }
  return { ...result, plan: usedPlan };
}

function removePathWithHelper(context, target, isDirectory) {
  const fsImpl = context.fs || fs;
  const pathImpl = context.path || path;
  const homeDir = context.homeDir || null;
  const isSafeTarget = (() => {
    if (typeof target !== 'string' || !target.trim()) return false;
    try {
      if (isDirectory) return isSafeLinuxInstallDir(target, pathImpl, homeDir);
      if (pathImpl.basename(target).toLowerCase() === 'napture') {
        return isNormalizedAbsolutePath(target, pathImpl)
          && isSafeDerivedPath(target, pathImpl.dirname(target), { allowBaseSpaces: true })
          && !/\s/.test(pathImpl.basename(target));
      }
      // AppImage files can have any name, but must not be a root or a folder.
      return isSafeAppImagePath(target, pathImpl);
    } catch (e) {
      return false;
    }
  })();
  if (!isSafeTarget) return { removed: false, failed: true };
  try {
    fsImpl.rmSync(target, { recursive: !!isDirectory, force: true, maxRetries: 2, retryDelay: 50 });
    return { removed: true, failed: false };
  } catch (e) {
    // Run a fixed shell with a fixed script and pass the target as a
    // positional parameter, so the target is never parsed as shell code.
    const childProcess = context.childProcess;
    if (childProcess && typeof childProcess.spawn === 'function') {
      try {
        const child = childProcess.spawn('/bin/sh', ['-c', 'sleep 2\nrm -rf -- "$1" 2>/dev/null || true\nrm -f -- "$0" 2>/dev/null || true\n', 'napture-delete', target], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          shell: false
        });
        if (child && typeof child.unref === 'function') child.unref();
        return { removed: true, helper: true, failed: false };
      } catch (spawnError) {}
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
    if (!isSafeWindowsUninstallerPath(plan.uninstallerPath, null, path.win32)) {
      return { action: plan.action, uninstallerPath: plan.uninstallerPath, failed: true };
    }
    const script = buildWindowsHelperScript({
      uninstallerPath: plan.uninstallerPath,
      args: plan.args,
      userDataTargets: getWindowsDataTargets(dataResult),
      pid: runtimeProcess.pid
    });
    const helperPath = writeDetachedHelper(context, '.cmd', script, false);
    if (helperPath) {
      try {
        const child = childProcess.spawn(WINDOWS_CMD_EXE, ['/d', '/s', '/c', helperPath], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          shell: false
        });
        if (child && typeof child.unref === 'function') child.unref();
        return { action: plan.action, uninstallerPath: plan.uninstallerPath, helper: true, failed: false };
      } catch (e) {
        return { action: plan.action, uninstallerPath: plan.uninstallerPath, failed: true, error: (e && e.message) || String(e) };
      }
    }
    return {
      action: plan.action,
      uninstallerPath: plan.uninstallerPath,
      failed: true,
      manualRemoval: true,
      message: 'Napture data was removed, but the Napture uninstaller could not be started. Remove Napture by hand.'
    };
  }

  if (plan.action === 'windows-self-delete') {
    const script = buildWindowsSelfDeleteScript({
      targets: plan.targets,
      folderTargets: plan.folderTargets,
      dataTargets: getWindowsDataTargets(dataResult),
      pid: runtimeProcess.pid
    });
    const helperPath = writeDetachedHelper(context, '.cmd', script, false);
    if (helperPath) {
      try {
        const child = childProcess.spawn(WINDOWS_CMD_EXE, ['/d', '/s', '/c', helperPath], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          shell: false
        });
        if (child && typeof child.unref === 'function') child.unref();
        return {
          action: plan.action,
          targets: plan.targets || [],
          folderTargets: plan.folderTargets || [],
          helper: true,
          failed: false
        };
      } catch (e) {
        return {
          action: plan.action,
          failed: true,
          manualRemoval: true,
          message: 'Napture data was removed, but the Napture program file could not be removed. Delete it by hand.'
        };
      }
    }
    return {
      action: plan.action,
      failed: true,
      manualRemoval: true,
      message: 'Napture data was removed, but the Napture program file could not be removed. Delete it by hand.'
    };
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
    // Finder can refuse when automation permission is missing. A user-owned
    // bundle (for example one in ~/Applications) can be removed directly.
    const directFs = context.fs;
    if (directFs && typeof directFs.existsSync === 'function') {
      try {
        if (directFs.existsSync(plan.bundlePath)) {
          const stat = typeof directFs.lstatSync === 'function' ? directFs.lstatSync(plan.bundlePath) : null;
          if (!stat || !stat.isSymbolicLink()) {
            directFs.rmSync(plan.bundlePath, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 });
            return { action: plan.action, bundlePath: plan.bundlePath, method: 'remove', failed: false };
          }
        }
      } catch (e) {}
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

  if (plan.action === 'linux-package-remove' || plan.action === 'linux-remove-dir-elevated') {
    let result = runElevationPlan(plan, childProcess);
    let usedPlan = result.plan || plan;
    let usedDirFallback = false;
    if (result.code !== 0 && plan.action === 'linux-package-remove' && plan.dirFallback
        && !isElevationCancelled(result)) {
      result = runElevationPlan(plan.dirFallback, childProcess);
      usedPlan = result.plan || plan.dirFallback;
      usedDirFallback = true;
    }
    if (result.code === 0) {
      return {
        action: plan.action,
        ...(plan.packageType ? { packageType: plan.packageType, packageName: plan.packageName, manager: plan.manager } : {}),
        ...(plan.installDir ? { installDir: plan.installDir } : {}),
        elevation: usedPlan.elevation,
        ...(usedDirFallback ? { method: 'remove-dir' } : {}),
        failed: false
      };
    }
    const manualCommand = (usedDirFallback && plan.dirFallback && plan.dirFallback.manualCommand)
      || plan.manualCommand
      || (plan.dirFallback && plan.dirFallback.manualCommand)
      || '';
    const output = String(result.output || '').replace(/\s+/g, ' ').trim();
    const details = output ? ` (${output.slice(0, 240)})` : '';
    return {
      action: plan.action,
      ...(plan.installDir ? { installDir: plan.installDir } : {}),
      failed: true,
      manualRemoval: true,
      message: `Napture data was removed, but the Napture app could not be removed automatically${details}.${manualCommand ? ` Run this command in a terminal: ${manualCommand}` : ' Remove Napture by hand.'}`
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
    if (!isSettingsPageSender(event, settingsWindow)) {
      throw new Error('Delete Napture is only available from the Settings window or the Settings tab.');
    }
    if (!isDeleteConfirmation(confirmation)) {
      throw new Error('Type DELETE to confirm.');
    }

    const setDeleting = typeof deps.setDeleting === 'function' ? deps.setDeleting : (() => {});
    const homeDir = safeCall(() => osImpl.homedir()) || '';
    let windowsClosed = false;
    setDeleting(true);
    try {
      // 1. Close every browser window and the settings window, then flush sessions.
      closeAllWindows(settingsWindow);
      windowsClosed = true;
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
        homeDir,
        pid: runtimeProcess.pid,
        isRoot: platform === 'linux' && typeof runtimeProcess.geteuid === 'function'
          ? runtimeProcess.geteuid() === 0
          : false,
        existsSync: (value) => {
          try { return fsImpl.existsSync(value); } catch (e) { return false; }
        },
        readFileSync: (file, encoding) => fsImpl.readFileSync(file, encoding),
        readdirSync: (value) => fsImpl.readdirSync(value),
        isWritableDir: (dir) => {
          try { fsImpl.accessSync(dir, fsImpl.constants ? fsImpl.constants.W_OK : 2); return true; } catch (e) { return false; }
        },
        readRegistryUninstaller: platform === 'win32'
          ? () => readWindowsRegistryUninstaller(childProcess)
          : () => null
      });

      const tempDir = safeCall(() => app.getPath('temp')) || osImpl.tmpdir();
      const installResult = executeUninstallPlan(plan, {
        fs: fsImpl,
        path: pathImpl,
        tempDir,
        runtimeProcess,
        childProcess,
        dataResult,
        homeDir
      });

      // 4. Tell the user when they must remove the app by hand, then quit.
      if (installResult && installResult.manualRemoval && installResult.message) {
        await showManualRemovalMessage(installResult.message);
      }
      // Clean the data folders once more after exit, because Chromium can
      // recreate a cache folder while the process is shutting down.
      if (platform !== 'win32') {
        const cleanupTargets = (dataResult.removed || [])
          .concat((dataResult.failed || []).map((item) => item && item.path).filter(Boolean));
        schedulePostExitCleanup({
          fs: fsImpl,
          path: pathImpl,
          tempDir,
          homeDir,
          allowedParents: dataResult.allowedParents || [],
          runtimeProcess,
          childProcess
        }, runtimeProcess, cleanupTargets);
      }
      quitApp();
      return { ok: true, data: dataResult, install: installResult };
    } catch (err) {
      setDeleting(false);
      if (windowsClosed) quitApp();
      throw err;
    }
  }

  if (ipcMain && typeof ipcMain.handle === 'function') {
    ipcMain.handle('delete-napture', handleDeleteNapture);
  }
  return handleDeleteNapture;
}

module.exports = registerDeleteNaptureIpc;
module.exports.isDeleteConfirmation = isDeleteConfirmation;
module.exports.isSettingsPageUrl = isSettingsPageUrl;
module.exports.isSettingsPageSender = isSettingsPageSender;
module.exports.isSafeNaptureDataPath = isSafeNaptureDataPath;
module.exports.isNormalizedAbsolutePath = isNormalizedAbsolutePath;
module.exports.isSafeDerivedPath = isSafeDerivedPath;
module.exports.isSafeWindowsUninstallerPath = isSafeWindowsUninstallerPath;
module.exports.isSafeWindowsExecutablePath = isSafeWindowsExecutablePath;
module.exports.isSafeAppImagePath = isSafeAppImagePath;
module.exports.isSafeMacAppBundlePath = isSafeMacAppBundlePath;
module.exports.isSafeLinuxInstallDir = isSafeLinuxInstallDir;
module.exports.getNaptureTempTargets = getNaptureTempTargets;
module.exports.getNaptureDataCandidates = getNaptureDataCandidates;
module.exports.removeNaptureUserData = removeNaptureUserData;
module.exports.extractWindowsUninstaller = extractWindowsUninstaller;
module.exports.readWindowsRegistryUninstaller = readWindowsRegistryUninstaller;
module.exports.findWindowsUninstaller = findWindowsUninstaller;
module.exports.findMacAppBundle = findMacAppBundle;
module.exports.findLinuxInstallDir = findLinuxInstallDir;
module.exports.findLinuxAppDir = findLinuxAppDir;
module.exports.detectLinuxPackageType = detectLinuxPackageType;
module.exports.buildLinuxPackageRemoveCommand = buildLinuxPackageRemoveCommand;
module.exports.buildLinuxElevationPlan = buildLinuxElevationPlan;
module.exports.buildUninstallPlan = buildUninstallPlan;
module.exports.executeUninstallPlan = executeUninstallPlan;
module.exports.buildWindowsHelperScript = buildWindowsHelperScript;
module.exports.buildWindowsSelfDeleteScript = buildWindowsSelfDeleteScript;
module.exports.buildPostExitCleanupScript = buildPostExitCleanupScript;
module.exports.DELETE_CONFIRM_TEXT = DELETE_CONFIRM_TEXT;
