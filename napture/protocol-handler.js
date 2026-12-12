// Custom URI protocol handler for napture:// and ne:// scheme routing

const { protocol, app } = require('electron');
const fs = require('fs');
const path = require('path');
const { buildSettingsPage } = require('./settings-ui');
const { buildHistoryPage } = require('./history-ui');
const { buildDownloadsPage } = require('./downloads-ui');
const { buildGrimoirePage } = require('./grimoire-ui');
const { getSetting, searchHistory, getBookmarks } = require('./db/history');
const { getSharedThemeCss, getSystemPageThemeScript } = require('./src/components/shared-ui');
const { buildDomainSuggestions, buildSuggestionList, fetchProviderSuggestions, isProviderSuggestionsEnabled } = require('./suggestions');
const i18n = require('./i18n');

function t(key, params) {
  let lang = 'en-US';
  try {
    lang = getSetting('language', 'en-US') || 'en-US';
  } catch (e) {
    lang = 'en-US';
  }
  return i18n.t(key, lang, params);
}

const { getLogoDataUrl, getAppVersions, isNeProtocolSupported } = require('./shared-utils');
const { resolveNeDomain } = require('./ne-resolver');
const http = require('http');
const https = require('https');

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
    'Referrer-Policy': 'no-referrer'
  };
}

// Both schemes deliberately keep CSP enforcement switched on. `bypassCSP`
// would let a document served from napture:// or ne:// ignore its own
// Content-Security-Policy, which turns any injection on an internal page into
// script execution in a privileged origin (those pages hold the browser-chrome
// IPC bridge), and would stop third-party ne:// sites from being able to
// protect themselves with a policy.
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

    if (isNeProtocolSupported()) {
      privilegedSchemes.push({
        scheme: 'ne',
        privileges: {
          standard: true,
          secure: true,
          supportFetchAPI: true,
          corsEnabled: true,
          stream: true
        }
      });
    }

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

    if (pathParts[0] === 'fonts') return 'fonts';

    const candidates = [];
    if (host && host !== 'napture' && host !== 'ne') candidates.push(host);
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
    }
  } catch (e) {}

  return 'welcome';
}

// napture://suggest answers with domains taken from the user's history and
// bookmarks, so only Napture's own internal pages may read it. The new-tab page
// is napture://welcome and therefore a different origin from napture://suggest,
// which is why a reflected Access-Control-Allow-Origin is still needed; a web
// page on https://... gets no CORS header and cannot see the response.
const INTERNAL_PAGE_HOSTS = new Set([
  'welcome', 'newtab', 'start', 'settings', 'history', 'about', 'keyboard',
  'shortcuts', 'downloads', 'grimoire', 'logo', 'error', 'suggest'
]);

function isInternalPageOrigin(origin) {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'napture:') return true;
    if (parsed.protocol === 'ne:') {
      return INTERNAL_PAGE_HOSTS.has((parsed.hostname || '').toLowerCase());
    }
    return false;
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
      const html = buildSettingsPage({ devMode: !app.isPackaged });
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

    // Default welcome / new tab page
    const html = buildWelcomePage();
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache'
      }
    });

  } catch (e) {
    console.error('Protocol handler error:', e);
    return new Response('Error: ' + e.message, { status: 500, headers: { 'Content-Type': 'text/plain' } });
  }
}

