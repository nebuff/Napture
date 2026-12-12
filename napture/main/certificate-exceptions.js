// Certificate exceptions last for one navigation.
// A main-frame certificate failure is recorded for its tab. The "Continue
// anyway" button can then allow exactly one later navigation to the same
// hostname; the hostname comes from the failed request, never from the page.
// Nothing here is persisted, so the warning comes back next time.

const DEFAULT_FAILURE_TTL_MS = 2 * 60 * 1000;
const DEFAULT_GRANT_TTL_MS = 2 * 60 * 1000;

// Only plain web URLs can be continued. A page string such as javascript:,
// file:, data: or napture:// is refused instead of being parsed loosely.
function parseWebUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch (e) {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;
  if (parsed.username || parsed.password) return null;
  return parsed;
}

function createCertificateExceptions(options = {}) {
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const failureTtlMs = options.failureTtlMs || DEFAULT_FAILURE_TTL_MS;
  const grantTtlMs = options.grantTtlMs || DEFAULT_GRANT_TTL_MS;

  // webContents id -> { hostname, origin, at }
  const failures = new Map();
  // webContents id -> { hostname, at }
  const grants = new Map();

  function prune() {
    const current = now();
    for (const [id, entry] of failures) {
      if (current - entry.at > failureTtlMs) failures.delete(id);
    }
    for (const [id, entry] of grants) {
      if (current - entry.at > grantTtlMs) grants.delete(id);
    }
  }

  // Called when the main frame fails with a certificate error.
  function recordFailure(webContentsId, url) {
    if (webContentsId === null || webContentsId === undefined) return false;
    const parsed = parseWebUrl(url);
    if (!parsed) return false;
    failures.set(webContentsId, {
      hostname: parsed.hostname.toLowerCase(),
      origin: parsed.origin,
      at: now()
    });
    return true;
  }

  // Called by the error page. It only says "continue"; the host that gets the
  // exception is the one that actually failed.
  function grantForSender(webContentsId, targetUrl) {
    prune();
    if (webContentsId === null || webContentsId === undefined) return false;
    const failure = failures.get(webContentsId);
    if (!failure) return false;
    const target = parseWebUrl(targetUrl);
    if (!target) return false;
    if (target.hostname.toLowerCase() !== failure.hostname) return false;
    grants.set(webContentsId, { hostname: failure.hostname, at: now() });
    failures.delete(webContentsId);
    return true;
  }

  // Called from the certificate-error listener. True at most once per grant.
  function allowOnce(webContentsId, url) {
    prune();
    if (webContentsId === null || webContentsId === undefined) return false;
    const grant = grants.get(webContentsId);
    if (!grant) return false;
    const parsed = parseWebUrl(url);
    if (!parsed || parsed.hostname.toLowerCase() !== grant.hostname) return false;
    grants.delete(webContentsId);
    return true;
  }

  function clear() {
    failures.clear();
    grants.clear();
  }

  return {
    recordFailure,
    grantForSender,
    allowOnce,
    clear,
    hasGrant: (webContentsId) => grants.has(webContentsId),
    hasFailure: (webContentsId) => failures.has(webContentsId)
  };
}

module.exports = { createCertificateExceptions, parseWebUrl };
