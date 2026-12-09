// Grimoire link IPC. The link engine (grimoire-link.js) owns discovery, pairing, the encrypted sessions
// and the local copy; this module checks who is asking and with what, forwards the call, and opens the
// shelf in the browser window (the settings window has no tabs of its own). No channel ever returns a
// pairing record, a key or a session secret: the link keeps those in the main process.

const path = require('path');
const { fileURLToPath } = require('url');
const { errorInfo } = require('../../grimoire-link');

// Napture's own failures that the page has a text for; anything else passes as a short code.
const KNOWN_ERRORS = new Set([
  'grimoire-not-linked',
  'grimoire-locked',
  'grimoire-key-unreadable',
  'grimoire-no-keystore',
  'grimoire-basic-text',
  'grimoire-device-missing',
  'grimoire-pair-none',
  'grimoire-bad-request',
  'grimoire-page-missing',
  'grimoire-pdf-too-big'
]);

/**
 * What the page is told about a failure: the module's own code and English sentence for a protocol
 * failure (`{ error: 'grimoire-<code>', message }`), or one of Napture's codes, whose text the page
 * takes from i18n.
 */
function describeError(err) {
  const info = errorInfo(err);
  // The terminal is where a failure can be read in full (a LinkError's detail holds no key, number or name).
  console.warn('[grimoire]', (info.error + (err && err.detail ? ' (' + err.detail + ')' : '')).slice(0, 200));
  if (info.message) return info;
  const code = info.error;
  if (KNOWN_ERRORS.has(code)) return { error: code };
  if (/grimoire-pdf-missing|grimoire-pdf-empty/.test(code)) return { error: 'grimoire-pdf-missing' };
  if (/grimoire-no-window/.test(code)) return { error: 'grimoire-offline' };
  return { error: code.slice(0, 80) };
}

// Every argument is checked for its type and size before it reaches the link: a string within its
// limit (missing is empty), an object payload, or an error back to the page. Nothing is coerced.
function str(value, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) throw new Error('grimoire-bad-request');
  return value;
}

function payloadOf(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('grimoire-bad-request');
  return value;
}

function pageNumber(value) {
  if (!Number.isInteger(value) || value < 1 || value > 100000) throw new Error('grimoire-bad-request');
  return value;
}

