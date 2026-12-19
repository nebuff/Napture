'use strict';

// Floating "watermark" preview for the multimedia widget.
//
// When the Active Widgets area is compact (icon strip in a horizontal bar,
// collapsed rail, narrow panel, or unplaced) the widget cannot draw its video
// inline. This module sends the same frames to tab-preload.js in the active
// tab's page, which draws a small fixed canvas in the bottom-right corner with
// `pointer-events: none` so every click and wheel event reaches the page
// underneath. The main process watches the cursor position to fade the frame
// when the pointer is over it.

const WATERMARK_MAX_WIDTH = 220;
const WATERMARK_MAX_HEIGHT = 140;
const WATERMARK_MARGIN = 16;
const HOVER_POLL_MS = 50;
const MIN_ASPECT = 0.4;
const MAX_ASPECT = 3.2;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normalizeAspect(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    return clamp(w / h, MIN_ASPECT, MAX_ASPECT);
  }
  return 16 / 9;
}

function watermarkSizeFor(sourceWidth, sourceHeight, maxWidth, maxHeight) {
  const ratio = normalizeAspect(sourceWidth, sourceHeight);
  const limitWidth = Math.max(1, Number(maxWidth) || WATERMARK_MAX_WIDTH);
  const limitHeight = Math.max(1, Number(maxHeight) || WATERMARK_MAX_HEIGHT);
  let width = limitWidth;
  let height = Math.round(width / ratio);
  if (height > limitHeight) {
    height = limitHeight;
    width = Math.round(height * ratio);
  }
  return { width: Math.max(1, width), height: Math.max(1, height) };
}

function watermarkBounds(viewport, size, margin) {
  const base = viewport && viewport.width > 0 && viewport.height > 0
    ? viewport
    : { x: 0, y: 0, width: 800, height: 600 };
  const width = Math.max(1, Math.round(Number(size && size.width) || 0));
  const height = Math.max(1, Math.round(Number(size && size.height) || 0));
  const gap = Math.max(0, Number.isFinite(Number(margin)) ? Number(margin) : WATERMARK_MARGIN);
  const x = Math.max(base.x, base.x + base.width - width - gap);
  const y = Math.max(base.y, base.y + base.height - height - gap);
  return {
    x: Math.round(x),
    y: Math.round(y),
    width,
    height
  };
}

