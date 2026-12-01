// Favicon contrast for the page-tinted chrome.
//
// Napture tints the chrome with the tone a page reports. A light favicon on a
// light tint washes out, so those icons are drawn on a dark plate. The chrome
// renderer cannot read pixels from a cross-origin image (the canvas would be
// tainted), so the main process relays the favicon bytes as a data URL and the
// renderer measures those in a canvas.
//
// Everything here is pure so the main process, the renderer and the tests agree
// on what counts as "light". The DOM half (loading and sampling) lives in
// createFaviconContrastController, which takes the image loader as an argument.

const PLATE_CLASS = 'is-light-favicon';

// Alpha values below this belong to the transparent padding around the glyph.
const MIN_ALPHA = 32;
// Icons are often a small glyph on transparent padding, so only a canvas that
// is almost entirely transparent counts as "no measurable favicon".
const MIN_COVERAGE = 0.02;
// Perceived luminance (0..1) above which an icon cannot be seen on a light tint.
const LIGHT_LUMINANCE = 0.7;

// Favicons are tiny; anything larger is not an icon and should not be fetched.
const FAVICON_IMAGE_MAX_BYTES = 512 * 1024;
const FALLBACK_IMAGE_MIME = 'image/png';
const FAVICON_CACHE_LIMIT = 300;
const FAVICON_SAMPLE_SIZE = 32;

function isAnalyzableFaviconUrl(value) {
  if (!value || typeof value !== 'string') return false;
  if (/^data:image\//i.test(value)) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (e) {
    return false;
  }
}

function normalizeImageMime(value) {
  const mime = String(value || '').split(';')[0].trim().toLowerCase();
  return /^image\/[a-z0-9.+-]+$/.test(mime) ? mime : FALLBACK_IMAGE_MIME;
}

// Wraps already-encoded favicon bytes for the renderer; a data URL does not
// taint the canvas, so its pixels stay readable.
function buildFaviconDataUrl(base64, contentType) {
  if (!base64 || typeof base64 !== 'string') return null;
  return `data:${normalizeImageMime(contentType)};base64,${base64}`;
}

/**
 * Measure a favicon's RGBA pixels.
 *
 * Transparent padding is skipped, and the remaining pixels are averaged by
 * alpha so anti-aliased edges do not wash out a solid logo.
 *
 * @param {Uint8ClampedArray|Buffer|number[]} data RGBA values, 4 per pixel.
 * @param {number} width
 * @param {number} height
 * @returns {{ isLight: boolean, luminance: number, coverage: number } | null}
 */
function analyzeFavicon(data, width, height) {
  const pixels = Math.max(0, Math.floor(width) * Math.floor(height));
  if (!data || !pixels || data.length < pixels * 4) return null;

  let visiblePixels = 0;
  let weight = 0;
  let weightedLuminance = 0;

  for (let i = 0; i < pixels * 4; i += 4) {
    const alpha = data[i + 3];
    if (alpha < MIN_ALPHA) continue;
    const alphaRatio = alpha / 255;
    visiblePixels += 1;
    weight += alphaRatio;
    weightedLuminance += alphaRatio * (
      0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
    ) / 255;
  }

  const coverage = visiblePixels / pixels;
  if (!weight || coverage < MIN_COVERAGE) {
    return { isLight: false, luminance: 0, coverage };
  }

  const luminance = weightedLuminance / weight;
  return { isLight: luminance >= LIGHT_LUMINANCE, luminance, coverage };
}

// Samples a data-URL favicon in a canvas. Unreadable images (undecodable or
// tainted) resolve to null, which leaves the icon's appearance untouched.
function sampleFaviconImage(dataUrl, sampleSize) {
  return new Promise((resolve) => {
    if (!dataUrl || typeof document === 'undefined') return resolve(null);
    let image;
    try {
      image = new Image();
    } catch (e) {
      return resolve(null);
    }

    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = sampleSize;
        canvas.height = sampleSize;
        const context = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
        if (!context) return resolve(null);
        context.clearRect(0, 0, sampleSize, sampleSize);
        context.drawImage(image, 0, 0, sampleSize, sampleSize);
        const pixels = context.getImageData(0, 0, sampleSize, sampleSize).data;
        resolve(analyzeFavicon(pixels, sampleSize, sampleSize));
      } catch (e) {
        resolve(null);
      }
    };
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
}

/**
 * Applies the contrast decision to favicon containers.
 *
 * Each URL is measured once and remembered. The plate class is only painted
 * while the chrome carries `has-light-theme` (see userChrome.css), so favicons
 * on dark tints, and dark favicons on light tints, keep the current look.
 *
 * @param {{ loadImage?: (url: string) => Promise<string|null>, sampleSize?: number }} [options]
 */
function createFaviconContrastController(options) {
  const loadImage = options && typeof options.loadImage === 'function' ? options.loadImage : null;
  const sampleSize = (options && options.sampleSize) || FAVICON_SAMPLE_SIZE;
  const cacheLimit = (options && options.cacheLimit) || FAVICON_CACHE_LIMIT;
  const measured = new Map(); // url -> boolean
  const pending = new Map(); // url -> Set<Element>

  function remember(url, isLight) {
    if (measured.size >= cacheLimit) {
      const oldest = measured.keys().next().value;
      if (oldest !== undefined) measured.delete(oldest);
    }
    measured.set(url, isLight);
  }

  function measure(url) {
    return Promise.resolve()
      .then(() => (loadImage ? loadImage(url) : null))
      .then((dataUrl) => sampleFaviconImage(dataUrl, sampleSize))
      .catch(() => null);
  }

  function apply(container, url) {
    if (!container || !container.classList) return;

    if (!url) {
      container.classList.remove(PLATE_CLASS);
      return;
    }

    if (measured.has(url)) {
      container.classList.toggle(PLATE_CLASS, measured.get(url));
      return;
    }

    if (!loadImage) return;

    const waiting = pending.get(url);
    if (waiting) {
      waiting.add(container);
      return;
    }

    // One measurement per URL, however many surfaces render the same favicon.
    const containers = new Set([container]);
    pending.set(url, containers);
    measure(url).then((result) => {
      const isLight = !!(result && result.isLight);
      pending.delete(url);
      remember(url, isLight);
      containers.forEach((element) => {
        if (element && element.classList) element.classList.toggle(PLATE_CLASS, isLight);
      });
      containers.clear();
    });
  }

  return {
    apply,
    measure,
    clear() {
      measured.clear();
      pending.clear();
    }
  };
}

const faviconContrastApi = {
  PLATE_CLASS,
  MIN_ALPHA,
  MIN_COVERAGE,
  LIGHT_LUMINANCE,
  FAVICON_IMAGE_MAX_BYTES,
  FALLBACK_IMAGE_MIME,
  FAVICON_SAMPLE_SIZE,
  isAnalyzableFaviconUrl,
  normalizeImageMime,
  buildFaviconDataUrl,
  analyzeFavicon,
  createFaviconContrastController
};

// This file is both a CommonJS module (main process, tests) and a plain browser
// script (chrome renderer), like site-palette.js.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = faviconContrastApi;
}

if (typeof window !== 'undefined') {
  window.NaptureFaviconContrast = faviconContrastApi;
}
