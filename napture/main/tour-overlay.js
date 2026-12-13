// Lifecycle for the first-run tour overlay.
//
// The tour is a transparent WebContentsView above the window, like the omnibar
// popup and the permission prompt. Each step opens the page or panel it talks
// about, measures the target in that page, and sends the rectangle to the
// overlay. The page draws the shade, the ring and the card from the page data
// block. Nothing here builds HTML from user text.
//
// A step whose target is missing, hidden, or too small falls back to a centred
// card, and a window resize re-measures the current step without losing it.

const fs = require('fs');
const path = require('path');
const tour = require('../tour');

const STEP_TIMEOUT = 6000;
const RESIZE_DELAY = 120;
const SITE_URL = 'https://napture.xyz';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeout) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if (await predicate()) return true;
    } catch (e) {}
    await sleep(120);
  }
  return false;
}

function usableRect(rect) {
  if (!rect) return null;
  const left = Number(rect.left);
  const top = Number(rect.top);
  const width = Number(rect.width);
  const height = Number(rect.height);
  if (![left, top, width, height].every((value) => Number.isFinite(value))) return null;
  if (width <= 2 || height <= 2) return null;
  return { left, top, width, height };
}

// Runs inside the page that owns the target. It scrolls the part into view
// first, so a section low on the Settings page still lands on screen, then
// waits two frames for the scroll to settle before measuring.
async function measureSource(selectors) {
  const list = Array.isArray(selectors) ? selectors : [selectors];
  for (let i = 0; i < list.length; i += 1) {
    let el = null;
    try { el = document.querySelector(list[i]); } catch (e) { el = null; }
    if (!el) continue;
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
    const rect = el.getBoundingClientRect();
    if (rect && rect.width > 2 && rect.height > 2) {
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    }
  }
  return null;
}

function hasSelectorSource(selectors) {
  const list = Array.isArray(selectors) ? selectors : [selectors];
  for (let i = 0; i < list.length; i += 1) {
    let el = null;
    try { el = document.querySelector(list[i]); } catch (e) { el = null; }
    if (el) return true;
  }
  return false;
}

