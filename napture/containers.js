// Multi-account container storage and session helpers.
//
// Firefox container tabs are defined by a persistent cookie store
// (cookieStoreId) plus a small amount of presentation metadata. Electron's
// equivalent is a persistent Session partition, so a container here is just a
// stable id mapped to `persist:napture-container-<id>`.
//
// This module deliberately keeps no Electron import at module load time: the
// settings UI and tests can require it without an Electron app, while the main
// process passes its `session` module in when it actually needs a partition.

let i18n = null;
try {
  i18n = require('./i18n');
} catch (e) {
  i18n = null;
}

function t(key, params) {
  if (!i18n) return key;
  return typeof i18n.tr === 'function' ? i18n.tr(key, params) : i18n.t(key, 'en-US', params);
}

const DEFAULT_CONTAINER_ID = 'none';

const CONTAINER_COLORS = [
  '#4f7cff', // blue
  '#2fc7b5', // turquoise
  '#48b04f', // green
  '#e2b339', // yellow
  '#f18e32', // orange
  '#e05252', // red
  '#e75fa8', // pink
  '#9b64e8'  // purple
];

const CONTAINER_ICONS = [
  'circle', 'briefcase', 'lock', 'cart', 'heart',
  'home', 'star', 'plane', 'book', 'game'
];

const DEFAULT_CONTAINERS = [
  { id: 'personal', name: 'Personal', color: '#4f7cff', icon: 'circle' },
  { id: 'work', name: 'Work', color: '#f18e32', icon: 'briefcase' },
  { id: 'banking', name: 'Banking', color: '#48b04f', icon: 'lock' },
  { id: 'shopping', name: 'Shopping', color: '#e75fa8', icon: 'cart' }
];

const MAX_CONTAINERS = 30;
const MAX_NAME_LENGTH = 32;

function getSettingApi() {
  return require('./db/history');
}

function normalizeColor(value, fallbackIndex = 0) {
  const color = String(value || '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(color)) return color;
  return CONTAINER_COLORS[fallbackIndex % CONTAINER_COLORS.length];
}

function normalizeIcon(value) {
  const icon = String(value || '').trim().toLowerCase();
  return CONTAINER_ICONS.includes(icon) ? icon : CONTAINER_ICONS[0];
}

function normalizeContainerId(value) {
  const id = String(value == null ? '' : value).trim();
  if (!id || id === DEFAULT_CONTAINER_ID) return DEFAULT_CONTAINER_ID;
  return /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : DEFAULT_CONTAINER_ID;
}

function normalizeName(value, fallback = 'Container') {
  const name = String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
  return name || fallback;
}

function normalizeContainer(raw, index = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const id = normalizeContainerId(raw.id);
  if (id === DEFAULT_CONTAINER_ID) return null;
  return {
    id,
    name: normalizeName(raw.name, `Container ${index + 1}`),
    color: normalizeColor(raw.color, index),
    icon: normalizeIcon(raw.icon)
  };
}

function normalizeContainerList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  raw.forEach((item, index) => {
    const container = normalizeContainer(item, index);
    if (!container || seen.has(container.id)) return;
    seen.add(container.id);
    out.push(container);
  });
  return out.slice(0, MAX_CONTAINERS);
}

function readContainers() {
  const { getSetting, setSetting } = getSettingApi();
  const stored = getSetting('containers', null);
  if (stored === null || stored === undefined) {
    const seeded = DEFAULT_CONTAINERS.map((c) => ({ ...c }));
    try { setSetting('containers', seeded); } catch (e) {}
    return seeded;
  }
  return normalizeContainerList(stored);
}

function saveContainers(containers) {
  const { setSetting } = getSettingApi();
  const normalized = normalizeContainerList(containers);
  setSetting('containers', normalized);
  return normalized;
}

function getContainers() {
  return readContainers();
}

