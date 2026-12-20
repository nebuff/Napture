const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

describe('update cancellation', () => {
  const main = read('napture/main.js') + read('napture/main/updater.js');

  function slice(startMarker, endMarker) {
    const start = main.indexOf(startMarker);
    expect(start).toBeGreaterThan(-1);
    const end = main.indexOf(endMarker, start);
    expect(end).toBeGreaterThan(start);
    return main.slice(start, end);
  }

  test('the main process exposes a cancel channel that refuses to interrupt an install', () => {
    const handler = slice("ipcMain.handle('cancel-update'", '// Manual updates');

    expect(handler).toContain('updateApplyStarted');
    expect(handler).toContain('cancelActiveUpdateDownload');
    expect(handler).toContain("reason: 'install-started'");
    expect(handler).toContain('updateCancelRequested = true');
  });

  test('auto-install downloads abort and keep the partial package for resume', () => {
    const body = slice("ipcMain.handle('install-update'", '// Manual updates');

    expect(body).toContain('new AbortController()');
    expect(body).toContain('resume: true');
    expect(body).toContain('signal: controller.signal');
    expect(body).toContain("send('update-download-cancelled')");
    expect(body).toContain('resolve({ cancelled: true })');
    // Both the package path and the legacy zip path use the resumable
    // downloader; a cancelled partial must not be deleted.
    expect(body).toContain('downloadUpdateToFile(url, zipPath');
    expect(body).not.toContain('downloadWithRedirects');
    // A cancelled update keeps its partial; an unverified file is removed.
    expect(body).toContain('verifyDownloadedUpdate(');
  });

  test('partial downloads are scoped to the release version', () => {
    const body = slice("ipcMain.handle('install-update'", '// Manual updates');
    const cache = read('napture/update-cache.js');

    expect(body).toContain('updateCachePathsFor(latestUpdateInfo)');
    expect(cache).toContain("napture-update-${versionKey}");
    expect(cache).toContain("napture-update-${versionKey}.zip");
  });

  test('preload exposes the cancel call and the cancelled event', () => {
    const preload = read('napture/preload.js');

    expect(preload).toContain("cancelUpdate: () => ipcRenderer.invoke('cancel-update')");
    expect(preload).toContain("ipcRenderer.on('update-download-cancelled'");
  });

  test('the popup has a cancel control and hides it once installation starts', () => {
    const popup = read('napture/updater-ui.html') + read('napture/pages/updater-page.js');

    expect(popup).toContain('id="cancel-btn"');
    expect(popup).toContain('cancelUpdate()');
    expect(popup).toContain('onUpdateDownloadCancelled');
    expect(popup).toContain('if (cancelBtn) cancelBtn.hidden = true;');
  });

  test('both update cards reset when the install is cancelled', () => {
    const settings = read('napture/settings-ui.js') + read('napture/pages/settings-page.js');
    const renderer = read('napture/renderer/renderer.js');

    expect(settings).toContain('result.cancelled');
    expect(settings).toContain('Update cancelled. Nothing was changed.');
    expect(renderer).toContain('result.cancelled');
    expect(renderer).toContain("updateRestartBtn.textContent = t('install_and_update')");
  });

  test('cancelling never clears bookmarks, history or settings', () => {
    const body = slice("ipcMain.handle('install-update'", '// Manual updates');

    expect(body).not.toMatch(/resetAllData|clearAllBookmarks|clearAllHistory|DELETE FROM/i);
  });
});
