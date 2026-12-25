
// Localization for bookmark and tab menus, using the shared i18n module.
// index.html also loads renderer.js, which declares `uiI18n` at the same global
// scope; a second top-level `let` there is a redeclaration SyntaxError that
// stops this whole file from running, so resolve the module lazily instead.
function bookmarksI18n() {
  try {
    if (typeof window !== 'undefined' && window.NaptureI18n) return window.NaptureI18n;
    if (typeof require === 'function') return require('../i18n');
  } catch (e) {
    return null;
  }
  return null;
}

function t(key, params) {
  const i18n = bookmarksI18n();
  if (!i18n) return key;
  if (typeof i18n.tr === 'function') return i18n.tr(key, params);
  return i18n.t(key, 'en-US', params);
}

// Escapes every character that can terminate an HTML attribute as well as
// text, so the result is safe in both contexts. The implementation lives in
// dom-utils.js, which index.html loads before this script.
const bookmarksDomUtils = (typeof require === 'function')
  ? require('./dom-utils')
  : window.NaptureDomUtils;
function escapeHtml(str) {
  return bookmarksDomUtils.escapeHtml(str);
}
let customBookmarks = [];
if (typeof window !== 'undefined') {
  window.loadBookmarks = loadBookmarks;
  window.findBookmark = findBookmark;
  window.findBookmarkByUrl = findBookmarkByUrl;
  window.saveBookmarks = saveBookmarks;
  window.renderCustomBookmarks = renderCustomBookmarks;
  Object.defineProperty(window, 'customBookmarks', {
    get() { return customBookmarks; },
    set(val) { customBookmarks = val; },
    configurable: true
  });
}
const bookmarksContainer = typeof document !== 'undefined' ? document.getElementById('bookmarks-container') : null;

// ----------------------------------------------------
// Container associations
// ----------------------------------------------------
// A bookmark remembers the container its tab was saved in, so reopening it
// never adopts the container of whichever tab happens to be active.
function normalizeBookmarkContainerId(value) {
  const shared = typeof normalizeContainerId === 'function'
    ? normalizeContainerId
    : (typeof window !== 'undefined' && typeof window.normalizeContainerId === 'function' ? window.normalizeContainerId : null);
  if (shared) return shared(value);
  const id = String(value == null ? '' : value).trim();
  return id && id !== 'none' && /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? id : 'none';
}

function resolveBookmarkContainerId(storedContainerId, url) {
  if (storedContainerId != null && String(storedContainerId).trim() !== '') {
    return normalizeBookmarkContainerId(storedContainerId);
  }
  const assigned = typeof getAssignedContainerId === 'function'
    ? getAssignedContainerId
    : (typeof window !== 'undefined' && typeof window.getAssignedContainerId === 'function' ? window.getAssignedContainerId : null);
  return assigned ? normalizeBookmarkContainerId(assigned(url)) : 'none';
}

function findBookmarkContainer(containerId) {
  const id = normalizeBookmarkContainerId(containerId);
  if (id === 'none') return null;
  const lookup = typeof getContainer === 'function'
    ? getContainer
    : (typeof window !== 'undefined' && typeof window.getContainer === 'function' ? window.getContainer : null);
  if (lookup) return lookup(id);
  const containers = (typeof window !== 'undefined' && window.currentSettings && Array.isArray(window.currentSettings.containers))
    ? window.currentSettings.containers
    : [];
  return containers.find((container) => container && container.id === id) || null;
}

function getBookmarkLiveTab(item) {
  if (!item || !item.tabId) return null;
  const list = (typeof window !== 'undefined' && Array.isArray(window.tabs)) ? window.tabs : [];
  return list.find((tab) => tab && tab.id === item.tabId) || null;
}

function normalizeBookmarkUrl(url) {
  return String(url == null ? '' : url).trim().toLowerCase().replace(/\/+$/, '');
}

function bookmarkUrlsMatch(a, b) {
  const left = normalizeBookmarkUrl(a);
  const right = normalizeBookmarkUrl(b);
  return Boolean(left && right && left === right);
}

// A favicon event belongs to a bookmark only when it comes from the page the
// bookmark points at. A saved tabId alone is not enough: a bookmarked tab can
// drift to another URL, and synced bookmarks have no local tabId at all.
function bookmarkMatchesTab(item, tabId, pageUrl) {
  if (!item) return false;
  const hasPageUrl = typeof pageUrl === 'string' && pageUrl.trim() !== '';
  if (hasPageUrl) {
    if (item.url && bookmarkUrlsMatch(item.url, pageUrl)) return true;
    return !item.url && tabId != null && item.tabId === tabId;
  }
  return tabId != null && item.tabId === tabId;
}

function getBookmarkLiveTabForIcon(item) {
  if (!item || typeof window === 'undefined' || !Array.isArray(window.tabs)) return null;
  const list = window.tabs;
  if (item.tabId) {
    const byId = list.find((tab) => tab && tab.id === item.tabId);
    if (byId && byId.favicon && (!byId.url || !item.url || bookmarkUrlsMatch(byId.url, item.url))) return byId;
  }
  if (item.url) {
    return list.find((tab) => tab && tab.favicon && bookmarkUrlsMatch(tab.url, item.url)) || null;
  }
  return null;
}

// The container a bookmark is drawn with: what it was saved in, what its open
// tab currently uses, or the site assignment that will apply when it opens.
function getBookmarkContainer(item) {
  if (!item || item.type === 'folder') return null;
  const liveTab = getBookmarkLiveTab(item);
  const containerId = (item.containerId != null && String(item.containerId).trim() !== '')
    ? normalizeBookmarkContainerId(item.containerId)
    : (liveTab && liveTab.containerId != null ? normalizeBookmarkContainerId(liveTab.containerId) : resolveBookmarkContainerId(null, item.url));
  return findBookmarkContainer(containerId);
}
const tabContextMenu = typeof document !== 'undefined' ? document.getElementById('tab-context-menu') : null;
let activeContextMenuTarget = null;
let isContextMenuOpen = false;

// Track tabIds created this session to prevent ensureBookmarkTabs from
// spawning duplicate webviews if window.tabs hasn't updated yet
const _sessionBookmarkTabIds = new Set();
let _loadBookmarksInProgress = false;

function isFolderHoverEnabled() {
  if (typeof window !== 'undefined' && window.currentSettings && typeof window.currentSettings.folderHoverOpen !== 'undefined') {
    return Boolean(window.currentSettings.folderHoverOpen);
  }
  return false;
}

// "Open Folders in a Menu" shows a folder's bookmarks in the same native menu
// the context menu uses, so opening a folder never pushes the rest of the
// bookmark list down.
function isFolderMenuEnabled() {
  if (typeof window !== 'undefined' && window.currentSettings && typeof window.currentSettings.openFolderInMenu !== 'undefined') {
    return Boolean(window.currentSettings.openFolderInMenu);
  }
  return false;
}

// A horizontal bookmark strip has no room for an expanded folder tree: opening
// one inline would push the rest of the bar sideways. Folders there always use
// the popup menu, whatever the "Open Folders in a Menu" setting says.
function isHorizontalPanelAnchor(el) {
  const panel = el && el.closest ? el.closest('.chrome-panel') : null;
  return Boolean(panel && panel.classList && panel.classList.contains('chrome-panel--horizontal'));
}

function folderUsesMenu(anchor) {
  return isFolderMenuEnabled() || isHorizontalPanelAnchor(anchor);
}

// Convert a folder tree into menu rows. Nested folders become submenus, and a
// leaf keeps the bookmark id so the click can open it with its saved tab and
// container instead of treating it as a fresh URL.
function folderMenuItems(children) {
  const items = [];
  (Array.isArray(children) ? children : []).forEach((child) => {
    if (!child) return;
    if (child.type === 'folder' || Array.isArray(child.children)) {
      const nested = folderMenuItems(child.children);
      items.push({
        name: child.title || t('folder'),
        // The id lets a menu row be a drag source and a drop target too.
        bookmarkId: child.id || null,
        submenu: nested.length > 0 ? nested : [{ name: t('folder_menu_empty'), enabled: false }]
      });
      return;
    }
    // The stored favicon is refreshed from matching tabs and from sync. Use a
    // matching live tab only when no favicon is stored.
    const liveTab = getBookmarkLiveTabForIcon(child);
    items.push({
      name: child.title || child.url || t('bookmark'),
      bookmarkId: child.id,
      url: child.url || '',
      favicon: child.favicon || (liveTab && liveTab.favicon) || null
    });
  });
  return items;
}

let activeFolderMenuId = null;

function openBookmarkFolderMenu(folder, anchor) {
  const api = typeof window !== 'undefined' ? window.naptureAPI : null;
  if (!api || typeof api.showToolbarFolderMenu !== 'function') return false;
  if (!anchor || typeof anchor.getBoundingClientRect !== 'function') return false;
  const items = folderMenuItems(folder && folder.children);
  if (items.length === 0) items.push({ name: t('folder_menu_empty'), enabled: false });
  // Place the menu beside the folder; the main process clamps it inside the
  // window and flips submenus to the left when there is no room on the right.
  activeFolderMenuId = folder && folder.id ? folder.id : null;
  const rect = anchor.getBoundingClientRect();
  // A folder docked in a top or bottom bar opens its menu off the bar edge:
  // below a top bar, above a bottom bar, instead of over the bar itself.
  const panelEl = anchor.closest ? anchor.closest('.chrome-panel') : null;
  const edge = panelEl && panelEl.dataset ? panelEl.dataset.edge : '';
  const horizontalPanel = panelEl && (edge === 'top' || edge === 'bottom') && panelEl.getBoundingClientRect
    ? panelEl.getBoundingClientRect()
    : null;
  const payload = {
    items: items,
    x: Math.round(horizontalPanel ? rect.left : rect.right + 4),
    y: Math.round(horizontalPanel
      ? (edge === 'bottom' ? horizontalPanel.top : horizontalPanel.bottom)
      : rect.top),
    // Hover-opened menus follow the pointer: leaving the folder or the menu
    // closes them again. Click-opened menus keep the usual dismiss rules.
    hoverClose: isFolderHoverEnabled()
  };
  if (horizontalPanel) {
    payload.placement = edge === 'bottom' ? 'above' : 'below';
    payload.anchor = {
      top: horizontalPanel.top,
      bottom: horizontalPanel.bottom,
      left: horizontalPanel.left,
      right: horizontalPanel.right
    };
  }
  api.showToolbarFolderMenu(payload);
  return true;
}

// A bookmark chosen from a folder menu reuses its saved tab, so a bookmark
// that already has a tab switches to it instead of opening a duplicate.
function openBookmarkFolderMenuItem(child) {
  if (!child || !child.bookmarkId) return;
  const list = (typeof window !== 'undefined' && Array.isArray(window.customBookmarks)) ? window.customBookmarks : customBookmarks;
  const found = findBookmark(list, child.bookmarkId);
  const bookmark = found && found.item;
  if (!bookmark || !bookmark.url) return;
  const liveTab = bookmark.tabId && typeof window !== 'undefined' && Array.isArray(window.tabs)
    ? window.tabs.find((tab) => tab && tab.id === bookmark.tabId)
    : null;
  if (liveTab) {
    if (typeof switchTab === 'function') switchTab(bookmark.tabId);
  } else {
    const tabId = bookmark.tabId || ('tab-' + Date.now() + '-' + Math.random().toString(36).slice(2, 11));
    bookmark.tabId = tabId;
    saveBookmarks();
    if (typeof createTab === 'function') {
      createTab(bookmark.url, true, tabId, false, false, resolveBookmarkContainerId(bookmark.containerId, bookmark.url));
    }
  }
  if (typeof updateActiveBookmark === 'function') updateActiveBookmark();
}

function clearFolderMenuState() {
  activeFolderMenuId = null;
  if (typeof document === 'undefined') return;
  const container = (typeof bookmarksContainer !== 'undefined' && bookmarksContainer) || document.getElementById('bookmarks-container');
  if (!container || !container.querySelectorAll) return;
  container.querySelectorAll('[data-menu-opened]').forEach((el) => {
    delete el.dataset.menuOpened;
  });
}

if (typeof window !== 'undefined') {
  window.openBookmarkFolderMenuItem = openBookmarkFolderMenuItem;
  if (window.naptureAPI && window.naptureAPI.onContextMenuClosed) {
    // A menu closed by the overlay (pointer left it) must allow hovering the
    // folder to open it again.
    window.naptureAPI.onContextMenuClosed(clearFolderMenuState);
  }
}

