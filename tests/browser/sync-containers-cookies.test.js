'use strict';

const { makeFakeServer, makeClient, firstSync } = require('./helpers/sync-fixture');

function makeCookieStore(initial = []) {
  const map = new Map();
  const keyOf = (cookie) => [
    cookie.containerId || 'none',
    cookie.domain,
    cookie.path || '/',
    cookie.name
  ].join('|');
  const store = {
    map,
    adapter: {
      list: async () => Array.from(map.values()).map((cookie) => ({ ...cookie })),
      set: async (cookie) => { map.set(keyOf(cookie), { ...cookie }); },
      remove: async (cookie) => { map.delete(keyOf(cookie)); }
    },
    seed: (cookie) => {
      const normalized = { ...cookie, containerId: cookie.containerId || 'none', path: cookie.path || '/' };
      map.set(keyOf(normalized), normalized);
    },
    remove: (cookie) => { map.delete(keyOf(cookie)); },
    list: () => Array.from(map.values())
  };
  for (const cookie of initial) store.seed(cookie);
  return store;
}

describe('Napture Sync containers, settings and cookies', () => {
  let server;
  beforeEach(() => {
    server = makeFakeServer();
  });
  afterEach(() => {
    server.cleanup();
  });

  test('syncs containers and container site rules, including edits and deletes', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.containers = [
      { id: 'personal', name: 'Personal', color: '#4f7cff', icon: 'circle' },
      { id: 'work', name: 'Work', color: '#f18e32', icon: 'briefcase' }
    ];
    a.settings.containerSites = { 'example.com': 'work' };
    await firstSync(a, b);

    expect(b.settings.containers).toEqual(a.settings.containers);
    expect(b.settings.containerSites).toEqual({ 'example.com': 'work' });

    b.settings.containers = [
      { id: 'work', name: 'Work', color: '#f18e32', icon: 'briefcase' },
      { id: 'research', name: 'Research', color: '#9b64e8', icon: 'book' }
    ];
    b.settings.containerSites = { 'example.org': 'research' };
    expect((await b.engine.syncNow()).ok).toBe(true);
    expect((await a.engine.syncNow()).ok).toBe(true);

    expect(a.settings.containers.map((container) => container.id)).toEqual(['work', 'research']);
    expect(a.settings.containerSites).toEqual({ 'example.org': 'research' });
  });

  test('sanitizes container metadata received from the other computer', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.containers = [
      { id: 'work', name: '  Work   Account ', color: 'not-a-color', icon: 'nope', extra: 'drop' },
      { id: 'work', name: 'Duplicate', color: '#000000', icon: 'lock' },
      { id: 'none', name: 'Reserved' },
      { id: 'bad id!', name: 'Bad' }
    ];
    a.settings.containerSites = { 'www.example.com': 'work', 'bad site!': 'work', 'example.org': 'none' };
    await firstSync(a, b);

    expect(b.settings.containers).toEqual([
      { id: 'work', name: 'Work Account', color: '#4f7cff', icon: 'circle' }
    ]);
    expect(b.settings.containerSites).toEqual({ 'www.example.com': 'work' });
  });

  test('syncs privacy, DNS, network and update settings chosen in Settings', async () => {
    const a = makeClient(server, 'A');
    const b = makeClient(server, 'B');
    a.settings.dnsProvider = 'custom';
    a.settings.customDnsPrimary = '1.1.1.1';
    a.settings.blockAi = true;
    a.settings.blockAiFeatures = ['panel'];
    a.settings.doNotTrack = true;
    a.settings.httpsOnly = true;
    a.settings.netwatch = false;
    a.settings.blockCookies = 'all';
    a.settings.adBlockAllowlist = ['Trusted.Example'];
    a.settings.updateChannel = 'beta';
    a.settings.autoDownloadUpdates = false;
    await firstSync(a, b);

    expect(b.settings.dnsProvider).toBe('custom');
    expect(b.settings.customDnsPrimary).toBe('1.1.1.1');
    expect(b.settings.blockAi).toBe(true);
    expect(b.settings.blockAiFeatures).toEqual(['panel']);
    expect(b.settings.doNotTrack).toBe(true);
    expect(b.settings.httpsOnly).toBe(true);
    expect(b.settings.netwatch).toBe(false);
    expect(b.settings.blockCookies).toBe('all');
    expect(b.settings.adBlockAllowlist).toEqual(['trusted.example']);
    expect(b.settings.updateChannel).toBe('beta');
    expect(b.settings.autoDownloadUpdates).toBe(false);

    // Local-only data is not copied to the other computer.
    a.settings.sitePermissions = { 'https://bank.example': { camera: false } };
    a.settings.downloadPath = '/Users/a/Downloads';
    b.settings.sitePermissions = { 'https://local.example': { microphone: false } };
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect(b.settings.sitePermissions).toEqual({ 'https://local.example': { microphone: false } });
    expect(a.settings.sitePermissions).toEqual({ 'https://bank.example': { camera: false } });
    expect(b.settings.downloadPath).toBeUndefined();
  });

  test('syncs full cookies and sign-in tokens per container', async () => {
    const aCookies = makeCookieStore([
      {
        containerId: 'none', name: 'session_id', value: 'token-a', domain: 'example.com', path: '/',
        secure: true, httpOnly: true, session: true, sameSite: 'lax'
      },
      {
        containerId: 'work', name: 'session_id', value: 'token-work', domain: 'example.com', path: '/',
        secure: true, httpOnly: true, session: true, sameSite: 'lax'
      },
      {
        containerId: 'none', name: 'prefs', value: 'dark', domain: '.example.org', path: '/',
        secure: false, httpOnly: false, session: false, expirationDate: 4102444800, sameSite: 'unspecified'
      }
    ]);
    const bCookies = makeCookieStore();
    const a = makeClient(server, 'A', { deps: { cookiesAdapter: aCookies.adapter } });
    const b = makeClient(server, 'B', { deps: { cookiesAdapter: bCookies.adapter } });
    await firstSync(a, b);

    expect(bCookies.list()).toHaveLength(3);
    expect(bCookies.list().find((cookie) => cookie.containerId === 'work').value).toBe('token-work');
    expect(bCookies.list().find((cookie) => cookie.containerId === 'none' && cookie.name === 'session_id').value).toBe('token-a');
    const persistent = bCookies.list().find((cookie) => cookie.name === 'prefs');
    expect(persistent).toMatchObject({
      containerId: 'none', domain: '.example.org', path: '/', secure: false, httpOnly: false,
      session: false, expirationDate: 4102444800
    });

    // Cookie names, domains and values never appear in clear text on the wire.
    const wire = JSON.stringify(server.requests);
    expect(wire).not.toContain('token-a');
    expect(wire).not.toContain('token-work');
    expect(wire).not.toContain('session_id');

    // A changed token on B reaches A.
    bCookies.seed({
      containerId: 'work', name: 'session_id', value: 'token-work-2', domain: 'example.com', path: '/',
      secure: true, httpOnly: true, session: true, sameSite: 'lax'
    });
    expect((await b.engine.syncNow()).ok).toBe(true);
    expect((await a.engine.syncNow()).ok).toBe(true);
    expect(aCookies.list().find((cookie) => cookie.containerId === 'work').value).toBe('token-work-2');
    expect(aCookies.list().find((cookie) => cookie.containerId === 'none' && cookie.name === 'session_id').value).toBe('token-a');

    // A new cookie on B reaches A.
    bCookies.seed({
      containerId: 'none', name: 'csrf', value: 'csrf-b', domain: 'shop.example', path: '/checkout',
      secure: true, httpOnly: false, session: true, sameSite: 'strict'
    });
    expect((await b.engine.syncNow()).ok).toBe(true);
    expect((await a.engine.syncNow()).ok).toBe(true);
    expect(aCookies.list().find((cookie) => cookie.name === 'csrf')).toMatchObject({
      containerId: 'none', value: 'csrf-b', domain: 'shop.example', path: '/checkout', sameSite: 'strict'
    });

    // Deleting a cookie on A removes it on B.
    aCookies.remove({ containerId: 'none', name: 'prefs', domain: '.example.org', path: '/' });
    expect((await a.engine.syncNow()).ok).toBe(true);
    expect((await b.engine.syncNow()).ok).toBe(true);
    expect(bCookies.list().find((cookie) => cookie.name === 'prefs')).toBeUndefined();
    expect(bCookies.list()).toHaveLength(3);
  });

  test('does not sync cookies when no cookie store is connected', async () => {
    const aCookies = makeCookieStore([
      { containerId: 'none', name: 'session_id', value: 'token-a', domain: 'example.com', path: '/', session: true }
    ]);
    const a = makeClient(server, 'A', { deps: { cookiesAdapter: aCookies.adapter } });
    const b = makeClient(server, 'B');
    await firstSync(a, b);
    expect(b.settings.theme).toBeUndefined();
    const res = await b.engine.applyEntry(
      { kind: 'cookies', itemId: 'a'.repeat(64), value: { containerId: 'none', name: 'x', value: 'y', domain: 'x.example', path: '/' } },
      999,
      { fromRemote: true }
    );
    expect(res.applied).toBe(false);
    expect(res.reason).toBe('local_only');
  });
});
