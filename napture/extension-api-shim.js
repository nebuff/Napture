// Chrome extension API shim for service workers.
//
// Electron builds only a subset of Chromium's extension APIs. Permissions it
// does not implement (webNavigation, contextMenus, notifications, privacy and
// sidePanel today) are reported as "unknown" on load and the matching API
// object is undefined in the extension's JavaScript context. Extensions that
// touch one of those APIs at the top of their service worker never register:
// Bitwarden, for example, reads chrome.webNavigation.onCommitted while its
// background script initializes, so Chromium aborts the registration and the
// extension stays dead even though loadExtension() resolves.
//
// Electron offers no preload hook for extension service workers, but Napture
// owns the unpacked copy on disk, so extensions.js prepends SHIM_SOURCE to the
// worker script. The objects below keep feature detection and listener setup
// working without claiming capabilities the browser does not have: listeners
// never fire and the calls resolve as no-ops. Extension features that depend
// on these APIs (right-click menus, notifications, the side panel) remain
// unavailable until Electron implements them.
//
// Keep SHIM_SOURCE self-contained: it is copied verbatim into the extension.

'use strict';

const SHIM_MARKER = '/* napture-extension-api-shim:v2 */';

function installExtensionApiShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api) return;

  const event = () => ({
    addListener() {},
    removeListener() {},
    hasListener() {
      return false;
    }
  });

  // Never replace an API Electron did implement.
  const provide = (name, value) => {
    if (api[name]) return api[name];
    try {
      api[name] = value;
    } catch (e) {}
    return api[name];
  };

  const callbackThen = (callback, value, returned) => {
    if (typeof callback === 'function') callback(value);
    return Promise.resolve(returned === undefined ? value : returned);
  };

  provide('webNavigation', {
    onBeforeNavigate: event(),
    onCommitted: event(),
    onCompleted: event(),
    onDOMContentLoaded: event(),
    onErrorOccurred: event(),
    onCreatedNavigationTarget: event(),
    onReferenceFragmentUpdated: event(),
    onHistoryStateUpdated: event(),
    onTabReplaced: event(),
    getFrame(details, callback) {
      return callbackThen(callback, null);
    },
    getAllFrames(details, callback) {
      return callbackThen(callback, []);
    }
  });

  provide('contextMenus', {
    create(details, callback) {
      const id = 'napture-' + Math.random().toString(36).slice(2);
      if (typeof callback === 'function') callback();
      return id;
    },
    update(id, details, callback) {
      if (typeof callback === 'function') callback();
    },
    remove(id, callback) {
      if (typeof callback === 'function') callback();
    },
    removeAll(callback) {
      if (typeof callback === 'function') callback();
    },
    onClicked: event()
  });

  provide('notifications', {
    create(id, options, callback) {
      const notificationId = typeof id === 'string'
        ? id
        : 'napture-' + Math.random().toString(36).slice(2);
      const done = typeof options === 'function' ? options : callback;
      if (typeof done === 'function') done(notificationId);
      return Promise.resolve(notificationId);
    },
    update(id, options, callback) {
      if (typeof callback === 'function') callback(true);
      return Promise.resolve(true);
    },
    clear(id, callback) {
      if (typeof callback === 'function') callback(true);
      return Promise.resolve(true);
    },
    getAll(callback) {
      return callbackThen(callback, {});
    },
    getPermissionLevel(callback) {
      return callbackThen(callback, 'denied');
    },
    onClicked: event(),
    onButtonClicked: event(),
    onClosed: event()
  });

  // chrome.privacy is a tree of setting objects, e.g.
  // privacy.network.networkPredictionEnabled.get(...). Return the same inert
  // setting for any property so extensions can walk the tree safely.
  const privacySetting = () => {
    const setting = {
      get(details, callback) {
        return callbackThen(callback, { value: false, levelOfControl: 'not_controllable' });
      },
      set(details, callback) {
        return callbackThen(callback, undefined);
      },
      clear(details, callback) {
        return callbackThen(callback, undefined);
      },
      onChange: event()
    };
    if (typeof Proxy !== 'function') return setting;
    return new Proxy(setting, {
      get(target, name) {
        return name in target ? target[name] : setting;
      }
    });
  };

  provide('privacy', {
    network: privacySetting(),
    services: privacySetting(),
    websites: privacySetting()
  });

  provide('sidePanel', {
    setPanelBehavior(options, callback) {
      return callbackThen(callback, undefined);
    },
    getPanelBehavior(callback) {
      return callbackThen(callback, { openPanelOnActionClick: false });
    },
    setOptions(options, callback) {
      return callbackThen(callback, undefined);
    },
    getOptions(details, callback) {
      return callbackThen(callback, {});
    },
    open(options, callback) {
      return callbackThen(callback, undefined);
    },
    close(options, callback) {
      return callbackThen(callback, undefined);
    }
  });
}