// Deduplicate folders and bookmark links (collapses duplicate folders with the same title or id)
function deduplicateBookmarksTree(tree) {
  if (!Array.isArray(tree)) return [];
  const merged = [];
  const folderMap = new Map(); // id or normalized title -> folder object in merged
  const linkKeys = new Set();

  for (const item of tree) {
    if (!item) continue;
    if (item.type === 'folder' || item.children) {
      const normTitle = (item.title || 'Folder').trim().toLowerCase();
      if (folderMap.has(normTitle)) {
        const existingFolder = folderMap.get(normTitle);
        const combinedChildren = (existingFolder.children || []).concat(item.children || []);
        existingFolder.children = deduplicateBookmarksTree(combinedChildren);
        if (item.isOpen !== undefined && existingFolder.isOpen === undefined) {
          existingFolder.isOpen = Boolean(item.isOpen);
        }
      } else {
        const folderCopy = {
          ...item,
          type: 'folder',
          title: item.title || 'Folder',
          isOpen: item.isOpen !== undefined ? Boolean(item.isOpen) : false,
          children: deduplicateBookmarksTree(item.children || [])
        };
        folderMap.set(normTitle, folderCopy);
        merged.push(folderCopy);
      }
    } else if (item.type === 'link' || item.url) {
      const cleanUrl = (item.url || '').trim().toLowerCase().replace(/\/+$/, '');
      const key = (item.id || item.title || '') + '|' + cleanUrl;
      if (!linkKeys.has(key)) {
        linkKeys.add(key);
        merged.push({
          ...item,
          type: 'link',
          title: item.title || t('bookmark'),
          url: item.url
        });
      }
    }
  }
  return merged;
}

function mergeBookmarksTrees(localTree, remoteTree) {
  const combined = (localTree || []).concat(remoteTree || []);
  return deduplicateBookmarksTree(combined);
}

// Preserve existing tabIds and folder open states from memory to avoid spawning new tabs or closing folders on sync/reload
function preserveBookmarkState(oldList, newList) {
  if (!Array.isArray(oldList) || !Array.isArray(newList)) return;

  // Bolt Optimization: Pre-index oldList into O(1) Hash Maps instead of performing O(N) recursive tree scans
  // for every item in newList. Reduces time complexity from O(N^2) to O(N) during bookmark load and sync operations.
  const oldFoldersById = new Map();
  const oldFoldersByTitle = new Map();
  const oldLinksById = new Map();
  const oldLinksByUrl = new Map();

  function indexOldTree(list) {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item) continue;
      if (item.type === 'folder' || item.children) {
        if (item.id) {
          oldFoldersById.set(item.id, item);
        }
        if (item.title) {
          const cleanTitle = item.title.trim().toLowerCase();
          if (!oldFoldersByTitle.has(cleanTitle)) {
            oldFoldersByTitle.set(cleanTitle, item);
          }
        }
        if (Array.isArray(item.children)) {
          indexOldTree(item.children);
        }
      } else if (item.type === 'link' || item.url) {
        if (item.id) {
          oldLinksById.set(item.id, item);
        }
        if (item.url) {
          const cleanUrl = item.url.trim().toLowerCase().replace(/\/+$/, '');
          if (!oldLinksByUrl.has(cleanUrl)) {
            oldLinksByUrl.set(cleanUrl, item);
          }
        }
      }
    }
  }

  indexOldTree(oldList);

  function apply(list) {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item) continue;
      if (item.type === 'folder' || item.children) {
        const old = (item.id ? oldFoldersById.get(item.id) : null) ||
                    (item.title ? oldFoldersByTitle.get(item.title.trim().toLowerCase()) : null);
        if (old) {
          if (old.isOpen !== undefined) {
            item.isOpen = Boolean(old.isOpen);
          }
          if (old._pendingRename) {
            item._pendingRename = old._pendingRename;
          }
        }
        if (Array.isArray(item.children)) {
          apply(item.children);
        }
      } else if (item.type === 'link') {
        const old = (item.id ? oldLinksById.get(item.id) : null) ||
                    (item.url ? oldLinksByUrl.get(item.url.trim().toLowerCase().replace(/\/+$/, '')) : null);
        if (old) {
          if (old.tabId) item.tabId = old.tabId;
          // Synced trees may omit the container; keep the one already in memory.
          if ((item.containerId == null || item.containerId === '') && old.containerId != null) {
            item.containerId = old.containerId;
          }
        }
      }
    }
  }

  apply(newList);
}

function applyBookmarksTree(tree, options = {}) {
  const deduplicated = deduplicateBookmarksTree(Array.isArray(tree) ? tree : []);

  // Preserve existing tabIds and folder isOpen states from memory to avoid collapsing folders on sync
  preserveBookmarkState(customBookmarks, deduplicated);
  customBookmarks = deduplicated;

  if (options.persistLocalStorage && typeof localStorage !== 'undefined') {
    // Direct write rather than read-then-compare: the mirror must exist for
    // cross-window updates and for settings import merging, but startup should
    // not perform a synchronous localStorage read.
    localStorage.setItem('napture-bookmarks', JSON.stringify(customBookmarks));
  }

  renderCustomBookmarks();
  if (typeof renderTabs === 'function') renderTabs();
  if (typeof window !== 'undefined' && window.naptureAPI && window.naptureAPI.syncBookmarkTabs && typeof window.getBookmarkTabIds === 'function') {
    window.naptureAPI.syncBookmarkTabs(window.getBookmarkTabIds());
  }
}

// Load Bookmarks
async function loadBookmarks(options = {}) {
  if (_loadBookmarksInProgress) return;
  _loadBookmarksInProgress = true;
  try {
    let tree = null;
    let loadedFromDb = false;

    if (typeof window !== 'undefined' && window.naptureAPI && typeof window.naptureAPI.getBookmarksTree === 'function') {
      try {
        const stored = await window.naptureAPI.getBookmarksTree();
        if (Array.isArray(stored)) {
          tree = stored;
          loadedFromDb = true;
        }
      } catch (e) {
        console.error('Error loading bookmarks from database:', e);
      }
    }

    if (loadedFromDb) {
      // Keep the localStorage mirror populated for cross-window and settings
      // import paths. This writes without reading, so the startup read stays
      // entirely asynchronous.
      applyBookmarksTree(tree, { persistLocalStorage: true });
      return;
    }

    // One-time legacy fallback: only profiles without a database bookmark tree
    // reach this synchronous read. The migrated tree is written back to the DB
    // below, so subsequent loads stay entirely asynchronous.
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('napture-bookmarks') : null;
    if (saved) {
      try {
        tree = JSON.parse(saved);
      } catch (e) {
        console.error('Error loading bookmarks', e);
        tree = null;
      }
    }

    if (Array.isArray(tree) && tree.length > 0) {
      if (typeof window !== 'undefined' && window.naptureAPI && typeof window.naptureAPI.saveBookmarksTree === 'function') {
        window.naptureAPI.saveBookmarksTree(tree);
      }
    } else if (typeof window !== 'undefined' && window.naptureAPI && typeof window.naptureAPI.initEmptyBookmarksTree === 'function') {
      // No local tree: record an authoritative empty tree without marking
      // bookmarks modified or pushing an empty tree to sync.
      window.naptureAPI.initEmptyBookmarksTree();
    }

    applyBookmarksTree(Array.isArray(tree) ? tree : [], {
      persistLocalStorage: !options.skipLocalStorageWrite && Boolean(saved)
    });
  } finally {
    _loadBookmarksInProgress = false;
  }
}

if (typeof window !== 'undefined') {
  window.getBookmarkTabIds = function() {
    const ids = [];
    function collect(list) {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (!item) continue;
        if ((item.type === 'folder' || item.children) && Array.isArray(item.children)) {
          collect(item.children);
        } else if (item.tabId) {
          ids.push(item.tabId);
        }
      }
    }
    collect(customBookmarks);
    return ids;
  };
}

// Save Bookmarks
function saveBookmarks() {
  if (typeof localStorage !== 'undefined') {
    const newSavedStr = JSON.stringify(customBookmarks);
    if (newSavedStr !== localStorage.getItem('napture-bookmarks')) {
      localStorage.setItem('napture-bookmarks', newSavedStr);
    }
  }
  if (typeof window !== 'undefined' && window.naptureAPI && window.naptureAPI.saveBookmarksTree) {
    window.naptureAPI.saveBookmarksTree(customBookmarks);
  }
  if (typeof window !== 'undefined' && window.naptureAPI && window.naptureAPI.syncBookmarkTabs && typeof window.getBookmarkTabIds === 'function') {
    window.naptureAPI.syncBookmarkTabs(window.getBookmarkTabIds());
  }
  // Note: we do NOT dispatch a synthetic storage event here.
  // localStorage's own 'storage' event only fires in OTHER windows/tabs,
  // which is what we want for cross-window sync. Dispatching it ourselves
  // would cause an immediate re-load loop in the same window.
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    // Only respond to real cross-window storage events (e.key will be set)
    if (e.key !== 'napture-bookmarks') return;
    try {
      const tree = e.newValue ? JSON.parse(e.newValue) : [];
      if (!Array.isArray(tree)) return;
      // Update the in-memory tree only. Writers (saveBookmarks, imports)
      // persist to SQLite themselves; writing from this event would duplicate
      // sync pushes and could fire during mirror hydration at startup.
      applyBookmarksTree(tree, { persistLocalStorage: false });
    } catch (err) {
      console.error('Error applying bookmarks storage update:', err);
    }
  });
}

// Helper to check if a bookmark item is an active open tab
function isBookmarkItemOpen(item) {
  if (!item || item.type === 'folder') return false;
  if (!item.tabId) return false;
  const liveTabs = (typeof window !== 'undefined' && Array.isArray(window.tabs)) ? window.tabs : (typeof tabs !== 'undefined' && Array.isArray(tabs) ? tabs : []);
  return liveTabs.some(t => t && t.id === item.tabId);
}

// Helper to check if a bookmark item is the currently active tab
function isBookmarkItemActive(item) {
  if (!item || item.type === 'folder') return false;
  if (!item.tabId) return false;
  const currentActiveTabId = (typeof window !== 'undefined' && typeof window.activeTabId !== 'undefined') ? window.activeTabId : (typeof activeTabId !== 'undefined' ? activeTabId : null);
  return item.tabId === currentActiveTabId;
}

// Helper to check if a folder has any open tab descendant
function hasOpenDescendant(folderItem) {
  if (!folderItem || !Array.isArray(folderItem.children)) return false;
  for (const child of folderItem.children) {
    if (!child) continue;
    if (child.type === 'folder' || child.children) {
      if (hasOpenDescendant(child)) return true;
    } else if (isBookmarkItemOpen(child)) {
      return true;
    }
  }
  return false;
}

// Helper to check if a folder contains the currently active tab
function hasActiveDescendant(folderItem) {
  if (!folderItem || !Array.isArray(folderItem.children)) return false;
  for (const child of folderItem.children) {
    if (!child) continue;
    if (child.type === 'folder' || child.children) {
      if (hasActiveDescendant(child)) return true;
    } else if (isBookmarkItemActive(child)) {
      return true;
    }
  }
  return false;
}

// Global set tracking folder IDs currently in post-rename grace period
const _renameGraceFolderIds = new Set();

function hasRenamingDescendant(folderItem) {
  if (!folderItem || !Array.isArray(folderItem.children)) return false;
  for (const child of folderItem.children) {
    if (!child) continue;
    if (child._pendingRename) return true;
    if ((child.type === 'folder' || child.children) && hasRenamingDescendant(child)) {
      return true;
    }
  }
  return false;
}

function getAncestorFolderIds(tree, targetId, currentAncestors = []) {
  if (!Array.isArray(tree) || !targetId) return [];
  for (const item of tree) {
    if (!item) continue;
    if (item.id === targetId) return currentAncestors;
    if (item.type === 'folder' && Array.isArray(item.children)) {
      const res = getAncestorFolderIds(item.children, targetId, [...currentAncestors, item.id]);
      if (res.length > 0) return res;
    }
  }
  return [];
}

function scheduleFolderRenameGrace(targetId) {
  const currentList = (typeof window !== 'undefined' && Array.isArray(window.customBookmarks)) ? window.customBookmarks : customBookmarks;
  const ancestors = getAncestorFolderIds(currentList, targetId);
  const targetObj = findBookmark(currentList, targetId)?.item;
  const folderIdsToGrace = [...ancestors];
  if (targetObj && targetObj.type === 'folder') {
    folderIdsToGrace.push(targetObj.id);
  }
  if (folderIdsToGrace.length === 0) return;

  folderIdsToGrace.forEach(id => _renameGraceFolderIds.add(id));
  setTimeout(() => {
    folderIdsToGrace.forEach(id => _renameGraceFolderIds.delete(id));
    if (typeof updateActiveBookmark === 'function') {
      updateActiveBookmark();
    }
  }, 450);
}

// Same rule as the pinned controls: the #fragment is ignored and the
// canonical URL decides when a tab counts as showing a different page.
function bookmarkUrlsDiffer(savedUrl, currentUrl) {
  const normalize = (url) => {
    if (typeof normalizeDriftUrl === 'function') return normalizeDriftUrl(url);
    const raw = String(url || '').split('#')[0].trim();
    if (!raw) return '';
    try {
      return new URL(raw).href.replace(/\/+$/, '');
    } catch (e) {
      return raw.toLowerCase().replace(/\/+$/, '');
    }
  };
  return normalize(savedUrl) !== normalize(currentUrl);
}

