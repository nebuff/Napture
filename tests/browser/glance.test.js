// The glance window: the small window that shows a link or a login popup over
// the tab that opened it. These tests run without a display, in the same style
// as tests/browser/tab-popups.test.js: the controller takes plain objects that
// answer the little of BrowserWindow/WebContentsView it uses.
const fs = require('fs');
const path = require('path');

const {
  createGlanceController,
  clampGlanceBounds,
  rememberedGlanceBounds,
  glanceMemoryFrom,
  glanceAddress,
  glanceTarget,
  needsOwnWindow,
  GLANCE_DEFAULT_WIDTH,
  GLANCE_DEFAULT_HEIGHT,
  GLANCE_HEADER_HEIGHT,
  GLANCE_SETTINGS_KEY
} = require('../../napture/main/glance');

const read = (file) => fs.readFileSync(path.join(__dirname, '../../napture', file), 'utf8');
const exists = (file) => fs.existsSync(path.join(__dirname, '../../napture', file));

function makeEmitter(target = {}) {
  const listeners = new Map();
  target.on = (event, fn) => {
    const list = listeners.get(event) || [];
    list.push(fn);
    listeners.set(event, list);
    return target;
  };
  target.once = (event, fn) => {
    const wrapped = (...args) => {
      target.removeListener(event, wrapped);
      fn(...args);
    };
    return target.on(event, wrapped);
  };
  target.removeListener = (event, fn) => {
    const list = listeners.get(event) || [];
    const index = list.indexOf(fn);
    if (index !== -1) list.splice(index, 1);
    return target;
  };
  target.emit = (event, ...args) => {
    for (const fn of (listeners.get(event) || []).slice()) fn(...args);
  };
  target.listenerCount = (event) => (listeners.get(event) || []).length;
  return target;
}

function makeWebContents(extra = {}) {
  const contents = makeEmitter({
    destroyed: false,
    sent: [],
    windowOpenHandler: null,
    session: extra.session || { name: 'default' },
    setWindowOpenHandler(fn) { this.windowOpenHandler = fn; },
    isDestroyed() { return this.destroyed; },
    destroy() { this.destroyed = true; this.emit('destroyed'); },
    send(channel, payload) { this.sent.push({ channel, payload }); },
    setUserAgent: jest.fn(),
    focus: jest.fn(),
    loadURL: jest.fn(() => Promise.resolve()),
    getURL() { return extra.url || ''; },
    getTitle() { return extra.title || ''; }
  });
  return contents;
}

function makeHarness(overrides = {}) {
  const createdWindows = [];
  const createdViews = [];
  const settings = {};

  const EmitterWindow = makeEmitter({});
  class FakeBrowserWindow {
    constructor(options) {
      makeEmitter(this);
      this.options = options || {};
      this.bounds = {
        x: this.options.x || 0,
        y: this.options.y || 0,
        width: this.options.width || 480,
        height: this.options.height || 640
      };
      this.destroyed = false;
      this.shown = false;
      this.webContents = makeWebContents();
      this.contentView = {
        children: [],
        addChildView: (view) => { this.contentView.children.push(view); },
        removeChildView: (view) => {
          const index = this.contentView.children.indexOf(view);
          if (index !== -1) this.contentView.children.splice(index, 1);
        }
      };
      createdWindows.push(this);
    }
    getBounds() { return Object.assign({}, this.bounds); }
    setBounds(next) {
      this.bounds = Object.assign({}, next);
      this.emit('resize');
    }
    getContentBounds() { return Object.assign({}, this.bounds); }
    isDestroyed() { return this.destroyed; }
    loadFile(file, loadOptions) {
      this.loadedFile = { file, loadOptions };
      return Promise.resolve();
    }
    show() { this.shown = true; }
    focus() { this.focused = true; }
    destroy() {
      this.destroyed = true;
      this.emit('closed');
    }
  }
  void EmitterWindow;

  class FakeWebContentsView {
    constructor(options) {
      this.options = options || {};
      this.bounds = null;
      this.background = null;
      this.webContents = makeWebContents({
        session: this.options.webPreferences && this.options.webPreferences.session
      });
      createdViews.push(this);
    }
    setBounds(bounds) { this.bounds = Object.assign({}, bounds); }
    setBackgroundColor(color) { this.background = color; }
    setBorderRadius() {}
  }

  const host = makeEmitter({
    destroyed: false,
    bounds: { x: 100, y: 50, width: 1200, height: 800 },
    webContents: makeWebContents(),
    isDestroyed() { return this.destroyed; },
    getContentBounds() { return Object.assign({}, this.bounds); }
  });

  const opener = makeWebContents({ url: 'https://shop.example.com/account' });
  const controller = createGlanceController(Object.assign({
    BrowserWindow: FakeBrowserWindow,
    WebContentsView: FakeWebContentsView,
    path,
    nativeTheme: { shouldUseDarkColors: true },
    getSetting: (key, fallback) => (key in settings ? settings[key] : fallback),
    setSetting: (key, value) => { settings[key] = value; },
    getWindowByTabId: () => host,
    getWindowFromWebContents: () => host,
    findTabIdForWebContents: () => 'tab-1',
    flushSession: jest.fn(),
    getUserAgent: () => 'Mozilla/5.0 Test',
    log: () => {}
  }, overrides));

  return { controller, host, opener, createdWindows, createdViews, settings };
}

