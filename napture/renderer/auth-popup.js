
    (function () {
      const api = window.napturePopupChrome;
      const params = new URLSearchParams(location.search);
      const popupId = params.get('popup') || '';
      if (params.get('dark') !== '1') document.body.classList.add('light');

      const card = document.getElementById('card');
      const header = document.getElementById('header');
      const titleEl = document.getElementById('title');
      const urlEl = document.getElementById('url');
      const faviconEl = document.getElementById('favicon');
      const closeEl = document.getElementById('close');
      if (!api) return;

      api.onLayout((layout) => {
        if (!layout || !layout.card) return;
        const { card: cardRect, header: headerRect } = layout;
        card.style.left = cardRect.x + 'px';
        card.style.top = cardRect.y + 'px';
        card.style.width = cardRect.width + 'px';
        card.style.height = cardRect.height + 'px';
        if (headerRect) header.style.height = headerRect.height + 'px';
      });

      api.onUpdate((info) => {
        if (!info) return;
        if (typeof info.title === 'string' && info.title) titleEl.textContent = info.title;
        if (typeof info.url === 'string') {
          try { urlEl.textContent = new URL(info.url).host || info.url; } catch (e) { urlEl.textContent = info.url; }
        }
        if (typeof info.favicon === 'string' && info.favicon) {
          faviconEl.src = info.favicon;
          faviconEl.hidden = false;
        }
      });

      closeEl.addEventListener('click', () => api.close(popupId));
    })();
  