function isBookmarkTabDrifted(item) {
  if (!item || item.type === 'folder' || !item.tabId || !window.tabs) return false;
  const tabObj = window.tabs.find(t => t.id === item.tabId);
  if (!tabObj || !tabObj.url) return false;
  return bookmarkUrlsDiffer(item.url, tabObj.url);
}

function createBookmarkRevertButton(item) {
  const revertBtn = document.createElement('div');
  revertBtn.className = 'bookmark-revert-btn';
  revertBtn.innerHTML = '—';
  revertBtn.title = t('revert_to_bookmarked_page');
  revertBtn.setAttribute('role', 'button');
  revertBtn.setAttribute('aria-label', t('revert_to_bookmarked_page'));
  revertBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (window.activeTabId !== item.tabId && typeof switchTab === 'function') {
      switchTab(item.tabId);
    }
    setTimeout(() => {
      if (window.naptureAPI && window.naptureAPI.navigate) {
        window.naptureAPI.navigate(item.url);
      }
    }, 50);
  });
  return revertBtn;
}

// Add or remove the revert control in place on every URL change, so the
// button shows up as soon as the tab leaves its bookmarked page.
function updateBookmarkDriftButtons() {
  if (typeof document === 'undefined') return;
  const container = (typeof bookmarksContainer !== 'undefined' && bookmarksContainer) || document.getElementById('bookmarks-container');
  if (!container || !window.tabs) return;
  const currentList = (typeof window !== 'undefined' && Array.isArray(window.customBookmarks)) ? window.customBookmarks : customBookmarks;
  const rows = container.querySelectorAll ? container.querySelectorAll('.bookmark-item') : [];
  rows.forEach((btn) => {
    if (!btn || !btn.dataset || btn.dataset.type === 'folder' || !btn.dataset.id) return;
    const item = findBookmark(currentList, btn.dataset.id)?.item;
    if (!item) return;
    const existing = btn.querySelector('.bookmark-revert-btn');
    if (isBookmarkTabDrifted(item)) {
      if (!existing) btn.appendChild(createBookmarkRevertButton(item));
    } else if (existing) {
      existing.remove();
    }
  });
}
if (typeof window !== 'undefined') {
  window.updateBookmarkDriftButtons = updateBookmarkDriftButtons;
}

// Paint one bookmark row's favicon or fallback page icon. A row without a
// favicon keeps the same fallback node when its state did not change, so a
// favicon update for another bookmark does not make it flash.
function renderBookmarkItemIcon(iconEl, liveFavicon, url) {
  if (!iconEl) return;
  const iconState = liveFavicon ? `favicon:${liveFavicon}` : `default:${url || ''}`;
  if (iconEl.dataset && iconEl.dataset.bookmarkIconState === iconState) return;
  if (iconEl.dataset) iconEl.dataset.bookmarkIconState = iconState;
  if (typeof window.applyFaviconContrast === 'function') window.applyFaviconContrast(iconEl, null);
  if (liveFavicon) {
    const img = document.createElement('img');
    img.src = liveFavicon;
    img.onerror = () => {
      if (typeof window.applyFaviconContrast === 'function') window.applyFaviconContrast(iconEl, null);
      iconEl.innerHTML = typeof getDefaultFaviconIcon === 'function' ? getDefaultFaviconIcon(url || '') : '';
    };
    iconEl.innerHTML = '';
    iconEl.appendChild(img);
    if (typeof window.applyFaviconContrast === 'function') window.applyFaviconContrast(iconEl, liveFavicon);
  } else {
    iconEl.innerHTML = typeof getDefaultFaviconIcon === 'function' ? getDefaultFaviconIcon(url || '') : '';
  }
}

