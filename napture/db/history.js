const Database = require('better-sqlite3');
const path = require('path');
const { app } = require('electron');
const fs = require('fs');
const os = require('os');

let db = null;
let historyChangeListener = null;

// SQLite compiles a statement on every prepare() call. The history and settings
// tables sit on the hottest paths in the browser (every page load, every
// network request, every autocomplete keystroke), so keep one compiled
// statement per SQL string instead of re-parsing it each time. The cache is
// dropped whenever the handle behind those statements is replaced.
const statementCache = new Map();

// Bumped on every change to the settings table. Callers that read a setting on
// a per-request or per-keystroke path can memoize against this cheap counter
// and know instantly whether their copy is still current.
let settingsVersion = 0;

function setHistoryChangeListener(fn) {
  historyChangeListener = fn;
}

function prepareCached(sql) {
  let statement = statementCache.get(sql);
  if (!statement) {
    statement = db.prepare(sql);
    statementCache.set(sql, statement);
  }
  return statement;
}

function resetDbCaches() {
  statementCache.clear();
  settingsVersion += 1;
}

function getSettingsVersion() {
  return settingsVersion;
}

function initDB() {
  recentVisits.clear();
  resetDbCaches();
  if (db) {
    try { db.close(); } catch (e) {}
  }
  const userDataPath = (app && typeof app.getPath === 'function') ? app.getPath('userData') : path.join(os.tmpdir(), 'napture-dev');
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true });
  }
  const dbPath = path.join(userDataPath, 'history.db');
  db = new Database(dbPath);

  db.exec(`
    CREATE TABLE IF NOT EXISTS history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL UNIQUE,
      title TEXT,
      favicon_url TEXT,
      visit_count INTEGER DEFAULT 1,
      last_visited_timestamp INTEGER
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT,
      title TEXT NOT NULL,
      date_added INTEGER,
      parent_id INTEGER DEFAULT 0,
      is_folder INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tabId INTEGER,
      url TEXT,
      title TEXT,
      isPinned INTEGER DEFAULT 0,
      containerId TEXT,
      last_active INTEGER
    );
    -- Bolt: Add index on last_visited_timestamp to prevent O(N) full table scans
    -- during searchHistory() fetching. Significantly speeds up initial load of history panel.
    CREATE INDEX IF NOT EXISTS idx_history_last_visited ON history(last_visited_timestamp DESC);
  `);

  // Upgrade profiles created before container tabs. `CREATE TABLE IF NOT EXISTS`
  // leaves existing tables alone, so add the column explicitly when missing.
  try {
    let columns = null;
    if (typeof db.pragma === 'function') {
      columns = db.pragma('table_info(sessions)');
    } else if (typeof db.prepare === 'function') {
      columns = db.prepare('PRAGMA table_info(sessions)').all();
    }
    if (Array.isArray(columns) && columns.length > 0 && !columns.some((column) => column.name === 'containerId')) {
      db.exec('ALTER TABLE sessions ADD COLUMN containerId TEXT;');
    }
  } catch (e) {
    console.error('Error migrating sessions table for containers:', e);
  }
}

// Keep track of recent visits to avoid duplicate visit_count increments on title/favicon updates
let recentVisits = new Map();

function addHistory(url, title, faviconUrl, forcedTimestamp = null) {
  if (!db) initDB();
  if (url === 'about:blank' || url.startsWith('napture://') || url.startsWith('ne://')) return;

  const now = forcedTimestamp || Date.now();

  // Throttle visit_count increment to once per 10 seconds per URL
  const lastVisitTime = recentVisits.get(url) || 0;
  let shouldIncrement = 0;
  if (now - lastVisitTime > 10000) {
    shouldIncrement = 1;
    recentVisits.set(url, now);
  }

  // Cleanup old recentVisits entries occasionally
  if (recentVisits.size > 100) {
    for (const [key, time] of recentVisits.entries()) {
      if (now - time > 60000) recentVisits.delete(key);
    }
  }

  const stmt = prepareCached(`
    INSERT INTO history (url, title, favicon_url, visit_count, last_visited_timestamp)
    VALUES (?, ?, ?, 1, ?)
    ON CONFLICT(url) DO UPDATE SET
      title = COALESCE(NULLIF(excluded.title, ''), history.title),
      favicon_url = COALESCE(NULLIF(excluded.favicon_url, ''), history.favicon_url),
      visit_count = history.visit_count + ?,
      last_visited_timestamp = CASE WHEN history.last_visited_timestamp > excluded.last_visited_timestamp THEN history.last_visited_timestamp ELSE excluded.last_visited_timestamp END
  `);
  stmt.run(url, title || '', faviconUrl || '', now, shouldIncrement);
  if (historyChangeListener && (shouldIncrement || forcedTimestamp)) {
    historyChangeListener();
  }
}

