
    (function () {
      const pickerLang = new URLSearchParams(window.location.search).get('lang');
      if (window.NaptureI18n && pickerLang) window.NaptureI18n.setActiveLanguage(pickerLang);
      const T = (key) => (window.NaptureI18n ? window.NaptureI18n.tr(key) : key);
      document.querySelectorAll('[data-i18n]').forEach((el) => {
        el.textContent = T(el.getAttribute('data-i18n'));
      });
      document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
        el.setAttribute('aria-label', T(el.getAttribute('data-i18n-aria-label')));
      });
      const canvas = document.getElementById('page-color-canvas');
      const context = canvas ? canvas.getContext('2d', { willReadFrequently: true }) : null;
      const urlEl = document.getElementById('picker-url');
      const hintEl = document.getElementById('picker-hint');
      const swatchEl = document.getElementById('sample-swatch');
      const valueEl = document.getElementById('sample-value');
      const subdomainsEl = document.getElementById('include-subdomains');
      const applyBtn = document.getElementById('btn-apply');
      const cancelBtn = document.getElementById('btn-cancel');

      let pickedColor = null;
      let currentUrl = '';

      function resetSample() {
        pickedColor = null;
        if (valueEl) valueEl.textContent = '-';
        if (swatchEl) swatchEl.style.background = 'transparent';
        if (applyBtn) applyBtn.disabled = true;
        if (hintEl) hintEl.textContent = T('color_picker_hint');
      }

      function cancel() {
        if (window.naptureAPI && typeof window.naptureAPI.cancelPageColorPick === 'function') {
          window.naptureAPI.cancelPageColorPick();
        }
      }

      window.showShot = function (shot) {
        if (!shot || !canvas || !context) return;
        currentUrl = shot.url || '';
        if (urlEl) urlEl.textContent = currentUrl;
        if (subdomainsEl) subdomainsEl.checked = !!shot.includeSubdomains;
        resetSample();

        const image = new Image();
        image.onload = function () {
          canvas.width = image.naturalWidth || shot.width || 1;
          canvas.height = image.naturalHeight || shot.height || 1;
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0);
          document.body.style.opacity = '1';
        };
        image.onerror = function () {
          if (hintEl) hintEl.textContent = T('color_picker_image_error');
        };
        image.src = shot.dataUrl;
      };

      function sample(event) {
        if (!canvas || !context || !canvas.width || !canvas.height) return;
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const x = Math.floor((event.clientX - rect.left) * (canvas.width / rect.width));
        const y = Math.floor((event.clientY - rect.top) * (canvas.height / rect.height));
        if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;

        let data;
        try {
          data = context.getImageData(x, y, 1, 1).data;
        } catch (e) {
          return;
        }
        const hex = '#' + [data[0], data[1], data[2]]
          .map(function (channel) { return channel.toString(16).padStart(2, '0'); })
          .join('');
        pickedColor = hex;
        if (valueEl) valueEl.textContent = hex;
        if (swatchEl) swatchEl.style.background = hex;
        if (applyBtn) applyBtn.disabled = false;
        if (hintEl) hintEl.textContent = T('color_picker_adjust');
      }

      if (canvas) canvas.addEventListener('click', sample);

      if (applyBtn) {
        applyBtn.addEventListener('click', function () {
          if (!pickedColor) return;
          if (window.naptureAPI && typeof window.naptureAPI.finishPageColorPick === 'function') {
            window.naptureAPI.finishPageColorPick({
              color: pickedColor,
              includeSubdomains: !!(subdomainsEl && subdomainsEl.checked),
              url: currentUrl
            });
          }
        });
      }
      if (cancelBtn) cancelBtn.addEventListener('click', cancel);
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape') cancel();
      });
    })();
  