// Render Bookmarks
function renderCustomBookmarks() {
  if (typeof document === 'undefined') return;
  const container = (typeof bookmarksContainer !== 'undefined' && bookmarksContainer) || document.getElementById('bookmarks-container');
  if (!container) return;
  container.innerHTML = '';
  
  const currentList = (typeof window !== 'undefined' && Array.isArray(window.customBookmarks)) ? window.customBookmarks : customBookmarks;
  const horizontalFolders = isHorizontalPanelAnchor(container);
  const folderMenuOnly = isFolderMenuEnabled() || horizontalFolders;
  const section = container.closest ? container.closest('.bookmarks-section') : null;
  if (section) {
    const bookmarksIsEmpty = (currentList || []).length === 0;
    section.classList.toggle('is-empty', bookmarksIsEmpty);
    const bookmarksWidget = section.closest ? section.closest('.panel-widget--bookmarks') : null;
    if (bookmarksWidget) bookmarksWidget.classList.toggle('is-empty', bookmarksIsEmpty);
  }

  function renderList(list, parentEl, level = 0, isParentMinimizedWithActiveDescendant = false) {
    // Bolt Optimization: Batch DOM insertions using DocumentFragment to prevent browser reflows & layout thrashing during iteration
    const fragment = (typeof document !== 'undefined' && typeof document.createDocumentFragment === 'function')
      ? document.createDocumentFragment()
      : null;
    const targetEl = fragment || parentEl;

    list.forEach(item => {
      const btn = document.createElement('div');
      const activeTab = (typeof window !== 'undefined' && typeof window.activeTabId !== 'undefined') ? window.activeTabId : (typeof activeTabId !== 'undefined' ? activeTabId : null);
      btn.className = `tab bookmark-item ${item.tabId === activeTab ? 'active' : ''}`;
      btn.dataset.id = item.id;
      btn.dataset.type = item.type;
      btn.style.paddingLeft = `${10 + level * 16}px`;

      const bookmarkContainer = item.type === 'folder' ? null : getBookmarkContainer(item);
      const bookmarkContainerId = item.type === 'folder' ? null : resolveBookmarkContainerId(item.containerId, item.url);
      if (bookmarkContainer) {
        btn.classList.add('has-container');
        btn.style.setProperty('--container-color', bookmarkContainer.color);
        const containerDash = document.createElement('div');
        containerDash.className = 'tab-container-stripe bookmark-container-stripe';
        containerDash.setAttribute('aria-hidden', 'true');
        btn.appendChild(containerDash);
      }
      
      btn.draggable = true;
      btn.addEventListener('dragstart', (e) => {
        btn.classList.add('dragging');
        document.body.classList.add('dragging-bookmark');
        if (typeof window.naptureAPI !== 'undefined' && window.naptureAPI.setDraggingState) {
          window.naptureAPI.setDraggingState(true);
        }
        // Reveal the empty Pinned drop zone while a bookmark is dragged, just
        // like a regular tab drag does.
        if (typeof renderPinnedSites === 'function') {
          renderPinnedSites();
        }
        if (e.dataTransfer) {
          if (typeof emptyDragImage !== 'undefined') {
            e.dataTransfer.setDragImage(emptyDragImage, 0, 0);
          }
        }
        const bookmarkDragData = {
          source: 'bookmark',
          id: item.id,
          type: item.type,
          tabId: item.tabId || null,
          title: item.title,
          url: item.url || '',
          favicon: item.favicon || null,
          containerId: bookmarkContainerId
        };
        if (typeof activeDragState !== 'undefined') {
          activeDragState.tab = bookmarkDragData;
          activeDragState.pinned = null;
          activeDragState.targetInfo = null;
        }
        e.dataTransfer.effectAllowed = 'all';
        e.dataTransfer.setData('text/plain', JSON.stringify(bookmarkDragData));
        e.dataTransfer.setData('application/json', JSON.stringify(bookmarkDragData));
        if (typeof createDragGhost === 'function') {
          createDragGhost(bookmarkDragData);
          updateDragGhostPosition(e);
        }
      });
      btn.addEventListener('contextmenu', (e) => {
        if (typeof showTabContextMenu === 'function') {
          showTabContextMenu(e, item.type === 'folder' ? 'bookmark-folder' : 'bookmark-link', item.id, item);
        }
      });
      btn.addEventListener('dragend', (e) => {
        btn.classList.remove('dragging');
        document.body.classList.remove('dragging-bookmark');
        btn.classList.remove('drop-target-top', 'drop-target-bottom');
        const allBookmarks = Array.from(bookmarksContainer.querySelectorAll('.bookmark-item'));
        allBookmarks.forEach(t => t.classList.remove('shift-down', 'shift-up'));
        if (typeof removeDragGhost === 'function') removeDragGhost();
        if (typeof window.naptureAPI !== 'undefined' && window.naptureAPI.setDraggingState) {
          window.naptureAPI.setDraggingState(false);
        }
        if (typeof endDrag === 'function') endDrag();
      });
      
      btn.addEventListener('dragover', (e) => {
        e.preventDefault();
        const rect = btn.getBoundingClientRect();
        const h = rect.height;
        const relY = e.clientY - rect.top;
        const isMergeZone = relY > h * 0.25 && relY < h * 0.75;
        const isAbove = isMergeZone ? (relY <= h * 0.25) : (relY < h * 0.5);
        
        const allBookmarks = Array.from(bookmarksContainer.querySelectorAll('.bookmark-item:not(.dragging)'));
        const hoverIndex = allBookmarks.indexOf(btn);

        allBookmarks.forEach((t, idx) => {
          t.classList.remove('drop-target-top', 'drop-target-bottom', 'drop-target-merge', 'shift-down', 'shift-up');
          if (isMergeZone && t === btn) {
            t.classList.add('drop-target-merge');
          } else if (isAbove) {
            if (idx >= hoverIndex) t.classList.add('shift-down');
            else t.classList.add('shift-up');
          } else {
            if (idx > hoverIndex) t.classList.add('shift-down');
            else t.classList.add('shift-up');
          }
        });

        if (!isMergeZone) {
          if (isAbove) {
            btn.classList.add('drop-target-top');
          } else {
            btn.classList.add('drop-target-bottom');
          }
        }
      });
      
      btn.addEventListener('dragleave', () => {
        btn.classList.remove('drop-target-top', 'drop-target-bottom', 'drop-target-merge');
        const allBookmarks = Array.from(bookmarksContainer.querySelectorAll('.bookmark-item'));
        allBookmarks.forEach(t => t.classList.remove('shift-down', 'shift-up'));
      });

      if (item.type === 'folder') {
        const isDirectlyOpen = Boolean(item.isOpen) && !folderMenuOnly;
        // Menu mode still reveals a folder that holds the active bookmark in a
        // vertical panel; only a horizontal bar suppresses the inline tree.
        const hasActive = !horizontalFolders && hasActiveDescendant(item);
        const hasRenaming = Boolean(item._pendingRename || hasRenamingDescendant(item));
        const hasGrace = _renameGraceFolderIds.has(item.id);
        const shouldBeOpenInRender = isDirectlyOpen || hasRenaming || hasGrace;
        const isWrapperCollapsed = !shouldBeOpenInRender && !hasActive;
        const isThisFolderMinimizedWithActive = !shouldBeOpenInRender && hasActive;

        // A minimized ancestor shows only its open tab, but a folder the user
        // opened on its own has to keep showing its bookmarks. Otherwise a
        // folder nested in a closed folder with an open tab (the shape left by
        // "Hover to Open" after moving a tab into a folder) can never be
        // opened from, because its rows stay zero-height and unclickable.
        const isHiddenBehindMinimizedAncestor = isParentMinimizedWithActiveDescendant && !hasActive && !shouldBeOpenInRender;

        if (isHiddenBehindMinimizedAncestor) {
          btn.classList.add('folder-minimized-hidden');
        }

        if (shouldBeOpenInRender) btn.classList.add('folder-open');
        
        const arrow = document.createElement('div');
        arrow.className = 'bookmark-folder-icon';
        arrow.innerHTML = `<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path><path class="folder-open-path" d="M2 12l2 7h16l2-7H2z" stroke="none"></path></svg>`;
        btn.appendChild(arrow);
        // Horizontal icon tiles still need an accessible name and tooltip.
        btn.setAttribute('role', 'button');
        btn.setAttribute('aria-label', item.title || t('bookmarks'));
        btn.title = item.title || t('bookmarks');
        
        if (item._pendingRename) {
          // Inline rename input instead of title span
          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'bookmark-inline-rename';
          input.value = item.title;
          input.addEventListener('mousedown', (e) => e.stopPropagation());
          input.addEventListener('click', (e) => e.stopPropagation());
          input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              input.blur();
            } else if (e.key === 'Escape') {
              delete item._pendingRename;
              scheduleFolderRenameGrace(item.id);
              saveBookmarks();
              renderCustomBookmarks();
            }
          });
          input.addEventListener('blur', () => {
            if (!item._pendingRename) return;
            const newName = input.value.trim();
            if (newName) item.title = newName;
            delete item._pendingRename;
            scheduleFolderRenameGrace(item.id);
            saveBookmarks();
            renderCustomBookmarks();
          });
          btn.appendChild(input);
          
          // Auto-focus and select after render
          setTimeout(() => {
            if (typeof window !== 'undefined' && window.focus) {
              window.focus();
            }
            if (typeof input.focus === 'function') input.focus();
            if (typeof input.select === 'function') input.select();
            if (typeof requestAnimationFrame !== 'undefined') {
              requestAnimationFrame(() => {
                if (typeof input.focus === 'function') input.focus();
                if (typeof input.select === 'function') input.select();
              });
            }
          }, 50);
        } else {
          const title = document.createElement('div');
          title.className = 'tab-title';
          title.style.fontWeight = '500';
          title.textContent = item.title;
          btn.appendChild(title);
        }
        
        const wrapper = document.createElement('div');
        wrapper.className = `bookmark-children-wrapper ${isWrapperCollapsed ? 'collapsed' : ''}${isHiddenBehindMinimizedAncestor ? ' folder-minimized-hidden' : ''}`;
        
        let hoverTimeout = null;

        const handleFolderMouseEnter = () => {
          if (!isFolderHoverEnabled()) return;
          if (document.body.classList.contains('dragging-tab') ||
              document.body.classList.contains('dragging-bookmark') ||
              document.body.classList.contains('dragging-pinned-site') ||
              (typeof draggedTab !== 'undefined' && draggedTab) ||
              (typeof draggedPinnedSite !== 'undefined' && draggedPinnedSite)) {
            return;
          }
          // Hover opens the folder menu too. The flag stops the repeated
          // mousemove events from re-showing the menu while the pointer stays
          // on the folder.
          if (folderUsesMenu(btn)) {
            if (btn.dataset.menuOpened === 'true') return;
            btn.dataset.menuOpened = 'true';
            openBookmarkFolderMenu(item, btn);
            return;
          }
          if (hoverTimeout) {
            clearTimeout(hoverTimeout);
            hoverTimeout = null;
          }
          btn.dataset.hovered = 'true';
          wrapper.dataset.hovered = 'true';
          btn.classList.add('folder-open');
          wrapper.classList.remove('collapsed');
          // Hovering a folder shows its whole subtree. Rows and nested folder
          // wrappers that an ancestor folder hid around its open tab have to
          // drop that state, or the rows stay zero-height with pointer-events
          // off and their bookmarked tabs cannot be opened.
          wrapper.classList.remove('folder-minimized-hidden');
          if (wrapper.querySelectorAll) {
            ['.bookmark-item', '.bookmark-children-wrapper'].forEach(selector => {
              wrapper.querySelectorAll(selector).forEach(el => el.classList.remove('folder-minimized-hidden'));
            });
          }
        };

        const handleFolderMouseLeave = (e) => {
          const related = e && e.relatedTarget;
          if (related && (folderGroup.contains(related) || btn.contains(related) || wrapper.contains(related))) {
            return;
          }
          if (hoverTimeout) {
            clearTimeout(hoverTimeout);
            hoverTimeout = null;
          }
          const hoverOpenedMenu = btn.dataset.menuOpened === 'true';
          hoverTimeout = setTimeout(() => {
            hoverTimeout = null;
            delete btn.dataset.menuOpened;
            // Only the folder that owns the open menu may dismiss it: its
            // timer can otherwise fire after another folder opened its own.
            if (hoverOpenedMenu && activeFolderMenuId === item.id && typeof window !== 'undefined' && window.naptureAPI && window.naptureAPI.hideToolbarFolderMenu) {
              // The main process keeps the menu open if the pointer moved into
              // it; the overlay closes it when the pointer leaves the menu.
              activeFolderMenuId = null;
              window.naptureAPI.hideToolbarFolderMenu();
            }
            if (isContextMenuOpen) return;
            try {
              if (folderGroup.matches(':hover') || (btn && btn.matches(':hover')) || (wrapper && wrapper.matches(':hover'))) {
                return;
              }
            } catch (err) {}
            delete btn.dataset.hovered;
            delete wrapper.dataset.hovered;
            const liveItem = (item && item.id) ? (findBookmark(currentList, item.id)?.item || item) : item;
            if (!liveItem.isOpen) {
              btn.classList.remove('folder-open');
              const hasActive = hasActiveDescendant(liveItem);
              if (!hasActive) {
                wrapper.classList.add('collapsed');
              }
              updateActiveBookmark();
            }
          }, 450);
        };

        btn.addEventListener('click', (e) => {
          if (e.target.tagName === 'INPUT' || e.target.classList.contains('tab-close')) return;
          if (hoverTimeout) {
            clearTimeout(hoverTimeout);
            hoverTimeout = null;
          }
          // Menu mode keeps the inline tree closed; the folder's bookmarks
          // appear in the shared popup menu instead.
          if (folderUsesMenu(btn)) {
            if (openBookmarkFolderMenu(item, btn)) {
              e.stopPropagation();
              return;
            }
            // A horizontal bar must never fall back to the inline tree, even
            // if the native menu is unavailable.
            if (isHorizontalPanelAnchor(btn)) {
              e.stopPropagation();
              return;
            }
          }
          const liveItem = (item && item.id) ? (findBookmark(currentList, item.id)?.item || item) : item;
          liveItem.isOpen = !liveItem.isOpen;
          item.isOpen = liveItem.isOpen;
          if (!liveItem.isOpen) {
            delete btn.dataset.hovered;
            delete wrapper.dataset.hovered;
          }
          btn.classList.toggle('folder-open', liveItem.isOpen);
          const hasActive = hasActiveDescendant(liveItem);
          const isWrapperCollapsed = !liveItem.isOpen && !hasActive;
          wrapper.classList.toggle('collapsed', isWrapperCollapsed);
          saveBookmarks();
          updateActiveBookmark();
        });

        const childrenContainer = document.createElement('div');
        childrenContainer.className = 'bookmark-children';
        if (item.children && Array.isArray(item.children) && item.children.length > 0) {
          // Only a folder that is itself minimized around an open tab restricts
          // its children to the active row; an opened folder shows them all.
          renderList(item.children, childrenContainer, level + 1, isThisFolderMinimizedWithActive);
        }
        
        wrapper.appendChild(childrenContainer);

        const folderGroup = document.createElement('div');
        folderGroup.className = 'bookmark-folder-group';
        folderGroup.dataset.id = item.id;
        folderGroup.appendChild(btn);
        folderGroup.appendChild(wrapper);
        targetEl.appendChild(folderGroup);

        folderGroup.addEventListener('mouseenter', handleFolderMouseEnter);
        folderGroup.addEventListener('mouseover', handleFolderMouseEnter);
        folderGroup.addEventListener('mousemove', handleFolderMouseEnter);
        folderGroup.addEventListener('pointerenter', handleFolderMouseEnter);
        folderGroup.addEventListener('pointerover', handleFolderMouseEnter);
        folderGroup.addEventListener('pointermove', handleFolderMouseEnter);
        folderGroup.addEventListener('mouseleave', handleFolderMouseLeave);
        btn.addEventListener('mouseenter', handleFolderMouseEnter);
        wrapper.addEventListener('mouseenter', handleFolderMouseEnter);
      } else {
        const isActive = isBookmarkItemActive(item);
        if (isParentMinimizedWithActiveDescendant && !isActive) {
          btn.classList.add('folder-minimized-hidden');
        }
        // Use exact same favicon structure as regular tabs
        const iconEl = document.createElement('div');
        iconEl.className = 'tab-favicon';
        
        // Prefer the stored favicon: it is refreshed from matching tabs and
        // from sync. Only fall back to a matching live tab for a missing icon.
        const liveFavicon = item.favicon || (getBookmarkLiveTabForIcon(item) || {}).favicon || null;
        renderBookmarkItemIcon(iconEl, liveFavicon, item.url || '');
        btn.appendChild(iconEl);
        
        if (item._pendingRename) {
          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'bookmark-inline-rename';
          input.value = item.title;
          input.addEventListener('mousedown', (e) => e.stopPropagation());
          input.addEventListener('click', (e) => e.stopPropagation());
          input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              input.blur();
            } else if (e.key === 'Escape') {
              delete item._pendingRename;
              scheduleFolderRenameGrace(item.id);
              saveBookmarks();
              renderCustomBookmarks();
            }
          });
          input.addEventListener('blur', () => {
            if (!item._pendingRename) return;
            const newName = input.value.trim();
            if (newName) item.title = newName;
            delete item._pendingRename;
            scheduleFolderRenameGrace(item.id);
            saveBookmarks();
            renderCustomBookmarks();
          });
          btn.appendChild(input);

          setTimeout(() => {
            if (typeof window !== 'undefined' && window.focus) {
              window.focus();
            }
            input.focus();
            input.select();
            if (typeof requestAnimationFrame !== 'undefined') {
              requestAnimationFrame(() => {
                input.focus();
                input.select();
              });
            }
          }, 50);
        } else {
          const title = document.createElement('div');
          title.className = 'tab-title';
          title.textContent = item.title;
          btn.appendChild(title);
        }
        
        // Check for URL drift (Revert logic)
        if (isBookmarkTabDrifted(item)) {
          btn.appendChild(createBookmarkRevertButton(item));
        }
        
        btn.setAttribute('role', 'button');
        btn.setAttribute('aria-label', item.title || t('bookmark'));
        // Native tooltip keeps bookmarked tabs identifiable in the collapsed rail
        // and the horizontal icon strip.
        btn.title = item.title || item.url || t('bookmark');
        
        btn.addEventListener('click', (e) => {
          if (e && e.stopPropagation) e.stopPropagation();
          const liveItem = (item && item.id) ? (findBookmark(currentList, item.id)?.item || item) : item;

          // If Hover to Open Folders is off, automatically close parent folder(s) when clicking on a tab inside a folder
          if (!isFolderHoverEnabled()) {
            function closeAncestors(list, targetId) {
              if (!Array.isArray(list) || !targetId) return false;
              for (const node of list) {
                if (!node) continue;
                if (node.id === targetId) return true;
                if ((node.type === 'folder' || node.children) && Array.isArray(node.children)) {
                  if (closeAncestors(node.children, targetId)) {
                    node.isOpen = false;
                    return true;
                  }
                }
              }
              return false;
            }
            if (closeAncestors(currentList, liveItem.id)) {
              saveBookmarks();
            }
          }

          if (liveItem.tabId) {
            const exists = typeof window !== 'undefined' && window.tabs && window.tabs.find(t => t.id === liveItem.tabId);
            if (!exists) {
              // Tab was closed, recreate it with pre-assigned tabId
              const newId = liveItem.tabId || ('tab-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9));
              liveItem.tabId = newId;
              item.tabId = newId;
              saveBookmarks();
              if (typeof createTab === 'function') {
                createTab(liveItem.url, true, newId, false, false, resolveBookmarkContainerId(liveItem.containerId, liveItem.url));
              }
              if (typeof window.updateActiveBookmark === 'function') {
                window.updateActiveBookmark();
              }
            } else if (typeof switchTab === 'function') {
              switchTab(liveItem.tabId);
            }
          } else if (liveItem.url && typeof createTab === 'function') {
            const newId = 'tab-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
            liveItem.tabId = newId;
            item.tabId = newId;
            saveBookmarks();
            createTab(liveItem.url, true, newId, false, false, resolveBookmarkContainerId(liveItem.containerId, liveItem.url));
            if (typeof updateActiveBookmark === 'function') {
              updateActiveBookmark();
            } else if (typeof window !== 'undefined' && typeof window.updateActiveBookmark === 'function') {
              window.updateActiveBookmark();
            }
          }

          if (typeof updateActiveBookmark === 'function') {
            updateActiveBookmark();
          } else if (typeof window !== 'undefined' && typeof window.updateActiveBookmark === 'function') {
            window.updateActiveBookmark();
          }
        });

        btn.addEventListener('auxclick', (e) => {
          if (e.button === 1) {
            e.preventDefault();
            if (item.url && typeof createTab === 'function') {
              createTab(item.url, false, null, false, false, resolveBookmarkContainerId(item.containerId, item.url));
            }
          }
        });

        btn.addEventListener('mousedown', (e) => {
          if (e.button === 1) {
            e.preventDefault();
          }
        });
        
        // Close button removed from bookmarked tabs
        
        targetEl.appendChild(btn);
      }
    });

    if (fragment) {
      parentEl.appendChild(fragment);
    }
  }
  
  renderList(currentList, container);
}

// Recursively find a bookmark and its list
function findBookmark(list, id) {
  if (!Array.isArray(list) || !id) return null;
  for (let i = 0; i < list.length; i++) {
    if (!list[i]) continue;
    if (list[i].id === id) return { item: list[i], list, index: i };
    if (list[i].children && Array.isArray(list[i].children)) {
      const found = findBookmark(list[i].children, id);
      if (found) return found;
    }
  }
  return null;
}

// Recursively find a bookmark by URL (normalized without trailing slashes)
function findBookmarkByUrl(list, targetUrl) {
  if (!Array.isArray(list) || !targetUrl) return null;
  const cleanTarget = String(targetUrl).trim().toLowerCase().replace(/\/+$/, '');
  if (!cleanTarget) return null;

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item) continue;
    if (item.url) {
      const cleanItemUrl = String(item.url).trim().toLowerCase().replace(/\/+$/, '');
      if (cleanItemUrl === cleanTarget) {
        return { item, list, index: i };
      }
    }
    if (item.children && Array.isArray(item.children)) {
      const found = findBookmarkByUrl(item.children, targetUrl);
      if (found) return found;
    }
  }
  return null;
}