function proxyHttpRequest(targetUrl, request, customHost) {
  return new Promise((resolve, reject) => {
    try {
      const parsed = new URL(targetUrl);
      const isHttps = parsed.protocol === 'https:';
      const client = isHttps ? https : http;

      const headers = {};
      if (request.headers) {
        if (typeof request.headers.entries === 'function') {
          for (const [key, value] of request.headers.entries()) {
            const lower = key.toLowerCase();
            if (!['host', 'connection', 'content-length'].includes(lower)) {
              headers[key] = value;
            }
          }
        } else if (typeof request.headers === 'object') {
          for (const [key, value] of Object.entries(request.headers)) {
            const lower = key.toLowerCase();
            if (!['host', 'connection', 'content-length'].includes(lower)) {
              headers[key] = value;
            }
          }
        }
      }
      headers['host'] = customHost;
      headers['x-forwarded-proto'] = 'ne';

      const options = {
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: request.method || 'GET',
        headers: headers,
        timeout: 10000
      };

      const req = client.request(options, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const responseHeaders = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              v.forEach(val => responseHeaders.append(k, val));
            } else if (v) {
              responseHeaders.set(k, v);
            }
          }
          // A policy the origin did not send is not invented here. Injecting a
          // fallback CSP into third-party ne:// responses used to break sites
          // that rely on resources the fallback does not name (WebSockets in
          // particular) without adding any real restriction.
          resolve(new Response(buffer, {
            status: res.statusCode || 200,
            statusText: res.statusMessage || 'OK',
            headers: responseHeaders
          }));
        });
      });

      req.on('error', (err) => reject(err));
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Connection timed out to ' + targetUrl));
      });

      if (request.body && !['GET', 'HEAD'].includes(request.method)) {
        if (typeof request.arrayBuffer === 'function') {
          request.arrayBuffer().then(buf => {
            req.write(Buffer.from(buf));
            req.end();
          }).catch(() => req.end());
        } else {
          req.end();
        }
      } else {
        req.end();
      }
    } catch (e) {
      reject(e);
    }
  });
}

