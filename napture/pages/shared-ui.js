// getAlphaSafeBlurScript
// Alpha-safe backdrop blur for menus on transparent window material.
//
// Chromium samples the backdrop after alpha premultiplication. When the root
// document is transparent (a system page over the OS material, or the chrome
// shell itself), a plain `backdrop-filter: blur()` has almost no colour left to
// blur, so content behind a menu stays sharp. This SVG filter un-premultiplies
// the backdrop, blurs an opaque copy and re-composites the original alpha.
// CSS opts in through `html.nb-alpha-blur`; documents that cannot load this
// script keep the plain blur.
(function () {
  var root = document.documentElement;
  if (!root) return;

  if (!document.getElementById('nb-alpha-safe-blur')) {
    var holder = document.createElement('div');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;';
    holder.innerHTML =
      '<svg width="0" height="0" focusable="false">' +
        '<defs>' +
          '<filter id="nb-alpha-safe-blur" x="-25%" y="-25%" width="150%" height="150%" color-interpolation-filters="sRGB">' +
            '<feComponentTransfer in="SourceGraphic" result="unpremultiplied">' +
              '<feFuncA type="linear" slope="0" intercept="1" />' +
            '</feComponentTransfer>' +
            '<feMorphology in="unpremultiplied" operator="dilate" radius="0.5" result="thickened" />' +
            '<feGaussianBlur in="thickened" stdDeviation="15" edgeMode="duplicate" result="blurred" />' +
            '<feColorMatrix in="SourceGraphic" type="matrix" result="alpha-only" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" />' +
            '<feMorphology in="alpha-only" operator="dilate" radius="7" result="alpha-dilated" />' +
            '<feGaussianBlur in="alpha-dilated" stdDeviation="15" edgeMode="duplicate" result="alpha-blurred" />' +
            '<feComposite in="blurred" in2="alpha-blurred" operator="in" result="clipped" />' +
            '<feComponentTransfer in="clipped">' +
              '<feFuncA type="linear" slope="1.8" />' +
            '</feComponentTransfer>' +
          '</filter>' +
        '</defs>' +
      '</svg>';
    (document.body || root).appendChild(holder);
  }

  root.classList.add('nb-alpha-blur');
})();

// getSystemPageThemeScript
(function () {
  var api = window.naptureAPI;
  if (!api || typeof api.getSystemPageTheme !== 'function') return;
  var root = document.documentElement;
  var body = document.body;
  if (!body) return;

  function reset() {
    root.style.removeProperty('--nb-bg-app');
    body.style.removeProperty('--nb-bg-app');
    body.classList.remove('has-light-theme');
  }

  function apply(theme) {
    var material = !!(theme && theme.material);
    root.classList.toggle('has-window-material', material);
    if (material || !theme || theme.enabled === false || !theme.color) {
      reset();
      return;
    }
    // The alias bridge resolves --bg-app from --nb-bg-app on the root; the
    // light-theme block redeclares it on <body>, so both carry the tone.
    root.style.setProperty('--nb-bg-app', theme.color);
    body.style.setProperty('--nb-bg-app', theme.color);
    body.classList.toggle('has-light-theme', theme.isLight === true);
  }

  function refresh() {
    var pending = api.getSystemPageTheme();
    if (pending && typeof pending.then === 'function') pending.then(apply, function () {});
  }

  refresh();
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) refresh();
  });
  if (typeof api.onSystemPageThemeChanged === 'function') {
    api.onSystemPageThemeChanged(apply);
  }
  if (typeof api.onSettingChanged === 'function') {
    api.onSettingChanged(function (data) {
      if (data && (data.key === 'dynamicBackground' || data.key === 'customBackgroundRules' || data.key === 'forceDarkMode')) refresh();
    });
  }
})();

// getSharedScrollMaskScript
/* ==========================================================================
   NAPTURE SCROLL EDGE FADE — napture/scroll-mask.js
   --------------------------------------------------------------------------
   The design-system half of Napture's scroll affordance: mark any scrolling
   element with class="nb-scroll" (or data-nb-scroll) and this runtime keeps
   the can-scroll-up / can-scroll-down / can-scroll-left / can-scroll-right
   classes in sync with its scroll position. The design system turns those
   classes into the edge gradients (design-system.css, section 8.13), so a
   region fades out at an edge only while there is more content past it.

   Loaded as a plain script by the chrome renderer and inlined into the
   napture:// pages through napture/src/components/shared-ui.js.
   ========================================================================== */

