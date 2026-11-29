const fs = require('fs');
const path = require('path');
const { cmakeListsContent } = require('../../scripts/native-cmake');

const mainCpp = fs.readFileSync(
  path.resolve(__dirname, '../../napture/src/native/main.cpp'),
  'utf8'
);
const browserCpp = fs.readFileSync(
  path.resolve(__dirname, '../../napture/src/native/browser_window.cpp'),
  'utf8'
);
const storeCpp = fs.readFileSync(
  path.resolve(__dirname, '../../napture/src/native/native_store.cpp'),
  'utf8'
);

describe('native settings and history store', () => {
  test('exposes the settings/history API to internal pages', () => {
    for (const method of [
      'getSettings',
      'saveSetting',
      'saveAllSettings',
      'resetAllSettings',
      'getHistory',
      'deleteHistoryItem',
      'deleteHistoryItems',
      'clearAllHistory',
      'clearBrowsingData'
    ]) {
      expect(mainCpp).toContain(`"${method}"`);
    }
  });

  test('uses a user data directory rather than the install directory', () => {
    expect(storeCpp).toContain('APPDATA');
    expect(storeCpp).toContain('Application Support');
    expect(storeCpp).toContain('XDG_CONFIG_HOME');
    expect(storeCpp).toContain('settings.json');
    expect(storeCpp).toContain('history.json');
  });

  test('records tab navigation and compiles the store', () => {
    expect(browserCpp).toContain('RecordHistoryVisit(url.ToString(), "")');
    expect(browserCpp).toContain('UpdateHistoryTitle(');
    expect(cmakeListsContent('cef_binary_test')).toContain('native_store.cpp');
  });
});
