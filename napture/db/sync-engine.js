'use strict';

// Napture Sync v2 engine.
// No accounts. Two computers link with a typed link code. Every local change
// is an entry with a server-assigned number. Entries are encrypted on this
// computer before they leave; the key is derived from the link code and stays
// local. The server is a dumb locker with one pair row and encrypted waiting
// pieces.

const crypto = require('crypto');
const os = require('os');
const syncCrypto = require('./sync-crypto');
const { buildUserAgent } = require('../user-agent');

let declaredVersions = null;
try {
  declaredVersions = require('../../versions.json');
} catch (e) {}

// Same builder the browser uses for its own pages. The sync client always
// identifies itself as Napture with its version, host and OS.
function defaultSyncUserAgent() {
  let appVersion = '';
  try {
    const electron = require('electron');
    if (electron && electron.app && typeof electron.app.getVersion === 'function') {
      appVersion = electron.app.getVersion();
    }
  } catch (e) {}
  const version = (declaredVersions && declaredVersions.napture) || appVersion || '';
  const chromiumVersion = process.versions.chrome || (declaredVersions && declaredVersions.chromiumVersion) || undefined;
  return buildUserAgent({ chromiumVersion, version, includeNapture: true });
}

const DEFAULT_SERVER_URL = 'https://sync.napture.xyz/api';
const OLD_LINK_MESSAGE = 'This link was made with an older version of Napture. Link the computers again.';
const FIRST_SYNC_ENTRY_BATCH = 100;
const FIRST_SYNC_HISTORY_PAGE = 500;
const FIRST_SYNC_DECRYPT_CHUNK = 50;
const ENTRY_BATCH_LIMIT = 100;
const PULL_PAGE_LIMIT = 500;
const ENTRY_BATCH_MAX_BYTES = 4 * 1024 * 1024;
const BACKGROUND_SYNC_INTERVAL_MS = 15000;
const SERVER_BODY_LIMIT_BYTES = 8 * 1024 * 1024;
const FIRST_SYNC_RESUME_VERSION = 1;
const MAX_ENTRY_NUMBER = 100000000;
const FIRST_SYNC_MAX_STAGED_ENTRIES = 50000;
const FIRST_SYNC_MAX_STAGED_BYTES = 64 * 1024 * 1024;

const KEYS = {
  pairId: 'sync_pair_id',
  key: 'sync_key',
  deviceId: 'sync_device_id',
  deviceSecret: 'sync_device_secret',
  deviceName: 'sync_device_name',
  peerName: 'sync_peer_name',
  serverUrl: 'sync_server_url',
  pendingLink: 'sync_pending_link',
  linkedAt: 'sync_linked_at',
  lastSyncedAt: 'sync_last_synced_at',
  appliedNumber: 'sync_applied_number',
  entryNumber: 'sync_entry_number',
  itemVersions: 'sync_item_versions',
  outbox: 'sync_outbox',
  baseline: 'sync_baseline',
  firstSyncChoice: 'sync_first_sync_choice',
  firstSyncDone: 'sync_first_sync_done',
  firstSyncResume: 'sync_first_sync_resume',
  unlinked: 'sync_unlinked',
  unlinkedReason: 'sync_unlinked_reason',
  linkVersion: 'sync_link_version',
  extensionsList: 'sync_extensions_list',
  confirmPending: 'sync_confirm_pending',
  lastIssue: 'sync_last_issue',
  lastError: 'sync_last_error'
};

// Settings that Napture Sync may copy between computers. New keys must be
// added here on purpose. Everything else stays local only, including keys
// added in later versions.
const SYNCABLE_SETTING_KEYS = new Set([
  // Appearance and layout
  'profileName',
  'theme',
  'panelLayout',
  'customPanelLayouts',
  'toolbarLayout',
  'sidebarBottomLayout',
  'sidebarWidth',
  'sidebarCollapsed',
  'sidePageWidth',
  'dynamicBackground',
  'customBackgroundRules',
  'forceDarkMode',
  'roundedCorners',
  'enableAnimations',
  'showHomeBtn',
  'homeUrl',
  'defaultZoom',
  'folderHoverOpen',
  'openFolderInMenu',
  'switchToExistingTab',
  'fontFamily',
  'fontSize',
  'showFullUrl',
  'addressSuggestions',
  'inlineAutocomplete',
  'searchEngine',
  'sendNaptureUserAgent',
  'startupMode',
  'customStartupUrl',
  'askSaveLocation',
  'showDownloadsOverlay',
  'language',
  'spellCheck',
  'offerTranslate',
  'memorySaver',
  'memoryTarget',
  'batterySaver',
  'performanceMode',
  'hardwareAcceleration',
  'liveCaptions',
  'caretBrowsing',
  'highContrastOutline',
  'snippets',
  // Containers and their per-site rules
  'containers',
  'containerSites',
  // Privacy, security, DNS, network and update settings set in Settings
  'safeBrowsing',
  'blockCookies',
  'cookiePopups',
  'doNotTrack',
  'httpsOnly',
  'adBlock',
  'adBlockAllowlist',
  'customFilters',
  'netwatch',
  'blockAi',
  'blockAiFeatures',
  'blockAiGroup',
  'blockAiSites',
  'secureDns',
  'secureDnsEnabled',
  'customDohUrl',
  'dnsOverHttpsMode',
  'dnsProvider',
  'customDnsPrimary',
  'customDnsSecondary',
  'networkLimiterEnabled',
  'networkLimiterCap',
  'clearOnExit',
  'blockPopups',
  'blockLocationAccess',
  'blockMicCamera',
  'updateChannel',
  'autoDownloadUpdates'
]);

// Object prototype keys are never read or written through sync.
const PROTECTED_SETTING_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isProtectedSettingKey(key) {
  if (typeof key !== 'string' || !key) return true;
  if (PROTECTED_SETTING_KEYS.has(key)) return true;
  return !SYNCABLE_SETTING_KEYS.has(key);
}

function isSyncableSettingKey(key) {
  return typeof key === 'string' && !!key && !PROTECTED_SETTING_KEYS.has(key) && SYNCABLE_SETTING_KEYS.has(key);
}

// Defaults used when comparing local settings. Kept in this file so the old
// reset/sync default checks keep finding the same values.
function getDefaultSettingsSnapshot() {
  return {
    dynamicBackground: true,
    customBackgroundRules: '[]',
    forceDarkMode: false,
    defaultZoom: '100',
    folderHoverOpen: false,
    openFolderInMenu: false,
    switchToExistingTab: true,
    showHomeBtn: true,
    homeUrl: 'napture://welcome',
    searchEngine: 'duckduckgo',
    safeBrowsing: 'standard',
    blockCookies: 'incognito',
    cookiePopups: 'reject_all',
    doNotTrack: false,
    sendNaptureUserAgent: true,
    httpsOnly: false,
    adBlock: true,
    adBlockAllowlist: [],
    customFilters: '',
    netwatch: true,
    blockAi: false,
    blockAiFeatures: [],
    blockAiSites: {},
    secureDns: 'cloudflare',
    secureDnsEnabled: false,
    customDohUrl: '',
    dnsOverHttpsMode: 'secure',
    dnsProvider: 'system',
    customDnsPrimary: '',
    customDnsSecondary: '',
    networkLimiterEnabled: false,
    networkLimiterCap: '1mb',
    startupMode: 'restore_all',
    customStartupUrl: '',
    askSaveLocation: false,
    showDownloadsOverlay: true,
    language: 'en-US',
    spellCheck: true,
    offerTranslate: true,
    memorySaver: true,
    memoryTarget: 1500,
    batterySaver: false,
    performanceMode: 'balanced',
    hardwareAcceleration: true,
    clearOnExit: false,
    blockPopups: true,
    blockLocationAccess: true,
    blockMicCamera: true,
    updateChannel: 'stable',
    autoDownloadUpdates: true,
    containerSites: {}
  };
}

function getChangedUserSettings(getAllSettings) {
  const defaults = getDefaultSettingsSnapshot();
  const allStored = typeof getAllSettings === 'function' ? (getAllSettings() || {}) : {};
  const changed = {};
  for (const [key, value] of Object.entries(allStored)) {
    if (!isSyncableSettingKey(key)) continue;
    if (Object.prototype.hasOwnProperty.call(defaults, key)) {
      if (JSON.stringify(value) !== JSON.stringify(defaults[key])) changed[key] = value;
    } else {
      changed[key] = value;
    }
  }
  return changed;
}

function sanitizeContainerId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return id && id !== 'none' && /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : '';
}

const SYNC_CONTAINER_COLORS = [
  '#4f7cff', '#2fc7b5', '#48b04f', '#e2b339',
  '#f18e32', '#e05252', '#e75fa8', '#9b64e8'
];
const SYNC_CONTAINER_ICONS = [
  'circle', 'briefcase', 'lock', 'cart', 'heart',
  'home', 'star', 'plane', 'book', 'game'
];
const SYNC_MAX_CONTAINERS = 30;
const COOKIE_SAME_SITE_VALUES = new Set(['unspecified', 'no_restriction', 'lax', 'strict']);

// Containers travel as plain metadata. Invalid entries are dropped so a broken
// remote value cannot fill the container list or inject odd fields.
function sanitizeSyncedContainers(value) {
  if (!Array.isArray(value)) return null;
  const out = [];
  const seen = new Set();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const id = sanitizeContainerId(item.id);
    if (!id || seen.has(id)) continue;
    const rawName = typeof item.name === 'string' ? item.name.replace(/\s+/g, ' ').trim().slice(0, 32) : '';
    const rawColor = typeof item.color === 'string' ? item.color.trim().toLowerCase() : '';
    const rawIcon = typeof item.icon === 'string' ? item.icon.trim().toLowerCase() : '';
    seen.add(id);
    out.push({
      id,
      name: rawName || `Container ${out.length + 1}`,
      color: /^#[0-9a-f]{6}$/.test(rawColor) ? rawColor : SYNC_CONTAINER_COLORS[out.length % SYNC_CONTAINER_COLORS.length],
      icon: SYNC_CONTAINER_ICONS.includes(rawIcon) ? rawIcon : SYNC_CONTAINER_ICONS[0]
    });
  }
  return out.slice(0, SYNC_MAX_CONTAINERS);
}

function sanitizeSyncedContainerSites(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  for (const [rawSite, rawId] of Object.entries(value)) {
    const site = String(rawSite || '').trim().toLowerCase();
    if (!site || site.length > 253 || !/^[a-z0-9.-]+$/.test(site) || PROTECTED_SETTING_KEYS.has(site)) continue;
    const id = sanitizeContainerId(rawId);
    if (!id) continue;
    out[site] = id;
  }
  return out;
}

function sanitizeSettingValue(key, value) {
  if (value === undefined || value === null) return null;
  if (key === 'containers') return sanitizeSyncedContainers(value);
  if (key === 'containerSites') return sanitizeSyncedContainerSites(value);
  if (key === 'blockAiFeatures') {
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string').slice(0, 100) : [];
  }
  if (key === 'blockAiSites') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const out = {};
    for (const [site, features] of Object.entries(value)) {
      const cleanSite = String(site || '').trim().toLowerCase();
      if (!cleanSite || cleanSite.length > 253 || PROTECTED_SETTING_KEYS.has(cleanSite)) continue;
      if (Array.isArray(features)) out[cleanSite] = features.filter((item) => typeof item === 'string').slice(0, 50);
    }
    return out;
  }
  if (key === 'adBlockAllowlist') {
    if (!Array.isArray(value)) return [];
    return value
      .filter((item) => typeof item === 'string')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 5000);
  }
  return value;
}

// One cookie entry carries every field needed to restore the cookie in the
// right container session, including session cookies (login tokens).
function normalizeCookie(raw, fallbackContainerId) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name : '';
  if (!name || name.length > 256) return null;
  const domain = typeof raw.domain === 'string' ? raw.domain.trim().toLowerCase() : '';
  if (!domain || domain.length > 253 || /\s/.test(domain)) return null;
  let path = typeof raw.path === 'string' && raw.path.trim() ? raw.path.trim() : '/';
  if (!path.startsWith('/')) path = '/' + path;
  const value = typeof raw.value === 'string' ? raw.value : '';
  const containerId = sanitizeContainerId(raw.containerId) || sanitizeContainerId(fallbackContainerId) || 'none';
  const expiration = Number(raw.expirationDate);
  const hasExpiration = Number.isFinite(expiration) && expiration > 0;
  const cookie = {
    containerId,
    name,
    value,
    domain,
    path,
    secure: raw.secure === true,
    httpOnly: raw.httpOnly === true,
    session: raw.session === true || !hasExpiration,
    sameSite: COOKIE_SAME_SITE_VALUES.has(raw.sameSite) ? raw.sameSite : 'unspecified'
  };
  if (typeof raw.hostOnly === 'boolean') cookie.hostOnly = raw.hostOnly;
  if (hasExpiration) {
    cookie.expirationDate = expiration;
    cookie.session = false;
  }
  return cookie;
}

// The cookie name and domain never appear in clear text on the wire: the
// server only sees this hashed item id inside the encrypted entry envelope.
function cookieItemId(cookie) {
  return crypto.createHash('sha256')
    .update(JSON.stringify([
      String(cookie.containerId || 'none'),
      String(cookie.domain || ''),
      String(cookie.path || '/'),
      String(cookie.name || '')
    ]))
    .digest('hex');
}

function stableNodeId(kind, item) {
  const seed = kind === 'folder'
    ? String((item && item.title) || 'folder')
    : String((item && item.url) || (item && item.title) || 'link');
  return 'auto-' + crypto.createHash('sha256').update(seed).digest('hex').slice(0, 16);
}

function sanitizeBookmarksTree(tree) {
  if (!Array.isArray(tree)) return [];
  return tree.map((item) => {
    if (!item || typeof item !== 'object') return null;
    if (item.type === 'folder' || Array.isArray(item.children)) {
      return {
        id: typeof item.id === 'string' && item.id ? item.id : stableNodeId('folder', item),
        type: 'folder',
        title: item.title || 'Folder',
        children: sanitizeBookmarksTree(item.children || [])
      };
    }
    const link = {
      id: typeof item.id === 'string' && item.id ? item.id : stableNodeId('link', item),
      type: 'link',
      title: item.title || 'Bookmark',
      url: item.url || '',
      favicon: item.favicon || null
    };
    if (item.dateAdded) link.dateAdded = item.dateAdded;
    const containerId = sanitizeContainerId(item.containerId);
    if (containerId) link.containerId = containerId;
    return link;
  }).filter(Boolean);
}

