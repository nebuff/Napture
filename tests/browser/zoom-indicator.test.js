/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const {
  loadRendererFixture,
  sendZoomChanged,
  sendTabNavigated
} = require('./helpers/renderer-fixture');

const CHROME_CSS = fs.readFileSync(
  path.join(__dirname, '..', '..', 'napture', 'newebx', 'chrome', 'userChrome.css'),
  'utf8'
);

let addressDisplay;
let zoomControl;
let zoomIndicator;

const makeTab = (overrides = {}) => ({
  id: 'tab-test',
  url: 'napture://welcome',
  title: 'New Tab',
  isLoading: false,
  favicon: null,
  canGoBack: false,
  canGoForward: false,
  themeColor: null,
  openerTabId: null,
  ...overrides
});

function wheel(deltaY) {
  zoomControl.dispatchEvent(new window.WheelEvent('wheel', {
    deltaY,
    bubbles: true,
    cancelable: true
  }));
}

beforeAll(async () => {
  loadRendererFixture();
  // Let the async startup block create its welcome tab.
  await Promise.resolve();
  await Promise.resolve();
  addressDisplay = document.getElementById('address-display');
  zoomControl = document.getElementById('zoom-control');
  zoomIndicator = document.getElementById('zoom-indicator');
});

beforeEach(() => {
  window.tabs = [makeTab()];
  window.activeTabId = 'tab-test';
  window.naptureAPI.zoomReset = jest.fn();
  window.naptureAPI.zoomTo = jest.fn();
  // Every test starts at 100%, which also hides the badge again.
  sendZoomChanged(100, 'tab-test');
});

describe('Toolbar zoom indicator', () => {
  it('shows the active page zoom and resets it on click', () => {
    sendZoomChanged(125, 'tab-test');

    expect(zoomIndicator.classList.contains('hidden')).toBe(false);
    expect(zoomIndicator.textContent).toBe('125%');
    expect(zoomControl.classList.contains('has-zoom')).toBe(true);

    zoomIndicator.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

    expect(window.naptureAPI.zoomReset).toHaveBeenCalledTimes(1);
  });

  it('hides again when the page returns to 100%', () => {
    sendZoomChanged(150, 'tab-test');
    expect(zoomIndicator.classList.contains('hidden')).toBe(false);

    sendZoomChanged(100, 'tab-test');

    expect(zoomIndicator.classList.contains('hidden')).toBe(true);
    expect(zoomIndicator.textContent).toBe('');
    expect(zoomControl.classList.contains('has-zoom')).toBe(false);
  });

  it('ignores a zoom change reported for a background tab', () => {
    sendZoomChanged(175, 'other-tab');

    expect(zoomIndicator.classList.contains('hidden')).toBe(true);
  });

  it('takes the zoom from the active tab navigation payload', () => {
    sendTabNavigated({
      tabId: 'tab-test',
      url: 'https://example.com',
      title: 'Example',
      canGoBack: false,
      canGoForward: false,
      zoomPercent: 150
    });

    expect(zoomIndicator.classList.contains('hidden')).toBe(false);
    expect(zoomIndicator.textContent).toBe('150%');
  });
});

describe('Zoom hotspot layout', () => {
  it('keeps the wheel hotspot in the badge slot in the bar flow', () => {
    const base = CHROME_CSS.match(/\.zoom-control\s*\{([^}]*)\}/);
    expect(base).not.toBeNull();
    expect(base[1]).toMatch(/position:\s*relative/);
    expect(base[1]).toMatch(/width:\s*\d+px/);
    expect(base[1]).not.toMatch(/position:\s*absolute/);
    expect(CHROME_CSS).not.toContain('.zoom-control:not(.has-zoom)');

    const shown = CHROME_CSS.match(/\.zoom-control\.has-zoom\s*\{([^}]*)\}/);
    expect(shown).not.toBeNull();
    expect(shown[1]).toMatch(/width:\s*auto/);

    const clipped = CHROME_CSS.match(/\.zoom-control\.is-clipped\s*\{([^}]*)\}/);
    expect(clipped).not.toBeNull();
    expect(clipped[1]).toMatch(/display:\s*none/);
  });
});

