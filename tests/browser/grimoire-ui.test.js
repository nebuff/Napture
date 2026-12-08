jest.mock('../../napture/db/history', () => ({
  getSetting: (key, fallback) => fallback
}));

const vm = require('vm');
const { getInlineScripts } = require('./helpers/inline-script');
const { buildGrimoirePage } = require('../../napture/grimoire-ui');

describe('Grimoire shelf page', () => {
  test('renders a page whose script parses', () => {
    const html = buildGrimoirePage();
    const scripts = getInlineScripts(html);

    expect(scripts).toHaveLength(1);
    expect(() => new vm.Script(scripts[0])).not.toThrow();
  });

  test('uses the bridge for every Kindle request', () => {
    const html = buildGrimoirePage();

    expect(html).toContain('naptureAPI');
    for (const call of [
      'grimoireStatus',
      'grimoireDiscover',
      'grimoirePairBegin',
      'grimoirePairFinish',
      'grimoireManifest',
      'grimoireThumbnail',
      'grimoirePage',
      'grimoireLivePageOpen',
      'grimoireLivePageRect',
      'grimoireLivePageClose',
      'onGrimoireLivePageFailed',
      'onGrimoireLivePageEscape',
      'grimoireCache',
      'grimoireAddPdf',
      'grimoireUnlink'
    ]) {
      expect(html).toContain(call);
    }
    // The Kindle is reached from the main process, never from this origin.
    expect(html).toContain("connect-src 'none'");
  });

  test('is the Kindle library: the chips, the sort, and folders to open', () => {
    const html = buildGrimoirePage();

    expect(html).toContain('data-filter="0"');
    expect(html).toContain('data-filter="1"');
    expect(html).toContain('data-filter="2"');
    expect(html).toContain('id="g-sort"');
    expect(html).toContain('data-folder');
    // Live view is Share's own page, served by the Kindle and placed over this pane: the page
    // itself draws and controls itself, so nothing here draws tiles or ink.
    expect(html).toContain('id="g-live-stage"');
    expect(html).toContain('function liveRect');
    expect(html).toContain('grimoireLivePageOpen');
    expect(html).toContain('grimoireLivePageRect');
    expect(html).toContain('grimoireLivePageClose');
    expect(html).not.toContain('g-live-canvas');
    expect(html).not.toContain('createImageBitmap');
    // A notebook is read on the page, scaled to fit, not in a full-screen overlay.
    expect(html).toContain('g-page-stage');
    expect(html).not.toContain('position: fixed; inset: 0; z-index: 40');
  });

  test('hides what it marks hidden', () => {
    const html = buildGrimoirePage();

    // A display rule on .g-msg or the live frame used to beat the browser's [hidden] rule, which
    // left the spinner over a page that had already loaded.
    expect(html).toContain('*[hidden] { display: none !important; }');
  });
});