async function handleNeProtocolRequest(request) {
  if (!isNeProtocolSupported()) {
    return new Response('ne:// protocol is disabled in this build.', { status: 404, headers: { 'Content-Type': 'text/plain' } });
  }

  try {
    const url = new URL(request.url);
    const host = (url.hostname || url.host || '').toLowerCase();

    // Check if internal route
    if (!host || host === 'ne' || ['welcome', 'newtab', 'start', 'settings', 'about', 'history', 'keyboard', 'logo', 'suggest'].includes(host)) {
      return handleCustomProtocolRequest(request);
    }

    // Resolve authoritative Neweb domain
    try {
      const resolved = await resolveNeDomain(host);
      const targetUrl = `http://${resolved.target}:${resolved.port}${url.pathname}${url.search}`;
      const response = await proxyHttpRequest(targetUrl, request, host);
      return response;
    } catch (resolveErr) {
      console.warn(`[ne://] Resolution error for ${request.url}:`, resolveErr.message);
      const errorHtml = buildNeErrorPage(host, resolveErr.message);
      return new Response(errorHtml, {
        status: 502,
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }
  } catch (err) {
    console.error('ne protocol handler error:', err);
    return new Response('ne:// protocol error: ' + err.message, { status: 500, headers: { 'Content-Type': 'text/plain' } });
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
  } else if (codeStr.startsWith('-20') || descStr.includes('CERT_') || descStr.includes('SSL_')) {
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

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self' ne: file:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: http: https: napture: ne: file:; connect-src 'self' napture: http: https: ws: wss:;">
  <title>${safeDomain} — ${safeTitle}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background-color: #12131a;
      color: #ffffff;
      font-family: 'Inter', sans-serif;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .error-card {
      background: rgba(18, 19, 26, 0.58);
      backdrop-filter: blur(20px) saturate(150%);
      -webkit-backdrop-filter: blur(20px) saturate(150%);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 16px;
      padding: 36px 32px;
      max-width: 520px;
      width: 100%;
      text-align: center;
      box-shadow: 0 16px 40px rgba(0,0,0,0.5);
    }
    .icon-wrap {
      width: 56px;
      height: 56px;
      margin: 0 auto 20px;
      border-radius: 12px;
      background: rgba(247, 118, 142, 0.1);
      border: 1px solid rgba(247, 118, 142, 0.25);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #f7768e;
    }
    h1 { font-family: 'Outfit', sans-serif; font-size: 1.5rem; margin-bottom: 8px; }
    p { color: #a9b1d6; font-size: 0.95rem; margin-bottom: 20px; line-height: 1.5; }
    .domain-badge {
      display: inline-block;
      background: rgba(127, 140, 255, 0.1);
      color: #7f8cff;
      font-family: 'JetBrains Mono', monospace;
      padding: 4px 10px;
      border-radius: 6px;
      margin-bottom: 16px;
      border: 1px solid rgba(127, 140, 255, 0.2);
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .reason-box {
      background: #101118;
      border: 1px solid rgba(255,255,255,0.06);
      border-radius: 8px;
      padding: 12px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.8rem;
      color: #565f89;
      margin-bottom: 24px;
      text-align: left;
      word-break: break-all;
    }
    .btn-group { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-family: inherit;
      font-size: 0.88rem;
      font-weight: 600;
      padding: 9px 16px;
      border-radius: 8px;
      border: 1px solid transparent;
      cursor: pointer;
      text-decoration: none;
      transition: all 0.15s ease;
    }
    .btn-primary { background: #7f8cff; color: #fff; }
    .btn-primary:hover { background: #6c7af7; }
    .btn-warning {
      background: rgba(247, 118, 142, 0.15);
      color: #f7768e;
      border-color: rgba(247, 118, 142, 0.3);
    }
    .btn-warning:hover {
      background: rgba(247, 118, 142, 0.25);
      color: #ff8b9e;
      border-color: rgba(247, 118, 142, 0.5);
    }
    .btn-secondary { background: #1c1d28; color: #a9b1d6; border-color: rgba(255,255,255,0.08); }
    .btn-secondary:hover { color: #fff; background: #252636; }
  </style>
</head>
<body>
  <div class="error-card">
    <div class="icon-wrap">
      <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
    </div>
    <div class="domain-badge">${safeDomain}</div>
    <h1>${safeTitle}</h1>
    <p>${safeMessage}</p>
    <div class="reason-box">${safeReason}</div>
    <div class="btn-group">
      <button class="btn btn-primary" onclick="retry()">${t('error_retry_connection')}</button>
      <button class="btn btn-warning" onclick="continueAnyway()">${t('error_continue_anyway')}</button>
      <a href="napture://welcome" class="btn btn-secondary">${t('error_go_home')}</a>
    </div>
  </div>
  <script>
    function retry() {
      const target = ${safeTargetUrl};
      if (target) {
        window.location.href = target;
      } else {
        window.location.reload();
      }
    }

    async function continueAnyway() {
      const target = ${safeTargetUrl};
      if (!target) return;
      if (window.naptureAPI && typeof window.naptureAPI.allowCertificateError === 'function') {
        try {
          await window.naptureAPI.allowCertificateError(target);
        } catch (e) {}
      }
      window.location.href = target;
    }
  </script>
</body>
</html>`;
}

function buildNeErrorPage(domain, reason) {
  const safeDomain = escapeHtmlText(domain);
  const safeReason = escapeHtmlText(reason);
  const safeTitle = escapeHtmlText(t('error_site_unreachable'));
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self' ne: file:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: http: https: napture: ne: file:; connect-src 'self' napture: http: https: ws: wss:;">
  <title>ne://${safeDomain} — ${safeTitle}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background-color: #12131a;
      color: #ffffff;
      font-family: 'Inter', sans-serif;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .error-card {
      background: rgba(18, 19, 26, 0.58);
      backdrop-filter: blur(20px) saturate(150%);
      -webkit-backdrop-filter: blur(20px) saturate(150%);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 16px;
      padding: 36px 32px;
      max-width: 520px;
      width: 100%;
      text-align: center;
      box-shadow: 0 16px 40px rgba(0,0,0,0.5);
    }
    .icon-wrap {
      width: 56px;
      height: 56px;
      margin: 0 auto 20px;
      border-radius: 12px;
      background: rgba(247, 118, 142, 0.1);
      border: 1px solid rgba(247, 118, 142, 0.25);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #f7768e;
    }
    h1 { font-family: 'Outfit', sans-serif; font-size: 1.5rem; margin-bottom: 8px; }
    p { color: #a9b1d6; font-size: 0.95rem; margin-bottom: 20px; }
    .domain-badge {
      display: inline-block;
      background: rgba(127, 140, 255, 0.1);
      color: #7f8cff;
      font-family: 'JetBrains Mono', monospace;
      padding: 4px 10px;
      border-radius: 6px;
      margin-bottom: 16px;
      border: 1px solid rgba(127, 140, 255, 0.2);
    }
    .reason-box {
      background: #101118;
      border: 1px solid rgba(255,255,255,0.06);
      border-radius: 8px;
      padding: 12px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.8rem;
      color: #565f89;
      margin-bottom: 24px;
      text-align: left;
      word-break: break-all;
    }
    .btn-group { display: flex; gap: 12px; justify-content: center; }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-family: inherit;
      font-size: 0.88rem;
      font-weight: 600;
      padding: 9px 16px;
      border-radius: 8px;
      border: 1px solid transparent;
      cursor: pointer;
      text-decoration: none;
      transition: all 0.15s ease;
    }
    .btn-primary { background: #7f8cff; color: #fff; }
    .btn-primary:hover { background: #6c7af7; }
    .btn-secondary { background: #1c1d28; color: #a9b1d6; border-color: rgba(255,255,255,0.08); }
    .btn-secondary:hover { color: #fff; background: #252636; }
  </style>
</head>
<body>
  <div class="error-card">
    <div class="icon-wrap">
      <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
    </div>
    <div class="domain-badge">ne://${safeDomain}</div>
    <h1>${safeTitle}</h1>
    <p>${escapeHtmlText(t('error_ne_unreachable_desc'))}</p>
    <div class="reason-box">${safeReason}</div>
    <div class="btn-group">
      <button class="btn btn-primary" onclick="window.location.reload()">${t('error_retry_connection')}</button>
      <a href="napture://welcome" class="btn btn-secondary">${t('error_go_home')}</a>
    </div>
  </div>
</body>
</html>`;
}

function setupProtocolHandlers(targetSession) {
  // Electron's module-level protocol object only serves the default session.
  // Container tabs run in their own persistent partition, so each partition
  // must register the same handlers or napture:// / ne:// fail with ERR_FAILED.
  const protocolApi = targetSession && targetSession.protocol ? targetSession.protocol : protocol;
  try {
    protocolApi.handle('napture', handleCustomProtocolRequest);
  } catch (e) {
    console.error('Error setting napture protocol handler:', e);
  }
  if (isNeProtocolSupported()) {
    try {
      protocolApi.handle('ne', handleNeProtocolRequest);
    } catch (e) {
      console.error('Error setting ne protocol handler:', e);
    }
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

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'self\' ne: file:; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'; font-src \'self\' data:; img-src \'self\' data: blob: http: https: napture: ne: file:; connect-src \'self\' napture: http: https: ws: wss:;">',
    '<title>' + t('new_tab') + '</title>',
    '<style>',
    '@font-face { font-family: "Outfit"; font-style: normal; font-weight: 300 700; font-display: swap; src: url("fonts/outfit-latin-ext.woff2") format("woff2"); unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF; }',
    '@font-face { font-family: "Outfit"; font-style: normal; font-weight: 300 700; font-display: swap; src: url("fonts/outfit-latin.woff2") format("woff2"); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }',
    '* { box-sizing: border-box; margin: 0; padding: 0; }',
    'body {',
    '  font-family: "Outfit", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;',
    '  background: transparent;',
    '  color: #ffffff;',
    '  min-height: 100vh;',
    '  display: flex;',
    '  flex-direction: column;',
    '  align-items: center;',
    '  justify-content: center;',
    '  user-select: none;',
    '  overflow: hidden;',
    '}',
    '.page {',
    '  width: 100%;',
    '  max-width: 560px;',
    '  padding: 0 1.5rem;',
    '  display: flex;',
    '  flex-direction: column;',
    '  align-items: center;',
    '  gap: 20px;',
    '  transition: opacity 0.25s ease, transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);',
    '}',
    '.search-container {',
    '  position: relative;',
    '  width: 100%;',
    '  will-change: transform, opacity;',
    '  transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.22s ease;',
    '}',
    '.search-box {',
    '  width: 100%;',
    '  display: flex;',
    '  align-items: center;',
    '  background: rgba(18, 19, 26, 0.52);',
    '  backdrop-filter: blur(20px) saturate(150%);',
    '  -webkit-backdrop-filter: blur(20px) saturate(150%);',
    '  border: 1px solid rgba(255, 255, 255, 0.08);',
    '  border-radius: 12px;',
    '  padding: 0 18px;',
    '  height: 52px;',
    '  gap: 14px;',
    '  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);',
    '  transition: border-color 0.25s ease, box-shadow 0.25s ease, transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);',
    '}',
    '.search-box:focus-within {',
    '  border-color: #7f8cff;',
    '  box-shadow: 0 0 12px rgba(127, 140, 255, 0.3), 0 8px 24px rgba(0, 0, 0, 0.35);',
    '}',
    '.search-box svg {',
    '  width: 18px;',
    '  height: 18px;',
    '  stroke: #a9b1d6;',
    '  flex-shrink: 0;',
    '}',
    '.search-box input {',
    '  flex: 1;',
    '  background: none;',
    '  border: none;',
    '  outline: none;',
    '  color: #ffffff;',
    '  font-size: 1rem;',
    '  font-family: inherit;',
    '}',
    '.search-box input::placeholder { color: #565f89; }',
    '.search-container.fly-up {',
    '  transform: translateY(-220px) scale(0.92);',
    '  opacity: 0.1;',
    '}',
    '.page.exiting {',
    '  opacity: 0;',
    '  transform: translateY(-30px) scale(0.98);',
    '}',
    '.suggestions-box {',
    '  position: absolute;',
    '  top: calc(100% + 8px);',
    '  left: 0;',
    '  right: 0;',
    '  background: rgba(0, 0, 0, 0.7);',
    '  backdrop-filter: blur(20px);',
    '  -webkit-backdrop-filter: blur(20px);',
    '  border: 1px solid rgba(255, 255, 255, 0.1);',
    '  border-radius: 12px;',
    '  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);',
    '  overflow: hidden;',
    '  z-index: 100;',
    '}',
    '.suggestions-box.hidden { display: none; }',
    '.sug-item {',
    '  display: flex;',
    '  align-items: center;',
    '  gap: 12px;',
    '  padding: 11px 18px;',
    '  font-size: 0.95rem;',
    '  color: #a9b1d6;',
    '  cursor: pointer;',
    '  transition: background 0.15s ease, color 0.15s ease;',
    '}',
    '.sug-item:hover, .sug-item.selected {',
    '  background: #20212a;',
    '  color: #ffffff;',
    '}',
    '.sug-item svg {',
    '  width: 14px;',
    '  height: 14px;',
    '  stroke: #565f89;',
    '  flex-shrink: 0;',
    '}',
    '</style>',
    '</head>',
    '<body>',
    '<main class="page" id="page">',
    '  <div class="search-container" id="sc">',
    `    <form action="${searchBase}" method="GET" class="search-box" id="sf">`,
    '      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">',
    '        <circle cx="11" cy="11" r="8"></circle>',
    '        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>',
    '      </svg>',
    '      <input type="text" name="q" id="si" placeholder="' + t('welcome_search_placeholder') + '" autofocus autocomplete="off" spellcheck="false">',
    '    </form>',
    '    <div id="suggestions" class="suggestions-box hidden"></div>',
    '  </div>',
    '</main>',
    '<script>',
    snippetsCoreSource,
    '</script>',
    '<script>',
    'var snippetList = window.NaptureSnippets ? window.NaptureSnippets.parseList(' + JSON.stringify(snippetsRaw) + ') : [];',
    'var input = document.getElementById("si");',
    'var form = document.getElementById("sf");',
    'var sugBox = document.getElementById("suggestions");',
    'var page = document.getElementById("page");',
    'var sc = document.getElementById("sc");',
    'var selectedIndex = -1;',
    'var currentSuggestions = [];',
    'var isSubmitting = false;',
    'function submitQuery(q) {',
    '  if (!q || isSubmitting) return;',
    '  var snippetTarget = window.NaptureSnippets ? window.NaptureSnippets.resolve(q, snippetList) : null;',
    '  if (snippetTarget) {',
    '    isSubmitting = true;',
    '    if (sugBox) sugBox.classList.add("hidden");',
    '    if (sc) sc.classList.add("fly-up");',
    '    if (page) page.classList.add("exiting");',
    '    setTimeout(function() { window.location.href = snippetTarget; }, 200);',
    '    return;',
    '  }',
    '  isSubmitting = true;',
    '  var targetUrl = q;',
    '  if (/^[a-zA-Z0-9+-.]+:\\/\\//.test(q)) {',
    '    targetUrl = q;',
    '  } else if (/^(about|settings|keyboard|shortcuts|welcome|start|newtab)$/i.test(q)) {',
    '    targetUrl = "napture://" + q + "/";',
    '  } else if (/^([\\w-]+\\.)+[\\w-]+([\\/].*)?$/i.test(q) && q.indexOf(" ") === -1) {',
    '    targetUrl = "https://" + q;',
    '  } else {',
    `    var searchBaseUrl = "${searchBase === 'https://duckduckgo.com/' ? 'https://duckduckgo.com/?q=' : searchBase + '?q='}";`,
    '    targetUrl = searchBaseUrl + encodeURIComponent(q);',
    '  }',
    '  if (sugBox) sugBox.classList.add("hidden");',
    '  if (sc) sc.classList.add("fly-up");',
    '  if (page) page.classList.add("exiting");',
    '  setTimeout(function() {',
    '    window.location.href = targetUrl;',
    '  }, 200);',
    '}',
    'form.addEventListener("submit", function(e) {',
    '  e.preventDefault();',
    '  if (selectedIndex >= 0 && currentSuggestions[selectedIndex]) {',
    '    submitQuery(currentSuggestions[selectedIndex]);',
    '  } else {',
    '    submitQuery(input.value.trim());',
    '  }',
    '});',
    'var debounceTimer;',
    'var inlinePrefix = "";',
    'function clearInlineCompletion() {',
    '  inlinePrefix = "";',
    '  if (sugBox) sugBox.innerHTML = "";',
    '  if (sugBox) sugBox.classList.add("hidden");',
    '  currentSuggestions = [];',
    '  selectedIndex = -1;',
    '}',
    'function applyInlineCompletion(typed, suggestion) {',
    '  if (typeof suggestion !== "string") return;',
    '  var domain = suggestion.trim();',
    '  if (!domain || domain.length <= typed.length) return;',
    '  if (domain.slice(0, typed.length).toLowerCase() !== typed.toLowerCase()) return;',
    '  // Only a bare host can be appended inline; engine phrases stay in the list.',
    '  if (domain.indexOf(".") === -1 || /[\\s/]/.test(domain) || domain.indexOf("://") !== -1) return;',
    '  inlinePrefix = typed;',
    '  input.value = typed + domain.slice(typed.length);',
    '  try { input.setSelectionRange(typed.length, input.value.length); } catch (e) {}',
    '}',
    'function acceptInlineCompletion() {',
    '  if (!inlinePrefix) return;',
    '  inlinePrefix = "";',
    '  try {',
    '    var end = input.value.length;',
    '    input.setSelectionRange(end, end);',
    '  } catch (err) {}',
    '}',
    'input.addEventListener("input", function(e) {',
    '  clearTimeout(debounceTimer);',
    '  var typed = input.value;',
    '  var val = typed.trim();',
    '  // Spaces are allowed so multi-word queries can ask for engine suggestions.',
    '  if (!val || val.indexOf("://") !== -1 || val.indexOf("/") !== -1 || /^(about|settings|keyboard|shortcuts|welcome|start|newtab|history)$/i.test(val)) {',
    '    clearInlineCompletion();',
    '    return;',
    '  }',
    '  var snippetMatches = (val.charAt(0) === "." && window.NaptureSnippets) ? window.NaptureSnippets.suggestions(val, snippetList) : [];',
    '  if (snippetMatches.length > 0) {',
    '    inlinePrefix = "";',
    '    currentSuggestions = snippetMatches;',
    '    renderSuggestions();',
    '    return;',
    '  }',
    '  clearInlineCompletion();',
    '  if (e && e.inputType && e.inputType.indexOf("delete") === 0) return;',
    '  debounceTimer = setTimeout(function() {',
    '    fetch("napture://suggest?q=" + encodeURIComponent(val))',
    '      .then(function(res) { return res.json(); })',
    '      .then(function(data) {',
    '        if (input.value !== typed) return;',
    '        var list = (data && Array.isArray(data[1])) ? data[1].filter(function(s) { return typeof s === "string" && s.trim(); }) : [];',
    '        currentSuggestions = list;',
    '        selectedIndex = -1;',
    '        if (list.length > 0) renderSuggestions();',
    '        // The first entry is a domain completion when history had a match.',
    '        applyInlineCompletion(typed, list[0]);',
    '      })',
    '      .catch(function() {});',
    '  }, 60);',
    '});',
    'function renderSuggestions() {',
    '  if (currentSuggestions.length === 0) {',
    '    sugBox.innerHTML = "";',
    '    sugBox.classList.add("hidden");',
    '    selectedIndex = -1;',
    '    return;',
    '  }',
    '  sugBox.innerHTML = "";',
    '  currentSuggestions.forEach(function(sug, idx) {',
    '    var item = document.createElement("div");',
    '    item.className = "sug-item" + (idx === selectedIndex ? " selected" : "");',
    '    item.innerHTML = \'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg><span>\' + escapeHtml(sug) + \'</span>\';',
    '    item.addEventListener("mousedown", function(e) {',
    '      e.preventDefault();',
    '      input.value = sug;',
    '      submitQuery(sug);',
    '    });',
    '    sugBox.appendChild(item);',
    '  });',
    '  sugBox.classList.remove("hidden");',
    '}',
    'function escapeHtml(str) {',
    '  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\'/g, "&#039;");',
    '}',
    'input.addEventListener("keydown", function(e) {',
    '  if (inlinePrefix && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "Tab" || e.key === "ArrowRight")) {',
    '    e.preventDefault();',
    '    acceptInlineCompletion();',
    '    return;',
    '  }',
    '  if (e.key === "ArrowDown") {',
    '    if (currentSuggestions.length > 0) {',
    '      e.preventDefault();',
    '      selectedIndex = (selectedIndex + 1) % currentSuggestions.length;',
    '      input.value = currentSuggestions[selectedIndex];',
    '      renderSuggestions();',
    '    }',
    '  } else if (e.key === "ArrowUp") {',
    '    if (currentSuggestions.length > 0) {',
    '      e.preventDefault();',
    '      selectedIndex = (selectedIndex - 1 + currentSuggestions.length) % currentSuggestions.length;',
    '      input.value = currentSuggestions[selectedIndex];',
    '      renderSuggestions();',
    '    }',
    '  } else if (e.key === "Escape") {',
    '    if (inlinePrefix) {',
    '      var prefix = inlinePrefix;',
    '      clearInlineCompletion();',
    '      input.value = prefix;',
    '      try { input.setSelectionRange(prefix.length, prefix.length); } catch (err) {}',
    '    } else {',
    '      sugBox.classList.add("hidden");',
    '    }',
    '  }',
    '});',
    'document.addEventListener("click", function(e) {',
    '  if (!form.contains(e.target) && !sugBox.contains(e.target)) {',
    '    sugBox.classList.add("hidden");',
    '  }',
    '});',
    'window.addEventListener("pageshow", function(e) {',
    '  isSubmitting = false;',
    '  inlinePrefix = "";',
    '  if (sc) sc.classList.remove("fly-up");',
    '  if (page) page.classList.remove("exiting");',
    '  if (input) {',
    '    input.value = "";',
    '    input.focus();',
    '  }',
    '});',
    'window.__naptureResume = function() {',
    '  if (input) {',
    '    input.focus();',
    '  }',
    '};',
    '</script>',
    '</body>',
    '</html>'
  ].join('\n');
}

function buildAboutPage() {
  const { naptureVersion, newebChromiumVersion } = getAppVersions();
  const logoDataUrl = getLogoDataUrl();
  const logoImgSrc = logoDataUrl || 'napture://logo';

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'self\' ne: file:; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\' https://fonts.googleapis.com; font-src \'self\' https://fonts.gstatic.com data:; img-src \'self\' data: blob: http: https: napture: ne: file:; connect-src \'self\' napture: http: https: ws: wss:;">',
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
    '<script>document.documentElement.setAttribute(\'data-nb-surface\', \'page\');</script>',
    '<div class="about-card">',
    '  <img src="' + logoImgSrc + '" alt="' + t('napture_logo') + '" class="app-logo">',
    '  <h1 class="app-name">Napture</h1>',
    '  <p class="app-subtitle"></p>',
    '  <div class="version-list">',
    '    <div class="version-item">',
    '      <span class="version-label">' + t('about_napture_version') + '</span>',
    '      <span class="version-value">v' + naptureVersion.replace(/^v/, '') + '</span>',
    '    </div>',
    '    <div class="version-item">',
    '      <span class="version-label">Neweb-Chromium</span>',
    '      <span class="version-value">' + newebChromiumVersion + '</span>',
    '    </div>',
    '  </div>',
    '  <button class="btn-tech-details" onclick="window.location.href=\'napture://settings#about\'">' + t('about_technical_details') + '</button>',
    '  <p class="footer-text">&copy; Nebuff, Asumi Hoshino</p>',
    '</div>',
    getSystemPageThemeScript(),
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
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<title>' + t('force_update_title') + '</title>',
    '<style>',
    'body {',
    '  font-family: sans-serif;',
    '  background: #12131a;',
    '  color: #ffffff;',
    '  padding: 2rem;',
    '  margin: 0;',
    '}',
    '#status {',
    '  font-size: 16px;',
    '  line-height: 1.5;',
    '}',
    '</style>',
    '</head>',
    '<body>',
    '  <div id="status">' + t('force_update_checking') + '</div>',
    '  <script>',
    '    (function() {',
    '      const statusEl = document.getElementById("status");',
    '',
    '      async function runForceUpdate() {',
    '        if (!window.naptureAPI || !window.naptureAPI.checkForUpdates) {',
    '          if (statusEl) statusEl.textContent = ' + JSON.stringify(t('force_update_api_unavailable')) + ';',
    '          return;',
    '        }',
    '',
    '        try {',
    '          const res = await window.naptureAPI.checkForUpdates();',
    '          if (res && res.updateAvailable) {',
    '            if (statusEl) statusEl.textContent = ' + JSON.stringify(t('force_update_found_prefix')) + ' + (res.version || ' + JSON.stringify(t('force_update_new_version')) + ') + ' + JSON.stringify(t('force_update_installing')) + ';',
    '            if (window.naptureAPI.installUpdate) {',
    '              await window.naptureAPI.installUpdate();',
    '            }',
    '          } else if (res && res.error) {',
    '            if (statusEl) statusEl.textContent = ' + JSON.stringify(t('force_update_check_failed')) + ' + res.error;',
    '          } else {',
    '            if (statusEl) statusEl.textContent = ' + JSON.stringify(t('force_update_up_to_date')) + ';',
    '          }',
    '        } catch (err) {',
    '          if (statusEl) statusEl.textContent = ' + JSON.stringify(t('force_update_error')) + ' + (err && err.message ? err.message : ' + JSON.stringify(t('force_update_unknown_error')) + ');',
    '        }',
    '      }',
    '',
    '      if (document.readyState === "loading") {',
    '        document.addEventListener("DOMContentLoaded", runForceUpdate);',
    '      } else {',
    '        runForceUpdate();',
    '      }',
    '    })();',
    '  </script>',
    '</body>',
    '</html>'
  ].join('\n');
}

module.exports = {
  registerCustomProtocols,
  setupProtocolHandlers,
  buildWebErrorPage,
  buildForceUpdatePage,
  getRouteFromUrl,
  handleCustomProtocolRequest
};