describe('Zoom badge fit in the link bar', () => {
  it('hides the badge when it would spill past the link bar edge', () => {
    const bar = document.getElementById('address-container');
    bar.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 150, width: 150, height: 40 });
    zoomIndicator.getBoundingClientRect = () => ({ top: 6, bottom: 30, left: 140, right: 180, width: 40, height: 24 });

    sendZoomChanged(125, 'tab-test');

    expect(zoomIndicator.classList.contains('hidden')).toBe(true);
    expect(zoomControl.classList.contains('has-zoom')).toBe(false);
    // The wheel hotspot still knows the page is zoomed beyond 100%.
    wheel(-1);
    expect(window.naptureAPI.zoomTo).toHaveBeenCalledWith(150);

    delete bar.getBoundingClientRect;
    delete zoomIndicator.getBoundingClientRect;
  });

  it('shows the badge when the link bar has room for it', () => {
    const bar = document.getElementById('address-container');
    bar.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 220, width: 220, height: 40 });
    zoomIndicator.getBoundingClientRect = () => ({ top: 6, bottom: 30, left: 140, right: 180, width: 40, height: 24 });

    sendZoomChanged(125, 'tab-test');

    expect(zoomIndicator.classList.contains('hidden')).toBe(false);
    expect(zoomControl.classList.contains('has-zoom')).toBe(true);
    expect(zoomIndicator.textContent).toBe('125%');

    delete bar.getBoundingClientRect;
    delete zoomIndicator.getBoundingClientRect;
  });

  it('hides the wheel hotspot when the link bar is too compact', () => {
    const bar = document.getElementById('address-container');
    bar.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 60, width: 60, height: 40 });
    zoomControl.getBoundingClientRect = () => ({ top: 6, bottom: 32, left: 70, right: 80, width: 10, height: 26 });

    sendZoomChanged(100, 'tab-test');

    expect(zoomControl.classList.contains('is-clipped')).toBe(true);

    delete bar.getBoundingClientRect;
    delete zoomControl.getBoundingClientRect;
  });

  it('shows the wheel hotspot again when the link bar has room', () => {
    const bar = document.getElementById('address-container');
    bar.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 180, width: 180, height: 40 });
    zoomControl.getBoundingClientRect = () => ({ top: 6, bottom: 32, left: 120, right: 130, width: 10, height: 26 });

    sendZoomChanged(100, 'tab-test');

    expect(zoomControl.classList.contains('is-clipped')).toBe(false);

    delete bar.getBoundingClientRect;
    delete zoomControl.getBoundingClientRect;
  });

  it('hides the hotspot when the bar cannot hold the three-dot menu', () => {
    const bar = document.getElementById('address-container');
    const actions = document.getElementById('page-actions-btn');
    sendTabNavigated({
      tabId: 'tab-test',
      url: 'https://example.com',
      title: 'Example',
      canGoBack: false,
      canGoForward: false,
      zoomPercent: 100
    });
    bar.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 100, width: 100, height: 40 });
    actions.getBoundingClientRect = () => ({ top: 6, bottom: 30, left: 90, right: 114, width: 24, height: 24 });
    zoomControl.getBoundingClientRect = () => ({ top: 6, bottom: 32, left: 64, right: 74, width: 10, height: 26 });

    sendZoomChanged(100, 'tab-test');

    expect(actions.classList.contains('is-clipped')).toBe(true);
    expect(zoomControl.classList.contains('is-clipped')).toBe(true);

    delete bar.getBoundingClientRect;
    delete actions.getBoundingClientRect;
    delete zoomControl.getBoundingClientRect;
  });

  it('hides the zoom badge instead of pushing the three-dot menu off the bar', () => {
    const bar = document.getElementById('address-container');
    const actions = document.getElementById('page-actions-btn');
    sendTabNavigated({
      tabId: 'tab-test',
      url: 'https://example.com',
      title: 'Example',
      canGoBack: false,
      canGoForward: false,
      zoomPercent: 100
    });
    expect(actions.classList.contains('hidden')).toBe(false);

    bar.getBoundingClientRect = () => ({ top: 0, bottom: 40, left: 0, right: 200, width: 200, height: 40 });
    zoomIndicator.getBoundingClientRect = () => ({ top: 6, bottom: 30, left: 150, right: 190, width: 40, height: 24 });
    actions.getBoundingClientRect = () => {
      const right = zoomControl.classList.contains('has-zoom') ? 210 : 164;
      return { top: 6, bottom: 30, left: right - 24, right, width: 24, height: 24 };
    };

    sendZoomChanged(125, 'tab-test');

    expect(actions.classList.contains('is-clipped')).toBe(false);
    expect(zoomIndicator.classList.contains('hidden')).toBe(true);
    expect(zoomControl.classList.contains('has-zoom')).toBe(false);

    delete bar.getBoundingClientRect;
    delete zoomIndicator.getBoundingClientRect;
    delete actions.getBoundingClientRect;
  });
});

describe('Wheel zoom on the badge hotspot', () => {
  it('starts zooming from 100% even while the badge is hidden', () => {
    expect(zoomIndicator.classList.contains('hidden')).toBe(true);

    wheel(-1);

    expect(window.naptureAPI.zoomTo).toHaveBeenCalledWith(110);
    expect(zoomIndicator.classList.contains('hidden')).toBe(false);
    expect(zoomIndicator.textContent).toBe('110%');
  });

  it('steps up from the current level instead of adding 10%', () => {
    sendZoomChanged(125, 'tab-test');

    wheel(-1);

    expect(window.naptureAPI.zoomTo).toHaveBeenCalledWith(150);
    expect(zoomIndicator.textContent).toBe('150%');
  });

  it('steps down through the ladder and stops at the lowest level', () => {
    for (let i = 0; i < 10; i++) wheel(1);

    expect(window.naptureAPI.zoomTo).toHaveBeenCalledTimes(5);
    expect(window.naptureAPI.zoomTo).toHaveBeenLastCalledWith(50);
    expect(zoomIndicator.textContent).toBe('50%');
  });

  it('leaves the zoom alone when the wheel is used elsewhere in the address bar', () => {
    addressDisplay.dispatchEvent(new window.WheelEvent('wheel', {
      deltaY: -1,
      bubbles: true,
      cancelable: true
    }));

    expect(window.naptureAPI.zoomTo).not.toHaveBeenCalled();
    expect(zoomIndicator.classList.contains('hidden')).toBe(true);
  });
});
