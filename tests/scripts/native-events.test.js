const fs = require('fs');
const path = require('path');

const renderer = fs.readFileSync(
  path.resolve(__dirname, '../../napture/renderer/renderer.js'),
  'utf8'
);
const browserCpp = fs.readFileSync(
  path.resolve(__dirname, '../../napture/src/native/browser_window.cpp'),
  'utf8'
);

describe('native event bridge', () => {
  test('defines the emitter used by the C++ bridge', () => {
    expect(renderer).toContain('window.__naptureNativeEmit =');
    expect(renderer).toContain("'napture-native-' + name");
  });

  test('provides the tab/download subscriptions the renderer calls', () => {
    for (const method of [
      'onTabLoadingState',
      'onTabNavigated',
      'onTabTitleUpdated',
      'onTabFaviconUpdated',
      'onDownloadUpdated'
    ]) {
      expect(renderer).toContain(`${method}: 'napture-native-`);
    }
  });

  test('sends isLoading as well as the legacy loading field', () => {
    expect(browserCpp).toContain('\\"isLoading\\":');
    expect(browserCpp).toContain('\\"loading\\":');
  });
});
