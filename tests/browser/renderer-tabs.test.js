/**
 * @jest-environment jsdom
 */
const { loadRendererFixture, setRendererSetting, sendTabSlept, sendTabNavigated, sendTabFaviconUpdated } = require('./helpers/renderer-fixture');

let renderer;
let tabsContainer;
let backBtn;
let forwardBtn;
let addressInput;
let securityBadge;
let headerBar;

beforeAll(async () => {
  jest.useFakeTimers();
  renderer = loadRendererFixture();
  await Promise.resolve();
  await Promise.resolve();

  tabsContainer = document.getElementById('tabs-container');
  backBtn = document.getElementById('back-btn');
  forwardBtn = document.getElementById('forward-btn');
  addressInput = document.getElementById('address-input');
  securityBadge = document.getElementById('security-badge');
  headerBar = document.getElementById('header-bar');
});

afterAll(() => {
  jest.useRealTimers();
});

beforeEach(() => {
  window.tabs = [];
  window.activeTabId = null;
  window.naptureAPI.createTab = jest.fn();
  window.naptureAPI.switchTab = jest.fn();
  window.naptureAPI.navigate = jest.fn();
  addressInput.blur();
  setRendererSetting('switchToExistingTab', true);
});

describe('Renderer tab management', () => {
  describe('createTab', () => {
    it('creates and activates a tab with URL-derived state', () => {
      const id = renderer.createTab('https://example.com/docs');

      expect(typeof id).toBe('string');
      expect(window.activeTabId).toBe(id);
      expect(window.tabs).toHaveLength(1);
      expect(window.tabs[0]).toMatchObject({
        id,
        url: 'https://example.com/docs',
        title: 'example.com',
        isLoading: true,
        canGoBack: false,
        canGoForward: false
      });
      expect(window.naptureAPI.createTab).toHaveBeenCalledWith(id, 'https://example.com/docs', { activate: true });
    });

    it('defaults to the welcome page without a loading state', () => {
      const id = renderer.createTab();

      expect(window.tabs[0]).toMatchObject({
        id,
        url: 'napture://welcome',
        title: 'New Tab',
        isLoading: false
      });
      expect(tabsContainer.children).toHaveLength(0);
    });

    it('derives titles for internal pages', () => {
      const id = renderer.createTab('napture://settings');

      expect(window.tabs.find((tab) => tab.id === id).title).toBe('Settings');
    });

    it('creates pinned shortcut tabs deferred so they load while visible', () => {
      try {
        renderer.addPinnedSite('Mooted', 'https://mooted.app', null);

        const pinnedTab = window.tabs.find((tab) => tab.url === 'https://mooted.app');
        expect(pinnedTab).toMatchObject({
          url: 'https://mooted.app',
          isSleeping: true,
          isLoading: false
        });
        expect(window.naptureAPI.createTab).toHaveBeenCalledWith(
          pinnedTab.id,
          'https://mooted.app',
          { defer: true, title: expect.any(String) }
        );
      } finally {
        renderer.unpinPinnedSite({ url: 'https://mooted.app' });
      }
    });

    it('can create a background tab without changing the active tab', () => {
      const welcomeId = renderer.createTab('napture://welcome', true);
      window.naptureAPI.switchTab.mockClear();

      const backgroundId = renderer.createTab('https://background.example', false);

      expect(window.activeTabId).toBe(welcomeId);
      expect(window.tabs.map((tab) => tab.id)).toEqual([welcomeId, backgroundId]);
      expect(window.naptureAPI.switchTab).not.toHaveBeenCalled();
    });

    it('uses a supplied custom tab id', () => {
      const id = renderer.createTab('https://custom.example', false, 'tab-custom-1');

      expect(id).toBe('tab-custom-1');
      expect(window.naptureAPI.createTab).toHaveBeenCalledWith('tab-custom-1', 'https://custom.example');
    });

    it('reuses an already open tab instead of duplicating it', () => {
      const firstId = renderer.createTab('https://duplicate.example', true);
      renderer.createTab('napture://welcome', true);
      window.naptureAPI.createTab.mockClear();

      const result = renderer.createTab('https://duplicate.example', true);

      expect(result).toBe(firstId);
      expect(window.tabs).toHaveLength(2);
      expect(window.activeTabId).toBe(firstId);
      expect(window.naptureAPI.createTab).not.toHaveBeenCalled();
    });

    it('allows duplicate URLs when switchToExistingTab is disabled', () => {
      setRendererSetting('switchToExistingTab', false);
      const firstId = renderer.createTab('https://duplicate.example', true);
      renderer.createTab('napture://welcome', true);

      const secondId = renderer.createTab('https://duplicate.example', true);

      expect(secondId).not.toBe(firstId);
      expect(window.tabs).toHaveLength(3);
      expect(window.activeTabId).toBe(secondId);
    });
  });

  describe('switchTab', () => {
    it('activates the tab, updates the address bar and notifies the main process', () => {
      const firstId = renderer.createTab('https://one.example', true);
      const secondId = renderer.createTab('https://two.example', true);

      renderer.switchTab(firstId);

      expect(window.activeTabId).toBe(firstId);
      expect(addressInput.value).toBe('https://one.example');
      expect(document.querySelector('#address-display .url-domain').textContent).toBe('one.example/');
      expect(securityBadge.title).toBe('Connection is secure (HTTPS)');
      expect(window.naptureAPI.switchTab).toHaveBeenLastCalledWith({
        tabId: firstId,
        url: 'https://one.example'
      });

      renderer.switchTab(secondId);
      expect(window.activeTabId).toBe(secondId);
      expect(window.naptureAPI.switchTab).toHaveBeenLastCalledWith({
        tabId: secondId,
        url: 'https://two.example'
      });
    });

    it('drives the back and forward buttons from the active tab history flags', () => {
      const backOnlyId = renderer.createTab('https://back.example', true);
      const forwardOnlyId = renderer.createTab('https://forward.example', true);
      const backOnly = window.tabs.find((tab) => tab.id === backOnlyId);
      const forwardOnly = window.tabs.find((tab) => tab.id === forwardOnlyId);
      backOnly.canGoBack = true;
      backOnly.canGoForward = false;
      forwardOnly.canGoBack = false;
      forwardOnly.canGoForward = true;

      renderer.switchTab(backOnlyId);
      expect(backBtn.disabled).toBe(false);
      expect(forwardBtn.disabled).toBe(true);

      renderer.switchTab(forwardOnlyId);
      expect(backBtn.disabled).toBe(true);
      expect(forwardBtn.disabled).toBe(false);
    });

    it('marks the active tab in the tab strip', () => {
      const firstId = renderer.createTab('https://one.example', true);
      renderer.createTab('https://two.example', true);

      renderer.switchTab(firstId);

      const active = tabsContainer.querySelector('.tab.active');
      expect(active).not.toBeNull();
      expect(active.dataset.tabId).toBe(firstId);
      expect(tabsContainer.querySelectorAll('.tab')).toHaveLength(2);
    });

    it('only scrolls the tab strip when the sidebar actually overflows', () => {
      const scroller = document.querySelector('.sidebar-top');
      const firstId = renderer.createTab('https://one.example', true);
      const secondId = renderer.createTab('https://two.example', true);
      const scrollSpy = jest.fn();
      const original = Object.getOwnPropertyDescriptor(window.Element.prototype, 'scrollIntoView');
      Object.defineProperty(window.Element.prototype, 'scrollIntoView', {
        configurable: true,
        writable: true,
        value: scrollSpy
      });
      const setGeometry = (scrollHeight, clientHeight) => {
        Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: scrollHeight });
        Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: clientHeight });
        Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 200 });
        Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 200 });
      };

      try {
        setGeometry(400, 800);
        renderer.switchTab(firstId);
        expect(scrollSpy).not.toHaveBeenCalled();

        setGeometry(1600, 800);
        renderer.switchTab(secondId);
        expect(scrollSpy).toHaveBeenCalledTimes(1);
      } finally {
        if (original) Object.defineProperty(window.Element.prototype, 'scrollIntoView', original);
        else delete window.Element.prototype.scrollIntoView;
      }
    });

    it('scrolls the tab list itself when the tabs overflow but the sidebar fits', () => {
      const scroller = document.querySelector('.sidebar-top');
      const firstId = renderer.createTab('https://one.example', true);
      const latestId = renderer.createTab('https://two.example', true);
      const scrollSpy = jest.fn();
      const original = Object.getOwnPropertyDescriptor(window.Element.prototype, 'scrollIntoView');
      Object.defineProperty(window.Element.prototype, 'scrollIntoView', {
        configurable: true,
        writable: true,
        value: scrollSpy
      });
      const setGeometry = (el, scrollHeight, clientHeight) => {
        Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight });
        Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight });
        Object.defineProperty(el, 'scrollWidth', { configurable: true, value: 200 });
        Object.defineProperty(el, 'clientWidth', { configurable: true, value: 200 });
      };

      try {
        renderer.switchTab(firstId);
        // The whole sidebar fits; only the tab strip is taller than its slot.
        setGeometry(scroller, 800, 800);
        setGeometry(tabsContainer, 1200, 400);

        renderer.switchTab(latestId);
        expect(scrollSpy).toHaveBeenCalled();
      } finally {
        delete scroller.scrollHeight;
        delete scroller.clientHeight;
        delete scroller.scrollWidth;
        delete scroller.clientWidth;
        delete tabsContainer.scrollHeight;
        delete tabsContainer.clientHeight;
        delete tabsContainer.scrollWidth;
        delete tabsContainer.clientWidth;
        if (original) Object.defineProperty(window.Element.prototype, 'scrollIntoView', original);
        else delete window.Element.prototype.scrollIntoView;
      }
    });

    it('shows the welcome chrome when switching to the welcome tab', () => {
      const welcomeId = renderer.createTab('napture://welcome', true);
      renderer.createTab('https://example.com', true);

      renderer.switchTab(welcomeId);

      expect(headerBar.classList.contains('is-welcome-tab')).toBe(true);
      expect(document.body.classList.contains('is-welcome-tab')).toBe(true);
      expect(securityBadge.title).toBe('Napture System Page');
      expect(addressInput.value).toBe('napture://welcome');
      expect(backBtn.disabled).toBe(true);
      expect(forwardBtn.disabled).toBe(true);
    });

    it('leaves welcome mode again when switching back to a website', () => {
      renderer.createTab('napture://welcome', true);
      const websiteId = renderer.createTab('https://example.com', true);

      renderer.switchTab(websiteId);

      expect(headerBar.classList.contains('is-welcome-tab')).toBe(false);
      expect(document.body.classList.contains('is-welcome-tab')).toBe(false);
      expect(securityBadge.title).toBe('Connection is secure (HTTPS)');
    });
  });

  describe('sleep indicators', () => {
    it('shows a sleep indicator for deferred restored tabs until they are activated', () => {
      const firstId = renderer.createTab('https://awake.example', true);
      const sleepingId = renderer.createTab('https://sleep.example', false, 'tab-sleep-restored', false, true);

      // Deferred tabs skip the render at creation; the next switch reconciles
      // the strip and paints every restored tab.
      renderer.switchTab(firstId);

      const tabEl = tabsContainer.querySelector(`.tab[data-tab-id="${sleepingId}"]`);
      expect(tabEl).not.toBeNull();
      expect(tabEl.classList.contains('is-sleeping')).toBe(true);
      expect(tabEl.querySelector('.tab-sleep-icon')).not.toBeNull();
      expect(tabEl.title).toBe('Sleeping tab (click to wake)');
      expect(tabEl.getAttribute('aria-label')).toContain('(sleeping)');

      renderer.switchTab(sleepingId);

      expect(tabEl.classList.contains('is-sleeping')).toBe(false);
      expect(tabEl.querySelector('.tab-sleep-icon')).toBeNull();
      expect(tabEl.title).toBe('');
      expect(tabEl.getAttribute('aria-label')).not.toContain('(sleeping)');
    });

    it('marks a running background tab asleep from main-process IPC and clears it on activation', () => {
      const activeId = renderer.createTab('https://active.example', true);
      const sleepingId = renderer.createTab('https://background.example', false);

      renderer.switchTab(activeId);
      const tabEl = tabsContainer.querySelector(`.tab[data-tab-id="${sleepingId}"]`);
      expect(tabEl.classList.contains('is-sleeping')).toBe(false);

      sendTabSlept({ tabId: sleepingId, url: 'https://background.example', title: 'Background Page' });

      expect(window.tabs.find((tab) => tab.id === sleepingId).isSleeping).toBe(true);
      expect(tabEl.classList.contains('is-sleeping')).toBe(true);
      expect(tabEl.querySelector('.tab-sleep-icon')).not.toBeNull();
      expect(tabEl.querySelector('.tab-title').textContent).toBe('Background Page');

      renderer.switchTab(sleepingId);
      expect(tabEl.classList.contains('is-sleeping')).toBe(false);
      expect(tabEl.querySelector('.tab-sleep-icon')).toBeNull();

      // A late notification for the now-active tab must not re-mark it.
      sendTabSlept({ tabId: sleepingId, url: 'https://background.example', title: 'Background Page' });
      expect(tabEl.classList.contains('is-sleeping')).toBe(false);
    });
  });

  // Switching tabs must only change which row is active. Rebuilding the tab
  // strip or the pinned grid re-created their favicon <img> nodes and made the
  // whole chrome flash on every switch (issue #129).
  describe('switching tabs without redrawing the chrome (issue #129)', () => {
    it('keeps the strip and pinned grid nodes when switching to a pinned tab', () => {
      renderer.addPinnedSite('GitHub', 'https://github.com', 'https://github.com/favicon.ico');
      const pinned = window.tabs.find((tab) => tab.url === 'https://github.com');
      const otherId = renderer.createTab('https://other.example', true);

      // Loaded favicons are what rendered the flashing <img> nodes.
      pinned.favicon = 'https://github.com/favicon.ico';
      pinned.isLoading = false;
      const other = window.tabs.find((tab) => tab.id === otherId);
      other.favicon = 'https://other.example/favicon.ico';
      other.isLoading = false;
      renderer.renderTabs();
      renderer.renderPinnedSites();

      const otherTabEl = tabsContainer.querySelector(`.tab[data-tab-id="${otherId}"]`);
      const otherIcon = otherTabEl.querySelector('img');
      const grid = document.getElementById('shortcuts-grid');
      const pinBtn = grid.querySelector('.shortcut-btn');
      const pinIcon = pinBtn.querySelector('img');

      try {
        renderer.switchTab(pinned.id);

        expect(window.activeTabId).toBe(pinned.id);
        expect(tabsContainer.querySelector(`.tab[data-tab-id="${otherId}"]`)).toBe(otherTabEl);
        expect(otherTabEl.querySelector('img')).toBe(otherIcon);
        expect(grid.querySelector('.shortcut-btn')).toBe(pinBtn);
        expect(pinBtn.querySelector('img')).toBe(pinIcon);
        expect(pinBtn.classList.contains('active')).toBe(true);
      } finally {
        renderer.unpinPinnedSite({ url: 'https://github.com' });
      }
    });

    it('keeps the favicon of the activated tab when switching between tabs', () => {
      const firstId = renderer.createTab('https://one.example', true);
      const secondId = renderer.createTab('https://two.example', true);
      const first = window.tabs.find((tab) => tab.id === firstId);
      const second = window.tabs.find((tab) => tab.id === secondId);
      first.favicon = 'https://one.example/favicon.ico';
      first.isLoading = false;
      second.favicon = 'https://two.example/favicon.ico';
      second.isLoading = false;
      renderer.renderTabs();

      const firstTabEl = tabsContainer.querySelector(`.tab[data-tab-id="${firstId}"]`);
      const firstIcon = firstTabEl.querySelector('img');
      renderer.switchTab(firstId);
      expect(firstTabEl.querySelector('img')).toBe(firstIcon);

      const secondTabEl = tabsContainer.querySelector(`.tab[data-tab-id="${secondId}"]`);
      const secondIcon = secondTabEl.querySelector('img');
      renderer.switchTab(secondId);
      expect(secondTabEl.querySelector('img')).toBe(secondIcon);
    });

    it('keeps the strip when switching to the new tab page', () => {
      const pageId = renderer.createTab('https://page.example', true);
      const page = window.tabs.find((tab) => tab.id === pageId);
      page.favicon = 'https://page.example/favicon.ico';
      page.isLoading = false;
      const welcomeId = renderer.createTab('napture://welcome', true);
      renderer.switchTab(pageId);

      const pageTabEl = tabsContainer.querySelector(`.tab[data-tab-id="${pageId}"]`);
      const pageIcon = pageTabEl.querySelector('img');

      renderer.switchTab(welcomeId);

      expect(tabsContainer.querySelector(`.tab[data-tab-id="${pageId}"]`)).toBe(pageTabEl);
      expect(pageTabEl.querySelector('img')).toBe(pageIcon);
      expect(tabsContainer.querySelector('.tab.active')).toBeNull();
    });

    it('does not reload the artwork or rebuild its controls on every switch', async () => {
      const artwork = 'https://media.example/cover.png';
      const info = { tabId: 'tab-music', playing: true, artwork, hasVideo: false, volume: 0.5, muted: false };
      const firstId = renderer.createTab('https://one.example', true);
      const secondId = renderer.createTab('https://two.example', true);
      window.naptureAPI.getActiveMediaInfo = () => Promise.resolve(info);

      const artworkImg = document.getElementById('media-artwork-img');
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLImageElement.prototype, 'src');
      let artworkRequests = 0;
      Object.defineProperty(artworkImg, 'src', {
        configurable: true,
        get() { return descriptor.get.call(artworkImg); },
        set(value) {
          if (value === artwork) artworkRequests += 1;
          descriptor.set.call(artworkImg, value);
        }
      });

      try {
        renderer.switchTab(firstId);
        await Promise.resolve();
        await Promise.resolve();
        const playIcon = document.getElementById('media-icon-play');
        const playPath = playIcon.querySelector('path');

        renderer.switchTab(secondId);
        await Promise.resolve();
        await Promise.resolve();

        expect(artworkRequests).toBe(1);
        expect(playIcon.querySelector('path')).toBe(playPath);
      } finally {
        delete artworkImg.src;
      }
    });

    it('keeps the fallback page icon when switching to a pinned tab', () => {
      renderer.addPinnedSite('GitHub', 'https://github.com', null);
      const pinned = window.tabs.find((tab) => tab.url === 'https://github.com');
      const pageId = renderer.createTab('https://noicon.example', true);
      const page = window.tabs.find((tab) => tab.id === pageId);
      page.favicon = null;
      page.isLoading = false;
      renderer.renderTabs();

      const pageTabEl = tabsContainer.querySelector(`.tab[data-tab-id="${pageId}"]`);
      const pageIcon = pageTabEl.querySelector('.tab-favicon');
      const fallbackSvg = pageIcon.querySelector('svg');
      expect(fallbackSvg).not.toBeNull();

      try {
        renderer.switchTab(pinned.id);
        // Main re-sends tab-navigated on every switch.
        sendTabNavigated({ tabId: pinned.id, url: 'https://github.com', title: 'GitHub' });
        renderer.renderTabs();

        expect(tabsContainer.querySelector(`.tab[data-tab-id="${pageId}"]`)).toBe(pageTabEl);
        expect(pageTabEl.querySelector('.tab-favicon')).toBe(pageIcon);
        expect(pageIcon.querySelector('svg')).toBe(fallbackSvg);
      } finally {
        renderer.unpinPinnedSite({ url: 'https://github.com' });
      }
    });

    it('keeps the fallback icon when another tab loads a favicon', () => {
      const plainId = renderer.createTab('https://plain.example', true);
      const iconId = renderer.createTab('https://icon.example', true);
      const plain = window.tabs.find((tab) => tab.id === plainId);
      const withIcon = window.tabs.find((tab) => tab.id === iconId);
      plain.favicon = null;
      plain.isLoading = false;
      withIcon.favicon = 'https://icon.example/favicon.ico';
      withIcon.isLoading = false;
      renderer.renderTabs();

      const plainIcon = tabsContainer.querySelector(`.tab[data-tab-id="${plainId}"] .tab-favicon`);
      const fallbackSvg = plainIcon.querySelector('svg');
      const iconEl = tabsContainer.querySelector(`.tab[data-tab-id="${iconId}"] .tab-favicon`);

      sendTabFaviconUpdated({ tabId: iconId, favicon: 'https://icon.example/other.ico' });

      expect(tabsContainer.querySelector(`.tab[data-tab-id="${plainId}"] .tab-favicon`)).toBe(plainIcon);
      expect(plainIcon.querySelector('svg')).toBe(fallbackSvg);
      expect(iconEl.querySelector('img').getAttribute('src')).toBe('https://icon.example/other.ico');
    });

    it('updates only the pinned shortcut whose favicon changed', () => {
      try {
        renderer.addPinnedSite('No Icon', 'https://noicon.example', null);
        renderer.addPinnedSite('Other', 'https://other.example', 'https://other.example/favicon.ico');
        renderer.renderPinnedSites();
        const otherTab = window.tabs.find((tab) => tab.url === 'https://other.example');
        const noIconBtn = document.querySelector('#shortcuts-grid .shortcut-btn[data-index="0"]');
        const noIconImg = noIconBtn.querySelector('.shortcut-icon img');
        const otherBtn = document.querySelector('#shortcuts-grid .shortcut-btn[data-index="1"]');

        sendTabFaviconUpdated({ tabId: otherTab.id, favicon: 'https://other.example/new.ico' });

        expect(document.querySelector('#shortcuts-grid .shortcut-btn[data-index="0"]')).toBe(noIconBtn);
        expect(noIconBtn.querySelector('.shortcut-icon img')).toBe(noIconImg);
        expect(otherBtn.querySelector('.shortcut-icon img').getAttribute('src')).toBe('https://other.example/new.ico');
      } finally {
        renderer.unpinPinnedSite({ url: 'https://other.example' });
        renderer.unpinPinnedSite({ url: 'https://noicon.example' });
      }
    });
  });

  describe('horizontal tab strip scrolling', () => {
    function mockStripOverflow(scrollWidth, clientWidth) {
      Object.defineProperty(tabsContainer, 'scrollWidth', { configurable: true, value: scrollWidth });
      Object.defineProperty(tabsContainer, 'clientWidth', { configurable: true, value: clientWidth });
      let scrollLeft = 0;
      Object.defineProperty(tabsContainer, 'scrollLeft', {
        configurable: true,
        get: () => scrollLeft,
        set: (value) => { scrollLeft = value; }
      });
      return () => scrollLeft;
    }

    function restoreStrip() {
      delete tabsContainer.scrollWidth;
      delete tabsContainer.clientWidth;
      delete tabsContainer.scrollLeft;
      document.getElementById('sidebar').classList.remove('chrome-panel--horizontal');
    }

    it('scrolls an overflowing top strip horizontally with the mouse wheel', () => {
      document.getElementById('sidebar').classList.add('chrome-panel--horizontal');
      const readScrollLeft = mockStripOverflow(1200, 400);

      try {
        const wheel = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
        tabsContainer.dispatchEvent(wheel);

        expect(readScrollLeft()).toBe(120);
        expect(wheel.defaultPrevented).toBe(true);
      } finally {
        restoreStrip();
      }
    });

    it('keeps the scroll position when the tab list is rebuilt', () => {
      document.getElementById('sidebar').classList.add('chrome-panel--horizontal');
      const readScrollLeft = mockStripOverflow(1200, 400);

      try {
        tabsContainer.scrollLeft = 240;
        renderer.renderTabs();

        expect(readScrollLeft()).toBe(240);
      } finally {
        restoreStrip();
      }
    });

    it('leaves the wheel alone when every tab fits', () => {
      document.getElementById('sidebar').classList.add('chrome-panel--horizontal');
      const readScrollLeft = mockStripOverflow(400, 400);

      try {
        const wheel = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
        tabsContainer.dispatchEvent(wheel);

        expect(readScrollLeft()).toBe(0);
        expect(wheel.defaultPrevented).toBe(false);
      } finally {
        restoreStrip();
      }
    });
  });

  describe('updateNavButtons', () => {
    it('enables and disables both navigation buttons independently', () => {
      renderer.updateNavButtons(true, false);
      expect(backBtn.disabled).toBe(false);
      expect(forwardBtn.disabled).toBe(true);

      renderer.updateNavButtons(false, true);
      expect(backBtn.disabled).toBe(true);
      expect(forwardBtn.disabled).toBe(false);

      renderer.updateNavButtons(false, false);
      expect(backBtn.disabled).toBe(true);
      expect(forwardBtn.disabled).toBe(true);

      renderer.updateNavButtons(true, true);
      expect(backBtn.disabled).toBe(false);
      expect(forwardBtn.disabled).toBe(false);
    });
  });
});

describe('Renderer HTML escaping', () => {
  it('escapes attribute-breaking characters as well as markup', () => {
    expect(renderer.escapeHtml(`<b>a & "b" 'c'</b>`)).toBe(
      '&lt;b&gt;a &amp; &quot;b&quot; &#039;c&#039;&lt;/b&gt;'
    );
  });

  it('handles missing and non-string values', () => {
    expect(renderer.escapeHtml(null)).toBe('');
    expect(renderer.escapeHtml(undefined)).toBe('');
    expect(renderer.escapeHtml(42)).toBe('42');
  });
});
