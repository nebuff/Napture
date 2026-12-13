// The landing page shows one download number per release, so these cases pin
// down which files count and how GitHub's publish download is removed.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const siteSource = fs.readFileSync(path.join(__dirname, '../../Site/site.js'), 'utf8');

// The page script reads window and document as it loads, so give it a document.
function loadSite() {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'https://napture.example/'
  });
  const sandbox = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    sessionStorage: dom.window.sessionStorage,
    URL: dom.window.URL,
    fetch: () => Promise.reject(new Error('No network in tests')),
    setTimeout,
    clearTimeout,
    console
  };

  vm.runInNewContext(siteSource, sandbox, { filename: 'Site/site.js' });
  return sandbox.window.NaptureSite;
}

function asset(name, downloadCount) {
  return {
    name,
    size: 1024,
    download_count: downloadCount,
    browser_download_url: `https://github.com/nebuff/Napture/releases/download/v0.27.0/${name}`,
    digest: 'sha256:0123456789abcdef'
  };
}

describe('site release download count', () => {
  let Site;

  beforeAll(() => {
    Site = loadSite();
  });

  it('counts package files, drops other files and removes one download per file', () => {
    const release = {
      tag_name: 'v0.27.0',
      assets: [
        asset('napture-0.27.0-x64-windows.exe', 3),
        asset('napture-0.27.0-x64-macos.dmg', 1),
        asset('napture-0.27.0-x64-windows.exe.sig', 5),
        asset('latest-mac.yml', 1)
      ]
    };

    expect(Site.releaseAssets(release)).toHaveLength(2);
    expect(Site.releaseDownloads(release)).toBe(2);
  });

  it('counts zero when every file has a single publish download', () => {
    const release = {
      tag_name: 'v0.27.0',
      assets: [
        asset('napture-0.27.0-x64-windows.exe', 1),
        asset('napture-0.27.0-arm64-linux.AppImage', 1)
      ]
    };

    expect(Site.releaseDownloads(release)).toBe(0);
  });

  it('never goes below zero for a file with no downloads', () => {
    const release = {
      tag_name: 'v0.27.0',
      assets: [
        asset('napture-0.27.0-x64-windows.exe', 0),
        asset('napture-0.27.0-x64-macos.dmg', 2)
      ]
    };

    expect(Site.releaseDownloads(release)).toBe(1);
  });

  it('handles a release with no usable assets', () => {
    expect(Site.releaseDownloads({ assets: [asset('latest.yml', 4)] })).toBe(0);
    expect(Site.releaseDownloads(null)).toBe(0);
  });
});