// Check if potentialChildId is a descendant of parentId
function isDescendant(parentId, potentialChildId) {
  if (!parentId || !potentialChildId) return false;
  const foundParent = findBookmark(customBookmarks, parentId);
  if (!foundParent || !foundParent.item || foundParent.item.type !== 'folder') return false;

  function checkChildren(list) {
    if (!Array.isArray(list)) return false;
    for (const item of list) {
      if (!item) continue;
      if (item.id === potentialChildId) return true;
      if (item.type === 'folder' && checkChildren(item.children)) return true;
    }
    return false;
  }

  return checkChildren(foundParent.item.children);
}

// Context Menu Logic
// The controller owns the container metadata; this module only renders it.
function getContainerMenuChoices() {
  try {
    if (typeof window !== 'undefined' && typeof window.getContainerChoices === 'function') {
      const choices = window.getContainerChoices();
      return Array.isArray(choices) ? choices : [];
    }
  } catch (e) {}
  return [];
}

function showTabContextMenu(e, targetType, targetId, tabData = null) {
  if (e && e.preventDefault) e.preventDefault();
  if (e && e.stopPropagation) e.stopPropagation();
  
  if (tabContextMenu && tabContextMenu.classList.contains('hidden') === false) {
    tabContextMenu.classList.add('hidden');
  }

  activeContextMenuTarget = { type: targetType, id: targetId, data: tabData };

  const menuItems = [];
  
  if (targetType === 'bookmark-folder') {
    menuItems.push({ label: t('bookmark_new_nested_folder'), action: 'new-nested-folder' });
    menuItems.push({ label: t('copy_all_links'), action: 'copy-all-links' });
    menuItems.push({ label: t('rename_ellipsis'), action: 'rename-folder' });
    menuItems.push({ label: t('duplicate'), action: 'duplicate-folder' });
    menuItems.push({ label: t('delete'), action: 'delete-bookmark' });
  } else if (targetType === 'empty-bookmarks') {
    menuItems.push({ label: t('new_folder'), action: 'new-root-folder' });
    menuItems.push({ label: t('import_bookmarks_ellipsis'), action: 'import-bookmarks-file' });
  } else if (targetType === 'empty-tabs') {
    menuItems.push({ label: t('new_tab'), action: 'new-tab' });
  } else {
    // Regular tab, pinned tab, or bookmark link
    menuItems.push({ label: t('copy_link'), action: 'copy-link' });
    if (targetType !== 'regular') {
      menuItems.push({ label: t('rename_ellipsis'), action: 'rename-tab' });
    }
    menuItems.push({ label: t('toggle_mute'), action: 'mute' });
    menuItems.push({ label: t('duplicate'), action: 'duplicate-tab' });

    // Containers live in a nested panel instead of a separate popup. The
    // submenu reuses the same chooser rows as the container picker.
    const containerChoices = getContainerMenuChoices();
    const canOpen = !!(tabData && tabData.url);
    if (containerChoices.length > 0) {
      const containerAction = targetType === 'regular'
        ? 'reopen-in-container-choice'
        : 'open-in-container-tab-choice';
      const containerSubmenu = containerChoices.map((container) => ({
        label: container.name,
        action: containerAction,
        payload: { containerId: container.id }
      }));
      containerSubmenu.push({ type: 'separator' });
      containerSubmenu.push({ label: t('manage_containers'), action: 'manage-containers' });
      menuItems.push({
        label: targetType === 'regular' ? t('reopen_in_container') : t('open_in_container_tab'),
        submenu: containerSubmenu,
        enabled: canOpen
      });
    } else {
      menuItems.push({
        label: targetType === 'regular' ? t('reopen_in_container_ellipsis') : t('open_in_container_tab_ellipsis'),
        action: targetType === 'regular' ? 'reopen-in-container' : 'open-in-container-tab',
        enabled: canOpen
      });
    }

    if (targetType === 'regular') {
      menuItems.push({ label: t('close_tab_title'), action: 'close-tab' });
      menuItems.push({ label: t('close_other_tabs'), action: 'close-other-tabs' });
    }
    if (targetType === 'pinned') {
      menuItems.push({ label: t('unpin'), action: 'unpin' });
    }
    if (targetType === 'bookmark-link') {
      menuItems.push({ label: t('delete'), action: 'delete-bookmark' });
    }

    menuItems.push({ type: 'separator' });
    let alreadyInBookmarksRoot = false;
    if (targetType === 'bookmark-link') {
      const found = findBookmark(customBookmarks, targetId);
      if (found && found.list === customBookmarks) alreadyInBookmarksRoot = true;
    }

    // One nested "Move to" panel instead of a flat wall of destinations.
    const moveItems = [];
    if (targetType !== 'pinned') {
      moveItems.push({ label: t('pinned'), action: 'move-to-pinned' });
    }
    if (!alreadyInBookmarksRoot) {
      moveItems.push({ label: t('bookmarks'), action: 'move-to-bookmarks-root' });
    }
    if (targetType !== 'regular') {
      moveItems.push({ label: t('tabs'), action: 'move-to-tabs' });
    }

    const folderMoves = [];
    function addFolderMoves(list, path = '') {
      list.forEach(item => {
        if (item.type !== 'folder') return;
        const folderPath = path ? `${path} / ${item.title}` : item.title;
        folderMoves.push({ label: folderPath, action: 'move-to-folder', payload: { folderId: item.id } });
        if (Array.isArray(item.children)) addFolderMoves(item.children, folderPath);
      });
    }
    addFolderMoves(customBookmarks);
    if (folderMoves.length > 0) {
      moveItems.push({ type: 'separator' });
      moveItems.push(...folderMoves);
    }
    if (moveItems.length > 0) {
      menuItems.push({ label: t('move_to'), submenu: moveItems });
    }
  }

  const safeData = tabData ? {
    id: typeof tabData.id === 'string' || typeof tabData.id === 'number' ? tabData.id : null,
    title: typeof tabData.title === 'string' ? tabData.title : '',
    url: typeof tabData.url === 'string' ? tabData.url : '',
    favicon: typeof tabData.favicon === 'string' ? tabData.favicon : null,
    tabId: typeof tabData.tabId === 'string' || typeof tabData.tabId === 'number' ? tabData.tabId : null,
    containerId: typeof tabData.containerId === 'string' ? tabData.containerId : 'none'
  } : null;

  const targetObj = { type: targetType, id: targetId, data: safeData };
  activeContextMenuTarget = targetObj;

  const attachTarget = (items) => {
    items.forEach(item => {
      if (!item || item.type === 'separator') return;
      if (Array.isArray(item.submenu)) {
        attachTarget(item.submenu);
        return;
      }
      const existingPayload = (item.payload && typeof item.payload === 'object') ? item.payload : {};
      const cleanPayload = {};
      for (const k in existingPayload) {
        if (Object.prototype.hasOwnProperty.call(existingPayload, k)) {
          const val = existingPayload[k];
          if (val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
            cleanPayload[k] = val;
          }
        }
      }
      cleanPayload.target = targetObj;
      item.payload = cleanPayload;
    });
  };
  attachTarget(menuItems);

  isContextMenuOpen = true;
  ensurePopupsListener();

  const coords = (e && typeof e.clientX === 'number' && typeof e.clientY === 'number') 
    ? { x: e.clientX, y: e.clientY } 
    : null;

  if (typeof window !== 'undefined' && window.naptureAPI && window.naptureAPI.showTabContextMenu) {
    window.naptureAPI.showTabContextMenu(menuItems, coords);
    return;
  }

  const menuEl = (typeof tabContextMenu !== 'undefined' && tabContextMenu) || (typeof document !== 'undefined' ? document.getElementById('tab-context-menu') : null);
  if (!menuEl) return;
  menuEl.innerHTML = '';

  // Fallback for a plain browser: build the same nested structure the
  // main-process overlay renders, so flyouts work without the bridge too.
  const appendMenuItems = (container, items) => {
    items.forEach(item => {
      if (!item) return;
      if (item.type === 'separator') {
        const div = document.createElement('div');
        div.className = 'menu-divider';
        container.appendChild(div);
        return;
      }
      const hasSubmenu = Array.isArray(item.submenu) && item.submenu.length > 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-item'
        + (hasSubmenu ? ' has-submenu' : '')
        + (item.enabled === false ? ' context-menu-disabled' : '');
      const span = document.createElement('span');
      span.textContent = item.label;
      btn.appendChild(span);

      if (hasSubmenu) {
        const wrapper = document.createElement('div');
        wrapper.className = 'menu-submenu-wrapper';
        const submenu = document.createElement('div');
        submenu.className = 'menu-submenu';
        appendMenuItems(submenu, item.submenu);
        wrapper.appendChild(btn);
        wrapper.appendChild(submenu);
        container.appendChild(wrapper);
        return;
      }

      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (item.enabled !== false) {
          handleContextAction(item.action, item.payload);
          hideContextMenu();
        }
      });
      container.appendChild(btn);
    });
  };
  appendMenuItems(menuEl, menuItems);
  menuEl.classList.remove('hidden');

  let x = (e && typeof e.clientX === 'number') ? e.clientX : 100;
  let y = (e && typeof e.clientY === 'number') ? e.clientY : 100;

  const rect = menuEl.getBoundingClientRect ? menuEl.getBoundingClientRect() : { width: 190, height: 200 };
  const maxRight = typeof window !== 'undefined' ? window.innerWidth - 10 : 800;
  if (x + rect.width > maxRight) {
    x = Math.max(10, maxRight - rect.width);
  }
  const maxBottom = typeof window !== 'undefined' ? window.innerHeight - 10 : 600;
  if (y + rect.height > maxBottom) {
    y = Math.max(10, maxBottom - rect.height);
  }
  menuEl.style.left = `${x}px`;
  menuEl.style.top = `${y}px`;
}

function showMoveToSubmenu() {
  tabContextMenu.innerHTML = '';
  
  const backBtn = document.createElement('button');
  backBtn.className = 'menu-item';
  backBtn.innerHTML = '<span>← Back</span>';
  backBtn.addEventListener('click', () => {
    // Re-render original menu
    showTabContextMenu(
      { clientX: parseInt(tabContextMenu.style.left, 10), clientY: parseInt(tabContextMenu.style.top, 10), preventDefault:()=>{}, stopPropagation:()=>{} }, 
      activeContextMenuTarget.type, 
      activeContextMenuTarget.id, 
      activeContextMenuTarget.data
    );
  });
  tabContextMenu.appendChild(backBtn);
  
  const divider = document.createElement('div');
  divider.className = 'menu-divider';
  tabContextMenu.appendChild(divider);
  
  const target = activeContextMenuTarget;
  if (!target) return;

  // 1. Pinned (if not already pinned)
  if (target.type !== 'pinned') {
    const pinBtn = document.createElement('button');
    pinBtn.className = 'menu-item';
    pinBtn.innerHTML = `<span>${t('pinned')}</span>`;
    pinBtn.addEventListener('click', () => {
      const title = target.data.title || t('new_tab');
      const url = target.data.url || 'napture://welcome';
      const favicon = target.data.favicon || null;
      const tabId = (target.type === 'regular') ? target.id : (target.type === 'bookmark-link' ? target.data.tabId : null);
      
      if (typeof addPinnedSite === 'function') {
        addPinnedSite(title, url, favicon, tabId, resolveBookmarkContainerId(target.data.containerId, url));
      }
      
      if (target.type === 'bookmark-link') {
        if (typeof window.removeBookmarkById === 'function') {
          window.removeBookmarkById(target.id, false);
        }
      }
      hideContextMenu();
    });
    tabContextMenu.appendChild(pinBtn);
  }

  // 2. Bookmarks Root (if not already in bookmarks root)
  let alreadyInBookmarksRoot = false;
  if (target.type === 'bookmark-link') {
    const found = findBookmark(customBookmarks, target.id);
    if (found && found.list === customBookmarks) {
      alreadyInBookmarksRoot = true;
    }
  }
  if (!alreadyInBookmarksRoot) {
    const bkmBtn = document.createElement('button');
    bkmBtn.className = 'menu-item';
    bkmBtn.innerHTML = `<span>${t('bookmarks')}</span>`;
    bkmBtn.addEventListener('click', () => {
      executeMoveTo(null);
    });
    tabContextMenu.appendChild(bkmBtn);
  }

  // 3. Tabs (if not already in basic tabs area)
  if (target.type !== 'regular') {
    const tabsBtn = document.createElement('button');
    tabsBtn.className = 'menu-item';
    tabsBtn.innerHTML = `<span>${t('tabs')}</span>`;
    tabsBtn.addEventListener('click', () => {
      if (target.type === 'pinned') {
        // Unloaded pins are recreated as sleeping tabs so the site stays visible.
        if (typeof window !== 'undefined' && typeof window.movePinnedSiteToTabs === 'function') {
          window.movePinnedSiteToTabs(target.data);
        } else if (typeof unpinPinnedSite === 'function') {
          unpinPinnedSite(target.data);
        }
      } else if (target.type === 'bookmark-link') {
        let hasOpenTab = false;
        if (target.data.tabId && window.tabs) {
          hasOpenTab = window.tabs.some(t => t.id === target.data.tabId);
        }
        if (!hasOpenTab) {
          if (typeof createTab === 'function') {
            createTab(target.data.url || 'napture://welcome', true, null, false, false, resolveBookmarkContainerId(target.data.containerId, target.data.url || 'napture://welcome'));
          }
        }
        if (typeof window.removeBookmarkById === 'function') {
          window.removeBookmarkById(target.id, false);
        }
      }
      hideContextMenu();
      if (typeof renderTabs === 'function') renderTabs();
      if (typeof renderCustomBookmarks === 'function') renderCustomBookmarks();
    });
    tabContextMenu.appendChild(tabsBtn);
  }

  // Divider before folders
  const folderDivider = document.createElement('div');
  folderDivider.className = 'menu-divider';
  tabContextMenu.appendChild(folderDivider);

  // 4. Recursively add folders from bookmarks
  function addFolders(list, level) {
    list.forEach(item => {
      if (item.type === 'folder') {
        const fBtn = document.createElement('button');
        fBtn.className = 'menu-item';
        fBtn.style.paddingLeft = `${10 + level * 12}px`;
        fBtn.innerHTML = `<span>${escapeHtml(item.title || t('folder'))}</span>`;
        fBtn.addEventListener('click', () => executeMoveTo(item.id));
        tabContextMenu.appendChild(fBtn);
        if (item.children) addFolders(item.children, level + 1);
      }
    });
  }
  addFolders(customBookmarks, 0);
}

