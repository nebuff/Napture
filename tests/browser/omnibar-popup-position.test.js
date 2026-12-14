// Placement of the downloads/history menus. A menu opens from an item-count
// estimate and is placed again once the popup reports its measured height, so a
// tall menu (a download row is about twice as tall as an item) moves up instead
// of hanging past the bottom edge with its bottom cut off.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const OVERLAYS = fs.readFileSync(path.join(ROOT, 'napture', 'main', 'overlays.js'), 'utf8');

function loadPositionOmnibarPopup() {
  const start = OVERLAYS.indexOf('function positionOmnibarPopup(');
  const end = OVERLAYS.indexOf('\nfunction showOmnibarPopup(', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);

  // The function only reads its arguments, so it runs on its own.
  const sandbox = {};
  vm.runInContext(
    OVERLAYS.slice(start, end) + '\nglobalThis.positionOmnibarPopup = positionOmnibarPopup;',
    vm.createContext(sandbox),
    { filename: 'positionOmnibarPopup.js' }
  );
  return sandbox.positionOmnibarPopup;
}

const positionOmnibarPopup = loadPositionOmnibarPopup();
const WINDOW = { x: 0, y: 0, width: 1200, height: 800 };
const MENU_WIDTH = 300;

function bottom(placed, height) {
  return placed.y + height;
}

describe('Omnibar popup placement', () => {
  it('opens beside a sidebar button as a flyout', () => {
    const placed = positionOmnibarPopup(
      WINDOW,
      'downloads',
      { left: 20, right: 64, top: 300, bottom: 340 },
      MENU_WIDTH,
      200
    );

    expect(placed).toEqual({ x: 70, y: 300 });
  });

  it('right-aligns a toolbar menu under its button', () => {
    const rect = { left: 900, right: 1100, top: 8, bottom: 48 };

    expect(positionOmnibarPopup(WINDOW, 'downloads', rect, MENU_WIDTH, 200))
      .toEqual({ x: 800, y: 52 });
    // The container chooser reads as attached to its badge, then the edge
    // clamp keeps it whole.
    expect(positionOmnibarPopup(WINDOW, 'containers', rect, MENU_WIDTH, 200))
      .toEqual({ x: 892, y: 52 });
  });

  it('falls back to a default corner with no trigger rectangle', () => {
    expect(positionOmnibarPopup(WINDOW, 'downloads', null, MENU_WIDTH, 200))
      .toEqual({ x: 890, y: 54 });
  });

  it('lifts a tall menu above a toolbar button so its bottom stays inside', () => {
    const rect = { left: 900, right: 1100, top: 600, bottom: 640 };

    const placed = positionOmnibarPopup(WINDOW, 'downloads', rect, MENU_WIDTH, 300);

    expect(placed.y).toBe(296);
    expect(bottom(placed, 300)).toBeLessThanOrEqual(WINDOW.height - 8);
  });

  it('pins a menu taller than the space above it to the top edge', () => {
    const rect = { left: 900, right: 1100, top: 700, bottom: 740 };

    const placed = positionOmnibarPopup(WINDOW, 'downloads', rect, MENU_WIDTH, 780);

    expect(placed.y).toBe(8);
    expect(bottom(placed, 780)).toBeLessThanOrEqual(WINDOW.height - 8);
  });

  it('keeps a sidebar flyout inside the bottom edge', () => {
    const rect = { left: 20, right: 64, top: 700, bottom: 740 };

    const placed = positionOmnibarPopup(WINDOW, 'downloads', rect, MENU_WIDTH, 300);

    expect(bottom(placed, 300)).toBeLessThanOrEqual(WINDOW.height - 8);
    expect(placed.y).toBe(492);
  });

  it('keeps the menu inside the right and left edges', () => {
    const narrow = { x: 0, y: 0, width: 700, height: 800 };
    const rect = { left: 600, right: 690, top: 8, bottom: 48 };

    const placed = positionOmnibarPopup(narrow, 'downloads', rect, MENU_WIDTH, 200);

    expect(placed.x).toBe(390);
    expect(placed.x + MENU_WIDTH).toBeLessThanOrEqual(narrow.width - 8);
    expect(placed.x).toBeGreaterThanOrEqual(8);
  });
});
