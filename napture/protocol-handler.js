// Custom URI protocol handler for napture:// scheme routing

const { protocol, app } = require('electron');
const fs = require('fs');
const path = require('path');
const { buildSettingsPage } = require('./settings-ui');
const { buildHistoryPage } = require('./history-ui');
const { buildDownloadsPage } = require('./downloads-ui');
const { buildGrimoirePage } = require('./grimoire-ui');
const { getSetting, searchHistory, getBookmarks } = require('./db/history');
const { getSharedThemeCss } = require('./src/components/shared-ui');
const { buildDomainSuggestions, buildSuggestionList, fetchProviderSuggestions, isProviderSuggestionsEnabled } = require('./suggestions');
const i18n = require('./i18n');
const { cspMeta, napturePageCsp } = require('./internal-page-csp');
const { isCertificateErrorCode } = require('./main/error-pages');
const netwatch = require('./netwatch');
const { isFlatpak } = require('./flatpak');

function t(key, params) {
  let lang = 'en-US';
  try {
    lang = getSetting('language', 'en-US') || 'en-US';
  } catch (e) {
    lang = 'en-US';
  }
  return i18n.t(key, lang, params);
}

const { getLogoDataUrl, getAppVersions } = require('./shared-utils');
const versioning = require('./versioning');

// Internal pages request the same logo, script, stylesheet and font files on
// every navigation, and each request used to stat and read the file from disk
// on the main thread. Keep the bytes keyed by path and revalidate with a single
// stat, so packaged builds are served from memory while a dev edit still shows
// up on the next request.
const staticFileCache = new Map();
const STATIC_FILE_CACHE_LIMIT = 64;

function readStaticFile(filePath) {
  let stat;
  try { stat = fs.statSync(filePath); } catch (e) { return null; }
  if (!stat.isFile()) return null;

  const cached = staticFileCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached;
  }

  let buffer;
  try { buffer = fs.readFileSync(filePath); } catch (e) { return null; }
  const entry = { buffer, mtimeMs: stat.mtimeMs, size: stat.size };
  if (staticFileCache.size >= STATIC_FILE_CACHE_LIMIT) {
    staticFileCache.delete(staticFileCache.keys().next().value);
  }
  staticFileCache.set(filePath, entry);
  return entry;
}

