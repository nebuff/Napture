// Grimoire link IPC. The link engine owns discovery, pairing and the signed
// notebook requests; this module only forwards channel calls and opens the
// shelf in the browser window (the settings window has no tabs of its own).

const path = require('path');

function describeError(err) {
  const code = String((err && err.message) || err || 'grimoire-error');
  // The terminal is where a failure can be read in full: the page only gets a short code, and
  // "not reachable" for everything would hide what the Kindle actually said.
  console.warn('[grimoire]', code.slice(0, 200));
  if (/grimoire-not-linked/.test(code)) return 'grimoire-not-linked';
  if (/grimoire-unpaired/.test(code)) return 'grimoire-unpaired';
  if (/grimoire-rejected/.test(code)) return 'grimoire-rejected';
  if (/grimoire-link-off/.test(code)) return 'grimoire-link-off';
  if (/grimoire-live-refused/.test(code)) return 'grimoire-live-refused';
  if (/grimoire-live-timeout/.test(code)) return 'grimoire-live-timeout';
  if (/grimoire-pair-no-card/.test(code)) return 'grimoire-pair-no-card';
  if (/grimoire-pair-locked/.test(code)) return 'grimoire-pair-locked';
  if (/grimoire-pdf-offline/.test(code)) return 'grimoire-pdf-offline';
  if (/grimoire-code-invalid/.test(code)) return 'grimoire-code-invalid';
  if (/grimoire-pdf-too-big|grimoire-http-413/.test(code)) return 'grimoire-pdf-too-big';
  if (/grimoire-pdf-busy/.test(code)) return 'grimoire-pdf-busy';
  if (/grimoire-pdf-no-room/.test(code)) return 'grimoire-pdf-no-room';
  if (/grimoire-pdf-slow/.test(code)) return 'grimoire-pdf-slow';
  if (/grimoire-pdf-invalid|grimoire-pdf-missing|grimoire-pdf-empty|grimoire-http-415/.test(code)) return 'grimoire-pdf-missing';
  if (/grimoire-pair-proof|grimoire-pair-refused/.test(code)) return 'grimoire-pair-refused';
  if (/grimoire-device-missing/.test(code)) return 'grimoire-device-missing';
  if (/grimoire-http-5/.test(code)) return 'grimoire-offline';
  if (/grimoire-bad-live-page|grimoire-no-window/.test(code)) return 'grimoire-offline';
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ENOTFOUND|timeout|socket hang up/.test(code)) {
    return 'grimoire-offline';
  }
  return code.slice(0, 80);
}

// The pane's rectangle in the page's CSS pixels: a rectangle the view can be placed from, whatever
// a page that measured nothing sends.
function paneRect(rect) {
  const num = (value) => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : 0);
  const out = {
    x: num(rect && rect.x),
    y: num(rect && rect.y),
    width: Math.max(1, num(rect && rect.width)),
    height: Math.max(1, num(rect && rect.height))
  };
  return out;
}

