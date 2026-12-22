const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  CACHE_DIR_MODE,
  isOwnedByCurrentUser,
  lstatOwned,
  ensurePrivateUpdateCacheDir,
  updateVersionKey,
  buildUpdateCachePaths,
  updateDownloadKey,
  readSafeUpdateFile,
  openUpdateFileForWrite,
  isSafeRegularFile,
  writeUpdateReadyMarker,
  readUpdateReadyMarker,
  removeUpdateReadyMarker,
  isUpdateCacheReady,
  verifyCachedUpdate
} = require('../../napture/update-cache');

const posix = process.platform !== 'win32';

function makeLink(target, linkPath) {
  try {
    fs.symlinkSync(target, linkPath);
    return true;
  } catch (e) {
    return false;
  }
}

describe('background update cache', () => {
  let rootDir;
  let cacheDir;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-update-cache-'));
    cacheDir = path.join(rootDir, 'profile', 'update-cache');
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  test('uses version-scoped paths inside the private cache directory', () => {
    ensurePrivateUpdateCacheDir(cacheDir);
    const paths = buildUpdateCachePaths({
      version: 'v0.24.0-beta.1',
      installAction: 'extract',
      cacheDir
    });

    expect(paths.versionKey).toBe('v0.24.0-beta.1');
    expect(paths.cacheDir).toBe(cacheDir);
    expect(path.basename(paths.zipPath)).toBe('napture-update-v0.24.0-beta.1.zip');
    expect(path.basename(paths.extractDir)).toBe('napture-update-v0.24.0-beta.1-files');
    expect(path.dirname(paths.readyMarkerPath)).toBe(cacheDir);
    expect(path.basename(paths.readyMarkerPath)).toBe('napture-update-v0.24.0-beta.1-files.ready.json');
  });

  test('requires a private cache directory', () => {
    expect(() => buildUpdateCachePaths({ version: '0.24.0' })).toThrow(/private update cache/i);
    expect(() => buildUpdateCachePaths({ version: '0.24.0', tempDir: rootDir })).toThrow(/private update cache/i);
  });

  test('creates the cache directory with owner-only rights', () => {
    const created = ensurePrivateUpdateCacheDir(cacheDir);

    expect(created).toBe(cacheDir);
    expect(fs.statSync(cacheDir).isDirectory()).toBe(true);
    if (posix) expect(fs.statSync(cacheDir).mode & 0o777).toBe(CACHE_DIR_MODE);
  });

  test('rejects a cache directory that is a symlink', () => {
    const realDir = path.join(rootDir, 'real-cache');
    fs.mkdirSync(realDir, { recursive: true });
    if (!makeLink(realDir, cacheDir)) return;

    expect(() => ensurePrivateUpdateCacheDir(cacheDir)).toThrow(/private directory/i);
  });

  test('checks file ownership against the current user', () => {
    if (typeof process.geteuid !== 'function') return;
    const uid = process.geteuid();

    expect(isOwnedByCurrentUser({ uid })).toBe(true);
    expect(isOwnedByCurrentUser({ uid: uid + 1 })).toBe(false);
    expect(isOwnedByCurrentUser(null)).toBe(false);
  });

  test('keeps installer package names inside the cache directory', () => {
    ensurePrivateUpdateCacheDir(cacheDir);
    const paths = buildUpdateCachePaths({
      version: '0.24.0',
      installAction: 'rpm',
      installerName: '../../napture update (1).rpm',
      cacheDir
    });

    expect(paths.action).toBe('rpm');
    expect(path.dirname(paths.filePath)).toBe(cacheDir);
    expect(path.basename(paths.filePath)).toBe('napture-update-0.24.0-napture_update_1_.rpm');
    expect(updateVersionKey('0.24.0 / bad')).toBe('0.24.0___bad');
  });

  test('keys the cache by version, action and download URL', () => {
    const base = { version: '0.24.0', install_action: 'extract', download_url: 'https://example.test/a.zip' };
    expect(updateDownloadKey(base)).toBe('0.24.0|extract|https://example.test/a.zip');
    expect(updateDownloadKey({ ...base, version: '0.25.0' })).not.toBe(updateDownloadKey(base));
    expect(updateDownloadKey({ ...base, install_action: 'rpm' })).not.toBe(updateDownloadKey(base));
    expect(updateDownloadKey({ ...base, download_url: 'https://example.test/b.zip' })).not.toBe(updateDownloadKey(base));
  });

  test('only treats a package as ready after it was verified and marked', () => {
    ensurePrivateUpdateCacheDir(cacheDir);
    const info = {
      version: '0.24.0',
      install_action: 'rpm',
      installer_name: 'napture-0.24.0-x64-linux.rpm',
      download_url: 'https://example.test/napture.rpm'
    };
    const key = updateDownloadKey(info);
    const paths = buildUpdateCachePaths({
      version: info.version,
      installAction: info.install_action,
      installerName: info.installer_name,
      cacheDir
    });
    fs.writeFileSync(paths.filePath, Buffer.from('12345'));

    expect(isUpdateCacheReady(paths, key, 5)).toBe(false);
    expect(writeUpdateReadyMarker(paths, info, key)).toBe(true);
    expect(isUpdateCacheReady(paths, key, 5)).toBe(true);
    expect(isUpdateCacheReady(paths, 'another-release', 5)).toBe(false);
    expect(isUpdateCacheReady(paths, key, 6)).toBe(false);

    expect(removeUpdateReadyMarker(paths)).toBe(true);
    expect(isUpdateCacheReady(paths, key, 5)).toBe(false);
  });

  test('treats an extracted update directory as ready only with its marker and zip', () => {
    ensurePrivateUpdateCacheDir(cacheDir);
    const info = {
      version: '0.24.0',
      install_action: 'extract',
      download_url: 'https://example.test/napture-update.zip'
    };
    const key = updateDownloadKey(info);
    const paths = buildUpdateCachePaths({
      version: info.version,
      installAction: info.install_action,
      cacheDir
    });
    fs.mkdirSync(path.join(paths.extractDir, 'napture'), { recursive: true });
    fs.writeFileSync(path.join(paths.extractDir, 'napture', 'main.js'), 'updated');
    fs.writeFileSync(paths.zipPath, Buffer.from('zip bytes'));

    expect(isUpdateCacheReady(paths, key)).toBe(false);
    expect(writeUpdateReadyMarker(paths, info, key)).toBe(true);
    expect(isUpdateCacheReady(paths, key)).toBe(true);

    fs.rmSync(paths.extractDir, { recursive: true, force: true });
    expect(isUpdateCacheReady(paths, key)).toBe(false);
  });

  test('rejects a cached package or marker that is a symlink', () => {
    ensurePrivateUpdateCacheDir(cacheDir);
    const info = {
      version: '0.24.0',
      install_action: 'rpm',
      installer_name: 'napture-0.24.0-x64-linux.rpm',
      download_url: 'https://example.test/napture.rpm'
    };
    const key = updateDownloadKey(info);
    const paths = buildUpdateCachePaths({
      version: info.version,
      installAction: info.install_action,
      installerName: info.installer_name,
      cacheDir
    });
    const decoy = path.join(rootDir, 'decoy.rpm');
    fs.writeFileSync(decoy, Buffer.from('12345'));
    if (!makeLink(decoy, paths.filePath)) return;
    expect(writeUpdateReadyMarker(paths, info, key)).toBe(true);
    expect(lstatOwned(paths.filePath)).toBeNull();
    expect(isSafeRegularFile(paths.filePath, 5)).toBe(false);
    expect(isUpdateCacheReady(paths, key, 5)).toBe(false);

    fs.unlinkSync(paths.filePath);
    fs.writeFileSync(paths.filePath, Buffer.from('12345'));
    removeUpdateReadyMarker(paths);
    const markerTarget = path.join(rootDir, 'marker.json');
    fs.writeFileSync(markerTarget, JSON.stringify({ key }));
    if (!makeLink(markerTarget, paths.readyMarkerPath)) return;
    expect(readUpdateReadyMarker(paths, key)).toBe(false);
    expect(isUpdateCacheReady(paths, key, 5)).toBe(false);
  });

  test('writes the marker without following an existing symlink', () => {
    ensurePrivateUpdateCacheDir(cacheDir);
    const info = {
      version: '0.24.0',
      install_action: 'rpm',
      installer_name: 'napture-0.24.0-x64-linux.rpm',
      download_url: 'https://example.test/napture.rpm'
    };
    const key = updateDownloadKey(info);
    const paths = buildUpdateCachePaths({
      version: info.version,
      installAction: info.install_action,
      installerName: info.installer_name,
      cacheDir
    });
    const victim = path.join(rootDir, 'victim.json');
    fs.writeFileSync(victim, 'original');
    if (!makeLink(victim, paths.readyMarkerPath)) return;

    expect(writeUpdateReadyMarker(paths, info, key)).toBe(true);
    expect(fs.readFileSync(victim, 'utf8')).toBe('original');
    expect(fs.lstatSync(paths.readyMarkerPath).isFile()).toBe(true);
  });

  test('opens files for writing without following symlinks', () => {
    ensurePrivateUpdateCacheDir(cacheDir);
    const target = path.join(cacheDir, 'target.bin');
    fs.writeFileSync(target, 'original');
    const link = path.join(cacheDir, 'link.bin');
    if (!makeLink(target, link)) return;

    expect(() => openUpdateFileForWrite(link)).toThrow(/unsafe update path/i);
    expect(fs.readFileSync(target, 'utf8')).toBe('original');
  });

  test('reads only regular files owned by the current user', () => {
    ensurePrivateUpdateCacheDir(cacheDir);
    const file = path.join(cacheDir, 'data.bin');
    fs.writeFileSync(file, 'hello');
    if (!makeLink(file, path.join(cacheDir, 'link.bin'))) return;

    expect(readSafeUpdateFile(file).toString('utf8')).toBe('hello');
    expect(readSafeUpdateFile(path.join(cacheDir, 'link.bin'))).toBeNull();
  });

  test('re-checks the signed package before using a cached file', async () => {
    ensurePrivateUpdateCacheDir(cacheDir);
    const info = {
      version: '0.24.0',
      install_action: 'rpm',
      installer_name: 'napture-0.24.0-x64-linux.rpm',
      download_url: 'https://example.test/napture.rpm'
    };
    const key = updateDownloadKey(info);
    const paths = buildUpdateCachePaths({
      version: info.version,
      installAction: info.install_action,
      installerName: info.installer_name,
      cacheDir
    });
    fs.writeFileSync(paths.filePath, Buffer.from('12345'));
    writeUpdateReadyMarker(paths, info, key);

    const checkedPaths = [];
    const good = await verifyCachedUpdate(paths, key, 5, async (filePath) => {
      checkedPaths.push(filePath);
      return { ok: true };
    });
    expect(good).toBe(true);
    expect(checkedPaths).toEqual([paths.filePath]);

    const bad = await verifyCachedUpdate(paths, key, 5, async () => ({ ok: false }));
    expect(bad).toBe(false);
    expect(isUpdateCacheReady(paths, key, 5)).toBe(false);
    expect(fs.existsSync(paths.filePath)).toBe(false);
  });
});
