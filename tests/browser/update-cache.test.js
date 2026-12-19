const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  updateVersionKey,
  buildUpdateCachePaths,
  updateDownloadKey,
  writeUpdateReadyMarker,
  removeUpdateReadyMarker,
  isUpdateCacheReady
} = require('../../napture/update-cache');

describe('background update cache', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-update-cache-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('uses version-scoped paths for zip updates and their extracted files', () => {
    const paths = buildUpdateCachePaths({
      version: 'v0.24.0-beta.1',
      installAction: 'extract',
      tempDir
    });

    expect(paths.versionKey).toBe('v0.24.0-beta.1');
    expect(path.basename(paths.zipPath)).toBe('napture-update-v0.24.0-beta.1.zip');
    expect(path.basename(paths.extractDir)).toBe('napture-update-v0.24.0-beta.1-files');
    expect(path.dirname(paths.readyMarkerPath)).toBe(tempDir);
    expect(path.basename(paths.readyMarkerPath)).toBe('napture-update-v0.24.0-beta.1-files.ready.json');
  });

  test('keeps installer package names inside the temp directory', () => {
    const paths = buildUpdateCachePaths({
      version: '0.24.0',
      installAction: 'rpm',
      installerName: '../../napture update (1).rpm',
      tempDir
    });

    expect(paths.action).toBe('rpm');
    expect(path.dirname(paths.filePath)).toBe(tempDir);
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
      tempDir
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

  test('treats an extracted update directory as ready only with its marker', () => {
    const info = {
      version: '0.24.0',
      install_action: 'extract',
      download_url: 'https://example.test/napture-update.zip'
    };
    const key = updateDownloadKey(info);
    const paths = buildUpdateCachePaths({
      version: info.version,
      installAction: info.install_action,
      tempDir
    });
    fs.mkdirSync(path.join(paths.extractDir, 'napture'), { recursive: true });
    fs.writeFileSync(path.join(paths.extractDir, 'napture', 'main.js'), 'updated');

    expect(isUpdateCacheReady(paths, key)).toBe(false);
    expect(writeUpdateReadyMarker(paths, info, key)).toBe(true);
    expect(isUpdateCacheReady(paths, key)).toBe(true);

    fs.rmSync(paths.extractDir, { recursive: true, force: true });
    expect(isUpdateCacheReady(paths, key)).toBe(false);
  });
});
