/**
 * @jest-environment jsdom
 */
// The new-tab page is served by the protocol handler with its own inline
// scripts, so this boots the real generated page and types into its search box.
let mockSettings = {};
jest.mock('better-sqlite3', () => function() {
  return {
    exec: jest.fn(),
    prepare: () => ({
      get: (key) => (key && Object.prototype.hasOwnProperty.call(mockSettings, key))
        ? { value: JSON.stringify(mockSettings[key]) }
        : undefined,
      all: () => [],
      run: jest.fn()
    })
  };
}, { virtual: true });
jest.mock('electron', () => ({ app: { getPath: jest.fn(() => require('os').tmpdir()) }, protocol: { registerStringProtocol: jest.fn() } }));

// jsdom drops Node's fetch globals; the protocol handler builds real Response
// objects, so only the two methods this page needs are provided.
class MinimalHeaders {
  constructor(init = {}) {
    this.entries = new Map(Object.entries(init).map(([key, value]) => [key.toLowerCase(), String(value)]));
  }
  get(name) { return this.entries.get(String(name).toLowerCase()) ?? null; }
  set(name, value) { this.entries.set(String(name).toLowerCase(), String(value)); }
}
class MinimalResponse {
  constructor(body, init = {}) {
    this.body = body;
    this.status = init.status || 200;
    this.ok = this.status >= 200 && this.status < 300;
    this.headers = new MinimalHeaders(init.headers || {});
  }
  async text() { return typeof this.body === 'string' ? this.body : String(this.body); }
  async json() { return JSON.parse(await this.text()); }
}
global.Response = MinimalResponse;
global.Headers = MinimalHeaders;

const fs = require('fs');
const path = require('path');
const { handleCustomProtocolRequest } = require('../../napture/protocol-handler');
const { napturePageCsp } = require('../../napture/internal-page-csp');

async function flushPromises() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

async function loadWelcomePage() {
  const response = await handleCustomProtocolRequest({
    url: 'napture://welcome',
    method: 'GET',
    headers: new Headers()
  });
  const html = await response.text();
  const body = html.match(/<body([^>]*)>([\s\S]*)<\/body>/i);
  document.body.innerHTML = body[2];
  // The page loads its code from files; jsdom does not fetch napture://, so the
  // same files are evaluated here after the JSON block is in the document.
  const pageFiles = [
    path.resolve(__dirname, '../../napture/renderer/snippets-core.js'),
    path.resolve(__dirname, '../../napture/pages/welcome-page.js')
  ];
  pageFiles.forEach((file) => window.eval(fs.readFileSync(file, 'utf8')));
}

async function typeInSearchBox(value) {
  const input = document.getElementById('si');
  input.focus();
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  jest.advanceTimersByTime(60);
  await flushPromises();
  return input;
}

beforeEach(() => {
  jest.useFakeTimers();
  mockSettings = {};
  window.fetch = jest.fn().mockResolvedValue({
    json: () => Promise.resolve(['dog', ['dog', 'dog toys', 'dogma']])
  });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('New tab search suggestions', () => {
  it('allows the page to fetch napture://suggest under its CSP', async () => {
    const response = await handleCustomProtocolRequest({
      url: 'napture://welcome',
      method: 'GET',
      headers: new Headers()
    });
    const html = await response.text();
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)[1];

    expect(csp).toContain("connect-src 'self' napture:");
  });

  it('keeps napture: out of the default internal-page connection policy', () => {
    expect(napturePageCsp()).toContain("connect-src 'self'");
    expect(napturePageCsp()).not.toContain("connect-src 'self' napture:");
    expect(napturePageCsp({ connectNapture: true })).toContain("connect-src 'self' napture:");
  });

  it('shows the engine suggestions in a list under the search box', async () => {
    mockSettings.addressSuggestions = true;

    await loadWelcomePage();
    const input = await typeInSearchBox('dog');

    expect(window.fetch).toHaveBeenCalledWith('napture://suggest?q=dog');
    const box = document.getElementById('suggestions');
    expect(box.classList.contains('hidden')).toBe(false);
    expect(box.textContent).toContain('dog toys');
    expect(box.textContent).toContain('dogma');
    // Engine phrases stay in the list instead of being typed into the box.
    expect(input.value).toBe('dog');
  });

  it('keeps the list hidden when there is nothing to suggest', async () => {
    window.fetch = jest.fn().mockResolvedValue({ json: () => Promise.resolve(['dog', []]) });

    await loadWelcomePage();
    await typeInSearchBox('dog');

    expect(document.getElementById('suggestions').classList.contains('hidden')).toBe(true);
  });
});
