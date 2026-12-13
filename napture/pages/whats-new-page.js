
    (function () {
      var api = window.naptureWhatsNew;
      function close(acknowledged) {
        if (api && typeof api.close === 'function') {
          api.close({ acknowledged: !!acknowledged });
        } else {
          window.close();
        }
      }
      function acknowledge() {
        close(true);
      }
      var closeBtn = document.getElementById('wn-close');
      var gotItBtn = document.getElementById('wn-got-it');
      if (closeBtn) closeBtn.addEventListener('click', function () { close(false); });
      if (gotItBtn) gotItBtn.addEventListener('click', acknowledge);
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape') close(false);
      });
      document.addEventListener('click', function (event) {
        var link = event.target && event.target.closest ? event.target.closest('a[data-external-url]') : null;
        if (!link) return;
        event.preventDefault();
        var url = link.getAttribute('data-external-url');
        if (!url) return;
        if (api && typeof api.openExternal === 'function') {
          api.openExternal(url);
        } else {
          window.location.href = url;
        }
      });
    })();
  