function createTourOverlay(deps) {
  const {
    app,
    WebContentsView,
    ipcMain,
    getSetting,
    setSetting,
    getActiveView,
    getMainWindow,
    hideContextMenu,
    hideOmnibarPopup,
    finishTour
  } = deps;

  // BrowserWindow -> session, and tour webContents id -> its window, so an IPC
  // message can only move the tour it came from.
  const sessions = new Map();
  const owners = new Map();

  function isOpen(win) {
    return !!win && sessions.has(win);
  }

  function activeUrl(win) {
    const view = getActiveView(win);
    if (!view || !view.webContents || view.webContents.isDestroyed()) return '';
    try { return view.webContents.getURL() || ''; } catch (e) { return ''; }
  }

  async function tabHas(view, selectors) {
    try {
      return await view.webContents.executeJavaScript(`(${hasSelectorSource})(${JSON.stringify(selectors)})`);
    } catch (e) {
      return false;
    }
  }

  async function ensureWelcomeTab(win) {
    const current = activeUrl(win).replace(/\/$/, '');
    if (current !== 'napture://welcome') {
      win.webContents.send('open-url-in-new-tab', { url: 'napture://welcome' });
    }
    await waitFor(async () => {
      const view = getActiveView(win);
      if (!view) return false;
      return tabHas(view, ['#sc', '#si']);
    }, STEP_TIMEOUT);
  }

  // Load napture.xyz, then open the three-dot page menu. The menu is a view of
  // its own, so it paints above the tour shade and its options stay readable.
  async function ensureSitePage(win) {
    const normalize = (value) => String(value || '').replace(/\/+$/, '');
    if (normalize(activeUrl(win)) !== SITE_URL) {
      win.webContents.send('open-url-in-new-tab', { url: SITE_URL });
    }
    const ready = await waitFor(async () => {
      const view = getActiveView(win);
      if (!view || !view.webContents || view.webContents.isDestroyed()) return false;
      try { return normalize(view.webContents.getURL()) === SITE_URL; } catch (e) { return false; }
    }, STEP_TIMEOUT);
    if (!ready) return;

    // The button is hidden on the new tab page and appears once the chrome has
    // a real page to act on.
    const actionsVisible = await waitFor(async () => {
      try {
        return await win.webContents.executeJavaScript(
          "(function () { var b = document.getElementById('page-actions-btn'); return !!(b && !b.classList.contains('hidden') && b.getBoundingClientRect().width > 0); })()"
        );
      } catch (e) { return false; }
    }, STEP_TIMEOUT);
    if (!actionsVisible) return;

    await sleep(150);
    try {
      await win.webContents.executeJavaScript(
        "(function () { var b = document.getElementById('page-actions-btn'); if (!b) return false; b.click(); return true; })()"
      );
    } catch (e) {}
    await sleep(300);
  }

  // Click the widget's own button so the real downloads or history popup opens
  // above the tour overlay. The toolbar variants cover layouts where the widget
  // was moved out of the sidebar.
  async function openActionPopup(win, type) {
    try {
      await win.webContents.executeJavaScript(`(function () {
        var b = document.getElementById(${JSON.stringify(type + '-btn')})
          || document.getElementById(${JSON.stringify('toolbar-' + type + '-btn')});
        if (!b) return false;
        b.click();
        return true;
      })()`);
    } catch (e) {}
    await sleep(300);
  }

  async function prepareStep(win, step) {
    if (!step || !step.prepare) return;
    if (step.prepare === 'welcome') {
      await ensureWelcomeTab(win);
      return;
    }
    if (step.prepare === 'downloads' || step.prepare === 'history') {
      await openActionPopup(win, step.prepare);
      return;
    }
    if (step.prepare === 'site') {
      await ensureSitePage(win);
    }
  }

  async function measureStep(win, step) {
    if (!step || !Array.isArray(step.selectors) || step.selectors.length === 0) return null;

    if (step.scope === 'chrome') {
      try {
        return usableRect(await win.webContents.executeJavaScript(
          `(${measureSource})(${JSON.stringify(step.selectors)})`
        ));
      } catch (e) {
        return null;
      }
    }

    const view = getActiveView(win);
    if (!view || !view.webContents || view.webContents.isDestroyed()) return null;

    let rect = null;
    try {
      rect = await view.webContents.executeJavaScript(
        `(${measureSource})(${JSON.stringify(step.selectors)})`
      );
    } catch (e) {
      rect = null;
    }
    if (!usableRect(rect)) return null;

    // Page coordinates are viewport-relative; the view bounds turn them into
    // window coordinates, and the overlay covers the whole window.
    let bounds = { x: 0, y: 0 };
    try { bounds = view.getBounds(); } catch (e) {}
    return usableRect({
      left: rect.left + (bounds.x || 0),
      top: rect.top + (bounds.y || 0),
      width: rect.width,
      height: rect.height
    });
  }

  function sendStep(session, index, rect) {
    try {
      session.view.webContents.send('tour:step', {
        index,
        total: tour.TOUR_STEPS.length,
        rect: rect || null
      });
    } catch (e) {}
    try { session.view.webContents.focus(); } catch (e) {}
  }

  function showStep(win, session, index) {
    if (sessions.get(win) !== session) return;
    if (index < 0) return;
    if (index >= tour.TOUR_STEPS.length) {
      destroy(win, true);
      return;
    }

    // A previous step may have left the page-actions menu or an omnibar popup
    // open; each step opens the surface it talks about.
    if (typeof hideContextMenu === 'function') {
      try { hideContextMenu(win); } catch (e) {}
    }
    if (typeof hideOmnibarPopup === 'function') {
      try { hideOmnibarPopup(win); } catch (e) {}
    }

    session.index = index;
    session.busy = true;
    const step = tour.TOUR_STEPS[index];

    prepareStep(win, step)
      .then(() => measureStep(win, step))
      .then((rect) => {
        if (sessions.get(win) !== session) return;
        session.busy = false;
        sendStep(session, index, rect);
      })
      .catch(() => {
        if (sessions.get(win) !== session) return;
        session.busy = false;
        sendStep(session, index, null);
      });
  }

  function refresh(win) {
    const session = sessions.get(win);
    if (!session || session.busy || session.index < 0) return;
    const step = tour.TOUR_STEPS[session.index];
    measureStep(win, step)
      .then((rect) => {
        if (sessions.get(win) !== session) return;
        sendStep(session, session.index, rect);
      })
      .catch(() => {});
  }

  function destroy(win, seen) {
    const session = sessions.get(win);
    if (!session) return;
    sessions.delete(win);
    try { owners.delete(session.view.webContents.id); } catch (e) {}
    if (session.refreshTimer) clearTimeout(session.refreshTimer);
    if (session.onResize) {
      try { win.removeListener('resize', session.onResize); } catch (e) {}
    }
    try {
      if (win && !win.isDestroyed() && win.contentView) win.contentView.removeChildView(session.view);
    } catch (e) {}
    try {
      if (session.view.webContents && !session.view.webContents.isDestroyed()) session.view.webContents.destroy();
    } catch (e) {}
    if (typeof hideContextMenu === 'function') {
      try { hideContextMenu(win); } catch (e) {}
    }
    if (typeof hideOmnibarPopup === 'function') {
      try { hideOmnibarPopup(win); } catch (e) {}
    }
    if (seen) tour.markTourSeen(setSetting);
  }

  function start(win) {
    if (!win || win.isDestroyed()) return false;
    if (sessions.has(win)) return true;

    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        preload: path.join(__dirname, '..', 'tour-preload.js'),
        nodeIntegration: false,
        contextIsolation: true
      }
    });
    view.setBackgroundColor('#00000000');

    const bounds = win.getContentBounds();
    view.setBounds({ x: 0, y: 0, width: bounds.width, height: bounds.height });
    win.contentView.addChildView(view);

    const session = { view, index: -1, busy: false, refreshTimer: null, onResize: null };
    sessions.set(win, session);
    owners.set(view.webContents.id, { win, session });

    const htmlPath = path.join(app.getPath('userData'), 'tour.html');
    try {
      fs.writeFileSync(htmlPath, tour.buildTourPage(), 'utf8');
      // The page is loaded from userData, so its script goes next to the HTML.
      fs.writeFileSync(
        path.join(app.getPath('userData'), 'tour-page.js'),
        fs.readFileSync(path.join(__dirname, '..', 'pages', 'tour-page.js'), 'utf8'),
        'utf8'
      );
      // The card opts into the alpha-safe blur filter, which has to load as a
      // sibling file because the page policy allows no inline scripts.
      fs.writeFileSync(
        path.join(app.getPath('userData'), 'alpha-safe-blur.js'),
        fs.readFileSync(path.join(__dirname, '..', 'alpha-safe-blur.js'), 'utf8'),
        'utf8'
      );
    } catch (e) {
      console.error('Failed to write the tour page:', e);
      destroy(win, false);
      return false;
    }

    session.onResize = () => {
      if (sessions.get(win) !== session || win.isDestroyed()) return;
      const next = win.getContentBounds();
      try { view.setBounds({ x: 0, y: 0, width: next.width, height: next.height }); } catch (e) {}
      if (session.refreshTimer) clearTimeout(session.refreshTimer);
      session.refreshTimer = setTimeout(() => refresh(win), RESIZE_DELAY);
    };
    win.on('resize', session.onResize);
    win.once('closed', () => destroy(win, false));

    // Settings can live in its own window, so bring the window that owns the
    // tour to the front before the first step appears.
    try {
      if (win.isMinimized()) win.restore();
      win.focus();
    } catch (e) {}

    view.webContents.loadFile(htmlPath)
      .then(() => {
        if (sessions.get(win) === session) showStep(win, session, 0);
      })
      .catch((err) => {
        console.error('[Tour] Failed to load the overlay:', err);
        destroy(win, false);
      });

    return true;
  }

  // Only a profile that just left setup gets the tour, and never when the app
  // was opened with a URL. Existing profiles are marked onboarded without the
  // pending flag, so an update does not start it.
  function maybeStartTour(win, options) {
    if (!win || win.isDestroyed()) return false;
    let complete = false;
    let pending = false;
    try { complete = getSetting(tour.TOUR_COMPLETE_KEY, false) === true; } catch (e) {}
    try { pending = getSetting(tour.TOUR_PENDING_KEY, false) === true; } catch (e) {}
    if (!tour.shouldStartTour({
      tourComplete: complete,
      tourPending: pending,
      openedWithUrl: !!(options && options.openedWithUrl)
    })) return false;
    return start(win);
  }

  ipcMain.on('tour:step-request', (event, index) => {
    const owner = owners.get(event.sender.id);
    if (!owner || owner.session.busy) return;
    const target = Number(index);
    if (!Number.isFinite(target)) return;
    showStep(owner.win, owner.session, Math.trunc(target));
  });

  ipcMain.on('tour:skip', (event) => {
    const owner = owners.get(event.sender.id);
    if (!owner) return;
    destroy(owner.win, true);
  });

  ipcMain.on('tour:finish', (event) => {
    const owner = owners.get(event.sender.id);
    if (!owner) return;
    const win = owner.win;
    destroy(win, true);
    // `finishTour` closes the napture.xyz demo tab and opens the thank-you
    // window; skipping simply leaves the browser as it was.
    if (win && !win.isDestroyed() && typeof finishTour === 'function') {
      try { finishTour(win); } catch (e) {}
    }
  });

  tour.registerTourIpc({
    ipcMain,
    replay: () => {
      const win = getMainWindow();
      if (!win || win.isDestroyed()) return false;
      return start(win);
    }
  });

  return {
    start,
    stop: (win) => destroy(win, false),
    maybeStartTour,
    isOpen
  };
}

module.exports = createTourOverlay;
