// Regression tests for issue #60: a fresh tab started its first navigation
// while its WebContentsView was still parked offscreen at -10000,-10000,
// background throttled and detached from the window. YouTube and Floatplane
// build their media pipeline from that first document, so playback failed
// until the tab was reloaded in a view that was already visible and sized.
//
// Main now presents the view before the first loadURL() for a tab that is
// shown right away, and leaves deferred (restored) tabs unloaded.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../napture/main.js'), 'utf8')
  + fs.readFileSync(path.resolve(__dirname, '../../napture/main/ipc/tabs.js'), 'utf8');
const rendererSource = fs.readFileSync(path.resolve(__dirname, '../../napture/renderer/renderer.js'), 'utf8');
const preloadSource = fs.readFileSync(path.resolve(__dirname, '../../napture/preload.js'), 'utf8');
const tabPreloadSource = fs.readFileSync(path.resolve(__dirname, '../../napture/tab-preload.js'), 'utf8');

// Same brace-matching extractor used by media-stream-restore.test.js.
function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`function ${name} not found`);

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
}

const createTabHandler = (() => {
  const start = mainSource.indexOf("ipcMain.on('create-tab'");
  const end = mainSource.indexOf("ipcMain.on('warmup-tab'", start);
  if (start === -1 || end === -1) throw new Error('create-tab handler not found');
  return mainSource.slice(start, end);
})();

const switchTabHandler = (() => {
  const start = mainSource.indexOf("ipcMain.on('switch-tab'");
  const end = mainSource.indexOf("ipcMain.on('set-sidebar-resizing'", start);
  if (start === -1 || end === -1) throw new Error('switch-tab handler not found');
  return mainSource.slice(start, end);
})();

const callOrder = (fn) => fn.mock.invocationCallOrder[0];

function makeView() {
  return {
    getBounds: () => ({ x: 240, y: 52, width: 800, height: 600 }),
    setBounds: jest.fn(),
    setVisible: jest.fn(),
    webContents: {
      isDestroyed: () => false,
      setAudioMuted: jest.fn(),
      focus: jest.fn()
    }
  };
}

function makeWindow(children = []) {
  return {
    isDestroyed: () => false,
    contentView: {
      children,
      addChildView: jest.fn(),
      removeChildView: jest.fn()
    }
  };
}

function loadPresentTabView() {
  const stubs = {
    setViewBackgroundThrottled: jest.fn(),
    resizeActiveView: jest.fn(),
    sendGlanceLinkModeForView: jest.fn(),
    tabViews: new Map()
  };
  const context = vm.createContext(stubs);
  vm.runInContext(
    `${extractFunction(mainSource, 'presentTabView')}\n;({ presentTabView });`,
    context
  );
  return { presentTabView: context.presentTabView, ...stubs };
}

