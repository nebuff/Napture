// Domain autocomplete for the address bar and the new-tab search box.
//
// The browser only fills in bare host names: a visited `https://hello.domain.xyz/
// some/path` suggests `hello.domain.xyz`, never anything below a `/`. Matches are
// prefix-only because inline completion can only append the part the user has
// not typed yet.
//
// Everything here is pure: callers pass in history and bookmark rows from the
// database, so ranking can be shared by the browser process (IPC) and the
// napture:// protocol handler and unit tested without Electron or SQLite.

const MAX_POPULARITY_BOOST = 30;
const BOOKMARK_BOOST = 12;
const BASE_PREFIX_SCORE = 1000;
const MAX_LENGTH_BONUS = 200;

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Lowercase, drop the scheme and a leading `www.` so "https://www.You" matches
// the stored "www.youtube.com" the same way "you" does.
function normalizeQuery(rawQuery) {
  return String(rawQuery == null ? '' : rawQuery)
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/^www\./, '');
}

function getHostname(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '').toLowerCase();
  } catch (e) {
    return '';
  }
}

// A bare host name: at least two labels, no scheme, space, path or port.
function isDomainCompletion(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text || text.length > 253) return false;
  if (/[\s/]/.test(text) || text.includes('://')) return false;
  const labels = text.split('.');
  if (labels.length < 2) return false;
  return labels.every((label) =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
  );
}

function popularityScore(visitCount) {
  const count = Math.max(0, Number(visitCount) || 0);
  if (count <= 0) return 0;
  return Math.min(MAX_POPULARITY_BOOST, Math.log2(1 + count) * 6);
}

function recencyScore(timestamp, now) {
  const visitedAt = Number(timestamp) || 0;
  if (!visitedAt) return 0;
  const days = Math.max(0, (now - visitedAt) / 86400000);
  if (days <= 1) return 24;
  if (days <= 7) return 18;
  if (days <= 30) return 10;
  if (days <= 90) return 4;
  return 0;
}

function domainScore(hostname, query, visitCount, lastVisited, bookmarked, now) {
  // Among prefixes, prefer the host that the typed text covers most completely
  // (youtube.com over youtube-music.com for "you"), then popularity and recency.
  const coverage = query.length / Math.max(query.length, hostname.length);
  return BASE_PREFIX_SCORE
    + Math.round(MAX_LENGTH_BONUS * coverage)
    + popularityScore(visitCount)
    + recencyScore(lastVisited, now)
    + (bookmarked ? BOOKMARK_BOOST : 0);
}

/**
 * Rank domain completions for `rawQuery`. Every returned `text` is a bare host
 * that starts with the query and is safe to append to it inline.
 *
 * @param {string} rawQuery
 * @param {{ history?: object[], bookmarks?: object[], now?: number }} sources
 * @param {number} limit
 * @returns {Array<{ text: string, url: string, title: string, type: string, visitCount: number, lastVisited: number, score: number }>}
 */
function buildDomainSuggestions(rawQuery, sources = {}, limit = 5) {
  const query = normalizeQuery(rawQuery);
  if (!query) return [];

  const now = Number.isFinite(sources.now) ? sources.now : Date.now();
  const history = Array.isArray(sources.history) ? sources.history : [];
  const bookmarks = Array.isArray(sources.bookmarks) ? sources.bookmarks : [];
  const byHost = new Map();

  const collect = (row, bookmarked) => {
    if (!row || !row.url) return;
    const host = getHostname(row.url);
    // Only domains: `localhost`, a path, or a bare IP fragment never qualifies.
    if (!host || !host.includes('.') || !host.startsWith(query)) return;

    const visitCount = Number(row.visit_count) || 0;
    const lastVisited = Number(row.last_visited_timestamp || row.date_added) || 0;
    const existing = byHost.get(host);
    if (existing) {
      existing.visitCount += visitCount;
      existing.lastVisited = Math.max(existing.lastVisited, lastVisited);
      existing.bookmarked = existing.bookmarked || bookmarked;
      // A visited page stays a history entry even when it is also bookmarked.
      if (existing.type === 'bookmark' && !bookmarked) existing.type = 'history';
      existing.score = domainScore(host, query, existing.visitCount, existing.lastVisited, existing.bookmarked, now);
      return;
    }

    byHost.set(host, {
      text: host,
      url: host,
      title: host,
      type: bookmarked ? 'bookmark' : 'history',
      visitCount,
      lastVisited,
      bookmarked,
      score: domainScore(host, query, visitCount, lastVisited, bookmarked, now)
    });
  };

  history.forEach((row) => collect(row, false));
  bookmarks.forEach((row) => {
    if (row && !row.is_folder) collect(row, true);
  });

  return Array.from(byHost.values())
    .sort((a, b) => (b.score - a.score) || (b.lastVisited - a.lastVisited) || a.text.localeCompare(b.text))
    .slice(0, Math.max(1, limit));
}

// Local domains come first; provider completions may fill the remaining slots,
// but only when they are domains that can actually complete the current text.
function mergeDomainSuggestions(localSuggestions, remoteTexts, rawQuery, limit = 5) {
  const query = normalizeQuery(rawQuery);
  const seen = new Set();
  const merged = [];

  const push = (value) => {
    const text = typeof value === 'string' ? value : (value && value.text);
    if (typeof text !== 'string') return;
    const domain = text.trim().replace(/^www\./i, '').toLowerCase();
    if (!isDomainCompletion(domain)) return;
    if (query && !domain.startsWith(query)) return;
    if (seen.has(domain)) return;
    seen.add(domain);
    merged.push(domain);
  };

  (Array.isArray(localSuggestions) ? localSuggestions : []).forEach(push);
  (Array.isArray(remoteTexts) ? remoteTexts : []).forEach(push);
  return merged.slice(0, Math.max(1, limit));
}

// The provider is optional. Domain suggestions from history and bookmarks never
// leave the device, and the browser process only calls this when the user
// enabled search-engine suggestions in Settings.
function isProviderSuggestionsEnabled(value) {
  return value === true || value === 'true';
}

async function fetchProviderSuggestions(query, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 400;
  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
  if (!fetchImpl || !query) return [];

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(
      'https://suggestqueries.google.com/complete/search?client=firefox&q=' + encodeURIComponent(query),
      controller ? { signal: controller.signal } : {}
    );
    if (!res || !res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
    return list.filter((item) => typeof item === 'string');
  } catch (e) {
    return [];
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = {
  buildDomainSuggestions,
  mergeDomainSuggestions,
  fetchProviderSuggestions,
  isProviderSuggestionsEnabled,
  isDomainCompletion,
  normalizeQuery,
  popularityScore,
  recencyScore
};
