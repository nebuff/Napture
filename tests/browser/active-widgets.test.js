/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const { loadRendererFixture, setRendererSetting, sendOmnibarPopupAction } = require('./helpers/renderer-fixture');

const CHROME_CSS = fs.readFileSync(
  path.join(__dirname, '..', '..', 'napture', 'newebx', 'chrome', 'userChrome.css'),
  'utf8'
);

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function layoutWithActive(edge) {
  const topWidgets = [
    { id: 'brand-menu-btn', type: 'brand', enabled: true },
    { id: 'address-container', type: 'urlbar', enabled: true }
  ];
  const sideWidgets = [{ id: 'tabs', type: 'tabs', enabled: true }];
  if (edge === 'top') {
    topWidgets.push({ id: 'active-widgets', type: 'active', enabled: true });
  } else {
    sideWidgets.unshift({ id: 'active-widgets', type: 'active', enabled: true });
  }
  return {
    version: 4,
    panels: [
      { id: 'panel-top', edge: 'top', thickness: 48, widgets: topWidgets },
      {
        id: 'panel-sidebar',
        edge: edge === 'top' ? 'left' : edge,
        thickness: 240,
        widgets: sideWidgets
      }
    ]
  };
}

function resetActivityCards() {
  ['default-browser-card', 'update-card', 'sync-card', 'media-card'].forEach((id) => {
    const card = document.getElementById(id);
    if (!card) return;
    card.classList.add('hidden');
    card.classList.remove('dismissed');
  });
  const artwork = document.getElementById('media-artwork-img');
  if (artwork) {
    artwork.removeAttribute('src');
    artwork.classList.add('hidden');
  }
  const container = document.getElementById('activity-cards-container');
  if (container) container.classList.add('hidden');
}

function activateCard(id) {
  const card = document.getElementById(id);
  card.classList.remove('hidden');
  document.getElementById('activity-cards-container').classList.remove('hidden');
}

