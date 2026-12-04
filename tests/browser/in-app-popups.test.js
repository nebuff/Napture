const fs = require('fs');
const path = require('path');
const { authPopupLayout } = require('../../napture/shared-utils');

const read = (file) => fs.readFileSync(path.join(__dirname, '../../napture', file), 'utf8');

describe('In-app popups', () => {
  const mainSource = read('main.js') + read('main/ipc/window-controls.js') + read('main/ipc/in-app-popups.js');
  const tabPreload = read('tab-preload.js');
  const popupPreload = read('popup-preload.js');
  const chromePreload = read('popup-chrome-preload.js');
  const framePage = read('renderer/auth-popup.html');

  describe('authPopupLayout', () => {
    const viewport = { x: 0, y: 80, width: 1200, height: 800 };

    it('centers the card inside the page area, under the browser chrome', () => {
      const layout = authPopupLayout(viewport, { width: 520, height: 660 });
      expect(layout.card.width).toBe(520);
      expect(layout.card.height).toBe(660);
      expect(layout.card.x).toBe(340);
      expect(layout.card.y).toBe(80 + 70);
    });

    it('keeps the card small enough to leave the page visible', () => {
      const layout = authPopupLayout({ x: 0, y: 0, width: 600, height: 500 }, { width: 1400, height: 1200 });
      expect(layout.card.width).toBe(568);
      expect(layout.card.height).toBe(468);
      expect(layout.card.x + layout.card.width).toBeLessThanOrEqual(600);
      expect(layout.card.y + layout.card.height).toBeLessThanOrEqual(500);
    });

    it('never collapses a popup the page asked to be tiny', () => {
      const layout = authPopupLayout(viewport, { width: 120, height: 90 });
      expect(layout.card.width).toBe(300);
      expect(layout.card.height).toBe(320);
    });

    it('puts the page directly below the header, inside the card', () => {
      const layout = authPopupLayout(viewport, { width: 520, height: 660 });
      expect(layout.content.y).toBe(layout.card.y + layout.headerHeight);
      expect(layout.content.x).toBe(layout.card.x + 1);
      expect(layout.content.width).toBe(layout.card.width - 2);
      expect(layout.content.height).toBe(layout.card.height - layout.headerHeight - 1);
      expect(layout.header.x).toBe(layout.card.x);
      expect(layout.header.width).toBe(layout.card.width);
    });

    it('falls back to a usable card when the caller has no geometry', () => {
      const layout = authPopupLayout(null, null);
      expect(layout.card.width).toBeGreaterThan(0);
      expect(layout.card.height).toBeGreaterThan(0);
      expect(Number.isFinite(layout.card.x)).toBe(true);
    });
  });

  describe('main process wiring', () => {
    it('opens the popup as views inside the window instead of a new window', () => {
      expect(mainSource).toContain("ipcMain.on('napture-popup:open'");
      expect(mainSource).toContain('win.contentView.addChildView(backdropView)');
      expect(mainSource).toContain('win.contentView.addChildView(contentView)');
      expect(mainSource).not.toContain('new BrowserWindow(popupWindowOptions');
    });

    it('shares the opener session so cookies and callbacks line up', () => {
      expect(mainSource).toContain('session: openerContents.session');
    });

    it('leaves sign-in popups to a real window so they keep their opener', () => {
      // Google's Sign in with Google picker (accounts.google.com/gsi/select)
      // reads window.opener and renders an empty card when it only has the
      // preload's stand-in, so auth popups never become in-app views.
      const handlerStart = mainSource.indexOf("ipcMain.on('napture-popup:open'");
      const handlerSource = mainSource.slice(handlerStart, mainSource.indexOf('});', handlerStart) + 3);
      expect(handlerSource).toContain('isAuthOrSensitiveUrl(url)');
      expect(handlerSource).toContain('event.returnValue = null');
      expect(handlerSource.indexOf('isAuthOrSensitiveUrl(url)')).toBeLessThan(handlerSource.indexOf('openInAppPopup(win'));
    });

    it('relays messages between the opener and the popup page', () => {
      expect(mainSource).toContain("ipcMain.on('napture-popup:post'");
      expect(mainSource).toContain("ipcMain.on('napture-popup:to-opener'");
      expect(mainSource).toContain('hasData: true');
      expect(mainSource).toContain('closed: true');
    });

    it('repositions the card when the window or page area changes', () => {
      expect(mainSource).toContain('if (state.inAppPopup) layoutInAppPopup(state.inAppPopup);');
      expect(mainSource).toContain("win.on('resize', popup.resizeHandler)");
      expect(mainSource).toContain('destroyInAppPopupsForWindow(win)');
    });

    it('closes the popup with Escape and with its close button', () => {
      expect(mainSource).toContain("input.key === 'Escape'");
      expect(chromePreload).toContain("ipcRenderer.send('napture-popup:close'");
      expect(framePage).toContain('id="close"');
    });
  });

  describe('page-facing stand-ins', () => {
    it('hands the opener a handle it can close, poll and post to', () => {
      expect(tabPreload).toContain("exposeInMainWorld('__napturePopupBridge'");
      expect(tabPreload).toContain('get closed()');
      expect(tabPreload).toContain('postMessage(data, targetOrigin)');
      expect(tabPreload).toContain('bridgeApi.close(id)');
    });

    it('resolves a relative popup URL against the page before opening it', () => {
      // Gleam's giveaway opens "/contestant_backdoor/.../placeholder/twitchtv".
      expect(tabPreload).toContain('new URL(rawUrl, document.baseURI).href');
      expect(tabPreload).toContain("!/^https?:/i.test(absoluteUrl)");
    });

    it('keeps anchor clicks out of the popup path', () => {
      // Only window.open goes through the bridge; the marker is still applied so
      // the main process can tell a script open from a link click.
      expect(tabPreload).toContain('if (!wantsOwnWindow && bridgeApi)');
      expect(tabPreload).toContain('const NO_WINDOW_TARGETS');
      expect(tabPreload).toContain("markedOpen.__naptureScriptOpen = true");
    });

    it('answers window.opener in the popup page', () => {
      expect(popupPreload).toContain("Object.defineProperty(window, 'opener'");
      expect(popupPreload).toContain("window.close = function");
      expect(popupPreload).toContain("napture-popup:to-opener");
    });

    it('delivers messages with the source the receivers compare against', () => {
      expect(popupPreload).toContain("Object.defineProperty(event, 'source', { value: standIn");
      expect(tabPreload).toContain("Object.defineProperty(event, 'source', { value: entry.handle");
    });
  });
});
