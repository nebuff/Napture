// Glance overlay: paints the dimmed background and the animated panel shell.
//
// The opening and closing motion follows Zen's glance:
//   - the panel starts at the clicked link's rect (or a point) and springs to
//     80% of the page width, inset from the top and bottom, along a shallow arc;
//   - the page behind scales to 97% and fades to 30% opacity;
//   - the round action buttons slide in beside the panel near the end;
//   - closing reverses the arc with an ease-out curve back to the link.
//
// The real page view sits above this document once the opening finishes, so
// clicks inside the panel reach the site while this document keeps the margins
// around it clickable for dismissing the glance. The canvas also fills the small
// gutter around the page card, so no border remains around the faded page.
(function () {
  const api = window.naptureGlanceOverlay;
  if (!api) return;
  const cfg = api.init();
  if (!cfg) return;

  const GLANCE_BACKGROUND_SCALE = 0.97;
  const GLANCE_BACKGROUND_OPACITY = 0.3;
  const GLANCE_OPEN_BOUNCE = 0.2;
  const ARC_STEPS = 90;
  const MAX_ARC_HEIGHT = 30;
  const ARC_HEIGHT_RATIO = 0.4;
  const SPRING_SETTLE_DISTANCE = 0.01;
  const BUTTON_SIZE = 40;
  const BUTTON_GAP = 12;
  const BUTTON_ANIMATION_DURATION = 200;
  const BUTTON_X_OFFSET = -20;
  const BACKGROUND_WAIT_TIMEOUT = 220;

  const root = document.documentElement;
  root.setAttribute('data-nb-theme', cfg.dark ? 'dark' : 'light');

  const stage = document.getElementById('glance-stage');
  const canvas = document.getElementById('glance-canvas');
  const backgroundEl = document.getElementById('glance-background');
  const panel = document.getElementById('glance-panel');
  const elementPreviewEl = document.getElementById('glance-element-preview');
  const preview = panel.querySelector('.glance-preview');
  const titleEl = document.getElementById('glance-preview-title');
  const faviconEl = document.getElementById('glance-favicon');
  const siteEl = document.getElementById('glance-site');
  const pathEl = document.getElementById('glance-path');
  const lockEl = document.getElementById('glance-lock');
  const heroEl = document.getElementById('glance-hero');
  const subEl = document.getElementById('glance-sub');
  const buttons = document.getElementById('glance-buttons');
  const closeBtn = document.getElementById('glance-close');
  const expandBtn = document.getElementById('glance-expand');
  // A sidebar glance uses its own pill in the sidebar header, so the overlay's
  // floating action buttons stay hidden during the open and close animation.
  const sidebarGlance = !!cfg.sidePage;
  if (sidebarGlance && buttons) {
    buttons.hidden = true;
    buttons.style.display = 'none';
    buttons.setAttribute('aria-hidden', 'true');
  }

  const prefersReduced = (() => {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) {
      return false;
    }
  })();
  const requestedDuration = Number(cfg.animationDuration);
  const duration = prefersReduced || !(requestedDuration > 0) ? 0 : requestedDuration;

  const state = {
    cfg,
    duration,
    reduced: duration === 0,
    closing: false,
    openStarted: false,
    openedFinished: false,
    openAnimation: null,
    closeAnimation: null,
    buttonsTimer: null,
    revealTimer: null,
    closeDoneSent: false,
    backgroundShown: false,
    backgroundFallbackTimer: null,
    bgScale: 1,
    bgOpacity: 1,
    bgAnim: null,
    elementShown: false,
    elementExpected: false,
    elementReady: false,
    buttonsShown: false,
    buttonsAnimation: null,
    previewAnimation: null,
    lastFavicon: ''
  };

  function roundRect(rect) {
    const source = rect && typeof rect === 'object' ? rect : {};
    return {
      x: Number(source.x) || 0,
      y: Number(source.y) || 0,
      width: Math.max(0, Number(source.width) || 0),
      height: Math.max(0, Number(source.height) || 0)
    };
  }

  function setFavicon(url) {
    const next = typeof url === 'string' ? url : '';
    if (!next) {
      state.lastFavicon = '';
      faviconEl.hidden = true;
      faviconEl.removeAttribute('src');
      return;
    }
    if (state.lastFavicon === next) return;
    state.lastFavicon = next;
    faviconEl.hidden = false;
    faviconEl.setAttribute('src', next);
  }

  function applyState(next) {
    const data = next && typeof next === 'object' ? next : {};
    const address = data.address && typeof data.address === 'object'
      ? data.address
      : (cfg.address && typeof cfg.address === 'object' ? cfg.address : {});
    const title = data.title || cfg.title || address.siteName || cfg.url || 'Glance';
    titleEl.textContent = title;
    heroEl.textContent = title;
    siteEl.textContent = address.siteName || '';
    pathEl.textContent = address.path || '';
    subEl.textContent = address.label || ((address.siteName || '') + (address.path || '')) || data.url || cfg.url || '';
    lockEl.hidden = !address.secure;
    const fav = data.favicon !== undefined ? data.favicon : cfg.favicon;
    if (fav) setFavicon(fav);
    else if (state.lastFavicon) setFavicon('');
    const loading = data.loading !== undefined ? !!data.loading : !!cfg.loading;
    document.body.classList.toggle('is-loading', loading);
  }

  function setBackgroundRect() {
    const viewport = state.cfg.viewport || { x: 0, y: 0, width: 0, height: 0 };
    backgroundEl.style.left = Math.round(viewport.x) + 'px';
    backgroundEl.style.top = Math.round(viewport.y) + 'px';
    backgroundEl.style.width = Math.max(1, Math.round(viewport.width)) + 'px';
    backgroundEl.style.height = Math.max(1, Math.round(viewport.height)) + 'px';
  }

  function setPanelBase() {
    const panelRect = state.cfg.panel;
    panel.style.width = Math.max(1, Math.round(panelRect.width)) + 'px';
    panel.style.height = Math.max(1, Math.round(panelRect.height)) + 'px';
    canvas.style.backgroundColor = state.cfg.surface || '';
    setBackgroundRect();
  }

  function finalTransform() {
    return 'translate(' + state.cfg.panel.x + 'px, ' + state.cfg.panel.y + 'px) scale(1, 1)';
  }

  function positionButtons() {
    const panelRect = state.cfg.panel;
    const viewport = state.cfg.viewport;
    const minLeft = viewport.x + 8;
    const maxLeft = Math.max(minLeft, viewport.x + viewport.width - BUTTON_SIZE - 8);
    let left = panelRect.x + panelRect.width + BUTTON_GAP;
    left = Math.max(minLeft, Math.min(left, maxLeft));
    const minTop = viewport.y + 8;
    const naturalTop = viewport.y + 56;
    const maxTop = Math.max(minTop, viewport.y + viewport.height - BUTTON_SIZE * 2 - BUTTON_GAP - 8);
    const top = Math.max(minTop, Math.min(naturalTop, maxTop));
    buttons.style.left = Math.round(left) + 'px';
    buttons.style.top = Math.round(top) + 'px';
  }

  // ---- Spring and arc math (same character as Zen's glance motion) --------

  function springProgress(visualDuration, bounce) {
    const dampingRatio = Math.min(1, Math.max(0.05, 1 - bounce));
    const settled = SPRING_SETTLE_DISTANCE;
    const omega = (2 * Math.PI) / ((visualDuration / 1000) * 1.2);
    let seconds;
    if (dampingRatio < 1) {
      seconds = -Math.log((settled * Math.sqrt(1 - dampingRatio * dampingRatio)) / dampingRatio) / (dampingRatio * omega);
    } else {
      let low = 0;
      let high = 100;
      for (let i = 0; i < 60; i++) {
        const mid = (low + high) / 2;
        if (Math.exp(-mid) * (1 + mid) > settled) low = mid;
        else high = mid;
      }
      seconds = (low + high) / 2 / omega;
    }
    const samples = Math.max(12, Math.ceil(seconds * 120));
    const progress = [];
    for (let i = 0; i <= samples; i++) {
      const t = (i / samples) * seconds;
      const decay = Math.exp(-dampingRatio * omega * t);
      if (dampingRatio < 1) {
        const omegaD = omega * Math.sqrt(1 - dampingRatio * dampingRatio);
        progress.push(1 - decay * (Math.cos(omegaD * t) + ((dampingRatio * omega) / omegaD) * Math.sin(omegaD * t)));
      } else {
        progress.push(1 - decay * (1 + omega * t));
      }
    }
    progress[samples] = 1;
    return { progress, duration: seconds * 1000 };
  }

  function springVisualDuration(visualDuration, bounce) {
    const settleRatio = springProgress(1000, bounce).duration / 1000;
    return visualDuration / settleRatio;
  }

  function softenSettle(progress) {
    const settleStretch = 2.2;
    const settleOvershoot = 0.5;
    const settleBlend = 0.35;
    const last = progress.length - 1;
    const arrival = progress.findIndex((value) => value >= 1);
    if (arrival <= 0 || arrival >= last) return progress;
    const blend = Math.max(1, arrival * settleBlend);
    const settling = (position) => {
      const t = Math.min(1, Math.max(0, (position - (arrival - blend)) / (2 * blend)));
      return t * t * (3 - 2 * t);
    };
    const positions = [0];
    while (positions[positions.length - 1] < last) {
      const position = positions[positions.length - 1];
      const rate = 1 + (1 / settleStretch - 1) * settling(position);
      positions.push(Math.min(last, position + rate));
    }
    const sampleAt = (values, index) => {
      const low = Math.floor(index);
      const high = Math.min(values.length - 1, low + 1);
      return values[low] + (values[high] - values[low]) * (index - low);
    };
    const softened = [];
    for (let i = 0; i <= last; i++) {
      const position = sampleAt(positions, (i / last) * (positions.length - 1));
      const value = sampleAt(progress, position);
      const overshoot = 1 + (settleOvershoot - 1) * settling(position);
      softened.push(value > 1 ? 1 + (value - 1) * overshoot : value);
    }
    softened[last] = 1;
    return softened;
  }

  function openingSpring() {
    const visualDuration = springVisualDuration(duration, GLANCE_OPEN_BOUNCE);
    const spring = springProgress(visualDuration, GLANCE_OPEN_BOUNCE);
    return {
      progress: softenSettle(spring.progress),
      duration: spring.duration
    };
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 6);
  }

  function createArcFrames(fromRect, toRect, direction) {
    const viewport = state.cfg.viewport;
    const panelRect = state.cfg.panel;
    const refWidth = Math.max(1, panelRect.width);
    const refHeight = Math.max(1, panelRect.height);
    const startCenter = { x: fromRect.x + fromRect.width / 2, y: fromRect.y + fromRect.height / 2 };
    const endCenter = { x: toRect.x + toRect.width / 2, y: toRect.y + toRect.height / 2 };
    const distance = Math.sqrt(
      Math.pow(endCenter.x - startCenter.x, 2) + Math.pow(endCenter.y - startCenter.y, 2)
    );
    const availableTop = Math.min(startCenter.y, endCenter.y) - viewport.y;
    const availableBottom = viewport.y + viewport.height - Math.max(startCenter.y, endCenter.y);
    const shouldArcDownward = availableBottom > availableTop;
    const availableSpace = shouldArcDownward ? availableBottom : availableTop;
    const arcHeight = Math.max(0, Math.min(distance * ARC_HEIGHT_RATIO, MAX_ARC_HEIGHT, availableSpace * 0.6));
    const arcDirection = shouldArcDownward ? 1 : -1;
    const spring = direction === 'opening' ? openingSpring() : null;
    const frames = [];
    for (let i = 0; i <= ARC_STEPS; i++) {
      const progress = i / ARC_STEPS;
      const eased = direction === 'opening'
        ? spring.progress[Math.round(progress * (spring.progress.length - 1))]
        : easeOutCubic(progress);
      const currentWidth = fromRect.width + (toRect.width - fromRect.width) * eased;
      const currentHeight = fromRect.height + (toRect.height - fromRect.height) * eased;
      const x = startCenter.x + (endCenter.x - startCenter.x) * eased;
      const y = startCenter.y + (endCenter.y - startCenter.y) * eased +
        arcDirection * arcHeight * (1 - Math.pow(2 * eased - 1, 2));
      const scaleX = currentWidth / refWidth;
      const scaleY = currentHeight / refHeight;
      const translateX = x - currentWidth / 2;
      const translateY = y - currentHeight / 2;
      frames.push({
        transform: 'translate(' + translateX + 'px, ' + translateY + 'px) scale(' + scaleX + ', ' + scaleY + ')'
      });
    }
    return frames;
  }

  // ---- Background preview --------------------------------------------------

  // Zen animates the page behind the glance with a spring: scale 1 -> 0.97 and
  // opacity 1 -> 0.3 over the opening spring duration, with the same 0.2
  // bounce as the panel arc. The close uses a critically damped spring.
  function animateBackground(open, animateDuration) {
    if (!state.backgroundShown) return;
    const toScale = open ? GLANCE_BACKGROUND_SCALE : 1;
    const toOpacity = open ? GLANCE_BACKGROUND_OPACITY : 1;
    const toTransform = 'scale(' + toScale + ')';
    const total = state.reduced ? 0 : Math.max(0, Number(animateDuration) || 0);
    if (state.bgAnim) {
      try { state.bgAnim.cancel(); } catch (e) {}
      state.bgAnim = null;
    }
    if (total <= 0) {
      backgroundEl.style.transform = toTransform;
      backgroundEl.style.opacity = String(toOpacity);
      state.bgScale = toScale;
      state.bgOpacity = toOpacity;
      return;
    }
    const bounce = open ? GLANCE_OPEN_BOUNCE : 0;
    const visualDuration = open ? springVisualDuration(total, bounce) : total;
    const spring = springProgress(visualDuration, bounce);
    const fromScale = open ? 1 : state.bgScale;
    const fromOpacity = open ? 1 : state.bgOpacity;
    const frames = spring.progress.map((p) => ({
      transform: 'scale(' + (fromScale + (toScale - fromScale) * p) + ')',
      opacity: String(Math.min(1, Math.max(0, fromOpacity + (toOpacity - fromOpacity) * p)))
    }));
    state.bgScale = toScale;
    state.bgOpacity = toOpacity;
    try {
      const anim = backgroundEl.animate(frames, {
        duration: spring.duration,
        easing: 'linear',
        fill: 'forwards'
      });
      state.bgAnim = anim;
      anim.finished.then(() => {
        if (state.bgAnim !== anim) return;
        state.bgAnim = null;
        backgroundEl.style.transform = toTransform;
        backgroundEl.style.opacity = String(toOpacity);
        try { anim.cancel(); } catch (e) {}
      }).catch(() => {});
    } catch (e) {
      backgroundEl.style.transform = toTransform;
      backgroundEl.style.opacity = String(toOpacity);
    }
  }

  function showBackground(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl) return;
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      state.backgroundShown = true;
      backgroundEl.onload = null;
      backgroundEl.onerror = null;
      if (state.closing) {
        state.bgScale = 1;
        state.bgOpacity = 1;
        backgroundEl.style.transform = 'scale(1)';
        backgroundEl.style.opacity = '1';
        animateBackground(false, duration / 1.5);
        return;
      }
      if (!state.openStarted) {
        // Reveal the snapshot and start the opening motion together; until this
        // frame the transparent overlay showed the live tab underneath.
        state.bgScale = 1;
        state.bgOpacity = 1;
        backgroundEl.style.transform = 'scale(1)';
        backgroundEl.style.opacity = '1';
        maybeBeginOpen();
      } else {
        // The snapshot arrived after the fallback started the open: settle it
        // at the faded size instead of flashing back at full size.
        state.bgScale = GLANCE_BACKGROUND_SCALE;
        state.bgOpacity = GLANCE_BACKGROUND_OPACITY;
        backgroundEl.style.transform = 'scale(' + GLANCE_BACKGROUND_SCALE + ')';
        backgroundEl.style.opacity = String(GLANCE_BACKGROUND_OPACITY);
      }
    };
    backgroundEl.onload = start;
    backgroundEl.onerror = () => {
      backgroundEl.onload = null;
      backgroundEl.onerror = null;
      state.backgroundShown = false;
      if (!state.openStarted && !state.closing) beginOpen();
    };
    backgroundEl.style.opacity = '0';
    backgroundEl.src = dataUrl;
    if (backgroundEl.complete && backgroundEl.naturalWidth) start();
  }

  // Zen waits for the clicked link's snapshot before it starts the opening.
  // Napture already waits for the page snapshot so the live tab shows through
  // without a flash, and waits for the link snapshot too when one was taken.
  function showElementPreview(dataUrl) {
    const hasPreview = typeof dataUrl === 'string' && dataUrl.length > 0;
    if (!hasPreview || state.closing) {
      state.elementReady = true;
      maybeBeginOpen();
      return;
    }
    let done = false;
    const ready = () => {
      if (done) return;
      done = true;
      elementPreviewEl.onload = null;
      elementPreviewEl.onerror = null;
      if (!state.openStarted && !state.closing) state.elementShown = true;
      state.elementReady = true;
      maybeBeginOpen();
    };
    elementPreviewEl.onload = ready;
    elementPreviewEl.onerror = () => {
      if (done) return;
      done = true;
      elementPreviewEl.onload = null;
      elementPreviewEl.onerror = null;
      elementPreviewEl.hidden = true;
      elementPreviewEl.removeAttribute('src');
      state.elementReady = true;
      maybeBeginOpen();
    };
    elementPreviewEl.src = dataUrl;
    elementPreviewEl.hidden = false;
    if (elementPreviewEl.complete && elementPreviewEl.naturalWidth) ready();
  }

  // ---- Opening and closing -------------------------------------------------

  function maybeBeginOpen() {
    if (state.openStarted || state.closing) return;
    if (!state.backgroundShown) return;
    if (state.elementExpected && !state.elementReady) return;
    beginOpen();
  }

  function beginOpen() {
    if (state.openStarted || state.closing) return;
    state.openStarted = true;
    if (state.backgroundFallbackTimer) {
      clearTimeout(state.backgroundFallbackTimer);
      state.backgroundFallbackTimer = null;
    }
    panel.style.opacity = '1';
    runOpenAnimation();
    if (state.backgroundShown) animateBackground(true, duration);
  }

  function scheduleButtons() {
    if (sidebarGlance) return;
    if (state.buttonsTimer) clearTimeout(state.buttonsTimer);
    const delay = state.reduced ? 0 : Math.max(0, duration - BUTTON_ANIMATION_DURATION);
    state.buttonsTimer = setTimeout(() => {
      state.buttonsTimer = null;
      if (state.closing) return;
      buttons.classList.add('is-visible');
      state.buttonsShown = true;
      if (state.buttonsAnimation) {
        try { state.buttonsAnimation.cancel(); } catch (e) {}
        state.buttonsAnimation = null;
      }
      if (state.reduced) {
        buttons.style.opacity = '1';
        buttons.style.transform = 'none';
        return;
      }
      // Zen slides the button column in with a critically damped spring:
      // opacity 0 -> 1 and x -20px -> 0, visual duration 200ms.
      const spring = springProgress(BUTTON_ANIMATION_DURATION, 0);
      const frames = spring.progress.map((p) => ({
        opacity: String(Math.min(1, Math.max(0, p))),
        transform: 'translateX(' + (BUTTON_X_OFFSET * (1 - p)) + 'px)'
      }));
      try {
        const anim = buttons.animate(frames, {
          duration: spring.duration,
          easing: 'linear',
          fill: 'both'
        });
        state.buttonsAnimation = anim;
        anim.finished.then(() => {
          if (state.buttonsAnimation !== anim) return;
          state.buttonsAnimation = null;
          buttons.style.opacity = '1';
          buttons.style.transform = 'none';
          try { anim.cancel(); } catch (e) {}
        }).catch(() => {});
      } catch (e) {
        buttons.style.opacity = '1';
        buttons.style.transform = 'none';
      }
    }, delay);
  }

  function animateButtonsOut() {
    if (state.buttonsTimer) {
      clearTimeout(state.buttonsTimer);
      state.buttonsTimer = null;
    }
    if (state.buttonsAnimation) {
      try { state.buttonsAnimation.cancel(); } catch (e) {}
      state.buttonsAnimation = null;
    }
    buttons.classList.remove('is-visible');
    buttons.style.pointerEvents = 'none';
    if (!state.buttonsShown) {
      buttons.style.opacity = '0';
      buttons.style.transform = 'translateX(' + BUTTON_X_OFFSET + 'px)';
      return;
    }
    if (state.reduced) {
      buttons.style.opacity = '0';
      buttons.style.transform = 'none';
      return;
    }
    // Zen hides the column with a short 120ms spring (bounce 0.25).
    const spring = springProgress(120, 0.25);
    const frames = spring.progress.map((p) => ({
      opacity: String(Math.min(1, Math.max(0, 1 - p))),
      transform: 'translateX(0px)'
    }));
    try {
      const anim = buttons.animate(frames, {
        duration: spring.duration,
        easing: 'linear',
        fill: 'forwards'
      });
      state.buttonsAnimation = anim;
      anim.finished.then(() => {
        if (state.buttonsAnimation !== anim) return;
        state.buttonsAnimation = null;
        buttons.style.opacity = '0';
        try { anim.cancel(); } catch (e) {}
      }).catch(() => {});
    } catch (e) {
      buttons.style.opacity = '0';
    }
  }

  function commitPanelFinal() {
    if (state.openAnimation) {
      try { state.openAnimation.cancel(); } catch (e) {}
      state.openAnimation = null;
    }
    if (state.previewAnimation) {
      try { state.previewAnimation.cancel(); } catch (e) {}
      state.previewAnimation = null;
    }
    panel.style.transform = finalTransform();
    preview.style.opacity = '1';
  }

  function finishOpen() {
    if (state.closing || state.openedFinished) return;
    state.openedFinished = true;
    commitPanelFinal();
    elementPreviewEl.hidden = true;
    elementPreviewEl.removeAttribute('src');
    positionButtons();
    api.openDone(cfg.id);
  }

  function runOpenAnimation() {
    setPanelBase();
    positionButtons();
    const sourceRect = roundRect(cfg.source);
    const panelRect = roundRect(cfg.panel);
    if (state.reduced) {
      commitPanelFinal();
      scheduleButtons();
      finishOpen();
      return;
    }
    const frames = createArcFrames(sourceRect, panelRect, 'opening');
    const spring = openingSpring();
    scheduleButtons();
    if (state.elementShown) {
      // Zen fades the glance content in over a quarter of the animation
      // duration, on top of the clicked link snapshot.
      try {
        state.previewAnimation = preview.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: Math.max(1, duration / 4),
          easing: 'ease-in-out',
          fill: 'both'
        });
      } catch (e) {
        preview.style.opacity = '1';
      }
    } else {
      preview.style.opacity = '1';
    }
    panel.style.transform = frames[0].transform;
    try {
      // Zen passes the spring-sampled arc to Element.animate with ease-in-out.
      state.openAnimation = panel.animate(frames, {
        duration: spring.duration,
        easing: 'ease-in-out',
        fill: 'both'
      });
    } catch (e) {
      state.openAnimation = null;
      finishOpen();
      return;
    }
    state.openAnimation.finished.then(() => {
      if (state.closing) return;
      state.openAnimation = null;
      finishOpen();
    }).catch(() => {});
  }

  function readCurrentPanelRect() {
    const panelRect = state.cfg.panel;
    if (state.openedFinished && !state.closing) {
      return { x: panelRect.x, y: panelRect.y, width: panelRect.width, height: panelRect.height };
    }
    if (state.openAnimation) {
      try {
        const transform = window.getComputedStyle(panel).transform;
        const match = transform && transform.match(/^matrix\(([^)]+)\)$/);
        if (match) {
          const parts = match[1].split(',').map((value) => parseFloat(value));
          if (parts.length >= 6 && parts.every((value) => isFinite(value))) {
            const scaleX = parts[0];
            const scaleY = parts[3];
            const tx = parts[4];
            const ty = parts[5];
            return {
              x: tx,
              y: ty,
              width: Math.max(0, panelRect.width * scaleX),
              height: Math.max(0, panelRect.height * scaleY)
            };
          }
        }
      } catch (e) {}
    }
    return roundRect(state.cfg.source);
  }

  function runCloseAnimation() {
    if (state.closing) return;
    state.closing = true;
    animateButtonsOut();
    const currentRect = readCurrentPanelRect();
    if (state.openAnimation) {
      try { state.openAnimation.cancel(); } catch (e) {}
      state.openAnimation = null;
    }
    const frames = createArcFrames(currentRect, roundRect(cfg.source), 'closing');
    animateBackground(false, duration / 1.5);
    const finishClose = () => {
      if (state.closeDoneSent) return;
      state.closeDoneSent = true;
      panel.style.transform = frames[frames.length - 1].transform;
      if (state.closeAnimation) {
        try { state.closeAnimation.cancel(); } catch (e) {}
        state.closeAnimation = null;
      }
      api.closeDone(cfg.id);
    };
    if (state.reduced) {
      finishClose();
      return;
    }
    try {
      state.closeAnimation = panel.animate(frames, {
        duration,
        easing: 'ease-out',
        fill: 'both'
      });
      state.closeAnimation.finished.then(finishClose).catch(finishClose);
    } catch (e) {
      finishClose();
    }
  }

  function applyLayout(message) {
    if (!message || !message.viewport || !message.panel) return;
    if (message.frame) state.cfg.frame = message.frame;
    state.cfg.viewport = message.viewport;
    state.cfg.panel = message.panel;
    if (state.openedFinished && !state.closing) {
      setPanelBase();
      panel.style.transform = finalTransform();
      positionButtons();
    } else {
      setBackgroundRect();
    }
  }

  api.onMessage((message) => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'state') {
      applyState(message.state);
    } else if (message.type === 'background') {
      showBackground(message.dataUrl);
    } else if (message.type === 'element-preview') {
      showElementPreview(message.dataUrl);
    } else if (message.type === 'surface') {
      if (typeof message.surface === 'string' && message.surface) {
        state.cfg.surface = message.surface;
        if (state.openStarted) canvas.style.backgroundColor = message.surface;
      }
    } else if (message.type === 'layout') {
      applyLayout(message);
    } else if (message.type === 'close') {
      runCloseAnimation();
    }
  });

  faviconEl.addEventListener('error', () => {
    faviconEl.hidden = true;
    state.lastFavicon = '';
  });

  stage.addEventListener('click', (event) => {
    if (state.closing) return;
    if (event.target && typeof event.target.closest === 'function') {
      if (event.target.closest('#glance-panel')) return;
      if (event.target.closest('#glance-buttons')) return;
    }
    api.action(cfg.id, 'close');
  });
  closeBtn.addEventListener('click', (event) => {
    if (event) event.stopPropagation();
    if (!state.closing) api.action(cfg.id, 'close');
  });
  expandBtn.addEventListener('click', (event) => {
    if (event) event.stopPropagation();
    if (!state.closing) api.action(cfg.id, 'expand');
  });
  window.addEventListener('keydown', (event) => {
    if (event && event.key === 'Escape' && !state.closing) {
      event.preventDefault();
      api.action(cfg.id, 'close');
    }
  });
  stage.addEventListener('contextmenu', (event) => {
    if (event) event.preventDefault();
  });

  applyState({});
  setBackgroundRect();
  state.elementExpected = !!(cfg.source && Number(cfg.source.width) > 0 && Number(cfg.source.height) > 0);
  state.elementReady = !state.elementExpected || cfg.elementReady === true;
  if (typeof cfg.elementData === 'string' && cfg.elementData.length > 0) {
    state.elementReady = false;
    showElementPreview(cfg.elementData);
  }
  if (cfg.background) showBackground(cfg.background);
  if (!state.openStarted && !state.closing) {
    // Keep the live tab visible through the transparent overlay until the
    // snapshots are ready, with a short fallback if a capture never arrives.
    state.backgroundFallbackTimer = setTimeout(() => {
      state.backgroundFallbackTimer = null;
      if (!state.openStarted && !state.closing) beginOpen();
    }, BACKGROUND_WAIT_TIMEOUT);
  }
})();
