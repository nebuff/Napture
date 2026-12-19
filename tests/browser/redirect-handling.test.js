const fs = require('fs');
const path = require('path');
const {
  unwrapRedirectUrl,
  isAuthOrSensitiveUrl,
  parsePopupFeatures,
  isPopupWindowRequest,
  popupWindowBounds
} = require('../../napture/shared-utils');
const { glanceTarget } = require('../../napture/main/glance');

const mainSource = fs.readFileSync(path.join(__dirname, '../../napture/main.js'), 'utf8');

describe('Redirect Handling & Window/Tab Routing Logic', () => {
  describe('unwrapRedirectUrl', () => {
    it('unwraps Google redirect URL using "url" query parameter', () => {
      const input = 'https://www.google.com/url?sa=t&rct=j&q=&esrc=s&source=web&cd=&ved=2ahUKEwi&url=https%3A%2F%2Fgithub.com%2Fnebuff%2FNaptureDEV&usg=AOvVaw2';
      expect(unwrapRedirectUrl(input)).toBe('https://github.com/nebuff/NaptureDEV');
    });

    it('unwraps Google redirect URL using "q" query parameter', () => {
      const input = 'https://www.google.com/url?q=https://en.wikipedia.org/wiki/Earth&sa=U&ved=0ahUKEwi';
      expect(unwrapRedirectUrl(input)).toBe('https://en.wikipedia.org/wiki/Earth');
    });

    it('unwraps redirects across international Google domains', () => {
      expect(unwrapRedirectUrl('https://www.google.co.uk/url?q=https://bbc.com/news')).toBe('https://bbc.com/news');
      expect(unwrapRedirectUrl('https://google.ca/url?url=https%3A%2F%2Fcbc.ca')).toBe('https://cbc.ca');
      expect(unwrapRedirectUrl('https://www.google.de/url?q=https://spiegel.de')).toBe('https://spiegel.de');
      expect(unwrapRedirectUrl('https://www.google.com.au/url?q=https://abc.net.au')).toBe('https://abc.net.au');
    });

    it('unwraps DuckDuckGo redirect URLs ("uddg" parameter)', () => {
      const input = 'https://duckduckgo.com/l/?uddg=https%3A%2F%2Fduckduckgo.com%2Fabout&rut=xyz';
      expect(unwrapRedirectUrl(input)).toBe('https://duckduckgo.com/about');
    });

    it('unwraps DuckDuckGo redirects from DuckDuckGo subdomains', () => {
      const input = 'https://html.duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fpage';
      expect(unwrapRedirectUrl(input)).toBe('https://example.com/page');
    });

    it('ignores look-alike hosts that only contain duckduckgo.com as a substring', () => {
      const target = 'https://evil.example/';
      const build = (host) => `https://${host}/l/?uddg=${encodeURIComponent(target)}`;

      for (const host of ['duckduckgo.com.evil.example', 'evilduckduckgo.com', 'notduckduckgo.com.evil.example']) {
        const input = build(host);
        expect(unwrapRedirectUrl(input)).toBe(input);
      }
    });

    it('preserves normal Google search and homepage URLs unchanged', () => {
      expect(unwrapRedirectUrl('https://www.google.com/search?q=test+query')).toBe('https://www.google.com/search?q=test+query');
      expect(unwrapRedirectUrl('https://www.google.com/')).toBe('https://www.google.com/');
      expect(unwrapRedirectUrl('https://google.com/maps')).toBe('https://google.com/maps');
    });

    it('preserves non-redirect URLs and internal browser URLs', () => {
      expect(unwrapRedirectUrl('https://example.com/some/path')).toBe('https://example.com/some/path');
      expect(unwrapRedirectUrl('napture://welcome')).toBe('napture://welcome');
      expect(unwrapRedirectUrl('about:blank')).toBe('about:blank');
    });

    it('ignores invalid or relative redirect targets to prevent open redirect abuse', () => {
      expect(unwrapRedirectUrl('https://www.google.com/url?q=/localpath')).toBe('https://www.google.com/url?q=/localpath');
      expect(unwrapRedirectUrl('https://www.google.com/url?q=javascript:alert(1)')).toBe('https://www.google.com/url?q=javascript:alert(1)');
      expect(unwrapRedirectUrl('https://www.google.com/url?other=123')).toBe('https://www.google.com/url?other=123');
    });

    it('safely handles non-string and falsy inputs', () => {
      expect(unwrapRedirectUrl(null)).toBeNull();
      expect(unwrapRedirectUrl(undefined)).toBeUndefined();
      expect(unwrapRedirectUrl('')).toBe('');
      expect(unwrapRedirectUrl(12345)).toBe(12345);
    });
  });

  describe('isAuthOrSensitiveUrl', () => {
    it('correctly identifies genuine Google OAuth & Accounts endpoints', () => {
      expect(isAuthOrSensitiveUrl('https://accounts.google.com/o/oauth2/v2/auth?client_id=123')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://accounts.google.com/signin/v2/identifier')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://accounts.google.com/v3/signin/identifier')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://accounts.google.com/ServiceLogin?continue=https...')).toBe(true);
    });

    it('correctly identifies the Sign in with Google picker the button opens', () => {
      // The GSI popup is accounts.google.com/gsi/select; it needs the real
      // window.opener that a popup window carries (issue #121).
      expect(isAuthOrSensitiveUrl('https://accounts.google.com/gsi/select?client_id=123&ux_mode=popup&ui_mode=card')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://accounts.google.com/gsi/iframe/select?client_id=123')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://accounts.google.com/gsi/button?client_id=123')).toBe(true);
    });

    it('correctly identifies other major OAuth identity provider endpoints', () => {
      expect(isAuthOrSensitiveUrl('https://login.microsoftonline.com/common/oauth2/v2.0/authorize')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://login.live.com/oauth20_authorize.srf')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://appleid.apple.com/auth/authorize?client_id=com.app')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://github.com/login/oauth/authorize?client_id=xyz')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://discord.com/oauth2/authorize?client_id=123')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://auth.company.auth0.com/authorize?response_type=code')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://auth.myprovider.com/oauth/authorize?response_type=code')).toBe(true);
      expect(isAuthOrSensitiveUrl('https://sso.myprovider.com/oauth2/authorize')).toBe(true);
    });

    it('NEVER classifies Google search or Google redirect URLs as auth endpoints', () => {
      expect(isAuthOrSensitiveUrl('https://www.google.com/search?q=best+laptops')).toBe(false);
      expect(isAuthOrSensitiveUrl('https://www.google.com/url?sa=t&url=https%3A%2F%2Fexample.com')).toBe(false);
      expect(isAuthOrSensitiveUrl('https://google.com')).toBe(false);
      expect(isAuthOrSensitiveUrl('https://www.google.co.uk')).toBe(false);
    });

    it('NEVER classifies YouTube, normal GitHub pages, or Apple product pages as auth endpoints', () => {
      expect(isAuthOrSensitiveUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);
      expect(isAuthOrSensitiveUrl('https://github.com/nebuff/NaptureDEV')).toBe(false);
      expect(isAuthOrSensitiveUrl('https://github.com/nebuff/NaptureDEV/issues/1')).toBe(false);
      expect(isAuthOrSensitiveUrl('https://www.apple.com/macbook-pro/')).toBe(false);
    });

    it('NEVER misclassifies articles or regular pages containing "login" or "auth" in content paths', () => {
      expect(isAuthOrSensitiveUrl('https://example.com/blog/auth-system-architecture')).toBe(false);
      expect(isAuthOrSensitiveUrl('https://medium.com/@author/login-security-tips')).toBe(false);
      expect(isAuthOrSensitiveUrl('https://wikipedia.org/wiki/OAuth')).toBe(false);
    });

    it('safely handles non-string or malformed inputs', () => {
      expect(isAuthOrSensitiveUrl(null)).toBe(false);
      expect(isAuthOrSensitiveUrl(undefined)).toBe(false);
      expect(isAuthOrSensitiveUrl('')).toBe(false);
      expect(isAuthOrSensitiveUrl('not-a-url')).toBe(false);
    });
  });

  describe('Popup window classification', () => {
    it('treats a window.open() request with geometry as a real window', () => {
      expect(parsePopupFeatures('width=500,height=600,menubar=no')).toEqual({
        requested: true, width: 500, height: 600, left: null, top: null
      });
      expect(isPopupWindowRequest({
        url: 'https://example.com/checkout/popup',
        disposition: 'new-window',
        frameName: '',
        features: 'width=500,height=600,menubar=no'
      })).toBe(true);
    });

    it('recognises the zero-valued legacy features OAuth dialogs still send', () => {
      const gleamAuthFeatures = 'width=780,height=410,toolbar=0,scrollbars=0,status=0,resizable=0,location=0,menuBar=0,left=10,top=10';
      const details = {
        url: 'about:blank',
        disposition: 'new-window',
        frameName: 'gleamAuthWindow',
        features: gleamAuthFeatures
      };
      expect(parsePopupFeatures(gleamAuthFeatures).requested).toBe(true);
      expect(isPopupWindowRequest(details)).toBe(true);
      expect(popupWindowBounds(gleamAuthFeatures)).toEqual({
        width: 780, height: 410, x: 10, y: 10
      });
    });

    it('treats a named browsing context as a real window even without features', () => {
      // Electron reports the same `foreground-tab` disposition here as for a
      // plain target="_blank" click, and window.open() returns null when the
      // open is denied.
      expect(isPopupWindowRequest({
        url: 'https://example.com/redirect',
        disposition: 'foreground-tab',
        frameName: 'gleamAuthWindow',
        features: ''
      })).toBe(true);
    });

    it('treats a blank window the page fills afterwards as a real window', () => {
      // Gleam's OAuth helper opens an empty named window and posts a form into
      // it; an entry flow that keeps the handle needs a window, not a tab.
      expect(isPopupWindowRequest({
        url: 'about:blank',
        disposition: 'foreground-tab',
        frameName: '',
        features: ''
      })).toBe(true);
      expect(isPopupWindowRequest({
        url: '',
        disposition: 'foreground-tab',
        frameName: '',
        features: ''
      })).toBe(true);
    });

    it('keeps a plain target="_blank" click opening in a tab', () => {
      expect(isPopupWindowRequest({
        url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript',
        disposition: 'foreground-tab',
        frameName: '',
        features: ''
      })).toBe(false);
      expect(isPopupWindowRequest({
        url: 'https://example.com/page',
        disposition: 'background-tab',
        frameName: '_blank',
        features: ''
      })).toBe(false);
    });

    it('keeps a featureless window.open(url) in a tab like Chromium does', () => {
      expect(isPopupWindowRequest({
        url: 'https://example.com/page',
        disposition: 'foreground-tab',
        frameName: '',
        features: ''
      })).toBe(false);
      expect(isPopupWindowRequest({
        url: 'https://example.com/page',
        disposition: 'foreground-tab',
        frameName: '_blank',
        features: 'noopener'
      })).toBe(false);
    });

    it('clamps popup geometry instead of trusting the page', () => {
      expect(popupWindowBounds('width=9000,height=1')).toEqual({
        width: 1600, height: 200, x: null, y: null
      });
      expect(popupWindowBounds('')).toEqual({ width: 600, height: 700, x: null, y: null });
    });
  });

  describe('setWindowOpenHandler Dispatch Simulation', () => {
    // Mirrors the routing in napture/main.js: a popup the page keeps a handle to
    // opens in a glance, a request that needs real window chrome keeps its own
    // window, and an ordinary target="_blank" link opens a tab.
    function simulateWindowOpenHandler(details, targetWin) {
      const targetUrl = unwrapRedirectUrl(details.url);
      const isAuthEndpoint = isAuthOrSensitiveUrl(targetUrl) || isAuthOrSensitiveUrl(details.url);

      if (isPopupWindowRequest(details) || isAuthEndpoint) {
        if (glanceTarget(details) === 'window') {
          return { action: 'allow', isPopup: true, isGlance: false, targetUrl };
        }
        return { action: 'deny', isPopup: false, isGlance: true, targetUrl };
      }

      if (targetWin && !targetWin.isDestroyed()) {
        targetWin.webContents.send('open-url-in-new-tab', { url: targetUrl });
      }
      return { action: 'deny', isPopup: false, isGlance: false, targetUrl };
    }

    const liveWindow = () => ({
      isDestroyed: () => false,
      webContents: { send: jest.fn() }
    });

    it('denies window creation and dispatches Google redirects to open-url-in-new-tab with unwrapped URL', () => {
      const mockWin = liveWindow();
      const details = {
        url: 'https://www.google.com/url?sa=t&url=https%3A%2F%2Fgithub.com%2Fnebuff%2FNaptureDEV',
        disposition: 'foreground-tab',
        frameName: '',
        features: ''
      };

      const result = simulateWindowOpenHandler(details, mockWin);

      expect(result.action).toBe('deny');
      expect(result.isPopup).toBe(false);
      expect(mockWin.webContents.send).toHaveBeenCalledWith('open-url-in-new-tab', {
        url: 'https://github.com/nebuff/NaptureDEV'
      });
    });

    it('opens regular target="_blank" links in a new tab, NOT a new window', () => {
      const mockWin = liveWindow();
      const details = {
        url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript',
        disposition: 'foreground-tab',
        frameName: '',
        features: ''
      };

      const result = simulateWindowOpenHandler(details, mockWin);

      expect(result.action).toBe('deny');
      expect(result.isPopup).toBe(false);
      expect(mockWin.webContents.send).toHaveBeenCalledWith('open-url-in-new-tab', {
        url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript'
      });
    });

    it('shows a popup with ordinary geometry in a glance instead of a window', () => {
      const mockWin = liveWindow();
      const details = {
        url: 'https://example.com/checkout/popup',
        disposition: 'new-window',
        frameName: '',
        features: 'width=500,height=600'
      };

      const result = simulateWindowOpenHandler(details, mockWin);

      expect(result.action).toBe('deny');
      expect(result.isGlance).toBe(true);
      expect(result.isPopup).toBe(false);
      expect(mockWin.webContents.send).not.toHaveBeenCalled();
    });

    it('keeps a real window for a blank popup the page fills in afterwards', () => {
      const mockWin = liveWindow();
      const details = {
        url: '',
        disposition: 'new-window',
        frameName: '_blank',
        features: 'popup,width=640,height=760'
      };

      const result = simulateWindowOpenHandler(details, mockWin);

      expect(result.action).toBe('allow');
      expect(result.isPopup).toBe(true);
      expect(result.isGlance).toBe(false);
      expect(mockWin.webContents.send).not.toHaveBeenCalled();

      const blankResult = simulateWindowOpenHandler({
        url: 'about:blank',
        disposition: 'new-window',
        frameName: '',
        features: 'width=500,height=600'
      }, mockWin);
      expect(blankResult.action).toBe('allow');
      expect(blankResult.isPopup).toBe(true);
    });

    it('keeps a real window for a payment page that asks for window chrome', () => {
      const mockWin = liveWindow();
      const details = {
        url: 'https://pay.example.com/checkout',
        disposition: 'new-window',
        frameName: '',
        features: 'width=500,height=600,toolbar=yes,status=yes'
      };

      const result = simulateWindowOpenHandler(details, mockWin);

      expect(result.action).toBe('allow');
      expect(result.isPopup).toBe(true);
      expect(result.isGlance).toBe(false);
    });

    it('keeps the blank named window Gleam opens for its OAuth hand-off, which asks for toolbar and status', () => {
      const mockWin = liveWindow();
      const details = {
        url: 'about:blank',
        disposition: 'foreground-tab',
        frameName: 'gleamAuthWindow',
        features: 'width=780,height=410,toolbar=0,scrollbars=0,status=0,resizable=0,location=0,menuBar=0,left=10,top=10'
      };

      const result = simulateWindowOpenHandler(details, mockWin);

      // toolbar/scrollbars/status/location are window features a glance cannot
      // give it, so this one keeps the old path.
      expect(result.action).toBe('allow');
      expect(result.isPopup).toBe(true);
      expect(mockWin.webContents.send).not.toHaveBeenCalled();
    });

    it('shows a named window without geometry in a glance so window.open() returns a handle', () => {
      const mockWin = liveWindow();
      const details = {
        url: 'https://gleam.io/redirect/entry',
        disposition: 'foreground-tab',
        frameName: 'facebook_share',
        features: ''
      };

      const result = simulateWindowOpenHandler(details, mockWin);

      expect(result.action).toBe('deny');
      expect(result.isGlance).toBe(true);
      expect(mockWin.webContents.send).not.toHaveBeenCalled();
    });

    it('keeps a real window for an OAuth popup that needs a real window handle', () => {
      const mockWin = liveWindow();
      const details = {
        url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test',
        disposition: 'new-window',
        frameName: '',
        features: 'width=520,height=660'
      };

      const result = simulateWindowOpenHandler(details, mockWin);

      expect(result.action).toBe('allow');
      expect(result.isPopup).toBe(true);
      expect(result.isGlance).toBe(false);
      expect(mockWin.webContents.send).not.toHaveBeenCalled();
    });

    it('keeps a real window for the Google sign-in picker opened as a popup', () => {
      const mockWin = liveWindow();
      const details = {
        url: 'https://accounts.google.com/gsi/select?client_id=test&ux_mode=popup',
        disposition: 'new-window',
        frameName: '',
        features: 'width=400,height=500'
      };

      const result = simulateWindowOpenHandler(details, mockWin);

      expect(result.action).toBe('allow');
      expect(result.isPopup).toBe(true);
      expect(result.isGlance).toBe(false);
    });

    it('keeps a real window for an auth endpoint opened as a plain link too', () => {
      const mockWin = liveWindow();
      const details = {
        url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test',
        disposition: 'foreground-tab',
        frameName: '',
        features: ''
      };

      const result = simulateWindowOpenHandler(details, mockWin);
      expect(result.action).toBe('allow');
      expect(result.isPopup).toBe(true);
      expect(result.isGlance).toBe(false);
    });
  });

  describe('main process popup wiring', () => {
    const popupOptionsStart = mainSource.indexOf('function popupWindowOptions(');
    const popupOptionsSource = popupOptionsStart === -1
      ? ''
      : mainSource.slice(popupOptionsStart, mainSource.indexOf('\n}\n', popupOptionsStart) + 3);

    it('sizes and positions the window from the features the page asked for', () => {
      expect(mainSource).toContain('overrideBrowserWindowOptions: popupWindowOptions(details.features, sourceContainerId)');
      expect(popupOptionsSource).toContain('popupWindowBounds(features)');
      expect(popupOptionsSource).toContain('width: bounds.width');
      expect(popupOptionsSource).toContain('height: bounds.height');
    });

    it('keeps the window in the profile that opened it and uses the browser user agent', () => {
      expect(popupOptionsSource).toContain('containerStore.getPartitionForContainer(containerId)');
      expect(popupOptionsSource).toContain('userAgent: cleanUserAgent');
    });

    it('applies the same window-open rules inside a popup', () => {
      expect(mainSource).toContain('childWindow.webContents.setWindowOpenHandler((details) => {');
      expect(mainSource).toContain('isPopupWindowRequest(details) || isAuthEndpoint');
    });
  });

  describe('script-initiated window.open', () => {
    const preloadSource = fs.readFileSync(path.join(__dirname, '../../napture/tab-preload.js'), 'utf8');

    // Gleam's newer auth flow calls window.open(placeholderUrl, '_blank') with
    // no features and keeps the returned window for its postMessage handshake.
    // Electron reports that call exactly like a target="_blank" link click, so
    // the preload has to mark it before the main process can keep a window.
    it('marks script opens so the page keeps a window handle', () => {
      expect(preloadSource).toContain('installGlanceLinks(contextBridge)');
      expect(preloadSource).toContain('executeInMainWorld');
      expect(preloadSource).toContain('__naptureScriptOpen');
    });

    it('only substitutes a feature when the page did not request one', () => {
      expect(preloadSource).toContain("hasFeatures ? features : 'popup'");
    });
  });

  describe('Network-level onBeforeRequest redirect unwrapping', () => {
    function simulateOnBeforeRequest(details) {
      let response = null;
      const callback = (res) => { response = res; };

      if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') {
        const unwrapped = unwrapRedirectUrl(details.url);
        if (unwrapped !== details.url) {
          callback({ redirectURL: unwrapped });
          return response;
        }
      }

      callback({});
      return response;
    }

    it('redirects mainFrame navigation to Google redirect directly to target website', () => {
      const details = {
        url: 'https://www.google.com/url?q=https://wikipedia.org/wiki/Cat&sa=U',
        resourceType: 'mainFrame'
      };

      const res = simulateOnBeforeRequest(details);
      expect(res).toEqual({ redirectURL: 'https://wikipedia.org/wiki/Cat' });
    });

    it('leaves non-redirect navigations untouched', () => {
      const details = {
        url: 'https://www.google.com/search?q=kittens',
        resourceType: 'mainFrame'
      };

      const res = simulateOnBeforeRequest(details);
      expect(res).toEqual({});
    });

    it('does not redirect non-frame resources like images or scripts', () => {
      const details = {
        url: 'https://www.google.com/url?q=https://example.com',
        resourceType: 'image'
      };

      const res = simulateOnBeforeRequest(details);
      expect(res).toEqual({});
    });
  });
});
