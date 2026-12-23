'use strict';

// Napture Sync v1 engine.
// No accounts. Two computers link with a short code. Every local change is an
// entry with a server-assigned number. Entries are encrypted on this computer
// before they leave; the key is derived from the link code and stays local.
// The server is a dumb locker with one pair row and encrypted waiting pieces.

const crypto = require('crypto');
const os = require('os');
const syncCrypto = require('./sync-crypto');

const DEFAULT_SERVER_URL = 'https://sync.napture.xyz/api';

const KEYS = {
  pairId: 'sync_pair_id',
  key: 'sync_key',
  deviceId: 'sync_device_id',
  deviceName: 'sync_device_name',
  peerName: 'sync_peer_name',
  serverUrl: 'sync_server_url',
  pendingLink: 'sync_pending_link',
  linkedAt: 'sync_linked_at',
  lastSyncedAt: 'sync_last_synced_at',
  appliedNumber: 'sync_applied_number',
  itemVersions: 'sync_item_versions',
  outbox: 'sync_outbox',
  baseline: 'sync_baseline',
  firstSyncChoice: 'sync_first_sync_choice',
  firstSyncDone: 'sync_first_sync_done',
  unlinked: 'sync_unlinked',
  extensionsList: 'sync_extensions_list',
  confirmPending: 'sync_confirm_pending'
};

// Settings that must never be changed by remote sync. These protect site
// permissions, server address, DNS, privacy and extension preferences, plus
// local device secrets. The server address is also kept out of outgoing data.
const PROTECTED_SETTING_KEYS = new Set([
  'sync_server_url',
  'syncServerUrl',
  'server_url',
  'serverUrl',
  'sitePermissions',
  'sitePermissionsByContainer',
  'dnsProvider',
  'customDnsPrimary',
  'customDnsSecondary',
  'secureDns',
  'secureDnsEnabled',
  'customDohUrl',
  'dnsOverHttpsMode',
  'doNotTrack',
  'blockCookies',
  'cookiePopups',
  'safeBrowsing',
  'httpsOnly',
  'adBlock',
  'adBlockAllowlist',
  'customFilters',
  'netwatch',
  'blockAi',
  'blockAiFeatures',
  'blockAiSites',
  'blockAiGroup',
  'clearOnExit',
  'blockPopups',
  'blockLocationAccess',
  'blockMicCamera',
  'certificateExceptions',
  'certificateTrust',
  'downloadPath',
  'containers',
  'containerSites',
  'readerModePrefs',
  'grimoire_device_private_key',
  'grimoire_device_id',
  'grimoire_device_name',
  'grimoire_links',
  'grimoire_link2',
  'grimoire_link2_notice'
]);

const INTERNAL_SETTING_KEYS = new Set([
  'bookmarks_tree',
  'bookmarks_last_modified',
  'pinned_sites_sync',
  'pinned_sites_last_modified',
  'settings_last_modified',
  'installed_version',
  'update_status',
  'lastDownloadSpeedBps',
  'sync_extensions_list'
]);

function isProtectedSettingKey(key) {
  if (typeof key !== 'string' || !key) return true;
  if (key.startsWith('sync_')) return true;
  if (key.startsWith('grimoire_')) return true;
  if (key.startsWith('sitePermission')) return true;
  if (key.startsWith('extension')) return true;
  if (key.startsWith('extStorage')) return true;
  if (key.startsWith('ext_')) return true;
  if (PROTECTED_SETTING_KEYS.has(key)) return true;
  if (INTERNAL_SETTING_KEYS.has(key)) return true;
  if (key.endsWith('_last_modified') || key.endsWith('_last_synced')) return true;
  return false;
}