// Optional permissions (clipboardRead/clipboardWrite, extra origins, ...) are
// normally granted through a browser prompt. Electron's permissions.request
// rejects inside Napture's WebContentsView popups ("Could not find an active
// window"), so password managers asked again on every popup open. Grant what
// the manifest already declares as optional and remember it in the extension's
// own storage, which the popup and settings pages read without a bridge.
function installNapturePermissionsShim() {
  const api = typeof chrome !== 'undefined' ? chrome : null;
  if (!api || !api.permissions || !api.storage || !api.storage.local ||
      !api.runtime || typeof api.runtime.getManifest !== 'function' || !api.runtime.id) {
    return false;
  }
  const permissions = api.permissions;
  if (permissions.__naptureShim) return true;
  try { permissions.__naptureShim = true; } catch (e) { return false; }

  const KEY = '__napture_granted_permissions_v1';
  let manifest = {};
  try { manifest = api.runtime.getManifest() || {}; } catch (e) {}
  const required = Array.isArray(manifest.permissions) ? manifest.permissions.slice() : [];
  const optional = Array.isArray(manifest.optional_permissions) ? manifest.optional_permissions.slice() : [];
  const hosts = Array.isArray(manifest.host_permissions) ? manifest.host_permissions.slice() : [];
  const optionalHosts = Array.isArray(manifest.optional_host_permissions) ? manifest.optional_host_permissions.slice() : [];

  const readGrants = () => new Promise((resolve) => {
    let settled = false;
    const done = (data) => {
      if (settled) return;
      settled = true;
      const value = data && data[KEY];
      resolve(value && typeof value === 'object' ? {
        permissions: Array.isArray(value.permissions) ? value.permissions : [],
        origins: Array.isArray(value.origins) ? value.origins : []
      } : { permissions: [], origins: [] });
    };
    try {
      const pending = api.storage.local.get(KEY, done);
      if (pending && typeof pending.then === 'function') pending.then(done, () => done(null));
      setTimeout(() => done(null), 200);
    } catch (e) {
      done(null);
    }
  });

  const writeGrants = (grants) => {
    try {
      const pending = api.storage.local.set({ [KEY]: grants });
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (e) {}
  };

  const wanted = (details) => ({
    permissions: details && Array.isArray(details.permissions) ? details.permissions.slice() : [],
    origins: details && Array.isArray(details.origins) ? details.origins.slice() : []
  });

  const covered = (grants, details) => {
    const want = wanted(details);
    return want.permissions.every((p) => required.indexOf(p) !== -1 || grants.permissions.indexOf(p) !== -1) &&
      want.origins.every((o) => hosts.indexOf(o) !== -1 || grants.origins.indexOf(o) !== -1);
  };

  const settle = (value, callback) => {
    if (typeof callback === 'function') {
      setTimeout(() => { try { callback(value); } catch (e) {} }, 0);
    }
    return Promise.resolve(value);
  };

  const nativeContains = typeof permissions.contains === 'function' ? permissions.contains.bind(permissions) : null;
  const nativeRemove = typeof permissions.remove === 'function' ? permissions.remove.bind(permissions) : null;
  const nativeGetAll = typeof permissions.getAll === 'function' ? permissions.getAll.bind(permissions) : null;

  permissions.contains = (details, callback) => {
    let nativeResult = Promise.resolve(false);
    try { if (nativeContains) nativeResult = Promise.resolve(nativeContains(details)); } catch (e) {}
    return nativeResult.catch(() => false)
      .then((ok) => (ok ? true : readGrants().then((grants) => covered(grants, details))))
      .then((ok) => settle(ok, callback));
  };

  permissions.request = (details, callback) => {
    const want = wanted(details);
    const allowed = want.permissions.every((p) => required.indexOf(p) !== -1 || optional.indexOf(p) !== -1) &&
      want.origins.every((o) => hosts.indexOf(o) !== -1 || optionalHosts.indexOf(o) !== -1 || o === '<all_urls>');
    if (!allowed) return settle(false, callback);
    return readGrants().then((grants) => {
      const next = { permissions: grants.permissions.slice(), origins: grants.origins.slice() };
      want.permissions.forEach((p) => { if (next.permissions.indexOf(p) === -1) next.permissions.push(p); });
      want.origins.forEach((o) => { if (next.origins.indexOf(o) === -1) next.origins.push(o); });
      writeGrants(next);
      return true;
    }).then((ok) => settle(ok, callback));
  };

  permissions.remove = (details, callback) => {
    const want = wanted(details);
    let nativeDone = Promise.resolve(true);
    try { if (nativeRemove) nativeDone = Promise.resolve(nativeRemove(details)).catch(() => true); } catch (e) {}
    return readGrants().then((grants) => {
      writeGrants({
        permissions: grants.permissions.filter((p) => want.permissions.indexOf(p) === -1),
        origins: grants.origins.filter((o) => want.origins.indexOf(o) === -1)
      });
      return nativeDone.then(() => true);
    }).then((ok) => settle(ok, callback));
  };

  permissions.getAll = (callback) => {
    let nativeResult = Promise.resolve(null);
    try { if (nativeGetAll) nativeResult = Promise.resolve(nativeGetAll()).catch(() => null); } catch (e) {}
    return Promise.all([nativeResult, readGrants()]).then(([nativeGrants, grants]) => {
      const nativePerms = nativeGrants && Array.isArray(nativeGrants.permissions) ? nativeGrants.permissions : [];
      const nativeOrigins = nativeGrants && Array.isArray(nativeGrants.origins) ? nativeGrants.origins : [];
      return settle({
        permissions: Array.from(new Set(required.concat(nativePerms, grants.permissions))),
        origins: Array.from(new Set(hosts.concat(nativeOrigins, grants.origins)))
      }, callback);
    });
  };

  return true;
}

const SHIM_SOURCE = `${SHIM_MARKER}\n(${installExtensionApiShim.toString()})();\n(${installNapturePermissionsShim.toString()})();\n`;

module.exports = {
  SHIM_MARKER,
  SHIM_SOURCE,
  installExtensionApiShim,
  installNapturePermissionsShim
};
