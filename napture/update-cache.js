// Version-scoped update cache paths and readiness markers.
//
// The updater downloads a package in the background, verifies its signature,
// then writes a small marker next to it. A later check or install may reuse the
// cached package only when the marker matches this exact release/package, so a
// partial download or a file left by another release is never treated as ready.

const fs = require('fs');
const path = require('path');

function updateVersionKey(version) {
  return String(version || 'latest').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function safeInstallerName(installerName, version) {
  const raw = String(installerName || `napture-${version || 'latest'}-update`);
  const base = raw.split(/[\\/]/).pop() || '';
  return base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._-]+/, '') || 'napture-update';
}

function buildUpdateCachePaths(options = {}) {
  const tempDir = options.tempDir || '';
  const versionKey = updateVersionKey(options.version);
  const action = options.installAction || options.action || 'extract';

  if (action === 'extract') {
    const zipPath = path.join(tempDir, `napture-update-${versionKey}.zip`);
    const extractDir = path.join(tempDir, `napture-update-${versionKey}-files`);
    return {
      versionKey,
      action,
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
  const filePath = path.join(tempDir, `napture-update-${versionKey}-${fileName}`);
  return {
    versionKey,
    action,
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

function writeUpdateReadyMarker(paths, info, key = updateDownloadKey(info)) {
  if (!paths || !paths.readyMarkerPath) return false;
  try {
    fs.mkdirSync(path.dirname(paths.readyMarkerPath), { recursive: true });
    fs.writeFileSync(paths.readyMarkerPath, JSON.stringify({
      key,
      version: info && info.version ? String(info.version) : null,
      action: info && info.install_action ? String(info.install_action) : paths.action,
      at: Date.now()
    }), 'utf8');
    return true;
  } catch (e) {
    return false;
  }
}

function readUpdateReadyMarker(paths, key) {
  if (!paths || !paths.readyMarkerPath) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(paths.readyMarkerPath, 'utf8'));
    return Boolean(parsed && typeof parsed === 'object' && parsed.key === key);
  } catch (e) {
    return false;
  }
}

function removeUpdateReadyMarker(paths) {
  if (!paths || !paths.readyMarkerPath) return false;
  try {
    fs.rmSync(paths.readyMarkerPath, { force: true });
    return true;
  } catch (e) {
    return false;
  }
}

// A cached package counts as ready only when its marker matches and the bytes
// it points at are still present. When GitHub reported an asset size, a file of
// another size is treated as a partial download.
function isUpdateCacheReady(paths, key, expectedSize) {
  if (!paths || !readUpdateReadyMarker(paths, key)) return false;
  try {
    if (paths.action === 'extract') {
      return fs.statSync(paths.extractDir).isDirectory();
    }
    const stat = fs.statSync(paths.filePath);
    if (!stat.isFile()) return false;
    const size = Number(expectedSize);
    if (Number.isFinite(size) && size > 0) return stat.size === size;
    return true;
  } catch (e) {
    return false;
  }
}

module.exports = {
  updateVersionKey,
  safeInstallerName,
  buildUpdateCachePaths,
  updateDownloadKey,
  writeUpdateReadyMarker,
  readUpdateReadyMarker,
  removeUpdateReadyMarker,
  isUpdateCacheReady
};
