// The first-run tour's rules, flag, page and replay wiring. The step flow needs
// Electron windows, so those cases stop at the pure helpers; the page is built
// here as well, which catches a broken data block before a real window loads it.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

jest.mock('../../napture/db/history', () => ({
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
  getAllSettings: jest.fn(() => ({})),
  saveAllSettings: jest.fn()
}));
const {
  TOUR_STEPS,
  LABELS,
  shouldStartTour,
  markTourSeen,
  serializePageData,
  buildTourPage,
  registerTourIpc
} = require('../../napture/tour');
const { filePageCsp } = require('../../napture/internal-page-csp');
const { persistOnboardingChoices } = require('../../napture/onboarding');

function pageData(html) {
  const match = html.match(/<script type="application\/json" id="page-data">([\s\S]*?)<\/script>/);
  return match ? JSON.parse(match[1]) : null;
}

describe('tour first-run rule', () => {
  it('starts for a profile that just finished setup', () => {
    expect(shouldStartTour({ tourComplete: false, tourPending: true, openedWithUrl: false })).toBe(true);
    // Older profiles and skipped setups have no stored flag at all.
    expect(shouldStartTour({ tourComplete: undefined, tourPending: true })).toBe(true);
  });

  it('never starts twice', () => {
    expect(shouldStartTour({ tourComplete: true, tourPending: false })).toBe(false);
    expect(shouldStartTour({ tourComplete: true, tourPending: true })).toBe(false);
  });

  it('does not start for a profile that did not come from setup', () => {
    expect(shouldStartTour({ tourComplete: false, tourPending: false })).toBe(false);
    expect(shouldStartTour({})).toBe(false);
    expect(shouldStartTour(null)).toBe(false);
  });

  it('does not start when the app was opened with a URL', () => {
    expect(shouldStartTour({ tourComplete: false, tourPending: true, openedWithUrl: true })).toBe(false);
  });
});

describe('tour completion flag', () => {
  it('records the tour as seen and clears the pending flag', () => {
    const writes = {};
    expect(markTourSeen((key, value) => { writes[key] = value; })).toBe(true);
    expect(writes).toEqual({ tourComplete: true, tourPending: false });
  });

  it('queues the tour when setup saves or skips', () => {
    const writes = {};
    const result = persistOnboardingChoices({ skip: true }, (key, value) => { writes[key] = value; });
    expect(result.success).toBe(true);
    expect(writes.tourPending).toBe(true);
  });

  it('keeps working when the settings store throws', () => {
    expect(markTourSeen(() => { throw new Error('locked'); })).toBe(true);
    expect(markTourSeen(null)).toBe(false);
  });
});

describe('tour replay action', () => {
  it('registers a replay handler that starts the tour again', () => {
    const handlers = new Map();
    const replay = jest.fn(() => true);
    registerTourIpc({
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
      replay
    });

    expect(handlers.has('tour:replay')).toBe(true);
    expect(handlers.get('tour:replay')()).toBe(true);
    expect(replay).toHaveBeenCalledTimes(1);
  });

  it('offers the replay button in Settings and wires it to the bridge', () => {
    const settingsHtml = require('../../napture/settings-ui').buildSettingsPage();
    expect(settingsHtml).toContain('id="btn-replay-tour"');
    expect(settingsHtml).toContain('Replay the tour');

    const pageScript = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'pages', 'settings-page.js'), 'utf8');
    expect(pageScript).toContain("getElementById('btn-replay-tour')");
    expect(pageScript).toContain('window.naptureAPI.replayTour');
  });

  it('exposes the replay call in the preload bridge', () => {
    const preload = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'preload.js'), 'utf8');
    expect(preload).toContain("ipcRenderer.invoke('tour:replay')");
  });
});

