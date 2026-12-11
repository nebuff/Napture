// Geometry for the address bar's suggestion dropdown.
//
// The dropdown is a native WebContentsView floating above the page, so CSS
// cannot place it: the chrome renderer reports the bar's rect and the main
// process turns it into view coordinates. Keeping that math here makes the card
// stay glued to the bar wherever the toolbar puts it (top toolbar, chrome
// panel, vertical sidebar), flip above a bar that sits near the bottom of the
// window, and stay aligned when the bar is pressed against an edge.

const SHADOW_PAD = 16; // transparent room around the card for its shadow
const GAP = 4; // space between the bar and the card
const ROW_HEIGHT = 30; // one .nb-list-item row
const CARD_PADDING = 12; // the card's own vertical padding

function cardHeightFor(count) {
  const rows = Math.max(0, Math.round(Number(count) || 0));
  return Math.max(1, rows * ROW_HEIGHT + CARD_PADDING);
}

// `bar` is the address bar's rect `{ x, y, width, height }` in chrome CSS
// pixels, which equal window DIPs, with `y` as the bar's top edge. `viewport`
// is the window's content size. Returns the native view bounds plus the card's
// offset inside that view, so the card's left and right edges land exactly on
// the bar's.
function computeSuggestionOverlayLayout(bar, viewport, count) {
  const winW = Math.max(1, Math.round(Number(viewport && viewport.width) || 1));
  const winH = Math.max(1, Math.round(Number(viewport && viewport.height) || 1));

  const barWidth = Math.max(1, Math.round(Number(bar && bar.width) || 0));
  const barHeight = Math.max(0, Math.round(Number(bar && bar.height) || 0));
  const barLeft = Math.round(Number(bar && bar.x) || 0);
  const barTop = Math.round(Number(bar && bar.y) || 0);
  const barRight = barLeft + barWidth;
  const barBottom = barTop + barHeight;

  const cardHeight = cardHeightFor(count);

  // Horizontal: the card spans the bar's edges. Shadow room is only added where
  // the window has it, so a bar against an edge keeps its card aligned instead
  // of being pushed inward.
  const padLeft = Math.min(SHADOW_PAD, Math.max(0, barLeft));
  const padRight = Math.min(SHADOW_PAD, Math.max(0, winW - barRight));
  const viewX = barLeft - padLeft;
  const viewWidth = Math.max(1, barWidth + padLeft + padRight);

  // Vertical: under the bar, unless the bar sits near the bottom of the window,
  // where the card goes above it instead.
  const spaceBelow = winH - (barBottom + GAP);
  const spaceAbove = barTop - GAP;
  const placeAbove = cardHeight > spaceBelow && spaceAbove > spaceBelow;

  let cardTop = placeAbove ? barTop - GAP - cardHeight : barBottom + GAP;
  // A bar with no room on either side (a very short window) still gets a card
  // that starts on screen.
  cardTop = Math.max(0, Math.min(cardTop, winH - cardHeight));

  const padTop = Math.min(SHADOW_PAD, cardTop);
  const padBottom = Math.min(SHADOW_PAD, Math.max(0, winH - (cardTop + cardHeight)));

  return {
    view: {
      x: viewX,
      y: cardTop - padTop,
      width: viewWidth,
      height: cardHeight + padTop + padBottom
    },
    card: {
      left: barLeft - viewX,
      top: padTop,
      width: barWidth
    }
  };
}

module.exports = {
  SUGGESTION_SHADOW_PAD: SHADOW_PAD,
  SUGGESTION_GAP: GAP,
  SUGGESTION_ROW_HEIGHT: ROW_HEIGHT,
  SUGGESTION_CARD_PADDING: CARD_PADDING,
  cardHeightFor,
  computeSuggestionOverlayLayout
};
