
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (window.naptureAPI && window.naptureAPI.contextMenuAction) {
          window.naptureAPI.contextMenuAction(-1);
        }
      }
    });

    window.menuAction = function(index) {
      if (window.naptureAPI && window.naptureAPI.contextMenuAction) {
        window.naptureAPI.contextMenuAction(index);
      }
    };

    window.updateContent = function(html, bg, border, shadow, itemColor, itemHoverBg, itemHoverColor, isLight) {
       const container = document.getElementById('menuContainer');
       if (!container) return;
       container.innerHTML = html;
       container.style.background = bg;
       container.style.border = '1px solid ' + border;
       container.style.boxShadow = shadow;
       
       let styleTag = document.getElementById('dynamic-styles');
       if (!styleTag) {
          styleTag = document.createElement('style');
          styleTag.id = 'dynamic-styles';
          document.head.appendChild(styleTag);
       }
       styleTag.innerHTML = `
         .menu-item { color: ${itemColor}; }
         .menu-item:hover:not(.disabled) { background: ${itemHoverBg}; color: ${itemHoverColor}; }
         .menu-divider { background: ${border}; }
       `;
    };

    if (window.naptureAPI && window.naptureAPI.onUpdateMenu) {
      window.naptureAPI.onUpdateMenu((html, styles) => {
        window.updateContent(html, styles.cardBg, styles.cardBorder, styles.cardShadow, styles.itemColor, styles.itemHoverBg, styles.itemHoverColor, styles.isLight);
      });
    }
  