describe('Active Widgets', () => {
  let panelLayout;

  beforeAll(async () => {
    loadRendererFixture();
    // The renderer polls media 100ms and 250ms after a tab switch, and its
    // default-browser check resolves asynchronously too. Either can land after
    // this setup and change the card set a test is asserting on, so pin both:
    // no media info, and no default-browser notice. The tests drive the cards'
    // classes directly.
    window.naptureAPI.getActiveMediaInfo = () => new Promise(() => {});
    window.naptureAPI.isDefaultBrowser = () => Promise.resolve(true);
    panelLayout = require('../../napture/renderer/panel-layout');
    // Let the rest of the renderer's initial checks settle before a test
    // manipulates the same cards.
    await tick(320);
  });

  afterEach(() => {
    if (panelLayout.isEditing()) panelLayout.exitEditMode();
    panelLayout.reset();
    document.body.classList.remove('sidebar-collapsed');
    delete window.naptureAPI.showActiveWidgetsOverlay;
    delete window.naptureAPI.hideActiveWidgetsOverlay;
    delete window.naptureAPI.hideOmnibarPopup;
    delete window.naptureAPI.controlMedia;
    resetActivityCards();
  });

  it('offers the widget in the palette and adopts the real activity cards', () => {
    panelLayout.enterEditMode();
    const card = document.querySelector('#customizer-palette-grid [data-catalog-id="active-widgets"]');
    expect(card).not.toBeNull();
    expect(card.textContent).toContain('Active Widgets');

    card.click();
    const widgets = panelLayout.getLayout().panels.flatMap((panel) => panel.widgets);
    expect(widgets.some((widget) => widget.id === 'active-widgets')).toBe(true);
    const container = document.getElementById('activity-cards-container');
    expect(container.closest('.active-widgets-content')).not.toBeNull();
    expect(container.classList.contains('is-active-widget-unplaced')).toBe(false);
    panelLayout.exitEditMode();
  });

  it('shows the cards inline in an expanded vertical panel', async () => {
    setRendererSetting('panelLayout', JSON.stringify(layoutWithActive('left')));

    const content = document.querySelector('.active-widgets-content');
    const container = document.getElementById('activity-cards-container');
    expect(content).not.toBeNull();
    expect(content.classList.contains('is-compact')).toBe(false);
    expect(content.classList.contains('is-expanded')).toBe(true);
    expect(container.parentElement).toBe(content.querySelector('.active-widgets-cards'));
    expect(container.classList.contains('is-active-widget-unplaced')).toBe(false);

    activateCard('update-card');
    await tick();

    expect(content.querySelectorAll('.active-widget-icon--update')).toHaveLength(1);
    expect(content.classList.contains('is-empty')).toBe(false);
    expect(CHROME_CSS).toContain('.panel-widget--active .activity-cards-container');
  });

  it('uses the newest artwork and update badge in a horizontal bar, then opens the native hover menu', async () => {
    setRendererSetting('panelLayout', JSON.stringify(layoutWithActive('top')));
    const showOverlay = jest.fn(() => true);
    const hideOverlay = jest.fn();
    window.naptureAPI.showActiveWidgetsOverlay = showOverlay;
    window.naptureAPI.hideActiveWidgetsOverlay = hideOverlay;

    const content = document.querySelector('#header-bar .active-widgets-content');
    const container = document.getElementById('activity-cards-container');
    expect(content).not.toBeNull();
    expect(content.classList.contains('is-compact')).toBe(true);
    expect(content.classList.contains('is-horizontal')).toBe(true);

    activateCard('update-card');
    await tick();
    expect(content.querySelectorAll('.active-widget-icon--update')).toHaveLength(1);

    activateCard('media-card');
    const artwork = document.getElementById('media-artwork-img');
    artwork.setAttribute('src', 'https://example.test/cover.png');
    artwork.classList.remove('hidden');
    await tick();

    const icons = Array.from(content.querySelectorAll('.active-widget-icon'));
    expect(icons.map((icon) => icon.dataset.activeKind)).toEqual(['media', 'update']);
    expect(icons[0].querySelector('img').getAttribute('src')).toBe('https://example.test/cover.png');
    expect(icons[1].classList.contains('active-widget-icon--update')).toBe(true);

    content.dispatchEvent(new MouseEvent('mouseenter'));
    expect(showOverlay).toHaveBeenCalledTimes(1);
    const payload = showOverlay.mock.calls[0][0];
    expect(payload.html).toContain('activity-cards-container');
    expect(payload.html).toContain('update-card');
    expect(typeof payload.rect.top).toBe('number');
    expect(payload.placement).toBe('below');
    expect(payload.height).toBeGreaterThanOrEqual(80);
    expect(content.classList.contains('active-widgets-overlay-open')).toBe(true);
    // The hovered trigger must stay visible while the full menu is open.
    expect(content.querySelector('.active-widget-icons').style.opacity).toBe('');
    // A second enter/focus/click must not resend the menu and reset its height.
    content.dispatchEvent(new MouseEvent('mouseenter'));
    expect(showOverlay).toHaveBeenCalledTimes(1);
    // The compact cards stay hidden in the chrome; the cards in the overlay are
    // the only visible card representation, and the page itself is never parked.
    expect(content.classList.contains('active-widget-menu-open')).toBe(false);
    expect(container.classList.contains('is-active-widget-menu')).toBe(false);
    expect(document.querySelector('body > .active-widgets-cards')).toBeNull();
    expect(content.querySelector('.active-widget-icons').getAttribute('aria-expanded')).toBe('true');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(content.classList.contains('active-widgets-overlay-open')).toBe(false);
    expect(hideOverlay).toHaveBeenCalledTimes(1);
    expect(content.querySelector('.active-widget-icons').style.opacity).toBe('');
    expect(content.querySelector('.active-widget-icons').getAttribute('aria-expanded')).toBe('false');

    expect(CHROME_CSS).toContain('.active-widgets-content.is-compact .active-widget-icons');
    expect(CHROME_CSS).toContain('.active-widgets-content:not(.is-compact) .active-widget-icons');
    expect(CHROME_CSS).toContain('.active-widgets-cards.is-active-widget-floating');
    expect(CHROME_CSS).toContain('position: fixed;');
    expect(CHROME_CSS).toContain('.active-widget-icon--update');
    expect(CHROME_CSS).toContain('color: #22c55e;');
    expect(CHROME_CSS).not.toContain('background: #22c55e;');
    expect(CHROME_CSS).toMatch(/\.active-widget-icon--media img\s*\{[^}]*border-radius:\s*50%/s);
  });

  it('keeps the overlay open when a media control inside it is clicked', async () => {
    setRendererSetting('panelLayout', JSON.stringify(layoutWithActive('top')));
    const showOverlay = jest.fn(() => true);
    const hideOmnibarPopup = jest.fn();
    const controlMedia = jest.fn();
    window.naptureAPI.showActiveWidgetsOverlay = showOverlay;
    window.naptureAPI.hideOmnibarPopup = hideOmnibarPopup;
    window.naptureAPI.controlMedia = controlMedia;

    const content = document.querySelector('#header-bar .active-widgets-content');
    activateCard('media-card');
    await tick();
    content.dispatchEvent(new MouseEvent('mouseenter'));
    expect(showOverlay).toHaveBeenCalledTimes(1);

    sendOmnibarPopupAction({ action: 'active-widget-click', data: { id: 'media-btn-play' } });
    await tick(60);

    expect(controlMedia).toHaveBeenCalledWith('play-pause');
    expect(hideOmnibarPopup).not.toHaveBeenCalled();
    expect(content.classList.contains('active-widgets-overlay-open')).toBe(true);
    // The refreshed snapshot shows the control's new state.
    expect(showOverlay.mock.calls.length).toBeGreaterThanOrEqual(2);
    const refreshed = showOverlay.mock.calls[showOverlay.mock.calls.length - 1][0];
    expect(refreshed.html).toContain('M6 19h4V5H6v14zm8-14v14h4V5h-4z');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });

  it('does not resend an identical overlay snapshot for a media update that changes nothing visible', async () => {
    setRendererSetting('panelLayout', JSON.stringify(layoutWithActive('top')));
    const showOverlay = jest.fn(() => true);
    window.naptureAPI.showActiveWidgetsOverlay = showOverlay;

    const content = document.querySelector('#header-bar .active-widgets-content');
    activateCard('media-card');
    await tick();
    content.dispatchEvent(new MouseEvent('mouseenter'));
    expect(showOverlay).toHaveBeenCalledTimes(1);

    // A hidden card changing class triggers the active-card observer, but the
    // overlay snapshot still contains only the visible media card.
    document.getElementById('update-card').classList.add('dismissed');
    await tick(60);
    expect(showOverlay).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });

  it('keeps each active icon once in one ordered row inside the toolbar', async () => {
    setRendererSetting('panelLayout', JSON.stringify(layoutWithActive('top')));
    const content = document.querySelector('#header-bar .active-widgets-content');
    const strip = content.querySelector('.active-widget-icons');
    expect(strip).not.toBeNull();

    ['media-card', 'whats-new-card', 'default-browser-card', 'sync-card'].forEach(activateCard);
    await tick();

    const kinds = Array.from(strip.querySelectorAll('.active-widget-icon')).map((icon) => icon.dataset.activeKind);
    expect(kinds.slice().sort()).toEqual(['default-browser', 'media', 'sync', 'whats-new']);
    expect(new Set(kinds).size).toBe(kinds.length);
    // One strip per widget, and one button per visible card: nothing is added
    // twice and nothing renders outside the row.
    expect(strip.parentElement).toBe(content);
    expect(content.querySelectorAll('.active-widgets-icons')).toHaveLength(0);
    expect(content.querySelectorAll('.active-widget-icon')).toHaveLength(kinds.length);

    const widgets = Array.from(document.querySelectorAll('#header-bar > .panel-widgets > .panel-widget'));
    expect(widgets.map((widget) => widget.dataset.widgetId)).toEqual([
      'brand-menu-btn', 'address-container', 'active-widgets'
    ]);
    expect(new Set(widgets.map((widget) => widget.dataset.widgetId)).size).toBe(widgets.length);
    expect(widgets[widgets.length - 1].querySelector('.active-widget-icons')).toBe(strip);

    // The stylesheet has to build that same class as one fixed-height row of
    // fixed-size icons. The strip used to be styled as `.active-widgets-icons`,
    // which matched nothing, so every icon fell back to a stacked block.
    expect(CHROME_CSS).not.toContain('.active-widgets-icons');
    expect(CHROME_CSS).toMatch(/\.active-widget-icons\s*\{[^}]*display:\s*none/s);
    expect(CHROME_CSS).toMatch(/\.active-widgets-content\.is-compact \.active-widget-icons\s*\{[^}]*display:\s*flex/s);
    expect(CHROME_CSS).toMatch(/\.active-widgets-content\.is-compact\.is-horizontal \.active-widget-icons\s*\{[^}]*flex-direction:\s*row/s);
    expect(CHROME_CSS).toMatch(/\.active-widget-icon\s*\{[^}]*width:\s*26px[^}]*height:\s*26px/s);
    expect(CHROME_CSS).toMatch(/\.chrome-panel--horizontal \.panel-widget--active\s*\{[^}]*flex:\s*0 0 auto[^}]*max-width:\s*150px/s);
  });

  it('stacks icons vertically when the sidebar collapses and still opens the fallback menu', async () => {
    setRendererSetting('panelLayout', JSON.stringify(layoutWithActive('left')));
    const content = document.querySelector('.active-widgets-content');
    const container = document.getElementById('activity-cards-container');
    expect(content.classList.contains('is-compact')).toBe(false);

    document.body.classList.add('sidebar-collapsed');
    await tick();

    expect(content.classList.contains('is-compact')).toBe(true);
    expect(content.classList.contains('is-vertical')).toBe(true);

    activateCard('update-card');
    await tick();
    content.dispatchEvent(new MouseEvent('mouseenter'));
    expect(content.classList.contains('active-widget-menu-open')).toBe(true);
    expect(container.classList.contains('is-active-widget-menu')).toBe(true);
    expect(CHROME_CSS).toContain(
      'body.sidebar-collapsed #sidebar .active-widgets-content.active-widget-menu-open .activity-cards-container.is-active-widget-menu'
    );
  });

  it('hides the cards when the widget is removed instead of stranding them in the sidebar', () => {
    setRendererSetting('panelLayout', JSON.stringify(layoutWithActive('top')));
    const container = document.getElementById('activity-cards-container');
    expect(container.closest('.active-widgets-content')).not.toBeNull();

    panelLayout.reset();
    expect(container.closest('.active-widgets-content')).toBeNull();
    expect(container.parentElement.classList.contains('sidebar-bottom-container')).toBe(true);
    expect(container.classList.contains('is-active-widget-unplaced')).toBe(true);
    expect(CHROME_CSS).toContain('.activity-cards-container.is-active-widget-unplaced');
  });

  it('renders the compact menu in a native overlay without parking the page', () => {
    const preload = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'preload.js'), 'utf8');
    const main = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'main.js'), 'utf8');
    const overlays = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'main', 'overlays.js'), 'utf8');
    const overlayIpc = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'main', 'ipc', 'omnibar-popup.js'), 'utf8');

    expect(preload).toContain('showActiveWidgetsOverlay: (payload) =>');
    expect(preload).toContain("type: 'active-widgets'");
    expect(preload).toContain("active-widgets-overlay-hover");
    expect(overlays).toContain("type === 'active-widgets'");
    expect(overlays).toContain("state.isOmnibarPopupVisible && state.activeOmnibarPopupType === 'active-widgets'");
    expect(overlays).toContain('window.refreshActiveWidgetsContent');
    expect(overlays).toContain("active-widgets-overlay-closed");
    expect(overlays).toContain('activeWidgetPopupPosition');
    expect(overlayIpc).toContain("ipcMain.on('active-widgets-overlay-hover'");
    expect(overlayIpc).toContain('lastOmnibarPopupRect');
    // Rail menus use the whole window height and are shifted up when needed;
    // capping them to the space below the icon caused unnecessary scrolling.
    expect(overlayIpc).toContain('availableHeight = winContentBounds.height - 16;');
    expect(main).not.toContain("active-widgets-menu-visible");
    expect(main).not.toContain('activeWidgetsMenuParked');
  });
});
