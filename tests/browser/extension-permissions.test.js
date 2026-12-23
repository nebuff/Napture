// Regression tests for the optional-permission persistence shim. Electron's
// chrome.permissions.request rejects inside Napture's WebContentsView popups
// ("Could not find an active window"), which made password managers ask for
// clipboard access every time the popup opened.
const vm = require('vm');
const { installNapturePermissionsShim } = require('../../napture/extension-api-shim');

const MANIFEST = {
  permissions: ['storage', 'alarms'],
  optional_permissions: ['clipboardRead', 'clipboardWrite', 'nativeMessaging'],
  host_permissions: ['https://*/*', 'http://*/*'],
  optional_host_permissions: ['https://*.example.com/*']
};

function makeChrome(manifest, storage) {
  const data = storage || {};
  const chrome = {
    runtime: {
      id: 'test-extension-id',
      getManifest: () => manifest
    },
    storage: {
      local: {
        get(key, callback) {
          const result = { [key]: data[key] };
          if (typeof callback === 'function') callback(result);
          return Promise.resolve(result);
        },
        set(values) {
          Object.assign(data, values);
          return Promise.resolve();
        }
      }
    },
    permissions: {
      contains: () => Promise.resolve(false),
      request: () => Promise.reject(new Error('This function must be called during a user gesture')),
      getAll: () => Promise.resolve({ permissions: ['storage'], origins: [] }),
      remove: () => Promise.resolve(true)
    }
  };
  return { chrome, data };
}

function install(chrome) {
  vm.runInNewContext('(' + installNapturePermissionsShim.toString() + ')();', {
    chrome,
    Promise,
    setTimeout
  });
  return chrome;
}

describe('optional permission persistence', () => {
  test('grants declared optional permissions when Electron cannot prompt', async () => {
    const { chrome } = makeChrome(MANIFEST);
    install(chrome);

    await expect(chrome.permissions.contains({ permissions: ['clipboardRead', 'clipboardWrite'] })).resolves.toBe(false);
    await expect(chrome.permissions.request({ permissions: ['clipboardRead', 'clipboardWrite'] })).resolves.toBe(true);
    await expect(chrome.permissions.contains({ permissions: ['clipboardRead', 'clipboardWrite'] })).resolves.toBe(true);
  });

  test('remembers the grant for later popup sessions', async () => {
    const sharedStorage = {};
    const first = makeChrome(MANIFEST, sharedStorage);
    install(first.chrome);
    await first.chrome.permissions.request({ permissions: ['clipboardWrite'] });

    const second = makeChrome(MANIFEST, sharedStorage);
    install(second.chrome);
    await expect(second.chrome.permissions.contains({ permissions: ['clipboardWrite'] })).resolves.toBe(true);
  });

  test('refuses permissions the manifest does not declare', async () => {
    const { chrome } = makeChrome(MANIFEST);
    install(chrome);

    await expect(chrome.permissions.request({ permissions: ['management'] })).resolves.toBe(false);
    await expect(chrome.permissions.contains({ permissions: ['management'] })).resolves.toBe(false);
  });

  test('treats declared host patterns as covering narrower origins', async () => {
    // Electron's getManifest() reports https://*/* as https://*/.
    const manifest = Object.assign({}, MANIFEST, {
      host_permissions: ['https://*/', 'http://*/']
    });
    const { chrome } = makeChrome(manifest);
    install(chrome);

    // Proton VPN asks for its account hosts even though the manifest declares
    // the broader https://*/* pattern.
    const origins = ['https://account.proton.me/*', 'https://account.protonvpn.com/*'];
    await expect(chrome.permissions.contains({ permissions: ['proxy'], origins })).resolves.toBe(false);
    await expect(chrome.permissions.request({ origins })).resolves.toBe(true);
    await expect(chrome.permissions.contains({ origins })).resolves.toBe(true);
    await expect(chrome.permissions.request({ origins: ['https://account.example.com/*'] })).resolves.toBe(true);
    await expect(chrome.permissions.request({ origins: ['ftp://example.com/*'] })).resolves.toBe(false);
  });

  test('reports granted optional permissions from getAll', async () => {
    const { chrome } = makeChrome(MANIFEST);
    install(chrome);
    await chrome.permissions.request({ permissions: ['clipboardRead'], origins: ['https://*.example.com/*'] });

    const all = await chrome.permissions.getAll();
    expect(all.permissions).toEqual(expect.arrayContaining(['storage', 'alarms', 'clipboardRead']));
    expect(all.origins).toEqual(expect.arrayContaining(['https://*/*', 'https://*.example.com/*']));
  });

  test('supports Chrome callback style', (done) => {
    const { chrome } = makeChrome(MANIFEST);
    install(chrome);

    chrome.permissions.request({ permissions: ['clipboardWrite'] }, (granted) => {
      expect(granted).toBe(true);
      chrome.permissions.contains({ permissions: ['clipboardWrite'] }, (contained) => {
        expect(contained).toBe(true);
        done();
      });
    });
  });

  test('leaves non-extension pages alone', async () => {
    const pageChrome = {
      runtime: { getManifest: () => MANIFEST },
      permissions: { contains: () => Promise.resolve(false) }
    };
    install(pageChrome);

    await expect(pageChrome.permissions.contains({ permissions: ['clipboardRead'] })).resolves.toBe(false);
    expect(pageChrome.permissions.__naptureShim).toBeUndefined();
  });
});
