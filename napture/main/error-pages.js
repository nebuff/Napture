// Error screens are served from napture://error/network so they still work
// when the site cannot be reached. The failed URL remains the tab's public
// identity: the address bar, security badge, reload action, history and
// session save all read through these helpers instead of exposing the internal
// napture:// error route.

const { parseNetWatchPageUrl } = require('../netwatch');

function isCertificateErrorCode(code, desc) {
  const text = String(desc || '');
  const numeric = Number(code);
  return (Number.isFinite(numeric) && numeric <= -200 && numeric > -300)
    || text.includes('CERT_')
    || text.includes('SSL_');
}

function buildErrorPageUrl(targetUrl, code, desc) {
  return `napture://error/network?url=${encodeURIComponent(String(targetUrl || ''))}&code=${encodeURIComponent(String(code == null ? '' : code))}&desc=${encodeURIComponent(String(desc || ''))}`;
}

function parseErrorPageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (e) {
    return null;
  }
  if (parsed.protocol !== 'napture:') return null;
  const host = (parsed.hostname || parsed.host || '').toLowerCase();
  if (host !== 'error') return null;
  const targetUrl = parsed.searchParams.get('url') || '';
  const code = parsed.searchParams.get('code') || '';
  const desc = parsed.searchParams.get('desc') || '';
  return {
    targetUrl,
    code,
    desc,
    isCertificateError: isCertificateErrorCode(code, desc)
  };
}

// The visible address of a tab. An error or NetWatch page keeps the URL that
// was blocked or failed.
function getDisplayUrl(rawUrl) {
  const errorPage = parseErrorPageUrl(rawUrl);
  if (errorPage && errorPage.targetUrl) return errorPage.targetUrl;
  const netwatchPage = parseNetWatchPageUrl(rawUrl);
  if (netwatchPage && netwatchPage.targetUrl) return netwatchPage.targetUrl;
  return rawUrl || '';
}

function getWebContentsDisplayUrl(webContents, fallback = '') {
  let raw = '';
  try {
    raw = webContents && typeof webContents.getURL === 'function' ? (webContents.getURL() || '') : '';
  } catch (e) {
    raw = '';
  }
  const display = getDisplayUrl(raw);
  return display || fallback || '';
}

// What Reload or Retry must load from an error page. Only web pages are valid.
function getErrorPageRetryTarget(rawUrl) {
  const errorPage = parseErrorPageUrl(rawUrl);
  if (!errorPage || !errorPage.targetUrl) return '';
  let parsed;
  try {
    parsed = new URL(errorPage.targetUrl);
  } catch (e) {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  if (!parsed.hostname) return '';
  return errorPage.targetUrl;
}

function securityStateForUrl(rawUrl) {
  const errorPage = parseErrorPageUrl(rawUrl);
  if (!errorPage) return '';
  return errorPage.isCertificateError ? 'certificate-error' : 'connection-error';
}

module.exports = {
  isCertificateErrorCode,
  buildErrorPageUrl,
  parseErrorPageUrl,
  getDisplayUrl,
  getWebContentsDisplayUrl,
  getErrorPageRetryTarget,
  securityStateForUrl
};
