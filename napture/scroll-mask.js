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
