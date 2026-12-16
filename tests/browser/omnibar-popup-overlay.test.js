// Test suite for omnibar popup overlays and click dismissals
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

describe('Omnibar Popup WebContentsView Overlay (Downloads & History)', () => {
  const mainJsPath = path.join(__dirname, '../../napture/main.js');
  const preloadJsPath = path.join(__dirname, '../../napture/preload.js');
  const rendererJsPath = path.join(__dirname, '../../napture/renderer/renderer.js');
  const popupHtmlPath = path.join(__dirname, '../../napture/renderer/omnibar-popup.html');
  const popupJsPath = path.join(__dirname, '../../napture/renderer/omnibar-popup.js');

  let mainJsContent;
  let preloadJsContent;
  let rendererJsContent;
  let popupHtmlContent;
  let popupJsContent;

  beforeAll(() => {
    mainJsContent = require('./helpers/main-source').readMainSource();
    preloadJsContent = fs.readFileSync(preloadJsPath, 'utf8');
    rendererJsContent = fs.readFileSync(rendererJsPath, 'utf8');
    popupHtmlContent = fs.readFileSync(popupHtmlPath, 'utf8');
    popupJsContent = fs.readFileSync(popupJsPath, 'utf8');
  });

  describe('Overlay Files & Structure', () => {
    it('creates omnibar-popup.html with proper styles and containers', () => {
      expect(fs.existsSync(popupHtmlPath)).toBe(true);
      expect(popupHtmlContent).toContain('../newebx/chrome/userChrome.css');
      expect(popupHtmlContent).toContain('id="popup-container"');
      expect(popupHtmlContent).toContain('omnibar-popup.js');
    });

    it('creates omnibar-popup.js with controllers for downloads and history', () => {
      expect(fs.existsSync(popupJsPath)).toBe(true);
      expect(popupJsContent).toContain('window.showPopup');
      expect(popupJsContent).toContain('window.hidePopup');
      expect(popupJsContent).toContain('renderDownloadsView');
      expect(popupJsContent).toContain('renderHistoryView');
      expect(popupJsContent).toContain('setOmnibarPopupHeight');
      expect(popupJsContent).toContain('omnibarPopupAction');
    });
  });

  describe('Main Process Overlay Lifecycle & Z-Ordering', () => {
    it('defines initOmnibarPopupOverlay, showOmnibarPopup, and hideOmnibarPopup in main.js', () => {
      expect(mainJsContent).toContain('function initOmnibarPopupOverlay(');
      expect(mainJsContent).toContain('function showOmnibarPopup(');
      expect(mainJsContent).toContain('function hideOmnibarPopup(');
    });

    it('initializes omnibar popup overlay during window creation', () => {
      expect(mainJsContent).toMatch(/createWarmWindow[\s\S]*?initOmnibarPopupOverlay\(win,\s*state\)/);
      expect(mainJsContent).toMatch(/createBrowserWindow[\s\S]*?initOmnibarPopupOverlay\(win,\s*state\)/);
    });

    it('re-appends state.omnibarPopupView to win.contentView to ensure it renders above active webContents', () => {
      // In switch-tab
      expect(mainJsContent).toMatch(/ipcMain\.on\('switch-tab'[\s\S]*?win\.contentView\.addChildView\(state\.omnibarPopupView\)/);
      // In navigate
      expect(mainJsContent).toMatch(/ipcMain\.on\('navigate'[\s\S]*?win\.contentView\.addChildView\(state\.omnibarPopupView\)/);
    });

    it('includes state.omnibarPopupView in isExcludedView and getWindowFromWebContents', () => {
      expect(mainJsContent).toContain('state.omnibarPopupView && !state.omnibarPopupView.webContents.isDestroyed() && state.omnibarPopupView.webContents === contents');
      expect(mainJsContent).toContain('state.omnibarPopupView && !state.omnibarPopupView.webContents.isDestroyed() && state.omnibarPopupView.webContents === webContents');
    });

    it('dismisses omnibar popup on page-clicked, tab switch, and Escape', () => {
      expect(mainJsContent).toMatch(/ipcMain\.on\('page-clicked'[\s\S]*?dismissPagePopups\(win\)/);
      expect(mainJsContent).toMatch(/function dismissPagePopups\(win\)[\s\S]*?hideOmnibarPopup\(win\)/);
      expect(mainJsContent).toMatch(/ipcMain\.on\('switch-tab'[\s\S]*?hideOmnibarPopup\(win\)/);
      expect(mainJsContent).toMatch(/key === 'Escape'[\s\S]*?hideOmnibarPopup\(focusedWindow\)/);
    });

    it('registers IPC handlers for toggle-omnibar-popup, hide-omnibar-popup, set-omnibar-popup-height, and omnibar-popup-action', () => {
      expect(mainJsContent).toContain("ipcMain.on('toggle-omnibar-popup'");
      expect(mainJsContent).toContain("ipcMain.on('hide-omnibar-popup'");
      expect(mainJsContent).toContain("ipcMain.on('set-omnibar-popup-height'");
      expect(mainJsContent).toContain("ipcMain.on('omnibar-popup-action'");
    });
  });

  describe('CSP and favicon hardening', () => {
    function createOverlayHarness({ history = [], downloads = [] } = {}) {
      const createOverlays = require('../../napture/main/overlays');
      const executeJavaScript = jest.fn(() => Promise.resolve());
      const view = {
        webContents: { isDestroyed: () => false, executeJavaScript },
        setBounds: jest.fn(),
        setIgnoreMouseEvents: jest.fn(),
        setBackgroundColor: jest.fn()
      };
      const state = { omnibarPopupView: view, isOmnibarPopupViewLoaded: true };
      const win = {
        isDestroyed: () => false,
        contentView: { children: [], addChildView: jest.fn(), removeChildView: jest.fn() },
        getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
        webContents: { isDestroyed: () => false, send: jest.fn() },
        state
      };
      const escapeHtml = (str) => String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');

      const overlays = createOverlays({
        WebContentsView: jest.fn(),
        ipcMain: { on: jest.fn(), handle: jest.fn() },
        path,
        MENU_GEOMETRY: { width: 300, submenuGap: 4 },
        menuOuterHeight: () => 200,
        menuOuterWidth: () => 0,
        menuDepth: () => 0,
        menuChainWidth: () => 0,
        browserWindows: new Set(),
        nativeTheme: {},
        searchHistory: () => history,
        sitePalette: { POPUP_TOKENS: [] },
        siteData: {},
        permissionPrompts: {},
        getDesignSystemCss: () => '',
        escapeHtml,
        t: (key) => key,
        getAppLang: () => 'en-US',
        getDownloadHistory: () => downloads,
        getMainWindow: () => win,
        getWindowFromWebContents: () => win,
        getWindowState: (target) => target.state,
        getActiveView: () => null,
        bringGlanceToFront: () => {},
        isGlanceContents: () => false,
        hideExtensionPopup: () => {},
        resolveStoredThemeColor: () => null,
        isWelcomeUrl: () => false,
        recordSitePermission: () => {},
        storedPermissionDecision: () => null,
        grantEphemeralPermission: () => {},
        hasEphemeralPermission: () => false,
        getContextMenuActions: () => new Map(),
        setContextMenuTarget: () => {}
      });

      function render(type) {
        executeJavaScript.mockClear();
        overlays.showOmnibarPopup(win, type, { left: 900, right: 1100, top: 8, bottom: 48 }, false);
        const script = executeJavaScript.mock.calls[0][0];
        const start = script.indexOf('const args = ') + 'const args = '.length;
        const end = script.indexOf(';\n', start);
        return JSON.parse(script.slice(start, end))[0];
      }

      return { render };
    }

    function popupDocument(html) {
      return new JSDOM(`<!DOCTYPE html><body>${html}</body>`).window.document;
    }

    it('removes inline scripts from the popup CSP and uses an explicit script-src', () => {
      const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(popupHtmlContent)[1];
      const directives = {};
      for (const part of csp.split(';')) {
        const tokens = part.trim().split(/\s+/);
        if (tokens[0]) directives[tokens[0]] = tokens.slice(1).join(' ');
      }

      expect(directives['default-src']).toBe("'self'");
      expect(directives['script-src']).toBe("'self'");
      expect(directives['script-src']).not.toContain('unsafe-inline');
      expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
      const scriptTags = popupHtmlContent.match(/<script\b[^>]*>/gi) || [];
      expect(scriptTags.length).toBeGreaterThan(0);
      for (const tag of scriptTags) expect(tag).toContain('src=');
    });

    it('rejects unsafe history favicons and escapes the attribute value', () => {
      const malicious = [
        'data:image/png;base64,AAAA" onerror="window.__pwned=1',
        'data:image/svg+xml,<svg onload="window.__pwned=1">',
        'data:text/html,<script>window.__pwned=1</script>',
        'javascript:window.__pwned=1'
      ];

      for (const favicon_url of malicious) {
        const { render } = createOverlayHarness({
          history: [{ title: 'Evil', url: 'https://evil.example', favicon_url }]
        });
        const html = render('history');
        const doc = popupDocument(html);
        const img = doc.querySelector('img');

        expect(html).not.toContain('window.__pwned');
        expect(doc.querySelectorAll('img')).toHaveLength(1);
        expect(img.getAttribute('src')).toContain('google.com/s2/favicons');
        expect(img.getAttribute('onerror')).toBe("this.style.display='none'");
      }
    });

    it('escapes quotes in an allowed https history favicon', () => {
      const favicon_url = 'https://cdn.example/icon.png" onerror="window.__pwned=1';
      const { render } = createOverlayHarness({
        history: [{ title: 'Evil', url: 'https://evil.example', favicon_url }]
      });
      const html = render('history');
      const doc = popupDocument(html);
      const img = doc.querySelector('img');

      expect(html).toContain('&quot;');
      expect(html).not.toContain('src="https://cdn.example/icon.png" onerror=');
      expect(html).not.toContain('onerror="window.__pwned');
      expect(img.getAttribute('src')).toBe(favicon_url);
      expect(img.getAttribute('onerror')).toBe("this.style.display='none'");
    });

    it('keeps a safe raster data favicon in the history menu', () => {
      const favicon_url = 'data:image/png;base64,iVBORw0KGgo=';
      const { render } = createOverlayHarness({
        history: [{ title: 'Icon', url: 'https://icon.example', favicon_url }]
      });

      const img = popupDocument(render('history')).querySelector('img');

      expect(img.getAttribute('src')).toBe(favicon_url);
    });

    it('escapes and filters download iconUrl values', () => {
      const malicious = 'https://cdn.example/dl.png" onerror="window.__pwned=1';
      const { render } = createOverlayHarness({
        downloads: [{ id: 'd1', name: 'file.zip', completed: true, iconUrl: malicious }]
      });
      const html = render('downloads');
      const img = popupDocument(html).querySelector('img');

      expect(html).toContain('&quot;');
      expect(html).not.toContain('onerror="window.__pwned');
      expect(img.getAttribute('onerror')).toBeNull();
      expect(img.getAttribute('src')).toBe(malicious);

      const { render: renderData } = createOverlayHarness({
        downloads: [{ id: 'd2', name: 'bad.zip', completed: true, iconUrl: 'data:image/png;base64,AA" onerror="window.__pwned=1' }]
      });
      const dataHtml = renderData('downloads');
      expect(dataHtml).not.toContain('window.__pwned');
      expect(popupDocument(dataHtml).querySelector('img')).toBeNull();
    });
  });

  describe('Preload Bridge Exposure', () => {
    it('exposes all omnibar overlay methods on window.naptureAPI', () => {
      expect(preloadJsContent).toContain('toggleOmnibarPopup:');
      expect(preloadJsContent).toContain('hideOmnibarPopup:');
      expect(preloadJsContent).toContain('setOmnibarPopupHeight:');
      expect(preloadJsContent).toContain('omnibarPopupAction:');
      expect(preloadJsContent).toContain('onOmnibarPopupAction:');
    });
  });

  describe('Renderer Integration', () => {
    it('calls window.naptureAPI.toggleOmnibarPopup on downloads and history button clicks', () => {
      expect(rendererJsContent).toMatch(/toggleOmnibarDownloadsPopup[\s\S]*?window\.naptureAPI\.toggleOmnibarPopup/);
      expect(rendererJsContent).toMatch(/toggleOmnibarHistoryPopup[\s\S]*?window\.naptureAPI\.toggleOmnibarPopup/);
    });

    it('dismisses overlay popup on click outside in renderer', () => {
      expect(rendererJsContent).toMatch(/document\.addEventListener\('click'[\s\S]*?window\.naptureAPI\.hideOmnibarPopup\(\)/);
    });

    it('handles actions from overlay popup via onOmnibarPopupAction', () => {
      expect(rendererJsContent).toContain('window.naptureAPI.onOmnibarPopupAction');
    });

    it('wires sidebar downloads button to toggleOmnibarDownloadsPopup', () => {
      expect(rendererJsContent).toMatch(/item\.id === 'downloads-btn'[\s\S]*?toggleOmnibarDownloadsPopup\(btn\)/);
    });

    it('loads self-contained data URL and applies right-click menu look in main.js', () => {
      expect(mainJsContent).toContain('data:text/html;charset=utf-8,');
      //
      //
      expect(popupJsContent).toContain("popupT('show_all_downloads')");
    });
  });
});
