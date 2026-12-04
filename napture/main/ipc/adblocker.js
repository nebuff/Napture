// Ghostery cosmetic-filtering IPC. Registered once the filter engine has
// finished loading; the engine and the custom-filter injector are injected.
module.exports = function registerAdblockerIpc(deps) {
  const { ipcMain, getSetting, injectCustomCosmeticFilters, getAdBlocker } = deps;

  ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', (event, url, msg) => {
    if (!getSetting('adBlock', true)) return { active: false };
    injectCustomCosmeticFilters(event, url, msg);
    return getAdBlocker().onInjectCosmeticFilters(event, url, msg);
  });
  ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', () => getSetting('adBlock', true));
};
