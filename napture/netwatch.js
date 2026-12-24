// Napture NetWatch checks.
//
// Pure, offline checks used by the main process, the tab preload and the tests:
// - a local list of known phishing, scam and typosquatted domains: a curated
//   list plus a bundled snapshot of the HaGeZi DNS blocklists;
// - the user's own local blocklist file;
// - embedded frames that point to a bad domain.
//
// Nothing here uses the network. The data lists ship in the app and the user
// blocklist is a plain text file on disk.

'use strict';

const fs = require('fs');
const path = require('path');

const KNOWN_DOMAINS_FILE = path.join(__dirname, 'data', 'netwatch-domains.txt');
const HAGEZI_DOMAINS_FILE = path.join(__dirname, 'data', 'netwatch-hagezi.txt');

const SAFE_DECISION = Object.freeze({ suspicious: false, reason: '', domain: '' });

let cachedKnownDomains = null;

function normalizeHost(host) {
  return String(host || '').trim().toLowerCase().replace(/\.+$/, '');
}

function isIpHost(host) {
  if (!host) return false;
  if (host.includes(':')) return true; // IPv6 (URL.hostname keeps the brackets)
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

// Only plain web URLs are checked. Returns the normalised host or ''.
function hostFromUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const value = rawUrl.trim();
  if (!value) return '';
  let parsed;
  try {
    parsed = new URL(value);
  } catch (e) {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  const host = normalizeHost(parsed.hostname);
  if (!host || isIpHost(host)) return '';
  return host;
}

// Canonical form used to compare a warning page with the request it grants.
// Returns '' for anything that is not a plain web URL.
function normalizeWebUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (e) {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  if (!parsed.hostname) return '';
  if (parsed.username || parsed.password) return '';
  parsed.hash = '';
  return parsed.href;
}

function isWebUrl(rawUrl) {
  return normalizeWebUrl(rawUrl) !== '';
}

// Plain text list format: one domain per line, optional "# comment".
// A trailing note after whitespace is ignored, like "paypa1.com extra".
function parseDomainList(text) {
  const domains = [];
  const seen = new Set();
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];
    const hash = line.indexOf('#');
    if (hash !== -1) line = line.slice(0, hash);
    line = line.trim();
    if (!line) continue;
    const space = line.search(/\s/);
    if (space !== -1) line = line.slice(0, space);
    const domain = normalizeHost(line);
    if (!domain || domain.indexOf('.') === -1) continue;
    if (/[\/:*?\\]/.test(domain)) continue;
    if (seen.has(domain)) continue;
    seen.add(domain);
    domains.push(domain);
  }
  return domains;
}

function readDomainsFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (e) {
    return '';
  }
}

// No path loads the full built-in catalog: the curated list plus the bundled
// HaGeZi snapshot. A path reads only that plain text list file.
function loadKnownDomains(filePath) {
  if (filePath) return parseDomainList(readDomainsFile(filePath));
  if (cachedKnownDomains) return cachedKnownDomains;
  const domains = [];
  const seen = new Set();
  for (const file of [KNOWN_DOMAINS_FILE, HAGEZI_DOMAINS_FILE]) {
    for (const domain of parseDomainList(readDomainsFile(file))) {
      if (seen.has(domain)) continue;
      seen.add(domain);
      domains.push(domain);
    }
  }
  cachedKnownDomains = domains;
  return domains;
}

function createCatalog(options = {}) {
  const knownDomains = options.knownDomains || loadKnownDomains();
  const userDomains = options.userDomains || [];
  return {
    known: knownDomains instanceof Set ? knownDomains : new Set(knownDomains),
    user: userDomains instanceof Set ? userDomains : new Set(userDomains)
  };
}

let defaultCatalog = null;
function getDefaultCatalog() {
  if (!defaultCatalog) defaultCatalog = createCatalog();
  return defaultCatalog;
}

// A listed domain also blocks its subdomains. Check each parent suffix of the
// host instead of walking the whole list, so a 100k+ domain list stays fast.
function hostMatchesList(host, domains) {
  if (!host || !domains) return false;
  const has = typeof domains.has === 'function'
    ? (candidate) => domains.has(candidate)
    : (candidate) => domains.includes(candidate);
  let candidate = host;
  while (candidate) {
    if (has(candidate)) return true;
    const dot = candidate.indexOf('.');
    if (dot === -1) break;
    candidate = candidate.slice(dot + 1);
  }
  return false;
}

function checkUrl(rawUrl, catalog) {
  const host = hostFromUrl(rawUrl);
  if (!host) return { ...SAFE_DECISION };
  const active = catalog || getDefaultCatalog();

  if (hostMatchesList(host, active.user)) {
    return { suspicious: true, reason: 'user-blocklist', domain: host };
  }
  if (hostMatchesList(host, active.known)) {
    return { suspicious: true, reason: 'blocklist', domain: host };
  }
  return { ...SAFE_DECISION };
}

// An embedded frame is blocked when its address is a known bad domain.
// Relative or non-web addresses are left alone.
function checkIframe(rawSrc, catalog) {
  const result = checkUrl(rawSrc, catalog);
  return { blocked: result.suspicious, ...result };
}

// The decision for a page the user is on. A bad domain wins. Otherwise a
// visible password input plus a bad embedded frame warns.
function evaluatePage({ url, hasPassword, hasBadIframe } = {}, catalog) {
  const result = checkUrl(url, catalog);
  if (result.suspicious) return { ...result, trigger: 'navigation' };

  if (hasPassword === true && hasBadIframe === true) {
    const host = hostFromUrl(url);
    if (host) {
      return {
        suspicious: true,
        reason: 'scam-iframe',
        domain: host,
        trigger: 'content'
      };
    }
  }

  return { ...SAFE_DECISION, trigger: '' };
}

function buildNetWatchPageUrl(targetUrl, decision = {}) {
  const params = new URLSearchParams();
  params.set('url', String(targetUrl || ''));
  params.set('reason', String(decision.reason || 'blocklist'));
  if (decision.domain) params.set('domain', String(decision.domain));
  if (decision.blockedFrame) params.set('frame', String(decision.blockedFrame));
  return `napture://netwatch?${params.toString()}`;
}

function parseNetWatchPageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (e) {
    return null;
  }
  if (parsed.protocol !== 'napture:') return null;
  const host = (parsed.hostname || parsed.host || '').toLowerCase();
  if (host !== 'netwatch') return null;
  return {
    targetUrl: parsed.searchParams.get('url') || '',
    reason: parsed.searchParams.get('reason') || 'blocklist',
    domain: parsed.searchParams.get('domain') || '',
    blockedFrame: parsed.searchParams.get('frame') || ''
  };
}

module.exports = {
  KNOWN_DOMAINS_FILE,
  HAGEZI_DOMAINS_FILE,
  SAFE_DECISION,
  normalizeHost,
  normalizeWebUrl,
  isWebUrl,
  hostFromUrl,
  parseDomainList,
  loadKnownDomains,
  createCatalog,
  hostMatchesList,
  checkUrl,
  checkIframe,
  evaluatePage,
  buildNetWatchPageUrl,
  parseNetWatchPageUrl
};