module.exports = function registerGrimoireIpc(deps) {
  const { ipcMain, link, live, getMainWindow, dialog } = deps;

  const wrap = (fn) => async (...args) => {
    try {
      return { ok: true, ...(await fn(...args)) };
    } catch (err) {
      return { ok: false, error: describeError(err) };
    }
  };

  ipcMain.handle('grimoire:status', () => link.getStatus());

  ipcMain.handle('grimoire:discover', wrap(async () => link.discover({ timeoutMs: 1800 })));

  ipcMain.handle('grimoire:pair-begin', wrap(async (event, deviceId) => {
    return link.beginPairing(String(deviceId || ''));
  }));

  ipcMain.handle('grimoire:pair-finish', wrap(async (event, code) => {
    return link.finishPairing(String(code || ''));
  }));

  ipcMain.handle('grimoire:unlink', wrap(async (event, linkId) => {
    return link.unlink(String(linkId || ''));
  }));

  ipcMain.handle('grimoire:manifest', wrap(async (event, payload) => {
    const { linkId, force } = payload || {};
    const manifest = await link.getManifest(String(linkId || ''), { force: !!force });
    return { manifest };
  }));

  ipcMain.handle('grimoire:thumbnail', wrap(async (event, payload) => {
    const { linkId, notebookId, revision } = payload || {};
    return link.getThumbnail(String(linkId || ''), String(notebookId || ''), String(revision || ''));
  }));

  ipcMain.handle('grimoire:folder-face', wrap(async (event, payload) => {
    const { linkId, path: folderPath, version } = payload || {};
    return link.getFolderFace(String(linkId || ''), String(folderPath || ''), String(version || ''));
  }));

  ipcMain.handle('grimoire:page', wrap(async (event, payload) => {
    const { linkId, notebookId, page, layer } = payload || {};
    return link.getPage(String(linkId || ''), String(notebookId || ''), page, String(layer || ''));
  }));

  // Live view: the Kindle's own /live page, in a native view over the pane the page measured
  // (main/grimoire-live.js). The Kindle mints a session for this computer, so the page asks the
  // Kindle for its streams itself: the same page, speed and controls a browser gets at /live.
  const liveLinks = new Map(); // the page that hosts Live view -> its link id
  const liveOpens = new Map(); // the page that hosts Live view -> the open it is waiting for
  const watched = new Set();
  let openSerial = 0;

  // A tab going away (closed, crashed) takes its Live view with it, and tells the Kindle.
  const watchSender = (sender) => {
    if (watched.has(sender.id)) return;
    watched.add(sender.id);
    sender.once('destroyed', () => {
      watched.delete(sender.id);
      const id = liveLinks.get(sender.id);
      liveLinks.delete(sender.id);
      if (id) link.stopLive(id);
    });
  };

  ipcMain.handle('grimoire:live-page-open', wrap(async (event, payload) => {
    const { linkId, rect } = payload || {};
    const id = String(linkId || '');
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (!win) throw new Error('grimoire-no-window');
    const token = ++openSerial;
    liveOpens.set(event.sender.id, token);
    const current = () => liveOpens.get(event.sender.id) === token;
    // The Kindle asks its user first, then takes a moment to start its streams: the page says
    // which it is waiting for, and a page left meanwhile stops the asking.
    const page = await link.livePage(id, {
      onState: (state) => {
        if (!current()) return;
        try { event.sender.send('grimoire:live-page-state', { state }); } catch (e) {}
      },
      cancelled: () => !current()
    });
    // A Live view closed while its page was being fetched never puts its view up.
    if (!page || !current()) return { started: false };
    watchSender(event.sender);
    liveLinks.set(event.sender.id, id);
    await live.open({ win, owner: event.sender, ...page, rect: paneRect(rect) });
    return { started: true };
  }));

  ipcMain.handle('grimoire:live-page-rect', (event, rect) => {
    live.place(event.sender, paneRect(rect));
    return { ok: true };
  });

  // Leaving Live view hangs up now, not when the Kindle's wait for a viewer runs out.
  ipcMain.handle('grimoire:live-page-close', wrap(async (event, linkId) => {
    liveOpens.delete(event.sender.id);
    live.close(event.sender);
    const id = String(linkId || '') || liveLinks.get(event.sender.id) || '';
    liveLinks.delete(event.sender.id);
    if (id) link.stopLive(id);
    return { stopped: !!id };
  }));

  ipcMain.handle('grimoire:cache', wrap(async (event, linkId) => {
    return { cache: await link.getCacheStatus(String(linkId || '')) };
  }));

  // Adding a PDF is a native pick then a streamed, signed send; nothing is held in memory.
  ipcMain.handle('grimoire:add-pdf', wrap(async (event, linkId) => {
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    const options = {
      title: 'Add a PDF to the Kindle',
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (picked.canceled || !picked.filePaths || !picked.filePaths.length) return { canceled: true };
    const file = picked.filePaths[0];
    // The page says "Sending" only from here: clicking the button opens a picker, and until a file
    // is chosen nothing is being sent.
    try { event.sender.send('grimoire:add-pdf-picked', { name: path.basename(file) }); } catch (e) {}
    const sent = await link.sendPdf(String(linkId || ''), file);
    return { ...sent, name: path.basename(file) };
  }));

  ipcMain.handle('grimoire:open-shelf', () => {
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (!win || win.isDestroyed()) return { ok: false, error: 'grimoire-no-window' };
    try {
      win.webContents.send('open-url-in-new-tab', { url: 'napture://grimoire' });
      win.focus();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: describeError(err) };
    }
  });
};
