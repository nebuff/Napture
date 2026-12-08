// Grimoire link IPC. The link engine owns discovery, pairing and the signed
// notebook requests; this module only forwards channel calls and opens the
// shelf in the browser window (the settings window has no tabs of its own).

function describeError(err) {
  const code = String((err && err.message) || err || 'grimoire-error');
  if (/grimoire-not-linked/.test(code)) return 'grimoire-not-linked';
  if (/grimoire-rejected/.test(code)) return 'grimoire-rejected';
  if (/grimoire-code-invalid/.test(code)) return 'grimoire-code-invalid';
  if (/grimoire-pair-proof|grimoire-pair-refused/.test(code)) return 'grimoire-pair-refused';
  if (/grimoire-device-missing/.test(code)) return 'grimoire-device-missing';
  if (/grimoire-http-5/.test(code)) return 'grimoire-offline';
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ENOTFOUND|timeout|socket hang up/.test(code)) {
    return 'grimoire-offline';
  }
  return code.slice(0, 80);
}

module.exports = function registerGrimoireIpc(deps) {
  const { ipcMain, link, getMainWindow } = deps;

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

  ipcMain.handle('grimoire:page', wrap(async (event, payload) => {
    const { linkId, notebookId, page, layer } = payload || {};
    return link.getPage(String(linkId || ''), String(notebookId || ''), page, String(layer || ''));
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
