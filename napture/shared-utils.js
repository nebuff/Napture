// Utility functions shared across main and renderer processes
const fs = require('fs');
const path = require('path');

let _logoDataUrl = null;

function getLogoDataUrl() {
  if (_logoDataUrl !== null) return _logoDataUrl;
  try {
    const logoPath = path.join(__dirname, 'logo.png');
    if (fs.existsSync(logoPath)) {
      const buffer = fs.readFileSync(logoPath);
      _logoDataUrl = 'data:image/png;base64,' + buffer.toString('base64');
      return _logoDataUrl;
    }
  } catch (e) {
    console.error('Error reading logo.png:', e);
  }
  _logoDataUrl = '';
  return _logoDataUrl;
}

function getAppVersions() {
  let naptureVersion = '1.1.3';
  let newebChromiumVersion = 'v1.3b12';
  let electronVersion = process.versions.electron || 'Unknown';
  let chromiumVersion = process.versions.chrome || 'Unknown';

  try {
    const localVersions = path.join(__dirname, 'versions.json');
    const parentVersions = path.join(__dirname, '..', 'versions.json');
    const versionsPath = fs.existsSync(localVersions) ? localVersions : (fs.existsSync(parentVersions) ? parentVersions : localVersions);
    if (fs.existsSync(versionsPath)) {
      try { delete require.cache[require.resolve(versionsPath)]; } catch (e) { delete require.cache[versionsPath]; }
      const data = require(versionsPath);
      if (data.napture) naptureVersion = data.napture;
      if (data.newebxEngine) newebChromiumVersion = data.newebxEngine;
      else if (data.newebChromium) newebChromiumVersion = data.newebChromium;
      else if (data.newebEngine) newebChromiumVersion = data.newebEngine;
      // Runtime versions win: versions.json is shared across platforms and can
      // lag behind the engine that is actually running (the UA reports runtime).
      if (!process.versions.electron && data.electronVersion) electronVersion = data.electronVersion;
      if (!process.versions.chrome && data.chromiumVersion) chromiumVersion = data.chromiumVersion;
    }
  } catch (e) {}

  try {
    if (naptureVersion === '1.1.3') {
      const localPkg = path.join(__dirname, 'package.json');
      const parentPkg = path.join(__dirname, '..', 'package.json');
      const pkgPath = fs.existsSync(localPkg) ? localPkg : (fs.existsSync(parentPkg) ? parentPkg : localPkg);
      if (fs.existsSync(pkgPath)) {
        try { delete require.cache[require.resolve(pkgPath)]; } catch (e) { delete require.cache[pkgPath]; }
        const pkg = require(pkgPath);
        if (pkg.version) naptureVersion = pkg.version;
      }
    }
  } catch (err) {}

  return { naptureVersion, newebChromiumVersion, electronVersion, chromiumVersion };
}

function isNeProtocolSupported() {
  try {
    if (process.env.DISABLE_NE_PROTOCOL === 'true' || process.env.ENABLE_NE_PROTOCOL === 'false') {
      return false;
    }
    if (process.env.ENABLE_NE_PROTOCOL === 'true') {
      return true;
    }
    const localVersions = path.join(__dirname, 'versions.json');
    const parentVersions = path.join(__dirname, '..', 'versions.json');
    const versionsPath = fs.existsSync(localVersions) ? localVersions : (fs.existsSync(parentVersions) ? parentVersions : localVersions);
    if (fs.existsSync(versionsPath)) {
      try { delete require.cache[require.resolve(versionsPath)]; } catch (e) { delete require.cache[versionsPath]; }
      const data = require(versionsPath);
      if (data.enableNeProtocol === false || data.neProtocol === false || data.disableNeProtocol === true) {
        return false;
      }
    }
  } catch (e) {}
  return true;
}

function unwrapRedirectUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();

    // Google redirect: google.*/url?q=... or google.*/url?url=...
    if (/(^|\.)google\.[a-z]+(\.[a-z]+)?$/i.test(host) && parsed.pathname === '/url') {
      const target = parsed.searchParams.get('url') || parsed.searchParams.get('q');
      if (target && (target.startsWith('http://') || target.startsWith('https://'))) {
        return target;
      }
    }

    // DuckDuckGo redirect: duckduckgo.com/l/?uddg=...
    // Match the parsed host exactly (or a real subdomain of it) so look-alike
    // hosts such as duckduckgo.com.evil.example are not treated as DuckDuckGo.
    const isDuckDuckGoHost = host === 'duckduckgo.com' || host.endsWith('.duckduckgo.com');
    if (isDuckDuckGoHost && parsed.pathname === '/l/') {
      const target = parsed.searchParams.get('uddg');
      if (target && (target.startsWith('http://') || target.startsWith('https://'))) {
        return target;
      }
    }

    return rawUrl;
  } catch (e) {
    return rawUrl;
  }
}

function isAuthOrSensitiveUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();

    // Specific OAuth / IDP authentication domains. Google's `/gsi/` pages are
    // the credential picker and button the "Sign in with Google" flow opens;
    // the picker is a popup that reports back through `window.opener`.
    const isGoogleAuth = (host === 'accounts.google.com') &&
      (path.startsWith('/o/oauth2') || path.startsWith('/signin') || path.startsWith('/v3/signin') || path.startsWith('/servicelogin') || path.startsWith('/gsi'));
    const isMicrosoftAuth = (host === 'login.microsoftonline.com' || host === 'login.live.com') &&
      (path.includes('/oauth2') || path.includes('/login') || path.includes('/authorize'));
    const isAppleAuth = (host === 'appleid.apple.com') &&
      (path.includes('/auth') || path.includes('/oauth'));
    const isGithubAuth = (host === 'github.com') &&
      (path.startsWith('/login/oauth') || path.startsWith('/login'));
    const isDiscordAuth = (host === 'discord.com') &&
      (path.startsWith('/oauth2/authorize') || path.startsWith('/login'));
    const isAuth0 = host.endsWith('.auth0.com') &&
      (path.startsWith('/authorize') || path.startsWith('/u/login'));

    if (isGoogleAuth || isMicrosoftAuth || isAppleAuth || isGithubAuth || isDiscordAuth || isAuth0) {
      return true;
    }

    // Explicit OAuth authorize endpoints on other providers
    if (path === '/oauth/authorize' || path === '/oauth2/authorize' || path === '/oauth/v2/authorize') {
      return true;
    }

    return false;
  } catch (e) {
    return false;
  }
}

function isBlurBackgroundEnabled() {
  try {
    if (process.env.DISABLE_WINDOW_BLUR === 'true' || process.env.ENABLE_WINDOW_BLUR === 'false' || process.env.DISABLE_BLUR_BACKGROUND === 'true' || process.env.ENABLE_BLUR_BACKGROUND === 'false') {
      return false;
    }
    if (process.env.ENABLE_WINDOW_BLUR === 'true' || process.env.ENABLE_BLUR_BACKGROUND === 'true') {
      return true;
    }
    const localVersions = path.join(__dirname, 'versions.json');
    const parentVersions = path.join(__dirname, '..', 'versions.json');
    const versionsPath = fs.existsSync(localVersions) ? localVersions : (fs.existsSync(parentVersions) ? parentVersions : localVersions);
    if (fs.existsSync(versionsPath)) {
      try { delete require.cache[require.resolve(versionsPath)]; } catch (e) { delete require.cache[versionsPath]; }
      const data = require(versionsPath);
      if (data.enableBlurBackground === false || data.enableWindowBlur === false || data.blurBackground === false || data.disableWindowBlur === true || data.disableBlurBackground === true) {
        return false;
      }
      if (data.enableBlurBackground === true || data.enableWindowBlur === true || data.blurBackground === true) {
        return true;
      }
    }
  } catch (e) {}
  return false;
}

// Query parameters that only identify a campaign or a click. Dropping them does
// not change the page a link opens, so "Copy clean link" strips them and leaves
// every other parameter (and the fragment) untouched.
const TRACKING_PARAM_NAMES = new Set([
  'fbclid', 'gclid', 'dclid', 'gclsrc', 'msclkid', 'twclid', 'igshid', 'yclid',
  'gbraid', 'wbraid', 'srsltid', 'mc_cid', 'mc_eid', 'mkt_tok', 'oly_anon_id',
  'oly_enc_id', 'vero_id', 'wickedid', 's_cid', 'rb_clickid', '_hsenc', '_hsmi',
  '_ga', '_gl'
]);
const TRACKING_PARAM_PREFIXES = ['utm_'];

function isTrackingParam(name) {
  if (!name) return false;
  const key = String(name).toLowerCase();
  if (TRACKING_PARAM_NAMES.has(key)) return true;
  return TRACKING_PARAM_PREFIXES.some(prefix => key.startsWith(prefix));
}

function stripTrackingParams(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (e) {
    return rawUrl;
  }
  // Tracking parameters are an HTTP/HTTPS convention; other schemes are left
  // exactly as they are.
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return rawUrl;

  let removed = false;
  for (const key of Array.from(parsed.searchParams.keys())) {
    if (!isTrackingParam(key)) continue;
    parsed.searchParams.delete(key);
    removed = true;
  }
  return removed ? parsed.toString() : rawUrl;
}

// A page that calls window.open() keeps the returned handle: it polls .closed,
// moves the window, writes into it or posts messages through it. Electron hands
// the page null as soon as the open is denied, which silently kills every flow
// built that way (Gleam's giveaway entries and their OAuth hand-off poll the
// handle exactly like this). These helpers decide when a window request needs a
// real window instead of a Napture tab.
const POPUP_FEATURE_KEYS = new Set([
  'popup', 'width', 'height', 'left', 'top', 'screenx', 'screeny',
  'innerwidth', 'innerheight', 'outerwidth', 'outerheight',
  'menubar', 'toolbar', 'location', 'status', 'resizable', 'scrollbars',
  'titlebar', 'alwaysontop'
]);