describe('Fresh tab starts its first document in a visible view (issue #60)', () => {
  describe('create-tab ordering', () => {
    it('presents the view before the first loadURL', () => {
      expect(createTabHandler).toContain('presentTabView(win, state, tabId, view)');
      expect(createTabHandler.indexOf('presentTabView(win, state, tabId, view)'))
        .toBeLessThan(createTabHandler.indexOf('webContents.loadURL(url)'));
    });

    it('mounts the view in tabViews before presenting it, so resize can find it', () => {
      expect(createTabHandler.indexOf('tabViews.set(tabId, view)'))
        .toBeLessThan(createTabHandler.indexOf('presentTabView(win, state, tabId, view)'));
    });

    it('presents a restored or discarded tab before its document hydrates', () => {
      expect(switchTabHandler.indexOf('presentTabView(win, state, tabId, newActiveView)'))
        .toBeGreaterThan(-1);
      expect(switchTabHandler.indexOf('presentTabView(win, state, tabId, newActiveView)'))
        .toBeLessThan(switchTabHandler.indexOf('loadURL(targetUrl)'));
    });

    it('leaves deferred (session-restore) tabs unloaded', () => {
      const deferReturn = createTabHandler.indexOf('state.sleptTabs.add(tabId)');
      expect(deferReturn).toBeGreaterThan(-1);
      expect(deferReturn).toBeLessThan(createTabHandler.indexOf('presentTabView(win, state, tabId, view)'));
      expect(createTabHandler).toMatch(/if \(defer\) \{[\s\S]*?return;/);
    });
  });

  describe('presentTabView', () => {
    it('unthrottles, sizes, attaches and focuses the view before the page loads', () => {
      const { presentTabView, setViewBackgroundThrottled, resizeActiveView } = loadPresentTabView();
      const view = makeView();
      const win = makeWindow();
      const state = {
        activeTabId: null,
        lastViewportBounds: { x: 1, y: 2, width: 3, height: 4 },
        tabs: new Set(['tab-video'])
      };

      expect(presentTabView(win, state, 'tab-video', view)).toBe(true);

      expect(state.activeTabId).toBe('tab-video');
      expect(state.lastViewportBounds).toBeNull();
      expect(view.setVisible).toHaveBeenCalledWith(true);
      expect(setViewBackgroundThrottled).toHaveBeenCalledWith(view, false);
      expect(view.webContents.setAudioMuted).toHaveBeenCalledWith(false);
      expect(resizeActiveView).toHaveBeenCalledWith(win, true, true);
      // Mounting does not change the bounds, so sizing happens exactly once.
      expect(resizeActiveView).toHaveBeenCalledTimes(1);
      expect(win.contentView.addChildView).toHaveBeenCalledWith(view, 0);
      expect(view.webContents.focus).toHaveBeenCalled();

      // The frame sink is created from the layout, so sizing has to happen
      // before the view is mounted and before the page starts loading.
      expect(callOrder(view.setVisible)).toBeLessThan(callOrder(setViewBackgroundThrottled));
      expect(callOrder(setViewBackgroundThrottled)).toBeLessThan(callOrder(resizeActiveView));
      expect(callOrder(resizeActiveView)).toBeLessThan(callOrder(win.contentView.addChildView));
      expect(callOrder(win.contentView.addChildView)).toBeLessThan(callOrder(view.webContents.focus));
    });

    it('parks the tab that was showing so the new page is not hidden behind it', () => {
      const { presentTabView, tabViews } = loadPresentTabView();
      const previousView = makeView();
      const view = makeView();
      const win = makeWindow();
      const state = {
        activeTabId: 'tab-welcome',
        lastViewportBounds: null,
        tabs: new Set(['tab-welcome', 'tab-video'])
      };
      tabViews.set('tab-welcome', previousView);

      presentTabView(win, state, 'tab-video', view);

      expect(previousView.setBounds).toHaveBeenCalledWith({
        x: -10000,
        y: -10000,
        width: 800,
        height: 600
      });
      expect(previousView.setVisible).not.toHaveBeenCalled();
    });

    it('keeps renderer-owned overlays above the newly presented page', () => {
      const { presentTabView } = loadPresentTabView();
      const view = makeView();
      const suggestions = { webContents: { isDestroyed: () => false } };
      const win = makeWindow([suggestions]);
      const state = {
        activeTabId: null,
        lastViewportBounds: null,
        tabs: new Set(['tab-video']),
        suggestionsView: suggestions
      };

      presentTabView(win, state, 'tab-video', view);

      expect(win.contentView.addChildView).toHaveBeenCalledWith(view, 0);
      expect(win.contentView.removeChildView).toHaveBeenCalledWith(suggestions);
      expect(win.contentView.addChildView).toHaveBeenCalledWith(suggestions);
      // The page is mounted first, then the overlay is re-appended on top.
      const addCalls = win.contentView.addChildView.mock;
      expect(addCalls.invocationCallOrder[0]).toBeLessThan(addCalls.invocationCallOrder[1]);
    });

    it('does nothing when the window is already gone', () => {
      const { presentTabView, setViewBackgroundThrottled, resizeActiveView } = loadPresentTabView();
      const view = makeView();
      const state = { activeTabId: 'tab-welcome', lastViewportBounds: null, tabs: new Set(['tab-video']) };

      expect(presentTabView({ isDestroyed: () => true }, state, 'tab-video', view)).toBe(false);
      expect(state.activeTabId).toBe('tab-welcome');
      expect(view.setVisible).not.toHaveBeenCalled();
      expect(setViewBackgroundThrottled).not.toHaveBeenCalled();
      expect(resizeActiveView).not.toHaveBeenCalled();
    });
  });

  describe('renderer', () => {
    it('asks main to present the view only for a tab it switches to right away', () => {
      expect(rendererSource).toMatch(/if \(switchTo && !deferLoad\) createOptions\.activate = true;/);
    });

    it('forwards the activate hint with the create-tab request', () => {
      expect(rendererSource).toContain('window.naptureAPI.createTab(tabId, url, createOptions);');
      const sendOptions = rendererSource.indexOf('window.naptureAPI.createTab(tabId, url, createOptions);');
      expect(rendererSource.indexOf('createOptions.activate = true')).toBeLessThan(sendOptions);
    });

    it('keeps the activate hint in the create-tab payload sent by both preload bridges', () => {
      for (const source of [preloadSource, tabPreloadSource]) {
        const match = /createTab: \(tabId, url, options\) => ipcRenderer\.send\('create-tab', \{([\s\S]*?)\}\)/.exec(source);
        expect(match).not.toBeNull();
        expect(match[1]).toContain('activate: !!(options && options.activate)');
      }
    });
  });
});
