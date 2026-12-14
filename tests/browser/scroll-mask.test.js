/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SCROLL_MASK_SOURCE = fs.readFileSync(path.join(ROOT, 'napture', 'scroll-mask.js'), 'utf8');
const DESIGN_SYSTEM_CSS = fs.readFileSync(
  path.join(ROOT, 'napture', 'styles', 'design-system.css'),
  'utf8'
);

function setMetrics(el, metrics) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: metrics.scrollHeight });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: metrics.clientHeight });
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: metrics.scrollWidth });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: metrics.clientWidth });
  let top = metrics.scrollTop || 0;
  let left = metrics.scrollLeft || 0;
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: (value) => { top = value; }
  });
  Object.defineProperty(el, 'scrollLeft', {
    configurable: true,
    get: () => left,
    set: (value) => { left = value; }
  });
}

function makeRegion(metrics, axes = {}) {
  const el = document.createElement('div');
  el.className = 'nb-scroll';
  el.style.overflowY = axes.y === false ? 'hidden' : 'auto';
  el.style.overflowX = axes.x === false ? 'hidden' : 'auto';
  document.body.appendChild(el);
  setMetrics(el, metrics);
  return el;
}

function loadScrollMask() {
  window.eval(SCROLL_MASK_SOURCE);
}

describe('Scroll edge fades', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    delete window.NaptureScrollMask;
    delete window.updateScrollMask;
    loadScrollMask();
  });

  it('exports the shared runtime', () => {
    expect(typeof window.NaptureScrollMask.update).toBe('function');
    expect(typeof window.NaptureScrollMask.scan).toBe('function');
  });

  it('fades only toward content that is still past the edge', () => {
    const el = makeRegion({ scrollHeight: 400, clientHeight: 400, scrollWidth: 100, clientWidth: 100 });
    window.NaptureScrollMask.update(el);
    expect(el.classList.contains('can-scroll-down')).toBe(false);

    setMetrics(el, { scrollHeight: 900, clientHeight: 400, scrollWidth: 100, clientWidth: 100 });
    window.NaptureScrollMask.update(el);
    expect(el.classList.contains('can-scroll-down')).toBe(true);
    expect(el.classList.contains('can-scroll-up')).toBe(false);

    el.scrollTop = 250;
    window.NaptureScrollMask.update(el);
    expect(el.classList.contains('can-scroll-up')).toBe(true);
    expect(el.classList.contains('can-scroll-down')).toBe(true);

    el.scrollTop = 500;
    window.NaptureScrollMask.update(el);
    expect(el.classList.contains('can-scroll-up')).toBe(true);
    expect(el.classList.contains('can-scroll-down')).toBe(false);
  });

  it('fades both horizontal edges of the tab strip', () => {
    // Vertical padding makes scrollHeight exceed clientHeight even though the
    // strip never scrolls vertically; only the horizontal edges may fade.
    const el = makeRegion(
      { scrollHeight: 40, clientHeight: 32, scrollWidth: 1200, clientWidth: 400 },
      { y: false }
    );

    window.NaptureScrollMask.update(el);
    expect(el.classList.contains('can-scroll-right')).toBe(true);
    expect(el.classList.contains('can-scroll-left')).toBe(false);
    expect(el.classList.contains('can-scroll-down')).toBe(false);
    expect(el.classList.contains('can-scroll-up')).toBe(false);

    el.scrollLeft = 300;
    window.NaptureScrollMask.update(el);
    expect(el.classList.contains('can-scroll-left')).toBe(true);
    expect(el.classList.contains('can-scroll-right')).toBe(true);

    el.scrollLeft = 800;
    window.NaptureScrollMask.update(el);
    expect(el.classList.contains('can-scroll-left')).toBe(true);
    expect(el.classList.contains('can-scroll-right')).toBe(false);
  });

  it('picks up scroll regions added after the page loaded', async () => {
    const el = makeRegion({ scrollHeight: 900, clientHeight: 400, scrollWidth: 100, clientWidth: 100 });

    window.NaptureScrollMask.scan();
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(el.classList.contains('can-scroll-down')).toBe(true);
  });
});

describe('Scroll fade component in the design system', () => {
  it('defines an edge gradient for every scroll direction', () => {
    ['up', 'down', 'left', 'right'].forEach((direction) => {
      expect(DESIGN_SYSTEM_CSS).toContain(`.nb-scroll.can-scroll-${direction}`);
    });
    expect(DESIGN_SYSTEM_CSS).toContain('--nb-scroll-fade-size');
    expect(DESIGN_SYSTEM_CSS).toContain('mask-image: linear-gradient');
  });

  it('is wired into the chrome tab strip and the generated pages', () => {
    const indexHtml = fs.readFileSync(path.join(ROOT, 'napture', 'renderer', 'index.html'), 'utf8');
    expect(indexHtml).toMatch(/<div id="tabs-container" class="nb-scroll">/);
    expect(indexHtml).toContain('<script src="../scroll-mask.js"></script>');

    // Settings keeps its own content viewport; downloads and history use the
    // design-system page scroll region. Both opt into the fade component, and
    // every page loads the shared page script that runs scroll-mask.js.
    ['settings-ui.js', 'downloads-ui.js', 'history-ui.js'].forEach((file) => {
      const source = fs.readFileSync(path.join(ROOT, 'napture', file), 'utf8');
      expect(source).toMatch(/class="(?:content-viewport|nb-page__scroll) nb-scroll" id="viewport"/);
      expect(source).toContain('<script src="napture://pages/shared-ui.js"></script>');
    });
  });
});
