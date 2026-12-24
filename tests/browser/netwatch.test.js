jest.mock('better-sqlite3', () => function() {
  return { exec: jest.fn(), prepare: () => ({ get: jest.fn(), all: jest.fn(), run: jest.fn() }) };
}, { virtual: true });
jest.mock('electron', () => ({
  app: { getPath: jest.fn(() => require('os').tmpdir()) },
  protocol: { registerStringProtocol: jest.fn() }
}));

const fs = require('fs');
const os = require('os');
const path = require('path');

const netwatch = require('../../napture/netwatch');
const { createNetWatch, USER_BLOCKLIST_FILE, DOMAIN_ALLOW_TTL_MS } = require('../../napture/main/netwatch');
const { buildNetWatchPage, getRouteFromUrl } = require('../../napture/protocol-handler');

function catalog(extra = {}) {
  return netwatch.createCatalog({
    knownDomains: netwatch.parseDomainList(`
      paypa1.com
      roblox-free-robux.com
      discord-nitro-gift.com
    `),
    userDomains: extra.userDomains || []
  });
}

describe('NetWatch domain matching', () => {
  it('loads the bundled offline list and finds known bad domains', () => {
    const domains = netwatch.loadKnownDomains();
    expect(domains.length).toBeGreaterThan(50);
    expect(domains).toContain('paypa1.com');
    expect(domains).toContain('roblox.com.ag');

    const active = netwatch.createCatalog({ knownDomains: domains, userDomains: [] });
    expect(netwatch.checkUrl('https://paypa1.com/login', active)).toMatchObject({
      suspicious: true, reason: 'blocklist', domain: 'paypa1.com'
    });
    expect(netwatch.checkUrl('https://login.paypa1.com/', active)).toMatchObject({
      suspicious: true, reason: 'blocklist'
    });
  });

  it('loads the bundled HaGeZi blocklist snapshot and blocks its entries', () => {
    const hagezi = netwatch.loadKnownDomains(netwatch.HAGEZI_DOMAINS_FILE);
    expect(hagezi.length).toBeGreaterThan(50000);
    const sample = hagezi[0];
    const active = netwatch.createCatalog({ knownDomains: hagezi, userDomains: [] });
    expect(netwatch.checkUrl(`https://${sample}/`, active)).toMatchObject({
      suspicious: true, reason: 'blocklist', domain: sample
    });
    expect(netwatch.checkUrl(`https://sub.${sample}/`, active)).toMatchObject({
      suspicious: true, reason: 'blocklist', domain: `sub.${sample}`
    });
  });

  it('matches a user blocklist entry and its subdomains', () => {
    const active = catalog({ userDomains: ['my-scam.test'] });
    expect(netwatch.checkUrl('https://my-scam.test/', active)).toMatchObject({
      suspicious: true, reason: 'user-blocklist'
    });
    expect(netwatch.checkUrl('https://a.b.my-scam.test/x', active)).toMatchObject({
      suspicious: true, reason: 'user-blocklist'
    });
  });

  it('parses comments, blank lines and duplicate entries', () => {
    const list = netwatch.parseDomainList('# comment\n\nPaypa1.com\npaypa1.com extra\n  bad-site.net  # note\nnot a domain\nhttps://ignored.com/x\n');
    expect(list).toEqual(['paypa1.com', 'bad-site.net']);
  });

  it('does not flag normal sites, official brand domains or other schemes', () => {
    const active = catalog();
    for (const url of [
      'https://example.com/',
      'https://github.com/nebuff/Napture',
      'https://www.google.com/search?q=test',
      'https://accounts.google.com/signin',
      'https://store.steampowered.com/',
      'https://www.roblox.com/games',
      'https://apple.com/',
      'https://napture://welcome',
      'file:///tmp/page.html',
      'about:blank'
    ]) {
      expect(netwatch.checkUrl(url, active).suspicious).toBe(false);
    }
  });

  it('does not match a brand that only appears inside another label', () => {
    const active = catalog();
    expect(netwatch.checkUrl('https://robloxfanblog.com/', active).suspicious).toBe(false);
    expect(netwatch.checkUrl('https://notpaypal.com/', active).suspicious).toBe(false);
  });
});

