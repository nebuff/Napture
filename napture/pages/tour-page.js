// Tour overlay script. Step copy arrives in the JSON block #page-data; the main
// process only sends the active index and the rectangle of the part to point
// at, so nothing here builds HTML from a string.
(function () {
  var DATA = JSON.parse(document.getElementById('page-data').textContent);
  var steps = Array.isArray(DATA.steps) ? DATA.steps : [];
  var labels = DATA.labels || {};
  var api = window.naptureTour || null;

  var card = document.getElementById('card');
  var count = document.getElementById('tour-count');
  var title = document.getElementById('tour-title');
  var body = document.getElementById('tour-body');
  var next = document.getElementById('tour-next');
  var back = document.getElementById('tour-back');
  var skip = document.getElementById('tour-skip');
  var close = document.getElementById('tour-close');
  var ring = document.getElementById('ring');
  var shades = {
    top: document.getElementById('shade-top'),
    bottom: document.getElementById('shade-bottom'),
    left: document.getElementById('shade-left'),
    right: document.getElementById('shade-right')
  };

  if (!steps.length || !card) return;

  var state = { index: 0, rect: null };
  var MARGIN = 16;
  var GAP = 12;

  function clamp(value, min, max) {
    if (max < min) return min;
    return Math.min(Math.max(value, min), max);
  }

  // A rectangle is usable only when it is on screen and big enough to see.
  function usable(rect) {
    if (!rect) return null;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var left = Math.max(0, Number(rect.left) || 0);
    var top = Math.max(0, Number(rect.top) || 0);
    var right = Math.min(vw, left + (Number(rect.width) || 0));
    var bottom = Math.min(vh, top + (Number(rect.height) || 0));
    if (right - left < 6 || bottom - top < 6) return null;
    return { left: left, top: top, width: right - left, height: bottom - top };
  }

  function setShades(rect) {
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var r = rect || { left: 0, top: 0, width: 0, height: 0 };
    shades.top.style.cssText = 'top:0;left:0;width:' + vw + 'px;height:' + r.top + 'px';
    shades.bottom.style.cssText = 'top:' + (r.top + r.height) + 'px;left:0;width:' + vw + 'px;height:' + Math.max(0, vh - (r.top + r.height)) + 'px';
    shades.left.style.cssText = 'top:' + r.top + 'px;left:0;width:' + r.left + 'px;height:' + r.height + 'px';
    shades.right.style.cssText = 'top:' + r.top + 'px;left:' + (r.left + r.width) + 'px;width:' + Math.max(0, vw - (r.left + r.width)) + 'px;height:' + r.height + 'px';
  }

  function setRing(rect) {
    if (!rect) {
      ring.hidden = true;
      return;
    }
    ring.hidden = false;
    ring.style.left = rect.left + 'px';
    ring.style.top = rect.top + 'px';
    ring.style.width = rect.width + 'px';
    ring.style.height = rect.height + 'px';
  }

  // Below the target when there is room, then above it, then beside it. A step
  // can pin the card to a corner when the target opens a large menu: the
  // page-menu menu opens top-right, while downloads and history open on the
  // left, so those steps pin the card away from the menu. With no target the
  // card sits in the middle, which is also the fallback after a resize or when
  // a step's part is not on screen.
  function placeCard(rect, placement) {
    var width = card.offsetWidth;
    var height = card.offsetHeight;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var left;
    var top;

    if (placement === 'bottom-left' && rect) {
      left = MARGIN;
      top = vh - height - MARGIN;
    } else if (placement === 'bottom-right' && rect) {
      left = vw - width - MARGIN;
      top = vh - height - MARGIN;
    } else if (placement === 'left' && rect) {
      left = MARGIN;
      top = rect.top + rect.height / 2 - height / 2;
    } else if (!rect) {
      left = (vw - width) / 2;
      top = (vh - height) / 2;
    } else {
      var roomBelow = vh - (rect.top + rect.height) - MARGIN - GAP;
      var roomAbove = rect.top - MARGIN - GAP;
      var roomRight = vw - (rect.left + rect.width) - MARGIN - GAP;
      var roomLeft = rect.left - MARGIN - GAP;

      if (roomBelow >= height) {
        top = rect.top + rect.height + GAP;
        left = rect.left + rect.width / 2 - width / 2;
      } else if (roomAbove >= height) {
        top = rect.top - height - GAP;
        left = rect.left + rect.width / 2 - width / 2;
      } else if (roomRight >= width) {
        left = rect.left + rect.width + GAP;
        top = rect.top + rect.height / 2 - height / 2;
      } else if (roomLeft >= width) {
        left = rect.left - width - GAP;
        top = rect.top + rect.height / 2 - height / 2;
      } else {
        left = (vw - width) / 2;
        top = (vh - height) / 2;
      }
    }

    card.style.left = Math.round(clamp(left, MARGIN, vw - width - MARGIN)) + 'px';
    card.style.top = Math.round(clamp(top, MARGIN, vh - height - MARGIN)) + 'px';
  }

  function render(index, rawRect) {
    var step = steps[index];
    if (!step) return;
    state.index = index;
    state.rect = usable(rawRect);

    count.textContent = (index + 1) + ' of ' + steps.length;
    title.textContent = step.title || '';
    body.textContent = step.body || '';

    back.disabled = index === 0;
    var last = index === steps.length - 1;
    next.textContent = last ? (labels.done || 'Done') : (labels.next || 'Next');
    skip.hidden = last;

    setShades(state.rect);
    setRing(state.rect);
    placeCard(state.rect, step.placement || null);
  }

  function step(delta) {
    var target = state.index + delta;
    if (target < 0 || target >= steps.length) return;
    if (api && typeof api.step === 'function') api.step(target);
  }

  next.addEventListener('click', function () {
    if (state.index >= steps.length - 1) {
      // Finishing is different from skipping: main closes the demo site and
      // shows the installation thank-you window only for Done.
      if (api && typeof api.finish === 'function') api.finish();
      else if (api && typeof api.skip === 'function') api.skip();
      return;
    }
    step(1);
  });
  back.addEventListener('click', function () { step(-1); });
  skip.addEventListener('click', function () { if (api && typeof api.skip === 'function') api.skip(); });
  close.addEventListener('click', function () { if (api && typeof api.skip === 'function') api.skip(); });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (api && typeof api.skip === 'function') api.skip();
      return;
    }
    if (event.key === 'ArrowRight') step(1);
    if (event.key === 'ArrowLeft') step(-1);
  });

  window.addEventListener('resize', function () {
    var current = steps[state.index] || {};
    setShades(state.rect);
    setRing(state.rect);
    placeCard(state.rect, current.placement || null);
  });

  if (api && typeof api.onStep === 'function') {
    api.onStep(function (payload) {
      if (!payload) return;
      render(Number(payload.index) || 0, payload.rect || null);
    });
  }
})();
