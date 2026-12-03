// Per-site data helpers for Settings > Site settings.
//
// Everything here is pure so the main process only has to gather history rows,
// cookies and recorded permissions. Sites are grouped by hostname (the closest
// Chromium equivalent to an origin for cookie data), while every origin seen in
// history is kept so cache/storage clearing can target the exact schemes.

const TRACKED_PERMISSIONS = ['camera', 'microphone', 'location', 'notifications', 'clipboard'];

const PERMISSION_LABELS = {
  camera: 'Camera',
  microphone: 'Microphone',
  location: 'Location',
  notifications: 'Notifications',
  clipboard: 'Clipboard'
};

const HOST_PATTERN = /^(\[[0-9a-fA-F:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)$/;

function normalizeHost(input) {
  if (typeof input !== 'string') return '';
  let value = input.trim();
  if (!value) return '';

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      value = parsed.hostname;
    } catch (e) {
      return '';
    }
  } else if (value.startsWith('//')) {
    value = value.slice(2);
  }

  // Drop credentials, port, path, query and fragment from a bare host input.
  // A leading dot is how cookies mark a domain as valid for subdomains.
  value = value.replace(/^[^@/]*@/, '').split(/[/?#]/)[0];
  value = value.replace(/:\d+$/, '');
  value = value.toLowerCase().replace(/^\.+/, '').replace(/\.$/, '');
  return HOST_PATTERN.test(value) ? value : '';
}

function hostFromUrl(url) {
  if (typeof url !== 'string') return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.hostname.toLowerCase();
  } catch (e) {
    return '';
  }
}

function normalizeOrigin(input) {
  if (typeof input !== 'string') return '';
  const value = input.trim();
  if (!value) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!parsed.hostname) return '';
    return parsed.origin.toLowerCase();
  } catch (e) {
    return '';
  }
}

function hostFromOrigin(origin) {
  return hostFromUrl(normalizeOrigin(origin));
}

// Electron reports one permission request per API, but a site's data record is
// user-facing, so media turns into camera and/or microphone and both clipboard
// APIs collapse into "clipboard".
function permissionNamesForRequest(permission, details) {
  switch (permission) {
    case 'media': {
      const types = Array.isArray(details && details.mediaTypes) ? details.mediaTypes : [];
      const names = [];
      if (types.length === 0 || types.includes('video')) names.push('camera');
      if (types.length === 0 || types.includes('audio')) names.push('microphone');
      return names;
    }
    case 'geolocation':
      return ['location'];
    case 'notifications':
      return ['notifications'];
    case 'clipboard-read':
    case 'clipboard-write':
    case 'clipboard-sanitized-write':
      return ['clipboard'];
    default:
      return [];
  }
}

// A cookie set on example.com is site data for www.example.com too, because the
// browser sends it there. The reverse is not true.
function cookieMatchesHost(domain, host) {
  const cookieHost = String(domain || '').replace(/^\./, '').toLowerCase();
  const siteHost = String(host || '').toLowerCase();
  if (!cookieHost || !siteHost) return false;
  return siteHost === cookieHost || siteHost.endsWith(`.${cookieHost}`);
}

function summarizeCookies(cookies) {
  const counts = new Map();
  for (const cookie of Array.isArray(cookies) ? cookies : []) {
    const host = normalizeHost(cookie && cookie.domain);
    if (!host) continue;
    counts.set(host, (counts.get(host) || 0) + 1);
  }
  return Array.from(counts, ([host, count]) => ({ host, count }));
}

// Both schemes are included so a site visited over http and https is cleared in
// one pass; any origin seen in history is added with its own port.
function originsForHost(host, extraOrigins = []) {
  const normalized = normalizeHost(host);
  if (!normalized) return [];
  const origins = new Set([`http://${normalized}`, `https://${normalized}`]);
  for (const origin of Array.isArray(extraOrigins) ? extraOrigins : []) {
    const parsed = normalizeOrigin(origin);
    if (parsed && hostFromOrigin(parsed) === normalized) origins.add(parsed);
  }
  return Array.from(origins);
}

