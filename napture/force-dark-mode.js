'use strict';

// Force dark mode for external web pages.
//
// Chromium's "Force Dark Mode for Web Contents" is a browser startup flag
// (--enable-features=WebContentsForceDark) in Electron, and nativeTheme
// .themeSource is global and only changes prefers-color-scheme. Neither can
// switch a single tab at runtime, so this fallback applies a dark stylesheet
// per tab, emulates prefers-color-scheme: dark for that tab, and skips pages
// that already render a dark theme.

const SETTING_KEY = 'forceDarkMode';
const DEFAULT_ENABLED = false;
const ROOT_CLASS = 'napture-force-dark-root';

// Only web pages get the effect. Internal pages (napture://, about:) and local
// files must keep their own colours.
function isInvertibleUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (e) {
    return false;
  }
}

const INVERT = 'invert(1) hue-rotate(180deg)';

// The root is inverted, then media and form controls are inverted a second
// time so they show their original colours (and the dark form styles below
// survive both passes). Only the root class triggers the rules.
const DARK_MODE_CSS = `
html.${ROOT_CLASS} {
  filter: ${INVERT} !important;
  background-color: #ffffff !important;
  color-scheme: light !important;
}
html.${ROOT_CLASS} img,
html.${ROOT_CLASS} picture,
html.${ROOT_CLASS} video,
html.${ROOT_CLASS} iframe,
html.${ROOT_CLASS} canvas,
html.${ROOT_CLASS} svg,
html.${ROOT_CLASS} object,
html.${ROOT_CLASS} embed,
html.${ROOT_CLASS} [style*="background-image"] {
  filter: ${INVERT} !important;
}
html.${ROOT_CLASS} input,
html.${ROOT_CLASS} textarea,
html.${ROOT_CLASS} select {
  filter: ${INVERT} !important;
  background-color: #2b2d31 !important;
  color: #e8eaed !important;
  border-color: #555b66 !important;
}
`;

const REMOVE_ROOT_SCRIPT = `(function () {
  try {
    var root = document.documentElement;
    if (root) root.classList.remove('${ROOT_CLASS}');
  } catch (e) {}
})()`;

// Reads the first opaque page background. A page that already chose a dark
// theme (for example through prefers-color-scheme) is left alone; a light or
// transparent page gets the invert class.
const APPLY_ROOT_SCRIPT = `(function () {
  try {
    var CLASS = '${ROOT_CLASS}';
    var root = document.documentElement;
    if (!root) return false;
    var parseColor = function (value) {
      if (!value) return null;
      var match = String(value).match(/rgba?\\(([^)]+)\\)/i);
      if (!match) return null;
      var parts = match[1].split(',').map(function (part) { return parseFloat(part); });
      if (parts.length < 3) return null;
      var alpha = parts.length > 3 ? parts[3] : 1;
      if (!(alpha > 0.1)) return null;
      return parts.slice(0, 3);
    };
    var luminance = function (rgb) {
      if (!rgb) return null;
      var r = rgb[0] / 255;
      var g = rgb[1] / 255;
      var b = rgb[2] / 255;
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    var background = null;
    if (document.body) background = parseColor(getComputedStyle(document.body).backgroundColor);
    if (!background) background = parseColor(getComputedStyle(root).backgroundColor);
    var lum = luminance(background);
    if (lum !== null && lum < 0.5) {
      root.classList.remove(CLASS);
      return false;
    }
    root.classList.add(CLASS);
    return true;
  } catch (e) {
    return false;
  }
})()`;

function isDestroyed(contents) {
  try {
    return typeof contents.isDestroyed === 'function' && contents.isDestroyed();
  } catch (e) {
    return true;
  }
}

function readUrl(contents, override) {
  if (typeof override === 'string' && override) return override;
  try {
    return contents.getURL() || '';
  } catch (e) {
    return '';
  }
}

