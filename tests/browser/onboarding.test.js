// The onboarding wizard's layout translation and setting merge are pure, so
// these cases pin down what the user's choices become before any IPC is
// involved. The page is also compiled here: a syntax error in the inline
// script would otherwise only show up when a real tab loads it.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');
const pageScriptSource = require('fs').readFileSync(require('path').resolve(__dirname, '../../napture/pages/onboarding-page.js'), 'utf8');
const sharedScriptSource = require('fs').readFileSync(require('path').resolve(__dirname, '../../napture/pages/shared-ui.js'), 'utf8');
const {
  applyWidgetChoices,
  buildLayoutPreview,
  normalizeExperience,
  buildOnboardingSettings,
  ensureOnboardingState,
  registerOnboardingIpc,
  buildOnboardingPage,
  CHOICE_WIDGETS,
  EXPERIENCE_DEFAULTS,
  EXPERIENCE_PRESETS,
  IMPORT_BROWSERS,
  SEARCH_ENGINES
} = require('../../napture/onboarding');
const { PANEL_LAYOUT_THEMES, getPanelLayoutTheme } = require('../../napture/panel-layout-themes');

function allWidgets(overrides = {}) {
  const out = {};
  for (const key of Object.keys(CHOICE_WIDGETS)) out[key] = true;
  return Object.assign(out, overrides);
}

function widgetIds(layout) {
  return layout.panels.reduce((ids, panel) => ids.concat((panel.widgets || []).map((widget) => widget.id)), []);
}

describe('onboarding layout translation', () => {
  it('keeps every optional widget when all choices are on', () => {
    const preset = getPanelLayoutTheme('napture');
    const layout = applyWidgetChoices(preset.layout, allWidgets());

    for (const spec of Object.values(CHOICE_WIDGETS)) {
      expect(widgetIds(layout)).toContain(spec.id);
    }
    expect(layout.version).toBe(4);
  });

  it('removes widgets the user turned off and leaves the input untouched', () => {
    const preset = getPanelLayoutTheme('napture');
    const before = JSON.stringify(preset.layout);
    const layout = applyWidgetChoices(preset.layout, allWidgets({ bookmarks: false, history: false }));

    expect(widgetIds(layout)).not.toContain('bookmarks');
    expect(widgetIds(layout)).not.toContain('history-btn');
    expect(widgetIds(layout)).toContain('pinned');
    expect(JSON.stringify(preset.layout)).toBe(before);
  });

  it('adds a missing widget into the sidebar when the layout has one', () => {
    const preset = getPanelLayoutTheme('napture');
    const withoutBookmarks = JSON.parse(JSON.stringify(preset.layout));
    for (const panel of withoutBookmarks.panels) {
      panel.widgets = panel.widgets.filter((widget) => widget.id !== 'bookmarks');
    }

    const layout = applyWidgetChoices(withoutBookmarks, allWidgets());
    const sidebar = layout.panels.find((panel) => panel.edge === 'left');
    expect(sidebar.widgets.some((widget) => widget.id === 'bookmarks')).toBe(true);
  });

  it('restores the mandatory brand and address widgets if a preset loses them', () => {
    const broken = {
      version: 4,
      panels: [{ id: 'panel-top', edge: 'top', widgets: [] }]
    };
    const ids = widgetIds(applyWidgetChoices(broken, allWidgets()));
    expect(ids).toContain('brand-menu-btn');
    expect(ids).toContain('address-container');
  });
});

