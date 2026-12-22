// The glance overlay: the in-window preview that shows a link or a login popup
// over the current tab. These tests run without a display: the controller takes
// plain objects that answer the little of WebContentsView it uses.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const {
  createGlanceController,
  glancePanelRect,
  normalizeGlanceSource,
  glanceAddress,
  glanceTarget,
  needsOwnWindow,
  GLANCE_PANEL_WIDTH_RATIO,
  GLANCE_PANEL_FRAME_TOP,
  GLANCE_PANEL_FRAME_BOTTOM,
  GLANCE_SURROUND_INSETS,
  GLANCE_PANEL_RADIUS,
  GLANCE_BACKGROUND_SCALE,
  GLANCE_BACKGROUND_OPACITY,
  GLANCE_ANIMATION_DURATION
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
    loadFile: jest.fn(() => Promise.resolve()),
    getURL() { return extra.url || ''; },
    getTitle() { return extra.title || ''; },
    getZoomFactor: jest.fn(() => 1)
  });
  return contents;
}

function makeHarness(overrides = {}) {
  const createdViews = [];
  let currentViewport = { x: 240, y: 52, width: 920, height: 720 };
  let currentContent = { x: 0, y: 0, width: 1200, height: 800 };
  const state = {
    tabs: new Set(['tab-1']),
    activeTabId: 'tab-1',
    lastViewportBounds: null
  };
  const openerContents = makeWebContents({ url: 'https://shop.example.com/account' });
  openerContents.capturePage = jest.fn(() => Promise.resolve({
    isEmpty: () => false,
    getSize: () => ({ width: 800, height: 600 }),
    toJPEG: () => Buffer.from('jpeg'),
    toDataURL: () => 'data:image/png;base64,AA'
  }));
  const openerView = {
    webContents: openerContents,
    getBounds: () => Object.assign({}, currentViewport),
    setBounds: jest.fn()
  };

  class FakeWebContentsView {
    constructor(options) {
      this.options = options || {};
      this.bounds = null;
      this.visible = true;
      this.background = null;
      this.borderRadius = 0;
      this.webContents = makeWebContents({
        session: (this.options.webPreferences && this.options.webPreferences.session) || { name: 'default' }
      });
      createdViews.push(this);
    }
    setBounds(bounds) { this.bounds = Object.assign({}, bounds); }
    getBounds() { return Object.assign({}, this.bounds); }
    setBackgroundColor(color) { this.background = color; }
    setBorderRadius(radius) { this.borderRadius = radius; }
    setVisible(visible) { this.visible = !!visible; }
  }

  const host = makeEmitter({
    contentView: {
      children: [],
      addChildView(view) { this.children.push(view); },
      removeChildView(view) {
        const index = this.children.indexOf(view);
        if (index !== -1) this.children.splice(index, 1);
      }
    },
    webContents: makeWebContents({ url: 'napture://welcome' }),
    isDestroyed() { return false; },
    getContentBounds() { return Object.assign({}, currentContent); }
  });

  const openInNewTab = jest.fn();
  const flushSession = jest.fn();
  const controller = createGlanceController(Object.assign({
    WebContentsView: FakeWebContentsView,
    path,
    nativeTheme: { shouldUseDarkColors: true },
    getWindowByTabId: () => host,
    getWindowFromWebContents: () => host,
    getWindowState: () => state,
    getMainWindow: () => host,
    getChromeSurface: () => '',
    getActiveView: () => openerView,
    getTabView: () => openerView,
    findTabIdForWebContents: () => 'tab-1',
    openInNewTab,
    flushSession,
    getUserAgent: () => 'Mozilla/5.0 Test',
    secureGlanceContents: jest.fn(),
    log: () => {}
  }, overrides));

  return {
    controller,
    host,
    opener: openerContents,
    openerView,
    state,
    createdViews,
    openInNewTab,
    flushSession,
    setViewport(next) { currentViewport = next; },
    setContent(next) { currentContent = next; }
  };
}

function overlayOf(createdViews) {
  return createdViews.find((view) => view.options.webPreferences &&
    String(view.options.webPreferences.preload).endsWith('glance-overlay-preload.js'));
}

function pageOf(createdViews) {
  return createdViews.find((view) => view.options.webPreferences &&
    String(view.options.webPreferences.preload).endsWith('tab-preload.js'));
}

function messagesOf(view) {
  return view.webContents.sent
    .filter((entry) => entry.channel === 'glance:overlay-message')
    .map((entry) => entry.payload);
}