function removeInsertedCss(contents, key) {
  if (!key) return;
  try {
    const pending = contents.removeInsertedCSS(key);
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch (e) {}
}

function runScript(contents, script) {
  try {
    const pending = contents.executeJavaScript(script);
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    return pending;
  } catch (e) {
    return null;
  }
}

function createForceDarkController(options = {}) {
  const getEnabled = typeof options.getEnabled === 'function' ? options.getEnabled : () => false;
  const states = new WeakMap();

  function getState(contents) {
    let state = states.get(contents);
    if (!state) {
      state = { cssKey: null, cssToken: null, url: '', wasActive: false, debuggerAttached: false };
      states.set(contents, state);
    }
    return state;
  }

  // Electron 43+ has a per-WebContents color scheme override. Older builds fall
  // back to the DevTools protocol media feature emulation for that tab.
  function setColorScheme(contents, state, enabled) {
    if (typeof contents.setColorScheme === 'function') {
      try {
        contents.setColorScheme(enabled ? 'dark' : 'inherit');
      } catch (e) {}
      return;
    }
    const dbg = contents.debugger;
    if (!dbg || typeof dbg.sendCommand !== 'function') return;
    try {
      if (enabled) {
        if (typeof dbg.isAttached === 'function' && !dbg.isAttached()) {
          dbg.attach('1.3');
          state.debuggerAttached = true;
        }
        const pending = dbg.sendCommand('Emulation.setEmulatedMedia', {
          media: '',
          features: [{ name: 'prefers-color-scheme', value: 'dark' }]
        });
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } else if (state.debuggerAttached) {
        state.debuggerAttached = false;
        const pending = dbg.sendCommand('Emulation.setEmulatedMedia', { media: '', features: [] });
        const detach = () => {
          try { if (typeof dbg.isAttached !== 'function' || dbg.isAttached()) dbg.detach(); } catch (e) {}
        };
        if (pending && typeof pending.then === 'function') pending.then(detach, detach);
        else detach();
      }
    } catch (e) {}
  }

  function clearCss(contents, state) {
    state.cssToken = null;
    const key = state.cssKey;
    state.cssKey = null;
    removeInsertedCss(contents, key);
  }

  function applyToContents(contents, urlOverride) {
    if (!contents || isDestroyed(contents)) return;
    const state = getState(contents);
    const url = readUrl(contents, urlOverride);
    const enabled = !!getEnabled() && isInvertibleUrl(url);
    const urlChanged = state.url !== url;
    state.url = url;

    if (!enabled) {
      clearCss(contents, state);
      setColorScheme(contents, state, false);
      if (state.wasActive || urlChanged) {
        state.wasActive = false;
        runScript(contents, REMOVE_ROOT_SCRIPT);
      }
      return;
    }

    if (urlChanged) clearCss(contents, state);
    state.wasActive = true;
    setColorScheme(contents, state, true);

    if (!state.cssKey && !state.cssToken) {
      const token = {};
      state.cssToken = token;
      try {
        const inserted = contents.insertCSS(DARK_MODE_CSS, { cssOrigin: 'user' });
        if (inserted && typeof inserted.then === 'function') {
          inserted.then((key) => {
            if (!key) return;
            if (state.cssToken !== token || isDestroyed(contents)) {
              removeInsertedCss(contents, key);
              return;
            }
            state.cssKey = key;
          }).catch(() => {});
        } else if (inserted) {
          state.cssKey = inserted;
          state.cssToken = token;
        }
      } catch (e) {
        state.cssToken = null;
      }
    }

    const pending = runScript(contents, APPLY_ROOT_SCRIPT);
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  }

  function wireTab(contents) {
    if (!contents || contents._naptureForceDarkWired) return;
    contents._naptureForceDarkWired = true;
    contents.on('did-start-navigation', (event, url, isInPlace, isMainFrame) => {
      if (isMainFrame === false || isInPlace) return;
      const state = states.get(contents);
      if (!state) return;
      state.cssKey = null;
      state.cssToken = null;
      state.wasActive = false;
    });
    contents.on('did-navigate', (event, url) => applyToContents(contents, url));
    contents.on('did-navigate-in-page', (event, url, isMainFrame) => {
      if (isMainFrame === false) return;
      applyToContents(contents, url);
    });
    contents.on('dom-ready', () => applyToContents(contents));
    contents.on('did-finish-load', () => applyToContents(contents));
  }

  return { applyToContents, wireTab };
}

module.exports = {
  SETTING_KEY,
  DEFAULT_ENABLED,
  ROOT_CLASS,
  DARK_MODE_CSS,
  APPLY_ROOT_SCRIPT,
  REMOVE_ROOT_SCRIPT,
  isInvertibleUrl,
  createForceDarkController
};
