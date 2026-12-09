// Live view's native view, with the window and session modules stood in: how the view that shows
// the Kindle's own page is made, and what it may do.
const mockViews = [];

jest.mock('electron', () => {
  class WebContentsView {
    constructor(options) {
      this.options = options;
      this.handlers = {};
      this.webContents = {
        on: (name, fn) => { this.handlers[name] = fn; },
        setWindowOpenHandler: (fn) => { this.openHandler = fn; },
        loadURL: jest.fn(() => Promise.resolve()),
        isDestroyed: () => false,
        close: jest.fn()
      };
      mockViews.push(this);
    }
    setBackgroundColor() {}
    setBorderRadius() {}
    setVisible() {}
    setBounds() {}
  }
  return {
    WebContentsView,
    session: {
      fromPartition: () => ({ cookies: { set: async () => {} }, clearStorageData: () => {} })
    }
  };
});

const { createGrimoireLive } = require('../../napture/main/grimoire-live');

async function openLive() {
  const live = createGrimoireLive({ getActiveView: () => null, log: () => {} });
  const children = [];
  const win = {
    id: 1,
    isDestroyed: () => false,
    once: () => {},
    contentView: { children, addChildView: (view) => children.push(view), removeChildView: () => {} }
  };
  const owner = { id: 7, isDestroyed: () => false, once: () => {}, send: jest.fn() };
  await live.open({
    win,
    owner,
    origin: 'http://192.168.1.20:8765',
    path: '/live',
    cookie: { name: 'grimoire_session', value: 'a'.repeat(32) },
    rect: { x: 0, y: 0, width: 400, height: 300 }
  });
  return mockViews[mockViews.length - 1];
}

function navigation(url) {
  return { url, preventDefault: jest.fn() };
}

describe('Grimoire Live view pane', () => {
  test('is sandboxed and isolated from the rest of Napture', async () => {
    const view = await openLive();

    expect(view.options.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    });
    expect(view.options.webPreferences.preload).toBeUndefined();
    expect(view.webContents.loadURL).toHaveBeenCalledWith('http://192.168.1.20:8765/live');
  });

  test('opens no new windows', async () => {
    const view = await openLive();

    expect(typeof view.openHandler).toBe('function');
    expect(view.openHandler({ url: 'https://example.com/' })).toEqual({ action: 'deny' });
    expect(view.openHandler({ url: 'http://192.168.1.20:8765/live' })).toEqual({ action: 'deny' });
  });

  test.each(['will-navigate', 'will-redirect'])('stays on the Kindle on %s', async (name) => {
    const view = await openLive();
    const handler = view.handlers[name];
    expect(typeof handler).toBe('function');

    const away = navigation('https://example.com/');
    handler(away, away.url);
    expect(away.preventDefault).toHaveBeenCalled();

    // Another address on the network, or another port on the Kindle, is not the Kindle's page.
    const otherHost = navigation('http://192.168.1.21:8765/live');
    handler(otherHost, otherHost.url);
    expect(otherHost.preventDefault).toHaveBeenCalled();
    const otherPort = navigation('http://192.168.1.20:9000/live');
    handler(otherPort, otherPort.url);
    expect(otherPort.preventDefault).toHaveBeenCalled();
    const junk = navigation('not a url');
    handler(junk, junk.url);
    expect(junk.preventDefault).toHaveBeenCalled();

    // The page reloading itself, or moving within the Kindle's own origin, is left alone.
    const home = navigation('http://192.168.1.20:8765/live?fit=1');
    handler(home, home.url);
    expect(home.preventDefault).not.toHaveBeenCalled();
  });
});
