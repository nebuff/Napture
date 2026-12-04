'use strict';

// Preload for a popup Napture draws inside its own window.
//
// The page is a plain view in the browser window, not a child browsing context,
// so it has no real opener and no real `window.close()`. Pages that log in
// through a popup depend on both: Gleam's giveaway placeholder refuses to run
// without an opener (it pings it every 100ms and waits for a signature), and
// OAuth callbacks close themselves when they are done.
//
// The stand-ins forward over IPC. Messages the page sends arrive at the opener
// as a normal `message` event, and messages from the opener are dispatched here
// with `source` set to the opener stand-in, because the placeholder only accepts
// replies whose source is its own `window.opener`.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

const argValue = (name) => {
  const prefix = `--${name}=`;
  const match = process.argv.find((arg) => typeof arg === 'string' && arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : '';
};

const popupId = argValue('napture-popup-id');
let openerUrl = '';
try {
  openerUrl = decodeURIComponent(argValue('napture-popup-opener-url') || '');
} catch (e) {
  openerUrl = '';
}

function installOpenerStandIn(openerHref) {
  const host = window.__napturePopupHost;
  if (!host) return;

  const openerOrigin = (() => {
    try { return new URL(openerHref).origin; } catch (e) { return ''; }
  })();

  const openerLocation = {
    href: openerHref,
    origin: openerOrigin,
    toString() { return openerHref; }
  };

  const standIn = {
    postMessage(data, targetOrigin) {
      try { host.post(data, String(targetOrigin == null ? '*' : targetOrigin)); } catch (e) {}
    },
    focus() {},
    blur() {},
    close() { try { host.closeSelf(); } catch (e) {} },
    get closed() { return false; },
    get location() { return openerLocation; },
    get document() { return null; },
    toString() { return '[object Window]'; }
  };

  try {
    Object.defineProperty(window, 'opener', { configurable: true, get: () => standIn });
  } catch (e) {
    try { window.opener = standIn; } catch (e2) {}
  }

  // OAuth callbacks and Gleam's placeholder close themselves once they are done;
  // a view has no window to close, so close the popup card instead.
  try {
    window.close = function () { try { host.closeSelf(); } catch (e) {} };
  } catch (e) {}

  try {
    Object.defineProperty(window, '__napturePopupHostEvents', {
      configurable: true,
      value: {
        deliver(payload) {
          if (!payload) return;
          const event = new MessageEvent('message', {
            data: payload.data,
            origin: typeof payload.origin === 'string' ? payload.origin : '*'
          });
          try { Object.defineProperty(event, 'source', { value: standIn, configurable: true }); } catch (e) {}
          window.dispatchEvent(event);
        }
      }
    });
  } catch (e) {}
}

contextBridge.exposeInMainWorld('__napturePopupHost', {
  post: (data, targetOrigin) => {
    if (!popupId) return;
    try { ipcRenderer.send('napture-popup:to-opener', { id: popupId, data, targetOrigin }); } catch (e) {}
  },
  closeSelf: () => {
    if (!popupId) return;
    try { ipcRenderer.send('napture-popup:close', { id: popupId }); } catch (e) {}
  }
});

ipcRenderer.on('napture-popup:deliver', (event, payload) => {
  try {
    contextBridge.executeInMainWorld({
      func: (data) => {
        if (window.__napturePopupHostEvents) window.__napturePopupHostEvents.deliver(data);
      },
      args: [payload]
    });
  } catch (e) {}
});

try {
  contextBridge.executeInMainWorld({ func: installOpenerStandIn, args: [openerUrl] });
} catch (e) {
  // Older Electron builds cannot run a function in the main world directly.
  try {
    webFrame.executeJavaScript(`(${installOpenerStandIn.toString()})(${JSON.stringify(openerUrl)})`);
  } catch (e2) {}
}
