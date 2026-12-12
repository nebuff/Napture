// Alpha-safe backdrop blur for menus on transparent window material.
//
// Chromium samples the backdrop after alpha premultiplication. When the root
// document is transparent (a system page over the OS material, or the chrome
// shell itself), a plain `backdrop-filter: blur()` has almost no colour left to
// blur, so content behind a menu stays sharp. This SVG filter un-premultiplies
// the backdrop, blurs an opaque copy and re-composites the original alpha.
// CSS opts in through `html.nb-alpha-blur`; documents that cannot load this
// script keep the plain blur.
(function () {
  var root = document.documentElement;
  if (!root) return;

  if (!document.getElementById('nb-alpha-safe-blur')) {
    var holder = document.createElement('div');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none;';
    holder.innerHTML =
      '<svg width="0" height="0" focusable="false">' +
        '<defs>' +
          '<filter id="nb-alpha-safe-blur" x="-25%" y="-25%" width="150%" height="150%" color-interpolation-filters="sRGB">' +
            '<feComponentTransfer in="SourceGraphic" result="unpremultiplied">' +
              '<feFuncA type="linear" slope="0" intercept="1" />' +
            '</feComponentTransfer>' +
            '<feMorphology in="unpremultiplied" operator="dilate" radius="0.5" result="thickened" />' +
            '<feGaussianBlur in="thickened" stdDeviation="15" edgeMode="duplicate" result="blurred" />' +
            '<feColorMatrix in="SourceGraphic" type="matrix" result="alpha-only" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" />' +
            '<feMorphology in="alpha-only" operator="dilate" radius="7" result="alpha-dilated" />' +
            '<feGaussianBlur in="alpha-dilated" stdDeviation="15" edgeMode="duplicate" result="alpha-blurred" />' +
            '<feComposite in="blurred" in2="alpha-blurred" operator="in" result="clipped" />' +
            '<feComponentTransfer in="clipped">' +
              '<feFuncA type="linear" slope="1.8" />' +
            '</feComponentTransfer>' +
          '</filter>' +
        '</defs>' +
      '</svg>';
    (document.body || root).appendChild(holder);
  }

  root.classList.add('nb-alpha-blur');
})();