describe('glance panel geometry', () => {
  it('covers 80% of the page width and leaves a gap at the top and bottom', () => {
    const panel = glancePanelRect({ x: 0, y: 0, width: 1200, height: 800 });
    expect(panel.width).toBe(Math.round(1200 * GLANCE_PANEL_WIDTH_RATIO));
    expect(panel.height).toBe(800 - GLANCE_PANEL_FRAME_TOP - GLANCE_PANEL_FRAME_BOTTOM);
    expect(panel.x).toBe(Math.round((1200 - panel.width) / 2));
    expect(panel.y).toBe(GLANCE_PANEL_FRAME_TOP);
    expect(panel.y).toBeGreaterThan(0);
    expect(panel.y + panel.height).toBe(800 - GLANCE_PANEL_FRAME_BOTTOM);
    expect(panel.y + panel.height).toBeLessThan(800);
  });

  it('keeps the gap inside a very short viewport', () => {
    const tiny = glancePanelRect({ x: 0, y: 0, width: 320, height: 1 });
    expect(tiny.height).toBe(1);
    expect(tiny.y).toBe(0);
    const panel = glancePanelRect({ x: 0, y: 0, width: 320, height: 400 });
    expect(panel.width).toBe(256);
    expect(panel.height).toBe(400 - GLANCE_PANEL_FRAME_TOP - GLANCE_PANEL_FRAME_BOTTOM);
    expect(panel.x).toBe(32);
    expect(panel.y).toBe(GLANCE_PANEL_FRAME_TOP);
  });

  it('runs a little past the page top and bottom inside the overlay frame', () => {
    const page = { x: GLANCE_SURROUND_INSETS.left, y: GLANCE_SURROUND_INSETS.top, width: 1200, height: 800 };
    const frame = {
      x: 0,
      y: 0,
      width: 1200 + GLANCE_SURROUND_INSETS.left + GLANCE_SURROUND_INSETS.right,
      height: 800 + GLANCE_SURROUND_INSETS.top + GLANCE_SURROUND_INSETS.bottom
    };
    const panel = glancePanelRect(page, frame);
    expect(panel.x).toBe(GLANCE_SURROUND_INSETS.left + Math.round((1200 - panel.width) / 2));
    expect(panel.y).toBe(GLANCE_PANEL_FRAME_TOP);
    expect(panel.height).toBe(frame.height - GLANCE_PANEL_FRAME_TOP - GLANCE_PANEL_FRAME_BOTTOM);
    expect(panel.y).toBeLessThan(page.y);
    expect(panel.y + panel.height).toBeGreaterThan(page.y + page.height);
    expect(panel.y + panel.height).toBeLessThanOrEqual(frame.height - GLANCE_PANEL_FRAME_BOTTOM);
  });

  it('normalizes a clicked link rect and applies page zoom', () => {
    const source = normalizeGlanceSource({ x: 100, y: 120, width: 160, height: 24 }, { x: 0, y: 0, width: 900, height: 700 }, 1);
    expect(source).toEqual({ x: 100, y: 120, width: 160, height: 24 });
    const zoomed = normalizeGlanceSource({ x: 100, y: 120, width: 160, height: 24 }, { x: 0, y: 0, width: 900, height: 700 }, 1.5);
    expect(zoomed).toEqual({ x: 150, y: 180, width: 240, height: 36 });
  });

  it('starts from the center point when no click position is known', () => {
    expect(normalizeGlanceSource(null, { x: 0, y: 0, width: 1000, height: 600 })).toEqual({
      x: 500, y: 300, width: 0, height: 0
    });
  });

  it('clamps a click near the edge into the viewport', () => {
    const source = normalizeGlanceSource({ x: -80, y: -10, width: 20, height: 20 }, { x: 0, y: 0, width: 500, height: 400 });
    expect(source.x).toBe(-10);
    expect(source.y).toBe(-10);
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

  it('sends an ordinary popup and a non-auth login page to a glance', () => {
    expect(glanceTarget({ features: 'width=520,height=660' })).toBe('glance');
    expect(glanceTarget({ features: '', disposition: 'new-window' })).toBe('glance');
    expect(glanceTarget({})).toBe('glance');
    expect(glanceTarget({ url: 'https://example.com/login', features: 'width=520,height=660' })).toBe('glance');
  });

  it('keeps a real window for a blank popup the page navigates afterwards', () => {
    expect(glanceTarget({ url: '', features: 'popup,width=640,height=760' })).toBe('window');
    expect(glanceTarget({ url: 'about:blank', features: 'width=500,height=600' })).toBe('window');
    expect(glanceTarget({ url: 'about:blank#blocked', features: '' })).toBe('window');
    expect(glanceTarget({ url: 'blob:https://example.com/123', features: 'width=500,height=600' })).toBe('window');
  });

  it('keeps a real window for sign-in hosts that need a real window handle', () => {
    expect(glanceTarget({
      url: 'https://accounts.google.com/gsi/select?client_id=123&ux_mode=popup',
      features: 'width=520,height=660'
    })).toBe('window');
    expect(glanceTarget({
      url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=123',
      features: 'width=520,height=660'
    })).toBe('window');
    expect(glanceTarget({
      url: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      features: 'width=520,height=660'
    })).toBe('window');
    expect(glanceTarget({
      url: 'https://www.google.com/url?q=https%3A%2F%2Faccounts.google.com%2Fgsi%2Fselect',
      features: 'width=520,height=660'
    })).toBe('window');
  });
});

describe('glance popup target selection', () => {
  const registerGlanceIpc = require('../../napture/main/ipc/glance');

  it('declines a glance for a sign-in popup so the page gets a real window', () => {
    const ipcMain = makeEmitter({});
    const controller = { open: jest.fn(() => ({ id: 'glance-1', url: 'https://example.com/login' })) };
    registerGlanceIpc({ ipcMain, glance: controller });

    const authEvent = { sender: {}, returnValue: undefined };
    ipcMain.emit('glance:open', authEvent, {
      url: 'https://accounts.google.com/gsi/select?client_id=123',
      features: 'width=520,height=660'
    });
    expect(authEvent.returnValue).toBeNull();
    expect(controller.open).not.toHaveBeenCalled();

    const pageEvent = { sender: {}, returnValue: undefined };
    ipcMain.emit('glance:open', pageEvent, {
      url: 'https://example.com/login',
      features: 'width=520,height=660'
    });
    expect(pageEvent.returnValue).toEqual({ id: 'glance-1', url: 'https://example.com/login' });
    expect(controller.open).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://example.com/login',
      features: 'width=520,height=660'
    }));
  });
});