function deduplicateBookmarksTree(tree) {
  if (!Array.isArray(tree)) return [];
  const merged = [];
  const seenIds = new Set();
  const seenUrls = new Set();

  for (const item of tree) {
    if (!item) continue;
    if (item.type === 'folder' || Array.isArray(item.children)) {
      const folderId = item.id || stableNodeId('folder', item);
      if (seenIds.has(folderId)) continue;
      seenIds.add(folderId);
      merged.push({
        id: folderId,
        type: 'folder',
        title: item.title || 'Folder',
        isOpen: item.isOpen !== undefined ? Boolean(item.isOpen) : false,
        children: deduplicateBookmarksTree(item.children || [])
      });
    } else if (item.type === 'link' || item.url) {
      const cleanUrl = String(item.url || '').trim().toLowerCase().replace(/\/+$/, '');
      if (cleanUrl && seenUrls.has(cleanUrl)) continue;
      if (cleanUrl) seenUrls.add(cleanUrl);
      const link = {
        id: item.id || stableNodeId('link', item),
        type: 'link',
        title: item.title || 'Bookmark',
        url: item.url || '',
        favicon: item.favicon || null
      };
      if (item.dateAdded) link.dateAdded = item.dateAdded;
      const containerId = sanitizeContainerId(item.containerId);
      if (containerId) link.containerId = containerId;
      merged.push(link);
    }
  }
  return merged;
}

function flattenBookmarkTree(tree) {
  const nodes = new Map();
  const walk = (list, parentId) => {
    if (!Array.isArray(list)) return;
    list.forEach((item, index) => {
      if (!item || typeof item !== 'object') return;
      const isFolder = item.type === 'folder' || Array.isArray(item.children);
      const id = typeof item.id === 'string' && item.id
        ? item.id
        : stableNodeId(isFolder ? 'folder' : 'link', item);
      const value = {
        id,
        type: isFolder ? 'folder' : 'link',
        title: item.title || (isFolder ? 'Folder' : 'Bookmark'),
        parentId: parentId || null,
        index
      };
      if (isFolder) {
        // children travel as their own items
      } else {
        value.url = item.url || '';
        value.favicon = item.favicon || null;
        if (item.dateAdded) value.dateAdded = item.dateAdded;
        const containerId = sanitizeContainerId(item.containerId);
        if (containerId) value.containerId = containerId;
      }
      nodes.set(id, value);
      if (isFolder) walk(item.children || [], id);
    });
  };
  walk(tree, null);
  return nodes;
}

function buildBookmarkTree(nodes) {
  const list = Array.from(nodes.values()).sort((a, b) => (a.index || 0) - (b.index || 0));
  const built = new Map();
  for (const node of list) {
    const out = { id: node.id, type: node.type === 'folder' ? 'folder' : 'link', title: node.title || '' };
    if (out.type === 'folder') {
      out.children = [];
    } else {
      out.url = node.url || '';
      out.favicon = node.favicon || null;
      if (node.dateAdded) out.dateAdded = node.dateAdded;
      const containerId = sanitizeContainerId(node.containerId);
      if (containerId) out.containerId = containerId;
    }
    built.set(node.id, out);
  }
  const roots = [];
  for (const node of list) {
    const out = built.get(node.id);
    const parent = node.parentId ? built.get(node.parentId) : null;
    if (parent && parent !== out && parent.type === 'folder') parent.children.push(out);
    else roots.push(out);
  }
  return roots;
}

function normalizePin(pin, index = 0) {
  if (!pin || typeof pin !== 'object') return null;
  const url = typeof pin.url === 'string' ? pin.url.trim() : '';
  if (!url) return null;
  const out = {
    title: typeof pin.title === 'string' && pin.title ? pin.title : 'New Tab',
    url,
    favicon: pin.favicon || null,
    index
  };
  const containerId = sanitizeContainerId(pin.containerId);
  if (containerId) out.containerId = containerId;
  return out;
}

function normalizeHistoryItem(item) {
  if (!item || typeof item !== 'object') return null;
  const url = typeof item.url === 'string' ? item.url : '';
  if (!url) return null;
  return {
    url,
    title: typeof item.title === 'string' ? item.title : '',
    favicon_url: typeof item.favicon_url === 'string' ? item.favicon_url : '',
    visit_count: Number.isFinite(Number(item.visit_count)) ? Number(item.visit_count) : 1,
    last_visited_timestamp: Number.isFinite(Number(item.last_visited_timestamp))
      ? Number(item.last_visited_timestamp)
      : 0
  };
}

function normalizeExtensionItem(item) {
  if (!item || typeof item !== 'object') return null;
  const id = typeof item.id === 'string' ? item.id : '';
  if (!id) return null;
  return {
    id,
    name: typeof item.name === 'string' ? item.name : id,
    version: typeof item.version === 'string' ? item.version : ''
  };
}

function itemKey(entry) {
  return String(entry.kind) + ':' + String(entry.itemId);
}

