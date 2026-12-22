// Link-bar permission badges and menus.
//
// Blocked permissions show a badge inside the address bar; clicking it (or the
// three-dot menu's Permissions submenu) lists every tracked permission for the
// current site and flips a decision in one click. Changing a decision reloads
// the site's tabs because Chromium keeps the previous media answer for the
// lifetime of a document, which is why a site could stay muted (or a prompt
// could stop appearing) after its permissions were reset.
module.exports = function registerPermissionsIpc(deps) {
  const {
    ipcMain,
    siteData,
    readSitePermissions,
    writeSitePermissions,
    recordSitePermission,
    getSitePermissionDecision,
    getPageActionTarget,
    getContainerForWebContents,
    broadcastSiteDataChanged,
    reloadTabsForSite
  } = deps;

  function buildPermissionList(origin, containerId) {
    return siteData.TRACKED_PERMISSIONS.map((name) => ({
      name,
      label: siteData.PERMISSION_LABELS[name],
      decision: getSitePermissionDecision(origin, name, containerId) || 'ask'
    }));
  }

  function resolveTarget(event) {
    const target = getPageActionTarget(event);
    if (!target) return null;
    const origin = siteData.normalizeOrigin(target.url);
    const host = siteData.hostFromUrl(target.url);
    if (!origin || !host) return null;
    return {
      origin,
      host,
      containerId: getContainerForWebContents(target.view.webContents)
    };
  }

  ipcMain.handle('permissions:site', (event) => {
    const target = resolveTarget(event);
    if (!target) return { host: '', containerId: '', permissions: [] };
    return {
      host: target.host,
      origin: target.origin,
      containerId: target.containerId,
      permissions: buildPermissionList(target.origin, target.containerId)
    };
  });

  ipcMain.handle('permissions:set', (event, payload = {}) => {
    const target = resolveTarget(event);
    if (!target) return { ok: false, error: 'Open a website tab first.' };

    const name = String((payload && payload.name) || '');
    if (!siteData.PERMISSION_LABELS[name]) return { ok: false, error: 'Unknown permission.' };

    const requested = payload && payload.decision;
    const decision = requested === 'allow' || requested === 'block' ? requested : 'ask';
    const previous = getSitePermissionDecision(target.origin, name, target.containerId);

    if (decision === 'ask') {
      const cleaned = siteData.removePermissionForOrigin(readSitePermissions(), target.origin, name, target.containerId);
      writeSitePermissions(cleaned.permissions);
    } else {
      // A decision belongs to this exact origin only: another scheme or port on
      // the same host must ask for its own permission.
      recordSitePermission(target.origin, name, target.containerId, decision);
    }

    // Only reload when the page could still be holding the old answer: granting
    // after a denial/dismissal needs a fresh document, revoking an active grant
    // needs one to stop the stream, and forgetting a decision needs one to ask
    // again. Pre-setting a block before the site ever asked does not reload.
    const needsReload = decision === 'allow'
      ? previous !== 'allow'
      : decision === 'block'
        ? previous === 'allow'
        : previous === 'allow' || previous === 'block';
    if (needsReload && typeof reloadTabsForSite === 'function') {
      reloadTabsForSite(target.host, target.containerId);
    }
    broadcastSiteDataChanged();

    return {
      ok: true,
      host: target.host,
      origin: target.origin,
      permission: name,
      decision,
      permissions: buildPermissionList(target.origin, target.containerId)
    };
  });
};
