// The address-bar dropdown is a native view placed in window coordinates, so
// these cases pin down what "centred on the link bar" means: the card spans the
// bar's exact left and right edges, no matter where the toolbar / panel puts the
// bar or how close it sits to a window edge.
const {
  computeSuggestionOverlayLayout,
  cardHeightFor
} = require('../../napture/suggestion-layout');

function bar(x, y, width, height) {
  return { x, y, width, height };
}

describe('address bar suggestion dropdown geometry', () => {
  it('spans the bar edges and sits just below it', () => {
    const layout = computeSuggestionOverlayLayout(bar(400, 60, 500, 36), { width: 1400, height: 900 }, 5);

    expect(layout.card.width).toBe(500);
    expect(layout.view.x + layout.card.left).toBe(400);
    expect(layout.view.x + layout.card.left + layout.card.width).toBe(900);
    expect(layout.view.y + layout.card.top).toBe(60 + 36 + 4);
    expect(layout.card.top).toBe(16);
  });

  it('keeps the card glued to a bar against the left edge', () => {
    const layout = computeSuggestionOverlayLayout(bar(0, 60, 480, 36), { width: 1280, height: 800 }, 3);

    expect(layout.view.x).toBe(0);
    expect(layout.card.left).toBe(0);
    expect(layout.card.width).toBe(480);
  });

  it('keeps the card glued to a bar against the right edge', () => {
    const layout = computeSuggestionOverlayLayout(bar(1100, 60, 180, 36), { width: 1280, height: 800 }, 3);

    expect(layout.view.x + layout.card.left).toBe(1100);
    expect(layout.view.x + layout.card.left + layout.card.width).toBe(1280);
    expect(layout.view.x + layout.view.width).toBeLessThanOrEqual(1280);
  });

  it('flips above a bar near the bottom of the window', () => {
    const layout = computeSuggestionOverlayLayout(bar(400, 830, 500, 36), { width: 1400, height: 900 }, 5);

    const cardTop = layout.view.y + layout.card.top;
    const cardBottom = cardTop + cardHeightFor(5);
    expect(cardBottom).toBe(830 - 4);
    expect(cardTop).toBeGreaterThanOrEqual(0);
  });

  it('works for a bar inside a vertical panel on the right', () => {
    const layout = computeSuggestionOverlayLayout(bar(1000, 300, 200, 34), { width: 1280, height: 800 }, 4);

    expect(layout.view.x + layout.card.left).toBe(1000);
    expect(layout.card.width).toBe(200);
    expect(layout.view.y + layout.card.top).toBe(300 + 34 + 4);
  });

  it('keeps the card on screen in a very short window', () => {
    const layout = computeSuggestionOverlayLayout(bar(40, 90, 300, 36), { width: 900, height: 120 }, 10);

    expect(layout.view.y + layout.card.top).toBe(0);
    expect(layout.card.width).toBe(300);
  });
});
