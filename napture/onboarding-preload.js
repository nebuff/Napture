// Preload for the standalone first-run setup window. The page is written to
// userData, so it only receives the bridge it needs: save the choices, run an
// import with the shared importer window, and ask the main process to close
// this window.
const { contextBridge, ipcRenderer } = require('electron');

// `setup` keeps the importer's usual window and progress UI, but stops it from
// opening a browser window: setup has its own window to return to.
const SETUP = { setup: true };

contextBridge.exposeInMainWorld('naptureOnboarding', {
  complete: (choices) => ipcRenderer.invoke('complete-onboarding', choices),
  finish: (choices) => ipcRenderer.invoke('onboarding:finish', choices),
  importBrowserData: (browser, types) => ipcRenderer.invoke(
    'import-browser-data',
    browser,
    Object.assign({}, types, SETUP)
  ),
  importBookmarksFile: () => ipcRenderer.invoke('import-bookmarks-file', null, SETUP),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  closeWindow: () => ipcRenderer.send('onboarding:close')
});
