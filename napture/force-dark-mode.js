'use strict';

// Force dark mode for external web pages.
//
// Chromium's "Force Dark Mode for Web Contents" is a browser startup flag
// (--enable-features=WebContentsForceDark) in Electron, and nativeTheme
// .themeSource is global and only changes prefers-color-scheme. Neither can
// switch a single tab at runtime, so this fallback applies a dark stylesheet
// per tab, emulates prefers-color-scheme: dark for that tab, and skips pages
// that already render a dark theme.

const sitePalette = require('./site-palette');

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

const INVERT = sitePalette.FORCE_DARK_TREATMENT;
const FORCE_DARK_BACKGROUND = sitePalette.FORCE_DARK_BACKGROUND;

// The root is inverted, then media and form controls are inverted a second
// time so they show their original colours (and the dark form styles below
// survive both passes). Only the root class triggers the rules.
const DARK_MODE_CSS = `
html.${ROOT_CLASS} {
  filter: ${INVERT} !important;
  background-color: ${FORCE_DARK_BACKGROUND} !important;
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

// Detects whether the page already renders a dark theme. It samples the
// effective page background at points around the viewport edge, walking up
// from the element under each point to the first opaque background. This
// catches dark themes painted on wrappers (#app, #root, full-screen divs)
// and colours in any CSS format (rgb, oklch, lab, color()) by resolving them
// through a canvas. Transparent pages fall back to the declared color-scheme
// and text colour. A page that already chose a dark theme is left alone; a
// light or transparent page gets the invert class.
const APPLY_ROOT_SCRIPT = `(function () {
  try {
    var CLASS = '${ROOT_CLASS}';
    var root = document.documentElement;
    if (!root) return false;
    if (!document.body && document.readyState === 'loading') return false;
    var probe = null;
    var probeCtx = null;
    var cache = {};
    var parseColor = function (value) {
      if (!value) return null;
      var str = String(value).trim().toLowerCase();
      if (!str || str === 'transparent') return null;
      if (Object.prototype.hasOwnProperty.call(cache, str)) return cache[str];
      var result = null;
      var match = str.match(/^rgba?\\(([^)]+)\\)$/);
      if (match) {
        var parts = match[1].split(',');
        if (parts.length >= 3) {
          var r = parseFloat(parts[0]);
          var g = parseFloat(parts[1]);
          var b = parseFloat(parts[2]);
          var alpha = parts.length > 3 ? parseFloat(parts[3]) : 1;
          if (!isNaN(r) && !isNaN(g) && !isNaN(b) && !isNaN(alpha) && alpha > 0.05) {
            result = [r, g, b, alpha];
          }
        }
      }
      if (!result) {
        try {
          if (!probeCtx) {
            probe = document.createElement('canvas');
            probe.width = 1;
            probe.height = 1;
            probeCtx = probe.getContext('2d', { willReadFrequently: true });
          }
          if (probeCtx) {
            probeCtx.clearRect(0, 0, 1, 1);
            probeCtx.fillStyle = 'rgba(0, 0, 0, 0)';
            probeCtx.fillStyle = str;
            probeCtx.fillRect(0, 0, 1, 1);
            var pixel = probeCtx.getImageData(0, 0, 1, 1).data;
            if (pixel[3] > 12) result = [pixel[0], pixel[1], pixel[2], pixel[3] / 255];
          }
        } catch (e) {}
      }
      cache[str] = result;
      return result;
    };
    var luminance = function (rgb) {
      if (!rgb) return null;
      var r = rgb[0] / 255;
      var g = rgb[1] / 255;
      var b = rgb[2] / 255;
      var lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      var alpha = rgb.length > 3 ? rgb[3] : 1;
      return lum * alpha + (1 - alpha);
    };
    var effectiveBackgroundAt = function (x, y) {
      try {
        var el = document.elementFromPoint(x, y);
        while (el) {
          var style = getComputedStyle(el);
          var rgb = parseColor(style.backgroundColor);
          if (rgb && (rgb.length < 4 || rgb[3] >= 0.5)) return rgb;
          el = el.parentElement;
        }
      } catch (e) {}
      return null;
    };
    var samples = [];
    try {
      var width = Math.max(window.innerWidth || 0, root.clientWidth || 0);
      var height = Math.max(window.innerHeight || 0, root.clientHeight || 0);
      if (width > 0 && height > 0) {
        var points = [
          [2, 2],
          [Math.floor(width / 2), 2],
          [width - 3, 2],
          [2, Math.floor(height / 2)],
          [width - 3, Math.floor(height / 2)],
          [2, height - 3],
          [Math.floor(width / 2), height - 3],
          [width - 3, height - 3]
        ];
        for (var p = 0; p < points.length; p++) {
          var sample = effectiveBackgroundAt(points[p][0], points[p][1]);
          if (sample) samples.push(sample);
        }
      }
    } catch (e) {}
    var firstBackground = function () {
      var elements = [document.body, root];
      try {
        var selectors = ['#app', '#root', '#__next', '#content', '#main', 'main', '[role="main"]'];
        for (var s = 0; s < selectors.length; s++) {
          var nodes = document.querySelectorAll(selectors[s]);
          for (var n = 0; n < nodes.length && n < 4; n++) elements.push(nodes[n]);
        }
      } catch (e) {}
      for (var i = 0; i < elements.length; i++) {
        var el = elements[i];
        if (!el) continue;
        try {
          var style = getComputedStyle(el);
          var rgb = parseColor(style.backgroundColor);
          if (rgb && (rgb.length < 4 || rgb[3] >= 0.5)) return rgb;
        } catch (e) {}
      }
      return null;
    };
    var isDark = false;
    if (samples.length) {
      var darkCount = 0;
      for (var i = 0; i < samples.length; i++) {
        var sampleLum = luminance(samples[i]);
        if (sampleLum !== null && sampleLum < 0.5) darkCount++;
      }
      isDark = darkCount * 2 >= samples.length;
    } else {
      var background = firstBackground();
      var lum = luminance(background);
      if (lum !== null) {
        isDark = lum < 0.5;
      } else {
        var textLum = null;
        try {
          var textEl = document.body || root;
          textLum = luminance(parseColor(getComputedStyle(textEl).color));
        } catch (e) {}
        if (textLum !== null && textLum > 0.6) {
          isDark = true;
        } else {
          try {
            var schemes = [];
            var rootScheme = getComputedStyle(root).colorScheme;
            if (rootScheme) schemes.push(String(rootScheme));
            if (document.body) {
              var bodyScheme = getComputedStyle(document.body).colorScheme;
              if (bodyScheme) schemes.push(String(bodyScheme));
            }
            var joined = schemes.join(' ');
            isDark = /(^|\\s)dark(\\s|$)/.test(joined) && !/(^|\\s)light only(\\s|$)/.test(joined);
          } catch (e) {}
        }
      }
    }
    if (isDark) {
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
      state = { cssKey: null, cssToken: null, url: '', wasActive: false, debuggerAttached: false, recheckTimers: [] };
      states.set(contents, state);
    }
    return state;
  }

  function clearRechecks(state) {
    if (!state || !state.recheckTimers) return;
    for (const timer of state.recheckTimers) clearTimeout(timer);
    state.recheckTimers = [];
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
      clearRechecks(state);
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

  // Some sites apply their dark theme from JavaScript after load. Re-check
  // once shortly after load and once more to drop the invert class again.
  function scheduleRecheck(contents) {
    if (!contents || isDestroyed(contents)) return;
    const state = getState(contents);
    clearRechecks(state);
    const delays = [300, 1200];
    state.recheckTimers = delays.map((delay) => {
      const timer = setTimeout(() => {
        if (isDestroyed(contents)) return;
        applyToContents(contents);
      }, delay);
      if (timer && typeof timer.unref === 'function') timer.unref();
      return timer;
    });
  }

  function wireTab(contents) {
    if (!contents || contents._naptureForceDarkWired) return;
    contents._naptureForceDarkWired = true;
    contents.on('did-start-navigation', (event, url, isInPlace, isMainFrame) => {
      if (isMainFrame === false || isInPlace) return;
      const state = getState(contents);
      clearRechecks(state);
      state.cssKey = null;
      state.cssToken = null;
      state.wasActive = false;
    });
    contents.on('did-navigate', (event, url) => {
      applyToContents(contents, url);
      scheduleRecheck(contents);
    });
    contents.on('did-navigate-in-page', (event, url, isMainFrame) => {
      if (isMainFrame === false) return;
      applyToContents(contents, url);
      scheduleRecheck(contents);
    });
    contents.on('dom-ready', () => {
      applyToContents(contents);
      scheduleRecheck(contents);
    });
    contents.on('did-finish-load', () => {
      applyToContents(contents);
      scheduleRecheck(contents);
    });
  }

  return { applyToContents, wireTab };
}

module.exports = {
  SETTING_KEY,
  DEFAULT_ENABLED,
  ROOT_CLASS,
  FORCE_DARK_BACKGROUND,
  FORCE_DARK_TREATMENT: INVERT,
  DARK_MODE_CSS,
  APPLY_ROOT_SCRIPT,
  REMOVE_ROOT_SCRIPT,
  isInvertibleUrl,
  resolveForceDarkEnabled: sitePalette.resolveForceDarkEnabled,
  applyForceDarkTreatment: sitePalette.applyForceDarkTreatment,
  resolveDynamicBackgroundColor: sitePalette.resolveDynamicBackgroundColor,
  createForceDarkController
};