function isSyncableSettingKey(key) {
  return typeof key === 'string' && !!key && !isProtectedSettingKey(key);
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
    hardwareAcceleration: true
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
  // Development-only override set from the dev console. It is never written to
  // the settings store, so a test server address disappears when the app closes.
  let serverUrlOverride = null;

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

  function applyExtensionsList(list) {
    const clean = (list || []).map(normalizeExtensionItem).filter(Boolean);
    set(KEYS.extensionsList, clean);
    if (extensionsAdapter && typeof extensionsAdapter.apply === 'function') {
      try {
        const result = extensionsAdapter.apply(clean);
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch (e) {}
    } else if (typeof deps.applyExtensionsList === 'function') {
      try {
        const result = deps.applyExtensionsList(clean);
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch (e) {}
    }
    return clean;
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
    return !!(get(KEYS.pairId, null) && get(KEYS.key, null));
  }

  function randomEntryId() {
    return crypto.randomBytes(10).toString('hex');
  }

  async function request(method, requestPath, body) {
    const url = getServerUrl() + requestPath;
    const init = { method, headers: { Accept: 'application/json' } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    if (typeof AbortController === 'function') {
      const controller = new AbortController();
      init.signal = controller.signal;
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetchImpl(url, init);
        clearTimeout(timer);
        return res;
      } catch (e) {
        clearTimeout(timer);
        throw e;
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

  function markUnlinked() {
    set(KEYS.pairId, null);
    set(KEYS.key, null);
    set(KEYS.peerName, null);
    set(KEYS.pendingLink, null);
    set(KEYS.outbox, []);
    set(KEYS.baseline, null);
    set(KEYS.itemVersions, {});
    set(KEYS.appliedNumber, 0);
    set(KEYS.firstSyncChoice, null);
    set(KEYS.firstSyncDone, false);
    set(KEYS.confirmPending, false);
    set(KEYS.unlinked, true);
    notify({ unlinked: true });
  }

  async function pairRequest(method, suffix, body) {
    const pairId = get(KEYS.pairId, null);
    if (!pairId) return { unlinked: true };
    const res = await request(method, `/pair/${encodeURIComponent(pairId)}${suffix}`, body);
    if (res.status === 404 || res.status === 410) {
      markUnlinked();
      return { unlinked: true, status: res.status };
    }
    const json = await readJson(res);
    if (!res.ok) {
      const error = new Error((json && (json.error || json.message)) || `Sync request failed (${res.status})`);
      error.status = res.status;
      throw error;
    }
    return { ok: true, status: res.status, json };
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
      if (isSyncableSettingKey(key)) settings[key] = value;
    }
    const nodes = collectBookmarkNodes();
    return {
      settings,
      bookmarks: buildBookmarkTree(nodes),
      pinned: collectPinnedList(),
      history: collectHistoryList(),
      extensions: collectExtensionsList()
    };
  }

  function updateBaselineKey(key) {
    const items = collectItems();
    const baseline = get(KEYS.baseline, {}) || {};
    if (items.has(key)) baseline[key] = items.get(key).value;
    else delete baseline[key];
    set(KEYS.baseline, baseline);
  }

  async function applySnapshot(snapshot, number) {
    // If this computer also chose to send its data, the higher server number
    // wins, just like normal entries. This keeps both computers on one copy.
    if (typeof number === 'number' && number > 0) {
      const versions = get(KEYS.itemVersions, {}) || {};
      const ownNumber = versions['snapshot:snapshot'];
      if (typeof ownNumber === 'number' && ownNumber > number) return false;
    }
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
    const allSettings = getAllSettings() || {};
    const incomingSettings = snap.settings && typeof snap.settings === 'object' ? snap.settings : {};
    const appliedSettings = {};
    for (const [key, value] of Object.entries(incomingSettings)) {
      if (!isSyncableSettingKey(key)) continue;
      set(key, value);
      appliedSettings[key] = value;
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
    const extensions = (Array.isArray(snap.extensions) ? snap.extensions : []).map(normalizeExtensionItem).filter(Boolean);
    applyExtensionsList(extensions);

    set(KEYS.outbox, []);
    set(KEYS.itemVersions, {});
    const applied = Math.max(Number(get(KEYS.appliedNumber, 0)) || 0, Number(number) || 0);
    set(KEYS.appliedNumber, applied);
    set(KEYS.firstSyncChoice, 'other');
    set(KEYS.firstSyncDone, true);
    set(KEYS.baseline, serializeItems(collectItems()));
    notify({
      importedSettings: appliedSettings,
      importedBookmarks: tree,
      importedPinnedSites: pins,
      importedHistory: history,
      importedExtensions: extensions,
      snapshot: true
    });
    return true;
  }

  function applyBookmarkEntry(itemId, value) {
    const nodes = collectBookmarkNodes();
    if (value === null || value === undefined) {
      const removing = new Set([itemId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const node of nodes.values()) {
          if (node.parentId && removing.has(node.parentId) && !removing.has(node.id)) {
            removing.add(node.id);
            changed = true;
          }
        }
      }
      for (const id of removing) nodes.delete(id);
    } else if (typeof value === 'object') {
      const isFolder = value.type === 'folder';
      const id = typeof value.id === 'string' && value.id ? value.id : itemId;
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
    replaceBookmarks(buildBookmarkTree(nodes));
  }

  function applyPinnedEntry(itemId, value) {
    const list = collectPinnedList().filter((pin) => pin.url !== itemId);
    if (value !== null && value !== undefined && typeof value === 'object') {
      const pin = normalizePin({ ...value, url: value.url || itemId }, Number.isFinite(Number(value.index)) ? Number(value.index) : list.length);
      if (pin) list.push(pin);
    }
    list.sort((a, b) => (a.index || 0) - (b.index || 0));
    replacePinned(list.map((pin, index) => ({ ...pin, index })));
  }

  function applyHistoryEntry(itemId, value) {
    const list = collectHistoryList().filter((row) => row.url !== itemId);
    if (value !== null && value !== undefined && typeof value === 'object') {
      const row = normalizeHistoryItem({ ...value, url: value.url || itemId });
      if (row) list.push(row);
    }
    replaceHistory(list);
  }

  function applyExtensionEntry(itemId, value) {
    const list = collectExtensionsList().filter((ext) => ext.id !== itemId);
    if (value !== null && value !== undefined && typeof value === 'object') {
      const ext = normalizeExtensionItem({ ...value, id: value.id || itemId });
      if (ext) list.push(ext);
    }
    applyExtensionsList(list);
  }

  async function applyEntry(entry, number, options = {}) {
    if (!entry || typeof entry !== 'object' || typeof entry.kind !== 'string' || typeof entry.itemId !== 'string') {
      return { applied: false, reason: 'bad_entry' };
    }
    if (entry.kind === 'snapshot') {
      await applySnapshot(entry.value, number);
      return { applied: true, snapshot: true };
    }
    const key = itemKey(entry);
    const versions = get(KEYS.itemVersions, {}) || {};
    if (options.fromRemote !== false) {
      const current = versions[key];
      if (typeof current === 'number') {
        if (current > number) return { applied: false, reason: 'conflict_lost' };
        if (current === number) return { applied: false, reason: 'duplicate' };
      }
    }
    let applied = true;
    switch (entry.kind) {
      case 'settings':
        if (!isSyncableSettingKey(entry.itemId)) return { applied: false, reason: 'protected' };
        set(entry.itemId, entry.value === undefined ? null : entry.value);
        notify({ importedSettings: { [entry.itemId]: entry.value } });
        break;
      case 'bookmarks':
        applyBookmarkEntry(entry.itemId, entry.value);
        notify({ importedBookmarks: get('bookmarks_tree', []) });
        break;
      case 'pinned':
        applyPinnedEntry(entry.itemId, entry.value);
        notify({ importedPinnedSites: get('pinned_sites_sync', []) });
        break;
      case 'history':
        applyHistoryEntry(entry.itemId, entry.value);
        notify({ importedHistory: [entry.value].filter(Boolean) });
        break;
      case 'extensions':
        applyExtensionEntry(entry.itemId, entry.value);
        notify({ importedExtensions: collectExtensionsList() });
        break;
      default:
        applied = false;
        break;
    }
    if (!applied) return { applied: false, reason: 'unknown_kind' };
    versions[key] = number;
    set(KEYS.itemVersions, versions);
    updateBaselineKey(key);
    return { applied: true };
  }

  function captureLocalChanges() {
    if (!isLinked() || !get(KEYS.firstSyncDone, false)) return [];
    const items = collectItems();
    const baseline = get(KEYS.baseline, {}) || {};
    const added = [];
    for (const [key, entry] of items) {
      const exists = Object.prototype.hasOwnProperty.call(baseline, key);
      if (!exists || JSON.stringify(baseline[key]) !== JSON.stringify(entry.value)) {
        added.push({ id: randomEntryId(), kind: entry.kind, itemId: entry.itemId, value: entry.value });
      }
    }
    for (const key of Object.keys(baseline)) {
      if (items.has(key)) continue;
      const split = key.indexOf(':');
      const kind = split >= 0 ? key.slice(0, split) : '';
      const itemId = split >= 0 ? key.slice(split + 1) : key;
      if (!kind || !itemId) continue;
      added.push({ id: randomEntryId(), kind, itemId, value: null });
    }
    if (added.length > 0) {
      const outbox = get(KEYS.outbox, []) || [];
      set(KEYS.outbox, outbox.concat(added));
    }
    set(KEYS.baseline, serializeItems(items));
    return added;
  }

  async function pushOutbox() {
    const pairId = get(KEYS.pairId, null);
    const keyHex = get(KEYS.key, null);
    if (!pairId || !keyHex) return { pushed: 0, reason: 'not_linked' };
    const deviceId = getDeviceId();
    const outbox = get(KEYS.outbox, []) || [];
    const pending = outbox.filter((entry) => typeof entry.number !== 'number');
    if (pending.length === 0) return { pushed: 0 };
    const encrypted = pending.map((entry) => syncCrypto.encryptEntry({
      kind: entry.kind,
      itemId: entry.itemId,
      value: entry.value
    }, keyHex));
    const res = await pairRequest('POST', '/entries', { deviceId, entries: encrypted });
    if (res.unlinked) return { pushed: 0, unlinked: true };
    const numbers = (res.json && Array.isArray(res.json.numbers)) ? res.json.numbers : [];
    const versions = get(KEYS.itemVersions, {}) || {};
    const pushedIds = new Set();
    pending.forEach((entry, index) => {
      const number = numbers[index];
      if (typeof number === 'number') {
        versions[itemKey(entry)] = number;
        pushedIds.add(entry.id);
      }
    });
    set(KEYS.itemVersions, versions);
    set(KEYS.outbox, (get(KEYS.outbox, []) || []).filter((entry) => !pushedIds.has(entry.id)));
    return { pushed: pushedIds.size, numbers };
  }

  async function pullEntries() {
    const pairId = get(KEYS.pairId, null);
    const keyHex = get(KEYS.key, null);
    if (!pairId || !keyHex) return { pulled: 0, reason: 'not_linked' };
    const deviceId = getDeviceId();
    let since = Number(get(KEYS.appliedNumber, 0)) || 0;
    const res = await pairRequest('GET', `/entries?deviceId=${encodeURIComponent(deviceId)}&since=${since}`);
    if (res.unlinked) return { pulled: 0, unlinked: true };
    const pieces = (res.json && Array.isArray(res.json.entries)) ? res.json.entries.slice() : [];
    pieces.sort((a, b) => a.number - b.number);
    const hadEntries = pieces.length > 0;
    const confirmWasPending = get(KEYS.confirmPending, false) === true;
    let pulled = 0;
    if (hadEntries) set(KEYS.confirmPending, true);
    for (const piece of pieces) {
      if (!piece || typeof piece.number !== 'number' || piece.number <= since) continue;
      const payload = syncCrypto.decryptEntry(piece.data, keyHex);
      if (payload && typeof payload === 'object') {
        if (payload.kind === 'snapshot') {
          const appliedSnapshot = await applySnapshot(payload.value, piece.number);
          if (appliedSnapshot !== false) pulled += 1;
        } else {
          await applyEntry(payload, piece.number, { fromRemote: true });
          pulled += 1;
        }
      }
      since = piece.number;
      set(KEYS.appliedNumber, since);
    }
    // An empty pull needs no confirm call. This saves one round trip on every
    // idle sync while still retrying a confirm that failed earlier.
    if (hadEntries || confirmWasPending) {
      const confirm = await pairRequest('POST', '/confirm', { deviceId, upTo: since });
      if (confirm.unlinked) return { pulled, unlinked: true };
      set(KEYS.confirmPending, false);
    }
    if (get(KEYS.firstSyncDone, false) === true || pulled > 0) set(KEYS.lastSyncedAt, now());
    set(KEYS.unlinked, false);
    return { pulled, lastApplied: since };
  }

  async function runSyncNow() {
    if (!isLinked()) {
      return { ok: false, linked: false, reason: get(KEYS.unlinked, false) ? 'unlinked' : 'not_linked' };
    }
    const firstSyncDone = get(KEYS.firstSyncDone, false) === true;
    const choice = get(KEYS.firstSyncChoice, null);
    if (!firstSyncDone) {
      // When this computer has not chosen yet, check if the other computer
      // already chose this computer as the starting copy. If it did, the
      // snapshot arrives here and this computer takes it automatically.
      if (choice === 'other' || choice === null) {
        try {
          const pull = await pullEntries();
          if (pull.unlinked) return { ok: false, unlinked: true };
          const done = get(KEYS.firstSyncDone, false) === true;
          if (choice === null && !done) return { ok: false, needsFirstSyncChoice: true };
          return { ok: true, waitingForOther: !done, firstSync: true, pull };
        } catch (e) {
          return { ok: false, error: e.message, unlinked: !!e.unlinked };
        }
      }
      return { ok: false, needsFirstSyncChoice: true };
    }
    try {
      captureLocalChanges();
      const push = await pushOutbox();
      if (push.unlinked) return { ok: false, unlinked: true };
      const pull = await pullEntries();
      if (pull.unlinked) return { ok: false, unlinked: true };
      return { ok: true, push, pull };
    } catch (e) {
      return { ok: false, error: e.message, unlinked: e.unlinked === true || e.status === 404 };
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

  async function createLinkCode(customName) {
    setDeviceName(customName);
    const deviceId = getDeviceId();
    const deviceName = getDeviceName();
    const code = syncCrypto.generateLinkCode();
    const codeHash = syncCrypto.hashLinkCode(code);
    const pairId = crypto.randomBytes(16).toString('hex');
    const key = syncCrypto.deriveKey(code, pairId);
    const res = await request('POST', '/pair/create', { pairId, codeHash, deviceId, deviceName });
    const json = await readJson(res);
    if (!res.ok) {
      throw new Error((json && json.error) || `Could not create link code (${res.status})`);
    }
    const pending = {
      pairId,
      code,
      key,
      deviceId,
      deviceName,
      createdAt: now(),
      expiresAt: (json && json.expiresAt) || (now() + 10 * 60 * 1000)
    };
    set(KEYS.pendingLink, pending);
    set(KEYS.unlinked, false);
    return { code: pending.code, pairId, expiresAt: pending.expiresAt };
  }

  function finalizeLink({ pairId, key, peerName }) {
    set(KEYS.pairId, pairId);
    set(KEYS.key, key);
    set(KEYS.peerName, peerName || 'Other computer');
    set(KEYS.linkedAt, now());
    set(KEYS.unlinked, false);
    set(KEYS.pendingLink, null);
    set(KEYS.outbox, []);
    set(KEYS.baseline, null);
    set(KEYS.itemVersions, {});
    set(KEYS.appliedNumber, 0);
    set(KEYS.firstSyncChoice, null);
    set(KEYS.firstSyncDone, false);
    set(KEYS.confirmPending, false);
  }

  async function checkLink() {
    const pending = get(KEYS.pendingLink, null);
    if (!pending || !pending.pairId || !pending.key) return { linked: false, pending: false };
    if (now() > (pending.expiresAt || 0)) {
      set(KEYS.pendingLink, null);
      return { linked: false, pending: false, expired: true };
    }
    const res = await request('GET', `/pair/${encodeURIComponent(pending.pairId)}/status?deviceId=${encodeURIComponent(pending.deviceId)}`);
    if (res.status === 404 || res.status === 410) {
      set(KEYS.pendingLink, null);
      return { linked: false, pending: false, expired: true };
    }
    const json = await readJson(res);
    if (!res.ok) throw new Error((json && json.error) || `Could not check link (${res.status})`);
    const devices = (json && Array.isArray(json.devices)) ? json.devices : [];
    if (devices.length >= 2) {
      const other = devices.find((device) => device.id !== pending.deviceId);
      finalizeLink({ pairId: pending.pairId, key: pending.key, peerName: other && other.name });
      return { ...getSyncStatus(), justLinked: true };
    }
    return { linked: false, pending: true, code: pending.code, expiresAt: pending.expiresAt };
  }

  async function joinLinkCode(code, customName) {
    setDeviceName(customName);
    const normalized = syncCrypto.normalizeLinkCode(code);
    if (!normalized) throw new Error('Enter a valid link code');
    const codeHash = syncCrypto.hashLinkCode(normalized);
    const deviceId = getDeviceId();
    const deviceName = getDeviceName();
    const res = await request('POST', '/pair/claim', { codeHash, deviceId, deviceName });
    const json = await readJson(res);
    if (!res.ok) {
      throw new Error((json && json.error === 'invalid_code') ? 'Invalid or expired link code' : ((json && json.error) || `Could not link (${res.status})`));
    }
    const pairId = json && json.pairId;
    if (!pairId) throw new Error('Invalid link response');
    const devices = Array.isArray(json.devices) ? json.devices : [];
    const other = devices.find((device) => device.id !== deviceId);
    const key = syncCrypto.deriveKey(normalized, pairId);
    finalizeLink({ pairId, key, peerName: other && other.name });
    return { ...getSyncStatus(), justLinked: true };
  }

  function chooseFirstSync(choice) {
    if (!isLinked()) throw new Error('This computer is not linked');
    if (choice === 'this') {
      const items = collectItems();
      set(KEYS.baseline, serializeItems(items));
      set(KEYS.itemVersions, {});
      set(KEYS.outbox, [{
        id: randomEntryId(),
        kind: 'snapshot',
        itemId: 'snapshot',
        value: buildSnapshot()
      }]);
      set(KEYS.firstSyncChoice, 'this');
      set(KEYS.firstSyncDone, true);
    } else if (choice === 'other') {
      set(KEYS.firstSyncChoice, 'other');
      set(KEYS.firstSyncDone, false);
      set(KEYS.outbox, []);
      set(KEYS.baseline, null);
      set(KEYS.itemVersions, {});
    } else {
      throw new Error('Unknown first sync choice');
    }
    return getSyncStatus();
  }

  async function unlink() {
    const pairId = get(KEYS.pairId, null);
    const deviceId = getDeviceId();
    if (pairId) {
      try {
        await request('POST', `/pair/${encodeURIComponent(pairId)}/unlink`, { deviceId });
      } catch (e) {}
    }
    markUnlinked();
    return { ok: true };
  }

  function getSyncStatus() {
    const linked = isLinked();
    const pending = get(KEYS.pendingLink, null);
    const pairId = get(KEYS.pairId, null);
    const firstSyncDone = get(KEYS.firstSyncDone, false) === true;
    const firstSyncChoice = get(KEYS.firstSyncChoice, null);
    return {
      linked,
      unlinked: !linked && get(KEYS.unlinked, false) === true,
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
      serverUrl: getServerUrl()
    };
  }

  let backgroundTimer = null;

  function startBackgroundSync(intervalMs = 4000) {
    if (backgroundTimer) return;
    backgroundTimer = setInterval(() => {
      try {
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
    replaceHistory: (items) => {
      const db = require('./history');
      try { db.clearAllHistory(); } catch (e) {}
      for (const item of items) {
        try { db.addHistory(item.url, item.title, item.favicon_url, item.last_visited_timestamp); } catch (e) {}
      }
    },
    replaceBookmarks: (tree) => {
      const db = require('./history');
      db.setSetting('bookmarks_tree', tree);
      db.setSetting('bookmarks_last_modified', Date.now());
      try { db.clearAllBookmarks(); db.addBookmarksBatch(tree, 0); } catch (e) {}
    },
    replacePinned: (pins) => {
      const db = require('./history');
      db.setSetting('pinned_sites_sync', pins);
      db.setSetting('pinned_sites_last_modified', Date.now());
    },
    listExtensions: () => {
      const stored = require('./history').getSetting(KEYS.extensionsList, []);
      return Array.isArray(stored) ? stored : [];
    },
    applyExtensionsList: (list) => {
      require('./history').setSetting(KEYS.extensionsList, list);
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
  setCookiesImporter: () => {},
  resetCookiesSyncState: () => {},
  handleLocalChange: () => defaultEngine.syncNow(),
  pushData: () => defaultEngine.syncNow()
};
