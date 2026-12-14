const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const { menuOuterWidth } = require('../../napture/styles/design-tokens');

describe('Popup menu redesign', () => {
  const chrome = read('napture/newebx/chrome/userChrome.css');
  const designSystem = read('napture/styles/design-system.css');
  const main = require('./helpers/main-source').readMainSource();
  const renderer = read('napture/renderer/renderer.js');
  const bookmarks = read('napture/renderer/bookmarks.js');
  const shell = read('napture/renderer/index.html');
  const omnibar = read('napture/renderer/omnibar-popup.html');
  const downloads = read('napture/downloads-ui.js');
  const history = read('napture/history-ui.js');
  const downloadsPage = read('napture/pages/downloads-page.js');
  const historyPage = read('napture/pages/history-page.js');
  const settings = read('napture/settings-ui.js') + read('napture/pages/settings-page.js');

  it('paints menus with the page palette instead of a fixed gradient', () => {
    expect(chrome).toContain('background: var(--nb-popup-bg');
    expect(chrome).toContain('border: 1px solid var(--nb-popup-border');
    expect(chrome).not.toContain('linear-gradient(135deg, rgba(26, 27, 38');
    expect(chrome).not.toContain('backdrop-filter: blur(28px)');

    expect(renderer).toContain('NaptureSitePalette');
    expect(renderer).toContain('buildSitePalette(colorStr)');
    expect(shell).toContain('../site-palette.js');
  });

  it('renders menus and popups as translucent glass surfaces', () => {
    expect(designSystem).toMatch(/\.nb-menu \{[^}]*background:\s*var\(--nb-popup-glass/);
    expect(designSystem).toMatch(/\.nb-menu \{[^}]*backdrop-filter:\s*blur\(20px\) saturate\(150%\)/);
    expect(designSystem).toMatch(/\.nb-popover \{[^}]*backdrop-filter:\s*blur\(20px\) saturate\(150%\)/);

    expect(chrome).toMatch(/\.napture-dropdown-menu \{[^}]*background:\s*var\(--nb-popup-glass/);
    expect(chrome).toMatch(/\.napture-dropdown-menu \{[^}]*backdrop-filter:\s*blur\(20px\) saturate\(150%\)/);
    expect(chrome).toMatch(/\.menu-submenu \{[^}]*backdrop-filter:\s*blur\(20px\)/);
    expect(chrome).toMatch(/\.omnibar-popup \{[^}]*backdrop-filter:\s*blur\(20px\)/);
    expect(chrome).toMatch(/\.toolbar-folder-dropdown \{[^}]*backdrop-filter:\s*blur\(20px\)/);

    expect(settings).toMatch(/\.customizer-context-menu \{[^}]*backdrop-filter:\s*blur\(20px\)/);
    expect(designSystem).toContain('background: color-mix(in srgb, var(--nb-popup-glass, var(--nb-popup-bg)) 68%, transparent);');
    [downloads, history].forEach((source) => {
      expect(source).toContain('.row-menu {');
      expect(source).not.toContain('.popover-menu {');
    });
    [downloadsPage, historyPage].forEach((source) => {
      // Action menus reuse the global menu skin instead of a local copy.
      expect(source).toContain('class="nb-menu row-menu"');
      expect(source).toContain('nb-menu__item');
    });
  });

  it('upgrades menu blur on transparent material with the alpha-safe filter', () => {
    const alphaSafe = read('napture/alpha-safe-blur.js');
    expect(alphaSafe).toContain('nb-alpha-safe-blur');
    expect(alphaSafe).toContain('feComponentTransfer');
    expect(alphaSafe).toContain("root.classList.add('nb-alpha-blur')");

    expect(designSystem).toContain('html.nb-alpha-blur .nb-menu');
    expect(designSystem).toMatch(/html\.nb-alpha-blur \.nb-menu,[\s\S]*?backdrop-filter: url\(#nb-alpha-safe-blur\)/);
    expect(chrome).toMatch(/html\.nb-alpha-blur \.napture-dropdown-menu,[\s\S]*?backdrop-filter: url\(#nb-alpha-safe-blur\)/);
    expect(chrome).toMatch(/html\.nb-alpha-blur \.menu-submenu,[\s\S]*?backdrop-filter: url\(#nb-alpha-safe-blur\)/);

    expect(read('napture/renderer/index.html')).toContain('../alpha-safe-blur.js');
    expect(read('napture/renderer/omnibar-popup.html')).toContain('../alpha-safe-blur.js');
    // Widget cards and the compact icon-hover menu share the same glass.
    expect(chrome).toContain('html.nb-alpha-blur .activity-card');
    expect(chrome).toContain('html.nb-alpha-blur .active-widgets-content.is-compact.active-widget-menu-open .active-widgets-cards');
    // The compact widget strip opens a native overlay whose container drops the
    // nb-menu class, so the glass blur has to be declared on it directly.
    expect(omnibar).toMatch(/#popup-container\.active-widgets-overlay \{[^}]*backdrop-filter: blur\(24px\) saturate\(150%\)/);
    expect(omnibar).toContain('html.nb-alpha-blur #popup-container.active-widgets-overlay');
    expect(settings).toContain('html.nb-alpha-blur .customizer-context-menu');
    expect(settings).toContain('<script src="napture://pages/shared-ui.js"></script>');
    [downloads, history].forEach((source) => {
      expect(source).not.toContain('.popover-menu');
      expect(source).toContain('<script src="napture://pages/shared-ui.js"></script>');
    });
    [downloadsPage, historyPage].forEach((source) => {
      expect(source).toContain('class="nb-menu row-menu"');
    });
    expect(main).toContain('getAlphaSafeBlurScript');
    // Every floating menu shares one deeper tint; downloads and history get it
    // from the same design-system rule as the context menu.
    expect(designSystem).toContain('background: color-mix(in srgb, var(--nb-popup-glass, var(--nb-popup-bg)) 68%, transparent);');
    expect(main).not.toContain('captureMenuBackdrop');
  });

  it('uses flat rows and drawn chevrons for nested panels', () => {
    expect(chrome).toContain('.menu-item.has-submenu::after');
    expect(chrome).toContain('.menu-submenu');
    expect(chrome).toContain('.menu-submenu-wrapper');
  });

  it('reserves a second menu column only when a submenu exists', () => {
    expect(menuOuterWidth(false)).toBe(215);
    expect(menuOuterWidth(true)).toBe(434);
  });

  it('reserves a column for every level of a nested menu chain', () => {
    const tokens = require('../../napture/styles/design-tokens');
    const template = [
      {
        label: 'Download Media',
        submenu: [
          { label: 'Audio', submenu: [{ label: 'MP3', submenu: [{ label: '192 kbps', action: 'download' }] }] },
          { label: 'Video', submenu: [{ label: 'MP4', submenu: [{ label: '1080p', action: 'download' }] }] }
        ]
      }
    ];

    expect(tokens.menuDepth(template)).toBe(3);
    expect(tokens.menuDepth([{ label: 'Reload', action: 'reload' }, { type: 'separator' }])).toBe(0);
    expect(tokens.menuChainWidth(0)).toBe(215);
    expect(tokens.menuChainWidth(1)).toBe(434);
    expect(tokens.menuChainWidth(3)).toBe(215 + 3 * (215 + 4));

    expect(main).toContain('menuDepth(');
    expect(main).toContain('menuChainWidth(');
    // Panels past the first are created on demand and placed per level.
    expect(main).toContain('panelFor(level + 1)');
    expect(main).toContain('panel.dataset.level = String(level)');
  });

  it('sizes and swaps nested overlay panels beside the parent menu', () => {
    expect(main).toContain('nb-menu--submenu');
    expect(main).toContain('data-submenu');
    expect(main).toContain('menuOuterWidth(');
    expect(main).toContain('sitePalette.buildSitePalette');
    expect(main).toContain("document.body.setAttribute('data-submenu-side'");
    expect(main).toContain('nb-menu__chevron');
  });

  it('lists containers as a nested submenu in the tab and page menus', () => {
    expect(bookmarks).toContain('reopen-in-container-choice');
    expect(bookmarks).toContain('open-in-container-tab-choice');
    expect(bookmarks).toContain('manage-containers');
    expect(bookmarks).toContain("label: t('move_to')");

    expect(main).toContain("label: t('open_link_new_tab')");
    expect(main).toContain("label: t('open_link_container_tab')");
    expect(main).toContain('submenu: containerMenuItems');
  });

  it('no longer flattens every bookmark folder into the tab menu', () => {
    expect(bookmarks).not.toContain('Move to: ');
    expect(bookmarks).toContain('folderMoves.push');
  });

  it('tints the address suggestions dropdown with the page palette', () => {
    expect(main).toContain('nb-menu nb-menu--list');
    expect(main).toContain("ipcMain.on('update-suggestions-overlay'");
    // The dropdown view must hand native keyboard focus back to the chrome, or
    // the address bar loses its caret while the user is still typing.
    expect(main).toContain('keepChromeFocused');
    // The bar stays lit while editing, even when the dropdown holds native focus.
    expect(chrome).toContain('#address-container.is-editing');
    expect(main).toContain('palette = null');
    expect(renderer).toContain('palette: popupPalette');
    expect(renderer).toContain('buildSitePalette(activeSuggestionTab.themeColor)');
  });

  it('keeps omnibar popup rows on popup tokens, not fixed dark colours', () => {
    expect(chrome).not.toContain('color: #f3f4f6');
    expect(chrome).not.toContain('color: #9ca3af');
    expect(chrome).not.toContain('background: rgba(0, 0, 0, 0.12)');
    expect(chrome).toContain('.omnibar-history-title');
    expect(chrome).toContain('.omnibar-popup-footer-btn');
  });

  it('paints internal page action menus with the shared menu component', () => {
    [downloads, history].forEach((source) => {
      expect(source).toContain('.row-menu {');
      expect(source).not.toContain('.popover-menu {');
      expect(source).not.toContain('background-color: #1f202c');
    });

    [downloadsPage, historyPage].forEach((source) => {
      expect(source).toContain('class="nb-menu row-menu"');
      expect(source).toContain('class="nb-menu__item');
      expect(source).toContain('class="nb-menu__label"');
      expect(source).not.toContain('class="popover-menu"');
    });

    expect(settings).toContain('.customizer-context-menu {');
    expect(settings).toContain('background: var(--nb-popup-glass, var(--nb-popup-bg))');
    expect(settings).toContain('box-shadow: var(--nb-popup-shadow)');
    expect(settings).toContain('.customizer-context-item.danger');
    expect(settings).not.toContain("removeBtn.style.color = '#f87171'");
  });
});