function executeMoveTo(targetFolderId, explicitTarget = null) {
  const target = explicitTarget || activeContextMenuTarget;
  hideContextMenu();
  if (!target) return;
  
  let itemToMove = null;
  
  if (target.type.startsWith('bookmark')) {
    const found = findBookmark(customBookmarks, target.id);
    if (found) {
      if (target.type === 'bookmark-folder') {
        if (targetFolderId === target.id || isDescendant(target.id, targetFolderId)) return;
      }
      itemToMove = found.item;
      found.list.splice(found.index, 1);
    }
  } else {
    if (target.data && target.data.url) {
      const tabId = (target.type === 'regular') ? target.id : (target.type === 'pinned' ? target.data.tabId : null);
      itemToMove = {
        id: 'b-' + Date.now(),
        type: 'link',
        title: target.data.title,
        url: target.data.url,
        favicon: target.data.favicon,
        tabId: tabId,
        containerId: resolveBookmarkContainerId(target.data.containerId, target.data.url)
      };
      
      if (target.type === 'pinned') {
        if (typeof unpinPinnedSite === 'function') {
          unpinPinnedSite(target.data);
        }
      }
    }
  }
  
  if (itemToMove) {
    if (targetFolderId === null) {
      customBookmarks.push(itemToMove);
    } else {
      const tgtFolder = findBookmark(customBookmarks, targetFolderId);
      if (tgtFolder && tgtFolder.item.type === 'folder') {
        if (!tgtFolder.item.children) tgtFolder.item.children = [];
        tgtFolder.item.children.push(itemToMove);
        if (!isFolderHoverEnabled()) {
          tgtFolder.item.isOpen = true;
        }
      } else {
        customBookmarks.push(itemToMove);
      }
    }
    saveBookmarks();
    renderCustomBookmarks();
    if (typeof renderTabs === 'function') renderTabs();
  }
}

function hideContextMenu(skipIpcNotify = false) {
  const hadOpenContextMenu = isContextMenuOpen;
  isContextMenuOpen = false;
  activeContextMenuTarget = null;
  const menuEl = (typeof tabContextMenu !== 'undefined' && tabContextMenu) || (typeof document !== 'undefined' ? document.getElementById('tab-context-menu') : null);
  if (menuEl) {
    menuEl.classList.add('hidden');
  }
  if (!skipIpcNotify && typeof window !== 'undefined' && window.naptureAPI && window.naptureAPI.contextMenuAction) {
    window.naptureAPI.contextMenuAction(-1);
  }
  // The main process dismisses popups on every press in the window, not just
  // when a context menu closes. Dropping the hover state unconditionally
  // collapsed a hover-opened folder under the pointer before its click was
  // delivered, so the click landed on whatever sat below the folder and the
  // bookmark never opened.
  if (hadOpenContextMenu) {
    const container = (typeof bookmarksContainer !== 'undefined' && bookmarksContainer) || (typeof document !== 'undefined' ? document.getElementById('bookmarks-container') : null);
    if (container && container.querySelectorAll) {
      container.querySelectorAll('[data-hovered]').forEach(el => {
        delete el.dataset.hovered;
      });
    }
  }
  if (typeof updateActiveBookmark === 'function') {
    updateActiveBookmark();
  }
}

if (typeof window !== 'undefined') {
  window.hideContextMenu = hideContextMenu;
}

let _boundNaptureAPI = null;
function ensurePopupsListener() {
  if (typeof window !== 'undefined' && window.naptureAPI && _boundNaptureAPI !== window.naptureAPI) {
    _boundNaptureAPI = window.naptureAPI;
    const closeHandler = () => {
      hideContextMenu(true);
      if (typeof updateActiveBookmark === 'function') {
        updateActiveBookmark();
      }
    };
    if (window.naptureAPI.onClosePopups) {
      window.naptureAPI.onClosePopups(closeHandler);
    }
    if (window.naptureAPI.onCloseAllPopups) {
      window.naptureAPI.onCloseAllPopups(closeHandler);
    }
  }
}
ensurePopupsListener();

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => {
    if (isContextMenuOpen && e.button !== 2) {
      hideContextMenu();
    }
  });

  document.addEventListener('click', (e) => {
    if (isContextMenuOpen && e.button !== 2) {
      hideContextMenu();
    }
  });

  // Event Delegation for Context Menu
  document.addEventListener('contextmenu', (e) => {
    const tabEl = e.target.closest('.tab');
    const pinnedEl = e.target.closest('.shortcut-btn');
    const bookmarkEl = e.target.closest('.bookmark-item');
    
    const tabList = (typeof window !== 'undefined' && window.tabs ? window.tabs : (typeof tabs !== 'undefined' ? tabs : []));
    const pinnedList = (typeof window !== 'undefined' && window.pinnedSites ? window.pinnedSites : (typeof pinnedSites !== 'undefined' ? pinnedSites : []));

    if (tabEl && !bookmarkEl) {
      const tabId = tabEl.dataset.tabId;
      const tabObj = tabList.find(t => t.id === tabId);
      if (tabObj) showTabContextMenu(e, 'regular', tabId, tabObj);
    } else if (pinnedEl) {
      const index = parseInt(pinnedEl.dataset.index, 10);
      const pinnedObj = pinnedList[index];
      if (pinnedObj) showTabContextMenu(e, 'pinned', pinnedObj.tabId || index, pinnedObj);
    } else if (bookmarkEl) {
      const id = bookmarkEl.dataset.id;
      const type = bookmarkEl.dataset.type;
      const found = findBookmark(customBookmarks, id);
      if (found) showTabContextMenu(e, type === 'folder' ? 'bookmark-folder' : 'bookmark-link', id, found.item);
    }
    // Empty tabs and bookmark sections are panel blank space, so the panel
    // context-menu handlers below own those clicks instead of showing an
    // empty-section menu.
  });
}

function copyLinkToClipboard(url) {
  if (!url) return;
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
    return;
  }

  try {
    const result = navigator.clipboard.writeText(url);
    if (result && typeof result.catch === 'function') {
      // Clipboard writes can reject (permissions/insecure context). Copying is
      // best-effort, so consume the failure instead of leaving it unhandled.
      result.catch(() => {});
    }
  } catch (e) {
    // Clipboard access can also throw synchronously; ignore the failed copy.
  }
}

function handleContextAction(action, payload) {
  const target = (payload && payload.target) || activeContextMenuTarget;
  if (!target) return;
  
  if (action === 'copy-link') {
    if (target.data && target.data.url) copyLinkToClipboard(target.data.url);
  } else if (action === 'rename-tab' || action === 'rename-folder') {
    if (target.type && target.type.startsWith('bookmark')) {
      const found = findBookmark(customBookmarks, target.id);
      if (found) {
        found.item._pendingRename = true;
        saveBookmarks();
        renderCustomBookmarks();
      }
    } else {
      const newName = prompt(t('enter_new_name'), (target.data && target.data.title) || '');
      if (newName && newName.trim()) {
        if (target.type === 'regular' || target.type === 'pinned') {
          const tabList = (window.tabs || (typeof tabs !== 'undefined' ? tabs : []));
          const t = tabList.find(tab => tab.id === target.id);
          if (t) {
            t.title = newName.trim();
            if (typeof renderTabs === 'function') renderTabs();
            if (typeof renderPinnedSites === 'function') renderPinnedSites();
          }
        }
      }
    }
  } else if (action === 'mute') {
    if (target.data && target.data.tabId && window.naptureAPI && window.naptureAPI.toggleMuteTab) {
      window.naptureAPI.toggleMuteTab(target.data.tabId);
    } else if (target.id && window.naptureAPI && window.naptureAPI.toggleMuteTab) {
      window.naptureAPI.toggleMuteTab(target.id);
    }
  } else if (action === 'duplicate-tab' || action === 'duplicate-folder') {
    if (target.type && target.type.startsWith('bookmark')) {
      const found = findBookmark(customBookmarks, target.id);
      if (found) {
        const dup = JSON.parse(JSON.stringify(found.item));

        function recursivelyRegenerateIds(item) {
          item.id = 'b-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
          if (item.type === 'link') {
            item.tabId = 'tab-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
          }
          if (item.children) {
            item.children.forEach(recursivelyRegenerateIds);
          }
        }
        recursivelyRegenerateIds(dup);

        found.list.splice(found.index + 1, 0, dup);
        saveBookmarks();
        renderCustomBookmarks();
      }
    } else {
      if (target.data && typeof createTab === 'function') {
        // forceNew: duplicating must not fall through to the switch-to-existing path.
        createTab(target.data.url || 'napture://welcome', false, null, true, false, target.data.containerId);
      }
    }
  } else if (action === 'open-in-container-tab' || action === 'reopen-in-container') {
    const url = target.data && target.data.url;
    if (!url) return;
    const picker = typeof openContainerPicker === 'function'
      ? openContainerPicker
      : (typeof window !== 'undefined' && typeof window.openContainerPicker === 'function' ? window.openContainerPicker : null);
    if (!picker) return;
    const closeTabId = action === 'reopen-in-container'
      ? (target.type === 'regular' ? target.id : (target.data && target.data.tabId) || null)
      : null;
    picker({
      mode: action === 'reopen-in-container' ? 'reopen' : 'new',
      url,
      closeTabId,
      point: { x: Math.max(12, Math.round(window.innerWidth / 2 - 124)), y: 96 }
    });
  } else if (action === 'reopen-in-container-choice' || action === 'open-in-container-tab-choice') {
    const url = target.data && target.data.url;
    if (!url || typeof createTab !== 'function') return;
    const containerId = payload && payload.containerId ? payload.containerId : null;
    createTab(url, true, null, true, false, containerId);
    if (action === 'reopen-in-container-choice') {
      const closeTabId = target.type === 'regular' ? target.id : (target.data && target.data.tabId) || null;
      if (closeTabId && typeof closeTab === 'function') closeTab(closeTabId);
    }
  } else if (action === 'manage-containers') {
    // Settings is an internal Napture page: use the renderer's opener so this
    // entry point lands on the Containers section inside the Settings pane,
    // exactly like the Napture menu and the page-actions menu do. The
    // standalone settings window is only a fallback.
    if (typeof window !== 'undefined' && typeof window.openContainerSettings === 'function') {
      window.openContainerSettings();
    } else if (typeof window !== 'undefined' && window.naptureAPI && window.naptureAPI.openSettingsWindow) {
      window.naptureAPI.openSettingsWindow({ section: 'containers' });
    }
  } else if (action === 'close-tab') {
    const tabToClose = (target.type === 'regular') ? target.id : (target.data && target.data.tabId);
    if (tabToClose && typeof closeTab === 'function') {
      closeTab(tabToClose);
    }
  } else if (action === 'close-other-tabs') {
    if (target.id) {
      const tabList = (window.tabs || (typeof tabs !== 'undefined' ? tabs : []));
      const otherTabs = tabList.filter(t => t.id !== target.id);
      otherTabs.forEach(t => {
        if (typeof closeTab === 'function') closeTab(t.id);
      });
    }
  } else if (action === 'new-tab') {
    if (typeof createTab === 'function') {
      createTab('napture://welcome', true);
    }
  } else if (action === 'unpin') {
    if (typeof unpinPinnedSite === 'function' && target.data) {
      unpinPinnedSite(target.data);
    }
  } else if (action === 'new-nested-folder' || action === 'new-root-folder') {
    const newFolder = { id: 'b-' + Date.now(), type: 'folder', title: t('new_folder'), isOpen: true, children: [], _pendingRename: true };
    if (action === 'new-root-folder') {
      customBookmarks.push(newFolder);
    } else {
      const found = findBookmark(customBookmarks, target.id);
      if (found) {
        if (!found.item.children) found.item.children = [];
        found.item.children.push(newFolder);
        found.item.isOpen = true;
      }
    }
    saveBookmarks();
    renderCustomBookmarks();
  } else if (action === 'delete-bookmark') {
    if (typeof window.removeBookmarkById === 'function') {
      window.removeBookmarkById(target.id, true);
    }
  } else if (action === 'copy-all-links') {
    const found = findBookmark(customBookmarks, target.id);
    if (found && found.item.type === 'folder') {
      const urls = [];
      const extractUrls = (list) => {
        list.forEach(item => {
          if (item.type === 'link') urls.push(item.url);
          else if (item.children) extractUrls(item.children);
        });
      };
      if (found.item.children) extractUrls(found.item.children);
      navigator.clipboard.writeText(urls.join('\n'));
    }
  } else if (action === 'import-bookmarks-file') {
    if (window.naptureAPI && window.naptureAPI.importBookmarksFile) {
      window.naptureAPI.importBookmarksFile();
    }
  } else if (action === 'move-to-pinned') {
    if (target.data) {
      const title = target.data.title || t('new_tab');
      const url = target.data.url || 'napture://welcome';
      const favicon = target.data.favicon || null;
      const tabId = (target.type === 'regular') ? target.id : (target.type === 'bookmark-link' ? target.data.tabId : null);
      if (typeof addPinnedSite === 'function') addPinnedSite(title, url, favicon, tabId, resolveBookmarkContainerId(target.data.containerId, url));
      if (target.type === 'bookmark-link' && typeof window.removeBookmarkById === 'function') {
        window.removeBookmarkById(target.id, false);
      }
    }
  } else if (action === 'move-to-bookmarks-root') {
    executeMoveTo(null, target);
  } else if (action === 'move-to-tabs') {
    if (target.type === 'pinned') {
      // Unloaded pins are recreated as sleeping tabs so the site stays visible.
      if (typeof window !== 'undefined' && typeof window.movePinnedSiteToTabs === 'function') {
        window.movePinnedSiteToTabs(target.data);
      } else if (typeof unpinPinnedSite === 'function') {
        unpinPinnedSite(target.data);
      }
    } else if (target.type === 'bookmark-link') {
      let hasOpenTab = false;
      if (target.data && target.data.tabId && window.tabs) {
        hasOpenTab = window.tabs.some(t => t.id === target.data.tabId);
      }
      if (!hasOpenTab && typeof createTab === 'function') {
        const bookmarkUrl = (target.data && target.data.url) || 'napture://welcome';
        createTab(bookmarkUrl, true, null, false, false, resolveBookmarkContainerId(target.data && target.data.containerId, bookmarkUrl));
      }
      if (typeof window.removeBookmarkById === 'function') {
        window.removeBookmarkById(target.id, false);
      }
    }
    if (typeof renderTabs === 'function') renderTabs();
    if (typeof renderCustomBookmarks === 'function') renderCustomBookmarks();
  } else if (action === 'move-to-folder') {
    const fId = payload && payload.folderId ? payload.folderId : (typeof payload === 'string' ? payload : null);
    if (fId) executeMoveTo(fId, target);
  }
}

