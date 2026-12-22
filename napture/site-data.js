// Per-site data helpers for Settings > Site settings.
//
// Everything here is pure so the main process only has to gather the per-host
// history summary, cookies and recorded permissions. Sites are grouped by hostname (the closest
// Chromium equivalent to an origin for cookie data), while every origin seen in
// history is kept so cache/storage clearing can target the exact schemes.

const DEFAULT_CONTAINER_ID = 'none';

const TRACKED_PERMISSIONS = [
  'camera', 'microphone', 'location', 'notifications', 'clipboard',
  'bluetooth', 'encrypted-media', 'nfc'
];

const PERMISSION_LABELS = {
  camera: 'Camera',
  microphone: 'Microphone',
  location: 'Location',
  notifications: 'Notifications',
  clipboard: 'Clipboard',
  bluetooth: 'Bluetooth',
  'encrypted-media': 'Encrypted Media',
  nfc: 'NFC'
};

const HOST_PATTERN = /^(\[[0-9a-fA-F:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)$/;

function normalizeHost(input) {
  if (typeof input !== 'string') return '';
  let value = input.trim();
  if (!value) return '';

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol === 'chrome-extension:') {
        const extensionId = parsed.hostname.toLowerCase();
        return /^[a-p]{32}$/.test(extensionId) ? extensionId : '';
      }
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
    if (parsed.protocol === 'chrome-extension:') {
      const extensionId = parsed.hostname.toLowerCase();
      return /^[a-p]{32}$/.test(extensionId) ? 'chrome-extension://' + extensionId : '';
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!parsed.hostname) return '';
    return parsed.origin.toLowerCase();
  } catch (e) {
    return '';
  }
}