function createSyncEngine(deps = {}) {
  const get = deps.getSetting;
  const set = deps.setSetting;
  if (typeof get !== 'function' || typeof set !== 'function') {
    throw new Error('createSyncEngine needs getSetting and setSetting');
  }
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now();
  const fetchImpl = deps.fetch || ((...args) => globalThis.fetch(...args));
  const getAllSettings = deps.getAllSettings || (() => ({}));
  let notify = typeof deps.notify === 'function' ? deps.notify : () => {};
  const listHistory = deps.listHistory || (() => []);
  const replaceHistory = deps.replaceHistory || (() => {});
  const replaceBookmarks = deps.replaceBookmarks || ((tree) => set('bookmarks_tree', tree));
  const replacePinned = deps.replacePinned || ((pins) => set('pinned_sites_sync', pins));
  let extensionsAdapter = deps.extensionsAdapter || null;
  let cookiesAdapter = deps.cookiesAdapter || null;
  let localCookieCache = null;
  // Development-only override set from the dev console. It is never written to
  // the settings store, so a test server address disappears when the app closes.
  let serverUrlOverride = null;
  let userAgentProvider = typeof deps.getUserAgent === 'function' ? deps.getUserAgent : null;
  let onlineProvider = typeof deps.isOnline === 'function' ? deps.isOnline : null;
  let cachedDefaultUserAgent = null;

  function getUserAgent() {
    if (userAgentProvider) {
      try {
        const value = userAgentProvider();
        if (typeof value === 'string' && value) return value;
      } catch (e) {}
    }
    if (!cachedDefaultUserAgent) cachedDefaultUserAgent = defaultSyncUserAgent();
    return cachedDefaultUserAgent;
  }

  // Progress and cancellation for the batched first sync.
  let progressListener = typeof deps.onProgress === 'function' ? deps.onProgress : () => {};
  let lastProgress = null;
  let activeFirstSync = false;
  let firstSyncCanceled = false;
  let firstSyncAbort = null;
  let activeNormalSync = false;
  let normalSyncCanceled = false;
  let normalSyncAbort = null;
  let firstSyncStagedStats = { entries: 0, bytes: 0 };
  const maxEntryNumber = Number.isInteger(deps.maxEntryNumber) && deps.maxEntryNumber > 0
    ? deps.maxEntryNumber
    : MAX_ENTRY_NUMBER;
  const firstSyncMaxStagedEntries = Number.isInteger(deps.firstSyncMaxStagedEntries) && deps.firstSyncMaxStagedEntries > 0
    ? deps.firstSyncMaxStagedEntries
    : FIRST_SYNC_MAX_STAGED_ENTRIES;
  const firstSyncMaxStagedBytes = Number.isInteger(deps.firstSyncMaxStagedBytes) && deps.firstSyncMaxStagedBytes > 0
    ? deps.firstSyncMaxStagedBytes
    : FIRST_SYNC_MAX_STAGED_BYTES;

  function emitProgress(update) {
    lastProgress = Object.assign({}, lastProgress, update);
    try {
      progressListener(lastProgress);
    } catch (e) {}
  }

  function emitFinalUnlinkedProgress() {
    const summary = 'This computer was unlinked.';
    emitProgress({
      stage: 'unlinked',
      stageLabel: 'Unlinked',
      title: 'This computer was unlinked',
      activity: summary,
      summary,
      isComplete: true,
      canceled: false,
      unlinked: true
    });
  }

  function serializeStagedState(staged) {
    const out = {};
    for (const kind of Object.keys(staged)) {
      out[kind] = Array.from(staged[kind].entries()).map(([itemId, item]) => [
        itemId,
        item && item.payload ? item.payload : item
      ]);
    }
    return out;
  }

  function restoreStagedState(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const staged = {
      settings: new Map(),
      bookmarks: new Map(),
      pinned: new Map(),
      history: new Map(),
      extensions: new Map(),
      cookies: new Map()
    };
    for (const kind of Object.keys(staged)) {
      const list = raw[kind];
      if (!Array.isArray(list)) return null;
      for (const pair of list) {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') return null;
        const payload = pair[1];
        if (!payload || typeof payload !== 'object') return null;
        staged[kind].set(pair[0], payload);
      }
    }
    return staged;
  }

  function buildResumeCheckpoint(state) {
    return {
      since: Number.isFinite(Number(state.since)) ? Number(state.since) : 0,
      lastNumber: Number.isFinite(Number(state.lastNumber)) ? Number(state.lastNumber) : 0,
      piecesProcessed: Number.isFinite(Number(state.piecesProcessed)) ? Number(state.piecesProcessed) : 0,
      totalPieces: typeof state.totalPieces === 'number' && Number.isFinite(state.totalPieces) ? state.totalPieces : null,
      markerSeen: state.markerSeen === true,
      snapshot: state.snapshot && state.snapshot.payload
        ? { number: Number(state.snapshot.number) || 0, payload: state.snapshot.payload }
        : null,
      staged: serializeStagedState(state.staged)
    };
  }

  function saveFirstSyncResume(current, page) {
    set(KEYS.firstSyncResume, {
      version: FIRST_SYNC_RESUME_VERSION,
      current: current || null,
      page: page || null
    });
  }

  function clearFirstSyncResume() {
    set(KEYS.firstSyncResume, null);
  }

  function parseResumeCheckpoint(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const staged = restoreStagedState(raw.staged);
    if (!staged) return null;
    const since = Number(raw.since);
    if (!Number.isFinite(since) || since < 0) return null;
    let snapshot = null;
    if (raw.snapshot) {
      if (typeof raw.snapshot !== 'object' || !raw.snapshot.payload) return null;
      snapshot = { payload: raw.snapshot.payload, number: Number(raw.snapshot.number) || 0 };
    }
    return {
      since,
      lastNumber: Number.isFinite(Number(raw.lastNumber)) ? Number(raw.lastNumber) : 0,
      piecesProcessed: Number.isFinite(Number(raw.piecesProcessed)) ? Number(raw.piecesProcessed) : 0,
      totalPieces: typeof raw.totalPieces === 'number' && Number.isFinite(raw.totalPieces) ? raw.totalPieces : null,
      markerSeen: raw.markerSeen === true,
      snapshot,
      staged
    };
  }

  function loadFirstSyncResume() {
    const saved = get(KEYS.firstSyncResume, null);
    if (!saved || typeof saved !== 'object' || saved.version !== FIRST_SYNC_RESUME_VERSION) return null;
    const current = parseResumeCheckpoint(saved.current);
    const page = parseResumeCheckpoint(saved.page);
    if (current) return { checkpoint: current, pageCheckpoint: page ? saved.page : null };
    if (page) return { checkpoint: page, pageCheckpoint: saved.page };
    return null;
  }

  async function yieldToLoop() {
    await new Promise((resolve) => setImmediate(resolve));
  }

  function throwIfCanceled() {
    if (!firstSyncCanceled) return;
    const error = new Error('Sync canceled');
    error.canceled = true;
    throw error;
  }

  function loadBaseline() {
    if (typeof deps.baselineLoad === 'function') return deps.baselineLoad() || {};
    return get(KEYS.baseline, {}) || {};
  }

  function clearBaseline() {
    if (typeof deps.baselineClear === 'function') {
      try { deps.baselineClear(); } catch (e) {}
    } else {
      set(KEYS.baseline, null);
    }
  }

  function updateBaselineEntries(updates) {
    if (!updates || updates.size === 0) return;
    if (typeof deps.baselineUpdate === 'function') {
      try { deps.baselineUpdate(updates); } catch (e) {}
      return;
    }
    const baseline = loadBaseline();
    for (const [key, value] of updates) {
      if (value === null) delete baseline[key];
      else baseline[key] = value;
    }
    set(KEYS.baseline, baseline);
  }

  function replaceBaseline(updates) {
    clearBaseline();
    updateBaselineEntries(updates);
  }

  function setCookiesAdapter(adapter) {
    cookiesAdapter = adapter && typeof adapter === 'object' ? adapter : null;
    localCookieCache = null;
  }

  function hasCookiesSync() {
    return !!(cookiesAdapter && typeof cookiesAdapter.list === 'function');
  }

  async function refreshLocalCookies() {
    if (!hasCookiesSync()) return false;
    try {
      const raw = await cookiesAdapter.list();
      const map = new Map();
      for (const item of (Array.isArray(raw) ? raw : [])) {
        const cookie = normalizeCookie(item);
        if (!cookie) continue;
        map.set(cookieItemId(cookie), cookie);
      }
      localCookieCache = Array.from(map.values());
      return true;
    } catch (e) {
      return false;
    }
  }

  function collectCookieList() {
    if (!hasCookiesSync()) return [];
    return localCookieCache ? localCookieCache.slice() : [];
  }

  function rememberLocalCookie(cookie) {
    if (localCookieCache === null) localCookieCache = [];
    const id = cookieItemId(cookie);
    const index = localCookieCache.findIndex((item) => cookieItemId(item) === id);
    if (index >= 0) localCookieCache[index] = cookie;
    else localCookieCache.push(cookie);
  }

  function forgetLocalCookie(cookie) {
    if (localCookieCache === null) return;
    const id = cookieItemId(cookie);
    localCookieCache = localCookieCache.filter((item) => cookieItemId(item) !== id);
  }

  function resetCookiesSyncState() {
    localCookieCache = null;
  }

  function listExtensions() {
    if (extensionsAdapter && typeof extensionsAdapter.get === 'function') {
      try {
        const list = extensionsAdapter.get();
        return Array.isArray(list) ? list : [];
      } catch (e) {
        return [];
      }
    }
    if (typeof deps.listExtensions === 'function') {
      const list = deps.listExtensions();
      return Array.isArray(list) ? list : [];
    }
    const stored = get(KEYS.extensionsList, []);
    return Array.isArray(stored) ? stored : [];
  }

  function getDeviceId() {
    let id = get(KEYS.deviceId, null);
    if (!id || typeof id !== 'string') {
      id = crypto.randomBytes(16).toString('hex');
      set(KEYS.deviceId, id);
    }
    return id;
  }

  function getDeviceName() {
    const custom = get(KEYS.deviceName, null);
    if (typeof custom === 'string' && custom.trim()) return custom.trim();
    const platform = process.platform;
    const osName = platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'Mac' : platform === 'linux' ? 'Linux' : 'Desktop';
    return `${os.hostname() || 'Napture'} (${osName})`;
  }

  function setDeviceName(name) {
    if (typeof name === 'string' && name.trim()) set(KEYS.deviceName, name.trim().slice(0, 100));
  }

  function getServerUrl() {
    if (serverUrlOverride) return serverUrlOverride;
    const raw = get(KEYS.serverUrl, DEFAULT_SERVER_URL);
    return String(raw || DEFAULT_SERVER_URL).trim().replace(/\/+$/, '');
  }

  function setServerUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return false;
    set(KEYS.serverUrl, url.trim().replace(/\/+$/, ''));
    return true;
  }

  function getServerUrlOverride() {
    return serverUrlOverride;
  }

  function setServerUrlOverride(url) {
    const raw = String(url == null ? '' : url).trim().replace(/\/+$/, '');
    if (!raw) {
      serverUrlOverride = null;
      return true;
    }
    if (!/^https?:\/\/\S+$/i.test(raw)) return false;
    serverUrlOverride = raw;
    return true;
  }

  function isLinked() {
    return !!(get(KEYS.pairId, null) && get(KEYS.key, null) && get(KEYS.linkVersion, null) === syncCrypto.LINK_VERSION);
  }

  function hasLegacyLink() {
    return !!(get(KEYS.pairId, null) && get(KEYS.key, null) && get(KEYS.linkVersion, null) !== syncCrypto.LINK_VERSION);
  }

  function migrateLegacyLink() {
    const oldPairId = get(KEYS.pairId, null);
    const deviceId = getDeviceId();
    const oldDeviceSecret = get(KEYS.deviceSecret, null);
    markUnlinked('old_link');
    if (oldPairId && oldDeviceSecret) {
      Promise.resolve()
        .then(() => request('POST', '/unlink', { pairId: oldPairId, deviceId }, { deviceSecret: oldDeviceSecret }))
        .catch(() => {});
    }
  }

  function getPendingLink() {
    const pending = get(KEYS.pendingLink, null);
    if (pending && pending.version !== syncCrypto.LINK_VERSION) {
      set(KEYS.pendingLink, null);
      return null;
    }
    return pending;
  }

  function randomEntryId() {
    return crypto.randomBytes(10).toString('hex');
  }

  function estimateEncryptedSize(entry) {
    const value = entry && entry.value !== undefined ? entry.value : null;
    let raw = 0;
    try { raw = JSON.stringify(value).length; } catch (e) { raw = 0; }
    return raw * 2 + 512;
  }

  function isEntryTooLarge(entry, keyHex) {
    if (estimateEncryptedSize(entry) <= ENTRY_BATCH_MAX_BYTES) return false;
    const pairId = get(KEYS.pairId, null) || 'pair';
    const itemId = typeof entry.itemId === 'string' && entry.itemId ? entry.itemId : 'item';
    const encrypted = syncCrypto.encryptEntry({
      kind: entry.kind,
      itemId: entry.itemId,
      value: entry.value
    }, keyHex, { pairId, itemId, number: 1 });
    const bodyBytes = Buffer.byteLength(JSON.stringify({ pairId, deviceId: getDeviceId(), entries: [{ number: 1, data: encrypted }] }), 'utf8');
    return bodyBytes > SERVER_BODY_LIMIT_BYTES;
  }

  function chunkEntries(entries, maxCount, maxBytes) {
    const batches = [];
    let current = [];
    let currentBytes = 0;
    for (const entry of entries || []) {
      const size = estimateEncryptedSize(entry);
      if (current.length > 0 && (current.length >= maxCount || currentBytes + size > maxBytes)) {
        batches.push(current);
        current = [];
        currentBytes = 0;
      }
      current.push(entry);
      currentBytes += size;
    }
    if (current.length > 0) batches.push(current);
    return batches;
  }

  async function request(method, requestPath, body, options = {}) {
    const url = getServerUrl() + requestPath;
    const headers = {
      Accept: 'application/json',
      'User-Agent': getUserAgent(),
      ...(options.headers || {})
    };
    const explicitSecret = Object.prototype.hasOwnProperty.call(options, 'deviceSecret');
    const deviceSecret = explicitSecret ? options.deviceSecret : get(KEYS.deviceSecret, null);
    if (typeof deviceSecret === 'string' && deviceSecret) {
      headers['X-Sync-Device-Secret'] = deviceSecret;
    }
    const init = {
      method,
      headers
    };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const externalSignal = options && options.signal;
    if (typeof AbortController === 'function') {
      const controller = new AbortController();
      init.signal = controller.signal;
      const timer = setTimeout(() => controller.abort(), 15000);
      const onAbort = () => {
        try { controller.abort(); } catch (e) {}
      };
      if (externalSignal) {
        if (externalSignal.aborted) controller.abort();
        else externalSignal.addEventListener('abort', onAbort, { once: true });
      }
      try {
        const res = await fetchImpl(url, init);
        clearTimeout(timer);
        return res;
      } catch (e) {
        clearTimeout(timer);
        if (e && typeof e === 'object') e.network = true;
        throw e;
      } finally {
        if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
      }
    }
    return fetchImpl(url, init);
  }

  async function readJson(res) {
    try {
      if (res && typeof res.json === 'function') return await res.json();
      if (res && typeof res.text === 'function') return JSON.parse(await res.text());
    } catch (e) {}
    return null;
  }

  function markUnlinked(reason) {
    set(KEYS.pairId, null);
    set(KEYS.key, null);
    set(KEYS.deviceSecret, null);
    set(KEYS.peerName, null);
    set(KEYS.pendingLink, null);
    set(KEYS.linkVersion, null);
    set(KEYS.outbox, []);
    set(KEYS.baseline, null);
    set(KEYS.itemVersions, {});
    set(KEYS.appliedNumber, 0);
    set(KEYS.entryNumber, 0);
    set(KEYS.firstSyncChoice, null);
    set(KEYS.firstSyncDone, false);
    clearFirstSyncResume();
    set(KEYS.confirmPending, false);
    set(KEYS.lastIssue, null);
    set(KEYS.lastError, null);
    set(KEYS.unlinked, true);
    set(KEYS.unlinkedReason, reason || null);
    notify({ unlinked: true, reason: reason || null });
  }

  function invalidResponseError() {
    const error = new Error('Sync server sent an invalid response.');
    error.retryable = true;
    error.temporary = true;
    error.malformed = true;
    return error;
  }

  // All device calls use plain action paths. Pair and device ids travel in the
  // body and the device secret travels in a request header.
  async function pairRequest(action, payload, options = {}) {
    const pairId = get(KEYS.pairId, null);
    const keyHex = get(KEYS.key, null);
    if (!pairId || !keyHex) return { unlinked: true };
    const deviceSecret = get(KEYS.deviceSecret, null);
    if (typeof deviceSecret !== 'string' || !deviceSecret) return { relinkRequired: true };
    const deviceId = getDeviceId();
    const res = await request('POST', `/${action}`, {
      pairId,
      deviceId,
      ...(payload || {})
    }, { ...options, deviceSecret });
    const json = await readJson(res);
    if (res.status === 410 && json && json.error === 'pair_gone') {
      markUnlinked();
      return { unlinked: true, status: 410 };
    }
    if (res.status === 401) {
      const error = new Error('Sync could not verify this computer. Link it again.');
      error.status = 401;
      error.retryable = false;
      error.relinkRequired = true;
      error.unauthorized = true;
      throw error;
    }
    if (!res.ok) {
      const error = new Error((json && (json.error || json.message)) || `Sync request failed (${res.status})`);
      error.status = res.status;
      error.json = json;
      error.retryable = res.status >= 500 || res.status === 404 || res.status === 408 || res.status === 409 || res.status === 429;
      throw error;
    }
    if (!json || typeof json !== 'object') throw invalidResponseError();
    return { ok: true, status: res.status, json };
  }

  function getKnownEntryNumber() {
    const value = Number(get(KEYS.entryNumber, 0));
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }

  function setKnownEntryNumber(value) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      set(KEYS.entryNumber, Math.floor(value));
    }
  }

  function logSkippedEntry(number, reason) {
    const label = typeof number === 'number' ? '#' + number : '(no number)';
    try { console.warn(`[sync] Skipped entry ${label}: ${reason || 'unreadable entry'}`); } catch (e) {}
  }

  // Each entry is encrypted with the pair id, item id and its final entry
  // number. The server accepts the numbered list only when the numbers follow
  // its current count, so a busy pair gives a fresh base and we try again.
  async function postEncryptedEntries(pairId, keyHex, deviceId, entries, options = {}) {
    let base = Math.max(getKnownEntryNumber(), Number(get(KEYS.appliedNumber, 0)) || 0) + 1;
    for (let attempt = 0; attempt < 5; attempt++) {
      const encrypted = entries.map((entry, index) => {
        const number = base + index;
        const data = syncCrypto.encryptEntry({
          kind: entry.kind,
          itemId: entry.itemId,
          value: entry.value
        }, keyHex, { pairId, itemId: entry.itemId, number });
        return { number, data };
      });
      let res;
      try {
        res = await pairRequest('entries', { entries: encrypted }, options);
      } catch (error) {
        const body = error && error.json;
        if (error && error.status === 409 && body && body.error === 'number_conflict' && typeof body.lastEntryNumber === 'number') {
          setKnownEntryNumber(body.lastEntryNumber);
          base = body.lastEntryNumber + 1;
          continue;
        }
        throw error;
      }
      if (res.unlinked) return { unlinked: true };
      if (res.relinkRequired) return { relinkRequired: true };
      const numbers = validatePushNumbers(res.json, entries.length);
      const last = typeof res.json.lastEntryNumber === 'number'
        ? res.json.lastEntryNumber
        : numbers[numbers.length - 1];
      if (typeof last === 'number') setKnownEntryNumber(last);
      return { numbers, lastEntryNumber: last };
    }
    throw new Error('Could not assign entry numbers');
  }

  function collectBookmarkNodes() {
    const tree = get('bookmarks_tree', []);
    return flattenBookmarkTree(Array.isArray(tree) ? tree : []);
  }

  function collectPinnedList() {
    const raw = get('pinned_sites_sync', []);
    if (!Array.isArray(raw)) return [];
    return raw.map((pin, index) => normalizePin(pin, index)).filter(Boolean);
  }

  function collectHistoryList() {
    const raw = listHistory();
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizeHistoryItem).filter(Boolean);
  }

  function collectExtensionsList() {
    return listExtensions().map(normalizeExtensionItem).filter(Boolean);
  }

  function collectItems() {
    const items = new Map();
    const allSettings = getAllSettings() || {};
    for (const [key, value] of Object.entries(allSettings)) {
      if (!isSyncableSettingKey(key)) continue;
      if (value === null || value === undefined) continue;
      items.set('settings:' + key, { kind: 'settings', itemId: key, value });
    }
    for (const [id, node] of collectBookmarkNodes()) {
      items.set('bookmarks:' + id, { kind: 'bookmarks', itemId: id, value: node });
    }
    for (const pin of collectPinnedList()) {
      items.set('pinned:' + pin.url, { kind: 'pinned', itemId: pin.url, value: pin });
    }
    for (const row of collectHistoryList()) {
      items.set('history:' + row.url, { kind: 'history', itemId: row.url, value: row });
    }
    for (const ext of collectExtensionsList()) {
      items.set('extensions:' + ext.id, { kind: 'extensions', itemId: ext.id, value: ext });
    }
    for (const cookie of collectCookieList()) {
      const id = cookieItemId(cookie);
      items.set('cookies:' + id, { kind: 'cookies', itemId: id, value: cookie });
    }
    return items;
  }

  function serializeItems(items) {
    const out = {};
    for (const [key, entry] of items) out[key] = entry.value;
    return out;
  }

  function buildSnapshot() {
    const allSettings = getAllSettings() || {};
    const settings = {};
    for (const [key, value] of Object.entries(allSettings)) {
      if (isSyncableSettingKey(key) && value !== null && value !== undefined) settings[key] = value;
    }
    const nodes = collectBookmarkNodes();
    return {
      settings,
      bookmarks: buildBookmarkTree(nodes),
      pinned: collectPinnedList(),
      history: collectHistoryList(),
      extensions: collectExtensionsList(),
      cookies: collectCookieList()
    };
  }

  function updateBaselineKey(key) {
    const items = collectItems();
    const updates = new Map();
    if (items.has(key)) updates.set(key, items.get(key).value);
    else updates.set(key, null);
    updateBaselineEntries(updates);
  }

  async function applySnapshot(snapshot, number) {
    // If this computer also chose to send its data, the higher server number
    // wins, just like normal entries. This keeps both computers on one copy.
    if (typeof number === 'number' && number > 0) {
      const versions = get(KEYS.itemVersions, {}) || {};
      const ownNumber = versions['snapshot:snapshot'];
      if (typeof ownNumber === 'number' && ownNumber >= number) return false;
    }
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
    const allSettings = getAllSettings() || {};
    const incomingSettings = snap.settings && typeof snap.settings === 'object' ? snap.settings : {};
    const appliedSettings = {};
    for (const [key, value] of Object.entries(incomingSettings)) {
      if (!isSyncableSettingKey(key)) continue;
      const clean = sanitizeSettingValue(key, value);
      set(key, clean);
      appliedSettings[key] = clean;
    }
    for (const key of Object.keys(allSettings)) {
      if (!isSyncableSettingKey(key)) continue;
      if (!Object.prototype.hasOwnProperty.call(incomingSettings, key)) set(key, null);
    }
    const tree = sanitizeBookmarksTree(snap.bookmarks || []);
    replaceBookmarks(tree);
    const pins = (Array.isArray(snap.pinned) ? snap.pinned : []).map((pin, index) => normalizePin(pin, index)).filter(Boolean);
    replacePinned(pins);
    const history = (Array.isArray(snap.history) ? snap.history : []).map(normalizeHistoryItem).filter(Boolean);
    replaceHistory(history);
    // The extensions list is information only and is never applied remotely.
    const extensions = [];
    let cookies = 0;
    if (Array.isArray(snap.cookies) && hasCookiesSync()) {
      cookies = await replaceAllCookies(snap.cookies);
    }

    set(KEYS.outbox, []);
    set(KEYS.itemVersions, {});
    const applied = Math.max(Number(get(KEYS.appliedNumber, 0)) || 0, Number(number) || 0);
    set(KEYS.appliedNumber, applied);
    set(KEYS.firstSyncChoice, 'other');
    set(KEYS.firstSyncDone, true);
    const baseline = new Map();
    for (const [key, entry] of collectItems()) baseline.set(key, entry.value);
    replaceBaseline(baseline);
    notify({
      importedSettings: appliedSettings,
      importedBookmarks: tree,
      importedPinnedSites: pins,
      importedHistory: history,
      importedExtensions: extensions,
      importedCookies: cookies,
      snapshot: true
    });
    return true;
  }

  function findBookmarkNode(list, id) {
    if (!Array.isArray(list)) return null;
    for (let index = 0; index < list.length; index++) {
      const item = list[index];
      if (!item || typeof item !== 'object') continue;
      if (item.id === id) return { item, list, index };
      if (Array.isArray(item.children)) {
        const found = findBookmarkNode(item.children, id);
        if (found) return found;
      }
    }
    return null;
  }

  // Placement travels as a parent id and a sibling index. Apply one entry by
  // removing the node from its old place and inserting it at that index.
  // Rebuilding the whole tree on each entry would renumber the siblings before
  // the other move entries arrive and lose the new order.
  function mutateBookmarkTree(tree, itemId, value) {
    if (value === null || value === undefined) {
      const found = findBookmarkNode(tree, itemId);
      if (found) found.list.splice(found.index, 1);
      return;
    }
    if (typeof value !== 'object') return;
    const isFolder = value.type === 'folder';
    const id = typeof value.id === 'string' && value.id ? value.id : itemId;
    const existing = findBookmarkNode(tree, id);
    const existingChildren = existing && Array.isArray(existing.item.children) ? existing.item.children : [];
    if (existing) existing.list.splice(existing.index, 1);
    let item;
    if (isFolder) {
      item = {
        id,
        type: 'folder',
        title: value.title || 'Folder',
        children: existingChildren
      };
    } else {
      item = {
        id,
        type: 'link',
        title: value.title || 'Bookmark',
        url: value.url || '',
        favicon: value.favicon || null
      };
      if (value.dateAdded) item.dateAdded = value.dateAdded;
      const containerId = sanitizeContainerId(value.containerId);
      if (containerId) item.containerId = containerId;
    }
    let targetList = tree;
    let parentId = typeof value.parentId === 'string' && value.parentId ? value.parentId : null;
    if (parentId === id) parentId = null;
    if (parentId) {
      const parent = findBookmarkNode(tree, parentId);
      if (parent && (parent.item.type === 'folder' || Array.isArray(parent.item.children))) {
        if (!Array.isArray(parent.item.children)) parent.item.children = [];
        parent.item.type = 'folder';
        targetList = parent.item.children;
      }
    }
    const rawIndex = Number(value.index);
    const insertAt = Number.isFinite(rawIndex)
      ? Math.max(0, Math.min(targetList.length, Math.floor(rawIndex)))
      : targetList.length;
    targetList.splice(insertAt, 0, item);
  }

  function applyBookmarkEntry(itemId, value) {
    const tree = buildBookmarkTree(collectBookmarkNodes());
    mutateBookmarkTree(tree, itemId, value);
    replaceBookmarks(tree);
  }

  function mergePinnedList(list, itemId, value) {
    const next = list.filter((pin) => pin.url !== itemId);
    if (value !== null && value !== undefined && typeof value === 'object') {
      const pin = normalizePin({ ...value, url: value.url || itemId }, Number.isFinite(Number(value.index)) ? Number(value.index) : next.length);
      if (pin) next.push(pin);
    }
    next.sort((a, b) => (a.index || 0) - (b.index || 0));
    return next.map((pin, index) => ({ ...pin, index }));
  }

  function applyPinnedEntry(itemId, value) {
    replacePinned(mergePinnedList(collectPinnedList(), itemId, value));
  }

  function applyHistoryEntry(itemId, value) {
    if (value !== null && value !== undefined && typeof value === 'object') {
      const row = normalizeHistoryItem({ ...value, url: value.url || itemId });
      if (row) {
        if (typeof deps.upsertHistoryEntry === 'function') {
          deps.upsertHistoryEntry(row);
          return;
        }
        const list = collectHistoryList().filter((item) => item.url !== itemId);
        list.push(row);
        replaceHistory(list);
        return;
      }
    }
    if (typeof deps.deleteHistoryByUrl === 'function') {
      deps.deleteHistoryByUrl(itemId);
      return;
    }
    const list = collectHistoryList().filter((row) => row.url !== itemId);
    replaceHistory(list);
  }

  async function replaceAllCookies(rawCookies) {
    if (!hasCookiesSync()) return 0;
    if (localCookieCache === null) await refreshLocalCookies();
    const incoming = new Map();
    for (const raw of (Array.isArray(rawCookies) ? rawCookies : [])) {
      const cookie = normalizeCookie(raw);
      if (!cookie) continue;
      incoming.set(cookieItemId(cookie), cookie);
    }
    const current = collectCookieList();
    for (const existing of current) {
      if (incoming.has(cookieItemId(existing))) continue;
      if (typeof cookiesAdapter.remove === 'function') {
        try { await cookiesAdapter.remove(existing); } catch (e) {}
      }
    }
    const applied = new Map();
    for (const [id, cookie] of incoming) {
      if (typeof cookiesAdapter.set === 'function') {
        try {
          await cookiesAdapter.set(cookie);
        } catch (e) {
          continue;
        }
      }
      applied.set(id, cookie);
    }
    localCookieCache = Array.from(applied.values());
    return applied.size;
  }

  async function applyCookieEntry(itemId, value) {
    if (!hasCookiesSync()) return undefined;
    if (value === null || value === undefined) {
      const existing = collectCookieList().find((item) => cookieItemId(item) === itemId);
      if (!existing) return null;
      if (typeof cookiesAdapter.remove === 'function') {
        try { await cookiesAdapter.remove(existing); } catch (e) { return false; }
      }
      forgetLocalCookie(existing);
      return null;
    }
    const cookie = normalizeCookie(value);
    if (!cookie) return undefined;
    if (cookieItemId(cookie) !== itemId) return undefined;
    if (typeof cookiesAdapter.set === 'function') {
      try { await cookiesAdapter.set(cookie); } catch (e) { return false; }
    }
    if (localCookieCache === null) localCookieCache = [];
    rememberLocalCookie(cookie);
    return cookie;
  }

  // One context collects every write from one pull page so the page is applied
  // with a single settings write, one bookmark tree write and one baseline
  // update instead of one per entry. Entry checks stay the same as applyEntry.
  function createApplyContext(options = {}) {
    return {
      versions: get(KEYS.itemVersions, {}) || {},
      versionsChanged: false,
      checkVersions: options.fromRemote !== false,
      baselineUpdates: new Map(),
      updates: null,
      bookmarks: null,
      pinned: null,
      historyRows: []
    };
  }

  function addContextUpdate(ctx, update) {
    if (!ctx.updates) ctx.updates = {};
    for (const [key, value] of Object.entries(update)) {
      if (value === null || value === undefined) continue;
      if (key === 'importedSettings') {
        ctx.updates.importedSettings = Object.assign({}, ctx.updates.importedSettings || {}, value);
      } else if (key === 'importedHistory') {
        ctx.updates.importedHistory = (ctx.updates.importedHistory || []).concat(value);
      } else {
        ctx.updates[key] = value;
      }
    }
  }

  async function applyEntryToContext(entry, number, ctx) {
    if (!entry || typeof entry !== 'object' || typeof entry.kind !== 'string' || typeof entry.itemId !== 'string') {
      return { applied: false, reason: 'bad_entry' };
    }
    const key = itemKey(entry);
    const versions = ctx.versions;
    if (ctx.checkVersions) {
      const current = versions[key];
      if (typeof current === 'number') {
        if (current > number) return { applied: false, reason: 'conflict_lost' };
        if (current === number) return { applied: false, reason: 'duplicate' };
      }
    }
    let baselineValue = null;
    switch (entry.kind) {
      case 'settings': {
        if (!isSyncableSettingKey(entry.itemId)) return { applied: false, reason: 'protected' };
        const clean = sanitizeSettingValue(entry.itemId, entry.value);
        set(entry.itemId, clean);
        baselineValue = clean;
        addContextUpdate(ctx, { importedSettings: { [entry.itemId]: clean } });
        break;
      }
      case 'bookmarks': {
        if (!ctx.bookmarks) ctx.bookmarks = { tree: buildBookmarkTree(collectBookmarkNodes()), touched: new Set() };
        mutateBookmarkTree(ctx.bookmarks.tree, entry.itemId, entry.value);
        ctx.bookmarks.touched.add(entry.itemId);
        if (entry.value && typeof entry.value === 'object' && typeof entry.value.id === 'string' && entry.value.id) {
          ctx.bookmarks.touched.add(entry.value.id);
        }
        break;
      }
      case 'pinned': {
        if (!ctx.pinned) ctx.pinned = { list: collectPinnedList(), touched: new Set() };
        ctx.pinned.list = mergePinnedList(ctx.pinned.list, entry.itemId, entry.value);
        ctx.pinned.touched.add(entry.itemId);
        break;
      }
      case 'history': {
        if (entry.value !== null && entry.value !== undefined && typeof entry.value === 'object') {
          const row = normalizeHistoryItem({ ...entry.value, url: entry.value.url || entry.itemId });
          if (row) {
            if (typeof deps.upsertHistoryEntries === 'function') {
              ctx.historyRows.push(row);
            } else if (typeof deps.upsertHistoryEntry === 'function') {
              deps.upsertHistoryEntry(row);
            } else {
              const list = collectHistoryList().filter((item) => item.url !== entry.itemId);
              list.push(row);
              replaceHistory(list);
            }
            baselineValue = row;
            addContextUpdate(ctx, { importedHistory: [entry.value] });
            break;
          }
        }
        if (typeof deps.deleteHistoryByUrl === 'function') {
          deps.deleteHistoryByUrl(entry.itemId);
        } else {
          const list = collectHistoryList().filter((row) => row.url !== entry.itemId);
          replaceHistory(list);
        }
        baselineValue = null;
        break;
      }
      case 'extensions':
        return { applied: false, reason: 'local_only' };
      case 'cookies': {
        if (!hasCookiesSync()) return { applied: false, reason: 'local_only' };
        const cookieBaseline = await applyCookieEntry(entry.itemId, entry.value);
        if (cookieBaseline === undefined) return { applied: false, reason: 'bad_cookie' };
        if (cookieBaseline === false) return { applied: false, reason: 'cookie_failed' };
        baselineValue = cookieBaseline;
        break;
      }
      default:
        return { applied: false, reason: 'unknown_kind' };
    }
    versions[key] = number;
    ctx.versionsChanged = true;
    ctx.baselineUpdates.set(key, baselineValue);
    return { applied: true };
  }

  function finalizeApplyContext(ctx) {
    if (!ctx) return;
    if (ctx.historyRows.length > 0 && typeof deps.upsertHistoryEntries === 'function') {
      try { deps.upsertHistoryEntries(ctx.historyRows); } catch (e) {}
      ctx.historyRows = [];
    }
    if (ctx.bookmarks) {
      const tree = ctx.bookmarks.tree;
      replaceBookmarks(tree);
      const nodes = flattenBookmarkTree(tree);
      for (const id of ctx.bookmarks.touched) {
        ctx.baselineUpdates.set('bookmarks:' + id, nodes.get(id) || null);
      }
      addContextUpdate(ctx, { importedBookmarks: tree });
    }
    if (ctx.pinned) {
      replacePinned(ctx.pinned.list);
      for (const id of ctx.pinned.touched) {
        const pin = ctx.pinned.list.find((item) => item.url === id) || null;
        ctx.baselineUpdates.set('pinned:' + id, pin);
      }
      addContextUpdate(ctx, { importedPinnedSites: ctx.pinned.list });
    }
    if (ctx.versionsChanged) set(KEYS.itemVersions, ctx.versions);
    if (ctx.baselineUpdates.size > 0) updateBaselineEntries(ctx.baselineUpdates);
    if (ctx.updates) notify(ctx.updates);
  }

  async function applyEntry(entry, number, options = {}) {
    if (entry && typeof entry === 'object' && entry.kind === 'snapshot') {
      await applySnapshot(entry.value, number);
      return { applied: true, snapshot: true };
    }
    const ctx = createApplyContext(options);
    const result = await applyEntryToContext(entry, number, ctx);
    if (result.applied) finalizeApplyContext(ctx);
    return result;
  }

  function captureLocalChanges() {
    if (!isLinked() || !get(KEYS.firstSyncDone, false)) return [];
    const items = collectItems();
    const baseline = loadBaseline();
    const added = [];
    const baselineUpdates = new Map();
    for (const [key, entry] of items) {
      const exists = Object.prototype.hasOwnProperty.call(baseline, key);
      if (!exists || JSON.stringify(baseline[key]) !== JSON.stringify(entry.value)) {
        added.push({ id: randomEntryId(), kind: entry.kind, itemId: entry.itemId, value: entry.value });
        baselineUpdates.set(key, entry.value);
      }
    }
    for (const key of Object.keys(baseline)) {
      if (items.has(key)) continue;
      const split = key.indexOf(':');
      const kind = split >= 0 ? key.slice(0, split) : '';
      const itemId = split >= 0 ? key.slice(split + 1) : key;
      if (!kind || !itemId) continue;
      added.push({ id: randomEntryId(), kind, itemId, value: null });
      baselineUpdates.set(key, null);
    }
    if (added.length > 0) {
      const outbox = get(KEYS.outbox, []) || [];
      set(KEYS.outbox, outbox.concat(added));
    }
    updateBaselineEntries(baselineUpdates);
    return added;
  }

  async function pushOutbox(options = {}) {
    const pairId = get(KEYS.pairId, null);
    const keyHex = get(KEYS.key, null);
    if (!pairId || !keyHex) return { pushed: 0, reason: 'not_linked' };
    const deviceId = getDeviceId();
    const outbox = get(KEYS.outbox, []) || [];
    const pending = [];
    const skippedIds = new Set();
    let tooLarge = 0;
    for (const entry of outbox) {
      if (typeof entry.number === 'number') continue;
      if (isEntryTooLarge(entry, keyHex)) {
        tooLarge += 1;
        skippedIds.add(entry.id);
        continue;
      }
      pending.push(entry);
    }
    if (skippedIds.size > 0) {
      set(KEYS.outbox, outbox.filter((entry) => !skippedIds.has(entry.id)));
    }
    if (pending.length === 0) return { pushed: 0, tooLarge };
    const batches = chunkEntries(pending, ENTRY_BATCH_LIMIT, ENTRY_BATCH_MAX_BYTES);
    let pushed = 0;
    const allNumbers = [];
    for (const batch of batches) {
      if (options.isCanceled && options.isCanceled()) {
        const canceledError = new Error('Sync canceled');
        canceledError.canceled = true;
        throw canceledError;
      }
      const res = await postEncryptedEntries(pairId, keyHex, deviceId, batch, { signal: options.signal });
      if (res.unlinked) return { pushed, unlinked: true, numbers: allNumbers, tooLarge };
      if (res.relinkRequired) return { pushed, relinkRequired: true, numbers: allNumbers, tooLarge };
      const numbers = Array.isArray(res.numbers) ? res.numbers : [];
      const versions = get(KEYS.itemVersions, {}) || {};
      const pushedIds = new Set();
      batch.forEach((entry, index) => {
        versions[itemKey(entry)] = numbers[index];
        pushedIds.add(entry.id);
      });
      set(KEYS.itemVersions, versions);
      set(KEYS.outbox, (get(KEYS.outbox, []) || []).filter((entry) => !pushedIds.has(entry.id)));
      pushed += pushedIds.size;
      allNumbers.push(...numbers);
    }
    return { pushed, numbers: allNumbers, tooLarge };
  }

  function isEntryNumber(value) {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= maxEntryNumber;
  }

  function isServerLastNumber(value) {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maxEntryNumber;
  }

  function unexpectedResponseError() {
    const error = new Error('The sync server sent an unexpected response. Try again later.');
    error.temporary = true;
    error.retryable = true;
    return error;
  }

  function tooMuchDataError() {
    const error = new Error('Too much data to receive. Local data was not changed.');
    error.tooMuchData = true;
    return error;
  }

  function validateEntriesPage(json, options) {
    const since = options.since;
    const limit = options.limit;
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw unexpectedResponseError();
    if (!Array.isArray(json.entries)) throw unexpectedResponseError();
    if (!isServerLastNumber(json.lastEntryNumber)) throw unexpectedResponseError();
    const serverLast = json.lastEntryNumber;
    if (serverLast < since) throw unexpectedResponseError();
    const pieces = json.entries;
    if (pieces.length > limit) throw unexpectedResponseError();
    let previous = since;
    for (const piece of pieces) {
      if (!piece || typeof piece !== 'object' || Array.isArray(piece)) throw unexpectedResponseError();
      if (!isEntryNumber(piece.number)) throw unexpectedResponseError();
      if (piece.number <= previous) throw unexpectedResponseError();
      if (piece.number > serverLast) throw unexpectedResponseError();
      if (typeof piece.data !== 'string' || piece.data.length === 0) throw unexpectedResponseError();
      previous = piece.number;
    }
    return { pieces, serverLast };
  }

  function validateConfirmResponse(json, upTo) {
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw unexpectedResponseError();
    if (!isServerLastNumber(json.lastEntryNumber)) throw unexpectedResponseError();
    if (json.lastEntryNumber < upTo) throw unexpectedResponseError();
  }

  function validatePushNumbers(json, sentCount) {
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw unexpectedResponseError();
    if (!Array.isArray(json.numbers)) throw unexpectedResponseError();
    const numbers = json.numbers;
    if (numbers.length !== sentCount) throw unexpectedResponseError();
    let previous = 0;
    for (const number of numbers) {
      if (!isEntryNumber(number)) throw unexpectedResponseError();
      if (number <= previous) throw unexpectedResponseError();
      previous = number;
    }
    return numbers;
  }

  async function pullEntries(options = {}) {
    const pairId = get(KEYS.pairId, null);
    const keyHex = get(KEYS.key, null);
    if (!pairId || !keyHex) return { pulled: 0, reason: 'not_linked' };
    const deviceId = getDeviceId();
    let since = Number(get(KEYS.appliedNumber, 0)) || 0;
    const startSince = since;
    const confirmWasPending = get(KEYS.confirmPending, false) === true;
    const limit = PULL_PAGE_LIMIT;
    const signal = options.signal;
    let hadEntries = false;
    let pulled = 0;
    let skipped = 0;
    let processed = 0;
    let totalKnown = null;
    const isCanceled = typeof options.isCanceled === 'function' ? options.isCanceled : () => false;
    while (true) {
      if (isCanceled()) {
        const canceledError = new Error('Sync canceled');
        canceledError.canceled = true;
        throw canceledError;
      }
      const res = await pairRequest('entries/pull', { since, limit }, { signal });
      if (res.unlinked) return { pulled, skipped, unlinked: true };
      if (res.relinkRequired) return { pulled, relinkRequired: true };
      const page = validateEntriesPage(res.json, { since, limit });
      const pieces = page.pieces;
      if (pieces.length > 0) totalKnown = Math.max(processed, page.serverLast - startSince);
      if (pieces.length === 0) break;
      let progressed = false;
      hadEntries = true;
      setKnownEntryNumber(page.serverLast);
      set(KEYS.confirmPending, true);
      let ctx = createApplyContext({ fromRemote: true });
      for (const piece of pieces) {
        const decrypted = syncCrypto.decryptEntryDetailed(piece.data, keyHex, { pairId, number: piece.number });
        if (!decrypted.ok) {
          skipped += 1;
          logSkippedEntry(piece.number, decrypted.reason);
        } else {
          const payload = decrypted.payload;
          if (payload.kind === 'snapshot') {
            finalizeApplyContext(ctx);
            ctx = createApplyContext({ fromRemote: true });
            const appliedSnapshot = await applySnapshot(payload.value, piece.number);
            if (appliedSnapshot !== false) pulled += 1;
            else {
              skipped += 1;
              logSkippedEntry(piece.number, 'already applied');
            }
          } else {
            const result = await applyEntryToContext(payload, piece.number, ctx);
            if (result && result.applied) pulled += 1;
            else {
              skipped += 1;
              logSkippedEntry(piece.number, (result && result.reason) || 'not applied');
            }
          }
        }
        since = piece.number;
        processed += 1;
        progressed = true;
      }
      finalizeApplyContext(ctx);
      set(KEYS.appliedNumber, since);
      if (typeof options.onProgress === 'function') {
        try {
          const done = totalKnown && totalKnown > 0 ? Math.min(processed, totalKnown) : processed;
          options.onProgress({
            stage: 'download',
            stageLabel: 'Updating',
            title: 'Updating synced data',
            activity: totalKnown && totalKnown > 0
              ? `Updating items ${done} of ${totalKnown}…`
              : `Updating items ${done}…`,
            done,
            total: totalKnown && totalKnown > 0 ? totalKnown : null,
            isComplete: false,
            canceled: false
          });
        } catch (e) {}
      }
      // Stop when the page is short, or when the server returned no new
      // numbers (so a repeated page cannot loop forever).
      if (!progressed || pieces.length < limit) break;
    }
    // An empty pull needs no confirm call. This saves one round trip on every
    // idle sync while still retrying a confirm that failed earlier.
    if (hadEntries || confirmWasPending) {
      const confirm = await pairRequest('confirm', { upTo: since });
      if (confirm.unlinked) return { pulled, skipped, unlinked: true };
      if (confirm.relinkRequired) return { pulled, relinkRequired: true };
      validateConfirmResponse(confirm.json, since);
      set(KEYS.confirmPending, false);
    }
    if (get(KEYS.firstSyncDone, false) === true || pulled > 0) set(KEYS.lastSyncedAt, now());
    set(KEYS.unlinked, false);
    return { pulled, skipped, lastApplied: since };
  }

  function resetFirstSyncMetadata(clearChoice) {
    if (clearChoice) set(KEYS.firstSyncChoice, null);
    set(KEYS.firstSyncDone, false);
    set(KEYS.outbox, []);
    set(KEYS.itemVersions, {});
    set(KEYS.appliedNumber, 0);
    set(KEYS.entryNumber, 0);
    set(KEYS.confirmPending, false);
    clearBaseline();
  }

  async function runFirstSyncSend() {
    const pairId = get(KEYS.pairId, null);
    const keyHex = get(KEYS.key, null);
    if (!keyHex) return { ok: false, linked: false, reason: 'not_linked' };
    const deviceId = getDeviceId();
    activeFirstSync = true;
    firstSyncCanceled = false;
    firstSyncAbort = typeof AbortController === 'function' ? new AbortController() : null;
    let total = 0;
    let done = 0;
    let pushed = 0;
    let tooLarge = 0;
    try {
      emitProgress({
        stage: 'scanning',
        stageLabel: 'Preparing',
        title: 'Preparing your data',
        activity: 'Reading bookmarks, settings, history, and cookies…',
        done: 0,
        total: null,
        isComplete: false,
        canceled: false
      });
      await yieldToLoop();
      throwIfCanceled();

      if (hasCookiesSync()) await refreshLocalCookies();
      const allSettings = getAllSettings() || {};
      const settingEntries = [];
      for (const [key, value] of Object.entries(allSettings)) {
        if (!isSyncableSettingKey(key)) continue;
        if (value === null || value === undefined) continue;
        settingEntries.push({ kind: 'settings', itemId: key, value });
      }
      await yieldToLoop();
      throwIfCanceled();

      const bookmarkEntries = [];
      for (const [id, node] of collectBookmarkNodes()) {
        bookmarkEntries.push({ kind: 'bookmarks', itemId: id, value: node });
      }
      const pinEntries = collectPinnedList().map((pin) => ({ kind: 'pinned', itemId: pin.url, value: pin }));
      const extensionEntries = collectExtensionsList().map((ext) => ({ kind: 'extensions', itemId: ext.id, value: ext }));
      const cookieEntries = collectCookieList().map((cookie) => ({
        kind: 'cookies',
        itemId: cookieItemId(cookie),
        value: cookie
      }));
      await yieldToLoop();
      throwIfCanceled();

      let fallbackHistory = null;
      let historyTotal = 0;
      if (typeof deps.listHistoryPage === 'function' && typeof deps.countHistory === 'function') {
        historyTotal = Number(deps.countHistory()) || 0;
      } else {
        const raw = typeof listHistory === 'function' ? listHistory() : [];
        fallbackHistory = Array.isArray(raw) ? raw : [];
        historyTotal = fallbackHistory.length;
      }
      total = settingEntries.length + bookmarkEntries.length + pinEntries.length + extensionEntries.length + cookieEntries.length + historyTotal;

      const pushBatch = async (rawEntries, label) => {
        if (!rawEntries || rawEntries.length === 0) return;
        throwIfCanceled();
        await yieldToLoop();
        throwIfCanceled();
        const res = await postEncryptedEntries(pairId, keyHex, deviceId, rawEntries, {
          signal: firstSyncAbort ? firstSyncAbort.signal : undefined
        });
        if (res.unlinked) {
          const error = new Error('This computer was unlinked');
          error.unlinked = true;
          throw error;
        }
        if (res.relinkRequired) {
          const error = new Error('Link this computer again.');
          error.relinkRequired = true;
          throw error;
        }
        const numbers = Array.isArray(res.numbers) ? res.numbers : [];
        const versions = get(KEYS.itemVersions, {}) || {};
        const baselineUpdates = new Map();
        rawEntries.forEach((entry, index) => {
          const number = numbers[index];
          const key = itemKey(entry);
          versions[key] = number;
          pushed += 1;
          baselineUpdates.set(key, entry.value === undefined ? null : entry.value);
        });
        set(KEYS.itemVersions, versions);
        updateBaselineEntries(baselineUpdates);
        done += rawEntries.length;
        emitProgress({
          stage: 'upload',
          stageLabel: 'Sending',
          title: 'Sending your starting copy',
          activity: `Sending ${label} (${done} of ${total})…`,
          done,
          total,
          isComplete: false,
          canceled: false
        });
      };

      const pushList = async (list, label) => {
        const sendable = [];
        for (const entry of list) {
          if (isEntryTooLarge(entry, keyHex)) {
            tooLarge += 1;
            done += 1;
            updateBaselineEntries(new Map([[itemKey(entry), entry.value === undefined ? null : entry.value]]));
            continue;
          }
          sendable.push(entry);
        }
        const batches = chunkEntries(sendable, FIRST_SYNC_ENTRY_BATCH, ENTRY_BATCH_MAX_BYTES);
        for (const batch of batches) {
          throwIfCanceled();
          await pushBatch(batch, label);
        }
      };

      emitProgress({
        stage: 'upload',
        stageLabel: 'Sending',
        title: 'Sending your starting copy',
        activity: `Sending settings (${done} of ${total})…`,
        done: 0,
        total,
        isComplete: false,
        canceled: false
      });
      await yieldToLoop();
      await pushList(settingEntries, 'settings');
      await yieldToLoop();
      await pushList(bookmarkEntries, 'bookmarks');
      await yieldToLoop();
      await pushList(pinEntries, 'pinned sites');
      await pushList(extensionEntries, 'extensions');
      await pushList(cookieEntries, 'cookies');

      if (historyTotal > 0) {
        let offset = 0;
        while (true) {
          throwIfCanceled();
          const raw = fallbackHistory
            ? fallbackHistory.slice(offset, offset + FIRST_SYNC_HISTORY_PAGE)
            : deps.listHistoryPage(FIRST_SYNC_HISTORY_PAGE, offset);
          if (!raw || raw.length === 0) break;
          const historyEntries = raw.map(normalizeHistoryItem).filter(Boolean).map((row) => ({
            kind: 'history',
            itemId: row.url,
            value: row
          }));
          await pushList(historyEntries, 'history');
          offset += raw.length;
          await yieldToLoop();
          if (raw.length < FIRST_SYNC_HISTORY_PAGE) break;
          if (!fallbackHistory && offset >= historyTotal) break;
        }
      }

      throwIfCanceled();
      const markerRes = await postEncryptedEntries(pairId, keyHex, deviceId, [
        { kind: 'first_sync_end', itemId: 'end', value: { done: true } }
      ], {
        signal: firstSyncAbort ? firstSyncAbort.signal : undefined
      });
      if (markerRes.unlinked) {
        emitFinalUnlinkedProgress();
        return { ok: false, unlinked: true };
      }
      if (markerRes.relinkRequired) return { ok: false, relinkRequired: true, error: 'Link this computer again.' };

      set(KEYS.firstSyncChoice, 'this');
      set(KEYS.firstSyncDone, true);
      set(KEYS.outbox, []);
      set(KEYS.confirmPending, false);
      set(KEYS.lastError, null);
      set(KEYS.unlinked, false);
      set(KEYS.lastSyncedAt, now());
      clearFirstSyncResume();
      const tooLargeNote = tooLarge > 0
        ? ` ${tooLarge} ${tooLarge === 1 ? 'item' : 'items'} too large to sync.`
        : '';
      const summary = `Sent ${pushed} items from this computer.${tooLargeNote}`;
      emitProgress({
        stage: 'done',
        stageLabel: 'Done',
        title: 'First sync complete',
        activity: summary,
        summary,
        done: total,
        total,
        isComplete: true,
        canceled: false
      });
      return { ok: true, firstSync: true, pushed, total, tooLarge };
    } catch (e) {
      if (e && (e.canceled || firstSyncCanceled)) {
        resetFirstSyncMetadata(true);
        clearFirstSyncResume();
        const summary = 'First sync canceled. Local data was not changed.';
        emitProgress({
          stage: 'canceled',
          stageLabel: 'Canceled',
          title: 'First sync canceled',
          activity: summary,
          summary,
          done: 0,
          total: null,
          isComplete: true,
          canceled: true
        });
        return { ok: false, canceled: true };
      }
      if (e && e.unlinked) {
        emitFinalUnlinkedProgress();
        return { ok: false, unlinked: true };
      }
      const message = (e && e.message) || 'Sync failed';
      set(KEYS.lastError, message);
      emitProgress({
        stage: 'error',
        stageLabel: 'Failed',
        title: 'First sync failed',
        activity: message,
        summary: message,
        isComplete: true,
        canceled: false,
        error: true
      });
      const relinkRequired = !!(e && e.relinkRequired);
      return {
        ok: false,
        error: message,
        unlinked: false,
        relinkRequired,
        unauthorized: !!(e && e.unauthorized),
        retryable: !relinkRequired && !(e && e.retryable === false),
        temporary: !relinkRequired && !(e && e.retryable === false),
        network: !!(e && e.network)
      };
    } finally {
      activeFirstSync = false;
      firstSyncAbort = null;
    }
  }

  async function runFirstSyncReceive(choice) {
    const pairId = get(KEYS.pairId, null);
    const keyHex = get(KEYS.key, null);
    if (!keyHex) return { ok: false, linked: false, reason: 'not_linked' };
    const deviceId = getDeviceId();
    activeFirstSync = true;
    firstSyncCanceled = false;
    firstSyncAbort = typeof AbortController === 'function' ? new AbortController() : null;
    const staged = {
      settings: new Map(),
      bookmarks: new Map(),
      pinned: new Map(),
      history: new Map(),
      extensions: new Map(),
      cookies: new Map()
    };
    let snapshot = null;
    let markerSeen = false;
    let piecesProcessed = 0;
    let totalPieces = null;
    let lastNumber = 0;
    let skipped = 0;
    let since = Number(get(KEYS.appliedNumber, 0)) || 0;
    let stagedEntryCount = 0;
    let stagedByteCount = 0;
    let pageCheckpoint = null;

    function updateStagedStats(entries, bytes) {
      stagedEntryCount = Math.max(0, entries);
      stagedByteCount = Math.max(0, bytes);
      firstSyncStagedStats = { entries: stagedEntryCount, bytes: stagedByteCount };
    }

    function stagedPayloadSize(payload) {
      try {
        return Buffer.byteLength(JSON.stringify(payload === undefined ? null : payload), 'utf8');
      } catch (e) {
        return 0;
      }
    }

    function freeStaged(kind) {
      if (kind) {
        const map = staged[kind];
        let bytes = 0;
        for (const item of map.values()) bytes += item.bytes;
        updateStagedStats(stagedEntryCount - map.size, stagedByteCount - bytes);
        map.clear();
        return;
      }
      for (const map of Object.values(staged)) map.clear();
      snapshot = null;
      updateStagedStats(0, 0);
    }

    function stageEntry(kind, itemId, payload, number) {
      const map = staged[kind];
      const existing = map.get(itemId);
      if (existing && typeof existing.number === 'number' && typeof number === 'number' && existing.number >= number) {
        return false;
      }
      const bytes = stagedPayloadSize(payload);
      const nextCount = stagedEntryCount + (existing ? 0 : 1);
      const nextBytes = stagedByteCount - (existing ? existing.bytes : 0) + bytes;
      if (nextCount > firstSyncMaxStagedEntries || nextBytes > firstSyncMaxStagedBytes) {
        throw tooMuchDataError();
      }
      map.set(itemId, { payload, number, bytes });
      updateStagedStats(nextCount, nextBytes);
      return true;
    }

    function stageSnapshot(payload, number) {
      const bytes = stagedPayloadSize(payload);
      const nextCount = stagedEntryCount + (snapshot ? 0 : 1);
      const nextBytes = stagedByteCount - (snapshot ? snapshot.bytes : 0) + bytes;
      if (nextCount > firstSyncMaxStagedEntries || nextBytes > firstSyncMaxStagedBytes) {
        throw tooMuchDataError();
      }
      snapshot = { payload, number, bytes };
      updateStagedStats(nextCount, nextBytes);
    }

    try {
      updateStagedStats(0, 0);
      const savedResume = loadFirstSyncResume();
      if (savedResume) {
        const cp = savedResume.checkpoint;
        since = cp.since;
        lastNumber = cp.lastNumber;
        piecesProcessed = cp.piecesProcessed;
        totalPieces = cp.totalPieces;
        markerSeen = cp.markerSeen;
        pageCheckpoint = savedResume.pageCheckpoint;
        let entryCount = 0;
        let byteCount = 0;
        for (const kind of Object.keys(staged)) {
          for (const [itemId, payload] of cp.staged[kind]) {
            const bytes = stagedPayloadSize(payload);
            staged[kind].set(itemId, { payload, bytes });
            entryCount += 1;
            byteCount += bytes;
          }
        }
        if (cp.snapshot) {
          const bytes = stagedPayloadSize(cp.snapshot.payload);
          snapshot = { payload: cp.snapshot.payload, number: cp.snapshot.number, bytes };
          entryCount += 1;
          byteCount += bytes;
        }
        updateStagedStats(entryCount, byteCount);
      }
      emitProgress({
        stage: 'download',
        stageLabel: 'Receiving',
        title: 'Receiving the starting copy',
        activity: since > 0 ? `Downloading items ${piecesProcessed}${totalPieces ? ` of ${totalPieces}` : ''}…` : 'Checking the other computer…',
        done: piecesProcessed,
        total: totalPieces,
        stagedEntries: stagedEntryCount,
        stagedBytes: stagedByteCount,
        isComplete: false,
        canceled: false
      });
      await yieldToLoop();
      throwIfCanceled();

      while (true) {
        throwIfCanceled();
        const res = await pairRequest('entries/pull', { since, limit: FIRST_SYNC_ENTRY_BATCH }, {
          signal: firstSyncAbort ? firstSyncAbort.signal : undefined
        });
        if (res.unlinked) {
          emitFinalUnlinkedProgress();
          return { ok: false, unlinked: true };
        }
        if (res.relinkRequired) return { ok: false, relinkRequired: true, error: 'Link this computer again.' };
        const page = validateEntriesPage(res.json, { since, limit: FIRST_SYNC_ENTRY_BATCH });
        const serverLast = page.serverLast;
        const pieces = page.pieces;
        setKnownEntryNumber(serverLast);
        if (totalPieces === null) totalPieces = serverLast;
        else totalPieces = Math.max(piecesProcessed, serverLast);
        if (pieces.length === 0) break;
        const sinceBeforePage = since;
        for (let i = 0; i < pieces.length; i += FIRST_SYNC_DECRYPT_CHUNK) {
          throwIfCanceled();
          const chunk = pieces.slice(i, i + FIRST_SYNC_DECRYPT_CHUNK);
          for (const piece of chunk) {
            const decrypted = syncCrypto.decryptEntryDetailed(piece.data, keyHex, { pairId, number: piece.number });
            if (!decrypted.ok) {
              skipped += 1;
              logSkippedEntry(piece.number, decrypted.reason);
            } else {
              const payload = decrypted.payload;
              if (payload.kind === 'snapshot') {
                stageSnapshot(payload, piece.number);
                markerSeen = true;
              } else if (payload.kind === 'first_sync_end') {
                markerSeen = true;
              } else if (staged[payload.kind] && typeof payload.itemId === 'string') {
                if (payload.kind !== 'settings' || isSyncableSettingKey(payload.itemId)) {
                  if (!stageEntry(payload.kind, payload.itemId, payload, piece.number)) {
                    skipped += 1;
                    logSkippedEntry(piece.number, 'already applied');
                  }
                }
              }
            }
            since = piece.number;
            lastNumber = Math.max(lastNumber, piece.number);
            piecesProcessed += 1;
          }
          saveFirstSyncResume(
            buildResumeCheckpoint({ since, lastNumber, piecesProcessed, totalPieces, markerSeen, snapshot, staged }),
            pageCheckpoint
          );
          emitProgress({
            stage: 'download',
            stageLabel: 'Receiving',
            title: 'Receiving the starting copy',
            activity: `Downloading items ${piecesProcessed}${totalPieces ? ` of ${totalPieces}` : ''}…`,
            done: piecesProcessed,
            total: totalPieces,
            stagedEntries: stagedEntryCount,
            stagedBytes: stagedByteCount,
            isComplete: false,
            canceled: false
          });
          await yieldToLoop();
        }
        pageCheckpoint = buildResumeCheckpoint({ since, lastNumber, piecesProcessed, totalPieces, markerSeen, snapshot, staged });
        saveFirstSyncResume(pageCheckpoint, pageCheckpoint);
        if (since === sinceBeforePage) break;
        if (pieces.length < FIRST_SYNC_ENTRY_BATCH) break;
      }

      throwIfCanceled();
      if (!markerSeen) {
        if (choice === null) return { ok: false, needsFirstSyncChoice: true };
        const summary = 'Waiting for the other computer to finish sending its starting copy.';
        emitProgress({
          stage: 'waiting',
          stageLabel: 'Waiting',
          title: 'Waiting for the other computer',
          activity: summary,
          summary,
          done: piecesProcessed,
          total: totalPieces,
          stagedEntries: stagedEntryCount,
          stagedBytes: stagedByteCount,
          isComplete: true,
          canceled: false
        });
        return { ok: true, firstSync: true, waitingForOther: true, pull: { pulled: 0, lastApplied: since } };
      }

      if (snapshot) {
        emitProgress({
          stage: 'apply',
          stageLabel: 'Saving',
          title: 'Saving the starting copy',
          activity: 'Applying settings, bookmarks, and history…',
          done: 0,
          total: 1,
          stagedEntries: stagedEntryCount,
          stagedBytes: stagedByteCount,
          isComplete: false,
          canceled: false
        });
        await yieldToLoop();
        const snapshotPayload = snapshot.payload;
        const snapshotNumber = snapshot.number;
        await applySnapshot(snapshotPayload.value, snapshotNumber);
        freeStaged();
        clearFirstSyncResume();
        const confirmUpTo = Math.max(lastNumber, Number(snapshotNumber) || 0);
        const confirm = await pairRequest('confirm', { upTo: confirmUpTo });
        if (confirm.unlinked) {
          emitFinalUnlinkedProgress();
          return { ok: false, unlinked: true };
        }
        if (confirm.relinkRequired) return { ok: false, relinkRequired: true, error: 'Link this computer again.' };
        validateConfirmResponse(confirm.json, confirmUpTo);
        set(KEYS.confirmPending, false);
        set(KEYS.lastError, null);
        const summary = skipped > 0
          ? `Starting copy received. Skipped ${skipped} unreadable entries.`
          : 'Starting copy received.';
        emitProgress({
          stage: 'done',
          stageLabel: 'Done',
          title: 'First sync complete',
          activity: summary,
          summary,
          done: 1,
          total: 1,
          stagedEntries: 0,
          stagedBytes: 0,
          isComplete: true,
          canceled: false
        });
        return { ok: true, firstSync: true, pull: { pulled: piecesProcessed, lastApplied: snapshotNumber } };
      }

      emitProgress({
        stage: 'apply',
        stageLabel: 'Saving',
        title: 'Saving the starting copy',
        activity: 'Applying settings, bookmarks, pinned sites, and history…',
        done: 0,
        total: stagedEntryCount,
        stagedEntries: stagedEntryCount,
        stagedBytes: stagedByteCount,
        isComplete: false,
        canceled: false
      });
      await yieldToLoop();
      throwIfCanceled();

      const allSettings = getAllSettings() || {};
      const incomingSettings = {};
      for (const item of staged.settings.values()) {
        const entry = item.payload;
        if (isSyncableSettingKey(entry.itemId)) {
          incomingSettings[entry.itemId] = sanitizeSettingValue(entry.itemId, entry.value === undefined ? null : entry.value);
        }
      }
      freeStaged('settings');
      const appliedSettings = {};
      const settingKeys = new Set(Object.keys(allSettings).concat(Object.keys(incomingSettings)));
      for (const key of settingKeys) {
        if (!isSyncableSettingKey(key)) continue;
        if (Object.prototype.hasOwnProperty.call(incomingSettings, key)) {
          if (JSON.stringify(allSettings[key]) !== JSON.stringify(incomingSettings[key])) {
            set(key, incomingSettings[key]);
            appliedSettings[key] = incomingSettings[key];
          }
        } else if (Object.prototype.hasOwnProperty.call(allSettings, key)) {
          set(key, null);
        }
      }

      const nodes = new Map();
      for (const item of staged.bookmarks.values()) {
        const entry = item.payload;
        const value = entry.value;
        if (!value || typeof value !== 'object') continue;
        const isFolder = value.type === 'folder';
        const id = typeof value.id === 'string' && value.id ? value.id : entry.itemId;
        const node = {
          id,
          type: isFolder ? 'folder' : 'link',
          title: value.title || (isFolder ? 'Folder' : 'Bookmark'),
          parentId: typeof value.parentId === 'string' && value.parentId ? value.parentId : null,
          index: Number.isFinite(Number(value.index)) ? Number(value.index) : 0
        };
        if (!isFolder) {
          node.url = value.url || '';
          node.favicon = value.favicon || null;
          if (value.dateAdded) node.dateAdded = value.dateAdded;
          const containerId = sanitizeContainerId(value.containerId);
          if (containerId) node.containerId = containerId;
        }
        if (node.parentId === id) node.parentId = null;
        nodes.set(id, node);
      }
      freeStaged('bookmarks');
      const tree = buildBookmarkTree(nodes);
      const pins = [];
      for (const item of staged.pinned.values()) {
        const entry = item.payload;
        if (entry.value === null || entry.value === undefined || typeof entry.value !== 'object') continue;
        const pin = normalizePin({ ...entry.value, url: entry.value.url || entry.itemId }, pins.length);
        if (pin) pins.push(pin);
      }
      freeStaged('pinned');
      pins.sort((a, b) => (a.index || 0) - (b.index || 0));
      const finalPins = pins.map((pin, index) => ({ ...pin, index }));
      const history = [];
      const seenHistory = new Set();
      for (const item of staged.history.values()) {
        const entry = item.payload;
        if (entry.value === null || entry.value === undefined || typeof entry.value !== 'object') continue;
        const row = normalizeHistoryItem({ ...entry.value, url: entry.value.url || entry.itemId });
        if (row && !seenHistory.has(row.url)) {
          seenHistory.add(row.url);
          history.push(row);
        }
      }
      freeStaged('history');
      const extensions = [];
      const seenExt = new Set();
      for (const item of staged.extensions.values()) {
        const entry = item.payload;
        if (entry.value === null || entry.value === undefined || typeof entry.value !== 'object') continue;
        const ext = normalizeExtensionItem({ ...entry.value, id: entry.value.id || entry.itemId });
        if (ext && !seenExt.has(ext.id)) {
          seenExt.add(ext.id);
          extensions.push(ext);
        }
      }
      freeStaged('extensions');
      const receivedCookies = [];
      for (const item of staged.cookies.values()) {
        const entry = item.payload;
        if (entry.value === null || entry.value === undefined) continue;
        const cookie = normalizeCookie(entry.value);
        if (cookie) receivedCookies.push(cookie);
      }
      freeStaged('cookies');
      if (hasCookiesSync()) await replaceAllCookies(receivedCookies);
      const appliedCookieCount = collectCookieList().length;

      if (typeof deps.applyFirstSyncSnapshot === 'function') {
        deps.applyFirstSyncSnapshot({
          appliedSettings,
          tree,
          pins: finalPins,
          history,
          cookies: receivedCookies,
          extensions: [],
          settingAll: Object.fromEntries(Array.from(settingKeys).filter((key) => isSyncableSettingKey(key)).map((key) => [key, Object.prototype.hasOwnProperty.call(incomingSettings, key) ? incomingSettings[key] : null]))
        });
      } else {
        replaceBookmarks(tree);
        replacePinned(finalPins);
        replaceHistory(history);
      }

      const baseline = new Map();
      for (const key of settingKeys) {
        if (!isSyncableSettingKey(key)) continue;
        let value = null;
        if (Object.prototype.hasOwnProperty.call(incomingSettings, key)) value = incomingSettings[key];
        else if (!Object.prototype.hasOwnProperty.call(allSettings, key)) continue;
        baseline.set('settings:' + key, value);
      }
      for (const [id, node] of nodes) baseline.set('bookmarks:' + id, node);
      for (const pin of finalPins) baseline.set('pinned:' + pin.url, pin);
      for (const row of history) baseline.set('history:' + row.url, row);
      for (const ext of collectExtensionsList()) baseline.set('extensions:' + ext.id, ext);
      for (const cookie of collectCookieList()) baseline.set('cookies:' + cookieItemId(cookie), cookie);
      replaceBaseline(baseline);

      set(KEYS.outbox, []);
      set(KEYS.itemVersions, {});
      const applied = Math.max(Number(get(KEYS.appliedNumber, 0)) || 0, Number(lastNumber) || 0);
      set(KEYS.appliedNumber, applied);
      set(KEYS.firstSyncChoice, 'other');
      set(KEYS.firstSyncDone, true);
      set(KEYS.unlinked, false);
      set(KEYS.lastSyncedAt, now());
      clearFirstSyncResume();
      const confirmUpTo = Math.max(lastNumber, applied);
      const confirm = await pairRequest('confirm', { upTo: confirmUpTo });
      if (confirm.unlinked) {
        emitFinalUnlinkedProgress();
        return { ok: false, unlinked: true };
      }
      if (confirm.relinkRequired) return { ok: false, relinkRequired: true, error: 'Link this computer again.' };
      validateConfirmResponse(confirm.json, confirmUpTo);
      set(KEYS.confirmPending, false);
      set(KEYS.lastError, null);

      notify({
        importedSettings: appliedSettings,
        importedBookmarks: tree,
        importedPinnedSites: finalPins,
        importedHistory: [],
        historyChanged: history.length > 0,
        importedExtensions: [],
        snapshot: true
      });
      let summary = `Received ${history.length} history items, ${nodes.size} bookmarks, ${finalPins.length} pinned sites, ${extensions.length} extensions, and ${appliedCookieCount} cookies.`;
      if (skipped > 0) summary += ` Skipped ${skipped} unreadable entries.`;
      emitProgress({
        stage: 'done',
        stageLabel: 'Done',
        title: 'First sync complete',
        activity: summary,
        summary,
        done: piecesProcessed,
        total: totalPieces || piecesProcessed,
        stagedEntries: 0,
        stagedBytes: 0,
        isComplete: true,
        canceled: false
      });
      return { ok: true, firstSync: true, pull: { pulled: piecesProcessed, lastApplied: lastNumber } };
    } catch (e) {
      if (e && (e.canceled || firstSyncCanceled)) {
        freeStaged();
        resetFirstSyncMetadata(true);
        const summary = 'First sync canceled. Local data was not changed.';
        emitProgress({
          stage: 'canceled',
          stageLabel: 'Canceled',
          title: 'First sync canceled',
          activity: summary,
          summary,
          done: 0,
          total: null,
          stagedEntries: 0,
          stagedBytes: 0,
          isComplete: true,
          canceled: true
        });
        return { ok: false, canceled: true };
      }
      if (e && e.unlinked) {
        freeStaged();
        emitFinalUnlinkedProgress();
        return { ok: false, unlinked: true };
      }
      const tooMuchData = !!(e && e.tooMuchData);
      const message = tooMuchData
        ? 'Too much data to receive. Local data was not changed.'
        : ((e && e.message) || 'Sync failed');
      freeStaged();
      emitProgress({
        stage: 'error',
        stageLabel: tooMuchData ? 'Too much data' : 'Failed',
        title: tooMuchData ? 'Too much data' : 'First sync failed',
        activity: message,
        summary: message,
        done: piecesProcessed,
        total: null,
        stagedEntries: 0,
        stagedBytes: 0,
        isComplete: true,
        canceled: false,
        error: true,
        tooMuchData
      });
      if (tooMuchData) return { ok: false, error: message, tooMuchData: true };
      const relinkRequired = !!(e && e.relinkRequired);
      return {
        ok: false,
        error: message,
        unlinked: false,
        relinkRequired,
        unauthorized: !!(e && e.unauthorized),
        retryable: !relinkRequired && !(e && e.retryable === false),
        temporary: !relinkRequired && !(e && e.retryable === false),
        network: !!(e && e.network)
      };
    } finally {
      freeStaged();
      activeFirstSync = false;
      firstSyncAbort = null;
    }
  }

  function cancelFirstSync() {
    if (!activeFirstSync) return { canceled: false };
    firstSyncCanceled = true;
    if (firstSyncAbort) {
      try { firstSyncAbort.abort(); } catch (e) {}
    }
    emitProgress({ activity: 'Canceling…', canceling: true });
    return { canceled: true };
  }

  function cancelNormalSync() {
    if (!activeNormalSync) return { canceled: false };
    normalSyncCanceled = true;
    if (normalSyncAbort) {
      try { normalSyncAbort.abort(); } catch (e) {}
    }
    emitProgress({ activity: 'Canceling…', canceling: true });
    return { canceled: true };
  }

  function cancelSync() {
    const first = cancelFirstSync();
    if (first && first.canceled) return first;
    return cancelNormalSync();
  }

  function setIssue(issue) {
    set(KEYS.lastIssue, issue || null);
  }

  function finishSyncResult(result) {
    if (!result) return result;
    if (result.ok) {
      setIssue(null);
      return result;
    }
    if (result.unlinked || result.canceled) return result;
    if (result.relinkRequired || result.unauthorized) {
      setIssue({ type: 'relink' });
    } else if (result.ok === false) {
      setIssue(result.network ? { type: 'temporary', network: true } : { type: 'temporary' });
    }
    return result;
  }

  async function runSyncNow() {
    if (hasLegacyLink()) {
      migrateLegacyLink();
      return { ok: false, linked: false, unlinked: true, reason: 'old_link', message: OLD_LINK_MESSAGE };
    }
    if (!isLinked()) {
      return { ok: false, linked: false, reason: get(KEYS.unlinked, false) ? 'unlinked' : 'not_linked' };
    }
    const deviceSecret = get(KEYS.deviceSecret, null);
    if (typeof deviceSecret !== 'string' || !deviceSecret) {
      setIssue({ type: 'relink' });
      return { ok: false, relinkRequired: true, error: 'Link this computer again.' };
    }
    const firstSyncDone = get(KEYS.firstSyncDone, false) === true;
    const choice = get(KEYS.firstSyncChoice, null);
    if (!firstSyncDone) {
      if (choice === 'this') return finishSyncResult(await runFirstSyncSend());
      if (choice === 'other' || choice === null) return finishSyncResult(await runFirstSyncReceive(choice));
      return { ok: false, needsFirstSyncChoice: true };
    }
    try {
      activeNormalSync = true;
      normalSyncCanceled = false;
      normalSyncAbort = typeof AbortController === 'function' ? new AbortController() : null;
      const signal = normalSyncAbort ? normalSyncAbort.signal : undefined;
      const isCanceled = () => normalSyncCanceled;
      emitProgress({
        stage: 'scanning',
        stageLabel: 'Checking',
        title: 'Checking for changes',
        activity: 'Looking for changes on this computer…',
        done: 0,
        total: null,
        isComplete: false,
        canceled: false
      });
      if (hasCookiesSync()) await refreshLocalCookies();
      if (isCanceled()) {
        const canceledError = new Error('Sync canceled');
        canceledError.canceled = true;
        throw canceledError;
      }
      captureLocalChanges();
      emitProgress({
        stage: 'upload',
        stageLabel: 'Sending',
        title: 'Sending your changes',
        activity: 'Sending local changes…',
        done: 0,
        total: null,
        isComplete: false,
        canceled: false
      });
      const push = await pushOutbox({ signal, isCanceled });
      if (push.unlinked) return { ok: false, unlinked: true };
      if (push.relinkRequired) {
        setIssue({ type: 'relink' });
        return { ok: false, relinkRequired: true, error: 'Link this computer again.' };
      }
      const pull = await pullEntries({ signal, isCanceled, onProgress: (update) => emitProgress(update) });
      if (pull.unlinked) return { ok: false, unlinked: true };
      if (pull.relinkRequired) {
        setIssue({ type: 'relink' });
        return { ok: false, relinkRequired: true, error: 'Link this computer again.' };
      }
      setIssue(null);
      set(KEYS.lastError, null);
      const summary = push.pushed > 0 || pull.pulled > 0
        ? `Synced ${push.pushed} sent and ${pull.pulled} received items.`
        : 'Everything is up to date.';
      emitProgress({
        stage: 'done',
        stageLabel: 'Done',
        title: 'Sync complete',
        activity: summary,
        summary,
        done: push.pushed + pull.pulled,
        total: push.pushed + pull.pulled,
        isComplete: true,
        canceled: false
      });
      return { ok: true, push, pull };
    } catch (e) {
      if (e && (e.canceled || normalSyncCanceled)) {
        const summary = 'Sync stopped. Napture will try again later.';
        emitProgress({
          stage: 'canceled',
          stageLabel: 'Canceled',
          title: 'Sync stopped',
          activity: summary,
          summary,
          done: 0,
          total: null,
          isComplete: true,
          canceled: true
        });
        return { ok: false, canceled: true };
      }
      if (e && e.unlinked) {
        set(KEYS.lastError, null);
        return { ok: false, unlinked: true };
      }
      const relinkRequired = !!(e && e.relinkRequired);
      const retryable = !relinkRequired && !(e && e.retryable === false);
      const network = !!(e && e.network);
      setIssue(relinkRequired ? { type: 'relink' } : (network ? { type: 'temporary', network: true } : { type: 'temporary' }));
      const message = (e && e.message) || 'Sync failed';
      set(KEYS.lastError, message);
      emitProgress({
        stage: 'error',
        stageLabel: 'Failed',
        title: 'Sync failed',
        activity: message,
        summary: message,
        done: 0,
        total: null,
        isComplete: true,
        canceled: false,
        error: true
      });
      return {
        ok: false,
        error: message,
        relinkRequired,
        unauthorized: !!(e && e.unauthorized),
        retryable,
        temporary: retryable,
        network,
        unlinked: false
      };
    } finally {
      activeNormalSync = false;
      normalSyncAbort = null;
    }
  }

  // Calls that arrive during a running sync share one follow-up run instead
  // of starting overlapping requests or doing the same work twice.
  let activeSync = null;
  let queuedSync = null;

  function syncNow() {
    if (activeSync) {
      if (!queuedSync) {
        queuedSync = activeSync.catch(() => {}).then(() => {
          queuedSync = null;
          return syncNow();
        });
      }
      return queuedSync;
    }
    activeSync = runSyncNow().finally(() => { activeSync = null; });
    return activeSync;
  }

  function createDeviceSecret() {
    return crypto.randomBytes(32).toString('hex');
  }

  async function createLinkCode(customName) {
    setDeviceName(customName);
    const deviceId = getDeviceId();
    const deviceName = getDeviceName();
    const deviceSecret = createDeviceSecret();
    const code = syncCrypto.generateLinkCode();
    const pairing = syncCrypto.derivePairingValues(code);
    const pairId = crypto.randomBytes(16).toString('hex');
    const key = syncCrypto.deriveKey(code, pairId);
    const res = await request('POST', '/pair/create', {
      pairId,
      lookupId: pairing.lookupId,
      verifierSalt: pairing.salt,
      verifier: pairing.verifier,
      deviceId,
      deviceName
    }, { deviceSecret });
    const json = await readJson(res);
    if (!res.ok) {
      throw new Error((json && json.error) || `Could not create link code (${res.status})`);
    }
    const pending = {
      pairId,
      code,
      key,
      version: syncCrypto.LINK_VERSION,
      deviceId,
      deviceSecret,
      deviceName,
      createdAt: now(),
      expiresAt: (json && json.expiresAt) || (now() + 10 * 60 * 1000)
    };
    set(KEYS.pendingLink, pending);
    set(KEYS.unlinked, false);
    set(KEYS.unlinkedReason, null);
    return { code: pending.code, pairId, expiresAt: pending.expiresAt };
  }

  function finalizeLink({ pairId, key, peerName, deviceSecret }) {
    set(KEYS.pairId, pairId);
    set(KEYS.key, key);
    set(KEYS.deviceSecret, deviceSecret);
    set(KEYS.linkVersion, syncCrypto.LINK_VERSION);
    set(KEYS.peerName, peerName || 'Other computer');
    set(KEYS.linkedAt, now());
    set(KEYS.unlinked, false);
    set(KEYS.unlinkedReason, null);
    set(KEYS.pendingLink, null);
    set(KEYS.outbox, []);
    set(KEYS.baseline, null);
    set(KEYS.itemVersions, {});
    set(KEYS.appliedNumber, 0);
    set(KEYS.entryNumber, 0);
    set(KEYS.firstSyncChoice, null);
    set(KEYS.firstSyncDone, false);
    clearFirstSyncResume();
    set(KEYS.confirmPending, false);
    set(KEYS.lastIssue, null);
    set(KEYS.lastError, null);
  }

  async function checkLink() {
    const pending = getPendingLink();
    if (!pending || !pending.pairId || !pending.key) return { linked: false, pending: false };
    if (typeof pending.deviceSecret !== 'string' || !pending.deviceSecret) {
      set(KEYS.pendingLink, null);
      return { linked: false, pending: false };
    }
    if (now() > (pending.expiresAt || 0)) {
      set(KEYS.pendingLink, null);
      return { linked: false, pending: false, expired: true };
    }
    const res = await request('POST', '/status', {
      pairId: pending.pairId,
      deviceId: pending.deviceId
    }, { deviceSecret: pending.deviceSecret });
    if (res.status === 404 || res.status === 410) {
      set(KEYS.pendingLink, null);
      return { linked: false, pending: false, expired: true };
    }
    const json = await readJson(res);
    if (!res.ok) throw new Error((json && json.error) || `Could not check link (${res.status})`);
    if (!json || typeof json !== 'object') throw invalidResponseError();
    const devices = Array.isArray(json.devices) ? json.devices : [];
    if (devices.length >= 2) {
      const other = devices.find((device) => device.id !== pending.deviceId);
      finalizeLink({
        pairId: pending.pairId,
        key: pending.key,
        deviceSecret: pending.deviceSecret,
        peerName: other && other.name
      });
      return { ...getSyncStatus(), justLinked: true };
    }
    return { linked: false, pending: true, code: pending.code, expiresAt: pending.expiresAt };
  }

  async function joinLinkCode(code, customName) {
    setDeviceName(customName);
    const normalized = syncCrypto.normalizeLinkCode(code);
    if (!normalized) {
      if (syncCrypto.looksLikePreviousLinkCode(code)) {
        throw new Error('This link code is from an older version. Show a new code and try again.');
      }
      throw new Error('Enter a valid link code');
    }
    const pairing = syncCrypto.derivePairingValues(normalized);
    const deviceId = getDeviceId();
    const deviceName = getDeviceName();
    const deviceSecret = createDeviceSecret();
    const res = await request('POST', '/pair/claim', {
      lookupId: pairing.lookupId,
      verifier: pairing.verifier,
      deviceId,
      deviceName
    }, { deviceSecret });
    const json = await readJson(res);
    if (!res.ok) {
      throw new Error((json && json.error === 'invalid_code') ? 'Invalid or expired link code' : ((json && json.error) || `Could not link (${res.status})`));
    }
    const pairId = json && typeof json.pairId === 'string' ? json.pairId : '';
    if (!/^[a-f0-9]{16,64}$/i.test(pairId)) throw new Error('Invalid link response');
    const devices = Array.isArray(json.devices) ? json.devices : [];
    const other = devices.find((device) => device.id !== deviceId);
    const key = syncCrypto.deriveKey(normalized, pairId);
    finalizeLink({ pairId, key, deviceSecret, peerName: other && other.name });
    return { ...getSyncStatus(), justLinked: true };
  }

  function chooseFirstSync(choice) {
    if (!isLinked()) throw new Error('This computer is not linked');
    if (choice === 'this') {
      // The data itself is read and sent in batches by syncNow.
      clearBaseline();
      clearFirstSyncResume();
      set(KEYS.itemVersions, {});
      set(KEYS.outbox, []);
      set(KEYS.appliedNumber, 0);
      set(KEYS.entryNumber, 0);
      set(KEYS.firstSyncChoice, 'this');
      set(KEYS.firstSyncDone, false);
      set(KEYS.lastError, null);
    } else if (choice === 'other') {
      set(KEYS.firstSyncChoice, 'other');
      set(KEYS.firstSyncDone, false);
      set(KEYS.outbox, []);
      clearBaseline();
      set(KEYS.itemVersions, {});
      set(KEYS.appliedNumber, 0);
      set(KEYS.entryNumber, 0);
      set(KEYS.lastError, null);
    } else {
      throw new Error('Unknown first sync choice');
    }
    return getSyncStatus();
  }

  async function unlink() {
    const pairId = get(KEYS.pairId, null);
    const deviceId = getDeviceId();
    const deviceSecret = get(KEYS.deviceSecret, null);
    if (pairId && deviceSecret) {
      try {
        await request('POST', '/unlink', { pairId, deviceId }, { deviceSecret });
      } catch (e) {}
    }
    markUnlinked();
    return { ok: true };
  }

  function getSyncStatus() {
    if (hasLegacyLink()) migrateLegacyLink();
    const linked = isLinked();
    const pending = getPendingLink();
    const pairId = get(KEYS.pairId, null);
    const firstSyncDone = get(KEYS.firstSyncDone, false) === true;
    const firstSyncChoice = get(KEYS.firstSyncChoice, null);
    const deviceSecret = get(KEYS.deviceSecret, null);
    const issue = linked ? get(KEYS.lastIssue, null) : null;
    const unlinkedReason = !linked ? (get(KEYS.unlinkedReason, null) || null) : null;
    return {
      linked,
      relinkRequired: linked && !(typeof deviceSecret === 'string' && deviceSecret),
      issue: issue && typeof issue === 'object' ? issue : null,
      unlinked: !linked && get(KEYS.unlinked, false) === true,
      unlinkedReason,
      unlinkedMessage: unlinkedReason === 'old_link' ? OLD_LINK_MESSAGE : null,
      pendingLink: !linked && !!(pending && pending.pairId),
      code: !linked && pending ? pending.code : null,
      expiresAt: !linked && pending ? pending.expiresAt : null,
      needsFirstSyncChoice: linked && !firstSyncDone && !firstSyncChoice,
      firstSyncChoice,
      firstSyncDone,
      waitingForOther: linked && !firstSyncDone && firstSyncChoice === 'other',
      deviceId: getDeviceId(),
      deviceName: getDeviceName(),
      peerName: get(KEYS.peerName, null),
      pairId: linked ? pairId : null,
      linkedAt: get(KEYS.linkedAt, null),
      lastSyncedAt: get(KEYS.lastSyncedAt, null),
      lastError: linked ? (get(KEYS.lastError, null) || null) : null,
      serverUrl: getServerUrl()
    };
  }

  let backgroundTimer = null;

  function isOnline() {
    if (!onlineProvider) return true;
    try {
      return onlineProvider() !== false;
    } catch (e) {
      return true;
    }
  }

  function setOnlineProvider(fn) {
    onlineProvider = typeof fn === 'function' ? fn : null;
  }

  function startBackgroundSync(intervalMs = BACKGROUND_SYNC_INTERVAL_MS) {
    if (backgroundTimer) return;
    backgroundTimer = setInterval(() => {
      try {
        if (!isOnline()) return;
        const status = getSyncStatus();
        if (status.linked) {
          syncNow().catch(() => {});
        } else if (status.pendingLink) {
          checkLink().catch(() => {});
        }
      } catch (e) {}
    }, intervalMs);
    if (backgroundTimer.unref) backgroundTimer.unref();
  }

  function stopBackgroundSync() {
    if (backgroundTimer) clearInterval(backgroundTimer);
    backgroundTimer = null;
  }

  function setExtensionsAdapter(adapter) {
    extensionsAdapter = adapter || null;
  }

  function setUserAgentProvider(fn) {
    userAgentProvider = typeof fn === 'function' ? fn : null;
  }

  async function checkHealth() {
    try {
      const res = await request('GET', '/healthz');
      return { ok: !!(res && res.ok), status: res ? res.status : 0 };
    } catch (e) {
      return { ok: false, status: 0, error: (e && e.message) || 'Health check failed' };
    }
  }

  return {
    keys: KEYS,
    getDeviceId,
    getDeviceName,
    setDeviceName,
    getServerUrl,
    setServerUrl,
    getServerUrlOverride,
    setServerUrlOverride,
    isLinked,
    getSyncStatus,
    createLinkCode,
    checkLink,
    joinLinkCode,
    chooseFirstSync,
    applySnapshot,
    applyEntry,
    captureLocalChanges,
    pushOutbox,
    pullEntries,
    syncNow,
    unlink,
    markUnlinked,
    startBackgroundSync,
    stopBackgroundSync,
    setExtensionsAdapter,
    setCookiesAdapter,
    refreshLocalCookies,
    resetCookiesSyncState,
    setUserAgentProvider,
    setOnlineProvider,
    checkHealth,
    cancelFirstSync,
    cancelNormalSync,
    cancelSync,
    getFirstSyncProgress: () => lastProgress,
    getFirstSyncStaged: () => ({ ...firstSyncStagedStats }),
    setFirstSyncProgressListener: (fn) => { progressListener = typeof fn === 'function' ? fn : () => {}; },
    _setNotify: (fn) => { notify = typeof fn === 'function' ? fn : () => {}; },
    collectItems,
    buildSnapshot,
    isProtectedSettingKey,
    isSyncableSettingKey
  };
}

