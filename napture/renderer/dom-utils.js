// Shared DOM helpers for the renderer's classic scripts.
// index.html and omnibar-popup.html load this before the controllers, so every
// controller escapes markup the same way instead of keeping its own copy.

// Escapes every character that can terminate an HTML attribute as well as
// text, so the result is safe in both contexts.
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

if (typeof window !== 'undefined') {
  window.NaptureDomUtils = Object.assign(window.NaptureDomUtils || {}, { escapeHtml });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { escapeHtml };
}