// Permission records must name a full origin. A bare hostname (the old
// storage format) has no scheme or port, so it cannot safely match any origin.
// Extension pages use their chrome-extension:// origin for stored decisions.
function normalizePermissionOrigin(input) {
  if (typeof input !== 'string') return '';
  const value = input.trim();
  if (!/^(?:https?|chrome-extension):\/\//i.test(value)) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'chrome-extension:') {
      const extensionId = parsed.hostname.toLowerCase();
      return /^[a-p]{32}$/.test(extensionId) ? 'chrome-extension://' + extensionId : '';
    }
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
// user-facing, so media turns into camera and/or microphone, both clipboard
// APIs collapse into "clipboard", and Encrypted Media becomes one row.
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
    case 'bluetooth':
      return ['bluetooth'];
    // Electron reports the Encrypted Media Extensions API under this name.
    case 'mediaKeySystem':
      return ['encrypted-media'];
    case 'nfc':
      return ['nfc'];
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

// Permission records belong to the container that granted them, because a
// container's cookie jar and storage are isolated. The default profile keeps
// the plain origin key so profiles written before containers existed still load.
function permissionStoreKey(containerId, origin) {
  const id = String(containerId == null ? '' : containerId).trim() || DEFAULT_CONTAINER_ID;
  const normalizedOrigin = normalizePermissionOrigin(origin);
  if (!normalizedOrigin) return '';
  return id === DEFAULT_CONTAINER_ID ? normalizedOrigin : `${id}::${normalizedOrigin}`;
}

function parsePermissionStoreKey(key) {
  const raw = String(key == null ? '' : key);
  const match = /^([a-zA-Z0-9_-]{1,64})::(.*)$/.exec(raw);
  if (match) return { containerId: match[1], origin: match[2] };
  return { containerId: DEFAULT_CONTAINER_ID, origin: raw };
}

function permissionsForContainer(permissions, containerId) {
  const id = String(containerId == null ? '' : containerId).trim() || DEFAULT_CONTAINER_ID;
  const out = {};
  const source = permissions && typeof permissions === 'object' && !Array.isArray(permissions) ? permissions : {};
  for (const [key, record] of Object.entries(source)) {
    const parsed = parsePermissionStoreKey(key);
    if (parsed.containerId !== id) continue;
    const origin = normalizePermissionOrigin(parsed.origin);
    if (!origin) continue;
    out[origin] = record;
  }
  return out;
}

// Revoking one permission removes it only from the exact origin that was
// changed, leaving other schemes and ports on the same host untouched.
function removePermissionForOrigin(permissions, origin, permissionName, containerId = DEFAULT_CONTAINER_ID) {
  const normalizedOrigin = normalizePermissionOrigin(origin);
  const id = String(containerId == null ? '' : containerId).trim() || DEFAULT_CONTAINER_ID;
  const next = {};
  let removed = false;
  const source = permissions && typeof permissions === 'object' && !Array.isArray(permissions) ? permissions : {};
  for (const [key, record] of Object.entries(source)) {
    const parsed = parsePermissionStoreKey(key);
    const matchesOrigin = parsed.containerId === id && normalizedOrigin &&
      normalizePermissionOrigin(parsed.origin) === normalizedOrigin;
    if (matchesOrigin && record && typeof record === 'object' && record[permissionName]) {
      const copy = { ...record };
      delete copy[permissionName];
      removed = true;
      if (Object.keys(copy).length > 0) next[key] = copy;
      continue;
    }
    next[key] = record;
  }
  return { permissions: next, removed };
}

// Revoking one permission leaves the site's other decisions in place, under
// every origin record the site has in this container.
function removePermissionForHost(permissions, host, permissionName, containerId = DEFAULT_CONTAINER_ID) {
  const normalized = normalizeHost(host);
  const id = String(containerId == null ? '' : containerId).trim() || DEFAULT_CONTAINER_ID;
  const next = {};
  let removed = false;
  const source = permissions && typeof permissions === 'object' && !Array.isArray(permissions) ? permissions : {};
  for (const [key, record] of Object.entries(source)) {
    const parsed = parsePermissionStoreKey(key);
    const matchesSite = parsed.containerId === id && (!normalized || hostFromOrigin(parsed.origin) === normalized);
    if (matchesSite && record && typeof record === 'object' && record[permissionName]) {
      const copy = { ...record };
      delete copy[permissionName];
      removed = true;
      if (Object.keys(copy).length > 0) next[key] = copy;
      continue;
    }
    next[key] = record;
  }
  return { permissions: next, removed };
}

function removePermissionsForHost(permissions, host, containerId = DEFAULT_CONTAINER_ID) {
  const normalized = normalizeHost(host);
  const id = String(containerId == null ? '' : containerId).trim() || DEFAULT_CONTAINER_ID;
  const next = {};
  const removed = [];
  const source = permissions && typeof permissions === 'object' && !Array.isArray(permissions) ? permissions : {};
  for (const [key, record] of Object.entries(source)) {
    const parsed = parsePermissionStoreKey(key);
    if (parsed.containerId === id && (!normalized || hostFromOrigin(parsed.origin) === normalized)) {
      removed.push(key);
      continue;
    }
    next[key] = record;
  }
  return { permissions: next, removed };
}

// Ad and tracker blocker allowlist: hosts (and their subdomains) whose ads and
// trackers pass through untouched. Entries are stored as plain hostnames.
function normalizeAdBlockAllowlist(value) {
  const list = Array.isArray(value) ? value : [];
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    const host = normalizeHost(entry);
    if (!host || seen.has(host)) continue;
    seen.add(host);
    out.push(host);
  }
  return out;
}

function hostMatchesAllowlistEntry(host, entry) {
  const normalizedHost = normalizeHost(host);
  const normalizedEntry = normalizeHost(entry);
  if (!normalizedHost || !normalizedEntry) return false;
  return normalizedHost === normalizedEntry || normalizedHost.endsWith(`.${normalizedEntry}`);
}

function isHostAllowlisted(host, allowlist) {
  const normalizedHost = normalizeHost(host);
  if (!normalizedHost) return false;
  return normalizeAdBlockAllowlist(allowlist).some((entry) => hostMatchesAllowlistEntry(normalizedHost, entry));
}

function setHostAllowlisted(allowlist, host, allowlisted) {
  const entries = normalizeAdBlockAllowlist(allowlist);
  const normalizedHost = normalizeHost(host);
  if (!normalizedHost) return entries;
  if (allowlisted) {
    if (entries.some((entry) => hostMatchesAllowlistEntry(normalizedHost, entry))) return entries;
    entries.push(normalizedHost);
    return entries.sort();
  }
  return entries.filter((entry) => !hostMatchesAllowlistEntry(normalizedHost, entry));
}

