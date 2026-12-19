'use strict';

// Glance IPC: opening a glance from the page that owns it (window.open, a
// shift+click on a link), the overlay animation handshake and the small
// message relay the opener needs. The sender checks and bookkeeping live in
// main/glance.js.
const { glanceTarget } = require('../glance');

module.exports = function registerGlanceIpc(deps) {
  const { ipcMain, glance, isForcedGlanceContents } = deps;

  // A pinned or bookmarked tab sends links, popups and redirects to another
  // domain to a glance, even one that would normally keep its own real window.
  const forcedGlanceSender = (sender, url) => {
    if (typeof isForcedGlanceContents === 'function') {
      try { return !!isForcedGlanceContents(sender, url); } catch (e) { return false; }
    }
    if (glance && typeof glance.isForcedGlanceContents === 'function') {
      try { return !!glance.isForcedGlanceContents(sender, url); } catch (e) { return false; }
    }
    return false;
  };
  const pinnedOrBookmarkedSender = (sender) => {
    if (glance && typeof glance.isPinnedOrBookmarkedContents === 'function') {
      try { return !!glance.isPinnedOrBookmarkedContents(sender); } catch (e) { return false; }
    }
    if (typeof isForcedGlanceContents === 'function') {
      try { return !!isForcedGlanceContents(sender, null); } catch (e) { return false; }
    }
    return false;
  };

  // Synchronous: the page's window.open() has to return a handle right away.
  ipcMain.on('glance:open', (event, payload) => {
    const request = payload && typeof payload === 'object' ? payload : {};
    const forced = forcedGlanceSender(event.sender, request.url);
    // A sign-in endpoint needs a real window and window.opener. Answer null so
    // the page's own window.open() runs and the normal window-open handler
    // gives it a real popup window instead of a glance.
    if (!forced && glanceTarget({ url: request.url, features: request.features }) === 'window') {
      event.returnValue = null;
      return;
    }
    const record = glance.open({
      url: request.url,
      features: request.features,
      source: request.source,
      openerContents: event.sender
    });
    event.returnValue = record ? { id: record.id, url: record.url } : null;
  });

  // The page preload asks once per document whether its links must open in a
  // glance, and the main process pushes the same answer when a tab is pinned
  // or bookmarked while it stays loaded.
  ipcMain.on('glance:link-mode', (event) => {
    event.returnValue = pinnedOrBookmarkedSender(event.sender);
  });

  // shift+click in the page, or any link in a pinned/bookmarked tab: the
  // preload stopped the navigation already.
  ipcMain.on('glance:open-link', (event, payload) => {
    glance.open({
      url: payload && payload.url,
      source: payload && payload.source,
      openerContents: event.sender
    });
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

  // The glance page's preload asks for its opener location while it starts.
  // The main process compares the committed page origin with the opener origin
  // and returns the full opener URL only when they match.
  ipcMain.on('glance:opener-location', (event) => {
    const frame = event && event.senderFrame ? event.senderFrame : null;
    if (frame && event.sender && event.sender.mainFrame && frame !== event.sender.mainFrame) {
      event.returnValue = null;
      return;
    }
    const frameUrl = frame && typeof frame.url === 'string' ? frame.url : '';
    const location = typeof glance.openerLocationFor === 'function'
      ? glance.openerLocationFor(event.sender, frameUrl)
      : '';
    event.returnValue = location ? { url: location } : null;
  });

  // The trusted overlay document asks for its initial panel/source geometry
  // and reports when the opening or closing arc has finished.
  ipcMain.on('glance:overlay-init', (event) => {
    event.returnValue = glance.initPayloadFor(event.sender);
  });

  ipcMain.on('glance:overlay-open-done', (event, payload) => {
    glance.overlayOpenDone(payload && payload.id, event.sender);
  });

  ipcMain.on('glance:overlay-close-done', (event, payload) => {
    glance.overlayCloseDone(payload && payload.id, event.sender);
  });

  ipcMain.on('glance:overlay-action', (event, payload) => {
    glance.actionFrom(payload && payload.id, event.sender, payload && payload.action);
  });
};