describe('onboarding experience settings', () => {
  it('normalizes unknown values to safe defaults', () => {
    const experience = normalizeExperience({
      adBlock: false,
      httpsOnly: 'yes',
      blockCookies: 'everything',
      searchEngine: 'not-a-search-engine'
    });

    expect(experience.adBlock).toBe(false);
    expect(experience.blockAi).toBe(false);
    expect(experience.httpsOnly).toBe(true);
    expect(experience.blockCookies).toBe(EXPERIENCE_DEFAULTS.blockCookies);
    expect(experience.searchEngine).toBe(EXPERIENCE_DEFAULTS.searchEngine);
  });

  it('turns the chosen layout and experience into settings rows', () => {
    const settings = buildOnboardingSettings({
      layout: 'arc',
      widgets: allWidgets({ downloads: false }),
      experience: { adBlock: true, blockAi: true, httpsOnly: true, doNotTrack: true, blockCookies: 'all', searchEngine: 'brave' }
    });

    expect(settings.onboardingComplete).toBe(true);
    expect(settings.blockAi).toBe(true);
    expect(settings.blockCookies).toBe('all');
    expect(settings.searchEngine).toBe('brave');
    // Memory saver is not offered anywhere, so the wizard never writes it.
    expect(settings.memorySaver).toBeUndefined();

    const layout = JSON.parse(settings.panelLayout);
    expect(layout.panels.some((panel) => panel.id === 'panel-sidebar')).toBe(true);
    expect(widgetIds(layout)).not.toContain('downloads-btn');
  });

  it('falls back to the default layout for an unknown preset', () => {
    const settings = buildOnboardingSettings({ layout: 'nope', widgets: allWidgets() });
    const layout = JSON.parse(settings.panelLayout);
    expect(layout).toEqual(getPanelLayoutTheme('chrome').layout);
  });

  it('only marks the profile complete when setup is skipped', () => {
    expect(buildOnboardingSettings({ skip: true })).toEqual({ onboardingComplete: true });
  });
});

describe('onboarding first-run detection', () => {
  function store(initial) {
    const data = Object.assign({}, initial);
    return {
      data,
      getSetting: (key, fallback) => (key in data ? data[key] : fallback),
      setSetting: (key, value) => { data[key] = value; }
    };
  }

  it('flags a profile with no saved preferences as new', () => {
    const memory = store({});
    expect(ensureOnboardingState(memory)).toBe(false);
    expect(memory.data.onboardingComplete).toBe(false);
  });

  it('treats a profile that already saved preferences as onboarded', () => {
    const memory = store({ theme: 'dark', sidebarWidth: 240 });
    expect(ensureOnboardingState(memory)).toBe(true);
    expect(memory.data.onboardingComplete).toBe(true);
  });

  it('never overwrites a stored decision', () => {
    const memory = store({ theme: 'dark', onboardingComplete: false });
    expect(ensureOnboardingState(memory)).toBe(false);
  });
});