describe('NetWatch uses only the domain lists', () => {
  it('does not flag a brand name inside another host unless the domain is listed', () => {
    const active = catalog();
    for (const url of [
      'https://amazon289317.com/',
      'https://amazon-289317.com/',
      'https://paypal-secure.com/login',
      'https://discord.gift-nitro.example/',
      'https://google.com.evil.example/',
      'https://netflix-account.xyz/',
      'https://github.io.evil.example/'
    ]) {
      expect(netwatch.checkUrl(url, active).suspicious).toBe(false);
    }
  });

  it('flags a listed domain from the bundled list', () => {
    const domains = netwatch.loadKnownDomains();
    const active = netwatch.createCatalog({ knownDomains: domains, userDomains: [] });
    expect(netwatch.checkUrl('https://roblox.com.ag/', active)).toMatchObject({
      suspicious: true, reason: 'blocklist', domain: 'roblox.com.ag'
    });
    expect(netwatch.checkUrl('https://pages.github.io/docs', active).suspicious).toBe(false);
  });

  it('flags a user blocklist hit before the built-in list', () => {
    const active = catalog({ userDomains: ['paypa1.com'] });
    expect(netwatch.checkUrl('https://paypa1.com/', active)).toMatchObject({
      suspicious: true, reason: 'user-blocklist'
    });
  });
});

describe('NetWatch iframe check', () => {
  it('blocks iframes on a known bad domain', () => {
    const active = catalog();
    expect(netwatch.checkIframe('https://paypa1.com/login', active)).toMatchObject({
      blocked: true, reason: 'blocklist'
    });
    expect(netwatch.checkIframe('https://roblox-free-robux.com/embed', active)).toMatchObject({
      blocked: true, reason: 'blocklist'
    });
    expect(netwatch.checkIframe('https://roblox.com.ag/embed')).toMatchObject({
      blocked: true, reason: 'blocklist'
    });
    expect(netwatch.checkIframe('https://paypal-secure.example/embed', active)).toMatchObject({
      blocked: false
    });
  });

  it('keeps normal iframes and non-web iframe sources working', () => {
    const active = catalog();
    expect(netwatch.checkIframe('https://www.youtube.com/embed/abc', active)).toMatchObject({ blocked: false });
    expect(netwatch.checkIframe('https://example.com/frame', active)).toMatchObject({ blocked: false });
    expect(netwatch.checkIframe('about:blank', active)).toMatchObject({ blocked: false });
    expect(netwatch.checkIframe('javascript:alert(1)', active)).toMatchObject({ blocked: false });
    expect(netwatch.checkIframe('', active)).toMatchObject({ blocked: false });
  });
});

describe('NetWatch warning page decision', () => {
  it('does not warn when a password page mentions a brand but has no bad frame', () => {
    const active = catalog();
    const decision = netwatch.evaluatePage({
      url: 'https://example-shop.test/login',
      title: 'Roblox Login',
      text: 'Sign in to Roblox with your email and password',
      hasPassword: true
    }, active);
    expect(decision.suspicious).toBe(false);
  });

  it('does not warn for a password form with no bad frame', () => {
    const active = catalog();
    const decision = netwatch.evaluatePage({
      url: 'https://example.com/login',
      title: 'Sign in',
      text: 'Email address Password Log in',
      hasPassword: true
    }, active);
    expect(decision.suspicious).toBe(false);
  });

  it('does not warn without a password input', () => {
    const active = catalog();
    const decision = netwatch.evaluatePage({
      url: 'https://example.com/',
      title: 'Roblox login help',
      text: 'How to reset your Roblox password',
      hasPassword: false
    }, active);
    expect(decision.suspicious).toBe(false);
  });

  it('does not warn on the real brand login page', () => {
    const active = catalog();
    const decision = netwatch.evaluatePage({
      url: 'https://accounts.google.com/signin',
      title: 'Sign in - Google Accounts',
      text: 'Use your Google Account. Enter your password',
      hasPassword: true
    }, active);
    expect(decision.suspicious).toBe(false);
  });

  it('warns for a listed domain without a password form', () => {
    const active = catalog();
    const decision = netwatch.evaluatePage({
      url: 'https://paypa1.com/',
      title: 'PayPal',
      text: '',
      hasPassword: false
    }, active);
    expect(decision).toMatchObject({ suspicious: true, reason: 'blocklist', trigger: 'navigation' });
  });

  it('warns for a password form that also has a bad embedded frame', () => {
    const active = catalog();
    const decision = netwatch.evaluatePage({
      url: 'https://example-shop.test/login',
      title: 'Sign in',
      text: 'Email Password',
      hasPassword: true,
      hasBadIframe: true
    }, active);
    expect(decision).toMatchObject({ suspicious: true, reason: 'scam-iframe', trigger: 'content' });
  });

  it('round-trips the warning page URL', () => {
    const url = netwatch.buildNetWatchPageUrl('https://paypa1.com/?a=1', {
      reason: 'blocklist', domain: 'paypa1.com'
    });
    expect(url.startsWith('napture://netwatch?')).toBe(true);
    expect(netwatch.parseNetWatchPageUrl(url)).toEqual({
      targetUrl: 'https://paypa1.com/?a=1',
      reason: 'blocklist',
      domain: 'paypa1.com',
      blockedFrame: ''
    });
    expect(netwatch.parseNetWatchPageUrl('https://netwatch/')).toBeNull();
  });
});

