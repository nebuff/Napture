/**
 * @jest-environment jsdom
 */
const {
  loadRendererFixture,
  sendZoomChanged,
  sendTabNavigated
} = require('./helpers/renderer-fixture');

let addressDisplay;
let zoomControl;
let zoomIndicator;
let zoomSteps;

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
  jest.useFakeTimers();
  loadRendererFixture();
  // Let the async startup block create its welcome tab.
  await Promise.resolve();
  await Promise.resolve();
  addressDisplay = document.getElementById('address-display');
  zoomControl = document.getElementById('zoom-control');
  zoomIndicator = document.getElementById('zoom-indicator');
  zoomSteps = document.getElementById('zoom-steps');
});

afterAll(() => {
  jest.useRealTimers();
});

beforeEach(() => {
  window.tabs = [makeTab()];
  window.activeTabId = 'tab-test';
  window.naptureAPI.zoomReset = jest.fn();
  window.naptureAPI.zoomTo = jest.fn();
  zoomSteps.classList.remove('visible');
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

describe('Wheel zoom on the badge hotspot', () => {
  it('starts zooming from 100% even while the badge is hidden', () => {
    expect(zoomIndicator.classList.contains('hidden')).toBe(true);

    wheel(-1);

    expect(window.naptureAPI.zoomTo).toHaveBeenCalledWith(110);
    expect(zoomIndicator.classList.contains('hidden')).toBe(false);
    expect(zoomIndicator.textContent).toBe('110%');
    expect(zoomSteps.classList.contains('visible')).toBe(true);
    expect(zoomSteps.querySelector('.zoom-step.is-active')).not.toBeNull();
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
