// The tour's final thank-you window. Confetti is drawn locally on a canvas so
// the transparent window needs no network or extra assets; Done (or Escape)
// asks the preload bridge to close this window.
(function () {
  function closeWindow() {
    if (window.naptureAPI && typeof window.naptureAPI.windowClose === 'function') {
      window.naptureAPI.windowClose();
      return;
    }
    window.close();
  }

  var done = document.getElementById('thanks-done');
  if (done) {
    done.addEventListener('click', closeWindow);
    done.focus();
  }
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeWindow();
    }
  });

  var canvas = document.getElementById('confetti');
  if (!canvas || !canvas.getContext) return;
  var reduceMotion = window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) return;

  var ctx = canvas.getContext('2d');
  if (!ctx) return;
  var shell = canvas.parentElement;
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var width = 0;
  var height = 0;
  var colors = [];
  var pieces = [];

  function readColors() {
    var styles = getComputedStyle(document.documentElement);
    colors = ['--nb-accent', '--nb-info', '--nb-warning', '--nb-success', '--nb-danger', '--nb-indigo-300']
      .map(function (name) { return styles.getPropertyValue(name).trim(); })
      .filter(Boolean);
    if (!colors.length) colors = ['#7f8cff'];
  }

  function resize() {
    width = Math.max(1, shell ? shell.clientWidth : window.innerWidth);
    height = Math.max(1, shell ? shell.clientHeight : window.innerHeight);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function makePiece(onScreen) {
    return {
      x: Math.random() * width,
      y: onScreen ? -Math.random() * height * 0.9 : -12 - Math.random() * 40,
      vx: (Math.random() - 0.5) * 28,
      vy: 55 + Math.random() * 75,
      w: 5 + Math.random() * 5,
      h: 8 + Math.random() * 7,
      angle: Math.random() * Math.PI,
      spin: (Math.random() - 0.5) * 7,
      color: colors[(Math.random() * colors.length) | 0],
      sway: Math.random() * Math.PI * 2,
      swaySpeed: 0.8 + Math.random() * 1.2
    };
  }

  function drawPiece(piece) {
    ctx.save();
    ctx.translate(piece.x, piece.y);
    ctx.rotate(piece.angle);
    ctx.fillStyle = piece.color;
    ctx.globalAlpha = 0.92;
    ctx.fillRect(-piece.w / 2, -piece.h / 2, piece.w, piece.h);
    ctx.restore();
  }

  function start() {
    readColors();
    resize();
    var initial = Math.min(110, Math.max(50, Math.round(width / 4)));
    var i;
    for (i = 0; i < initial; i += 1) pieces.push(makePiece(true));

    var last = performance.now();
    var elapsed = 0;

    function frame(now) {
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      elapsed += dt;
      ctx.clearRect(0, 0, width, height);

      for (i = 0; i < pieces.length; i += 1) {
        var piece = pieces[i];
        piece.sway += dt * piece.swaySpeed;
        piece.x += (piece.vx + Math.sin(piece.sway) * 28) * dt;
        piece.y += piece.vy * dt;
        piece.angle += piece.spin * dt;
        drawPiece(piece);
      }

      // Keep the shower going for the first few seconds, then let the rest fall
      // out instead of animating an empty canvas forever.
      if (elapsed < 3.5 && Math.random() < 0.5) pieces.push(makePiece(false));
      pieces = pieces.filter(function (piece) { return piece.y < height + 30; });

      if (pieces.length > 0 || elapsed < 3.5) {
        requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    }

    requestAnimationFrame(frame);
  }

  window.addEventListener('resize', resize);
  start();
})();