// Merges the materialized history rollup with the two live Electron sources.
// Sites only appear when they actually have data or recorded activity, and
// recent use is the strongest sort key the browser knows.
function buildSiteSummaries({ historySites = null, cookieHosts = [], permissions = {}, adBlockAllowlist = [], blockAiHosts = [] } = {}) {
  const sites = new Map();
  const allowlist = normalizeAdBlockAllowlist(adBlockAllowlist);
  const blockAiHostSet = new Set();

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

  for (const allowedHost of allowlist) ensure(allowedHost);
  for (const entry of Array.isArray(blockAiHosts) ? blockAiHosts : []) {
    const host = normalizeHost(entry);
    if (!host) continue;
    blockAiHostSet.add(host);
    ensure(host);
  }

  const historyIndex = historySites instanceof Map ? historySites : new Map();
  for (const entry of historyIndex.values()) {
    if (!entry) continue;
    const host = normalizeHost(entry.host);
    if (!host) continue;
    const site = ensure(host);
    const entryOrigins = entry.origins instanceof Set || Array.isArray(entry.origins) ? entry.origins : [];
    for (const origin of entryOrigins) {
      const normalized = normalizeOrigin(origin);
      if (normalized) site.origins.add(normalized);
    }
    site.historyCount += Math.max(0, Number(entry.historyCount) || 0);
    const visited = Number(entry.historyLastVisit) || 0;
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
    const normalizedOrigin = normalizePermissionOrigin(origin);
    if (!normalizedOrigin) continue;
    const host = hostFromOrigin(normalizedOrigin);
    if (!host || !record || typeof record !== 'object') continue;
    const site = ensure(host);
    site.origins.add(normalizedOrigin);
    for (const [name, entry] of Object.entries(record)) {
      if (!PERMISSION_LABELS[name] || !entry || typeof entry !== 'object') continue;
      const updatedAt = Number(entry.updatedAt) || 0;
      const decision = entry.decision === 'block' ? 'block' : 'allow';
      const existing = site.permissions.find((permission) => (
        permission.name === name && permission.origin === normalizedOrigin
      ));
      if (existing) {
        if (updatedAt >= existing.updatedAt) {
          existing.decision = decision;
          existing.updatedAt = updatedAt;
        }
      } else {
        site.permissions.push({ name, label: PERMISSION_LABELS[name], decision, updatedAt, origin: normalizedOrigin });
      }
      site.lastUsed = Math.max(site.lastUsed, updatedAt);
    }
  }

  return Array.from(sites.values())
    .filter((site) => site.historyCount > 0 || site.cookieCount > 0 || site.permissions.length > 0 || isHostAllowlisted(site.host, allowlist) || blockAiHostSet.has(site.host))
    .map((site) => ({
      host: site.host,
      origins: Array.from(site.origins).sort(),
      historyCount: site.historyCount,
      historyLastVisit: site.historyLastVisit || null,
      cookieCount: site.cookieCount,
      lastUsed: site.lastUsed || null,
      adBlockAllowlisted: isHostAllowlisted(site.host, allowlist),
      permissions: site.permissions.sort(
        (a, b) => TRACKED_PERMISSIONS.indexOf(a.name) - TRACKED_PERMISSIONS.indexOf(b.name) ||
          String(a.origin || '').localeCompare(String(b.origin || ''))
      )
    }))
    .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0) || a.host.localeCompare(b.host));
}

module.exports = {
  DEFAULT_CONTAINER_ID,
  TRACKED_PERMISSIONS,
  PERMISSION_LABELS,
  normalizeHost,
  normalizeOrigin,
  normalizePermissionOrigin,
  normalizeAdBlockAllowlist,
  isHostAllowlisted,
  setHostAllowlisted,
  hostFromUrl,
  hostFromOrigin,
  permissionNamesForRequest,
  cookieMatchesHost,
  summarizeCookies,
  originsForHost,
  permissionStoreKey,
  parsePermissionStoreKey,
  permissionsForContainer,
  removePermissionForHost,
  removePermissionForOrigin,
  removePermissionsForHost,
  buildSiteSummaries
};
