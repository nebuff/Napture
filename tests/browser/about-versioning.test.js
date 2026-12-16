let mockVersion = '1.0.0';
const mockLogo = 'data:image/png;base64,TkFUVFVSRS1MT0dP';

jest.mock('better-sqlite3', () => function() {
  return {
    exec: jest.fn(),
    prepare: () => ({
      get: () => undefined,
      all: () => [],
      run: jest.fn()
    })
  };
}, { virtual: true });

jest.mock('electron', () => ({
  app: {
    getPath: jest.fn(() => require('os').tmpdir()),
    get isPackaged() { return false; }
  },
  protocol: { registerStringProtocol: jest.fn() }
}));

jest.mock('../../napture/shared-utils', () => ({
  getAppVersions: () => ({
    naptureVersion: mockVersion,
    newebChromiumVersion: 'v0.9b15265',
    electronVersion: '46.0.0-beta.3',
    chromiumVersion: '160.0.8195.20'
  }),
  getLogoDataUrl: () => mockLogo
}));

const { handleCustomProtocolRequest } = require('../../napture/protocol-handler');

async function aboutHtml() {
  const response = await handleCustomProtocolRequest({
    url: 'napture://about',
    method: 'GET',
    headers: new Headers()
  });
  return response.text();
}

describe('About page release names', () => {
  afterEach(() => {
    mockVersion = '1.0.0';
  });

  test('shows the version name and version icon for 1.0.0', async () => {
    mockVersion = '1.0.0';
    const html = await aboutHtml();

    expect(html).toContain('<h1 class="app-name">Napture 1.0.0 &quot;Tomoya Okazaki&quot;</h1>');
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).not.toContain(mockLogo);
  });

  test('inherits the 1.0.0 name and icon for 1.0.1 and 1.1.0', async () => {
    for (const version of ['1.0.1', '1.1.0']) {
      mockVersion = version;
      const html = await aboutHtml();

      expect(html).toContain(`<h1 class="app-name">Napture ${version} &quot;Tomoya Okazaki&quot;</h1>`);
      expect(html).toContain('src="data:image/png;base64,');
      expect(html).not.toContain(mockLogo);
    }
  });

  test('keeps the normal Napture logo and plain version for 0.28.0', async () => {
    mockVersion = '0.28.0';
    const html = await aboutHtml();

    expect(html).toContain('<h1 class="app-name">Napture</h1>');
    expect(html).toContain(`src="${mockLogo}"`);
    expect(html).toContain('v0.28.0');
    expect(html).not.toContain('Tomoya Okazaki');
  });

  test('never uses the 1.x folder for another major version', async () => {
    mockVersion = '2.0.0';
    const html = await aboutHtml();

    expect(html).toContain('<h1 class="app-name">Napture</h1>');
    expect(html).toContain(`src="${mockLogo}"`);
    expect(html).toContain('v2.0.0');
    expect(html).not.toContain('Tomoya Okazaki');
  });
});
