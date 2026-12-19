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
  it('takes no empty slot in the address bar while the badge is hidden', () => {
    const base = CHROME_CSS.match(/\.zoom-control\s*\{([^}]*)\}/);
    expect(base).not.toBeNull();
    expect(base[1]).not.toMatch(/\bwidth\s*:/);

    const hidden = CHROME_CSS.match(/\.zoom-control:not\(\.has-zoom\)\s*\{([^}]*)\}/);
    expect(hidden).not.toBeNull();
    expect(hidden[1]).toMatch(/position:\s*absolute/);
    expect(hidden[1]).toMatch(/right:\s*0/);
    expect(hidden[1]).toMatch(/width:\s*\d+px/);

    const shown = CHROME_CSS.match(/\.zoom-control\.has-zoom\s*\{([^}]*)\}/);
    expect(shown).not.toBeNull();
    expect(shown[1]).toMatch(/position:\s*relative/);
    expect(shown[1]).toMatch(/width:\s*auto/);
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