// Error pages reflect values that come from the address bar, a redirect or a
// DNS answer, so they are escaped for the context they land in. Text is escaped
// for HTML; a value injected into the inline <script> additionally escapes
// "<" so that "</script>" cannot close the block.
function escapeHtmlText(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function jsStringLiteral(value) {
  return JSON.stringify(String(value == null ? '' : value))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// Internal pages are privileged origins: their documents talk to the main
// process through the chrome bridge. The same hardening headers a browser UI
// would send are applied here instead of leaving the response bare.
function internalPageHeaders() {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Pragma': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "frame-ancestors 'none'",
    'X-Frame-Options': 'DENY'
  };
}

// The scheme deliberately keeps CSP enforcement switched on. `bypassCSP`
// would let a document served from napture:// ignore its own
// Content-Security-Policy, which turns any injection on an internal page into
// script execution in a privileged origin (those pages hold the browser-chrome
// IPC bridge).
function registerCustomProtocols() {
  try {
    const privilegedSchemes = [
      {
        scheme: 'napture',
        privileges: {
          standard: true,
          secure: true,
          supportFetchAPI: true,
          corsEnabled: true,
          stream: true
        }
      }
    ];

    protocol.registerSchemesAsPrivileged(privilegedSchemes);
  } catch (e) {
    console.error('Failed to register custom schemes:', e);
  }
}

function getRouteFromUrl(requestUrl) {
  try {
    const url = new URL(requestUrl);
    const host = (url.hostname || url.host || '').toLowerCase();
    const pathParts = (url.pathname || '').split('/').filter(Boolean).map(p => p.toLowerCase());

    // Static files are addressed by host: napture://pages/shared-ui.js puts
    // "pages" in the host, not the path. Checking only the path sent every
    // page script, font and locale file to the welcome page instead. Accept
    // either form so both spellings resolve.
    const staticRoutes = ['fonts', 'pages', 'locale'];
    if (staticRoutes.includes(host)) return host;
    if (staticRoutes.includes(pathParts[0])) return pathParts[0];

    const candidates = [];
    if (host && host !== 'napture') candidates.push(host);
    candidates.push(...pathParts);

    for (const c of candidates) {
      if (['welcome', 'newtab', 'start'].includes(c)) return 'welcome';
      if (['downloads', 'download'].includes(c)) return 'downloads';
      if (['about'].includes(c)) return 'about';
      if (['settings'].includes(c)) return 'settings';
      if (['history'].includes(c)) return 'history';
      if (['grimoire', 'kindle'].includes(c)) return 'grimoire';
      if (['keyboard', 'shortcuts'].includes(c)) return 'keyboard';
      if (['update-force', 'force-update', 'updateforce'].includes(c)) return 'update-force';
      if (['logo', 'logo.png'].includes(c)) return 'logo';
      if (['suggest'].includes(c)) return 'suggest';
      if (['assets'].includes(c)) return 'assets';
      if (['error'].includes(c)) return 'error';
      if (['netwatch'].includes(c)) return 'netwatch';
    }
  } catch (e) {}

  return 'welcome';
}

// napture://suggest answers with domains taken from the user's history and
// bookmarks, so only Napture's own internal pages may read it. The new-tab page
// is napture://welcome and therefore a different origin from napture://suggest,
// which is why a reflected Access-Control-Allow-Origin is still needed; a web
// page on https://... gets no CORS header and cannot see the response.
function isInternalPageOrigin(origin) {
  try {
    return new URL(origin).protocol === 'napture:';
  } catch (e) {
    return false;
  }
}

function suggestionResponseHeaders(request) {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Origin'
  };
  let origin = '';
  try {
    if (request && request.headers && typeof request.headers.get === 'function') {
      origin = request.headers.get('Origin') || '';
    }
  } catch (e) {
    origin = '';
  }
  // Same-origin requests carry no Origin header and need no CORS grant.
  if (origin && isInternalPageOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

// The new-tab search box asks napture://suggest for the list it shows under the
// input. History and bookmark domains are ranked locally; provider phrases are
// optional, only fetched when search-engine suggestions are enabled, and always
// placed after the local domains.
async function buildSuggestResponse(rawQuery, request) {
  const headers = suggestionResponseHeaders(request);
  const query = String(rawQuery || '').trim();
  if (!query) {
    return new Response(JSON.stringify(['', []]), { headers });
  }

  const inlineEnabled = getSetting('inlineAutocomplete', true) !== false;
  // Same default as the Settings toggle, so a profile that never saved the
  // setting does not show it enabled while the provider stays off.
  const providerEnabled = isProviderSuggestionsEnabled(getSetting('addressSuggestions', true));
  if (!inlineEnabled && !providerEnabled) {
    return new Response(JSON.stringify([query, []]), { headers });
  }

  let local = [];
  if (inlineEnabled) {
    try {
      local = buildDomainSuggestions(query, {
        history: searchHistory(query, 200) || [],
        bookmarks: getBookmarks() || []
      }, 5);
    } catch (e) {
      local = [];
    }
  }

  let remote = [];
  if (providerEnabled && query.length >= 2) {
    try {
      remote = await fetchProviderSuggestions(query, {
        engine: getSetting('searchEngine', 'duckduckgo'),
        timeoutMs: 800
      });
    } catch (e) {
      remote = [];
    }
  }

  return new Response(JSON.stringify([query, buildSuggestionList(local, remote, 5)]), { headers });
}

function handleCustomProtocolRequest(request) {
  try {
    const rawUrl = request.url || '';
    let decodedUrl = rawUrl;
    try { decodedUrl = decodeURIComponent(rawUrl); } catch (e) {}

    if (rawUrl.includes('..') || decodedUrl.includes('..') || rawUrl.includes('\\') || decodedUrl.includes('\\')) {
      return new Response('Access Denied: Path Traversal Prohibited', {
        status: 403,
        headers: { 'Content-Type': 'text/plain' }
      });
    }

    const route = getRouteFromUrl(request.url);
    const url = new URL(request.url);

    if (route === 'logo') {
      const logo = readStaticFile(path.join(__dirname, 'logo.png'));
      if (logo) {
        return new Response(logo.buffer, {
          headers: {
            'Content-Type': 'image/png',
            'Cache-Control': 'public, max-age=31536000, immutable'
          }
        });
      }
    }

    if (route === 'fonts') {
      const fontBase = path.resolve(__dirname, 'renderer', 'fonts');
      const fontName = path.basename(decodeURIComponent(url.pathname || ''));
      const fontPath = path.join(fontBase, fontName);
      if (!/\.woff2$/i.test(fontName) || !fontPath.startsWith(fontBase + path.sep)) {
        return new Response('Font Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
      }
      const font = readStaticFile(fontPath);
      if (font) {
        return new Response(font.buffer, {
          headers: {
            'Content-Type': 'font/woff2',
            'Cache-Control': 'public, max-age=31536000, immutable',
            'X-Content-Type-Options': 'nosniff'
          }
        });
      }
      return new Response('Font Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    }

    if (route === 'locale') {
      const lang = url.searchParams.get('lang') || 'en-US';
      return new Response(i18n.clientLocaleCode(lang), {
        headers: {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'X-Content-Type-Options': 'nosniff'
        }
      });
    }

    if (route === 'pages') {
      const pageBase = path.resolve(__dirname, 'pages');
      const pageName = path.basename(decodeURIComponent(url.pathname || ''));
      // The release-notes module is a browser script too, so the page loads the
      // one copy instead of a second file that could fall behind.
      const shared = {
        'release-notes.js': path.join(__dirname, 'release-notes.js'),
        'snippets-core.js': path.join(__dirname, 'renderer', 'snippets-core.js')
      };
      const pagePath = shared[pageName] || path.join(pageBase, pageName);
      if (shared[pageName]) {
        const sharedFile = readStaticFile(pagePath);
        return sharedFile
          ? new Response(sharedFile.buffer, { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } })
          : new Response('Page Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
      }
      if (!/\.js$/i.test(pageName) || !pagePath.startsWith(pageBase + path.sep)) {
        return new Response('Page Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
      }
      const page = readStaticFile(pagePath);
      if (!page) {
        return new Response('Page Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
      }
      return new Response(page.buffer, {
        headers: {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'X-Content-Type-Options': 'nosniff'
        }
      });
    }

    if (route === 'assets' || request.url.includes('sw.js')) {
      const safeBase = path.resolve(__dirname, 'renderer');
      let assetPath = '';
      if (request.url.includes('sw.js')) {
        assetPath = path.join(safeBase, 'sw.js');
      } else {
        let p = decodeURIComponent(url.pathname || '').replace(/^\/+/, '');
        if (p.startsWith('assets/')) p = p.slice(7);
        assetPath = path.resolve(safeBase, p);
      }

      const rel = path.relative(safeBase, assetPath);
      if (rel.startsWith('..') || path.isAbsolute(rel) || !assetPath.startsWith(safeBase)) {
        return new Response('Access Denied: Path Traversal Prohibited', {
          status: 403,
          headers: { 'Content-Type': 'text/plain' }
        });
      }

      const asset = readStaticFile(assetPath);
      if (asset) {
        const buffer = asset.buffer;
        const ext = path.extname(assetPath).toLowerCase();
        const mimeTypes = {
          '.js': 'application/javascript',
          '.html': 'text/html',
          '.css': 'text/css',
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.svg': 'image/svg+xml',
          '.ico': 'image/x-icon',
          '.json': 'application/json',
          '.woff2': 'font/woff2',
          '.woff': 'font/woff',
          '.ttf': 'font/ttf'
        };
        const mime = mimeTypes[ext] || 'application/octet-stream';
        return new Response(buffer, {
          headers: {
            'Content-Type': mime,
            'X-Content-Type-Options': 'nosniff'
          }
        });
      } else {
        return new Response('Asset Not Found', {
          status: 404,
          headers: { 'Content-Type': 'text/plain' }
        });
      }
    }

    if (route === 'suggest') {
      return buildSuggestResponse(url.searchParams.get('q') || '', request);
    }

    if (route === 'about') {
      const html = buildAboutPage();
      return new Response(html, {
        headers: internalPageHeaders()
      });
    }

    if (route === 'settings') {
      // The in-tab settings page must match the settings window: the Developer
      // category only exists while the app is running unpackaged.
      const html = buildSettingsPage({ devMode: !app.isPackaged, flatpak: isFlatpak(process.env, fs.existsSync) });
      return new Response(html, {
        headers: internalPageHeaders()
      });
    }

    if (route === 'history') {
      const html = buildHistoryPage();
      return new Response(html, {
        headers: internalPageHeaders()
      });
    }

    if (route === 'grimoire') {
      const html = buildGrimoirePage();
      return new Response(html, {
        headers: internalPageHeaders()
      });
    }

    if (route === 'downloads') {
      const html = buildDownloadsPage();
      return new Response(html, {
        headers: internalPageHeaders()
      });
    }

    if (route === 'keyboard') {
      const html = buildKeyboardPage();
      return new Response(html, {
        headers: internalPageHeaders()
      });
    }

    if (route === 'update-force') {
      const html = buildForceUpdatePage();
      return new Response(html, {
        headers: internalPageHeaders()
      });
    }

    if (route === 'error') {
      const targetUrl = url.searchParams.get('url') || '';
      const code = url.searchParams.get('code') || '';
      const desc = url.searchParams.get('desc') || '';
      const html = buildWebErrorPage({ url: targetUrl, code, desc });
      return new Response(html, {
        headers: internalPageHeaders()
      });
    }

    if (route === 'netwatch') {
      const targetUrl = url.searchParams.get('url') || '';
      const reason = url.searchParams.get('reason') || 'blocklist';
      const brand = url.searchParams.get('brand') || '';
      const domain = url.searchParams.get('domain') || '';
      const html = buildNetWatchPage({ url: targetUrl, reason, brand, domain });
      return new Response(html, {
        headers: internalPageHeaders()
      });
    }

    // Default welcome / new tab page
    const html = buildWelcomePage();
    return new Response(html, {
      headers: internalPageHeaders()
    });

  } catch (e) {
    console.error('Protocol handler error:', e);
    return new Response('Error: ' + e.message, { status: 500, headers: { 'Content-Type': 'text/plain' } });
  }
}

function buildWebErrorPage({ url: targetUrl, code, desc }) {
  let domain = t('error_unknown_target');
  try {
    if (targetUrl) {
      const parsed = new URL(targetUrl);
      domain = parsed.hostname || targetUrl;
    }
  } catch (e) {
    domain = targetUrl || t('error_unknown_target');
  }

  let title = t('error_could_not_resolve_server');
  let message = t('error_unable_to_reach');

  const codeStr = String(code || '');
  const descStr = String(desc || '');

  if (codeStr === '-105' || descStr.includes('ERR_NAME_NOT_RESOLVED')) {
    title = t('error_could_not_resolve_server');
    message = t('error_dns_not_found');
  } else if (codeStr === '-102' || descStr.includes('ERR_CONNECTION_REFUSED')) {
    title = t('error_connection_refused');
    message = t('error_connection_refused_desc');
  } else if (codeStr === '-118' || codeStr === '-7' || descStr.includes('TIMED_OUT')) {
    title = t('error_connection_timed_out');
    message = t('error_connection_timed_out_desc');
  } else if (codeStr === '-106' || descStr.includes('INTERNET_DISCONNECTED')) {
    title = t('error_no_internet');
    message = t('error_no_internet_desc');
  } else if (codeStr === '-101' || descStr.includes('CONNECTION_RESET')) {
    title = t('error_connection_reset');
    message = t('error_connection_reset_desc');
  } else if (codeStr === '-109' || descStr.includes('ADDRESS_UNREACHABLE')) {
    title = t('error_address_unreachable');
    message = t('error_address_unreachable_desc');
  } else if (isCertificateErrorCode(codeStr, descStr)) {
    title = t('error_security_certificate');
    message = t('error_security_certificate_desc');
  } else if (descStr) {
    message = t('error_connection_failed', { reason: descStr });
  }

  const rawCode = code || desc ? `${desc || ''} ${code ? `(${code})` : ''}`.trim() : 'ERR_NAME_NOT_RESOLVED (-105)';
  // The retry target is untrusted input; it goes through a JavaScript string
  // literal that also survives HTML parsing so it can never close the script.
  const safeTargetUrl = jsStringLiteral(targetUrl || '');
  const safeDomain = escapeHtmlText(domain);
  const safeReason = escapeHtmlText(rawCode);
  const safeTitle = escapeHtmlText(title);
  const safeMessage = escapeHtmlText(message);

  const isCertificateError = isCertificateErrorCode(codeStr, descStr);
  const errorKind = isCertificateError ? 'certificate' : 'network';
  const detailsLabel = t('error_details_label');
  const continueWarning = t('error_continue_warning');
  let theme = 'dark';
  try { theme = getSetting('theme', 'dark') === 'light' ? 'light' : 'dark'; } catch (e) {}
  let lang = 'en-US';
  try { lang = i18n.normalizeLang(getSetting('language', 'en-US') || 'en-US'); } catch (e) {}

  const ERROR_PAGE_DATA_JSON = JSON.stringify({
    domain,
    title,
    message,
    reason: rawCode,
    targetUrl: targetUrl || '',
    kind: errorKind,
    isCertificateError: isCertificateError
  }).replace(/</g, '\\u003c');
  const iconSvg = isCertificateError
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 8.82a15 15 0 0 1 4.17-2.65"></path><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"></path><path d="M16 11.85a5 5 0 0 1 2.8 1.45"></path><path d="M5 13a10 10 0 0 1 5.17-2.69"></path><path d="M8.53 16.11a6 6 0 0 1 6.95 0"></path><line x1="12" y1="20" x2="12.01" y2="20"></line><line x1="2" y1="2" x2="22" y2="22"></line></svg>';
  const continueButton = isCertificateError
    ? `<button type="button" class="nb-btn error-continue-btn" id="btn-continue"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg><span>${escapeHtmlText(t('error_continue_anyway'))}</span></button>`
    : '';
  const certificateNotice = isCertificateError
    ? `<div class="error-notice" id="error-certificate-warning"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg><span>${escapeHtmlText(continueWarning)}</span></div>`
    : '';

  return `<!DOCTYPE html>
<html lang="${escapeHtmlText(lang)}" data-nb-surface="page" data-nb-theme="${theme}" data-error-kind="${errorKind}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${cspMeta(napturePageCsp())}
  <title>${safeDomain}</title>
  <style>
    @font-face { font-family: "Outfit"; font-style: normal; font-weight: 300 700; font-display: swap; src: url("fonts/outfit-latin-ext.woff2") format("woff2"); unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF; }
    @font-face { font-family: "Outfit"; font-style: normal; font-weight: 300 700; font-display: swap; src: url("fonts/outfit-latin.woff2") format("woff2"); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
    /* Tokens and components: napture/styles/design-system.css */
    ${getSharedThemeCss()}

    :root { color-scheme: dark; }
    html[data-nb-theme="light"] { color-scheme: light; }
    html, body { min-height: 100%; }
    body {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: var(--nb-space-9);
      font-family: "Outfit", var(--nb-font-sans);
      background: var(--nb-bg-app);
      color: var(--nb-text-primary);
      -webkit-font-smoothing: antialiased;
      user-select: none;
    }
    .error-card {
      width: 100%;
      max-width: 480px;
      padding: var(--nb-space-10);
      align-items: center;
      gap: 0;
      text-align: center;
      background: var(--nb-bg-card);
      border: 1px solid var(--nb-border);
      border-radius: 20px;
      box-shadow: none;
      backdrop-filter: blur(20px) saturate(150%);
      -webkit-backdrop-filter: blur(20px) saturate(150%);
    }
    .error-icon {
      display: flex;
      align-items: center;
      justify-content: center;
      margin-bottom: var(--nb-space-7);
      color: var(--nb-text-secondary);
    }
    body[data-error-kind="certificate"] .error-icon { color: var(--nb-danger); }
    .error-icon svg { width: 36px; height: 36px; }
    .domain-badge {
      display: inline-block;
      max-width: 100%;
      margin-bottom: var(--nb-space-5);
      padding: 4px 10px;
      border-radius: var(--nb-radius-md);
      background: var(--nb-bg-selected);
      color: var(--nb-accent);
      font-family: var(--nb-font-mono);
      font-size: var(--nb-text-sm);
      font-weight: var(--nb-weight-semibold);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .error-card h1 {
      margin: 0 0 var(--nb-space-4);
      font-family: "Outfit", var(--nb-font-display);
      font-size: var(--nb-text-2xl);
      font-weight: var(--nb-weight-semibold);
      line-height: var(--nb-leading-tight);
      letter-spacing: var(--nb-tracking-tight);
    }
    .error-message {
      margin: 0;
      max-width: 42ch;
      color: var(--nb-text-secondary);
      font-size: var(--nb-text-md);
      line-height: var(--nb-leading-relaxed);
    }
    .error-notice {
      display: flex;
      align-items: flex-start;
      gap: var(--nb-space-4);
      width: 100%;
      margin-top: var(--nb-space-7);
      padding: var(--nb-space-5) var(--nb-space-6);
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-lg);
      text-align: left;
      color: var(--nb-text-secondary);
      font-size: var(--nb-text-sm);
      line-height: var(--nb-leading-normal);
    }
    .error-notice svg { width: 16px; height: 16px; margin-top: 2px; flex-shrink: 0; color: var(--nb-warning); }
    .error-details {
      width: 100%;
      margin-top: var(--nb-space-8);
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-xl);
      text-align: left;
      overflow: hidden;
    }
    .error-details__header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--nb-space-4);
      padding: var(--nb-space-4) var(--nb-space-6);
      border-bottom: 1px solid var(--nb-border);
      color: var(--nb-text-muted);
      font-size: var(--nb-text-2xs);
      font-weight: var(--nb-weight-semibold);
      letter-spacing: var(--nb-tracking-wide);
      text-transform: uppercase;
    }
    .reason-box {
      padding: var(--nb-space-5) var(--nb-space-6);
      color: var(--nb-text-secondary);
      font-family: var(--nb-font-mono);
      font-size: var(--nb-text-sm);
      line-height: var(--nb-leading-normal);
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .error-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: var(--nb-space-4);
      width: 100%;
      margin-top: var(--nb-space-9);
    }
    .error-actions .nb-btn { text-decoration: none; }
    .error-continue-btn { color: var(--nb-warning); }
    .error-continue-btn:hover { color: var(--nb-warning); }
    @media (max-width: 520px) {
      body { padding: var(--nb-space-7); }
      .error-card { padding: var(--nb-space-8) var(--nb-space-7); }
      .error-actions { align-items: stretch; flex-direction: column; }
      .error-actions .nb-btn { width: 100%; }
    }
  </style>
</head>
<body data-error-kind="${errorKind}">
  <main class="error-card nb-card" role="main" aria-labelledby="error-title">
    <div class="error-icon">${iconSvg}</div>
    <div class="domain-badge" id="error-domain">${safeDomain}</div>
    <h1 id="error-title">${safeTitle}</h1>
    <p class="error-message" id="error-message">${safeMessage}</p>
    ${certificateNotice}
    <div class="error-details">
      <div class="error-details__header"><span>${escapeHtmlText(detailsLabel)}</span></div>
      <div class="reason-box" id="error-reason">${safeReason}</div>
    </div>
    <div class="error-actions">
      <button type="button" class="nb-btn nb-btn--primary" id="btn-retry"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"></path><polyline points="21 3 21 8 16 8"></polyline></svg><span>${escapeHtmlText(t('error_retry_connection'))}</span></button>
      ${continueButton}
    </div>
  </main>
  <script type="application/json" id="page-data">${ERROR_PAGE_DATA_JSON}</script>
  <script src="napture://pages/error-page.js"></script>
</body>
</html>`;
}

// Napture NetWatch warning screen. It is a napture:// page like the error page,
// so it loads offline and keeps the browser-chrome bridge for the buttons.
// Every value that comes from a URL is escaped for its context.
function buildNetWatchPage({ url: targetUrl, reason, brand, domain }) {
  let host = String(domain || '').trim().toLowerCase();
  if (!host && targetUrl) {
    try { host = new URL(targetUrl).hostname || ''; } catch (e) { host = ''; }
  }

  const reasonKey = ['blocklist', 'user-blocklist', 'lookalike', 'brand-login', 'scam-iframe'].includes(reason)
    ? reason
    : 'blocklist';
  const brandInfo = netwatch.getBrand(brand);
  const brandName = brandInfo ? brandInfo.display : '';
  const brandLabel = brandName || brand || 'a known brand';

  let title = t('netwatch_title_blocklist');
  let message = t('netwatch_msg_blocklist');
  let reasonText = t('netwatch_reason_blocklist');

  if (reasonKey === 'user-blocklist') {
    title = t('netwatch_title_user_blocklist');
    message = t('netwatch_msg_user_blocklist');
    reasonText = t('netwatch_reason_user_blocklist');
  } else if (reasonKey === 'lookalike') {
    title = brandName ? t('netwatch_title_lookalike', { brand: brandLabel }) : t('netwatch_title_blocklist');
    message = brandName ? t('netwatch_msg_lookalike', { brand: brandLabel }) : t('netwatch_msg_blocklist');
    reasonText = t('netwatch_reason_lookalike', { brand: brandLabel });
  } else if (reasonKey === 'brand-login') {
    title = brandName ? t('netwatch_title_brand_login', { brand: brandLabel }) : t('netwatch_title_blocklist');
    message = brandName ? t('netwatch_msg_brand_login', { brand: brandLabel }) : t('netwatch_msg_blocklist');
    reasonText = t('netwatch_reason_brand_login', { brand: brandLabel });
  } else if (reasonKey === 'scam-iframe') {
    title = t('netwatch_title_scam_iframe');
    message = t('netwatch_msg_scam_iframe');
    reasonText = t('netwatch_reason_scam_iframe');
  }

  const safeDomain = escapeHtmlText(host || t('error_unknown_target'));
  const safeTitle = escapeHtmlText(title);
  const safeMessage = escapeHtmlText(message);
  const safeReason = escapeHtmlText(reasonText);
  const safeKicker = escapeHtmlText(t('netwatch_page_title'));
  const safeBack = escapeHtmlText(t('netwatch_go_back'));
  const safeContinue = escapeHtmlText(t('netwatch_continue_anyway'));
  const safeConfirmText = escapeHtmlText(t('netwatch_confirm_text'));
  const safeConfirmYes = escapeHtmlText(t('netwatch_confirm_continue'));
  const safeConfirmCancel = escapeHtmlText(t('netwatch_confirm_cancel'));
  const safeDetailsLabel = escapeHtmlText(t('netwatch_detail_label'));

  let theme = 'dark';
  try { theme = getSetting('theme', 'dark') === 'light' ? 'light' : 'dark'; } catch (e) {}
  let lang = 'en-US';
  try { lang = i18n.normalizeLang(getSetting('language', 'en-US') || 'en-US'); } catch (e) {}

  const NETWATCH_PAGE_DATA_JSON = JSON.stringify({
    targetUrl: targetUrl || '',
    domain: host || '',
    reason: reasonKey,
    brand: brandName || ''
  }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="${escapeHtmlText(lang)}" data-nb-surface="page" data-nb-theme="${theme}" data-netwatch-reason="${reasonKey}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${cspMeta(napturePageCsp())}
  <title>${safeKicker} &mdash; ${safeDomain}</title>
  <style>
    @font-face { font-family: "Outfit"; font-style: normal; font-weight: 300 700; font-display: swap; src: url("fonts/outfit-latin-ext.woff2") format("woff2"); unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF; }
    @font-face { font-family: "Outfit"; font-style: normal; font-weight: 300 700; font-display: swap; src: url("fonts/outfit-latin.woff2") format("woff2"); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
    /* Tokens and components: napture/styles/design-system.css */
    ${getSharedThemeCss()}

    :root { color-scheme: dark; }
    html[data-nb-theme="light"] { color-scheme: light; }
    html, body { min-height: 100%; }
    body {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: var(--nb-space-9);
      font-family: "Outfit", var(--nb-font-sans);
      background: var(--nb-bg-app);
      color: var(--nb-text-primary);
      -webkit-font-smoothing: antialiased;
      user-select: none;
    }
    [hidden] { display: none !important; }
    .netwatch-card {
      width: 100%;
      max-width: 480px;
      padding: var(--nb-space-10);
      align-items: center;
      gap: 0;
      text-align: center;
      background: var(--nb-bg-card);
      border: 1px solid var(--nb-border);
      border-radius: 20px;
      box-shadow: none;
      backdrop-filter: blur(20px) saturate(150%);
      -webkit-backdrop-filter: blur(20px) saturate(150%);
    }
    .netwatch-kicker {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-bottom: var(--nb-space-6);
      color: var(--nb-danger);
      font-size: var(--nb-text-2xs);
      font-weight: var(--nb-weight-semibold);
      letter-spacing: var(--nb-tracking-wide);
      text-transform: uppercase;
    }
    .netwatch-kicker svg { width: 14px; height: 14px; }
    .netwatch-icon {
      display: flex;
      align-items: center;
      justify-content: center;
      margin-bottom: var(--nb-space-6);
      color: var(--nb-danger);
    }
    .netwatch-icon svg { width: 36px; height: 36px; }
    .domain-badge {
      display: inline-block;
      max-width: 100%;
      margin-bottom: var(--nb-space-5);
      padding: 4px 10px;
      border-radius: var(--nb-radius-md);
      background: var(--nb-bg-selected);
      color: var(--nb-accent);
      font-family: var(--nb-font-mono);
      font-size: var(--nb-text-sm);
      font-weight: var(--nb-weight-semibold);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .netwatch-card h1 {
      margin: 0 0 var(--nb-space-4);
      font-family: "Outfit", var(--nb-font-display);
      font-size: var(--nb-text-2xl);
      font-weight: var(--nb-weight-semibold);
      line-height: var(--nb-leading-tight);
      letter-spacing: var(--nb-tracking-tight);
    }
    .netwatch-message {
      margin: 0;
      max-width: 42ch;
      color: var(--nb-text-secondary);
      font-size: var(--nb-text-md);
      line-height: var(--nb-leading-relaxed);
    }
    .netwatch-details {
      width: 100%;
      margin-top: var(--nb-space-8);
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-xl);
      text-align: left;
      overflow: hidden;
    }
    .netwatch-details__header {
      padding: var(--nb-space-4) var(--nb-space-6);
      border-bottom: 1px solid var(--nb-border);
      color: var(--nb-text-muted);
      font-size: var(--nb-text-2xs);
      font-weight: var(--nb-weight-semibold);
      letter-spacing: var(--nb-tracking-wide);
      text-transform: uppercase;
    }
    .netwatch-reason-box {
      padding: var(--nb-space-5) var(--nb-space-6);
      color: var(--nb-text-secondary);
      font-size: var(--nb-text-sm);
      line-height: var(--nb-leading-normal);
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .netwatch-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: var(--nb-space-4);
      width: 100%;
      margin-top: var(--nb-space-9);
    }
    .netwatch-actions .nb-btn { text-decoration: none; }
    .netwatch-continue {
      padding: 4px 8px;
      border: none;
      background: none;
      color: var(--nb-text-muted);
      font: inherit;
      font-size: var(--nb-text-sm);
      text-decoration: underline;
      text-underline-offset: 2px;
      cursor: pointer;
    }
    .netwatch-continue:hover { color: var(--nb-text-secondary); }
    .netwatch-confirm {
      width: 100%;
      margin-top: var(--nb-space-6);
      padding: var(--nb-space-5) var(--nb-space-6);
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-lg);
      background: var(--nb-bg-elevated, var(--nb-bg-card));
      text-align: left;
    }
    .netwatch-confirm__text {
      margin: 0 0 var(--nb-space-5);
      color: var(--nb-text-secondary);
      font-size: var(--nb-text-sm);
      line-height: var(--nb-leading-normal);
    }
    .netwatch-confirm__actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: var(--nb-space-3);
    }
    .netwatch-confirm__actions .nb-btn { text-decoration: none; }
    @media (max-width: 520px) {
      body { padding: var(--nb-space-7); }
      .netwatch-card { padding: var(--nb-space-8) var(--nb-space-7); }
      .netwatch-actions { align-items: stretch; flex-direction: column; }
      .netwatch-actions .nb-btn { width: 100%; }
    }
  </style>
</head>
<body data-netwatch-reason="${reasonKey}">
  <main class="netwatch-card nb-card" role="main" aria-labelledby="netwatch-title">
    <div class="netwatch-kicker"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg><span>${safeKicker}</span></div>
    <div class="netwatch-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg></div>
    <div class="domain-badge" id="netwatch-domain">${safeDomain}</div>
    <h1 id="netwatch-title">${safeTitle}</h1>
    <p class="netwatch-message" id="netwatch-message">${safeMessage}</p>
    <div class="netwatch-details">
      <div class="netwatch-details__header"><span>${safeDetailsLabel}</span></div>
      <div class="netwatch-reason-box" id="netwatch-reason">${safeReason}</div>
    </div>
    <div class="netwatch-actions">
      <button type="button" class="nb-btn nb-btn--primary" id="btn-back"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg><span>${safeBack}</span></button>
      <button type="button" class="netwatch-continue" id="btn-continue">${safeContinue}</button>
    </div>
    <div class="netwatch-confirm" id="netwatch-confirm" hidden>
      <p class="netwatch-confirm__text" id="netwatch-confirm-text">${safeConfirmText}</p>
      <div class="netwatch-confirm__actions">
        <button type="button" class="nb-btn nb-btn--danger" id="btn-continue-confirm">${safeConfirmYes}</button>
        <button type="button" class="nb-btn" id="btn-continue-cancel">${safeConfirmCancel}</button>
      </div>
    </div>
  </main>
  <script type="application/json" id="page-data">${NETWATCH_PAGE_DATA_JSON}</script>
  <script src="napture://pages/netwatch-page.js"></script>
</body>
</html>`;
}

function setupProtocolHandlers(targetSession) {
  // Electron's module-level protocol object only serves the default session.
  // Container tabs run in their own persistent partition, so each partition
  // must register the same handlers or napture:// fails with ERR_FAILED.
  const protocolApi = targetSession && targetSession.protocol ? targetSession.protocol : protocol;
  try {
    protocolApi.handle('napture', handleCustomProtocolRequest);
  } catch (e) {
    console.error('Error setting napture protocol handler:', e);
  }
}

function buildWelcomePage() {
  let searchEngine = 'duckduckgo';
  try {
    searchEngine = getSetting('searchEngine', 'duckduckgo');
  } catch (e) {
    console.error('Error fetching search engine setting for welcome page:', e);
  }

  // The new tab page has its own search box, so it needs the snippets module
  // inline (it runs on napture:// rather than next to renderer/index.html) and
  // the user's snippet list embedded for .key resolution.
  let snippetsRaw = null;
  let snippetsCoreSource = '';
  try {
    snippetsRaw = getSetting('snippets', null);
    snippetsCoreSource = fs.readFileSync(path.join(__dirname, 'renderer', 'snippets-core.js'), 'utf8');
  } catch (e) {
    console.error('Error preparing snippets for welcome page:', e);
  }

  const engineUrls = {
    google: 'https://google.com/search',
    duckduckgo: 'https://duckduckgo.com/',
    bing: 'https://www.bing.com/search',
    brave: 'https://search.brave.com/search',
    ecosia: 'https://www.ecosia.org/search'
  };
  const searchBase = engineUrls[searchEngine] || engineUrls.duckduckgo;

  const WELCOME_PAGE_DATA_JSON = JSON.stringify({ snippets: snippetsRaw, searchBaseUrl: searchBase === 'https://duckduckgo.com/' ? 'https://duckduckgo.com/?q=' : searchBase + '?q=' }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${cspMeta(napturePageCsp({ connectNapture: true }))}
${'<title>' + t('new_tab') + '</title>'}
<style>
@font-face { font-family: "Outfit"; font-style: normal; font-weight: 300 700; font-display: swap; src: url("fonts/outfit-latin-ext.woff2") format("woff2"); unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF; }
@font-face { font-family: "Outfit"; font-style: normal; font-weight: 300 700; font-display: swap; src: url("fonts/outfit-latin.woff2") format("woff2"); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: "Outfit", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  background: transparent;
  color: #ffffff;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  user-select: none;
  overflow: hidden;
}
.page {
  width: 100%;
  max-width: 560px;
  padding: 0 1.5rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20px;
  transition: opacity 0.25s ease, transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}
.search-container {
  position: relative;
  width: 100%;
  will-change: transform, opacity;
  transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.22s ease;
}
.search-box {
  width: 100%;
  display: flex;
  align-items: center;
  background: rgba(18, 19, 26, 0.52);
  backdrop-filter: blur(20px) saturate(150%);
  -webkit-backdrop-filter: blur(20px) saturate(150%);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 12px;
  padding: 0 18px;
  height: 52px;
  gap: 14px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
  transition: border-color 0.25s ease, box-shadow 0.25s ease, transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
}
.search-box:focus-within {
  border-color: #7f8cff;
  box-shadow: 0 0 12px rgba(127, 140, 255, 0.3), 0 8px 24px rgba(0, 0, 0, 0.35);
}
.search-box svg {
  width: 18px;
  height: 18px;
  stroke: #a9b1d6;
  flex-shrink: 0;
}
.search-box input {
  flex: 1;
  background: none;
  border: none;
  outline: none;
  color: #ffffff;
  font-size: 1rem;
  font-family: inherit;
}
.search-box input::placeholder { color: #565f89; }
.search-container.fly-up {
  transform: translateY(-220px) scale(0.92);
  opacity: 0.1;
}
.page.exiting {
  opacity: 0;
  transform: translateY(-30px) scale(0.98);
}
.suggestions-box {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  right: 0;
  background: rgba(0, 0, 0, 0.7);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
  overflow: hidden;
  z-index: 100;
}
.suggestions-box.hidden { display: none; }
.sug-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 18px;
  font-size: 0.95rem;
  color: #a9b1d6;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.sug-item:hover, .sug-item.selected {
  background: #20212a;
  color: #ffffff;
}
.sug-item svg {
  width: 14px;
  height: 14px;
  stroke: #565f89;
  flex-shrink: 0;
}
</style>
</head>
<body>
<main class="page" id="page">
  <div class="search-container" id="sc">
${`    <form action="${searchBase}" method="GET" class="search-box" id="sf">`}
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="11" cy="11" r="8"></circle>
        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
      </svg>
${'      <input type="text" name="q" id="si" placeholder="' + t('welcome_search_placeholder') + '" autofocus autocomplete="off" spellcheck="false">'}
    </form>
    <div id="suggestions" class="suggestions-box hidden"></div>
  </div>
</main>
<script src="napture://pages/snippets-core.js"></script>
<script type="application/json" id="page-data">${WELCOME_PAGE_DATA_JSON}</script>
<script src="napture://pages/welcome-page.js"></script>
</body>
</html>`;
}

function buildAboutPage() {
  const { naptureVersion, newebChromiumVersion } = getAppVersions();
  const release = versioning.getVersionInfo(naptureVersion);
  const plainVersion = naptureVersion.replace(/^v/, '');
  const logoDataUrl = release.iconDataUrl || getLogoDataUrl();
  const logoImgSrc = logoDataUrl || 'napture://logo';
  const appName = versioning.escapeHtmlText(release.hasName ? release.displayName : 'Napture');
  const versionText = versioning.escapeHtmlText(plainVersion);

  return [
    '<!DOCTYPE html>',
    '<html lang="en" data-nb-surface="page">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    cspMeta(napturePageCsp()),
    '<title>' + t('about_napture') + '</title>',
    '<link rel="preconnect" href="https://fonts.googleapis.com">',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    '<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&display=swap" rel="stylesheet">',
    '<style>',
    '* { box-sizing: border-box; margin: 0; padding: 0; }',
    'body {',
    '  font-family: "Outfit", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;',
    '  background: transparent;',
    '  color: #ffffff;',
    '  min-height: 100vh;',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: center;',
    '  user-select: none;',
    '  padding: 1.5rem;',
    '}',
    '.about-card {',
    '  background: rgba(18, 19, 26, 0.52);',
    '  backdrop-filter: blur(20px) saturate(150%);',
    '  -webkit-backdrop-filter: blur(20px) saturate(150%);',
    '  border: 1px solid rgba(255, 255, 255, 0.08);',
    '  border-radius: 20px;',
    '  padding: 2.5rem;',
    '  width: 100%;',
    '  max-width: 480px;',
    '  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.4);',
    '  text-align: center;',
    '  display: flex;',
    '  flex-direction: column;',
    '  align-items: center;',
    '  transition: border-color 0.25s ease, box-shadow 0.25s ease;',
    '}',
    '.app-logo {',
    '  width: 80px;',
    '  height: 80px;',
    '  margin-bottom: 1.25rem;',
    '  object-fit: contain;',
    '  filter: drop-shadow(0 4px 12px rgba(127, 140, 255, 0.3));',
    '  transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);',
    '}',
    '.app-logo:hover {',
    '  transform: scale(1.05);',
    '}',
    '.app-name {',
    '  font-size: 1.8rem;',
    '  font-weight: 700;',
    '  color: #ffffff;',
    '  margin-bottom: 0.25rem;',
    '  letter-spacing: -0.5px;',
    '}',
    '.app-subtitle {',
    '  color: #565f89;',
    '  font-size: 0.95rem;',
    '  margin-bottom: 1.75rem;',
    '}',
    '.version-list {',
    '  width: 100%;',
    '  display: flex;',
    '  flex-direction: column;',
    '  gap: 12px;',
    '  margin-bottom: 1.75rem;',
    '}',
    '.version-item {',
    '  display: flex;',
    '  justify-content: space-between;',
    '  align-items: center;',
    '  background: transparent;',
    '  border: 1px solid rgba(255, 255, 255, 0.05);',
    '  padding: 12px 18px;',
    '  border-radius: 12px;',
    '  transition: background 0.2s ease, border-color 0.2s ease, transform 0.2s ease;',
    '}',
    '.version-item:hover {',
    '  background: rgba(255, 255, 255, 0.03);',
    '  border-color: rgba(127, 140, 255, 0.25);',
    '  transform: translateY(-1px);',
    '}',
    '.version-label {',
    '  font-size: 0.9rem;',
    '  color: #a9b1d6;',
    '  font-weight: 500;',
    '}',
    '.version-value {',
    '  font-size: 0.95rem;',
    '  color: #7f8cff;',
    '  font-weight: 600;',
    '  font-family: monospace, inherit;',
    '  background: rgba(127, 140, 255, 0.1);',
    '  padding: 4px 10px;',
    '  border-radius: 6px;',
    '}',
    '.btn-tech-details {',
    '  background: #242633;',
    '  color: #ffffff;',
    '  border: 1px solid rgba(255, 255, 255, 0.1);',
    '  border-radius: 10px;',
    '  padding: 9px 18px;',
    '  font-family: inherit;',
    '  font-size: 0.88rem;',
    '  font-weight: 500;',
    '  cursor: pointer;',
    '  margin-bottom: 1.5rem;',
    '  transition: background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, transform 0.15s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.2s ease;',
    '}',
    '.btn-tech-details:hover {',
    '  background: #2c2f3e;',
    '  border-color: #7f8cff;',
    '  color: #7f8cff;',
    '  box-shadow: 0 2px 10px rgba(127, 140, 255, 0.2);',
    '  transform: translateY(-1px);',
    '}',
    '.btn-tech-details:active {',
    '  transform: scale(0.97);',
    '}',
    '.footer-text {',
    '  color: #565f89;',
    '  font-size: 0.8rem;',
    '}',
    '</style>',
    '<style>',
    getSharedThemeCss(),
    '/* About sits on the same system-page canvas as Settings, History,\n       Downloads and Grimoire, so the chrome tint and light tokens apply. */',
    'body {',
    '  font-family: "Outfit", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;',
    '  background: var(--bg-app);',
    '  color: var(--text-primary);',
    '  min-height: 100vh;',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: center;',
    '  user-select: none;',
    '  padding: 1.5rem;',
    '}',
    '.about-card {',
    '  background: var(--nb-bg-card);',
    '  border-color: var(--border-color);',
    '  box-shadow: none;',
    '}',
    '.app-name { color: var(--text-primary); }',
    '.app-subtitle, .footer-text { color: var(--text-muted); }',
    '.version-item { border-color: var(--border-color); }',
    '.version-item:hover { background: var(--nb-bg-input-soft); border-color: var(--accent); }',
    '.version-label { color: var(--text-secondary); }',
    '.version-value { color: var(--accent); background: var(--nb-bg-selected); }',
    '.btn-tech-details { background: var(--bg-input); color: var(--text-primary); border-color: var(--border-color); }',
    '.btn-tech-details:hover { background: var(--bg-hover); border-color: var(--accent); color: var(--accent); box-shadow: none; }',
    '</style>',
    '</head>',
    '<body>',
    '<script src="napture://pages/about-page.js"></script>',
    '<div class="about-card">',
    '  <img src="' + versioning.escapeHtmlText(logoImgSrc) + '" alt="' + t('napture_logo') + '" class="app-logo">',
    '  <h1 class="app-name">' + appName + '</h1>',
    '  <p class="app-subtitle"></p>',
    '  <div class="version-list">',
    '    <div class="version-item">',
    '      <span class="version-label">' + t('about_napture_version') + '</span>',
    '      <span class="version-value">v' + versionText + '</span>',
    '    </div>',
    '    <div class="version-item">',
    '      <span class="version-label">Neweb-Chromium</span>',
    '      <span class="version-value">' + newebChromiumVersion + '</span>',
    '    </div>',
    '  </div>',
    '  <button class="btn-tech-details" id="btn-tech-details">' + t('about_technical_details') + '</button>',
    '  <p class="footer-text">&copy; Nebuff, Asumi Hoshino</p>',
    '</div>',
    // The page's CSP has no 'unsafe-inline', so the tint/material script is
    // loaded from a file like every other system page.
    '<script src="napture://pages/shared-ui.js"></script>',
    '</body>',
    '</html>'
  ].join('\n');
}

function buildKeyboardPage() {
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    cspMeta(napturePageCsp()),
    '<title>' + t('keyboard_shortcuts_page_title') + '</title>',
    '<link rel="preconnect" href="https://fonts.googleapis.com">',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    '<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&display=swap" rel="stylesheet">',
    '<style>',
    '* { box-sizing: border-box; margin: 0; padding: 0; }',
    'body {',
    '  font-family: "Outfit", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;',
    '  background: transparent;',
    '  color: #ffffff;',
    '  min-height: 100vh;',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: center;',
    '  user-select: none;',
    '  padding: 1.5rem;',
    '}',
    '@keyframes cardFadeIn {',
    '  from { opacity: 0; transform: translateY(8px) scale(0.98); }',
    '  to { opacity: 1; transform: translateY(0) scale(1); }',
    '}',
    '.shortcuts-card {',
    '  background: rgba(18, 19, 26, 0.52);',
    '  backdrop-filter: blur(20px) saturate(150%);',
    '  -webkit-backdrop-filter: blur(20px) saturate(150%);',
    '  border: 1px solid rgba(255, 255, 255, 0.08);',
    '  border-radius: 20px;',
    '  padding: 2.5rem;',
    '  width: 100%;',
    '  max-width: 520px;',
    '  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.4);',
    '  display: flex;',
    '  flex-direction: column;',
    '  gap: 1.5rem;',
    '  animation: cardFadeIn 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards;',
    '}',
    '.title-section {',
    '  text-align: center;',
    '}',
    '.shortcuts-title {',
    '  font-size: 1.6rem;',
    '  font-weight: 700;',
    '  color: #ffffff;',
    '  margin-bottom: 0.25rem;',
    '}',
    '.shortcuts-subtitle {',
    '  color: #565f89;',
    '  font-size: 0.9rem;',
    '}',
    '.section-header {',
    '  font-size: 0.85rem;',
    '  font-weight: 700;',
    '  text-transform: uppercase;',
    '  letter-spacing: 0.08em;',
    '  color: #7f8cff;',
    '  margin-bottom: 0.5rem;',
    '}',
    '.shortcut-list {',
    '  display: flex;',
    '  flex-direction: column;',
    '  gap: 8px;',
    '}',
    '.shortcut-item {',
    '  display: flex;',
    '  justify-content: space-between;',
    '  align-items: center;',
    '  background: transparent;',
    '  border: 1px solid rgba(255, 255, 255, 0.05);',
    '  padding: 10px 14px;',
    '  border-radius: 10px;',
    '  transition: background 0.2s ease, border-color 0.2s ease, transform 0.15s ease;',
    '}',
    '.shortcut-item:hover {',
    '  background: rgba(255, 255, 255, 0.03);',
    '  border-color: rgba(127, 140, 255, 0.2);',
    '  transform: translateX(3px);',
    '}',
    '.shortcut-label {',
    '  font-size: 0.9rem;',
    '  color: #a9b1d6;',
    '}',
    '.shortcut-keys {',
    '  display: flex;',
    '  align-items: center;',
    '  gap: 4px;',
    '}',
    'kbd {',
    '  background: #24283b;',
    '  border: 1px solid rgba(255, 255, 255, 0.12);',
    '  border-radius: 5px;',
    '  padding: 3px 8px;',
    '  font-family: inherit;',
    '  font-size: 0.8rem;',
    '  color: #bb9af7;',
    '  font-weight: 600;',
    '  transition: border-color 0.15s ease, background-color 0.15s ease;',
    '}',
    '.shortcut-item:hover kbd {',
    '  border-color: rgba(127, 140, 255, 0.3);',
    '  background: #282c42;',
    '}',
    '</style>',
    '</head>',
    '<body>',
    '<div class="shortcuts-card">',
    '  <div class="title-section">',
    '    <h1 class="shortcuts-title">' + t('shortcuts') + '</h1>',
    '    <p class="shortcuts-subtitle">' + t('shortcuts_subtitle') + '</p>',
    '  </div>',
    '  <div>',
    '    <div class="section-header">' + t('shortcuts_category_navigation') + '</div>',
    '    <div class="shortcut-list">',
    '      <div class="shortcut-item"><span class="shortcut-label">' + t('shortcuts_focus_address_bar') + '</span><div class="shortcut-keys"><kbd>Ctrl</kbd><span>+</span><kbd>L</kbd></div></div>',
    '      <div class="shortcut-item"><span class="shortcut-label">' + t('reload_page') + '</span><div class="shortcut-keys"><kbd>Ctrl</kbd><span>+</span><kbd>R</kbd></div></div>',
    '      <div class="shortcut-item"><span class="shortcut-label">' + t('shortcuts_go_back_forward') + '</span><div class="shortcut-keys"><kbd>Alt</kbd><span>+</span><kbd>←</kbd><span>/</span><kbd>→</kbd></div></div>',
    '    </div>',
    '  </div>',
    '  <div>',
    '    <div class="section-header">' + t('shortcuts_category_tabs') + '</div>',
    '    <div class="shortcut-list">',
    '      <div class="shortcut-item"><span class="shortcut-label">' + t('new_tab') + '</span><div class="shortcut-keys"><kbd>Ctrl</kbd><span>+</span><kbd>T</kbd></div></div>',
    '      <div class="shortcut-item"><span class="shortcut-label">' + t('shortcuts_close_active_tab') + '</span><div class="shortcut-keys"><kbd>Ctrl</kbd><span>+</span><kbd>W</kbd></div></div>',
    '      <div class="shortcut-item"><span class="shortcut-label">' + t('shortcuts_reopen_closed_tab') + '</span><div class="shortcut-keys"><kbd>Ctrl</kbd><span>+</span><kbd>Shift</kbd><span>+</span><kbd>T</kbd></div></div>',
    '      <div class="shortcut-item"><span class="shortcut-label">' + t('shortcuts_next_previous_tab') + '</span><div class="shortcut-keys"><kbd>Ctrl</kbd><span>+</span><kbd>Tab</kbd></div></div>',
    '    </div>',
    '  </div>',
    '</div>',
    '</body>',
    '</html>'
  ].join('\n');
}

function buildForceUpdatePage() {
  const FORCE_UPDATE_PAGE_DATA_JSON = JSON.stringify({
    force_update_api_unavailable: t('force_update_api_unavailable'),
    force_update_found_prefix: t('force_update_found_prefix'),
    force_update_new_version: t('force_update_new_version'),
    force_update_installing: t('force_update_installing'),
    force_update_check_failed: t('force_update_check_failed'),
    force_update_up_to_date: t('force_update_up_to_date'),
    force_update_error: t('force_update_error'),
    force_update_unknown_error: t('force_update_unknown_error')
  }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${cspMeta(napturePageCsp())}
${'<title>' + t('force_update_title') + '</title>'}
<style>
body {
  font-family: sans-serif;
  background: #12131a;
  color: #ffffff;
  padding: 2rem;
  margin: 0;
}
#status {
  font-size: 16px;
  line-height: 1.5;
}
</style>
</head>
<body>
${'  <div id="status">' + t('force_update_checking') + '</div>'}
  <script type="application/json" id="page-data">${FORCE_UPDATE_PAGE_DATA_JSON}</script>
  <script src="napture://pages/force-update-page.js"></script>
</body>
</html>`;
}

module.exports = {
  registerCustomProtocols,
  setupProtocolHandlers,
  buildWebErrorPage,
  buildNetWatchPage,
  buildForceUpdatePage,
  getRouteFromUrl,
  handleCustomProtocolRequest
};