describe('onboarding page', () => {
  const html = buildOnboardingPage();

  it('offers every layout preset and import browser', () => {
    for (const preset of PANEL_LAYOUT_THEMES) expect(html).toContain(`data-layout="${preset.id}"`);
    for (const browser of ['chrome', 'firefox', 'edge', 'all']) expect(html).toContain(`data-browser="${browser}"`);
  });

  it('previews each preset from its own panels', () => {
    // A layout thumbnail, not a generic sketch: top panels become strips and a
    // left panel becomes a column, drawn from the preset's real widgets.
    const chrome = buildLayoutPreview(getPanelLayoutTheme('chrome').layout);
    const arc = buildLayoutPreview(getPanelLayoutTheme('arc').layout);
    const napture = buildLayoutPreview(getPanelLayoutTheme('napture').layout);

    expect(chrome.match(/nb-layout-preview__strip/g)).toHaveLength(3);
    expect(chrome).not.toContain('nb-layout-preview__col');
    expect(arc.match(/nb-layout-preview__strip/g)).toHaveLength(1);
    expect(arc).toContain('nb-layout-preview__col');
    expect(napture).toContain('nb-layout-preview__chip--address');
    expect(napture).toContain('nb-layout-preview__chip--pin');
    expect(html).toContain('class="nb-layout-preview"');
    expect(html).not.toContain('ob-preview');
  });

  it('starts on the tab strip with toolbar and bookmarks and the Balanced preset', () => {
    expect(html).toContain('data-layout="chrome" aria-pressed="true"');
    expect(html).toContain('data-layout="napture" aria-pressed="false"');
    expect(html).toContain('data-experience="balanced" aria-pressed="true"');
    // The highlighted segment must describe the values the wizard starts with,
    // otherwise Balanced looks selected while its switches say otherwise.
    const balanced = EXPERIENCE_PRESETS.find((preset) => preset.id === 'balanced');
    for (const [key, value] of Object.entries(balanced.values)) {
      expect(EXPERIENCE_DEFAULTS[key]).toBe(value);
    }
  });

  it('offers exactly the import targets Settings offers', () => {
    // Settings imports from everything, Chrome, Edge and Firefox only; the
    // wizard must not invent extra choices.
    expect(IMPORT_BROWSERS.map((browser) => browser.id)).toEqual(['all', 'chrome', 'edge', 'firefox']);
  });

  it('carries a CSP for an inlined document that only reaches the shared fonts', () => {
    expect(html).toContain("default-src 'self'");
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)[1];
    const scriptSrc = csp.split(';').find((part) => part.trim().startsWith('script-src')) || '';
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(csp).not.toContain('connect-src *');
    expect(html).not.toContain("script-src 'unsafe-inline'");
    expect(html).toContain("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com");
    expect(html).toContain("font-src 'self' https://fonts.gstatic.com data:");
    expect(html).not.toContain('napture://logo');
  });

  it('loads the same fonts as the other Napture windows', () => {
    expect(html).toContain('fonts.googleapis.com/css2?family=Inter');
    expect(html).toContain('family=Outfit');
  });

  it('paints its own window titlebar and close control', () => {
    expect(html).toContain('class="ob-shell"');
    expect(html).toContain('ob-titlebar');
    expect(html).toContain('-webkit-app-region: drag');
    expect(html).toContain('id="close"');
    // Chrome is brand plus close, like What's New; no status badges.
    expect(html).not.toContain('class="nb-badge');
  });

  it('centers the wizard instead of docking a step rail', () => {
    expect(html).toContain('class="ob-wizard"');
    expect(html).toContain('class="ob-main nb-scroll"');
    expect(html).not.toContain('ob-rail');
    expect(html).not.toContain('ob-layout');
    // One described choice per row, not a grid of preset tiles.
    expect(html).toContain('class="ob-choice-list"');
    expect(html).not.toContain('ob-options');
  });

  it('opens with Meet Napture and a single setup call to action', () => {
    expect(html).toContain('Meet Napture');
    expect(html).toContain('class="ob-welcome-logo"');
    // Button labels go through the shared builder, which HTML-escapes the apostrophe.
    expect(html).toContain('Let&#039;s set it up');
    expect(html).toContain('id="start"');
    // No preset escape hatch: the welcome screen only leads into configuration.
    expect(html).not.toContain('Skip setup');
    expect(html).not.toContain('Use defaults');
    expect(html).not.toContain('id="skip"');
    expect(pageScriptSource).not.toContain('skipButton');
  });

  it('keeps Back and Next in a centered footer for every setup screen', () => {
    expect(html).toContain('id="footer"');
    expect(html).toContain('class="ob-footer-actions"');
    expect(html).toContain('id="back"');
    expect(html).toContain('id="next"');
    expect(html).toContain('class="ob-dots"');
  });

  it('offers described search engines as single-choice cards with brand icons', () => {
    for (const id of SEARCH_ENGINES) expect(html).toContain(`data-engine="${id}"`);
    expect(html).toContain('data-engine="duckduckgo" aria-pressed="true"');
    expect(html).toContain('Choose a search engine');
    expect(html).not.toContain('id="search-engine"');
    // Each row carries an inline brand mark, so the cards need no favicon fetch.
    expect(html.split('class="ob-choice__logo"')).toHaveLength(SEARCH_ENGINES.length + 1);
    expect(html).toContain('class="ob-choice__avatar"');
  });

  it('does not animate elements on hover or selection', () => {
    expect(html).toContain('.ob-shell .nb-card--interactive:hover');
    expect(html).toContain('.ob-shell .nb-btn:hover');
    expect(html).toContain('transform: none');
    expect(html).toContain('transition: none');
    // Selecting a layout or engine must not play the spring pop animation.
    expect(html).toContain('.ob-shell .nb-card--interactive.is-selected');
    expect(html).toContain('animation: none');
  });

  it('leaves interface animations out of setup', () => {
    expect(html).not.toContain('Interface animations');
    expect(html).not.toContain('data-setting="enableAnimations"');
  });

  it('is built from the shared design system', () => {
    expect(html).toContain('data-nb-surface="page"');
    expect(html).toContain('--nb-accent');
    expect(html).toContain('class="nb-card');
    expect(html).toContain('class="nb-btn nb-btn--primary');
    expect(html).toContain('class="nb-switch"');
    expect(html).toContain('nb-btn--rounded');
    expect(html).toContain('nb-segmented__item');
  });

  it('loads its code from files and keeps it out of the page', () => {
    const tags = html.match(/<script[^>]*>/gi) || [];
    expect(tags.length).toBe(3);
    for (const tag of tags) {
      expect(tag.includes('application/json') || tag.includes('src=')).toBe(true);
    }
    expect(() => new vm.Script(pageScriptSource)).not.toThrow();
    expect(() => new vm.Script(sharedScriptSource)).not.toThrow();
  });

  it('hands the chosen layout to the standalone setup window', () => {
    expect(pageScriptSource).toContain('window.naptureOnboarding');
    expect(pageScriptSource).toContain('.finish(choicesPayload');
    expect(html).not.toContain('napture://welcome');
  });

  it('imports through the shared importer window without restarting', () => {
    const preload = fs.readFileSync(path.join(__dirname, '../../napture/onboarding-preload.js'), 'utf8');
    const mainImport = fs.readFileSync(path.join(__dirname, '../../napture/main/ipc/import.js'), 'utf8');
    expect(preload).toContain('setup: true');
    // The same window and progress UI as Settings; only the browser swap is held
    // back, because setup has its own window.
    expect(mainImport).toContain('createImporterWindow');
    expect(mainImport).toContain('if (!setup) {');
    // Saving the choices before an import marked the profile done even when
    // the import found nothing, which is why setup never came back.
    expect(html).not.toContain('complete(false)');
    expect(html).not.toContain('closeWindow()');
  });

  it('leaves import progress and results to the importer window', () => {
    expect(html).not.toContain('import-status');
    expect(html).not.toContain('Import complete');
    expect(html).not.toContain('importSummary');
  });

  it('fades the scrolling wizard at both edges', () => {
    expect(html).toContain('class="ob-main nb-scroll"');
    expect(sharedScriptSource).toContain('NaptureScrollMask');
  });

  it('keeps the welcome footer hidden until setup starts and saves the chosen engine', () => {
    const markup = html.replace(
      '<script src="onboarding-page.js"></script>',
      `<script>${pageScriptSource}</script>`
    );
    const dom = new JSDOM(markup, {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureOnboarding = { finish: () => Promise.resolve({}) };
      }
    });
    const doc = dom.window.document;
    expect(doc.getElementById('footer').hidden).toBe(true);

    doc.getElementById('start').click();
    expect(doc.getElementById('footer').hidden).toBe(false);
    expect(doc.getElementById('back').hidden).toBe(true);
    expect(doc.getElementById('step-count').textContent).toBe('Step 1 of 5');

    doc.getElementById('next').click();
    expect(doc.getElementById('back').hidden).toBe(false);
    doc.querySelector('[data-engine="brave"]').click();
    expect(doc.querySelector('[data-engine="brave"]').getAttribute('aria-pressed')).toBe('true');
    expect(doc.querySelector('[data-engine="duckduckgo"]').getAttribute('aria-pressed')).toBe('false');

    for (let step = 0; step < 3; step += 1) doc.getElementById('next').click();
    expect(doc.getElementById('summary').textContent).toContain('Brave Search');
  });

  it('lists every setup choice on the final step', () => {
    const markup = html.replace(
      '<script src="onboarding-page.js"></script>',
      `<script>${pageScriptSource}</script>`
    );
    const dom = new JSDOM(markup, {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureOnboarding = { finish: () => Promise.resolve({}) };
      }
    });
    const doc = dom.window.document;
    doc.getElementById('start').click();
    for (let step = 0; step < 2; step += 1) doc.getElementById('next').click();
    const blockAi = doc.querySelector('[data-setting="blockAi"]');
    expect(blockAi).not.toBeNull();
    expect(blockAi.checked).toBe(false);
    blockAi.checked = true;
    blockAi.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    for (let step = 0; step < 2; step += 1) doc.getElementById('next').click();

    const titles = Array.from(doc.querySelectorAll('#summary .nb-list-item__title')).map((el) => el.textContent);
    expect(titles).toEqual([
      'Panel layout',
      'Widgets',
      'Search engine',
      'Ad & tracker blocker',
      'Block AI',
      'HTTPS-only mode',
      'Do Not Track',
      'Third-party cookies',
      'Import'
    ]);
    const summary = doc.getElementById('summary').textContent;
    expect(summary).toContain('Pinned sites, Bookmarks, Active widgets, Downloads button, History button');
    expect(summary).toContain('On');
    expect(summary).toContain('Block in private windows only');
    expect(summary).toContain('DuckDuckGo');
    expect(summary).toContain('Start fresh');
    const blockAiRow = Array.from(doc.querySelectorAll('#summary .nb-list-item'))
      .find((row) => row.querySelector('.nb-list-item__title').textContent === 'Block AI');
    expect(blockAiRow.querySelector('.nb-list-item__trailing').textContent).toBe('On');
  });
});