// Parses the features string window.open() receives ("width=600,height=700").
// `requested` is true when the string asks for a window at all, whatever the
// values are, because Chromium treats any recognised feature as a popup.
function parsePopupFeatures(features) {
  const parsed = { requested: false, width: null, height: null, left: null, top: null };
  if (!features || typeof features !== 'string') return parsed;

  const assign = (key, value) => {
    if (!Number.isFinite(value) || value <= 0) return;
    if (key === 'width' || key === 'innerwidth' || key === 'outerwidth') {
      if (parsed.width === null) parsed.width = value;
    } else if (key === 'height' || key === 'innerheight' || key === 'outerheight') {
      if (parsed.height === null) parsed.height = value;
    } else if (key === 'left' || key === 'screenx') {
      parsed.left = value;
    } else if (key === 'top' || key === 'screeny') {
      parsed.top = value;
    }
  };

  for (const part of features.split(',')) {
    const separator = part.indexOf('=');
    const key = (separator === -1 ? part : part.slice(0, separator)).trim().toLowerCase();
    if (!key) continue;
    if (!POPUP_FEATURE_KEYS.has(key)) continue;
    parsed.requested = true;
    assign(key, Number.parseInt(separator === -1 ? '' : part.slice(separator + 1).trim(), 10));
  }
  return parsed;
}

// True when Electron has to build a real window for this request. A plain
// target="_blank" click and window.open(url) look identical to Electron (both
// arrive as `foreground-tab` with no features), so the request itself is the
// only signal: anything the page can keep addressing needs a window.
function isPopupWindowRequest(details) {
  const request = details && typeof details === 'object' ? details : {};

  if (request.disposition === 'new-window') return true;
  if (parsePopupFeatures(request.features).requested) return true;

  // A named browsing context (window.open(url, 'name')) is script-owned: the
  // page keeps the handle and may later target the window with a form or link.
  const frameName = typeof request.frameName === 'string' ? request.frameName.trim() : '';
  if (frameName && frameName.charAt(0) !== '_') return true;

  // A blank window is filled in afterwards (OAuth helpers post a form into it,
  // checkouts navigate it); a tab could not be handed back to the page.
  const url = typeof request.url === 'string' ? request.url.trim() : '';
  if (!url || url === 'about:blank' || url === 'about:blank#blocked') return true;

  return false;
}

// Popup geometry the page asked for, clamped so a page cannot cover the desktop
// or collapse the window to nothing. Missing values keep the browser default.
function popupWindowBounds(features) {
  const parsed = parsePopupFeatures(features);
  const clamp = (value, min, max) => (Number.isFinite(value) ? Math.min(Math.max(value, min), max) : null);
  const width = clamp(parsed.width, 240, 1600);
  const height = clamp(parsed.height, 200, 1200);
  return {
    width: width || 600,
    height: height || 700,
    x: clamp(parsed.left, 0, 4000),
    y: clamp(parsed.top, 0, 4000)
  };
}

// Geometry for a popup the browser draws inside its own window instead of in a
// separate OS window. The card is centered in the page viewport, stays small
// enough to keep the page visible around it, and reserves a strip at the top for
// the header the browser paints; the page itself fills the rest.
function authPopupLayout(viewport, requested) {
  const area = viewport && typeof viewport === 'object' ? viewport : {};
  const areaX = Number.isFinite(area.x) ? Math.round(area.x) : 0;
  const areaY = Number.isFinite(area.y) ? Math.round(area.y) : 0;
  const areaWidth = Number.isFinite(area.width) && area.width > 0 ? Math.round(area.width) : 900;
  const areaHeight = Number.isFinite(area.height) && area.height > 0 ? Math.round(area.height) : 700;

  const wantWidth = Number.isFinite(requested && requested.width) ? requested.width : 520;
  const wantHeight = Number.isFinite(requested && requested.height) ? requested.height : 660;
  const maxWidth = Math.max(240, areaWidth - 32);
  const maxHeight = Math.max(220, areaHeight - 32);
  const width = Math.min(Math.max(Math.round(wantWidth), 300), maxWidth);
  const height = Math.min(Math.max(Math.round(wantHeight), 320), maxHeight);

  const x = areaX + Math.round((areaWidth - width) / 2);
  const y = areaY + Math.round((areaHeight - height) / 2);
  const headerHeight = Math.min(52, Math.max(40, Math.round(height * 0.085)));

  return {
    card: { x, y, width, height },
    header: { x, y, width, height: headerHeight },
    headerHeight,
    content: {
      x: x + 1,
      y: y + headerHeight,
      width: Math.max(1, width - 2),
      height: Math.max(1, height - headerHeight - 1)
    }
  };
}

module.exports = {
  authPopupLayout,
  getLogoDataUrl,
  getAppVersions,
  isNeProtocolSupported,
  isBlurBackgroundEnabled,
  unwrapRedirectUrl,
  isAuthOrSensitiveUrl,
  parsePopupFeatures,
  isPopupWindowRequest,
  popupWindowBounds,
  isTrackingParam,
  stripTrackingParams
};
