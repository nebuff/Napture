// Regression test: the bundled filter lists' scriptlets must not be injected
// into pages. Running them in the main world made their global declarations
// collide and double-wrapped Function.prototype.toString, which stopped
// YouTube Shorts from building its feed (the like/comment bar stayed one
// viewport below the video). Cosmetic CSS must still be injected.
const registerAdblockerIpc = require('../../napture/main/ipc/adblocker');

function setup(blocker) {
  const handlers = {};
  const ipcMain = {
    handle: (channel, fn) => {
      handlers[channel] = fn;
    }
  };
  const insertCSS = jest.fn();
  const injectCustomCosmeticFilters = jest.fn();
  registerAdblockerIpc({
    ipcMain,
    getSetting: () => true,
    injectCustomCosmeticFilters,
    getAdBlocker: () => blocker,
    siteData: {
      hostFromUrl: () => 'www.youtube.com',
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
    sender: { isDestroyed: () => false, insertCSS },
    senderFrame: {
      url: 'https://www.youtube.com/shorts/3tg0qzS6qqA',
      top: { url: 'https://www.youtube.com/shorts/3tg0qzS6qqA' }
    }
  };
  return { handlers, event, insertCSS, injectCustomCosmeticFilters };
}

describe('ad blocker cosmetic filter injection', () => {
  test('injects CSS rules without running bundled scriptlets', () => {
    const getCosmeticsFilters = jest.fn(() => ({
      active: true,
      styles: '.ytd-ad-slot-renderer { display: none !important; }',
      scripts: ['globalThis.brokenScriptlet = true;']
    }));
    const onInjectCosmeticFilters = jest.fn();
    const blocker = { getCosmeticsFilters, onInjectCosmeticFilters };
    const { handlers, event, insertCSS, injectCustomCosmeticFilters } = setup(blocker);

    const result = handlers['@ghostery/adblocker/inject-cosmetic-filters'](
      event,
      'https://www.youtube.com/shorts/3tg0qzS6qqA',
      undefined
    );

    expect(result).toEqual({ active: true });
    expect(onInjectCosmeticFilters).not.toHaveBeenCalled();
    expect(getCosmeticsFilters).toHaveBeenCalledWith(expect.objectContaining({
      getBaseRules: true,
      getInjectionRules: false,
      getExtendedRules: false,
      getRulesFromHostname: true,
      getRulesFromDOM: false
    }));
    expect(injectCustomCosmeticFilters).toHaveBeenCalled();
    expect(insertCSS).toHaveBeenCalledWith(
      '.ytd-ad-slot-renderer { display: none !important; }',
      { cssOrigin: 'user' }
    );
  });

  test('keeps scriptlet injection off for DOM update queries', () => {
    const getCosmeticsFilters = jest.fn(() => ({ active: true, styles: '', scripts: [] }));
    const blocker = { getCosmeticsFilters };
    const { handlers, event } = setup(blocker);

    handlers['@ghostery/adblocker/inject-cosmetic-filters'](
      event,
      'https://www.youtube.com/shorts/3tg0qzS6qqA',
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