describe('glance geometry', () => {
  it('opens at 480 x 640 inside the browser window', () => {
    const bounds = clampGlanceBounds({ x: 0, y: 0, width: 1200, height: 800 }, {});
    expect(bounds.width).toBe(GLANCE_DEFAULT_WIDTH);
    expect(bounds.height).toBe(GLANCE_DEFAULT_HEIGHT);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(1200);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(800);
  });

  it('clamps a window that would sit outside the browser window', () => {
    const bounds = clampGlanceBounds({ x: 100, y: 50, width: 800, height: 600 }, { x: 5000, y: -400, width: 480, height: 640 });
    expect(bounds.x).toBeLessThanOrEqual(100 + 800 - bounds.width);
    expect(bounds.x).toBeGreaterThanOrEqual(100);
    expect(bounds.y).toBe(50 + 16);
  });

  it('never shrinks the window below its minimum, even on a small browser window', () => {
    const bounds = clampGlanceBounds({ x: 0, y: 0, width: 200, height: 200 }, { width: 10, height: 10 });
    expect(bounds.width).toBeGreaterThanOrEqual(320);
    expect(bounds.height).toBeGreaterThanOrEqual(360);
  });

  it('reopens with the size and offset the user last used', () => {
    const host = { x: 0, y: 0, width: 1200, height: 900 };
    const first = rememberedGlanceBounds(host, {});
    expect(first.width).toBe(GLANCE_DEFAULT_WIDTH);
    expect(first.x + first.width).toBeLessThan(1200);
    expect(first.x).toBeGreaterThan(600);

    const restored = rememberedGlanceBounds(host, { width: 640, height: 720, offsetX: 80, offsetY: 120 });
    expect(restored).toEqual({ x: 80, y: 120, width: 640, height: 720 });
  });

  it('stores the size and the offset, not an absolute screen position', () => {
    const memory = glanceMemoryFrom({ x: 340, y: 90, width: 520, height: 600 }, { x: 100, y: 50, width: 1200, height: 800 });
    expect(memory).toEqual({ width: 520, height: 600, offsetX: 240, offsetY: 40 });
    // The same record lands in the right place in a window that moved.
    expect(rememberedGlanceBounds({ x: 700, y: 20, width: 1200, height: 800 }, memory)).toEqual({
      x: 940, y: 60, width: 520, height: 600
    });
  });
});

describe('glance address', () => {
  it('shows the site name, the path and a lock for https', () => {
    const address = glanceAddress('https://www.accounts.example.com/login/step-2?x=1');
    expect(address.siteName).toBe('accounts.example.com');
    expect(address.path).toBe('/login/step-2?x=1');
    expect(address.secure).toBe(true);
  });

  it('does not claim a secure connection for http', () => {
    const address = glanceAddress('http://example.com/a');
    expect(address.secure).toBe(false);
    expect(address.siteName).toBe('example.com');
  });

  it('survives a page with no usable URL', () => {
    expect(glanceAddress('about:blank').secure).toBe(true);
    expect(glanceAddress('not a url').siteName).toBe('not a url');
    expect(glanceAddress('').label).toBe(undefined);
  });
});

describe('glance or a real window', () => {
  it('keeps the old real window for a payment page that asks for window chrome', () => {
    expect(needsOwnWindow('width=500,height=600,menubar=yes,toolbar=yes')).toBe(true);
    expect(glanceTarget({ features: 'width=500,height=600,menubar=yes' })).toBe('window');
  });

  it('sends an ordinary popup and a sign-in popup to a glance', () => {
    expect(glanceTarget({ features: 'width=520,height=660' })).toBe('glance');
    expect(glanceTarget({ features: '', disposition: 'new-window' })).toBe('glance');
    expect(glanceTarget({})).toBe('glance');
  });
});

