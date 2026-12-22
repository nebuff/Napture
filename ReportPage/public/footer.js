// Footer "Cookie settings" button. The footer is shared with napture.xyz, but
// the cookie choice is stored for napture.xyz itself, so send visitors there.
(function () {
  'use strict';

  var COOKIE_SETTINGS_URL = 'https://napture.xyz/legal.html#cookie-settings';

  document.querySelectorAll('[data-consent-settings]').forEach(function (trigger) {
    trigger.addEventListener('click', function () {
      window.location.href = COOKIE_SETTINGS_URL;
    });
  });
})();
