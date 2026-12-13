// About page script: sets the page surface for the design tokens and wires the
// button that opens the technical details in Settings. The page's CSP blocks
// inline handlers, so the listener is attached here.
document.documentElement.setAttribute('data-nb-surface', 'page');

document.addEventListener('DOMContentLoaded', function () {
  var details = document.getElementById('btn-tech-details');
  if (details) {
    details.addEventListener('click', function () {
      window.location.href = 'napture://settings#about';
    });
  }
});