if (typeof window !== 'undefined' && window.naptureAPI && window.naptureAPI.onTabContextMenuAction) {
  window.naptureAPI.onTabContextMenuAction((action, payload) => {
    isContextMenuOpen = false;
    handleContextAction(action, payload);
  });
}

// ----------------------------------------------------
// Bookmarks dragged out of an open folder menu
// The folder menu is drawn in its own overlay view, so a drop inside it never
// reaches this page as a native drop. The overlay reports the pointer and the
// row under it, and the move runs here with the same rules the bar uses.
// ----------------------------------------------------

// Which side of a row the pointer sits on. The middle band means "put it
// inside" (a folder, or a new folder around a link), as on the bar.
function bookmarkDropPosition(targetType, rect, clientY) {
  const height = rect && Number.isFinite(rect.height) ? rect.height : 0;
  const relY = rect && Number.isFinite(rect.top) && Number.isFinite(clientY) ? clientY - rect.top : 0;
  if (height > 0 && relY > height * 0.25 && relY < height * 0.75) return 'inside';
  if (height > 0 && relY >= height * 0.5) return 'after';
  return 'before';
}

// Moves one bookmark to a drop position. position is 'before', 'after',
// 'inside', or null for the end of the bookmarks bar.
function moveBookmarkByDrop(draggedId, targetId, position) {
  if (!draggedId) return false;
  const list = (typeof window !== 'undefined' && Array.isArray(window.customBookmarks)) ? window.customBookmarks : customBookmarks;
  const foundDrag = findBookmark(list, draggedId);
  if (!foundDrag) return false;
  const itemToMove = foundDrag.item;

  if (!targetId) {
    foundDrag.list.splice(foundDrag.index, 1);
    list.push(itemToMove);
    return true;
  }
  if (targetId === draggedId) return false;
  // A folder cannot land inside itself.
  if (itemToMove.type === 'folder' && isDescendant(draggedId, targetId)) return false;

  foundDrag.list.splice(foundDrag.index, 1);
  // The list shifted after the removal, so look the target up again.
  const target = findBookmark(list, targetId);
  if (!target) {
    list.push(itemToMove);
    return true;
  }

  if (position === 'inside') {
    if (target.item.type === 'folder' || Array.isArray(target.item.children)) {
      if (!Array.isArray(target.item.children)) target.item.children = [];
      target.item.children.push(itemToMove);
      if (!isFolderHoverEnabled()) target.item.isOpen = true;
    } else {
      // Wrapping a link in a new folder matches a merge drop on the bar.
      const existingItem = JSON.parse(JSON.stringify(target.item));
      const newFolder = {
        id: 'b-' + Date.now() + '-f',
        type: 'folder',
        title: t('new_folder'),
        isOpen: true,
        children: [existingItem, itemToMove],
        _pendingRename: true
      };
      target.list.splice(target.index, 1, newFolder);
    }
  } else if (position === 'after') {
    target.list.splice(target.index + 1, 0, itemToMove);
  } else {
    target.list.splice(target.index, 0, itemToMove);
  }
  return true;
}

function bookmarkRowAtPoint(x, y) {
  if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const el = document.elementFromPoint(x, y);
  return el && el.closest ? el.closest('.bookmark-item') : null;
}

function clearMenuDragHover() {
  if (typeof document === 'undefined') return;
  const container = (typeof bookmarksContainer !== 'undefined' && bookmarksContainer) || document.getElementById('bookmarks-container');
  if (!container || !container.querySelectorAll) return;
  container.querySelectorAll('.drop-target-top, .drop-target-bottom, .drop-target-merge, .shift-down, .shift-up').forEach((el) => {
    el.classList.remove('drop-target-top', 'drop-target-bottom', 'drop-target-merge', 'shift-down', 'shift-up');
  });
}

function handleBookmarkMenuDrag(data) {
  if (!data || !data.id || typeof document === 'undefined') return;
  if (!Number.isFinite(data.x) || !Number.isFinite(data.y)) return;
  const draggedId = String(data.id);
  const menuTarget = data.menuTarget && data.menuTarget.id
    ? { id: String(data.menuTarget.id), position: data.menuTarget.position }
    : null;

  if (data.phase !== 'end') {
    clearMenuDragHover();
    // The overlay draws its own highlight for its rows.
    if (menuTarget || data.insideMenu) return;
    const row = bookmarkRowAtPoint(data.x, data.y);
    if (!row || row.dataset.id === draggedId) return;
    const position = bookmarkDropPosition(row.dataset.type, row.getBoundingClientRect(), data.y);
    row.classList.add(position === 'inside' ? 'drop-target-merge' : (position === 'after' ? 'drop-target-bottom' : 'drop-target-top'));
    return;
  }

  clearMenuDragHover();
  let targetId = null;
  let position = null;
  if (menuTarget) {
    targetId = menuTarget.id;
    position = menuTarget.position;
  } else if (!data.insideMenu) {
    const row = bookmarkRowAtPoint(data.x, data.y);
    if (row) {
      targetId = row.dataset.id;
      position = bookmarkDropPosition(row.dataset.type, row.getBoundingClientRect(), data.y);
    }
  } else {
    // Released inside the menu but not on a row: keep the bookmark where it is.
    return;
  }
  if (targetId === draggedId) return;
  if (moveBookmarkByDrop(draggedId, targetId, position)) {
    saveBookmarks();
    renderCustomBookmarks();
  }
}

if (typeof window !== 'undefined') {
  window.handleBookmarkMenuDrag = handleBookmarkMenuDrag;
  if (window.naptureAPI && typeof window.naptureAPI.onBookmarkMenuDrag === 'function') {
    window.naptureAPI.onBookmarkMenuDrag(handleBookmarkMenuDrag);
  }
}

// Drag & Drop into Bookmarks
const targetBookmarksContainer = (typeof bookmarksContainer !== 'undefined' && bookmarksContainer) || (typeof document !== 'undefined' ? document.getElementById('bookmarks-container') : null);
if (targetBookmarksContainer) {
  targetBookmarksContainer.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    bookmarksContainer.classList.add('drag-over');
    if (typeof draggedTab !== 'undefined' && draggedTab) {
      e.dataTransfer.dropEffect = 'copy';
    } else {
      e.dataTransfer.dropEffect = 'move';
    }

    const sidebarEl = bookmarksContainer.closest('.sidebar-top') || document.querySelector('.sidebar-top');
    if (sidebarEl) {
      const sRect = sidebarEl.getBoundingClientRect();
      if (e.clientY < sRect.top + 36) {
        sidebarEl.scrollTop -= 10;
      } else if (e.clientY > sRect.bottom - 36) {
        sidebarEl.scrollTop += 10;
      }
    }
  });

  targetBookmarksContainer.addEventListener('dragleave', (e) => {
    e.preventDefault();
    if (!targetBookmarksContainer.contains(e.relatedTarget)) {
      targetBookmarksContainer.classList.remove('drag-over');
    }
  });

  targetBookmarksContainer.addEventListener('mouseleave', () => {
    if (isContextMenuOpen) return;
    setTimeout(() => {
      if (isContextMenuOpen) return;
      if (typeof updateActiveBookmark === 'function') {
        updateActiveBookmark();
      }
    }, 180);
  });

  targetBookmarksContainer.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation(); // Prevent renderer.js executeTabReorder from running
    targetBookmarksContainer.classList.remove('drag-over');
    
    if (typeof activeDragState !== 'undefined') {
      activeDragState.targetInfo = { type: 'bookmark' };
    }
    
    // Check if dragging a tab or a pinned site
    let droppedTab = (typeof draggedTab !== 'undefined' && draggedTab && draggedTab.source !== 'bookmark') ? draggedTab : null;
    if (!droppedTab && e.dataTransfer) {
      try {
        const raw = e.dataTransfer.getData('text/plain');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.source === 'pinned' || (parsed.tabId && parsed.url && parsed.source !== 'bookmark')) droppedTab = parsed;
        }
      } catch(e) {}
    }
    const isPinnedDrop = Boolean(droppedTab && droppedTab.source === 'pinned');

    if (droppedTab && droppedTab.url) {
      const newBookmark = {
        id: 'b-' + Date.now(),
        type: 'link',
        title: droppedTab.title,
        url: droppedTab.url,
        favicon: droppedTab.favicon,
        tabId: droppedTab.tabId,
        containerId: resolveBookmarkContainerId(droppedTab.containerId, droppedTab.url)
      };
      
      const dropTarget = e.target.closest('.bookmark-item');
      const currentList = (typeof window !== 'undefined' && Array.isArray(window.customBookmarks)) ? window.customBookmarks : customBookmarks;
      if (dropTarget) {
        const targetId = dropTarget.dataset.id;
        const targetType = dropTarget.dataset.type;
        const found = findBookmark(currentList, targetId);
        
        const rect = dropTarget.getBoundingClientRect();
        const h = rect.height;
        const relY = e.clientY - rect.top;
        const isFolder = targetType === 'folder';
        const isMergeZone = isFolder && (relY > h * 0.25 && relY < h * 0.75);
        const isAbove = isMergeZone ? (relY <= h * 0.25) : (relY < h * 0.5);
        
        if (found) {
          if (isMergeZone) {
            if (targetType === 'folder') {
              if (!found.item.children) found.item.children = [];
              found.item.children.push(newBookmark);
              if (!isFolderHoverEnabled()) {
                found.item.isOpen = true;
              }
            } else {
              // CREATE FOLDER: wrap existing bookmark + dropped tab into a new folder
              const existingItem = JSON.parse(JSON.stringify(found.item));
              const newFolder = {
                id: 'b-' + Date.now() + '-f',
                type: 'folder',
                title: t('new_folder'),
                isOpen: true,
                children: [existingItem, newBookmark],
                _pendingRename: true
              };
              found.list.splice(found.index, 1, newFolder);
            }
          } else {
            if (isAbove) {
              found.list.splice(found.index, 0, newBookmark);
            } else {
              found.list.splice(found.index + 1, 0, newBookmark);
            }
          }
        } else {
          currentList.push(newBookmark);
        }
      } else {
        currentList.push(newBookmark);
      }
      
      // Remove the tab from the regular tabs list so it doesn't linger
      if (droppedTab.tabId && window.tabs) {
        // Tab is now a bookmark tab — renderTabs will filter it out
        // Just need to re-render
      }
      
      dropTarget?.classList.remove('drop-target-top', 'drop-target-bottom');
      const allBookmarks = Array.from(bookmarksContainer.querySelectorAll('.bookmark-item'));
      allBookmarks.forEach(t => t.classList.remove('shift-down', 'shift-up'));

      // A pinned site becomes a bookmark: drop the shortcut, keep its open tab.
      if (isPinnedDrop && typeof unpinPinnedSite === 'function') {
        unpinPinnedSite(droppedTab);
      }

      saveBookmarks();
      renderCustomBookmarks();
      if (typeof renderTabs === 'function') renderTabs();
      if (typeof endDrag === 'function') endDrag();
      return;
    }
    
    // Check if dragging a bookmark (reorder/move). A menu drag runs the same
    // move through moveBookmarkByDrop, so both paths share one rule set.
    try {
      const raw = e.dataTransfer.getData('application/json');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.source === 'bookmark') {
          const draggedId = parsed.id;
          const dropTarget = e.target.closest('.bookmark-item');
          if (draggedId) {
            let targetId = null;
            let position = null;
            if (dropTarget && dropTarget.dataset.id !== draggedId) {
              targetId = dropTarget.dataset.id;
              const rect = dropTarget.getBoundingClientRect();
              const h = rect.height;
              const relY = e.clientY - rect.top;
              const isMergeZone = h > 0 && relY > h * 0.25 && relY < h * 0.75;
              position = isMergeZone ? 'inside' : (relY < h * 0.5 ? 'before' : 'after');
            }
            // A drop on the dragged row itself, or on no row at all, falls back
            // to the end of the bar as before.
            if (!dropTarget) moveBookmarkByDrop(draggedId, null, null);
            else if (targetId !== draggedId) moveBookmarkByDrop(draggedId, targetId, position);
          }
          
          dropTarget?.classList.remove('drop-target-top', 'drop-target-bottom');
          const allBms = Array.from(bookmarksContainer.querySelectorAll('.bookmark-item'));
          allBms.forEach(t => t.classList.remove('shift-down', 'shift-up'));
          
          saveBookmarks();
          renderCustomBookmarks();
        }
      }
    } catch(e) {}
    
  });
}

