// Live view, hosted: the Kindle serves its own Live view page (the page a browser opens at
// http://<kindle>:<port>/live, with live.js and live.css built into Grimoire), and Napture shows it
// in a native view over the grimoire page's pane. Nothing is re-drawn in the page: the page's own
// script talks to the Kindle directly, with the session the Kindle minted for this link, so it is
// exactly as quick as Share's page and has every control it has (fit, monitor mode, warmth, the pen
// dot, latency, recording).
//
// The view floats above the grimoire page, so it is placed from the pane's rectangle as that page
// reports it (CSS pixels of the tab's own viewport), turned into the window's coordinates with the
// tab's view bounds and zoom, and clipped to the tab: sync() re-places or hides it whenever the tab,
// the window or the pane changes.

const { WebContentsView, session } = require('electron');

// One in-memory session per page that hosts a Live view: its cookie is the Kindle's session, and it
// is gone with the view (nothing is written to disk).
const PARTITION_PREFIX = 'grimoire-live-';

function sameOrigin(url, origin) {
  try {
    return new URL(String(url)).origin === new URL(origin).origin;
  } catch (e) {
    return false;
  }
}

function createGrimoireLive({ getActiveView, log }) {
  const entries = new Map(); // the page that asked -> { win, ownerId, view, rect, origin }
  // A page or a window is watched once, however often Live view is opened on it.
  const watchedOwners = new WeakSet();
  const watchedWindows = new WeakSet();
  // Opening takes a round trip to the Kindle, and the page can be left while it runs: an open whose
  // page has closed since never puts its view up.
  const opens = new Map();
  const stamp = (owner) => {
    const next = (opens.get(owner.id) || 0) + 1;
    opens.set(owner.id, next);
    return next;
  };

  function tabFor(entry) {
    const win = entry.win;
    if (!win || win.isDestroyed()) return null;
    const active = getActiveView(win);
    if (!active || !active.webContents || active.webContents.isDestroyed()) return null;
    return active.webContents.id === entry.ownerId ? active : null;
  }

  // The pane, in the window's coordinates, clipped to the tab showing it. The pane can be scrolled
  // out of the viewport, in which case there is nothing to show.
  function frameFor(entry) {
    const tab = tabFor(entry);
    if (!tab || !entry.rect || !entry.view) return null;
    let zoom = 1;
    try { zoom = tab.webContents.getZoomFactor() || 1; } catch (e) {}
    const bounds = tab.getBounds();
    const left = Math.round(bounds.x + entry.rect.x * zoom);
    const top = Math.round(bounds.y + entry.rect.y * zoom);
    const right = left + Math.round(entry.rect.width * zoom);
    const bottom = top + Math.round(entry.rect.height * zoom);
    const x = Math.max(bounds.x, left);
    const y = Math.max(bounds.y, top);
    const width = Math.min(bounds.x + bounds.width, right) - x;
    const height = Math.min(bounds.y + bounds.height, bottom) - y;
    if (!(width > 1) || !(height > 1)) return null;
    return { x, y, width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  }

  function apply(entry) {
    if (!entry.view || entry.view.webContents.isDestroyed()) return;
    const frame = frameFor(entry);
    if (!frame) {
      if (typeof entry.view.setVisible === 'function') {
        try { entry.view.setVisible(false); } catch (e) {}
      }
      return;
    }
    try { entry.view.setBounds(frame); } catch (e) {}
    if (typeof entry.view.setVisible === 'function') {
      try { entry.view.setVisible(true); } catch (e) {}
    }
  }

  function tell(entry, channel, value) {
    try {
      if (!entry.owner.isDestroyed()) entry.owner.send(channel, value);
    } catch (e) {}
  }

  function close(owner) {
    const id = owner && owner.id;
    if (id) stamp(owner);
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    const { win, view } = entry;
    try {
      if (win && !win.isDestroyed() && win.contentView && win.contentView.children.includes(view)) {
        win.contentView.removeChildView(view);
      }
    } catch (e) {}
    try { view.webContents.close(); } catch (e) {
      try { view.webContents.destroy(); } catch (err) {}
    }
    try { entry.session.clearStorageData(); } catch (e) {}
  }

  /**
   * Shows the Kindle's Live view page in the pane the page just measured. The Kindle has already
   * minted the session (link.livePage): it goes in the view's own session as a cookie, and the page
   * loads /live from the Kindle itself.
   */
  async function open({ win, owner, origin, path, cookie, rect }) {
    if (!win || win.isDestroyed() || !owner || owner.isDestroyed()) return;
    close(owner);
    const generation = stamp(owner);
    const partition = PARTITION_PREFIX + win.id + '-' + owner.id;
    const ses = session.fromPartition(partition);
    await ses.cookies.set({
      url: origin + '/',
      name: cookie.name,
      value: cookie.value,
      path: '/',
      httpOnly: true,
      sameSite: 'strict'
    });
    if (opens.get(owner.id) !== generation) return;
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    view.setBackgroundColor('#0b0b10');
    if (typeof view.setBorderRadius === 'function') view.setBorderRadius(12);
    if (typeof view.setVisible === 'function') view.setVisible(false);
    view.setBounds({ x: 0, y: 0, width: 1, height: 1 });
    const entry = { win, owner, ownerId: owner.id, session: ses, view, rect, origin };
    entries.set(owner.id, entry);

    // The view shows the Kindle's own page and nothing else: it opens no window, and a navigation
    // or a redirect to anywhere but the Kindle's origin is refused (the page may still reload).
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const stayOnKindle = (event, url) => {
      if (!sameOrigin((event && event.url) || url, origin)) event.preventDefault();
    };
    view.webContents.on('will-navigate', stayOnKindle);
    view.webContents.on('will-redirect', stayOnKindle);

    // Escape inside the page leaves Live view, as it does on the page itself: the pane's own page
    // never sees a key pressed while the view has focus.
    view.webContents.on('before-input-event', (event, input) => {
      if (input && input.type === 'keyDown' && input.key === 'Escape') {
        tell(entry, 'grimoire:live-page-escape');
      }
    });
    view.webContents.on('did-fail-load', (e, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3: aborted (a navigation replaced it)
      log('Grimoire Live view: the page did not load:', description, code);
      tell(entry, 'grimoire:live-page-failed');
      close(owner);
    });
    view.webContents.on('render-process-gone', () => {
      tell(entry, 'grimoire:live-page-failed');
      close(owner);
    });
    if (!watchedOwners.has(owner)) {
      watchedOwners.add(owner);
      owner.once('destroyed', () => close(owner));
    }
    if (!watchedWindows.has(win)) {
      watchedWindows.add(win);
      win.once('closed', () => close(owner));
    }

    if (win.contentView && !win.contentView.children.includes(view)) {
      win.contentView.addChildView(view);
    }
    apply(entry);
    view.webContents.loadURL(origin + path).catch((err) => {
      log('Grimoire Live view: could not open the page:', String((err && err.message) || err));
      tell(entry, 'grimoire:live-page-failed');
      close(owner);
    });
  }

  function place(owner, rect) {
    const entry = entries.get(owner && owner.id);
    if (!entry || !rect) return;
    entry.rect = rect;
    apply(entry);
  }

  // Called whenever a window re-lays out (a tab switch, a resize): the pane moved with the tab, or
  // the tab showing is another one and the view goes out of sight.
  function sync(win) {
    for (const entry of entries.values()) {
      if (entry.win === win) apply(entry);
    }
  }

  return { open, place, close, sync };
}

module.exports = { createGrimoireLive };
