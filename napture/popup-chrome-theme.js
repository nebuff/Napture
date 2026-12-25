// Shared helpers for the popup window's mini Napture toolbar.
//
// Keeps the real site address readable and derives the toolbar/background
// colours from the same page tone and site palette the main browser uses. Works
// as a CommonJS module for tests and as a plain browser script in the popup
// chrome renderer.

(function (root, factory) {
  const sitePalette = (typeof module !== 'undefined' && module.exports)
    ? require('./site-palette')
    : (root && root.NaptureSitePalette) || null;
  const api = factory(sitePalette);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NapturePopupChrome = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (sitePalette) {
  'use strict';

  const FALLBACK_DARK_BACKGROUND = '#171720';

  const FALLBACK_TOKENS = {
    '--bg-darkest': FALLBACK_DARK_BACKGROUND,
    '--popup-chrome-bg': FALLBACK_DARK_BACKGROUND,
    '--popup-chrome-text': '#ffffff',
    '--popup-chrome-text-secondary': '#a9b1d6',
    '--popup-chrome-text-muted': '#7d87ad',
    '--popup-chrome-border': 'rgba(255, 255, 255, 0.09)',
    '--popup-chrome-hover': '#2a2b36',
    '--popup-chrome-active': '#20212a',
    '--popup-chrome-accent': '#7f8cff',
    '--popup-chrome-address-bg': 'rgba(255, 255, 255, 0.05)',
    '--popup-chrome-address-border': 'rgba(255, 255, 255, 0.09)',
    '--popup-chrome-address-hover': 'rgba(255, 255, 255, 0.10)',
    '--popup-chrome-control-hover': 'rgba(255, 255, 255, 0.10)',
    '--popup-chrome-security-secure': '#10b981',
    '--popup-chrome-security-insecure': '#f59e0b',
    '--popup-chrome-security-info': '#7f8cff'
  };

  const SECURITY_KEYS = {
    secure: 'security_secure_https',
    insecure: 'security_not_secure_http',
    system: 'security_system_page',
    local: 'security_local_file',
    unknown: 'site_information'
  };

  function securityDetails(kind) {
    if (kind === 'secure') return { tone: 'secure', icon: 'lock', labelKey: SECURITY_KEYS.secure };
    if (kind === 'insecure') return { tone: 'insecure', icon: 'warning', labelKey: SECURITY_KEYS.insecure };
    if (kind === 'system') return { tone: 'system', icon: 'info', labelKey: SECURITY_KEYS.system };
    if (kind === 'local') return { tone: 'local', icon: 'info', labelKey: SECURITY_KEYS.local };
    return { tone: 'unknown', icon: 'info', labelKey: SECURITY_KEYS.unknown };
  }

  /**
   * Split a page URL into the parts the mini address bar shows. The real host
   * (including a non-default port) stays in `host`; the path, query and hash go
   * in `path`; `url` is the full real URL used for the tooltip and site card.
   */
  function parseAddress(rawUrl) {
    const value = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!value) {
      return {
        url: '',
        protocol: '',
        host: '',
        hostname: '',
        port: '',
        path: '',
        secure: false,
        isHttp: false,
        isWeb: false,
        kind: 'blank',
        ...securityDetails('unknown')
      };
    }
    if (value.toLowerCase() === 'about:blank') {
      return {
        url: value,
        protocol: 'about:',
        host: 'about:blank',
        hostname: '',
        port: '',
        path: '',
        secure: false,
        isHttp: false,
        isWeb: false,
        kind: 'blank',
        ...securityDetails('unknown')
      };
    }
    try {
      const parsed = new URL(value);
      const protocol = (parsed.protocol || '').toLowerCase();
      const isWeb = protocol === 'http:' || protocol === 'https:';
      let kind = 'unknown';
      if (protocol === 'https:') kind = 'secure';
      else if (protocol === 'http:') kind = 'insecure';
      else if (protocol === 'napture:') kind = 'system';
      else if (protocol === 'file:') kind = 'local';

      let host = '';
      let path = '';
      if (isWeb) {
        host = parsed.host;
        path = (parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '') +
          (parsed.search || '') + (parsed.hash || '');
      } else if (protocol === 'file:') {
        host = 'file';
        path = parsed.pathname || value;
      } else if (protocol === 'napture:') {
        host = parsed.host || parsed.hostname || 'napture';
        path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      } else {
        host = parsed.host || value;
        path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      }

      return {
        url: value,
        protocol,
        host: host || value,
        hostname: parsed.hostname || '',
        port: parsed.port || '',
        path,
        secure: protocol === 'https:',
        isHttp: protocol === 'http:',
        isWeb,
        kind,
        ...securityDetails(kind)
      };
    } catch (e) {
      return {
        url: value,
        protocol: '',
        host: value,
        hostname: '',
        port: '',
        path: '',
        secure: false,
        isHttp: false,
        isWeb: false,
        kind: 'unknown',
        ...securityDetails('unknown')
      };
    }
  }

  /**
   * Build the CSS custom properties and body classes for a popup window.
   * Mirrors the main chrome's renderer theme logic: a website uses its exact
   * page tone with a light or dark theme, and without a tone (or with dynamic
   * backgrounds off) it falls back to the neutral Napture surface.
   */
  function buildPopupTheme(options) {
    const source = options && typeof options === 'object' ? options : {};
    const dynamic = source.dynamicBackground !== false;
    const forceDarkSetting = source.forceDarkMode !== undefined ? source.forceDarkMode : source.forceDark;
    let rawColor = typeof source.color === 'string' ? source.color.trim() : '';
    if (dynamic && rawColor && sitePalette && sitePalette.resolveDynamicBackgroundColor) {
      rawColor = sitePalette.resolveDynamicBackgroundColor(rawColor, {
        forceDarkMode: forceDarkSetting,
        systemDark: source.systemDark
      });
    }
    const palette = dynamic && rawColor && sitePalette
      ? sitePalette.buildSitePalette(rawColor)
      : null;

    if (!palette) {
      return {
        isLight: false,
        dynamic: false,
        hasCustomTheme: false,
        isMaterial: false,
        palette: null,
        tokens: { ...FALLBACK_TOKENS }
      };
    }

    const rgb = sitePalette.parseColor(rawColor);
    if (!rgb) {
      return {
        isLight: false,
        dynamic: false,
        hasCustomTheme: false,
        isMaterial: false,
        palette: null,
        tokens: { ...FALLBACK_TOKENS }
      };
    }

    const hsl = sitePalette.rgbToHsl(rgb.r, rgb.g, rgb.b);
    const h = Math.round(hsl.h);
    const s = Math.round(hsl.s);
    const l = Math.round(hsl.l);
    const isLight = !!palette.isLight;
    const background = rawColor;

    const tokens = isLight
      ? {
        '--bg-darkest': background,
        '--popup-chrome-bg': background,
        '--popup-chrome-text': `hsl(${h}, ${Math.min(30, s)}%, 12%)`,
        '--popup-chrome-text-secondary': `hsl(${h}, ${Math.min(25, s)}%, 32%)`,
        '--popup-chrome-text-muted': `hsl(${h}, ${Math.min(20, s)}%, 46%)`,
        '--popup-chrome-border': 'rgba(0, 0, 0, 0.09)',
        '--popup-chrome-hover': `hsl(${h}, ${Math.max(0, s - 6)}%, ${Math.max(0, l - 8)}%)`,
        '--popup-chrome-active': `hsl(${h}, ${Math.max(0, s - 4)}%, ${Math.max(0, l - 12)}%)`,
        '--popup-chrome-accent': `hsl(${h}, ${Math.max(60, s)}%, 35%)`,
        '--popup-chrome-address-bg': 'rgba(255, 255, 255, 0.55)',
        '--popup-chrome-address-border': 'rgba(0, 0, 0, 0.09)',
        '--popup-chrome-address-hover': 'rgba(255, 255, 255, 0.72)',
        '--popup-chrome-control-hover': 'rgba(0, 0, 0, 0.07)',
        '--popup-chrome-security-secure': '#0f9d72',
        '--popup-chrome-security-insecure': '#b45309',
        '--popup-chrome-security-info': `hsl(${h}, ${Math.max(55, s)}%, 38%)`
      }
      : {
        '--bg-darkest': background,
        '--popup-chrome-bg': background,
        '--popup-chrome-text': '#ffffff',
        '--popup-chrome-text-secondary': `hsl(${h}, ${Math.min(20, s)}%, 75%)`,
        '--popup-chrome-text-muted': `hsl(${h}, ${Math.min(15, s)}%, 60%)`,
        '--popup-chrome-border': 'rgba(255, 255, 255, 0.09)',
        '--popup-chrome-hover': `hsl(${h}, ${s}%, ${Math.min(100, l + 12)}%)`,
        '--popup-chrome-active': `hsl(${h}, ${s}%, ${Math.min(100, l + 8)}%)`,
        '--popup-chrome-accent': `hsl(${h}, ${Math.max(60, s)}%, 75%)`,
        '--popup-chrome-address-bg': 'rgba(255, 255, 255, 0.05)',
        '--popup-chrome-address-border': 'rgba(255, 255, 255, 0.09)',
        '--popup-chrome-address-hover': 'rgba(255, 255, 255, 0.10)',
        '--popup-chrome-control-hover': 'rgba(255, 255, 255, 0.10)',
        '--popup-chrome-security-secure': '#10b981',
        '--popup-chrome-security-insecure': '#f59e0b',
        '--popup-chrome-security-info': `hsl(${h}, ${Math.max(60, s)}%, 75%)`
      };

    return {
      isLight,
      dynamic: true,
      hasCustomTheme: true,
      isMaterial: false,
      palette: palette.tokens || null,
      tokens
    };
  }

  function popupWindowBackground(options) {
    const theme = buildPopupTheme(options);
    return theme.tokens['--bg-darkest'] || FALLBACK_DARK_BACKGROUND;
  }

  return {
    FALLBACK_DARK_BACKGROUND,
    parseAddress,
    buildPopupTheme,
    popupWindowBackground
  };
});