describe('glance overlay controller', () => {
  it('opens an overlay and a page view over the tab instead of a new window', () => {
    const { controller, opener, host, createdViews, state } = makeHarness();
    const record = controller.open({
      url: 'https://accounts.google.com/signin',
      openerContents: opener,
      source: { x: 100, y: 120, width: 160, height: 24 }
    });

    expect(record).not.toBeNull();
    expect(createdViews).toHaveLength(2);
    const page = pageOf(createdViews);
    const overlay = overlayOf(createdViews);
    expect(page).toBeTruthy();
    expect(overlay).toBeTruthy();

    // The overlay view is below the page view; the page view is held hidden
    // until the opening arc finishes.
    expect(host.contentView.children[0]).toBe(overlay);
    expect(host.contentView.children[1]).toBe(page);
    expect(page.visible).toBe(false);
    expect(overlay.visible).toBe(true);
    expect(overlay.background).toBe('#00000000');

    expect(overlay.options.webPreferences.preload.endsWith(path.join('napture', 'glance-overlay-preload.js'))).toBe(true);
    // The overlay fills the small gutter around the page card, but stops at the
    // chrome panels and window content edges.
    const expectedFrame = {
      x: 240 - GLANCE_SURROUND_INSETS.left,
      y: 52 - GLANCE_SURROUND_INSETS.top,
      width: 920 + GLANCE_SURROUND_INSETS.left + GLANCE_SURROUND_INSETS.right,
      height: 720 + GLANCE_SURROUND_INSETS.top + GLANCE_SURROUND_INSETS.bottom
    };
    expect(overlay.bounds).toEqual(expectedFrame);
    expect(overlay.bounds.x).toBe(236);
    expect(overlay.bounds.y).toBe(48);
    expect(overlay.bounds.x + overlay.bounds.width).toBe(1172);
    expect(overlay.bounds.y + overlay.bounds.height).toBe(784);
    expect(overlay.webContents.loadFile).toHaveBeenCalledWith(
      expect.stringContaining(path.join('renderer', 'glance-overlay.html'))
    );

    const localViewport = {
      x: GLANCE_SURROUND_INSETS.left,
      y: GLANCE_SURROUND_INSETS.top,
      width: 920,
      height: 720
    };
    const frameLocal = { x: 0, y: 0, width: expectedFrame.width, height: expectedFrame.height };
    const expectedPanel = glancePanelRect(localViewport, frameLocal);
    expect(page.bounds).toEqual({
      x: expectedFrame.x + expectedPanel.x,
      y: expectedFrame.y + expectedPanel.y,
      width: expectedPanel.width,
      height: expectedPanel.height
    });
    // The panel runs a little past the page top and bottom for depth, but stays
    // inside the overlay frame so it never covers a chrome panel.
    expect(page.bounds.y).toBeLessThan(52);
    expect(page.bounds.y + page.bounds.height).toBeGreaterThan(52 + 720);
    expect(page.bounds.y).toBeGreaterThan(expectedFrame.y);
    expect(page.bounds.y + page.bounds.height).toBeLessThan(expectedFrame.y + expectedFrame.height);
    expect(page.borderRadius).toBe(GLANCE_PANEL_RADIUS);
    expect(page.webContents.loadURL).toHaveBeenCalledWith('https://accounts.google.com/signin');
    expect(record.id).toBeTruthy();
    void state;
  });

  it('uses the same session and the same preload a tab page gets', () => {
    const { controller, opener, createdViews } = makeHarness();
    controller.open({ url: 'https://example.com/login', openerContents: opener });
    const page = pageOf(createdViews);

    const preferences = page.options.webPreferences;
    expect(preferences.session).toBe(opener.session);
    expect(preferences.preload.endsWith(path.join('napture', 'tab-preload.js'))).toBe(true);
    expect(preferences.nodeIntegration).toBe(false);
    expect(preferences.contextIsolation).toBe(true);
    expect(preferences.sandbox).toBe(true);
    expect(preferences.webviewTag).toBe(false);
    expect(preferences.preload).not.toContain('glance-overlay-preload.js');
    expect(preferences.additionalArguments.join(' ')).toContain('--napture-glance-id=');
    expect(preferences.additionalArguments.join(' ')).toContain('--napture-glance-opener-url=');
  });

  it('hands the overlay the panel, source and address for the pop-in animation', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({
      url: 'https://accounts.google.com/signin',
      openerContents: opener,
      source: { x: 100, y: 120, width: 160, height: 24 }
    });
    const overlay = overlayOf(createdViews);
    const payload = controller.initPayloadFor(overlay.webContents);

    expect(payload.id).toBe(record.id);
    expect(payload.dark).toBe(true);
    expect(payload.surface).toBe('#171720');
    expect(payload.frame).toEqual({
      x: 240 - GLANCE_SURROUND_INSETS.left,
      y: 52 - GLANCE_SURROUND_INSETS.top,
      width: 920 + GLANCE_SURROUND_INSETS.left + GLANCE_SURROUND_INSETS.right,
      height: 720 + GLANCE_SURROUND_INSETS.top + GLANCE_SURROUND_INSETS.bottom
    });
    expect(payload.viewport).toEqual({
      x: GLANCE_SURROUND_INSETS.left,
      y: GLANCE_SURROUND_INSETS.top,
      width: 920,
      height: 720
    });
    expect(payload.panel).toEqual(glancePanelRect(payload.viewport, {
      x: 0,
      y: 0,
      width: payload.frame.width,
      height: payload.frame.height
    }));
    // The link rect arrives in page coordinates and is shifted into the overlay.
    expect(payload.source).toEqual({
      x: 100 + GLANCE_SURROUND_INSETS.left,
      y: 120 + GLANCE_SURROUND_INSETS.top,
      width: 160,
      height: 24
    });
    expect(payload.animationDuration).toBe(GLANCE_ANIMATION_DURATION);
    expect(payload.address.siteName).toBe('accounts.google.com');
    expect(payload.address.secure).toBe(true);
    expect(payload.loading).toBe(true);
    expect(controller.initPayloadFor(opener)).toBeNull();
  });

  it('reveals and focuses the page view only after the opening animation reports done', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://example.com/', openerContents: opener });
    const page = pageOf(createdViews);
    const overlay = overlayOf(createdViews);

    expect(page.visible).toBe(false);
    expect(controller.overlayOpenDone(record.id, opener)).toBe(false);
    expect(controller.overlayOpenDone(record.id, overlay.webContents)).toBe(true);
    expect(page.visible).toBe(true);
    expect(page.webContents.focus).toHaveBeenCalled();
  });

  it('closes along the arc when the page or overlay asks, then restores focus', () => {
    const { controller, opener, host, createdViews, flushSession } = makeHarness();
    const record = controller.open({ url: 'https://example.com/login', openerContents: opener });
    const page = pageOf(createdViews);
    const overlay = overlayOf(createdViews);
    controller.overlayOpenDone(record.id, overlay.webContents);

    expect(controller.closeFrom(record.id, page.webContents)).toBe(true);
    expect(record.closing).toBe(true);
    expect(page.visible).toBe(false);
    expect(messagesOf(overlay)).toContainEqual({ type: 'close' });

    expect(controller.overlayCloseDone(record.id, overlay.webContents)).toBe(true);
    expect(record.closed).toBe(true);
    expect(controller.count()).toBe(0);
    expect(host.contentView.children).not.toContain(page);
    expect(host.contentView.children).not.toContain(overlay);
    expect(page.webContents.destroyed).toBe(true);
    expect(overlay.webContents.destroyed).toBe(true);
    expect(flushSession).toHaveBeenCalledWith(opener.session);
    expect(opener.sent).toContainEqual({
      channel: 'glance:event',
      payload: { id: record.id, closed: true }
    });
    expect(opener.focus).toHaveBeenCalled();
  });

  it('closes from the floating buttons and outside clicks through the overlay action', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://example.com/', openerContents: opener });
    const overlay = overlayOf(createdViews);

    expect(controller.actionFrom(record.id, opener, 'close')).toBe(false);
    expect(controller.actionFrom(record.id, overlay.webContents, 'close')).toBe(true);
    expect(record.closing).toBe(true);
    expect(messagesOf(overlay)).toContainEqual({ type: 'close' });
  });

  it('turns a glance into a regular tab from the expand button', () => {
    const { controller, opener, host, createdViews, openInNewTab } = makeHarness();
    const record = controller.open({ url: 'https://example.com/page', openerContents: opener });
    const overlay = overlayOf(createdViews);
    const page = pageOf(createdViews);
    page.webContents.getURL = () => 'https://example.com/page?redirected=1';

    expect(controller.actionFrom(record.id, overlay.webContents, 'expand')).toBe(true);
    expect(record.closed).toBe(true);
    expect(controller.count()).toBe(0);
    expect(host.contentView.children).toHaveLength(0);
    expect(openInNewTab).toHaveBeenCalledWith('https://example.com/page?redirected=1', expect.objectContaining({
      openerContents: opener,
      tabId: 'tab-1',
      host
    }));
  });

  it('closes with Escape from inside the page and from the overlay', () => {
    const first = makeHarness();
    const record = first.controller.open({ url: 'https://example.com/', openerContents: first.opener });
    pageOf(first.createdViews).webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'Escape' });
    expect(record.closing).toBe(true);

    const second = makeHarness();
    const other = second.controller.open({ url: 'https://example.com/', openerContents: second.opener });
    overlayOf(second.createdViews).webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'Escape' });
    expect(other.closing).toBe(true);
  });

  it('shows one glance per browser window and replaces the first with a second', () => {
    const { controller, opener, createdViews } = makeHarness();
    const first = controller.open({ url: 'https://example.com/one', openerContents: opener });
    expect(controller.countForTab('tab-1')).toBe(1);

    const second = controller.open({ url: 'https://example.com/two', openerContents: opener });
    expect(controller.countForTab('tab-1')).toBe(1);
    expect(controller.count()).toBe(1);
    expect(first.closed).toBe(true);
    expect(controller.getById(second.id)).toBe(second);
    expect(createdViews[0].webContents.destroyed).toBe(true);
    expect(createdViews[1].webContents.destroyed).toBe(true);
    expect(opener.sent.some((entry) => entry.channel === 'glance:event' && entry.payload.closed === true)).toBe(true);
  });

  it('closes the glance of a tab that closes, and every glance on quit', () => {
    const { controller, opener, createdViews, flushSession } = makeHarness();
    const record = controller.open({ url: 'https://example.com/', openerContents: opener });

    expect(controller.closeForTab('tab-1', { keepFocus: true })).toBe(1);
    expect(record.closed).toBe(true);
    expect(createdViews[0].webContents.destroyed).toBe(true);
    expect(createdViews[1].webContents.destroyed).toBe(true);
    expect(flushSession).toHaveBeenCalled();
    // The tab is going away, so nothing tries to focus its page.
    expect(opener.focus).not.toHaveBeenCalled();

    controller.open({ url: 'https://example.com/again', openerContents: opener });
    expect(controller.closeAll()).toBe(1);
    expect(controller.count()).toBe(0);
  });

  it('closes the glance of a browser window that goes away', () => {
    const { controller, opener, host } = makeHarness();
    controller.open({ url: 'https://example.com/', openerContents: opener });
    expect(controller.closeForWindow(host)).toBe(1);
    expect(controller.count()).toBe(0);
  });

  it('closes when the tab that opened it is destroyed', () => {
    const { controller, opener, host } = makeHarness();
    const record = controller.open({ url: 'https://example.com/', openerContents: opener });
    opener.emit('destroyed');
    expect(record.closed).toBe(true);
    expect(host.contentView.children).toHaveLength(0);
  });

  it('hands the page snapshot to the overlay when it is ready, not before', async () => {
    const { controller, opener, createdViews } = makeHarness();
    controller.open({ url: 'https://example.com/', openerContents: opener });
    const overlay = overlayOf(createdViews);
    // The snapshot can finish before the overlay script asks for its init.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(messagesOf(overlay).filter((message) => message.type === 'background')).toHaveLength(0);
    const payload = controller.initPayloadFor(overlay.webContents);
    expect(payload.background.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(opener.capturePage).toHaveBeenCalled();
  });

  it('sends the page snapshot after the overlay is ready if it finishes later', async () => {
    const { controller, opener, createdViews } = makeHarness();
    let finishCapture;
    opener.capturePage = jest.fn(() => new Promise((resolve) => { finishCapture = resolve; }));
    controller.open({ url: 'https://example.com/', openerContents: opener });
    const overlay = overlayOf(createdViews);
    const payload = controller.initPayloadFor(overlay.webContents);
    expect(payload.background).toBe('');
    finishCapture({
      isEmpty: () => false,
      getSize: () => ({ width: 800, height: 600 }),
      toJPEG: () => Buffer.from('jpeg')
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const background = messagesOf(overlay).find((message) => message.type === 'background');
    expect(background).toBeTruthy();
    expect(background.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
  });

  it('captures the clicked link as the opening snapshot, like Zen', async () => {
    const { controller, opener, createdViews } = makeHarness();
    controller.open({
      url: 'https://example.com/',
      openerContents: opener,
      source: { x: 100, y: 120, width: 160, height: 24 }
    });
    const overlay = overlayOf(createdViews);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(opener.capturePage).toHaveBeenCalledWith({ x: 100, y: 120, width: 160, height: 24 });
    const payload = controller.initPayloadFor(overlay.webContents);
    expect(payload.elementReady).toBe(true);
    expect(payload.elementData).toBe('data:image/png;base64,AA');
  });

  it('sends the link snapshot after the overlay is ready if it finishes later', async () => {
    const { controller, opener, createdViews } = makeHarness();
    const backgroundImage = {
      isEmpty: () => false,
      getSize: () => ({ width: 800, height: 600 }),
      toJPEG: () => Buffer.from('jpeg')
    };
    let finishElement;
    opener.capturePage = jest.fn((rect) => {
      if (rect) return new Promise((resolve) => { finishElement = resolve; });
      return Promise.resolve(backgroundImage);
    });
    controller.open({
      url: 'https://example.com/',
      openerContents: opener,
      source: { x: 100, y: 120, width: 160, height: 24 }
    });
    const overlay = overlayOf(createdViews);
    const payload = controller.initPayloadFor(overlay.webContents);
    expect(payload.elementReady).toBe(false);
    expect(payload.elementData).toBe('');
    finishElement({
      isEmpty: () => false,
      toDataURL: () => 'data:image/png;base64,BB'
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(messagesOf(overlay)).toContainEqual({
      type: 'element-preview',
      dataUrl: 'data:image/png;base64,BB'
    });
  });

  it('updates the overlay preview while the page loads and redirects', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/o/oauth2/auth', openerContents: opener });
    const page = pageOf(createdViews);
    const overlay = overlayOf(createdViews);

    page.webContents.emit('did-start-loading');
    page.webContents.getURL = () => 'https://accounts.google.com/o/oauth2/auth?client_id=1';
    page.webContents.getTitle = () => 'Sign in - Google Accounts';
    page.webContents.emit('did-navigate');

    const last = messagesOf(overlay).filter((message) => message.type === 'state').pop();
    expect(last.state.url).toBe('https://accounts.google.com/o/oauth2/auth?client_id=1');
    expect(last.state.title).toBe('Sign in - Google Accounts');
    expect(last.state.address.siteName).toBe('accounts.google.com');
    expect(last.state.address.secure).toBe(true);
    expect(last.state.loading).toBe(true);

    page.webContents.emit('did-stop-loading');
    expect(messagesOf(overlay).filter((message) => message.type === 'state').pop().state.loading).toBe(false);
    expect(record.id).toBe(last.state.id);
  });

  it('follows the page viewport when the window resizes', () => {
    const { controller, opener, host, createdViews, setViewport, setContent } = makeHarness();
    controller.open({ url: 'https://example.com/', openerContents: opener });
    const page = pageOf(createdViews);
    const overlay = overlayOf(createdViews);
    const nextViewport = { x: 200, y: 60, width: 1100, height: 760 };
    const nextContent = { x: 0, y: 0, width: 1400, height: 900 };
    setViewport(nextViewport);
    setContent(nextContent);

    const expectedFrame = {
      x: nextViewport.x - GLANCE_SURROUND_INSETS.left,
      y: nextViewport.y - GLANCE_SURROUND_INSETS.top,
      width: nextViewport.width + GLANCE_SURROUND_INSETS.left + GLANCE_SURROUND_INSETS.right,
      height: nextViewport.height + GLANCE_SURROUND_INSETS.top + GLANCE_SURROUND_INSETS.bottom
    };
    expect(controller.layoutForWindow(host)).toBe(1);
    expect(overlay.bounds).toEqual(expectedFrame);
    const localViewport = {
      x: GLANCE_SURROUND_INSETS.left,
      y: GLANCE_SURROUND_INSETS.top,
      width: 1100,
      height: 760
    };
    const nextPanel = glancePanelRect(localViewport, {
      x: 0,
      y: 0,
      width: expectedFrame.width,
      height: expectedFrame.height
    });
    expect(page.bounds).toEqual({
      x: expectedFrame.x + nextPanel.x,
      y: expectedFrame.y + nextPanel.y,
      width: nextPanel.width,
      height: nextPanel.height
    });
    const layout = messagesOf(overlay).find((message) => message.type === 'layout');
    expect(layout).toEqual({
      type: 'layout',
      frame: expectedFrame,
      viewport: localViewport,
      panel: nextPanel
    });
  });

  it('clamps the glance backdrop to the window content at the edges', () => {
    const { controller, opener, createdViews, setViewport, setContent } = makeHarness();
    setViewport({ x: 0, y: 0, width: 1200, height: 800 });
    setContent({ x: 0, y: 0, width: 1200, height: 800 });
    controller.open({ url: 'https://example.com/', openerContents: opener });
    expect(overlayOf(createdViews).bounds).toEqual({ x: 0, y: 0, width: 1200, height: 800 });
  });

  it('stays above existing chrome panels and popups added later', () => {
    const { controller, opener, host, createdViews } = makeHarness();
    const popup = { webContents: makeWebContents() };
    host.contentView.children.push(popup);
    controller.open({ url: 'https://example.com/', openerContents: opener });
    const overlay = overlayOf(createdViews);
    const page = pageOf(createdViews);

    expect(host.contentView.children.slice(-2)).toEqual([overlay, page]);

    const laterPopup = { webContents: makeWebContents() };
    host.contentView.addChildView(laterPopup);
    expect(controller.raiseForWindow(host)).toBe(1);
    expect(host.contentView.children.slice(-2)).toEqual([overlay, page]);
    expect(host.contentView.children[host.contentView.children.length - 3]).toBe(laterPopup);
  });

  it('tells window lookups which window owns a glance view and where it sits', () => {
    const { controller, opener, host, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://example.com/', openerContents: opener });
    const page = pageOf(createdViews);
    const overlay = overlayOf(createdViews);

    expect(controller.hostForContents(page.webContents)).toBe(host);
    expect(controller.hostForContents(overlay.webContents)).toBe(host);
    expect(controller.hostForContents(opener)).toBeNull();
    expect(controller.boundsForContents(page.webContents)).toEqual(page.bounds);
    expect(controller.boundsForContents(overlay.webContents)).toBeNull();
    expect(controller.tabIdForContents(page.webContents)).toBe('tab-1');
    expect(controller.tabIdForContents(opener)).toBeNull();

    controller.closeById(record.id);
    expect(controller.hostForContents(page.webContents)).toBeNull();
  });

  it('signals when a glance starts closing so its floating menu can hide', () => {
    const onClose = jest.fn();
    const { controller, opener, createdViews } = makeHarness({ onClose });
    const record = controller.open({ url: 'https://example.com/', openerContents: opener });
    const overlay = overlayOf(createdViews);

    controller.actionFrom(record.id, overlay.webContents, 'close');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose.mock.calls[0][0]).toBe(record);
    controller.closeById(record.id);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('uses the dynamic chrome background colour the panels use', () => {
    let surface = 'rgb(255, 64, 32)';
    const { controller, opener, host, createdViews } = makeHarness({
      getChromeSurface: () => surface
    });
    const record = controller.open({ url: 'https://example.com/', openerContents: opener });
    const overlay = overlayOf(createdViews);
    const payload = controller.initPayloadFor(overlay.webContents);
    expect(payload.surface).toBe('rgb(255, 64, 32)');

    surface = 'rgb(10, 20, 30)';
    expect(controller.updateSurfaceForWindow(host, surface)).toBe(1);
    expect(messagesOf(overlay)).toContainEqual({ type: 'surface', surface: 'rgb(10, 20, 30)' });
    expect(controller.initPayloadFor(overlay.webContents).surface).toBe('rgb(10, 20, 30)');
    expect(record.surface).toBe('rgb(10, 20, 30)');
  });

  it('refuses to open for anything that is not a web page', () => {
    const { controller, opener, createdViews } = makeHarness();
    expect(controller.open({ url: 'napture://settings', openerContents: opener })).toBeNull();
    expect(controller.open({ url: 'file:///etc/passwd', openerContents: opener })).toBeNull();
    expect(createdViews).toHaveLength(0);
  });
});

describe('glance opener handshake', () => {
  it('delivers a message the opener posts to the glance page', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/', openerContents: opener });
    const page = pageOf(createdViews);

    expect(controller.postToGlance(record.id, opener, { data: { hello: 'opener' }, targetOrigin: '*' })).toBe(true);
    expect(page.webContents.sent).toContainEqual({
      channel: 'glance:deliver',
      payload: { data: { hello: 'opener' }, origin: 'https://shop.example.com' }
    });
  });

  it('delivers the result the glance page posts back to the opener', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/', openerContents: opener });
    const page = pageOf(createdViews);
    page.webContents.getURL = () => 'https://accounts.google.com/oauth/callback';

    expect(controller.postToOpener(record.id, page.webContents, { data: { token: 'abc' }, targetOrigin: '*' })).toBe(true);
    expect(opener.sent).toContainEqual({
      channel: 'glance:event',
      payload: { id: record.id, hasData: true, data: { token: 'abc' }, origin: 'https://accounts.google.com' }
    });
  });

  it('accepts only a wildcard or the receiver exact origin', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/', openerContents: opener });
    const page = pageOf(createdViews);
    page.webContents.getURL = () => 'https://accounts.google.com/oauth/callback';

    expect(controller.postToGlance(record.id, opener, { data: 'ok', targetOrigin: 'https://accounts.google.com' })).toBe(true);
    expect(controller.postToGlance(record.id, opener, { data: 'path', targetOrigin: 'https://accounts.google.com/' })).toBe(false);
    expect(controller.postToGlance(record.id, opener, { data: 'missing' })).toBe(false);
    expect(controller.postToGlance(record.id, opener, { data: 'bad', targetOrigin: 'accounts.google.com' })).toBe(false);
    expect(page.webContents.sent.filter((entry) => entry.channel === 'glance:deliver')).toHaveLength(1);

    expect(controller.postToOpener(record.id, page.webContents, { data: 'ok', targetOrigin: 'https://shop.example.com' })).toBe(true);
    expect(controller.postToOpener(record.id, page.webContents, { data: 'path', targetOrigin: 'https://shop.example.com/account' })).toBe(false);
    expect(controller.postToOpener(record.id, page.webContents, { data: 'missing' })).toBe(false);
    expect(controller.postToOpener(record.id, page.webContents, { data: 'bad', targetOrigin: 'shop.example.com' })).toBe(false);
    expect(opener.sent.filter((entry) => entry.channel === 'glance:event')).toHaveLength(1);
  });

  it('drops a message after the glance page navigates to another origin', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/', openerContents: opener });
    const page = pageOf(createdViews);
    page.webContents.getURL = () => 'https://accounts.google.com/oauth/callback';

    expect(controller.postToGlance(record.id, opener, { data: 'first', targetOrigin: 'https://accounts.google.com' })).toBe(true);
    page.webContents.getURL = () => 'https://evil.example/continued';

    expect(controller.postToGlance(record.id, opener, { data: 'second', targetOrigin: 'https://accounts.google.com' })).toBe(false);
    expect(page.webContents.sent.filter((entry) => entry.channel === 'glance:deliver')).toHaveLength(1);
  });

  it('drops a message after the opener navigates to another origin', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/', openerContents: opener });
    const page = pageOf(createdViews);
    page.webContents.getURL = () => 'https://accounts.google.com/oauth/callback';

    expect(controller.postToOpener(record.id, page.webContents, { data: 'first', targetOrigin: 'https://shop.example.com' })).toBe(true);
    opener.getURL = () => 'https://evil.example/landing';

    expect(controller.postToOpener(record.id, page.webContents, { data: 'second', targetOrigin: 'https://shop.example.com' })).toBe(false);
    expect(opener.sent.filter((entry) => entry.channel === 'glance:event')).toHaveLength(1);
  });

  it('does not relay between another page and the glance', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/', openerContents: opener });
    const page = pageOf(createdViews);
    const stranger = makeWebContents();

    expect(controller.postToGlance(record.id, stranger, { data: 'x' })).toBe(false);
    expect(controller.postToOpener(record.id, stranger, { data: 'x' })).toBe(false);
    expect(controller.postToOpener(record.id, opener, { data: 'x' })).toBe(false);
    expect(controller.closeFrom(record.id, stranger)).toBe(false);
    expect(record.closed).toBe(false);
    expect(page.webContents.sent.filter((entry) => entry.channel === 'glance:deliver')).toHaveLength(0);
  });

  it('lets only the opener navigate the glance, and only to a web page', () => {
    const { controller, opener, createdViews } = makeHarness();
    const record = controller.open({ url: 'https://accounts.google.com/', openerContents: opener });
    const page = pageOf(createdViews);

    expect(controller.navigateFrom(record.id, page.webContents, 'https://evil.example/')).toBe(false);
    expect(controller.navigateFrom(record.id, opener, 'file:///etc/passwd')).toBe(false);
    expect(controller.navigateFrom(record.id, opener, 'https://accounts.google.com/next')).toBe(true);
    expect(page.webContents.loadURL).toHaveBeenCalledWith('https://accounts.google.com/next');
  });
});