function createDefaultEngine() {
  const deps = {
    getSetting: (key, defaultValue) => {
      const db = require('./history');
      return db.getSetting(key, defaultValue);
    },
    setSetting: (key, value) => {
      const db = require('./history');
      return db.setSetting(key, value);
    },
    getAllSettings: () => require('./history').getAllSettings(),
    listHistory: () => {
      const db = require('./history');
      return typeof db.searchHistory === 'function' ? db.searchHistory('', 0) : [];
    },
    countHistory: () => {
      const db = require('./history');
      return typeof db.countHistory === 'function' ? db.countHistory() : 0;
    },
    listHistoryPage: (limit, offset) => {
      const db = require('./history');
      return typeof db.getHistoryPage === 'function' ? db.getHistoryPage(limit, offset) : [];
    },
    replaceHistory: (items) => {
      const db = require('./history');
      if (typeof db.replaceAllHistory === 'function') {
        // Sync-applied rows are not a local visit, so do not notify the
        // change listener and schedule a follow-up push.
        db.replaceAllHistory(items, { silent: true });
        return;
      }
      try { db.clearAllHistory(); } catch (e) {}
      for (const item of items) {
        try { db.addHistory(item.url, item.title, item.favicon_url, item.last_visited_timestamp); } catch (e) {}
      }
    },
    upsertHistoryEntry: (row) => {
      const db = require('./history');
      if (typeof db.upsertHistoryRows === 'function') db.upsertHistoryRows([row], { silent: true });
    },
    upsertHistoryEntries: (rows) => {
      const db = require('./history');
      if (typeof db.upsertHistoryRows === 'function') db.upsertHistoryRows(rows, { silent: true });
    },
    deleteHistoryByUrl: (url) => {
      const db = require('./history');
      if (typeof db.deleteHistoryByUrl === 'function') db.deleteHistoryByUrl(url, { silent: true });
    },
    baselineLoad: () => {
      const db = require('./history');
      return typeof db.syncBaselineLoadAll === 'function' ? db.syncBaselineLoadAll() : {};
    },
    baselineUpdate: (updates) => {
      const db = require('./history');
      if (typeof db.syncBaselineUpdate === 'function') db.syncBaselineUpdate(updates);
    },
    baselineClear: () => {
      const db = require('./history');
      if (typeof db.syncBaselineClear === 'function') db.syncBaselineClear();
    },
    replaceBookmarks: (tree) => {
      const db = require('./history');
      db.setSetting('bookmarks_tree', tree);
      // Applying synced data is not a local edit: leave the old dirty flag
      // alone so nothing schedules a push back to the other computer.
      try { db.clearAllBookmarks(); db.addBookmarksBatch(tree, 0); } catch (e) {}
    },
    replacePinned: (pins) => {
      const db = require('./history');
      db.setSetting('pinned_sites_sync', pins);
    },
    listExtensions: () => {
      const stored = require('./history').getSetting(KEYS.extensionsList, []);
      return Array.isArray(stored) ? stored : [];
    },
    fetch: (...args) => globalThis.fetch(...args),
    now: () => Date.now(),
    notify: () => {}
  };
  return createSyncEngine(deps);
}