function getContainer(containerId) {
  const id = normalizeContainerId(containerId);
  if (id === DEFAULT_CONTAINER_ID) {
    return { id: DEFAULT_CONTAINER_ID, name: 'No Container', color: null, icon: 'circle' };
  }
  return getContainers().find((c) => c.id === id) || null;
}

function findContainerByName(name) {
  const needle = normalizeName(name).toLowerCase();
  return getContainers().find((c) => c.name.toLowerCase() === needle) || null;
}

function makeContainerId(name) {
  const base = normalizeName(name, 'container')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'container';
  const existing = new Set(getContainers().map((c) => c.id));
  let candidate = base;
  let counter = 2;
  while (existing.has(candidate)) {
    candidate = `${base}-${counter}`;
    counter++;
  }
  return candidate;
}

function createContainer(data = {}) {
  const containers = getContainers();
  if (containers.length >= MAX_CONTAINERS) {
    throw new Error(t('container_limit', { count: MAX_CONTAINERS }));
  }

  const name = normalizeName(data.name);
  if (!name) throw new Error(t('container_needs_name'));
  const duplicate = containers.find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (duplicate) throw new Error(t('container_name_exists', { name }));

  const container = {
    id: makeContainerId(name),
    name,
    color: normalizeColor(data.color, containers.length),
    icon: normalizeIcon(data.icon)
  };
  containers.push(container);
  saveContainers(containers);
  return container;
}

function updateContainer(containerId, patch = {}) {
  const id = normalizeContainerId(containerId);
  if (id === DEFAULT_CONTAINER_ID) throw new Error(t('container_default_readonly'));

  const containers = getContainers();
  const index = containers.findIndex((c) => c.id === id);
  if (index === -1) throw new Error(t('container_not_found'));

  const current = containers[index];
  let name = current.name;
  if (patch.name !== undefined) {
    name = normalizeName(patch.name, current.name);
    const duplicate = containers.find((c) => c.id !== id && c.name.toLowerCase() === name.toLowerCase());
    if (duplicate) throw new Error(t('container_name_exists', { name }));
  }

  const updated = {
    ...current,
    name,
    color: patch.color !== undefined ? normalizeColor(patch.color) : current.color,
    icon: patch.icon !== undefined ? normalizeIcon(patch.icon) : current.icon
  };
  containers[index] = updated;
  saveContainers(containers);
  return updated;
}