describe('glance wiring in the browser', () => {
  const mainSource = read('main.js');
  const tabPreload = read('tab-preload.js');
  const overlayPreload = read('glance-overlay-preload.js');
  const overlayHtml = read('renderer/glance-overlay.html');
  const overlayPage = read('renderer/glance-overlay.js');
  const glanceSource = read('main/glance.js');
  const glanceIpc = read('main/ipc/glance.js');

  it('removed the separate glance window and its header files', () => {
    expect(exists('glance-preload.js')).toBe(false);
    expect(exists('renderer/glance.html')).toBe(false);
    expect(exists('renderer/glance.js')).toBe(false);
    expect(exists('glance-overlay-preload.js')).toBe(true);
    expect(exists('renderer/glance-overlay.html')).toBe(true);
    expect(exists('renderer/glance-overlay.js')).toBe(true);
    expect(glanceSource).not.toContain('new BrowserWindow');
    expect(glanceSource).not.toContain('glance.html');
    expect(mainSource).not.toContain('openInAppPopup');
    expect(mainSource).not.toContain('napture-popup:');
    expect(tabPreload).not.toContain('napture-popup:');
  });

  it('routes a window.open() popup into a glance', () => {
    expect(mainSource).toContain('openGlanceForLink(targetUrl || details.url, webContents, popupSource)');
    expect(mainSource).toContain('openGlanceForLink(childUrl || details.url, childWindow.webContents, childSource)');
    expect(mainSource).toContain("require('./main/ipc/glance')({ ipcMain, glance })");
    expect(require('../../napture/main/ipc/glance')).toEqual(expect.any(Function));
  });

  it('keeps a real window for a page that needs its own window features', () => {
    expect(mainSource).toContain("if (glanceTarget(details) === 'window')");
    expect(mainSource).toContain('overrideBrowserWindowOptions: popupWindowOptions(details.features, sourceContainerId)');
    expect(mainSource).toContain('payment');
  });

  it('offers Open in Glance in the link context menu with the click position', () => {
    const menuStart = mainSource.indexOf('if (params && params.linkURL)');
    const menuSource = mainSource.slice(menuStart, mainSource.indexOf("if (params && params.mediaType === 'image')"));
    expect(menuSource).toContain("label: t('open_in_glance')");
    expect(menuSource).toContain('openGlanceForLink(params.linkURL, targetWebContents, {');
    expect(menuSource).toContain('x: params.x');
  });

  it('hides Open in Glance when the menu is opened inside a glance', () => {
    expect(mainSource).toContain('const targetIsGlance =');
    expect(mainSource).toContain('glance.isView(targetWebContents)');
    const menuStart = mainSource.indexOf('if (params && params.linkURL)');
    const menuSource = mainSource.slice(menuStart, mainSource.indexOf("if (params && params.mediaType === 'image')"));
    expect(menuSource).toContain('...(targetIsGlance ? [] : [{');
  });

  it('closes a glance with its tab, on tab switch, with its window and on quit', () => {
    expect(mainSource).toContain('glance.closeForWindow(win)');
    expect(mainSource).toContain('glance.closeAll()');
    expect(mainSource).toContain('glance.closeForTab(tabId, { keepFocus: true })');
    const tabsSource = read('main/ipc/tabs.js');
    expect(tabsSource).toContain('closeTabPopupWindows(tabId)');
    expect(tabsSource).toContain('closeGlance(win, { keepFocus: true })');
  });

  it('takes the browser-only rights away from the page in a glance', () => {
    const secureStart = mainSource.indexOf('secureGlanceContents: (contents) => {');
    expect(secureStart).toBeGreaterThan(-1);
    const secureSource = mainSource.slice(secureStart, mainSource.indexOf('});', secureStart));
    expect(secureSource).toContain("contents.setWindowOpenHandler(() => ({ action: 'deny' }))");
    expect(secureSource).toContain("contents.on('will-navigate', blockNonWeb)");
    expect(secureSource).toContain("contents.on('will-attach-webview', (event) => event.preventDefault())");
    expect(overlayPreload).toContain("exposeInMainWorld('naptureGlanceOverlay'");
    expect(overlayPreload).not.toContain('naptureAPI');
    expect(glanceIpc).toContain("'glance:overlay-init'");
    expect(glanceIpc).toContain("'glance:overlay-open-done'");
    expect(glanceIpc).toContain("'glance:overlay-close-done'");
    expect(glanceIpc).toContain("'glance:overlay-action'");
  });

  it('opens a link in a glance on shift+click and sends the link rect', () => {
    expect(tabPreload).toContain('const openLinkInGlance = (event) => {');
    expect(tabPreload).toContain('event.shiftKey');
    expect(tabPreload).toContain("target.closest('a[href]')");
    expect(tabPreload).toContain('anchor.getBoundingClientRect()');
    expect(tabPreload).toContain("document.addEventListener('click', openLinkInGlance, true)");
    expect(tabPreload).toContain('bridgeApi.openLink(absoluteUrl, source)');
    expect(tabPreload).toContain("openLink: (url, source) => ipcRenderer.send('glance:open-link', { url, source })");
    expect(tabPreload).toContain("open: (url, target, features, source) => ipcRenderer.sendSync('glance:open', { url, target, features, source })");
    expect(tabPreload).toContain('lastPointerSource');
  });

  it('keeps the opener handshake working in both directions', () => {
    expect(tabPreload).toContain('function installGlanceOpener');
    expect(tabPreload).toContain("Object.defineProperty(window, 'opener'");
    expect(tabPreload).toContain('window.close = function');
    expect(tabPreload).toContain("ipcRenderer.send('glance:to-opener'");
    expect(tabPreload).toContain("ipcRenderer.on('glance:deliver'");
    expect(tabPreload).toContain("ipcRenderer.on('glance:event'");
    expect(tabPreload).toContain('if (glanceId) {');
    expect(tabPreload).toContain('} else {');
  });

  it('draws the animated panel, background preview and floating buttons', () => {
    expect(overlayHtml).toContain('id="glance-stage"');
    expect(overlayHtml).toContain('id="glance-canvas"');
    expect(overlayHtml).toContain('id="glance-background"');
    expect(overlayHtml).toContain('id="glance-panel"');
    expect(overlayHtml).toContain('id="glance-buttons"');
    expect(overlayHtml).toContain('id="glance-close"');
    expect(overlayHtml).toContain('id="glance-expand"');
    expect(overlayHtml).toContain('id="glance-favicon"');
    expect(overlayHtml).toContain('id="glance-preview-title"');
    expect(overlayHtml).toContain('id="glance-site"');
    expect(overlayHtml).toContain('class="glance-progress"');
    expect(overlayHtml).toContain('data-nb-theme');
    expect(overlayHtml).not.toContain('<webview');
    expect(overlayHtml).toContain('styles/design-system.css');
    expect(overlayHtml).toContain("script-src 'self'");
    expect(overlayHtml).toContain('prefers-reduced-motion');
    expect(overlayPage).toContain('GLANCE_BACKGROUND_SCALE');
    expect(overlayPage).toContain('GLANCE_BACKGROUND_OPACITY');
    expect(overlayPage).toContain('GLANCE_OPEN_BOUNCE');
    expect(overlayPage).toContain('ARC_HEIGHT_RATIO');
    expect(overlayPage).toContain('function createArcFrames(');
    expect(overlayPage).toContain('function springProgress(');
    expect(overlayPage).toContain('function runOpenAnimation()');
    expect(overlayPage).toContain('function runCloseAnimation()');
    expect(overlayPage).toContain('if (cfg.background) showBackground(cfg.background);');
    expect(overlayPage).toContain('api.openDone(cfg.id)');
    expect(overlayPage).toContain('api.closeDone(cfg.id)');
    expect(overlayPage).toContain("api.action(cfg.id, 'close')");
    expect(overlayPage).toContain("api.action(cfg.id, 'expand')");
    // The page in the glance can never drive the overlay or its animation.
    expect(tabPreload).not.toContain('glance:overlay-message');
    expect(tabPreload).not.toContain('naptureGlanceOverlay');
  });

  it('copies Zen\'s exact opening motion and clicked-link snapshot', () => {
    expect(glanceSource).toContain('function captureElementPreview(');
    expect(glanceSource).toContain("type: 'element-preview'");
    expect(glanceSource).toContain('elementData: record.elementDataUrl');
    expect(overlayHtml).toContain('id="glance-element-preview"');
    expect(overlayHtml).toContain('object-fit: fill');
    expect(overlayPage).toContain('function showElementPreview(');
    expect(overlayPage).toContain("message.type === 'element-preview'");
    expect(overlayPage).toContain('BUTTON_ANIMATION_DURATION = 200');
    expect(overlayPage).toContain('BUTTON_X_OFFSET = -20');
    expect(overlayPage).toContain('springVisualDuration(total, bounce)');
    expect(overlayPage).toMatch(/state\.openAnimation = panel\.animate\(frames,\s*\{[^}]*easing: 'ease-in-out'/s);
    expect(overlayPage).toContain('springProgress(BUTTON_ANIMATION_DURATION, 0)');
    expect(overlayPage).toContain('springProgress(120, 0.25)');
    expect(overlayPage).toContain('duration: Math.max(1, duration / 4),');
  });

  it('animates from the link rect to the panel and dims the page behind it', () => {
    expect(GLANCE_BACKGROUND_SCALE).toBe(0.97);
    expect(GLANCE_BACKGROUND_OPACITY).toBe(0.3);
    expect(GLANCE_ANIMATION_DURATION).toBe(400);
    expect(glanceSource).toContain('GLANCE_PANEL_WIDTH_RATIO = 0.8');
    expect(glanceSource).toContain('layoutForWindow');
    expect(mainSource).toContain('glance.layoutForWindow(win)');
    expect(mainSource).toContain("if (glance.isView(contents)) return true;");
  });

  it('keeps the chrome widgets in place and matches the dynamic background colour', () => {
    expect(glanceSource).toContain('function surfaceForWindow(');
    expect(glanceSource).toContain('GLANCE_SURROUND_INSETS');
    expect(glanceSource).toContain('function frameAroundViewport(');
    expect(glanceSource).toContain('function overlayScopeFor(');
    expect(glanceSource).toContain('function resolveFrame(');
    expect(glanceSource).toContain('function raiseForWindow(');
    expect(glanceSource).toContain('function updateSurfaceForWindow(');
    expect(glanceSource).toContain('GLANCE_PANEL_FRAME_TOP');
    expect(glanceSource).toContain('GLANCE_PANEL_FRAME_BOTTOM');
    expect(glanceSource).not.toContain('bringChromePopupsForward');
    expect(mainSource).not.toContain('bringChromePopupsForward');
    expect(mainSource).toContain("'chrome-surface-updated'");
    expect(mainSource).toContain('glance.raiseForWindow');
    expect(read('preload.js')).toContain('setChromeSurface:');
    expect(read('renderer/renderer.js')).toContain('function reportChromeSurface()');
    expect(overlayHtml).toContain('--nb-viewport-radius');
    expect(overlayPage).toContain('function setBackgroundRect()');
    expect(overlayPage).toContain("message.type === 'surface'");
    expect(read('main/overlays.js')).toContain('raiseGlanceAbove(win)');
    expect(read('main/ipc/tabs.js')).toContain('raiseGlance(win)');
  });

  it('keeps the panel shadow inside the overlay so its edges are not clipped', () => {
    const rule = overlayHtml.match(/#glance-panel\s*\{([^}]*)\}/);
    expect(rule).toBeTruthy();
    expect(rule[1]).toContain('box-shadow: 0 2px 4px -2px rgba(0, 0, 0, 0.5), 0 1px 2px rgba(0, 0, 0, 0.3)');
    expect(rule[1]).not.toContain('--nb-shadow-popup');
    expect(rule[1]).not.toContain('--nb-shadow-sm');
  });

  it('keeps the live tab visible until the glance snapshot is ready', () => {
    expect(glanceSource).toContain("overlayView.setBackgroundColor('#00000000')");
    expect(glanceSource).not.toContain('overlayView.setBackgroundColor(surfaceColor())');
    expect(overlayHtml).toMatch(/#glance-canvas\s*\{[^}]*background:\s*transparent;/s);
    expect(overlayHtml).toMatch(/#glance-panel\s*\{[^}]*opacity:\s*0;/s);
    expect(overlayPage).toContain('BACKGROUND_WAIT_TIMEOUT');
    expect(overlayPage).toContain('function beginOpen()');
    expect(overlayPage).toContain("panel.style.opacity = '1'");
    expect(overlayPage).toContain('if (cfg.background) showBackground(cfg.background);');
  });

  it('gives the glance page the same right-click menu and themed scrollbars as a tab', () => {
    expect(glanceSource).toContain('function hostForContents(');
    expect(glanceSource).toContain('function boundsForContents(');
    expect(glanceSource).toContain('function tabIdForContents(');
    expect(mainSource).toContain('wireGlancePageContents(contents)');
    expect(mainSource).toContain("contents.on('context-menu', (event, params) => handleContextMenu(event, params, contents));");
    expect(mainSource).toContain('NAPTURE_SCROLLBAR_CSS');
    expect(mainSource).toContain('injectPageScrollbarCSS');
    expect(mainSource).toContain('glance.boundsForContents(targetWebContents)');
    expect(mainSource).toContain('glance.tabIdForContents(contents)');
    expect(mainSource).toContain('setViewWindowResolver((contents) => glance.hostForContents(contents));');
    expect(read('main/window-registry.js')).toContain('function setViewWindowResolver(');
    expect(read('main/overlays.js')).toContain('isGlanceContents');
    expect(read('main/overlays.js')).toContain('if (!menuForGlance) raiseGlanceAbove(win);');
  });
});

describe('glance opener location isolation', () => {
  function openerLocationMessages(page) {
    return page.webContents.sent
      .filter((entry) => entry.channel === 'glance:opener-location')
      .map((entry) => entry.payload.url);
  }

  it('passes only the opener origin to a glance window', () => {
    const { controller, opener, createdViews } = makeHarness();
    opener.getURL = () => 'https://shop.example.com/account?tab=orders';
    controller.open({ url: 'https://cdn.example.net/widget', openerContents: opener });
    const page = pageOf(createdViews);
    const argumentsList = page.options.webPreferences.additionalArguments;
    const openerArg = argumentsList.find((value) => value.startsWith('--napture-glance-opener-url='));

    expect(openerArg).toBe('--napture-glance-opener-url=' + encodeURIComponent('https://shop.example.com'));
    expect(decodeURIComponent(openerArg.split('=')[1])).toBe('https://shop.example.com');
    expect(openerArg).not.toContain('shop.example.com/account');
    expect(openerArg).not.toContain('tab=orders');
  });

  it('sends only the opener origin to a cross-origin glance page', () => {
    const { controller, opener, createdViews } = makeHarness();
    opener.getURL = () => 'https://shop.example.com/account?tab=orders';
    const record = controller.open({ url: 'https://evil.example/page', openerContents: opener });
    const page = pageOf(createdViews);
    page.webContents.getURL = () => 'https://evil.example/page';

    expect(controller.openerLocationFor(page.webContents)).toBe('https://shop.example.com');
    page.webContents.emit('did-navigate', {}, 'https://evil.example/page');
    page.webContents.emit('dom-ready');
    const locations = openerLocationMessages(page);
    expect(locations.length).toBeGreaterThan(0);
    for (const location of locations) expect(location).toBe('https://shop.example.com');
    expect(record.closed).toBe(false);
  });

  it('sends the full opener URL only to a same-origin glance page', () => {
    const { controller, opener, createdViews } = makeHarness();
    const openerUrl = 'https://shop.example.com/account?tab=orders';
    opener.getURL = () => openerUrl;
    const record = controller.open({ url: 'https://shop.example.com/help', openerContents: opener });
    const page = pageOf(createdViews);
    page.webContents.getURL = () => 'https://shop.example.com/help';

    expect(controller.openerLocationFor(page.webContents)).toBe(openerUrl);
    page.webContents.emit('did-navigate', {}, 'https://shop.example.com/help');
    expect(openerLocationMessages(page).pop()).toBe(openerUrl);

    // A page that later navigates to another origin goes back to the origin only.
    page.webContents.getURL = () => 'https://other.example/page';
    page.webContents.emit('did-navigate', {}, 'https://other.example/page');
    expect(openerLocationMessages(page).pop()).toBe('https://shop.example.com');
    expect(record.closed).toBe(false);
  });

  it('checks the opener origin in the main process for the preload handshake', () => {
    const registerGlanceIpc = require('../../napture/main/ipc/glance');
    const ipcMain = makeEmitter({});
    const openerLocationFor = jest.fn((sender, pageUrl) =>
      pageUrl === 'https://shop.example.com/help' ? 'https://shop.example.com/account?tab=orders' : 'https://shop.example.com');
    registerGlanceIpc({ ipcMain, glance: { open: jest.fn(), openerLocationFor } });

    const mainFrame = { id: 'main', url: 'https://shop.example.com/help' };
    const sameOrigin = {
      sender: { mainFrame },
      senderFrame: mainFrame,
      returnValue: undefined
    };
    ipcMain.emit('glance:opener-location', sameOrigin);
    expect(openerLocationFor).toHaveBeenCalledWith(sameOrigin.sender, 'https://shop.example.com/help');
    expect(sameOrigin.returnValue).toEqual({ url: 'https://shop.example.com/account?tab=orders' });

    const crossFrame = { id: 'main', url: 'https://evil.example/page' };
    const crossOrigin = {
      sender: { mainFrame: crossFrame },
      senderFrame: crossFrame,
      returnValue: undefined
    };
    ipcMain.emit('glance:opener-location', crossOrigin);
    expect(crossOrigin.returnValue).toEqual({ url: 'https://shop.example.com' });

    const subframe = {
      sender: { mainFrame },
      senderFrame: { id: 'child', url: 'https://shop.example.com/help' },
      returnValue: undefined
    };
    ipcMain.emit('glance:opener-location', subframe);
    expect(subframe.returnValue).toBeNull();
  });

  it('keeps the full opener URL out of a cross-origin opener stand-in', () => {
    const tabPreload = read('tab-preload.js');
    const extract = (source, name) => {
      const start = source.indexOf(`function ${name}(`);
      expect(start).toBeGreaterThan(-1);
      let depth = 0;
      for (let i = source.indexOf('{', start); i < source.length; i++) {
        const ch = source[i];
        if (ch === '"' || ch === "'" || ch === '`') {
          let j = i + 1;
          while (j < source.length && source[j] !== ch) {
            if (source[j] === '\\') j++;
            j++;
          }
          i = j;
          continue;
        }
        if (ch === '/' && source[i + 1] === '/') {
          i = source.indexOf('\n', i);
          if (i === -1) break;
          continue;
        }
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) return source.slice(start, i + 1);
        }
      }
      throw new Error(`unbalanced braces while extracting ${name}`);
    };
    const install = (pageOrigin, openerOrigin, openerHref) => {
      const window = {
        location: { origin: pageOrigin },
        __naptureGlanceHost: { post() {}, closeSelf() {} }
      };
      const context = vm.createContext({
        window,
        URL,
        MessageEvent: class MessageEvent { constructor(type, init) { this.type = type; Object.assign(this, init); } },
        console
      });
      vm.runInContext(
        `(${extract(tabPreload, 'installGlanceOpenerMainWorld')})(${JSON.stringify(openerOrigin)}, ${JSON.stringify(openerHref)});`,
        context
      );
      return window;
    };

    const openerUrl = 'https://shop.example.com/account?tab=orders';
    const cross = install('https://evil.example', 'https://shop.example.com', openerUrl);
    expect(cross.opener.location.href).toBe('https://shop.example.com');
    expect(cross.opener.location.toString()).toBe('https://shop.example.com');
    expect(String(cross.opener.location)).toBe('https://shop.example.com');
    expect(cross.opener.location.origin).toBe('https://shop.example.com');
    cross.__naptureGlanceOpenerLocation.update(openerUrl);
    expect(cross.opener.location.href).toBe('https://shop.example.com');

    const same = install('https://shop.example.com', 'https://shop.example.com', openerUrl);
    expect(same.opener.location.href).toBe(openerUrl);
    expect(same.opener.location.toString()).toBe(openerUrl);
    same.__naptureGlanceOpenerLocation.update('https://shop.example.com/account?tab=profile');
    expect(same.opener.location.href).toBe('https://shop.example.com/account?tab=profile');
    same.__naptureGlanceOpenerLocation.update('https://evil.example/page');
    expect(same.opener.location.href).toBe('https://shop.example.com');
  });

  it('reduces the command-line opener value to an origin in the preload', () => {
    const tabPreload = read('tab-preload.js');
    expect(tabPreload).toContain("argValue('napture-glance-opener-url')");
    expect(tabPreload).toContain('glanceOpenerOrigin = parsed.origin');
    expect(tabPreload).toContain("ipcRenderer.sendSync('glance:opener-location')");
    expect(tabPreload).toContain("ipcRenderer.on('glance:opener-location'");
    expect(tabPreload).toContain('applyOpenerHref(openerHref)');
  });
});
