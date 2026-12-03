/**
 * @jest-environment jsdom
 */
const { loadRendererFixture, sendPasteAndGo } = require('./helpers/renderer-fixture');

let addressInput;
let addressDisplay;
let addressContainer;
let navigate;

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

beforeAll(async () => {
  jest.useFakeTimers();
  loadRendererFixture();
  // Let the async startup block create its welcome tab.
  await Promise.resolve();
  await Promise.resolve();
  addressInput = document.getElementById('address-input');
  addressDisplay = document.getElementById('address-display');
  addressContainer = document.getElementById('address-container');
});

afterAll(() => {
  jest.useRealTimers();
});

beforeEach(() => {
  window.tabs = [makeTab()];
  window.activeTabId = 'tab-test';
  navigate = jest.fn();
  window.naptureAPI.navigate = navigate;
  window.naptureAPI.createTab = jest.fn();
  window.naptureAPI.closeTab = jest.fn();
  addressInput.value = '';
  addressInput.classList.add('hidden');
  addressDisplay.classList.remove('hidden');
  addressInput.blur();
});

function middleClickPaste(text) {
  window.naptureAPI.readClipboardText = jest.fn(() => Promise.resolve(text));
  addressContainer.dispatchEvent(new window.MouseEvent('auxclick', { button: 1, bubbles: true }));
}

describe('Address bar Paste and Go', () => {
  it('loads the clipboard from the address-bar menu', () => {
    // Opening the editor focuses the address input; the menu click then
    // arrives while that field is still the active target.
    addressDisplay.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

    sendPasteAndGo('example.com');

    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('https://example.com');
  });

  it('searches plain text pasted with Paste and Go', () => {
    addressDisplay.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

    sendPasteAndGo('c++ & rust');

    expect(navigate).toHaveBeenCalledWith('https://duckduckgo.com/?q=c%2B%2B%20%26%20rust');
  });

  it('ignores Paste and Go while the address bar is closed', () => {
    sendPasteAndGo('example.com');

    expect(navigate).not.toHaveBeenCalled();
  });

  it('loads the clipboard on middle-click paste', async () => {
    middleClickPaste('example.com/docs');
    await Promise.resolve();
    await Promise.resolve();

    expect(navigate).toHaveBeenCalledWith('https://example.com/docs');
  });

  it('searches plain text pasted with the middle click', async () => {
    middleClickPaste('how to test a browser');
    await Promise.resolve();
    await Promise.resolve();

    expect(navigate).toHaveBeenCalledWith(
      'https://duckduckgo.com/?q=how%20to%20test%20a%20browser'
    );
  });

  it('does nothing when the clipboard is empty', async () => {
    middleClickPaste('   ');
    await Promise.resolve();
    await Promise.resolve();

    expect(navigate).not.toHaveBeenCalled();
  });
});