// SQLite LIKE treats % and _ as wildcards, so a literal search for "100%" or
// "my_site" would otherwise match far more rows than the user asked for ("_"
// alone matches every non-empty URL). Escape the pattern before wrapping it.
function escapeLikePattern(value) {
  return String(value).replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function searchHistory(query, limit = 50) {
  if (!db) initDB();

  if (query) {
    const stmt = prepareCached(`
      SELECT * FROM history
      WHERE url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\'
      ORDER BY last_visited_timestamp DESC
      LIMIT ?
    `);
    const likeQuery = `%${escapeLikePattern(query)}%`;
    return stmt.all(likeQuery, likeQuery, limit);
  } else {
    const stmt = prepareCached(`
      SELECT * FROM history
      ORDER BY last_visited_timestamp DESC
      LIMIT ?
    `);
    return stmt.all(limit);
  }
}

function closeDB() {
  resetDbCaches();
  if (db) {
    try { db.close(); } catch (e) {}
    db = null;
  }
  recentVisits.clear();
}

function getSetting(key, defaultValue = null) {
  if (!db) initDB();
  try {
    const stmt = prepareCached('SELECT value FROM settings WHERE key = ?');
    const row = stmt.get(key);
    if (row && row.value !== undefined) {
      try { return JSON.parse(row.value); } catch (e) { return row.value; }
    }
  } catch (e) {
    console.error('Error reading setting:', key, e);
  }
  return defaultValue;
}

function setSetting(key, value) {
  if (!db) initDB();
  try {
    const serialized = JSON.stringify(value);
    const stmt = prepareCached(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);
    stmt.run(key, serialized);
    settingsVersion += 1;
    return true;
  } catch (e) {
    console.error('Error saving setting:', key, e);
    return false;
  }
}

function getAllSettings() {
  if (!db) initDB();
  const settings = {};
  try {
    const stmt = prepareCached('SELECT key, value FROM settings');
    const rows = stmt.all();
    for (const row of rows) {
      try { settings[row.key] = JSON.parse(row.value); } catch (e) { settings[row.key] = row.value; }
    }
  } catch (e) {
    console.error('Error retrieving all settings:', e);
  }
  return settings;
}

function saveAllSettings(newSettings) {
  if (!db) initDB();
  if (!newSettings || typeof newSettings !== 'object') return false;
  try {
    const insert = prepareCached(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);
    const transaction = db.transaction((obj) => {
      for (const [k, v] of Object.entries(obj)) {
        insert.run(k, JSON.stringify(v));
      }
    });
    transaction(newSettings);
    settingsVersion += 1;
    return true;
  } catch (e) {
    console.error('Error saving all settings in transaction:', e);
    return false;
  }
}

function getAllHistory() {
  if (!db) initDB();
  try {
    return prepareCached('SELECT * FROM history ORDER BY last_visited_timestamp DESC').all();
  } catch (e) {
    console.error('Error getting all history:', e);
    return [];
  }
}

function clearAllHistory() {
  if (!db) initDB();
  try {
    db.exec('DELETE FROM history;');
    if (historyChangeListener) historyChangeListener();
    return true;
  } catch (e) {
    console.error('Error clearing history:', e);
    return false;
  }
}

function deleteHistoryItem(id) {
  if (!db) initDB();
  try {
    const stmt = prepareCached('DELETE FROM history WHERE id = ?');
    stmt.run(id);
    if (historyChangeListener) historyChangeListener();
    return true;
  } catch (e) {
    console.error('Error deleting history item:', e);
    return false;
  }
}

function deleteHistoryItems(ids) {
  if (!db) initDB();
  if (!Array.isArray(ids) || ids.length === 0) return false;
  try {
    const stmt = prepareCached('DELETE FROM history WHERE id = ?');
    const transaction = db.transaction((idList) => {
      for (const id of idList) {
        stmt.run(id);
      }
    });
    transaction(ids);
    if (historyChangeListener) historyChangeListener();
    return true;
  } catch (e) {
    console.error('Error deleting history items:', e);
    return false;
  }
}

function resetAllSettings(defaultSettings = {}) {
  if (!db) initDB();
  try {
    db.exec('DELETE FROM settings;');
    settingsVersion += 1;
    if (Object.keys(defaultSettings).length > 0) {
      saveAllSettings(defaultSettings);
    }
    return true;
  } catch (e) {
    console.error('Error resetting settings:', e);
    return false;
  }
}

function clearAllBookmarks() {
  if (!db) initDB();
  try {
    db.exec('DELETE FROM bookmarks;');
    return true;
  } catch (e) {
    console.error('Error clearing bookmarks:', e);
    return false;
  }
}

function clearAllSessions() {
  if (!db) initDB();
  try {
    db.exec('DELETE FROM sessions;');
    return true;
  } catch (e) {
    console.error('Error clearing sessions:', e);
    return false;
  }
}

function resetAllData(defaultSettings = {}) {
  if (!db) initDB();
  try {
    const transaction = db.transaction(() => {
      db.exec('DELETE FROM history;');
      db.exec('DELETE FROM bookmarks;');
      db.exec('DELETE FROM sessions;');
      db.exec('DELETE FROM settings;');
      if (Object.keys(defaultSettings).length > 0) {
        const insert = prepareCached('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
        for (const [key, value] of Object.entries(defaultSettings)) {
          const valStr = typeof value === 'object' ? JSON.stringify(value) : String(value);
          insert.run(key, valStr);
        }
      }
    });
    transaction();
    settingsVersion += 1;
    try {
      db.exec('VACUUM;');
    } catch (ve) {}
    return true;
  } catch (e) {
    console.error('Error in resetAllData:', e);
    return false;
  }
}

// --- Bookmarks API ---

function addBookmark(title, url, parentId = 0, isFolder = 0) {
  if (!db) initDB();
  try {
    const stmt = prepareCached('INSERT INTO bookmarks (title, url, date_added, parent_id, is_folder) VALUES (?, ?, ?, ?, ?)');
    const info = stmt.run(title, url || '', Date.now(), parentId, isFolder);
    return info.lastInsertRowid;
  } catch (e) {
    console.error('Error adding bookmark:', e);
    return null;
  }
}

function removeBookmark(id) {
  if (!db) initDB();
  try {
    // Delete bookmark and its children if it's a folder (basic recursion or flat delete by parent_id)
    const stmt = prepareCached('DELETE FROM bookmarks WHERE id = ? OR parent_id = ?');
    stmt.run(id, id);
    return true;
  } catch (e) {
    console.error('Error removing bookmark:', e);
    return false;
  }
}

function getBookmarks() {
  if (!db) initDB();
  try {
    const stmt = prepareCached('SELECT * FROM bookmarks ORDER BY date_added ASC');
    return stmt.all();
  } catch (e) {
    console.error('Error getting bookmarks:', e);
    return [];
  }
}

function addBookmarksBatch(nodes, parentId = 0) {
  if (!db) initDB();
  if (!Array.isArray(nodes) || nodes.length === 0) return 0;

  let insertedCount = 0;
  const insertStmt = prepareCached('INSERT INTO bookmarks (title, url, date_added, parent_id, is_folder) VALUES (?, ?, ?, ?, ?)');

  const processBatch = db.transaction((items, pId) => {
    for (const item of items) {
      if (item.type === 'link' || (!item.children && item.url)) {
        insertStmt.run(item.title || 'Bookmark', item.url || '', item.dateAdded || Date.now(), pId, 0);
        insertedCount++;
      } else if (item.type === 'folder' || item.children) {
        const folderInfo = insertStmt.run(item.title || 'Folder', '', item.dateAdded || Date.now(), pId, 1);
        const folderDbId = folderInfo.lastInsertRowid;
        if (Array.isArray(item.children) && item.children.length > 0) {
          processBatch(item.children, folderDbId);
        }
      }
    }
  });

  try {
    processBatch(nodes, parentId);
  } catch (e) {
    console.error('Error in addBookmarksBatch:', e);
  }
  return insertedCount;
}

// --- Sessions API ---

function saveSession(tabs) {
  if (!db) initDB();
  try {
    const insert = prepareCached('INSERT INTO sessions (tabId, url, title, isPinned, containerId, last_active) VALUES (?, ?, ?, ?, ?, ?)');
    const transaction = db.transaction((tabList) => {
      db.exec('DELETE FROM sessions'); // clear old session
      for (const t of tabList) {
        const containerId = t.containerId && t.containerId !== 'none' ? String(t.containerId) : null;
        insert.run(t.id, t.url, t.title, t.isPinned ? 1 : 0, containerId, Date.now());
      }
    });
    transaction(tabs);
    return true;
  } catch (e) {
    console.error('Error saving session:', e);
    return false;
  }
}

function loadSession() {
  if (!db) initDB();
  try {
    const stmt = prepareCached('SELECT * FROM sessions ORDER BY id ASC');
    return stmt.all();
  } catch (e) {
    console.error('Error loading session:', e);
    return [];
  }
}

function optimizeDatabase() {
  if (!db) initDB();
  try {
    db.exec('VACUUM;');
    return true;
  } catch (e) {
    console.error('Error optimizing database:', e);
    return false;
  }
}

module.exports = {
  initDB,
  closeDB,
  addHistory,
  searchHistory,
  getAllHistory,
  getSetting,
  setSetting,
  getAllSettings,
  saveAllSettings,
  clearAllHistory,
  deleteHistoryItem,
  deleteHistoryItems,
  resetAllSettings,
  resetAllData,
  clearAllBookmarks,
  clearAllSessions,
  optimizeDatabase,
  addBookmark,
  addBookmarksBatch,
  removeBookmark,
  getBookmarks,
  saveSession,
  loadSession,
  setHistoryChangeListener,
  getSettingsVersion,
  runInTransaction: (cb) => {
    if (!db) initDB();
    return db.transaction(cb)();
  }
};
