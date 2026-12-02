const {
  buildDomainSuggestions,
  buildSuggestionList,
  mergeDomainSuggestions,
  fetchProviderSuggestions,
  buildProviderSuggestUrl,
  parseProviderSuggestions,
  isProviderSuggestionsEnabled,
  isDomainCompletion,
  normalizeQuery
} = require('../../napture/suggestions');

const NOW = Date.parse('2026-12-01T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function historyRow(url, title, visitCount, lastVisited) {
  return { url, title, visit_count: visitCount, last_visited_timestamp: lastVisited };
}

describe('Domain autocomplete ranking', () => {
  it('suggests youtube.com first when the user types "you"', () => {
    const results = buildDomainSuggestions('you', {
      now: NOW,
      history: [
        historyRow('https://youtube.com/', 'YouTube', 12, NOW - HOUR),
        historyRow('https://youtubekids.com/', 'YouTube Kids', 1, NOW - 30 * DAY),
        historyRow('https://en.wikipedia.org/wiki/YouTube', 'YouTube - Wikipedia', 4, NOW - 5 * DAY),
        historyRow('https://example.com/youtube-tips', 'Video tips', 50, NOW - HOUR)
      ]
    });

    expect(results[0].text).toBe('youtube.com');
    expect(results[0].type).toBe('history');
    expect(results[0].visitCount).toBe(12);
    expect(results.map((item) => item.text)).toEqual(['youtube.com', 'youtubekids.com']);
  });

  it('returns only bare domains and drops everything below a path', () => {
    const results = buildDomainSuggestions('hello', {
      now: NOW,
      history: [
        historyRow('https://hello.domain.xyz/deep/path?q=1', 'Hello', 3, NOW - HOUR),
        historyRow('https://hello.domain.xyz/', 'Hello', 2, NOW - 2 * HOUR)
      ]
    });

    expect(results).toHaveLength(1);
    expect(results[0].text).toBe('hello.domain.xyz');
    expect(results[0].visitCount).toBe(5);
    expect(results[0].text).not.toContain('/');
  });

  it('ranks a more frequently visited prefix above an equally close one', () => {
    const results = buildDomainSuggestions('docs', {
      now: NOW,
      history: [
        historyRow('https://docs.example.com/', 'Example docs', 2, NOW - 2 * HOUR),
        historyRow('https://docs.other.com/', 'Other docs', 30, NOW - 2 * HOUR)
      ]
    });

    expect(results.map((item) => item.text)).toEqual(['docs.other.com', 'docs.example.com']);
  });

  it('ranks a more recent prefix above an equally visited one', () => {
    const results = buildDomainSuggestions('news', {
      now: NOW,
      history: [
        historyRow('https://news.old.com/', 'Old news', 5, NOW - 60 * DAY),
        historyRow('https://news.new.com/', 'New news', 5, NOW - HOUR)
      ]
    });

    expect(results[0].text).toBe('news.new.com');
  });

  it('includes matching bookmarks and de-duplicates them against history', () => {
    const bookmarks = [
      { id: 1, url: 'https://yourbrand.com/', title: 'Your Brand', is_folder: 0, date_added: NOW - 10 * DAY },
      { id: 2, url: 'https://not-related.com/', title: 'Something else', is_folder: 0, date_added: NOW - DAY }
    ];

    const bookmarkOnly = buildDomainSuggestions('your', { now: NOW, bookmarks });
    expect(bookmarkOnly).toHaveLength(1);
    expect(bookmarkOnly[0]).toMatchObject({ text: 'yourbrand.com', type: 'bookmark' });

    const overlapping = buildDomainSuggestions('your', {
      now: NOW,
      bookmarks,
      history: [historyRow('https://yourbrand.com/', 'Your Brand', 1, NOW - HOUR)]
    });
    expect(overlapping).toHaveLength(1);
    expect(overlapping[0].type).toBe('history');
  });

  it('never suggests localhost, a path or a non-prefix match', () => {
    const history = [
      historyRow('http://localhost:3000/app', 'Local app', 10, NOW),
      historyRow('https://sub.example.com/', 'Example', 10, NOW),
      historyRow('https://example.com/path', 'Example', 10, NOW)
    ];

    expect(buildDomainSuggestions('local', { now: NOW, history })).toEqual([]);
    expect(buildDomainSuggestions('example', { now: NOW, history }).map((item) => item.text)).toEqual(['example.com']);
    expect(buildDomainSuggestions('xample', { now: NOW, history })).toEqual([]);
  });

  it('returns nothing for a blank query and honours the result limit', () => {
    const history = Array.from({ length: 20 }, (_, index) =>
      historyRow(`https://site${index}.test/`, `Site ${index}`, 1, NOW - index * HOUR)
    );

    expect(buildDomainSuggestions('', { now: NOW, history })).toEqual([]);
    expect(buildDomainSuggestions('   ', { now: NOW, history })).toEqual([]);
    expect(buildDomainSuggestions('site', { now: NOW, history }, 5)).toHaveLength(5);
  });
});

