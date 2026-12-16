'use strict';

// Geometry for real popup windows: a slim mini toolbar at the top and the page
// below it, inset so the window's dynamic background shows around the page card.

const POPUP_TOOLBAR_HEIGHT = 42;
const POPUP_PAGE_INSETS = Object.freeze({ left: 4, top: 4, right: 12, bottom: 12 });
const POPUP_PAGE_RADIUS = 12;
// Extra height the toolbar view borrows while the site-information card is
// open. The view stays transparent outside the toolbar, so the page beneath
// remains visible.
const POPUP_POPOVER_EXTRA_HEIGHT = 200;
const POPUP_FALLBACK_BACKGROUND = '#171720';
const POPUP_MIN_WIDTH = 320;
const POPUP_MIN_HEIGHT = 240;

function normalizeContentBounds(bounds) {
  const source = bounds && typeof bounds === 'object' ? bounds : {};
  return {
    x: Math.round(Number(source.x) || 0),
    y: Math.round(Number(source.y) || 0),
    width: Math.max(1, Math.round(Number(source.width) || 0)),
    height: Math.max(1, Math.round(Number(source.height) || 0))
  };
}

function popupToolbarBounds(contentBounds, popoverOpen) {
  const content = normalizeContentBounds(contentBounds);
  const extra = popoverOpen ? POPUP_POPOVER_EXTRA_HEIGHT : 0;
  return {
    x: 0,
    y: 0,
    width: content.width,
    height: Math.min(content.height, POPUP_TOOLBAR_HEIGHT + extra)
  };
}

function popupPageBounds(contentBounds) {
  const content = normalizeContentBounds(contentBounds);
  const x = POPUP_PAGE_INSETS.left;
  const y = POPUP_TOOLBAR_HEIGHT + POPUP_PAGE_INSETS.top;
  return {
    x,
    y,
    width: Math.max(1, content.width - POPUP_PAGE_INSETS.left - POPUP_PAGE_INSETS.right),
    height: Math.max(1, content.height - y - POPUP_PAGE_INSETS.bottom)
  };
}

module.exports = {
  POPUP_TOOLBAR_HEIGHT,
  POPUP_PAGE_INSETS,
  POPUP_PAGE_RADIUS,
  POPUP_POPOVER_EXTRA_HEIGHT,
  POPUP_FALLBACK_BACKGROUND,
  POPUP_MIN_WIDTH,
  POPUP_MIN_HEIGHT,
  popupToolbarBounds,
  popupPageBounds
};