describe('tour page', () => {
  const html = buildTourPage();

  it('covers the tour in the requested order', () => {
    const data = pageData(html);
    expect(data).not.toBeNull();
    expect(data.steps.map((step) => step.id)).toEqual([
      'address',
      'tabs',
      'new-tab',
      'downloads',
      'history',
      'site'
    ]);
    expect(data.steps).toHaveLength(TOUR_STEPS.length);
    expect(html).toContain(`1 of ${TOUR_STEPS.length}`);
    expect(data.labels.next).toBe(LABELS.next);
    expect(data.labels.skip).toBe(LABELS.skip);
  });

  it('opens the real downloads and history popups', () => {
    const downloads = TOUR_STEPS.find((step) => step.id === 'downloads');
    expect(downloads.prepare).toBe('downloads');
    expect(downloads.selectors).toContain('[data-widget-id="downloads-btn"]');
    expect(downloads.selectors).toContain('#downloads-btn');
    // The popup opens beside the widget on the left, so the card goes right.
    expect(downloads.placement).toBe('bottom-right');

    const history = TOUR_STEPS.find((step) => step.id === 'history');
    expect(history.prepare).toBe('history');
    expect(history.selectors).toContain('[data-widget-id="history-btn"]');
    expect(history.selectors).toContain('#history-btn');
    expect(history.placement).toBe('bottom-right');

    const overlay = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'main', 'tour-overlay.js'), 'utf8');
    expect(overlay).toContain("step.prepare === 'downloads' || step.prepare === 'history'");
    expect(overlay).toContain('hideOmnibarPopup');
    expect(overlay).toContain("toolbar-' + type + '-btn");
  });

  it('blurs the tour card with the alpha-safe runtime', () => {
    expect(html).toContain('<script src="alpha-safe-blur.js"></script>');
    expect(html).toContain('backdrop-filter: url(#nb-alpha-safe-blur)');
    const overlay = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'main', 'tour-overlay.js'), 'utf8');
    expect(overlay).toContain("'alpha-safe-blur.js'");
  });

  it('ends on the napture.xyz page menu and a thank-you window', () => {
    const site = TOUR_STEPS.find((step) => step.id === 'site');
    expect(site.prepare).toBe('site');
    expect(site.scope).toBe('chrome');
    expect(site.selectors).toEqual(['#page-actions-btn']);
    expect(site.placement).toBe('bottom-left');

    const data = pageData(html);
    expect(data.steps.find((step) => step.id === 'site').placement).toBe('bottom-left');

    const overlay = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'main', 'tour-overlay.js'), 'utf8');
    expect(overlay).toContain("const SITE_URL = 'https://napture.xyz'");
    expect(overlay).toContain("getElementById('page-actions-btn')");
    expect(overlay).toContain('hideContextMenu');

    const pageScript = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'pages', 'tour-page.js'), 'utf8');
    expect(pageScript).toContain('api.finish');
    const preload = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'tour-preload.js'), 'utf8');
    expect(preload).toContain("finish: () => ipcRenderer.send('tour:finish')");
    expect(overlay).toContain("ipcMain.on('tour:finish'");
    expect(overlay).toContain('typeof finishTour');

    const thanks = require('../../napture/tour-thanks');
    const thanksHtml = thanks.buildTourThanksPage('');
    expect(thanksHtml).toContain('Thanks for installing Napture');
    expect(thanksHtml).toContain('id="thanks-done"');
    expect(thanksHtml).toContain('id="confetti"');
    expect(thanksHtml).toContain(filePageCsp());

    const thanksPage = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'pages', 'tour-thanks-page.js'), 'utf8');
    expect(thanksPage).toContain('window.naptureAPI.windowClose');
    expect(thanksPage).toContain('requestAnimationFrame');

    const main = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'main.js'), 'utf8');
    expect(main).toContain('width: 460');
    expect(main).toContain('height: 296');
    expect(main).toContain("send('tour-close-site')");

    const renderer = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'renderer', 'renderer.js'), 'utf8');
    expect(renderer).toContain('onTourCloseSite');
    expect(renderer).toContain("parsed.hostname === 'napture.xyz'");
  });

  it('takes its policy from the shared internal page policy', () => {
    expect(html).toContain(filePageCsp());
    expect(html).toContain("default-src 'self'");
    expect(html).toContain("script-src 'self'");
  });

  it('loads its script from a file and keeps the copy in a JSON block', () => {
    expect(html).toContain('<script type="application/json" id="page-data">');
    expect(html).toContain('<script src="tour-page.js"></script>');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('</script><script');
  });

  it('escapes < so the data block cannot end early', () => {
    const escaped = serializePageData({ body: '</script><script>alert(1)</script>' });
    expect(escaped).not.toContain('<');
    expect(JSON.parse(escaped).body).toBe('</script><script>alert(1)</script>');
  });

  it('renders a step, moves with the buttons and closes with Escape', () => {
    const script = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'pages', 'tour-page.js'), 'utf8');
    const markup = html.replace('<script src="tour-page.js"></script>', `<script>${script}</script>`);
    const sent = [];
    let pushStep = null;
    const dom = new JSDOM(markup, {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureTour = {
          step: (index) => sent.push(index),
          finish: () => sent.push('finish'),
          skip: () => sent.push('skip'),
          onStep: (callback) => { pushStep = callback; }
        };
      }
    });
    const doc = dom.window.document;

    pushStep({ index: 0, rect: { left: 20, top: 20, width: 300, height: 40 } });
    expect(doc.getElementById('tour-count').textContent).toBe(`1 of ${TOUR_STEPS.length}`);
    expect(doc.getElementById('tour-title').textContent).toBe(TOUR_STEPS[0].title);
    expect(doc.getElementById('tour-body').textContent).toBe(TOUR_STEPS[0].body);
    expect(doc.getElementById('tour-back').disabled).toBe(true);
    expect(doc.getElementById('ring').hidden).toBe(false);

    doc.getElementById('tour-next').click();
    expect(sent).toEqual([1]);

    pushStep({ index: 1, rect: null });
    doc.getElementById('tour-back').click();
    expect(sent).toEqual([1, 0]);

    // The downloads popup covers the left side, so its card pins bottom-right.
    pushStep({ index: 3, rect: { left: 16, top: 600, width: 40, height: 40 } });
    expect(doc.getElementById('card').style.left).toBe('1008px');
    expect(doc.getElementById('card').style.top).toBe('752px');

    pushStep({ index: TOUR_STEPS.length - 1, rect: { left: 900, top: 10, width: 30, height: 30 } });
    expect(doc.getElementById('tour-next').textContent).toBe(LABELS.done);
    expect(doc.getElementById('tour-skip').hidden).toBe(true);
    // The page-menu step pins its card bottom-left so the menu and chrome stay clear.
    expect(doc.getElementById('card').style.left).toBe('16px');
    expect(doc.getElementById('card').style.top).toBe('752px');
    expect(doc.getElementById('ring').hidden).toBe(false);
    doc.getElementById('tour-next').click();
    expect(sent[sent.length - 1]).toBe('finish');

    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(sent[sent.length - 1]).toBe('skip');
  });

  it('sets the card text with textContent and reads the data with JSON.parse', () => {
    const script = fs.readFileSync(path.join(__dirname, '..', '..', 'napture', 'pages', 'tour-page.js'), 'utf8');
    expect(script).toContain("JSON.parse(document.getElementById('page-data').textContent)");
    expect(script).toContain('title.textContent = step.title');
    expect(script).toContain('body.textContent = step.body');
    expect(script).not.toContain('innerHTML');
    expect(script).toContain("event.key === 'Escape'");
  });
});
