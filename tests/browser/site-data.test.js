const siteData = require('../../napture/site-data');

describe('Per-site data helpers', () => {
  it('normalizes hostnames and origins from URLs and bare hosts', () => {
    expect(siteData.normalizeHost('https://Example.com:8443/path?q=1')).toBe('example.com');
    expect(siteData.normalizeHost('example.com')).toBe('example.com');
    expect(siteData.normalizeHost('.example.com')).toBe('example.com');
    expect(siteData.normalizeOrigin('example.com')).toBe('https://example.com');
    expect(siteData.normalizeOrigin('http://example.com:8080/a')).toBe('http://example.com:8080');
    expect(siteData.normalizeHost('napture://settings')).toBe('');
    expect(siteData.normalizeOrigin('about:blank')).toBe('');
  });

  it('ignores non-http origins in history', () => {
    expect(siteData.hostFromUrl('napture://history')).toBe('');
    expect(siteData.hostFromUrl('not a url')).toBe('');
    expect(siteData.hostFromUrl('https://news.example.com/story')).toBe('news.example.com');
  });

  it('maps permission requests to user-facing names', () => {
    expect(siteData.permissionNamesForRequest('geolocation')).toEqual(['location']);
    expect(siteData.permissionNamesForRequest('notifications')).toEqual(['notifications']);
    expect(siteData.permissionNamesForRequest('clipboard-read')).toEqual(['clipboard']);
    expect(siteData.permissionNamesForRequest('media', { mediaTypes: ['audio'] })).toEqual(['microphone']);
    expect(siteData.permissionNamesForRequest('media', { mediaTypes: ['video'] })).toEqual(['camera']);
    expect(siteData.permissionNamesForRequest('media', {})).toEqual(['camera', 'microphone']);
    expect(siteData.permissionNamesForRequest('fullscreen')).toEqual([]);
  });

  it('matches cookies set on a parent domain', () => {
    expect(siteData.cookieMatchesHost('.example.com', 'example.com')).toBe(true);
    expect(siteData.cookieMatchesHost('.example.com', 'www.example.com')).toBe(true);
    expect(siteData.cookieMatchesHost('', 'example.com')).toBe(false);
    expect(siteData.cookieMatchesHost('.other.com', 'example.com')).toBe(false);
  });

  it('builds the origin list for both schemes plus recorded history origins', () => {
    expect(siteData.originsForHost('example.com', ['http://example.com:3000/x']))
      .toEqual(['http://example.com', 'https://example.com', 'http://example.com:3000']);
    expect(siteData.originsForHost('', [])).toEqual([]);
  });

  it('aggregates history, cookies and permissions by host and sorts by recent use', () => {
    const sites = siteData.buildSiteSummaries({
      historyRows: [
        { id: 1, url: 'https://example.com/a', last_visited_timestamp: 1000 },
        { id: 2, url: 'https://example.com/b', last_visited_timestamp: 3000 },
        { id: 3, url: 'http://old.test/', last_visited_timestamp: 500 }
      ],
      cookieHosts: [
        { host: 'example.com', count: 2 },
        { host: 'cookies-only.test', count: 1 }
      ],
      permissions: {
        'https://example.com': {
          camera: { decision: 'allow', updatedAt: 2000 },
          clipboard: { decision: 'allow', updatedAt: 4000 },
          ignored: { decision: 'allow', updatedAt: 4000 }
        },
        'http://example.com': {
          camera: { decision: 'block', updatedAt: 3500 }
        }
      }
    });

    expect(sites.map((site) => site.host)).toEqual([
      'example.com',
      'old.test',
      'cookies-only.test'
    ]);

    const example = sites[0];
    expect(example.historyCount).toBe(2);
    expect(example.cookieCount).toBe(2);
    expect(example.lastUsed).toBe(4000);
    expect(example.historyLastVisit).toBe(3000);
    expect(example.origins).toEqual(['http://example.com', 'https://example.com']);
    expect(example.permissions.map((permission) => permission.name)).toEqual(['camera', 'clipboard']);
    expect(example.permissions[0]).toMatchObject({ decision: 'block', updatedAt: 3500 });
  });

  it('omits hosts with no data and handles empty input', () => {
    expect(siteData.buildSiteSummaries()).toEqual([]);
    expect(siteData.buildSiteSummaries({ historyRows: [], cookieHosts: [{ host: 'empty.test', count: 0 }] })).toEqual([]);
  });

  it('removes only the requested host from the permission store', () => {
    const store = {
      'https://example.com': { camera: { decision: 'allow', updatedAt: 1 } },
      'https://www.example.com': { location: { decision: 'allow', updatedAt: 2 } },
      'https://other.test': { microphone: { decision: 'allow', updatedAt: 3 } }
    };
    const result = siteData.removePermissionsForHost(store, 'example.com');

    expect(result.removed).toEqual(['https://example.com']);
    expect(result.permissions).toEqual({
      'https://www.example.com': { location: { decision: 'allow', updatedAt: 2 } },
      'https://other.test': { microphone: { decision: 'allow', updatedAt: 3 } }
    });
  });
});
