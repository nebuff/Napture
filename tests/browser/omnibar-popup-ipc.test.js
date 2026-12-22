// The downloads menu keeps itself open while its row buttons act on a download,
// and it is placed again from the height the popup measured so a tall menu is
// not cut off at the bottom of the window.
jest.mock('../../napture/download-safety', () => ({
  ...jest.requireActual('../../napture/download-safety'),
  openDownloadedFileSafely: jest.fn()
}));

const os = require('os');
const path = require('path');

const registerOmnibarPopupIpc = require('../../napture/main/ipc/omnibar-popup');

function createHarness(options = {}) {
  const listeners = new Map();
  const win = {
    isDestroyed: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
    webContents: { send: jest.fn(), isDestroyed: () => false }
  };
  const view = {
    getBounds: () => ({ x: 500, y: 600, width: 300, height: 100 }),
    setBounds: jest.fn()
  };
  const state = {
    omnibarPopupView: view,
    isOmnibarPopupVisible: true,
    activeOmnibarPopupType: options.popupType || 'downloads',
    lastOmnibarPopupRect: { left: 900, right: 1100, top: 600, bottom: 640 },
    lastOmnibarPopupPlacement: options.placement || null
  };
  const hideOmnibarPopup = jest.fn();
  const positionOmnibarPopup = jest.fn(() => ({ x: 50, y: 40 }));
  const activeWidgetPopupPosition = jest.fn(() => ({ x: 10, y: 20 }));

  registerOmnibarPopupIpc({
    ipcMain: { on: (name, fn) => listeners.set(name, fn) },
    app: { getPath: () => os.tmpdir() },
    fs: { existsSync: () => false },
    path,
    shell: { openPath: jest.fn() },
    dialog: {},
    nativeTheme: { shouldUseDarkColors: true },
    BrowserWindow: { getFocusedWindow: () => null },
    browserWindows: [],
    getWindowFromWebContents: () => win,
    getWindowState: () => state,
    showOmnibarPopup: jest.fn(),
    positionOmnibarPopup,
    activeWidgetPopupPosition,
    hideOmnibarPopup,
    dismissPagePopups: jest.fn(),
    resolveStoredThemeColor: () => null,
    sitePalette: { buildSitePalette: () => null },
    setDownloadHistory: jest.fn(),
    saveDownloadHistory: jest.fn(),
    clearAllHistory: jest.fn()
  });

  return { listeners, win, view, state, hideOmnibarPopup, positionOmnibarPopup, activeWidgetPopupPosition };
}

describe('Omnibar popup actions', () => {
  it.each(['pause-download', 'resume-download', 'cancel-download'])(
    'keeps the menu open for %s so the row can repaint itself',
    async (action) => {
      const { listeners, win, hideOmnibarPopup } = createHarness();

      await listeners.get('omnibar-popup-action')({ sender: {} }, { action, data: { id: 'dl-1' } });

      expect(hideOmnibarPopup).not.toHaveBeenCalled();
      expect(win.webContents.send).toHaveBeenCalledWith('omnibar-popup-action', {
        action,
        data: { id: 'dl-1' }
      });
    }
  );

  it('keeps the Active Widgets menu open when a card control is clicked', async () => {
    const { listeners, win, hideOmnibarPopup } = createHarness({ popupType: 'active-widgets' });

    await listeners.get('omnibar-popup-action')(
      { sender: {} },
      { action: 'active-widget-click', data: { id: 'media-btn-play' } }
    );

    expect(hideOmnibarPopup).not.toHaveBeenCalled();
    expect(win.webContents.send).toHaveBeenCalledWith('omnibar-popup-action', {
      action: 'active-widget-click',
      data: { id: 'media-btn-play' }
    });
  });

  it('closes the menu for an action that leaves it', async () => {
    const { listeners, hideOmnibarPopup } = createHarness();

    await listeners.get('omnibar-popup-action')(
      { sender: {} },
      { action: 'open-url', data: { url: 'napture://downloads', newTab: true } }
    );

    expect(hideOmnibarPopup).toHaveBeenCalledTimes(1);
  });
});

describe('Omnibar popup height report', () => {
  it('places a regular menu again from its measured height', () => {
    const { listeners, view, state, positionOmnibarPopup } = createHarness();

    listeners.get('set-omnibar-popup-height')({ sender: {} }, 300);

    expect(positionOmnibarPopup).toHaveBeenCalledWith(
      { x: 0, y: 0, width: 1200, height: 800 },
      'downloads',
      state.lastOmnibarPopupRect,
      300,
      300
    );
    // The old bottom clamp would have cut this menu to 188px in place.
    expect(view.setBounds).toHaveBeenCalledWith({ x: 50, y: 40, width: 300, height: 300 });
  });

  it('keeps an Active Widgets menu on its own placement', () => {
    const { listeners, view, state, positionOmnibarPopup, activeWidgetPopupPosition } =
      createHarness({ popupType: 'active-widgets' });

    listeners.get('set-omnibar-popup-height')({ sender: {} }, 300);

    expect(positionOmnibarPopup).not.toHaveBeenCalled();
    expect(activeWidgetPopupPosition).toHaveBeenCalledWith(
      { x: 0, y: 0, width: 1200, height: 800 },
      state.lastOmnibarPopupRect,
      300,
      188,
      null
    );
    expect(view.setBounds).toHaveBeenCalledWith({ x: 10, y: 20, width: 300, height: 188 });
  });
});