(function (global) {
  'use strict';

  var SELECTOR = '.nb-scroll, [data-nb-scroll]';
  var regions = [];
  var syncFrame = 0;
  var scanFrame = 0;
  var resizeObserver = null;

  function raf(callback) {
    if (typeof global.requestAnimationFrame === 'function') {
      return global.requestAnimationFrame(callback);
    }
    return global.setTimeout(callback, 16);
  }

  function toggle(el, name, on) {
    if (on !== el.classList.contains(name)) el.classList.toggle(name, on);
  }

  // An axis only counts when its overflow is scrollable. A horizontal strip
  // still reports scrollHeight larger than clientHeight from its vertical
  // padding while overflow-y is hidden, and must not fade top or bottom.
  function scrollsOn(style, axis) {
    if (!style) return true;
    var value = style[axis];
    if (!value) return true; // no resolved style (non-browser DOM)
    return value === 'auto' || value === 'scroll' || value === 'overlay';
  }

  // A region gains an edge class only while it can still scroll that way, so
  // the fade disappears as soon as the content ends at that edge. The 1px
  // slack absorbs fractional layout (523.5px of content is not an overflow).
  function update(el) {
    if (!el || !el.classList) return;
    var style = typeof global.getComputedStyle === 'function' ? global.getComputedStyle(el) : null;
    var scrollsY = scrollsOn(style, 'overflowY');
    var scrollsX = scrollsOn(style, 'overflowX');
    var top = el.scrollTop;
    var left = el.scrollLeft;
    toggle(el, 'can-scroll-up', scrollsY && top > 0);
    toggle(el, 'can-scroll-down', scrollsY && el.scrollHeight - top - el.clientHeight > 1);
    toggle(el, 'can-scroll-left', scrollsX && left > 0);
    toggle(el, 'can-scroll-right', scrollsX && el.scrollWidth - left - el.clientWidth > 1);
  }

  function sync() {
    syncFrame = 0;
    for (var i = regions.length - 1; i >= 0; i -= 1) {
      if (regions[i].isConnected === false) {
        if (resizeObserver) resizeObserver.unobserve(regions[i]);
        regions.splice(i, 1);
      } else {
        update(regions[i]);
      }
    }
  }

  function scheduleSync() {
    if (!syncFrame) syncFrame = raf(sync);
  }

  function scan() {
    scanFrame = 0;
    if (!global.document || !global.document.querySelectorAll) return;
    var found = global.document.querySelectorAll(SELECTOR);
    for (var i = 0; i < found.length; i += 1) {
      if (regions.indexOf(found[i]) !== -1) continue;
      regions.push(found[i]);
      if (resizeObserver) resizeObserver.observe(found[i]);
    }
    sync();
  }

  function scheduleScan() {
    if (!scanFrame) scanFrame = raf(scan);
  }

  function start() {
    var doc = global.document;
    if (!doc) return;

    if (typeof global.ResizeObserver === 'function') {
      resizeObserver = new global.ResizeObserver(scheduleScan);
    }
    // One capture-phase listener covers every region, including the ones the
    // renderer adds later (the tab strip is rebuilt on every tab change).
    doc.addEventListener('scroll', scheduleSync, true);
    doc.addEventListener('transitionend', scheduleScan, true);
    global.addEventListener('resize', scheduleScan);

    if (typeof global.MutationObserver === 'function') {
      // Child-list changes only: update() writes a class, and observing
      // attributes would make every fade retrigger this observer.
      new global.MutationObserver(scheduleScan).observe(doc.documentElement, {
        childList: true,
        subtree: true
      });
    }

    scan();
  }

  global.NaptureScrollMask = {
    update: update,
    scan: scheduleScan,
    sync: scheduleSync
  };
  // Older call sites used this name for the single-region update.
  global.updateScrollMask = update;

  if (global.document) {
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', start);
    } else {
      start();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
