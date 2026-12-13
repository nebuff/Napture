let mockSettings = {};
let mockRows = [];
let mockIsPackaged = false;
jest.mock('better-sqlite3', () => function() {
  return {
    exec: jest.fn(),
    prepare: () => ({
      get: (key) => (key && Object.prototype.hasOwnProperty.call(mockSettings, key))
        ? { value: JSON.stringify(mockSettings[key]) }
        : undefined,
      all: () => mockRows,
      run: jest.fn()
    })
  };
}, { virtual: true });
jest.mock('electron', () => ({
  app: {
    getPath: jest.fn(() => require('os').tmpdir()),
    get isPackaged() { return mockIsPackaged; }
  },
  protocol: { registerStringProtocol: jest.fn() }
}));
const { getRouteFromUrl, handleCustomProtocolRequest } = require('../../napture/protocol-handler');

describe('Protocol Handler Security and Asset Routing', () => {
  it('should identify valid internal routes', () => {
    expect(getRouteFromUrl('napture://welcome')).toBe('welcome');
    expect(getRouteFromUrl('napture://downloads')).toBe('downloads');
    expect(getRouteFromUrl('napture://download')).toBe('downloads');
    expect(getRouteFromUrl('napture://settings')).toBe('settings');
    expect(getRouteFromUrl('napture://history')).toBe('history');
    expect(getRouteFromUrl('napture://keyboard')).toBe('keyboard');
    expect(getRouteFromUrl('napture://update-force')).toBe('update-force');
    expect(getRouteFromUrl('napture://force-update')).toBe('update-force');
    expect(getRouteFromUrl('napture://logo')).toBe('logo');
    expect(getRouteFromUrl('napture://assets/index.html')).toBe('assets');
    expect(getRouteFromUrl('napture://error')).toBe('error');
    expect(getRouteFromUrl('napture://error/network')).toBe('error');
    // Static files put their route in the host, not the path.
    expect(getRouteFromUrl('napture://pages/shared-ui.js')).toBe('pages');
    expect(getRouteFromUrl('napture://fonts/Outfit.woff2')).toBe('fonts');
    expect(getRouteFromUrl('napture://locale?lang=en-US')).toBe('locale');
  });

  it('should render force update page for update-force route', async () => {
    const req = {
      url: 'napture://update-force',
      method: 'GET',
      headers: new Headers()
    };
    const response = await handleCustomProtocolRequest(req);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('Napture Force Update');
    expect(html).toContain('Napture is up to date');
    expect(html).toContain('<script src="napture://pages/force-update-page.js"></script>');
    expect(html).toContain('id="page-data"');
  });

  it('should render web error page for error route', async () => {
    const req = {
      url: 'napture://error/network?url=https%3A%2F%2Fexample.com&code=-105&desc=ERR_NAME_NOT_RESOLVED',
      method: 'GET',
      headers: new Headers()
    };
    const response = await handleCustomProtocolRequest(req);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('Could not resolve server');
    expect(html).toContain('example.com');
    expect(html).toContain('ERR_NAME_NOT_RESOLVED');
  });

  it('should block path traversal attempts in assets route', async () => {
    const maliciousRequest = {
      url: 'napture://assets/../../../../Windows/win.ini',
      method: 'GET',
      headers: new Headers()
    };
    const response = await handleCustomProtocolRequest(maliciousRequest);
    expect(response.status).toBe(403);
    const text = await response.text();
    expect(text).toContain('Path Traversal Prohibited');
  });

  it('should block path traversal with encoded dots', async () => {
    const maliciousRequest = {
      url: 'napture://assets/%2e%2e%2f%2e%2e%2fpackage.json',
      method: 'GET',
      headers: new Headers()
    };
    const response = await handleCustomProtocolRequest(maliciousRequest);
    expect(response.status).toBe(403);
  });

  it('should return 404 for non-existent assets within sandbox', async () => {
    const req = {
      url: 'napture://assets/nonexistent-file-12345.js',
      method: 'GET',
      headers: new Headers()
    };
    const response = await handleCustomProtocolRequest(req);
    expect(response.status).toBe(404);
  });

  it('should fall back to the welcome page for malformed or unknown internal URLs', () => {
    expect(getRouteFromUrl('not a url')).toBe('welcome');
    expect(getRouteFromUrl('napture://')).toBe('welcome');
    expect(getRouteFromUrl('napture://unknown-page')).toBe('welcome');
  });

  it('should serve every internal page route as HTML', async () => {
    const routes = [
      ['napture://settings', '<title>Settings</title>'],
      ['napture://history', '<title>Browsing History</title>'],
      ['napture://downloads', '<title>Downloads - Napture</title>'],
      ['napture://about', '<title>About Napture</title>'],
      ['napture://keyboard', '<title>Keyboard Shortcuts</title>'],
      ['napture://welcome', '<title>New Tab</title>']
    ];

    for (const [url, marker] of routes) {
      const response = await handleCustomProtocolRequest({ url, method: 'GET', headers: new Headers() });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(await response.text()).toContain(marker);
    }
  });

  it('serves About on the system-page canvas with the shared page script', async () => {
    const response = await handleCustomProtocolRequest({
      url: 'napture://about',
      method: 'GET',
      headers: new Headers()
    });
    const html = await response.text();

    expect(html).toContain('data-nb-surface="page"');
    expect(html).toContain('napture://pages/about-page.js');
    // The page script carries the tint and material setup; an inline script or
    // handler would be blocked by the page's own CSP.
    expect(html).toContain('napture://pages/shared-ui.js');
    expect(html).not.toContain('onclick=');
  });

  it('serves internal page scripts as JavaScript instead of the welcome page', async () => {
    const response = await handleCustomProtocolRequest({
      url: 'napture://pages/shared-ui.js',
      method: 'GET',
      headers: new Headers()
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/javascript');
    const body = await response.text();
    expect(body).toContain('nb-alpha-safe-blur');
    expect(body).not.toContain('<!DOCTYPE html>');
  });

  describe('in-tab settings page Developer category', () => {
    afterEach(() => {
      mockIsPackaged = false;
    });

    it('renders the Developer category for unpackaged builds', async () => {
      mockIsPackaged = false;
      const response = await handleCustomProtocolRequest({
        url: 'napture://settings',
        method: 'GET',
        headers: new Headers()
      });
      const html = await response.text();
      expect(html).toContain('data-target="dev"');
      expect(html).toContain('id="sec-dev"');
      expect(html).toContain('napture://pages/settings-page.js');
    });

    it('omits the Developer category from packaged builds', async () => {
      mockIsPackaged = true;
      const response = await handleCustomProtocolRequest({
        url: 'napture://settings',
        method: 'GET',
        headers: new Headers()
      });
      const html = await response.text();
      expect(html).not.toContain('data-target="dev"');
      expect(html).not.toContain('id="sec-dev"');
      expect(html).not.toContain('window.naptureAPI.devGetState');
    });
  });

  it('should serve renderer assets with correct MIME types and nosniff', async () => {
    const html = await handleCustomProtocolRequest({
      url: 'napture://assets/index.html',
      method: 'GET',
      headers: new Headers()
    });
    expect(html.status).toBe(200);
    expect(html.headers.get('content-type')).toBe('text/html');
    expect(html.headers.get('x-content-type-options')).toBe('nosniff');

    const script = await handleCustomProtocolRequest({
      url: 'napture://assets/snippets-core.js',
      method: 'GET',
      headers: new Headers()
    });
    expect(script.status).toBe(200);
    expect(script.headers.get('content-type')).toBe('application/javascript');
  });

  it('should serve the bundled logo as a PNG image', async () => {
    const response = await handleCustomProtocolRequest({
      url: 'napture://logo',
      method: 'GET',
      headers: new Headers()
    });

    expect(response.headers.get('content-type')).toBe('image/png');
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  });

  it('should return an empty suggestion list for a blank query without network access', async () => {
    const response = await handleCustomProtocolRequest({
      url: 'napture://suggest?q=',
      method: 'GET',
      headers: new Headers()
    });

    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual(['', []]);
  });

  it('should complete domains from history when inline autocomplete is enabled', async () => {
    mockRows = [{ url: 'https://youtube.com/', title: 'YouTube', visit_count: 10, last_visited_timestamp: Date.now() }];
    mockSettings.addressSuggestions = false;
    try {
      const response = await handleCustomProtocolRequest({
        url: 'napture://suggest?q=you',
        method: 'GET',
        headers: new Headers()
      });

      expect(await response.json()).toEqual(['you', ['youtube.com']]);
    } finally {
      mockRows = [];
      delete mockSettings.addressSuggestions;
    }
  });

  it('should serve no domain completions when inline autocomplete is disabled', async () => {
    mockRows = [{ url: 'https://youtube.com/', title: 'YouTube', visit_count: 10, last_visited_timestamp: Date.now() }];
    mockSettings.inlineAutocomplete = false;
    mockSettings.addressSuggestions = false;
    try {
      const response = await handleCustomProtocolRequest({
        url: 'napture://suggest?q=you',
        method: 'GET',
        headers: new Headers()
      });

      expect(await response.json()).toEqual(['you', []]);
    } finally {
      mockRows = [];
      delete mockSettings.inlineAutocomplete;
      delete mockSettings.addressSuggestions;
    }
  });

  it('should return provider search phrases in the suggestion list when enabled', async () => {
    mockSettings.addressSuggestions = true;
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(['you', ['youtube', 'youtube music', 'youtube.com']])
    });
    try {
      const response = await handleCustomProtocolRequest({
        url: 'napture://suggest?q=you',
        method: 'GET',
        headers: new Headers()
      });

      expect(await response.json()).toEqual(['you', ['youtube', 'youtube music', 'youtube.com']]);
    } finally {
      fetchSpy.mockRestore();
      delete mockSettings.addressSuggestions;
    }
  });

  it('should ask the provider by default, matching the settings toggle', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(['dog', ['dog toys']])
    });
    try {
      const response = await handleCustomProtocolRequest({
        url: 'napture://suggest?q=dog',
        method: 'GET',
        headers: new Headers()
      });

      expect(await response.json()).toEqual(['dog', ['dog toys']]);
      expect(fetchSpy).toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('should use the selected search engine for provider suggestions', async () => {
    mockSettings.addressSuggestions = true;
    mockSettings.searchEngine = 'duckduckgo';
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(['dog', ['dog toys', 'dogma']])
    });
    try {
      const response = await handleCustomProtocolRequest({
        url: 'napture://suggest?q=dog',
        method: 'GET',
        headers: new Headers()
      });

      expect(await response.json()).toEqual(['dog', ['dog toys', 'dogma']]);
      expect(fetchSpy.mock.calls[0][0]).toContain('duckduckgo.com/ac');
    } finally {
      fetchSpy.mockRestore();
      delete mockSettings.addressSuggestions;
      delete mockSettings.searchEngine;
    }
  });

  it('should serve local-only suggestions when search-engine suggestions are disabled', async () => {
    mockSettings.addressSuggestions = false;
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(() => Promise.reject(new Error('network disabled')));
    try {
      const response = await handleCustomProtocolRequest({
        url: 'napture://suggest?q=you',
        method: 'GET',
        headers: new Headers()
      });

      expect(response.headers.get('content-type')).toBe('application/json');
      expect(await response.json()).toEqual(['you', []]);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      delete mockSettings.addressSuggestions;
    }
  });

  it('refuses to hand history suggestions to a cross-origin web page', async () => {
    mockRows = [{ url: 'https://youtube.com/', title: 'YouTube', visit_count: 10, last_visited_timestamp: Date.now() }];
    mockSettings.addressSuggestions = false;
    try {
      const response = await handleCustomProtocolRequest({
        url: 'napture://suggest?q=you',
        method: 'GET',
        headers: new Headers({ Origin: 'https://evil.example' })
      });

      expect(response.headers.get('access-control-allow-origin')).toBeNull();
      expect(response.headers.get('vary')).toContain('Origin');
    } finally {
      mockRows = [];
      delete mockSettings.addressSuggestions;
    }
  });

  it('grants the suggestion response to internal pages that ask for it', async () => {
    const response = await handleCustomProtocolRequest({
      url: 'napture://suggest?q=',
      method: 'GET',
      headers: new Headers({ Origin: 'napture://welcome' })
    });

    expect(response.headers.get('access-control-allow-origin')).toBe('napture://welcome');
  });
});