describe('NetWatch warning page builder', () => {
  function page(overrides = {}) {
    return buildNetWatchPage({
      url: 'https://paypa1.com/login',
      reason: 'blocklist',
      domain: 'paypa1.com',
      ...overrides
    });
  }

  it('names Napture NetWatch, the domain and both actions', () => {
    const html = page();
    expect(html).toContain('Napture NetWatch');
    expect(html).toContain('paypa1.com');
    expect(html).toContain('This site is known for phishing or scams');
    expect(html).toContain('Go back to safety');
    expect(html).toContain('Continue anyway');
    expect(html).toContain('id="netwatch-confirm"');
    expect(html).toContain('Yes, continue to this site');
    expect(html).toContain('napture://pages/netwatch-page.js');
  });

  it('states that a site is on the user blocklist', () => {
    const html = page({ reason: 'user-blocklist', domain: 'my-scam.test', url: 'https://my-scam.test/' });
    expect(html).toContain('This site is on your blocklist');
    expect(html).toContain('my-scam.test');
  });

  it('does not let a reflected URL inject markup or script', () => {
    const html = page({
      url: 'https://evil.example/</script><img src=x onerror=alert(1)>"\'',
      domain: 'evil.example</div><script>alert(1)</script>'
    });
    expect(html).not.toContain('</script><img');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('\\u003c/script>');
  });

  it('routes napture://netwatch to the warning page', () => {
    expect(getRouteFromUrl('napture://netwatch?url=https%3A%2F%2Fpaypa1.com')).toBe('netwatch');
  });
});