describe('Suggestion helpers', () => {
  it('normalizes typed URLs before matching', () => {
    expect(normalizeQuery('  HTTPS://www.YouTube.com  ')).toBe('youtube.com');
  });

  it('accepts bare domains and rejects anything with a path or scheme', () => {
    expect(isDomainCompletion('domain.xyz')).toBe(true);
    expect(isDomainCompletion('hello.domain.xyz')).toBe(true);
    expect(isDomainCompletion('www.example.com')).toBe(true);
    expect(isDomainCompletion('domain.xyz/path')).toBe(false);
    expect(isDomainCompletion('https://domain.xyz')).toBe(false);
    expect(isDomainCompletion('youtube music')).toBe(false);
    expect(isDomainCompletion('localhost')).toBe(false);
    expect(isDomainCompletion('')).toBe(false);
  });

  it('merges local and provider domains without duplicates or non-domain text', () => {
    const merged = mergeDomainSuggestions(
      [{ text: 'youtube.com' }, { text: 'youtubekids.com' }],
      ['YouTube', 'youtube.com', 'www.youtube-music.com', 'youtube.com/watch', 'youtube kids'],
      'you',
      4
    );

    expect(merged).toEqual(['youtube.com', 'youtubekids.com', 'youtube-music.com']);
  });

  it('builds the visible list from local domains and engine phrases', () => {
    const list = buildSuggestionList(
      [{ text: 'youtube.com' }],
      ['YouTube', 'youtube music', ' youtube.com ', ''],
      5
    );

    expect(list).toEqual(['youtube.com', 'YouTube', 'youtube music']);
  });

  it('keeps engine phrases that cannot complete the typed text inline', () => {
    expect(buildSuggestionList([], ['weather tomorrow'], 5)).toEqual(['weather tomorrow']);
  });

  it('keeps the provider disabled unless the setting is explicitly true', () => {
    expect(isProviderSuggestionsEnabled(true)).toBe(true);
    expect(isProviderSuggestionsEnabled('true')).toBe(true);
    expect(isProviderSuggestionsEnabled(false)).toBe(false);
    expect(isProviderSuggestionsEnabled(undefined)).toBe(false);
  });

  it('returns provider completions from the expected response shape', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(['you', ['youtube.com', 'youtube music', 42]])
    });

    await expect(fetchProviderSuggestions('you', { fetchImpl })).resolves.toEqual([
      'youtube.com',
      'youtube music'
    ]);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining('suggestqueries.google.com'),
      expect.any(Object)
    );
  });

  it('degrades to no provider suggestions on network failure', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('offline'));
    await expect(fetchProviderSuggestions('you', { fetchImpl })).resolves.toEqual([]);
  });

  it('builds the suggestion endpoint for the selected search engine', () => {
    expect(buildProviderSuggestUrl('duckduckgo', 'dog')).toContain('duckduckgo.com/ac');
    expect(buildProviderSuggestUrl('bing', 'dog')).toContain('api.bing.com/qsonhs.aspx');
    expect(buildProviderSuggestUrl('brave', 'dog')).toContain('search.brave.com/api/suggest');
    expect(buildProviderSuggestUrl('ecosia', 'dog')).toContain('api.bing.com/qsonhs.aspx');
    expect(buildProviderSuggestUrl('unknown-engine', 'dog')).toContain('suggestqueries.google.com');
    expect(buildProviderSuggestUrl('duckduckgo', 'dog food')).toContain('dog%20food');
  });

  it('parses OpenSearch, phrase-object and Bing suggestion payloads', () => {
    expect(parseProviderSuggestions(['dog', ['dog', 'dog toys', 7]])).toEqual(['dog', 'dog toys']);
    expect(parseProviderSuggestions([{ phrase: 'dog' }, { phrase: 'dogma' }])).toEqual(['dog', 'dogma']);
    expect(parseProviderSuggestions({
      AS: { Results: [{ Suggests: [{ Txt: 'dog' }, { Txt: 'dog food' }] }] }
    })).toEqual(['dog', 'dog food']);
    expect(parseProviderSuggestions(null)).toEqual([]);
  });

  it('uses the selected engine when fetching provider suggestions', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(['dog', ['dog toys']])
    });

    await expect(fetchProviderSuggestions('dog', { engine: 'duckduckgo', fetchImpl }))
      .resolves.toEqual(['dog toys']);
    expect(fetchImpl.mock.calls[0][0]).toContain('duckduckgo.com/ac');
  });
});
