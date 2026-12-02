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

// The visible dropdown keeps local domain completions first, then whatever the
// search engine suggested. Search phrases are kept as typed: they are the query
// the engine proposes, not text appended to what the user already wrote, so the
// domain-only filter of mergeDomainSuggestions does not apply here.
function buildSuggestionList(localSuggestions, remoteTexts, limit = 5) {
  const seen = new Set();
  const merged = [];

  const push = (value) => {
    const text = typeof value === 'string' ? value : (value && value.text);
    if (typeof text !== 'string') return;
    const suggestion = text.trim();
    if (!suggestion) return;
    const key = suggestion.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(suggestion);
  };

  (Array.isArray(localSuggestions) ? localSuggestions : []).forEach(push);
  (Array.isArray(remoteTexts) ? remoteTexts : []).forEach(push);
  return merged.slice(0, Math.max(1, limit));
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

// Search-engine suggestions come from the engine the user picked in Settings.
// Google, DuckDuckGo and Brave answer with OpenSearch JSON, Bing answers with
// its own AS payload, and Ecosia is backed by Bing's index.
const PROVIDER_SUGGEST_URLS = {
  google: 'https://suggestqueries.google.com/complete/search?client=firefox&q=',
  duckduckgo: 'https://duckduckgo.com/ac/?type=list&q=',
  bing: 'https://api.bing.com/qsonhs.aspx?type=cb&q=',
  brave: 'https://search.brave.com/api/suggest?source=web&q=',
  ecosia: 'https://api.bing.com/qsonhs.aspx?type=cb&q='
};

function buildProviderSuggestUrl(engine, query) {
  const key = String(engine || '').toLowerCase();
  const base = PROVIDER_SUGGEST_URLS[key] || PROVIDER_SUGGEST_URLS.google;
  return base + encodeURIComponent(String(query || ''));
}

// OpenSearch engines return [query, [texts]]. Bing nests the texts under
// AS.Results[].Suggests[].Txt. Anything else is ignored rather than guessed at.
function parseProviderSuggestions(data) {
  if (!data) return [];
  const texts = [];
  const push = (value) => {
    if (typeof value === 'string' && value.trim()) texts.push(value.trim());
  };

  if (Array.isArray(data)) {
    const list = Array.isArray(data[1]) ? data[1] : data;
    list.forEach((item) => {
      if (typeof item === 'string') push(item);
      else if (item && typeof item.phrase === 'string') push(item.phrase);
    });
    return texts;
  }

  const results = data.AS && Array.isArray(data.AS.Results) ? data.AS.Results : [];
  results.forEach((result) => {
    (Array.isArray(result && result.Suggests) ? result.Suggests : []).forEach((item) => {
      if (item) push(item.Txt);
    });
  });
  return texts;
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
    const res = await fetchImpl(buildProviderSuggestUrl(options.engine, query), controller ? { signal: controller.signal } : {});
    if (!res || !res.ok) return [];
    return parseProviderSuggestions(await res.json());
  } catch (e) {
    return [];
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = {
  buildDomainSuggestions,
  buildSuggestionList,
  mergeDomainSuggestions,
  fetchProviderSuggestions,
  buildProviderSuggestUrl,
  parseProviderSuggestions,
  isProviderSuggestionsEnabled,
  isDomainCompletion,
  normalizeQuery,
  popularityScore,
  recencyScore
};
