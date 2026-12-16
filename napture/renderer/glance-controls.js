// Compact controls for a glance opened inside a sidebar site. They float in
// the sidebar header, level with the site's toolbar and on its right.
(function () {
  const api = window.naptureGlanceOverlay;
  if (!api) return;
  const cfg = api.init();
  if (!cfg) return;

  document.documentElement.setAttribute('data-nb-theme', cfg.dark ? 'dark' : 'light');

  const expandBtn = document.getElementById('glance-fullscreen');
  const closeBtn = document.getElementById('glance-controls-close');

  if (expandBtn) {
    expandBtn.addEventListener('click', (event) => {
      if (event) event.stopPropagation();
      api.action(cfg.id, 'expand');
    });
  }
  if (closeBtn) {
    closeBtn.addEventListener('click', (event) => {
      if (event) event.stopPropagation();
      api.action(cfg.id, 'close');
    });
  }
  document.addEventListener('contextmenu', (event) => event.preventDefault());
})();