function layerOf(value) {
  const layer = str(value, 8);
  if (layer && layer !== 'ink' && layer !== 'paper') throw new Error('grimoire-bad-request');
  return layer;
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

// The ne:// hosts Napture serves itself, as tab-preload.js lists them before it gives a page the bridge.
const NE_INTERNAL_HOSTS = ['', 'welcome', 'start', 'newtab', 'settings', 'history', 'about', 'keyboard', 'shortcuts', 'logo', 'error'];

// Whether a message comes from one of the link's own pages: a page Napture serves itself, by the
// rule tab-preload.js uses before it gives a page the bridge, or the settings window's own file.
// It is read from the frame that sent the message, as the main process knows it, so a web page,
// or a frame inside one of Napture's pages, is refused even if it reached the channel.
function isLinkPage(frame, settingsFile) {
  if (!frame) return false;
  let url;
  try {
    if (frame.parent) return false;
    url = new URL(String(frame.url || ''));
  } catch (e) {
    return false;
  }
  if (url.protocol === 'napture:') return true;
  if (url.protocol === 'ne:') return NE_INTERNAL_HOSTS.includes(url.hostname.toLowerCase());
  if (url.protocol !== 'file:' || !settingsFile) return false;
  try {
    const file = path.resolve(fileURLToPath(url));
    const settings = path.resolve(settingsFile);
    return process.platform === 'win32' ? file.toLowerCase() === settings.toLowerCase() : file === settings;
  } catch (e) {
    return false;
  }
}

module.exports = function registerGrimoireIpc(deps) {
  const { ipcMain, link, live, getMainWindow, dialog, settingsFile } = deps;

  // Every channel here acts for the paired Kindle (pairing, its notebooks, Live view, a PDF to
  // send), so each one answers only the link's own pages.
  const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
    if (!isLinkPage(event && event.senderFrame, settingsFile)) {
      console.warn('[grimoire] refused', channel, 'from a page Napture does not serve');
      return { ok: false, error: 'grimoire-forbidden' };
    }
    return fn(event, ...args);
  });

  const wrap = (fn) => async (...args) => {
    try {
      return { ok: true, ...(await fn(...args)) };
    } catch (err) {
      return { ok: false, ...describeError(err) };
    }
  };

  // A page that goes away (closed, crashed) takes what it started with it: its pairing attempt, its
  // Live view and its PDF offer, and it stops watching its Kindle. One 'destroyed' listener per page.
  const goneHandlers = new Map(); // page id -> { what -> run }
  const whenGone = (sender, what, run) => {
    let entry = goneHandlers.get(sender.id);
    if (!entry) {
      entry = new Map();
      goneHandlers.set(sender.id, entry);
      sender.once('destroyed', () => {
        goneHandlers.delete(sender.id);
        for (const fn of entry.values()) {
          try { fn(); } catch (e) {}
        }
      });
    }
    entry.set(what, run);
  };

  handle('grimoire:status', () => link.getStatus());

  handle('grimoire:discover', wrap(async () => link.discover({ timeoutMs: 1800 })));

  // Pairing by comparing a number (section 5 of the link protocol): one attempt per press of Pair,
  // owned by the page that pressed it; only that page reveals, confirms or cancels it.
  handle('grimoire:pair-begin', wrap(async (event, deviceId) => {
    const owner = event.sender.id;
    whenGone(event.sender, 'pair', () => link.pairCancel({ owner }));
    return link.pairBegin(str(deviceId, 64), { owner });
  }));

  handle('grimoire:pair-reveal', wrap(async (event) => link.pairReveal({ owner: event.sender.id })));

  handle('grimoire:pair-confirm', wrap(async (event) => link.pairConfirm({ owner: event.sender.id })));

  handle('grimoire:pair-cancel', wrap(async (event) => link.pairCancel({ owner: event.sender.id })));

  handle('grimoire:unlink', wrap(async (event, linkId) => {
    return link.unlink(str(linkId, 64));
  }));

  // The page shows a Kindle (or stops showing it): while it does, the link holds an events request
  // there, so a change on the Kindle reaches the shelf at once.
  handle('grimoire:watch', wrap(async (event, payload) => {
    const { linkId, on } = payloadOf(payload);
    const owner = event.sender.id;
    whenGone(event.sender, 'watch', () => link.watch('', false, owner));
    return link.watch(str(linkId, 64), on === true, owner);
  }));

  handle('grimoire:manifest', wrap(async (event, payload) => {
    const { linkId, force } = payloadOf(payload);
    const manifest = await link.getManifest(str(linkId, 64), { force: force === true });
    return { manifest };
  }));

  handle('grimoire:thumbnail', wrap(async (event, payload) => {
    const { linkId, notebookId, revision } = payloadOf(payload);
    return link.getThumbnail(str(linkId, 64), str(notebookId, 128), str(revision, 128));
  }));

  handle('grimoire:folder-face', wrap(async (event, payload) => {
    const { linkId, path: folderPath, version } = payloadOf(payload);
    return link.getFolderFace(str(linkId, 64), str(folderPath, 256), str(version, 256));
  }));

  handle('grimoire:page', wrap(async (event, payload) => {
    const { linkId, notebookId, page, layer } = payloadOf(payload);
    return link.getPage(str(linkId, 64), str(notebookId, 128), pageNumber(page), layerOf(layer));
  }));

  // Live view: the Kindle's own /live page, in a native view over the pane the page measured
  // (main/grimoire-live.js). The Kindle asks its user each time, then issues a token for this
  // computer, which the view's own session carries: the same page, speed and controls a browser gets.
  const liveLinks = new Map(); // the page that hosts Live view -> its link id
  const liveOpens = new Map(); // the page that hosts Live view -> the open it is waiting for

  // Leaving Live view (or the page going) hangs up now: the asking stops, and the Kindle is told.
  const leaveLive = (sender) => {
    const open = liveOpens.get(sender.id);
    liveOpens.delete(sender.id);
    if (open) open.controller.abort();
    const id = liveLinks.get(sender.id) || (open && open.linkId) || '';
    liveLinks.delete(sender.id);
    return id;
  };

  handle('grimoire:live-page-open', wrap(async (event, payload) => {
    const { linkId, rect } = payloadOf(payload);
    const id = str(linkId, 64);
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (!win) throw new Error('grimoire-no-window');
    const previous = liveOpens.get(event.sender.id);
    if (previous) previous.controller.abort();
    const open = { linkId: id, controller: new AbortController() };
    liveOpens.set(event.sender.id, open);
    whenGone(event.sender, 'live', () => {
      const left = leaveLive(event.sender);
      if (left) link.stopLive(left);
    });
    const current = () => liveOpens.get(event.sender.id) === open;
    // The Kindle asks its user first, then takes a moment to start its streams: the page says
    // which it is waiting for, and a page left meanwhile stops the asking.
    const page = await link.livePage(id, {
      onState: (state) => {
        if (!current()) return;
        try { event.sender.send('grimoire:live-page-state', { state }); } catch (e) {}
      },
      signal: open.controller.signal
    });
    if (!page || !current()) {
      // A Live view closed just as the Kindle allowed it: the token it issued goes again at once.
      if (page) link.stopLive(id);
      return { started: false };
    }
    liveLinks.set(event.sender.id, id);
    await live.open({ win, owner: event.sender, ...page, rect: paneRect(rect) });
    return { started: true };
  }));

  handle('grimoire:live-page-rect', (event, rect) => {
    live.place(event.sender, paneRect(rect));
    return { ok: true };
  });

  handle('grimoire:live-page-close', wrap(async (event, linkId) => {
    const named = str(linkId, 64);
    const left = leaveLive(event.sender);
    live.close(event.sender);
    const id = named || left;
    if (id) link.stopLive(id);
    return { stopped: !!id };
  }));

  handle('grimoire:cache', wrap(async (event, linkId) => {
    return { cache: await link.getCacheStatus(str(linkId, 64)) };
  }));

  // Adding a PDF is a native pick, then an offer the Kindle's user answers, then a streamed, sealed
  // send; nothing is held in memory. While the Kindle asks, the page offers Cancel.
  const pdfSends = new Map(); // the page -> the AbortController of its PDF offer

  handle('grimoire:add-pdf', wrap(async (event, linkId) => {
    const id = str(linkId, 64);
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    const options = {
      title: 'Add a PDF to the Kindle',
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (picked.canceled || !picked.filePaths || !picked.filePaths.length) return { canceled: true };
    const file = picked.filePaths[0];
    const name = path.basename(file);
    // The page says "Sending" only from here: clicking the button opens a picker, and until a file
    // is chosen nothing is being sent.
    try { event.sender.send('grimoire:add-pdf-picked', { name }); } catch (e) {}
    const controller = new AbortController();
    const earlier = pdfSends.get(event.sender.id);
    if (earlier) earlier.abort();
    pdfSends.set(event.sender.id, controller);
    whenGone(event.sender, 'pdf', () => {
      const running = pdfSends.get(event.sender.id);
      pdfSends.delete(event.sender.id);
      if (running) running.abort();
    });
    try {
      const sent = await link.sendPdf(id, file, {
        onState: (state) => {
          try { event.sender.send('grimoire:add-pdf-state', { state, name }); } catch (e) {}
        },
        signal: controller.signal
      });
      // (the name the Kindle kept, which is what its new notebook is called)
      return { size: sent.size, name: sent.name || name };
    } finally {
      if (pdfSends.get(event.sender.id) === controller) pdfSends.delete(event.sender.id);
    }
  }));

  // Cancel while the Kindle asks about the PDF: the offer is withdrawn and the question goes.
  handle('grimoire:add-pdf-cancel', wrap(async (event) => {
    const controller = pdfSends.get(event.sender.id);
    if (controller) controller.abort();
    return { cancelled: !!controller };
  }));

  handle('grimoire:open-shelf', () => {
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (!win || win.isDestroyed()) return { ok: false, error: 'grimoire-no-window' };
    try {
      win.webContents.send('open-url-in-new-tab', { url: 'napture://grimoire' });
      win.focus();
      return { ok: true };
    } catch (err) {
      return { ok: false, ...describeError(err) };
    }
  });
};