describe('glance controller', () => {
  it('opens one frameless window over the tab and loads the page in a view', () => {
    const { controller, opener, createdWindows, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/signin', openerContents: opener });

    expect(record).not.toBeNull();
    expect(createdWindows).toHaveLength(1);
    const win = createdWindows[0];
    expect(win.options.parent).toBeTruthy();
    expect(win.options.frame).toBe(false);
    expect(win.options.width).toBe(GLANCE_DEFAULT_WIDTH);
    expect(win.options.height).toBe(GLANCE_DEFAULT_HEIGHT);
    expect(win.loadedFile.file).toContain(path.join('renderer', 'glance.html'));
    expect(win.shown).toBe(true);

    expect(createdViews).toHaveLength(1);
    const view = createdViews[0];
    expect(view.bounds.y).toBe(GLANCE_HEADER_HEIGHT);
    expect(view.bounds.height).toBe(GLANCE_DEFAULT_HEIGHT - GLANCE_HEADER_HEIGHT);
    expect(view.webContents.loadURL).toHaveBeenCalledWith('https://accounts.google.com/signin');
  });

  it('uses the same session and the same preload a tab page gets', () => {
    const { controller, opener, createdViews } = makeHarness();
    controller.open({ url: 'https://example.com/login', openerContents: opener });

    const preferences = createdViews[0].options.webPreferences;
    expect(preferences.session).toBe(opener.session);
    // Security guard: the glance page is an ordinary tab page, nothing more.
    expect(preferences.preload.endsWith(path.join('napture', 'tab-preload.js'))).toBe(true);
    expect(preferences.nodeIntegration).toBe(false);
    expect(preferences.contextIsolation).toBe(true);
    expect(preferences.sandbox).toBe(true);
    expect(preferences.webviewTag).toBe(false);
    expect(preferences.preload).not.toContain('glance-preload.js');
    expect(preferences.additionalArguments.join(' ')).toContain('--napture-glance-id=');
    expect(preferences.additionalArguments.join(' ')).toContain('--napture-glance-opener-url=');
  });

  it('shows one glance per tab and replaces the first with a second', () => {
    const { controller, opener, createdWindows } = makeHarness();
    controller.open({ url: 'https://example.com/one', openerContents: opener });
    expect(controller.countForTab('tab-1')).toBe(1);

    const second = controller.open({ url: 'https://example.com/two', openerContents: opener });
    expect(controller.countForTab('tab-1')).toBe(1);
    expect(controller.count()).toBe(1);
    expect(createdWindows[0].destroyed).toBe(true);
    expect(createdWindows[1].destroyed).toBe(false);
    expect(controller.getById(second.id)).toBe(second);
    // The opener is told the first window is gone, so a handle it kept is closed.
    expect(opener.sent.some((entry) => entry.channel === 'glance:event' && entry.payload.closed === true)).toBe(true);
  });

  it('closes with the close button and gives the focus back to the page', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://example.com/login', openerContents: opener });
    const guest = createdViews[0].webContents;

    expect(controller.closeFrom(record.id, guest)).toBe(true);
    expect(record.closed).toBe(true);
    expect(controller.count()).toBe(0);
    expect(opener.sent).toContainEqual({ channel: 'glance:event', payload: { id: record.id, closed: true } });
    expect(opener.focus).toHaveBeenCalled();
  });

  it('closes with Escape from inside the page and from the header', () => {
    const first = makeHarness();
    const record = first.controller.open({ url: 'https://example.com/', openerContents: first.opener });
    first.createdViews[0].webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'Escape' });
    expect(record.closed).toBe(true);

    const second = makeHarness();
    const other = second.controller.open({ url: 'https://example.com/', openerContents: second.opener });
    second.createdWindows[0].webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'Escape' });
    expect(other.closed).toBe(true);
  });

  it('closes when the browser window takes the focus back', () => {
    const { controller, opener, createdWindows } = makeHarness();
    const record = controller.open({ url: 'https://example.com/', openerContents: opener });
    const win = createdWindows[0];

    // A blur before the window ever had the focus is the window manager
    // settling it, so it must not close the glance.
    win.emit('blur');
    expect(record.closed).toBe(false);

    win.emit('focus');
    win.emit('blur');
    expect(record.closed).toBe(true);
    expect(controller.count()).toBe(0);
  });

  it('closes the glance of a tab that closes, and every glance on quit', () => {
    const { controller, opener, createdWindows } = makeHarness();
    const record = controller.open({ url: 'https://example.com/', openerContents: opener });

    expect(controller.closeForTab('tab-1', { keepFocus: true })).toBe(1);
    expect(record.closed).toBe(true);
    expect(createdWindows[0].destroyed).toBe(true);
    // The tab is going away, so nothing tries to focus its page.
    expect(opener.focus).not.toHaveBeenCalled();

    controller.open({ url: 'https://example.com/again', openerContents: opener });
    expect(controller.closeAll()).toBe(1);
    expect(controller.count()).toBe(0);
  });

  it('closes the glances of a browser window that goes away', () => {
    const { controller, opener, host } = makeHarness();
    controller.open({ url: 'https://example.com/', openerContents: opener });
    expect(controller.closeForWindow(host)).toBe(1);
    expect(controller.count()).toBe(0);
  });

  it('remembers the size and position the user left it at', () => {
    const { controller, opener, createdWindows, settings } = makeHarness();
    controller.open({ url: 'https://example.com/', openerContents: opener });

    const win = createdWindows[0];
    win.setBounds({ x: 240, y: 120, width: 620, height: 700 });
    win.emit('resized');
    win.emit('moved');

    expect(settings[GLANCE_SETTINGS_KEY]).toEqual({ width: 620, height: 700, offsetX: 140, offsetY: 70 });
  });

  it('follows the browser window when it moves or is resized', () => {
    const { controller, opener, createdWindows, host } = makeHarness();
    controller.open({ url: 'https://example.com/', openerContents: opener });
    const win = createdWindows[0];

    host.bounds = { x: 400, y: 200, width: 1200, height: 800 };
    host.emit('move');
    expect(win.bounds.x).toBeGreaterThan(400);
    expect(win.bounds.x + win.bounds.width).toBeLessThanOrEqual(1600);

    host.bounds = { x: 400, y: 200, width: 500, height: 460 };
    host.emit('resize');
    expect(win.bounds.width).toBeLessThanOrEqual(500);
    expect(win.bounds.y + win.bounds.height).toBeLessThanOrEqual(660);
  });

  it('clamps a resize instead of letting the window leave the browser window', () => {
    const { controller, opener, createdWindows } = makeHarness();
    controller.open({ url: 'https://example.com/', openerContents: opener });
    const win = createdWindows[0];
    const event = { prevented: false, preventDefault() { this.prevented = true; } };

    win.emit('will-resize', event, { x: 9000, y: 9000, width: 4000, height: 4000 });
    expect(event.prevented).toBe(true);
    expect(win.bounds.x + win.bounds.width).toBeLessThanOrEqual(1300);
    expect(win.bounds.y + win.bounds.height).toBeLessThanOrEqual(850);

    // A resize that stays inside the browser window is left alone.
    const allowed = { prevented: false, preventDefault() { this.prevented = true; } };
    win.emit('will-resize', allowed, { x: 200, y: 100, width: 480, height: 600 });
    expect(allowed.prevented).toBe(false);
  });

  it('closes when the tab that opened it is destroyed', () => {
    const { controller, opener, createdWindows } = makeHarness();
    const record = controller.open({ url: 'https://example.com/', openerContents: opener });
    expect(createdWindows[0].options.parent).toBeTruthy();
    opener.emit('destroyed');
    expect(record.closed).toBe(true);
  });

  it('hands the header the real URL while it redirects', () => {
    const { controller, opener, createdWindows, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/o/oauth2/auth', openerContents: opener });
    const guest = createdViews[0].webContents;
    const header = createdWindows[0].webContents;

    guest.emit('did-start-loading');
    guest.getURL = () => 'https://accounts.google.com/o/oauth2/auth?client_id=1';
    guest.getTitle = () => 'Sign in - Google Accounts';
    guest.emit('did-navigate');

    const last = header.sent.filter((entry) => entry.channel === 'glance:state').pop();
    expect(last.payload.url).toBe('https://accounts.google.com/o/oauth2/auth?client_id=1');
    expect(last.payload.title).toBe('Sign in - Google Accounts');
    expect(last.payload.address.siteName).toBe('accounts.google.com');
    expect(last.payload.address.secure).toBe(true);
    expect(last.payload.loading).toBe(true);

    guest.emit('did-stop-loading');
    expect(header.sent.filter((entry) => entry.channel === 'glance:state').pop().payload.loading).toBe(false);
    expect(record.id).toBe(last.payload.id);
  });

  it('refuses to open for anything that is not a web page', () => {
    const { controller, opener, createdWindows } = makeHarness();
    expect(controller.open({ url: 'napture://settings', openerContents: opener })).toBeNull();
    expect(controller.open({ url: 'file:///etc/passwd', openerContents: opener })).toBeNull();
    expect(createdWindows).toHaveLength(0);
  });
});