function createMediaWatermark(deps) {
  const {
    screen,
    getWindowState,
    getActiveView
  } = deps || {};

  // win -> record
  const records = new WeakMap();

  function getRecord(win, create) {
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return null;
    let record = records.get(win);
    if (!record && create) {
      record = {
        visible: false,
        tabId: null,
        size: watermarkSizeFor(16, 9),
        hovered: false,
        hoverTimer: null,
        targetContents: null,
        lastFrame: null,
        needsShow: false
      };
      records.set(win, record);
    }
    return record || null;
  }

  function aliveContents(contents) {
    return !!(contents && (typeof contents.isDestroyed !== 'function' || !contents.isDestroyed()));
  }

  function send(contents, channel, payload) {
    if (!aliveContents(contents)) return;
    try {
      if (payload === undefined) contents.send(channel);
      else contents.send(channel, payload);
    } catch (e) {}
  }

  function activeViewFor(win) {
    if (typeof getActiveView !== 'function') return null;
    try { return getActiveView(win) || null; } catch (e) { return null; }
  }

  function activeContentsFor(win) {
    const view = activeViewFor(win);
    const contents = view && view.webContents;
    return aliveContents(contents) ? contents : null;
  }

  function targetIsBlocked(win, record) {
    const state = typeof getWindowState === 'function' ? getWindowState(win) : null;
    return !!(state && record.tabId && state.activeTabId === record.tabId);
  }

  function clearTarget(record) {
    if (!record) return;
    if (record.targetContents) {
      send(record.targetContents, 'media-watermark-hide');
      record.targetContents = null;
    }
  }

  function sendShow(record) {
    if (!aliveContents(record.targetContents)) return;
    const frame = record.lastFrame && record.lastFrame.tabId === record.tabId
      ? record.lastFrame.frame
      : null;
    send(record.targetContents, 'media-watermark-show', {
      size: { width: record.size.width, height: record.size.height },
      hovered: !!record.hovered,
      frame
    });
  }

  function syncTarget(win, record) {
    if (!record.visible) {
      clearTarget(record);
      record.needsShow = false;
      return;
    }
    const next = targetIsBlocked(win, record) ? null : activeContentsFor(win);
    if (next !== record.targetContents) {
      clearTarget(record);
      record.targetContents = next;
      record.hovered = false;
      if (next) {
        record.hovered = hoverStateAtCursor(win, record);
        sendShow(record);
      }
      record.needsShow = false;
      return;
    }
    if (!next) {
      record.hovered = false;
      record.needsShow = false;
      return;
    }
    if (record.needsShow) {
      record.hovered = hoverStateAtCursor(win, record);
      sendShow(record);
      record.needsShow = false;
    }
  }

  function hoverBoundsFor(win, record) {
    if (!record.visible || !aliveContents(record.targetContents)) return null;
    const view = activeViewFor(win);
    if (!view || view.webContents !== record.targetContents) return null;
    if (typeof view.getBounds !== 'function') return null;
    let bounds;
    try { bounds = view.getBounds(); } catch (e) { return null; }
    if (!bounds || bounds.width <= 0 || bounds.height <= 0 || bounds.x < 0 || bounds.y < 0) return null;
    let zoom = 1;
    if (typeof record.targetContents.getZoomFactor === 'function') {
      try {
        const z = Number(record.targetContents.getZoomFactor());
        if (Number.isFinite(z) && z > 0) zoom = z;
      } catch (e) {}
    }
    return watermarkBounds(
      bounds,
      { width: record.size.width * zoom, height: record.size.height * zoom },
      WATERMARK_MARGIN * zoom
    );
  }

  function setHovered(record, hovered) {
    const next = !!hovered;
    if (!record || record.hovered === next) return;
    record.hovered = next;
    if (record.targetContents) {
      send(record.targetContents, 'media-watermark-hover', next);
    }
  }

  function stopHoverPoll(record) {
    if (!record || !record.hoverTimer) return;
    clearInterval(record.hoverTimer);
    record.hoverTimer = null;
  }

  function hoverStateAtCursor(win, record) {
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return false;
    if (!screen || typeof screen.getCursorScreenPoint !== 'function') return false;
    if (typeof win.isVisible === 'function' && !win.isVisible()) return false;
    if (typeof win.isMinimized === 'function' && win.isMinimized()) return false;
    const bounds = hoverBoundsFor(win, record);
    if (!bounds) return false;
    let point;
    let contentBounds;
    try {
      point = screen.getCursorScreenPoint();
      contentBounds = typeof win.getContentBounds === 'function' ? win.getContentBounds() : win.getBounds();
    } catch (e) {
      return false;
    }
    if (!point || !contentBounds) return false;
    const relX = point.x - contentBounds.x;
    const relY = point.y - contentBounds.y;
    return relX >= bounds.x && relX < bounds.x + bounds.width &&
      relY >= bounds.y && relY < bounds.y + bounds.height;
  }

  function startHoverPoll(win, record) {
    if (!record || record.hoverTimer) return;
    if (!screen || typeof screen.getCursorScreenPoint !== 'function') return;
    const tick = () => {
      if (!record.visible) {
        stopHoverPoll(record);
        return;
      }
      if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) {
        stopHoverPoll(record);
        return;
      }
      const bounds = hoverBoundsFor(win, record);
      if (!bounds) {
        setHovered(record, false);
        return;
      }
      setHovered(record, hoverStateAtCursor(win, record));
    };
    record.hoverTimer = setInterval(tick, HOVER_POLL_MS);
    if (record.hoverTimer && typeof record.hoverTimer.unref === 'function') record.hoverTimer.unref();
    tick();
  }

  function show(win, options) {
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return;
    const opts = options && typeof options === 'object' ? options : {};
    const record = getRecord(win, true);
    if (!record) return;

    const nextTabId = opts.tabId || record.tabId;
    if (nextTabId && nextTabId !== record.tabId) {
      record.lastFrame = null;
      record.needsShow = true;
    }
    record.visible = true;
    if (opts.tabId) record.tabId = opts.tabId;

    const width = Number(opts.width);
    const height = Number(opts.height);
    const aspect = Number(opts.aspect);
    if (width > 0 && height > 0) {
      record.size = watermarkSizeFor(width, height);
    } else if (aspect > 0) {
      record.size = watermarkSizeFor(aspect, 1);
    }

    record.needsShow = true;
    syncTarget(win, record);
    startHoverPoll(win, record);
  }

  function hide(win) {
    const record = getRecord(win, false);
    if (!record || !record.visible) return;
    record.visible = false;
    record.tabId = null;
    record.hovered = false;
    record.lastFrame = null;
    record.needsShow = false;
    stopHoverPoll(record);
    clearTarget(record);
  }

  function sendFrame(win, tabId, payload) {
    const record = getRecord(win, false);
    if (!record || !record.visible || !record.tabId) return;
    if (tabId && record.tabId !== tabId) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    if (typeof data.frame !== 'string' || !data.frame) return;

    const nextSize = watermarkSizeFor(data.width, data.height);
    if (!record.size || record.size.width !== nextSize.width || record.size.height !== nextSize.height) {
      record.size = nextSize;
    }
    record.lastFrame = { tabId: record.tabId, frame: data.frame };

    const previousTarget = record.targetContents;
    const wasNeedsShow = record.needsShow;
    syncTarget(win, record);
    if (!record.targetContents) return;

    // A fresh show/reset already carried the latest frame in its payload.
    if (record.targetContents !== previousTarget || wasNeedsShow) return;

    send(record.targetContents, 'media-watermark-frame', {
      frame: data.frame,
      size: { width: record.size.width, height: record.size.height }
    });
  }

  function layout(win) {
    const record = getRecord(win, false);
    if (!record || !record.visible) return;
    syncTarget(win, record);
  }

  function destroyForWindow(win) {
    // `closed` fires after the window is already flagged destroyed, so look
    // the record up directly instead of through the live-window guard.
    const record = win ? records.get(win) : null;
    if (!record) return;
    record.visible = false;
    record.tabId = null;
    record.hovered = false;
    record.lastFrame = null;
    record.needsShow = false;
    stopHoverPoll(record);
    clearTarget(record);
    records.delete(win);
  }

  return {
    show,
    hide,
    layout,
    sendFrame,
    destroyForWindow
  };
}

module.exports = {
  createMediaWatermark,
  watermarkSizeFor,
  watermarkBounds,
  normalizeAspect,
  WATERMARK_MAX_WIDTH,
  WATERMARK_MAX_HEIGHT,
  WATERMARK_MARGIN,
  HOVER_POLL_MS
};
