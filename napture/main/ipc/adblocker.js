// Ad blocker IPC: cosmetic filtering handlers plus the per-site allowlist that
// lets ads and trackers pass through on chosen websites.
const { parse: parseUrl } = require('tldts-experimental');

module.exports = function registerAdblockerIpc(deps) {
  const {
    ipcMain,
    getSetting,
    injectCustomCosmeticFilters,
    getAdBlocker,
    siteData,
    getPageActionTarget,
    readAdBlockAllowlist,
    writeAdBlockAllowlist,
    reloadTabsForSite,
    broadcastSiteDataChanged
  } = deps;

  function topFrameUrl(event) {
    try {
      if (event && event.senderFrame) {
        const top = event.senderFrame.top;
        return (top && top.url) || event.senderFrame.url || '';
      }
    } catch (e) {}
    try {
      if (event && event.sender && typeof event.sender.getURL === 'function') {
        return event.sender.getURL() || '';
      }
    } catch (e) {}
    return '';
  }

  function isPageAllowlisted(url, event) {
    const pageUrl = topFrameUrl(event) || url || '';
    const host = siteData.hostFromUrl(pageUrl);
    if (!host) return false;
    return siteData.isHostAllowlisted(host, readAdBlockAllowlist());
  }

  // Inject only the bundled lists' CSS rules. Their scriptlets run in the
  // page's main world and collide with each other and with site scripts:
  // duplicate global declarations throw, and two copies of the proxy helper
  // wrap Function.prototype.toString so it recurses infinitely. That breaks
  // X's Castle SDK during sign-in (leaving no $castle_token) and stops
  // YouTube Shorts from building its feed (leaving its action bar one
  // viewport below the video). Napture strips YouTube's ads itself in
  // tab-preload.js, so the scriptlets are not needed.
  function injectBlockerStyles(event, blocker, url, msg) {
    if (!blocker || !event || !event.sender || event.sender.isDestroyed()) return { active: false };
    try {
      let hostname = '';
      let domain = '';
      try {
        const parsed = new URL(url);
        hostname = parsed.hostname || '';
        domain = parseUrl(url).domain || hostname.replace(/^www\./, '');
      } catch (e) {}
      const isFirstRun = msg === undefined;
      const { active, styles } = blocker.getCosmeticsFilters({
        url,
        hostname,
        domain,
        classes: msg && msg.classes,
        hrefs: msg && msg.hrefs,
        ids: msg && msg.ids,
        getBaseRules: isFirstRun,
        getInjectionRules: false,
        getExtendedRules: false,
        getRulesFromHostname: isFirstRun,
        getRulesFromDOM: !isFirstRun
      });
      if (active !== false && styles) {
        event.sender.insertCSS(styles, { cssOrigin: 'user' });
      }
      return { active: active !== false };
    } catch (e) {
      return { active: false };
    }
  }

  ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', (event, url, msg) => {
    if (!getSetting('adBlock', true)) return { active: false };
    if (isPageAllowlisted(url, event)) return { active: false };
    const blocker = getAdBlocker();
    if (!blocker) return { active: false };
    injectCustomCosmeticFilters(event, url, msg);
    return injectBlockerStyles(event, blocker, url, msg);
  });
  ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', (event) => {
    if (!getSetting('adBlock', true)) return false;
    return !isPageAllowlisted('', event);
  });

  ipcMain.handle('adblock:site-state', (event) => {
    const target = getPageActionTarget && getPageActionTarget(event);
    if (!target) return { ok: false, host: '', allowlisted: false };
    const host = siteData.hostFromUrl(target.url);
    return {
      ok: !!host,
      host,
      allowlisted: !!host && siteData.isHostAllowlisted(host, readAdBlockAllowlist())
    };
  });

  ipcMain.handle('adblock:set-site-allowlist', (event, payload = {}) => {
    let host = siteData.normalizeHost(payload && payload.host);
    if (!host && getPageActionTarget) {
      const target = getPageActionTarget(event);
      if (target) host = siteData.hostFromUrl(target.url);
    }
    if (!host) return { ok: false, error: 'Open a website tab first.' };

    const allowlisted = payload && payload.allowlisted === true;
    const current = readAdBlockAllowlist();
    const next = siteData.setHostAllowlisted(current, host, allowlisted);
    const saved = writeAdBlockAllowlist(next);
    if (!saved) return { ok: false, error: 'Could not save the ad blocker allowlist.' };

    const changed = JSON.stringify(current) !== JSON.stringify(saved);
    if (changed && typeof reloadTabsForSite === 'function') {
      reloadTabsForSite(host, null);
    }
    if (typeof broadcastSiteDataChanged === 'function') broadcastSiteDataChanged();
    return { ok: true, host, allowlisted };
  });
};
