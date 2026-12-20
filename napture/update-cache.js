// Version-scoped update cache paths and readiness markers.
//
// The updater downloads a package in the background, verifies its signature,
// then writes a small marker next to it. The cache lives in a private folder
// under the user profile. Every path is checked for safe ownership, and files
// are opened without following links. The marker only says that a package was
// once written. Callers must check the signed package again before extraction
// and before install.

const fs = require('fs');
const path = require('path');

const CACHE_DIR_MODE = 0o700;
const CACHE_FILE_MODE = 0o600;
const MAX_MARKER_BYTES = 64 * 1024;

function currentUid() {
  return typeof process.geteuid === 'function' ? process.geteuid() : null;
}

function isOwnedByCurrentUser(stat) {
  const uid = currentUid();
  if (uid === null) return true;
  if (!stat || typeof stat.uid !== 'number') return false;
  return stat.uid === uid;
}

function unsafeUpdatePathError(message) {
  const error = new Error(message || 'Refusing to use an unsafe update path.');
  error.code = 'EUNSAFEUPDATE';
  return error;
}

// lstat without following links. Returns null when the path is missing or is
// not a safe entry for the current process.
function lstatOwned(targetPath) {
  try {
    const stat = fs.lstatSync(targetPath);
    if (!stat || stat.isSymbolicLink() || !isOwnedByCurrentUser(stat)) return null;
    return stat;
  } catch (e) {
    return null;
  }
}

function ensurePrivateUpdateCacheDir(dir) {
  if (!dir || typeof dir !== 'string') {
    throw unsafeUpdatePathError('A private update cache directory is required.');
  }
  let stat = null;
  try {
    stat = fs.lstatSync(dir);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (!stat) {
    fs.mkdirSync(dir, { recursive: true, mode: CACHE_DIR_MODE });
    stat = fs.lstatSync(dir);
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw unsafeUpdatePathError('The update cache directory is not a private directory.');
  }
  if (!isOwnedByCurrentUser(stat)) {
    throw unsafeUpdatePathError('The update cache directory is not owned by the current user.');
  }
  try { fs.chmodSync(dir, CACHE_DIR_MODE); } catch (e) {}
  return dir;
}

function updateVersionKey(version) {
  return String(version || 'latest').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function safeInstallerName(installerName, version) {
  const raw = String(installerName || `napture-${version || 'latest'}-update`);
  const base = raw.split(/[\\\\/]/).pop() || '';
  return base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._-]+/, '') || 'napture-update';
}

function buildUpdateCachePaths(options = {}) {
  const cacheDir = options.cacheDir;
  if (!cacheDir) {
    throw unsafeUpdatePathError('A private update cache directory is required.');
  }
  const versionKey = updateVersionKey(options.version);
  const action = options.installAction || options.action || 'extract';

  if (action === 'extract') {
    const zipPath = path.join(cacheDir, `napture-update-${versionKey}.zip`);
    const extractDir = path.join(cacheDir, `napture-update-${versionKey}-files`);
    return {
      versionKey,
      action,
      cacheDir,
      filePath: zipPath,
      downloadPath: zipPath,
      zipPath,
      extractDir,
      // Kept beside the staging folder, never inside it: the Windows helper
      // copies the folder into the app directory and must not carry the marker.
      readyMarkerPath: `${extractDir}.ready.json`
    };
  }

  const fileName = safeInstallerName(options.installerName, options.version);
  const filePath = path.join(cacheDir, `napture-update-${versionKey}-${fileName}`);
  return {
    versionKey,
    action,
    cacheDir,
    filePath,
    downloadPath: filePath,
    zipPath: null,
    extractDir: null,
    readyMarkerPath: `${filePath}.ready.json`
  };
}

// Identifies the exact update the cache belongs to. A version alone is not
// enough: the update channel or install format can pick a different asset.
function updateDownloadKey(info = {}) {
  return [
    String(info.version || ''),
    String(info.install_action || 'extract'),
    String(info.download_url || '')
  ].join('|');
}

function readSafeUpdateFile(filePath, maxBytes = Infinity) {
  const before = lstatOwned(filePath);
  if (!before || !before.isFile()) return null;
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  let fd;
  try {
    fd = fs.openSync(filePath, flags);
  } catch (e) {
    return null;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || !isOwnedByCurrentUser(stat)) return null;
    if (Number.isFinite(maxBytes) && stat.size > maxBytes) return null;
    return fs.readFileSync(fd);
  } catch (e) {
    return null;
  } finally {
    try { fs.closeSync(fd); } catch (e) {}
  }
}

// Opens a file for writing without following links. The parent folder must be
// private; an existing unsafe entry is rejected before the open and checked
// again on the opened descriptor.
function openUpdateFileForWrite(filePath, options = {}) {
  let existing = null;
  try {
    existing = fs.lstatSync(filePath);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isFile() || !isOwnedByCurrentUser(existing)) {
      throw unsafeUpdatePathError();
    }
  }
  const noFollow = fs.constants.O_NOFOLLOW || 0;
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | noFollow |
    (options.append ? fs.constants.O_APPEND : fs.constants.O_TRUNC);
  const fd = fs.openSync(filePath, flags, CACHE_FILE_MODE);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || !isOwnedByCurrentUser(stat)) throw unsafeUpdatePathError();
    try { fs.fchmodSync(fd, CACHE_FILE_MODE); } catch (e) {}
    return fd;
  } catch (e) {
    try { fs.closeSync(fd); } catch (e2) {}
    throw e;
  }
}

