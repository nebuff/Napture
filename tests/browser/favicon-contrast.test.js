/**
 * @jest-environment jsdom
 *
 * Issue #22: a light favicon on a light, page-tinted chrome surface must stay
 * visible. Covers the pixel measurement, the dark-plate controller, the CSS
 * gate that keeps dark tints untouched, and the wiring through the chrome.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {
  PLATE_CLASS,
  LIGHT_LUMINANCE,
  analyzeFavicon,
  isAnalyzableFaviconUrl,
  normalizeImageMime,
  buildFaviconDataUrl,
  createFaviconContrastController
} = require('../../napture/favicon-contrast');

const REPO_ROOT = path.join(__dirname, '..', '..');
const read = (...parts) => fs.readFileSync(path.join(REPO_ROOT, ...parts), 'utf8');

function solidPixels(width, height, [r, g, b, a = 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return data;
}

// A white glyph in the middle of transparent padding, like most favicons.
function glyphOnTransparent(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  const start = Math.floor(width / 4);
  const end = Math.ceil((width * 3) / 4);
  for (let y = start; y < end; y += 1) {
    for (let x = start; x < end; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = 255;
    }
  }
  return data;
}

function stubImageAndCanvas(pixels) {
  const originalImage = window.Image;
  const originalGetContext = window.HTMLCanvasElement.prototype.getContext;

  window.Image = class FakeImage {
    set src(value) {
      this._src = value;
      if (this.onload) this.onload();
    }
    get src() {
      return this._src;
    }
  };
  window.HTMLCanvasElement.prototype.getContext = () => ({
    clearRect() {},
    drawImage() {},
    getImageData: () => ({ data: pixels })
  });

  return () => {
    window.Image = originalImage;
    window.HTMLCanvasElement.prototype.getContext = originalGetContext;
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Favicon pixel measurement', () => {
  it('treats a white or very light icon as light', () => {
    expect(analyzeFavicon(solidPixels(8, 8, [255, 255, 255]), 8, 8).isLight).toBe(true);
    expect(analyzeFavicon(solidPixels(8, 8, [232, 234, 246]), 8, 8).isLight).toBe(true);
  });

  it('leaves dark and mid-tone icons alone', () => {
    expect(analyzeFavicon(solidPixels(8, 8, [18, 19, 26]), 8, 8).isLight).toBe(false);
    expect(analyzeFavicon(solidPixels(8, 8, [31, 111, 235]), 8, 8).isLight).toBe(false);
    const grey = analyzeFavicon(solidPixels(8, 8, [136, 136, 136]), 8, 8);
    expect(grey.luminance).toBeLessThan(LIGHT_LUMINANCE);
    expect(grey.isLight).toBe(false);
  });

  it('ignores transparent padding instead of averaging it in', () => {
    const result = analyzeFavicon(glyphOnTransparent(16, 16), 16, 16);
    expect(result.coverage).toBeCloseTo(0.25, 2);
    expect(result.isLight).toBe(true);
  });

  it('does not plate a canvas with no visible pixels', () => {
    const empty = analyzeFavicon(new Uint8ClampedArray(8 * 8 * 4), 8, 8);
    expect(empty.isLight).toBe(false);
    expect(empty.coverage).toBe(0);
  });

  it('rejects buffers that do not cover the whole image', () => {
    expect(analyzeFavicon(new Uint8ClampedArray(4), 8, 8)).toBeNull();
    expect(analyzeFavicon(null, 8, 8)).toBeNull();
  });
});

describe('Favicon byte relay helpers', () => {
  it('only accepts URLs the chrome may probe', () => {
    expect(isAnalyzableFaviconUrl('https://example.com/favicon.ico')).toBe(true);
    expect(isAnalyzableFaviconUrl('http://example.com/favicon.png')).toBe(true);
    expect(isAnalyzableFaviconUrl('data:image/png;base64,AAAA')).toBe(true);
    expect(isAnalyzableFaviconUrl('data:text/html,<b>hi</b>')).toBe(false);
    expect(isAnalyzableFaviconUrl('file:///etc/passwd')).toBe(false);
    expect(isAnalyzableFaviconUrl('ftp://welcome')).toBe(false);
    expect(isAnalyzableFaviconUrl('javascript:alert(1)')).toBe(false);
    expect(isAnalyzableFaviconUrl('')).toBe(false);
    expect(isAnalyzableFaviconUrl(null)).toBe(false);
  });

  it('builds a readable data URL and falls back to a neutral image type', () => {
    expect(normalizeImageMime('image/svg+xml; charset=utf-8')).toBe('image/svg+xml');
    expect(normalizeImageMime('text/html')).toBe('image/png');
    expect(normalizeImageMime(null)).toBe('image/png');
    expect(buildFaviconDataUrl('AAAA', 'image/x-icon')).toBe('data:image/x-icon;base64,AAAA');
    expect(buildFaviconDataUrl('', 'image/png')).toBeNull();
  });

  it('parses the icon without a DOM, like the main process does', () => {
    const sandbox = { window: {}, URL };
    vm.runInNewContext(read('napture', 'favicon-contrast.js'), sandbox);
    expect(typeof sandbox.window.NaptureFaviconContrast.analyzeFavicon).toBe('function');
    expect(sandbox.window.NaptureFaviconContrast.PLATE_CLASS).toBe(PLATE_CLASS);
  });
});

describe('Favicon contrast controller', () => {
  it('marks light favicons and reuses the measurement for later renders', async () => {
    const restore = stubImageAndCanvas(solidPixels(32, 32, [255, 255, 255]));
    const loadImage = jest.fn().mockResolvedValue('data:image/png;base64,AAAA');
    const controller = createFaviconContrastController({ loadImage });

    const first = document.createElement('div');
    controller.apply(first, 'https://example.com/white.png');
    await flush();

    expect(first.classList.contains(PLATE_CLASS)).toBe(true);
    expect(loadImage).toHaveBeenCalledTimes(1);

    const second = document.createElement('div');
    controller.apply(second, 'https://example.com/white.png');
    // Cached result applies synchronously during the same render pass.
    expect(second.classList.contains(PLATE_CLASS)).toBe(true);
    expect(loadImage).toHaveBeenCalledTimes(1);

    restore();
  });

  it('never marks a dark favicon, and clears a stale mark', async () => {
    const restore = stubImageAndCanvas(solidPixels(32, 32, [18, 19, 26]));
    const loadImage = jest.fn().mockResolvedValue('data:image/png;base64,AAAA');
    const controller = createFaviconContrastController({ loadImage });

    const icon = document.createElement('div');
    icon.classList.add(PLATE_CLASS);
    controller.apply(icon, 'https://example.com/dark.png');
    await flush();

    expect(icon.classList.contains(PLATE_CLASS)).toBe(false);

    icon.classList.add(PLATE_CLASS);
    controller.apply(icon, null);
    expect(icon.classList.contains(PLATE_CLASS)).toBe(false);

    restore();
  });

  it('keeps the current appearance when the favicon cannot be read', async () => {
    const controller = createFaviconContrastController({
      loadImage: () => Promise.resolve(null)
    });
    const icon = document.createElement('div');

    controller.apply(icon, 'https://example.com/private.ico');
    await flush();

    expect(icon.classList.contains(PLATE_CLASS)).toBe(false);
  });

  it('probes a URL once even when several surfaces render it', async () => {
    const restore = stubImageAndCanvas(solidPixels(32, 32, [250, 250, 250]));
    const loadImage = jest.fn().mockResolvedValue('data:image/png;base64,AAAA');
    const controller = createFaviconContrastController({ loadImage });

    const tabIcon = document.createElement('div');
    const bookmarkIcon = document.createElement('div');
    controller.apply(tabIcon, 'https://example.com/favicon.png');
    controller.apply(bookmarkIcon, 'https://example.com/favicon.png');
    await flush();

    expect(loadImage).toHaveBeenCalledTimes(1);
    expect(tabIcon.classList.contains(PLATE_CLASS)).toBe(true);
    expect(bookmarkIcon.classList.contains(PLATE_CLASS)).toBe(true);

    restore();
  });
});

describe('Favicon contrast in the chrome', () => {
  it('paints the plate only while the dynamic background is light', () => {
    const css = [read('napture', 'newebx', 'chrome', 'userChrome.css'), read('napture', 'newebx', 'chrome', 'userContent.css')];

    css.forEach((sheet) => {
      expect(sheet).toContain(`body.has-light-theme .tab-favicon.${PLATE_CLASS}`);
      expect(sheet).toContain(`body.has-light-theme .shortcut-icon.${PLATE_CLASS}`);
      expect(sheet).toContain(`body.has-light-theme .drag-ghost-favicon.${PLATE_CLASS}`);
    });
  });

  it('renders favicon surfaces through the shared helper', () => {
    const renderer = read('napture', 'renderer', 'renderer.js');
    expect(renderer).toContain('applyFaviconContrast(iconEl, faviconUrl)');
    expect(renderer).toContain('applyFaviconContrast(iconSpan, favUrl)');
    expect(renderer).toContain('applyFaviconContrast(dragGhostFavicon, faviconUrl)');
    expect(renderer).toContain('window.applyFaviconContrast = applyFaviconContrast');

    const bookmarks = read('napture', 'renderer', 'bookmarks.js');
    expect(bookmarks).toContain('window.applyFaviconContrast(iconEl, liveFavicon)');
  });

  it('relays favicon bytes through the preload bridge', () => {
    expect(read('napture', 'main', 'ipc', 'media.js')).toContain("ipcMain.handle('load-favicon-image'");
    expect(read('napture', 'preload.js')).toContain("ipcRenderer.invoke('load-favicon-image', url)");
    expect(read('napture', 'renderer', 'index.html')).toContain('<script src="../favicon-contrast.js"></script>');
  });
});

describe('Favicon URL sanitization', () => {
  let renderer;

  beforeAll(() => {
    renderer = require('./helpers/renderer-fixture').loadRendererFixture();
  });

  it('keeps http(s) favicons and base64 inline images', () => {
    expect(renderer.getSafeFaviconUrl('https://example.com/favicon.ico')).toBe('https://example.com/favicon.ico');
    expect(renderer.getSafeFaviconUrl('http://example.com/icon.png')).toBe('http://example.com/icon.png');
    expect(renderer.getSafeFaviconUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });

  it('rejects schemes and payloads an image element must not load', () => {
    expect(renderer.getSafeFaviconUrl('javascript:alert(1)')).toBe('');
    expect(renderer.getSafeFaviconUrl('data:text/html,<b>hi</b>')).toBe('');
    expect(renderer.getSafeFaviconUrl('data:image/png,<svg onload=alert(1)>')).toBe('');
    expect(renderer.getSafeFaviconUrl('file:///etc/passwd')).toBe('');
    expect(renderer.getSafeFaviconUrl('napture://welcome')).toBe('');
    expect(renderer.getSafeFaviconUrl('')).toBe('');
    expect(renderer.getSafeFaviconUrl(null)).toBe('');
    expect(renderer.getSafeFaviconUrl(42)).toBe('');
  });

  it('strips markup metacharacters before a favicon URL is used', () => {
    const safe = renderer.getSafeFaviconUrl('https://example.com/"><img src=x onerror=alert(1)>/icon.png');

    expect(safe).not.toContain('<');
    expect(safe).not.toContain('>');
    expect(safe).not.toContain('"');
    expect(safe).not.toContain("'");
  });
});
