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
    expect(siteData.normalizePermissionOrigin('https://example.com')).toBe('https://example.com');
    expect(siteData.normalizePermissionOrigin('http://example.com:8080/a')).toBe('http://example.com:8080');
    expect(siteData.normalizePermissionOrigin('example.com')).toBe('');
    expect(siteData.normalizePermissionOrigin('https://example.com/path')).toBe('https://example.com');
    const extensionId = 'a'.repeat(32);
    expect(siteData.normalizeHost('chrome-extension://' + extensionId + '/page.html')).toBe(extensionId);
    expect(siteData.normalizeOrigin('chrome-extension://' + extensionId + '/page.html')).toBe('chrome-extension://' + extensionId);
    expect(siteData.normalizePermissionOrigin('chrome-extension://' + extensionId + '/page.html')).toBe('chrome-extension://' + extensionId);
    expect(siteData.normalizePermissionOrigin('chrome-extension://short')).toBe('');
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
    expect(siteData.permissionNamesForRequest('bluetooth')).toEqual(['bluetooth']);
    expect(siteData.permissionNamesForRequest('mediaKeySystem')).toEqual(['encrypted-media']);
    expect(siteData.permissionNamesForRequest('nfc')).toEqual(['nfc']);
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

  it('removes a single permission from a site without touching the rest', () => {
    const store = {
      'https://example.com': {
        camera: { decision: 'allow', updatedAt: 1 },
        notifications: { decision: 'block', updatedAt: 2 }
      },
      'work::https://example.com': {
        camera: { decision: 'allow', updatedAt: 3 }
      },
      'https://other.test': {
        camera: { decision: 'allow', updatedAt: 4 }
      }
    };

    const result = siteData.removePermissionForHost(store, 'example.com', 'camera', 'none');

    expect(result.removed).toBe(true);
    expect(result.permissions['https://example.com']).toEqual({
      notifications: { decision: 'block', updatedAt: 2 }
    });
    // Other containers and sites keep their permission records.
    expect(result.permissions['work::https://example.com']).toEqual({
      camera: { decision: 'allow', updatedAt: 3 }
    });
    expect(result.permissions['https://other.test']).toEqual({
      camera: { decision: 'allow', updatedAt: 4 }
    });

    const none = siteData.removePermissionForHost(store, 'example.com', 'microphone', 'none');
    expect(none.removed).toBe(false);
    expect(none.permissions).toEqual(store);
  });

  it('builds the origin list for both schemes plus recorded history origins', () => {
    expect(siteData.originsForHost('example.com', ['http://example.com:3000/x']))
      .toEqual(['http://example.com', 'https://example.com', 'http://example.com:3000']);
    expect(siteData.originsForHost('', [])).toEqual([]);
  });

  it('aggregates history, cookies and permissions by host and sorts by recent use', () => {
    const sites = siteData.buildSiteSummaries({
      historySites: new Map([
        ['example.com', { host: 'example.com', historyCount: 2, historyLastVisit: 3000 }],
        ['old.test', { host: 'old.test', historyCount: 1, historyLastVisit: 500 }]
      ]),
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
    expect(example.permissions.map((permission) => permission.name)).toEqual(['camera', 'camera', 'clipboard']);
    expect(example.permissions[0]).toMatchObject({ decision: 'block', updatedAt: 3500, origin: 'http://example.com' });
    expect(example.permissions[1]).toMatchObject({ decision: 'allow', updatedAt: 2000, origin: 'https://example.com' });
    expect(example.permissions[2]).toMatchObject({ decision: 'allow', updatedAt: 4000, origin: 'https://example.com' });
  });

  it('keeps permissions separate for different schemes and ports on the same host', () => {
    const sites = siteData.buildSiteSummaries({
      permissions: {
        'https://example.com': { camera: { decision: 'allow', updatedAt: 10 } },
        'http://example.com': { camera: { decision: 'block', updatedAt: 20 } },
        'https://example.com:8443': { microphone: { decision: 'allow', updatedAt: 30 } }
      }
    });

    const example = sites.find((site) => site.host === 'example.com');
    expect(example.permissions).toEqual([
      { name: 'camera', label: 'Camera', decision: 'block', updatedAt: 20, origin: 'http://example.com' },
      { name: 'camera', label: 'Camera', decision: 'allow', updatedAt: 10, origin: 'https://example.com' },
      { name: 'microphone', label: 'Microphone', decision: 'allow', updatedAt: 30, origin: 'https://example.com:8443' }
    ]);
  });

  it('ignores legacy hostname-only permission entries', () => {
    const store = {
      'example.com': { camera: { decision: 'allow', updatedAt: 1 } },
      'https://example.com': { microphone: { decision: 'allow', updatedAt: 2 } }
    };
    expect(Object.keys(siteData.permissionsForContainer(store, 'none'))).toEqual(['https://example.com']);

    const sites = siteData.buildSiteSummaries({ permissions: store });
    expect(sites[0].permissions).toEqual([
      { name: 'microphone', label: 'Microphone', decision: 'allow', updatedAt: 2, origin: 'https://example.com' }
    ]);
  });

  it('keeps stored extension permissions keyed by extension origin', () => {
    const extensionId = 'a'.repeat(32);
    const origin = 'chrome-extension://' + extensionId;
    const store = { [origin]: { notifications: { decision: 'allow', updatedAt: 1 } } };

    expect(siteData.permissionStoreKey('none', origin)).toBe(origin);
    expect(siteData.permissionsForContainer(store, 'none')).toEqual(store);
    const removed = siteData.removePermissionForOrigin(store, origin, 'notifications');
    expect(removed.removed).toBe(true);
    expect(removed.permissions).toEqual({});
  });

  it('revokes one permission from one origin only', () => {
    const store = {
      'https://example.com': { camera: { decision: 'allow', updatedAt: 1 } },
      'http://example.com': { camera: { decision: 'allow', updatedAt: 2 } },
      'https://example.com:8443': { camera: { decision: 'allow', updatedAt: 3 } }
    };
    const result = siteData.removePermissionForOrigin(store, 'https://example.com', 'camera');

    expect(result.removed).toBe(true);
    expect(Object.keys(result.permissions)).toEqual(['http://example.com', 'https://example.com:8443']);
    expect(result.permissions['http://example.com'].camera.decision).toBe('allow');
    expect(result.permissions['https://example.com:8443'].camera.decision).toBe('allow');
  });

  it('merges the materialized history summary with cookies and permissions', () => {
    const sites = siteData.buildSiteSummaries({
      historySites: new Map([
        ['example.com', { host: 'example.com', historyCount: 2, historyLastVisit: 3000 }]
      ]),
      cookieHosts: [{ host: 'example.com', count: 4 }]
    });

    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({
      host: 'example.com',
      historyCount: 2,
      historyLastVisit: 3000,
      cookieCount: 4
    });
  });

  it('omits hosts with no data and handles empty input', () => {
    expect(siteData.buildSiteSummaries()).toEqual([]);
    expect(siteData.buildSiteSummaries({ historySites: new Map(), cookieHosts: [{ host: 'empty.test', count: 0 }] })).toEqual([]);
  });

  it('stores permission records per container while keeping old default keys', () => {
    expect(siteData.permissionStoreKey('none', 'https://example.com')).toBe('https://example.com');
    expect(siteData.permissionStoreKey('work', 'https://example.com')).toBe('work::https://example.com');
    expect(siteData.permissionStoreKey('none', 'http://example.com:8080')).toBe('http://example.com:8080');
    expect(siteData.permissionStoreKey('none', 'example.com')).toBe('');
    expect(siteData.parsePermissionStoreKey('https://example.com')).toEqual({
      containerId: 'none',
      origin: 'https://example.com'
    });
    expect(siteData.parsePermissionStoreKey('work::https://example.com')).toEqual({
      containerId: 'work',
      origin: 'https://example.com'
    });

    const store = {
      'https://example.com': { camera: { decision: 'allow', updatedAt: 1 } },
      'work::https://example.com': { camera: { decision: 'allow', updatedAt: 2 } },
      'work::https://another.test': { location: { decision: 'allow', updatedAt: 3 } }
    };
    expect(Object.keys(siteData.permissionsForContainer(store, 'work'))).toEqual([
      'https://example.com',
      'https://another.test'
    ]);
    expect(Object.keys(siteData.permissionsForContainer(store, 'none'))).toEqual(['https://example.com']);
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

  it('keeps other containers when clearing one container permissions', () => {
    const store = {
      'https://example.com': { camera: { decision: 'allow', updatedAt: 1 } },
      'work::https://example.com': { camera: { decision: 'allow', updatedAt: 2 } }
    };
    const result = siteData.removePermissionsForHost(store, 'example.com', 'work');

    expect(result.removed).toEqual(['work::https://example.com']);
    expect(result.permissions).toEqual({
      'https://example.com': { camera: { decision: 'allow', updatedAt: 1 } }
    });
  });
});
