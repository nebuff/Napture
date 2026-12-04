// In-app popup IPC: the popup window, its opener channel and navigation. The
// popup records and view layout are owned by the main process.
module.exports = function registerInAppPopupIpc(deps) {
  const {
    ipcMain,
    getWindowFromWebContents,
    isAuthOrSensitiveUrl,
    openInAppPopup,
    inAppPopupById,
    popupUrlOrigin,
    notifyInAppPopupOpener,
    destroyInAppPopup
  } = deps;

  ipcMain.on('napture-popup:open', (event, payload) => {
    const openerContents = event.sender;
    const win = getWindowFromWebContents(openerContents);
    const url = payload && typeof payload.url === 'string' ? payload.url.trim() : '';
    // A sign-in popup belongs to the page that opened it: the identity provider
    // hands the result back through `window.opener`, and Google's Sign in with
    // Google picker (`accounts.google.com/gsi/select`) needs a real window there.
    // A view drawn inside the Napture window can only offer the stand-in from
    // popup-preload, which left the picker on an empty grey card (issue #121).
    // Answering null lets the page's own window.open() run, and
    // setWindowOpenHandler already keeps auth endpoints in a real popup window
    // with a real opener.
    if (isAuthOrSensitiveUrl(url)) {
      event.returnValue = null;
      return;
    }
    const popup = openInAppPopup(win, openerContents, payload || {});
    event.returnValue = popup ? { id: popup.id, url: popup.url } : null;
  });

  ipcMain.on('napture-popup:post', (event, payload) => {
    const popup = inAppPopupById(payload && payload.id);
    if (!popup || popup.closed || popup.openerContents !== event.sender) return;
    const contents = popup.contentView && popup.contentView.webContents;
    if (!contents || contents.isDestroyed()) return;
    const openerUrl = popup.openerContents.getURL ? popup.openerContents.getURL() : '';
    try {
      contents.send('napture-popup:deliver', {
        data: payload.data,
        origin: popupUrlOrigin(openerUrl)
      });
    } catch (e) {}
  });

  ipcMain.on('napture-popup:to-opener', (event, payload) => {
    const popup = inAppPopupById(payload && payload.id);
    if (!popup || popup.closed) return;
    const contents = popup.contentView && popup.contentView.webContents;
    if (!contents || contents.isDestroyed() || contents !== event.sender) return;
    notifyInAppPopupOpener(popup, {
      hasData: true,
      data: payload.data,
      origin: popupUrlOrigin(contents.getURL())
    });
  });

  ipcMain.on('napture-popup:close', (event, payload) => {
    const popup = inAppPopupById(payload && payload.id);
    if (!popup || popup.closed) return;
    const fromOpener = popup.openerContents === event.sender;
    const fromPopup = popup.contentView && popup.contentView.webContents === event.sender;
    const fromFrame = popup.backdropView && popup.backdropView.webContents === event.sender;
    if (!fromOpener && !fromPopup && !fromFrame) return;
    destroyInAppPopup(popup);
  });

  ipcMain.on('napture-popup:focus', (event, payload) => {
    const popup = inAppPopupById(payload && payload.id);
    if (!popup || popup.closed || popup.openerContents !== event.sender) return;
    try { popup.contentView.webContents.focus(); } catch (e) {}
  });

  ipcMain.on('napture-popup:navigate', (event, payload) => {
    const popup = inAppPopupById(payload && payload.id);
    if (!popup || popup.closed || popup.openerContents !== event.sender) return;
    const target = payload && typeof payload.url === 'string' ? payload.url : '';
    if (!/^https?:/i.test(target)) return;
    try { popup.contentView.webContents.loadURL(target).catch(() => {}); } catch (e) {}
  });
};