function isSafeRegularFile(filePath, expectedSize) {
  const stat = lstatOwned(filePath);
  if (!stat || !stat.isFile()) return false;
  const size = Number(expectedSize);
  if (Number.isFinite(size) && size > 0 && stat.size !== size) return false;
  return true;
}

function isSafeDirectory(dirPath) {
  const stat = lstatOwned(dirPath);
  return !!(stat && stat.isDirectory());
}

function writeUpdateReadyMarker(paths, info, key = updateDownloadKey(info)) {
  if (!paths || !paths.readyMarkerPath) return false;
  try {
    const markerDir = path.dirname(paths.readyMarkerPath);
    ensurePrivateUpdateCacheDir(paths.cacheDir || markerDir);
    // Remove a stale marker or symlink first; unlink never follows the link.
    try { fs.unlinkSync(paths.readyMarkerPath); } catch (e) {}
    const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL |
      (fs.constants.O_NOFOLLOW || 0);
    const fd = fs.openSync(paths.readyMarkerPath, flags, CACHE_FILE_MODE);
    try {
      const body = JSON.stringify({
        key,
        version: info && info.version ? String(info.version) : null,
        action: info && info.install_action ? String(info.install_action) : paths.action,
        at: Date.now()
      });
      fs.writeFileSync(fd, body, 'utf8');
      try { fs.fchmodSync(fd, CACHE_FILE_MODE); } catch (e) {}
    } finally {
      try { fs.closeSync(fd); } catch (e) {}
    }
    return true;
  } catch (e) {
    return false;
  }
}

function readUpdateReadyMarker(paths, key) {
  if (!paths || !paths.readyMarkerPath) return false;
  try {
    const raw = readSafeUpdateFile(paths.readyMarkerPath, MAX_MARKER_BYTES);
    if (!raw) return false;
    const parsed = JSON.parse(raw.toString('utf8'));
    return Boolean(parsed && typeof parsed === 'object' && parsed.key === key);
  } catch (e) {
    return false;
  }
}

function removeUpdateReadyMarker(paths) {
  if (!paths || !paths.readyMarkerPath) return false;
  try {
    const stat = fs.lstatSync(paths.readyMarkerPath);
    if (!stat.isSymbolicLink() && (!stat.isFile() || !isOwnedByCurrentUser(stat))) return false;
    fs.unlinkSync(paths.readyMarkerPath);
    return true;
  } catch (e) {
    return false;
  }
}

// A cached package counts as ready only when its marker matches and the files
// it points at are safe, owned regular files or directories. When GitHub
// reported an asset size, a file of another size is treated as a partial
// download. This is a cheap check only; verifyCachedUpdate re-checks the signed
// package before it is used.
function isUpdateCacheReady(paths, key, expectedSize) {
  if (!paths || !readUpdateReadyMarker(paths, key)) return false;
  try {
    if (paths.action === 'extract') {
      if (!paths.zipPath || !isSafeRegularFile(paths.zipPath)) return false;
      return isSafeDirectory(paths.extractDir);
    }
    return isSafeRegularFile(paths.filePath, expectedSize);
  } catch (e) {
    return false;
  }
}

// Re-checks the signed package behind a cache entry. The marker is never proof
// that the bytes on disk are still verified. A failed check removes the marker
// and the unverified cache files so the next run downloads a fresh package.
async function verifyCachedUpdate(paths, key, expectedSize, verifyFile) {
  if (!paths || !isUpdateCacheReady(paths, key, expectedSize)) return false;
  if (typeof verifyFile !== 'function') return false;
  const packagePath = paths.action === 'extract' ? paths.zipPath : paths.filePath;
  if (!isSafeRegularFile(packagePath)) return false;
  let result = null;
  try {
    result = await verifyFile(packagePath);
  } catch (e) {
    result = { ok: false };
  }
  if (result && result.ok) return true;
  removeUpdateReadyMarker(paths);
  if (paths.action === 'extract' && paths.extractDir) {
    try { fs.rmSync(paths.extractDir, { recursive: true, force: true }); } catch (e) {}
  }
  if (isSafeRegularFile(packagePath)) {
    try { fs.unlinkSync(packagePath); } catch (e) {}
  }
  return false;
}

module.exports = {
  CACHE_DIR_MODE,
  CACHE_FILE_MODE,
  isOwnedByCurrentUser,
  lstatOwned,
  ensurePrivateUpdateCacheDir,
  updateVersionKey,
  safeInstallerName,
  buildUpdateCachePaths,
  updateDownloadKey,
  readSafeUpdateFile,
  openUpdateFileForWrite,
  isSafeRegularFile,
  isSafeDirectory,
  writeUpdateReadyMarker,
  readUpdateReadyMarker,
  removeUpdateReadyMarker,
  isUpdateCacheReady,
  verifyCachedUpdate
};
