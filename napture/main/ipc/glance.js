'use strict';

// Glance IPC: opening a glance from the page that owns it (window.open, a
// shift+click on a link) and the small message relay the opener needs. The
// sender checks and the window bookkeeping live in main/glance.js.
module.exports = function registerGlanceIpc(deps) {
  const { ipcMain, glance } = deps;

  // Synchronous: the page's window.open() has to return a handle right away.
  ipcMain.on('glance:open', (event, payload) => {
    const record = glance.open({
      url: payload && payload.url,
      features: payload && payload.features,
      openerContents: event.sender
    });
    event.returnValue = record ? { id: record.id, url: record.url } : null;
  });

  // shift+click in the page: the preload stopped the navigation already.
  ipcMain.on('glance:open-link', (event, payload) => {
    glance.open({ url: payload && payload.url, openerContents: event.sender });
  });

  ipcMain.on('glance:close', (event, payload) => {
    glance.closeFrom(payload && payload.id, event.sender);
  });

  ipcMain.on('glance:focus', (event, payload) => {
    glance.focusFrom(payload && payload.id, event.sender);
  });

  ipcMain.on('glance:post', (event, payload) => {
    glance.postToGlance(payload && payload.id, event.sender, payload || {});
  });

  ipcMain.on('glance:to-opener', (event, payload) => {
    glance.postToOpener(payload && payload.id, event.sender, payload || {});
  });

  ipcMain.on('glance:navigate', (event, payload) => {
    glance.navigateFrom(payload && payload.id, event.sender, payload && payload.url);
  });
};
