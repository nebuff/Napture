/**
 * @jest-environment jsdom
 */
// Renderer UI tests: the omnibar downloads/history overlay runs against a real
// jsdom document and a mocked window.naptureAPI bridge.

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let api;
let container;
let onDownloadUpdated;

beforeAll(() => {
  window.requestAnimationFrame = (cb) => { cb(0); return 0; };
  api = {
    omnibarPopupAction: jest.fn(),
    setOmnibarPopupHeight: jest.fn(),
    getRecentDownloads: jest.fn().mockResolvedValue([]),
    getHistory: jest.fn().mockResolvedValue([]),
    hideOmnibarPopup: jest.fn(),
    startDragDownload: jest.fn(),
    onDownloadUpdated: jest.fn()
  };
  window.naptureAPI = api;
  require('../../napture/renderer/omnibar-popup.js');
  onDownloadUpdated = api.onDownloadUpdated.mock.calls[0][0];
});

beforeEach(() => {
  jest.clearAllMocks();
  api.getRecentDownloads.mockResolvedValue([]);
  api.getHistory.mockResolvedValue([]);
  document.body.className = '';
  document.body.innerHTML = '<div id="popup-container"></div>';
  container = document.getElementById('popup-container');
  window.hidePopup();
});

describe('Omnibar popup overlay UI', () => {
  describe('content rendering', () => {
    it('injects markup, applies the theme and reports the clamped height', () => {
      window.updateContent('<button class="nb-menu__item">One</button>', true);

      expect(document.body.className).toBe('light-theme');
      expect(document.documentElement.getAttribute('data-nb-theme')).toBe('light');
      expect(container.innerHTML).toContain('One');
      // The design system owns the menu skin; the overlay must not inline colors.
      expect(container.style.background).toBe('');
      expect(container.style.borderColor).toBe('');
      // jsdom has no layout, so this exercises the 60px minimum clamp.
      expect(api.setOmnibarPopupHeight).toHaveBeenCalledWith(60);
    });

    it('caps the reported height at 460px', () => {
      Object.defineProperty(container, 'scrollHeight', { value: 900, configurable: true });

      window.updateContent('<div>tall</div>', false);

      expect(document.body.className).toBe('dark-theme');
      expect(api.setOmnibarPopupHeight).toHaveBeenCalledWith(460);
    });

    it('clears the overlay on hidePopup', () => {
      window.updateContent('<span>visible</span>', false);
      expect(container.innerHTML).toContain('visible');

      window.hidePopup();

      expect(container.innerHTML).toBe('');
    });
  });

  describe('active widgets overlay', () => {
    it('patches an open menu in place so media controls do not replay the card animation', () => {
      const before = '<div class="activity-cards-container" id="activity-cards-container">' +
        '<div class="activity-card media-card" id="media-card">' +
          '<button class="media-btn" id="media-btn-play"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></button>' +
          '<img id="media-artwork-img" src="old.png"/>' +
        '</div>' +
      '</div>';
      window.updateContent(before, false, null, 'active-widgets');
      const card = container.querySelector('#media-card');
      const playPath = container.querySelector('#media-btn-play path');
      const artwork = container.querySelector('#media-artwork-img');
      expect(container.className).toBe('active-widgets-overlay animate');
      api.setOmnibarPopupHeight.mockClear();

      const after = '<div class="activity-cards-container" id="activity-cards-container">' +
        '<div class="activity-card media-card" id="media-card">' +
          '<button class="media-btn" id="media-btn-play"><svg viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg></button>' +
          '<img id="media-artwork-img" src="new.png"/>' +
        '</div>' +
      '</div>';
      window.refreshActiveWidgetsContent(after, false, null);

      // The card, button and artwork nodes stay alive, so the open animation
      // does not replay and the control under the pointer is not replaced.
      expect(container.querySelector('#media-card')).toBe(card);
      expect(container.querySelector('#media-btn-play path')).toBe(playPath);
      expect(container.querySelector('#media-artwork-img')).toBe(artwork);
      expect(playPath.getAttribute('d')).toBe('M6 19h4V5H6v14zm8-14v14h4V5h-4z');
      expect(artwork.getAttribute('src')).toBe('new.png');
      expect(container.className).toBe('active-widgets-overlay animate');
      // The height did not change, so the view is not resized again.
      expect(api.setOmnibarPopupHeight).not.toHaveBeenCalled();
    });
  });

  describe('downloads view', () => {
    const downloads = [
      { id: 'd1', path: '/tmp/report.pdf', name: 'report.pdf', completed: true, sizeStr: '2.1 MB' },
      { id: 'd2', name: 'movie.mp4', completed: false, progress: 42 },
      { id: 'd3', name: 'cancelled.zip', cancelled: true },
      { id: 'd4', name: 'linux.iso', completed: false, timeStr: '3 min left' },
      { id: 'd5', name: 'five.bin' },
      { id: 'd6', name: 'six.bin' }
    ];

    it('renders at most five recent downloads with their status text', async () => {
      api.getRecentDownloads.mockResolvedValue(downloads);

      window.showPopup('downloads', false);
      await flush();

      expect(document.body.className).toBe('dark-theme');
      expect(container.querySelectorAll('#omnibar-downloads-list .nb-menu__item')).toHaveLength(5);
      expect(container.textContent).toContain('report.pdf');
      expect(container.textContent).toContain('2.1 MB');
      expect(container.textContent).toContain('42%');
      expect(container.textContent).toContain('Cancelled');
      expect(container.textContent).toContain('3 min left');
      expect(container.textContent).not.toContain('six.bin');
      expect(container.querySelectorAll('.downloads-menu-row__progress')).toHaveLength(1);
      expect(container.querySelector('.downloads-menu-row__progress').getAttribute('aria-valuenow')).toBe('42');
    });

    it('offers pause and cancel on a running row and show-in-folder on a finished one', async () => {
      api.getRecentDownloads.mockResolvedValue(downloads);

      window.showPopup('downloads', false);
      await flush();

      const rows = container.querySelectorAll('.downloads-menu-row');
      const running = rows[1];
      expect(running.querySelector('[data-action="pause-download"]')).not.toBeNull();
      expect(running.querySelector('[data-action="cancel-download"]')).not.toBeNull();
      // A running transfer must not open from its row; only the buttons act.
      expect(running.getAttribute('data-action')).toBeNull();

      running.querySelector('[data-action="pause-download"]').click();
      expect(api.omnibarPopupAction).toHaveBeenCalledWith('pause-download', {
        id: 'd2',
        path: '',
        name: 'movie.mp4'
      });

      const done = rows[0];
      expect(done.getAttribute('data-action')).toBe('open-download');
      expect(done.querySelector('[data-action="show-in-folder"]')).not.toBeNull();
    });

    it('swaps pause for resume on a paused download', async () => {
      api.getRecentDownloads.mockResolvedValue([
        { id: 'p1', name: 'paused.iso', completed: false, paused: true, progress: 20 }
      ]);

      window.showPopup('downloads', false);
      await flush();

      expect(container.querySelector('[data-action="resume-download"]')).not.toBeNull();
      expect(container.querySelector('[data-action="pause-download"]')).toBeNull();
    });

    it('starts a native drag for a finished row and holds repaints until the drag ends', async () => {
      api.getRecentDownloads.mockResolvedValue(downloads);

      window.showPopup('downloads', false);
      await flush();

      const row = container.querySelector('.downloads-menu-row[draggable="true"]');
      expect(row).not.toBeNull();
      row.dispatchEvent(new Event('dragstart', { bubbles: true }));

      expect(api.startDragDownload).toHaveBeenCalledWith({
        id: 'd1',
        path: '/tmp/report.pdf',
        name: 'report.pdf'
      });

      // A repaint would remove the row the drag started from and cancel it, so
      // the update is held back while the OS drag is live.
      const metaBefore = row.querySelector('.downloads-menu-row__meta-text').textContent;
      api.getRecentDownloads.mockResolvedValue([
        { ...downloads[0], completed: false, progress: 80 }
      ]);
      onDownloadUpdated();
      await flush();
      expect(container.querySelector('.downloads-menu-row')).toBe(row);
      expect(row.querySelector('.downloads-menu-row__meta-text').textContent).toBe(metaBefore);

      // Once the drag ends the next update repaints the list again.
      window.dispatchEvent(new Event('dragend'));
      onDownloadUpdated();
      await flush();
      expect(container.querySelector('.downloads-menu-row')).not.toBe(row);
      expect(container.textContent).toContain('80%');
    });

    it('patches live progress into the same rows instead of rebuilding them', async () => {
      api.getRecentDownloads.mockResolvedValue([
        { id: 'd1', name: 'movie.mp4', completed: false, progress: 10, receivedStr: '1 MB', sizeStr: '10 MB' }
      ]);

      window.showPopup('downloads', false);
      await flush();
      const row = container.querySelector('.downloads-menu-row');

      api.getRecentDownloads.mockResolvedValue([
        { id: 'd1', name: 'movie.mp4', completed: false, progress: 55, receivedStr: '5.5 MB', sizeStr: '10 MB' }
      ]);
      onDownloadUpdated();
      await flush();

      // Same element, updated in place: the row under the pointer survives.
      expect(container.querySelector('.downloads-menu-row')).toBe(row);
      expect(row.querySelector('.nb-progress__bar').style.width).toBe('55%');
      expect(row.querySelector('.downloads-menu-row__progress').getAttribute('aria-valuenow')).toBe('55');
      expect(row.querySelector('.downloads-menu-row__meta-text').textContent).toContain('5.5 MB');
    });

    it('opens a download item through the popup action bridge', async () => {
      api.getRecentDownloads.mockResolvedValue(downloads);

      window.showPopup('downloads', false);
      await flush();
      container.querySelector('#omnibar-downloads-list .nb-menu__item').click();

      expect(api.omnibarPopupAction).toHaveBeenCalledWith('open-download', {
        id: 'd1',
        path: '/tmp/report.pdf',
        name: 'report.pdf'
      });
    });

    it('offers a "show all downloads" shortcut', async () => {
      window.showPopup('downloads', false);
      await flush();

      document.getElementById('omnibar-downloads-show-all').click();

      expect(api.omnibarPopupAction).toHaveBeenCalledWith('open-url', {
        url: 'napture://downloads',
        newTab: true
      });
    });

    it('shows an empty state when there are no downloads', async () => {
      window.showPopup('downloads', false);
      await flush();

      expect(container.textContent).toContain('No recent downloads');
    });

    it('refreshes while the downloads view is open and ignores updates once hidden', async () => {
      expect(typeof onDownloadUpdated).toBe('function');
      window.showPopup('downloads', false);
      await flush();
      expect(api.getRecentDownloads).toHaveBeenCalledTimes(1);

      onDownloadUpdated();
      await flush();
      expect(api.getRecentDownloads).toHaveBeenCalledTimes(2);

      window.hidePopup();
      api.getRecentDownloads.mockClear();
      onDownloadUpdated();
      await flush();
      expect(api.getRecentDownloads).not.toHaveBeenCalled();
    });
  });

  describe('history view', () => {
    const history = [
      { title: 'Hacker News', url: 'https://news.ycombinator.com', timestamp: Date.now() },
      { title: 'GitHub', url: 'https://github.com' },
      { title: 'Wikipedia', url: 'https://wikipedia.org' },
      { title: 'MDN', url: 'https://developer.mozilla.org' },
      { title: 'Example', url: 'https://example.com' },
      { title: 'Extra', url: 'https://extra.example' }
    ];

    it('renders five recent history entries and opens one in the active tab', async () => {
      api.getHistory.mockResolvedValue(history);

      window.showPopup('history', true);
      await flush();

      expect(document.body.className).toBe('light-theme');
      expect(container.querySelectorAll('#omnibar-history-list .nb-menu__item')).toHaveLength(5);
      expect(container.textContent).not.toContain('Extra');

      container.querySelector('#omnibar-history-list .nb-menu__item').click();

      expect(api.omnibarPopupAction).toHaveBeenCalledWith('open-url', {
        url: 'https://news.ycombinator.com',
        newTab: false
      });
    });

    it('wires the "show all" and "clear" actions', async () => {
      window.showPopup('history', false);
      await flush();

      document.getElementById('omnibar-history-show-all').click();
      expect(api.omnibarPopupAction).toHaveBeenCalledWith('open-url', {
        url: 'napture://history',
        newTab: true
      });

      document.getElementById('omnibar-history-clear').click();
      expect(api.omnibarPopupAction).toHaveBeenCalledWith('clear-history');
    });

    it('escapes page titles instead of injecting them as HTML', async () => {
      api.getHistory.mockResolvedValue([
        { title: '<img src=x onerror="window.__xss=1">', url: 'https://evil.example' }
      ]);

      window.showPopup('history', false);
      await flush();

      // The favicon is the only <img> the renderer adds; the title itself must
      // never become markup, so no injected src=x element may exist.
      const images = container.querySelectorAll('img');
      expect(images).toHaveLength(1);
      expect(images[0].getAttribute('src')).toContain('google.com/s2/favicons');
      expect(container.textContent).toContain('<img src=x');
      expect(window.__xss).toBeUndefined();
    });

    it('shows an empty state when there is no history', async () => {
      window.showPopup('history', false);
      await flush();

      expect(container.textContent).toContain('No recent history');
    });
  });

  describe('event bridge', () => {
    it('dispatches data-action buttons with decoded JSON payloads', () => {
      const payload = encodeURIComponent(JSON.stringify({ url: 'https://payload.example' }));
      container.innerHTML = `<button data-action="open-url" data-payload="${payload}">Go</button>`;

      container.querySelector('button').click();

      expect(api.omnibarPopupAction).toHaveBeenCalledWith('open-url', {
        url: 'https://payload.example'
      });
    });

    it('logs malformed payloads and dispatches the action with null data', () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      container.innerHTML = '<button data-action="open-url" data-payload="%E0%A4%A">Bad</button>';

      container.querySelector('button').click();

      expect(errorSpy).toHaveBeenCalledWith('Failed to parse item payload', expect.anything());
      expect(api.omnibarPopupAction).toHaveBeenCalledWith('open-url', null);
      errorSpy.mockRestore();
    });

    it('closes the overlay on Escape', () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

      expect(api.hideOmnibarPopup).toHaveBeenCalled();
    });
  });
});
