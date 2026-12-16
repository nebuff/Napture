const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const siteSource = fs.readFileSync(path.join(__dirname, '../../Site/site.js'), 'utf8');

function loadSite() {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'https://napture.example/'
  });
  const sandbox = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    sessionStorage: dom.window.sessionStorage,
    URL: dom.window.URL,
    fetch: () => Promise.reject(new Error('No network in tests')),
    setTimeout,
    clearTimeout,
    console
  };
  vm.runInNewContext(siteSource, sandbox, { filename: 'Site/site.js' });
  return sandbox.window.NaptureSite;
}

describe('site release names', () => {
  let Site;

  beforeAll(() => {
    Site = loadSite();
  });

  test('reads the quoted name from the release title', () => {
    const release = { tag_name: 'v1.0.0', name: 'Napture 1.0.0 "Tomoya Okazaki"' };

    expect(Site.releaseAlias(release)).toBe('Tomoya Okazaki');
    expect(Site.releaseDisplayName(release)).toBe('Napture 1.0.0 "Tomoya Okazaki"');
  });

  test('returns nothing for an unnamed release or a plain title', () => {
    expect(Site.releaseDisplayName({ tag_name: 'v0.28.0', name: '' })).toBe('');
    expect(Site.releaseDisplayName({ tag_name: 'v0.28.0', name: 'Napture 0.28.0' })).toBe('');
  });

  test('inherits the 1.0.0 name for 1.0.1 and 1.1.0', () => {
    const releases = [
      { tag_name: 'v1.0.0', name: 'Napture 1.0.0 "Tomoya Okazaki"' },
      { tag_name: 'v1.0.1', name: 'Napture 1.0.1' },
      { tag_name: 'v1.1.0', name: 'Napture 1.1.0' }
    ];

    expect(Site.releaseDisplayName(releases[1], releases)).toBe('Napture 1.0.1 "Tomoya Okazaki"');
    expect(Site.releaseDisplayName(releases[2], releases)).toBe('Napture 1.1.0 "Tomoya Okazaki"');
  });

  test('lets a later 1.x release take over only from its own version', () => {
    const releases = [
      { tag_name: 'v1.0.0', name: 'Napture 1.0.0 "Tomoya Okazaki"' },
      { tag_name: 'v1.1.0', name: 'Napture 1.1.0' },
      { tag_name: 'v1.2.0', name: 'Napture 1.2.0 "New Character"' },
      { tag_name: 'v1.2.1', name: 'Napture 1.2.1' }
    ];

    expect(Site.releaseDisplayName(releases[1], releases)).toBe('Napture 1.1.0 "Tomoya Okazaki"');
    expect(Site.releaseDisplayName(releases[3], releases)).toBe('Napture 1.2.1 "New Character"');
  });

  test('keeps 0.x plain and never uses a higher or other-major release', () => {
    const releases = [
      { tag_name: 'v1.0.0', name: 'Napture 1.0.0 "Tomoya Okazaki"' },
      { tag_name: 'v1.2.0', name: 'Napture 1.2.0 "New Character"' },
      { tag_name: 'v2.0.0', name: 'Napture 2.0.0 "Next Major"' }
    ];

    expect(Site.releaseDisplayName(releases[0], releases)).toBe('Napture 1.0.0 "Tomoya Okazaki"');
    expect(Site.releaseDisplayName({ tag_name: 'v0.28.0', name: 'Napture 0.28.0' }, releases)).toBe('');
    expect(Site.releaseDisplayName({ tag_name: 'v1.1.0', name: 'Napture 1.1.0' }, [releases[1]])).toBe('');
    expect(Site.releaseDisplayName({ tag_name: 'v2.1.0', name: 'Napture 2.1.0' }, [releases[0]])).toBe('');
  });

  test('release cards show the inherited name as text', () => {
    const releases = [
      { tag_name: 'v1.0.0', name: 'Napture 1.0.0 "Tomoya Okazaki"', html_url: 'https://example/1.0.0', assets: [] },
      { tag_name: 'v1.0.1', name: 'Napture 1.0.1', html_url: 'https://example/1.0.1', assets: [] }
    ];

    const card = Site.createReleaseCard(releases[1], { releases });
    expect(card.querySelector('.release-title a').textContent).toBe('Napture 1.0.1 "Tomoya Okazaki"');
  });

  test('keeps a hostile name as text in release cards', () => {
    const release = {
      tag_name: 'v1.0.0',
      name: 'Napture 1.0.0 "<img src=x onerror=alert(1)>"',
      html_url: 'https://github.com/nebuff/Napture/releases/tag/v1.0.0',
      assets: []
    };

    const card = Site.createReleaseCard(release);
    const link = card.querySelector('.release-title a');

    expect(link.textContent).toBe('Napture 1.0.0 "<img src=x onerror=alert(1)>"');
    expect(card.querySelector('.release-title img')).toBeNull();
  });
});
