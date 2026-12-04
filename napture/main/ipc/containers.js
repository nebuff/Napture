// Container tab IPC: metadata, per-container site assignment and data clearing.
// Container state and the session helpers are owned by the main process.
module.exports = function registerContainerIpc(deps) {
  const {
    ipcMain,
    containerStore,
    getContainerState,
    registerExtensionsForSession,
    broadcastContainersChanged,
    closeTabsInContainer,
    destroyViewPool,
    ensureContainerSessionConfigured
  } = deps;

  ipcMain.handle('containers:get-state', () => getContainerState());

  ipcMain.handle('containers:create', (event, data) => {
    const created = containerStore.createContainer(data || {});
    // Load the extensions into the new container's session now, so its first
    // tab already has content scripts (a password manager icon on the login
    // field) instead of racing the page load.
    try {
      if (created && created.id) registerExtensionsForSession(containerStore.getSessionForContainer(created.id));
    } catch (e) {}
    broadcastContainersChanged();
    return getContainerState();
  });

  ipcMain.handle('containers:update', (event, { id, patch } = {}) => {
    containerStore.updateContainer(id, patch || {});
    broadcastContainersChanged();
    return getContainerState();
  });

  ipcMain.handle('containers:delete', async (event, { id } = {}) => {
    const containerId = containerStore.normalizeContainerId(id);
    closeTabsInContainer(containerId);
    try {
      const targetSession = containerStore.getSessionForContainer(containerId);
      await targetSession.clearStorageData();
      try { await targetSession.clearCache(); } catch (e) {}
    } catch (e) {}
    destroyViewPool(containerId);
    containerStore.deleteContainer(containerId);
    broadcastContainersChanged();
    return getContainerState();
  });

  ipcMain.handle('containers:set-site', (event, { url, containerId } = {}) => {
    containerStore.setSiteContainer(url, containerId);
    broadcastContainersChanged();
    return getContainerState();
  });

  ipcMain.handle('containers:clear-data', async (event, { id } = {}) => {
    const containerId = containerStore.normalizeContainerId(id);
    if (containerId === containerStore.DEFAULT_CONTAINER_ID) {
      throw new Error('Use Clear Browsing Data for the default container.');
    }
    if (!containerStore.getContainer(containerId)) throw new Error('Container not found.');
    const targetSession = ensureContainerSessionConfigured(containerId);
    await targetSession.clearStorageData();
    try { await targetSession.clearCache(); } catch (e) {}
    return { ok: true };
  });
};