describe('onboarding window IPC', () => {
  function harness() {
    const handlers = new Map();
    const saved = {};
    const finished = jest.fn();
    const closed = jest.fn();
    const broadcast = jest.fn();

    registerOnboardingIpc({
      ipcMain: {
        handle: (channel, fn) => handlers.set(channel, fn),
        on: (channel, fn) => handlers.set(channel, fn)
      },
      setSetting: (key, value) => { saved[key] = value; },
      broadcastSettingChanged: broadcast,
      finishOnboarding: finished,
      closeOnboardingWindow: closed
    });

    return { handlers, saved, finished, closed, broadcast };
  }

  it('saves every choice before handing the screen to the browser', async () => {
    const { handlers, saved, finished, broadcast } = harness();
    await handlers.get('onboarding:finish')({}, { layout: 'arc', widgets: allWidgets(), experience: { blockAi: true, blockCookies: 'all', searchEngine: 'brave' } });

    expect(saved.onboardingComplete).toBe(true);
    expect(saved.blockAi).toBe(true);
    expect(saved.blockCookies).toBe('all');
    expect(saved.searchEngine).toBe('brave');
    expect(typeof saved.panelLayout).toBe('string');
    expect(saved.settings_last_modified).toEqual(expect.any(Number));
    expect(broadcast).toHaveBeenCalledWith('onboardingComplete', true);

    // The window swap waits for the IPC reply, so the page never loses it.
    await new Promise((resolve) => setImmediate(resolve));
    expect(finished).toHaveBeenCalledTimes(1);
  });

  it('keeps the window open for the save-only bridge used before an import', () => {
    const { handlers, saved, finished } = harness();
    handlers.get('complete-onboarding')({}, { skip: true });

    expect(saved.onboardingComplete).toBe(true);
    expect(finished).not.toHaveBeenCalled();
  });

  it('closes the window on request', () => {
    const { handlers, closed } = harness();
    handlers.get('onboarding:close')();
    expect(closed).toHaveBeenCalledTimes(1);
  });
});
