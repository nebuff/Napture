// Site-derived popup palette.
//
// Napture already tints the chrome from the tone a page reports. Popup menus
// are part of that chrome, so they use the same tone instead of a fixed dark
// glass colour. Everything here is pure: the main process, the renderer and the
// tests all derive the exact same values from the same page colour.
//
// The output is a flat map of CSS custom properties (`--nb-popup-*`) that a
// renderer can apply to its root element. When a page reports no usable tone,
// callers leave the design system defaults in place.

const POPUP_TOKENS = [
  '--nb-popup-bg',
  '--nb-popup-glass',
  '--nb-popup-border',
  '--nb-popup-hover',
  '--nb-popup-active',
  '--nb-popup-divider',
  '--nb-popup-text',
  '--nb-popup-text-muted',
  '--nb-popup-icon',
  '--nb-popup-accent'
];

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB_RE = /^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/i;

function clampChannel(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

/**
 * Parse the colour formats Electron and page metadata hand us: `#rgb`, `#rrggbb`
 * and `rgb()/rgba()`. Anything else is treated as "no tone".
 */
function parseColor(value) {
  if (!value || typeof value !== 'string') return null;
  const input = value.trim();
  const hex = HEX_RE.exec(input);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3) {
      digits = digits.split('').map((char) => char + char).join('');
    }
    return {
      r: parseInt(digits.slice(0, 2), 16),
      g: parseInt(digits.slice(2, 4), 16),
      b: parseInt(digits.slice(4, 6), 16)
    };
  }
  const rgb = RGB_RE.exec(input);
  if (rgb) {
    return {
      r: clampChannel(Number(rgb[1])),
      g: clampChannel(Number(rgb[2])),
      b: clampChannel(Number(rgb[3]))
    };
  }
  return null;
}

function rgbToHsl(r, g, b) {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  let hue = 0;
  let saturation = 0;

  if (max !== min) {
    const delta = max - min;
    saturation = lightness > 0.5
      ? delta / (2 - max - min)
      : delta / (max + min);
    if (max === red) hue = ((green - blue) / delta + (green < blue ? 6 : 0)) / 6;
    else if (max === green) hue = ((blue - red) / delta + 2) / 6;
    else hue = ((red - green) / delta + 4) / 6;
  }

  return { h: hue * 360, s: saturation * 100, l: lightness * 100 };
}

function luminance(rgb) {
  return 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
}

/**
 * Build the popup palette for a page tone.
 *
 * @param {string|null} color
 * @returns {{ isLight: boolean, hue: number, saturation: number, lightness: number, tokens: Object<string, string> } | null}
 */
function buildSitePalette(color) {
  const rgb = parseColor(color);
  if (!rgb) return null;

  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
  const hue = Math.round(hsl.h);
  const saturation = Math.round(hsl.s);
  const lightness = Math.round(hsl.l);
  const isLight = lightness >= 55 || luminance(rgb) > 140;

  const surfaceS = Math.min(saturation, 30);
  const hoverS = Math.min(saturation, 32);
  const borderS = Math.min(saturation, 40);
  const textS = Math.min(saturation, 18);
  const iconS = Math.min(saturation, 24);

  const tokens = isLight
    ? {
      '--nb-popup-bg': `hsl(${hue}, ${surfaceS}%, 96%)`,
      '--nb-popup-glass': `hsla(${hue}, ${surfaceS}%, 96%, 0.88)`,
      '--nb-popup-border': `hsla(${hue}, ${borderS}%, 28%, 0.18)`,
      '--nb-popup-hover': `hsl(${hue}, ${hoverS}%, 89%)`,
      '--nb-popup-active': `hsl(${hue}, ${hoverS}%, 84%)`,
      '--nb-popup-divider': `hsla(${hue}, ${borderS}%, 28%, 0.14)`,
      '--nb-popup-text': `hsl(${hue}, ${Math.min(saturation, 25)}%, 12%)`,
      '--nb-popup-text-muted': `hsl(${hue}, ${textS}%, 42%)`,
      '--nb-popup-icon': `hsl(${hue}, ${Math.min(saturation, 20)}%, 40%)`,
      '--nb-popup-accent': `hsl(${hue}, ${Math.max(55, saturation)}%, 34%)`
    }
    : {
      '--nb-popup-bg': `hsl(${hue}, ${surfaceS}%, 13%)`,
      '--nb-popup-glass': `hsla(${hue}, ${surfaceS}%, 13%, 0.82)`,
      '--nb-popup-border': `hsla(${hue}, ${borderS}%, 70%, 0.18)`,
      '--nb-popup-hover': `hsl(${hue}, ${hoverS}%, 21%)`,
      '--nb-popup-active': `hsl(${hue}, ${hoverS}%, 26%)`,
      '--nb-popup-divider': `hsla(${hue}, ${borderS}%, 70%, 0.14)`,
      '--nb-popup-text': `hsl(${hue}, ${Math.min(saturation, 16)}%, 96%)`,
      '--nb-popup-text-muted': `hsl(${hue}, ${textS}%, 64%)`,
      '--nb-popup-icon': `hsl(${hue}, ${iconS}%, 70%)`,
      '--nb-popup-accent': `hsl(${hue}, ${Math.max(60, saturation)}%, 72%)`
    };

  return { isLight, hue, saturation, lightness, tokens };
}

/** Write a palette onto an element's inline custom properties. */
function applySitePalette(element, palette) {
  if (!element || !element.style || !palette || !palette.tokens) return null;
  Object.keys(palette.tokens).forEach((name) => {
    element.style.setProperty(name, palette.tokens[name]);
  });
  return palette;
}

/** Remove inline popup tokens so the design system defaults take over again. */
function clearSitePalette(element) {
  if (!element || !element.style) return;
  POPUP_TOKENS.forEach((name) => element.style.removeProperty(name));
}

const sitePaletteApi = {
  POPUP_TOKENS,
  parseColor,
  rgbToHsl,
  buildSitePalette,
  applySitePalette,
  clearSitePalette
};

// This file is both a CommonJS module (main process, tests) and a plain browser
// script (chrome renderer, omnibar overlay). Assign to window when there is no
// module object so the renderer never trips over `module is not defined`.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = sitePaletteApi;
}

if (typeof window !== 'undefined') {
  window.NaptureSitePalette = sitePaletteApi;
}