describe('NetWatch main process guard', () => {
  const originalConsoleError = console.error;

  function createHarness(settings = {}, options = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-netwatch-'));
    const handlers = new Map();
    const listeners = new Map();
    const ipcMain = {
      handle: (name, fn) => handlers.set(name, fn),
      on: (name, fn) => listeners.set(name, fn)
    };
    const shell = { showItemInFolder: jest.fn() };
    const getSetting = (key, fallback) => (Object.prototype.hasOwnProperty.call(settings, key) ? settings[key] : fallback);
    const netWatch = createNetWatch({
      ipcMain,
      app: { getPath: () => dir },
      shell,
      fs,
      path,
      getSetting,
      ...(options.now ? { now: options.now } : {})
    });
    return {
      dir,
      handlers,
      listeners,
      shell,
      netWatch,
      cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
    };
  }

  it('cancels a main-frame navigation to a bad domain and supplies the warning decision', () => {
    const h = createHarness();
    try {
      const main = h.netWatch.handleRequest({ url: 'https://paypa1.com/login', resourceType: 'mainFrame', webContentsId: 1 });
      expect(main).toEqual({ cancel: true });

      const blocked = h.netWatch.consumeBlockedLoad(1, 'https://paypa1.com/login');
      expect(blocked.first).toBe(true);
      expect(blocked.decision).toMatchObject({ suspicious: true, reason: 'blocklist', domain: 'paypa1.com' });
      const warningUrl = netwatch.buildNetWatchPageUrl('https://paypa1.com/login', blocked.decision);
      expect(warningUrl.startsWith('napture://netwatch?')).toBe(true);
      expect(warningUrl).toContain('paypa1.com');

      // A second failure event for the same load is marked as already handled.
      expect(h.netWatch.consumeBlockedLoad(1, 'https://paypa1.com/login')).toMatchObject({ first: false });
      expect(h.netWatch.consumeBlockedLoad(1, 'https://example.com/')).toBeNull();

      expect(h.netWatch.handleRequest({ url: 'https://roblox.com.ag/', resourceType: 'subFrame', webContentsId: 1 }))
        .toEqual({ cancel: true });
      expect(h.netWatch.handleRequest({ url: 'https://example.com/', resourceType: 'mainFrame', webContentsId: 1 })).toBeNull();
      expect(h.netWatch.handleRequest({ url: 'https://paypa1.com/a.png', resourceType: 'image', webContentsId: 1 })).toBeNull();
    } finally {
      h.cleanup();
    }
  });

  it('does nothing when the setting is off', () => {
    const h = createHarness({ netwatch: false });
    try {
      expect(h.netWatch.isEnabled()).toBe(false);
      expect(h.netWatch.handleRequest({ url: 'https://paypa1.com/', resourceType: 'mainFrame', webContentsId: 1 })).toBeNull();
    } finally {
      h.cleanup();
    }
  });

  it('creates the user blocklist file and reads domains from it', () => {
    const h = createHarness();
    try {
      const file = path.join(h.dir, USER_BLOCKLIST_FILE);
      expect(fs.existsSync(file)).toBe(true);
      fs.appendFileSync(file, '\nmy-local-scam.test\n');
      const result = h.netWatch.handleRequest({ url: 'https://www.my-local-scam.test/login', resourceType: 'mainFrame', webContentsId: 1 });
      expect(result).toEqual({ cancel: true });
      const blocked = h.netWatch.consumeBlockedLoad(1, 'https://www.my-local-scam.test/login');
      expect(blocked.decision.reason).toBe('user-blocklist');
    } finally {
      h.cleanup();
    }
  });

  it('temporarily allows the whole domain after Continue anyway', async () => {
    let time = 1000;
    const h = createHarness({}, { now: () => time });
    try {
      const target = 'https://paypa1.com/';
      const warningUrl = netwatch.buildNetWatchPageUrl(target, { reason: 'blocklist', domain: 'paypa1.com' });
      const contents = { id: 7, getURL: () => warningUrl, isDestroyed: () => false, loadURL: jest.fn(async () => {}) };
      const continueHandler = h.handlers.get('netwatch:continue');

      expect(await continueHandler({ sender: contents }, 'https://other.example/')).toBe(false);
      expect(await continueHandler({ sender: contents }, target)).toBe(true);
      expect(contents.loadURL).toHaveBeenCalledWith(target);

      // The domain and its subdomains stay quiet for a while, in any tab and frame.
      expect(h.netWatch.handleRequest({ url: target, resourceType: 'mainFrame', webContentsId: 7 })).toBeNull();
      expect(h.netWatch.handleRequest({ url: 'https://login.paypa1.com/next', resourceType: 'mainFrame', webContentsId: 8 })).toBeNull();
      expect(h.netWatch.handleRequest({ url: 'https://paypa1.com/frame', resourceType: 'subFrame', webContentsId: 9 })).toBeNull();

      // Other bad domains still warn.
      expect(h.netWatch.handleRequest({ url: 'https://roblox.com.ag/', resourceType: 'mainFrame', webContentsId: 7 })).toEqual({ cancel: true });

      // After the temporary window ends, the domain warns again.
      time += DOMAIN_ALLOW_TTL_MS + 1;
      expect(h.netWatch.handleRequest({ url: target, resourceType: 'mainFrame', webContentsId: 7 })).toEqual({ cancel: true });
      expect(h.netWatch.consumeBlockedLoad(7, target).decision.reason).toBe('blocklist');
    } finally {
      h.cleanup();
    }
  });

  it('keeps the preload checks quiet for a temporarily allowed domain', async () => {
    let time = 1000;
    const h = createHarness({}, { now: () => time });
    try {
      const target = 'https://paypa1.com/';
      const warningUrl = netwatch.buildNetWatchPageUrl(target, { reason: 'blocklist', domain: 'paypa1.com' });
      const contents = { id: 7, getURL: () => warningUrl, isDestroyed: () => false, loadURL: jest.fn(async () => {}) };
      const checkSync = h.listeners.get('netwatch:check-url-sync');
      const check = (url) => {
        const event = {};
        checkSync(event, url);
        return event.returnValue;
      };

      expect(check('https://paypa1.com/other')).toMatchObject({ suspicious: true });
      expect(await h.handlers.get('netwatch:continue')({ sender: contents }, target)).toBe(true);
      expect(check('https://paypa1.com/other')).toMatchObject({ suspicious: false });
      expect(check('https://login.paypa1.com/other')).toMatchObject({ suspicious: false });
      expect(check('https://roblox.com.ag/')).toMatchObject({ suspicious: true });

      time += DOMAIN_ALLOW_TTL_MS + 1;
      expect(check('https://paypa1.com/other')).toMatchObject({ suspicious: true });
    } finally {
      h.cleanup();
    }
  });

  it('does not warn for a password form that mentions a brand without a bad frame', () => {
    const h = createHarness();
    try {
      const contents = {
        id: 9,
        getURL: () => 'https://example-shop.test/login',
        isDestroyed: () => false,
        loadURL: jest.fn(async () => {})
      };
      const report = h.listeners.get('netwatch:report-page');
      report({ sender: contents }, {
        title: 'Roblox Login',
        text: 'Sign in to Roblox. Password',
        hasPassword: true,
        hasBadIframe: false
      });
      expect(contents.loadURL).not.toHaveBeenCalled();
    } finally {
      h.cleanup();
    }
  });

  it('wires the preload guard before glance links and exposes the page bridge', () => {
    const preloadSource = fs.readFileSync(path.join(__dirname, '../../napture/tab-preload.js'), 'utf8');
    expect(preloadSource).toContain('try { installNetWatchGuard(); } catch (e) {}\n  installGlanceLinks(contextBridge);');
    expect(preloadSource).toContain("netwatchContinue: (targetUrl) => ipcRenderer.invoke('netwatch:continue', targetUrl)");
    expect(preloadSource).toContain("ipcRenderer.sendSync('netwatch:check-url-sync', url)");
    expect(preloadSource).toContain('var netwatchGuardInstalled = false;');
    const settingsPreloadSource = fs.readFileSync(path.join(__dirname, '../../napture/settings-preload.js'), 'utf8');
    expect(settingsPreloadSource).toContain("openNetWatchBlocklist: () => ipcRenderer.invoke('netwatch:open-blocklist')");
    const settingsHtml = require('../../napture/settings-ui').buildSettingsPage();
    expect(settingsHtml).toContain('id="setting-netwatch"');
    expect(settingsHtml).toContain('id="btn-open-netwatch-blocklist"');
  });

  it('stops a script navigation to a bad domain and loads the warning page', () => {
    const h = createHarness();
    try {
      const listeners = {};
      const contents = {
        id: 11,
        isDestroyed: () => false,
        loadURL: jest.fn(async () => {}),
        on: (name, fn) => { listeners[name] = fn; }
      };
      h.netWatch.watchContents(contents);
      const event = { preventDefault: jest.fn() };
      listeners['will-navigate'](event, 'https://paypa1.com/', false, true);
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(contents.loadURL).toHaveBeenCalledTimes(1);
      expect(contents.loadURL.mock.calls[0][0]).toContain('reason=blocklist');

      const safeEvent = { preventDefault: jest.fn() };
      listeners['will-navigate'](safeEvent, 'https://example.com/', false, true);
      expect(safeEvent.preventDefault).not.toHaveBeenCalled();
    } finally {
      h.cleanup();
    }
  });
});