describe('glance opener handshake', () => {
  it('delivers a message the opener posts to the glance page', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/', openerContents: opener });
    const guest = createdViews[0].webContents;

    expect(controller.postToGlance(record.id, opener, { data: { hello: 'opener' } })).toBe(true);
    expect(guest.sent).toContainEqual({
      channel: 'glance:deliver',
      payload: { data: { hello: 'opener' }, origin: 'https://shop.example.com' }
    });
  });

  it('delivers the result the glance page posts back to the opener', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/', openerContents: opener });
    const guest = createdViews[0].webContents;
    guest.getURL = () => 'https://accounts.google.com/oauth/callback';

    expect(controller.postToOpener(record.id, guest, { data: { token: 'abc' } })).toBe(true);
    expect(opener.sent).toContainEqual({
      channel: 'glance:event',
      payload: { id: record.id, hasData: true, data: { token: 'abc' }, origin: 'https://accounts.google.com' }
    });
  });

  it('does not relay between another page and the glance', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/', openerContents: opener });
    const guest = createdViews[0].webContents;
    const stranger = makeWebContents();

    expect(controller.postToGlance(record.id, stranger, { data: 'x' })).toBe(false);
    expect(controller.postToOpener(record.id, stranger, { data: 'x' })).toBe(false);
    expect(controller.postToOpener(record.id, opener, { data: 'x' })).toBe(false);
    expect(controller.closeFrom(record.id, stranger)).toBe(false);
    expect(record.closed).toBe(false);
    expect(guest.sent.filter((entry) => entry.channel === 'glance:deliver')).toHaveLength(0);
  });

  it('lets only the opener navigate the glance, and only to a web page', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/', openerContents: opener });
    const guest = createdViews[0].webContents;

    expect(controller.navigateFrom(record.id, guest, 'https://evil.example/')).toBe(false);
    expect(controller.navigateFrom(record.id, opener, 'file:///etc/passwd')).toBe(false);
    expect(controller.navigateFrom(record.id, opener, 'https://accounts.google.com/next')).toBe(true);
    expect(guest.loadURL).toHaveBeenCalledWith('https://accounts.google.com/next');
  });
});