function readSites() {
  const { getSetting } = getSettingApi();
  const raw = getSetting('containerSites', {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const valid = new Set(getContainers().map((c) => c.id));
  const sites = {};
  for (const [site, containerId] of Object.entries(raw)) {
    const id = normalizeContainerId(containerId);
    if (id !== DEFAULT_CONTAINER_ID && valid.has(id)) sites[site] = id;
  }
  return sites;
}

function saveSites(sites) {
  const { setSetting } = getSettingApi();
  setSetting('containerSites', sites || {});
  return sites || {};
}

function deleteContainer(containerId) {
  const id = normalizeContainerId(containerId);
  if (id === DEFAULT_CONTAINER_ID) throw new Error(t('container_default_delete'));
  const containers = getContainers();
  const next = containers.filter((c) => c.id !== id);
  if (next.length === containers.length) throw new Error(t('container_not_found'));
  saveContainers(next);

  const sites = readSites();
  let changed = false;
  for (const site of Object.keys(sites)) {
    if (sites[site] === id) {
      delete sites[site];
      changed = true;
    }
  }
  if (changed) saveSites(sites);
  return true;
}

// Firefox matches a site assignment by its registrable domain. tldts is already
// present through the ad-blocker dependency; the fallback keeps this working if
// that package layout ever changes.
function siteKeyForUrl(url) {
  try {
    const parsed = new URL(String(url));
    if (!/^https?:$/.test(parsed.protocol)) return '';
    const host = String(parsed.hostname || '').toLowerCase().replace(/^www\./, '');
    if (!host || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) return host;
    try {
      const tldts = require('tldts-experimental');
      const domain = tldts.parse(host).domain;
      if (domain) return domain;
    } catch (e) {}
    const labels = host.split('.');
    return labels.length > 2 ? labels.slice(-2).join('.') : host;
  } catch (e) {
    return '';
  }
}

function getAssignedContainerId(url) {
  const site = siteKeyForUrl(url);
  if (!site) return DEFAULT_CONTAINER_ID;
  const sites = readSites();
  return normalizeContainerId(sites[site]);
}

// Accepts either a full URL or the bare site text people type into Settings
// (for example "example.com" or "www.example.com/path").
function siteKeyForInput(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const parsed = new URL(withScheme);
    if (!/^https?:$/.test(parsed.protocol)) return '';
    return siteKeyForUrl(withScheme);
  } catch (e) {
    return '';
  }
}

// A site assignment wins over the tab/container that opened the URL. Explicit
// user choices (for example an "Open in container" menu item) call the store
// directly and are not routed through this helper.
function resolveOpenContainerId(url, fallbackContainerId = DEFAULT_CONTAINER_ID) {
  const assigned = getAssignedContainerId(url);
  if (assigned !== DEFAULT_CONTAINER_ID) return assigned;
  const fallback = normalizeContainerId(fallbackContainerId);
  return fallback !== DEFAULT_CONTAINER_ID && getContainer(fallback) ? fallback : DEFAULT_CONTAINER_ID;
}

function setSiteContainer(urlOrSite, containerId) {
  const { getSetting } = getSettingApi();
  const site = siteKeyForInput(urlOrSite);
  if (!site) throw new Error('Only http(s) sites can be assigned to a container.');

  const sites = getSetting('containerSites', {});
  const next = (sites && typeof sites === 'object' && !Array.isArray(sites)) ? { ...sites } : {};
  const id = normalizeContainerId(containerId);
  if (id === DEFAULT_CONTAINER_ID) {
    delete next[site];
  } else {
    if (!getContainer(id)) throw new Error('Container not found.');
    next[site] = id;
  }
  saveSites(next);
  return { site, containerId: id === DEFAULT_CONTAINER_ID ? null : id };
}

function getContainerSites(containerId) {
  const id = normalizeContainerId(containerId);
  const sites = readSites();
  return Object.keys(sites).filter((site) => sites[site] === id).sort();
}

function getPartitionForContainer(containerId) {
  const id = normalizeContainerId(containerId);
  if (id === DEFAULT_CONTAINER_ID) return null;
  return `persist:napture-container-${id}`;
}

let sessionModule = null;

function setSessionModule(electronSession) {
  sessionModule = electronSession || null;
}

function getSessionForContainer(containerId) {
  const id = normalizeContainerId(containerId);
  if (!sessionModule) {
    throw new Error('Container sessions are not available before Electron is ready.');
  }
  if (id === DEFAULT_CONTAINER_ID) return sessionModule.defaultSession;
  return sessionModule.fromPartition(getPartitionForContainer(id));
}

function isContainerId(containerId) {
  return normalizeContainerId(containerId) !== DEFAULT_CONTAINER_ID;
}

module.exports = {
  DEFAULT_CONTAINER_ID,
  CONTAINER_COLORS,
  CONTAINER_ICONS,
  DEFAULT_CONTAINERS,
  normalizeContainerId,
  normalizeColor,
  normalizeIcon,
  normalizeName,
  siteKeyForUrl,
  siteKeyForInput,
  getContainers,
  getContainer,
  findContainerByName,
  createContainer,
  updateContainer,
  deleteContainer,
  readSites,
  getAssignedContainerId,
  resolveOpenContainerId,
  setSiteContainer,
  getContainerSites,
  getPartitionForContainer,
  setSessionModule,
  getSessionForContainer,
  isContainerId
};