const defaultEngine = createDefaultEngine();

module.exports = {
  DEFAULT_SERVER_URL,
  KEYS,
  SYNCABLE_SETTING_KEYS,
  MAX_ENTRY_NUMBER,
  PULL_PAGE_LIMIT,
  BACKGROUND_SYNC_INTERVAL_MS,
  FIRST_SYNC_MAX_STAGED_ENTRIES,
  FIRST_SYNC_MAX_STAGED_BYTES,
  PROTECTED_SETTING_KEYS,
  isProtectedSettingKey,
  isSyncableSettingKey,
  createSyncEngine,
  createDefaultEngine,
  getDefaultSettingsSnapshot,
  getChangedUserSettings: (getAll) => getChangedUserSettings(getAll || (() => require('./history').getAllSettings())),
  sanitizeBookmarksTree,
  deduplicateBookmarksTree,
  flattenBookmarkTree,
  buildBookmarkTree,
  normalizePin,
  normalizeHistoryItem,
  normalizeExtensionItem,
  encryptPayload: syncCrypto.encryptPayload,
  decryptPayload: syncCrypto.decryptPayload,
  encryptEntry: syncCrypto.encryptEntry,
  decryptEntry: syncCrypto.decryptEntry,
  ...defaultEngine,
  setSyncUpdateNotifier: (fn) => { defaultEngine._setNotify(fn); },
  setCookiesImporter: (adapter) => { defaultEngine.setCookiesAdapter(adapter); },
  resetCookiesSyncState: () => { defaultEngine.resetCookiesSyncState(); },
  handleLocalChange: () => defaultEngine.syncNow(),
  pushData: () => defaultEngine.syncNow()
};