describe('glance wiring in the browser', () => {
  const mainSource = read('main.js');
  const tabPreload = read('tab-preload.js');
  const glancePreload = read('glance-preload.js');
  const glanceHtml = read('renderer/glance.html');
  const glancePage = read('renderer/glance.js');
  const glanceSource = read('main/glance.js');

  it('removed the themed popup path instead of keeping two', () => {
    expect(exists('popup-preload.js')).toBe(false);
    expect(exists('popup-chrome-preload.js')).toBe(false);
    expect(exists('main/ipc/in-app-popups.js')).toBe(false);
    expect(exists('renderer/auth-popup.html')).toBe(false);
    expect(exists('renderer/auth-popup.js')).toBe(false);
    expect(mainSource).not.toContain('openInAppPopup');
    expect(mainSource).not.toContain('napture-popup:');
    expect(tabPreload).not.toContain('napture-popup:');
  });

  it('routes a window.open() popup into a glance', () => {
    expect(mainSource).toContain('openGlanceForLink(targetUrl || details.url, webContents)');
    expect(mainSource).toContain('openGlanceForLink(childUrl || details.url, childWindow.webContents)');
    expect(mainSource).toContain("require('./main/ipc/glance')({ ipcMain, glance })");
    expect(require('../../napture/main/ipc/glance')).toEqual(expect.any(Function));
  });

  it('keeps a real window for a page that needs its own window features', () => {
    expect(mainSource).toContain("if (glanceTarget(details) === 'window')");
    expect(mainSource).toContain('overrideBrowserWindowOptions: popupWindowOptions(details.features, sourceContainerId)');
    // The reason sits in the code, next to the fallback.
    expect(mainSource).toContain('payment');
  });

  it('offers Open in Glance in the link context menu', () => {
    const menuStart = mainSource.indexOf("if (params && params.linkURL)");
    const menuSource = mainSource.slice(menuStart, mainSource.indexOf("if (params && params.mediaType === 'image')"));
    expect(menuSource).toContain("label: t('open_in_glance')");
    expect(menuSource).toContain('openGlanceForLink(params.linkURL, targetWebContents)');
  });

  it('closes a glance with its tab, with its window and on quit', () => {
    expect(mainSource).toContain('glance.closeForWindow(win)');
    expect(mainSource).toContain('glance.closeAll()');
    expect(mainSource).toContain('glance.closeForTab(tabId, { keepFocus: true })');
    const tabsSource = read('main/ipc/tabs.js');
    expect(tabsSource).toContain('closeTabPopupWindows(tabId)');
  });

  it('takes the browser-only rights away from the page in a glance', () => {
    const secureStart = mainSource.indexOf('secureGlanceContents: (contents) => {');
    expect(secureStart).toBeGreaterThan(-1);
    const secureSource = mainSource.slice(secureStart, mainSource.indexOf('});', secureStart));
    // No window of its own, no local file or browser page, no webview.
    expect(secureSource).toContain("contents.setWindowOpenHandler(() => ({ action: 'deny' }))");
    expect(secureSource).toContain("contents.on('will-navigate', blockNonWeb)");
    expect(secureSource).toContain("contents.on('will-attach-webview', (event) => event.preventDefault())");
    // The header is a separate document, so the page cannot redraw it.
    expect(glancePreload).toContain("exposeInMainWorld('naptureGlance'");
    expect(glancePreload).not.toContain('naptureAPI');
    expect(glanceSource).toContain("'glance:state'");
    // The page in the glance can never send a header update itself.
    expect(tabPreload).not.toContain("'glance:state'");
    expect(glancePage).toContain("api.onState(");
  });

  it('opens a link in a glance on shift+click', () => {
    expect(tabPreload).toContain('const openLinkInGlance = (event) => {');
    expect(tabPreload).toContain('event.shiftKey');
    expect(tabPreload).toContain("target.closest('a[href]')");
    expect(tabPreload).toContain("document.addEventListener('click', openLinkInGlance, true)");
    expect(tabPreload).toContain("bridgeApi.openLink(absoluteUrl)");
    expect(tabPreload).toContain("openLink: (url) => ipcRenderer.send('glance:open-link'");
  });

  it('keeps the opener handshake working in both directions', () => {
    expect(tabPreload).toContain('function installGlanceOpener');
    expect(tabPreload).toContain("Object.defineProperty(window, 'opener'");
    expect(tabPreload).toContain('window.close = function');
    expect(tabPreload).toContain("ipcRenderer.send('glance:to-opener'");
    expect(tabPreload).toContain("ipcRenderer.on('glance:deliver'");
    expect(tabPreload).toContain("ipcRenderer.on('glance:event'");
    // A glance cannot open another glance: it never gets the opening bridge.
    expect(tabPreload).toContain('if (glanceId) {');
    expect(tabPreload).toContain('} else {');
  });

  it('draws the header the page cannot change', () => {
    expect(glanceHtml).toContain('id="glance-favicon"');
    expect(glanceHtml).toContain('id="glance-title"');
    expect(glanceHtml).toContain('id="glance-site"');
    expect(glanceHtml).toContain('id="glance-close"');
    expect(glanceHtml).toContain('class="glance-progress"');
    expect(glanceHtml).toContain('data-nb-theme');
    expect(glanceHtml).toContain('-webkit-app-region: drag');
    expect(glanceHtml).not.toContain('<webview');
    // The header page itself loads design-system.css and has a strict CSP.
    expect(glanceHtml).toContain('styles/design-system.css');
    expect(glanceHtml).toContain("script-src 'self'");
  });

  it('clamps a resize so the window stays inside the browser window', () => {
    expect(glanceSource).toContain("win.on('will-resize'");
    expect(glanceSource).toContain('clampGlanceBounds(contentSize(record.host), nextBounds)');
  });

  it('sizes the header strip the window and the page agree on', () => {
    expect(glanceSource).toContain('GLANCE_HEADER_HEIGHT = 42');
    expect(glanceHtml).toContain('height: 42px');
    expect(glanceSource).toContain('y: GLANCE_HEADER_HEIGHT');
  });
});
