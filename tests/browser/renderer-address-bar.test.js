/**
 * @jest-environment jsdom
 */
const { loadRendererFixture, setRendererSetting } = require('./helpers/renderer-fixture');

let renderer;
let addressInput;
let addressDisplay;

beforeAll(() => {
  jest.useFakeTimers();
  renderer = loadRendererFixture();
  addressInput = document.getElementById('address-input');
  addressDisplay = document.getElementById('address-display');
});

afterAll(() => {
  jest.useRealTimers();
});

beforeEach(() => {
  addressInput.classList.remove('hidden');
  addressInput.value = '';
  addressInput.blur();
  addressDisplay.innerHTML = '';
});

describe('Renderer address display', () => {
  describe('formatUrlDisplay', () => {
    it('splits an https URL into a host and the last path segment', () => {
      expect(renderer.formatUrlDisplay('https://example.com/docs/getting-started?ref=nav#top', 'Docs')).toEqual({
        domain: 'example.com/',
        name: 'getting-started'
      });
    });

    it('uses the query value when there is no path', () => {
      expect(renderer.formatUrlDisplay('https://duckduckgo.com/?q=kittens', 'DuckDuckGo')).toEqual({
        domain: 'duckduckgo.com/',
        name: 'kittens'
      });
    });

    it('falls back to the page title, then the hostname', () => {
      expect(renderer.formatUrlDisplay('https://example.com/', 'Example Domain').name).toBe('Example Domain');
      expect(renderer.formatUrlDisplay('https://example.com/', 'example.com').name).toBe('example.com');
    });

    it('treats internal pages as internal addresses', () => {
      expect(renderer.formatUrlDisplay('napture://welcome', '')).toEqual({
        domain: 'napture://',
        name: 'welcome'
      });
      expect(renderer.formatUrlDisplay('napture://settings', 'Settings')).toEqual({
        domain: 'napture://',
        name: 'settings'
      });
      expect(renderer.formatUrlDisplay('about:blank', '')).toEqual({
        domain: '',
        name: 'about:blank'
      });
    });

    it('decodes file names and percent-encoded path segments', () => {
      expect(renderer.formatUrlDisplay('file:///tmp/My%20Notes.txt', '')).toEqual({
        domain: 'file://',
        name: 'My Notes.txt'
      });
      expect(renderer.formatUrlDisplay('https://example.com/caf%C3%A9', 'Café')).toEqual({
        domain: 'example.com/',
        name: 'café'
      });
    });

    it('accepts a bare host without a scheme', () => {
      expect(renderer.formatUrlDisplay('example.com/path', '')).toEqual({
        domain: 'example.com/',
        name: 'path'
      });
    });

    it('honours the showFullUrl setting', () => {
      setRendererSetting('showFullUrl', true);
      try {
        expect(renderer.formatUrlDisplay('https://example.com/docs', 'Docs')).toEqual({
          domain: 'https://example.com/docs',
          name: ''
        });
      } finally {
        setRendererSetting('showFullUrl', false);
      }
    });
  });

  describe('updateAddressBarDisplay', () => {
    it('fills the input and renders escaped domain and page name spans', () => {
      renderer.updateAddressBarDisplay('https://example.com/a<b>', 'A <b> title');

      expect(addressInput.value).toBe('https://example.com/a<b>');
      expect(addressDisplay.querySelector('.url-domain').textContent).toBe('example.com/');
      expect(addressDisplay.querySelector('.url-name').textContent).toBe('a<b>');
      expect(addressDisplay.querySelector('b')).toBeNull();
    });

    it('shows the welcome address for the new tab page', () => {
      renderer.updateAddressBarDisplay('napture://welcome', 'New Tab');

      expect(addressInput.value).toBe('napture://welcome');
      expect(addressDisplay.textContent).toBe('napture://welcome');
    });

    it('does not overwrite the input while the user is editing it', () => {
      addressInput.focus();
      addressInput.value = 'typing a query';

      renderer.updateAddressBarDisplay('https://example.com/', 'Example');

      expect(addressInput.value).toBe('typing a query');
      expect(addressDisplay.querySelector('.url-domain').textContent).toBe('example.com/');
    });
  });

  describe('security info', () => {
    it('describes https connections as secure', () => {
      expect(renderer.getSecurityInfo('https://example.com/')).toEqual({
        label: 'Connection is secure (HTTPS)',
        tone: 'secure',
        color: '#10b981'
      });
    });

    it.each([
      ['napture://settings', 'Napture System Page', 'system', '#7f8cff'],
      ['file:///tmp/notes.txt', 'Local System File', 'local', '#3b82f6'],
      ['http://example.com/', 'Connection is not secure (HTTP)', 'insecure', '#f59e0b'],
      ['ftp://example.com/', 'Connection is not secure (HTTP)', 'insecure', '#f59e0b']
    ])('describes %s with the right security info', (url, label, tone, color) => {
      expect(renderer.getSecurityInfo(url)).toEqual({ label, tone, color });
    });

    it('uses error states before the URL scheme', () => {
      expect(renderer.getSecurityInfo('https://example.com/', 'certificate-error').tone).toBe('insecure');
      expect(renderer.getSecurityInfo('https://example.com/', 'connection-error').label).toBe('Site Unreachable');
    });
  });

  describe('isInternalUrl', () => {
    it('classifies system pages and unknown schemes correctly', () => {
      expect(renderer.isInternalUrl('napture://settings')).toBe(true);
      expect(renderer.isInternalUrl('https://example.com')).toBe(false);
      expect(renderer.isInternalUrl('')).toBe(false);
      expect(renderer.isInternalUrl(null)).toBe(false);
    });
  });
});
