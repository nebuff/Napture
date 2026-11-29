const fs = require('fs');
const path = require('path');

const mainCpp = fs.readFileSync(
  path.resolve(__dirname, '../../napture/src/native/main.cpp'),
  'utf8'
);
const browserCpp = fs.readFileSync(
  path.resolve(__dirname, '../../napture/src/native/browser_window.cpp'),
  'utf8'
);
const browserH = fs.readFileSync(
  path.resolve(__dirname, '../../napture/src/native/browser_window.h'),
  'utf8'
);

describe('native downloads and content menus', () => {
  test('implements the CEF download handler', () => {
    expect(browserH).toContain('public CefDownloadHandler');
    expect(browserH).toContain('GetDownloadHandler()');
    expect(browserCpp).toContain('OnBeforeDownload');
    expect(browserCpp).toContain('OnDownloadUpdated');
    expect(browserCpp).toContain('SaveStoredDownloads');
  });

  test('exposes download history through naptureAPI', () => {
    for (const method of [
      'getRecentDownloads',
      'getDownloadsHistory',
      'clearDownloadsHistory',
      'deleteDownloadItem',
      'cancelDownload',
      'pauseDownload',
      'resumeDownload'
    ]) {
      expect(mainCpp).toContain(`"${method}"`);
    }
  });

  test('adds a native content context menu for tab pages', () => {
    expect(browserCpp).toContain('OnBeforeContextMenu');
    expect(browserCpp).toContain('OnContextMenuCommand');
  });

  test('clears cookies and the HTTP cache in the browser process', () => {
    expect(browserCpp).toContain('CefCookieManager::GetGlobalManager');
    expect(browserCpp).toContain('ClearHttpCache');
  });
});
