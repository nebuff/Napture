// Block AI IPC: per-site overrides for the built-in Google AI blocker. The
// global toggle and dropdown live in Settings > Privacy & Security; each site
// in Site settings can override them with an exact feature list.
module.exports = function registerBlockAiIpc(deps) {
  const {
    ipcMain,
    siteData,
    blockAi,
    readBlockAiSites,
    writeBlockAiSites,
    readBlockAiSettings,
    reloadTabsForSite,
    applyBlockAiToAllTabs,
    broadcastSiteDataChanged,
    getPageActionTarget
  } = deps;

  ipcMain.handle('block-ai:site-state', (event) => {
    const target = typeof getPageActionTarget === 'function' ? getPageActionTarget(event) : null;
    const url = target && target.url ? String(target.url) : '';
    const host = url ? siteData.hostFromUrl(url) : '';
    if (!host) return { ok: false, host: '', supported: false, blocking: false };
    const match = blockAi.matchSite(url);
    const settings = typeof readBlockAiSettings === 'function'
      ? readBlockAiSettings()
      : { blockAi: false, blockAiFeatures: blockAi.FEATURE_ORDER.slice(), blockAiSites: {} };
    const state = blockAi.getSiteBlockAiState(host, settings);
    return {
      ok: true,
      host,
      supported: !!match && !!state,
      blocking: !!(state && state.features.some((feature) => feature.checked))
    };
  });

  ipcMain.handle('block-ai:set-site-features', (event, payload = {}) => {
    const host = siteData.normalizeHost(payload && payload.host);
    if (!host) return { ok: false, error: 'Open a supported Google site first.' };
    if (!blockAi.featuresForHost(host).length) {
      return { ok: false, error: 'Block AI is not available for this site.' };
    }

    const reset = payload && (payload.reset === true || payload.features === null);
    const setEnabled = payload && typeof payload.enabled === 'boolean';
    const current = readBlockAiSites();
    const next = { ...current };
    let features = null;
    if (reset) {
      delete next[host];
    } else if (setEnabled) {
      features = payload.enabled ? blockAi.featuresForHost(host) : [];
      next[host] = features;
    } else {
      features = blockAi.normalizeSiteFeatures(host, payload && payload.features);
      next[host] = features;
    }

    const saved = writeBlockAiSites(next);
    if (!saved) return { ok: false, error: 'Could not save the Block AI site rules.' };

    const changed = JSON.stringify(current) !== JSON.stringify(saved);
    if (changed) {
      if (typeof reloadTabsForSite === 'function') reloadTabsForSite(host, null);
      if (typeof applyBlockAiToAllTabs === 'function') applyBlockAiToAllTabs();
    }
    if (typeof broadcastSiteDataChanged === 'function') broadcastSiteDataChanged();
    return { ok: true, host, features, override: !reset };
  });
};