function removePermissionsForHost(permissions, host) {
  const normalized = normalizeHost(host);
  const next = {};
  const removed = [];
  const source = permissions && typeof permissions === 'object' && !Array.isArray(permissions) ? permissions : {};
  for (const [origin, record] of Object.entries(source)) {
    if (!normalized || hostFromOrigin(origin) === normalized) {
      removed.push(origin);
      continue;
    }
    next[origin] = record;
  }
  return { permissions: next, removed };
}

// Merges the three sources into the rows the Settings page renders. Sites only
// appear when they actually have data or recorded activity, and recent use is
// the strongest sort key the browser knows.
function buildSiteSummaries({ historyRows = [], cookieHosts = [], permissions = {} } = {}) {
  const sites = new Map();

  function ensure(host) {
    if (!sites.has(host)) {
      sites.set(host, {
        host,
        origins: new Set(),
        historyCount: 0,
        historyLastVisit: 0,
        cookieCount: 0,
        lastUsed: 0,
        permissions: []
      });
    }
    return sites.get(host);
  }

  for (const row of Array.isArray(historyRows) ? historyRows : []) {
    const host = hostFromUrl(row && row.url);
    if (!host) continue;
    const site = ensure(host);
    const origin = normalizeOrigin(row.url);
    if (origin) site.origins.add(origin);
    site.historyCount += 1;
    const visited = Number(row.last_visited_timestamp) || 0;
    site.historyLastVisit = Math.max(site.historyLastVisit, visited);
    site.lastUsed = Math.max(site.lastUsed, visited);
  }

  for (const entry of Array.isArray(cookieHosts) ? cookieHosts : []) {
    const host = normalizeHost(entry && entry.host);
    if (!host) continue;
    const count = Math.max(0, Number(entry.count) || 0);
    if (count > 0) ensure(host).cookieCount += count;
  }

  const permissionStore = permissions && typeof permissions === 'object' && !Array.isArray(permissions) ? permissions : {};
  for (const [origin, record] of Object.entries(permissionStore)) {
    const host = hostFromOrigin(origin);
    if (!host || !record || typeof record !== 'object') continue;
    const site = ensure(host);
    const normalizedOrigin = normalizeOrigin(origin);
    if (normalizedOrigin) site.origins.add(normalizedOrigin);
    for (const [name, entry] of Object.entries(record)) {
      if (!PERMISSION_LABELS[name] || !entry || typeof entry !== 'object') continue;
      const updatedAt = Number(entry.updatedAt) || 0;
      const decision = entry.decision === 'block' ? 'block' : 'allow';
      const existing = site.permissions.find((permission) => permission.name === name);
      if (existing) {
        // The same permission may be stored under both http and https origins.
        if (updatedAt >= existing.updatedAt) {
          existing.decision = decision;
          existing.updatedAt = updatedAt;
        }
      } else {
        site.permissions.push({ name, label: PERMISSION_LABELS[name], decision, updatedAt });
      }
      site.lastUsed = Math.max(site.lastUsed, updatedAt);
    }
  }

  return Array.from(sites.values())
    .filter((site) => site.historyCount > 0 || site.cookieCount > 0 || site.permissions.length > 0)
    .map((site) => ({
      host: site.host,
      origins: Array.from(site.origins).sort(),
      historyCount: site.historyCount,
      historyLastVisit: site.historyLastVisit || null,
      cookieCount: site.cookieCount,
      lastUsed: site.lastUsed || null,
      permissions: site.permissions.sort(
        (a, b) => TRACKED_PERMISSIONS.indexOf(a.name) - TRACKED_PERMISSIONS.indexOf(b.name)
      )
    }))
    .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0) || a.host.localeCompare(b.host));
}

module.exports = {
  TRACKED_PERMISSIONS,
  PERMISSION_LABELS,
  normalizeHost,
  normalizeOrigin,
  hostFromUrl,
  hostFromOrigin,
  permissionNamesForRequest,
  cookieMatchesHost,
  summarizeCookies,
  originsForHost,
  removePermissionsForHost,
  buildSiteSummaries
};
