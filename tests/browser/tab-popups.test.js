// Regression tests for issue #164: audio sometimes kept playing after a tab was
// closed or Napture was exited. A window a page opened with window.open() is a
// separate renderer with its own audio and its own BrowserWindow, so nothing on
// the tab's close path reached it. Main now tracks those windows per tab.
const fs = require('fs');
const path = require('path');

const { createTabPopupRegistry } = require('../../napture/main/tab-popups');

function fakePopup(overrides = {}) {
  const popup = {
    destroyed: false,
    closedListeners: [],
    once(event, listener) {
      if (event === 'closed') this.closedListeners.push(listener);
      return this;
    },
    isDestroyed() {
      return this.destroyed;
    },
    destroy() {
      this.destroyed = true;
      this.emitClosed();
    },
    // A popup the page closed itself: the window is gone without our destroy().
    closeFromPage() {
      this.destroyed = true;
      this.emitClosed();
    },
    emitClosed() {
      for (const listener of this.closedListeners.splice(0)) listener();
    },
    ...overrides
  };
  return popup;
}

describe('tab popup registry', () => {
  test('closes only the popups of the tab that is going away', () => {
    const registry = createTabPopupRegistry();
    const first = fakePopup();
    const second = fakePopup();
    const otherTab = fakePopup();

    registry.track('tab-1', first);
    registry.track('tab-1', second);
    registry.track('tab-2', otherTab);

    expect(registry.countForTab('tab-1')).toBe(2);
    expect(registry.closeForTab('tab-1')).toBe(2);

    expect(first.destroyed).toBe(true);
    expect(second.destroyed).toBe(true);
    expect(otherTab.destroyed).toBe(false);
    expect(registry.countForTab('tab-1')).toBe(0);
    expect(registry.countForTab('tab-2')).toBe(1);
  });

  test('forgets a popup the page closed itself', () => {
    const registry = createTabPopupRegistry();
    const popup = fakePopup();

    registry.track('tab-1', popup);
    popup.closeFromPage();

    expect(registry.countForTab('tab-1')).toBe(0);
    expect(registry.closeForTab('tab-1')).toBe(0);
    expect(popup.destroyed).toBe(true);
  });

  test('closeAll closes every popup and empties the registry', () => {
    const registry = createTabPopupRegistry();
    const popups = [fakePopup(), fakePopup(), fakePopup()];

    registry.track('tab-1', popups[0]);
    registry.track('tab-2', popups[1]);
    registry.track('tab-2', popups[2]);

    expect(registry.closeAll()).toBe(3);
    expect(popups.every((popup) => popup.destroyed)).toBe(true);
    expect(registry.closeAll()).toBe(0);
  });

  test('ignores missing tabs, missing windows and duplicate close calls', () => {
    const registry = createTabPopupRegistry();
    const popup = fakePopup();

    expect(() => registry.track(null, popup)).not.toThrow();
    expect(() => registry.track('tab-1', null)).not.toThrow();
    expect(registry.countForTab(null)).toBe(0);

    registry.track('tab-1', popup);
    registry.track('tab-1', popup);
    expect(registry.countForTab('tab-1')).toBe(1);

    registry.closeForTab('tab-1');
    expect(() => registry.closeForTab('tab-1')).not.toThrow();
    expect(popup.destroyed).toBe(true);
  });

  test('survives a window that refuses to close or cannot register a listener', () => {
    const registry = createTabPopupRegistry();
    const throwing = fakePopup({
      destroy() {
        throw new Error('window is locked');
      }
    });
    const noListenerSupport = { isDestroyed: () => false, destroy: jest.fn() };

    registry.track('tab-1', throwing);
    expect(() => registry.closeForTab('tab-1')).not.toThrow();
    expect(registry.countForTab('tab-1')).toBe(0);

    expect(() => registry.track('tab-2', noListenerSupport)).not.toThrow();
    registry.closeForTab('tab-2');
    expect(noListenerSupport.destroy).toHaveBeenCalledTimes(1);
  });
});

describe('tab close wiring', () => {
  const tabsSource = fs.readFileSync(path.resolve(__dirname, '../../napture/main/ipc/tabs.js'), 'utf8');
  const closeHandler = tabsSource.slice(tabsSource.indexOf("ipcMain.on('close-tab'"));
  const stopAt = closeHandler.indexOf('stopTabPlayback(view.webContents)');
  const destroyAt = closeHandler.indexOf('view.webContents.destroy()');
  const popupsAt = closeHandler.indexOf('closeTabPopupWindows(tabId)');

  test('a closing tab silences its page before the renderer is destroyed', () => {
    expect(stopAt).toBeGreaterThan(-1);
    expect(destroyAt).toBeGreaterThan(-1);
    expect(stopAt).toBeLessThan(destroyAt);
  });

  test('a closing tab takes the windows it opened with it', () => {
    expect(popupsAt).toBeGreaterThan(-1);
    // Slept tabs have no view, so the popups are closed before that check.
    expect(popupsAt).toBeLessThan(closeHandler.indexOf('const view = tabViews.get(tabId)'));
  });
});
