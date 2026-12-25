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
const HSL_RE = /^hsla?\(\s*([+-]?[0-9.]+)(?:deg)?[,\s]+([0-9.]+)%[,\s]+([0-9.]+)%(?:\s*[,/]\s*[0-9.]+%?)?\s*\)$/i;

// Force Dark Mode paints light pages with this background and filter. The
// dynamic background uses the same treatment so a bright page tone turns into
// a matching dark tone instead of clashing with the inverted page.
const FORCE_DARK_BACKGROUND = '#ffffff';
const FORCE_DARK_TREATMENT = 'invert(1) hue-rotate(180deg)';

function clampChannel(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function hslToRgb(h, s, l) {
  const hue = (((h % 360) + 360) % 360) / 360;
  const saturation = Math.max(0, Math.min(100, s)) / 100;
  const lightness = Math.max(0, Math.min(100, l)) / 100;
  if (saturation === 0) {
    const channel = clampChannel(lightness * 255);
    return { r: channel, g: channel, b: channel };
  }
  const q = lightness < 0.5
    ? lightness * (1 + saturation)
    : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;
  const channel = (t) => {
    let value = t;
    if (value < 0) value += 1;
    if (value > 1) value -= 1;
    if (value < 1 / 6) return p + (q - p) * 6 * value;
    if (value < 1 / 2) return q;
    if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
    return p;
  };
  return {
    r: clampChannel(channel(hue + 1 / 3) * 255),
    g: clampChannel(channel(hue) * 255),
    b: clampChannel(channel(hue - 1 / 3) * 255)
  };
}

/**
 * Parse the colour formats Electron and page metadata hand us: `#rgb`, `#rrggbb`,
 * `rgb()/rgba()` and `hsl()/hsla()`. Anything else is treated as "no tone".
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
  const hsl = HSL_RE.exec(input);
  if (hsl) {
    const h = Number(hsl[1]);
    const s = Number(hsl[2]);
    const l = Number(hsl[3]);
    if (Number.isFinite(h) && Number.isFinite(s) && Number.isFinite(l)) {
      return hslToRgb(h, s, l);
    }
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

function isLightRgb(rgb) {
  if (!rgb) return false;
  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
  return Math.round(hsl.l) >= 55 || luminance(rgb) > 140;
}

function rgbToHex(rgb) {
  if (!rgb) return null;
  const hex = (value) => clampChannel(value).toString(16).padStart(2, '0');
  return `#${hex(rgb.r)}${hex(rgb.g)}${hex(rgb.b)}`;
}

/**
 * Resolve the effective Force Dark Mode state. The Settings toggle stores a
 * boolean; `'system'` (and `'auto'`) follow the OS colour scheme when callers
 * know it.
 */
function resolveForceDarkEnabled(setting, systemDark) {
  if (setting === true) return true;
  if (typeof setting === 'number') return setting === 1;
  if (typeof setting === 'string') {
    const value = setting.trim().toLowerCase();
    if (value === 'true' || value === 'on' || value === '1' || value === 'enabled') return true;
    if (value === 'system' || value === 'auto') return systemDark === true || systemDark === 'dark';
  }
  return false;
}

/**
 * Apply the Force Dark Mode CSS filter (`invert(1) hue-rotate(180deg)`) to a
 * colour and return the resulting `#rrggbb` value.
 */
function applyForceDarkTreatment(color) {
  const rgb = parseColor(color);
  if (!rgb) return null;
  const r = 255 - rgb.r;
  const g = 255 - rgb.g;
  const b = 255 - rgb.b;
  // CSS hue-rotate(180deg) matrix.
  return rgbToHex({
    r: -0.574 * r + 1.430 * g + 0.144 * b,
    g: 0.426 * r + 0.430 * g + 0.144 * b,
    b: 0.426 * r + 1.430 * g - 0.856 * b
  });
}

/**
 * The single dynamic-background rule shared by the chrome, popups, system pages
 * and overlays. Force Dark Mode only changes light tones: light pages are
 * inverted by the force-dark filter, so their bright dynamic tone is replaced
 * by the filtered tone. Dark tones and Force Dark Mode off stay untouched.
 */
function resolveDynamicBackgroundColor(color, forceDarkOption) {
  if (typeof color !== 'string' || !color.trim()) return color;
  let enabled = false;
  if (forceDarkOption && typeof forceDarkOption === 'object') {
    const setting = forceDarkOption.forceDarkMode !== undefined
      ? forceDarkOption.forceDarkMode
      : (forceDarkOption.forceDark !== undefined ? forceDarkOption.forceDark : forceDarkOption.enabled);
    const systemDark = forceDarkOption.systemDark !== undefined
      ? forceDarkOption.systemDark
      : forceDarkOption.systemDarkMode;
    enabled = resolveForceDarkEnabled(setting, systemDark);
  } else {
    enabled = resolveForceDarkEnabled(forceDarkOption, false);
  }
  if (!enabled) return color;
  const rgb = parseColor(color);
  if (!rgb || !isLightRgb(rgb)) return color;
  return applyForceDarkTreatment(color) || color;
}

/**
 * Build the popup palette for a page tone.
 *
 * @param {string|null} color
 * @param {boolean|string|object} [forceDarkOption] Force Dark Mode state to
 *   apply before building the palette.
 * @returns {{ isLight: boolean, hue: number, saturation: number, lightness: number, tokens: Object<string, string> } | null}
 */
function buildSitePalette(color, forceDarkOption) {
  const effectiveColor = forceDarkOption
    ? resolveDynamicBackgroundColor(color, forceDarkOption)
    : color;
  const rgb = parseColor(effectiveColor);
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
  FORCE_DARK_BACKGROUND,
  FORCE_DARK_TREATMENT,
  parseColor,
  rgbToHsl,
  rgbToHex,
  isLightColor: (color) => isLightRgb(parseColor(color)),
  resolveForceDarkEnabled,
  applyForceDarkTreatment,
  resolveDynamicBackgroundColor,
  getDynamicBackgroundColor: resolveDynamicBackgroundColor,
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
