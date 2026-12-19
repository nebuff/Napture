// Regression test: the bundled filter lists' scriptlets must not be injected
// into pages. Running them in the main world made their global declarations
// collide and double-wrapped Function.prototype.toString, which broke X's
// Castle SDK during sign-in (no $castle_token was sent) and stopped YouTube
// Shorts from building its feed (the like/comment bar stayed one viewport
// below the video). Cosmetic CSS must still be injected.
const registerAdblockerIpc = require('../../napture/main/ipc/adblocker');

function setup(blocker, { url = 'https://x.com/i/jf/onboarding/web?mode=login', host = 'x.com' } = {}) {
  const handlers = {};
  const ipcMain = {
    handle: (channel, fn) => {
      handlers[channel] = fn;
    }
  };
  const insertCSS = jest.fn();
  const executeJavaScript = jest.fn();
  const injectCustomCosmeticFilters = jest.fn();
  registerAdblockerIpc({
    ipcMain,
    getSetting: () => true,
    injectCustomCosmeticFilters,
    getAdBlocker: () => blocker,
    siteData: {
      hostFromUrl: () => host,
      isHostAllowlisted: () => false,
      normalizeHost: (host) => String(host || '').toLowerCase(),
      setHostAllowlisted: (current) => current
    },
    getPageActionTarget: () => null,
    readAdBlockAllowlist: () => [],
    writeAdBlockAllowlist: () => [],
    reloadTabsForSite: jest.fn(),
    broadcastSiteDataChanged: jest.fn()
  });
  const event = {
    sender: { isDestroyed: () => false, insertCSS, executeJavaScript },
    senderFrame: {
      url,
      top: { url }
    }
  };
  return { handlers, event, insertCSS, executeJavaScript, injectCustomCosmeticFilters };
}

describe('ad blocker cosmetic filter injection', () => {
  test.each([
    {
      name: 'X sign-in',
      url: 'https://x.com/i/jf/onboarding/web?mode=login',
      host: 'x.com',
      hostname: 'x.com',
      domain: 'x.com',
      style: '.css-1dbjc4n { display: none !important; }'
    },
    {
      name: 'YouTube Shorts',
      url: 'https://www.youtube.com/shorts/3tg0qzS6qqA',
      host: 'www.youtube.com',
      hostname: 'www.youtube.com',
      domain: 'youtube.com',
      style: '.ytd-ad-slot-renderer { display: none !important; }'
    }
  ])('injects CSS rules without running bundled scriptlets ($name)', ({ url, host, hostname, domain, style }) => {
    const getCosmeticsFilters = jest.fn(() => ({
      active: true,
      styles: style,
      scripts: ['globalThis.brokenScriptlet = true;']
    }));
    const onInjectCosmeticFilters = jest.fn();
    const blocker = { getCosmeticsFilters, onInjectCosmeticFilters };
    const { handlers, event, insertCSS, executeJavaScript, injectCustomCosmeticFilters } = setup(blocker, { url, host });

    const result = handlers['@ghostery/adblocker/inject-cosmetic-filters'](
      event,
      url,
      undefined
    );

    expect(result).toEqual({ active: true });
    expect(onInjectCosmeticFilters).not.toHaveBeenCalled();
    expect(executeJavaScript).not.toHaveBeenCalled();
    expect(getCosmeticsFilters).toHaveBeenCalledWith(expect.objectContaining({
      getBaseRules: true,
      getInjectionRules: false,
      getExtendedRules: false,
      getRulesFromHostname: true,
      getRulesFromDOM: false,
      hostname,
      domain
    }));
    expect(injectCustomCosmeticFilters).toHaveBeenCalled();
    expect(insertCSS).toHaveBeenCalledWith(
      style,
      { cssOrigin: 'user' }
    );
  });

  test.each([
    ['X sign-in', 'https://x.com/i/jf/onboarding/web?mode=login', 'x.com'],
    ['YouTube Shorts', 'https://www.youtube.com/shorts/3tg0qzS6qqA', 'www.youtube.com']
  ])('keeps scriptlet injection off for DOM update queries (%s)', (name, url, host) => {
    const getCosmeticsFilters = jest.fn(() => ({ active: true, styles: '', scripts: [] }));
    const blocker = { getCosmeticsFilters };
    const { handlers, event } = setup(blocker, { url, host });

    handlers['@ghostery/adblocker/inject-cosmetic-filters'](
      event,
      url,
      { type: 'features', classes: ['new-ad-class'], ids: [], hrefs: [] }
    );

    expect(getCosmeticsFilters).toHaveBeenCalledWith(expect.objectContaining({
      getBaseRules: false,
      getInjectionRules: false,
      getRulesFromDOM: true,
      classes: ['new-ad-class']
    }));
  });
});
