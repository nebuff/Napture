// Napture Shared UI Helpers
// Loads the ONE global design system stylesheet so every generated page in the
// browser (settings, downloads, history, updater, popups) is guaranteed to be
// rendered by the same token set and component library.
const fs = require('fs');
const path = require('path');

const DESIGN_SYSTEM_PATH = path.join(__dirname, '..', '..', 'styles', 'design-system.css');

let _cachedDesignSystemCss = null;

/** The complete design system, as CSS text. */
function getSharedThemeCss() {
  if (_cachedDesignSystemCss) return _cachedDesignSystemCss;
  try {
    if (fs.existsSync(DESIGN_SYSTEM_PATH)) {
      _cachedDesignSystemCss = fs.readFileSync(DESIGN_SYSTEM_PATH, 'utf8');
      return _cachedDesignSystemCss;
    }
    console.error('[DesignSystem] design-system.css not found at', DESIGN_SYSTEM_PATH);
  } catch (e) {
    console.error('[DesignSystem] Failed to load design-system.css:', e);
  }
  return '';
}

/** Back-compat alias — older call sites used this name. */
const getSharedDesignSystemCss = getSharedThemeCss;

const ALPHA_SAFE_BLUR_PATH = path.join(__dirname, '..', '..', 'alpha-safe-blur.js');

let _cachedAlphaSafeBlurScript = null;

/**
 * The alpha-safe menu blur runtime (napture/alpha-safe-blur.js), inlined for
 * generated pages. CSS upgrades menus to the SVG filter once this adds
 * `html.nb-alpha-blur`; documents without it keep the plain blur.
 */
function getAlphaSafeBlurScript() {
  if (_cachedAlphaSafeBlurScript) return _cachedAlphaSafeBlurScript;
  try {
    const source = fs.readFileSync(ALPHA_SAFE_BLUR_PATH, 'utf8');
    _cachedAlphaSafeBlurScript = `<script>\n${source}\n</script>`;
    return _cachedAlphaSafeBlurScript;
  } catch (e) {
    console.error('[AlphaSafeBlur] Failed to load alpha-safe-blur.js:', e);
  }
  return '';
}

const FAVICON_CONTRAST_PATH = path.join(__dirname, '..', '..', 'favicon-contrast.js');

let _cachedFaviconContrastScript = null;

/**
 * The favicon contrast runtime (napture/favicon-contrast.js), inlined for
 * generated native menus so light favicons get the same dark plate as tabs.
 */
function getFaviconContrastScript() {
  if (_cachedFaviconContrastScript) return _cachedFaviconContrastScript;
  try {
    const source = fs.readFileSync(FAVICON_CONTRAST_PATH, 'utf8');
    _cachedFaviconContrastScript = `<script>\n${source}\n</script>`;
    return _cachedFaviconContrastScript;
  } catch (e) {
    console.error('[FaviconContrast] Failed to load favicon-contrast.js:', e);
  }
  return '';
}

const SCROLL_MASK_PATH = path.join(__dirname, '..', '..', 'scroll-mask.js');

let _cachedScrollMaskScript = null;

/**
 * The shared scroll-edge fade runtime (napture/scroll-mask.js), inlined as a
 * <script> because generated pages are served as HTML strings and cannot load
 * local files next to themselves. Pairs with .nb-scroll in the design system.
 */
function getSharedScrollMaskScript() {
  if (_cachedScrollMaskScript) return _cachedScrollMaskScript;
  try {
    const source = fs.readFileSync(SCROLL_MASK_PATH, 'utf8');
    _cachedScrollMaskScript = `<script>\n${source}\n</script>`;
    return _cachedScrollMaskScript;
  } catch (e) {
    console.error('[ScrollMask] Failed to load scroll-mask.js:', e);
  }
  return '';
}

/**
 * Applies the window's background to a system page. With a verified window
 * material the page canvas turns transparent so the blurred chrome behind the
 * view shows through. Without it, the page falls back to the most recent
 * website tone (the original dynamic-background behaviour). It refreshes when
 * the page becomes visible again (tab switch) and when Dynamic Background or
 * the custom rules change.
 */
function getSystemPageThemeScript() {
  return `<script>
(function () {
  var api = window.naptureAPI;
  if (!api || typeof api.getSystemPageTheme !== 'function') return;
  var root = document.documentElement;
  var body = document.body;
  if (!body) return;

  function reset() {
    root.style.removeProperty('--nb-bg-app');
    body.style.removeProperty('--nb-bg-app');
    body.classList.remove('has-light-theme');
  }

  function apply(theme) {
    var material = !!(theme && theme.material);
    root.classList.toggle('has-window-material', material);
    if (material || !theme || theme.enabled === false || !theme.color) {
      reset();
      return;
    }
    // The alias bridge resolves --bg-app from --nb-bg-app on the root; the
    // light-theme block redeclares it on <body>, so both carry the tone.
    root.style.setProperty('--nb-bg-app', theme.color);
    body.style.setProperty('--nb-bg-app', theme.color);
    body.classList.toggle('has-light-theme', theme.isLight === true);
  }

  function refresh() {
    var pending = api.getSystemPageTheme();
    if (pending && typeof pending.then === 'function') pending.then(apply, function () {});
  }

  refresh();
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) refresh();
  });
  if (typeof api.onSystemPageThemeChanged === 'function') {
    api.onSystemPageThemeChanged(apply);
  }
  if (typeof api.onSettingChanged === 'function') {
    api.onSettingChanged(function (data) {
      if (data && (data.key === 'dynamicBackground' || data.key === 'customBackgroundRules' || data.key === 'forceDarkMode')) refresh();
    });
  }
})();
</script>`;
}

/**
 * Common <head> contents for a generated Napture page.
 * `surface` selects the token scope: 'chrome' (translucent) or 'page' (opaque).
 */
function generateCommonHead(title, surface = 'page') {
  const sharedCss = getSharedThemeCss();
  return `
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self' file:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: http: https: napture: file:; connect-src 'self' napture: http: https: ws: wss:;">
  <title>${title}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    ${sharedCss}
  </style>
  <script>document.documentElement.setAttribute('data-nb-surface', '${surface}');</script>
  `;
}

module.exports = {
  DESIGN_SYSTEM_PATH,
  SCROLL_MASK_PATH,
  getSharedThemeCss,
  getSharedDesignSystemCss,
  getSharedScrollMaskScript,
  getAlphaSafeBlurScript,
  getFaviconContrastScript,
  getSystemPageThemeScript,
  generateCommonHead
};
