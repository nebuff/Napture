'use strict';

// Windows a page opened with window.open() and keeps a handle to.
//
// A child window is a real BrowserWindow with its own renderer and its own
// audio output. It is not part of the tab's WebContentsView, so tearing the tab
// down never reached it: a popup player kept playing after its tab was closed,
// and it also kept Napture alive after the last browser window went away
// (issue #164). The main process tracks each popup against the tab that opened
// it so closing the tab - or quitting - can close them too.
//
// Kept out of main.js so the bookkeeping can be exercised without Electron:
// callers pass plain window objects that answer isDestroyed() and destroy().
function createTabPopupRegistry() {
  const popupsByTab = new Map(); // tabId -> Set<BrowserWindow>

  function forget(tabId, popupWindow) {
    const popups = popupsByTab.get(tabId);
    if (!popups) return;
    popups.delete(popupWindow);
    if (popups.size === 0) popupsByTab.delete(tabId);
  }

  function track(tabId, popupWindow) {
    if (!tabId || !popupWindow) return;
    let popups = popupsByTab.get(tabId);
    if (!popups) {
      popups = new Set();
      popupsByTab.set(tabId, popups);
    }
    popups.add(popupWindow);
    // A popup the page closes itself must not leave a stale entry behind.
    try {
      popupWindow.once('closed', () => forget(tabId, popupWindow));
    } catch (e) {}
  }

  function closeWindow(popupWindow) {
    if (!popupWindow) return;
    try {
      if (typeof popupWindow.isDestroyed === 'function' && popupWindow.isDestroyed()) return;
      popupWindow.destroy();
    } catch (e) {}
  }

  function closeForTab(tabId) {
    const popups = tabId ? popupsByTab.get(tabId) : null;
    if (!popups) return 0;
    popupsByTab.delete(tabId);
    for (const popupWindow of popups) closeWindow(popupWindow);
    return popups.size;
  }

  function closeAll() {
    let closed = 0;
    for (const tabId of Array.from(popupsByTab.keys())) closed += closeForTab(tabId);
    return closed;
  }

  function countForTab(tabId) {
    const popups = tabId ? popupsByTab.get(tabId) : null;
    return popups ? popups.size : 0;
  }

  return { track, closeForTab, closeAll, countForTab };
}

module.exports = { createTabPopupRegistry };
