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

const SHIM_MARKER = '/* napture-extension-api-shim:v1 */';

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

const SHIM_SOURCE = `${SHIM_MARKER}\n(${installExtensionApiShim.toString()})();\n`;

module.exports = {
  SHIM_MARKER,
  SHIM_SOURCE,
  installExtensionApiShim
};
