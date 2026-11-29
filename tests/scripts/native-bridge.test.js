const fs = require('fs');
const path = require('path');

const mainCpp = fs.readFileSync(
  path.resolve(__dirname, '../../napture/src/native/main.cpp'),
  'utf8'
);
const browserCpp = fs.readFileSync(
  path.resolve(__dirname, '../../napture/src/native/browser_window.cpp'),
  'utf8'
);

const BRIDGE_METHODS = [
  'createTab',
  'switchTab',
  'closeTab',
  'navigate',
  'goBack',
  'goForward',
  'reload',
  'resizeViewContents'
];

describe('native JS bridge', () => {
  test('every exposed method has a matching browser-process handler', () => {
    for (const method of BRIDGE_METHODS) {
      expect(mainCpp).toContain(`"${method}"`);
      expect(browserCpp).toContain(`name == "${method}"`);
    }
  });

  test('tracks tab browsers created asynchronously', () => {
    expect(browserCpp).toContain('pending_tab_ids_.push_back(tab_id)');
    expect(browserCpp).toContain('tab_browsers_[tab_id] = browser');
    expect(browserCpp).toContain('browser_id_to_tab_id_[browser->GetIdentifier()] = tab_id');
  });

  test('hosts tab content in Views rather than platform child windows', () => {
    expect(browserCpp).toContain('AddOverlayView');
    expect(browserCpp).toContain('CEF_DOCKING_MODE_CUSTOM');
    expect(browserCpp).not.toContain('SetAsChild');
    expect(browserCpp).not.toContain('SetWindowPos');
  });
});