if (typeof window !== 'undefined') {
  window.removeBookmarkById = function(id, closeAssociatedTabs = true) {
    const found = findBookmark(customBookmarks, id);
    if (found) {
      const removed = found.list[found.index];

      if (closeAssociatedTabs) {
        // Close associated tab(s) so they don't resurface in regular tabs
        function closeAssociated(item) {
          if (item.type === 'folder' && item.children) {
            item.children.forEach(closeAssociated);
          } else if (item.tabId && typeof closeTab === 'function') {
            closeTab(item.tabId);
          }
        }
        closeAssociated(removed);
      }

      found.list.splice(found.index, 1);
      saveBookmarks();
      renderCustomBookmarks();
      if (typeof renderTabs === 'function') renderTabs();
    }
  };

  window.updateBookmarkFavicon = function(tabId, favicon, pageUrl) {
    const nextFavicon = favicon || null;
    const changedItems = [];
    function traverse(list) {
      for (const item of list) {
        if (!item) continue;
        if (item.type === 'folder' || Array.isArray(item.children)) {
          if (Array.isArray(item.children)) traverse(item.children);
          continue;
        }
        if (!bookmarkMatchesTab(item, tabId, pageUrl)) continue;
        if ((item.favicon || null) === nextFavicon) continue;
        item.favicon = nextFavicon;
        changedItems.push(item);
      }
    }
    traverse(customBookmarks);
    if (changedItems.length === 0) return false;
    saveBookmarks();
    // Update only the rows for this URL instead of rebuilding the list,
    // which re-created every icon and made favicon-less bookmarks flash.
    const container = (typeof bookmarksContainer !== 'undefined' && bookmarksContainer) || (typeof document !== 'undefined' ? document.getElementById('bookmarks-container') : null);
    if (!container || !container.querySelectorAll) {
      renderCustomBookmarks();
      return true;
    }
    const buttonsById = new Map();
    container.querySelectorAll('.bookmark-item').forEach(btn => {
      if (btn.dataset && btn.dataset.id) buttonsById.set(btn.dataset.id, btn);
    });
    let needsFullRender = false;
    changedItems.forEach(item => {
      const btn = buttonsById.get(item.id);
      if (!btn) return;
      const iconEl = btn.querySelector('.tab-favicon');
      if (!iconEl) {
        needsFullRender = true;
        return;
      }
      renderBookmarkItemIcon(iconEl, nextFavicon, item.url || '');
    });
    if (needsFullRender) renderCustomBookmarks();
    return true;
  };
}

function updateActiveBookmark() {
  const container = (typeof bookmarksContainer !== 'undefined' && bookmarksContainer) || (typeof document !== 'undefined' ? document.getElementById('bookmarks-container') : null);
  if (!container) return;

  const currentList = (typeof window !== 'undefined' && Array.isArray(window.customBookmarks)) ? window.customBookmarks : customBookmarks;
  const currentActiveTabId = (typeof window !== 'undefined' && typeof window.activeTabId !== 'undefined') ? window.activeTabId : (typeof activeTabId !== 'undefined' ? activeTabId : null);

  // Bolt Optimization: Pre-index bookmark tree and DOM elements into O(1) Hash Maps
  // to avoid O(N^2) recursive findBookmark tree scans and repeated querySelector DOM lookups per item.
  const bookmarkMapById = new Map();
  function indexBookmarkList(list) {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item) continue;
      if (item.id) bookmarkMapById.set(item.id, item);
      if ((item.type === 'folder' || item.children) && Array.isArray(item.children)) {
        indexBookmarkList(item.children);
      }
    }
  }
  indexBookmarkList(currentList);

  const allBtns = container.querySelectorAll ? container.querySelectorAll('.bookmark-item') : [];
  const btnMapById = new Map();
  if (allBtns && allBtns.forEach) {
    allBtns.forEach(btn => {
      if (btn.dataset && btn.dataset.id) {
        btnMapById.set(btn.dataset.id, btn);
      }
    });
  }

  // 1. Update active tab highlights using O(1) Map lookup
  if (allBtns && allBtns.forEach) {
    allBtns.forEach(btn => {
      if (btn.dataset && btn.dataset.type !== 'folder' && btn.dataset.id) {
        const item = bookmarkMapById.get(btn.dataset.id);
        if (item && item.tabId && item.tabId === currentActiveTabId) {
          btn.classList.add('active');
        } else {
          btn.classList.remove('active');
        }
      }
    });
  }

  // Pre-index active context menu target folder ancestry for O(1) menu target checks
  const menuTargetFolderIds = new Set();
  if (isContextMenuOpen && activeContextMenuTarget && activeContextMenuTarget.id) {
    function collectAncestors(list, targetId, ancestors = []) {
      if (!Array.isArray(list) || !targetId) return false;
      for (const item of list) {
        if (!item) continue;
        if (item.id === targetId) {
          menuTargetFolderIds.add(item.id);
          ancestors.forEach(id => menuTargetFolderIds.add(id));
          return true;
        }
        if ((item.type === 'folder' || item.children) && Array.isArray(item.children)) {
          if (collectAncestors(item.children, targetId, [...ancestors, item.id])) {
            return true;
          }
        }
      }
      return false;
    }
    collectAncestors(currentList, activeContextMenuTarget.id);
  }

  // 2. Recursively update folder visibility and collapsed state for minimized folders
  function refreshFolderTreeVisibility(list, isParentMinimizedWithActiveDescendant) {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || !item.id) continue;
      const btn = btnMapById.get(item.id) || null;
      if (item.type === 'folder' || item.children) {
        const wrapper = btn ? btn.nextElementSibling : null;
        const horizontalFolders = isHorizontalPanelAnchor(btn);
        const menuOnly = isFolderMenuEnabled() || horizontalFolders;
        const hasActive = !horizontalFolders && hasActiveDescendant(item);
        const hasRenaming = Boolean(item._pendingRename || hasRenamingDescendant(item));
        const hasGrace = _renameGraceFolderIds.has(item.id);
        const isDirectlyOpen = Boolean(item.isOpen) && !menuOnly;
        const isMenuTarget = !horizontalFolders && menuTargetFolderIds.has(item.id);
        const isCurrentlyHovered = !horizontalFolders && isFolderHoverEnabled() && Boolean(btn && btn.dataset && btn.dataset.hovered === 'true');
        const shouldBeOpen = isDirectlyOpen || Boolean(isMenuTarget) || isCurrentlyHovered || hasRenaming || hasGrace;
        const isThisFolderMinimizedWithActive = !shouldBeOpen && hasActive;
        const isWrapperCollapsed = !shouldBeOpen && !hasActive;
        // Opening or hovering a folder overrides an ancestor's minimized view,
        // so its bookmarks stay visible and clickable.
        const isHiddenBehindMinimizedAncestor = isParentMinimizedWithActiveDescendant && !hasActive && !shouldBeOpen;

        if (btn) {
          btn.classList.toggle('folder-open', shouldBeOpen);
          if (isHiddenBehindMinimizedAncestor) {
            btn.classList.add('folder-minimized-hidden');
          } else {
            btn.classList.remove('folder-minimized-hidden');
          }
        }

        if (wrapper && wrapper.classList && wrapper.classList.contains('bookmark-children-wrapper')) {
          wrapper.classList.toggle('collapsed', isWrapperCollapsed);
          if (isHiddenBehindMinimizedAncestor) {
            wrapper.classList.add('folder-minimized-hidden');
          } else {
            wrapper.classList.remove('folder-minimized-hidden');
          }
        }

        if (item.children && Array.isArray(item.children)) {
          refreshFolderTreeVisibility(item.children, isThisFolderMinimizedWithActive);
        }
      } else {
        // Bookmark link
        if (btn) {
          const isActive = isBookmarkItemActive(item);
          if (isParentMinimizedWithActiveDescendant && !isActive) {
            btn.classList.add('folder-minimized-hidden');
          } else {
            btn.classList.remove('folder-minimized-hidden');
          }
        }
      }
    }
  }

  refreshFolderTreeVisibility(currentList, false);
}

if (typeof window !== 'undefined') {
  window.updateActiveBookmark = updateActiveBookmark;
  window.addEventListener('blur', () => {
    if (typeof updateActiveBookmark === 'function') {
      updateActiveBookmark();
    }
  });
}

// Initial Load
// renderer.js awaits loadBookmarks() after the first paint. Normal loads read
// the SQLite bookmark tree asynchronously; the localStorage fallback runs only
// once for legacy profiles that do not have a database tree yet.
if (typeof window !== 'undefined' && (typeof process === 'undefined' || !process.env || process.env.NODE_ENV !== 'test')) {
  if (window.naptureAPI && window.naptureAPI.onBrowserDataImported) {
    window.naptureAPI.onBrowserDataImported((data) => {
      if (data && data.importedBookmarks && Array.isArray(data.importedBookmarks)) {
        try {
          applyBookmarksTree(data.importedBookmarks, { persistLocalStorage: true });
          if (window.naptureAPI && window.naptureAPI.saveBookmarksTree) {
            // Save preserved runtime fields without marking bookmarks dirty or
            // scheduling a sync push for data that just arrived from sync.
            window.naptureAPI.saveBookmarksTree(customBookmarks, { fromSync: true });
          }
        } catch (e) {
          console.error('Error in onBrowserDataImported handler:', e);
        }
      }
    });
  }

  if (window.naptureAPI && window.naptureAPI.onResetAllCompleted) {
    window.naptureAPI.onResetAllCompleted(() => {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem('napture-bookmarks');
        }
        customBookmarks = [];
        if (typeof renderCustomBookmarks === 'function') {
          renderCustomBookmarks();
        }
      } catch (e) {
        console.error('Error in onResetAllCompleted in bookmarks.js:', e);
      }
    });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    deduplicateBookmarksTree,
    mergeBookmarksTrees,
    preserveBookmarkState,
    applyBookmarksTree,
    findBookmark,
    findBookmarkByUrl,
    saveBookmarks,
    renderCustomBookmarks,
    openBookmarkFolderMenuItem,
    updateActiveBookmark,
    showTabContextMenu,
    hideContextMenu,
    isBookmarkItemOpen,
    isBookmarkItemActive,
    hasOpenDescendant,
    hasActiveDescendant
  };
}

